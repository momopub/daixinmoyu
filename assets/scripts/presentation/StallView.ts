/**
 * 第 1 关视图（V2.1，Batch 2）：实现 IScreenView<StallSnapshot>。
 * 纯代码 Graphics + Label 池 + UiSpec 720×1280 坐标系；
 * 所有用户操作通过构造函数注入回调上抛 AppRoot，View 不修改 domain 状态、不写死数值。
 * V2.1 痛点②：门缝只画鞋子视觉特征（颜色/形状），不再出现身份文字剧透。
 */
import { Node, UITransform, Label, Graphics, Color, Vec3, Vec2, Sprite } from 'cc';
import type { StallState } from '../domain/StallLevel';
import type { LevelResult } from '../domain/LevelContract';
import type { IScreenView, TouchPoint } from './ViewContract';
import { Box, SafeInsets, safePlacement, inside, uiSprite, applySpriteFrame, spriteReady } from './UiSpec';
import { calcLevelIncome, VALID_TRIP_SECONDS } from '../domain/IncomeCalc';
import { STALL_PARAMS, SHOP_ITEMS, SHOP_ITEM_MAP } from '../domain/GameConfig';

export interface StallHitZone extends Box {
 id: string;
 arg?: number;
}

/** 视图快照：domain 状态 + AppRoot 提供的展示上下文（View 只读） */
export interface StallSnapshot {
 state: StallState;
 /** 本趟锁趟上下文（HUD 实时跳钱与 IncomeCalc 同源折算预览） */
 ctx: { stageMultiplier: number; hotspotIncomeMultiplier: number };
 /** 账户累计摸鱼金（AppRoot 注入，View 不做累加） */
 totalMoney: number;
 /** 当前阶段（商店价格/解锁展示用） */
 stage: 1 | 2 | 3 | 4;
 /** 已购永久道具 */
 ownedItemIds: ReadonlySet<string>;
 result: LevelResult | null;
 /** 本趟最终收益（结算后由 AppRoot 经 IncomeCalc 折算注入） */
 finalCash: number | null;
}

/** 视图回调：全部用户意图上抛 AppRoot */
export interface StallViewCallbacks {
 onBrowseToggle(): void;
 onStretch(): void;
 onMute(): void;
 onPaper(): void;
 onAnswer(optionIndex: number): void;
 onLeave(): void;
 onStart(): void;
 onBuy(itemId: string): void;
 onNext(): void;
}

/** 第 1 关精简商店展示项（从 GameConfig 单源取价格/文案，View 零硬编码） */
const STALL_SHOP_IDS = ['tissue', 'privacy_headset', 'receptionist_milktea'] as const;
const stallShopItems = STALL_SHOP_IDS
 .map(id => SHOP_ITEMS.find(i => i.id === id)!)
 .filter(Boolean);

export class StallView implements IScreenView<StallSnapshot> {
 readonly root: Node;
 private bg: Graphics;
 private fx: Graphics;
 private artNode: Node;
 private doorSprite: Sprite;
 private shoeSprite: Sprite;
 private shoeShown: string | null = null;
 private labelsNode: Node;
 private modalNode: Node;
 private labels = new Map<string, Label>();
 private pool: Label[] = [];
 private poolIdx = 0;
 private modalKey = '';
 private pendingTouch: string | null = null;
 private pendingArg: number | undefined;

 constructor(canvas: Node, private readonly cb: StallViewCallbacks) {
  this.root = this.group(canvas, 'StallRoot');
  this.root.addComponent(UITransform).setContentSize(720, 1280);
  this.bg = this.group(this.root, 'Bg').addComponent(Graphics);
  // 贴图层：bg 之上、fx 突发事件面板之下（弹窗/按钮/文案不被图片遮挡）
  this.artNode = this.group(this.root, 'Art');
  // 门板第一人称视角贴图（648×486 源图 → 648×486 等比，居中于门板区 298..818）
  this.doorSprite = uiSprite(this.artNode, 'door-bg', 'stall_door_bg', { x: 36, y: 315, w: 648, h: 486 });
  // 门缝鞋子贴图（按 v.shoe 切换；未加载/失败时隐藏，Graphics 色块鞋兜底）
  this.shoeSprite = uiSprite(this.artNode, 'shoe', 'shoe_boss', { x: 282, y: 812, w: 156, h: 95 });
  this.shoeSprite.node.active = false;
  this.fx = this.group(this.root, 'Fx').addComponent(Graphics);
  this.labelsNode = this.group(this.root, 'Labels');
  this.modalNode = this.group(this.root, 'Modal');

  this.makeLabel('title', '带薪摸鱼 · 1号隔间', 36, 26, 400, 42, 24, '#23201E', true);
  this.makeLabel('total', '摸鱼金 ￥0.00', 440, 26, 244, 42, 24, '#6A625B', true, Label.HorizontalAlign.RIGHT);
  this.makeLabel('earned', '本趟已赚 ￥0.00', 36, 76, 648, 58, 42, '#227447', true);
  this.makeLabel('numb', '腿麻度 0%', 36, 144, 648, 28, 22, '#4A433D', true);
  this.makeLabel('feed', '', 48, 212, 624, 64, 23, '#3B342E', false, Label.HorizontalAlign.CENTER);
 }

 private group(parent: Node, name: string): Node {
  const n = new Node(name);
  n.layer = parent.layer;
  parent.addChild(n);
  return n;
 }

 private makeLabel(
  id: string, str: string, x: number, y: number, w: number, h: number,
  size: number, color: string, bold = false, align = Label.HorizontalAlign.LEFT, parent: Node = this.labelsNode,
 ): Label {
  const n = this.group(parent, id);
  const t = n.addComponent(UITransform);
  t.setAnchorPoint(0, 1);
  t.setContentSize(w, h);
  n.setPosition(x, -y);
  const l = n.addComponent(Label);
  l.string = str;
  l.useSystemFont = true;
  l.fontFamily = 'sans-serif';
  l.fontSize = size;
  l.lineHeight = size + 8;
  l.horizontalAlign = align;
  l.verticalAlign = Label.VerticalAlign.CENTER;
  l.overflow = Label.Overflow.CLAMP;
  l.enableWrapText = true;
  l.isBold = bold;
  l.color = new Color(color);
  this.labels.set(id, l);
  return l;
 }

 private dyn(str: string, x: number, y: number, w: number, h: number, size: number, color: string, bold = false, align = Label.HorizontalAlign.LEFT): void {
  let l = this.pool[this.poolIdx];
  if (!l) {
   l = this.makeLabel(`d-${this.poolIdx}`, str, x, y, w, h, size, color, bold, align);
   this.pool.push(l);
  } else {
   l.node.active = true;
   l.node.setPosition(x, -y);
   l.node.getComponent(UITransform)!.setContentSize(w, h);
   l.fontSize = size;
   l.lineHeight = size + 6;
   l.isBold = bold;
   l.horizontalAlign = align;
   l.color = new Color(color);
   if (l.string !== str) l.string = str;
  }
  this.poolIdx++;
 }

 private rect(g: Graphics, b: Box, fill: string, stroke?: string, r = 14): void {
  g.fillColor = new Color(fill);
  g.roundRect(b.x, -b.y - b.h, b.w, b.h, r);
  g.fill();
  if (stroke) {
   g.lineWidth = 3;
   g.strokeColor = new Color(stroke);
   g.stroke();
  }
 }

 /* ---- IScreenView ---- */

 render(snap: StallSnapshot): void {
  const s = snap.state;
  this.bg.clear();
  this.fx.clear();
  this.poolIdx = 0;
  const zones: StallHitZone[] = [];

  // HUD 实时跳钱：与结算同源 IncomeCalc 折算预览（escaped 口径）
  const preview = calcLevelIncome(
   { rawTimedIncome: s.rawTimedIncome, rawEventBonus: s.rawEventBonus, gearIncomeBonus: snap.ownedItemIds.has('privacy_headset') ? (SHOP_ITEM_MAP.get('privacy_headset')?.incomeBonus ?? 0) : 0 },
   snap.ctx, 'escaped', s.tick * (STALL_PARAMS.tickMs / 1000),
  );
  const durationSec = s.tick * (STALL_PARAMS.tickMs / 1000);

  this.rect(this.bg, { x: 20, y: 18, w: 680, h: 174 }, '#FFFDF9', '#D6C7B2', 18);
  this.labels.get('title')!.string = durationSec >= VALID_TRIP_SECONDS ? '✅ 有效趟次' : `再撑 ${Math.max(0, VALID_TRIP_SECONDS - durationSec).toFixed(0)}s 结算行情`;
  this.labels.get('total')!.string = `摸鱼金 ￥${snap.totalMoney.toFixed(2)}`;
  this.labels.get('earned')!.string = `本趟已赚 ￥${preview.toFixed(2)}`;
  this.labels.get('numb')!.string = `腿麻度 ${Math.floor(s.numb)}%` + (s.numb >= 75 ? '（快麻透了！点活动脚踝）' : '');

  this.rect(this.bg, { x: 36, y: 170, w: 648, h: 12 }, '#EAE0D2', undefined, 6);
  if (s.numb > 0) {
   this.rect(this.bg, { x: 36, y: 170, w: Math.max(10, 648 * (s.numb / 100)), h: 12 }, s.numb >= 75 ? '#D94336' : '#E59C3C', undefined, 6);
  }

  this.rect(this.bg, { x: 20, y: 204, w: 680, h: 78 }, '#F2ECE1', '#D6C7B2', 14);
  this.labels.get('feed')!.string = s.feedText;

  // 隔间门板
  this.rect(this.bg, { x: 36, y: 298, w: 648, h: 520 }, '#E5D8C5', '#B5A189', 16);
  this.rect(this.bg, { x: 560, y: 540, w: 72, h: 28 }, '#8E8378', '#5E554D', 8);
  this.dyn('🔒 反锁中', 550, 504, 100, 32, 18, '#6A625B', true, Label.HorizontalAlign.CENTER);

  // 门缝：只画鞋子视觉特征（V2.1 痛点②，无身份文字）
  this.rect(this.bg, { x: 36, y: 818, w: 648, h: 66 }, '#4B443E', '#2D2824', 8);
  if (!s.visitor) {
   this.shoeSprite.node.active = false;
   this.shoeShown = null;
   this.dyn('门缝下暂时没人… 安稳摸鱼中', 60, 824, 600, 54, 20, '#9E9388', false, Label.HorizontalAlign.CENTER);
  } else {
   const v = s.visitor;
   // 贴图鞋（320×194 等比 → 220 宽，跨门缝上下沿）；加载成功才隐藏色块兜底
   const shoeRes = v.shoe === 'boss' ? 'shoe_boss' : v.shoe === 'colleague' ? 'shoe_colleague' : 'shoe_cleaner';
   // 源图 320×194 / 320×184 等比 → 156 宽（鞋底 907 < 底部按钮 910；鞋顶 812 不压提示文字 766..798）
   const shoeH = v.shoe === 'colleague' ? 90 : 95;
   if (this.shoeShown !== shoeRes) {
    this.shoeShown = shoeRes;
    this.shoeSprite.node.active = false;
    const t = this.shoeSprite.node.getComponent(UITransform)!;
    t.setContentSize(156, shoeH);
    this.shoeSprite.node.setPosition(282, v.shoe === 'colleague' ? -817 : -812);
    applySpriteFrame(this.shoeSprite, shoeRes, sf => {
     if (sf && this.shoeShown === shoeRes) this.shoeSprite.node.active = true;
    });
   }
   const useArt = this.shoeSprite.node.active && spriteReady(shoeRes);
   if (!useArt) {
    // Graphics 色块鞋兜底（贴图未加载/失败时）
    if (v.shoe === 'boss') {
     this.rect(this.fx, { x: 260, y: 828, w: 84, h: 44 }, '#1E1B18', '#000000', 10);
     this.rect(this.fx, { x: 372, y: 828, w: 84, h: 44 }, '#1E1B18', '#000000', 10);
     this.rect(this.fx, { x: 276, y: 834, w: 28, h: 8 }, '#8A857E', undefined, 4);
     this.rect(this.fx, { x: 388, y: 834, w: 28, h: 8 }, '#8A857E', undefined, 4);
    } else if (v.shoe === 'colleague') {
     this.rect(this.fx, { x: 256, y: 826, w: 92, h: 40 }, '#3B78B8', '#285280', 18);
     this.rect(this.fx, { x: 368, y: 826, w: 92, h: 40 }, '#3B78B8', '#285280', 18);
     this.rect(this.fx, { x: 256, y: 862, w: 92, h: 10 }, '#F2EFE9', undefined, 5);
     this.rect(this.fx, { x: 368, y: 862, w: 92, h: 10 }, '#F2EFE9', undefined, 5);
    } else {
     this.rect(this.fx, { x: 262, y: 836, w: 80, h: 28 }, '#E28A9E', '#B45E74', 12);
     this.rect(this.fx, { x: 374, y: 836, w: 80, h: 28 }, '#E28A9E', '#B45E74', 12);
     this.rect(this.fx, { x: 282, y: 830, w: 40, h: 12 }, '#F5CBA0', undefined, 6);
     this.rect(this.fx, { x: 394, y: 830, w: 40, h: 12 }, '#F5CBA0', undefined, 6);
    }
   }
   this.dyn('❗ 门外有人，看鞋判断，选对应答！', 60, 766, 600, 32, 20, '#B5261A', true, Label.HorizontalAlign.CENTER);
  }

  // 突发事件面板
  if (s.visitor) {
   const v = s.visitor;
   this.rect(this.fx, { x: 54, y: 318, w: 612, h: 446 }, '#FFFDF9', '#B5453A', 18);
   const pct = Math.max(0, 1 - v.elapsed / v.duration);
   this.rect(this.fx, { x: 74, y: 336, w: 572 * pct, h: 12 }, '#D94336', undefined, 6);
   this.dyn(v.line, 74, 360, 572, 92, 24, '#23201E', true);
   v.options.forEach((opt, i) => {
    const ob: Box = { x: 74, y: 468 + i * 94, w: 572, h: 78 };
    this.rect(this.fx, ob, '#EFE6D8', '#C4AD91', 14);
    this.dyn(opt.text, ob.x + 16, ob.y, ob.w - 32, ob.h, 23, '#23201E', true, Label.HorizontalAlign.CENTER);
    zones.push({ ...ob, id: 'answer', arg: i });
   });
  } else if (s.speakerAlert) {
   const a = s.speakerAlert;
   this.rect(this.fx, { x: 64, y: 380, w: 592, h: 310 }, '#FFF1EE', '#D94336', 20);
   const pct = Math.max(0, 1 - a.elapsed / a.duration);
   this.rect(this.fx, { x: 88, y: 404, w: 544 * pct, h: 14 }, '#D94336', undefined, 7);
   this.dyn(a.text, 88, 434, 544, 80, 28, '#B5261A', true, Label.HorizontalAlign.CENTER);
   const mb: Box = { x: 130, y: 536, w: 460, h: 116 };
   this.rect(this.fx, mb, '#D94336', '#9B241A', 18);
   this.dyn('🤫 立刻捂住手机静音！', mb.x, mb.y, mb.w, mb.h, 28, '#FFFFFF', true, Label.HorizontalAlign.CENTER);
   zones.push({ ...mb, id: 'mute' });
  } else if (s.noPaperAlert) {
   this.rect(this.fx, { x: 64, y: 400, w: 592, h: 270 }, '#FFF9EB', '#D98A36', 20);
   this.dyn('🧻 糟糕！隔间卷纸用完了！', 88, 430, 544, 70, 28, '#9C4D00', true, Label.HorizontalAlign.CENTER);
   const pb: Box = { x: 130, y: 526, w: 460, h: 108 };
   this.rect(this.fx, pb, '#E59C3C', '#AF7B34', 18);
   this.dyn(snap.ownedItemIds.has('tissue') ? '使用自带抽纸！' : '翻兜找旧小票将就…', pb.x, pb.y, pb.w, pb.h, 26, '#23201E', true, Label.HorizontalAlign.CENTER);
   zones.push({ ...pb, id: 'paper' });
  } else {
   this.dyn(s.browsing ? '📱 正在隔间惬意刷手机\n(收益翻倍中，注意门缝！)' : '😌 收起手机闭目养神中\n(不会触发外放)', 80, 480, 560, 140, 26, '#574F49', true, Label.HorizontalAlign.CENTER);
  }

  // 底部控制
  const browseBtn: Box = { x: 36, y: 910, w: 312, h: 110 };
  const stretchBtn: Box = { x: 372, y: 910, w: 312, h: 110 };
  const leaveBtn: Box = { x: 36, y: 1042, w: 648, h: 118 };
  const cooling = s.stretchCooldownTicks > 0;
  const coolSec = (s.stretchCooldownTicks * (STALL_PARAMS.tickMs / 1000)).toFixed(1);

  this.rect(this.bg, browseBtn, s.browsing ? '#3B78B8' : '#7C746B', '#285280', 18);
  this.dyn(s.browsing ? '📱 正在刷手机\n(点此收起)' : '😌 闭目养神\n(点此刷手机)', browseBtn.x, browseBtn.y, browseBtn.w, browseBtn.h, 24, '#FFFFFF', true, Label.HorizontalAlign.CENTER);

  this.rect(this.bg, stretchBtn, cooling ? '#A79B8D' : s.numb >= 75 ? '#D98A36' : '#8B7968', '#5E5145', 18);
  this.dyn(cooling ? `🦵 脚踝冷却中…\n(${coolSec}s)` : '🦵 活动脚踝\n(缓解腿麻)', stretchBtn.x, stretchBtn.y, stretchBtn.w, stretchBtn.h, 24, '#FFFFFF', true, Label.HorizontalAlign.CENTER);

  this.rect(this.bg, leaveBtn, '#2F8F5B', '#1C5E3A', 22);
  const leaveHint = durationSec < VALID_TRIP_SECONDS ? `（再撑 ${(VALID_TRIP_SECONDS - durationSec).toFixed(0)} 秒结算行情）` : '（落袋为安）';
  this.dyn(`👖 提裤子安全撤离！${leaveHint}`, leaveBtn.x, leaveBtn.y, leaveBtn.w, leaveBtn.h, 28, '#FFFFFF', true, Label.HorizontalAlign.CENTER);

  zones.push({ ...browseBtn, id: 'browse' }, { ...stretchBtn, id: 'stretch' }, { ...leaveBtn, id: 'leave' });
  this.zones = zones;

  for (let i = this.poolIdx; i < this.pool.length; i++) {
   this.pool[i].node.active = false;
  }
 }

 private zones: StallHitZone[] = [];

 onTouchStart(p: TouchPoint): void {
  // 模态优先
  if (this.modalKey) {
   const btn = this.modalButtons.find(b => inside(p.x, p.y, b));
   this.pendingTouch = btn?.id ?? null;
   this.pendingArg = btn?.arg;
   return;
  }
  for (let i = this.zones.length - 1; i >= 0; i--) {
   const z = this.zones[i];
   if (!inside(p.x, p.y, z)) continue;
   this.pendingTouch = z.id;
   this.pendingArg = z.arg;
   return;
  }
  this.pendingTouch = null;
 }

 onTouchEnd(p: TouchPoint): void {
  const id = this.pendingTouch;
  const arg = this.pendingArg;
  this.pendingTouch = null;
  this.pendingArg = undefined;
  if (!id) return;
  // 抬手点须仍在原命中区内（滑出按钮松手不触发，防误触）
  const list = this.modalKey ? this.modalButtons : this.zones;
  const zone = list.find(z => z.id === id && z.arg === arg);
  if (!zone || !inside(p.x, p.y, zone)) return;
  switch (id) {
   case 'browse': this.cb.onBrowseToggle(); break;
   case 'stretch': this.cb.onStretch(); break;
   case 'mute': this.cb.onMute(); break;
   case 'paper': this.cb.onPaper(); break;
   case 'answer': if (arg !== undefined) this.cb.onAnswer(arg); break;
   case 'leave': this.cb.onLeave(); break;
   case 'start': this.cb.onStart(); break;
   case 'buy': if (arg !== undefined) this.cb.onBuy(stallShopItems[arg].id); break;
   case 'next': this.cb.onNext(); break;
  }
 }

 onTouchCancel(_p: TouchPoint): void {
  this.pendingTouch = null;
  this.pendingArg = undefined;
 }

 /* ---- 模态（入场 / 结算+商店） ---- */
 private modalButtons: StallHitZone[] = [];

 showEntry(key: string): void {
  if (this.modalKey === key) return;
  this.modalKey = key;
  this.modalNode.removeAllChildren();
  this.modalNode.active = true;
  this.modalButtons = [];

  const g = this.group(this.modalNode, 'Panel').addComponent(Graphics);
  this.rect(g, { x: 0, y: 0, w: 720, h: 1280 }, '#00000088', undefined, 0);
  this.rect(g, { x: 56, y: 310, w: 608, h: 620 }, '#FFFDF9', '#C4AD91', 26);

  this.makeLabel('mt', '带薪摸鱼\n第 1 关：1 号隔间', 88, 348, 544, 110, 38, '#23201E', true, Label.HorizontalAlign.CENTER, this.modalNode);
  this.makeLabel('mb', '蹲得越久倍率越高：15s 后 1.6x、30s 后 2.5x！\n\n• 看门缝【鞋子】判断来人，选对应答\n• 手机外放要 1.9 秒内捂住静音\n• 腿麻前活动脚踝（3 秒冷却）\n• 撑满 15 秒才算有效摸鱼趟次！', 88, 476, 544, 240, 24, '#574F49', false, Label.HorizontalAlign.LEFT, this.modalNode);

  const btn: Box = { x: 140, y: 766, w: 440, h: 108 };
  this.rect(g, btn, '#E59C3C', '#AF7B34', 20);
  this.makeLabel('mbtn', '反锁隔间门，开蹲！', btn.x, btn.y, btn.w, btn.h, 30, '#23201E', true, Label.HorizontalAlign.CENTER, this.modalNode);
  this.modalButtons.push({ ...btn, id: 'start' });
 }

 showResultAndShop(key: string, snap: StallSnapshot): void {
  if (this.modalKey === key) return;
  this.modalKey = key;
  this.modalNode.removeAllChildren();
  this.modalNode.active = true;
  this.modalButtons = [];

  const r = snap.result!;
  const win = r.outcome === 'escaped';
  const g = this.group(this.modalNode, 'Panel').addComponent(Graphics);
  this.rect(g, { x: 0, y: 0, w: 720, h: 1280 }, '#00000088', undefined, 0);
  this.rect(g, { x: 40, y: 120, w: 640, h: 1020 }, '#FFFDF9', '#C4AD91', 26);

  this.makeLabel('rt', win ? '😎 丝滑撤离成功！' : '😅 哎呀，翻车社死！', 72, 154, 576, 64, 36, win ? '#227447' : '#B5261A', true, Label.HorizontalAlign.CENTER, this.modalNode);
  this.makeLabel('rb', `${r.reasonText}\n本趟入账 ￥${(snap.finalCash ?? 0).toFixed(2)} · 累计摸鱼金 ￥${snap.totalMoney.toFixed(2)}`, 72, 224, 576, 150, 23, '#4A433D', false, Label.HorizontalAlign.CENTER, this.modalNode);
  this.makeLabel('rs', '🛒 摸鱼商店（下一趟生效）', 72, 386, 576, 40, 24, '#23201E', true, Label.HorizontalAlign.CENTER, this.modalNode);

  stallShopItems.forEach((item, idx) => {
   const box: Box = { x: 64, y: 444 + idx * 160, w: 592, h: 140 };
   const owned = snap.ownedItemIds.has(item.id);
   const unlocked = item.unlockStage <= snap.stage;
   const canBuy = !owned && unlocked && snap.totalMoney >= item.price;
   this.rect(g, box, owned ? '#DDF0E4' : canBuy ? '#FFF5E0' : '#EFECE6', owned ? '#5CA374' : canBuy ? '#E59C3C' : '#CCC4B8', 16);
   this.makeLabel(`gn-${idx}`, item.name, box.x + 16, box.y + 12, box.w - 200, 42, 24, '#23201E', true, Label.HorizontalAlign.LEFT, this.modalNode);
   this.makeLabel(`gd-${idx}`, unlocked ? item.desc : `阶段 ${item.unlockStage} 解锁`, box.x + 16, box.y + 60, box.w - 200, 66, 20, '#6A625B', false, Label.HorizontalAlign.LEFT, this.modalNode);
   this.makeLabel(`gp-${idx}`, owned ? '✅ 已配备' : `￥${item.price}`, box.x + box.w - 176, box.y + 40, 160, 60, 26, owned ? '#227447' : canBuy ? '#9C4D00' : '#999086', true, Label.HorizontalAlign.CENTER, this.modalNode);
   if (canBuy) this.modalButtons.push({ ...box, id: 'buy', arg: idx });
  });

  const nextBtn: Box = { x: 100, y: 940, w: 520, h: 112 };
  this.rect(g, nextBtn, '#E59C3C', '#AF7B34', 22);
  this.makeLabel('nbtn', '开始下一趟带薪摸鱼！', nextBtn.x, nextBtn.y, nextBtn.w, nextBtn.h, 30, '#23201E', true, Label.HorizontalAlign.CENTER, this.modalNode);
  this.modalButtons.push({ ...nextBtn, id: 'next' });
 }

 clearModal(): void {
  if (!this.modalKey) return;
  this.modalKey = '';
  this.modalNode.active = false;
  this.modalNode.removeAllChildren();
  this.modalButtons = [];
 }

 toPoint(ui: Vec2): TouchPoint {
  const p = this.root.getComponent(UITransform)!.convertToNodeSpaceAR(new Vec3(ui.x, ui.y));
  return { x: p.x, y: -p.y };
 }

 layout(width: number, height: number, insets: SafeInsets): void {
  const p = safePlacement(width, height, insets);
  this.root.setScale(p.scale, p.scale, 1);
  this.root.setPosition(p.x, p.y);
 }

 dispose(): void {
  this.root.destroy();
 }
}