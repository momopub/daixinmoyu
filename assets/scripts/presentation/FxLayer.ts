/**
 * FxLayer（V2.2 第 1 批）：挂载在 Canvas 顶层的独立特效层。
 * 彻底与各 View 的每帧 Graphics.clear() / LabelPool 隔离：
 * - spawnFloatCash：操作点上方弹出赚金/反馈飘字（0.65s 上飘渐隐）；
 * - spawnFlyCoins：5~8 枚暖金圆币沿二阶贝塞尔弧线飞向顶栏余额；
 * - setDangerVignette：怀疑度 >= 70% 或关内危机时的四周红色呼吸暗角；
 * - triggerShake：外放爆音/翻车瞬间的高频震屏（记录原坐标，防连续震屏跑偏）。
 */
import { Node, Graphics, Label, Color, UITransform, Vec3 } from 'cc';
import type { SafeInsets } from './UiSpec';
import { DESIGN_H, DESIGN_W, safePlacement, uiGroup, uiLabel } from './UiSpec';

interface FloatItem {
 label: Label;
 startX: number;
 startY: number;
 elapsed: number;
 duration: number;
 baseColor: Color;
}

interface FlyCoin {
 x0: number;
 y0: number;
 cx: number;
 cy: number;
 x2: number;
 y2: number;
 delay: number;
 elapsed: number;
 duration: number;
}

interface ShakeTask {
 target: Node;
 baseX: number;
 baseY: number;
 elapsed: number;
 duration: number;
 intensity: number;
}

export class FxLayer {
 readonly root: Node;
 private vignetteG: Graphics;
 private coinG: Graphics;
 private floatRoot: Node;

 private floatPool: Label[] = [];
 private activeFloats: FloatItem[] = [];
 private activeCoins: FlyCoin[] = [];
 private dangerIntensity = 0;
 private dangerPhase = 0;
 private shakes = new Map<Node, ShakeTask>();

 constructor(canvas: Node) {
  this.root = uiGroup(canvas, 'FxLayerRoot');
  this.vignetteG = uiGroup(this.root, 'DangerVignette').addComponent(Graphics);
  this.coinG = uiGroup(this.root, 'FlyCoins').addComponent(Graphics);
  this.floatRoot = uiGroup(this.root, 'FloatTexts');
 }

 layout(width: number, height: number, insets: SafeInsets): void {
  const p = safePlacement(width, height, insets);
  this.root.setScale(p.scale, p.scale, 1);
  this.root.setPosition(p.x, p.y);
 }

 /** 弹出上飘渐隐短字（720×1280 逻辑坐标） */
 spawnFloatCash(x: number, y: number, text: string, color = '#269E5E', size = 30): void {
  let label = this.floatPool.pop();
  if (!label) {
   label = uiLabel(this.floatRoot, 'fx-float', text, {
    x: 0, y: 0, w: 360, h: 48, size, color, bold: true, align: Label.HorizontalAlign.CENTER,
   });
  } else {
   label.node.active = true;
   label.string = text;
   label.fontSize = size;
   label.lineHeight = size + 6;
  }
  const c = new Color(color);
  label.color = c;
  label.node.setPosition(x - 180, -y);
  this.activeFloats.push({
   label,
   startX: x - 180,
   startY: y,
   elapsed: 0,
   duration: 0.65,
   baseColor: c,
  });
 }

 /** 生成暖金圆币沿二阶贝塞尔弧线飞向目标点 */
 spawnFlyCoins(fromX: number, fromY: number, toX: number, toY: number, count = 6): void {
  const n = Math.min(10, Math.max(1, count));
  for (let i = 0; i < n; i++) {
   const spread = (i - (n - 1) / 2) * 48;
   this.activeCoins.push({
    x0: fromX + (Math.random() - 0.5) * 40,
    y0: fromY + (Math.random() - 0.5) * 24,
    cx: (fromX + toX) / 2 + spread,
    cy: Math.min(fromY, toY) - 90 - Math.random() * 70,
    x2: toX,
    y2: toY,
    delay: i * 0.045,
    elapsed: 0,
    duration: 0.48,
   });
  }
 }

 /** 设置危险红色暗角强度（0~1） */
 setDangerVignette(intensity: number): void {
  this.dangerIntensity = Math.min(1, Math.max(0, intensity));
  if (this.dangerIntensity <= 0.01) this.vignetteG.clear();
 }

 /** 触发视图根节点高频震屏并自动归位 */
 triggerShake(targetRoot: Node, durationSec = 0.24, intensity = 10): void {
  if (!targetRoot || !targetRoot.isValid) return;
  const existing = this.shakes.get(targetRoot);
  const baseX = existing ? existing.baseX : targetRoot.position.x;
  const baseY = existing ? existing.baseY : targetRoot.position.y;
  this.shakes.set(targetRoot, {
   target: targetRoot,
   baseX,
   baseY,
   elapsed: 0,
   duration: durationSec,
   intensity,
  });
 }

 /** 每帧更新特效（由 AppRoot.update(dt) 驱动） */
 update(dt: number): void {
  const step = Math.min(dt, 0.05);

  // 1. 飘字更新
  for (let i = this.activeFloats.length - 1; i >= 0; i--) {
   const f = this.activeFloats[i];
   f.elapsed += step;
   const t = Math.min(1, f.elapsed / f.duration);
   const easeOut = 1 - (1 - t) * (1 - t);
   const y = f.startY - easeOut * 68;
   f.label.node.setPosition(f.startX, -y);
   const alpha = t < 0.65 ? 255 : Math.round(255 * (1 - (t - 0.65) / 0.35));
   f.label.color = new Color(f.baseColor.r, f.baseColor.g, f.baseColor.b, Math.max(0, alpha));
   if (t >= 1) {
    f.label.node.active = false;
    this.floatPool.push(f.label);
    this.activeFloats.splice(i, 1);
   }
  }

  // 2. 飞金币更新与重绘
  this.coinG.clear();
  for (let i = this.activeCoins.length - 1; i >= 0; i--) {
   const c = this.activeCoins[i];
   c.elapsed += step;
   if (c.elapsed < c.delay) continue;
   const t = Math.min(1, (c.elapsed - c.delay) / c.duration);
   const u = 1 - t;
   const x = u * u * c.x0 + 2 * u * t * c.cx + t * t * c.x2;
   const y = u * u * c.y0 + 2 * u * t * c.cy + t * t * c.y2;
   const r = 13 * (1 - t * 0.25);

   this.coinG.fillColor = new Color('#C97622');
   this.coinG.circle(x, -(y + 3), r);
   this.coinG.fill();

   this.coinG.fillColor = new Color('#F9C24B');
   this.coinG.circle(x, -y, r);
   this.coinG.fill();

   this.coinG.lineWidth = 2;
   this.coinG.strokeColor = new Color('#FFF6D6');
   this.coinG.circle(x, -y, r * 0.65);
   this.coinG.stroke();

   if (t >= 1) this.activeCoins.splice(i, 1);
  }

  // 3. 危险红边呼吸暗角
  if (this.dangerIntensity > 0.01) {
   this.dangerPhase += step * 5.2;
   const pulse = 0.55 + 0.45 * Math.sin(this.dangerPhase);
   const alphaBase = this.dangerIntensity * pulse;
   this.vignetteG.clear();
   // 3 层向内渐薄的柔和红边
   const layers = [
    { thick: 22, a: Math.round(95 * alphaBase) },
    { thick: 44, a: Math.round(48 * alphaBase) },
    { thick: 68, a: Math.round(22 * alphaBase) },
   ];
   for (const l of layers) {
    this.vignetteG.fillColor = new Color(232, 82, 63, l.a);
    // 上下左右四边
    this.vignetteG.rect(0, -l.thick, DESIGN_W, l.thick);
    this.vignetteG.rect(0, -DESIGN_H, DESIGN_W, l.thick);
    this.vignetteG.rect(0, -DESIGN_H + l.thick, l.thick, DESIGN_H - l.thick * 2);
    this.vignetteG.rect(DESIGN_W - l.thick, -DESIGN_H + l.thick, l.thick, DESIGN_H - l.thick * 2);
    this.vignetteG.fill();
   }
  }

  // 4. 震屏更新
  for (const [node, s] of this.shakes) {
   if (!node.isValid) {
    this.shakes.delete(node);
    continue;
   }
   s.elapsed += step;
   if (s.elapsed >= s.duration) {
    node.setPosition(s.baseX, s.baseY, 0);
    this.shakes.delete(node);
   } else {
    const decay = 1 - s.elapsed / s.duration;
    const ox = (Math.random() * 2 - 1) * s.intensity * decay;
    const oy = (Math.random() * 2 - 1) * s.intensity * decay;
    node.setPosition(s.baseX + ox, s.baseY + oy, 0);
   }
  }
 }

 dispose(): void {
  this.shakes.clear();
  this.activeFloats = [];
  this.activeCoins = [];
  this.root.destroy();
 }
}
