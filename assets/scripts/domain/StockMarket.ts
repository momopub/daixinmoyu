/**
 * 迷你股市 + 内幕纸条 + 好运刮卡纯逻辑（Batch 1）。
 * 全程注入 IRng，禁用裸 Math.random()；金额一律 roundMoney 收口。
 * 纯 TypeScript，零引擎依赖。
 */
import type { IRng, StockId } from './Types';
import { roundMoney } from './MathUtil';
import {
 SCRATCH_CARD_PRICE, SCRATCH_PRIZES,
 STOCK_MAP, TIP_ACCURACY, TIP_HEADLINES,
 TIP_RATE_GUARD, TIP_RATE_RECEPTIONIST,
} from './GameConfig';
import type { StockTip } from './GameProfile';

/* ============ 好运刮卡 ============ */

/** 按公示概率表抽取奖项（返回奖池索引；概率和=1，浮点兜底落最后一档） */
export function drawScratchPrize(rng: IRng): number {
 const r = rng.next();
 let acc = 0;
 for (let i = 0; i < SCRATCH_PRIZES.length; i++) {
  acc += SCRATCH_PRIZES[i].probability;
  if (r < acc) return i;
 }
 return SCRATCH_PRIZES.length - 1;
}

export interface ScratchOutcome {
 prizeIndex: number;
 label: string;
 /** 奖金（未扣票价） */
 amount: number;
 /** 净盈利 = 奖金 - ￥20 票价（可为负） */
 net: number;
}

/** 刮一张卡：票价已由调用方扣除或在此一并核算，本函数只负责开奖与净额 */
export function scratchOneCard(rng: IRng): ScratchOutcome {
 const idx = drawScratchPrize(rng);
 const p = SCRATCH_PRIZES[idx];
 return { prizeIndex: idx, label: p.label, amount: p.amount, net: roundMoney(p.amount - SCRATCH_CARD_PRICE) };
}

/** 奖池数学期望（供测试校验 ≈ 1.12x 票价） */
export function scratchExpectedValue(): number {
 return SCRATCH_PRIZES.reduce((s, p) => s + p.amount * p.probability, 0);
}

/* ============ 带薪炒股 ============ */

/**
 * 结算一只股票本趟涨跌率（均匀分布）。
 * - 无纸条：基础 0 EV 区间；摸鱼传媒若上一趟丝滑撤离偏移为 [-10%, +20%]；
 * - 有纸条且押中纸条股：75% 从正收益半区抽取、25% 落负半区（其余股票仍走基础区间）。
 */
export function rollStockReturn(
 stockId: StockId,
 opts: { lastTripFlawless: boolean; tip: StockTip | null },
 rng: IRng,
): number {
 const def = STOCK_MAP.get(stockId)!;
 const range = (stockId === 'moyu_media' && opts.lastTripFlawless && def.flawlessRange)
  ? def.flawlessRange
  : def.range;
 const [lo, hi] = range;
 if (opts.tip && opts.tip.stockId === stockId) {
  const accurate = rng.next() < TIP_ACCURACY;
  if (accurate && hi > 0) return rng.next() * hi;          // (0, hi) 正收益半区
  if (!accurate && lo < 0) return lo + rng.next() * -lo;   // (lo, 0) 负半区
 }
 return lo + rng.next() * (hi - lo);
}

export interface StockSettlement {
 /** 涨跌率（如 0.12 = +12%） */
 returnRate: number;
 /** 返还现金 = 本金 + 盈亏（永不归零：最大跌幅封顶区间下限） */
 payout: number;
 /** 净盈亏（可为负） */
 net: number;
}

/** 结算下注：返还本金与盈亏至现金池（本金在下单时已扣除并锁仓） */
export function settleStockBet(
 stockId: StockId, principal: number,
 opts: { lastTripFlawless: boolean; tip: StockTip | null },
 rng: IRng,
): StockSettlement {
 const rate = rollStockReturn(stockId, opts, rng);
 const payout = roundMoney(principal * (1 + rate));
 return { returnRate: rate, payout, net: roundMoney(payout - principal) };
}

/* ============ 内幕纸条（契约 F：按有效回合发放） ============ */

/** 按已购人脉取触发率：保安 100% > 前台 50% > 未购 0 */
export function tipTriggerRate(ownedItemIds: ReadonlySet<string>): number {
 if (ownedItemIds.has('guard_phone_fix')) return TIP_RATE_GUARD;
 if (ownedItemIds.has('receptionist_milktea')) return TIP_RATE_RECEPTIONIST;
 return 0;
}

/**
 * 尝试为指定有效回合生成 1 张看涨纸条；未触发或未购人脉返回 null。
 * 调用方负责契约 F 时机：有效回合开始时发放；首购人脉且无纸条无下注时立刻补试一次。
 */
export function tryGenerateStockTip(
 forTripIndex: number, ownedItemIds: ReadonlySet<string>, rng: IRng,
): StockTip | null {
 const rate = tipTriggerRate(ownedItemIds);
 if (rate <= 0 || rng.next() >= rate) return null;
 const ids = [...STOCK_MAP.keys()];
 const stockId = ids[Math.floor(rng.next() * ids.length)];
 return { stockId, headline: TIP_HEADLINES[stockId], forTripIndex };
}