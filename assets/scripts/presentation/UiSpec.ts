export interface Box { x: number; y: number; w: number; h: number; }
export interface SafeInsets { left: number; right: number; top: number; bottom: number; }

export function inside(x: number, y: number, b: Box): boolean {
 return x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;
}

export function safePlacement(width: number, height: number, insets: SafeInsets): { x: number; y: number; scale: number } {
 const usableW = width * (1 - insets.left - insets.right);
 const usableH = height * (1 - insets.top - insets.bottom);
 const scale = Math.min(usableW / 720, usableH / 1280);
 return {
  scale,
  x: -width / 2 + width * insets.left + (usableW - 720 * scale) / 2,
  y: height / 2 - height * insets.top - (usableH - 1280 * scale) / 2,
 };
}
