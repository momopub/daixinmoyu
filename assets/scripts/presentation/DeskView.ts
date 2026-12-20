/**
 * DeskView（V2.2 第 1 批）：严格对齐「现代都市轻写实第一人称工位 + 精致现代轻立体 UI」设计稿。
 * - 9:16 满屏第一人称工位纯底图（desk_bg.jpg）；
 * - 顶部单行三段式整合状态栏（摸鱼金 / 老板头像+怀疑度 / 阶段目标+礼盒）；
 * - 显示器屏内右侧 2 张动态轻立体悬浮卡（通讯/炒股入口 + 考勤扣款/本趟动态）+ 右下角倾斜黄色便利贴；
 * - 键盘下方木桌留白区：阶段 1 居中单一大按钮（去 1 号隔间摸鱼），阶段 2/3 动态呈现已解锁关卡与 🔥 1.5x 热点；
 * - 底部左右分置：深炭灰「摸鱼商店」（可买亮红点）+ 票券造型「好运刮卡 ×1」；
 * - 全弹窗弹性进场（UiAnim.popModal）、全按钮按压下沉回弹、商店与股市全面减字。
 */
import { Node, Label, Graphics, Vec2, Sprite, Color } from 'cc';
import type { IScreenView, TouchPoint } from './ViewContract';
import type { SafeInsets, Box } from './UiSpec';
import {
 inside, safePlacement, uiGroup, uiLabel, uiRect, uiCard, uiButton3D, uiTicketButton,
 uiProgressBar, uiDim, uiToLogic, uiSprite, spriteReady, LabelPool,
 DESIGN_W, DESIGN_H, UI_COLORS,
} from './UiSpec';
import { animateCounter, popModal } from './UiAnim';
import type { PlayableLevelId, StageId, StockId } from '../domain/Types';
import type { RunProfileData, MetaProfileData, SettlementReport } from '../domain/GameProfile';
import {
 STAGE_CONFIG, LEVEL_UNLOCKS, SHOP_ITEMS, SCRATCH_PRIZES, SCRATCH_CARD_PRICE,
 STOCKS, STOCK_BET_RATIOS, INTRO_NOTIFICATIONS,
 FINAL_ASSET_THRESHOLD, HOTSPOT_INCOME_MULTIPLIER, COFFEE_SUSPICION_RELIEF,
} from '../domain/GameConfig';

export type DeskModal = 'none' | 'shop' | 'stock' | 'scratch' | 'stage_upgrade' | 'boss_choice';

export interface DeskSnapshot {
 run: RunProfileData;
 meta: MetaProfileData;
 totalAssets: number;
 cumulativeEarned: number;
 modal: DeskModal;
 lastReport: SettlementReport | null;
 scratchResult: { label: string; amount: number; net: number } | null;
 stockFeedback: string | null;
 introStep: number;
 unlockedLevels: readonly PlayableLevelId[];
 devLevels: readonly PlayableLevelId[];
 debugVisible: boolean;
 debugOpen: boolean;
}

export interface DeskViewCallbacks {
 onIntroNext(): void;
 onIntroStamp?(): void;
 onEnterLevel(level: PlayableLevelId): void;
 onOpenModal(modal: DeskModal): void;
 onCloseModal(): void;
 onBuyItem(itemId: string): void;
 onBuyCoffee(): void;
 onBetStock(stockId: StockId, ratio: 0.2 | 0.5 | 1.0): void;
 onScratch(): void;
 onDismissSpotlight(): void;
 onFinalChoice(choice: 'acquire' | 'resign'): void;
 onSecretDebugTap(): void;
 onDebugAddCash(): void;
 onDebugNextStage(): void;
 onDebugToggle(): void;
}

interface HitZone extends Box { id: string; arg?: string | number; }

const STAGE_NOTE_SHORT: Record<StageId, string> = {
 1: '先摸回\n￥200！',
 2: '摸生活费\n￥3,000！',
 3: '裸辞底气\n￥3万！',
 4: '抄底控股\n￥100万！',
};

function fmtCompactMoney(v: number): string {
 if (v >= 10000) return `￥${(v / 10000).toFixed(v >= 100000 ? 0 : 1)}万`;
 return `￥${Math.floor(v).toLocaleString()}`;
}

function stageProgress(run: RunProfileData, totalAssets: number, cumulative: number): { cur: number; target: number } {
 const cfg = STAGE_CONFIG[run.stage];
 if (run.stage === 4) return { cur: totalAssets, target: FINAL_ASSET_THRESHOLD };
 return { cur: cumulative, target: cfg.nextThreshold };
}

export class DeskView implements IScreenView<DeskSnapshot> {
 readonly root: Node;
 private bg: Graphics;
 private bgArtNode: Node;
 private deskSprite: Sprite;
 private uiG: Graphics;
 private fgArtNode: Node;
 private bossSprite: Sprite;
 private fx: Graphics;
 private labelsNode: Node;
 private modalNode: Node;
 private modalContent: Node | null = null;
 private pool: LabelPool;
 private modalPool: LabelPool;
 private zones: HitZone[] = [];
 private modalZones: HitZone[] = [];
 private modalKey = '';
 private pending: HitZone | null = null;
 private pressedKey: string | null = null;

 // 余额滚动插值与开场动画计时状态
 private displayCash = -1;
 private lastTickMs = 0;
 private introElapsed = 0;
 private introStampPlayed = false;

 constructor(canvas: Node, private readonly cb: DeskViewCallbacks) {
  this.root = uiGroup(canvas, 'DeskRoot');
  this.bg = uiGroup(this.root, 'BgFallback').addComponent(Graphics);
  // 全屏工位纯底图（9:16 铺满 720×1280，置于所有 UI 之下）
  this.bgArtNode = uiGroup(this.root, 'BgArt');
  this.deskSprite = uiSprite(this.bgArtNode, 'desk-bg', 'desk_bg', { x: 0, y: 0, w: DESIGN_W, h: DESIGN_H });
  // 主界面 UI 卡片层
  this.uiG = uiGroup(this.root, 'UiCards').addComponent(Graphics);
  // 前景头像贴图层（置于顶栏卡片之上）
  this.fgArtNode = uiGroup(this.root, 'FgArt');
  this.bossSprite = uiSprite(this.fgArtNode, 'boss-avatar', 'boss_avatar', { x: 230, y: 34, w: 68, h: 68 });
  // 特效与角标层
  this.fx = uiGroup(this.root, 'Fx').addComponent(Graphics);
  this.labelsNode = uiGroup(this.root, 'Labels');
  this.modalNode = uiGroup(this.root, 'Modal');
  this.pool = new LabelPool(this.labelsNode);
  this.modalPool = new LabelPool(this.modalNode);
  this.modalNode.active = false;
 }

 layout(width: number, height: number, insets: SafeInsets): void {
  const p = safePlacement(width, height, insets);
  this.root.setScale(p.scale, p.scale, 1);
  this.root.setPosition(p.x, p.y);
 }

 private isPressed(id: string, arg?: string | number): boolean {
  return this.pressedKey === `${id}:${arg ?? ''}`;
 }

 /** 精绘绿钞票叠图标（1:1 复刻设计稿顶栏左段） */
 private drawCashStackIcon(g: Graphics, x: number, y: number): void {
  // 底层叠影与下张钞票
  uiRect(g, { x: x + 4, y: y + 14, w: 36, h: 24 }, '#4E8F52', '#336638', 5, 1.5);
  uiRect(g, { x: x, y: y + 6, w: 38, h: 26 }, '#7CC26E', '#3D7842', 6, 1.8);
  // 钞票中间淡黄腰封与中心小圆徽
  uiRect(g, { x: x + 13, y: y + 6, w: 12, h: 26 }, '#F5D87A', undefined, 2);
  g.fillColor = new Color('#E8F5E3');
  g.circle(x + 19, -(y + 19), 5);
  g.fill();
 }

 /** 精绘橙红靶心图标（1:1 复刻设计稿顶栏右段） */
 private drawTargetIcon(g: Graphics, cx: number, cy: number): void {
  g.fillColor = new Color('#E85D2F');
  g.circle(cx, -cy, 12);
  g.fill();
  g.fillColor = new Color('#FAF8F4');
  g.circle(cx, -cy, 7.5);
  g.fill();
  g.fillColor = new Color('#E85D2F');
  g.circle(cx, -cy, 3.8);
  g.fill();
  // 右上斜插小箭杆
  g.lineWidth = 2.2;
  g.strokeColor = new Color('#8C4A22');
  g.moveTo(cx + 2, -(cy - 2));
  g.lineTo(cx + 12, -(cy - 12));
  g.stroke();
 }

 /** 精绘红金小礼盒图标（1:1 复刻设计稿顶栏最右） */
 private drawGiftIcon(g: Graphics, x: number, y: number): void {
  // 盒身
  uiRect(g, { x: x + 2, y: y + 12, w: 28, h: 24 }, '#DF472C', '#A82D18', 5, 1.5);
  // 盒盖
  uiRect(g, { x: x, y: y + 6, w: 32, h: 9 }, '#EE5939', '#A82D18', 4, 1.5);
  // 金黄竖丝带
  uiRect(g, { x: x + 13, y: y + 6, w: 6, h: 30 }, '#F7C948', undefined, 1);
  // 顶部双蝴蝶结小圆环
  g.lineWidth = 2.4;
  g.strokeColor = new Color('#F7C948');
  g.circle(x + 12, -(y + 4), 4);
  g.circle(x + 20, -(y + 4), 4);
  g.stroke();
 }

 render(snap: DeskSnapshot): void {
  const now = Date.now();
  const dt = this.lastTickMs > 0 ? Math.min(0.05, (now - this.lastTickMs) / 1000) : 0.016;
  this.lastTickMs = now;

  this.bg.clear();
  this.uiG.clear();
  this.fx.clear();
  this.pool.begin();
  this.zones = [];
  const run = snap.run;

  if (this.displayCash < 0) this.displayCash = run.cash;
  else this.displayCash = animateCounter(this.displayCash, run.cash, dt);

  /* ---- 开场：0~3 秒视觉冲击钩子（高清工位 + 考勤扣款通知 + 绩效-￥200红印砸屏 → 直接进局） ---- */
  if (!run.introSeen) {
   this.bgArtNode.active = true;
   this.fgArtNode.active = false;
   this.introElapsed += dt;
   this.renderIntro(snap);
   this.pool.end();
   return;
  }
  this.introElapsed = 0;
  this.introStampPlayed = false;

  this.bgArtNode.active = true;
  this.fgArtNode.active = true;

  // 兜底底色（贴图未就绪时显示暖奶油底）
  if (!spriteReady('desk_bg')) {
   uiRect(this.bg, { x: 0, y: 0, w: DESIGN_W, h: DESIGN_H }, UI_COLORS.bgWarm, undefined, 0);
  }

  /* ---- 1. 顶部单行三段式整合状态栏（1:1 复刻设计稿风格、配色与精绘矢量图标） ---- */
  const topLeft: Box = { x: 20, y: 24, w: 200, h: 92 };
  const topMid: Box = { x: 220, y: 18, w: 268, h: 104 };
  const topRight: Box = { x: 488, y: 24, w: 212, h: 92 };

  // 整体底层柔和投影 + 浅奶油白微透三段融合卡片（中段略突出）
  uiCard(this.uiG, topLeft, '#FAF8F4F5', '#DED8CD', 18);
  uiCard(this.uiG, topRight, '#FAF8F4F5', '#DED8CD', 18);
  const danger = run.suspicion >= 70;
  uiCard(this.uiG, topMid, '#FCFBF8FA', danger ? UI_COLORS.red : '#DED8CD', 20);

  // 左段：精绘绿钞票叠图标 + 深炭黑粗体大字余额（连点 5 次触发隐藏调试）
  this.drawCashStackIcon(this.uiG, 36, 48);
  const cashStr = this.displayCash >= 10000
   ? `￥${(this.displayCash / 10000).toFixed(1)}万`
   : `￥${this.displayCash.toFixed(2)}`;
  this.pool.dyn(cashStr, {
   x: 84, y: 44, w: 132, h: 52,
   size: cashStr.length > 8 ? 22 : 27, color: '#2B2622', bold: true,
  });
  this.zones.push({ ...topLeft, id: 'secretDebug' });

  // 中段：老板头像（圆形贴合，高危微红警示）+ 「怀疑度 35%」 + 暖琥珀黄细圆角进度条
  this.bossSprite.node.setPosition(234, -34);
  this.bossSprite.color = danger ? new Color('#FFAEA4') : new Color('#FFFFFF');
  if (danger) {
   uiRect(this.uiG, { x: 231, y: 31, w: 74, h: 74 }, '#FFE5E0', UI_COLORS.red, 37, 2);
   this.pool.dyn('💢', { x: 282, y: 22, w: 26, h: 26, size: 19, color: UI_COLORS.red });
  }
  this.pool.dyn(`怀疑度 ${Math.floor(run.suspicion)}%`, {
   x: 314, y: 34, w: 164, h: 32, size: 22,
   color: danger ? UI_COLORS.red : '#2B2622', bold: true,
  });
  uiProgressBar(
   this.uiG,
   { x: 314, y: 76, w: 156, h: 16 },
   run.suspicion / 100,
   danger ? UI_COLORS.red : '#E5A94C',
   '#DCD6CC',
  );

  // 右段：精绘橙红靶心图标 + 「￥128 / ￥200」 + 墨绿进度条 + 精绘红金小礼盒
  const prog = stageProgress(run, snap.totalAssets, snap.cumulativeEarned);
  this.drawTargetIcon(this.uiG, 514, 52);
  this.pool.dyn(`${fmtCompactMoney(prog.cur)} / ${fmtCompactMoney(prog.target)}`, {
   x: 534, y: 36, w: 156, h: 32, size: 19, color: '#2B2622', bold: true,
  });
  uiProgressBar(this.uiG, { x: 504, y: 76, w: 146, h: 16 }, prog.cur / prog.target, '#45764C', '#DCD6CC');
  this.drawGiftIcon(this.uiG, 656, 54);

  /* ---- 2. 显示器屏内右侧 2 张悬浮卡片（严格收进显示器屏幕可视区内 x:424..648） ---- */
  const card1: Box = { x: 424, y: 440, w: 224, h: 90 };
  const card2: Box = { x: 424, y: 544, w: 224, h: 90 };

  if (run.stage >= 2) {
   // 阶段 2+：浮卡 1 升级为现代办公风「带薪炒股」快捷入口
   const stockPressed = this.isPressed('modal', 'stock');
   const dy = uiButton3D(this.uiG, card1, UI_COLORS.cardBg, '#CFC7BA', stockPressed, 18, UI_COLORS.cardStroke);
   this.pool.dyn('📈', { x: card1.x + 14, y: card1.y + 20 + dy, w: 46, h: 48, size: 30, color: UI_COLORS.green, align: Label.HorizontalAlign.CENTER });
   this.pool.dyn('带薪炒股', { x: card1.x + 64, y: card1.y + 14 + dy, w: 146, h: 32, size: 21, color: UI_COLORS.textPrimary, bold: true });
   const stockSub = run.activeStockBet
    ? `持仓 ￥${Math.floor(run.activeStockBet.principal)}`
    : run.activeStockTip ? '📩 有内幕纸条！' : '点此看盘 →';
   this.pool.dyn(stockSub, {
    x: card1.x + 64, y: card1.y + 48 + dy, w: 148, h: 28, size: 16,
    color: run.activeStockTip ? UI_COLORS.red : UI_COLORS.green, bold: true,
   });
   if (run.activeStockTip) {
    uiRect(this.fx, { x: card1.x + card1.w - 18, y: card1.y - 4 + dy, w: 20, h: 20 }, UI_COLORS.red, '#FFFFFF', 10, 2);
   }
   this.zones.push({ ...card1, id: 'modal', arg: 'stock' });
  } else {
   // 阶段 1：严格按设计稿展示老周消息气泡
   uiCard(this.uiG, card1, UI_COLORS.cardBg, UI_COLORS.cardStroke, 18);
   uiRect(this.uiG, { x: card1.x + 14, y: card1.y + 20, w: 50, h: 50 }, '#EAE4DA', '#D2C9BC', 25, 2);
   this.pool.dyn('👔', { x: card1.x + 14, y: card1.y + 22, w: 50, h: 46, size: 26, color: UI_COLORS.textPrimary, align: Label.HorizontalAlign.CENTER });
   this.pool.dyn('老周：', { x: card1.x + 74, y: card1.y + 14, w: 136, h: 30, size: 19, color: UI_COLORS.textPrimary, bold: true });
   this.pool.dyn('报表发我一下', { x: card1.x + 74, y: card1.y + 46, w: 140, h: 30, size: 17, color: UI_COLORS.textSecondary });
  }

  // 浮卡 2：未结算前展示「考勤扣款 -￥200」，回工位后展示本趟结算短卡
  uiCard(this.uiG, card2, UI_COLORS.cardBg, UI_COLORS.cardStroke, 18);
  if (!snap.lastReport) {
   uiRect(this.uiG, { x: card2.x + 16, y: card2.y + 22, w: 46, h: 46 }, '#EE653B', undefined, 23);
   this.pool.dyn('!', { x: card2.x + 16, y: card2.y + 20, w: 46, h: 48, size: 30, color: '#FFFFFF', bold: true, align: Label.HorizontalAlign.CENTER });
   this.pool.dyn('考勤扣款', { x: card2.x + 74, y: card2.y + 14, w: 136, h: 30, size: 19, color: UI_COLORS.textPrimary, bold: true });
   this.pool.dyn('-￥200', { x: card2.x + 74, y: card2.y + 46, w: 136, h: 32, size: 23, color: '#E8523F', bold: true });
  } else {
   const r = snap.lastReport;
   const badgeColor = r.nPlusOneTriggered ? UI_COLORS.red : UI_COLORS.green;
   uiRect(this.uiG, { x: card2.x + 16, y: card2.y + 22, w: 46, h: 46 }, badgeColor, undefined, 23);
   this.pool.dyn(r.nPlusOneTriggered ? '!' : '✓', { x: card2.x + 16, y: card2.y + 20, w: 46, h: 48, size: 28, color: '#FFFFFF', bold: true, align: Label.HorizontalAlign.CENTER });
   this.pool.dyn(r.nPlusOneTriggered ? 'N+1 结算' : '本趟入账', { x: card2.x + 74, y: card2.y + 14, w: 136, h: 30, size: 18, color: UI_COLORS.textSecondary, bold: true });
   const cashDelta = `+￥${(r.levelCash + r.dividend).toFixed(2)}`;
   this.pool.dyn(cashDelta, { x: card2.x + 74, y: card2.y + 46, w: 140, h: 32, size: 21, color: badgeColor, bold: true });
  }

  /* ---- 3. 显示器底部边框正中央浅黄便利贴（极简短目标） ---- */
  const noteBox: Box = { x: 296, y: 744, w: 128, h: 78 };
  uiRect(this.uiG, { x: noteBox.x + 2, y: noteBox.y + 5, w: noteBox.w, h: noteBox.h }, '#3A312A2A', undefined, 6);
  uiRect(this.uiG, noteBox, UI_COLORS.noteBg, UI_COLORS.noteStroke, 6, 1.5);
  this.pool.dyn(STAGE_NOTE_SHORT[run.stage], {
   x: noteBox.x + 6, y: noteBox.y + 6, w: noteBox.w - 12, h: noteBox.h - 12,
   size: 19, color: '#3E3316', bold: true, align: Label.HorizontalAlign.CENTER,
  });

  /* ---- 4. 已购生活疗愈小徽章（桌面左下留白处，不遮挡显示器与键盘） ---- */
  const owned = new Set(run.ownedItemIds);
  const lifeBadges: { icon: string; label: string }[] = [];
  if (owned.has('succulent')) lifeBadges.push({ icon: '🪴', label: '多肉' });
  if (owned.has('cat_food')) lifeBadges.push({ icon: '🐈', label: '小猫' });
  if (owned.has('parents_checkup')) lifeBadges.push({ icon: '🩺', label: '体检卡' });
  lifeBadges.forEach((b, idx) => {
   const pill: Box = { x: 24 + idx * 102, y: 800, w: 94, h: 34 };
   uiCard(this.uiG, pill, '#FAF8F4E6', UI_COLORS.cardStroke, 17);
   this.pool.dyn(`${b.icon} ${b.label}`, { x: pill.x, y: pill.y + 2, w: pill.w, h: pill.h - 4, size: 15, color: UI_COLORS.textPrimary, bold: true, align: Label.HorizontalAlign.CENTER });
  });

  /* ---- 5. 键盘下方主行动区（严格按设计稿留白位置 y=1052） ---- */
  this.renderActionArea(snap);

  /* ---- 6. 底部左右分置功能栏（深色摸鱼商店 + 票券好运刮卡） ---- */
  const shopBtn: Box = { x: 28, y: 1178, w: 224, h: 74 };
  const shopPressed = this.isPressed('modal', 'shop');
  const shopDy = uiButton3D(this.uiG, shopBtn, UI_COLORS.darkBtn, UI_COLORS.darkBtnShadow, shopPressed, 18);
  this.pool.dyn('🛒 摸鱼商店', {
   x: shopBtn.x, y: shopBtn.y + shopDy, w: shopBtn.w, h: shopBtn.h,
   size: 25, color: '#FAF8F4', bold: true, align: Label.HorizontalAlign.CENTER,
  });
  this.zones.push({ ...shopBtn, id: 'modal', arg: 'shop' });

  // 商店可买新装备红点提醒
  const hasAffordableItem = SHOP_ITEMS.some(
   item => item.unlockStage <= run.stage && !owned.has(item.id) && run.cash >= item.price,
  );
  if (hasAffordableItem) {
   uiRect(this.fx, { x: shopBtn.x + shopBtn.w - 18, y: shopBtn.y - 8 + shopDy, w: 24, h: 24 }, '#EE5B3B', '#FFFFFF', 12, 2);
  }

  const scratchBtn: Box = { x: 432, y: 1178, w: 260, h: 74 };
  const hasCard = run.scratchCardsAvailable > 0;
  const scratchPressed = this.isPressed('modal', 'scratch');
  const scratchDy = uiTicketButton(this.uiG, scratchBtn, hasCard, scratchPressed);
  this.pool.dyn('🎟️ 好运刮卡', {
   x: scratchBtn.x + 10, y: scratchBtn.y + scratchDy, w: Math.floor(scratchBtn.w * 0.72) - 10, h: scratchBtn.h,
   size: 23, color: hasCard ? '#3B2B12' : '#736A5E', bold: true, align: Label.HorizontalAlign.CENTER,
  });
  const countX = scratchBtn.x + Math.floor(scratchBtn.w * 0.72);
  this.pool.dyn(hasCard ? `×${run.scratchCardsAvailable}` : '空', {
   x: countX, y: scratchBtn.y + scratchDy, w: scratchBtn.w - (countX - scratchBtn.x) - 6, h: scratchBtn.h,
   size: 23, color: hasCard ? '#3B2B12' : '#8A8175', bold: true, align: Label.HorizontalAlign.CENTER,
  });
  this.zones.push({ ...scratchBtn, id: 'modal', arg: 'scratch' });

  /* ---- 7. Spotlight 一次性解锁提示气泡 ---- */
  if (run.pendingSpotlights.length > 0) {
   const tip = run.pendingSpotlights[0];
   const bubble: Box = { x: 44, y: 970, w: 632, h: 64 };
   uiCard(this.fx, bubble, '#2E2B28F2', UI_COLORS.orange, 16);
   this.pool.dyn(this.spotlightText(tip), { x: 64, y: 976, w: 540, h: 52, size: 20, color: '#FAF8F4', bold: true });
   this.pool.dyn('✕', { x: 620, y: 976, w: 40, h: 52, size: 24, color: UI_COLORS.orange, bold: true, align: Label.HorizontalAlign.CENTER });
   this.zones.push({ ...bubble, id: 'spotlight' });
  }

  /* ---- 8. 终局二选一优先弹出 ---- */
  const effectiveModal: DeskModal = run.pendingFinalChoice ? 'boss_choice' : snap.modal;
  this.renderModal(snap, effectiveModal);

  /* ---- 9. 隐藏调试面板（默认完全隐藏，连点顶栏 5 次才出现） ---- */
  if (snap.debugVisible) {
   const dbg: Box = { x: 616, y: 126, w: 84, h: 30 };
   uiRect(this.fx, dbg, '#23201E', UI_COLORS.red, 8, 1.5);
   this.pool.dyn('🛠 DEV', { x: dbg.x, y: dbg.y, w: dbg.w, h: dbg.h, size: 14, color: UI_COLORS.red, bold: true, align: Label.HorizontalAlign.CENTER });
   this.zones.push({ ...dbg, id: 'debugToggle' });
   if (snap.debugOpen) {
    const addBtn: Box = { x: 492, y: 126, w: 116, h: 30 };
    const stageBtn: Box = { x: 368, y: 126, w: 116, h: 30 };
    uiRect(this.fx, addBtn, UI_COLORS.green, undefined, 8);
    this.pool.dyn('+10万', { x: addBtn.x, y: addBtn.y, w: addBtn.w, h: addBtn.h, size: 15, color: '#FFF', bold: true, align: Label.HorizontalAlign.CENTER });
    uiRect(this.fx, stageBtn, UI_COLORS.blue, undefined, 8);
    this.pool.dyn('升阶段', { x: stageBtn.x, y: stageBtn.y, w: stageBtn.w, h: stageBtn.h, size: 15, color: '#FFF', bold: true, align: Label.HorizontalAlign.CENTER });
    this.zones.push({ ...addBtn, id: 'debugCash' }, { ...stageBtn, id: 'debugStage' });
   }
  }

  this.pool.end();
 }

 /** 键盘下方木桌留白区：阶段 1 严格单一大按钮，阶段 2/3 紧凑呈现已解锁关卡 */
 private renderActionArea(snap: DeskSnapshot): void {
  const unlocked = snap.unlockedLevels;
  const run = snap.run;

  if (unlocked.length <= 1) {
   const lvl: PlayableLevelId = 'stall';
   const hot = run.hotspotLevel === lvl;
   const mainBtn: Box = { x: 162, y: 1044, w: 396, h: 88 };
   const pressed = this.isPressed('level', lvl);
   const dy = uiButton3D(this.uiG, mainBtn, UI_COLORS.orange, UI_COLORS.orangeShadow, pressed, 22);
   this.pool.dyn('🚽  去 1 号隔间摸鱼', {
    x: mainBtn.x, y: mainBtn.y + dy, w: mainBtn.w, h: mainBtn.h,
    size: 29, color: '#3B240B', bold: true, align: Label.HorizontalAlign.CENTER,
   });
   if (hot) {
    const badge: Box = { x: mainBtn.x + mainBtn.w - 92, y: mainBtn.y - 16 + dy, w: 96, h: 30 };
    uiRect(this.fx, badge, UI_COLORS.red, '#FFFFFF', 15, 2);
    this.pool.dyn(`🔥 ${HOTSPOT_INCOME_MULTIPLIER}x`, { x: badge.x, y: badge.y, w: badge.w, h: badge.h, size: 16, color: '#FFFFFF', bold: true, align: Label.HorizontalAlign.CENTER });
   }
   this.zones.push({ ...mainBtn, id: 'level', arg: lvl });
   return;
  }

  // 阶段 2 / 3：在同一木桌区域横排已解锁关卡（保持桌面清爽不堆锁死关）
  const gap = 14;
  const totalW = 664;
  const btnW = Math.floor((totalW - gap * (unlocked.length - 1)) / unlocked.length);
  const startX = Math.floor((DESIGN_W - totalW) / 2);

  unlocked.forEach((lvl, idx) => {
   const info = LEVEL_UNLOCKS[lvl];
   const dev = snap.devLevels.includes(lvl);
   const hot = run.hotspotLevel === lvl;
   const b: Box = { x: startX + idx * (btnW + gap), y: 1044, w: btnW, h: 88 };
   const pressed = !dev && this.isPressed('level', lvl);
   const fill = dev ? '#DDD6CA' : hot ? UI_COLORS.orange : UI_COLORS.cardBg;
   const shadow = dev ? '#B5ADA0' : hot ? UI_COLORS.orangeShadow : '#C7BEB0';
   const dy = uiButton3D(this.uiG, b, fill, shadow, pressed, 20, dev ? '#C5BDB0' : undefined);

   this.pool.dyn(`${info.icon} ${info.name}`, {
    x: b.x + 8, y: b.y + 12 + dy, w: b.w - 16, h: 36,
    size: unlocked.length === 2 ? 25 : 21,
    color: dev ? '#7E756C' : '#2E2316', bold: true, align: Label.HorizontalAlign.CENTER,
   });
   const sub = dev ? '敬请期待' : hot ? `🔥 收益 ${HOTSPOT_INCOME_MULTIPLIER}x` : '点击出发';
   this.pool.dyn(sub, {
    x: b.x + 8, y: b.y + 50 + dy, w: b.w - 16, h: 28,
    size: 16, color: dev ? '#8F867C' : hot ? '#9C2B1B' : UI_COLORS.textSecondary, bold: true, align: Label.HorizontalAlign.CENTER,
   });
   if (!dev) this.zones.push({ ...b, id: 'level', arg: lvl });
  });
 }

 private spotlightText(id: string): string {
  const map: Record<string, string> = {
   level_2: '🎮 解锁新关：工位打游戏',
   stock: '📈 显示器右上解锁《带薪炒股》',
   contacts: '🤝 商店上新：职场人脉',
   level_3: '☕ 解锁新关：楼下买咖啡',
   dividend: '💼 商店上新：副业自动分红',
   stage4_intel: '🔥 终局开启：凑齐 100 万抄底公司！',
  };
  return map[id] ?? '✨ 解锁新内容！';
 }

 /* ---- 开场：黄金 3 秒视觉冲击钩子（高清工位 + 考勤通知滑入 + 绩效 -￥200 红印砸屏） ---- */
 private renderIntro(_snap: DeskSnapshot): void {
  const t = this.introElapsed;
  // 轻度暗角突出开场冲击，保留温暖高清工位底图
  uiRect(this.uiG, { x: 0, y: 0, w: DESIGN_W, h: DESIGN_H }, '#1F1A1555', undefined, 0);

  // 1. 顶部考勤通知条自动滑下（0 ~ 0.45s）
  const slideT = Math.min(1, t / 0.42);
  const easeSlide = 1 - (1 - slideT) * (1 - slideT);
  const notiY = -120 + easeSlide * 184;
  const noti: Box = { x: 36, y: notiY, w: 648, h: 112 };
  uiCard(this.uiG, noti, '#FAF8F4FA', '#E8523F', 22);
  uiRect(this.uiG, { x: noti.x + 20, y: noti.y + 24, w: 64, h: 64 }, '#EE653B', undefined, 16);
  this.pool.dyn('!', { x: noti.x + 20, y: noti.y + 20, w: 64, h: 72, size: 42, color: '#FFFFFF', bold: true, align: Label.HorizontalAlign.CENTER });
  this.pool.dyn('福报科技 · 考勤通知', { x: noti.x + 102, y: noti.y + 18, w: 460, h: 34, size: 22, color: UI_COLORS.textSecondary, bold: true });
  this.pool.dyn('今日迟到 1 分钟，按制度扣绩效', { x: noti.x + 102, y: noti.y + 56, w: 520, h: 38, size: 25, color: UI_COLORS.textPrimary, bold: true });

  // 2. 0.55s 红印「绩效 -￥200」砸屏登场
  if (t >= 0.55) {
   if (!this.introStampPlayed) {
    this.introStampPlayed = true;
    this.cb.onIntroStamp?.();
   }
   const stampT = Math.min(1, (t - 0.55) / 0.16);
   const scaleBump = 1 + (1 - stampT) * 0.25;
   const sw = Math.round(460 * scaleBump);
   const sh = Math.round(176 * scaleBump);
   const sx = Math.round((DESIGN_W - sw) / 2);
   const sy = Math.round(480 - sh / 2);
   uiRect(this.fx, { x: sx, y: sy, w: sw, h: sh }, '#FFF5F3F2', '#D93829', 22, 6);
   uiRect(this.fx, { x: sx + 10, y: sy + 10, w: sw - 20, h: sh - 20 }, '#00000000', '#D93829', 16, 2.5);
   this.pool.dyn('绩效扣款', { x: sx, y: sy + 20, w: sw, h: 44, size: 28, color: '#C92B1D', bold: true, align: Label.HorizontalAlign.CENTER });
   this.pool.dyn('-￥200', { x: sx, y: sy + 68, w: sw, h: 86, size: 68, color: '#D93829', bold: true, align: Label.HorizontalAlign.CENTER });
  }

  // 3. 底部唯一呼吸行动大按钮（0.85s 后亮起；点击直接进第 1 关脚本首趟）
  if (t >= 0.85) {
   const pulse = Math.sin((t - 0.85) * 6) * 4;
   const btn: Box = { x: 96, y: 1030 + Math.round(pulse * 0.5), w: 528, h: 108 };
   const dy = uiButton3D(this.uiG, btn, UI_COLORS.orange, UI_COLORS.orangeShadow, this.isPressed('intro'), 26);
   this.pool.dyn('🚽  立刻带薪摸回来！', {
    x: btn.x, y: btn.y + dy, w: btn.w, h: btn.h,
    size: 34, color: '#3B240B', bold: true, align: Label.HorizontalAlign.CENTER,
   });
   this.zones.push({ x: 0, y: 0, w: DESIGN_W, h: DESIGN_H, id: 'intro' });
  }
 }

 /* ---- 互斥子弹窗（统一现代轻立体风 + 弹性进场） ---- */
 private renderModal(snap: DeskSnapshot, modal: DeskModal): void {
  if (modal === 'none') {
   if (this.modalKey) {
    this.modalKey = '';
    this.modalNode.active = false;
    this.modalNode.removeAllChildren();
    this.modalContent = null;
    this.modalZones = [];
   }
   return;
  }
  const run = snap.run;
  const key = `${modal}-${run.cash}-${run.ownedItemIds.length}-${run.scratchCardsAvailable}-${run.activeStockBet?.principal ?? 0}-${snap.scratchResult?.amount ?? ''}-${run.pendingFinalChoice}`;
  if (key === this.modalKey) return;
  const isNewOpen = !this.modalKey || !this.modalKey.startsWith(`${modal}-`);
  this.modalKey = key;
  this.modalNode.active = true;
  this.modalNode.removeAllChildren();
  this.modalZones = [];

  // 底层半透明遮罩（不参与缩放）
  const dimG = uiGroup(this.modalNode, 'Dim').addComponent(Graphics);
  uiDim(dimG);

  // 弹窗内容容器（仅在新打开时触发弹性进场）
  const content = uiGroup(this.modalNode, 'Content');
  this.modalContent = content;
  const g = uiGroup(content, 'Panel').addComponent(Graphics);
  this.modalPool = new LabelPool(content);
  this.modalPool.begin();

  const panel: Box = { x: 36, y: 92, w: 648, h: 1096 };
  uiCard(g, panel, UI_COLORS.cardBg, UI_COLORS.cardStroke, 26);

  if (modal !== 'boss_choice') {
   const close: Box = { x: 598, y: 112, w: 66, h: 56 };
   uiButton3D(g, close, '#EFEAE0', '#D0C7B9', false, 14, UI_COLORS.cardStroke);
   this.modalPool.dyn('✕', { x: close.x, y: close.y, w: close.w, h: close.h, size: 28, color: UI_COLORS.textSecondary, bold: true, align: Label.HorizontalAlign.CENTER });
   this.modalZones.push({ ...close, id: 'close' });
  }

  if (modal === 'shop') this.renderShop(g, snap);
  else if (modal === 'stock') this.renderStock(g, snap);
  else if (modal === 'scratch') this.renderScratch(g, snap);
  else if (modal === 'boss_choice') this.renderBossChoice(g, snap);
  else if (modal === 'stage_upgrade') this.renderStageUpgrade(g, snap);

  this.modalPool.end();
  if (isNewOpen) popModal(content, 360, -640);
 }

 private renderShop(g: Graphics, snap: DeskSnapshot): void {
  const run = snap.run;
  this.modalPool.dyn('🛒 摸鱼商店', { x: 64, y: 114, w: 480, h: 48, size: 32, color: UI_COLORS.textPrimary, bold: true });
  this.modalPool.dyn(`余额 ￥${run.cash.toFixed(2)}`, { x: 64, y: 166, w: 480, h: 32, size: 21, color: UI_COLORS.green, bold: true });

  const owned = new Set(run.ownedItemIds);
  const items = SHOP_ITEMS.filter(i => i.unlockStage <= run.stage);
  const colW = 296;
  const rowH = 112;
  const top = 212;

  items.forEach((item, i) => {
   const col = i % 2;
   const row = Math.floor(i / 2);
   const b: Box = { x: 58 + col * (colW + 12), y: top + row * rowH, w: colW, h: rowH - 12 };
   const has = owned.has(item.id);
   const afford = run.cash >= item.price;

   uiCard(
    g, b,
    has ? '#E8F7EE' : afford ? '#FFFBF0' : '#F2EFEA',
    has ? '#56B37C' : afford ? UI_COLORS.orange : UI_COLORS.cardStroke,
    16,
   );
   this.modalPool.dyn(item.icon, { x: b.x + 10, y: b.y + 18, w: 48, h: 48, size: 30, color: UI_COLORS.textPrimary, align: Label.HorizontalAlign.CENTER });
   this.modalPool.dyn(item.name, { x: b.x + 62, y: b.y + 10, w: colW - 72, h: 30, size: 19, color: UI_COLORS.textPrimary, bold: true });
   this.modalPool.dyn(item.shortTag, { x: b.x + 62, y: b.y + 42, w: colW - 72, h: 24, size: 14, color: has ? UI_COLORS.green : UI_COLORS.textSecondary, bold: true });
   this.modalPool.dyn(has ? '✅ 已拥有' : `￥${item.price.toLocaleString()}`, {
    x: b.x + 62, y: b.y + 68, w: colW - 72, h: 26, size: 17,
    color: has ? UI_COLORS.green : afford ? '#C86D14' : UI_COLORS.textMuted, bold: true,
   });
   if (!has && afford) this.modalZones.push({ ...b, id: 'buy', arg: item.id });
  });

  // 请老板喝咖啡（消耗品）
  const rows = Math.ceil(items.length / 2);
  const coffeePrice = STAGE_CONFIG[run.stage].coffeePrice;
  const cb: Box = { x: 58, y: top + rows * rowH + 10, w: 604, h: 80 };
  const afford = run.cash >= coffeePrice;
  uiButton3D(g, cb, afford ? '#FFF6E5' : '#EFECE6', afford ? '#D5B278' : '#CFC8BD', false, 16, afford ? UI_COLORS.orange : UI_COLORS.cardStroke);
  this.modalPool.dyn(`☕ 请老板喝咖啡  ·  怀疑度 -${COFFEE_SUSPICION_RELIEF}%`, { x: 80, y: cb.y + 8, w: 420, h: 64, size: 21, color: afford ? UI_COLORS.textPrimary : UI_COLORS.textMuted, bold: true });
  this.modalPool.dyn(`￥${coffeePrice.toLocaleString()}`, { x: 500, y: cb.y + 8, w: 140, h: 64, size: 22, color: afford ? '#C86D14' : UI_COLORS.textMuted, bold: true, align: Label.HorizontalAlign.RIGHT });
  if (afford) this.modalZones.push({ ...cb, id: 'coffee' });
 }

 private renderStock(g: Graphics, snap: DeskSnapshot): void {
  const run = snap.run;
  this.modalPool.dyn('📈 带薪炒股', { x: 64, y: 114, w: 480, h: 48, size: 32, color: UI_COLORS.textPrimary, bold: true });
  this.modalPool.dyn(`可投现金 ￥${run.cash.toFixed(2)} · 下趟自动结算`, { x: 64, y: 168, w: 560, h: 32, size: 19, color: UI_COLORS.textSecondary });
  let y = 216;

  if (run.activeStockTip) {
   uiCard(g, { x: 58, y, w: 604, h: 74 }, '#FFF2EE', UI_COLORS.red, 16);
   const targetStock = STOCKS.find(s => s.id === run.activeStockTip!.stockId)?.name ?? '';
   this.modalPool.dyn(`📩 内幕利好：${targetStock} 看涨 ↗`, { x: 78, y: y + 14, w: 564, h: 46, size: 22, color: UI_COLORS.red, bold: true });
   y += 90;
  }

  if (snap.stockFeedback) {
   const isWin = snap.stockFeedback.includes('红');
   uiRect(g, { x: 58, y, w: 604, h: 46 }, isWin ? '#E8F7EE' : '#F7ECEA', undefined, 12);
   this.modalPool.dyn(isWin ? '📈 上趟盈利落袋！' : '📉 上趟小绿，摸鱼回本！', {
    x: 78, y: y + 6, w: 564, h: 34, size: 19, color: isWin ? UI_COLORS.green : UI_COLORS.red, bold: true,
   });
   y += 60;
  }

  if (run.activeStockBet) {
   uiCard(g, { x: 58, y, w: 604, h: 110 }, '#FFF8E8', UI_COLORS.orange, 18);
   const sName = STOCKS.find(s => s.id === run.activeStockBet!.stockId)?.name ?? '';
   this.modalPool.dyn(`⏳ 已买入 ${sName}  ￥${run.activeStockBet.principal.toFixed(2)}`, { x: 80, y: y + 18, w: 560, h: 40, size: 24, color: '#9C4D00', bold: true });
   this.modalPool.dyn('完成一趟有效摸鱼后自动结算盈亏', { x: 80, y: y + 62, w: 560, h: 32, size: 18, color: UI_COLORS.textSecondary });
   return;
  }

  STOCKS.forEach((s, i) => {
   const b: Box = { x: 58, y: y + i * 204, w: 604, h: 188 };
   uiCard(g, b, '#F7F3EC', UI_COLORS.cardStroke, 18);
   const range = `${(s.range[0] * 100).toFixed(0)}% ~ +${(s.range[1] * 100).toFixed(0)}%`;
   this.modalPool.dyn(`${s.name}`, { x: 78, y: b.y + 14, w: 260, h: 36, size: 24, color: UI_COLORS.textPrimary, bold: true });
   uiRect(g, { x: 350, y: b.y + 16, w: 120, h: 32 }, '#EAE4DA', undefined, 10);
   this.modalPool.dyn(s.style, { x: 350, y: b.y + 16, w: 120, h: 32, size: 15, color: UI_COLORS.textSecondary, bold: true, align: Label.HorizontalAlign.CENTER });
   this.modalPool.dyn(`波动 ${range}`, { x: 78, y: b.y + 56, w: 400, h: 30, size: 17, color: UI_COLORS.green, bold: true });

   STOCK_BET_RATIOS.forEach((ratio, j) => {
    const rb: Box = { x: 78 + j * 194, y: b.y + 98, w: 176, h: 70 };
    uiButton3D(g, rb, UI_COLORS.blue, UI_COLORS.blueShadow, false, 14);
    this.modalPool.dyn(`投 ${(ratio * 100).toFixed(0)}%`, { x: rb.x, y: rb.y, w: rb.w, h: rb.h, size: 22, color: '#FFF', bold: true, align: Label.HorizontalAlign.CENTER });
    if (run.cash > 0) this.modalZones.push({ ...rb, id: `bet:${s.id}:${ratio}` });
   });
  });
 }

 private renderScratch(g: Graphics, snap: DeskSnapshot): void {
  const run = snap.run;
  this.modalPool.dyn('🎟️ 好运刮卡', { x: 64, y: 114, w: 480, h: 48, size: 32, color: UI_COLORS.textPrimary, bold: true });
  this.modalPool.dyn(`￥${SCRATCH_CARD_PRICE}/张 · 库存 ${run.scratchCardsAvailable} 张（每趟补货 1 张）`, { x: 64, y: 168, w: 560, h: 32, size: 19, color: UI_COLORS.textSecondary });

  // 合规概率公示
  uiCard(g, { x: 58, y: 218, w: 604, h: 324 }, '#F7F3EC', UI_COLORS.cardStroke, 18);
  this.modalPool.dyn('📋 奖池概率公示', { x: 78, y: 232, w: 500, h: 36, size: 22, color: UI_COLORS.textPrimary, bold: true });
  SCRATCH_PRIZES.forEach((p, i) => {
   this.modalPool.dyn(`${p.label}  ￥${p.amount}`, { x: 78, y: 278 + i * 50, w: 320, h: 40, size: 21, color: UI_COLORS.textPrimary });
   this.modalPool.dyn(`${(p.probability * 100).toFixed(1)}%`, { x: 440, y: 278 + i * 50, w: 200, h: 40, size: 21, color: '#C86D14', bold: true, align: Label.HorizontalAlign.RIGHT });
  });

  if (snap.scratchResult) {
   const r = snap.scratchResult;
   uiCard(g, { x: 58, y: 572, w: 604, h: 120 }, r.net > 0 ? '#E8F7EE' : '#F2EFEA', r.net > 0 ? '#56B37C' : UI_COLORS.cardStroke, 18);
   this.modalPool.dyn(`🎉 ${r.label}  +￥${r.amount}（净${r.net >= 0 ? '赚' : '亏'} ￥${Math.abs(r.net)}）`, {
    x: 78, y: 586, w: 564, h: 92, size: 25, color: r.net > 0 ? UI_COLORS.green : UI_COLORS.textSecondary, bold: true, align: Label.HorizontalAlign.CENTER,
   });
  }

  const canScratch = run.scratchCardsAvailable > 0 && run.cash >= SCRATCH_CARD_PRICE;
  const sb: Box = { x: 100, y: 748, w: 520, h: 104 };
  uiButton3D(g, sb, canScratch ? UI_COLORS.orange : '#C8C0B4', canScratch ? UI_COLORS.orangeShadow : '#9E968A', false, 22);
  this.modalPool.dyn(
   canScratch ? '👆 立即刮开！' : run.scratchCardsAvailable <= 0 ? '先去摸鱼补货～' : '摸鱼金不足',
   { x: sb.x, y: sb.y, w: sb.w, h: sb.h, size: 27, color: canScratch ? '#3B240B' : '#FFFFFF', bold: true, align: Label.HorizontalAlign.CENTER },
  );
  if (canScratch) this.modalZones.push({ ...sb, id: 'scratch' });
 }

 private renderBossChoice(g: Graphics, snap: DeskSnapshot): void {
  this.modalPool.dyn('💼 终极抉择', { x: 64, y: 146, w: 592, h: 64, size: 40, color: UI_COLORS.textPrimary, bold: true, align: Label.HorizontalAlign.CENTER });
  this.modalPool.dyn(`总资产突破 ￥${snap.totalAssets.toFixed(0)}！`, { x: 80, y: 236, w: 560, h: 48, size: 28, color: UI_COLORS.green, bold: true, align: Label.HorizontalAlign.CENTER });
  const a: Box = { x: 84, y: 380, w: 552, h: 150 };
  const b: Box = { x: 84, y: 570, w: 552, h: 150 };
  uiButton3D(g, a, UI_COLORS.red, UI_COLORS.redShadow, false, 22);
  this.modalPool.dyn('🏢 抄底控股福报科技\n当大股东，掌控公司', { x: a.x, y: a.y, w: a.w, h: a.h, size: 26, color: '#FFF', bold: true, align: Label.HorizontalAlign.CENTER });
  uiButton3D(g, b, UI_COLORS.green, UI_COLORS.greenShadow, false, 22);
  this.modalPool.dyn('🌅 拿钱辞职走人\n买回属于自己的时间', { x: b.x, y: b.y, w: b.w, h: b.h, size: 26, color: '#FFF', bold: true, align: Label.HorizontalAlign.CENTER });
  this.modalZones.push({ ...a, id: 'choice', arg: 'acquire' }, { ...b, id: 'choice', arg: 'resign' });
 }

 private renderStageUpgrade(g: Graphics, snap: DeskSnapshot): void {
  this.modalPool.dyn('🎉 阶段晋级！', { x: 64, y: 170, w: 592, h: 64, size: 38, color: '#C86D14', bold: true, align: Label.HorizontalAlign.CENTER });
  this.modalPool.dyn(STAGE_NOTE_SHORT[snap.run.stage].replace('\n', ' '), { x: 80, y: 290, w: 560, h: 80, size: 34, color: UI_COLORS.textPrimary, bold: true, align: Label.HorizontalAlign.CENTER });
  const ok: Box = { x: 160, y: 470, w: 400, h: 96 };
  uiButton3D(g, ok, UI_COLORS.orange, UI_COLORS.orangeShadow, false, 22);
  this.modalPool.dyn('继续摸鱼！', { x: ok.x, y: ok.y, w: ok.w, h: ok.h, size: 28, color: '#3B240B', bold: true, align: Label.HorizontalAlign.CENTER });
  this.modalZones.push({ ...ok, id: 'close' });
 }

 /* ---- 触摸 ---- */
 onTouchStart(p: TouchPoint): void {
  const list = this.modalKey ? this.modalZones : this.zones;
  for (let i = list.length - 1; i >= 0; i--) {
   if (inside(p.x, p.y, list[i])) {
    this.pending = list[i];
    this.pressedKey = `${list[i].id}:${list[i].arg ?? ''}`;
    return;
   }
  }
  this.pending = null;
  this.pressedKey = null;
 }

 onTouchEnd(p: TouchPoint): void {
  const z = this.pending;
  this.pending = null;
  this.pressedKey = null;
  if (!z || !inside(p.x, p.y, z)) return;
  if (z.id === 'intro') { this.cb.onIntroNext(); return; }
  if (z.id === 'level') { this.cb.onEnterLevel(z.arg as PlayableLevelId); return; }
  if (z.id === 'modal') { this.cb.onOpenModal(z.arg as DeskModal); return; }
  if (z.id === 'close') { this.cb.onCloseModal(); return; }
  if (z.id === 'buy') { this.cb.onBuyItem(z.arg as string); return; }
  if (z.id === 'coffee') { this.cb.onBuyCoffee(); return; }
  if (z.id === 'scratch') { this.cb.onScratch(); return; }
  if (z.id === 'spotlight') { this.cb.onDismissSpotlight(); return; }
  if (z.id === 'choice') { this.cb.onFinalChoice(z.arg as 'acquire' | 'resign'); return; }
  if (z.id === 'secretDebug') { this.cb.onSecretDebugTap(); return; }
  if (z.id === 'debugToggle') { this.cb.onDebugToggle(); return; }
  if (z.id === 'debugCash') { this.cb.onDebugAddCash(); return; }
  if (z.id === 'debugStage') { this.cb.onDebugNextStage(); return; }
  if (z.id.startsWith('bet:')) {
   const [, stockId, ratioStr] = z.id.split(':');
   this.cb.onBetStock(stockId as StockId, Number(ratioStr) as 0.2 | 0.5 | 1.0);
  }
 }

 onTouchCancel(_p: TouchPoint): void {
  this.pending = null;
  this.pressedKey = null;
 }

 toPoint(ui: Vec2): TouchPoint { return uiToLogic(this.root, ui); }

 dispose(): void { this.root.destroy(); }
}
