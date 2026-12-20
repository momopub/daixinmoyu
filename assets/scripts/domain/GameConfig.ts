/**
 * 唯一数值配置中心（Batch 1）：100% 映射 docs/GAME_DESIGN.md（V2.1 精炼版）。
 * 所有阶段门槛/倍率、商店价格与效果、刮卡概率、股票区间、热点与怀疑度公式、
 * 各关参数段全部集中于此；业务代码严禁另行 hardcode。
 * 纯 TypeScript，零引擎依赖。
 */
import type { PlayableLevelId, StageId, StockId } from './Types';

/* ============ 一、四阶段目标与倍率（策划 §三.3） ============ */
export const STAGE_CONFIG: Readonly<Record<StageId, {
 /** 系统阶段倍率（锁趟：出发时锁定，回工位结算后才晋级） */
 multiplier: number;
 /** 当前阶段目标门槛：阶段 1~3 为晋级门槛（看累计摸鱼金），阶段 4 为终局 100 万总资产门槛 */
 nextThreshold: number;
 /** 门槛口径：阶段 1~3 看历史累计摸鱼金，阶段 4 看当前总资产 */
 thresholdBasis: 'cumulativeEarned' | 'totalAssets';
 /** 黄色便签文案 */
 noteText: string;
 /** 请老板喝咖啡价格（随阶段浮动） */
 coffeePrice: number;
 /** N+1 首次离职慰问金（按触发时阶段） */
 nPlusOneConsolation: number;
}>> = {
 1: {
  multiplier: 1, nextThreshold: 200, thresholdBasis: 'cumulativeEarned',
  noteText: '不辞职了，先把被扣的 200 块一秒一秒摸回来！',
  coffeePrice: 50, nPlusOneConsolation: 80,
 },
 2: {
  multiplier: 5, nextThreshold: 3_000, thresholdBasis: 'cumulativeEarned',
  noteText: '200 块真到账了！干脆顺手把下个月生活费也摸出来！',
  coffeePrice: 300, nPlusOneConsolation: 500,
 },
 3: {
  multiplier: 35, nextThreshold: 30_000, thresholdBasis: 'cumulativeEarned',
  noteText: '摸鱼加炒股都快赶上死工资了……攒够 3 万，先攒出一笔裸辞底气！',
  coffeePrice: 2_000, nPlusOneConsolation: 4_000,
 },
 4: {
  multiplier: 750, nextThreshold: 1_000_000, thresholdBasis: 'totalAssets',
  noteText: '100 万就能抄底当大股东？先不辞职了，干脆买下福报科技！',
  coffeePrice: 15_000, nPlusOneConsolation: 30_000,
 },
};

/** 终局二选一门槛：总资产 ≥ ￥1,000,000 */
export const FINAL_ASSET_THRESHOLD = 1_000_000;
/** 阶段 4 开启情报文案（茶水间八卦锚点） */
export const STAGE4_INTEL_TEXT = '[内部八卦] 老周盲目加杠杆赌风口资金链断裂，福报科技（草台班子、实缴 0 元）股权正打折甩卖，凑齐 100 万资产即可直接抄底控股！';

/* ============ 二、时间与收益核心常量（与 IncomeCalc 契约同源导出） ============ */
export {
 VALID_TRIP_SECONDS,
 BUSTED_INCOME_FACTOR,
 EARLY_LEAVE_INCOME_FACTOR,
 integrateTimeMultiplier,
 calcLevelIncome,
 isValidTrip,
} from './IncomeCalc';

/** 分红档位：15~30s（或满 15s 翻车）领 50%，30s+ 领 100% */
export const DIVIDEND_HALF_MAX_SECONDS = 30;
export const DIVIDEND_HALF_RATIO = 0.5;
export const DIVIDEND_FULL_RATIO = 1.0;

/** 「已赎回人生」折算：历史累计摸鱼金 ÷ ￥30/小时（顶栏与战报卡统一口径） */
export const REDEEMED_LIFE_YUAN_PER_HOUR = 30;

/* ============ 三、热点轮换与怀疑度（策划 §二 / §三.1） ============ */
export const HOTSPOT_INCOME_MULTIPLIER = 1.5;
export const HOTSPOT_PATROL_MULTIPLIER = 0.85;
/** 巡逻频率倍率 = 1 + (suspicion / 100) * 0.6（再叠乘热点 0.85） */
export const SUSPICION_PATROL_SLOPE = 0.6;
export function patrolRateMultiplier(suspicion: number, isHotspot: boolean): number {
 return (1 + (suspicion / 100) * SUSPICION_PATROL_SLOPE) * (isHotspot ? HOTSPOT_PATROL_MULTIPLIER : 1);
}
/** 翻车怀疑度增量 = max(10, 25 - 生活物件数 * 5)（3 件满配 +10） */
export const SUSPICION_BUST_BASE = 25;
export const SUSPICION_BUST_MIN = 10;
export const SUSPICION_LIFE_ITEM_RELIEF = 5;
/** 丝滑撤离（>=15s 且零翻车零失误）怀疑度 -3 */
export const SUSPICION_FLAWLESS_RELIEF = 3;
/** 请老板喝咖啡：立刻 -30 */
export const COFFEE_SUSPICION_RELIEF = 30;
/** N+1：仅保留 30% 流动现金（扣 70%） */
export const N_PLUS_ONE_CASH_KEEP_RATIO = 0.3;
/** 怀疑度上限（=100 触发 N+1） */
export const SUSPICION_MAX = 100;

/* ============ 四、14 项精简商店 + 1 消耗品（策划 §三.4） ============ */
export type ShopCategory = 'gear' | 'contact' | 'capital' | 'life';

export interface ShopItemDef {
 id: string;
 name: string;
 category: ShopCategory;
 price: number;
 unlockStage: StageId;
 /** 关联关卡（装备类） */
 level?: PlayableLevelId;
 /** 副业/暗股每趟有效摸鱼基础分红（100% 档，不吃阶段/热点倍率） */
 dividendPerTrip?: number;
 /** 收益加成（防窥膜耳机套装第 1 关 +20%） */
 incomeBonus?: number;
 /** 极简视觉图标 + 6~8 字核心标签（V2.2 减字版商店卡） */
 icon: string;
 shortTag: string;
 desc: string;
}

export const SHOP_ITEMS: readonly ShopItemDef[] = [
 // A. 摸鱼装备（6 件）
 { id: 'tissue', name: '自带抽纸', category: 'gear', price: 20, unlockStage: 1, level: 'stall', icon: '🧻', shortTag: '免没纸 · +￥5', desc: '第 1 关彻底化解没纸危机并额外 +￥5（受倍率加成）' },
 { id: 'privacy_headset', name: '防窥膜耳机', category: 'gear', price: 55, unlockStage: 1, level: 'stall', incomeBonus: 0.2, icon: '🎧', shortTag: '挡1次外放 · 收益+20%', desc: '第 1 关每趟自动挡 1 次外放，后续静音窗延长至 3.2s，且第 1 关收益 +20%' },
 { id: 'silent_mousepad', name: '静音鼠标垫', category: 'gear', price: 350, unlockStage: 2, level: 'game_work', icon: '🖱️', shortTag: '老板靠近 -30%', desc: '第 2 关老板巡逻靠近速度 -30%' },
 { id: 'auto_switch_script', name: '自动切屏脚本', category: 'gear', price: 800, unlockStage: 2, level: 'game_work', icon: '⌨️', shortTag: '切屏连击衰减减半', desc: '第 2 关切回 Excel 时连击不立即清零（衰减速度减半）' },
 { id: 'ai_reply_plugin', name: 'AI 敷衍插件', category: 'gear', price: 5_000, unlockStage: 3, level: 'coffee', icon: '🤖', shortTag: '催表反应 +2秒', desc: '第 3 关工作群催表自动缓冲 +2 秒' },
 { id: 'iced_americano_pass', name: '冰美式包月卡', category: 'gear', price: 12_000, unlockStage: 3, level: 'coffee', icon: '🧋', shortTag: '每趟挡 1 次抓包', desc: '第 3 关每趟自带 1 次“顺手递咖啡免死金牌”（挡一次遇老板抓包，永久生效）' },
 // B. 职场人脉（2 件）
 { id: 'receptionist_milktea', name: '前台小妹奶茶', category: 'contact', price: 600, unlockStage: 2, icon: '🥤', shortTag: '预警+1.5s · 50%内幕', desc: '第 1 关保洁自动放行；第 2~3 关老板靠近提前 1.5s 红灯预警；每回合 50% 概率获得股市看涨小纸条' },
 { id: 'guard_phone_fix', name: '保安大叔修手机', category: 'contact', price: 6_000, unlockStage: 3, icon: '📱', shortTag: '100%内幕 · 躲避加成', desc: '第 3 关遇老板自动高亮最优躲避项；股市看涨小纸条触发率提升至 100%' },
 // C. 资本跃迁（3 件：100% 原价计入总资产，分红占比 ≤35%）
 { id: 'moyu_blog', name: '摸鱼公众号', category: 'capital', price: 1_200, unlockStage: 2, dividendPerTrip: 300, icon: '📰', shortTag: '每趟分红 +￥300', desc: '每趟有效摸鱼分红 +￥300' },
 { id: 'capsule_coffee_machine', name: '茶水间咖啡机', category: 'capital', price: 10_000, unlockStage: 3, dividendPerTrip: 2_800, icon: '☕', shortTag: '每趟分红 +￥2,800', desc: '每趟有效摸鱼分红 +￥2,800' },
 { id: 'dark_share', name: '高管打折暗股', category: 'capital', price: 120_000, unlockStage: 4, dividendPerTrip: 42_000, icon: '📜', shortTag: '每趟分红 +￥42,000', desc: '每趟有效摸鱼分红 +￥42,000' },
 // D. 生活疗愈（3 件：每件翻车怀疑度永久 -5）
 { id: 'succulent', name: '桌面小多肉', category: 'life', price: 30, unlockStage: 1, icon: '🪴', shortTag: '翻车怀疑度 -5%', desc: '工位长出第一抹绿色；翻车怀疑度 -5%' },
 { id: 'cat_food', name: '流浪猫猫粮', category: 'life', price: 500, unlockStage: 2, icon: '🐈', shortTag: '翻车怀疑度 -5%', desc: '窗边出现小猫探头（结局 2 暖心画面）；翻车怀疑度 -5%' },
 { id: 'parents_checkup', name: '爸妈体检卡', category: 'life', price: 6_000, unlockStage: 3, icon: '🩺', shortTag: '翻车怀疑度 -5%', desc: '放在桌面相框旁（结局暖心文案）；翻车怀疑度 -5%' },
];

export const SHOP_ITEM_MAP: ReadonlyMap<string, ShopItemDef> = new Map(SHOP_ITEMS.map(i => [i.id, i]));

/* ============ 五、好运刮卡（策划 §四.2，EV=￥22.50 ≈ 1.125x 票价） ============ */
export const SCRATCH_CARD_PRICE = 20;
export interface ScratchPrizeDef { label: string; amount: number; probability: number; }
/** 完整奖池概率表（导出供 UI 公示，严禁仿体彩样式） */
export const SCRATCH_PRIZES: readonly ScratchPrizeDef[] = [
 { label: '谢谢惠顾', amount: 0, probability: 0.545 },
 { label: '回本', amount: 20, probability: 0.25 },
 { label: '小赚', amount: 50, probability: 0.15 },
 { label: '暴击', amount: 150, probability: 0.05 },
 { label: '头奖', amount: 500, probability: 0.005 },
];

/* ============ 六、带薪炒股（策划 §四.1，基础 EV≈0） ============ */
export interface StockDef {
 id: StockId;
 name: string;
 style: string;
 /** 基础涨跌区间（均匀分布，0 EV） */
 range: readonly [number, number];
 /** 上一趟丝滑撤离时的偏移区间（仅摸鱼传媒） */
 flawlessRange?: readonly [number, number];
}
export const STOCKS: readonly StockDef[] = [
 { id: 'fubao_tech', name: '福报科技', style: '稳健型', range: [-0.10, 0.10] },
 { id: 'huabing_ai', name: '画饼 AI', style: '妖股刺激型', range: [-0.30, 0.30] },
 { id: 'moyu_media', name: '摸鱼传媒', style: '联动型', range: [-0.15, 0.15], flawlessRange: [-0.10, 0.20] },
];
export const STOCK_MAP: ReadonlyMap<StockId, StockDef> = new Map(STOCKS.map(s => [s.id, s]));
/** 下注比例档位（占当前现金） */
export const STOCK_BET_RATIOS = [0.2, 0.5, 1.0] as const;
/** 内幕纸条触发率：前台 50% / 保安 100% */
export const TIP_RATE_RECEPTIONIST = 0.5;
export const TIP_RATE_GUARD = 1.0;
/** 内幕纸条预测准确率（75% 从正收益区间抽取） */
export const TIP_ACCURACY = 0.75;
/** 看涨纸条文案模板 */
export const TIP_HEADLINES: Readonly<Record<StockId, string>> = {
 fubao_tech: '听说老周暗中拉盘，下趟福报科技大概率大涨！',
 huabing_ai: '听说老周暗中拉盘，下趟画饼 AI 大概率大涨！',
 moyu_media: '听说老周暗中拉盘，下趟摸鱼传媒大概率大涨！',
};
/** 一句流情绪反馈 */
export const STOCK_FEEDBACK = {
 win: '红了！这一趟赚的抵得上老周发半个月死工资！',
 lose: '绿得发慌……本来想炒股辞职，现在必须加倍摸鱼回本了。',
} as const;

/* ============ 七、关卡解锁与极简开场 ============ */
export const LEVEL_UNLOCKS: Readonly<Record<PlayableLevelId, { stage: StageId; name: string; icon: string }>> = {
 stall: { stage: 1, name: '1 号隔间', icon: '🚽' },
 game_work: { stage: 2, name: '工位电脑', icon: '🎮' },
 coffee: { stage: 3, name: '楼下街角', icon: '☕' },
};
export const INTRO_NOTIFICATIONS: readonly string[] = [
 '[银行短信] 本月工资已月光，当前余额 ￥0.00',
 '[考勤通知] 上月迟到 1 分钟，按制度扣绩效 -￥200.00',
 '[神秘弹窗 · 摸鱼回本系统] 检测到极度委屈，系统已激活：上班期间你抢回的每一秒，都将实时折算为可自由支配的「摸鱼金」！',
];

/* ============ 八、各关参数配置段（Batch 2/4/5/6 逐批充实） ============ */
/** 第 1 关：1 号隔间（V2.2 纯动作微操参数：刷短视频/抢红包/划走外放陷阱 + 活动腿脚） */
export const STALL_PARAMS = {
 /** 纯操作驱动：不刷手机/活动腿脚时 ￥0/s（钱完全不涨）；上滑刷屏活跃期 ￥1.10/s → 满连击 ￥1.55/s */
 idlePayPerSec: 0,
 activeBasePayPerSec: 1.1,
 activeMaxPayPerSec: 1.55,
 comboMaxBonusRatio: 0.4,
 /** 每次上滑切视频增加连击槽 28%，约 3.0s 缓慢衰减至 0（防累手） */
 comboGainPerTap: 0.28,
 comboDecayPerSec: 0.33,
 /** 单次常规事件奖励 ￥3~4（看鞋秒反应/捂外放/划走外放陷阱） */
 eventBonusRange: [3, 4] as const,
 /** 手机群红包暴击奖励 ￥4~7 */
 redPacketBonusRange: [4, 7] as const,
 /** 手机外放陷阱视频：1.8s 内上滑划走即可丝滑躲避 */
 loudTrapSwipeWindowSec: 1.8,
 /** 活动腿脚降腿麻速率（无违和噪音条，代价为暂停刷屏收益） */
 legShakeNumbReliefPerSec: 34,
 /** 手机外放捂住窗口：无耳机 3.0s / 防窥膜耳机 4.5s */
 speakerMuteWindowSec: 3.0,
 headsetMuteWindowSec: 4.5,
 /** 3 种物理突发危机参数（彻底替代旧看鞋三选一） */
 lockWindowSec: 4.5,
 lockWindowLateSec: 3.5,
 lockTapGain: 28,
 lockDrainPerSec: 8,
 mopWindowSec: 4.5,
 mopWindowLateSec: 3.5,
 bossQteWindowSec: 5.0,
 bossQteWindowLateSec: 3.8,
 bossQteGreenRange: [0.30, 0.70] as const,
 bossQteSpeed: 0.92,
 bossQteBonus: 5,
 /** 自带抽纸化解危机额外奖励（rawEventBonus，受倍率加成） */
 tissueBonus: 5,
 /** 无抽纸将就旧小票的原始收益扣减 */
 noTissuePenalty: 3,
 /** 腿麻基础充满时长（秒） */
 numbFullSec: 47,
 /** 访客间隔拉长（张弛有度：30 秒约来 2~3 次，不连环打断刷手机） */
 firstVisitorDelaySec: 6.5,
 visitorGapRange: [7.5, 11.5] as const,
 /** 没纸危机触发时点（秒，每趟至多一次，50% 概率） */
 paperCrisisAtSec: 16,
 paperCrisisChance: 0.5,
 /** 黄金 15 秒首趟脚本节点（秒）与单次教学事件奖励（确保首趟总入账 ￥35~45） */
 firstTripSpeakerAtSec: 5,
 firstTripBossAtSec: 10,
 firstTripLeaveHintAtSec: 15,
 firstTripEventBonus: 10,
 /** 固定步长毫秒 */
 tickMs: 20,
} as const;

/** 第 2 关：带薪打游戏（占位参数段，Batch 4 补齐细案后充实） */
export const GAME_WORK_PARAMS = {
 basePayPerSec: 1.6,
 /** 连击峰值 +30%，常态均值约 +15% */
 comboPeakBonus: 0.3,
 comboAverageBonus: 0.15,
 /** 静音鼠标垫：老板靠近速度 -30% */
 mousepadApproachReduction: 0.3,
 /** 前台小妹提前预警秒数 */
 contactWarnAheadSec: 1.5,
} as const;

/** 第 3 关：带薪买咖啡（占位参数段，Batch 5 补齐细案后充实） */
export const COFFEE_PARAMS = {
 basePayPerSec: 1.9,
 /** AI 敷衍回复插件：催表缓冲 +2s */
 aiReplyBufferSec: 2,
 /** 前台小妹提前预警秒数 */
 contactWarnAheadSec: 1.5,
} as const;

/** 终极反转关：老板巡逻（Batch 6 接入） */
export const BOSS_PATROL_PARAMS = {
 timeLimitSec: 45,
 catchOpportunities: 10,
 /** 抓 >=4 → evil_boss；<=3 → gentle_breaker */
 evilBossThreshold: 4,
} as const;

/* ============ 九、存档 ============ */
export const SAVE_KEY = 'moyu_save_v2';
export const SAVE_VERSION = 2 as const;