'use strict';

// 自创功法（番茄钟）的常驻断言：预计时长公式、章节推进、日志幂等与裁剪、对账、统计口径与存档归一。
const assert = require('assert');
const game = require('../utils/game.js');
const runtimeStore = require('../utils/focus-runtime.js');

let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log('OK  ' + name);
}

function at(y, m, d, h, mi) {
  return new Date(y, m - 1, d, h || 12, mi || 0, 0, 0).getTime();
}

function stateWithPlan(extra) {
  const s = game.createNewState();
  const res = game.savePlan(s, {
    name: '营养学入门',
    focusMin: 25,
    breakMin: 5,
    chapters: [
      { title: '基础', tomatoes: 2 },
      { title: '进阶', tomatoes: 3 },
    ],
  }, at(2026, 12, 1));
  assert.ok(res.ok, '建门失败');
  return { s: s, plan: res.plan };
}

check('存档默认带空 focus，老档读入补默认且不升版本', function () {
  const fresh = game.createNewState();
  assert.deepStrictEqual(fresh.focus, { plans: [], logs: [], pick: { tasks: [] } });
  const old = { version: game.SAVE_VERSION, skills: {} };
  const norm = game.normalizeState(old);
  assert.deepStrictEqual(norm.focus, { plans: [], logs: [], pick: { tasks: [] } });
  assert.strictEqual(norm.version, game.SAVE_VERSION);
});

check('新建功法：字段归一、默认值、软上限与更新保 id', function () {
  const s = game.createNewState();
  const r = game.savePlan(s, {
    name: '  营养学入门  ',
    focusMin: 25,
    breakMin: 5,
    chapters: [{ title: '基础', tomatoes: 2 }],
  }, 1000);
  assert.ok(r.ok && r.created);
  assert.strictEqual(r.plan.name, '营养学入门');
  assert.strictEqual(r.plan.mode, 'pomodoro');
  assert.strictEqual(r.plan.chapters.length, 1);
  assert.strictEqual('extra' in r.plan, false);

  const up = game.savePlan(s, {
    id: r.plan.id,
    name: '营养学进阶',
    focusMin: 30,
    breakMin: 10,
    chapters: [{ id: r.plan.chapters[0].id, title: '基础', tomatoes: 4 }],
  }, 2000);
  assert.ok(up.ok && !up.created);
  assert.strictEqual(up.plan.id, r.plan.id);
  assert.strictEqual(up.plan.createdAt, 1000);
  assert.strictEqual(up.plan.updatedAt, 2000);
  assert.strictEqual(up.plan.focusMin, 30);
  assert.strictEqual(s.focus.plans.length, 1);

  const bad = game.savePlan(s, { name: '   ', chapters: [{ title: 'a', tomatoes: 1 }] }, 3000);
  assert.strictEqual(bad.ok, false);
  assert.strictEqual(bad.msg, '先给功法起个名字');
});

check('预计时长：单章不含休息、总时长含轮间休息', function () {
  assert.strictEqual(game.estimateMinutes(2, 25, 5, false), 50);
  assert.strictEqual(game.estimateMinutes(7, 25, 5, true), 205);
  assert.strictEqual(game.formatEstimate(50), '约 50 分钟');
  assert.strictEqual(game.formatEstimate(60), '约 1 小时');
  assert.strictEqual(game.formatEstimate(205), '约 3 小时 25 分');
});

check('章节推进：按 chapterId 数完成轮，全做完回落最后一章加练', function () {
  const o = stateWithPlan();
  const plan = o.plan;
  const logs = [];
  const c1 = plan.chapters[0].id;
  const c2 = plan.chapters[1].id;
  logs.push({ planId: plan.id, chapterId: c1, result: 'done' });
  logs.push({ planId: plan.id, chapterId: c1, result: 'abandoned' });
  logs.push({ planId: plan.id, chapterId: c2, result: 'done' });

  let cur = game.currentChapter(plan, logs);
  assert.strictEqual(cur.index, 0);
  assert.strictEqual(cur.done, 1);
  assert.strictEqual(cur.overtime, false);

  logs.push({ planId: plan.id, chapterId: c1, result: 'done' });
  cur = game.currentChapter(plan, logs);
  assert.strictEqual(cur.index, 1);
  assert.strictEqual(cur.done, 1);

  for (let i = 0; i < 2; i += 1) logs.push({ planId: plan.id, chapterId: c2, result: 'done' });
  cur = game.currentChapter(plan, logs);
  assert.strictEqual(cur.index, 1);
  assert.strictEqual(cur.chapter.id, c2);
  assert.strictEqual(cur.overtime, true);
});

check('日志幂等、按 runId 去重、最多保留最近 300 条', function () {
  const s = game.createNewState();
  const base = { planId: 'own_x', planName: 'X', chapterId: 'ch_1', chapterTitle: '基础', scene: 'study', theme: 't', note: '', plannedSec: 1500, focusedSec: 1500, result: 'done' };
  const one = Object.assign({}, base, { id: 'run_a', startedAt: 1000, endedAt: 1510000, dayKey: '1970-01-01' });
  const r1 = game.appendFocusLog(s, one);
  assert.ok(r1.ok && !r1.duplicate);
  const r2 = game.appendFocusLog(s, one);
  assert.ok(r2.ok && r2.duplicate);
  assert.strictEqual(s.focus.logs.length, 1);

  for (let i = 0; i < 305; i += 1) {
    game.appendFocusLog(s, Object.assign({}, base, {
      id: 'run_' + i, startedAt: 1000 + i, endedAt: 1511000 + i, dayKey: '1970-01-01',
    }));
  }
  assert.strictEqual(s.focus.logs.length, 300);
  assert.strictEqual(s.focus.logs[0].id, 'run_5');
  assert.strictEqual(s.focus.logs[299].id, 'run_304');
});

check('对账：运行中 / 暂停 / 到点完成 / 休息 / 缺功法丢弃', function () {
  const o = stateWithPlan();
  const s = o.s;
  const plan = o.plan;
  const t0 = at(2026, 12, 16, 9, 0);
  const rt = game.createFocusRuntime(plan, plan.chapters[0], { scene: 'read', theme: '第一章' }, t0);
  assert.strictEqual(rt.plannedSec, 1500);
  assert.strictEqual(rt.endsAt, t0 + 1500 * 1000);

  let r = game.reconcileFocus(rt, s, t0 + 60 * 1000);
  assert.strictEqual(r.kind, 'running');
  assert.strictEqual(r.remainingMs, (1500 - 60) * 1000);

  const paused = Object.assign({}, rt, { status: 'paused', remainingMs: 600 * 1000 });
  r = game.reconcileFocus(paused, s, t0 + 999 * 1000);
  assert.strictEqual(r.kind, 'paused');
  assert.strictEqual(r.remainingMs, 600 * 1000);

  r = game.reconcileFocus(rt, s, t0 + 1501 * 1000);
  assert.strictEqual(r.kind, 'complete');
  assert.strictEqual(r.log.id, rt.runId);
  assert.strictEqual(r.log.result, 'done');
  assert.strictEqual(r.log.endedAt, rt.endsAt, '完成时刻应取理论到点时刻');
  assert.strictEqual(r.log.focusedSec, 1500);
  assert.strictEqual(r.log.dayKey, '2026-12-16');
  assert.strictEqual(r.log.scene, 'read');
  assert.strictEqual(r.log.theme, '第一章');

  const br = game.startBreakRuntime(rt, plan, t0 + 1600 * 1000);
  assert.strictEqual(br.phase, 'break');
  assert.strictEqual(br.plannedSec, 300);
  r = game.reconcileFocus(br, s, t0 + 1610 * 1000);
  assert.strictEqual(r.kind, 'breaking');
  r = game.reconcileFocus(br, s, t0 + 1600 * 1000 + 300 * 1000 + 1);
  assert.strictEqual(r.kind, 'break-over');

  const gone = Object.assign({}, rt, { planId: 'own_missing' });
  assert.strictEqual(game.reconcileFocus(gone, s, t0).kind, 'discard');
  const badChapter = Object.assign({}, rt, { chapterId: 'ch_missing' });
  assert.strictEqual(game.reconcileFocus(badChapter, s, t0).kind, 'discard');
});

check('放弃轮：已坐下的时间计入今日专注，但不计完成', function () {
  const o = stateWithPlan();
  const s = o.s;
  const t0 = at(2026, 12, 16, 9, 0);
  const rt = game.createFocusRuntime(o.plan, o.plan.chapters[0], { scene: 'study', theme: '' }, t0);
  const log = game.abandonFocusLog(rt, s, t0 + 10 * 60 * 1000);
  assert.strictEqual(log.result, 'abandoned');
  assert.strictEqual(log.focusedSec, 600);
  assert.strictEqual(log.endedAt, t0 + 10 * 60 * 1000);

  const paused = Object.assign({}, rt, { status: 'paused', remainingMs: 1500 * 1000 - 425 * 1000 });
  const log2 = game.abandonFocusLog(paused, s, t0 + 20 * 60 * 1000);
  assert.strictEqual(log2.focusedSec, 425, '暂停期间不该计入专注');

  const res = game.appendFocusLog(s, log);
  assert.ok(res.ok);
  const stats = game.computeFocusStats(s, o.plan.id, t0 + 30 * 60 * 1000);
  assert.strictEqual(stats.todayMin, 10);
  assert.strictEqual(stats.done, 0, '放弃轮不该增加累计番茄');
  assert.strictEqual(stats.streak, 0);
});

check('统计口径：连续天数从今天或昨天起数，断一天即断', function () {
  const o = stateWithPlan();
  const s = o.s;
  const plan = o.plan;
  const mk = function (id, day, sec, result) {
    return {
      id: id, planId: plan.id, planName: plan.name, chapterId: plan.chapters[0].id, chapterTitle: '基础',
      scene: 'study', theme: '', note: '', startedAt: at(2026, 12, day, 9), endedAt: at(2026, 12, day, 9, 25),
      plannedSec: 1500, focusedSec: sec, result: result, dayKey: '2026-12-' + (day < 10 ? '0' + day : day),
    };
  };
  game.appendFocusLog(s, mk('r14', 14, 1500, 'done'));
  game.appendFocusLog(s, mk('r15', 15, 1500, 'done'));
  game.appendFocusLog(s, mk('r16', 16, 1500, 'done'));
  game.appendFocusLog(s, mk('r12', 12, 1500, 'done'));
  game.appendFocusLog(s, mk('r16b', 16, 300, 'abandoned'));

  const today = at(2026, 12, 16, 20);
  let st = game.computeFocusStats(s, plan.id, today);
  assert.strictEqual(st.streak, 3, '14/15/16 三天应连续');
  assert.strictEqual(st.todayMin, 30, '今日专注应含放弃轮');
  assert.strictEqual(st.done, 4);
  assert.strictEqual(st.chapterIndex, 1, '第一章 2 个已满，推进到第二章');

  // 今天还没完成，但从昨天起有连续记录
  const s2 = game.createNewState();
  const p2 = game.savePlan(s2, { name: 'A', focusMin: 25, breakMin: 5, chapters: [{ title: '一', tomatoes: 1 }] }, 1).plan;
  game.appendFocusLog(s2, mk('y15', 15, 1500, 'done'));
  game.appendFocusLog(s2, Object.assign(mk('y15b', 15, 1500, 'done'), { planId: p2.id }));
  game.appendFocusLog(s2, Object.assign(mk('y14', 14, 1500, 'done'), { planId: p2.id }));
  const st2 = game.computeFocusStats(s2, p2.id, today);
  assert.strictEqual(st2.streak, 2, '今天未完成时从昨天起数');
});

check('删除功法连带删除它的记录', function () {
  const o = stateWithPlan();
  const s = o.s;
  const t0 = at(2026, 12, 16, 9, 0);
  const rt = game.createFocusRuntime(o.plan, o.plan.chapters[0], { scene: 'study', theme: 'x' }, t0);
  game.appendFocusLog(s, game.abandonFocusLog(rt, s, t0 + 60000));
  game.appendFocusLog(s, Object.assign(game.abandonFocusLog(rt, s, t0 + 60000), { id: 'run_other', planId: 'own_other' }));
  assert.strictEqual(s.focus.logs.length, 2);
  const r = game.removePlan(s, o.plan.id);
  assert.ok(r.ok);
  assert.strictEqual(s.focus.plans.length, 0);
  assert.strictEqual(s.focus.logs.length, 1);
  assert.strictEqual(s.focus.logs[0].planId, 'own_other');
});

check('归一化：脏字段夹取、未知字段丢弃、坏日志丢弃、日志裁到 300', function () {
  const logs = [];
  for (let i = 0; i < 305; i += 1) {
    logs.push({
      id: 'run_' + i, planId: 'own_x', planName: 'X', chapterId: 'ch_1', chapterTitle: '基础',
      scene: 'weird', theme: 'a'.repeat(60), note: 'n'.repeat(700),
      startedAt: 1000 + i, endedAt: 2000 + i, plannedSec: 1500, focusedSec: 999999,
      result: 'done', dayKey: 'bad-key', junk: true,
    });
  }
  logs.push({ id: 'run_noplan', startedAt: 1000, result: 'done' });
  logs.push({ id: 'run_badresult', planId: 'own_x', startedAt: 1000, result: 'weird' });
  const raw = {
    focus: {
      plans: [{
        id: 'own_x', name: '  营养  ', focusMin: 999, breakMin: -3, mode: 'other',
        chapters: [{ id: 'ch_1', title: '', tomatoes: 99, junk: 1 }],
        createdAt: 100, updatedAt: 200, extra: 'drop',
      }],
      logs: logs,
    },
  };
  const s = game.normalizeState(raw);
  assert.strictEqual(s.focus.plans.length, 1);
  const p = s.focus.plans[0];
  assert.strictEqual(p.name, '营养');
  assert.strictEqual(p.focusMin, 90);
  assert.strictEqual(p.breakMin, 1);
  assert.strictEqual(p.mode, 'pomodoro');
  assert.strictEqual(p.chapters[0].title, '第 1 章');
  assert.strictEqual(p.chapters[0].tomatoes, 20);
  assert.strictEqual('extra' in p, false);
  assert.strictEqual(s.focus.logs.length, 300);
  const l = s.focus.logs[299];
  assert.strictEqual(l.id, 'run_304');
  assert.strictEqual(l.scene, 'study');
  assert.strictEqual(l.theme.length, 40);
  assert.strictEqual(l.note.length, 500);
  assert.strictEqual(l.focusedSec, 1500);
  assert.strictEqual(l.dayKey.length, 10);
  assert.strictEqual('junk' in l, false);
});

check('运行态本机存储：读 / 写 / 清', function () {
  const map = {};
  const prev = global.wx;
  global.wx = {
    getStorageSync: function (k) { return map[k]; },
    setStorageSync: function (k, v) { map[k] = v; },
    removeStorageSync: function (k) { delete map[k]; },
  };
  try {
    assert.strictEqual(runtimeStore.read(), null);
    runtimeStore.write({ runId: 'run_1', planId: 'own_x' });
    assert.strictEqual(runtimeStore.read().runId, 'run_1');
    assert.strictEqual(map[runtimeStore.KEY].planId, 'own_x');
    runtimeStore.clear();
    assert.strictEqual(runtimeStore.read(), null);
  } finally {
    if (prev === undefined) delete global.wx;
    else global.wx = prev;
  }
});

// ---------- 任务推荐：任务取自自创功法，频率决定什么时候该做 ----------

function planState(list, now) {
  const s = game.createNewState();
  const ts = now || at(2026, 12, 1);
  const out = [];
  for (let i = 0; i < list.length; i += 1) {
    const r = game.savePlan(s, Object.assign({
      focusMin: 25,
      breakMin: 5,
      chapters: [{ id: 'ch_1', title: '第 1 章', tomatoes: 1 }],
    }, list[i]), ts + i);
    assert.ok(r.ok, '建自创功法失败：' + JSON.stringify(list[i]));
    out.push(r.plan);
  }
  return { s: s, plans: out };
}

function dayKeyOf(ts) {
  const d = new Date(ts);
  const p = function (n) { return n < 10 ? '0' + n : '' + n; };
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

function mkLog(plan, ts, sec, result, scene) {
  return {
    id: 'run_' + plan.id + '_' + ts,
    planId: plan.id, planName: plan.name,
    chapterId: plan.chapters[0].id, chapterTitle: plan.chapters[0].title,
    scene: scene || 'study', theme: plan.chapters[0].title, note: '',
    startedAt: ts, endedAt: ts + sec * 1000,
    plannedSec: sec, focusedSec: sec,
    result: result || 'done', dayKey: dayKeyOf(ts),
  };
}

check('频率归一化与匹配：每天时段、每周周几、每月几号、指定年月日与不限', function () {
  const norm = game.normalizeSchedule({
    kind: 'weekly', days: [7, 3, 3, 9, 0], startMin: 540, endMin: 660, junk: 1,
  });
  assert.deepStrictEqual(norm, { kind: 'weekly', days: [3, 7], startMin: 540, endMin: 660, date: '' });
  assert.strictEqual('junk' in norm, false);
  assert.strictEqual(game.scheduleText(norm), '每周三、日 09:00–11:00');
  assert.strictEqual(game.scheduleText({ kind: 'any' }), '不限时间');
  assert.strictEqual(game.scheduleText({ kind: 'daily', startMin: 0, endMin: 1440 }), '每天');
  assert.strictEqual(game.scheduleText({ kind: 'monthly', days: [1, 15] }), '每月1、15号');
  assert.strictEqual(game.scheduleText({ kind: 'once', date: '2026-12-25' }), '2026年12月25日 全天');
  // 起止倒挂退回全天，未知类型退回 any。
  assert.deepStrictEqual(game.normalizeSchedule({ kind: 'daily', startMin: 660, endMin: 540 }),
    { kind: 'daily', days: [], startMin: 0, endMin: 1440, date: '' });
  assert.strictEqual(game.normalizeSchedule({ kind: 'nope' }).kind, 'any');

  // 2026-12-23 是周三 10:00。
  const wed10 = at(2026, 12, 23, 10, 0);
  const wed11 = at(2026, 12, 23, 11, 30);
  const thu10 = at(2026, 12, 24, 10, 0);
  const daily = { kind: 'daily', startMin: 540, endMin: 660 };
  assert.strictEqual(game.scheduleMatch(daily, wed10).status, 'hit');
  assert.strictEqual(game.scheduleMatch(daily, wed11).status, 'passed');
  assert.strictEqual(game.scheduleMatch(daily, wed11).hit, false);
  assert.strictEqual(game.scheduleMatch({ kind: 'daily', startMin: 630, endMin: 660 }, wed10).status, 'waiting');
  assert.strictEqual(game.scheduleMatch({ kind: 'daily', startMin: 630, endMin: 660 }, wed10).hit, false);
  assert.strictEqual(game.scheduleMatch({ kind: 'daily', startMin: 630, endMin: 660 }, at(2026, 12, 23, 10, 30)).status, 'hit');

  const weekly = { kind: 'weekly', days: [3], startMin: 540, endMin: 660 };
  assert.strictEqual(game.scheduleMatch(weekly, wed10).status, 'hit');
  assert.strictEqual(game.scheduleMatch(weekly, thu10).status, 'other-day');
  const monthly = { kind: 'monthly', days: [23] };
  assert.strictEqual(game.scheduleMatch(monthly, wed10).status, 'hit');
  assert.strictEqual(game.scheduleMatch(monthly, thu10).status, 'other-day');
  const once = { kind: 'once', date: '2026-12-23', startMin: 540, endMin: 660 };
  assert.strictEqual(game.scheduleMatch(once, wed10).status, 'hit');
  assert.strictEqual(game.scheduleMatch({ kind: 'once', date: '2026-12-24' }, wed10).status, 'other-day');
  assert.strictEqual(game.scheduleMatch({ kind: 'once', date: '2026-12-22' }, wed10).status, 'expired');
  assert.strictEqual(game.scheduleMatch({ kind: 'any' }, wed10).status, 'any');
  assert.strictEqual(game.scheduleMatch({ kind: 'any' }, wed10).hit, true);
});

check('自创功法频率落存档与校验：老档补 any、指定重复日与日期必填', function () {
  const ts = at(2026, 12, 23, 9, 0);
  const o = planState([
    { name: '晨读', schedule: { kind: 'daily', startMin: 540, endMin: 660 } },
    { name: '无频率' },
  ], ts);
  assert.deepStrictEqual(o.plans[0].schedule,
    { kind: 'daily', days: [], startMin: 540, endMin: 660, date: '' });
  assert.deepStrictEqual(o.plans[1].schedule,
    { kind: 'any', days: [], startMin: 0, endMin: 1440, date: '' });

  const base = { name: '周报', chapters: [{ id: 'ch_1', title: '第 1 章', tomatoes: 1 }] };
  assert.strictEqual(game.validatePlan(Object.assign({}, base, {
    schedule: { kind: 'weekly', days: [] },
  })).ok, false);
  assert.strictEqual(game.validatePlan(Object.assign({}, base, {
    schedule: { kind: 'monthly', days: [] },
  })).ok, false);
  assert.strictEqual(game.validatePlan(Object.assign({}, base, {
    schedule: { kind: 'once', date: '' },
  })).ok, false);
  assert.strictEqual(game.validatePlan(Object.assign({}, base, {
    schedule: { kind: 'once', date: '2026-12-25', startMin: 540, endMin: 600 },
  })).ok, true);

  const saved = game.savePlan(o.s, Object.assign({}, base, {
    schedule: { kind: 'once', date: '2026-12-25', startMin: 540, endMin: 600 },
  }), ts + 1000);
  assert.ok(saved.ok);
  assert.strictEqual(game.focusPlanOf(o.s, saved.plan.id).schedule.date, '2026-12-25');

  // 老档单独配过的任务池一次性迁成自创功法，pick.tasks 清空后不会重复迁移。
  const legacy = game.normalizeState({
    version: game.SAVE_VERSION, skills: {},
    focus: {
      plans: [], logs: [],
      pick: {
        tasks: [
          { id: 'task_a', title: '  读二十页书  ', focusMin: 30, daily: true, createdAt: 1000 },
          { id: 'task_b', title: '写周报', focusMin: 25, daily: false, createdAt: 2000 },
          { id: 'task_c', title: '   ' },
        ],
      },
    },
  });
  assert.strictEqual(legacy.focus.plans.length, 2);
  assert.strictEqual(legacy.focus.plans[0].name, '读二十页书');
  assert.strictEqual(legacy.focus.plans[0].focusMin, 30);
  assert.strictEqual(legacy.focus.plans[0].schedule.kind, 'daily');
  assert.strictEqual(legacy.focus.plans[0].chapters[0].title, '读二十页书');
  assert.strictEqual(legacy.focus.plans[1].schedule.kind, 'any');
  assert.deepStrictEqual(legacy.focus.pick, { tasks: [] });
  const again = game.normalizeState(legacy);
  assert.strictEqual(again.focus.plans.length, 2, '迁移被重复执行了');
});

check('任务推荐排序：频率命中优先、今天做过沉底、没做过靠前', function () {
  const fixed = function () { return 0.5; };
  // 2026-12-23 周三 10:00：A 每天 09:00–11:00、B 每周三、C 不限时间。
  const o = planState([
    { name: '晨读', schedule: { kind: 'daily', startMin: 540, endMin: 660 } },
    { name: '周报', schedule: { kind: 'weekly', days: [3], startMin: 540, endMin: 660 } },
    { name: '随手整理' },
  ], at(2026, 12, 20, 9, 0));
  const s = o.s;
  const A = o.plans[0];
  const B = o.plans[1];
  const C = o.plans[2];
  const day = at(2026, 12, 23, 10, 0);

  // 具体频率比不限时间更优先（同为命中且都没做过时，每周三压过每天）。
  let r = game.recommendPick(s, { now: day, rng: fixed });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.plan.id, B.id);
  assert.strictEqual(r.reason, 'schedule');
  assert.strictEqual(r.scheduleText, '每周三 09:00–11:00');

  // 做完 B：晨读仍在窗口内，压过不限时间的 C。
  game.appendFocusLog(s, mkLog(B, day, 25 * 60, 'done', 'work'));
  const t1 = day + 30 * 60000;
  r = game.recommendPick(s, { now: t1, rng: fixed });
  assert.strictEqual(r.plan.id, A.id, '每天时段命中时没压过不限时间');
  assert.strictEqual(r.reason, 'schedule');

  // 窗口过了（11:30）：A、B 频率都不命中，轮到不限时间的 C。
  const t2 = at(2026, 12, 23, 11, 30);
  r = game.recommendPick(s, { now: t2, rng: fixed });
  assert.strictEqual(r.plan.id, C.id, '频率过了还没切到不限时间的功法');
  assert.strictEqual(r.reason, 'never');

  // 三件今天都做完：仍能给出东西，并标明 todayDone。
  game.appendFocusLog(s, mkLog(A, day, 25 * 60, 'done', 'read'));
  game.appendFocusLog(s, mkLog(C, t2, 25 * 60, 'done', 'study'));
  const t3 = t2 + 30 * 60000;
  r = game.recommendPick(s, { now: t3, rng: fixed });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.doneToday, true, '全做完时没有退回已做完的功法');
  assert.strictEqual(r.reason, 'done');
});

check('任务推荐排序：久未做靠前、换推荐避开已看过的、空池返回 empty', function () {
  const fixed = function () { return 0.5; };
  const o = planState([
    { name: '五天前做过' },
    { name: '昨天做过' },
  ], at(2026, 12, 1, 9, 0));
  const s = o.s;
  const A = o.plans[0];
  const B = o.plans[1];
  const now = at(2026, 12, 12, 10, 0);
  game.appendFocusLog(s, mkLog(A, at(2026, 12, 7, 9, 0), 1500, 'done', 'study'));
  game.appendFocusLog(s, mkLog(B, at(2026, 12, 11, 9, 0), 1500, 'done', 'work'));

  let r = game.recommendPick(s, { now: now, rng: fixed });
  assert.strictEqual(r.plan.id, A.id, '五天没做的没排在昨天做过的前面');
  assert.strictEqual(r.reason, 'overdue');
  assert.strictEqual(r.days, 5);

  // 换推荐：把 A 排除掉 → 落到 B；再换（A、B 都看过）→ 回到 A，不会卡死。
  r = game.recommendPick(s, { now: now, rng: fixed, exclude: [A.id] });
  assert.strictEqual(r.plan.id, B.id);
  r = game.recommendPick(s, { now: now, rng: fixed, exclude: [A.id, B.id], avoid: B.id });
  assert.strictEqual(r.plan.id, A.id);

  // 只有一门功法：排除后仍然给出它，页面以「没别的可换」提示。
  const one = planState([{ name: '唯一一件' }], at(2026, 12, 1, 9, 0));
  const only = one.plans[0];
  r = game.recommendPick(one.s, { now: now, rng: fixed, exclude: [only.id], avoid: only.id });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.plan.id, only.id);

  // 同场景降档：今天做过 work，同为 work 的 V 比今天没碰过场景的 U 低一档。
  const d = planState([
    { name: '工作甲' }, { name: '工作乙' }, { name: '阅读' },
  ], at(2026, 12, 1, 9, 0));
  const W = d.plans[0];
  const V = d.plans[1];
  const U = d.plans[2];
  // V 上次也是 work，U 上次是 read；今天做过 work 后，V 应比 U 低一档。
  game.appendFocusLog(d.s, mkLog(U, at(2026, 12, 11, 9, 0), 1500, 'done', 'read'));
  game.appendFocusLog(d.s, mkLog(V, at(2026, 12, 11, 9, 0), 1500, 'done', 'work'));
  game.appendFocusLog(d.s, mkLog(W, now, 1500, 'done', 'work'));
  r = game.recommendPick(d.s, { now: now + 60 * 60000, rng: fixed });
  assert.strictEqual(r.plan.id, U.id, '今天做过 work 后没有把同场景的 work 功法降档');
  assert.ok(r.plan.id !== V.id);

  // 空功法列表：明确返回 empty，不抛错。
  assert.deepStrictEqual(game.recommendPick(game.createNewState(), { now: now }), { ok: false, reason: 'empty' });
});

check('任务推荐今日已做：只算现存功法的完成轮、同一门多轮算一件、分钟按轮向下取整', function () {
  const o = planState([
    { name: '读二十页书' },
    { name: '写周报' },
  ], at(2026, 12, 1, 9, 0));
  const s = o.s;
  const A = o.plans[0];
  const B = o.plans[1];
  const today = at(2026, 12, 15, 9, 0);
  const yest = at(2026, 12, 14, 9, 0);
  const mk = function (id, plan, ts, sec, result, scene) {
    const l = mkLog(plan, ts, sec, result, scene);
    l.id = id;
    return l;
  };
  game.appendFocusLog(s, mk('run_a1', A, today, 1500, 'done'));
  game.appendFocusLog(s, mk('run_a2', A, today + 3600000, 899, 'done'));   // 14.98 分 → 14
  game.appendFocusLog(s, mk('run_b1', B, today + 7200000, 600, 'done'));
  game.appendFocusLog(s, mk('run_a3', A, today + 9000000, 900, 'abandoned')); // 放弃不计入今日已做
  game.appendFocusLog(s, mk('run_old', A, yest, 1500, 'done'));
  // 已删除功法（不在 plans 里）的完成轮不算今日已做。
  game.appendFocusLog(s, {
    id: 'run_own', planId: 'own_x', planName: '某门', chapterId: 'ch_1', chapterTitle: '第一章',
    scene: 'study', theme: '第一章', note: '', startedAt: today + 600000, endedAt: today + 2100000,
    plannedSec: 1500, focusedSec: 1500, result: 'done', dayKey: dayKeyOf(today),
  });

  const todayView = game.pickToday(s, today + 10000000);
  assert.strictEqual(todayView.rounds, 3, '今日已做的轮数不对（放弃轮与已删功法不该算）');
  assert.strictEqual(todayView.tasks, 2, '同一门功法两轮只算一件');
  assert.strictEqual(todayView.minutes, 25 + 14 + 10, '分钟应按轮向下取整后相加');
  assert.strictEqual(todayView.list.length, 3);
  assert.strictEqual(todayView.list[0].id, 'run_a1');
  assert.strictEqual(todayView.list[2].id, 'run_b1');
  assert.strictEqual(todayView.list[0].title, '读二十页书', '今日已做该显示功法名而非章节名');

  // 今天两门都做完了：推荐仍给出其中一门，且标明今天已做过。
  const r = game.recommendPick(s, { now: today + 10000000, rng: function () { return 0.5; } });
  assert.strictEqual(r.ok, true);
  assert.ok(r.plan.id === A.id || r.plan.id === B.id);
  assert.strictEqual(r.doneToday, true);
});

console.log('自创功法（番茄钟）断言全部通过：' + passed + ' 项');
