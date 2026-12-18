/**
 * PauseOverlay（Batch 3）：全局恢复蒙层。
 * 关卡内切后台/失焦/横屏/长帧卡顿时叠加显示"点击继续摸鱼 / 请竖屏游玩"；
 * 点击后通过回调上抛 AppRoot 执行 resume(reason)。
 * 纯视图：不修改 domain 状态。
 */
import { Node, Label, Graphics } from 'cc';
import type { IScreenView, TouchPoint } from './ViewContract';
import type { SafeInsets } from './UiSpec';
import { uiGroup, uiLabel, uiRect, uiDim, safePlacement } from './UiSpec';

export interface PauseOverlaySnapshot {
 visible: boolean;
 /** 横屏时显示"请竖屏游玩"（不可点击恢复），否则"点击继续摸鱼" */
 landscape: boolean;
}

export class PauseOverlay implements IScreenView<PauseOverlaySnapshot> {
 readonly root: Node;
 private g: Graphics;
 private title: Label;
 private hint: Label;
 private shown = false;

 constructor(canvas: Node, private readonly onResume: () => void) {
  this.root = uiGroup(canvas, 'PauseOverlay');
  this.g = uiGroup(this.root, 'G').addComponent(Graphics);
  this.title = uiLabel(this.root, 'title', '', { x: 60, y: 520, w: 600, h: 90, size: 44, color: '#FFFDF9', bold: true, align: Label.HorizontalAlign.CENTER });
  this.hint = uiLabel(this.root, 'hint', '', { x: 60, y: 630, w: 600, h: 60, size: 26, color: '#D6C7B2', align: Label.HorizontalAlign.CENTER });
  this.root.active = false;
 }

 layout(width: number, height: number, insets: SafeInsets): void {
  const p = safePlacement(width, height, insets);
  this.root.setScale(p.scale, p.scale, 1);
  this.root.setPosition(p.x, p.y);
 }

 render(snap: PauseOverlaySnapshot): void {
  this.root.active = snap.visible;
  if (!snap.visible) { this.shown = false; return; }
  if (!this.shown) {
   this.g.clear();
   uiDim(this.g);
   uiRect(this.g, { x: 80, y: 480, w: 560, h: 260 }, '#23201E', '#C4AD91', 24);
   this.shown = true;
  }
  this.title.string = snap.landscape ? '📱 请竖屏游玩' : '⏸ 摸鱼暂停中';
  this.hint.string = snap.landscape ? '转回竖屏后继续' : '点击任意位置继续摸鱼';
 }

 onTouchStart(_p: TouchPoint): void { /* 抬手时恢复 */ }

 onTouchEnd(_p: TouchPoint): void {
  if (!this.root.active) return;
  this.onResume();
 }

 onTouchCancel(_p: TouchPoint): void { /* 无需清理 */ }

 dispose(): void { this.root.destroy(); }
}