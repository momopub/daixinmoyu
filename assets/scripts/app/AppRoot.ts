/**
 * AppRoot（Batch 2 最小适配）：驱动新版 StallSession（ILevelSession）+ StallView（IScreenView）。
 * 本批仅保持"第 1 关可编译运行"的最小胶水：
 * - GameProfile 承接账户与 8 步结算管线（Batch 1 已验收的经济大脑首次接线）；
 * - FixedStepClock 驱动固定步长；Platform.bind 旧兼容包装（Batch 3 切 bindLifecycle）；
 * - View 回调统一上抛，此处调用 domain 变更；音效沿用现有加载逻辑（Batch 3 换 AudioManager）。
 * 工位/股市/刮卡 UI 属 Batch 3，本批不实现。
 */
import { _decorator, Component, AudioClip, AudioSource, Canvas, view, ResolutionPolicy, input, Input, EventTouch, Color, resources } from 'cc';
import { StallSession } from '../domain/StallLevel';
import type { StallSnapshot } from '../presentation/StallView';
import { GameProfile, parseSaveEnvelope } from '../domain/GameProfile';
import { FixedStepClock } from '../domain/Clock';
import { defaultRng } from '../domain/Types';
import type { PauseReason } from '../domain/Types';
import type { LevelStartContext } from '../domain/LevelContract';
import { STALL_PARAMS, SAVE_KEY } from '../domain/GameConfig';
import { Platform } from '../platform/Platform';
import { StallView } from '../presentation/StallView';

const { ccclass } = _decorator;

@ccclass('AppRoot')
export class AppRoot extends Component {
 private platform = new Platform();
 private profile = new GameProfile(defaultRng);
 private display!: StallView;
 private session!: StallSession;
 private clock!: FixedStepClock;
 private ctx!: LevelStartContext;
 private serial = 0;
 private dead = false;
 private finalCash: number | null = null;
 private sounds: Record<string, AudioClip> = {};
 private audio!: AudioSource;

 start(): void {
  view.setDesignResolutionSize(720, 1280, ResolutionPolicy.SHOW_ALL);
  const camera = this.node.getComponent(Canvas)?.cameraComponent;
  if (camera) camera.clearColor = new Color('#EDE6DA');
  this.audio = this.node.addComponent(AudioSource);
  // 读取存档（v1/损坏自动兜底，Batch 1 已验收）
  this.profile = new GameProfile(defaultRng, parseSaveEnvelope(this.platform.loadStorage(SAVE_KEY)));
  this.platform.bind(reason => this.pause(reason), () => this.layout());
  input.on(Input.EventType.TOUCH_START, this.onStart, this);
  input.on(Input.EventType.TOUCH_END, this.onEnd, this);
  input.on(Input.EventType.TOUCH_CANCEL, this.onCancel, this);
  this.initGame();
 }

 private async initGame(): Promise<void> {
  await Promise.all(
   ['foot', 'paper', 'cup', 'clean', 'success', 'failure'].map(
    id => new Promise<void>(resolve => {
     resources.load('audio/' + id, AudioClip, (e, a) => {
      if (!e && a) this.sounds[id] = a;
      resolve();
     });
    }),
   ),
  );
  if (this.dead) return;
  this.display = new StallView(this.node, {
   onBrowseToggle: () => this.session?.handleAction({ type: 'stall_toggle_browse' }),
   onStretch: () => this.session?.handleAction({ type: 'stall_stretch' }),
   onMute: () => this.session?.handleAction({ type: 'stall_mute' }),
   onPaper: () => this.session?.handleAction({ type: 'stall_paper' }),
   onAnswer: i => this.session?.handleAction({ type: 'stall_answer', optionIndex: i }),
   onLeave: () => this.session?.handleAction({ type: 'leave' }),
   onStart: () => {
    this.session.resume('menu');
    this.display.clearModal();
    this.play('paper');
   },
   onBuy: itemId => {
    if (this.profile.buyItem(itemId)) {
     this.play('clean');
     this.save();
     this.refreshResultModal();
    }
   },
   onNext: () => {
    this.play('paper');
    this.newSession(true);
   },
  });
  this.newSession(false);
  this.layout();
 }

 private newSession(autoStart: boolean): void {
  this.session?.dispose();
  this.ctx = this.profile.buildLevelContext('stall', 'stall-' + (++this.serial));
  this.session = new StallSession(this.ctx, defaultRng);
  this.clock = new FixedStepClock(this.session, {
   tickMs: STALL_PARAMS.tickMs,
   onStall: () => this.pause('background'),
  });
  this.finalCash = null;
  if (!autoStart) {
   this.session.pause('menu');
   this.display.showEntry('entry-' + this.serial);
  } else {
   this.display.clearModal();
  }
 }

 private snapshot(): StallSnapshot {
  return {
   state: this.session.state,
   ctx: { stageMultiplier: this.ctx.stageMultiplier, hotspotIncomeMultiplier: this.ctx.hotspotIncomeMultiplier },
   totalMoney: this.profile.run.cash,
   stage: this.profile.run.stage,
   ownedItemIds: new Set(this.profile.run.ownedItemIds),
   result: this.session.getResult(),
   finalCash: this.finalCash,
  };
 }

 private refreshResultModal(): void {
  const r = this.session.getResult();
  if (!r) return;
  const gearKey = this.profile.run.ownedItemIds.join(',');
  this.display.showResultAndShop(`res-${this.serial}-${this.profile.run.cash}-${gearKey}`, this.snapshot());
 }

 private pause(reason: PauseReason): void {
  if (!this.display) return;
  this.session.pause(reason);
  this.clock.reset();
  this.audio.stop();
 }

 private layout(): void {
  if (!this.display) return;
  const size = view.getVisibleSize();
  this.display.layout(size.width, size.height, this.platform.insets());
  if (this.platform.landscape) this.pause('orientation');
  else this.session.resume('orientation');
 }

 private play(id: string): void {
  if (this.sounds[id]) {
   try { this.audio.playOneShot(this.sounds[id], 0.55); } catch { /* ignore */ }
  }
 }

 private save(): void {
  this.platform.saveStorage(SAVE_KEY, this.profile.serialize());
 }

 update(dt: number): void {
  if (!this.display || !this.session) return;
  this.clock.frame(dt);
  // 反馈事件 → 音效/震动
  for (const ev of this.session.drainFeedback()) {
   if (ev.sfx) this.play(ev.sfx);
   if (ev.haptic) this.platform.vibrateShort(ev.haptic);
  }
  const result = this.session.getResult();
  if (result && this.finalCash === null) {
   // 唯一结算管线（Batch 1 已验收）：入账/怀疑度/阶段/热点/N+1/终局；
   // finalCash 直接复用管线报告的 levelCash（内部同源 IncomeCalc），避免重复折算
   const report = this.profile.settleLevelResult(result, this.ctx);
   this.finalCash = report.levelCash;
   this.save();
   this.refreshResultModal();
  }
  this.display.render(this.snapshot());
 }

 private onStart(e: EventTouch): void {
  if (!this.display || !this.session) return;
  this.display.onTouchStart(this.display.toPoint(e.getUILocation()));
 }

 private onEnd(e: EventTouch): void {
  if (!this.display || !this.session) return;
  this.display.onTouchEnd(this.display.toPoint(e.getUILocation()));
 }

 private onCancel(e: EventTouch): void {
  if (!this.display || !this.session) return;
  this.display.onTouchCancel(this.display.toPoint(e.getUILocation()));
 }

 onDestroy(): void {
  this.dead = true;
  this.session?.dispose();
  this.platform.dispose();
  this.audio?.stop();
  input.off(Input.EventType.TOUCH_START, this.onStart, this);
  input.off(Input.EventType.TOUCH_END, this.onEnd, this);
  input.off(Input.EventType.TOUCH_CANCEL, this.onCancel, this);
  this.display?.dispose();
 }
}