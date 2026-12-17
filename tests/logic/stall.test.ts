/**
 * 第 1 关单测（Batch 2 升级对齐 V2.1）：
 * 保留原 4 项测试意图（工资累积/外放捂住/访客应答/腿麻与撤离），
 * 新增：脚踝 3 秒冷却、选项打乱、真随机访客、时间倍率分段、有效趟次边界、
 * 精简道具（抽纸/套装/前台小妹）、flawless 判定、IRng 确定性。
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
  ...overrides,
 };
}

/** 静音安全推进：每 tick 检查并处理突发事件（答对/捂外放/用抽纸），保证不翻车 */
function safeStep(g: StallSession, ticks: number): void {
 for (let i = 0; i < ticks; i++) {
  g.step(1);
  const s = g.state;
  if (g.getResult()) return;
  if (s.speakerAlert) g.handleAction({ type: 'stall_mute' });
  if (s.noPaperAlert) g.handleAction({ type: 'stall_paper' });
  if (s.visitor) {
   const idx = s.visitor.options.findIndex(o => o.correct);
   g.handleAction({ type: 'stall_answer', optionIndex: idx });
  }
  if (s.numb >= 60 && s.stretchCooldownTicks === 0) g.handleAction({ type: 'stall_stretch' });
 }
}

test('原始收益随时间累积：刷手机 > 收起；套装 +20% 由 gearIncomeBonus 表达', () => {
 const g = new StallSession(mkCtx(['privacy_headset']), new SeededRng(1));
 safeStep(g, 50);
 const g2 = new StallSession(mkCtx(), new SeededRng(1));
 g2.handleAction({ type: 'stall_toggle_browse', active: false });
 g2.step(50);
 assert.ok(g.state.rawTimedIncome > g2.state.rawTimedIncome * 2);
 // 套装不改原始秒薪，只上报 gearIncomeBonus=0.2（折算时统一乘）
 const r = g.getResult();
 assert.equal(r, null);
 // 用 leave 拿 result 验证 gearIncomeBonus
 g.handleAction({ type: 'leave' });
 assert.equal(g.getResult()!.rawIncome.gearIncomeBonus, 0.2);
 const g3 = new StallSession(mkCtx(), new SeededRng(2));
 g3.step(10);
 g3.handleAction({ type: 'leave' });
 assert.equal(g3.getResult()!.rawIncome.gearIncomeBonus, 0);
});

test('时间倍率分段积分：15s 前 1.0x，15~30s 1.6x，30s+ 2.5x（原始收益精确对照）', () => {
 const g = new StallSession(mkCtx(['privacy_headset', 'receptionist_milktea']), new SeededRng(3));
 // 收手机闭目养神：无外放；前台小妹放行保洁；仍需处理 boss/colleague 访客与没纸
 g.handleAction({ type: 'stall_toggle_browse', active: false });
 safeStep(g, 20 * TICKS_PER_SEC);                   // 20 秒
 const expected = STALL_PARAMS.idlePayPerSec * integrateTimeMultiplier(0, 20);
 assert.ok(Math.abs(g.state.rawTimedIncome - expected) < 1e-6,
  `rawTimed=${g.state.rawTimedIncome} expected=${expected}`);
 assert.ok(Math.abs(integrateTimeMultiplier(0, 30) - 39) < 1e-9);
 assert.ok(Math.abs(integrateTimeMultiplier(0, 40) - 64) < 1e-9);
});

test('手机外放 1.9s 内捂住得事件奖励；套装免疫外放；漏接引老板且破坏 flawless', () => {
 const g = new StallSession(mkCtx(), new SeededRng(4));
 let muted = false;
 for (let i = 0; i < 15 * TICKS_PER_SEC && !g.getResult(); i++) {
  g.step(1);
  if (g.state.speakerAlert) {
   const before = g.state.rawEventBonus;
   g.handleAction({ type: 'stall_mute' });
   assert.equal(g.state.speakerAlert, null);
   assert.ok(g.state.rawEventBonus > before);
   const bonus = g.state.rawEventBonus - before;
   assert.ok(bonus >= 3 && bonus <= 4, '事件奖励 ￥3~4');
   muted = true;
   break;
  }
  if (g.state.visitor) {
   g.handleAction({ type: 'stall_answer', optionIndex: g.state.visitor.options.findIndex(o => o.correct) });
  }
  if (g.state.noPaperAlert) g.handleAction({ type: 'stall_paper' });
 }
 assert.ok(muted, '15 秒内应出现外放');
 // 套装免疫
 const g2 = new StallSession(mkCtx(['privacy_headset']), new SeededRng(4));
 safeStep(g2, 12 * TICKS_PER_SEC);
 assert.equal(g2.state.speakerAlert, null);
 // 漏接：正常应答常规访客，但故意不 mute；外放超时 → 强制 boss 访客 + flawless 破坏
 const g3 = new StallSession(mkCtx(), new SeededRng(4));
 let sawSpeaker = false, forcedBoss = false;
 for (let i = 0; i < 20 * TICKS_PER_SEC && !g3.getResult(); i++) {
  const hadSpeaker = g3.state.speakerAlert !== null;
  g3.step(1);
  if (g3.state.speakerAlert) sawSpeaker = true;      // 故意不 mute
  if (hadSpeaker && !g3.state.speakerAlert && g3.state.visitor?.shoe === 'boss') {
   forcedBoss = true;                               // 外放超时同 tick 强制生成 boss
   break;
  }
  if (g3.state.visitor) {
   g3.handleAction({ type: 'stall_answer', optionIndex: g3.state.visitor.options.findIndex(o => o.correct) });
  }
  if (g3.state.noPaperAlert) g3.handleAction({ type: 'stall_paper' });
  if (g3.state.numb >= 60 && g3.state.stretchCooldownTicks === 0) g3.handleAction({ type: 'stall_stretch' });
 }
 assert.ok(sawSpeaker, '20 秒内应出现外放（不 mute）');
 assert.ok(forcedBoss, '外放漏接超时应强制引来老板');
 g3.handleAction({ type: 'stall_answer', optionIndex: g3.state.visitor!.options.findIndex(o => o.correct) });
 g3.handleAction({ type: 'leave' });
 assert.equal(g3.getResult()!.outcome, 'escaped');
 assert.equal(g3.getResult()!.flawless, false, '外放漏接必破坏 flawless');
});

test('访客三选一应答：答对得 ￥3~4 奖励，答错翻车 0.4x 由 IncomeCalc 统一折算', () => {
 const g = new StallSession(mkCtx(['privacy_headset']), new SeededRng(5));
 safeStep(g, 6 * TICKS_PER_SEC);
 // 等到访客出现
 for (let i = 0; i < 10 * TICKS_PER_SEC && !g.state.visitor && !g.getResult(); i++) {
  g.step(1);
  if (g.state.noPaperAlert) g.handleAction({ type: 'stall_paper' });
 }
 assert.ok(g.state.visitor);
 const v = g.state.visitor!;
 assert.equal(v.options.length, 3);
 assert.equal(v.options.filter(o => o.correct).length, 1);
 const wrongIdx = v.options.findIndex(o => !o.correct);
 g.handleAction({ type: 'stall_answer', optionIndex: wrongIdx });
 const r = g.getResult()!;
 assert.equal(r.outcome, 'busted');
 assert.equal(r.flawless, false);
 // 翻车统一 0.4x（不与 <15s 0.5x 叠乘）
 const cash = calcLevelIncome(r.rawIncome, mkCtx(), r.outcome, r.durationSec);
 const full = calcLevelIncome(r.rawIncome, mkCtx(), 'escaped', 20);
 assert.ok(Math.abs(cash - full * 0.4) < 0.02);
});

test('活动脚踝 3 秒冷却：立即连点无效，冷却结束可再用；腿麻满翻车', () => {
 const g = new StallSession(mkCtx(['privacy_headset']), new SeededRng(6));
 safeStep(g, 10 * TICKS_PER_SEC);
 const numbBefore = g.state.numb;
 g.handleAction({ type: 'stall_stretch' });
 assert.ok(g.state.numb < numbBefore);
 assert.equal(g.state.stretchCooldownTicks, 3 * TICKS_PER_SEC);
 const numbAfter = g.state.numb;
 g.handleAction({ type: 'stall_stretch' });          // 冷却内再点：无效
 assert.equal(g.state.numb, numbAfter);
 // 推进 3 秒（保持安全）
 safeStep(g, 3 * TICKS_PER_SEC);
 assert.equal(g.state.stretchCooldownTicks, 0);
 const n2 = g.state.numb;
 g.handleAction({ type: 'stall_stretch' });
 assert.ok(g.state.numb < n2);
 // 不活动脚踝蹲到腿麻满 → 翻车
 const g2 = new StallSession(mkCtx(['privacy_headset', 'receptionist_milktea']), new SeededRng(7));
 for (let i = 0; i < 60 * TICKS_PER_SEC && !g2.getResult(); i++) {
  g2.step(1);
  if (g2.state.visitor) g2.handleAction({ type: 'stall_answer', optionIndex: g2.state.visitor.options.findIndex(o => o.correct) });
  if (g2.state.noPaperAlert) g2.handleAction({ type: 'stall_paper' });
 }
 assert.equal(g2.getResult()?.outcome, 'busted');
 assert.ok(g2.getResult()!.reasonText.includes('麻'));
});

test('有效趟次边界：14.98s 撤离提示 5 折；15s+ 撤离为有效趟次；flawless 全程零失误', () => {
 // 注：没纸危机固定 14s 触发（50% 概率），带抽纸可无损化解保持 flawless
 const g = new StallSession(mkCtx(['tissue', 'privacy_headset', 'receptionist_milktea']), new SeededRng(8));
 safeStep(g, Math.round(14.98 * TICKS_PER_SEC));
 g.handleAction({ type: 'leave' });
 const r = g.getResult()!;
 assert.equal(r.outcome, 'escaped');
 assert.ok(r.durationSec < 15);
 assert.ok(r.reasonText.includes('5 折'));
 assert.equal(r.flawless, true);                     // 全程安全处理零失误（抽纸无损化解）
 // 15s+ 有效趟
 const g2 = new StallSession(mkCtx(['tissue', 'privacy_headset', 'receptionist_milktea']), new SeededRng(9));
 safeStep(g2, 16 * TICKS_PER_SEC);
 g2.handleAction({ type: 'leave' });
 const r2 = g2.getResult()!;
 assert.ok(r2.durationSec >= 15);
 assert.equal(r2.flawless, true);
 assert.ok(r2.reasonText.includes('有效'));
});

test('精简道具：自带抽纸 +￥5 事件奖励；无纸将就扣款且破坏 flawless；前台小妹放行保洁', () => {
 // 有抽纸：多种子循环直到没纸危机触发（50% 概率），断言必须实际执行
 let paperHandled = false;
 for (let seed = 10; seed < 30 && !paperHandled; seed++) {
  const g = new StallSession(mkCtx(['tissue', 'privacy_headset']), new SeededRng(seed));
  for (let i = 0; i < 30 * TICKS_PER_SEC && !g.getResult(); i++) {
   g.step(1);
   if (g.state.noPaperAlert) {
    const before = g.state.rawEventBonus;
    g.handleAction({ type: 'stall_paper' });
    assert.equal(g.state.rawEventBonus - before, STALL_PARAMS.tissueBonus);
    paperHandled = true;
    // 抽纸无损化解：不破坏 flawless
    g.handleAction({ type: 'leave' });
    if (g.getResult()?.outcome === 'escaped') {
     assert.equal(g.getResult()!.flawless, true, '抽纸化解不破坏 flawless');
    }
    break;
   }
   if (g.state.visitor) g.handleAction({ type: 'stall_answer', optionIndex: g.state.visitor.options.findIndex(o => o.correct) });
   if (g.state.numb >= 60 && g.state.stretchCooldownTicks === 0) g.handleAction({ type: 'stall_stretch' });
  }
 }
 assert.ok(paperHandled, '20 个种子内没纸危机必触发且断言实际执行');
 // 无抽纸：找一次没纸危机（换种子直到触发）
 let penalized = false;
 for (let seed = 20; seed < 40 && !penalized; seed++) {
  const g2 = new StallSession(mkCtx(['privacy_headset']), new SeededRng(seed));
  for (let i = 0; i < 20 * TICKS_PER_SEC && !g2.getResult(); i++) {
   g2.step(1);
   if (g2.state.noPaperAlert) {
    const before = g2.state.rawEventBonus;
    g2.handleAction({ type: 'stall_paper' });
    assert.equal(g2.state.rawEventBonus - before, -STALL_PARAMS.noTissuePenalty);
    g2.handleAction({ type: 'leave' });
    if (!g2.getResult()) break;
    assert.equal(g2.getResult()!.flawless, false);   // 无纸将就破坏丝滑
    penalized = true;
    break;
   }
   if (g2.state.visitor) g2.handleAction({ type: 'stall_answer', optionIndex: g2.state.visitor.options.findIndex(o => o.correct) });
  }
 }
 assert.ok(penalized, '20 个种子内应出现没纸危机');
 // 前台小妹：保洁来访不生成访客（多采样统计 cleaner 缺席）
 let cleanerWithContact = 0, cleanerWithout = 0;
 for (let seed = 100; seed < 160; seed++) {
  const a = new StallSession(mkCtx(['privacy_headset', 'receptionist_milktea']), new SeededRng(seed));
  const b = new StallSession(mkCtx(['privacy_headset']), new SeededRng(seed));
  for (let i = 0; i < 25 * TICKS_PER_SEC; i++) {
   for (const g3 of [a, b]) {
    if (g3.getResult()) continue;
    g3.step(1);
    if (g3.state.visitor) {
     if (g3.state.visitor.shoe === 'cleaner') {
      if (g3 === a) cleanerWithContact++; else cleanerWithout++;
     }
     g3.handleAction({ type: 'stall_answer', optionIndex: g3.state.visitor.options.findIndex(o => o.correct) });
    }
    if (g3.state.noPaperAlert) g3.handleAction({ type: 'stall_paper' });
   }
  }
 }
 assert.equal(cleanerWithContact, 0, '前台小妹应放行全部保洁');
 assert.ok(cleanerWithout > 0, '无前台时保洁应正常来访');
});

test('真随机访客与选项打乱：同种子确定性复现，异种子分布多样', () => {
 const run = (seed: number) => {
  const g = new StallSession(mkCtx(['privacy_headset']), new SeededRng(seed));
  const shoes: string[] = [];
  const correctIdx: number[] = [];
  for (let i = 0; i < 40 * TICKS_PER_SEC && !g.getResult(); i++) {
   g.step(1);
   if (g.state.visitor) {
    shoes.push(g.state.visitor.shoe);
    correctIdx.push(g.state.visitor.options.findIndex(o => o.correct));
    g.handleAction({ type: 'stall_answer', optionIndex: g.state.visitor.options.findIndex(o => o.correct) });
   }
   if (g.state.noPaperAlert) g.handleAction({ type: 'stall_paper' });
   if (g.state.numb >= 60 && g.state.stretchCooldownTicks === 0) g.handleAction({ type: 'stall_stretch' });
  }
  return { shoes, correctIdx };
 };
 const a = run(42), b = run(42), c = run(43);
 assert.deepEqual(a, b, '同种子完全复现');
 assert.notDeepEqual(a.shoes, c.shoes, '异种子访客序列不同');
 // 正确答案位置应覆盖 0/1/2（打乱生效）
 const positions = new Set([...a.correctIdx, ...c.correctIdx, ...run(44).correctIdx, ...run(45).correctIdx]);
 assert.equal(positions.size, 3, '正确答案位置应随机覆盖全部 3 个位置');
 // 访客类型 3 类都出现（真随机而非轮询）
 const types = new Set([...a.shoes, ...c.shoes, ...run(46).shoes]);
 assert.equal(types.size, 3);
});

test('暂停语义：ReadonlySet 多原因叠加；暂停中 step 与 handleAction 均不生效', () => {
 const g = new StallSession(mkCtx(), new SeededRng(11));
 g.pause('menu');
 g.pause('background');
 assert.equal(g.pauses.size, 2);
 assert.ok(g.isPaused());
 const tick = g.state.tick;
 g.step(10);
 g.handleAction({ type: 'stall_stretch' });
 assert.equal(g.state.tick, tick);
 g.resume('menu');
 assert.ok(g.isPaused());                            // background 仍在
 g.resume('background');
 assert.ok(!g.isPaused());
 g.step(5);
 assert.equal(g.state.tick, tick + 5);
});

test('FeedbackEvent 排水：递增 id、音效/震动字段、drain 后清空', () => {
 const g = new StallSession(mkCtx(), new SeededRng(12));
 g.handleAction({ type: 'stall_toggle_browse' });
 const evs = g.drainFeedback();
 assert.ok(evs.length >= 1);
 assert.ok(evs[0].id >= 1);
 assert.equal(evs[0].sfx, 'paper');
 assert.deepEqual(g.drainFeedback(), []);
});

test('巡逻频率倍率生效：高怀疑度访客更勤（间隔缩短），热点 0.85x 更稀疏（间隔拉长）', () => {
 // 首访延迟直接可观测：firstVisitorDelaySec=4.4s=220 ticks，间隔 ÷ patrolRateMultiplier
 const firstVisitorTick = (patrol: number): number => {
  const g = new StallSession(
   mkCtx(['privacy_headset', 'receptionist_milktea'], { patrolRateMultiplier: patrol }),
   new SeededRng(77),
  );
  g.handleAction({ type: 'stall_toggle_browse', active: false });  // 收手机防外放干扰
  for (let i = 0; i < 60 * TICKS_PER_SEC && !g.getResult(); i++) {
   g.step(1);
   if (g.state.visitor) return g.state.tick;
   if (g.state.noPaperAlert) g.handleAction({ type: 'stall_paper' });
  }
  return Infinity;
 };
 const normal = firstVisitorTick(1.0);               // 基准 220 ticks
 const highSuspicion = firstVisitorTick(1.6);        // 怀疑度 100 → 1.6x，间隔 ÷1.6 ≈ 138
 const hotspot = firstVisitorTick(0.85);             // 热点 → 间隔 ÷0.85 ≈ 259
 assert.equal(normal, 220);
 assert.ok(highSuspicion < normal, `高怀疑度应更快: ${highSuspicion} vs ${normal}`);
 assert.equal(highSuspicion, Math.round(220 / 1.6));
 assert.ok(hotspot > normal, `热点应更慢: ${hotspot} vs ${normal}`);
 assert.equal(hotspot, Math.round(220 / 0.85));
 // 后续间隔同样缩放：统计 40 秒内访客总数（应答后继续），高怀疑度显著更多
 const countVisitors = (patrol: number): number => {
  const g = new StallSession(
   mkCtx(['privacy_headset', 'receptionist_milktea'], { patrolRateMultiplier: patrol }),
   new SeededRng(88),
  );
  g.handleAction({ type: 'stall_toggle_browse', active: false });
  let n = 0;
  for (let i = 0; i < 40 * TICKS_PER_SEC && !g.getResult(); i++) {
   g.step(1);
   if (g.state.visitor) {
    n++;
    g.handleAction({ type: 'stall_answer', optionIndex: g.state.visitor.options.findIndex(o => o.correct) });
   }
   if (g.state.noPaperAlert) g.handleAction({ type: 'stall_paper' });
   if (g.state.numb >= 60 && g.state.stretchCooldownTicks === 0) g.handleAction({ type: 'stall_stretch' });
  }
  return n;
 };
 const nNormal = countVisitors(1.0);
 const nHigh = countVisitors(1.6);
 const nHot = countVisitors(0.85);
 assert.ok(nHigh > nNormal, `高怀疑度 40s 访客应更多: ${nHigh} vs ${nNormal}`);
 assert.ok(nHot < nNormal, `热点 40s 访客应更少: ${nHot} vs ${nNormal}`);
});