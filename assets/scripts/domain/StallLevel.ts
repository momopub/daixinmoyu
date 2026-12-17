/**
 * 《带薪摸鱼》第 1 关：1 号隔间（V2.1 完全体，Batch 2）。
 * 实现 ILevelSession：LevelStartContext 锁趟 + FixedStepClock 驱动 + IRng 注入 +
 * 时间倍率分段积分（0~15s 1.0x / 15~30s 1.6x / 30s+ 2.5x）+ handleAction 统一入口。
 * 只汇报原始收益（RawLevelIncome），最终折算由 IncomeCalc.calcLevelIncome 统一完成。
 * V2.1 三大痛点修复：① 活动脚踝 3 秒冷却；② 门缝只画鞋子视觉特征（视图层去身份文字）；
 * ③ 3 类访客各 3 组话术、真随机访客、每次随机打乱正确答案位置。
 * 纯 TypeScript，零引擎依赖。
 */
import type { FeedbackEvent, IRng, LevelId, PauseReason } from './Types';
import type { ILevelSession, LevelAction, LevelResult, LevelStartContext, RawLevelIncome } from './LevelContract';
import { integrateTimeMultiplier, VALID_TRIP_SECONDS } from './IncomeCalc';
import { STALL_PARAMS, SHOP_ITEM_MAP } from './GameConfig';

export type ShoeType = 'boss' | 'colleague' | 'cleaner';

export interface VisitorOption {
 text: string;
 correct: boolean;
 reply: string;
}

export interface DoorVisitor {
 id: number;
 shoe: ShoeType;
 line: string;
 /** 已随机打乱顺序的 3 个应答选项 */
 options: VisitorOption[];
 elapsed: number;
 duration: number;
}

export interface StallState {
 sessionId: string;
 /** 已推进 tick 数（tickMs=20 → durationSec = tick * 0.02） */
 tick: number;
 browsing: boolean;
 numb: number;
 /** 活动脚踝剩余冷却（tick） */
 stretchCooldownTicks: number;
 speakerAlert: null | { elapsed: number; duration: number; text: string };
 noPaperAlert: boolean;
 visitor: DoorVisitor | null;
 feedText: string;
 /** HUD 实时预览：本趟原始收益（未乘阶段/热点/折扣） */
 rawTimedIncome: number;
 rawEventBonus: number;
}

/* ============ 3 类访客 × 3 组话术（V2.1 痛点③） ============ */
interface DialogueSet { line: string; correct: VisitorOption; wrong: [VisitorOption, VisitorOption]; }

const BOSS_SETS: readonly DialogueSet[] = [
 {
  line: '门外传来声音：“小王在里面吗？刚群里那个表急着要！”',
  correct: { text: '“嘶…吃坏肚子了，马上好！”', correct: true, reply: '老板：“行吧注意身体，表我先找小李弄！”' },
  wrong: [
   { text: '“催什么催，没看在忙吗！”', correct: false, reply: '' },
   { text: '“我在里面睡午觉呢！”', correct: false, reply: '' },
  ],
 },
 {
  line: '门外传来两声不轻不重的敲门：“里面谁啊？半小时了，出来对下季度 OKR。”',
  correct: { text: '“老周我肚子绞痛，缓两分钟就回！”', correct: true, reply: '老板：“啧，年轻人肠胃不行啊，去吧去吧。”' },
  wrong: [
   { text: '“OKR 是什么？没听说过！”', correct: false, reply: '' },
   { text: '“您先对，我隔着门听着呢！”', correct: false, reply: '' },
  ],
 },
 {
  line: '门外皮鞋声停住：“这隔间怎么反锁这么久？公司厕所是给你办公的？”',
  correct: { text: '“抱歉老板，中午外卖不太干净…”', correct: true, reply: '老板：“行了行了，注意点，别占着坑不干活。”' },
  wrong: [
   { text: '“我在思考公司战略！”', correct: false, reply: '' },
   { text: '“马上辞职，别管我！”', correct: false, reply: '' },
  ],
 },
];

const COLLEAGUE_SETS: readonly DialogueSet[] = [
 {
  line: '有人疯狂晃门把手：“兄弟快点啊，我真的憋不住了！”',
  correct: { text: '“咳嗽两声：里面有人！”', correct: true, reply: '同事：“行行行，那我去楼上那间！”' },
  wrong: [
   { text: '“在帮老板改重要方案呢！”', correct: false, reply: '' },
   { text: '沉默不语装死', correct: false, reply: '' },
  ],
 },
 {
  line: '隔壁传来敲墙声：“哥们儿，带纸了吗？顺便问下你还要多久？”',
  correct: { text: '“快了快了，纸我这儿也没有，你问问保洁！”', correct: true, reply: '同事：“好嘞，谢了兄弟！”' },
  wrong: [
   { text: '“纸有，拿你工牌来换！”', correct: false, reply: '' },
   { text: '“我在开电话会，勿扰！”', correct: false, reply: '' },
  ],
 },
 {
  line: '门外急促脚步：“1 号间的朋友，楼下奶茶拼单差你一个，出不出来？”',
  correct: { text: '“帮我带一杯，钱转你了，我先蹲会儿！”', correct: true, reply: '同事：“懂你，老规矩少糖去冰！”' },
  wrong: [
   { text: '“举报你上班买奶茶！”', correct: false, reply: '' },
   { text: '“什么奶茶？我在见客户！”', correct: false, reply: '' },
  ],
 },
];

const CLEANER_SETS: readonly DialogueSet[] = [
 {
  line: '门外响起拖把声：“小伙子，我要进来拖地收垃圾咯！”',
  correct: { text: '“阿姨稍等两分钟马上就好！”', correct: true, reply: '保洁阿姨：“好好，不急哈，你慢慢来！”' },
  wrong: [
   { text: '“别敲了，我在打电话！”', correct: false, reply: '' },
   { text: '“今天不用拖了！”', correct: false, reply: '' },
  ],
 },
 {
  line: '门外推车轱辘声停住：“里面有人伐？垃圾桶要清空了哦。”',
  correct: { text: '“有人有人，阿姨您先忙别间！”', correct: true, reply: '保洁阿姨：“晓得咯，等下来收。”' },
  wrong: [
   { text: '“垃圾桶我自己会倒！”', correct: false, reply: '' },
   { text: '“您直接进来吧没关系！”', correct: false, reply: '' },
  ],
 },
 {
  line: '拖把杆碰到门板：“检查卫生咯，里面没人我就开门了？”',
  correct: { text: '“有人！马上就好，麻烦阿姨等等！”', correct: true, reply: '保洁阿姨：“哦哟有人啊，那你快点哦。”' },
  wrong: [
   { text: '“卫生我很满意，走吧！”', correct: false, reply: '' },
   { text: '（继续沉默刷手机）', correct: false, reply: '' },
  ],
 },
];

const FEED_TOPICS = [
 '热搜：打工人带薪如厕年均多赚2000元',
 '吃瓜：隔壁组产品经理又和前端吵起来了',
 '刷到搞笑猫片，差点笑出声…',
 '朋友圈：老板转发了《把公司当成家》',
 '摸鱼计算器：今天已经回本一杯奶茶了！',
];

const TICK_SEC = STALL_PARAMS.tickMs / 1000;
const secToTicks = (s: number) => Math.round(s / TICK_SEC);

export class StallSession implements ILevelSession<StallState> {
 readonly levelId: LevelId = 'stall';
 readonly state: StallState;
 private readonly pauseSet = new Set<PauseReason>();
 private readonly owned: ReadonlySet<string>;
 private nextId = 1;
 private feedbackSeq = 0;
 private feedback: FeedbackEvent[] = [];
 private visitorCooldown: number;
 private speakerCooldown: number;
 private paperChecked = false;
 private result: LevelResult | null = null;
 private disposed = false;
 /** 全程零翻车零风险失误（答错/漏接/超时/无纸扣款均破坏） */
 private flawlessRun = true;

 constructor(private readonly ctx: LevelStartContext, private readonly rng: IRng) {
  this.owned = ctx.ownedItemIds;
  this.state = {
   sessionId: ctx.sessionId,
   tick: 0,
   browsing: true,
   numb: 0,
   stretchCooldownTicks: 0,
   speakerAlert: null,
   noPaperAlert: false,
   visitor: null,
   feedText: '刚进 1 号隔间，信号满格，开始带薪摸鱼…',
   rawTimedIncome: 0,
   rawEventBonus: 0,
  };
  this.visitorCooldown = this.patrolTicks(secToTicks(STALL_PARAMS.firstVisitorDelaySec));
  this.speakerCooldown = this.randTicks(STALL_PARAMS.speakerGapRange);
 }

 get pauses(): ReadonlySet<PauseReason> { return this.pauseSet; }

 private randTicks(range: readonly [number, number]): number {
  return secToTicks(range[0] + this.rng.next() * (range[1] - range[0]));
 }

 /** 巡逻频率缩放：间隔 ÷ patrolRateMultiplier（怀疑度越高访客越勤；热点 0.85x 更稀疏） */
 private patrolTicks(rawTicks: number): number {
  return Math.max(1, Math.round(rawTicks / Math.max(0.1, this.ctx.patrolRateMultiplier)));
 }

 private emit(ev: Omit<FeedbackEvent, 'id'>): void {
  this.feedback.push({ id: ++this.feedbackSeq, ...ev });
 }

 private randEventBonus(): number {
  const [lo, hi] = STALL_PARAMS.eventBonusRange;
  return lo + this.rng.next() * (hi - lo);
 }

 /* ---- ILevelSession：暂停 ---- */
 pause(reason: PauseReason): void { this.pauseSet.add(reason); }
 resume(reason: PauseReason): void { this.pauseSet.delete(reason); }
 isPaused(): boolean { return this.pauseSet.size > 0; }

 /* ---- ILevelSession：统一操作入口 ---- */
 handleAction(action: LevelAction): void {
  if (this.disposed || this.result || this.isPaused()) return;
  switch (action.type) {
   case 'leave': this.leaveSafely(); break;
   case 'stall_toggle_browse': this.toggleBrowse(action.active); break;
   case 'stall_stretch': this.stretchLegs(); break;
   case 'stall_mute': this.muteSpeaker(); break;
   case 'stall_paper': this.usePaper(); break;
   case 'stall_answer': this.answerVisitor(action.optionIndex); break;
   default: break; // 其他关 Action 在第 1 关内静默忽略
  }
 }

 private toggleBrowse(active?: boolean): void {
  const s = this.state;
  s.browsing = active ?? !s.browsing;
  s.feedText = s.browsing ? '继续刷手机，摸鱼收益翻倍中…' : '收起手机闭目养神中…';
  this.emit({ sfx: 'paper' });
 }

 private stretchLegs(): void {
  const s = this.state;
  if (s.stretchCooldownTicks > 0) {
   s.feedText = `脚踝刚活动过，再等 ${(s.stretchCooldownTicks * TICK_SEC).toFixed(1)} 秒…`;
   return;
  }
  s.numb = Math.max(0, s.numb - STALL_PARAMS.stretchRelief);
  s.stretchCooldownTicks = secToTicks(STALL_PARAMS.stretchCooldownSec);
  s.feedText = '悄悄活动了下脚踝，腿麻缓解了不少！';
  this.emit({ sfx: 'clean' });
 }

 private muteSpeaker(): void {
  const s = this.state;
  if (!s.speakerAlert) return;
  s.speakerAlert = null;
  const bonus = this.randEventBonus();
  s.rawEventBonus += bonus;
  s.feedText = `极限捂住手机喇叭！虚惊一场 +￥${bonus.toFixed(2)}`;
  this.emit({ sfx: 'clean', haptic: 'light' });
 }

 private usePaper(): void {
  const s = this.state;
  if (!s.noPaperAlert) return;
  s.noPaperAlert = false;
  if (this.owned.has('tissue')) {
   s.rawEventBonus += STALL_PARAMS.tissueBonus;
   s.feedText = '还好包里自带了抽纸，从容化解危机！';
  } else {
   s.rawEventBonus -= STALL_PARAMS.noTissuePenalty;
   this.flawlessRun = false;                       // 无纸将就算风险失误
   s.feedText = '翻兜掏出一张旧超市小票将就…（摸鱼心痛）';
  }
  this.emit({ sfx: 'paper' });
 }

 private answerVisitor(optionIdx: number): void {
  const s = this.state;
  const v = s.visitor;
  if (!v) return;
  const opt = v.options[optionIdx];
  if (!opt) return;
  s.visitor = null;
  if (opt.correct) {
   const bonus = this.randEventBonus();
   s.rawEventBonus += bonus;
   s.feedText = `${opt.reply}（成功打发 +￥${bonus.toFixed(2)}）`;
   this.emit({ sfx: 'clean' });
  } else {
   this.flawlessRun = false;
   const who = v.shoe === 'boss' ? '老板' : v.shoe === 'colleague' ? '急躁同事' : '保洁阿姨';
   this.fail(`门外是${who}！你回了一句“${opt.text}”，当场社死被盯上！`);
  }
 }

 private leaveSafely(): void {
  const s = this.state;
  if (s.visitor && s.visitor.shoe === 'boss') {
   this.fail('老板黑皮鞋就堵在门口呢，你这时候推门出去直接撞了个正着！');
   return;
  }
  if (s.noPaperAlert) {
   this.fail('纸还没解决呢就想提裤子跑路？社死预警！');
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
   // 防窥膜耳机套装：第 1 关收益加成（数值单源于 GameConfig 商品表）
   gearIncomeBonus: this.owned.has('privacy_headset') ? (SHOP_ITEM_MAP.get('privacy_headset')?.incomeBonus ?? 0) : 0,
  };
 }

 private fail(reason: string): void {
  if (this.result) return;
  this.flawlessRun = false;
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

 /* ---- 访客生成：真随机类型 + 随机话术组 + 打乱选项（V2.1 痛点③） ---- */
 private spawnVisitor(forcedBoss = false): void {
  const s = this.state;
  const shoe: ShoeType = forcedBoss ? 'boss'
   : (['boss', 'colleague', 'cleaner'] as ShoeType[])[Math.floor(this.rng.next() * 3)];
  // 前台小妹人脉：保洁自动放行（不生成访客，直接播报）
  if (shoe === 'cleaner' && this.owned.has('receptionist_milktea')) {
   s.feedText = '保洁阿姨来了——前台小妹帮忙打了招呼，自动放行！';
   this.emit({ sfx: 'clean' });
   return;
  }
  const sets = shoe === 'boss' ? BOSS_SETS : shoe === 'colleague' ? COLLEAGUE_SETS : CLEANER_SETS;
  const set = sets[Math.floor(this.rng.next() * sets.length)];
  // Fisher-Yates 打乱正确答案位置
  const options = [set.correct, ...set.wrong];
  for (let i = options.length - 1; i > 0; i--) {
   const j = Math.floor(this.rng.next() * (i + 1));
   [options[i], options[j]] = [options[j], options[i]];
  }
  s.visitor = {
   id: this.nextId++,
   shoe,
   line: set.line,
   options,
   elapsed: 0,
   duration: secToTicks(STALL_PARAMS.visitorAnswerWindowSec),
  };
  this.emit({ sfx: 'foot', haptic: shoe === 'boss' ? 'medium' : 'light' });
 }

 /* ---- ILevelSession：固定步长推进（由 FixedStepClock 驱动） ---- */
 step(ticks = 1): void {
  for (let n = 0; n < ticks; n++) {
   const s = this.state;
   if (this.disposed || this.isPaused() || this.result) return;
   const fromSec = s.tick * TICK_SEC;
   s.tick++;
   const toSec = s.tick * TICK_SEC;

   // 1. 原始收益：基础秒薪 × 时间倍率分段积分（0~15s 1.0x / 15~30s 1.6x / 30s+ 2.5x）
   const pay = s.browsing ? STALL_PARAMS.browsePayPerSec : STALL_PARAMS.idlePayPerSec;
   s.rawTimedIncome += pay * integrateTimeMultiplier(fromSec, toSec);

   if (s.browsing && s.tick % 220 === 0) {
    s.feedText = FEED_TOPICS[Math.floor(this.rng.next() * FEED_TOPICS.length)];
   }

   // 2. 脚踝冷却递减
   if (s.stretchCooldownTicks > 0) s.stretchCooldownTicks--;

   // 3. 腿麻累积（V2.1 无脚凳道具，固定速率）
   s.numb = Math.min(100, s.numb + (100 / STALL_PARAMS.numbFullSec) * TICK_SEC);
   if (s.numb >= 100) {
    this.fail('蹲太久双腿彻底麻透站不起来，最后被同事架出厕所，当场社死！');
    return;
   }

   // 4. 突发手机外放（防窥膜耳机套装免疫；仅刷手机时）
   const headset = this.owned.has('privacy_headset');
   if (s.browsing && !headset && !s.speakerAlert && !s.visitor) {
    if (--this.speakerCooldown <= 0) {
     s.speakerAlert = { elapsed: 0, duration: secToTicks(STALL_PARAMS.speakerMuteWindowSec), text: '🔊 手机突然跳出最大音量广告！' };
     this.speakerCooldown = this.randTicks(STALL_PARAMS.speakerGapRange);
     this.emit({ sfx: 'failure', haptic: 'medium', toast: '快捂住手机！' });
    }
   }
   if (s.speakerAlert) {
    s.speakerAlert.elapsed++;
    if (s.speakerAlert.elapsed >= s.speakerAlert.duration) {
     s.speakerAlert = null;
     this.flawlessRun = false;                     // 外放漏接算风险失误
     s.feedText = '外放声震天响！糟糕，把老板引过来了！';
     this.spawnVisitor(true);
    }
   }

   // 5. 没纸危机（每趟至多一次，约 14 秒，50% 概率；自带抽纸从容化解）
   if (!this.paperChecked && toSec >= STALL_PARAMS.paperCrisisAtSec) {
    this.paperChecked = true;
    if (this.rng.next() < STALL_PARAMS.paperCrisisChance) {
     s.noPaperAlert = true;
     this.emit({ sfx: 'paper', toast: '卷纸用完了！' });
    }
   }

   // 6. 门外访客（真随机间隔 × 巡逻频率倍率：怀疑度加速 / 热点减速）
   if (!s.visitor && !s.speakerAlert) {
    if (--this.visitorCooldown <= 0) {
     this.spawnVisitor(false);
     this.visitorCooldown = this.patrolTicks(this.randTicks(STALL_PARAMS.visitorGapRange));
    }
   } else if (s.visitor) {
    s.visitor.elapsed++;
    if (s.visitor.elapsed >= s.visitor.duration) {
     const v = s.visitor;
     s.visitor = null;
     this.fail(v.shoe === 'boss' ? '半天没回声，老板推门发现你躲在厕所刷手机！' : '半天没吱声，外面以为里面没人晕倒了直接叫来保安！');
     return;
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