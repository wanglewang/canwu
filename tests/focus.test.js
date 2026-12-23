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

// ---------- 任务推荐：任务池、推荐排序、今日已做与番茄钟接入 ----------

function pickState(tasks) {
  const s = game.createNewState();
  const out = [];
  for (let i = 0; i < tasks.length; i += 1) {
    const r = game.savePickTask(s, tasks[i], at(2026, 12, 1) + i);
    assert.ok(r.ok, '任务池建任务失败：' + JSON.stringify(tasks[i]));
    out.push(r.task);
  }
  return { s: s, tasks: out };
}

check('任务推荐任务池：增删改保 id、必填、上限 30、归一化与不占自创功法', function () {
  const s = game.createNewState();
  const blank = game.savePickTask(s, { title: '   ' }, 1000);
  assert.strictEqual(blank.ok, false);
  const a = game.savePickTask(s, { title: '  读二十页书  ', scene: 'read', focusMin: 30, daily: true }, 1000);
  assert.ok(a.ok && a.created);
  assert.strictEqual(a.task.title, '读二十页书');
  assert.strictEqual(a.task.scene, 'read');
  assert.strictEqual(a.task.focusMin, 30);
  assert.strictEqual(a.task.daily, true);
  assert.strictEqual(a.task.createdAt, 1000);
  assert.strictEqual('extra' in a.task, false);

  const up = game.savePickTask(s, { id: a.task.id, title: '读四十页书', scene: 'weird', focusMin: 999 }, 2000);
  assert.ok(up.ok && !up.created);
  assert.strictEqual(up.task.id, a.task.id);
  assert.strictEqual(up.task.createdAt, 1000);
  assert.strictEqual(up.task.updatedAt, 2000);
  assert.strictEqual(up.task.scene, 'study');
  assert.strictEqual(up.task.focusMin, 90);
  assert.strictEqual(up.task.daily, false);
  assert.strictEqual(s.focus.pick.tasks.length, 1);

  // 不占自创功法：任务池不写进 plans，removePlan 也删不到它。
  assert.strictEqual(s.focus.plans.length, 0);
  const rmPlan = game.removePlan(s, 'pick');
  assert.strictEqual(rmPlan.ok, false);
  assert.strictEqual(s.focus.pick.tasks.length, 1);

  // 上限 30 件：到顶再存报错，删掉一件后才能继续。
  for (let i = s.focus.pick.tasks.length; i < game.PICK_LIMITS.tasksMax; i += 1) {
    assert.ok(game.savePickTask(s, { title: '任务' + i, focusMin: 15 }, 3000 + i).ok);
  }
  assert.strictEqual(s.focus.pick.tasks.length, 30);
  const full = game.savePickTask(s, { title: '第三十一件' }, 4000);
  assert.strictEqual(full.ok, false);
  assert.ok(/30/.test(full.msg));
  assert.ok(game.removePickTask(s, a.task.id).ok);
  assert.strictEqual(game.removePickTask(s, a.task.id).ok, false);
  assert.ok(game.savePickTask(s, { title: '第三十一件' }, 5000).ok);

  // 归一化：未知字段丢弃、脏任务丢弃、重 id 只留第一条、缺省补默认。
  const norm = game.normalizeState({
    version: game.SAVE_VERSION, skills: {},
    focus: {
      plans: [], logs: [],
      pick: {
        tasks: [
          { id: 't1', title: '  读书  ', scene: 'nope', focusMin: 999, daily: 1, junk: 1 },
          { id: 't1', title: '重复', focusMin: 25 },
          { id: 't2', title: '   ' },
          { id: 't3', title: '写周报', created: 9 },
        ],
      },
    },
  });
  assert.strictEqual(norm.focus.pick.tasks.length, 2);
  const t1 = norm.focus.pick.tasks[0];
  assert.strictEqual(t1.title, '读书');
  assert.strictEqual(t1.scene, 'study');
  assert.strictEqual(t1.focusMin, 90);
  assert.strictEqual(t1.daily, true);
  assert.strictEqual('junk' in t1, false);
  assert.strictEqual(norm.focus.pick.tasks[1].focusMin, 25);
  assert.strictEqual(norm.focus.pick.tasks[1].daily, false);
});

check('任务推荐接进番茄钟：现拼功法、按任务时长起轮、删任务后对账丢弃', function () {
  const o = pickState([{ title: '读二十页书', scene: 'read', focusMin: 15, daily: true }]);
  const s = o.s;
  const task = o.tasks[0];
  const plan = game.focusPlanOf(s, 'pick');
  assert.ok(plan && plan.id === 'pick' && plan.name === '任务推荐');
  assert.strictEqual(plan.chapters.length, 1);
  assert.strictEqual(plan.chapters[0].id, task.id);
  assert.strictEqual(plan.chapters[0].title, task.title);

  const t0 = at(2026, 12, 2, 9, 0);
  const rt = game.createFocusRuntime(plan, { id: task.id, title: task.title }, {
    scene: 'read', theme: task.title, focusMin: task.focusMin,
  }, t0);
  assert.strictEqual(rt.plannedSec, 900, '任务时长没有传到运行态');
  assert.strictEqual(rt.planId, 'pick');
  assert.strictEqual(rt.chapterId, task.id);

  const r = game.reconcileFocus(rt, s, t0 + 900 * 1000);
  assert.strictEqual(r.kind, 'complete');
  assert.strictEqual(r.log.planId, 'pick');
  assert.strictEqual(r.log.chapterId, task.id);
  assert.strictEqual(r.log.focusedSec, 900);
  assert.strictEqual(r.log.chapterTitle, task.title);
  assert.ok(game.appendFocusLog(s, r.log).ok);
  assert.strictEqual(s.focus.logs.length, 1);
  const stats = game.computeFocusStats(s, 'pick', t0 + 900 * 1000);
  assert.strictEqual(stats.done, 1);
  assert.strictEqual(stats.todayMin, 15);

  // 中途把任务删了：这份现拼功法的章节没了，对账按丢弃处理，不留半截记录。
  const rt2 = game.createFocusRuntime(plan, { id: task.id, title: task.title }, {
    scene: 'read', theme: task.title, focusMin: task.focusMin,
  }, t0 + 2000 * 1000);
  assert.ok(game.removePickTask(s, task.id).ok);
  assert.strictEqual(game.focusPlanOf(s, 'pick').chapters.length, 0);
  assert.strictEqual(game.reconcileFocus(rt2, s, t0 + 3000 * 1000).kind, 'discard');
});

check('任务推荐排序：每日必做优先、没做过靠前、久未做靠前、今天做完沉底', function () {
  const fixed = function () { return 0.5; };
  const o = pickState([
    { title: '每日必做', scene: 'study', focusMin: 25, daily: true },
    { title: '工作', scene: 'work', focusMin: 25 },
    { title: '阅读', scene: 'read', focusMin: 25 },
  ]);
  const s = o.s;
  const A = o.tasks[0];
  const B = o.tasks[1];
  const C = o.tasks[2];
  const day = at(2026, 12, 10, 9, 0);
  const dayKeyOf = function (ts) {
    const d = new Date(ts);
    const p = function (n) { return n < 10 ? '0' + n : '' + n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  };
  const mk = function (task, ts, scene, min, result) {
    return {
      id: 'run_' + task.id + '_' + ts,
      planId: 'pick', planName: '任务推荐',
      chapterId: task.id, chapterTitle: task.title,
      scene: scene || task.scene, theme: task.title, note: '',
      startedAt: ts, endedAt: ts + min * 60000,
      plannedSec: min * 60, focusedSec: min * 60,
      result: result || 'done', dayKey: dayKeyOf(ts),
    };
  };

  // 什么都没做过：每日必做最前，理由是 daily。
  let r = game.recommendPick(s, { now: day, rng: fixed });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.task.id, A.id);
  assert.strictEqual(r.reason, 'daily');

  // 今日的每日必做做完：轮到从没做过的（同分按池子顺序，取工作）。
  game.appendFocusLog(s, mk(A, day, 'study', 25));
  const t1 = day + 30 * 60000;
  r = game.recommendPick(s, { now: t1, rng: fixed });
  assert.strictEqual(r.task.id, B.id, '每日必做完成后没轮到从没做过的任务');
  assert.strictEqual(r.reason, 'never');

  // 工作也做完：今天已完成两类，阅读从没做过，仍然靠前。
  game.appendFocusLog(s, mk(B, t1, 'work', 25));
  const t2 = t1 + 30 * 60000;
  r = game.recommendPick(s, { now: t2, rng: fixed });
  assert.strictEqual(r.task.id, C.id);
  assert.strictEqual(r.reason, 'never');

  // 三件今天都做完：只剩沉底的任务可选，推荐仍能给出东西（池子不空）。
  game.appendFocusLog(s, mk(C, t2, 'read', 25));
  const t3 = t2 + 30 * 60000;
  r = game.recommendPick(s, { now: t3, rng: fixed });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.doneToday, true, '池子全做完时没有退回已做完的任务');
});

check('任务推荐排序：久未做靠前、同类场景降档、换推荐避开已看过的', function () {
  const fixed = function () { return 0.5; };
  const o = pickState([
    { title: '五天前做过', scene: 'study', focusMin: 25 },
    { title: '昨天做过', scene: 'work', focusMin: 25 },
  ]);
  const s = o.s;
  const A = o.tasks[0];
  const B = o.tasks[1];
  const now = at(2026, 12, 12, 10, 0);
  const dayKeyOf = function (ts) {
    const d = new Date(ts);
    const p = function (n) { return n < 10 ? '0' + n : '' + n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  };
  const addDone = function (task, ts, scene) {
    game.appendFocusLog(s, {
      id: 'run_' + task.id + '_' + ts, planId: 'pick', planName: '任务推荐',
      chapterId: task.id, chapterTitle: task.title, scene: scene, theme: task.title, note: '',
      startedAt: ts, endedAt: ts + 25 * 60000, plannedSec: 1500, focusedSec: 1500,
      result: 'done', dayKey: dayKeyOf(ts),
    });
  };
  addDone(A, at(2026, 12, 7, 9, 0), 'study');
  addDone(B, at(2026, 12, 11, 9, 0), 'work');

  let r = game.recommendPick(s, { now: now, rng: fixed });
  assert.strictEqual(r.task.id, A.id, '五天没做的没排在昨天做过的前面');
  assert.strictEqual(r.reason, 'overdue');
  assert.strictEqual(r.days, 5);

  // 换推荐：把 A 排除掉 → 落到 B；再换（A、B 都看过）→ 回到 A，不会卡死。
  r = game.recommendPick(s, { now: now, rng: fixed, exclude: [A.id] });
  assert.strictEqual(r.task.id, B.id);
  r = game.recommendPick(s, { now: now, rng: fixed, exclude: [A.id, B.id], avoid: B.id });
  assert.strictEqual(r.task.id, A.id);

  // 只有一件任务：排除后仍然给出它，页面以「没别的可换」提示。
  const one = pickState([{ title: '唯一一件', focusMin: 25 }]);
  const only = one.tasks[0];
  r = game.recommendPick(one.s, { now: now, rng: fixed, exclude: [only.id], avoid: only.id });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.task.id, only.id);

  // 同类场景降档：今天做过 work，同为 work 的 V 比没碰过的 read 场景 U 低一档。
  const d = pickState([
    { title: '工作甲', scene: 'work', focusMin: 25 },
    { title: '工作乙', scene: 'work', focusMin: 25 },
    { title: '阅读', scene: 'read', focusMin: 25 },
  ]);
  const ds = d.s;
  const W = d.tasks[0];
  const V = d.tasks[1];
  const U = d.tasks[2];
  game.appendFocusLog(ds, {
    id: 'run_w_today', planId: 'pick', planName: '任务推荐',
    chapterId: W.id, chapterTitle: W.title, scene: 'work', theme: W.title, note: '',
    startedAt: now, endedAt: now + 25 * 60000, plannedSec: 1500, focusedSec: 1500,
    result: 'done', dayKey: dayKeyOf(now),
  });
  r = game.recommendPick(ds, { now: now + 60 * 60000, rng: fixed });
  assert.strictEqual(r.task.id, U.id, '今天做过 work 后没有把同场景的 work 任务降档');
  assert.ok(r.task.id !== V.id);

  // 空任务池：明确返回 empty，不抛错。
  assert.deepStrictEqual(game.recommendPick(game.createNewState(), { now: now }), { ok: false, reason: 'empty' });
});

check('任务推荐今日已做：只算完成轮、同一件多轮算一件、分钟按轮向下取整', function () {
  const o = pickState([
    { title: '读二十页书', scene: 'read', focusMin: 25 },
    { title: '写周报', scene: 'work', focusMin: 25 },
  ]);
  const s = o.s;
  const A = o.tasks[0];
  const B = o.tasks[1];
  const today = at(2026, 12, 15, 9, 0);
  const yest = at(2026, 12, 14, 9, 0);
  const pad = function (n) { return n < 10 ? '0' + n : '' + n; };
  const keyOf = function (ts) {
    const d = new Date(ts);
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  };
  const mk = function (id, task, ts, sec, result, scene) {
    return {
      id: id, planId: 'pick', planName: '任务推荐',
      chapterId: task.id, chapterTitle: task.title, scene: scene || task.scene, theme: task.title, note: '',
      startedAt: ts, endedAt: ts + sec * 1000, plannedSec: sec, focusedSec: sec,
      result: result, dayKey: keyOf(ts),
    };
  };
  game.appendFocusLog(s, mk('run_a1', A, today, 1500, 'done'));
  game.appendFocusLog(s, mk('run_a2', A, today + 3600000, 899, 'done'));   // 14.98 分 → 14
  game.appendFocusLog(s, mk('run_b1', B, today + 7200000, 600, 'done'));
  game.appendFocusLog(s, mk('run_a3', A, today + 9000000, 900, 'abandoned')); // 放弃不计入今日已做
  game.appendFocusLog(s, mk('run_old', A, yest, 1500, 'done'));
  // 别的自创功法的完成轮不算任务推荐。
  game.appendFocusLog(s, {
    id: 'run_own', planId: 'own_x', planName: '某门', chapterId: 'ch_1', chapterTitle: '第一章',
    scene: 'study', theme: '第一章', note: '', startedAt: today + 600000, endedAt: today + 2100000,
    plannedSec: 1500, focusedSec: 1500, result: 'done', dayKey: keyOf(today),
  });

  const todayView = game.pickToday(s, today + 10000000);
  assert.strictEqual(todayView.rounds, 3, '今日已做的轮数不对（放弃轮与其他功法不该算）');
  assert.strictEqual(todayView.tasks, 2, '同一件任务两轮只算一件');
  assert.strictEqual(todayView.minutes, 25 + 14 + 10, '分钟应按轮向下取整后相加');
  assert.strictEqual(todayView.list.length, 3);
  assert.strictEqual(todayView.list[0].id, 'run_a1');
  assert.strictEqual(todayView.list[2].id, 'run_b1');

  // 今天两件都做完了：推荐仍给出其中一件（沉底但池子不空），且标明今天已做过。
  const r = game.recommendPick(s, { now: today + 10000000, rng: function () { return 0.5; } });
  assert.strictEqual(r.ok, true);
  assert.ok(r.task.id === A.id || r.task.id === B.id);
  assert.strictEqual(r.doneToday, true);
});

console.log('自创功法（番茄钟）断言全部通过：' + passed + ' 项');
