/**
 * UiSpec（Batch 3 升级）：统一盒模型、安全区适配与通用绘制工具。
 * 720×1280 逻辑坐标系（左上角原点，y 向下）；所有 View 共用。
 * 纯展示工具：不 import domain，不修改任何业务状态。
 */
import { Node, UITransform, Label, Graphics, Color, Vec3, Vec2, Sprite, SpriteFrame, Texture2D, resources } from 'cc';

export interface Box { x: number; y: number; w: number; h: number; }
export interface SafeInsets { left: number; right: number; top: number; bottom: number; }

export const DESIGN_W = 720;
export const DESIGN_H = 1280;

export function inside(x: number, y: number, b: Box): boolean {
 return x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;
}

/**
 * 安全区缩放定位：width/height 必须传 view.getVisibleSize()（设计分辨率逻辑单位，
 * 与节点坐标系同一空间；切勿传 screen.windowSize 物理像素，否则 SHOW_ALL 下缩偏留白）。
 * insets 为窗口比例（Platform.insets()，已含微信右上角胶囊避让）。
 * 返回 root 节点的缩放与位置，使 720×1280 画布完整落入安全区内。
 */
export function safePlacement(width: number, height: number, insets: SafeInsets): { x: number; y: number; scale: number } {
 const usableW = width * (1 - insets.left - insets.right);
 const usableH = height * (1 - insets.top - insets.bottom);
 const scale = Math.min(usableW / DESIGN_W, usableH / DESIGN_H);
 return {
  scale,
  x: -width / 2 + width * insets.left + (usableW - DESIGN_W * scale) / 2,
  y: height / 2 - height * insets.top - (usableH - DESIGN_H * scale) / 2,
 };
}

/* ============ 通用绘制工具（Graphics + Label 池范式） ============ */

/** 创建子节点组（继承 layer） */
export function uiGroup(parent: Node, name: string): Node {
 const n = new Node(name);
 n.layer = parent.layer;
 n.addComponent(UITransform);
 parent.addChild(n);
 return n;
}

export interface LabelSpec {
 x: number; y: number; w: number; h: number;
 size: number; color: string;
 bold?: boolean;
 align?: number; // Label.HorizontalAlign
}

/** 创建锚定左上的 Label（y 向下坐标系）。
 * 注意：uiGroup 已挂 UITransform，真实 Cocos 中 UITransform @disallowMultiple，
 * 必须 getComponent 复用而非重复 addComponent（否则返回 null 启动崩溃）。 */
export function uiLabel(parent: Node, name: string, str: string, spec: LabelSpec): Label {
 const n = uiGroup(parent, name);
 const t = n.getComponent(UITransform) ?? n.addComponent(UITransform);
 t.setAnchorPoint(0, 1);
 t.setContentSize(spec.w, spec.h);
 n.setPosition(spec.x, -spec.y);
 const l = n.addComponent(Label);
 l.string = str;
 l.useSystemFont = true;
 l.fontFamily = 'sans-serif';
 l.fontSize = spec.size;
 l.lineHeight = spec.size + 8;
 l.horizontalAlign = spec.align ?? Label.HorizontalAlign.LEFT;
 l.verticalAlign = Label.VerticalAlign.CENTER;
 l.overflow = Label.Overflow.CLAMP;
 l.enableWrapText = true;
 l.isBold = spec.bold ?? false;
 l.color = new Color(spec.color);
 return l;
}

/** 统一现代轻立体色板（严格对齐阶段 1 轻写实工位设计稿） */
export const UI_COLORS = {
 bgWarm: '#F4EFE6',
 cardBg: '#FAF8F4',
 cardBgGlass: '#FAF8F4F2',
 cardStroke: '#DCD5C9',
 cardShadow: '#3A312A24',
 textPrimary: '#2A2623',
 textSecondary: '#6B625A',
 textMuted: '#999086',
 orange: '#F7A84B',
 orangeTop: '#FFC26E',
 orangeShadow: '#C77622',
 darkBtn: '#383634',
 darkBtnShadow: '#1D1B1A',
 ticketBg: '#EED59B',
 ticketStroke: '#C8A55E',
 ticketShadow: '#B28C42',
 green: '#269E5E',
 greenShadow: '#187041',
 red: '#E8523F',
 redShadow: '#B53323',
 blue: '#3B82F6',
 blueShadow: '#2359B8',
 noteBg: '#F9E892',
 noteStroke: '#DFC763',
 trackBg: '#E5DFD5',
} as const;

/** 圆角矩形（fill 必填，stroke 可选） */
export function uiRect(g: Graphics, b: Box, fill: string, stroke?: string, r = 14, lineWidth = 2): void {
 g.fillColor = new Color(fill);
 g.roundRect(b.x, -b.y - b.h, b.w, b.h, r);
 g.fill();
 if (stroke) {
  g.lineWidth = lineWidth;
  g.strokeColor = new Color(stroke);
  g.stroke();
 }
}

/** 精致现代轻立体卡片（浅奶油底 + 克制柔和底影 + 细描边 + 顶部微高光） */
export function uiCard(
 g: Graphics, b: Box,
 fill: string = UI_COLORS.cardBgGlass,
 stroke: string = UI_COLORS.cardStroke,
 r = 18,
): void {
 // 克制柔和双层底影
 uiRect(g, { x: b.x, y: b.y + 5, w: b.w, h: b.h }, '#3A312A18', undefined, r);
 uiRect(g, { x: b.x, y: b.y + 2, w: b.w, h: b.h }, '#3A312A22', undefined, r);
 // 卡片主体 + 细利落描边
 uiRect(g, b, fill, stroke, r, 2);
 // 顶部微高光短条
 if (b.w > 40) {
  uiRect(g, { x: b.x + r, y: b.y + 2, w: b.w - r * 2, h: 3 }, '#FFFFFF99', undefined, 2);
 }
}

/** 现代轻立体按压按钮（厚投影 + 顶部微高光 + pressed 下沉 4px；返回文字纵向偏移量） */
export function uiButton3D(
 g: Graphics, b: Box,
 fill: string, shadowColor: string,
 pressed = false, r = 18, stroke?: string,
): number {
 const dy = pressed ? 4 : 0;
 // 底部柔和落地影
 uiRect(g, { x: b.x + 2, y: b.y + 9, w: b.w - 4, h: b.h - 2 }, '#2A221A26', undefined, r);
 // 底部厚投影边
 uiRect(g, { x: b.x, y: b.y + 6, w: b.w, h: b.h }, shadowColor, undefined, r);
 // 按钮本体
 const body: Box = { x: b.x, y: b.y + dy, w: b.w, h: b.h };
 uiRect(g, body, fill, stroke, r, 2);
 // 顶部微高光条
 if (b.w > 44) {
  uiRect(g, { x: body.x + Math.max(12, r * 0.7), y: body.y + 4, w: body.w - Math.max(24, r * 1.4), h: 4 }, '#FFFFFF55', undefined, 2);
 }
 return dy;
}

/** 票券造型按钮（左右半圆缺口 + 右侧虚线分隔 + 按压下沉；严格对齐设计稿「好运刮卡」） */
export function uiTicketButton(g: Graphics, b: Box, enabled = true, pressed = false): number {
 const dy = pressed ? 4 : 0;
 const fill = enabled ? UI_COLORS.ticketBg : '#D9D1C3';
 const shadow = enabled ? UI_COLORS.ticketShadow : '#ABA193';
 const stroke = enabled ? UI_COLORS.ticketStroke : '#B5AC9E';
 const r = 16;

 uiRect(g, { x: b.x + 2, y: b.y + 8, w: b.w - 4, h: b.h - 2 }, '#2A221A22', undefined, r);
 uiRect(g, { x: b.x, y: b.y + 5, w: b.w, h: b.h }, shadow, undefined, r);
 const body: Box = { x: b.x, y: b.y + dy, w: b.w, h: b.h };
 uiRect(g, body, fill, stroke, r, 2);
 // 顶部微高光
 uiRect(g, { x: body.x + 14, y: body.y + 4, w: body.w - 28, h: 3 }, '#FFFFFF66', undefined, 2);
 // 票券右侧虚线分隔（72% 处）
 const splitX = body.x + Math.floor(body.w * 0.72);
 for (let sy = body.y + 10; sy < body.y + body.h - 10; sy += 12) {
  uiRect(g, { x: splitX, y: sy, w: 2, h: 6 }, stroke, undefined, 1);
 }
 // 左右两侧小半圆缺口装饰
 g.fillColor = new Color('#C9B08A');
 g.circle(body.x, -(body.y + body.h / 2), 7);
 g.circle(body.x + body.w, -(body.y + body.h / 2), 7);
 g.fill();
 return dy;
}

/** 水平进度条（底槽 + 填充，pct 0~1） */
export function uiProgressBar(g: Graphics, b: Box, pct: number, fillColor: string, trackColor: string = UI_COLORS.trackBg): void {
 uiRect(g, b, trackColor, undefined, b.h / 2);
 const p = Math.min(1, Math.max(0, pct));
 if (p > 0) {
  uiRect(g, { x: b.x, y: b.y, w: Math.max(b.h, b.w * p), h: b.h }, fillColor, undefined, b.h / 2);
 }
}

/** 通用按钮绘制（兼容旧调用方） */
export function uiButton(g: Graphics, b: Box, fill: string, stroke: string, r = 18): void {
 uiButton3D(g, b, fill, stroke, false, r);
}

/** 全屏半透明遮罩 */
export function uiDim(g: Graphics): void {
 uiRect(g, { x: 0, y: 0, w: DESIGN_W, h: DESIGN_H }, '#00000088', undefined, 0);
}

/** UI 坐标转换：触摸 UI 位置 → 720×1280 逻辑坐标（root 已 safePlacement） */
export function uiToLogic(root: Node, ui: Vec2): { x: number; y: number } {
 const p = root.getComponent(UITransform)!.convertToNodeSpaceAR(new Vec3(ui.x, ui.y));
 return { x: p.x, y: -p.y };
}

/** Label 池：复用动态文案节点，帧末隐藏未用项 */
export class LabelPool {
 private pool: Label[] = [];
 private idx = 0;

 constructor(private readonly parent: Node) {}

 begin(): void { this.idx = 0; }

 dyn(str: string, spec: LabelSpec): void {
  let l = this.pool[this.idx];
  if (!l) {
   l = uiLabel(this.parent, `pool-${this.idx}`, str, spec);
   this.pool.push(l);
  } else {
   l.node.active = true;
   l.node.setPosition(spec.x, -spec.y);
   l.node.getComponent(UITransform)!.setContentSize(spec.w, spec.h);
   l.fontSize = spec.size;
   l.lineHeight = spec.size + 6;
   l.isBold = spec.bold ?? false;
   l.horizontalAlign = spec.align ?? Label.HorizontalAlign.LEFT;
   l.color = new Color(spec.color);
   if (l.string !== str) l.string = str;
  }
  this.idx++;
 }

 end(): void {
  for (let i = this.idx; i < this.pool.length; i++) this.pool[i].node.active = false;
 }
}

/* ============ 贴图底座（Batch 3.5）：异步加载 + 缓存 + 静默降级 ============ */

/** SpriteFrame 全局缓存：path → 加载结果（null=失败，不再重试） */
const spriteCache = new Map<string, SpriteFrame | null>();
const spriteLoading = new Map<string, ((sf: SpriteFrame | null) => void)[]>();

/**
 * 创建锚定左上的 Sprite 节点并异步加载 resources/images/<resPath>/texture（运行时构造 SpriteFrame）。
 * 加载前/失败时节点无内容（透明），底层 Graphics 色块兜底自然透出——严禁报错或白屏。
 * onReady(sf)：加载成功回调（可用于隐藏色块兜底）；失败回调 null。
 * 复用 UITransform（@disallowMultiple），sizeMode=CUSTOM 按 box 显示。
 */
export function uiSprite(
 parent: Node, name: string, resPath: string, box: Box,
 onReady?: (sf: SpriteFrame | null) => void,
): Sprite {
 const n = uiGroup(parent, name);
 const t = n.getComponent(UITransform) ?? n.addComponent(UITransform);
 t.setAnchorPoint(0, 1);
 t.setContentSize(box.w, box.h);
 n.setPosition(box.x, -box.y);
 const sp = n.addComponent(Sprite);
 sp.sizeMode = Sprite.SizeMode.CUSTOM;
 applySpriteFrame(sp, resPath, onReady);
 return sp;
}

/** 对已有 Sprite 应用缓存/异步加载的 SpriteFrame（切换贴图复用） */
export function applySpriteFrame(
 sp: Sprite, resPath: string,
 onReady?: (sf: SpriteFrame | null) => void,
): void {
 const cached = spriteCache.get(resPath);
 if (cached !== undefined) {
  if (cached) sp.spriteFrame = cached;
  onReady?.(cached);
  return;
 }
 const waiters = spriteLoading.get(resPath);
 if (waiters) {
  waiters.push(sf => { if (sf && sp.isValid) sp.spriteFrame = sf; onReady?.(sf); });
  return;
 }
 spriteLoading.set(resPath, [sf => { if (sf && sp.isValid) sp.spriteFrame = sf; onReady?.(sf); }]);
 try {
  // 图片资源以 image(texture) 类型导入（编辑器默认，未改 .meta）：加载 Texture2D 后
  // 运行时构造 SpriteFrame（Cocos 3.x 标准做法），不依赖 spriteFrame 子资源
  resources.load('images/' + resPath + '/texture', Texture2D, (err, tex) => {
   let result: SpriteFrame | null = null;
   if (!err && tex) {
    try {
     const sf = new SpriteFrame();
     sf.texture = tex;
     result = sf;
    } catch { result = null; }
   }
   spriteCache.set(resPath, result);
   const list = spriteLoading.get(resPath) ?? [];
   spriteLoading.delete(resPath);
   for (const w of list) { try { w(result); } catch { /* 静默容错 */ } }
  });
 } catch {
  spriteCache.set(resPath, null);
  spriteLoading.delete(resPath);
  onReady?.(null);
 }
}

/** 贴图是否已加载成功（供渲染层决定隐藏色块兜底） */
export function spriteReady(resPath: string): boolean {
 return !!spriteCache.get(resPath);
}