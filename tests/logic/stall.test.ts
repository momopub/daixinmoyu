/**
 * 第 1 关单测（V2.2 终极物理微操版）：
 * 覆盖：纯操作驱动（不刷不涨钱）、手机刷视频/抢群红包/划走外放陷阱、
 * 3 种物理突发危机（狂点顶门闩 / 踢走湿拖把 / 老周查岗绿区 QTE）、
 * 活动腿脚降麻暂停跳钱、黄金 15 秒首趟教学保护与收益区间。
 */
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { StallSession } from '../../assets/scripts/domain/StallLevel';
import type { LevelStartContext } from '../../assets/scripts/domain/LevelContract';
import { SeededRng } from '../../assets/scripts/domain/MathUtil';
import { STALL_PARAMS } from '../../assets/scripts/domain/GameConfig';
import { integrateTimeMultiplier, calcLevelIncome } from '../../assets/scripts/domain/IncomeCalc';

const TICKS_PER_SEC = 1000 / STALL_PARAMS.tickMs;

function mkCtx(owned: string[] = [], overrides: Partial<LevelStartContext> = {}): LevelStartContext {
 return {
  sessionId: 'test', levelId: 'stall', stage: 1, stageMultiplier: 1,
  suspicion: 0, patrolRateMultiplier: 1, isHotspot: false,
  hotspotIncomeMultiplier: 1, ownedItemIds: new Set(owned),
  isFirstTrip: false,
  ...overrides,
 };
}

function handleActiveCrisis(g: StallSession): void {
 const c = g.state.crisis;
 if (!c) return;
 if (c.kind === 'lock') {
  g.handleAction({ type: 'stall_push_lock' });
 } else if (c.kind === 'mop') {
  g.handleAction({ type: 'stall_kick_mop' });
 } else if (c.kind === 'boss_qte') {
  const [lo, hi] = STALL_PARAMS.bossQteGreenRange;
  if (c.qteCursor >= lo && c.qteCursor <= hi) g.handleAction({ type: 'stall_boss_act' });
 }
}

test('纯操作驱动：不刷手机秒薪为 0；上滑满连击 1.55/s；套装上报 gearIncomeBonus=0.2', () => {
 const g1 = new StallSession(mkCtx(['privacy_headset']), new SeededRng(1));
 for (let i = 0; i < 5; i++) g1.handleAction({ type: 'stall_swipe_phone' });
 assert.equal(g1.state.combo, 1);
 g1.step(50);

 const g2 = new StallSession(mkCtx(), new SeededRng(1));
 assert.equal(g2.state.combo, 0);
 g2.step(50);
 assert.equal(g2.state.rawTimedIncome, 0, '不刷手机绝对不涨钱');

 assert.ok(g1.state.rawTimedIncome >= 1.3);
 g1.handleAction({ type: 'leave' });
 assert.equal(g1.getResult()!.rawIncome.gearIncomeBonus, 0.2);
});

test('手机屏群红包暴击 + 外放陷阱上滑避险/超时爆外放 + 耳机挡第 1 次', () => {
 const g = new StallSession(mkCtx(), new SeededRng(7));
 let gotRedPacket = false;
 let dodgedTrap = false;
 for (let i = 0; i < 40; i++) {
  g.handleAction({ type: 'stall_swipe_phone' });
  if (g.state.phoneCard.kind === 'redpacket' && !g.state.phoneCard.claimed) {
   const before = g.state.rawEventBonus;
   g.handleAction({ type: 'stall_tap_phone' });
   assert.ok(g.state.rawEventBonus - before >= 4);
   gotRedPacket = true;
  } else if (g.state.phoneCard.kind === 'loud_trap') {
   const before = g.state.rawEventBonus;
   g.handleAction({ type: 'stall_swipe_phone' });
   assert.ok(g.state.rawEventBonus > before);
   dodgedTrap = true;
  }
  if (gotRedPacket && dodgedTrap) break;
 }
 assert.ok(gotRedPacket && dodgedTrap);

 const g2 = new StallSession(mkCtx(['privacy_headset']), new SeededRng(9));
 g2.state.phoneCard = { id: 99, kind: 'loud_trap', themeIndex: 0, title: '🔊', claimed: false, trapElapsed: 0, trapDuration: 10 };
 g2.step(12);
 assert.equal(g2.state.headsetShieldLeft, 0);
 assert.equal(g2.state.speakerAlert, null);

 g2.state.phoneCard = { id: 100, kind: 'loud_trap', themeIndex: 0, title: '🔊', claimed: false, trapElapsed: 0, trapDuration: 10 };
 g2.step(12);
 const alertAfter = g2.state.speakerAlert as { duration: number } | null;
 assert.ok(alertAfter !== null);
 assert.ok(Math.abs(alertAfter.duration * (STALL_PARAMS.tickMs / 1000) - STALL_PARAMS.headsetMuteWindowSec) < 0.05);
});

test('3 种物理突发危机：狂点顶门闩 / 踢走湿拖把 / 老周查岗绿区 QTE', () => {
 // 1. 狂点顶门闩
 const g1 = new StallSession(mkCtx(), new SeededRng(11));
 g1.state.crisis = { id: 1, kind: 'lock', elapsed: 0, duration: 200, lockProgress: 20, qteCursor: 0, qteDir: 1 };
 g1.handleAction({ type: 'stall_push_lock' });
 g1.handleAction({ type: 'stall_push_lock' });
 g1.handleAction({ type: 'stall_push_lock' });
 assert.equal(g1.state.crisis, null, '连点 3 次顶满门闩应成功劝退');
 assert.ok(g1.state.rawEventBonus >= 3);

 // 2. 踢走湿拖把
 const g2 = new StallSession(mkCtx(), new SeededRng(12));
 g2.state.crisis = { id: 2, kind: 'mop', elapsed: 0, duration: 200, lockProgress: 0, qteCursor: 0, qteDir: 1 };
 g2.handleAction({ type: 'stall_kick_mop' });
 assert.equal(g2.state.crisis, null);
 assert.ok(g2.state.rawEventBonus >= 3);

 // 3. 老周查岗绿区 QTE：绿区内成功 +￥5，绿区外直接翻车
 const g3 = new StallSession(mkCtx(), new SeededRng(13));
 g3.state.crisis = { id: 3, kind: 'boss_qte', elapsed: 0, duration: 200, lockProgress: 0, qteCursor: 0.5, qteDir: 1 };
 g3.handleAction({ type: 'stall_boss_act' });
 assert.equal(g3.state.crisis, null);
 assert.equal(g3.state.rawEventBonus, STALL_PARAMS.bossQteBonus);

 const g4 = new StallSession(mkCtx(), new SeededRng(14));
 g4.state.crisis = { id: 4, kind: 'boss_qte', elapsed: 0, duration: 200, lockProgress: 0, qteCursor: 0.05, qteDir: 1 };
 g4.handleAction({ type: 'stall_boss_act' });
 assert.equal(g4.getResult()!.outcome, 'busted');
});

test('活动腿脚：快速降腿麻、期间停止跳钱（￥0/s）', () => {
 const g = new StallSession(mkCtx(), new SeededRng(23));
 g.state.numb = 70;
 g.state.combo = 1.0;
 g.handleAction({ type: 'stall_shake_start' });
 g.step(TICKS_PER_SEC);
 assert.ok(g.state.numb <= 40);
 assert.equal(g.state.rawTimedIncome, 0);
 assert.equal(g.getResult(), null);
});

test('黄金 15 秒首趟：带老周 QTE 教学保护，15 秒撤离总收益落在甜头区间', () => {
 const ctx = mkCtx([], { isFirstTrip: true });
 const g = new StallSession(ctx, new SeededRng(99));
 for (let i = 0; i < 7 * TICKS_PER_SEC; i++) {
  if (i % 35 === 0) g.handleAction({ type: 'stall_swipe_phone' });
  g.step(1);
 }
 assert.equal(g.getResult(), null);
 g.handleAction({ type: 'stall_mute' });

 for (let i = 0; i < 4 * TICKS_PER_SEC; i++) {
  if (i % 35 === 0) g.handleAction({ type: 'stall_swipe_phone' });
  g.step(1);
 }
 assert.ok(g.state.crisis?.kind === 'boss_qte' && g.state.crisis.tutorialProtected);
 // 故意在红区点偏 → 首趟教学保护绝不翻车
 g.state.crisis!.qteCursor = 0.05;
 g.handleAction({ type: 'stall_boss_act' });
 assert.equal(g.getResult(), null);
 // 等进绿区再点 → 成功糊弄
 g.state.crisis!.qteCursor = 0.5;
 g.handleAction({ type: 'stall_boss_act' });
 assert.equal(g.state.crisis, null);

 while (g.state.tick < 15.2 * TICKS_PER_SEC) {
  if (g.state.tick % 35 === 0) g.handleAction({ type: 'stall_swipe_phone' });
  g.step(1);
  handleActiveCrisis(g);
 }
 g.handleAction({ type: 'leave' });
 const res = g.getResult()!;
 assert.equal(res.outcome, 'escaped');
 assert.equal(res.flawless, true);
 const cash = calcLevelIncome(res.rawIncome, ctx, res.outcome, res.durationSec);
 assert.ok(cash >= 34 && cash <= 52, `首趟总收益实测 ￥${cash}`);
});

test('时间倍率分段积分精确对照 1.0x / 1.6x / 2.5x', () => {
 const g = new StallSession(mkCtx(['receptionist_milktea']), new SeededRng(3));
 for (let i = 0; i < 20 * TICKS_PER_SEC; i++) {
  g.state.combo = 1;
  g.step(1);
  handleActiveCrisis(g);
  if (g.state.speakerAlert) g.handleAction({ type: 'stall_mute' });
  if (g.state.noPaperAlert) g.handleAction({ type: 'stall_paper' });
 }
 const expected = STALL_PARAMS.activeMaxPayPerSec * integrateTimeMultiplier(0, 20);
 assert.ok(Math.abs(g.state.rawTimedIncome - expected) < 0.8, `raw=${g.state.rawTimedIncome} exp=${expected}`);
});
