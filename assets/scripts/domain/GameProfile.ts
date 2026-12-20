/**
 * 契约 D：双层存档（RunProfileData 单局 + MetaProfileData 跨周目）+ 唯一结算引擎。
 * 严格实现开发规范第三章 8 步结算管线；仅承接 PlayableLevelId，boss_patrol 不走此管线。
 * 全程注入 IRng；金额一律 roundMoney；纯 TypeScript，零引擎依赖。
 */
import type { EndingId, IRng, PlayableLevelId, StageId, StockId } from './Types';
import { clamp, roundMoney } from './MathUtil';
import {
 calcLevelIncome, isValidTrip,
 DIVIDEND_HALF_MAX_SECONDS, DIVIDEND_HALF_RATIO, DIVIDEND_FULL_RATIO,
 FINAL_ASSET_THRESHOLD, HOTSPOT_INCOME_MULTIPLIER, LEVEL_UNLOCKS,
 N_PLUS_ONE_CASH_KEEP_RATIO, SAVE_VERSION, SCRATCH_CARD_PRICE,
 SHOP_ITEMS, SHOP_ITEM_MAP, STAGE_CONFIG, STOCK_BET_RATIOS,
 BOSS_PATROL_PARAMS,
 SUSPICION_BUST_BASE, SUSPICION_BUST_MIN, SUSPICION_FLAWLESS_RELIEF,
 SUSPICION_LIFE_ITEM_RELIEF, SUSPICION_MAX, COFFEE_SUSPICION_RELIEF,
 patrolRateMultiplier,
} from './GameConfig';
import type { LevelResult, LevelStartContext } from './LevelContract';
import { scratchOneCard, settleStockBet, tryGenerateStockTip } from './StockMarket';

/* ============ 契约 D 字段（冻结，禁止另发明字段名） ============ */

export interface ActiveStockBet {
 stockId: StockId;
 /** 买定离手时锁定的本金（计入总资产，直至结算或退回） */
 principal: number;
 /** 下注比例档位 0.2 | 0.5 | 1.0 */
 ratio: 0.2 | 0.5 | 1.0;
}

export interface StockTip {
 stockId: StockId;
 /** 看涨利好提示文案 */
 headline: string;
 /** 对应哪一有效回合生成（防重复领取） */
 forTripIndex: number;
}

export interface RunProfileData {
 introSeen: boolean;
 cash: number;
 cumulativeEarned: number;
 stage: StageId;
 suspicion: number;
 validTrips: number;
 ownedItemIds: string[];
 hotspotLevel: PlayableLevelId | null;
 activeStockBet: ActiveStockBet | null;
 activeStockTip: StockTip | null;
 lastTripFlawless: boolean;
 scratchCardsAvailable: number;
 firstNPlusOneClaimed: boolean;
 pendingSpotlights: string[];
 levelPlayCounts: Record<PlayableLevelId, number>;
 stockNetProfit: number;
 pendingFinalChoice: boolean;
}

export interface MetaProfileData {
 unlockedEndings: EndingId[];
 totalRuns: number;
}

export interface SaveEnvelopeV2 {
 version: 2;
 run: RunProfileData;
 meta: MetaProfileData;
}

/* ============ 序列化与迁移 ============ */

export function newRunProfile(): RunProfileData {
 return {
  introSeen: false, cash: 0, cumulativeEarned: 0, stage: 1, suspicion: 0,
  validTrips: 0, ownedItemIds: [], hotspotLevel: null,
  activeStockBet: null, activeStockTip: null, lastTripFlawless: false,
  scratchCardsAvailable: 0, firstNPlusOneClaimed: false, pendingSpotlights: [],
  levelPlayCounts: { stall: 0, game_work: 0, coffee: 0 },
  stockNetProfit: 0, pendingFinalChoice: false,
 };
}

export function newMetaProfile(): MetaProfileData {
 return { unlockedEndings: [], totalRuns: 0 };
}

const PLAYABLE_IDS: readonly PlayableLevelId[] = ['stall', 'game_work', 'coffee'];
const ENDING_IDS: readonly EndingId[] = ['evil_boss', 'gentle_breaker', 'time_master', 'n_plus_one'];

function isValidRun(r: unknown): r is RunProfileData {
 if (!r || typeof r !== 'object') return false;
 const o = r as Record<string, unknown>;
 return typeof o.introSeen === 'boolean'
  && typeof o.cash === 'number' && Number.isFinite(o.cash)
  && typeof o.cumulativeEarned === 'number' && Number.isFinite(o.cumulativeEarned)
  && typeof o.stage === 'number' && [1, 2, 3, 4].includes(o.stage)
  && typeof o.suspicion === 'number' && Number.isFinite(o.suspicion)
  && typeof o.validTrips === 'number'
  && Array.isArray(o.ownedItemIds)
  && typeof o.scratchCardsAvailable === 'number'
  && typeof o.firstNPlusOneClaimed === 'boolean'
  && typeof o.lastTripFlawless === 'boolean'
  && typeof o.pendingFinalChoice === 'boolean'
  && typeof o.stockNetProfit === 'number'
  && Array.isArray(o.pendingSpotlights)
  && !!o.levelPlayCounts && typeof o.levelPlayCounts === 'object';
}

function sanitizeMeta(m: unknown): MetaProfileData {
 const fresh = newMetaProfile();
 if (!m || typeof m !== 'object') return fresh;
 const o = m as Record<string, unknown>;
 if (Array.isArray(o.unlockedEndings)) {
  fresh.unlockedEndings = [...new Set(o.unlockedEndings.filter((e): e is EndingId => ENDING_IDS.includes(e as EndingId)))];
 }
 if (typeof o.totalRuns === 'number' && Number.isFinite(o.totalRuns) && o.totalRuns >= 0) {
  fresh.totalRuns = Math.floor(o.totalRuns);
 }
 return fresh;
}

/**
 * 防损坏解析：version !== 2（含原型 v1）或关键字段缺失 → 重置 run 为新开局，
 * 尽可能保留合法 meta；任何异常都不抛出（严禁白屏）。
 */
export function parseSaveEnvelope(raw: string | null): SaveEnvelopeV2 {
 const fallback: SaveEnvelopeV2 = { version: SAVE_VERSION, run: newRunProfile(), meta: newMetaProfile() };
 if (!raw) return fallback;
 try {
  const data = JSON.parse(raw) as Partial<SaveEnvelopeV2> & { meta?: unknown };
  const meta = sanitizeMeta(data?.meta);
  if (data?.version !== SAVE_VERSION || !isValidRun(data.run)) {
   return { version: SAVE_VERSION, run: newRunProfile(), meta };
  }
  return { version: SAVE_VERSION, run: data.run, meta };
 } catch {
  return fallback;
 }
}

export function serializeEnvelope(run: RunProfileData, meta: MetaProfileData): string {
 const env: SaveEnvelopeV2 = { version: SAVE_VERSION, run, meta };
 return JSON.stringify(env);
}

/* ============ 结算报告 ============ */

export interface SettlementReport {
 levelId: PlayableLevelId;
 /** 本趟关卡最终现金（IncomeCalc 统一折算） */
 levelCash: number;
 /** 本趟是否有效摸鱼（>=15s） */
 validTrip: boolean;
 /** 副业/暗股分红（不吃阶段/热点倍率） */
 dividend: number;
 /** 股市盈亏（退回本金时为 0） */
 stockNet: number;
 /** 股票本金是否原路退回（<15s 或 N+1 防双杀） */
 stockRefunded: boolean;
 /** 怀疑度变化量（正=上升） */
 suspicionDelta: number;
 /** 是否触发 N+1 */
 nPlusOneTriggered: boolean;
 /** N+1 扣除的现金 */
 nPlusOneCashLost: number;
 /** 首次 N+1 慰问金（0=未发） */
 consolation: number;
 /** 是否丝滑撤离 */
 flawless: boolean;
 /** 晋级后的阶段（未变则等于原阶段） */
 newStage: StageId;
 /** 是否触发终局二选一 */
 finalChoiceTriggered: boolean;
 /** 下一趟热点关卡 */
 nextHotspot: PlayableLevelId | null;
}

/* ============ 结算引擎 ============ */

export class GameProfile {
 run: RunProfileData;
 meta: MetaProfileData;

 constructor(private readonly rng: IRng, envelope?: SaveEnvelopeV2) {
  this.run = envelope?.run ?? newRunProfile();
  this.meta = envelope?.meta ?? newMetaProfile();
 }

 /* ---- 双口径资产 ---- */

 /** 已购永久项 100% 原价合计 */
 get permanentItemsCost(): number {
  return roundMoney(this.run.ownedItemIds.reduce((s, id) => s + (SHOP_ITEM_MAP.get(id)?.price ?? 0), 0));
 }

 /** 总资产 = 现金 + 在途股票本金 + 永久项原价（购买瞬间 0 回撤） */
 get totalAssets(): number {
  return roundMoney(this.run.cash + (this.run.activeStockBet?.principal ?? 0) + this.permanentItemsCost);
 }

 get lifeItemCount(): number {
  return this.run.ownedItemIds.filter(id => SHOP_ITEM_MAP.get(id)?.category === 'life').length;
 }

 /** 已解锁摸鱼关（按当前阶段） */
 unlockedLevels(): PlayableLevelId[] {
  return PLAYABLE_IDS.filter(id => LEVEL_UNLOCKS[id].stage <= this.run.stage);
 }

 /* ---- 统一终局检查（契约 F：关卡/刮卡/N+1 慰问金后必须调用） ---- */
 checkEndingTrigger(): boolean {
  if (this.totalAssets >= FINAL_ASSET_THRESHOLD) {
   this.run.pendingFinalChoice = true;
   return true;
  }
  return false;
 }

 /* ---- 出发上下文（锁趟） ---- */
 buildLevelContext(levelId: PlayableLevelId, sessionId: string): LevelStartContext {
  const isHotspot = this.run.hotspotLevel === levelId;
  return {
   sessionId, levelId,
   stage: this.run.stage,
   stageMultiplier: STAGE_CONFIG[this.run.stage].multiplier,
   suspicion: this.run.suspicion,
   patrolRateMultiplier: patrolRateMultiplier(this.run.suspicion, isHotspot),
   isHotspot,
   hotspotIncomeMultiplier: isHotspot ? HOTSPOT_INCOME_MULTIPLIER : 1.0,
   ownedItemIds: new Set(this.run.ownedItemIds),
   isFirstTrip: this.meta.totalRuns === 0 && this.run.levelPlayCounts[levelId] === 0,
  };
 }

 /* ---- 唯一 8 步结算管线（仅 PlayableLevelId） ---- */
 settleLevelResult(
  result: LevelResult,
  ctx: LevelStartContext,
  availableLevels?: readonly PlayableLevelId[],
 ): SettlementReport {
  const run = this.run;
  if (result.levelId === 'boss_patrol') throw new Error('boss_patrol 不走 settleLevelResult 管线');
  const levelId = result.levelId as PlayableLevelId;
  const prevStage = run.stage;

  // 1. 统一折算入账 + 游玩计数
  const levelCash = calcLevelIncome(result.rawIncome, ctx, result.outcome, result.durationSec);
  run.cash = roundMoney(run.cash + levelCash);
  run.cumulativeEarned = roundMoney(run.cumulativeEarned + Math.max(0, levelCash));
  run.levelPlayCounts[levelId]++;

  // 2. 怀疑度变化 + 预判 N+1
  const bustDelta = Math.max(SUSPICION_BUST_MIN, SUSPICION_BUST_BASE - this.lifeItemCount * SUSPICION_LIFE_ITEM_RELIEF);
  const smoothEscape = isValidTrip(result.durationSec) && result.flawless && result.outcome === 'escaped';
  const suspicionDelta = result.outcome === 'busted' ? bustDelta : (smoothEscape ? -SUSPICION_FLAWLESS_RELIEF : 0);
  run.suspicion = clamp(roundMoney(run.suspicion + suspicionDelta), 0, SUSPICION_MAX);
  const willTriggerNPlusOne = run.suspicion >= SUSPICION_MAX;

  // 3. 有效趟次判定：分红 / 股市 / 补货 / 纸条
  const valid = isValidTrip(result.durationSec);
  let dividend = 0, stockNet = 0, stockRefunded = false;
  if (!valid) {
   if (run.activeStockBet) {
    run.cash = roundMoney(run.cash + run.activeStockBet.principal);
    stockRefunded = true;
   }
   run.activeStockBet = null;
   run.activeStockTip = null;               // 当趟纸条作废且不补发（防免费重 roll）
   run.lastTripFlawless = false;
  } else {
   run.validTrips++;
   // 分红档位：15~30s 或满 15s 翻车 50%；30s+ 且非翻车 100%
   const fullTier = result.durationSec >= DIVIDEND_HALF_MAX_SECONDS && result.outcome !== 'busted';
   const ratio = fullTier ? DIVIDEND_FULL_RATIO : DIVIDEND_HALF_RATIO;
   const baseDividend = run.ownedItemIds.reduce((s, id) => s + (SHOP_ITEM_MAP.get(id)?.dividendPerTrip ?? 0), 0);
   dividend = roundMoney(baseDividend * ratio);
   if (dividend > 0) {
    run.cash = roundMoney(run.cash + dividend);
    run.cumulativeEarned = roundMoney(run.cumulativeEarned + dividend);
   }
   run.scratchCardsAvailable = 1;
   // 股市结算（N+1 防双杀：退回本金跳过盈亏）
   const prevTripFlawless = run.lastTripFlawless;  // 摸鱼传媒偏移看“上一趟”（下注时已知历史）
   run.lastTripFlawless = result.outcome !== 'busted' && result.flawless;  // 防御：翻车绝不误记 true（本趟非失误撤离也可为 true）
   if (run.activeStockBet) {
    if (willTriggerNPlusOne) {
     run.cash = roundMoney(run.cash + run.activeStockBet.principal);
     stockRefunded = true;
    } else {
     const s = settleStockBet(run.activeStockBet.stockId, run.activeStockBet.principal,
      { lastTripFlawless: prevTripFlawless, tip: run.activeStockTip }, this.rng);
     run.cash = roundMoney(run.cash + s.payout);
     stockNet = s.net;
     if (s.net > 0) run.cumulativeEarned = roundMoney(run.cumulativeEarned + s.net);
     run.stockNetProfit = roundMoney(run.stockNetProfit + s.net);
    }
    run.activeStockBet = null;
   }
   run.activeStockTip = null;               // 旧回合纸条消耗
   // 新有效回合按人脉触发率发放下一张纸条（契约 F）
   run.activeStockTip = tryGenerateStockTip(run.validTrips, new Set(run.ownedItemIds), this.rng);
  }

  // 4. 终局优先检查（优先于 N+1）
  const finalFirst = this.checkEndingTrigger();

  // 5. N+1 检查（终局已触发则跳过）
  let nPlusOneTriggered = false, nPlusOneCashLost = 0, consolation = 0;
  if (!finalFirst && willTriggerNPlusOne) {
   nPlusOneTriggered = true;
   const kept = roundMoney(run.cash * N_PLUS_ONE_CASH_KEEP_RATIO);
   nPlusOneCashLost = roundMoney(run.cash - kept);
   run.cash = kept;
   if (!run.firstNPlusOneClaimed) {
    run.firstNPlusOneClaimed = true;
    consolation = STAGE_CONFIG[run.stage].nPlusOneConsolation;
    run.cash = roundMoney(run.cash + consolation);
    run.cumulativeEarned = roundMoney(run.cumulativeEarned + consolation);
   }
   run.suspicion = 0;
   if (!this.meta.unlockedEndings.includes('n_plus_one')) this.meta.unlockedEndings.push('n_plus_one');
   this.checkEndingTrigger();               // 防慰问金压线破百万
  }

  // 6. 阶段跃迁（锁趟：仅回工位结算后执行，可连跳）
  while (run.stage < 4) {
   const cfg = STAGE_CONFIG[run.stage];
   const metric = cfg.thresholdBasis === 'cumulativeEarned' ? run.cumulativeEarned : this.totalAssets;
   if (metric >= cfg.nextThreshold) {
    run.stage = (run.stage + 1) as StageId;
    this.enqueueStageSpotlights(prevStage, run.stage);
   } else break;
  }
  if (run.stage !== prevStage) {
   // 便签改写由视图读取 STAGE_CONFIG；阶段 4 情报入队
   if (prevStage < 4 && run.stage === 4 && !run.pendingSpotlights.includes('stage4_intel')) {
    run.pendingSpotlights.push('stage4_intel');
   }
  }

  // 7. 正向热点轮换（仅 >=15s；若传入 availableLevels 则仅在已开放关卡中轮换，防阶段 2 热点锁死在开发中关卡）
  if (valid) {
   const unlocked = this.unlockedLevels();
   const playable = availableLevels
    ? unlocked.filter(id => availableLevels.includes(id))
    : unlocked;
   if (unlocked.length >= 2) {
    if (playable.length === 1) {
     run.hotspotLevel = playable[0];          // 阶段 2+ 但仅 1 关已开放时，热点稳稳落回已开放关
    } else if (playable.length >= 2) {
     if (prevStage === 1 && run.stage >= 2 && playable.includes('game_work')) {
      run.hotspotLevel = 'game_work';         // 刚晋级自动指向新解锁关
     } else {
      const candidates = playable.filter(id => id !== levelId);
      const pool = candidates.length > 0 ? candidates : playable;
      run.hotspotLevel = pool[Math.floor(this.rng.next() * pool.length)];
     }
    } else {
     run.hotspotLevel = null;
    }
   } else {
    run.hotspotLevel = null;
   }
  }

  // 8. 返回结构化报告（持久化由 AppRoot 经 Platform.saveStorage 执行）
  return {
   levelId, levelCash, validTrip: valid, dividend, stockNet, stockRefunded,
   suspicionDelta,
   nPlusOneTriggered, nPlusOneCashLost, consolation,
   flawless: smoothEscape, newStage: run.stage,
   finalChoiceTriggered: run.pendingFinalChoice,
   nextHotspot: run.hotspotLevel,
  };
 }

 private enqueueStageSpotlights(from: StageId, to: StageId): void {
  const q = this.run.pendingSpotlights;
  const push = (id: string) => { if (!q.includes(id)) q.push(id); };
  if (from < 2 && to >= 2) { push('level_2'); push('stock'); push('contacts'); }
  if (from < 3 && to >= 3) { push('level_3'); push('dividend'); }
 }

 /* ---- 商店 ---- */

 canBuy(itemId: string): { ok: boolean; reason?: string } {
  const def = SHOP_ITEM_MAP.get(itemId);
  if (!def) return { ok: false, reason: '无此商品' };
  if (this.run.ownedItemIds.includes(itemId)) return { ok: false, reason: '已拥有' };
  if (def.unlockStage > this.run.stage) return { ok: false, reason: '阶段未解锁' };
  if (this.run.cash < def.price) return { ok: false, reason: '摸鱼金不足' };
  return { ok: true };
 }

 /** 购买永久项：现金转固定资产，总资产 0 回撤 */
 buyItem(itemId: string): boolean {
  if (!this.canBuy(itemId).ok) return false;
  const def = SHOP_ITEM_MAP.get(itemId)!;
  this.run.cash = roundMoney(this.run.cash - def.price);
  this.run.ownedItemIds.push(itemId);
  // 契约 F：首购人脉且本回合无纸条且未下注 → 立刻按触发率补试一次
  if (def.category === 'contact' && this.run.activeStockTip === null && this.run.activeStockBet === null) {
   this.run.activeStockTip = tryGenerateStockTip(this.run.validTrips, new Set(this.run.ownedItemIds), this.rng);
  }
  return true;
 }

 /** 请老板喝咖啡（消耗品，价格随阶段浮动，-30 怀疑度） */
 buyCoffee(): boolean {
  const price = STAGE_CONFIG[this.run.stage].coffeePrice;
  if (this.run.cash < price) return false;
  this.run.cash = roundMoney(this.run.cash - price);
  this.run.suspicion = clamp(roundMoney(this.run.suspicion - COFFEE_SUSPICION_RELIEF), 0, SUSPICION_MAX);
  return true;
 }

 /* ---- 股市下注 ---- */

 placeStockBet(stockId: StockId, ratio: 0.2 | 0.5 | 1.0): boolean {
  if (this.run.stage < 2) return false;                       // 阶段 2 解锁
  if (this.run.activeStockBet) return false;                  // 每趟限 1 注
  if (!(STOCK_BET_RATIOS as readonly number[]).includes(ratio)) return false;
  const principal = roundMoney(this.run.cash * ratio);
  if (principal <= 0) return false;
  this.run.cash = roundMoney(this.run.cash - principal);
  this.run.activeStockBet = { stockId, principal, ratio };    // 锁仓计入总资产
  return true;
 }

 /* ---- 好运刮卡 ---- */

 scratchCard(): { label: string; amount: number; net: number } | null {
  if (this.run.scratchCardsAvailable <= 0 || this.run.cash < SCRATCH_CARD_PRICE) return null;
  this.run.cash = roundMoney(this.run.cash - SCRATCH_CARD_PRICE);
  const out = scratchOneCard(this.rng);
  this.run.cash = roundMoney(this.run.cash + out.amount);
  if (out.net > 0) this.run.cumulativeEarned = roundMoney(this.run.cumulativeEarned + out.net);
  this.run.scratchCardsAvailable--;
  this.checkEndingTrigger();                                  // 契约 F：刮卡结算后终局检查
  return { label: out.label, amount: out.amount, net: out.net };
 }

 /* ---- 终局与周目流转 ---- */

 /** 终局二选一：收购 → boss_patrol（由 AppRoot 路由）；辞职 → time_master */
 resolveFinalChoice(choice: 'acquire' | 'resign'): EndingId | 'boss_patrol' {
  if (!this.run.pendingFinalChoice) throw new Error('未触发终局二选一');
  this.run.pendingFinalChoice = false;
  if (choice === 'acquire') return 'boss_patrol';
  this.unlockEnding('time_master');
  return 'time_master';
 }

 /** boss_patrol 结束后由 AppRoot 直接调用（不走结算管线） */
 settleBossPatrol(caughtCount: number): EndingId {
  const ending: EndingId = caughtCount >= BOSS_PATROL_PARAMS.evilBossThreshold ? 'evil_boss' : 'gentle_breaker';
  this.unlockEnding(ending);
  return ending;
 }

 unlockEnding(id: EndingId): void {
  if (!this.meta.unlockedEndings.includes(id)) this.meta.unlockedEndings.push(id);
 }

 /** 终局“再开一局”：重置 run，meta.totalRuns++ */
 startNewRun(): void {
  this.run = newRunProfile();
  this.meta.totalRuns++;
 }

 /** n_plus_one 彩蛋页“换家公司继续摸”：返回当前局 DESK，run 不重置 */

 serialize(): string {
  return serializeEnvelope(this.run, this.meta);
 }
}

/** 供 1000 局模拟与测试遍历商品表 */
export { SHOP_ITEMS };