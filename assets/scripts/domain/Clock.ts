/**
 * 通用固定步长时钟（从 StallLevel.StallClock 抽离为可复用实现）。
 * 由 app 层每帧驱动；暂停/结束时清空累积，异常帧长触发 onStall 交由上层决策。
 * 纯 TypeScript，零引擎依赖。
 */

/** 时钟驱动目标：固定步长推进 + 暂停态查询（ILevelSession 结构上兼容本接口） */
export interface FixedStepTarget {
 step(ticks?: number): void;
 isPaused(): boolean;
}

export interface FixedStepClockOptions {
 /** 固定步长（毫秒），默认 20ms（对齐原型 tickMs） */
 tickMs?: number;
 /** 单帧最多补偿步数，默认 5 */
 maxStepsPerFrame?: number;
 /** 单帧最大可接受帧长（秒），默认 0.1；超出视为卡顿 */
 maxFrameSeconds?: number;
 /** 异常帧长（NaN/负值/超长）或积压溢出时回调，每帧至多一次 */
 onStall?: () => void;
}

export class FixedStepClock {
 private accumulatorMs = 0;
 private readonly tickMs: number;
 private readonly maxStepsPerFrame: number;
 private readonly maxFrameSeconds: number;
 private readonly onStall?: () => void;

 constructor(private readonly target: FixedStepTarget, options: FixedStepClockOptions = {}) {
  this.tickMs = options.tickMs ?? 20;
  this.maxStepsPerFrame = options.maxStepsPerFrame ?? 5;
  this.maxFrameSeconds = options.maxFrameSeconds ?? 0.1;
  this.onStall = options.onStall;
 }

 /** 每帧调用一次；seconds 为本帧真实间隔（秒） */
 frame(seconds: number): void {
  if (this.target.isPaused()) { this.accumulatorMs = 0; return; }
  if (!Number.isFinite(seconds) || seconds < 0 || seconds > this.maxFrameSeconds + 1e-6) {
   this.accumulatorMs = 0;
   this.onStall?.();
   return;
  }
  this.accumulatorMs += seconds * 1000;
  let steps = 0;
  while (this.accumulatorMs + 1e-5 >= this.tickMs && steps < this.maxStepsPerFrame) {
   this.accumulatorMs -= this.tickMs;
   this.target.step();
   steps++;
   if (this.target.isPaused()) { this.accumulatorMs = 0; return; }
  }
  if (this.accumulatorMs >= this.tickMs) {
   this.accumulatorMs = 0;
   this.onStall?.();
  }
 }

 reset(): void { this.accumulatorMs = 0; }
}