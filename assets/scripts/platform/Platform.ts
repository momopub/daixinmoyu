/**
 * 契约 E：平台能力与合规预留（Web / 微信小游戏）。
 * 仅允许依赖 'cc' 与 domain/Types.ts（严禁反向依赖具体关卡如 StallLevel）。
 *
 * 本批修复：
 * - bindLifecycle(onHide, onShow, onResize)：onHide/blur 触发暂停，
 *   onShow/focus 不再误调 pause()，由 AppRoot 决定弹恢复蒙层或直接恢复；
 * - 旧 bind(pause, layout) 兼容包装已随 Batch 3 迁移完成移除；
 * - 补齐 Storage（微信优先 wx.*StorageSync，Web 降级 localStorage，全容错）、
 *   vibrateShort（Web 静默降级）与 showRewardedAd 激励视频桩（默认关闭返回 false）；
 * - 保留并校验微信右上角胶囊 insets 避让。
 */
import { game, Game, screen, sys, Rect } from 'cc';
import type { PauseReason } from '../domain/Types';

interface WXInfo { windowWidth: number; windowHeight: number; safeArea?: { left: number; top: number; right: number; bottom: number }; }
interface WXPort {
 getWindowInfo?: () => WXInfo;
 getSystemInfoSync: () => WXInfo;
 getMenuButtonBoundingClientRect?: () => { bottom: number };
 onHide: (f: () => void) => void;
 onShow: (f: () => void) => void;
 offHide: (f: () => void) => void;
 offShow: (f: () => void) => void;
 getStorageSync?: (key: string) => unknown;
 setStorageSync?: (key: string, value: string) => void;
 removeStorageSync?: (key: string) => void;
 vibrateShort?: (opts: { type: 'light' | 'medium' | 'heavy' }) => void;
}
declare const wx: WXPort | undefined;

export interface Insets { left: number; right: number; top: number; bottom: number; }

/** 生命周期回调：切后台/失焦、回前台/聚焦、窗口尺寸变化 */
export interface LifecycleCallbacks {
 onHide: (reason: Extract<PauseReason, 'background' | 'focus'>) => void;
 onShow: (reason: Extract<PauseReason, 'background' | 'focus'>) => void;
 onResize: () => void;
}

export class Platform {
 private cleanup: (() => void)[] = [];
 private wechat: WXPort | undefined = typeof wx === 'undefined' ? undefined : wx;

 /** 新契约：onShow/focus 只通知上层（弹“点击继续摸鱼”蒙层或恢复），绝不在此处 pause */
 bindLifecycle(onHide: LifecycleCallbacks['onHide'], onShow: LifecycleCallbacks['onShow'], onResize: LifecycleCallbacks['onResize']): void {
  const hideBg = () => onHide('background'), showBg = () => onShow('background');
  if (this.wechat) {
   const w = this.wechat;
   w.onHide(hideBg); w.onShow(showBg);
   this.cleanup.push(() => { w.offHide(hideBg); w.offShow(showBg); });
  } else {
   game.on(Game.EVENT_HIDE, hideBg); game.on(Game.EVENT_SHOW, showBg);
   this.cleanup.push(() => { game.off(Game.EVENT_HIDE, hideBg); game.off(Game.EVENT_SHOW, showBg); });
   if (sys.isBrowser) {
    const blur = () => onHide('focus'), focus = () => onShow('focus');
    window.addEventListener('blur', blur); window.addEventListener('focus', focus);
    this.cleanup.push(() => { window.removeEventListener('blur', blur); window.removeEventListener('focus', focus); });
   }
  }
  screen.on('window-resize', onResize);
  this.cleanup.push(() => screen.off('window-resize', onResize));
 }

 /**
  * 旧接口兼容包装已于 Batch 3 移除：AppRoot 已迁移至 bindLifecycle + PauseOverlay。
  */

 /** 统一存档读取：微信优先 wx.getStorageSync，Web 降级 localStorage；异常返回 null 不抛出 */
 loadStorage(key: string): string | null {
  try {
   if (this.wechat?.getStorageSync) {
    const v = this.wechat.getStorageSync(key);
    return typeof v === 'string' && v.length > 0 ? v : null;
   }
   if (typeof window !== 'undefined' && window.localStorage) return window.localStorage.getItem(key);
  } catch { /* 容错：存档损坏/平台缺失一律视为无存档 */ }
  return null;
 }

 /** 统一存档写入（同步、全容错） */
 saveStorage(key: string, value: string): void {
  try {
   if (this.wechat?.setStorageSync) { this.wechat.setStorageSync(key, value); return; }
   if (typeof window !== 'undefined' && window.localStorage) window.localStorage.setItem(key, value);
  } catch { /* 静默容错，不得白屏 */ }
 }

 /** 统一存档删除（全容错） */
 removeStorage(key: string): void {
  try {
   if (this.wechat?.removeStorageSync) { this.wechat.removeStorageSync(key); return; }
   if (typeof window !== 'undefined' && window.localStorage) window.localStorage.removeItem(key);
  } catch { /* 静默容错 */ }
 }

 /** 短震动：封装 wx.vibrateShort，Web 静默降级 */
 vibrateShort(type: 'light' | 'medium' | 'heavy'): void {
  try { this.wechat?.vibrateShort?.({ type }); } catch { /* 静默降级 */ }
 }

 /** IAA 激励视频接口桩：当前默认关闭，直接返回 false（未来上线平台再接入） */
 async showRewardedAd(_slotId: string): Promise<boolean> {
  return false;
 }

 insets(): Insets {
  if (this.wechat) {
   const w = this.wechat, info = w.getWindowInfo ? w.getWindowInfo() : w.getSystemInfoSync(), safe = info.safeArea;
   const top = Math.max(safe?.top || 0, (w.getMenuButtonBoundingClientRect?.().bottom || 0) + 8);
   return {
    left: (safe?.left || 0) / info.windowWidth,
    right: (info.windowWidth - (safe?.right || info.windowWidth)) / info.windowWidth,
    top: top / info.windowHeight,
    bottom: (info.windowHeight - (safe?.bottom || info.windowHeight)) / info.windowHeight,
   };
  }
  const size = screen.windowSize;
  let safe: Rect;
  try { safe = sys.getSafeAreaRect(); } catch { return { left: 0, right: 0, top: 0.025, bottom: 0.025 }; }
  return {
   left: Math.max(0, safe.x / size.width),
   right: Math.max(0, (size.width - safe.x - safe.width) / size.width),
   top: Math.max(0.025, (size.height - safe.y - safe.height) / size.height),
   bottom: Math.max(0.025, safe.y / size.height),
  };
 }

 get landscape(): boolean { return screen.windowSize.width > screen.windowSize.height; }
 dispose(): void { for (const f of this.cleanup) f(); this.cleanup = []; }
}