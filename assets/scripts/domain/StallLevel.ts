/**
 * 《带薪摸鱼》第 1 关：1 号隔间（V2.2 终极物理微操版）。
 * - 平时核心：纯操作驱动（不刷手机 ￥0/s），大屏手机上滑刷短视频（￥1.10→1.55/s）+ 抢群红包（+￥4~7）+ 划走外放陷阱（+￥3~4）；
 * - 3 种物理动作突发危机（彻底砍掉旧看鞋三选一，零背题）：
 *   1) lock：有人猛拧门锁 → 狂点右侧金属门闩顶满 100% 劝退（+￥3~4）；
 *   2) mop：保洁湿拖把捅进门缝 → 直接划走/踢出湿拖把（+￥3~4；前台小妹人脉自动放行）；
 *   3) boss_qte：老周头像气泡门外查岗 → 指针进入绿色最佳演技区点击装病（+￥5）；
 * - 体力管理：长按左下「活动腿脚」快速降腿麻（期间停止跳钱）；
 * - 黄金 15 秒首趟：带教学防翻车保护，15s 后无缝衔接常规循环。
 */
import type { FeedbackEvent, IRng, LevelId, PauseReason } from './Types';
import type { ILevelSession, LevelAction, LevelResult, LevelStartContext, RawLevelIncome } from './LevelContract';
import { integrateTimeMultiplier, VALID_TRIP_SECONDS } from './IncomeCalc';
import { STALL_PARAMS, SHOP_ITEM_MAP } from './GameConfig';

export type CrisisKind = 'lock' | 'mop' | 'boss_qte';
export type FirstTripHint = 'tap_phone' | 'mute' | 'boss_qte' | 'leave' | null;
export type PhoneCardKind = 'video' | 'redpacket' | 'loud_trap';

export interface PhoneFeedCard {
 id: number;
 kind: PhoneCardKind;
 themeIndex: number;
 title: string;
 claimed: boolean;
 trapElapsed: number;
 trapDuration: number;
}

export interface StallCrisis {
 id: number;
 kind: CrisisKind;
 elapsed: number;
 duration: number;
 /** lock 危机：顶住门闩进度 0~100 */
 lockProgress: number;
 /** boss_qte 危机：演技条指针 0~1 与方向 */
 qteCursor: number;
 qteDir: 1 | -1;
 tutorialProtected?: boolean;
}

export interface SpeakerAlert {
 elapsed: number;
 duration: number;
 tutorialProtected?: boolean;
}

const VIDEO_TITLES = [
 '🐱 橘猫翻车现场',
 '🍜 深夜碳水拉面',
 '🎮 残血极限反杀',
 '🏖️ 裸辞环游 Vlog',
 '🐶 萨摩耶拆家记',
 '☕ 咖啡拉花教学',
] as const;

export interface StallState {
 sessionId: string;
 tick: number;
 /** 手机连击蓄能槽 0~1（=0 不涨钱，>0 享 1.10~1.55/s） */
 combo: number;
 phoneCard: PhoneFeedCard;
 /** 是否正在按住活动腿脚（降腿麻，期间停止跳钱） */
 shaking: boolean;
 numb: number;
 headsetShieldLeft: number;
 speakerAlert: SpeakerAlert | null;
 noPaperAlert: boolean;
 /** 当前进行中的物理突发危机（lock / mop / boss_qte） */
 crisis: StallCrisis | null;
 isFirstTrip: boolean;
 firstTripHint: FirstTripHint;
 tutorialHintText: string | null;
 rawTimedIncome: number;
 rawEventBonus: number;
}

const TICK_SEC = STALL_PARAMS.tickMs / 1000;
const secToTicks = (sec: number): number => Math.max(1, Math.round(sec / TICK_SEC));

export class StallSession implements ILevelSession<StallState> {
 readonly levelId: LevelId = 'stall';
 readonly state: StallState;
 private readonly pauseSet = new Set<PauseReason>();
 get pauses(): ReadonlySet<PauseReason> { return this.pauseSet; }

 private readonly owned: ReadonlySet<string>;
 private crisisCooldown: number;
 private paperChecked = false;
 private flawlessRun = true;
 private nextId = 1;
 private cardSeq = 1;
 private fbSeq = 1;
 private feedback: FeedbackEvent[] = [];
 private result: LevelResult | null = null;
 private disposed = false;

 private ftSpeakerFired = false;
 private ftBossFired = false;
 private ftScriptDone = false;

 constructor(private readonly ctx: LevelStartContext, private readonly rng: IRng) {
  this.owned = ctx.ownedItemIds;
  const isFirst = Boolean(ctx.isFirstTrip);
  this.state = {
   sessionId: ctx.sessionId,
   tick: 0,
   combo: 0,
   phoneCard: this.makeCard('video'),
   shaking: false,
   numb: 0,
   headsetShieldLeft: this.owned.has('privacy_headset') ? 1 : 0,
   speakerAlert: null,
   noPaperAlert: false,
   crisis: null,
   isFirstTrip: isFirst,
   firstTripHint: isFirst ? 'tap_phone' : null,
   tutorialHintText: null,
   rawTimedIncome: 0,
   rawEventBonus: 0,
  };
  this.crisisCooldown = this.patrolTicks(secToTicks(STALL_PARAMS.firstVisitorDelaySec));
 }

 private makeCard(kind: PhoneCardKind): PhoneFeedCard {
  const themeIndex = Math.floor(this.rng.next() * VIDEO_TITLES.length);
  const title = kind === 'redpacket'
   ? '🧧 摸鱼群红包'
   : kind === 'loud_trap'
    ? '🔊 土味神曲外放！'
    : VIDEO_TITLES[themeIndex];
  return {
   id: this.cardSeq++,
   kind,
   themeIndex,
   title,
   claimed: false,
   trapElapsed: 0,
   trapDuration: secToTicks(STALL_PARAMS.loudTrapSwipeWindowSec),
  };
 }

 private nextPhoneCard(): PhoneFeedCard {
  const s = this.state;
  if (s.isFirstTrip && !this.ftScriptDone) {
   return this.makeCard(this.cardSeq === 3 ? 'redpacket' : 'video');
  }
  const r = this.rng.next();
  if (r < 0.22) return this.makeCard('redpacket');
  if (r < 0.40 && s.phoneCard.kind !== 'loud_trap') return this.makeCard('loud_trap');
  return this.makeCard('video');
 }

 private patrolTicks(baseTicks: number): number {
  return Math.max(10, Math.round(baseTicks / Math.max(0.2, this.ctx.patrolRateMultiplier)));
 }

 private randTicks(range: readonly [number, number]): number {
  const sec = range[0] + this.rng.next() * (range[1] - range[0]);
  return secToTicks(sec);
 }

 private randRange(range: readonly [number, number]): number {
  const [lo, hi] = range;
  return Math.round((lo + this.rng.next() * (hi - lo)) * 100) / 100;
 }

 private emit(partial: Omit<FeedbackEvent, 'id'>): void {
  this.feedback.push({ id: this.fbSeq++, ...partial });
 }

 private hasBlockingEvent(): boolean {
  const s = this.state;
  return Boolean(s.crisis || s.speakerAlert || s.noPaperAlert);
 }

 pause(reason: PauseReason): void {
  this.pauseSet.add(reason);
  this.state.shaking = false;
 }
 resume(reason: PauseReason): void { this.pauseSet.delete(reason); }
 isPaused(): boolean { return this.pauseSet.size > 0; }

 handleAction(action: LevelAction): void {
  if (this.disposed || this.result || this.isPaused()) return;
  switch (action.type) {
   case 'leave': this.leaveSafely(); break;
   case 'stall_tap_phone': this.tapPhone(); break;
   case 'stall_swipe_phone': this.swipePhone(); break;
   case 'stall_shake_start': this.startShake(); break;
   case 'stall_shake_end': this.state.shaking = false; break;
   case 'stall_mute': this.muteSpeaker(); break;
   case 'stall_paper': this.usePaper(); break;
   case 'stall_push_lock': this.pushLock(); break;
   case 'stall_kick_mop': this.kickMop(); break;
   case 'stall_boss_act': this.bossAct(); break;
   default: break;
  }
 }

 private tapPhone(): void {
  const s = this.state;
  if (this.hasBlockingEvent() || s.shaking) return;
  const card = s.phoneCard;
  if (card.kind === 'redpacket' && !card.claimed) {
   card.claimed = true;
   const bonus = this.randRange(STALL_PARAMS.redPacketBonusRange);
   s.rawEventBonus += bonus;
   s.combo = Math.min(1, s.combo + STALL_PARAMS.comboGainPerTap);
   this.emit({ sfx: 'coin', haptic: 'medium', toast: `🧧抢到红包 +￥${bonus.toFixed(0)}!` });
   return;
  }
  if (card.kind === 'loud_trap') {
   this.swipePhone();
   return;
  }
  s.combo = Math.min(1, s.combo + STALL_PARAMS.comboGainPerTap * 0.7);
  this.emit({ sfx: 'paper' });
 }

 private swipePhone(): void {
  const s = this.state;
  if (this.hasBlockingEvent() || s.shaking) return;
  const prev = s.phoneCard;
  if (prev.kind === 'loud_trap') {
   const bonus = this.randRange(STALL_PARAMS.eventBonusRange);
   s.rawEventBonus += bonus;
   s.combo = Math.min(1, s.combo + STALL_PARAMS.comboGainPerTap);
   s.phoneCard = this.nextPhoneCard();
   this.emit({ sfx: 'clean', haptic: 'light', toast: `⚡划走外放 +￥${bonus.toFixed(0)}` });
   return;
  }
  s.combo = Math.min(1, s.combo + STALL_PARAMS.comboGainPerTap);
  s.phoneCard = this.nextPhoneCard();
  this.emit({ sfx: 'paper' });
 }

 private startShake(): void {
  const s = this.state;
  if (this.hasBlockingEvent()) {
   s.shaking = false;
   return;
  }
  s.shaking = true;
 }

 private muteSpeaker(): void {
  const s = this.state;
  if (!s.speakerAlert) return;
  const isTutorial = Boolean(s.speakerAlert.tutorialProtected);
  s.speakerAlert = null;
  s.tutorialHintText = null;
  const bonus = isTutorial ? STALL_PARAMS.firstTripEventBonus : this.randRange(STALL_PARAMS.eventBonusRange);
  s.rawEventBonus += bonus;
  if (isTutorial && s.firstTripHint === 'mute') s.firstTripHint = 'tap_phone';
  this.emit({ sfx: 'clean', haptic: 'light', toast: `🤫静音! +￥${bonus.toFixed(0)}` });
 }

 private usePaper(): void {
  const s = this.state;
  if (!s.noPaperAlert) return;
  s.noPaperAlert = false;
  if (this.owned.has('tissue')) {
   s.rawEventBonus += STALL_PARAMS.tissueBonus;
   this.emit({ sfx: 'clean', toast: `🧻自带抽纸 +￥${STALL_PARAMS.tissueBonus}` });
  } else {
   s.rawEventBonus -= STALL_PARAMS.noTissuePenalty;
   this.flawlessRun = false;
   this.emit({ sfx: 'paper', toast: `🧾旧小票 -￥${STALL_PARAMS.noTissuePenalty}` });
  }
 }

 /** 危机 1：狂点顶住门板右侧金属门闩 */
 private pushLock(): void {
  const s = this.state;
  const c = s.crisis;
  if (!c || c.kind !== 'lock') return;
  c.lockProgress = Math.min(100, c.lockProgress + STALL_PARAMS.lockTapGain);
  this.emit({ sfx: 'paper', haptic: 'light' });
  if (c.lockProgress >= 100) {
   s.crisis = null;
   const bonus = this.randRange(STALL_PARAMS.eventBonusRange);
   s.rawEventBonus += bonus;
   this.emit({ sfx: 'clean', haptic: 'medium', toast: `🔒 门闩顶牢了！+￥${bonus.toFixed(0)}` });
  }
 }

 /** 危机 2：直接把门缝里伸进来的湿拖把划走踢出去 */
 private kickMop(): void {
  const s = this.state;
  const c = s.crisis;
  if (!c || c.kind !== 'mop') return;
  s.crisis = null;
  const bonus = this.randRange(STALL_PARAMS.eventBonusRange);
  s.rawEventBonus += bonus;
  this.emit({ sfx: 'clean', haptic: 'medium', toast: `🧹 踢走拖把！+￥${bonus.toFixed(0)}` });
 }

 /** 危机 3：老周门外查岗，指针落进绿色演技区一击装病糊弄 */
 private bossAct(): void {
  const s = this.state;
  const c = s.crisis;
  if (!c || c.kind !== 'boss_qte') return;
  const [lo, hi] = STALL_PARAMS.bossQteGreenRange;
  const inGreen = c.qteCursor >= lo && c.qteCursor <= hi;
  if (inGreen) {
   s.crisis = null;
   s.tutorialHintText = null;
   const bonus = c.tutorialProtected ? STALL_PARAMS.firstTripEventBonus : STALL_PARAMS.bossQteBonus;
   s.rawEventBonus += bonus;
   if (c.tutorialProtected && s.firstTripHint === 'boss_qte') s.firstTripHint = 'tap_phone';
   this.emit({ sfx: 'clean', haptic: 'medium', toast: `🤢 演技满分糊弄老周 +￥${bonus}` });
  } else {
   if (c.tutorialProtected) {
    s.tutorialHintText = '等白针滑进中间绿色区域再点！';
    this.emit({ sfx: 'failure', haptic: 'light' });
    return;
   }
   this.flawlessRun = false;
   this.fail('演技太假破音了！老周一听就不对劲，当场抓包！');
  }
 }

 private leaveSafely(): void {
  const s = this.state;
  if (s.crisis) {
   if (s.crisis.tutorialProtected) {
    s.tutorialHintText = '老周还在门外，先抓绿区装病糊弄他！';
    this.emit({ sfx: 'failure', haptic: 'light' });
    return;
   }
   this.fail(
    s.crisis.kind === 'boss_qte'
     ? '老周就在门口查岗，推门直接撞了个正着！'
     : s.crisis.kind === 'lock'
      ? '门外正拼命拧门锁呢，一开门撞个满怀！'
      : '湿拖把还卡在门缝里，一出门滑倒社死！',
   );
   return;
  }
  if (s.noPaperAlert) {
   this.fail('没纸危机还没处理就想跑路？当场社死！');
   return;
  }
  const durationSec = s.tick * TICK_SEC;
  this.result = {
   levelId: 'stall',
   outcome: 'escaped',
   durationSec,
   rawIncome: this.rawIncome(),
   flawless: this.flawlessRun,
   reasonText: durationSec >= VALID_TRIP_SECONDS
    ? '丝滑提裤子溜回工位！本趟有效摸鱼达成！'
    : '提前溜了…（未满 15 秒，收益打 5 折且不结算行情）',
  };
  this.emit({ sfx: 'success' });
 }

 private rawIncome(): RawLevelIncome {
  return {
   rawTimedIncome: this.state.rawTimedIncome,
   rawEventBonus: this.state.rawEventBonus,
   gearIncomeBonus: this.owned.has('privacy_headset') ? (SHOP_ITEM_MAP.get('privacy_headset')?.incomeBonus ?? 0) : 0,
  };
 }

 private fail(reason: string): void {
  if (this.result) return;
  this.flawlessRun = false;
  this.state.shaking = false;
  this.result = {
   levelId: 'stall',
   outcome: 'busted',
   durationSec: this.state.tick * TICK_SEC,
   rawIncome: this.rawIncome(),
   flawless: false,
   reasonText: reason,
  };
  this.emit({ sfx: 'failure', haptic: 'heavy' });
 }

 private spawnCrisis(forcedKind?: CrisisKind, tutorialProtected = false): void {
  const s = this.state;
  const kind: CrisisKind = forcedKind ?? (['lock', 'mop', 'boss_qte'] as CrisisKind[])[Math.floor(this.rng.next() * 3)];

  // 前台小妹人脉：保洁拖地自动放行
  if (!tutorialProtected && kind === 'mop' && this.owned.has('receptionist_milktea')) {
   this.emit({ sfx: 'clean', toast: '🥤前台打招呼，保洁绕过这间！' });
   return;
  }

  const nowSec = s.tick * TICK_SEC;
  const late = nowSec >= 30;
  const winSec = kind === 'lock'
   ? (late ? STALL_PARAMS.lockWindowLateSec : STALL_PARAMS.lockWindowSec)
   : kind === 'mop'
    ? (late ? STALL_PARAMS.mopWindowLateSec : STALL_PARAMS.mopWindowSec)
    : (late ? STALL_PARAMS.bossQteWindowLateSec : STALL_PARAMS.bossQteWindowSec);

  s.shaking = false;
  s.crisis = {
   id: this.nextId++,
   kind,
   elapsed: 0,
   duration: secToTicks(winSec),
   lockProgress: 20,
   qteCursor: 0.08,
   qteDir: 1,
   tutorialProtected,
  };
  this.emit({ sfx: 'foot', haptic: kind === 'boss_qte' ? 'medium' : 'light' });
 }

 private triggerSpeakerAlert(tutorialProtected = false): void {
  const s = this.state;
  if (!tutorialProtected && s.headsetShieldLeft > 0) {
   s.headsetShieldLeft--;
   const bonus = this.randRange(STALL_PARAMS.eventBonusRange);
   s.rawEventBonus += bonus;
   this.emit({ sfx: 'clean', haptic: 'light', toast: `🎧耳机挡住外放 +￥${bonus.toFixed(0)}` });
   return;
  }
  s.shaking = false;
  const winSec = this.owned.has('privacy_headset')
   ? STALL_PARAMS.headsetMuteWindowSec
   : STALL_PARAMS.speakerMuteWindowSec;
  s.speakerAlert = {
   elapsed: 0,
   duration: secToTicks(winSec),
   tutorialProtected,
  };
  this.emit({ sfx: 'failure', haptic: 'medium', toast: '🔊 快捂住手机！' });
 }

 step(ticks = 1): void {
  for (let n = 0; n < ticks; n++) {
   const s = this.state;
   if (this.disposed || this.isPaused() || this.result) return;
   const fromSec = s.tick * TICK_SEC;
   s.tick++;
   const toSec = s.tick * TICK_SEC;

   // 1. 纯操作驱动收益：不刷手机 / 活动腿脚 / 应对危机期间秒薪为 0
   const activeBrowsing = !s.shaking && !this.hasBlockingEvent() && s.combo > 0;
   const pay = activeBrowsing
    ? STALL_PARAMS.activeBasePayPerSec + s.combo * (STALL_PARAMS.activeMaxPayPerSec - STALL_PARAMS.activeBasePayPerSec)
    : STALL_PARAMS.idlePayPerSec;
   s.rawTimedIncome += pay * integrateTimeMultiplier(fromSec, toSec);

   // 2. 连击槽缓慢衰减（突发事件期间暂停衰减）
   if (!this.hasBlockingEvent() && s.combo > 0) {
    s.combo = Math.max(0, s.combo - STALL_PARAMS.comboDecayPerSec * TICK_SEC);
   }

   // 3. 活动腿脚降腿麻
   if (this.hasBlockingEvent()) s.shaking = false;
   if (s.shaking) {
    s.numb = Math.max(0, s.numb - STALL_PARAMS.legShakeNumbReliefPerSec * TICK_SEC);
   } else {
    const numbRate = (100 / STALL_PARAMS.numbFullSec) * (s.isFirstTrip && !this.ftScriptDone ? 0.4 : 1);
    s.numb = Math.min(100, s.numb + numbRate * TICK_SEC);
    if (s.numb >= 100) {
     this.fail('蹲太久双腿麻透站不起来，被同事架出厕所，当场社死！');
     return;
    }
   }

   // 4. 手机屏外放陷阱倒计时
   if (!this.hasBlockingEvent() && !s.shaking && s.phoneCard.kind === 'loud_trap') {
    s.phoneCard.trapElapsed++;
    if (s.phoneCard.trapElapsed >= s.phoneCard.trapDuration) {
     s.phoneCard = this.makeCard('video');
     this.triggerSpeakerAlert(false);
    }
   }

   // 5. 首趟脚本 vs 常规物理危机循环
   if (s.isFirstTrip && !this.ftScriptDone) {
    if (!this.ftSpeakerFired && toSec >= STALL_PARAMS.firstTripSpeakerAtSec) {
     this.ftSpeakerFired = true;
     s.firstTripHint = 'mute';
     this.triggerSpeakerAlert(true);
    } else if (!this.ftBossFired && !s.speakerAlert && toSec >= STALL_PARAMS.firstTripBossAtSec) {
     this.ftBossFired = true;
     s.firstTripHint = 'boss_qte';
     this.spawnCrisis('boss_qte', true);
    } else if (toSec >= STALL_PARAMS.firstTripLeaveHintAtSec && !s.speakerAlert && !s.crisis) {
     s.firstTripHint = 'leave';
     this.ftScriptDone = true;
     this.crisisCooldown = this.patrolTicks(secToTicks(7.5));
    }
   } else {
    if (!s.isFirstTrip && !this.paperChecked && toSec >= STALL_PARAMS.paperCrisisAtSec) {
     this.paperChecked = true;
     if (this.rng.next() < STALL_PARAMS.paperCrisisChance) {
      s.shaking = false;
      s.noPaperAlert = true;
      this.emit({ sfx: 'paper', toast: '🧻 卷纸用完了！' });
     }
    }
    if (!s.crisis && !s.speakerAlert) {
     if (--this.crisisCooldown <= 0) {
      this.spawnCrisis(undefined, false);
      this.crisisCooldown = this.patrolTicks(this.randTicks(STALL_PARAMS.visitorGapRange));
     }
    }
   }

   // 6. 外放警报倒计时
   if (s.speakerAlert) {
    if (s.speakerAlert.tutorialProtected) {
     s.speakerAlert.elapsed = Math.min(s.speakerAlert.duration - 1, s.speakerAlert.elapsed + 1);
     if (s.speakerAlert.elapsed >= s.speakerAlert.duration - 1) {
      s.tutorialHintText = '快点中间红色按钮捂住静音！';
     }
    } else {
     s.speakerAlert.elapsed++;
     if (s.speakerAlert.elapsed >= s.speakerAlert.duration) {
      s.speakerAlert = null;
      this.flawlessRun = false;
      this.spawnCrisis('boss_qte', false);
     }
    }
   }

   // 7. 3 种物理危机推进（lock 回滑 / boss_qte 指针摆动 / 超时判定）
   if (s.crisis) {
    const c = s.crisis;
    if (c.kind === 'lock') {
     c.lockProgress = Math.max(0, c.lockProgress - STALL_PARAMS.lockDrainPerSec * TICK_SEC);
    } else if (c.kind === 'boss_qte') {
     c.qteCursor += c.qteDir * STALL_PARAMS.bossQteSpeed * TICK_SEC;
     if (c.qteCursor >= 1) { c.qteCursor = 1; c.qteDir = -1; }
     else if (c.qteCursor <= 0) { c.qteCursor = 0; c.qteDir = 1; }
    }

    if (c.tutorialProtected) {
     c.elapsed = Math.min(c.duration - 1, c.elapsed + 1);
     if (c.elapsed >= c.duration - 1) {
      s.tutorialHintText = '白针进绿区时点 🤢 装肚子疼！';
     }
    } else {
     c.elapsed++;
     if (c.elapsed >= c.duration) {
      s.crisis = null;
      this.fail(
       c.kind === 'lock'
        ? '没顶住金属门闩！门被猛地拉开当场社死！'
        : c.kind === 'mop'
         ? '湿拖把直接捅到鞋面上，保洁推门当场社死！'
         : '半天没回声，老周敲门发现你在里面摸鱼！',
      );
      return;
     }
    }
   }
  }
 }

 getResult(): LevelResult | null { return this.result; }

 drainFeedback(): FeedbackEvent[] {
  const out = this.feedback;
  this.feedback = [];
  return out;
 }

 dispose(): void { this.disposed = true; }
}
