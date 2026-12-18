/**
 * EndingView（Batch 3 占位版）：4 大结局定格页占位 + 退出流转。
 * Batch 6 将补齐压缩插画（resources/images/ending_*.jpg + 纯代码色块兜底）、
 * 完整文案（3 件生活物件暖心彩蛋）与《赎回人生账单》战报卡。
 * 本批实现：色块定格 + 结局标题/文案 + 正确退出按钮：
 * - evil_boss / gentle_breaker / time_master → "再开一局"（重置 run，meta.totalRuns++）
 * - n_plus_one → "换家公司继续摸"（返回当前局 DESK，run 不重置）
 * 纯视图：操作经回调上抛 AppRoot。
 */
import { Node, Label, Graphics, Vec2 } from 'cc';
import type { IScreenView, TouchPoint } from './ViewContract';
import type { SafeInsets, Box } from './UiSpec';
import { inside, safePlacement, uiGroup, uiLabel, uiRect, uiToLogic, LabelPool, DESIGN_W, DESIGN_H } from './UiSpec';
import type { EndingId } from '../domain/Types';
import type { MetaProfileData } from '../domain/GameProfile';
import { REDEEMED_LIFE_YUAN_PER_HOUR } from '../domain/GameConfig';

export interface EndingSnapshot {
 ending: EndingId;
 meta: MetaProfileData;
 cumulativeEarned: number;
 /** 3 件生活物件是否集齐（暖心彩蛋，Batch 6 完整文案） */
 lifeComplete: boolean;
}

export interface EndingViewCallbacks {
 /** 终局 1~3：再开一局 */
 onRestart(): void;
 /** n_plus_one 彩蛋：换家公司继续摸（返回当前局 DESK） */
 onContinue(): void;
}

/** 结局定格配置：色块兜底底图 + 标题 + 文案（Batch 6 换插画） */
const ENDING_SCENES: Readonly<Record<EndingId, { bg: string; accent: string; title: string; text: string; emoji: string }>> = {
 evil_boss: {
  bg: '#1E1B18', accent: '#B5261A',
  title: '结局 1 · 屠龙者终成恶龙',
  text: '恭喜，公司利润翻倍了。\n你现在比老周还会当老板。\n\n门缝外那双锃亮黑皮鞋——是你自己。',
  emoji: '👞',
 },
 gentle_breaker: {
  bg: '#4A3B2E', accent: '#E59C3C',
  title: '结局 2 · 温柔的破局者',
  text: '公司利润少了一半，\n但再也没有人躲在厕所里不敢出来了。\n\n傍晚 6 点，夕阳洒进空荡荡的办公室。',
  emoji: '🌇',
 },
 time_master: {
  bg: '#2E4A3B', accent: '#7FD1A0',
  title: '结局 3 · 时间的主人',
  text: '你没买下那家公司，\n但你买回了自己的时间。\n\n夕阳下，手里的咖啡再也不用藏起来。',
  emoji: '☕',
 },
 n_plus_one: {
  bg: '#3B342E', accent: '#D94336',
  title: '彩蛋 · 拿 N+1 被优化',
  text: '喜提大礼包！\n休息两天，换家公司继续摸。\n\n（本局进度保留，怀疑度已清零）',
  emoji: '📄',
 },
};

export class EndingView implements IScreenView<EndingSnapshot> {
 readonly root: Node;
 private g: Graphics;
 private pool: LabelPool;
 private zones: (Box & { id: string })[] = [];
 private pending: (Box & { id: string }) | null = null;
 private key = '';

 constructor(canvas: Node, private readonly cb: EndingViewCallbacks) {
  this.root = uiGroup(canvas, 'EndingRoot');
  this.g = uiGroup(this.root, 'G').addComponent(Graphics);
  this.pool = new LabelPool(uiGroup(this.root, 'Labels'));
 }

 layout(width: number, height: number, insets: SafeInsets): void {
  const p = safePlacement(width, height, insets);
  this.root.setScale(p.scale, p.scale, 1);
  this.root.setPosition(p.x, p.y);
 }

 render(snap: EndingSnapshot): void {
  const key = `${snap.ending}-${snap.meta.unlockedEndings.length}-${snap.meta.totalRuns}-${snap.cumulativeEarned}-${snap.lifeComplete}`;
  if (key === this.key) return;
  this.key = key;
  const scene = ENDING_SCENES[snap.ending];
  this.g.clear();
  this.pool.begin();
  this.zones = [];

  // 定格底图（纯色块兜底；Batch 6 动态加载插画失败时也回落到此）
  uiRect(this.g, { x: 0, y: 0, w: DESIGN_W, h: DESIGN_H }, scene.bg, undefined, 0);
  uiRect(this.g, { x: 60, y: 120, w: 600, h: 420 }, scene.accent, undefined, 20);
  this.pool.dyn(scene.emoji, { x: 60, y: 180, w: 600, h: 200, size: 120, color: '#FFFDF9', align: Label.HorizontalAlign.CENTER });
  this.pool.dyn(scene.title, { x: 60, y: 580, w: 600, h: 70, size: 38, color: scene.accent, bold: true, align: Label.HorizontalAlign.CENTER });
  let text = scene.text;
  if (snap.lifeComplete && (snap.ending === 'gentle_breaker' || snap.ending === 'time_master')) {
   text += '\n\n🐈 窗边的小猫趴在工位上打盹——生活还在。';
  }
  this.pool.dyn(text, { x: 80, y: 670, w: 560, h: 260, size: 26, color: '#FFFDF9', align: Label.HorizontalAlign.CENTER });

  // 战报卡雏形（Batch 6 完整《赎回人生账单》）
  const hours = snap.cumulativeEarned / REDEEMED_LIFE_YUAN_PER_HOUR;
  const lifeText = hours >= 1 ? `${hours.toFixed(1)} 小时` : `${Math.floor(hours * 60)} 分钟`;
  uiRect(this.g, { x: 80, y: 950, w: 560, h: 110 }, '#FFFDF9', scene.accent, 16);
  this.pool.dyn(`📊 累计摸鱼 ￥${snap.cumulativeEarned.toFixed(2)} · 已赎回人生 ${lifeText}`, { x: 96, y: 962, w: 528, h: 44, size: 20, color: '#4A433D', bold: true });
  this.pool.dyn(`结局收集 ${snap.meta.unlockedEndings.length}/4 · 第 ${snap.meta.totalRuns + 1} 局`, { x: 96, y: 1008, w: 528, h: 40, size: 20, color: '#6A625B' });

  // 退出按钮：n_plus_one 返回当前局，其余重开
  const btn: Box = { x: 120, y: 1100, w: 480, h: 110 };
  const isNPlusOne = snap.ending === 'n_plus_one';
  uiRect(this.g, btn, scene.accent, '#FFFDF9', 22);
  this.pool.dyn(isNPlusOne ? '💼 换家公司继续摸' : '🔄 再开一局', { x: btn.x, y: btn.y, w: btn.w, h: btn.h, size: 30, color: '#FFFDF9', bold: true, align: Label.HorizontalAlign.CENTER });
  this.zones.push({ ...btn, id: isNPlusOne ? 'continue' : 'restart' });

  this.pool.end();
 }

 onTouchStart(p: TouchPoint): void {
  this.pending = this.zones.find(z => inside(p.x, p.y, z)) ?? null;
 }

 onTouchEnd(p: TouchPoint): void {
  const z = this.pending;
  this.pending = null;
  if (!z || !inside(p.x, p.y, z)) return;
  if (z.id === 'restart') this.cb.onRestart();
  else this.cb.onContinue();
 }

 onTouchCancel(_p: TouchPoint): void { this.pending = null; }

 toPoint(ui: Vec2): TouchPoint { return uiToLogic(this.root, ui); }

 dispose(): void { this.root.destroy(); }
}