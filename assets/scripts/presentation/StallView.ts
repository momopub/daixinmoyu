import { Node, UITransform, Label, Graphics, Color, Vec3, Vec2 } from 'cc';
import type { GearState, StallState } from '../domain/StallLevel';
import { Box, safePlacement } from './UiSpec';

export interface StallHitZone extends Box {
 id: string;
 arg?: number;
}

export const GEAR_ITEMS: { key: keyof GearState; name: string; price: number; desc: string }[] = [
 { key: 'earphone', name: '🎧 单边蓝牙耳机', price: 18, desc: '防手机外放' },
 { key: 'tissue', name: '🧻 自带抽纸', price: 12, desc: '化解没纸危机' },
 { key: 'stool', name: '🦵 折叠垫脚凳', price: 25, desc: '腿麻速度减半' },
 { key: 'privacyFilm', name: '📱 手机防窥膜', price: 30, desc: '刷手机收益+50%' },
];

export class StallView {
 readonly root: Node;
 private bg: Graphics;
 private fx: Graphics;
 private labelsNode: Node;
 private modalNode: Node;
 private labels = new Map<string, Label>();
 private pool: Label[] = [];
 private poolIdx = 0;
 hitZones: StallHitZone[] = [];
 modalButtons: StallHitZone[] = [];
 private modalKey = '';

 constructor(canvas: Node) {
  this.root = this.group(canvas, 'StallRoot');
  this.root.addComponent(UITransform).setContentSize(720, 1280);
  this.bg = this.group(this.root, 'Bg').addComponent(Graphics);
  this.fx = this.group(this.root, 'Fx').addComponent(Graphics);
  this.labelsNode = this.group(this.root, 'Labels');
  this.modalNode = this.group(this.root, 'Modal');

  this.makeLabel('title', '带薪摸鱼 · 1号隔间', 36, 26, 400, 42, 30, '#23201E', true);
  this.makeLabel('total', '总工资 ￥0.00', 440, 26, 244, 42, 24, '#6A625B', true, Label.HorizontalAlign.RIGHT);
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

 render(s: StallState): void {
  this.bg.clear();
  this.fx.clear();
  this.hitZones = [];
  this.poolIdx = 0;

  // Top HUD Card
  this.rect(this.bg, { x: 20, y: 18, w: 680, h: 174 }, '#FFFDF9', '#D6C7B2', 18);
  this.labels.get('title')!.string = `带薪摸鱼 · 第${s.round}趟`;
  this.labels.get('total')!.string = `总工资 ￥${s.totalMoney.toFixed(2)}`;
  this.labels.get('earned')!.string = `本趟已赚 ￥${s.earned.toFixed(2)}`;
  this.labels.get('numb')!.string = `腿麻度 ${Math.floor(s.numb)}%` + (s.numb >= 75 ? '（快麻透了！点活动脚踝）' : '');

  this.rect(this.bg, { x: 36, y: 170, w: 648, h: 12 }, '#EAE0D2', undefined, 6);
  if (s.numb > 0) {
   this.rect(this.bg, { x: 36, y: 170, w: Math.max(10, 648 * (s.numb / 100)), h: 12 }, s.numb >= 75 ? '#D94336' : '#E59C3C', undefined, 6);
  }

  // Feed toast
  this.rect(this.bg, { x: 20, y: 204, w: 680, h: 78 }, '#F2ECE1', '#D6C7B2', 14);
  this.labels.get('feed')!.string = s.feedText;

  // Stall Door & Floor Gap Visual
  this.rect(this.bg, { x: 36, y: 298, w: 648, h: 520 }, '#E5D8C5', '#B5A189', 16); // Door panel
  this.rect(this.bg, { x: 560, y: 540, w: 72, h: 28 }, '#8E8378', '#5E554D', 8); // Door lock
  this.dyn('🔒 反锁中', 550, 504, 100, 32, 18, '#6A625B', true, Label.HorizontalAlign.CENTER);

  // Door Bottom Gap (for seeing shoes!)
  this.rect(this.bg, { x: 36, y: 818, w: 648, h: 66 }, '#4B443E', '#2D2824', 8);
  if (!s.visitor) {
   this.dyn('门缝下暂时没人… 安稳摸鱼中', 60, 824, 600, 54, 20, '#9E9388', false, Label.HorizontalAlign.CENTER);
  } else {
   const v = s.visitor;
   const shoeColor = v.shoe === 'boss' ? '#1E1B18' : v.shoe === 'colleague' ? '#3B78B8' : '#E28A9E';
   const shoeName = v.shoe === 'boss' ? '👞 黑皮鞋（老板！）' : v.shoe === 'colleague' ? '👟 运动鞋（同事）' : '🩴 拖鞋（保洁阿姨）';
   this.rect(this.fx, { x: 260, y: 826, w: 80, h: 46 }, shoeColor, '#FFFFFF', 14);
   this.rect(this.fx, { x: 370, y: 826, w: 80, h: 46 }, shoeColor, '#FFFFFF', 14);
   this.dyn(shoeName, 60, 774, 600, 40, 22, '#B5261A', true, Label.HorizontalAlign.CENTER);
  }

  // Active Events inside the Stall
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
    this.hitZones.push({ ...ob, id: 'answer', arg: i });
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
   this.hitZones.push({ ...mb, id: 'mute' });
  } else if (s.noPaperAlert) {
   this.rect(this.fx, { x: 64, y: 400, w: 592, h: 270 }, '#FFF9EB', '#D98A36', 20);
   this.dyn('🧻 糟糕！隔间卷纸用完了！', 88, 430, 544, 70, 28, '#9C4D00', true, Label.HorizontalAlign.CENTER);
   const pb: Box = { x: 130, y: 526, w: 460, h: 108 };
   this.rect(this.fx, pb, '#E59C3C', '#AF7B34', 18);
   this.dyn(s.gear.tissue ? '使用自带抽纸！' : '翻兜找旧小票将就…', pb.x, pb.y, pb.w, pb.h, 26, '#23201E', true, Label.HorizontalAlign.CENTER);
   this.hitZones.push({ ...pb, id: 'paper' });
  } else {
   this.dyn(s.browsing ? '📱 正在隔间惬意刷手机\n(收益翻倍中，注意门缝！)' : '😌 收起手机闭目养神中\n(不会触发外放)', 80, 480, 560, 140, 26, '#574F49', true, Label.HorizontalAlign.CENTER);
  }

  // Bottom Controls
  const browseBtn: Box = { x: 36, y: 910, w: 312, h: 110 };
  const stretchBtn: Box = { x: 372, y: 910, w: 312, h: 110 };
  const leaveBtn: Box = { x: 36, y: 1042, w: 648, h: 118 };

  this.rect(this.bg, browseBtn, s.browsing ? '#3B78B8' : '#7C746B', '#285280', 18);
  this.dyn(s.browsing ? '📱 正在刷手机\n(点此收起)' : '😌 闭目养神\n(点此刷手机)', browseBtn.x, browseBtn.y, browseBtn.w, browseBtn.h, 24, '#FFFFFF', true, Label.HorizontalAlign.CENTER);

  this.rect(this.bg, stretchBtn, s.numb >= 75 ? '#D98A36' : '#8B7968', '#5E5145', 18);
  this.dyn('🦵 活动脚踝\n(缓解腿麻)', stretchBtn.x, stretchBtn.y, stretchBtn.w, stretchBtn.h, 24, '#FFFFFF', true, Label.HorizontalAlign.CENTER);

  this.rect(this.bg, leaveBtn, '#2F8F5B', '#1C5E3A', 22);
  this.dyn('👖 提裤子安全撤离！（落袋为安）', leaveBtn.x, leaveBtn.y, leaveBtn.w, leaveBtn.h, 30, '#FFFFFF', true, Label.HorizontalAlign.CENTER);

  this.hitZones.push({ ...browseBtn, id: 'browse' }, { ...stretchBtn, id: 'stretch' }, { ...leaveBtn, id: 'leave' });

  for (let i = this.poolIdx; i < this.pool.length; i++) {
   this.pool[i].node.active = false;
  }
 }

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
  this.makeLabel('mb', '在隔间里蹲得越久，带薪工资越高！\n\n• 看门缝鞋子分辨【老板/同事/保洁】\n• 手机突然外放要 1.9 秒内捂住静音\n• 腿麻前记得活动脚踝\n• 随时点【提裤子安全撤离】落袋为安！', 88, 476, 544, 240, 24, '#574F49', false, Label.HorizontalAlign.LEFT, this.modalNode);

  const btn: Box = { x: 140, y: 766, w: 440, h: 108 };
  this.rect(g, btn, '#E59C3C', '#AF7B34', 20);
  this.makeLabel('mbtn', '反锁隔间门，开蹲！', btn.x, btn.y, btn.w, btn.h, 30, '#23201E', true, Label.HorizontalAlign.CENTER, this.modalNode);
  this.modalButtons.push({ ...btn, id: 'start' });
 }

 showResultAndShop(key: string, win: boolean, reason: string, totalMoney: number, gear: GearState): void {
  if (this.modalKey === key) return;
  this.modalKey = key;
  this.modalNode.removeAllChildren();
  this.modalNode.active = true;
  this.modalButtons = [];

  const g = this.group(this.modalNode, 'Panel').addComponent(Graphics);
  this.rect(g, { x: 0, y: 0, w: 720, h: 1280 }, '#00000088', undefined, 0);
  this.rect(g, { x: 40, y: 120, w: 640, h: 1020 }, '#FFFDF9', '#C4AD91', 26);

  this.makeLabel('rt', win ? '😎 丝滑撤离成功！' : '😅 哎呀，翻车社死！', 72, 154, 576, 64, 36, win ? '#227447' : '#B5261A', true, Label.HorizontalAlign.CENTER, this.modalNode);
  this.makeLabel('rb', `${reason}\n\n当前累计带薪工资：￥${totalMoney.toFixed(2)}`, 72, 224, 576, 150, 23, '#4A433D', false, Label.HorizontalAlign.CENTER, this.modalNode);
  this.makeLabel('rs', '🛒 置办真实摸鱼小道具（下一趟生效）', 72, 386, 576, 40, 24, '#23201E', true, Label.HorizontalAlign.CENTER, this.modalNode);

  GEAR_ITEMS.forEach((item, idx) => {
   const row = Math.floor(idx / 2);
   const col = idx % 2;
   const box: Box = { x: 64 + col * 304, y: 444 + row * 210, w: 288, h: 188 };
   const owned = gear[item.key];
   const canBuy = !owned && totalMoney >= item.price;
   this.rect(g, box, owned ? '#DDF0E4' : canBuy ? '#FFF5E0' : '#EFECE6', owned ? '#5CA374' : canBuy ? '#E59C3C' : '#CCC4B8', 16);
   this.makeLabel(`gn-${idx}`, item.name, box.x + 12, box.y + 14, box.w - 24, 42, 23, '#23201E', true, Label.HorizontalAlign.CENTER, this.modalNode);
   this.makeLabel(`gd-${idx}`, item.desc, box.x + 12, box.y + 62, box.w - 24, 40, 21, '#6A625B', false, Label.HorizontalAlign.CENTER, this.modalNode);
   this.makeLabel(`gp-${idx}`, owned ? '✅ 已配备' : `￥${item.price} 购买`, box.x + 12, box.y + 118, box.w - 24, 48, 24, owned ? '#227447' : canBuy ? '#9C4D00' : '#999086', true, Label.HorizontalAlign.CENTER, this.modalNode);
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

 toPoint(ui: Vec2): { x: number; y: number } {
  const p = this.root.getComponent(UITransform)!.convertToNodeSpaceAR(new Vec3(ui.x, ui.y));
  return { x: p.x, y: -p.y };
 }

 layout(width: number, height: number, insets: { left: number; right: number; top: number; bottom: number }): void {
  const p = safePlacement(width, height, insets);
  this.root.setScale(p.scale, p.scale, 1);
  this.root.setPosition(p.x, p.y);
 }

 dispose(): void {
  this.root.destroy();
 }
}
