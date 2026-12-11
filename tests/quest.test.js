'use strict';

// 今日三课的常驻断言。
// 三步的完成状态全部从已有 daily 字段推出，不另存一份会漂移的进度表。
// 奖励只给一次、跨天重置、没做完不扣任何东西——这是「牵引」不是「义务」。

const assert = require('assert');
const game = require('../utils/game.js');
const economy = require('../data/economy.js');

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

function finishAll(s) {
  s.daily.count = 3;
  s.daily.battleWins = 1;
  s.daily.claimed = true;
}

check('三课状态从已有 daily 字段推出，三步各有判据', function () {
  const s = fresh();
  let st = game.questStatus(s);
  assert.strictEqual(st.total, 3);
  assert.strictEqual(st.doneCount, 0, '什么都没做却显示已完成');
  assert.strictEqual(st.ready, false);

  s.daily.count = 1;
  st = game.questStatus(s);
  assert.strictEqual(st.steps[0].done, true, '参悟一局没算完成');
  assert.strictEqual(st.doneCount, 1);

  s.daily.battleWins = 1;
  st = game.questStatus(s);
  assert.strictEqual(st.steps[1].done, true, '切磋一场没算完成');
  assert.strictEqual(st.doneCount, 2);

  s.daily.claimed = true;
  st = game.questStatus(s);
  assert.strictEqual(st.steps[2].done, true, '领份例没算完成');
  assert.strictEqual(st.doneCount, 3);
  assert.strictEqual(st.ready, true, '三步全做成却不能领');
});

check('没做完不给，做完给一次，重复领被拒', function () {
  const s = fresh();
  const before = s.resources.stone;
  const early = game.claimQuest(s);
  assert.strictEqual(early.ok, false, '没做完也能领');
  assert.strictEqual(s.resources.stone, before, '提前领动了灵石');

  finishAll(s);
  const r = game.claimQuest(s);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.stone, economy.DAILY_QUEST_STONE);
  assert.strictEqual(s.resources.stone, before + r.stone, '奖励没进账');

  const again = game.claimQuest(s);
  assert.strictEqual(again.ok, false, '同一天领了两次');
  assert.strictEqual(s.resources.stone, before + r.stone, '重复领又发钱了');
  assert.strictEqual(game.questStatus(s).claimed, true);
});

check('奖励数额与切磋同源：一场中段切磋的量，不破坏经济', function () {
  assert.ok(economy.DAILY_QUEST_STONE > 0);
  assert.ok(economy.DAILY_QUEST_STONE <= 26, '三课奖励超过最强对手一场的收入，日常变主业了');
});

check('跨天重置：没做完的第二天照常能重做，不累积也不扣', function () {
  const s = fresh();
  finishAll(s);
  game.claimQuest(s);
  const stoneAfterClaim = s.resources.stone;
  // 把日期推到昨天，模拟跨天。
  s.daily.date = '2000-01-01';
  game.checkDaily(s);
  const st = game.questStatus(s);
  assert.strictEqual(st.doneCount, 0, '跨天没重置三课进度');
  assert.strictEqual(st.claimed, false, '跨天还挂着已领标记');
  assert.strictEqual(s.resources.stone, stoneAfterClaim, '跨天扣了灵石');
  // 没做也没惩罚：灵石、灵力都不动。
  assert.strictEqual(s.resources.qi, 100000, '没做三课扣了灵力');
});

check('老档没有 questClaimed，读档补 false，不破坏已有日常', function () {
  const old = fresh();
  delete old.daily.questClaimed;
  old.daily.count = 2;
  const n = game.normalizeState(old);
  assert.strictEqual(n.daily.questClaimed, false);
  assert.strictEqual(n.daily.count, 2, '读档把份例进度弄丢了');
});

check('竞技局不算进三课：切磋胜负才记 battleWins', function () {
  const s = fresh();
  s.skills.sanxiu.unlocked = true;
  const before = s.daily.battleWins;
  // 打一场竞技（不推进度），battleWins 不该因此涨。
  game.applyDuel(s, {
    rivalId: 'x', rivalName: '道友', skillId: 'sanxiu', level: 10,
    grade: 'S', score: 999, rivalGrade: 'C', rivalScore: 1,
  });
  assert.strictEqual(s.daily.battleWins, before, '竞技局算成了切磋，白送三课进度');
});

console.log('今日三课断言全部通过：' + passed + ' 项');
