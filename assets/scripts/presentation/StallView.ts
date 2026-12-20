/**
 * 第 1 关视图（V2.2 终极物理微操版）：
 * - 平时核心：放大写实单右手大屏手机内真刷短视频 / 抢群红包 / 上滑划走外放陷阱；
 * - 3 种物理突发危机（彻底删除旧看鞋三选一，零背题）：
 *   1) lock：门板微震，狂点右侧金属门闩把锁顶满 100%；
 *   2) mop：门缝伸入写实湿拖把左右扫动，直接上划/点击踢走；
 *   3) boss_qte：老周头像气泡门外查岗，白针进绿区点击装病一击糊弄；
 * - 底部：左下长按「🦵 按住活动腿脚」，右下「👖 提裤子撤离」。
 */
import { Node, UITransform, Label, Graphics, Color, Vec3, Vec2, Sprite } from 'cc';
import type { StallState } from '../domain/StallLevel';
import type { LevelResult } from '../domain/LevelContract';
import type { IScreenView, TouchPoint } from './ViewContract';
import {
 Box, SafeInsets, safePlacement, inside, uiGroup, uiLabel, uiRect, uiCard, uiButton3D,
 uiProgressBar, uiDim, uiSprite, spriteReady, UI_COLORS, DESIGN_W, DESIGN_H,
} from './UiSpec';
import { popModal } from './UiAnim';
import { calcLevelIncome, VALID_TRIP_SECONDS } from '../domain/IncomeCalc';
import { STALL_PARAMS, SHOP_ITEMS, SHOP_ITEM_MAP } from '../domain/GameConfig';

export interface StallHitZone extends Box {
 id: string;
 arg?: string;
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
 onTapPhone(x: number, y: number): void;
 onSwipePhone(x: number, y: number): void;
 onShakeStart(): void;
 onShakeEnd(): void;
 onMute(): void;
 onPaper(): void;
 onPushLock(x: number, y: number): void;
 onKickMop(x: number, y: number): void;
 onBossAct(): void;
 onLeave(): void;
 onGoShop(): void;
 onNext(): void;
}

const PHONE_SCREEN: Box = { x: 242, y: 412, w: 236, h: 458 };
const PHONE_TOUCH_ZONE: Box = { x: 224, y: 380, w: 272, h: 516 };
const LOCK_TOUCH_ZONE: Box = { x: 456, y: 430, w: 246, h: 320 };
const MOP_TOUCH_ZONE: Box = { x: 80, y: 820, w: 560, h: 290 };

const VIDEO_THEMES: readonly { bg: string; accent: string; emoji: string; likes: string }[] = [
 { bg: '#2C3345', accent: '#F7A84B', emoji: '🐱', likes: '12.4w' },
 { bg: '#3B2822', accent: '#EE6C4D', emoji: '🍜', likes: '8.9w' },
 { bg: '#1F2A3E', accent: '#3B82F6', emoji: '🎮', likes: '24.1w' },
 { bg: '#1E3A36', accent: '#269E5E', emoji: '🏖️', likes: '6.3w' },
 { bg: '#3C3220', accent: '#F2C14E', emoji: '🐶', likes: '18.7w' },
 { bg: '#352B25', accent: '#C89B6E', emoji: '☕', likes: '5.2w' },
];

export class StallView implements IScreenView<StallSnapshot> {
 readonly root: Node;
 private bg: Graphics;
 private bgArtNode: Node;
 private doorSprite: Sprite;
 private mopSprite: Sprite;
 private uiG: Graphics;
 private fx: Graphics;
 private fgArtNode: Node;
 private bossSprite: Sprite;
 private labelsNode: Node;
 private modalNode: Node;
 private labels = new Map<string, Label>();
 private pool: Label[] = [];
 private poolIdx = 0;
 private modalKey = '';
 private pendingTouch: string | null = null;
 private pendingArg: string | undefined;
 private pressedKey: string | null = null;
 private shakeHolding = false;
 private gestureStart: TouchPoint | null = null;
 private gestureSwiped = false;

 private zones: StallHitZone[] = [];
 private modalButtons: StallHitZone[] = [];

 constructor(canvas: Node, private readonly cb: StallViewCallbacks) {
  this.root = uiGroup(canvas, 'StallRoot');
  this.root.getComponent(UITransform)!.setContentSize(DESIGN_W, DESIGN_H);
  this.bg = uiGroup(this.root, 'BgFallback').addComponent(Graphics);
  this.bgArtNode = uiGroup(this.root, 'BgArt');
  this.doorSprite = uiSprite(this.bgArtNode, 'door-bg', 'stall_door_bg', { x: 0, y: 0, w: DESIGN_W, h: DESIGN_H });
  // 保洁湿拖把+胶鞋透明底素材（mop 危机时在门缝左右扫动）
  this.mopSprite = uiSprite(this.bgArtNode, 'mop', 'shoe_cleaner', { x: 269, y: 958, w: 182, h: 116 });
  this.mopSprite.node.active = false;
  this.uiG = uiGroup(this.root, 'UiCards').addComponent(Graphics);
  this.fx = uiGroup(this.root, 'Fx').addComponent(Graphics);
  // 老周查岗头像（置于危机卡片之上）
  this.fgArtNode = uiGroup(this.root, 'FgArt');
  this.bossSprite = uiSprite(this.fgArtNode, 'boss-avatar', 'boss_avatar', { x: 86, y: 318, w: 84, h: 84 });
  this.bossSprite.node.active = false;
  this.labelsNode = uiGroup(this.root, 'Labels');
  this.modalNode = uiGroup(this.root, 'Modal');
  this.modalNode.active = false;

  this.makeLabel('title', '1 号隔间', 36, 26, 360, 34, 21, UI_COLORS.textSecondary, true);
  this.makeLabel('total', '余额 ￥0.00', 400, 26, 284, 34, 21, UI_COLORS.textSecondary, true, Label.HorizontalAlign.RIGHT);
  this.makeLabel('earned', '+￥0.00', 36, 62, 390, 56, 44, UI_COLORS.green, true);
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

 private isPressed(id: string, arg?: string): boolean {
  return this.pressedKey === `${id}:${arg ?? ''}`;
 }

 render(snap: StallSnapshot): void {
  const s = snap.state;
  this.bg.clear();
  this.uiG.clear();
  this.fx.clear();
  this.poolIdx = 0;
  const zones: StallHitZone[] = [];

  if (!spriteReady('stall_door_bg')) {
   uiRect(this.bg, { x: 0, y: 0, w: DESIGN_W, h: DESIGN_H }, UI_COLORS.bgWarm, undefined, 0);
  }

  // 门板动态晃动：猛拧门锁时高频抖动，活动腿脚时轻微呼吸晃动
  if (s.crisis?.kind === 'lock') {
   const jx = Math.sin(s.tick * 1.6) * 4;
   this.doorSprite.node.setPosition(jx, 0);
  } else if (s.shaking) {
   const jy = Math.sin(s.tick * 0.65) * 3;
   this.doorSprite.node.setPosition(0, -jy);
  } else {
   this.doorSprite.node.setPosition(0, 0);
  }

  const preview = calcLevelIncome(
   { rawTimedIncome: s.rawTimedIncome, rawEventBonus: s.rawEventBonus, gearIncomeBonus: snap.ownedItemIds.has('privacy_headset') ? (SHOP_ITEM_MAP.get('privacy_headset')?.incomeBonus ?? 0) : 0 },
   snap.ctx, 'escaped', s.tick * (STALL_PARAMS.tickMs / 1000),
  );
  const durationSec = s.tick * (STALL_PARAMS.tickMs / 1000);
  const multLabel = durationSec >= 30 ? '2.5x' : durationSec >= 15 ? '1.6x' : '1.0x';

  /* ---- 1. 顶部轻立体 HUD 卡 ---- */
  uiCard(this.uiG, { x: 20, y: 16, w: 680, h: 164 }, '#FAF8F4F5', '#DED8CD', 20);
  this.labels.get('title')!.string = durationSec >= VALID_TRIP_SECONDS
   ? `✅ 有效趟次 · ${multLabel}`
   : `⏱️ ${Math.max(0, VALID_TRIP_SECONDS - durationSec).toFixed(0)}s 达标 · ${multLabel}`;
  const shieldTag = s.headsetShieldLeft > 0 ? '  🎧护盾' : '';
  this.labels.get('total')!.string = `余额 ￥${snap.totalMoney.toFixed(0)}${shieldTag}`;
  this.labels.get('earned')!.string = `+￥${preview.toFixed(2)}`;

  const activeBrowsing = !s.shaking && !s.crisis && !s.speakerAlert && !s.noPaperAlert && s.combo > 0.01;
  const comboPct = activeBrowsing ? Math.round(s.combo * STALL_PARAMS.comboMaxBonusRatio * 100) : 0;
  const badgeBox: Box = { x: 454, y: 66, w: 228, h: 44 };
  uiRect(this.uiG, badgeBox, activeBrowsing ? '#FFF3D6' : '#EFEAE0', activeBrowsing ? UI_COLORS.orange : '#D8D1C5', 22, 1.5);
  this.dyn(
   s.shaking ? '🦵 暂停赚金 · 缓麻中' : activeBrowsing ? `🔥 刷屏赚金 +${comboPct}%` : '⏸️ 上滑刷屏才赚钱',
   badgeBox.x, badgeBox.y, badgeBox.w, badgeBox.h, 18,
   activeBrowsing ? '#B8620B' : UI_COLORS.textSecondary, true, Label.HorizontalAlign.CENTER,
  );

  this.dyn(
   s.numb >= 75 ? `🦵 腿麻 ${Math.floor(s.numb)}% · 快活动腿脚！` : `🦵 腿麻度 ${Math.floor(s.numb)}%`,
   36, 122, 648, 24, 18, s.numb >= 75 ? UI_COLORS.red : UI_COLORS.textPrimary, true,
  );
  uiProgressBar(this.uiG, { x: 36, y: 152, w: 648, h: 14 }, s.numb / 100, s.numb >= 75 ? UI_COLORS.red : UI_COLORS.orange);

  /* ---- 2. 大屏手机内真实互动内容 ---- */
  this.renderPhoneScreen(s);
  if (!s.crisis && !s.speakerAlert && !s.noPaperAlert && !s.shaking) {
   zones.push({ ...PHONE_TOUCH_ZONE, id: 'phone' });
  }

  /* ---- 3. 3 种物理突发危机渲染（零看鞋三选一） ---- */
  this.mopSprite.node.active = false;
  this.bossSprite.node.active = false;

  if (s.crisis) {
   const c = s.crisis;
   const timePct = Math.max(0, 1 - c.elapsed / c.duration);

   if (c.kind === 'lock') {
    // 危机 1：有人猛拧门锁 → 狂点右侧金属门闩
    uiCard(this.fx, { x: 36, y: 214, w: 648, h: 112 }, '#FFF4F2F5', UI_COLORS.red, 20);
    uiProgressBar(this.fx, { x: 58, y: 232, w: 604, h: 12 }, timePct, UI_COLORS.red);
    this.dyn('🔒 有人在猛拧门锁！狂点右侧金属门闩顶住！', 58, 254, 604, 48, 23, UI_COLORS.red, true, Label.HorizontalAlign.CENTER);

    // 右侧金属门闩发光高亮交互靶
    const pulse = Math.round(Math.sin(s.tick * 0.45) * 6);
    const lx = 508, ly = 510, lw = 178, lh = 178;
    uiRect(this.fx, { x: lx - pulse, y: ly - pulse, w: lw + pulse * 2, h: lh + pulse * 2 }, '#E8523F36', UI_COLORS.red, 90, 4);
    const dy = uiButton3D(this.fx, { x: lx + 14, y: ly + 18, w: lw - 28, h: lh - 36 }, UI_COLORS.orange, UI_COLORS.orangeShadow, this.isPressed('lock'), 75);
    this.dyn('🔒\n狂点顶住', lx + 14, ly + 34 + dy, lw - 28, 108, 26, '#3B240B', true, Label.HorizontalAlign.CENTER);
    // 门闩加固进度条
    uiCard(this.fx, { x: 486, y: 704, w: 204, h: 36 }, '#FAF8F4F5', UI_COLORS.orange, 14);
    uiProgressBar(this.fx, { x: 498, y: 714, w: 180, h: 16 }, c.lockProgress / 100, UI_COLORS.green);
    zones.push({ ...LOCK_TOUCH_ZONE, id: 'lock' });

   } else if (c.kind === 'mop') {
    // 危机 2：保洁湿拖把捅进门缝 → 直接上划/点击踢走
    const sweepX = Math.round(Math.sin(s.tick * 0.25) * 34);
    this.mopSprite.node.active = true;
    this.mopSprite.node.setPosition(269 + sweepX, -958);

    uiCard(this.fx, { x: 48, y: 760, w: 624, h: 148 }, '#FFFBF0F5', UI_COLORS.orange, 22);
    uiProgressBar(this.fx, { x: 72, y: 780, w: 576, h: 12 }, timePct, UI_COLORS.red);
    this.dyn('🧹 保洁湿拖把捅进门缝了！', 72, 800, 576, 40, 25, '#9C4D00', true, Label.HorizontalAlign.CENTER);
    const bob = Math.round(Math.sin(s.tick * 0.3) * 5);
    this.dyn('👆 向上划动（或点击门缝）把拖把踢出去！', 72, 846 + bob, 576, 38, 21, UI_COLORS.red, true, Label.HorizontalAlign.CENTER);
    zones.push({ ...MOP_TOUCH_ZONE, id: 'mop' });

   } else {
    // 危机 3：老周头像气泡门外查岗 → 抓绿区装病 QTE
    const panel: Box = { x: 44, y: 274, w: 632, h: 392 };
    uiCard(this.fx, panel, '#FAF8F4F8', UI_COLORS.red, 26);
    uiProgressBar(this.fx, { x: 72, y: 294, w: 576, h: 12 }, timePct, UI_COLORS.red);

    // 老周头像 + 对话气泡
    this.bossSprite.node.active = true;
    uiRect(this.fx, { x: 82, y: 314, w: 92, h: 92 }, '#EFEAE0', UI_COLORS.red, 46, 2.5);
    uiRect(this.fx, { x: 188, y: 320, w: 458, h: 80 }, '#FFF4F2', '#F0B6AE', 16, 1.5);
    this.dyn('老周在门外喊话：', 206, 328, 420, 28, 18, UI_COLORS.red, true);
    this.dyn('“小王？在里面吗？表做好没？”', 206, 358, 428, 34, 23, UI_COLORS.textPrimary, true);

    // 装病演技 QTE 指针条
    const barX = 82, barY = 446, barW = 556, barH = 44;
    const [gLo, gHi] = STALL_PARAMS.bossQteGreenRange;
    const inGreen = c.qteCursor >= gLo && c.qteCursor <= gHi;
    uiRect(this.fx, { x: barX, y: barY, w: barW, h: barH }, '#E8DFD5', '#C8BEB2', 22, 2);
    // 绿色最佳演技区（宽裕 40%）
    uiRect(this.fx, { x: barX + Math.round(barW * gLo), y: barY + 2, w: Math.round(barW * (gHi - gLo)), h: barH - 4 }, '#32B86B', undefined, 16);
    // 实时滑动指针
    const ptrX = barX + Math.round(barW * c.qteCursor) - 8;
    uiRect(this.fx, { x: ptrX, y: barY - 8, w: 16, h: barH + 16 }, '#FFFFFF', '#23201E', 8, 3);

    this.dyn(
     s.tutorialHintText ?? (inGreen ? '✨ 就是现在！立刻点击装病！' : '等白针滑进中间绿色区域再点！'),
     72, 412, 576, 30, 19, inGreen ? UI_COLORS.green : UI_COLORS.textSecondary, true, Label.HorizontalAlign.CENTER,
    );

    const actBtn: Box = { x: 112, y: 526, w: 496, h: 112 };
    const dy = uiButton3D(
     this.fx, actBtn,
     inGreen ? UI_COLORS.green : UI_COLORS.orange,
     inGreen ? UI_COLORS.greenShadow : UI_COLORS.orangeShadow,
     this.isPressed('bossAct'), 24,
    );
    this.dyn(
     inGreen ? '🤢 哎哟肚子好痛！（点击！）' : '🤢 装肚子疼',
     actBtn.x, actBtn.y + dy, actBtn.w, actBtn.h, 29,
     inGreen ? '#FFFFFF' : '#3B240B', true, Label.HorizontalAlign.CENTER,
    );
    zones.push({ ...actBtn, id: 'bossAct' });
   }
  } else if (s.speakerAlert) {
   const a = s.speakerAlert;
   uiCard(this.fx, { x: 56, y: 340, w: 608, h: 296 }, '#FFF4F2F5', UI_COLORS.red, 24);
   const pct = Math.max(0, 1 - a.elapsed / a.duration);
   uiProgressBar(this.fx, { x: 84, y: 368, w: 552, h: 14 }, pct, UI_COLORS.red);
   this.dyn(s.tutorialHintText ?? '🔊 手机外放爆音了！', 84, 398, 552, 54, 30, UI_COLORS.red, true, Label.HorizontalAlign.CENTER);
   const mb: Box = { x: 120, y: 478, w: 480, h: 122 };
   const dy = uiButton3D(this.fx, mb, UI_COLORS.red, UI_COLORS.redShadow, this.isPressed('mute'), 24);
   this.dyn('🤫 捂住静音！', mb.x, mb.y + dy, mb.w, mb.h, 34, '#FFFFFF', true, Label.HorizontalAlign.CENTER);
   zones.push({ ...mb, id: 'mute' });
  } else if (s.noPaperAlert) {
   uiCard(this.fx, { x: 56, y: 360, w: 608, h: 260 }, '#FFFBF0F5', UI_COLORS.orange, 24);
   this.dyn('🧻 没纸了！', 84, 392, 552, 54, 32, '#9C4D00', true, Label.HorizontalAlign.CENTER);
   const pb: Box = { x: 120, y: 476, w: 480, h: 112 };
   const dy = uiButton3D(this.fx, pb, UI_COLORS.orange, UI_COLORS.orangeShadow, this.isPressed('paper'), 22);
   this.dyn(snap.ownedItemIds.has('tissue') ? '🧻 用自带抽纸 (+￥5)' : '🧾 用旧小票将就', pb.x, pb.y + dy, pb.w, pb.h, 27, '#3B240B', true, Label.HorizontalAlign.CENTER);
   zones.push({ ...pb, id: 'paper' });
  }

  /* ---- 4. 底部 2 个核心动作键 ---- */
  const shakeBtn: Box = { x: 28, y: 1134, w: 320, h: 108 };
  const leaveBtn: Box = { x: 372, y: 1134, w: 320, h: 108 };
  const shakeLocked = Boolean(s.crisis || s.speakerAlert || s.noPaperAlert);

  const sDy = uiButton3D(
   this.uiG, shakeBtn,
   shakeLocked ? '#BDB5A9' : s.shaking ? '#D97B29' : s.numb >= 70 ? UI_COLORS.orange : UI_COLORS.darkBtn,
   shakeLocked ? '#999186' : s.shaking ? '#9E5312' : s.numb >= 70 ? UI_COLORS.orangeShadow : UI_COLORS.darkBtnShadow,
   s.shaking || (!shakeLocked && this.isPressed('shake')), 22,
  );
  this.dyn(
   shakeLocked ? '🦵 先应对危机' : s.shaking ? '🦵 活动腿脚中…' : '🦵 按住活动腿脚',
   shakeBtn.x, shakeBtn.y + 18 + sDy, shakeBtn.w, 38, 24,
   shakeLocked ? '#FFFFFF' : s.numb >= 70 && !s.shaking ? '#3B240B' : '#FAF8F4', true, Label.HorizontalAlign.CENTER,
  );
  this.dyn(
   shakeLocked ? '处理完即可缓麻' : '快速降腿麻 · 暂停跳钱',
   shakeBtn.x, shakeBtn.y + 58 + sDy, shakeBtn.w, 30, 16,
   shakeLocked ? '#F4EFE6' : s.numb >= 70 && !s.shaking ? '#5C3B14' : '#CFC7BC', false, Label.HorizontalAlign.CENTER,
  );

  const highlightLeave = s.firstTripHint === 'leave';
  const lDy = uiButton3D(
   this.uiG, leaveBtn,
   highlightLeave ? UI_COLORS.orange : UI_COLORS.green,
   highlightLeave ? UI_COLORS.orangeShadow : UI_COLORS.greenShadow,
   this.isPressed('leave'), 22,
   highlightLeave ? '#FFFFFF' : undefined,
  );
  this.dyn(
   '👖 提裤子撤离',
   leaveBtn.x, leaveBtn.y + 18 + lDy, leaveBtn.w, 38, 25,
   highlightLeave ? '#3B240B' : '#FFFFFF', true, Label.HorizontalAlign.CENTER,
  );
  const leaveSub = durationSec < VALID_TRIP_SECONDS
   ? `再撑 ${(VALID_TRIP_SECONDS - durationSec).toFixed(0)}s 达标`
   : '落袋为安！';
  this.dyn(
   leaveSub,
   leaveBtn.x, leaveBtn.y + 58 + lDy, leaveBtn.w, 30, 18,
   highlightLeave ? '#5C3B14' : '#E2F7EC', true, Label.HorizontalAlign.CENTER,
  );

  if (!shakeLocked) zones.push({ ...shakeBtn, id: 'shake' });
  zones.push({ ...leaveBtn, id: 'leave' });
  this.zones = zones;

  for (let i = this.poolIdx; i < this.pool.length; i++) {
   this.pool[i].node.active = false;
  }
 }

 private renderPhoneScreen(s: StallState): void {
  const sc = PHONE_SCREEN;
  const card = s.phoneCard;

  if (s.shaking) {
   uiRect(this.uiG, sc, '#2A2623D8', undefined, 20);
   this.dyn('🦵', sc.x, sc.y + 140, sc.w, 60, 48, '#FAF8F4', false, Label.HorizontalAlign.CENTER);
   this.dyn('活动腿脚中\n暂停跳钱', sc.x + 12, sc.y + 216, sc.w - 24, 72, 22, '#FAF8F4', true, Label.HorizontalAlign.CENTER);
   return;
  }

  if (card.kind === 'redpacket') {
   const claimed = card.claimed;
   uiRect(this.uiG, sc, claimed ? '#F3DFD6' : '#D93B2B', claimed ? '#D5B8AA' : '#F4C152', 20, 3);
   if (!claimed) {
    uiRect(this.uiG, { x: sc.x + 16, y: sc.y + 24, w: sc.w - 32, h: 164 }, '#C52E20', undefined, 16);
    this.dyn('🧧 摸鱼群红包', sc.x + 10, sc.y + 44, sc.w - 20, 36, 22, '#FFE8B3', true, Label.HorizontalAlign.CENTER);
    this.dyn('老板不在，快抢！', sc.x + 10, sc.y + 86, sc.w - 20, 32, 17, '#FFD2C9', false, Label.HorizontalAlign.CENTER);
    const pulse = Math.round(Math.sin(s.tick * 0.25) * 4);
    uiRect(this.uiG, { x: sc.x + 68 - pulse / 2, y: sc.y + 178 - pulse / 2, w: 100 + pulse, h: 100 + pulse }, '#F7C948', '#FFF2B8', 50 + pulse / 2, 3);
    this.dyn('開', sc.x + 68, sc.y + 198, 100, 60, 42, '#8F4D00', true, Label.HorizontalAlign.CENTER);
    this.dyn('👆 点屏幕开抢\n+￥4 ~ ￥7', sc.x + 10, sc.y + 318, sc.w - 20, 64, 20, '#FFF8E0', true, Label.HorizontalAlign.CENTER);
   } else {
    this.dyn('🎉', sc.x, sc.y + 120, sc.w, 60, 48, '#D93B2B', false, Label.HorizontalAlign.CENTER);
    this.dyn('红包已到手！', sc.x + 10, sc.y + 194, sc.w - 20, 40, 24, '#A83224', true, Label.HorizontalAlign.CENTER);
    this.dyn('↑ 上滑继续刷视频', sc.x + 10, sc.y + 360, sc.w - 20, 36, 18, '#7A5C4E', true, Label.HorizontalAlign.CENTER);
   }
  } else if (card.kind === 'loud_trap') {
   const flash = Math.floor(s.tick / 6) % 2 === 0;
   uiRect(this.uiG, sc, flash ? '#C92B1D' : '#9E1E14', '#FFD048', 20, 4);
   const pct = Math.max(0, 1 - card.trapElapsed / card.trapDuration);
   uiProgressBar(this.uiG, { x: sc.x + 18, y: sc.y + 22, w: sc.w - 36, h: 14 }, pct, '#FFD048', '#5E110A');
   this.dyn('🔊', sc.x, sc.y + 92, sc.w, 84, 64, '#FFFFFF', false, Label.HorizontalAlign.CENTER);
   this.dyn('高能外放陷阱！', sc.x + 10, sc.y + 190, sc.w - 20, 40, 23, '#FFE885', true, Label.HorizontalAlign.CENTER);
   this.dyn('即将最大音量播放', sc.x + 10, sc.y + 234, sc.w - 20, 30, 17, '#FFD0C8', false, Label.HorizontalAlign.CENTER);
   const bob = Math.round(Math.sin(s.tick * 0.35) * 6);
   uiRect(this.uiG, { x: sc.x + 22, y: sc.y + 320 + bob, w: sc.w - 44, h: 68 }, '#FFD048', undefined, 16);
   this.dyn('↑ 快上滑划走！', sc.x + 22, sc.y + 334 + bob, sc.w - 44, 40, 22, '#5C2200', true, Label.HorizontalAlign.CENTER);
  } else {
   const theme = VIDEO_THEMES[card.themeIndex % VIDEO_THEMES.length];
   uiRect(this.uiG, sc, theme.bg, undefined, 20);
   uiProgressBar(this.uiG, { x: sc.x + 16, y: sc.y + 16, w: sc.w - 32, h: 10 }, s.combo, theme.accent, '#FFFFFF26');
   uiRect(this.uiG, { x: sc.x + 58, y: sc.y + 108, w: 120, h: 120 }, '#FFFFFF18', theme.accent, 60, 2.5);
   this.dyn(theme.emoji, sc.x + 58, sc.y + 128, 120, 80, 56, '#FFFFFF', false, Label.HorizontalAlign.CENTER);
   this.dyn(`❤️\n${theme.likes}`, sc.x + sc.w - 58, sc.y + 232, 52, 56, 15, '#FFD4D4', true, Label.HorizontalAlign.CENTER);
   this.dyn('💬\n99+', sc.x + sc.w - 58, sc.y + 296, 52, 56, 15, '#E8E4DF', true, Label.HorizontalAlign.CENTER);
   this.dyn(card.title, sc.x + 14, sc.y + 324, sc.w - 72, 42, 19, '#FFFFFF', true);
   const bob = Math.round(Math.sin(s.tick * 0.2) * 4);
   uiRect(this.uiG, { x: sc.x + 28, y: sc.y + 388 + bob, w: sc.w - 56, h: 42 }, '#FFFFFF24', undefined, 21);
   this.dyn('↑ 上滑刷下一条', sc.x + 28, sc.y + 394 + bob, sc.w - 56, 30, 17, '#FFF6E0', true, Label.HorizontalAlign.CENTER);
  }

  if (s.firstTripHint === 'tap_phone' && !s.crisis && !s.speakerAlert) {
   const bob = Math.round(Math.sin(s.tick * 0.22) * 5);
   uiCard(this.fx, { x: 170, y: 268 + bob, w: 380, h: 58 }, '#2E2B28EE', UI_COLORS.orange, 18);
   this.dyn('👆 上滑刷视频 · 看到红包立刻点！', 178, 274 + bob, 364, 46, 20, '#FAF8F4', true, Label.HorizontalAlign.CENTER);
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
   if (z.id === 'shake') {
    this.shakeHolding = true;
    this.cb.onShakeStart();
   } else if (z.id === 'phone' || z.id === 'mop') {
    this.gestureStart = { x: p.x, y: p.y };
    this.gestureSwiped = false;
   } else if (z.id === 'lock') {
    // 狂点门闩：按下瞬间立刻响应，手感零延迟
    this.cb.onPushLock(p.x, p.y);
   }
   return;
  }
  this.pendingTouch = null;
  this.pressedKey = null;
 }

 onTouchMove(p: TouchPoint): void {
  if (this.modalKey || !this.gestureStart || this.gestureSwiped) return;
  if (this.pendingTouch === 'phone') {
   if (this.gestureStart.y - p.y >= 48) {
    this.gestureSwiped = true;
    this.cb.onSwipePhone(p.x, p.y);
   }
  } else if (this.pendingTouch === 'mop') {
   const dy = Math.abs(this.gestureStart.y - p.y);
   const dx = Math.abs(this.gestureStart.x - p.x);
   if (dy >= 42 || dx >= 56) {
    this.gestureSwiped = true;
    this.cb.onKickMop(p.x, p.y);
   }
  }
 }

 onTouchEnd(p: TouchPoint): void {
  if (this.shakeHolding) {
   this.shakeHolding = false;
   this.cb.onShakeEnd();
  }
  const id = this.pendingTouch;
  const arg = this.pendingArg;
  const wasSwipe = this.gestureSwiped;
  this.gestureStart = null;
  this.gestureSwiped = false;
  this.pendingTouch = null;
  this.pendingArg = undefined;
  this.pressedKey = null;

  if (id === 'phone') {
   if (!wasSwipe) this.cb.onTapPhone(p.x, p.y);
   return;
  }
  if (id === 'mop') {
   if (!wasSwipe) this.cb.onKickMop(p.x, p.y);
   return;
  }
  if (!id || id === 'shake' || id === 'lock') return;

  const list = this.modalKey ? this.modalButtons : this.zones;
  const zone = list.find(z => z.id === id && z.arg === arg);
  if (!zone || !inside(p.x, p.y, zone)) return;
  switch (id) {
   case 'mute': this.cb.onMute(); break;
   case 'paper': this.cb.onPaper(); break;
   case 'bossAct': this.cb.onBossAct(); break;
   case 'leave': this.cb.onLeave(); break;
   case 'goShop': this.cb.onGoShop(); break;
   case 'next': this.cb.onNext(); break;
  }
 }

 onTouchCancel(_p: TouchPoint): void {
  if (this.shakeHolding) {
   this.shakeHolding = false;
   this.cb.onShakeEnd();
  }
  this.gestureStart = null;
  this.gestureSwiped = false;
  this.pendingTouch = null;
  this.pendingArg = undefined;
  this.pressedKey = null;
 }

 /* ---- 轻量结算弹窗 ---- */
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
