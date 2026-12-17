import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { SeededRng } from '../../assets/scripts/domain/MathUtil';
import {
 rollStockReturn, settleStockBet, scratchOneCard, scratchExpectedValue,
 tryGenerateStockTip, tipTriggerRate,
} from '../../assets/scripts/domain/StockMarket';
import { SCRATCH_PRIZES, SCRATCH_CARD_PRICE, STOCKS, TIP_ACCURACY } from '../../assets/scripts/domain/GameConfig';
import type { StockId } from '../../assets/scripts/domain/Types';

const N = 200_000;

test('股市 0 EV：3 只股票基础区间均匀分布，20 万次采样均值≈0 且永不越界/归零', () => {
 const rng = new SeededRng(7);
 for (const def of STOCKS) {
  let sum = 0;
  for (let i = 0; i < N; i++) {
   const r = rollStockReturn(def.id, { lastTripFlawless: false, tip: null }, rng);
   assert.ok(r >= def.range[0] && r <= def.range[1], `${def.id} 越界: ${r}`);
   assert.ok(r > -1, '永不归零');
   sum += r;
  }
  const mean = sum / N;
  assert.ok(Math.abs(mean) < 0.003, `${def.id} 基础 EV 偏离 0: ${mean}`);
 }
});

test('摸鱼传媒丝滑撤离偏移：区间 [-10%, +20%]，EV≈+5%；其余股票不受影响', () => {
 const rng = new SeededRng(11);
 let sum = 0;
 for (let i = 0; i < N; i++) {
  const r = rollStockReturn('moyu_media', { lastTripFlawless: true, tip: null }, rng);
  assert.ok(r >= -0.10 && r <= 0.20);
  sum += r;
 }
 assert.ok(Math.abs(sum / N - 0.05) < 0.003, `偏移 EV 偏离 +5%: ${sum / N}`);
 // 福报科技不受丝滑影响
 const r2 = new SeededRng(11);
 let sum2 = 0;
 for (let i = 0; i < N; i++) sum2 += rollStockReturn('fubao_tech', { lastTripFlawless: true, tip: null }, r2);
 assert.ok(Math.abs(sum2 / N) < 0.003);
});

test('内幕纸条 75% 命中：押中纸条股 75% 正收益；未押纸条股仍走基础区间', () => {
 const rng = new SeededRng(13);
 const tip = { stockId: 'huabing_ai' as StockId, headline: 'x', forTripIndex: 1 };
 let positive = 0;
 for (let i = 0; i < N; i++) {
  const r = rollStockReturn('huabing_ai', { lastTripFlawless: false, tip }, rng);
  if (r > 0) positive++;
 }
 const hit = positive / N;
 assert.ok(Math.abs(hit - TIP_ACCURACY) < 0.01, `命中率偏离 75%: ${hit}`);
 // 纸条只作用于对应股票
 let otherPositive = 0;
 for (let i = 0; i < N; i++) {
  const r = rollStockReturn('fubao_tech', { lastTripFlawless: false, tip }, rng);
  if (r > 0) otherPositive++;
 }
 assert.ok(Math.abs(otherPositive / N - 0.5) < 0.01);
});

test('纸条触发率：无人脉 0 / 前台 50% / 保安 100%（保安覆盖前台）', () => {
 assert.equal(tipTriggerRate(new Set()), 0);
 assert.equal(tipTriggerRate(new Set(['receptionist_milktea'])), 0.5);
 assert.equal(tipTriggerRate(new Set(['guard_phone_fix'])), 1.0);
 assert.equal(tipTriggerRate(new Set(['receptionist_milktea', 'guard_phone_fix'])), 1.0);
 const rng = new SeededRng(17);
 let got = 0;
 for (let i = 0; i < N; i++) {
  if (tryGenerateStockTip(i, new Set(['receptionist_milktea']), rng)) got++;
 }
 assert.ok(Math.abs(got / N - 0.5) < 0.01, `前台触发率偏离 50%: ${got / N}`);
 // 保安必得且股票均匀覆盖 3 只
 const seen = new Set<string>();
 for (let i = 0; i < 300; i++) {
  const t = tryGenerateStockTip(i, new Set(['guard_phone_fix']), rng);
  assert.ok(t);
  assert.equal(t!.forTripIndex, i);
  seen.add(t!.stockId);
 }
 assert.equal(seen.size, 3);
 // 未购人脉永不发放
 assert.equal(tryGenerateStockTip(0, new Set(), rng), null);
});

test('股市结算金额：本金返还 + 盈亏，roundMoney 两位小数，最大跌幅封顶', () => {
 // 确定性 RNG：rollStockReturn 无纸条时 1 次 next → r=0 对应区间下限
 const worst = { next: () => 0 };
 const s = settleStockBet('huabing_ai', 1000, { lastTripFlawless: false, tip: null }, worst);
 assert.equal(s.returnRate, -0.30);
 assert.equal(s.payout, 700);                       // 妖股最大跌 30%，永不归零
 assert.equal(s.net, -300);
 const best = { next: () => 0.999999 };
 const s2 = settleStockBet('fubao_tech', 333.33, { lastTripFlawless: false, tip: null }, best);
 assert.ok(s2.payout <= 366.67 && s2.payout >= 366.6);
 assert.equal(Math.round(s2.payout * 100) / 100, s2.payout);
});

test('刮卡 EV≈1.12x 票价（￥22.50）：概率表和=1，20 万次采样均值与净期望校验', () => {
 const probSum = SCRATCH_PRIZES.reduce((s, p) => s + p.probability, 0);
 assert.ok(Math.abs(probSum - 1) < 1e-9);
 assert.equal(scratchExpectedValue(), 22.5);
 assert.equal(SCRATCH_CARD_PRICE, 20);
 const rng = new SeededRng(23);
 let totalAmount = 0, totalNet = 0;
 const counts = new Array(SCRATCH_PRIZES.length).fill(0);
 for (let i = 0; i < N; i++) {
  const out = scratchOneCard(rng);
  counts[out.prizeIndex]++;
  totalAmount += out.amount;
  totalNet += out.net;
  assert.equal(out.net, out.amount - 20);
 }
 assert.ok(Math.abs(totalAmount / N - 22.5) < 0.35, `刮卡 EV 偏离: ${totalAmount / N}`);
 assert.ok(Math.abs(totalNet / N - 2.5) < 0.35);
 // 各档频率与公示概率一致（±1%）
 SCRATCH_PRIZES.forEach((p, i) => {
  assert.ok(Math.abs(counts[i] / N - p.probability) < 0.01, `${p.label} 频率偏离: ${counts[i] / N}`);
 });
});