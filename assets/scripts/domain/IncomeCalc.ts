/**
 * 契约 B（折算侧）：唯一关卡收益折算纯函数。
 * 关卡 HUD 实时跳钱预览与 GameProfile.settleLevelResult 最终结算必须调用同一个函数，
 * 杜绝口径漂移。纯 TypeScript，零引擎依赖。
 *
 * 公式（GAME_DESIGN V2.1 第三章）：
 *   单趟摸鱼收益 = (原始分段积分收益 + 事件奖励) × 阶段倍率 × (1 + 装备加成) × 热点倍率
 * 折扣规则（互斥，不叠乘）：
 *   - 翻车（busted）：统一 0.4x；
 *   - 未满 15 秒提前撤离（escaped && durationSec < 15）：0.5x；
 *   - 其余：1.0x。
 */
import type { LevelStartContext, RawLevelIncome } from './LevelContract';
import { roundMoney } from './MathUtil';

/** 有效摸鱼趟次门槛（秒）：满 15 秒才推进回合结算 */
export const VALID_TRIP_SECONDS = 15;
/** 翻车保底折扣（统一 0.4x，不与提前撤离 0.5x 叠乘） */
export const BUSTED_INCOME_FACTOR = 0.4;
/** 未满 15 秒提前撤离折扣 */
export const EARLY_LEAVE_INCOME_FACTOR = 0.5;

/** 本趟结局折扣：翻车 0.4x；<15s 撤离 0.5x；否则 1.0x（互斥） */
export function outcomeDiscount(outcome: 'escaped' | 'busted' | 'completed', durationSec: number): number {
 if (outcome === 'busted') return BUSTED_INCOME_FACTOR;
 if (outcome === 'escaped' && durationSec < VALID_TRIP_SECONDS) return EARLY_LEAVE_INCOME_FACTOR;
 return 1;
}

/** 是否构成有效摸鱼趟次（>=15s，含翻车） */
export function isValidTrip(durationSec: number): boolean {
 return durationSec >= VALID_TRIP_SECONDS;
}

/**
 * 唯一收益折算入口：rawIncome × 阶段倍率（锁趟）× (1 + 装备加成) × 热点倍率 × 结局折扣。
 * 返回保留 2 位小数的最终本趟现金。
 */
export function calcLevelIncome(
 rawIncome: RawLevelIncome,
 ctx: Pick<LevelStartContext, 'stageMultiplier' | 'hotspotIncomeMultiplier'>,
 outcome: 'escaped' | 'busted' | 'completed',
 durationSec: number,
): number {
 const base = rawIncome.rawTimedIncome + rawIncome.rawEventBonus;
 const gross = base * ctx.stageMultiplier * (1 + rawIncome.gearIncomeBonus) * ctx.hotspotIncomeMultiplier;
 return roundMoney(gross * outcomeDiscount(outcome, durationSec));
}

/**
 * 时间倍率分段积分工具：0~15s 1.0x / 15~30s 1.6x / 30s+ 2.5x。
 * 供各关按段基础秒薪累加原始收益（如 30 秒 = 39 等效秒、40 秒 = 64 等效秒）。
 * 分段边界常量在此单点定义；Batch 1 的 GameConfig 若重申数值须与此保持一致。
 */
export function integrateTimeMultiplier(fromSec: number, toSec: number): number {
 if (!(toSec > fromSec) || fromSec < 0) return 0;
 const seg = (lo: number, hi: number, rate: number) =>
  Math.max(0, Math.min(toSec, hi) - Math.max(fromSec, lo)) * rate;
 return seg(0, 15, 1.0) + seg(15, 30, 1.6) + seg(30, Infinity, 2.5);
}