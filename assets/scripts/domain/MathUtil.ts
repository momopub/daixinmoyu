/**
 * 金额与随机数基础工具（Batch 0 契约模块）。
 * 所有现金/收益/资产的加减乘除结果必须经 roundMoney 收口，防浮点漂移。
 */
import type { IRng } from './Types';

/** 金额统一保留 2 位小数（EPSILON 修正 IEEE754 边界，如 1.005） */
export function roundMoney(v: number): number {
 return Math.round((v + Number.EPSILON) * 100) / 100;
}

/** 将 v 夹在 [min, max] 区间内 */
export function clamp(v: number, min: number, max: number): number {
 return Math.min(max, Math.max(min, v));
}

/** Mulberry32 确定性种子 PRNG，实现 IRng，供单测与 1000 局模拟复现 */
export class SeededRng implements IRng {
 private state: number;

 constructor(seed: number) {
  this.state = seed >>> 0;
 }

 next(): number {
  this.state = (this.state + 0x6d2b79f5) >>> 0;
  let t = this.state;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
 }
}