/**
 * 契约 B（输入/输出侧）：统一关卡协议。
 * 所有 3 个摸鱼关 + 终极反转关必须实现同一个 ILevelSession；
 * 玩家操作一律经 handleAction 进入关卡，关卡只汇报原始分段与事件奖金，
 * 最终现金折算统一由 IncomeCalc.calcLevelIncome 完成（单一真相源）。
 */
import type { FeedbackEvent, LevelId, PauseReason, StageId } from './Types';

export type LevelAction =
 | { type: 'leave' }                                           // 通用：安全撤离
 // 第 1 关：1 号隔间（V2.2 纯物理微操：刷视频/抢红包/划走外放 + 顶门闩/踢拖把/老周QTE装病 + 活动腿脚）
 | { type: 'stall_tap_phone' }                                 // 点击手机屏（抢红包或轻点蓄能）
 | { type: 'stall_swipe_phone' }                               // 上滑手机屏（切下一条短视频 / 划走外放陷阱）
 | { type: 'stall_shake_start' }                               // 按住活动腿脚降腿麻（期间停止跳钱）
 | { type: 'stall_shake_end' }                                 // 松开恢复刷屏
 | { type: 'stall_mute' }                                      // 捂住手机静音
 | { type: 'stall_paper' }                                     // 处理没纸危机
 | { type: 'stall_push_lock' }                                 // 狂点顶住门板右侧金属门闩
 | { type: 'stall_kick_mop' }                                  // 划走/踢出门缝湿拖把
 | { type: 'stall_boss_act' }                                  // 老周查岗时抓绿区装病 QTE
 // 第 2 关：工位打游戏（V2.2 按住拖动 + 松手切屏 + 狂点演戏）
 | { type: 'work_hold_start' }
 | { type: 'work_hold_end' }
 | { type: 'work_fake_type' }
 // 第 3 关：楼下买咖啡（V2.2 按住前进 + 松手躲掩体 + 右滑回群）
 | { type: 'coffee_walk_start' }
 | { type: 'coffee_walk_end' }
 | { type: 'coffee_reply_chat' }
 // 终极反转关：老板巡逻
 | { type: 'patrol_catch'; slotIndex: number }
 | { type: 'patrol_ignore'; slotIndex: number };

export interface LevelStartContext {
 sessionId: string;
 levelId: LevelId;
 stage: StageId;
 /** 锁趟阶段倍率（1 / 5 / 35 / 750），局内永不跳档 */
 stageMultiplier: number;
 /** 当前老板怀疑度 0~100 */
 suspicion: number;
 /** 全局统一巡逻频率倍率：(1 + (suspicion / 100) * 0.6) * (isHotspot ? 0.85 : 1.0) */
 patrolRateMultiplier: number;
 /** 本趟是否为 🔥 黄金档热点关卡 */
 isHotspot: boolean;
 /** 热点收益倍率（热点 1.5，非热点 1.0） */
 hotspotIncomeMultiplier: number;
 /** 已购永久道具 ID 集合（装备/人脉/生活物件） */
 ownedItemIds: ReadonlySet<string>;
 /** 是否为一周目首次进入本关（第 1 关走黄金 15 秒脚本首趟，第 2/3 关走 5 秒内联手势引导） */
 isFirstTrip?: boolean;
}

/** 关卡上报的原始收益数据（未乘阶段/热点/翻车折扣，避免口径漂移） */
export interface RawLevelIncome {
 /** 已按分段基础秒薪与时间倍率积分累加的原始基础收益（不含阶段/热点/翻车折扣） */
 rawTimedIncome: number;
 /** 关卡内事件原始奖励（如第1关答对/抽纸奖励，同样随阶段/热点缩放） */
 rawEventBonus: number;
 /** 本关生效的装备收益加成（如第1关防窥膜耳机套装 0.20，其余 0） */
 gearIncomeBonus: number;
}

export interface LevelResult {
 levelId: LevelId;
 outcome: 'escaped' | 'busted' | 'completed';
 /** 局内有效摸鱼时长（秒），用于判定 >=15s 有效趟次与 >=30s 分红档位 */
 durationSec: number;
 /** 原始收益明细，由 IncomeCalc.calcLevelIncome(rawIncome, ctx, outcome, durationSec) 统一折算最终现金（规则：翻车统一按 0.4x，不与未满 15 秒提前撤离的 0.5x 叠乘） */
 rawIncome: RawLevelIncome;
 /** 是否全程零翻车且零风险失误（用于判定“丝滑撤离”怀疑度 -3% 与摸鱼传媒偏移） */
 flawless: boolean;
 /** 仅 boss_patrol 关使用：抓获摸鱼员工数（>=4 结局1，<=3 结局2） */
 caughtCount?: number;
 reasonText: string;
}

export interface ILevelSession<TState = unknown> {
 readonly levelId: LevelId;
 readonly state: TState;
 /** 支持多原因叠加暂停（menu + background + orientation） */
 readonly pauses: ReadonlySet<PauseReason>;
 step(ticks?: number): void;
 handleAction(action: LevelAction): void;
 pause(reason: PauseReason): void;
 resume(reason: PauseReason): void;
 isPaused(): boolean;
 getResult(): LevelResult | null;
 drainFeedback(): FeedbackEvent[];
 dispose(): void;
}