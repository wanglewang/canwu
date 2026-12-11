'use strict';

// 多维度仙榜的常驻断言。
// 云表按战力取回一批行，三个维度都在这批行上重排，不再各查一次库。
// 这里守三件事：维度口径对、isMe 跟着人走、不改动传进来的原数组。

const assert = require('assert');
// cloud-social 间接 require 建云客户端的 cloud.js，它在模块加载时要读 wx。
// 榜单排序是纯数组运算，用不到网络，给一个空壳就能加载（layout.test.js 同此做法）。
global.wx = global.wx || {};
const social = require('../utils/cloud-social.js');
const skills = require('../data/skills.js');

let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log('OK  ' + name);
}

function row(uid, power, progress, isMe) {
  return {
    uid: uid,
    rank: 0,
    power: power,
    progress: progress || {},
    isMe: !!isMe,
    name: uid,
    portrait: 0,
    realmName: '炼气',
  };
}

// 给原始行编号次，模拟 listScores 的返回。
function seed(rows) {
  rows.forEach(function (r, i) { r.rank = i + 1; });
  return rows;
}

check('三个维度与页面同序，顺序由真源给出', function () {
  assert.deepStrictEqual(social.RANK_DIMENSIONS, ['power', 'category', 'skill']);
  assert.strictEqual(typeof social.rankBoard, 'function');
  assert.strictEqual(typeof social.rankOptions, 'function');
  const opts = social.rankOptions();
  assert.ok(opts.skills.length === skills.SKILLS.length, '功法选项没读全真源');
  assert.ok(opts.categories.length >= 5, '类别选项太少');
  assert.ok(opts.categories.indexOf('心法') >= 0, '类别里没有心法');
});

check('战力榜保持战力序，重编号次', function () {
  const rows = seed([row('a', 100), row('b', 300), row('c', 200)]);
  const power = social.rankBoard(rows, 'power', '');
  assert.deepStrictEqual(power.map(function (r) { return r.uid; }), ['b', 'c', 'a']);
  assert.deepStrictEqual(power.map(function (r) { return r.rank; }), [1, 2, 3]);
  assert.deepStrictEqual(power.map(function (r) { return r.metric; }), [300, 200, 100]);
});

check('功法榜按单门关数排，战力高低不再决定名次', function () {
  // a 战力最低，但这一门走得最远，就该排第一——这正是「战力榜追不上」的解药。
  const rows = seed([
    row('a', 100, { sanxiu: 260 }),
    row('b', 520, { sanxiu: 40 }),
    row('c', 300, { sanxiu: 120 }),
  ]);
  const bySkill = social.rankBoard(rows, 'skill', 'sanxiu');
  assert.deepStrictEqual(bySkill.map(function (r) { return r.uid; }), ['a', 'c', 'b']);
  assert.deepStrictEqual(bySkill.map(function (r) { return r.metric; }), [260, 120, 40]);
  // 换一门关口，名次跟着那门的成绩走，不沿用上一门。
  const other = social.rankBoard(rows, 'skill', 'zhen');
  assert.ok(other.every(function (r) { return r.metric === 0; }), '没练过这门的人不该有关数');
});

check('类别榜按该类各门之和，不是取最大值', function () {
  // a 一门心法 60，b 两门心法各 40。取最大值 a 赢，求和 b 赢——口径必须是求和。
  const rows = seed([
    row('a', 100, { tuna: 60, jingxin: 0, taixu: 0 }),
    row('b', 110, { tuna: 40, jingxin: 40, taixu: 0 }),
  ]);
  const byCat = social.rankBoard(rows, 'category', '心法');
  assert.strictEqual(byCat[0].uid, 'b', '类别进展没按该类各门之和算');
  assert.strictEqual(byCat[0].metric, 80);
  assert.strictEqual(byCat[1].metric, 60);
  // 别的类别不混进来：阵法的关数不该算进心法。
  assert.strictEqual(social.metricOf(row('c', 0, { zhen: 500, leifu: 500 }), 'category', '心法'), 0);
});

check('isMe 跟着人走，重排后我的名次从排好的行里读', function () {
  const rows = seed([
    row('a', 100, { sanxiu: 260 }),
    row('me', 520, { sanxiu: 120 }, true),
    row('c', 300, { sanxiu: 200 }),
  ]);
  const bySkill = social.rankBoard(rows, 'skill', 'sanxiu');
  const mine = bySkill.filter(function (r) { return r.isMe; })[0];
  assert.strictEqual(mine.uid, 'me', 'isMe 没跟着人走');
  assert.strictEqual(mine.rank, 3, '我的维度名次不对');
  assert.strictEqual(social.myRankOf(bySkill), 3);
  assert.deepStrictEqual(social.myRankOf(social.rankBoard(seed([row('x', 5), row('y', 6)]), 'power', '')), 0);
});

check('同值时排序稳定：关卡一样，战力高的在前', function () {
  const rows = seed([
    row('weak', 90, { sanxiu: 100 }),
    row('strong', 400, { sanxiu: 100 }),
  ]);
  const out = social.rankBoard(rows, 'skill', 'sanxiu');
  assert.strictEqual(out[0].uid, 'strong');
  assert.strictEqual(out[1].uid, 'weak');
});

check('老行没有 progress 不当场崩，各维度都当 0', function () {
  const rows = seed([row('old', 300), row('new', 100, { sanxiu: 30 })]);
  const bySkill = social.rankBoard(rows, 'skill', 'sanxiu');
  assert.strictEqual(bySkill[0].uid, 'new');
  assert.strictEqual(bySkill[1].metric, 0);
  // 空表与坏值都不抛异常。
  assert.deepStrictEqual(social.rankBoard(null, 'skill', 'sanxiu'), []);
  assert.strictEqual(social.metricOf({ progress: null }, 'skill', 'sanxiu'), 0);
  assert.strictEqual(social.metricOf({}, 'category', '心法'), 0);
});

check('重排不改原数组：主页与切磋页读的是同一份', function () {
  const rows = seed([
    row('a', 100, { sanxiu: 300 }),
    row('b', 500, { sanxiu: 10 }),
  ]);
  const before = rows.map(function (r) { return r.uid; });
  social.rankBoard(rows, 'skill', 'sanxiu');
  assert.deepStrictEqual(rows.map(function (r) { return r.uid; }), before, '榜单页把原始行改序了');
  assert.deepStrictEqual(rows.map(function (r) { return r.rank; }), [1, 2], '榜单页把原始行名次改了');
});

console.log('多维度仙榜断言全部通过：' + passed + ' 项');
