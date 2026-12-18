/**
 * DeskView（Batch 3）：工位主界面。
 * 开场 3 条通知 → 顶部状态栏（避让微信胶囊）→ 黄色便签 4 阶段 → 3 关入口与 🔥 热点高亮
 * → 底部商店/刮卡 + 电脑角落股市迷你窗 + 新模块一次性 Spotlight 气泡。
 * 互斥子弹窗：none | shop | stock | scratch | stage_upgrade | boss_choice（由 snapshot.modal 驱动）。
 * 纯视图：全部操作经回调上抛 AppRoot；数值/文案全部来自 GameConfig，零硬编码业务数值。
 */
import { Node, Label, Graphics, Vec2, Sprite } from 'cc';
import type { IScreenView, TouchPoint } from './ViewContract';
import type { SafeInsets, Box } from './UiSpec';
import { inside, safePlacement, uiGroup, uiLabel, uiRect, uiProgressBar, uiDim, uiToLogic, uiSprite, spriteReady, LabelPool, DESIGN_W, DESIGN_H } from './UiSpec';
import type { PlayableLevelId, StageId, StockId } from '../domain/Types';
import type { RunProfileData, MetaProfileData, SettlementReport } from '../domain/GameProfile';
import {
 STAGE_CONFIG, LEVEL_UNLOCKS, SHOP_ITEMS, SCRATCH_PRIZES, SCRATCH_CARD_PRICE,
 STOCKS, STOCK_BET_RATIOS, INTRO_NOTIFICATIONS, STAGE4_INTEL_TEXT,
 FINAL_ASSET_THRESHOLD, REDEEMED_LIFE_YUAN_PER_HOUR, HOTSPOT_INCOME_MULTIPLIER, COFFEE_SUSPICION_RELIEF,
} from '../domain/GameConfig';

export type DeskModal = 'none' | 'shop' | 'stock' | 'scratch' | 'stage_upgrade' | 'boss_choice';

export interface DeskSnapshot {
 run: RunProfileData;
 meta: MetaProfileData;
 totalAssets: number;
 cumulativeEarned: number;
 modal: DeskModal;
 /** 最近一次结算报告（结算 toast 展示） */
 lastReport: SettlementReport | null;
 /** 刮卡开奖结果（弹窗内展示） */
 scratchResult: { label: string; amount: number; net: number } | null;
 /** 股市上次结算反馈文案 */
 stockFeedback: string | null;
 /** 开场通知进度（0~3；introSeen 后忽略） */
 introStep: number;
 /** 已解锁关卡 */
 unlockedLevels: readonly PlayableLevelId[];
 /** 开发中关卡（第 2~3 关逻辑 Batch 4/5 落地前标记） */
 devLevels: readonly PlayableLevelId[];
 /** 调试面板是否可见（仅开发模式） */
 debugVisible: boolean;
 debugOpen: boolean;
}

export interface DeskViewCallbacks {
 onIntroNext(): void;
 onEnterLevel(level: PlayableLevelId): void;
 onOpenModal(modal: DeskModal): void;
 onCloseModal(): void;
 onBuyItem(itemId: string): void;
 onBuyCoffee(): void;
 onBetStock(stockId: StockId, ratio: 0.2 | 0.5 | 1.0): void;
 onScratch(): void;
 onDismissSpotlight(): void;
 onFinalChoice(choice: 'acquire' | 'resign'): void;
 onDebugAddCash(): void;
 onDebugNextStage(): void;
 onDebugToggle(): void;
}

interface HitZone extends Box { id: string; arg?: string | number; }

const LEVEL_ORDER: readonly PlayableLevelId[] = ['stall', 'game_work', 'coffee'];

/** 已赎回人生文案：￥30/小时统一口径 */
function redeemedLifeText(cumulative: number): string {
 const hours = cumulative / REDEEMED_LIFE_YUAN_PER_HOUR;
 return hours >= 1 ? `${hours.toFixed(1)} 小时` : `${Math.floor(hours * 60)} 分钟`;
}

/** 阶段进度条标题与分子分母 */
function stageProgress(run: RunProfileData, totalAssets: number, cumulative: number): { title: string; cur: number; target: number } {
 const cfg = STAGE_CONFIG[run.stage];
 const names: Record<StageId, string> = { 1: '摸回扣款', 2: '摸出生活费', 3: '攒够裸辞底气', 4: '抄底福报科技' };
 if (run.stage === 4) return { title: names[4], cur: totalAssets, target: FINAL_ASSET_THRESHOLD };
 return { title: names[run.stage], cur: cumulative, target: cfg.nextThreshold };
}

export class DeskView implements IScreenView<DeskSnapshot> {
 readonly root: Node;
 private bg: Graphics;
 private fx: Graphics;
 private artNode: Node;
 private deskSprite: Sprite;
 private bossSprite: Sprite;
 private labelsNode: Node;
 private modalNode: Node;
 private pool: LabelPool;
 private modalPool: LabelPool;
 private staticLabels = new Map<string, Label>();
 private zones: HitZone[] = [];
 private modalZones: HitZone[] = [];
 private modalKey = '';
 private pending: HitZone | null = null;

 constructor(canvas: Node, private readonly cb: DeskViewCallbacks) {
  this.root = uiGroup(canvas, 'DeskRoot');
  this.bg = uiGroup(this.root, 'Bg').addComponent(Graphics);
  // 贴图层：bg 之上、fx 之下（迷你窗/文案/按钮不被图片遮挡）
  this.artNode = uiGroup(this.root, 'Art');
  // 工位主角与办公桌贴图（720×540 源图 → 360×270 等比，置于桌面区上部）
  this.deskSprite = uiSprite(this.artNode, 'desk-bg', 'desk_bg', { x: 20, y: 236, w: 360, h: 270 });
  // 老板怀疑度小头像（256×258 源图 → 48×48 等比），置于怀疑度文字左侧，不遮挡进度条
  this.bossSprite = uiSprite(this.artNode, 'boss-avatar', 'boss_avatar', { x: 36, y: 100, w: 48, h: 48 });
  this.fx = uiGroup(this.root, 'Fx').addComponent(Graphics);
  this.labelsNode = uiGroup(this.root, 'Labels');
  this.modalNode = uiGroup(this.root, 'Modal');
  this.pool = new LabelPool(this.labelsNode);
  this.modalPool = new LabelPool(this.modalNode);
  this.modalNode.active = false;

  const L = (id: string, y: number, size: number, color: string, bold = false, align = Label.HorizontalAlign.LEFT, x = 36, w = 648, h = 40) => {
   this.staticLabels.set(id, uiLabel(this.labelsNode, id, '', { x, y, w, h, size, color, bold, align }));
  };
  L('cash', 24, 40, '#227447', true);
  L('assets', 74, 22, '#6A625B');
  L('suspicion', 108, 24, '#B5261A', true, Label.HorizontalAlign.LEFT, 92, 592, 40);
  L('stageTitle', 148, 22, '#4A433D', true);
  L('toast', 1150, 22, '#3B342E', false, Label.HorizontalAlign.CENTER, 20, 680, 60);
  // 便签文案：小字号窄版，置于黄色便签内
  this.staticLabels.set('note', uiLabel(this.labelsNode, 'note', '', { x: 416, y: 252, w: 256, h: 120, size: 20, color: '#5C4A1E', bold: true }));
  this.staticLabels.get('note')!.lineHeight = 28;
 }

 layout(width: number, height: number, insets: SafeInsets): void {
  const p = safePlacement(width, height, insets);
  this.root.setScale(p.scale, p.scale, 1);
  this.root.setPosition(p.x, p.y);
 }

 render(snap: DeskSnapshot): void {
  this.bg.clear();
  this.fx.clear();
  this.pool.begin();
  this.zones = [];
  const run = snap.run;

  /* ---- 开场 3 条通知（introSeen=false 时全屏接管） ---- */
  if (!run.introSeen) {
   this.artNode.active = false;      // 开场页不显示工位贴图/头像
   this.renderIntro(snap);
   this.pool.end();
   return;
  }
  this.artNode.active = true;

  /* ---- 顶部状态栏（safePlacement 已整体避让胶囊） ---- */
  uiRect(this.bg, { x: 20, y: 14, w: 680, h: 200 }, '#FFFDF9', '#D6C7B2', 18);
  this.staticLabels.get('cash')!.string = `💰 摸鱼金 ￥${run.cash.toFixed(2)}`;
  this.staticLabels.get('assets')!.string = `总资产 ￥${snap.totalAssets.toFixed(2)} · 已赎回人生 ${redeemedLifeText(snap.cumulativeEarned)}`;
  this.staticLabels.get('suspicion')!.string = `👀 老板怀疑度 ${Math.floor(run.suspicion)}%`;
  uiProgressBar(this.bg, { x: 380, y: 114, w: 300, h: 14 }, run.suspicion / 100, run.suspicion >= 70 ? '#D94336' : '#E59C3C');
  const prog = stageProgress(run, snap.totalAssets, snap.cumulativeEarned);
  this.staticLabels.get('stageTitle')!.string = `🎯 ${prog.title} ￥${Math.floor(prog.cur).toLocaleString()} / ￥${prog.target.toLocaleString()}`;
  uiProgressBar(this.bg, { x: 36, y: 182, w: 648, h: 12 }, prog.cur / prog.target, '#3B78B8');

  /* ---- 黄色便签（阶段目标） ---- */
  uiRect(this.bg, { x: 400, y: 236, w: 288, h: 150 }, '#F5D76E', '#C9A83C', 8);
  this.staticLabels.get('note')!.string = STAGE_CONFIG[run.stage].noteText;

  /* ---- 工位桌面区（贴图底座 + 生活物件视觉成长） ---- */
  uiRect(this.bg, { x: 20, y: 236, w: 360, h: 320 }, '#E5D8C5', '#B5A189', 16);
  // desk_bg 贴图（360×270 等比）覆盖桌面区上部；加载失败时色块兜底自然透出
  const deskArt = spriteReady('desk_bg');
  this.deskSprite.node.active = deskArt;
  if (!deskArt) {
   this.pool.dyn('🖥 我的工位', { x: 40, y: 250, w: 320, h: 36, size: 24, color: '#574F49', bold: true });
  }
  // 电脑角落股市迷你窗（阶段 2 解锁）
  if (run.stage >= 2) {
   const mini: Box = { x: 40, y: 300, w: 200, h: 100 };
   uiRect(this.fx, mini, '#23201E', '#3B78B8', 8);
   this.pool.dyn('📈 带薪炒股', { x: 52, y: 308, w: 176, h: 30, size: 20, color: '#7FD1A0', bold: true });
   const betText = run.activeStockBet
    ? `持仓 ￥${run.activeStockBet.principal.toFixed(0)}`
    : '一键下注 →';
   this.pool.dyn(betText, { x: 52, y: 344, w: 176, h: 44, size: 18, color: '#FFFDF9' });
   this.zones.push({ ...mini, id: 'modal', arg: 'stock' });
   if (run.activeStockTip) {
    this.pool.dyn('📩 有内幕纸条！', { x: 40, y: 408, w: 200, h: 30, size: 18, color: '#B5261A', bold: true });
   }
  }
  // 3 件生活疗愈物件（Batch 6 完善视觉；贴图模式下横排于图片下方留白带）
  const owned = new Set(run.ownedItemIds);
  const decoY = deskArt ? 514 : 430;
  const decoH = deskArt ? 30 : 32;
  const decoSize = deskArt ? 16 : 20;
  let decoX = 40;
  const deco = (text: string, color: string) => {
   this.pool.dyn(text, { x: decoX, y: deskArt ? decoY : decoY + (decoX - 40) / 112 * 36, w: deskArt ? 110 : 220, h: decoH, size: decoSize, color });
   decoX += 112;
  };
  if (owned.has('succulent')) deco('🌵 小多肉', '#227447');
  if (owned.has('cat_food')) deco('🐈 小猫', '#9C4D00');
  if (owned.has('parents_checkup')) deco('🖼 体检卡', '#6A625B');

  /* ---- 3 关入口（热点 🔥 1.5x 高亮；开发中标记） ---- */
  LEVEL_ORDER.forEach((lvl, i) => {
   const info = LEVEL_UNLOCKS[lvl];
   const unlocked = snap.unlockedLevels.includes(lvl);
   const dev = snap.devLevels.includes(lvl);
   const hot = run.hotspotLevel === lvl;
   const b: Box = { x: 20, y: 580 + i * 150, w: 680, h: 130 };
   const fill = !unlocked ? '#D8D2C8' : hot ? '#FFE9C7' : '#FFFDF9';
   const stroke = hot ? '#E59C3C' : '#C4AD91';
   uiRect(this.bg, b, fill, stroke, 18);
   const title = `${info.icon} ${info.name}` + (hot ? `  🔥 黄金档 ${HOTSPOT_INCOME_MULTIPLIER}x` : '');
   this.pool.dyn(title, { x: 44, y: 596 + i * 150, w: 500, h: 48, size: 30, color: unlocked ? '#23201E' : '#999086', bold: true });
   const sub = !unlocked ? `阶段 ${info.stage} 解锁` : dev ? '🚧 开发中（敬请期待）' : hot ? `本趟收益 ×${HOTSPOT_INCOME_MULTIPLIER} · 老板巡逻更少` : '点击即玩';
   this.pool.dyn(sub, { x: 44, y: 650 + i * 150, w: 500, h: 40, size: 22, color: hot ? '#9C4D00' : '#6A625B' });
   if (unlocked && !dev) this.zones.push({ ...b, id: 'level', arg: lvl });
  });

  /* ---- 底部功能栏 ---- */
  const shopBtn: Box = { x: 20, y: 1046, w: 332, h: 92 };
  const scratchBtn: Box = { x: 368, y: 1046, w: 332, h: 92 };
  uiRect(this.bg, shopBtn, '#3B78B8', '#285280', 18);
  this.pool.dyn('🛒 摸鱼商店', { x: shopBtn.x, y: shopBtn.y, w: shopBtn.w, h: shopBtn.h, size: 28, color: '#FFFFFF', bold: true, align: Label.HorizontalAlign.CENTER });
  this.zones.push({ ...shopBtn, id: 'modal', arg: 'shop' });
  const hasCard = run.scratchCardsAvailable > 0;
  uiRect(this.bg, scratchBtn, hasCard ? '#E59C3C' : '#A79B8D', '#AF7B34', 18);
  this.pool.dyn(hasCard ? '🎟️ 好运刮卡 ×1' : '🎟️ 好运刮卡（摸鱼补货）', { x: scratchBtn.x, y: scratchBtn.y, w: scratchBtn.w, h: scratchBtn.h, size: 24, color: '#FFFFFF', bold: true, align: Label.HorizontalAlign.CENTER });
  this.zones.push({ ...scratchBtn, id: 'modal', arg: 'scratch' });

  /* ---- 结算 toast ---- */
  this.staticLabels.get('toast')!.string = this.reportToast(snap.lastReport);

  /* ---- Spotlight 一次性气泡 ---- */
  if (run.pendingSpotlights.length > 0) {
   const tip = run.pendingSpotlights[0];
   const bubble: Box = { x: 80, y: 960, w: 560, h: 70 };
   uiRect(this.fx, bubble, '#23201E', '#E59C3C', 16);
   this.pool.dyn(this.spotlightText(tip), { x: 96, y: 968, w: 460, h: 54, size: 22, color: '#FFFDF9' });
   this.pool.dyn('✕', { x: 596, y: 968, w: 40, h: 54, size: 26, color: '#E59C3C', bold: true, align: Label.HorizontalAlign.CENTER });
   this.zones.push({ ...bubble, id: 'spotlight' });
  }

  /* ---- 终局二选一优先弹出 ---- */
  const effectiveModal: DeskModal = run.pendingFinalChoice ? 'boss_choice' : snap.modal;
  this.renderModal(snap, effectiveModal);

  /* ---- 调试面板（仅开发模式；置于桌面区与关卡入口间的留白带，不遮挡便签/入口） ---- */
  if (snap.debugVisible) {
   const dbg: Box = { x: 620, y: 550, w: 80, h: 24 };
   uiRect(this.fx, dbg, '#23201E', '#D94336', 6);
   this.pool.dyn('🛠 DEV', { x: dbg.x, y: dbg.y, w: dbg.w, h: dbg.h, size: 14, color: '#D94336', bold: true, align: Label.HorizontalAlign.CENTER });
   this.zones.push({ ...dbg, id: 'debugToggle' });
   if (snap.debugOpen) {
    const addBtn: Box = { x: 480, y: 550, w: 130, h: 24 };
    const stageBtn: Box = { x: 340, y: 550, w: 130, h: 24 };
    uiRect(this.fx, addBtn, '#227447', '#1C5E3A', 6);
    this.pool.dyn('+10万', { x: addBtn.x, y: addBtn.y, w: addBtn.w, h: addBtn.h, size: 14, color: '#FFF', bold: true, align: Label.HorizontalAlign.CENTER });
    uiRect(this.fx, stageBtn, '#3B78B8', '#285280', 6);
    this.pool.dyn('升阶段', { x: stageBtn.x, y: stageBtn.y, w: stageBtn.w, h: stageBtn.h, size: 14, color: '#FFF', bold: true, align: Label.HorizontalAlign.CENTER });
    this.zones.push({ ...addBtn, id: 'debugCash' }, { ...stageBtn, id: 'debugStage' });
   }
  }

  this.pool.end();
 }

 private reportToast(r: SettlementReport | null): string {
  if (!r) return '点击关卡入口，开始带薪摸鱼！';
  const parts = [`本趟 +￥${r.levelCash.toFixed(2)}`];
  if (r.dividend > 0) parts.push(`分红 +￥${r.dividend.toFixed(0)}`);
  if (r.stockRefunded) parts.push('股票本金已退回');
  else if (r.stockNet !== 0) parts.push(`股市 ${r.stockNet > 0 ? '+' : ''}￥${r.stockNet.toFixed(2)}`);
  if (r.nPlusOneTriggered) parts.push('⚠️ 被优化！N+1 结算');
  if (r.newStage > 1 && r.finalChoiceTriggered) parts.push('🎉 终局已解锁！');
  return parts.join(' · ');
 }

 private spotlightText(id: string): string {
  const map: Record<string, string> = {
   level_2: '🎮 新关卡解锁：工位电脑（带薪打游戏）！',
   stock: '📈 新模块：《带薪炒股》迷你行情窗上线！',
   contacts: '🤝 职场人脉上架商店：眼线预警 + 内幕纸条！',
   level_3: '☕ 新关卡解锁：楼下街角（带薪买咖啡）！',
   dividend: '💼 副业分红上架：每趟有效摸鱼自动到账！',
   stage4_intel: STAGE4_INTEL_TEXT,
  };
  return map[id] ?? '✨ 新内容解锁！';
 }

 /* ---- 开场：3 条极简通知逐条点击 ---- */
 private renderIntro(snap: DeskSnapshot): void {
  uiRect(this.bg, { x: 0, y: 0, w: DESIGN_W, h: DESIGN_H }, '#2B2723', undefined, 0);
  uiRect(this.bg, { x: 60, y: 300, w: 600, h: 560 }, '#E5D8C5', '#B5A189', 20);
  uiRect(this.bg, { x: 90, y: 340, w: 540, h: 380 }, '#23201E', '#574F49', 12);
  const step = Math.min(snap.introStep, INTRO_NOTIFICATIONS.length - 1);
  this.pool.dyn('🖥 工位电脑', { x: 90, y: 250, w: 540, h: 40, size: 26, color: '#D6C7B2', bold: true, align: Label.HorizontalAlign.CENTER });
  this.pool.dyn(INTRO_NOTIFICATIONS[step], { x: 116, y: 380, w: 488, h: 280, size: 26, color: '#7FD1A0' });
  this.pool.dyn(`（${step + 1}/${INTRO_NOTIFICATIONS.length}）点击继续`, { x: 90, y: 760, w: 540, h: 60, size: 24, color: '#9C4D00', bold: true, align: Label.HorizontalAlign.CENTER });
  this.zones.push({ x: 0, y: 0, w: DESIGN_W, h: DESIGN_H, id: 'intro' });
 }

 /* ---- 互斥子弹窗 ---- */
 private renderModal(snap: DeskSnapshot, modal: DeskModal): void {
  if (modal === 'none') {
   if (this.modalKey) {
    this.modalKey = '';
    this.modalNode.active = false;
    this.modalNode.removeAllChildren();
    this.modalZones = [];
   }
   return;
  }
  const run = snap.run;
  const key = `${modal}-${run.cash}-${run.ownedItemIds.length}-${run.scratchCardsAvailable}-${run.activeStockBet?.principal ?? 0}-${snap.scratchResult?.amount ?? ''}-${run.pendingFinalChoice}`;
  if (key === this.modalKey) return;
  this.modalKey = key;
  this.modalNode.active = true;
  this.modalNode.removeAllChildren();
  this.modalZones = [];
  const g = uiGroup(this.modalNode, 'Panel').addComponent(Graphics);
  this.modalPool = new LabelPool(this.modalNode);
  this.modalPool.begin();
  uiDim(g);

  const close: Box = { x: 596, y: 96, w: 88, h: 64 };
  const panel: Box = { x: 40, y: 88, w: 640, h: 1104 };
  uiRect(g, panel, '#FFFDF9', '#C4AD91', 26);
  uiRect(g, close, '#EFE6D8', '#C4AD91', 14);
  this.modalPool.dyn('✕', { x: close.x, y: close.y, w: close.w, h: close.h, size: 30, color: '#574F49', bold: true, align: Label.HorizontalAlign.CENTER });
  if (modal !== 'boss_choice') this.modalZones.push({ ...close, id: 'close' });

  if (modal === 'shop') this.renderShop(g, snap);
  else if (modal === 'stock') this.renderStock(g, snap);
  else if (modal === 'scratch') this.renderScratch(g, snap);
  else if (modal === 'boss_choice') this.renderBossChoice(g, snap);
  else if (modal === 'stage_upgrade') this.renderStageUpgrade(g, snap);

  this.modalPool.end();
 }

 private renderShop(g: Graphics, snap: DeskSnapshot): void {
  const run = snap.run;
  this.modalPool.dyn('🛒 摸鱼商店', { x: 72, y: 108, w: 500, h: 56, size: 34, color: '#23201E', bold: true });
  this.modalPool.dyn(`摸鱼金 ￥${run.cash.toFixed(2)}`, { x: 72, y: 168, w: 500, h: 36, size: 22, color: '#227447', bold: true });
  const owned = new Set(run.ownedItemIds);
  const items = SHOP_ITEMS.filter(i => i.unlockStage <= run.stage);
  // 2 列网格：最多 14 项 = 7 行 × 110px（y 210..980），咖啡行紧随其后，全部落在面板内
  const colW = 292;
  const rowH = 110;
  const top = 210;
  items.forEach((item, i) => {
   const col = i % 2;
   const row = Math.floor(i / 2);
   const b: Box = { x: 64 + col * (colW + 8), y: top + row * rowH, w: colW, h: rowH - 10 };
   const has = owned.has(item.id);
   const afford = run.cash >= item.price;
   uiRect(g, b, has ? '#DDF0E4' : afford ? '#FFF5E0' : '#EFECE6', has ? '#5CA374' : afford ? '#E59C3C' : '#CCC4B8', 12);
   this.modalPool.dyn(item.name, { x: b.x + 12, y: b.y + 6, w: colW - 24, h: 32, size: 19, color: '#23201E', bold: true });
   this.modalPool.dyn(has ? '✅ 已配备' : `￥${item.price}`, { x: b.x + 12, y: b.y + 40, w: colW - 24, h: 28, size: 18, color: has ? '#227447' : afford ? '#9C4D00' : '#999086', bold: true });
   this.modalPool.dyn(item.desc, { x: b.x + 12, y: b.y + 68, w: colW - 24, h: 30, size: 13, color: '#6A625B' });
   if (!has && afford) this.modalZones.push({ ...b, id: 'buy', arg: item.id });
  });
  // 请老板喝咖啡（消耗品，随时可买）：紧跟商品网格之后
  const rows = Math.ceil(items.length / 2);
  const coffeePrice = STAGE_CONFIG[run.stage].coffeePrice;
  const cb: Box = { x: 64, y: top + rows * rowH + 6, w: 592, h: 78 };
  const afford = run.cash >= coffeePrice;
  uiRect(g, cb, afford ? '#F2ECE1' : '#EFECE6', afford ? '#8B7968' : '#CCC4B8', 12);
  this.modalPool.dyn(`☕ 请老板喝咖啡（怀疑度 -${COFFEE_SUSPICION_RELIEF}）￥${coffeePrice}`, { x: 80, y: cb.y + 6, w: 560, h: 66, size: 22, color: afford ? '#23201E' : '#999086', bold: true });
  if (afford) this.modalZones.push({ ...cb, id: 'coffee' });
 }

 private renderStock(g: Graphics, snap: DeskSnapshot): void {
  const run = snap.run;
  this.modalPool.dyn('📈 带薪炒股', { x: 72, y: 108, w: 500, h: 56, size: 34, color: '#23201E', bold: true });
  this.modalPool.dyn(`可投现金 ￥${run.cash.toFixed(2)}（买定离手，有效摸鱼后自动结算）`, { x: 72, y: 170, w: 560, h: 40, size: 20, color: '#6A625B' });
  let y = 224;
  if (run.activeStockTip) {
   uiRect(g, { x: 64, y, w: 592, h: 88 }, '#FFF1EE', '#D94336', 12);
   this.modalPool.dyn(`📩 内幕纸条：${run.activeStockTip.headline}`, { x: 80, y: y + 8, w: 560, h: 72, size: 20, color: '#B5261A', bold: true });
   y += 104;
  }
  if (snap.stockFeedback) {
   this.modalPool.dyn(snap.stockFeedback, { x: 72, y, w: 560, h: 60, size: 20, color: '#4A433D' });
   y += 72;
  }
  if (run.activeStockBet) {
   this.modalPool.dyn(`⏳ 已持仓：本金 ￥${run.activeStockBet.principal.toFixed(2)}（本趟结算后返还）`, { x: 72, y, w: 560, h: 60, size: 22, color: '#9C4D00', bold: true });
   return;
  }
  STOCKS.forEach((s, i) => {
   const b: Box = { x: 64, y: y + i * 210, w: 592, h: 194 };
   uiRect(g, b, '#F2ECE1', '#C4AD91', 14);
   const range = `${(s.range[0] * 100).toFixed(0)}% ~ +${(s.range[1] * 100).toFixed(0)}%`;
   this.modalPool.dyn(`${s.name}（${s.style}）`, { x: 80, y: b.y + 10, w: 400, h: 40, size: 24, color: '#23201E', bold: true });
   this.modalPool.dyn(`单趟波动 ${range}`, { x: 80, y: b.y + 54, w: 400, h: 34, size: 18, color: '#6A625B' });
   STOCK_BET_RATIOS.forEach((ratio, j) => {
    const rb: Box = { x: 80 + j * 190, y: b.y + 100, w: 174, h: 74 };
    uiRect(g, rb, '#3B78B8', '#285280', 12);
    this.modalPool.dyn(`投 ${(ratio * 100).toFixed(0)}%`, { x: rb.x, y: rb.y, w: rb.w, h: rb.h, size: 24, color: '#FFF', bold: true, align: Label.HorizontalAlign.CENTER });
    if (run.cash > 0) this.modalZones.push({ ...rb, id: `bet:${s.id}:${ratio}` });
   });
  });
 }

 private renderScratch(g: Graphics, snap: DeskSnapshot): void {
  const run = snap.run;
  this.modalPool.dyn('🎟️ 楼下好运刮卡', { x: 72, y: 108, w: 500, h: 56, size: 34, color: '#23201E', bold: true });
  this.modalPool.dyn(`每张 ￥${SCRATCH_CARD_PRICE} · 每趟有效摸鱼补货 1 张 · 当前库存 ${run.scratchCardsAvailable} 张`, { x: 72, y: 170, w: 560, h: 40, size: 20, color: '#6A625B' });
  // 完整概率公示（合规）
  uiRect(g, { x: 64, y: 224, w: 592, h: 330 }, '#F2ECE1', '#C4AD91', 14);
  this.modalPool.dyn('📋 奖池概率公示', { x: 80, y: 236, w: 500, h: 40, size: 24, color: '#23201E', bold: true });
  SCRATCH_PRIZES.forEach((p, i) => {
   this.modalPool.dyn(`${p.label}  ￥${p.amount}`, { x: 80, y: 284 + i * 52, w: 320, h: 44, size: 22, color: '#4A433D' });
   this.modalPool.dyn(`${(p.probability * 100).toFixed(1)}%`, { x: 440, y: 284 + i * 52, w: 200, h: 44, size: 22, color: '#9C4D00', bold: true, align: Label.HorizontalAlign.RIGHT });
  });
  if (snap.scratchResult) {
   const r = snap.scratchResult;
   uiRect(g, { x: 64, y: 580, w: 592, h: 130 }, r.net > 0 ? '#DDF0E4' : '#EFECE6', r.net > 0 ? '#5CA374' : '#CCC4B8', 16);
   this.modalPool.dyn(`🎉 ${r.label}！奖金 ￥${r.amount}（净${r.net >= 0 ? '赚' : '亏'} ￥${Math.abs(r.net)}）`, { x: 80, y: 596, w: 560, h: 98, size: 26, color: r.net > 0 ? '#227447' : '#6A625B', bold: true, align: Label.HorizontalAlign.CENTER });
  }
  const canScratch = run.scratchCardsAvailable > 0 && run.cash >= SCRATCH_CARD_PRICE;
  const sb: Box = { x: 100, y: 760, w: 520, h: 110 };
  uiRect(g, sb, canScratch ? '#E59C3C' : '#A79B8D', '#AF7B34', 20);
  this.modalPool.dyn(canScratch ? '👆 一键刮开！' : run.scratchCardsAvailable <= 0 ? '先去摸鱼补货～' : '摸鱼金不足', { x: sb.x, y: sb.y, w: sb.w, h: sb.h, size: 28, color: '#FFF', bold: true, align: Label.HorizontalAlign.CENTER });
  if (canScratch) this.modalZones.push({ ...sb, id: 'scratch' });
 }

 private renderBossChoice(g: Graphics, snap: DeskSnapshot): void {
  this.modalPool.dyn('💼 终极抉择', { x: 72, y: 140, w: 560, h: 70, size: 42, color: '#23201E', bold: true, align: Label.HorizontalAlign.CENTER });
  this.modalPool.dyn(`总资产已达 ￥${snap.totalAssets.toFixed(0)}！\n老周的股权正在打折甩卖——`, { x: 88, y: 240, w: 544, h: 130, size: 26, color: '#4A433D', align: Label.HorizontalAlign.CENTER });
  const a: Box = { x: 88, y: 440, w: 544, h: 150 };
  const b: Box = { x: 88, y: 630, w: 544, h: 150 };
  uiRect(g, a, '#B5261A', '#7E150C', 20);
  this.modalPool.dyn('🏢 抄底控股福报科技\n（当老板，走上人生巅峰？）', { x: a.x, y: a.y, w: a.w, h: a.h, size: 26, color: '#FFF', bold: true, align: Label.HorizontalAlign.CENTER });
  uiRect(g, b, '#2F8F5B', '#1C5E3A', 20);
  this.modalPool.dyn('🌅 攒够一百万，辞职走人\n（买回属于自己的时间）', { x: b.x, y: b.y, w: b.w, h: b.h, size: 26, color: '#FFF', bold: true, align: Label.HorizontalAlign.CENTER });
  this.modalZones.push({ ...a, id: 'choice', arg: 'acquire' }, { ...b, id: 'choice', arg: 'resign' });
 }

 private renderStageUpgrade(g: Graphics, snap: DeskSnapshot): void {
  this.modalPool.dyn('🎉 阶段晋级！', { x: 72, y: 160, w: 560, h: 70, size: 40, color: '#9C4D00', bold: true, align: Label.HorizontalAlign.CENTER });
  this.modalPool.dyn(`新目标：${STAGE_CONFIG[snap.run.stage].noteText}`, { x: 88, y: 280, w: 544, h: 160, size: 26, color: '#4A433D', align: Label.HorizontalAlign.CENTER });
  const ok: Box = { x: 160, y: 520, w: 400, h: 100 };
  uiRect(g, ok, '#E59C3C', '#AF7B34', 20);
  this.modalPool.dyn('继续摸鱼！', { x: ok.x, y: ok.y, w: ok.w, h: ok.h, size: 28, color: '#23201E', bold: true, align: Label.HorizontalAlign.CENTER });
  this.modalZones.push({ ...ok, id: 'close' });
 }

 /* ---- 触摸 ---- */
 onTouchStart(p: TouchPoint): void {
  const list = this.modalKey ? this.modalZones : this.zones;
  for (let i = list.length - 1; i >= 0; i--) {
   if (inside(p.x, p.y, list[i])) { this.pending = list[i]; return; }
  }
  this.pending = null;
 }

 onTouchEnd(p: TouchPoint): void {
  const z = this.pending;
  this.pending = null;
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
  if (z.id === 'debugToggle') { this.cb.onDebugToggle(); return; }
  if (z.id === 'debugCash') { this.cb.onDebugAddCash(); return; }
  if (z.id === 'debugStage') { this.cb.onDebugNextStage(); return; }
  if (z.id.startsWith('bet:')) {
   const [, stockId, ratioStr] = z.id.split(':');
   this.cb.onBetStock(stockId as StockId, Number(ratioStr) as 0.2 | 0.5 | 1.0);
  }
 }

 onTouchCancel(_p: TouchPoint): void { this.pending = null; }

 toPoint(ui: Vec2): TouchPoint { return uiToLogic(this.root, ui); }

 dispose(): void { this.root.destroy(); }
}