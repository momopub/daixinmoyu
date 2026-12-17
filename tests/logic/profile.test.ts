import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { SeededRng } from '../../assets/scripts/domain/MathUtil';
import {
 GameProfile, newRunProfile, newMetaProfile, parseSaveEnvelope, serializeEnvelope,
} from '../../assets/scripts/domain/GameProfile';
import type { LevelResult, RawLevelIncome } from '../../assets/scripts/domain/LevelContract';
import { STAGE_CONFIG, SHOP_ITEM_MAP, FINAL_ASSET_THRESHOLD } from '../../assets/scripts/domain/GameConfig';

const rng = () => new SeededRng(20261217);
const raw = (timed: number, event = 0, gear = 0): RawLevelIncome => ({ rawTimedIncome: timed, rawEventBonus: event, gearIncomeBonus: gear });

function mkResult(levelId: 'stall' | 'game_work' | 'coffee', durationSec: number, outcome: 'escaped' | 'busted', timed: number, flawless: boolean): LevelResult {
 return { levelId, outcome, durationSec, rawIncome: raw(timed), flawless, reasonText: '' };
}

/** 直接注资到指定阶段（测试脚手架，绕过游玩过程） */
function profileAtStage(stage: 1 | 2 | 3 | 4, cash = 0): GameProfile {
 const p = new GameProfile(rng());
 p.run.stage = stage;
 p.run.cash = cash;
 p.run.cumulativeEarned = stage >= 2 ? 30_000 : 0;
 return p;
}

test('双口径资产：永久项购买总资产 0 回撤；在途股票本金计入总资产', () => {
 const p = profileAtStage(1, 100);
 const before = p.totalAssets;
 assert.equal(p.buyItem('tissue'), true);            // ￥20
 assert.equal(p.run.cash, 80);
 assert.equal(p.totalAssets, before);                // 现金转固定资产，0 回撤
 assert.equal(p.buyItem('succulent'), true);          // ￥30
 assert.equal(p.totalAssets, before);
 // 股票锁仓
 const p2 = profileAtStage(2, 1000);
 const assetsBefore = p2.totalAssets;
 assert.equal(p2.placeStockBet('fubao_tech', 0.5), true);
 assert.equal(p2.run.cash, 500);
 assert.equal(p2.run.activeStockBet!.principal, 500);
 assert.equal(p2.totalAssets, assetsBefore);          // 下注后进度条不暴跌
});

test('阶段锁趟：ctx 锁定出发倍率，结算中累计破门槛也不改本趟收益，回工位后才晋级', () => {
 const p = new GameProfile(rng());
 const ctx = p.buildLevelContext('stall', 's1');
 assert.equal(ctx.stageMultiplier, 1);
 // 本趟 raw=250 → 阶段1 倍率 1x 入账 250，累计 250 >= 200 触发晋级
 const report = p.settleLevelResult(mkResult('stall', 30, 'escaped', 250, true), ctx);
 assert.equal(report.levelCash, 250);                // 若局内跳档会变成 1250
 assert.equal(report.newStage, 2);
 assert.equal(p.run.stage, 2);
 assert.ok(p.run.pendingSpotlights.includes('level_2'));
 assert.ok(p.run.pendingSpotlights.includes('stock'));
 // 下一趟 ctx 才是 5x
 assert.equal(p.buildLevelContext('stall', 's2').stageMultiplier, 5);
});

test('热点轮换：阶段 1 不触发；晋级阶段 2 自动指向 game_work；此后始终指向非上一趟的已解锁关', () => {
 const p = new GameProfile(rng());
 // 阶段 1 有效趟：不挂热点
 let ctx = p.buildLevelContext('stall', 'a');
 assert.equal(ctx.isHotspot, false);
 assert.equal(ctx.hotspotIncomeMultiplier, 1);
 let r = p.settleLevelResult(mkResult('stall', 20, 'escaped', 100, true), ctx);
 assert.equal(r.nextHotspot, null);
 // 破 200 晋级：热点自动指向新解锁 game_work
 ctx = p.buildLevelContext('stall', 'b');
 r = p.settleLevelResult(mkResult('stall', 20, 'escaped', 150, true), ctx);
 assert.equal(p.run.stage, 2);
 assert.equal(r.nextHotspot, 'game_work');
 // 热点关收益 1.5x、巡逻 0.85x
 const hotCtx = p.buildLevelContext('game_work', 'c');
 assert.equal(hotCtx.isHotspot, true);
 assert.equal(hotCtx.hotspotIncomeMultiplier, 1.5);
 assert.ok(Math.abs(hotCtx.patrolRateMultiplier - (1 + p.run.suspicion / 100 * 0.6) * 0.85) < 1e-9);
 // 玩 game_work 后热点必须换到别的关
 r = p.settleLevelResult(mkResult('game_work', 20, 'escaped', 10, true), hotCtx);
 assert.notEqual(r.nextHotspot, 'game_work');
 assert.ok(['stall', 'coffee'].includes(r.nextHotspot!));
 // 连续 20 趟有效摸鱼，热点永不等于刚玩过的关
 for (let i = 0; i < 20; i++) {
  const lvl = p.run.hotspotLevel ?? 'stall';
  const c = p.buildLevelContext(lvl, 'loop' + i);
  const rep = p.settleLevelResult(mkResult(lvl, 20, 'escaped', 1, true), c);
  assert.notEqual(rep.nextHotspot, lvl);
 }
});

test('<15s 提前撤离：收益 5 折、退本金、纸条作废、不推进回合不发分红不刷热点', () => {
 const p = profileAtStage(2, 1000);
 p.run.ownedItemIds = ['moyu_blog'];
 p.run.hotspotLevel = 'game_work';
 p.run.activeStockTip = { stockId: 'fubao_tech', headline: 'x', forTripIndex: 0 };
 p.placeStockBet('fubao_tech', 0.5);                 // 锁 500，现金 500
 const ctx = p.buildLevelContext('stall', 'e1');
 const r = p.settleLevelResult(mkResult('stall', 10, 'escaped', 10, false), ctx);
 assert.equal(r.levelCash, 25);                      // (10 × 5x) × 0.5
 assert.equal(r.validTrip, false);
 assert.equal(r.stockRefunded, true);
 assert.equal(p.run.activeStockBet, null);
 assert.equal(p.run.activeStockTip, null);           // 纸条作废
 assert.equal(p.run.cash, 1025);                     // 500 + 25 + 500 本金
 assert.equal(r.dividend, 0);
 assert.equal(p.run.scratchCardsAvailable, 0);
 assert.equal(p.run.validTrips, 0);
 assert.equal(p.run.hotspotLevel, 'game_work');      // 不刷新
 assert.equal(p.run.lastTripFlawless, false);
});

test('翻车统一 0.4x 不与 5 折叠乘；满 15s 翻车领 50% 分红；怀疑度按生活物件递减', () => {
 // <15s 翻车：0.4x 而非 0.4×0.5
 const p = profileAtStage(1, 0);
 const ctx = p.buildLevelContext('stall', 'f1');
 const r = p.settleLevelResult(mkResult('stall', 8, 'busted', 100, false), ctx);
 assert.equal(r.levelCash, 40);
 assert.equal(p.run.suspicion, 25);                  // 0 物件 +25
 assert.equal(r.validTrip, false);
 // 满 15s 翻车：0.4x + 50% 分红 + 推进回合
 const p2 = profileAtStage(2, 0);
 p2.run.ownedItemIds = ['moyu_blog'];
 const ctx2 = p2.buildLevelContext('stall', 'f2');
 const r2 = p2.settleLevelResult(mkResult('stall', 20, 'busted', 10, false), ctx2);
 assert.equal(r2.levelCash, 20);                     // 10 × 5 × 0.4
 assert.equal(r2.dividend, 150);                     // 300 × 50%
 assert.equal(r2.validTrip, true);
 assert.equal(p2.run.scratchCardsAvailable, 1);
 // 3 件生活物件满配：翻车 +10
 const p3 = profileAtStage(3, 0);
 p3.run.ownedItemIds = ['succulent', 'cat_food', 'parents_checkup'];
 const ctx3 = p3.buildLevelContext('stall', 'f3');
 p3.settleLevelResult(mkResult('stall', 20, 'busted', 1, false), ctx3);
 assert.equal(p3.run.suspicion, 10);
 // 30s+ 非翻车领 100% 分红
 const p4 = profileAtStage(2, 0);
 p4.run.ownedItemIds = ['moyu_blog'];
 const ctx4 = p4.buildLevelContext('stall', 'f4');
 const r4 = p4.settleLevelResult(mkResult('stall', 31, 'escaped', 1, true), ctx4);
 assert.equal(r4.dividend, 300);
});

test('丝滑撤离怀疑度 -3（下限 0）；有失误的普通撤离不降', () => {
 const p = profileAtStage(2, 0);
 p.run.suspicion = 2;
 const ctx = p.buildLevelContext('stall', 's1');
 p.settleLevelResult(mkResult('stall', 20, 'escaped', 1, true), ctx);
 assert.equal(p.run.suspicion, 0);                   // 2-3 夹到 0
 const ctx2 = p.buildLevelContext('stall', 's2');
 p.settleLevelResult(mkResult('stall', 20, 'escaped', 1, false), ctx2);
 assert.equal(p.run.suspicion, 0);                   // 非丝滑不降也不升
});

test('N+1：扣 70% 现金、首次慰问金、怀疑度清零、股票退本金防双杀、彩蛋结局解锁', () => {
 const p = profileAtStage(2, 1000);
 p.run.suspicion = 90;
 p.placeStockBet('huabing_ai', 1.0);                 // 全押 1000，现金 0
 const ctx = p.buildLevelContext('stall', 'n1');
 // 翻车 +25 → 115 夹到 100 触发 N+1；本趟收益 10×5×0.4=20
 const r = p.settleLevelResult(mkResult('stall', 20, 'busted', 10, false), ctx);
 assert.equal(r.nPlusOneTriggered, true);
 assert.equal(r.stockRefunded, true);                // 本金原路退回，不结算盈亏
 assert.equal(r.stockNet, 0);
 // 现金池 = 20(收益) + 1000(退本) = 1020 → 保留 30% = 306 → +500 慰问金 = 806
 assert.equal(r.consolation, 500);
 assert.equal(p.run.cash, 806);
 assert.equal(p.run.suspicion, 0);
 assert.equal(p.run.firstNPlusOneClaimed, true);
 assert.ok(p.meta.unlockedEndings.includes('n_plus_one'));
 // 第二次触发：无慰问金
 p.run.suspicion = 90;
 const ctx2 = p.buildLevelContext('stall', 'n2');
 const r2 = p.settleLevelResult(mkResult('stall', 20, 'busted', 10, false), ctx2);
 assert.equal(r2.nPlusOneTriggered, true);
 assert.equal(r2.consolation, 0);
});

test('终局优先于 N+1：同趟总资产破百万且怀疑度满 100，只触发终局不扣钱', () => {
 const p = profileAtStage(4, 999_500);
 p.run.suspicion = 90;
 const ctx = p.buildLevelContext('coffee', 'x1');
 // 收益 2×750×0.4=600 → 总资产 1,000,100 ≥ 100 万；翻车 +25 → 100
 const r = p.settleLevelResult(mkResult('coffee', 20, 'busted', 2, false), ctx);
 assert.equal(r.finalChoiceTriggered, true);
 assert.equal(p.run.pendingFinalChoice, true);
 assert.equal(r.nPlusOneTriggered, false);           // 终局优先
 assert.equal(p.run.cash, 1_000_100);                // 999500 + 600，未扣 70%
 assert.equal(p.run.suspicion, 100);                 // 未清零（N+1 被跳过）
});

test('刮卡压线终局：刮中头奖总资产破百万立即触发二选一；N+1 后复查终局不误触发', () => {
 // 构造确定性 RNG：第一次 next() 返回 0.999 → 头奖 ￥500
 const rigged = { next: () => 0.999 };
 const p = new GameProfile(rigged);
 p.run.stage = 4;
 p.run.cash = FINAL_ASSET_THRESHOLD - 500 + 20;      // 买卡后 +500 恰好压线
 p.run.scratchCardsAvailable = 1;
 const out = p.scratchCard()!;
 assert.equal(out.amount, 500);
 assert.equal(p.totalAssets, FINAL_ASSET_THRESHOLD);
 assert.equal(p.run.pendingFinalChoice, true);
 // N+1 慰问金入账后复查终局（管线第 5 步末尾 checkEndingTrigger）：
 // 阶段 1 慰问金 ￥80。现金 240 + 多肉 30、本趟收益 0、怀疑度 90+20=100 → N+1；
 // 扣 70% 后 72 + 慰问金 80 = 152，总资产 182 远低百万 → 复查不得误置 pending。
 const p2 = new GameProfile(rng());
 p2.run.stage = 1;
 p2.run.cash = 240;
 p2.run.ownedItemIds = ['succulent'];                // 翻车怀疑度 +20
 p2.run.suspicion = 90;
 const ctx = p2.buildLevelContext('stall', 'y');
 const r = p2.settleLevelResult(mkResult('stall', 20, 'busted', 0, false), ctx);
 assert.equal(r.nPlusOneTriggered, true);
 assert.equal(r.consolation, 80);                    // 阶段 1 慰问金
 assert.equal(p2.run.cash, 152);                     // 240×0.3 + 80
 assert.equal(p2.run.pendingFinalChoice, false);     // 复查未达标不误触发
});

test('存档迁移：v1/损坏 JSON/缺字段 → 重置 run 保留合法 meta；v2 完整往返', () => {
 // v2 往返
 const p = profileAtStage(2, 123.45);
 p.meta.unlockedEndings = ['n_plus_one'];
 p.meta.totalRuns = 3;
 const restored = new GameProfile(rng(), parseSaveEnvelope(p.serialize()));
 assert.equal(restored.run.cash, 123.45);
 assert.equal(restored.run.stage, 2);
 assert.deepEqual(restored.meta.unlockedEndings, ['n_plus_one']);
 assert.equal(restored.meta.totalRuns, 3);
 // v1 旧档：run 重置，meta 尽量保留
 const v1 = JSON.stringify({ version: 1, totalMoney: 999, meta: { unlockedEndings: ['time_master'], totalRuns: 2 } });
 const m1 = parseSaveEnvelope(v1);
 assert.equal(m1.run.cash, 0);
 assert.equal(m1.run.stage, 1);
 assert.deepEqual(m1.meta.unlockedEndings, ['time_master']);
 assert.equal(m1.meta.totalRuns, 2);
 // 损坏 JSON 不抛异常
 const bad = parseSaveEnvelope('{broken!!!');
 assert.equal(bad.run.cash, 0);
 assert.deepEqual(bad.meta, newMetaProfile());
 // v2 但缺关键字段
 const missing = JSON.stringify({ version: 2, run: { cash: 5 }, meta: { unlockedEndings: ['evil_boss', 'bogus'], totalRuns: -1 } });
 const m2 = parseSaveEnvelope(missing);
 assert.deepEqual(m2.run, newRunProfile());
 assert.deepEqual(m2.meta.unlockedEndings, ['evil_boss']);  // 非法结局 ID 过滤
 assert.equal(m2.meta.totalRuns, 0);                        // 非法局数重置
 // null 存档
 assert.deepEqual(parseSaveEnvelope(null).run, newRunProfile());
});

test('股市下注约束与刮卡限购；终局二选一与周目流转', () => {
 const p = profileAtStage(1, 1000);
 assert.equal(p.placeStockBet('fubao_tech', 0.5), false);   // 阶段 1 未解锁
 const p2 = profileAtStage(2, 1000);
 assert.equal(p2.placeStockBet('fubao_tech', 0.5), true);
 assert.equal(p2.placeStockBet('huabing_ai', 0.2), false);  // 每趟限 1 注
 // 刮卡：无库存不可刮
 assert.equal(p2.scratchCard(), null);
 p2.run.scratchCardsAvailable = 1;
 assert.ok(p2.scratchCard());
 assert.equal(p2.scratchCard(), null);                      // 刮完即止
 // 终局流转
 const p3 = profileAtStage(4, 1_200_000);
 p3.checkEndingTrigger();
 assert.equal(p3.resolveFinalChoice('resign'), 'time_master');
 assert.ok(p3.meta.unlockedEndings.includes('time_master'));
 assert.equal(p3.settleBossPatrol(4), 'evil_boss');
 assert.equal(p3.settleBossPatrol(3), 'gentle_breaker');
 p3.startNewRun();
 assert.equal(p3.run.cash, 0);
 assert.equal(p3.meta.totalRuns, 1);
 assert.equal(p3.meta.unlockedEndings.length, 3);           // meta 跨周目保留
});

test('契约 F 纸条：首购人脉立即补试；有效回合按触发率发放；<15s 作废不补发', () => {
 // 保安 100% 触发：首购立刻拿纸条
 const p = profileAtStage(3, 100_000);
 const tipBefore: unknown = p.run.activeStockTip;
 assert.equal(tipBefore, null);
 assert.equal(p.buyItem('guard_phone_fix'), true);
 const tip = p.run.activeStockTip as null | { stockId: string; headline: string; forTripIndex: number };
 assert.ok(tip);                                           // 100% 必得
 assert.equal(tip!.forTripIndex, p.run.validTrips);
 // 有效摸鱼后进入新回合重新发放
 const ctx = p.buildLevelContext('stall', 't1');
 p.settleLevelResult(mkResult('stall', 20, 'escaped', 1, true), ctx);
 const tip2 = p.run.activeStockTip as null | { forTripIndex: number };
 assert.ok(tip2);
 assert.equal(tip2!.forTripIndex, p.run.validTrips);
 // <15s 撤离：作废且不补发
 const ctx2 = p.buildLevelContext('stall', 't2');
 p.settleLevelResult(mkResult('stall', 5, 'escaped', 1, false), ctx2);
 assert.equal(p.run.activeStockTip, null);
 // 已下注时首购不补发
 const p2 = profileAtStage(3, 100_000);
 p2.placeStockBet('fubao_tech', 0.2);
 p2.buyItem('guard_phone_fix');
 assert.equal(p2.run.activeStockTip, null);
});

test('摸鱼传媒时序回归：本趟股市结算用上一趟 lastTripFlawless，而非本趟结果', () => {
 // 探针 RNG：记录 settleStockBet 消费随机数时的 run.lastTripFlawless 快照不可行（纯函数），
 // 改为直接断言可观测行为：构造上一趟丝滑=true、本趟翻车（flawless=false）的连续两趟，
 // 第二趟押摸鱼传媒，用固定 RNG 使 rollStockReturn 落在偏移区间才可能到达的 (0.15, 0.20] 段。
 // rollStockReturn(moyu_media, flawless=true)：r∈[0,1) → -0.10 + r*0.30；r=0.9 → +0.17（基础区间上限 0.15 达不到）
 class FixedRng { constructor(private v: number) {} next(): number { return this.v; } }
 const p = new GameProfile(new FixedRng(0.9));
 p.run.stage = 2;
 p.run.cumulativeEarned = 3000;
 p.run.cash = 1000;                                  // 下注本金来源
 // 第一趟：丝滑撤离 → lastTripFlawless = true
 const ctx1 = p.buildLevelContext('stall', 'm1');
 p.settleLevelResult(mkResult('stall', 20, 'escaped', 1, true), ctx1);
 assert.equal(p.run.lastTripFlawless, true);
 // 第二趟：押摸鱼传媒后翻车（本趟 flawless=false）；结算须仍用上一趟 true → 偏移区间
 p.placeStockBet('moyu_media', 0.5);
 const principal = p.run.activeStockBet!.principal;
 const ctx2 = p.buildLevelContext('stall', 'm2');
 const r2 = p.settleLevelResult(mkResult('stall', 20, 'busted', 1, false), ctx2);
 // FixedRng(0.9)：偏移区间 rate = -0.10 + 0.9*0.30 = +0.17；若误用本趟 false → 基础区间 -0.15+0.9*0.30=+0.12
 // 断言用区间判别而非精确金额（-0.10+0.9*0.30 存在 IEEE754 尾差，精确到分会漂移）
 assert.ok(r2.stockNet > principal * 0.15, '收益超出基础区间上限 +15%，证明用了上一趟丝滑偏移');
 assert.ok(r2.stockNet <= principal * 0.20 + 0.01, '收益在偏移区间上限 +20% 内');
 // 翻车后 lastTripFlawless 必须为 false（防御校验）
 assert.equal(p.run.lastTripFlawless, false);
 // 反向：上一趟 false、本趟丝滑 → 结算须用 false 走基础区间（误用本趟会进偏移区间）
 const p2 = new GameProfile(new FixedRng(0.9));
 p2.run.stage = 2;
 p2.run.cumulativeEarned = 3000;
 p2.run.cash = 1000;
 p2.run.lastTripFlawless = false;
 p2.placeStockBet('moyu_media', 0.5);
 const pr2 = p2.run.activeStockBet!.principal;
 const c = p2.buildLevelContext('stall', 'm3');
 const r3 = p2.settleLevelResult(mkResult('stall', 20, 'escaped', 1, true), c);
 // 基础区间 rate = -0.15 + 0.9*0.30 = +0.12（误用本趟丝滑会进偏移区间得 +0.17）
 assert.ok(r3.stockNet < pr2 * 0.15, '收益在基础区间内，证明未误用本趟 flawless');
 assert.ok(r3.stockNet > pr2 * 0.10, '收益接近基础区间上沿 +12%');
 assert.equal(p2.run.lastTripFlawless, true);        // 本趟丝滑正确记入下一趟历史
});

test('阶段配置与商店表完整性：4 阶段倍率 1/5/35/750，14 永久项 + 阶段咖啡价', () => {
 assert.deepEqual([1, 2, 3, 4].map(s => STAGE_CONFIG[s as 1 | 2 | 3 | 4].multiplier), [1, 5, 35, 750]);
 assert.deepEqual([1, 2, 3, 4].map(s => STAGE_CONFIG[s as 1 | 2 | 3 | 4].coffeePrice), [50, 300, 2000, 15000]);
 assert.deepEqual([1, 2, 3, 4].map(s => STAGE_CONFIG[s as 1 | 2 | 3 | 4].nPlusOneConsolation), [80, 500, 4000, 30000]);
 assert.equal(SHOP_ITEM_MAP.size, 14);
 assert.equal(SHOP_ITEM_MAP.get('dark_share')!.dividendPerTrip, 42_000);
 assert.equal(SHOP_ITEM_MAP.get('privacy_headset')!.incomeBonus, 0.2);
});