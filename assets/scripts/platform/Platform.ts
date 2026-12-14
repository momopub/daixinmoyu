import { game, Game, screen, sys, Rect } from 'cc';
import type { PauseReason } from '../domain/StallLevel';

interface WXInfo { windowWidth: number; windowHeight: number; safeArea?: { left: number; top: number; right: number; bottom: number }; }
interface WXPort {
 getWindowInfo?: () => WXInfo;
 getSystemInfoSync: () => WXInfo;
 getMenuButtonBoundingClientRect?: () => { bottom: number };
 onHide: (f: () => void) => void;
 onShow: (f: () => void) => void;
 offHide: (f: () => void) => void;
 offShow: (f: () => void) => void;
}
declare const wx: WXPort | undefined;

export interface Insets { left: number; right: number; top: number; bottom: number; }

export class Platform {
 private cleanup: (() => void)[] = [];
 private wechat: WXPort | undefined = typeof wx === 'undefined' ? undefined : wx;

 bind(pause: (r: PauseReason) => void, layout: () => void): void {
  const hide = () => pause('background'), show = () => { pause('background'); layout(); };
  if (this.wechat) {
   const w = this.wechat;
   w.onHide(hide); w.onShow(show);
   this.cleanup.push(() => { w.offHide(hide); w.offShow(show); });
  } else {
   game.on(Game.EVENT_HIDE, hide); game.on(Game.EVENT_SHOW, show);
   this.cleanup.push(() => { game.off(Game.EVENT_HIDE, hide); game.off(Game.EVENT_SHOW, show); });
   if (sys.isBrowser) {
    const blur = () => pause('focus'), focus = () => { pause('focus'); layout(); };
    window.addEventListener('blur', blur); window.addEventListener('focus', focus);
    this.cleanup.push(() => { window.removeEventListener('blur', blur); window.removeEventListener('focus', focus); });
   }
  }
  screen.on('window-resize', layout);
  this.cleanup.push(() => screen.off('window-resize', layout));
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
