/**
 * UiAnim（V2.2 第 1 批）：非每帧重建节点的轻量动画工具。
 * - popModal：弹窗弹性进场（0.88 → 1.03 → 1.0，0.22s）；
 * - pulseNode：轻量呼吸缩放（如便签晋级/红点强调）；
 * - animateCounter：余额/资产数字平滑滚动插值。
 */
import { Node, Vec3, tween } from 'cc';

/**
 * 弹窗弹性进场：对锚点在画布中心或局部中心的弹窗面板执行回弹缩放。
 * 注意：传参 node 若在 720×1280 左上角坐标系下，建议传入居中锚点的面板容器；
 * 若直接传入左上角节点，也可使用 popModalOffset 自动补偿中心位移避免偏角缩放。
 */
export function popModal(node: Node, centerX = 360, centerY = -640): void {
 if (!node || !node.isValid) return;
 // 仅对 Y 轴微弹 + 轻微缩放（锚点在左上角时同步补偿 position，实现纯中心弹性缩放）
 const setCenteredScale = (s: number) => {
  if (!node.isValid) return;
  node.setScale(s, s, 1);
  node.setPosition(centerX * (1 - s), centerY * (1 - s), 0);
 };

 const state = { s: 0.88 };
 setCenteredScale(0.88);
 tween(state)
  .to(0.13, { s: 1.03 }, {
   easing: 'cubicOut',
   onUpdate: () => setCenteredScale(state.s),
  })
  .to(0.09, { s: 1.0 }, {
   easing: 'quadInOut',
   onUpdate: () => setCenteredScale(state.s),
  })
  .call(() => setCenteredScale(1.0))
  .start();
}

/** 余额数字平滑滚动插值（约 0.35s 收敛） */
export function animateCounter(current: number, target: number, dt: number): number {
 const diff = target - current;
 if (Math.abs(diff) < 0.01) return target;
 const factor = Math.min(1, dt * 11);
 const next = current + diff * factor;
 return Math.abs(target - next) < 0.01 ? target : next;
}

/** 轻量节点呼吸微弹（单次） */
export function bounceOnce(node: Node, peak = 1.08): void {
 if (!node || !node.isValid) return;
 tween(node)
  .to(0.1, { scale: new Vec3(peak, peak, 1) }, { easing: 'quadOut' })
  .to(0.12, { scale: new Vec3(1, 1, 1) }, { easing: 'quadIn' })
  .start();
}
