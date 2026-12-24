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
  // 休息步进必须在真源里有定义，草稿里的 null 也要回到默认休息时长而不是 NaN。
  assert.ok(Number.isInteger(game.FOCUS_LIMITS.breakStep) && game.FOCUS_LIMITS.breakStep > 0);
  const nilBreak = game.savePlan(game.createNewState(), {
    name: '休息缺省', breakMin: null, chapters: [{ title: '一', tomatoes: 1 }],
  }, 4000);
  assert.strictEqual(nilBreak.plan.breakMin, game.FOCUS_LIMITS.breakDefault);
  assert.strictEqual(game.FOCUS_LIMITS.breakMin, 0, '休息时长下限应放开到 0 分钟');
  const zeroBreak = game.savePlan(game.createNewState(), {
    name: '不休息', breakMin: 0, chapters: [{ title: '一', tomatoes: 1 }],
  }, 4000);
  assert.strictEqual(zeroBreak.plan.breakMin, 0);
  assert.strictEqual(game.startBreakRuntime({}, zeroBreak.plan, 4000).plannedSec, 0);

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
  assert.strictEqual(p.breakMin, 0);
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
  assert.deepStrictEqual(norm,
    { kind: 'weekly', days: [3, 7], startMin: 540, endMin: 660, date: '', times: [] });
  assert.strictEqual('junk' in norm, false);
  assert.strictEqual(game.scheduleText(norm), '每周三、日 09:00–11:00');
  assert.strictEqual(game.scheduleText({ kind: 'any' }), '不限时间');
  assert.strictEqual(game.scheduleText({ kind: 'daily', startMin: 0, endMin: 1440 }), '每天');
  assert.strictEqual(game.scheduleText({ kind: 'monthly', days: [1, 15] }), '每月1、15号');
  assert.strictEqual(game.scheduleText({ kind: 'once', date: '2026-12-25' }), '2026年12月25日 全天');
  // 起止倒挂退回全天，未知类型退回 any。
  assert.deepStrictEqual(game.normalizeSchedule({ kind: 'daily', startMin: 660, endMin: 540 }),
    { kind: 'daily', days: [], startMin: 0, endMin: 1440, date: '', times: [] });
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
    { kind: 'daily', days: [], startMin: 540, endMin: 660, date: '', times: [] });
  assert.deepStrictEqual(o.plans[1].schedule,
    { kind: 'any', days: [], startMin: 0, endMin: 1440, date: '', times: [] });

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

// ---------- 打卡模式：喝水、洗澡、理发这类按次数记的自创功法 ----------

check('打卡模式：字段归一、老档补 pomodoro、打卡不要求章节', function () {
  const s = game.createNewState();
  const t0 = at(2026, 12, 24, 9, 0);
  const r = game.savePlan(s, { name: '喝水', mode: 'checkin', target: 8 }, t0);
  assert.ok(r.ok && r.created);
  assert.strictEqual(r.plan.mode, 'checkin');
  assert.strictEqual(r.plan.target, 8);
  assert.strictEqual(game.validatePlan({
    name: '洗澡', mode: 'checkin', target: 1, chapters: [],
  }).ok, true, '打卡不该要求章节');
  const clamp = game.savePlan(s, { name: '理发', mode: 'checkin', target: 99 }, t0 + 1);
  assert.strictEqual(clamp.plan.target, game.FOCUS_LIMITS.targetMax);
  const nil = game.savePlan(s, { name: ' unspecified ', mode: 'checkin', target: null }, t0 + 2);
  assert.strictEqual(nil.plan.target, game.FOCUS_LIMITS.targetDefault);
  const old = game.normalizeState({
    version: game.SAVE_VERSION, skills: {},
    focus: { plans: [{ id: 'own_old', name: '晨读' }], logs: [] },
  });
  assert.strictEqual(old.focus.plans[0].mode, 'pomodoro', '老档应补番茄钟模式');
  assert.strictEqual(old.focus.plans[0].target, 1);
  const dirty = game.normalizeState({
    version: game.SAVE_VERSION, skills: {},
    focus: { plans: [{ id: 'own_bad', name: '脏档', mode: 'weird', target: 999 }], logs: [] },
  });
  assert.strictEqual(dirty.focus.plans[0].mode, 'pomodoro');
  assert.strictEqual(dirty.focus.plans[0].target, game.FOCUS_LIMITS.targetMax);
});

check('打卡记一次：写进同一份日志、不占番茄与专注分钟，凑够次数才沉底', function () {
  const s = game.createNewState();
  const t0 = at(2026, 12, 24, 9, 0);
  const water = game.savePlan(s, {
    name: '喝水', mode: 'checkin', target: 3, schedule: { kind: 'daily', startMin: 480, endMin: 1320 },
  }, t0).plan;
  const bath = game.savePlan(s, {
    name: '洗澡', mode: 'checkin', target: 1, schedule: { kind: 'weekly', days: [4], startMin: 1200, endMin: 1380 },
  }, t0 + 1).plan;
  const pom = game.savePlan(s, {
    name: '晨读', focusMin: 25, breakMin: 5, chapters: [{ title: '第 1 章', tomatoes: 1 }],
  }, t0 + 2).plan;
  const fixed = function () { return 0.5; };
  assert.strictEqual(game.checkIn(s, pom.id, t0).ok, false, '番茄钟功法不该走打卡');

  let r = game.recommendPick(s, { now: t0, rng: fixed });
  assert.strictEqual(r.plan.id, water.id, '窗口内未做过的喝水应排最前');
  assert.strictEqual(r.mode, 'checkin');
  assert.strictEqual(r.target, 3);
  assert.strictEqual(r.reason, 'schedule');

  for (let i = 1; i <= 3; i += 1) {
    const ci = game.checkIn(s, water.id, t0 + i * 60000);
    assert.ok(ci.ok);
    assert.strictEqual(ci.todayCount, i);
    assert.strictEqual(ci.complete, i >= 3);
    assert.strictEqual(ci.log.kind, 'checkin');
    assert.strictEqual(ci.log.focusedSec, 0, '打卡不该记专注分钟');
    assert.strictEqual(ci.log.result, 'done');
  }
  assert.strictEqual(game.todayCheckinCount(s, water.id, t0 + 4 * 60000), 3);
  const stats = game.computeFocusStats(s, water.id, t0 + 4 * 60000);
  assert.strictEqual(stats.done, 0, '打卡不该增加累计番茄');
  assert.strictEqual(stats.todayMin, 0);
  const today = game.pickToday(s, t0 + 4 * 60000);
  assert.strictEqual(today.checkins, 3);
  assert.strictEqual(today.minutes, 0);
  assert.strictEqual(today.rounds, 3);
  assert.strictEqual(today.tasks, 1, '同一门喝水记三次只算一件');
  assert.strictEqual(today.kinds[water.id], 'checkin');
  assert.strictEqual(today.list[0].kind, 'checkin');
  const norm = game.normalizeState({
    version: game.SAVE_VERSION, skills: {}, focus: s.focus,
  });
  assert.strictEqual(norm.focus.logs.length, 3, '打卡日志要经得起存档归一');
  assert.strictEqual(norm.focus.logs[0].kind, 'checkin');

  // 凑够次数后喝水沉底，让位给还没做过的晨读。
  r = game.recommendPick(s, { now: t0 + 4 * 60000, rng: fixed });
  assert.notStrictEqual(r.plan.id, water.id, '喝水凑够后应沉底');
  assert.strictEqual(r.plan.id, pom.id);

  // 其余功法也都完成或达标后，推荐回到已达标的一门，理由报「今天已做过」。
  game.appendFocusLog(s, mkLog(pom, t0 + 4 * 60000, 25 * 60, 'done', 'study'));
  game.checkIn(s, bath.id, t0 + 5 * 60000);
  r = game.recommendPick(s, { now: t0 + 6 * 60000, rng: fixed });
  assert.strictEqual(r.doneToday, true);
  assert.strictEqual(r.reason, 'done');

  // 还没凑够但今天已记过时，理由报进度，继续排在同档里。
  const s2 = game.createNewState();
  const w2 = game.savePlan(s2, {
    name: '喝水', mode: 'checkin', target: 4, schedule: { kind: 'daily', startMin: 480, endMin: 1320 },
  }, t0).plan;
  game.checkIn(s2, w2.id, t0 + 60000);
  const r2 = game.recommendPick(s2, { now: t0 + 2 * 60000, rng: fixed });
  assert.strictEqual(r2.plan.id, w2.id);
  assert.strictEqual(r2.reason, 'progress');
  assert.strictEqual(r2.todayCount, 1);
  assert.strictEqual(r2.doneToday, false);
});

// ---------- 每日时刻：一天里定好几个具体时间点，到点逐次推荐 ----------

check('每日时刻：归一、均分生成与频率文案', function () {
  const s = game.normalizeSchedule({
    kind: 'daily', times: [1320, 480, 600, 480, -1, 1500, 720],
  });
  assert.deepStrictEqual(s.times, [480, 600, 720, 1320]);
  assert.strictEqual(game.scheduleText(s), '每天 08:00、10:00、12:00 等 4 个时刻');
  assert.strictEqual(game.scheduleText({ kind: 'daily', times: [480, 600] }), '每天 08:00、10:00');
  assert.strictEqual(game.scheduleText({ kind: 'weekly', days: [6], times: [600] }), '每周六 10:00');
  assert.deepStrictEqual(game.normalizeSchedule({ kind: 'any', times: [480] }).times, [],
    '不限频率不该保留时刻点');
  const many = [];
  for (let i = 0; i < 30; i += 1) many.push(i * 30);
  assert.strictEqual(game.normalizeSchedule({ kind: 'daily', times: many }).times.length,
    game.FOCUS_LIMITS.timesMax);
  assert.deepStrictEqual(game.evenTimes(8, 480, 1320), [480, 600, 720, 840, 960, 1080, 1200, 1320]);
  assert.deepStrictEqual(game.evenTimes(1, 480, 1320), [900]);
  assert.strictEqual(game.scheduleMatch(s, at(2026, 12, 24, 7, 59)).status, 'waiting');
  assert.strictEqual(game.scheduleMatch(s, at(2026, 12, 24, 8, 1)).hit, true);
  const p = game.savePlan(game.createNewState(), {
    name: '喝水', mode: 'checkin', target: 2,
    schedule: { kind: 'daily', times: [480, 600, 720, 840] },
  }, at(2026, 12, 24, 7, 0)).plan;
  assert.deepStrictEqual(p.schedule.times, [480, 600, 720, 840]);
  const norm = game.normalizeState({
    version: game.SAVE_VERSION, skills: {}, focus: { plans: [p], logs: [] },
  });
  assert.deepStrictEqual(norm.focus.plans[0].schedule.times, [480, 600, 720, 840],
    '时刻点要经得起存档归一');
});

check('每日时刻：到点逐次推荐、漏记作废、全过沉底', function () {
  const s = game.createNewState();
  const t0 = at(2026, 12, 24, 7, 0);
  const water = game.savePlan(s, {
    name: '喝水', mode: 'checkin', target: 2,
    schedule: { kind: 'daily', times: [480, 600, 720, 840] },
  }, t0).plan;
  const fixed = function () { return 0.5; };

  let r = game.recommendPick(s, { now: at(2026, 12, 24, 7, 30), rng: fixed });
  assert.strictEqual(r.plan.id, water.id);
  assert.strictEqual(r.reason, 'laterTime');
  assert.strictEqual(r.slotTime, '08:00');
  assert.strictEqual(r.doneToday, false);

  r = game.recommendPick(s, { now: at(2026, 12, 24, 9, 0), rng: fixed });
  assert.strictEqual(r.reason, 'dueTime');
  assert.strictEqual(r.slotTime, '08:00');
  assert.strictEqual(r.target, 4, '设了时刻点后当天次数由时刻点个数决定');
  assert.strictEqual(game.checkIn(s, water.id, at(2026, 12, 24, 9, 0)).ok, true);
  let slots = game.scheduleSlots(water.schedule, s.focus.logs, at(2026, 12, 24, 9, 1), water.id);
  assert.deepStrictEqual(slots.slots, ['done', '', '', '']);
  assert.strictEqual(slots.doneCount, 1);
  assert.strictEqual(slots.nextTime, 600);

  game.checkIn(s, water.id, at(2026, 12, 24, 10, 30));
  slots = game.scheduleSlots(water.schedule, s.focus.logs, at(2026, 12, 24, 11, 0), water.id);
  assert.deepStrictEqual(slots.slots, ['done', 'done', '', '']);
  assert.strictEqual(slots.due, false);
  assert.strictEqual(slots.nextTime, 720);
  r = game.recommendPick(s, { now: at(2026, 12, 24, 11, 0), rng: fixed });
  assert.strictEqual(r.reason, 'laterTime');
  assert.strictEqual(r.slotTime, '12:00');

  r = game.recommendPick(s, { now: at(2026, 12, 24, 12, 10), rng: fixed });
  assert.strictEqual(r.reason, 'dueTime');
  assert.strictEqual(r.slotTime, '12:00');
  game.checkIn(s, water.id, at(2026, 12, 24, 12, 10));
  game.checkIn(s, water.id, at(2026, 12, 24, 14, 5));
  slots = game.scheduleSlots(water.schedule, s.focus.logs, at(2026, 12, 24, 15, 0), water.id);
  assert.strictEqual(slots.complete, true);
  assert.strictEqual(slots.doneCount, 4);
  r = game.recommendPick(s, { now: at(2026, 12, 24, 15, 0), rng: fixed });
  assert.strictEqual(r.doneToday, true);
  assert.strictEqual(r.reason, 'done');

  // 漏掉 08:00，10:30 才记：认领 10:00，08:00 作废，11:00 不补推旧账。
  const s2 = game.createNewState();
  const w2 = game.savePlan(s2, {
    name: '喝水', mode: 'checkin', schedule: { kind: 'daily', times: [480, 600, 720, 840] },
  }, t0).plan;
  game.checkIn(s2, w2.id, at(2026, 12, 24, 10, 30));
  const sk = game.scheduleSlots(w2.schedule, s2.focus.logs, at(2026, 12, 24, 11, 0), w2.id);
  assert.deepStrictEqual(sk.slots, ['skipped', 'done', '', '']);
  assert.strictEqual(sk.skippedCount, 1);
  assert.strictEqual(sk.due, false);
  assert.strictEqual(sk.nextTime, 720);

  // 昨天的记录不占今天的槽位。
  const s3 = game.createNewState();
  const w3 = game.savePlan(s3, {
    name: '喝水', mode: 'checkin', schedule: { kind: 'daily', times: [480, 600, 720, 840] },
  }, t0).plan;
  game.checkIn(s3, w3.id, at(2026, 12, 23, 8, 5));
  const todaySlots = game.scheduleSlots(w3.schedule, s3.focus.logs, at(2026, 12, 24, 8, 1), w3.id);
  assert.deepStrictEqual(todaySlots.slots, ['', '', '', '']);
  assert.strictEqual(todaySlots.due, true);
  assert.strictEqual(todaySlots.nextTime, 480);
});

check('功法执行方式：独立频率归一、校验与调度单元生成', function () {
  const s = game.createNewState();
  const r = game.savePlan(s, {
    name: '日常生活',
    mode: 'checkin',
    executionMode: 'independent',
    schedule: { kind: 'any' },
    chapters: [
      { id: 'ch_water', title: '喝水', tomatoes: 1, schedule: { kind: 'daily', times: [480] } },
      { id: 'ch_meal', title: '吃饭', tomatoes: 1, schedule: { kind: 'daily', times: [540, 1080] } },
      { id: 'ch_sleep', title: '睡觉', tomatoes: 1, schedule: { kind: 'weekly', days: [1, 2, 3, 4, 5, 6, 7], times: [1320] } },
    ],
  }, at(2026, 12, 24, 8, 0));
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.plan.executionMode, 'independent');
  assert.deepStrictEqual(r.plan.chapters[0].schedule.times, [480]);
  assert.deepStrictEqual(r.plan.chapters[1].schedule.times, [540, 1080]);
  assert.deepStrictEqual(r.plan.chapters[2].schedule.days, [1, 2, 3, 4, 5, 6, 7]);
  assert.strictEqual(r.plan.chapters[0].execMode, undefined, '执行方式只落功法层，章节不存 execMode');
  const norm = game.normalizeState(s).focus;
  assert.strictEqual(norm.plans[0].executionMode, 'independent');
  assert.deepStrictEqual(norm.plans[0].chapters[1].schedule.times, [540, 1080]);

  const units = game.scheduleUnits(r.plan);
  assert.strictEqual(units.length, 3, '独立执行的功法按章节展开成三个单元');
  assert.strictEqual(units[0].unitId, r.plan.id + ':ch_water');
  assert.strictEqual(units[0].label, '日常生活 · 喝水');
  assert.strictEqual(units[1].unitId, r.plan.id + ':ch_meal');
  assert.strictEqual(units[2].unitId, r.plan.id + ':ch_sleep');
  assert.strictEqual(units.every(function (u) { return u.execMode === 'independent' && u.strictChapter; }), true);

  // 章节频率的重复日与指定日期同样要校验。
  const bad = game.validatePlan({
    name: '日常生活', executionMode: 'independent',
    chapters: [{ id: 'c1', title: '做饭', tomatoes: 1, schedule: { kind: 'weekly', days: [] } }],
  });
  assert.strictEqual(bad.ok, false, '独立章节缺重复日应拦下');
  assert.ok(/第 1 章/.test(bad.msg));

  // 顺序执行的功法只有功法自身一个单元，章节不带频率。
  const seq = game.savePlan(s, {
    name: '学习计划', executionMode: 'sequential',
    schedule: { kind: 'daily', times: [600] },
    chapters: [{ id: 'c1', title: '一', schedule: { kind: 'daily', times: [480] } }],
  }, at(2026, 12, 24, 8, 1)).plan;
  assert.strictEqual(seq.chapters[0].schedule, null, '顺序执行清掉章节频率');
  const seqUnits = game.scheduleUnits(seq);
  assert.strictEqual(seqUnits.length, 1);
  assert.strictEqual(seqUnits[0].unitId, seq.id);
  assert.strictEqual(seqUnits[0].strictChapter, false);
  assert.deepStrictEqual(seqUnits[0].schedule.times, [600]);
});

check('双层调度：日常生活下喝水、吃饭、睡觉各自按时刻点推荐与记一次', function () {
  const fixed = function () { return 0.5; };
  const t0 = at(2026, 12, 23, 8, 0);
  const s = game.createNewState();
  const life = game.savePlan(s, {
    name: '日常生活',
    mode: 'checkin',
    executionMode: 'independent',
    schedule: { kind: 'any' },
    chapters: [
      { id: 'ch_water', title: '喝水', tomatoes: 1, schedule: { kind: 'daily', times: [480, 600, 720] } },
      { id: 'ch_meal', title: '吃饭', tomatoes: 1, schedule: { kind: 'daily', times: [540, 1080] } },
      { id: 'ch_sleep', title: '睡觉', tomatoes: 1, schedule: { kind: 'daily', times: [1320] } },
    ],
  }, t0).plan;

  // 08:05：喝水的 08:00 已到点，吃饭 09:00 和睡觉 22:00 还没到。
  let r = game.recommendPick(s, { now: at(2026, 12, 24, 8, 5), rng: fixed });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.plan.id, life.id);
  assert.strictEqual(r.chapterId, 'ch_water');
  assert.strictEqual(r.unitId, life.id + ':ch_water');
  assert.strictEqual(r.label, '日常生活 · 喝水');
  assert.strictEqual(r.reason, 'dueTime');
  assert.strictEqual(r.slotTime, '08:00');
  assert.strictEqual(r.scheduleText, '每天 08:00、10:00、12:00');

  const c1 = game.checkIn(s, life.id, at(2026, 12, 24, 8, 6), 'ch_water');
  assert.strictEqual(c1.ok, true);
  assert.strictEqual(c1.log.chapterId, 'ch_water');
  assert.strictEqual(c1.log.chapterTitle, '喝水');
  assert.strictEqual(c1.todayCount, 1, '喝水认领了 08:00 的槽位');
  assert.strictEqual(c1.target, 3);
  assert.strictEqual(game.todayCheckinCount(s, life.id, at(2026, 12, 24, 8, 6), 'ch_meal'), 0,
    '喝水记一次不算到吃饭头上');

  // 09:05：吃饭到点；喝水下一次 10:00 还没到。
  r = game.recommendPick(s, { now: at(2026, 12, 24, 9, 5), rng: fixed });
  assert.strictEqual(r.chapterId, 'ch_meal');
  assert.strictEqual(r.reason, 'dueTime');
  assert.strictEqual(r.slotTime, '09:00');
  const c2 = game.checkIn(s, life.id, at(2026, 12, 24, 9, 6), 'ch_meal');
  assert.strictEqual(c2.log.chapterId, 'ch_meal');
  assert.strictEqual(c2.todayCount, 1);
  assert.strictEqual(game.todayCheckinCount(s, life.id, at(2026, 12, 24, 9, 6), 'ch_water'), 1);

  // 10:05：喝水 10:00 到点；22:05 睡觉到点，此时喝水与吃饭已全部完成或作废。
  r = game.recommendPick(s, { now: at(2026, 12, 24, 10, 5), rng: fixed });
  assert.strictEqual(r.chapterId, 'ch_water');
  assert.strictEqual(r.slotTime, '10:00');
  game.checkIn(s, life.id, at(2026, 12, 24, 10, 6), 'ch_water');
  r = game.recommendPick(s, { now: at(2026, 12, 24, 22, 5), rng: fixed });
  assert.strictEqual(r.chapterId, 'ch_sleep');
  assert.strictEqual(r.slotTime, '22:00');
  game.checkIn(s, life.id, at(2026, 12, 24, 22, 6), 'ch_sleep');

  const today = game.pickToday(s, at(2026, 12, 24, 22, 10));
  assert.strictEqual(today.checkins, 4);
  assert.strictEqual(today.list[0].title, '日常生活 · 喝水');
  assert.strictEqual(today.list[1].title, '日常生活 · 吃饭');
});

check('数据校验：同一门功法内章节执行模式必须一致', function () {
  const s = game.createNewState();
  const conflict = game.savePlan(s, {
    name: '学习',
    executionMode: 'sequential',
    schedule: { kind: 'any' },
    chapters: [
      { id: 'ch_a', title: '基础', execMode: 'sequential', tomatoes: 2 },
      { id: 'ch_b', title: '复盘', execMode: 'independent', tomatoes: 1,
        schedule: { kind: 'daily', times: [600] } },
    ],
  }, at(2026, 12, 23, 8, 0));
  assert.strictEqual(conflict.ok, false, '章节层混用执行方式应被校验拦下');
  assert.ok(/一致/.test(conflict.msg));
  assert.strictEqual(game.validatePlan({
    name: '学习', executionMode: 'independent',
    chapters: [{ id: 'ch_a', title: '基础', execMode: 'sequential' }],
  }).ok, false, '功法独立但章节声明顺序也应拦下');
  assert.strictEqual(game.validatePlan({
    name: '学习', executionMode: 'independent',
    chapters: [{ id: 'ch_a', title: '基础', execMode: 'independent' }],
  }).ok, true, '章节声明与功法一致时允许保存，归一后剥掉章节字段');
  assert.strictEqual(game.validatePlan({
    name: '学习', executionMode: 'mixed',
    chapters: [{ id: 'ch_a', title: '基础' }],
  }).ok, false, '未知的功法执行方式应拦下');

  // 老档混合频率直接归一为顺序执行，章节频率清空，只生成功法自身单元。
  const legacy = game.normalizeState({
    focus: {
      plans: [{
        id: 'p_legacy_mix', name: '旧档', schedule: { kind: 'daily', times: [600, 720] },
        chapters: [
          { id: 'ch_a', title: '基础', tomatoes: 2 },
          { id: 'ch_b', title: '复盘', tomatoes: 1, schedule: { kind: 'daily', times: [600] } },
        ],
      }],
    },
  }).focus.plans[0];
  assert.strictEqual(legacy.executionMode, 'sequential', '混合老档统一归为顺序执行');
  assert.strictEqual(legacy.chapters[1].schedule, null, '顺序执行不残留章节频率');
  const units = game.scheduleUnits(legacy);
  assert.strictEqual(units.length, 1);
  assert.strictEqual(units[0].unitId, 'p_legacy_mix');
  const tOwn = at(2026, 12, 24, 10, 5);
  const log = mkLog(legacy, tOwn + 60000, 25 * 60, 'done', 'read');
  log.chapterId = 'ch_b';
  const slots = game.scheduleSlots(legacy.schedule, [log], tOwn, legacy.id);
  assert.strictEqual(slots.doneCount, 1, '顺序执行单元认领全部章节记录');
  assert.strictEqual(slots.target, 2);
});

check('功法执行方式：老档归一、显式模式与切换后的频率处理', function () {
  assert.strictEqual(game.executionModeOf(null), 'sequential', '缺省执行方式为顺序执行');
  assert.deepStrictEqual(game.EXECUTION_MODES, ['independent', 'sequential']);

  // 老档没有 executionMode：全部章节都单独设了频率才归独立执行，缺一章即归顺序执行。
  const legacyAllOwn = game.normalizeState({
    focus: {
      plans: [{
        id: 'p_legacy', name: '旧档', chapters: [
          { id: 'c1', title: '喝水', schedule: { kind: 'daily', times: [480] } },
          { id: 'c2', title: '吃饭', schedule: { kind: 'daily', times: [720] } },
        ],
      }],
    },
  }).focus.plans[0];
  assert.strictEqual(legacyAllOwn.executionMode, 'independent');
  assert.strictEqual(legacyAllOwn.chapters[0].schedule.times[0], 480);
  assert.strictEqual(game.scheduleUnits(legacyAllOwn).length, 2, '全独立老档仍按章节展开');
  assert.strictEqual(game.scheduleUnits(legacyAllOwn)[0].execMode, 'independent');

  // 显式执行方式：顺序执行即使残留章节频率也清掉；独立执行缺频率时补「不限」。
  const norm = game.normalizeState({
    focus: {
      plans: [{
        id: 'p_explicit', name: '显式', executionMode: 'independent',
        schedule: { kind: 'daily', times: [600] },
        chapters: [{ id: 'a', title: '甲', schedule: null }],
      }],
    },
  }).focus.plans[0];
  assert.strictEqual(norm.executionMode, 'independent');
  assert.strictEqual(norm.chapters[0].schedule.kind, 'any', '独立执行缺频率时补不限');
  assert.strictEqual(game.scheduleUnits(norm).length, 1);

  const s = game.createNewState();
  const t0 = at(2026, 12, 23, 8, 0);
  const p = game.savePlan(s, {
    name: '学习计划', focusMin: 25, executionMode: 'sequential',
    schedule: { kind: 'daily', times: [600] },
    chapters: [{ id: 'ch_a', title: '基础', tomatoes: 1 }],
  }, t0).plan;
  assert.strictEqual(p.executionMode, 'sequential');
  assert.strictEqual(p.chapters[0].schedule, null);

  // 顺序执行改为独立执行：功法频率与各章频率一致，历史记录按章 id 保留。
  const log = mkLog(p, at(2026, 12, 23, 10, 0), 25 * 60, 'done', 'study');
  log.chapterId = 'ch_a';
  game.appendFocusLog(s, log);
  const toInd = game.savePlan(s, {
    id: p.id, name: '学习计划', focusMin: 25, executionMode: 'independent',
    schedule: { kind: 'daily', times: [600] },
    chapters: [{
      id: 'ch_a', title: '基础', tomatoes: 1,
      schedule: { kind: 'daily', times: [600] },
    }],
  }, t0 + 1000).plan;
  assert.strictEqual(toInd.executionMode, 'independent');
  assert.strictEqual(toInd.chapters[0].schedule.times[0], 600);
  assert.strictEqual(s.focus.logs.length, 1, '切换执行方式不清历史记录');
  assert.strictEqual(game.scheduleUnits(toInd)[0].chapterId, 'ch_a');

  // 独立执行改回顺序执行：撤掉各章频率，记录仍在，按章号计入顺序进度。
  const toSeq = game.savePlan(s, {
    id: p.id, name: '学习计划', focusMin: 25, executionMode: 'sequential',
    schedule: { kind: 'daily', times: [600] },
    chapters: [{
      id: 'ch_a', title: '基础', tomatoes: 2,
      schedule: { kind: 'daily', times: [600] },
    }],
  }, t0 + 2000).plan;
  assert.strictEqual(toSeq.executionMode, 'sequential');
  assert.strictEqual(toSeq.chapters[0].schedule, null, '改回顺序执行时清掉本章频率');
  assert.strictEqual(game.currentChapter(toSeq, s.focus.logs).done, 1, '历史记录计入顺序进度');
  assert.strictEqual(game.currentChapter(toSeq, s.focus.logs).chapter.id, 'ch_a');
});

check('顺序执行：按章推进与删章顺延；独立执行：没有顺序推进链', function () {
  const s = game.createNewState();
  const t0 = at(2026, 12, 23, 8, 0);
  const p = game.savePlan(s, {
    name: '学习计划', focusMin: 25, executionMode: 'sequential', schedule: { kind: 'any' },
    chapters: [
      { id: 'ch_a', title: '基础知识', tomatoes: 2 },
      { id: 'ch_b', title: '集合框架', tomatoes: 1 },
    ],
  }, t0).plan;
  const units = game.scheduleUnits(p);
  assert.strictEqual(units.length, 1, '顺序执行功法只有功法自身一个单元');
  assert.strictEqual(units[0].unitId, p.id);
  assert.strictEqual(units[0].execMode, 'sequential');

  // 顺序章节做满规定番茄数才进下一章。
  const a1 = mkLog(p, at(2026, 12, 24, 11, 0), 25 * 60, 'done', 'study');
  a1.chapterId = 'ch_a';
  game.appendFocusLog(s, a1);
  let cur = game.currentChapter(p, s.focus.logs);
  assert.strictEqual(cur.chapter.id, 'ch_a');
  assert.strictEqual(cur.done, 1);
  const a2 = mkLog(p, at(2026, 12, 24, 11, 40), 25 * 60, 'done', 'study');
  a2.chapterId = 'ch_a';
  game.appendFocusLog(s, a2);
  cur = game.currentChapter(p, s.focus.logs);
  assert.strictEqual(cur.chapter.id, 'ch_b', '第一章做满两番茄后进入第二章');
  assert.strictEqual(cur.index, 1, '章节序号沿用编辑页里的原下标');

  // 删除已完成的顺序章 ch_a 后，后续章节按原顺序接上，不跳章也不回退。
  const edited = game.savePlan(s, {
    id: p.id, name: '学习计划', focusMin: 25, executionMode: 'sequential', schedule: { kind: 'any' },
    chapters: [{ id: 'ch_b', title: '集合框架', tomatoes: 1 }],
  }, t0 + 3000).plan;
  cur = game.currentChapter(edited, s.focus.logs);
  assert.strictEqual(cur.chapter.id, 'ch_b', '删掉顺序章后由后续章节顺延接上');
  assert.strictEqual(cur.done, 0, '已删章的记录不算到后续章节头上');
  assert.strictEqual(s.focus.logs.length, 2, '删章不抹历史记录');

  // 独立执行功法各章互不依赖，没有顺序推进链。
  const onlyInd = game.savePlan(s, {
    name: '日常生活', mode: 'checkin', executionMode: 'independent', schedule: { kind: 'any' },
    chapters: [
      { id: 'c1', title: '喝水', schedule: { kind: 'daily', times: [480] } },
      { id: 'c2', title: '吃饭', schedule: { kind: 'daily', times: [720] } },
    ],
  }, t0 + 4000).plan;
  assert.strictEqual(game.currentChapter(onlyInd, s.focus.logs), null, '独立执行没有顺序推进');
  assert.strictEqual(game.scheduleUnits(onlyInd).length, 2);
  assert.strictEqual(game.unitOf(onlyInd, 'c1').chapterId, 'c1');
  assert.strictEqual(game.unitOf(onlyInd, ''), null, '独立执行不把无章节号的记录归到某一章');
});

console.log('自创功法（番茄钟与打卡）断言全部通过：' + passed + ' 项');
