/**
 * AppRoot（Batch 3）：5 态全局状态机路由 + 回调中枢。
 * OPENING → DESK ⇄ LEVEL（第 1 关）→ ENDING；BOSS_PATROL 为 Batch 6 占位路由。
 * - Platform.bindLifecycle：切后台/失焦暂停；回前台关卡内弹 PauseOverlay，工位/结局直接恢复；
 * - 触摸 4 事件全量绑定（TOUCH_START/MOVE/END/CANCEL）分发给活跃 IScreenView；
 * - 存档自动持久化：开场完成/购买/下注/刮卡/结算/N+1/结局解锁；
 * - 音效经 AudioManager 统一管理；震动经 Platform.vibrateShort；
 * - 隐藏调试面板仅开发模式生效（DEV_DEBUG 开关，Batch 6 关闭）。
 */
import { _decorator, Component, Canvas, view, ResolutionPolicy, input, Input, EventTouch, Color } from 'cc';
import { StallSession } from '../domain/StallLevel';
import type { StallSnapshot } from '../presentation/StallView';
import { StallView } from '../presentation/StallView';
import { DeskView } from '../presentation/DeskView';
import type { DeskSnapshot, DeskModal } from '../presentation/DeskView';
import { EndingView } from '../presentation/EndingView';
import type { EndingSnapshot } from '../presentation/EndingView';
import { PauseOverlay } from '../presentation/PauseOverlay';
import { FxLayer } from '../presentation/FxLayer';
import { UI_COLORS } from '../presentation/UiSpec';
import { GameProfile, parseSaveEnvelope } from '../domain/GameProfile';
import type { SettlementReport } from '../domain/GameProfile';
import { FixedStepClock } from '../domain/Clock';
import { defaultRng } from '../domain/Types';
import type { EndingId, PlayableLevelId } from '../domain/Types';
import type { LevelStartContext } from '../domain/LevelContract';
import { STALL_PARAMS, SAVE_KEY, STAGE_CONFIG, STOCK_FEEDBACK } from '../domain/GameConfig';
import { Platform } from '../platform/Platform';
import { AudioManager } from '../platform/AudioManager';
import type { IScreenView } from '../presentation/ViewContract';

const { ccclass } = _decorator;

/** 开发调试开关：默认关闭；连点顶栏余额 5 次（2 秒内）可唤出隐藏调试工具 */
const DEV_DEBUG = false;
/** 当前已实装可玩关卡列表（第 4/5 批开放 game_work / coffee 后追加） */
const AVAILABLE_LEVELS: readonly PlayableLevelId[] = ['stall'];

type AppState = 'OPENING' | 'DESK' | 'LEVEL' | 'BOSS_PATROL' | 'ENDING';

@ccclass('AppRoot')
export class AppRoot extends Component {
 private platform = new Platform();
 private audio = new AudioManager();
 private profile = new GameProfile(defaultRng);

 private state: AppState = 'OPENING';
 private deskView!: DeskView;
 private stallView!: StallView;
 private endingView!: EndingView;
 private overlay!: PauseOverlay;
 private fxLayer!: FxLayer;
 private active: IScreenView<unknown> | null = null;

 private session: StallSession | null = null;
 private clock: FixedStepClock | null = null;
 private ctx: LevelStartContext | null = null;
 private serial = 0;
 private dead = false;

 private deskModal: DeskModal = 'none';
 private lastReport: SettlementReport | null = null;
 private scratchResult: { label: string; amount: number; net: number } | null = null;
 private stockFeedback: string | null = null;
 private introStep = 0;
 private ending: EndingId = 'n_plus_one';
 private finalCash: number | null = null;
 /** 关卡内暂停原因（PauseOverlay 恢复用） */
 private overlayReasons = new Set<'background' | 'focus' | 'orientation' | 'stall'>();
 private debugUnlocked = DEV_DEBUG;
 private debugOpen = false;
 private secretTapCount = 0;
 private secretTapLastMs = 0;
 private lastW = -1;
 private lastH = -1;

 start(): void {
  view.setDesignResolutionSize(720, 1280, ResolutionPolicy.SHOW_ALL);
  const camera = this.node.getComponent(Canvas)?.cameraComponent;
  if (camera) camera.clearColor = new Color(UI_COLORS.bgWarm);
  this.profile = new GameProfile(defaultRng, parseSaveEnvelope(this.platform.loadStorage(SAVE_KEY)));
  this.platform.bindLifecycle(
   reason => this.onBackground(reason),
   reason => this.onForeground(reason),
   () => this.layout(),
  );
  input.on(Input.EventType.TOUCH_START, this.onStart, this);
  input.on(Input.EventType.TOUCH_MOVE, this.onMove, this);
  input.on(Input.EventType.TOUCH_END, this.onEnd, this);
  input.on(Input.EventType.TOUCH_CANCEL, this.onCancel, this);
  this.initGame();
 }

 private async initGame(): Promise<void> {
  await this.audio.init(this.node);
  if (this.dead) return;

  this.deskView = new DeskView(this.node, {
   onIntroStamp: () => {
    this.audio.play('failure');
    this.platform.vibrateShort('medium');
    this.fxLayer?.triggerShake(this.deskView.root, 0.22, 12);
   },
   onIntroNext: () => {
    this.profile.run.introSeen = true;
    this.save();
    this.audio.play('paper');
    // 黄金 15 秒钩子：点击「立刻带薪摸回来！」直接进入第 1 关脚本首趟
    this.enterLevel('stall');
   },
   onEnterLevel: lvl => this.enterLevel(lvl),
   onOpenModal: m => {
    this.deskModal = m;
    if (m === 'scratch') this.scratchResult = null;  // 重新打开刮卡弹窗清上次结果
    this.audio.play('paper');
   },
   onCloseModal: () => { this.deskModal = 'none'; },
   onBuyItem: id => {
    if (this.profile.buyItem(id)) {
     this.audio.play('clean');
     this.fxLayer?.spawnFloatCash(360, 420, '✅ 装备已生效！', UI_COLORS.green);
     this.save();
    }
   },
   onBuyCoffee: () => {
    if (this.profile.buyCoffee()) {
     this.audio.play('cup');
     this.fxLayer?.spawnFloatCash(360, 160, '☕ 怀疑度 -30%', UI_COLORS.green);
     this.save();
    }
   },
   onBetStock: (sid, ratio) => {
    if (this.profile.placeStockBet(sid, ratio)) { this.audio.play('paper'); this.save(); }
   },
   onScratch: () => {
    const out = this.profile.scratchCard();
    if (out) {
     this.scratchResult = out;
     this.audio.play(out.net > 0 ? 'coin' : 'paper', 0.55);
     this.platform.vibrateShort(out.net > 0 ? 'medium' : 'light');
     if (out.amount > 0) {
      this.fxLayer?.spawnFloatCash(360, 620, `+￥${out.amount}`, UI_COLORS.green, 36);
      this.fxLayer?.spawnFlyCoins(360, 640, 120, 68, 7);
     }
     this.save();
     this.maybeFinalChoice();
    }
   },
   onDismissSpotlight: () => { this.profile.run.pendingSpotlights.shift(); this.save(); },
   onFinalChoice: choice => {
    const next = this.profile.resolveFinalChoice(choice);
    this.save();
    if (next === 'boss_patrol') {
     // Batch 6 落地 BossPatrolLevel；本批占位直达结局 2（温柔破局者）保证主干可跑通
     this.switchState('BOSS_PATROL');
     const ending = this.profile.settleBossPatrol(0);
     this.save();
     this.showEnding(ending);
    } else {
     this.showEnding(next);
    }
   },
   onSecretDebugTap: () => {
    const now = Date.now();
    if (now - this.secretTapLastMs > 2000) this.secretTapCount = 0;
    this.secretTapLastMs = now;
    this.secretTapCount++;
    if (this.secretTapCount >= 5) {
     this.secretTapCount = 0;
     this.debugUnlocked = !this.debugUnlocked;
     this.debugOpen = this.debugUnlocked;
    }
   },
   onDebugAddCash: () => {
    if (!this.debugUnlocked) return;
    this.profile.run.cash += 100_000;
    this.profile.run.cumulativeEarned += 100_000;
    this.profile.checkEndingTrigger();
    this.save();
   },
   onDebugNextStage: () => {
    if (!this.debugUnlocked || this.profile.run.stage >= 4) return;
    const s = this.profile.run.stage;
    this.profile.run.stage = (s + 1) as 1 | 2 | 3 | 4;
    this.profile.run.cumulativeEarned = Math.max(this.profile.run.cumulativeEarned, STAGE_CONFIG[s].nextThreshold);
    if (s + 1 === 2) this.profile.run.hotspotLevel = AVAILABLE_LEVELS[0];
    this.save();
   },
   onDebugToggle: () => { this.debugOpen = !this.debugOpen; },
  });

  this.stallView = new StallView(this.node, {
   onTapPhone: (x, y) => {
    this.session?.handleAction({ type: 'stall_tap_phone' });
    this.fxLayer?.spawnFloatCash(x, Math.max(220, y - 28), '+￥', UI_COLORS.green, 28);
   },
   onSwipePhone: (x, y) => {
    this.session?.handleAction({ type: 'stall_swipe_phone' });
    this.fxLayer?.spawnFloatCash(x, Math.max(220, y - 34), '↑ 刷屏!', UI_COLORS.green, 26);
   },
   onShakeStart: () => this.session?.handleAction({ type: 'stall_shake_start' }),
   onShakeEnd: () => this.session?.handleAction({ type: 'stall_shake_end' }),
   onMute: () => this.session?.handleAction({ type: 'stall_mute' }),
   onPaper: () => this.session?.handleAction({ type: 'stall_paper' }),
   onPushLock: (x, y) => {
    this.session?.handleAction({ type: 'stall_push_lock' });
    this.fxLayer?.spawnFloatCash(x, Math.max(240, y - 24), '🔒 顶住!', UI_COLORS.orange, 26);
   },
   onKickMop: (x, y) => {
    this.session?.handleAction({ type: 'stall_kick_mop' });
    this.fxLayer?.spawnFloatCash(x, Math.max(260, y - 30), '🧹 踢飞!', UI_COLORS.green, 30);
   },
   onBossAct: () => this.session?.handleAction({ type: 'stall_boss_act' }),
   onLeave: () => this.session?.handleAction({ type: 'leave' }),
   onGoShop: () => {
    this.audio.play('paper');
    this.leaveLevelToDesk(true);
   },
   onNext: () => {
    this.audio.play('paper');
    this.leaveLevelToDesk(false);
   },
  });

  this.endingView = new EndingView(this.node, {
   onRestart: () => {
    this.profile.startNewRun();
    this.introStep = 3;             // 二周目跳过开场
    this.profile.run.introSeen = true;
    this.save();                    // introSeen 修改后必须持久化
    this.lastReport = null;
    this.switchState('DESK');
   },
   onContinue: () => {
    // n_plus_one：返回当前局 DESK，run 不重置
    this.switchState('DESK');
   },
  });

  this.overlay = new PauseOverlay(this.node, () => this.resumeFromOverlay());
  // 独立顶层特效层（挂在 Canvas 最顶层）
  this.fxLayer = new FxLayer(this.node);

  // 初始路由：存档已看过开场 → 直接工位
  if (this.profile.run.introSeen) {
   this.switchState('DESK');
   this.maybeFinalChoice();
  } else {
   this.switchState('OPENING');
  }
  this.layout();
 }

 /* ---- 状态机 ---- */
 private switchState(next: AppState): void {
  this.state = next;
  const map: Record<AppState, IScreenView<unknown> | null> = {
   OPENING: this.deskView as unknown as IScreenView<unknown>,
   DESK: this.deskView as unknown as IScreenView<unknown>,
   LEVEL: this.stallView as unknown as IScreenView<unknown>,
   BOSS_PATROL: null,             // Batch 6 挂载 BossPatrolView
   ENDING: this.endingView as unknown as IScreenView<unknown>,
  };
  this.active = map[next];
  // 非活跃视图隐藏
  this.deskView.root.active = next === 'OPENING' || next === 'DESK';
  this.stallView.root.active = next === 'LEVEL';
  this.endingView.root.active = next === 'ENDING';
  if (next !== 'LEVEL') {
   this.overlayReasons.clear();
   this.overlay.render({ visible: false, landscape: false });  // 防切离关卡时蒙层视觉残留
  }
  this.layout();
 }

 private enterLevel(lvl: PlayableLevelId): void {
  if (lvl !== 'stall') return;      // 第 2~3 关 Batch 4/5 注册工厂
  this.deskModal = 'none';
  this.session?.dispose();
  this.ctx = this.profile.buildLevelContext('stall', 'stall-' + (++this.serial));
  this.session = new StallSession(this.ctx, defaultRng);
  this.clock = new FixedStepClock(this.session, {
   tickMs: STALL_PARAMS.tickMs,
   onStall: () => this.showOverlay('stall'),
  });
  this.finalCash = null;
  this.stallView.clearModal();
  this.switchState('LEVEL');
 }

 private leaveLevelToDesk(openShop = false): void {
  const earned = this.finalCash ?? 0;
  this.session?.dispose();
  this.session = null;
  this.clock = null;
  this.switchState('DESK');
  if (openShop && !this.profile.run.pendingFinalChoice) {
   this.deskModal = 'shop';
  }
  if (earned > 0) {
   this.fxLayer?.spawnFloatCash(360, 960, `+￥${earned.toFixed(2)}`, UI_COLORS.green, 34);
   this.fxLayer?.spawnFlyCoins(360, 980, 120, 68, 7);
  }
  this.maybeFinalChoice();
 }

 /** 结算后检查：N+1 彩蛋页 / 终局二选一弹窗 */
 private maybeFinalChoice(): void {
  if (this.lastReport?.nPlusOneTriggered && this.state === 'DESK') {
   // N+1 定格页优先展示（本趟报告只播一次）
   const r = this.lastReport;
   this.lastReport = { ...r, nPlusOneTriggered: false };
   this.showEnding('n_plus_one');
   return;
  }
  if (this.profile.run.pendingFinalChoice) this.deskModal = 'boss_choice';
 }

 private showEnding(ending: EndingId): void {
  this.ending = ending;
  this.switchState('ENDING');
 }

 /* ---- 生命周期与 PauseOverlay ---- */
 private onBackground(reason: 'background' | 'focus'): void {
  if (this.state === 'LEVEL' && this.session) {
   this.session.pause(reason);
   this.clock?.reset();
   this.audio.stop();
   this.overlayReasons.add(reason);
  }
 }

 private onForeground(reason: 'background' | 'focus'): void {
  this.layout();
  if (this.state === 'LEVEL' && this.overlayReasons.has(reason)) {
   // 关卡内：弹恢复蒙层，点击后 resume；工位/结局页无需处理（domain 未暂停）
   this.overlay.render({ visible: true, landscape: this.isLandscape() });
  } else {
   this.overlayReasons.delete(reason);
  }
 }

 private showOverlay(reason: 'background' | 'focus' | 'orientation' | 'stall'): void {
  if (this.state !== 'LEVEL' || !this.session) return;
  this.session.pause(reason === 'stall' ? 'background' : reason);
  this.clock?.reset();
  this.audio.stop();
  this.overlayReasons.add(reason);
 }

 private resumeFromOverlay(): void {
  if (this.isLandscape()) return;   // 横屏不可恢复
  if (this.session) {
   for (const r of this.overlayReasons) {
    this.session.resume(r === 'stall' ? 'background' : r);
   }
  }
  this.overlayReasons.clear();
  this.overlay.render({ visible: false, landscape: false });
 }

 /** 横屏判定：可见逻辑尺寸（与画布同空间，防 fitWidth 下物理/逻辑方向不一致） */
 private isLandscape(): boolean {
  const s = view.getVisibleSize();
  return s.width > s.height;
 }

 /**
  * 安全区：Web 端 sys.getSafeAreaRect() 与窗口尺寸不在同一坐标系，Platform.insets()
  * 会给出离谱且抖动的值（实测 right 0.22~0.45 / top≈0.1），把画布缩小偏置；
  * 因此仅微信端信任 Platform.insets()（胶囊避让 + 合法性校验），Web 统一用默认
  * 上下 2.5% 安全边距，水平完整居中铺满（SHOW_ALL 自身处理上下 letterbox）。
  */
 private safeInsets(): { left: number; right: number; top: number; bottom: number } {
  const wxGlobal = (globalThis as { wx?: unknown }).wx;
  if (wxGlobal) {
   const raw = this.platform.insets();
   const vals = [raw.left, raw.right, raw.top, raw.bottom];
   if (vals.every(v => Number.isFinite(v) && v >= 0 && v <= 0.3) && raw.left + raw.right <= 0.3) return raw;
  }
  return { left: 0, right: 0, top: 0.025, bottom: 0.025 };
 }

 private layout(): void {
  if (!this.deskView) return;
  const size = view.getVisibleSize();
  this.lastW = size.width;
  this.lastH = size.height;
  const insets = this.safeInsets();
  this.deskView.layout(size.width, size.height, insets);
  this.stallView.layout(size.width, size.height, insets);
  this.endingView.layout(size.width, size.height, insets);
  this.overlay.layout(size.width, size.height, insets);
  this.fxLayer?.layout(size.width, size.height, insets);
  // 横屏判定用可见逻辑尺寸（与画布同一坐标空间；screen.windowSize 物理像素在
  // fitWidth 竖屏策略下可能与逻辑方向不一致，导致误弹"请竖屏"）
  const landscape = size.width > size.height;
  if (landscape && this.state === 'LEVEL') {
   this.showOverlay('orientation');
  } else if (!landscape && this.overlayReasons.has('orientation')) {
   this.overlayReasons.delete('orientation');
   this.session?.resume('orientation');
   if (this.overlayReasons.size === 0) this.overlay.render({ visible: false, landscape: false });
  }
 }

 private save(): void {
  this.platform.saveStorage(SAVE_KEY, this.profile.serialize());
 }

 /* ---- 快照 ---- */
 private deskSnapshot(): DeskSnapshot {
  return {
   run: this.profile.run,
   meta: this.profile.meta,
   totalAssets: this.profile.totalAssets,
   cumulativeEarned: this.profile.run.cumulativeEarned,
   modal: this.deskModal,
   lastReport: this.lastReport,
   scratchResult: this.scratchResult,
   stockFeedback: this.stockFeedback,
   introStep: this.introStep,
   unlockedLevels: this.profile.unlockedLevels(),
   devLevels: ['game_work', 'coffee'],   // 第 4/5 批落地后移除
   debugVisible: this.debugUnlocked,
   debugOpen: this.debugOpen,
  };
 }

 private stallSnapshot(): StallSnapshot {
  return {
   state: this.session!.state,
   ctx: { stageMultiplier: this.ctx!.stageMultiplier, hotspotIncomeMultiplier: this.ctx!.hotspotIncomeMultiplier },
   totalMoney: this.profile.run.cash,
   stage: this.profile.run.stage,
   ownedItemIds: new Set(this.profile.run.ownedItemIds),
   result: this.session!.getResult(),
   finalCash: this.finalCash,
  };
 }

 private endingSnapshot(): EndingSnapshot {
  const lifeIds = ['succulent', 'cat_food', 'parents_checkup'];
  return {
   ending: this.ending,
   meta: this.profile.meta,
   cumulativeEarned: this.profile.run.cumulativeEarned,
   lifeComplete: lifeIds.every(id => this.profile.run.ownedItemIds.includes(id)),
  };
 }

 private refreshResultModal(): void {
  const r = this.session?.getResult();
  if (!r) return;
  const gearKey = this.profile.run.ownedItemIds.join(',');
  this.stallView.showResult(`res-${this.serial}-${this.profile.run.cash}-${gearKey}`, this.stallSnapshot());
 }

 /* ---- 帧循环 ---- */
 update(dt: number): void {
  if (!this.deskView || this.dead) return;
  const vs = view.getVisibleSize();
  if (vs.width !== this.lastW || vs.height !== this.lastH) this.layout();

  if (this.state === 'LEVEL' && this.session && this.clock && this.ctx) {
   this.clock.frame(dt);
   for (const ev of this.session.drainFeedback()) {
    if (ev.sfx) this.audio.play(ev.sfx);
    if (ev.haptic) this.platform.vibrateShort(ev.haptic);
    if (ev.toast) {
     const col = ev.sfx === 'failure' ? UI_COLORS.red : UI_COLORS.green;
     this.fxLayer?.spawnFloatCash(360, 310, ev.toast, col, 28);
    }
    if (ev.sfx === 'failure') {
     this.fxLayer?.triggerShake(this.stallView.root, 0.24, 11);
    }
   }
   const st = this.session.state;
   const danger = st.speakerAlert || st.phoneCard.kind === 'loud_trap'
    ? 0.85
    : st.numb >= 75 ? (st.numb - 65) / 35 : 0;
   this.fxLayer?.setDangerVignette(danger);

   const result = this.session.getResult();
   if (result && this.finalCash === null) {
    if (result.outcome === 'busted') {
     this.fxLayer?.triggerShake(this.stallView.root, 0.28, 14);
    }
    const report = this.profile.settleLevelResult(result, this.ctx, AVAILABLE_LEVELS);
    this.finalCash = report.levelCash;
    this.lastReport = report;
    if (report.stockNet !== 0) {
     this.stockFeedback = report.stockNet > 0 ? STOCK_FEEDBACK.win : STOCK_FEEDBACK.lose;
    }
    this.save();
    this.refreshResultModal();
   }
   this.stallView.render(this.stallSnapshot());
   this.overlay.render({
    visible: this.overlayReasons.size > 0,
    landscape: this.isLandscape(),
   });
  } else if (this.state === 'OPENING' || this.state === 'DESK') {
   if (this.profile.run.pendingFinalChoice && this.deskModal !== 'boss_choice') {
    this.deskModal = 'boss_choice';
   }
   const susp = this.profile.run.suspicion;
   this.fxLayer?.setDangerVignette(susp >= 70 ? (susp - 60) / 40 : 0);
   this.deskView.render(this.deskSnapshot());
  } else if (this.state === 'ENDING') {
   this.fxLayer?.setDangerVignette(0);
   this.endingView.render(this.endingSnapshot());
  }

  this.fxLayer?.update(dt);
 }

 /* ---- 触摸分发（PauseOverlay 优先拦截） ---- */
 private logicPoint(e: EventTouch): { x: number; y: number } | null {
  const ui = e.getUILocation();
  if (this.state === 'LEVEL') return this.stallView.toPoint(ui);
  if (this.state === 'ENDING') return this.endingView.toPoint(ui);
  return this.deskView.toPoint(ui);
 }

 private onStart(e: EventTouch): void {
  if (this.dead || !this.active) return;
  const p = this.logicPoint(e);
  if (!p) return;
  if (this.state === 'LEVEL' && this.overlayReasons.size > 0) return; // 蒙层拦截
  this.active.onTouchStart(p);
 }

 private onMove(e: EventTouch): void {
  if (this.dead || !this.active?.onTouchMove) return;
  if (this.state === 'LEVEL' && this.overlayReasons.size > 0) return; // 蒙层拦截拖拽
  const p = this.logicPoint(e);
  if (p) this.active.onTouchMove(p);
 }

 private onEnd(e: EventTouch): void {
  if (this.dead || !this.active) return;
  const p = this.logicPoint(e);
  if (!p) return;
  if (this.state === 'LEVEL' && this.overlayReasons.size > 0) {
   this.overlay.onTouchEnd(p);
   return;
  }
  this.active.onTouchEnd?.(p);
 }

 private onCancel(e: EventTouch): void {
  if (this.dead || !this.active?.onTouchCancel) return;
  const p = this.logicPoint(e);
  if (p) this.active.onTouchCancel(p);
 }

 onDestroy(): void {
  this.dead = true;
  this.session?.dispose();
  this.platform.dispose();
  this.audio.dispose();
  input.off(Input.EventType.TOUCH_START, this.onStart, this);
  input.off(Input.EventType.TOUCH_MOVE, this.onMove, this);
  input.off(Input.EventType.TOUCH_END, this.onEnd, this);
  input.off(Input.EventType.TOUCH_CANCEL, this.onCancel, this);
  this.deskView?.dispose();
  this.stallView?.dispose();
  this.endingView?.dispose();
  this.overlay?.dispose();
  this.fxLayer?.dispose();
 }
}