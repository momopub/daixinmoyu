import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { StallSession, STALL_RULES } from '../../assets/scripts/domain/StallLevel';

test('带薪工资随时间累积，刷手机且贴防窥膜收益更高', () => {
 const g = new StallSession('s-1', 0, 1, { privacyFilm: true });
 g.step(50);
 const earnedFilm = g.state.earned;
 const g2 = new StallSession('s-2', 0, 1, {});
 g2.toggleBrowse(false);
 g2.step(50);
 assert.ok(earnedFilm > g2.state.earned * 2);
});

test('手机突然外放可在限时内捂住静音，戴耳机不触发外放', () => {
 const g = new StallSession('s-3');
 g.step(175);
 assert.ok(g.state.speakerAlert);
 assert.equal(g.muteSpeaker(), true);
 assert.equal(g.state.speakerAlert, null);

 const g2 = new StallSession('s-4', 0, 1, { earphone: true });
 g2.step(200);
 assert.equal(g2.state.speakerAlert, null);
});

test('门缝来人选对借口打发加薪，选错直接社死', () => {
 const g = new StallSession('s-5', 0, 1, { earphone: true });
 g.step(225);
 assert.ok(g.state.visitor);
 const correctIdx = g.state.visitor!.options.findIndex(o => o.correct);
 assert.equal(g.answerVisitor(correctIdx), true);
 assert.equal(g.state.visitor, null);
 assert.equal(g.state.result, null);

 const g2 = new StallSession('s-6', 0, 1, { earphone: true });
 g2.step(225);
 const wrongIdx = g2.state.visitor!.options.findIndex(o => !o.correct);
 g2.answerVisitor(wrongIdx);
 assert.equal(g2.state.result?.kind, 'failure');
});

test('腿麻可活动脚踝缓解，折凳可减缓腿麻，随时可安全撤离结算', () => {
 const g = new StallSession('s-7');
 g.step(100);
 const numbBefore = g.state.numb;
 g.stretchLegs();
 assert.ok(g.state.numb < numbBefore);
 g.leaveSafely();
 assert.equal(g.state.result?.kind, 'success');
 assert.ok(g.state.totalMoney > 0);
});
