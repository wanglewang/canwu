'use strict';

// 破记录切磋的常驻断言。
// 这条线打的是对方那一关的盘面，但只比分、只发灵石，不推进任何人的关卡进度。
// 三条护栏（一局只推一关 / 越权夹回 / 回关不推进）只对 applyPractice 生效，这里一行不碰。

const assert = require('assert');
const game = require('../utils/game.js');

let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log('OK  ' + name);
}

function fresh() {
  const s = game.createNewState();
  s.resources.qi = 100000;
  return s;
}

const rival = { rivalId: 'uid-1', rivalName: '柳含烟', skillId: 'sanxiu', level: 30 };

check('竞技只比分：走通且分数更高才破，失败局不破纪录', function () {
  assert.strictEqual(game.duelWin(true, 10, 9999), false, '分数低也算破');
  assert.strictEqual(game.duelWin(true, 9999, 1), true, '分数高就该赢');
  assert.strictEqual(game.duelWin(true, 100, 99), true, '分数高的赢');
  assert.strictEqual(game.duelWin(true, 99, 99), false, '完全相同不算破');
  assert.strictEqual(game.duelWin(false, 9999, 1), false, '失败局不能破纪录');
});

check('破纪录给一次性灵石，段位越深越值钱', function () {
  const s = fresh();
  const before = s.resources.stone;
  const r = game.applyDuel(s, Object.assign({}, rival, { passed: true, score: 100, rivalScore: 50 }));
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.win, true);
  assert.strictEqual(r.firstBreak, true);
  assert.ok(r.stone > 0, '破了纪录却没发灵石');
  assert.strictEqual(s.resources.stone, before + r.stone, '灵石没进账');
  // 段位越深奖励越高：首段 < 末段。
  assert.ok(game.duelStoneOf(1000) > game.duelStoneOf(1), '深关破纪录没更值钱');
  // 输给对方不发钱。
  const s2 = fresh();
  const r2 = game.applyDuel(s2, Object.assign({}, rival, { passed: true, score: 1, rivalScore: 999 }));
  assert.strictEqual(r2.win, false);
  assert.strictEqual(r2.stone, 0);
  assert.strictEqual(s2.resources.stone, 15, '输了还发了灵石');
});

check('同一对手同一门只破一次：第二次赢不重复发钱', function () {
  const s = fresh();
  game.applyDuel(s, Object.assign({}, rival, { passed: true, score: 100, rivalScore: 1 }));
  const afterFirst = s.resources.stone;
  const again = game.applyDuel(s, Object.assign({}, rival, { passed: true, score: 200, rivalScore: 1 }));
  assert.strictEqual(again.win, true);
  assert.strictEqual(again.firstBreak, false, '第二次去打还算「首次破」');
  assert.strictEqual(again.stone, 0, '守擂又发了一次灵石');
  assert.strictEqual(s.resources.stone, afterFirst, '重复发钱了');
  // 但成绩进步要记下来（只升不降）。
  assert.strictEqual(s.duelRecords['uid-1'].sanxiu.score, 200);
  // 打得比上次差，不覆盖上次的成绩。
  game.applyDuel(s, Object.assign({}, rival, { passed: true, score: 1, rivalScore: 0 }));
  assert.strictEqual(s.duelRecords['uid-1'].sanxiu.score, 200, '差成绩把纪录盖掉了');
});

check('不推进度：cleared 与关卡一条线纹丝不动', function () {
  const s = fresh();
  s.skills.sanxiu.cleared = 12;
  const before = s.skills.sanxiu.cleared;
  const beforePractice = s.stats.practiceCount;
  game.applyDuel(s, Object.assign({}, rival, { passed: true, score: 999, rivalScore: 1 }));
  assert.strictEqual(s.skills.sanxiu.cleared, before, '竞技局动了关卡进度');
  assert.strictEqual(s.stats.practiceCount, beforePractice, '竞技局算进了参悟次数');
  // 连打十场也不推进度。
  for (let i = 0; i < 10; i += 1) {
    game.applyDuel(s, Object.assign({}, rival, { passed: true, score: i, rivalScore: 0 }));
  }
  assert.strictEqual(s.skills.sanxiu.cleared, before, '多场竞技把进度推上去了');
});

check('竞技要烧灵力，与参悟同一把尺子，灵力不足直接拒绝', function () {
  const s = fresh();
  const before = s.resources.qi;
  const r = game.applyDuel(s, Object.assign({}, rival, { passed: true, score: 100, rivalScore: 1 }));
  assert.ok(r.qiCost > 0, '竞技局没报价');
  assert.strictEqual(s.resources.qi, before - r.qiCost, '灵力账不平');
  const poor = fresh();
  poor.resources.qi = 0;
  const fail = game.applyDuel(poor, Object.assign({}, rival, { passed: true, score: 100, rivalScore: 1 }));
  assert.strictEqual(fail.ok, false, '没灵力也让它打了');
  assert.ok(String(fail.msg).indexOf('灵力不足') >= 0);
});

check('老档没有 duelRecords，读档补空表，不破坏原纪录', function () {
  const old = fresh();
  delete old.duelRecords;
  // 旧档里的纪录可能带 grade 字段，读档不读它，也不许把分数弄丢。
  old.records = { sanxiu: { score: 42, grade: 'A', at: 1 } };
  const n = game.normalizeState(old);
  assert.deepStrictEqual(n.duelRecords, {}, '老档没补出空的成绩册');
  assert.strictEqual(n.records.sanxiu.score, 42, '读档把参悟纪录弄丢了');
});

check('未习得的功法不能拿来竞技', function () {
  const s = fresh();
  s.skills.taixu.unlocked = false;
  const r = game.applyDuel(s, Object.assign({}, rival, { skillId: 'taixu', passed: true, score: 100, rivalScore: 1 }));
  assert.strictEqual(r.ok, false);
});

check('换人连破也要衰减：不能靠挑道友反复拿满额灵石', function () {
  const s = fresh();
  const gains = [];
  for (let i = 0; i < 5; i += 1) {
    const before = s.resources.stone;
    game.applyDuel(s, Object.assign({}, rival, {
      rivalId: 'uid-' + i, passed: true, score: 100, rivalScore: 1, level: 1000,
    }));
    gains.push(s.resources.stone - before);
  }
  assert.strictEqual(gains[0], game.duelStoneOf(1000), '当日首破该拿满额');
  assert.ok(gains[4] < gains[0], '第五次破纪录还拿满额，灵脉衰减形同虚设');
  assert.strictEqual(s.daily.duelWins, 5, '破纪录没进独立衰减计数');
  assert.strictEqual(s.daily.battleWins, 0, '破纪录污染了切磋胜场，会白送三课进度');
});

check('竞技局与参悟共用盘面分支，不许静默落到默认小游戏', function () {
  const fs = require('fs');
  const path = require('path');
  const js = fs.readFileSync(path.join(__dirname, '../pages/practice/practice.js'), 'utf8');
  const build = /buildGame: function \(\) \{[\s\S]*?\n  \},/.exec(js);
  assert.ok(build, '找不到 buildGame');
  assert.ok(/this\.mode === 'practice' \|\| this\.mode === 'duel'/.test(build[0]),
    '竞技局没进按功法与关号生成盘面的分支，会打错游戏');
});

console.log('破记录切磋断言全部通过：' + passed + ' 项');
