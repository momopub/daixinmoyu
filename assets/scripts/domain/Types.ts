/**
 * 契约 A：统一基础类型与随机源（docs/开发规范.md 第二章）。
 * 纯 TypeScript，零引擎依赖，Node 单测可直接运行。
 */

export type LevelId = 'stall' | 'game_work' | 'coffee' | 'boss_patrol';
export type PlayableLevelId = 'stall' | 'game_work' | 'coffee';
export type StageId = 1 | 2 | 3 | 4;
export type EndingId = 'evil_boss' | 'gentle_breaker' | 'time_master' | 'n_plus_one';
export type PauseReason = 'menu' | 'background' | 'focus' | 'orientation' | 'modal';
export type StockId = 'fubao_tech' | 'huabing_ai' | 'moyu_media';

export interface IRng {
 /** 返回 [0, 1) 均匀分布随机数 */
 next(): number;
}

export interface FeedbackEvent {
 id: number;
 sfx?: 'foot' | 'paper' | 'cup' | 'clean' | 'success' | 'failure' | 'coin' | 'switch';
 haptic?: 'light' | 'medium' | 'heavy';
 toast?: string;
}

/** 生产环境默认随机源；单元测试与蒙特卡洛模拟注入 SeededRng（见 MathUtil.ts） */
export const defaultRng: IRng = { next: () => Math.random() };