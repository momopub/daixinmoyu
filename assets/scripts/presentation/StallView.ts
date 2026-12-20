/**
 * 第 1 关视图（V2.2 第 1 批）：现代轻立体换肤 + 减字去穿帮。
 * - 删除顶部整行 feedText 播报栏与进关 5 行规则页（直接进局开玩）；
 * - 删除代码绘制的重复灰色门锁，直接透出 stall_door_bg.jpg 手绘金属门闩；
 * - 删除结算弹窗内重复的 3 件小商店，替换为轻量结算卡 + 快捷跳转工位商店按钮；
 * - 全按钮升级为 uiButton3D（支持按下下沉 4px 回弹），弹窗支持 UiAnim.popModal 弹性进场。
 */
import { Node, UITransform, Label, Graphics, Color, Vec3, Vec2, Sprite } from 'cc';
import type { StallState } from '../domain/StallLevel';
import type { LevelResult } from '../domain/LevelContract';
import type { IScreenView, TouchPoint } from './ViewContract';
import {
 Box, SafeInsets, safePlacement, inside, uiGroup, uiLabel, uiRect, uiCard, uiButton3D,
 uiProgressBar, uiDim, uiSprite, applySpriteFrame, spriteReady, UI_COLORS, DESIGN_W, DESIGN_H,
} from './UiSpec';
import { popModal } from './UiAnim';
import { calcLevelIncome, VALID_TRIP_SECONDS } from '../domain/IncomeCalc';
import { STALL_PARAMS, SHOP_ITEMS, SHOP_ITEM_MAP } from '../domain/GameConfig';

export interface StallHitZone extends Box {
 id: string;
 arg?: number;
}

export interface StallSnapshot {
 state: StallState;
 ctx: { stageMultiplier: number; hotspotIncomeMultiplier: number };
 totalMoney: number;
 stage: 1 | 2 | 3 | 4;
 ownedItemIds: ReadonlySet<string>;
 result: LevelResult | null;
 finalCash: number | null;
}

export interface StallViewCallbacks {
 onBrowseToggle(): void;
 onStretch(): void;
 onMute(): void;
 onPaper(): void;
 onAnswer(optionIndex: number): void;
 onLeave(): void;
 onGoShop(): void;
 onNext(): void;
}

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
 private pressedKey: string | null = null;

 private zones: StallHitZone[] = [];
 private modalButtons: StallHitZone[] = [];

 constructor(canvas: Node, private readonly cb: StallViewCallbacks) {
  this.root = uiGroup(canvas, 'StallRoot');
  this.root.getComponent(UITransform)!.setContentSize(DESIGN_W, DESIGN_H);
  this.bg = uiGroup(this.root, 'Bg').addComponent(Graphics);
  this.artNode = uiGroup(this.root, 'Art');
  // 门板第一人称视角贴图（居中置于上方 HUD 与门缝之间，不压底部按钮）
  this.doorSprite = uiSprite(this.artNode, 'door-bg', 'stall_door_bg', { x: 36, y: 244, w: 648, h: 486 });
  this.shoeSprite = uiSprite(this.artNode, 'shoe', 'shoe_boss', { x: 282, y: 742, w: 156, h: 95 });
  this.shoeSprite.node.active = false;
  this.fx = uiGroup(this.root, 'Fx').addComponent(Graphics);
  this.labelsNode = uiGroup(this.root, 'Labels');
  this.modalNode = uiGroup(this.root, 'Modal');
  this.modalNode.active = false;

  this.makeLabel('title', '1 号隔间', 36, 28, 340, 38, 22, UI_COLORS.textSecondary, true);
  this.makeLabel('total', '余额 ￥0.00', 380, 28, 304, 38, 22, UI_COLORS.textSecondary, true, Label.HorizontalAlign.RIGHT);
  this.makeLabel('earned', '￥0.00', 36, 70, 648, 56, 44, UI_COLORS.green, true);
  this.makeLabel('numb', '腿麻 0%', 36, 134, 648, 28, 20, UI_COLORS.textPrimary, true);
 }

 private makeLabel(
  id: string, str: string, x: number, y: number, w: number, h: number,
  size: number, color: string, bold = false, align = Label.HorizontalAlign.LEFT, parent: Node = this.labelsNode,
 ): Label {
  const l = uiLabel(parent, id, str, { x, y, w, h, size, color, bold, align });
  if (parent === this.labelsNode) this.labels.set(id, l);
  return l;
 }

 private dyn(str: string, x: number, y: number, w: number, h: number, size: number, color: string, bold = false, align = Label.HorizontalAlign.LEFT): void {
  let l = this.pool[this.poolIdx];
  if (!l) {
   l = uiLabel(this.labelsNode, `d-${this.poolIdx}`, str, { x, y, w, h, size, color, bold, align });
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

 private isPressed(id: string, arg?: number): boolean {
  return this.pressedKey === `${id}:${arg ?? ''}`;
 }

 /* ---- IScreenView ---- */

 render(snap: StallSnapshot): void {
  const s = snap.state;
  this.bg.clear();
  this.fx.clear();
  this.poolIdx = 0;
  const zones: StallHitZone[] = [];

  // 暖奶油底色
  uiRect(this.bg, { x: 0, y: 0, w: DESIGN_W, h: DESIGN_H }, UI_COLORS.bgWarm, undefined, 0);

  // HUD 实时跳钱（与结算同源 IncomeCalc 折算预览）
  const preview = calcLevelIncome(
   { rawTimedIncome: s.rawTimedIncome, rawEventBonus: s.rawEventBonus, gearIncomeBonus: snap.ownedItemIds.has('privacy_headset') ? (SHOP_ITEM_MAP.get('privacy_headset')?.incomeBonus ?? 0) : 0 },
   snap.ctx, 'escaped', s.tick * (STALL_PARAMS.tickMs / 1000),
  );
  const durationSec = s.tick * (STALL_PARAMS.tickMs / 1000);
  const multLabel = durationSec >= 30 ? '2.5x' : durationSec >= 15 ? '1.6x' : '1.0x';

  // 顶部轻立体 HUD 卡片（精简无播报栏）
  uiCard(this.bg, { x: 20, y: 18, w: 680, h: 182 }, UI_COLORS.cardBg, UI_COLORS.cardStroke, 20);
  this.labels.get('title')!.string = durationSec >= VALID_TRIP_SECONDS
   ? `✅ 有效趟次 · ${multLabel}`
   : `⏱️ ${Math.max(0, VALID_TRIP_SECONDS - durationSec).toFixed(0)}s 达标 · ${multLabel}`;
  this.labels.get('total')!.string = `余额 ￥${snap.totalMoney.toFixed(2)}`;
  this.labels.get('earned')!.string = `+￥${preview.toFixed(2)}`;
  this.labels.get('numb')!.string = s.numb >= 75 ? `🦵 腿麻 ${Math.floor(s.numb)}% · 快活动！` : `🦵 腿麻 ${Math.floor(s.numb)}%`;
  uiProgressBar(this.bg, { x: 36, y: 168, w: 648, h: 14 }, s.numb / 100, s.numb >= 75 ? UI_COLORS.red : UI_COLORS.orange);

  // 隔间门板外框（删除旧版代码画的灰色门锁，直接露出手绘门闩）
  uiCard(this.bg, { x: 28, y: 230, w: 664, h: 514 }, '#E5D8C5', UI_COLORS.cardStroke, 20);

  // 门缝视觉区（y=752..822）
  uiRect(this.bg, { x: 36, y: 752, w: 648, h: 68 }, '#3D3732', '#26221F', 12, 2);
  if (!s.visitor) {
   this.shoeSprite.node.active = false;
   this.shoeShown = null;
   this.dyn('门缝安静 · 放心摸鱼', 60, 758, 600, 56, 20, '#9E9388', false, Label.HorizontalAlign.CENTER);
  } else {
   const v = s.visitor;
   const shoeRes = v.shoe === 'boss' ? 'shoe_boss' : v.shoe === 'colleague' ? 'shoe_colleague' : 'shoe_cleaner';
   const shoeH = v.shoe === 'colleague' ? 90 : 95;
   if (this.shoeShown !== shoeRes) {
    this.shoeShown = shoeRes;
    this.shoeSprite.node.active = false;
    const t = this.shoeSprite.node.getComponent(UITransform)!;
    t.setContentSize(156, shoeH);
    this.shoeSprite.node.setPosition(282, v.shoe === 'colleague' ? -748 : -742);
    applySpriteFrame(this.shoeSprite, shoeRes, sf => {
     if (sf && this.shoeShown === shoeRes) this.shoeSprite.node.active = true;
    });
   }
   const useArt = this.shoeSprite.node.active && spriteReady(shoeRes);
   if (!useArt) {
    if (v.shoe === 'boss') {
     uiRect(this.fx, { x: 260, y: 764, w: 84, h: 44 }, '#1E1B18', '#000000', 10);
     uiRect(this.fx, { x: 372, y: 764, w: 84, h: 44 }, '#1E1B18', '#000000', 10);
    } else if (v.shoe === 'colleague') {
     uiRect(this.fx, { x: 256, y: 762, w: 92, h: 40 }, UI_COLORS.blue, UI_COLORS.blueShadow, 18);
     uiRect(this.fx, { x: 368, y: 762, w: 92, h: 40 }, UI_COLORS.blue, UI_COLORS.blueShadow, 18);
    } else {
     uiRect(this.fx, { x: 262, y: 772, w: 80, h: 28 }, '#E28A9E', '#B45E74', 12);
     uiRect(this.fx, { x: 374, y: 772, w: 80, h: 28 }, '#E28A9E', '#B45E74', 12);
    }
   }
  }

  // 突发事件浮卡（轻立体风 + 按下反馈）
  if (s.visitor) {
   const v = s.visitor;
   uiCard(this.fx, { x: 48, y: 264, w: 624, h: 448 }, UI_COLORS.cardBgGlass, UI_COLORS.red, 22);
   const pct = Math.max(0, 1 - v.elapsed / v.duration);
   uiProgressBar(this.fx, { x: 72, y: 286, w: 576, h: 12 }, pct, UI_COLORS.red);
   this.dyn(v.line, 72, 310, 576, 88, 22, UI_COLORS.textPrimary, true);
   v.options.forEach((opt, i) => {
    const ob: Box = { x: 72, y: 416 + i * 94, w: 576, h: 78 };
    const dy = uiButton3D(this.fx, ob, '#F4EFE6', '#D5CCC0', this.isPressed('answer', i), 16, UI_COLORS.cardStroke);
    this.dyn(opt.text, ob.x + 16, ob.y + dy, ob.w - 32, ob.h, 22, UI_COLORS.textPrimary, true, Label.HorizontalAlign.CENTER);
    zones.push({ ...ob, id: 'answer', arg: i });
   });
  } else if (s.speakerAlert) {
   const a = s.speakerAlert;
   uiCard(this.fx, { x: 56, y: 320, w: 608, h: 310 }, '#FFF4F2', UI_COLORS.red, 24);
   const pct = Math.max(0, 1 - a.elapsed / a.duration);
   uiProgressBar(this.fx, { x: 84, y: 348, w: 552, h: 14 }, pct, UI_COLORS.red);
   this.dyn('🔊 手机突然外放！', 84, 380, 552, 60, 30, UI_COLORS.red, true, Label.HorizontalAlign.CENTER);
   const mb: Box = { x: 120, y: 468, w: 480, h: 118 };
   const dy = uiButton3D(this.fx, mb, UI_COLORS.red, UI_COLORS.redShadow, this.isPressed('mute'), 22);
   this.dyn('🤫 捂住静音！', mb.x, mb.y + dy, mb.w, mb.h, 30, '#FFFFFF', true, Label.HorizontalAlign.CENTER);
   zones.push({ ...mb, id: 'mute' });
  } else if (s.noPaperAlert) {
   uiCard(this.fx, { x: 56, y: 340, w: 608, h: 270 }, '#FFFBF0', UI_COLORS.orange, 24);
   this.dyn('🧻 卷纸用完了！', 84, 376, 552, 60, 30, '#9C4D00', true, Label.HorizontalAlign.CENTER);
   const pb: Box = { x: 120, y: 468, w: 480, h: 108 };
   const dy = uiButton3D(this.fx, pb, UI_COLORS.orange, UI_COLORS.orangeShadow, this.isPressed('paper'), 22);
   this.dyn(snap.ownedItemIds.has('tissue') ? '🧻 用自带抽纸 (+￥5)' : '🧾 翻兜找旧小票', pb.x, pb.y + dy, pb.w, pb.h, 26, '#3B240B', true, Label.HorizontalAlign.CENTER);
   zones.push({ ...pb, id: 'paper' });
  }

  // 底部控制按钮（全立体下压反馈，第 2 批将重构为手机屏交互 + 按住抖腿）
  const browseBtn: Box = { x: 36, y: 868, w: 312, h: 110 };
  const stretchBtn: Box = { x: 372, y: 868, w: 312, h: 110 };
  const leaveBtn: Box = { x: 36, y: 1004, w: 648, h: 116 };
  const cooling = s.stretchCooldownTicks > 0;
  const coolSec = (s.stretchCooldownTicks * (STALL_PARAMS.tickMs / 1000)).toFixed(1);

  const bDy = uiButton3D(
   this.bg, browseBtn,
   s.browsing ? UI_COLORS.blue : UI_COLORS.darkBtn,
   s.browsing ? UI_COLORS.blueShadow : UI_COLORS.darkBtnShadow,
   this.isPressed('browse'), 20,
  );
  this.dyn(s.browsing ? '📱 刷手机中\n(点此收起)' : '😌 闭目养神\n(点此刷屏)', browseBtn.x, browseBtn.y + bDy, browseBtn.w, browseBtn.h, 23, '#FFFFFF', true, Label.HorizontalAlign.CENTER);

  const sDy = uiButton3D(
   this.bg, stretchBtn,
   cooling ? '#B5ACA0' : s.numb >= 75 ? UI_COLORS.orange : '#6F6358',
   cooling ? '#8F877D' : s.numb >= 75 ? UI_COLORS.orangeShadow : '#4A4139',
   !cooling && this.isPressed('stretch'), 20,
  );
  this.dyn(cooling ? `🦵 冷却 ${coolSec}s` : '🦵 活动脚踝\n(降腿麻)', stretchBtn.x, stretchBtn.y + sDy, stretchBtn.w, stretchBtn.h, 23, cooling ? '#FFFFFF' : s.numb >= 75 ? '#3B240B' : '#FFFFFF', true, Label.HorizontalAlign.CENTER);

  const lDy = uiButton3D(this.bg, leaveBtn, UI_COLORS.green, UI_COLORS.greenShadow, this.isPressed('leave'), 24);
  const leaveText = durationSec < VALID_TRIP_SECONDS
   ? `👖 提裤子撤离（差 ${(VALID_TRIP_SECONDS - durationSec).toFixed(0)}s 达标）`
   : '👖 提裤子撤离 · 落袋为安！';
  this.dyn(leaveText, leaveBtn.x, leaveBtn.y + lDy, leaveBtn.w, leaveBtn.h, 27, '#FFFFFF', true, Label.HorizontalAlign.CENTER);

  zones.push({ ...browseBtn, id: 'browse' }, { ...stretchBtn, id: 'stretch' }, { ...leaveBtn, id: 'leave' });
  this.zones = zones;

  for (let i = this.poolIdx; i < this.pool.length; i++) {
   this.pool[i].node.active = false;
  }
 }

 onTouchStart(p: TouchPoint): void {
  if (this.modalKey) {
   const btn = this.modalButtons.find(b => inside(p.x, p.y, b));
   this.pendingTouch = btn?.id ?? null;
   this.pendingArg = btn?.arg;
   this.pressedKey = btn ? `${btn.id}:${btn.arg ?? ''}` : null;
   return;
  }
  for (let i = this.zones.length - 1; i >= 0; i--) {
   const z = this.zones[i];
   if (!inside(p.x, p.y, z)) continue;
   this.pendingTouch = z.id;
   this.pendingArg = z.arg;
   this.pressedKey = `${z.id}:${z.arg ?? ''}`;
   return;
  }
  this.pendingTouch = null;
  this.pressedKey = null;
 }

 onTouchEnd(p: TouchPoint): void {
  const id = this.pendingTouch;
  const arg = this.pendingArg;
  this.pendingTouch = null;
  this.pendingArg = undefined;
  this.pressedKey = null;
  if (!id) return;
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
   case 'goShop': this.cb.onGoShop(); break;
   case 'next': this.cb.onNext(); break;
  }
 }

 onTouchCancel(_p: TouchPoint): void {
  this.pendingTouch = null;
  this.pendingArg = undefined;
  this.pressedKey = null;
 }

 /* ---- 轻量结算弹窗（合并双商店：删除重复 3 件商店，改放快捷跳转商店按钮） ---- */
 showResult(key: string, snap: StallSnapshot): void {
  if (this.modalKey === key) return;
  this.modalKey = key;
  this.modalNode.removeAllChildren();
  this.modalNode.active = true;
  this.modalButtons = [];

  const dimG = uiGroup(this.modalNode, 'Dim').addComponent(Graphics);
  uiDim(dimG);

  const content = uiGroup(this.modalNode, 'Content');
  const g = uiGroup(content, 'Panel').addComponent(Graphics);

  const r = snap.result!;
  const win = r.outcome === 'escaped';
  const panel: Box = { x: 56, y: 290, w: 608, h: 660 };
  uiCard(g, panel, UI_COLORS.cardBg, win ? '#56B37C' : UI_COLORS.red, 28);

  this.makeLabel('rt', win ? '😎 丝滑撤离！' : '😅 翻车社死！', 88, 336, 544, 58, 38, win ? UI_COLORS.green : UI_COLORS.red, true, Label.HorizontalAlign.CENTER, content);
  this.makeLabel('rc', `+￥${(snap.finalCash ?? 0).toFixed(2)}`, 88, 412, 544, 72, 54, UI_COLORS.green, true, Label.HorizontalAlign.CENTER, content);
  this.makeLabel('rr', r.reasonText, 88, 496, 544, 72, 22, UI_COLORS.textSecondary, false, Label.HorizontalAlign.CENTER, content);
  this.makeLabel('rm', `当前余额 ￥${snap.totalMoney.toFixed(2)}`, 88, 574, 544, 38, 22, UI_COLORS.textPrimary, true, Label.HorizontalAlign.CENTER, content);

  // 检查是否买得起新装备：够买则亮醒目提示按钮
  const hasAffordable = SHOP_ITEMS.some(
   item => item.unlockStage <= snap.stage && !snap.ownedItemIds.has(item.id) && snap.totalMoney >= item.price,
  );
  if (hasAffordable) {
   const shopBtn: Box = { x: 108, y: 650, w: 504, h: 92 };
   uiButton3D(g, shopBtn, UI_COLORS.darkBtn, UI_COLORS.darkBtnShadow, false, 20);
   uiRect(g, { x: shopBtn.x + shopBtn.w - 22, y: shopBtn.y - 8, w: 24, h: 24 }, '#EE5B3B', '#FFFFFF', 12, 2);
   this.makeLabel('sbtn', '🛒 钱够买新装备了！去逛商店', shopBtn.x, shopBtn.y, shopBtn.w, shopBtn.h, 25, '#FAF8F4', true, Label.HorizontalAlign.CENTER, content);
   this.modalButtons.push({ ...shopBtn, id: 'goShop' });
  }

  const nextBtn: Box = { x: 108, y: hasAffordable ? 774 : 710, w: 504, h: 104 };
  uiButton3D(g, nextBtn, UI_COLORS.orange, UI_COLORS.orangeShadow, false, 22);
  this.makeLabel('nbtn', '回到工位', nextBtn.x, nextBtn.y, nextBtn.w, nextBtn.h, 29, '#3B240B', true, Label.HorizontalAlign.CENTER, content);
  this.modalButtons.push({ ...nextBtn, id: 'next' });

  popModal(content, 360, -640);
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
