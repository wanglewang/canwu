'use strict';

// 阶段 1/6 断言 S1–S11：道统分值、合计上限、纯函数性、重复零增量、容错与归一化幂等。
// 零依赖，直接 node tests/sect.test.js 即可跑。
const assert = require('assert');
const game = require('../utils/game.js');
const sectData = require('../data/sect.js');
const skillData = require('../data/skills.js');
const levels = require('../data/levels.js');

const DAO = sectData.DAO;
const SKILL_IDS = skillData.SKILLS.map(function (s) { return s.id; });
const SECRET_IDS = ['m1', 'm2', 'm3'];
const OPP_IDS = ['zhaoyan', 'zhouchu', 'qingli', 'liuhan', 'puppet', 'xueshou', 'xuanzhen'];

let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log('OK  ' + name);
}

function deepFreeze(obj) {
  if (!obj || typeof obj !== 'object' || Object.isFrozen(obj)) return obj;
  Object.keys(obj).forEach(function (k) { deepFreeze(obj[k]); });
  return Object.freeze(obj);
}

function makeState(opts) {
  const o = opts || {};
  const skills = {};
  SKILL_IDS.forEach(function (id) {
    skills[id] = { unlocked: true, cleared: 0, onboarded: false, teachSeen: [false, false, false, false, false], lastAt: 0 };
  });
  const cleared = o.cleared || {};
  Object.keys(cleared).forEach(function (id) { skills[id].cleared = cleared[id]; });
  return {
    version: 10,
    worldId: 'xian',
    realmIndex: o.realmIndex || 0,
    skills: skills,
    resources: { qi: 160, stone: 15 },
    defeated: o.defeated ? o.defeated.slice() : [],
    gifts: {},
    titles: [],
    log: [],
    daily: { date: '2026-12-24', count: 0, claimed: false, battleWins: 0, questClaimed: false, duelWins: 0 },
    lastSeen: 1700000000000,
  };
}

function allSkills(cleared) {
  const out = {};
  SKILL_IDS.forEach(function (id) { out[id] = cleared; });
  return out;
}

// S1：DAO 各档分值与 21-sect.md §3 逐项相等
check('S1 DAO 各档分值与规格 §3 逐项相等', function () {
  assert.deepStrictEqual(DAO.skill, { entry: 2, minor: 6, major: 18, full: 45, perfect: 100 });
  assert.deepStrictEqual(DAO.realm, [20, 40, 70]);
  assert.deepStrictEqual(DAO.secret, { m1: 4, m2: 10, m3: 20, m4: 40 });
  assert.deepStrictEqual(DAO.opponent, { zhaoyan: 3, zhouchu: 6, qingli: 9, liuhan: 13, puppet: 18, xueshou: 26, xuanzhen: 40 });
  assert.deepStrictEqual(levels.STAGE_GATES, [10, 50, 200, 500, 1000], '段界真源变了，道统阈值需复核');
});

// S2：判定池 2502 与展示总量 2542
check('S2 判定池 2502、含洞天展示总量 2542', function () {
  const max = makeState({
    cleared: allSkills(1000),
    realmIndex: 3,
    defeated: SECRET_IDS.concat(OPP_IDS),
  });
  assert.strictEqual(game.daoScore(max), 2502, '不含洞天的全里程碑合计不是 2502');
  max.defeated.push('m4');
  assert.strictEqual(game.daoScore(max), 2542, '加洞天首过 40 后的展示总量不是 2542');
});

// S3：单门累计 2 / 8 / 26 / 71 / 171，十三门满为 2223
check('S3 单门五档累计与十三门满值', function () {
  const gates = [10, 50, 200, 500, 1000];
  const expect = [2, 8, 26, 71, 171];
  gates.forEach(function (gate, i) {
    const s = makeState({ cleared: { zhen: gate } });
    assert.strictEqual(game.daoScore(s), expect[i], 'cleared=' + gate + ' 的单门道统不等于 ' + expect[i]);
  });
  assert.strictEqual(game.daoScore(makeState({ cleared: allSkills(1000) })), 171 * 13);
  assert.strictEqual(171 * 13, 2223);
});

// S4：纯函数，resources 任意、深冻结不抛错、入参不变
check('S4 纯函数：不读资源、不写入参、深冻结安全', function () {
  const s = makeState({ cleared: { zhen: 200 }, realmIndex: 2, defeated: ['m1', 'zhaoyan'] });
  const before = JSON.stringify(s);
  const base = game.daoScore(s);
  const rich = JSON.parse(before);
  rich.resources = { qi: 1e9, stone: -999 };
  assert.strictEqual(game.daoScore(rich), base, '道统受 resources 影响');
  const frozen = deepFreeze(JSON.parse(before));
  assert.strictEqual(game.daoScore(frozen), base);
  assert.strictEqual(game.daoItems(frozen).length, game.daoItems(s).length);
  assert.strictEqual(JSON.stringify(s), before, '调用后入参被改动');
});

// S5：重复行为零增量
check('S5 重复行为零增量', function () {
  const s = makeState({ cleared: { zhen: 1000 }, defeated: ['zhaoyan', 'zhaoyan', 'm1', 'm1'] });
  assert.strictEqual(game.daoScore(s), 171 + 3 + 4);
  assert.strictEqual(game.daoScore(s), game.daoScore(s), '同档连调两次结果不等');
  assert.strictEqual(game.daoItems(s).filter(function (it) { return it.refId === 'zhaoyan'; }).length, 1);
  assert.strictEqual(game.daoItems(s).filter(function (it) { return it.kind === 'skill'; }).length, 5);
});

// S6：容错，缺字段与未知 id 不抛错
check('S6 容错：缺字段、未知功法与挑战 id、境界越界', function () {
  assert.deepStrictEqual(game.daoItems(null), []);
  assert.deepStrictEqual(game.daoItems({}), []);
  assert.strictEqual(game.daoScore({}), 0);
  assert.strictEqual(game.daoScore({ skills: { unknown_skill: { cleared: 1000 } }, defeated: ['unknown_npc'] }), 0);
  assert.strictEqual(game.daoScore(makeState({ realmIndex: 99, defeated: ['m1', 'unknown_secret'] })), 20 + 40 + 70 + 4);
});

// S7：五对段界只差一档
check('S7 五对段界只差一档', function () {
  const pairs = [[9, 10, 2], [49, 50, 6], [199, 200, 18], [499, 500, 45], [999, 1000, 100]];
  pairs.forEach(function (p) {
    const lo = game.daoScore(makeState({ cleared: { zhen: p[0] } }));
    const hi = game.daoScore(makeState({ cleared: { zhen: p[1] } }));
    assert.strictEqual(hi - lo, p[2], p[0] + '→' + p[1] + ' 的增量不等于 ' + p[2]);
  });
});

// S8：五组手算样本
check('S8 五组手算样本与 daoScore 相等', function () {
  const cases = [
    { name: '新档', s: makeState(), want: 0 },
    {
      name: '二级典型',
      s: makeState({ cleared: { zhen: 10, tuna: 10, lingqi: 10, sanxiu: 10, shudu: 10, heyuan: 10 }, realmIndex: 1, defeated: ['m1', 'zhaoyan', 'zhouchu'] }),
      want: 12 + 4 + 9 + 20,
    },
    {
      name: '三级典型',
      s: makeState({ cleared: { taixu: 50, tuna: 50, lingqi: 50, sanxiu: 50, shudu: 50, heyuan: 50, shumu: 50, rongdao: 50, tuisuo: 50, zeda: 50, jingxin: 50 }, realmIndex: 2, defeated: ['m1', 'zhaoyan', 'zhouchu', 'qingli', 'liuhan'] }),
      want: 88 + 4 + 31 + 60,
    },
    {
      name: '四级典型',
      s: makeState({ cleared: allSkillsExcept(['zhen'], 200), realmIndex: 2, defeated: SECRET_IDS.concat(OPP_IDS.slice(0, 5)) }),
      want: 312 + 34 + 49 + 60,
    },
    {
      name: '五级典型',
      s: makeState({ cleared: Object.assign(allSkills(200), { zhen: 500, tuna: 500, lingqi: 500, sanxiu: 500, shudu: 500, heyuan: 500, shumu: 500, rongdao: 500, tuisuo: 500, zeda: 500 }), realmIndex: 3, defeated: SECRET_IDS.concat(OPP_IDS) }),
      want: 710 + 78 + 34 + 115 + 130,
    },
  ];
  assert.strictEqual(SKILL_IDS.length, 13);
  cases.forEach(function (c) { assert.strictEqual(game.daoScore(c.s), c.want, c.name + ' 手算不符'); });
});

function allSkillsExcept(exclude, cleared) {
  const out = {};
  SKILL_IDS.forEach(function (id) { if (exclude.indexOf(id) < 0) out[id] = cleared; });
  return out;
}

// S9：归一化幂等，四份完整旧档归一化前后道统不降不减
check('S9 归一化幂等，四份完整旧档前后道统相等', function () {
  const fixtures = [
    makeState(),
    makeState({ cleared: { zhen: 10, tuna: 10 }, realmIndex: 1, defeated: ['m1'] }),
    makeState({ cleared: allSkills(200), realmIndex: 2, defeated: SECRET_IDS.concat(OPP_IDS.slice(0, 5)) }),
    makeState({ cleared: allSkills(1000), realmIndex: 3, defeated: SECRET_IDS.concat(['m4']).concat(OPP_IDS) }),
  ];
  fixtures.forEach(function (raw, i) {
    assert.strictEqual(game.daoScore(raw), game.daoScore(game.normalizeState(raw)), '旧档 ' + i + ' 归一化后道统变了');
    const once = game.normalizeState(raw);
    const twice = game.normalizeState(once);
    assert.deepStrictEqual(twice, once, '旧档 ' + i + ' 二次归一化不幂等');
  });
});

// S10：脏值按夹取后手算，且不超过展示上限
check('S10 脏值不降分也不抛错，按夹取结果计分', function () {
  const dirty = makeState({ cleared: { zhen: -5, tuna: 1001, lingqi: 'abc', sanxiu: NaN }, realmIndex: 1.9, defeated: ['m1', 'm1', 123, null, 'bogus'] });
  const clean = makeState({ cleared: { tuna: 1000 }, realmIndex: 1, defeated: ['m1'] });
  assert.strictEqual(game.daoScore(dirty), game.daoScore(clean), '脏值等于按夹取后的干净档');
  assert.ok(game.daoScore(dirty) <= 2542);
  assert.strictEqual(game.daoScore(makeState({ realmIndex: -1 })), 0);
  assert.strictEqual(game.daoScore(makeState({ realmIndex: 9 })), 130, '越界境界应夹到元婴');
});

// S11：缺字段按 0 补齐，调用不改入参
check('S11 缺字段按 0 补齐，不误算也不写 state', function () {
  const partial = {
    skills: {
      zhen: { cleared: 200 },
      jingxin: { cleared: 50, unlocked: false },
      unknown_skill: { cleared: 1000 },
      tuna: {},
    },
    defeated: ['zhaoyan', 42],
  };
  const before = JSON.stringify(partial);
  assert.strictEqual(game.daoScore(deepFreeze(partial)), 26 + 8 + 3, '缺字段档的手算值不符');
  assert.strictEqual(JSON.stringify(partial), before, '缺字段档被写入');
  assert.strictEqual(game.daoScore({ skills: { zhen: { cleared: 200 } } }), 26);
});

// S12：秘境道统的真实来源是 battle() 首通写入的 state.defeated（与对手首胜同一字段）
check('S12 真实战斗写入 defeated：未通关、三处秘境首通、重复通关与未知 id', function () {
  const empty = game.createNewState();
  assert.strictEqual(game.daoScore(empty), 0, '未通关秘境却有秘境道统');
  assert.strictEqual(game.daoItems(empty).filter(function (it) { return it.kind === 'secret'; }).length, 0);

  const s = game.createNewState();
  s.realmIndex = 3;
  SKILL_IDS.forEach(function (id) { s.skills[id].cleared = 500; });
  s.resources.qi = 1000;
  assert.strictEqual(game.daoScore(s), 13 * 71 + 130, '战斗前的功法与境界基底不符');

  const origRandom = Math.random;
  Math.random = function () { return 0.5; };
  try {
    [['m1', 4], ['m2', 10], ['m3', 20]].forEach(function (pair) {
      const before = game.daoScore(s);
      const first = game.battle(s, pair[0], []);
      assert.strictEqual(first.ok, true, pair[0] + ' 战斗结算失败');
      assert.strictEqual(first.win, true, pair[0] + ' 未能获胜');
      assert.strictEqual(first.firstClear, true, pair[0] + ' 未判为首通');
      assert.ok(s.defeated.indexOf(pair[0]) >= 0, pair[0] + ' 未写入 defeated');
      assert.strictEqual(game.daoScore(s) - before, pair[1], pair[0] + ' 首通道统增量不是 ' + pair[1]);

      const afterFirst = game.daoScore(s);
      const again = game.battle(s, pair[0], []);
      assert.strictEqual(again.firstClear, false, pair[0] + ' 重复通关被当成首通');
      assert.strictEqual(game.daoScore(s), afterFirst, pair[0] + ' 重复通关增加了道统');
    });
    const withUnknown = JSON.parse(JSON.stringify(s));
    withUnknown.defeated.push('m_unknown');
    assert.strictEqual(game.daoScore(withUnknown), game.daoScore(s), '未知秘境 id 产生了道统');
  } finally {
    Math.random = origRandom;
  }
});

// S13：洞天首通 +40 只影响展示总量，不改变五级判定池 2502 的口径
check('S13 洞天首通 +40 与判定池 2502 口径分离', function () {
  const op = require('../data/opponents.js');
  assert.strictEqual(op.getChallenge('m4'), null, '洞天挑战按阶段 3 才接入，阶段 1 不改秘境业务表');

  const full = game.createNewState();
  full.realmIndex = 3;
  SKILL_IDS.forEach(function (id) { full.skills[id].cleared = 1000; });
  full.defeated = SECRET_IDS.concat(OPP_IDS);
  assert.strictEqual(game.daoScore(full), 2502, '不含洞天的判定池不是 2502');
  assert.ok(game.daoScore(full) >= 900, '判定池本身应足以越过五级门槛 900');

  // 阶段 3 接入 m4 后，battle() 首通写入 defeated 的正是 'm4'；此处用同款存档状态验证道统读数
  full.defeated.push('m4');
  assert.strictEqual(game.daoScore(full), 2542, '含洞天的展示总量不是 2542');
  assert.strictEqual(game.daoScore(full) - 2502, 40, '洞天首通不是 +40');
});

// S14：DAO 秘境键与真实挑战 id 对齐
check('S14 DAO 秘境键与真实挑战 id 对齐', function () {
  const op = require('../data/opponents.js');
  const realSecrets = op.SECRET_REALMS.map(function (c) { return c.id; });
  assert.deepStrictEqual(realSecrets, ['m1', 'm2', 'm3']);
  assert.deepStrictEqual(Object.keys(DAO.secret).slice(0, 3), realSecrets);
  assert.strictEqual(DAO.secret.m4, 40);
});

console.log('\n阶段 1 道统断言全部通过（' + passed + ' 组）');
