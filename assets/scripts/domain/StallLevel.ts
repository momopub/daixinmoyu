/** 《带薪摸鱼》第1关：1号隔间 - 纯TS领域逻辑，零引擎依赖 */
export type ShoeType = 'boss' | 'colleague' | 'cleaner';
export type PauseReason = 'menu' | 'background' | 'focus' | 'orientation' | 'loading' | 'stall' | 'fatal';

export interface DoorVisitor {
 id: number;
 shoe: ShoeType;
 line: string;
 options: { text: string; correct: boolean; reply: string }[];
 elapsed: number;
 duration: number;
}

export interface GearState {
 earphone: boolean;   // 单边蓝牙耳机：防外放
 tissue: boolean;     // 自带抽纸：防没纸危机
 stool: boolean;      // 折叠垫脚凳：减缓腿麻
 privacyFilm: boolean;// 防窥膜：刷手机收益+50%
}

export interface StallState {
 sessionId: string;
 round: number;       // 今日第几趟摸鱼
 tick: number;
 earned: number;      // 本趟已赚带薪工资（元）
 totalMoney: number;  // 账户总摸鱼工资（元）
 browsing: boolean;   // 是否正在刷手机
 numb: number;        // 腿麻度 0..100
 speakerAlert: null | { elapsed: number; duration: number; text: string };
 noPaperAlert: boolean;
 visitor: DoorVisitor | null;
 gear: GearState;
 feedText: string;
 pauses: PauseReason[];
 result: null | { kind: 'success' | 'failure'; reason: string; earned: number };
 events: { id: number; type: string; detail: string }[];
}

export const STALL_RULES = {
 tickMs: 20,
 basePayPerTick: 0.012,    // ￥0.60/秒
 browsePayPerTick: 0.028,  // ￥1.40/秒
 baseNumbPerTick: 0.042,   // ~47秒满腿麻（有脚凳减半）
 speakerDuration: 95,      // 1.9秒内捂住手机
 visitorDuration: 260,     // 5.2秒内看鞋应对
} as const;

const FEED_TOPICS = [
 '热搜：打工人带薪如厕年均多赚2000元',
 '吃瓜：隔壁组产品经理又和前端吵起来了',
 '刷到搞笑猫片，差点笑出声…',
 '朋友圈：老板转发了《把公司当成家》',
 '摸鱼计算器：今天已经回本一杯奶茶了！',
];

export class StallSession {
 readonly state: StallState;
 private nextId = 1;
 private eventSeq = 0;
 private visitorCooldown = 220;
 private speakerCooldown = 170;
 private paperChecked = false;
 private disposed = false;

 constructor(sessionId: string, totalMoney = 0, round = 1, gear: Partial<GearState> = {}) {
  this.state = {
   sessionId,
   round,
   tick: 0,
   earned: 0,
   totalMoney,
   browsing: true,
   numb: 0,
   speakerAlert: null,
   noPaperAlert: false,
   visitor: null,
   gear: {
    earphone: !!gear.earphone,
    tissue: !!gear.tissue,
    stool: !!gear.stool,
    privacyFilm: !!gear.privacyFilm,
   },
   feedText: '刚进 1 号隔间，信号满格，开始带薪摸鱼…',
   pauses: [],
   result: null,
   events: [],
  };
 }

 private emit(type: string, detail = ''): void {
  this.state.events.push({ id: ++this.eventSeq, type, detail });
  if (this.state.events.length > 40) this.state.events.shift();
 }

 pause(reason: PauseReason): void {
  if (!this.state.pauses.includes(reason)) this.state.pauses.push(reason);
 }

 resume(reason: PauseReason): void {
  this.state.pauses = this.state.pauses.filter(r => r !== reason);
 }

 dispose(): void {
  this.disposed = true;
 }

 toggleBrowse(active?: boolean): void {
  if (this.disposed || this.state.result || this.state.pauses.length) return;
  this.state.browsing = active ?? !this.state.browsing;
  this.state.feedText = this.state.browsing ? '继续刷手机，摸鱼收益翻倍中…' : '收起手机闭目养神中…';
  this.emit('paper');
 }

 stretchLegs(): void {
  if (this.disposed || this.state.result || this.state.pauses.length) return;
  this.state.numb = Math.max(0, this.state.numb - 32);
  this.state.feedText = '悄悄活动了下脚踝，腿麻缓解了不少！';
  this.emit('stretch');
 }

 muteSpeaker(): boolean {
  if (this.disposed || this.state.result || this.state.pauses.length || !this.state.speakerAlert) return false;
  this.state.speakerAlert = null;
  this.state.earned += 2.5;
  this.state.feedText = '极限捂住手机喇叭！虚惊一场 +￥2.50';
  this.emit('mute');
  return true;
 }

 usePaper(): boolean {
  if (this.disposed || this.state.result || this.state.pauses.length || !this.state.noPaperAlert) return false;
  this.state.noPaperAlert = false;
  if (this.state.gear.tissue) {
   this.state.earned += 2.0;
   this.state.feedText = '还好包里自带了抽纸，从容化解危机！';
  } else {
   this.state.earned = Math.max(0, this.state.earned - 3.0);
   this.state.feedText = '翻兜掏出一张旧超市小票将就…（摸鱼心痛 -￥3.00）';
  }
  this.emit('paper');
  return true;
 }

 answerVisitor(optionIdx: number): boolean {
  const v = this.state.visitor;
  if (this.disposed || this.state.result || this.state.pauses.length || !v) return false;
  const opt = v.options[optionIdx];
  if (!opt) return false;
  this.state.visitor = null;
  if (opt.correct) {
   this.state.earned += 4.0;
   this.state.feedText = `${opt.reply}（成功打发，奖金 +￥4.00）`;
   this.emit('pass');
  } else {
   this.fail(`门外是${v.shoe === 'boss' ? '老板' : v.shoe === 'colleague' ? '急躁同事' : '保洁阿姨'}！你回了一句“${opt.text}”，当场社死被盯上！`);
  }
  return true;
 }

 leaveSafely(): void {
  if (this.disposed || this.state.result || this.state.pauses.length) return;
  const s = this.state;
  if (s.visitor && s.visitor.shoe === 'boss') {
   this.fail('老板黑皮鞋就堵在门口呢，你这时候推门出去直接撞了个正着！');
   return;
  }
  if (s.noPaperAlert) {
   this.fail('纸还没解决呢就想提裤子跑路？社死预警！');
   return;
  }
  const finalEarned = Math.round(s.earned * 100) / 100;
  s.totalMoney = Math.round((s.totalMoney + finalEarned) * 100) / 100;
  s.result = {
   kind: 'success',
   reason: `丝滑提裤子溜回工位！本趟稳稳赚到 ￥${finalEarned.toFixed(2)} 带薪工资！`,
   earned: finalEarned,
  };
  this.emit('success');
 }

 private spawnVisitor(forcedBoss = false): void {
  const s = this.state;
  const pickIdx = (this.nextId + s.tick + s.round) % 3;
  const shoe: ShoeType = forcedBoss ? 'boss' : (['boss', 'colleague', 'cleaner'] as ShoeType[])[pickIdx];
  const dur = Math.max(165, STALL_RULES.visitorDuration - (s.round - 1) * 18);

  if (shoe === 'boss') {
   s.visitor = {
    id: this.nextId++,
    shoe: 'boss',
    line: '门外传来声音：“小王在里面吗？刚群里那个表急着要！”',
    options: [
     { text: '“嘶…吃坏肚子了，马上好！”', correct: true, reply: '老板：“行吧注意身体，表我先找小李弄！”' },
     { text: '“催什么催，没看在忙吗！”', correct: false, reply: '' },
     { text: '“我在里面睡午觉呢！”', correct: false, reply: '' },
    ],
    elapsed: 0,
    duration: dur,
   };
  } else if (shoe === 'colleague') {
   s.visitor = {
    id: this.nextId++,
    shoe: 'colleague',
    line: '有人疯狂晃门把手：“兄弟快点啊，我真的憋不住了！”',
    options: [
     { text: '“咳嗽两声：里面有人！”', correct: true, reply: '同事：“行行行，那我去楼上那间！”' },
     { text: '“在帮老板改重要方案呢！”', correct: false, reply: '' },
     { text: '沉默不语装死', correct: false, reply: '' },
    ],
    elapsed: 0,
    duration: dur,
   };
  } else {
   s.visitor = {
    id: this.nextId++,
    shoe: 'cleaner',
    line: '门外响起拖把声：“小伙子，我要进来拖地收垃圾咯！”',
    options: [
     { text: '“阿姨稍等两分钟马上就好！”', correct: true, reply: '保洁阿姨：“好好，不急哈，你慢慢来！”' },
     { text: '“别敲了，我在打电话！”', correct: false, reply: '' },
     { text: '“今天不用拖了！”', correct: false, reply: '' },
    ],
    elapsed: 0,
    duration: dur,
   };
  }
  this.emit('knock', shoe);
 }

 private fail(reason: string): void {
  const s = this.state;
  if (s.result) return;
  // 就算翻车，安慰保留一半基础摸鱼费
  const kept = Math.round(s.earned * 0.4 * 100) / 100;
  s.totalMoney = Math.round((s.totalMoney + kept) * 100) / 100;
  s.result = { kind: 'failure', reason, earned: kept };
  this.emit('failure', reason);
 }

 step(ticks = 1): void {
  for (let n = 0; n < ticks; n++) {
   const s = this.state;
   if (this.disposed || s.pauses.length || s.result) return;
   s.tick++;

   // 1. 带薪工资累积
   let pay = s.browsing ? STALL_RULES.browsePayPerTick : STALL_RULES.basePayPerTick;
   if (s.browsing && s.gear.privacyFilm) pay *= 1.5;
   s.earned += pay;

   if (s.browsing && s.tick % 220 === 0) {
    s.feedText = FEED_TOPICS[(s.tick / 220 + s.round) % FEED_TOPICS.length];
   }

   // 2. 腿麻累积
   const numbRate = STALL_RULES.baseNumbPerTick * (s.gear.stool ? 0.5 : 1);
   s.numb = Math.min(100, s.numb + numbRate);
   if (s.numb >= 100) {
    this.fail('蹲太久双腿彻底麻透站不起来，最后被同事架出厕所，当场社死！');
    return;
   }

   // 3. 突发手机外放（未戴蓝牙耳机且正在刷手机时）
   if (s.browsing && !s.gear.earphone && !s.speakerAlert && !s.visitor) {
    if (--this.speakerCooldown <= 0) {
     s.speakerAlert = { elapsed: 0, duration: STALL_RULES.speakerDuration, text: '🔊 手机突然跳出最大音量广告！' };
     this.speakerCooldown = Math.max(150, 260 - s.round * 20);
     this.emit('speaker');
    }
   }
   if (s.speakerAlert) {
    s.speakerAlert.elapsed++;
    if (s.speakerAlert.elapsed >= s.speakerAlert.duration) {
     s.speakerAlert = null;
     s.feedText = '外放声震天响！糟糕，把老板引过来了！';
     this.spawnVisitor(true);
    }
   }

   // 4. 低概率突发没纸危机（约第 14 秒触发一次）
   if (!this.paperChecked && s.tick >= 700) {
    this.paperChecked = true;
    if (s.round >= 2 || (s.tick % 2 === 0)) {
     s.noPaperAlert = true;
     this.emit('paper-empty');
    }
   }

   // 5. 门外敲门来访
   if (!s.visitor && !s.speakerAlert) {
    if (--this.visitorCooldown <= 0) {
     this.spawnVisitor(false);
     this.visitorCooldown = Math.max(150, 280 - s.round * 25);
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
}

export class StallClock {
 private accumulator = 0;
 constructor(private session: StallSession) {}
 frame(seconds: number): void {
  if (this.session.state.pauses.length || this.session.state.result) { this.accumulator = 0; return; }
  if (!Number.isFinite(seconds) || seconds < 0 || seconds > 0.100001) { this.session.pause('stall'); this.accumulator = 0; return; }
  this.accumulator += seconds * 1000;
  let steps = 0;
  while (this.accumulator + 0.00001 >= STALL_RULES.tickMs && steps < 5) {
   this.accumulator -= STALL_RULES.tickMs;
   this.session.step();
   steps++;
  }
  if (this.accumulator >= STALL_RULES.tickMs) { this.session.pause('stall'); this.accumulator = 0; }
 }
 reset(): void { this.accumulator = 0; }
}
