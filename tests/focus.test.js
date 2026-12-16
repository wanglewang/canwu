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
  assert.deepStrictEqual(fresh.focus, { plans: [], logs: [] });
  const old = { version: game.SAVE_VERSION, skills: {} };
  const norm = game.normalizeState(old);
  assert.deepStrictEqual(norm.focus, { plans: [], logs: [] });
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

console.log('自创功法（番茄钟）断言全部通过：' + passed + ' 项');
