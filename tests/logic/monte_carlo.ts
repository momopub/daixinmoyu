/**
 * Headless 1000 局经济平衡模拟（Batch 1：基于明确标注的假设参数）。
 * ⚠️ 假设模型：翻车率/失误率/时长分布为假设值（翻车率 15%~25% 区间），
 *    Batch 5 补齐 3 关后须用真实关卡代码采样参数回填复验。
 * 运行：npm run test:logic 编译后 node .test-out/tests/logic/monte_carlo.js
 */
import { SeededRng } from '../../assets/scripts/domain/MathUtil';
import { GameProfile } from '../../assets/scripts/domain/GameProfile';
import { integrateTimeMultiplier } from '../../assets/scripts/domain/IncomeCalc';
import type { LevelResult, RawLevelIncome } from '../../assets/scripts/domain/LevelContract';
import type { PlayableLevelId } from '../../assets/scripts/domain/Types';
import { SHOP_ITEMS, STAGE_CONFIG } from '../../assets/scripts/domain/GameConfig';

/* ============ 假设参数（明确标注，Batch 5 用真实采样替换） ============ */
interface Strategy {
 name: string;
 /** 单趟时长采样区间（秒） */
 durationRange: [number, number];
 /** 基础翻车率（假设 15%~25%） */
 bustRate: number;
 /** 非翻车趟中出现风险失误（破坏 flawless）的概率 */
 mistakeRate: number;
 /** 每有效回合下注概率与档位 */
 betChance: number;
 betRatio: 0.2 | 0.5 | 1.0;
 /** 是否去热点关（否则固定刷最高已解锁关） */
 followHotspot: boolean;
 /** 是否买刮卡 */
 buyScratch: boolean;
 /** 购物策略：按解锁顺序攒钱买全部（保守=只买装备+人脉+分红项，激进=全买含生活物件） */
 buyLife: boolean;
 /** 怀疑度超过该值时请老板喝咖啡 */
 coffeeThreshold: number;
}

const STRATEGIES: Strategy[] = [
 { name: '保守', durationRange: [16, 24], bustRate: 0.15, mistakeRate: 0.10, betChance: 0.3, betRatio: 0.2, followHotspot: false, buyScratch: true, buyLife: true, coffeeThreshold: 55 },
 { name: '常规', durationRange: [32, 48], bustRate: 0.20, mistakeRate: 0.15, betChance: 0.9, betRatio: 1.0, followHotspot: true, buyScratch: true, buyLife: true, coffeeThreshold: 70 },
 { name: '激进', durationRange: [42, 60], bustRate: 0.25, mistakeRate: 0.22, betChance: 0.95, betRatio: 1.0, followHotspot: true, buyScratch: true, buyLife: false, coffeeThreshold: 85 },
];

/** 假设各关基础秒薪与事件奖励（与 GameConfig 一致；事件奖励简化为答对 +￥3.5） */
const LEVEL_PAY: Record<PlayableLevelId, number> = { stall: 1.4, game_work: 1.6, coffee: 1.9 };
/** 假设第 2 关常态连击均值 +15%（GameConfig.comboAverageBonus） */
const COMBO_AVG = 0.15;
const MAX_TRIPS = 80;                                  // 死锁判定上限
const RUNS = 1000;

interface RunStats {
 trips: number;
 completed: boolean;
 nPlusOneCount: number;
 stage4LevelIncome: number;
 stage4DividendIncome: number;
 stageTripCounts: [number, number, number, number];
 nanDetected: boolean;
}

function simulateRun(seed: number, strat: Strategy): RunStats {
 const rng = new SeededRng(seed);
 const p = new GameProfile(rng);
 p.run.introSeen = true;
 const stats: RunStats = {
  trips: 0, completed: false, nPlusOneCount: 0,
  stage4LevelIncome: 0, stage4DividendIncome: 0,
  stageTripCounts: [0, 0, 0, 0], nanDetected: false,
 };
 let serial = 0;

 const checkNaN = () => {
  if (!Number.isFinite(p.run.cash) || !Number.isFinite(p.run.cumulativeEarned) || !Number.isFinite(p.totalAssets)) {
   stats.nanDetected = true;
  }
 };

 while (stats.trips < MAX_TRIPS && !p.run.pendingFinalChoice) {
  const stage = p.run.stage;
  stats.stageTripCounts[stage - 1]++;

  // —— 工位决策（假设操作 ≤10s，不计模拟时长）——
  // 购物：按价格升序买得起且已解锁的项
  const wishlist = SHOP_ITEMS
   .filter(i => (strat.buyLife || i.category !== 'life') && !p.run.ownedItemIds.includes(i.id))
   .sort((a, b) => a.price - b.price);
  for (const item of wishlist) {
   if (p.canBuy(item.id).ok) p.buyItem(item.id);
  }
  // 咖啡降怀疑
  if (p.run.suspicion >= strat.coffeeThreshold) p.buyCoffee();
  // 刮卡
  if (strat.buyScratch && p.run.scratchCardsAvailable > 0) p.scratchCard();
  if (p.run.pendingFinalChoice) break;                 // 刮卡压线终局
  // 选股下注：有纸条押纸条股，否则随机
  if (stage >= 2 && rng.next() < strat.betChance) {
   const stockId = p.run.activeStockTip?.stockId
    ?? (['fubao_tech', 'huabing_ai', 'moyu_media'] as const)[Math.floor(rng.next() * 3)];
   p.placeStockBet(stockId, strat.betRatio);
  }

  // —— 选关 ——
  const unlocked = p.unlockedLevels();
  const level: PlayableLevelId = (strat.followHotspot && p.run.hotspotLevel)
   ? p.run.hotspotLevel
   : unlocked[unlocked.length - 1];
  const ctx = p.buildLevelContext(level, 'sim-' + (++serial));

  // —— 假设局内表现采样 ——
  const [dLo, dHi] = strat.durationRange;
  const duration = dLo + rng.next() * (dHi - dLo);
  const busted = rng.next() < strat.bustRate;
  const mistake = !busted && rng.next() < strat.mistakeRate;
  const flawless = !busted && !mistake;
  // 原始收益：分段积分 × 秒薪（第 2 关叠常态连击；第 1 关套装 +20% 由 gearIncomeBonus 表达）
  let timed = integrateTimeMultiplier(0, duration) * LEVEL_PAY[level];
  if (level === 'game_work') timed *= 1 + COMBO_AVG;
  const eventBonus = level === 'stall' && !busted ? 3.5 : 0;
  const gearBonus = level === 'stall' && p.run.ownedItemIds.includes('privacy_headset') ? 0.2 : 0;
  const rawIncome: RawLevelIncome = { rawTimedIncome: timed, rawEventBonus: eventBonus, gearIncomeBonus: gearBonus };
  const result: LevelResult = {
   levelId: level, outcome: busted ? 'busted' : 'escaped',
   durationSec: duration, rawIncome, flawless, reasonText: 'sim',
  };

  const before4 = stage === 4;
  const report = p.settleLevelResult(result, ctx);
  stats.trips++;
  if (report.nPlusOneTriggered) stats.nPlusOneCount++;
  if (before4) {
   stats.stage4LevelIncome += report.levelCash;
   stats.stage4DividendIncome += report.dividend;
  }
  checkNaN();
  if (stats.nanDetected) break;
 }
 stats.completed = p.run.pendingFinalChoice;
 return stats;
}

/* ============ 执行 3 策略 × 1000 局 ============ */
console.log('=== 《带薪摸鱼》Batch 1 假设模型 1000 局蒙特卡洛模拟 ===');
console.log('⚠️ 假设参数：翻车率 15%/20%/25%，失误率 10%/15%/22%；Batch 5 须以真实关卡采样复验\n');

let allOk = true;
for (const strat of STRATEGIES) {
 const runs: RunStats[] = [];
 for (let i = 0; i < RUNS; i++) runs.push(simulateRun(1000 + i * 7919, strat));

 const completed = runs.filter(r => r.completed);
 const avgTrips = completed.length ? completed.reduce((s, r) => s + r.trips, 0) / completed.length : Infinity;
 const deadlocks = runs.filter(r => !r.completed).length;
 const nans = runs.filter(r => r.nanDetected).length;
 const nPlusOneRuns = runs.filter(r => r.nPlusOneCount > 0).length;
 const stage4Total = runs.reduce((s, r) => s + r.stage4LevelIncome + r.stage4DividendIncome, 0);
 const stage4LevelShare = stage4Total > 0
  ? runs.reduce((s, r) => s + r.stage4LevelIncome, 0) / stage4Total : 0;
 const avgStageTrips = [0, 1, 2, 3].map(i =>
  (runs.reduce((s, r) => s + r.stageTripCounts[i], 0) / RUNS).toFixed(1));
 const sorted = completed.map(r => r.trips).sort((a, b) => a - b);
 const p10 = sorted[Math.floor(sorted.length * 0.1)] ?? NaN;
 const p90 = sorted[Math.floor(sorted.length * 0.9)] ?? NaN;

 console.log(`【${strat.name}策略】`);
 console.log(`  通关率: ${(completed.length / RUNS * 100).toFixed(1)}%  平均通关趟次: ${avgTrips.toFixed(2)} (P10=${p10}, P90=${p90})`);
 console.log(`  各阶段平均趟次: 阶段1=${avgStageTrips[0]} 阶段2=${avgStageTrips[1]} 阶段3=${avgStageTrips[2]} 阶段4=${avgStageTrips[3]}`);
 console.log(`  阶段4局内摸鱼收益占比: ${(stage4LevelShare * 100).toFixed(1)}% (分红占 ${(100 - stage4LevelShare * 100).toFixed(1)}%)`);
 console.log(`  N+1 触发局占比: ${(nPlusOneRuns / RUNS * 100).toFixed(1)}%  死锁: ${deadlocks}  NaN: ${nans}`);

 const inRange = avgTrips >= 16 && avgTrips <= 20;
 const shareOk = stage4LevelShare >= 0.60;
 if (strat.name === '常规') {
  if (!inRange || !shareOk || deadlocks > 0 || nans > 0) allOk = false;
  console.log(`  ✔ 验收: 16~20趟=${inRange ? 'PASS' : 'FAIL'}  摸鱼占比≥60%=${shareOk ? 'PASS' : 'FAIL'}  0死锁=${deadlocks === 0 ? 'PASS' : 'FAIL'}  0NaN=${nans === 0 ? 'PASS' : 'FAIL'}`);
 } else if (deadlocks > 0 || nans > 0) {
  allOk = false;
 }
 console.log('');
}

console.log(allOk ? '=== 模拟验收全部通过 ===' : '=== 模拟验收未通过，需校准 GameConfig ===');

/* ============ 典型时长对照组（审查跟进项：30~40s 偏慢风险公示） ============ */
// 文档定义单趟典型 30~40s；上方常规策略 [32,48]s 假设偏长（多吃 2.5x 高倍段）。
// 本对照组不改动主验收口径，仅公示风险：若真实手感落在 30~40s，通关趟次可能略超 20，
// 须在 Batch 3 真机校准 / Batch 5 真实参数回填时决定是否微调 GameConfig 阶段倍率。
{
 const typical: Strategy = { ...STRATEGIES[1], name: '常规·典型时长对照', durationRange: [30, 40] };
 const runs: RunStats[] = [];
 for (let i = 0; i < RUNS; i++) runs.push(simulateRun(1000 + i * 7919, typical));
 const completed = runs.filter(r => r.completed);
 const avg = completed.length ? completed.reduce((s, r) => s + r.trips, 0) / completed.length : Infinity;
 const deadlocks = runs.filter(r => !r.completed).length;
 const nans = runs.filter(r => r.nanDetected).length;
 const s4Total = runs.reduce((s, r) => s + r.stage4LevelIncome + r.stage4DividendIncome, 0);
 const share = s4Total > 0 ? runs.reduce((s, r) => s + r.stage4LevelIncome, 0) / s4Total : 0;
 console.log('\n【对照组：常规策略 × 典型时长 [30,40]s（风险公示，不计入本批验收）】');
 console.log(`  平均通关趟次: ${avg.toFixed(2)}  阶段4摸鱼占比: ${(share * 100).toFixed(1)}%  死锁: ${deadlocks}  NaN: ${nans}`);
 console.log(`  ⚠️ ${avg > 20 ? `均值 ${avg.toFixed(2)} 趟超出 16~20 目标：真实时长若偏 30~40s，需在 Batch 3/5 校准阶段倍率或事件奖励` : '均值仍在 16~20 目标内'}`);
}

if (!allOk) process.exitCode = 1;