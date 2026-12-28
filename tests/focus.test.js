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

check('补记轮次：按计划时长记完成，计入专注与累计番茄，推荐里沉为继续修行', function () {
  const fixed = function () { return 0.5; };
  const o = planState([
    { name: '洗澡', focusMin: 25, schedule: { kind: 'daily' } },
    { name: '晨读', schedule: { kind: 'daily', startMin: 540, endMin: 660 } },
  ], at(2026, 12, 1, 9, 0));
  const s = o.s;
  const bath = o.plans[0];
  const read = o.plans[1];
  const now = at(2026, 12, 24, 10, 0);
  const log = game.makeupFocusLog(s, bath.id, { scene: 'read', theme: '' }, now);
  assert.ok(log, '番茄钟单元应能补记');
  assert.strictEqual(log.kind, 'pomodoro');
  assert.strictEqual(log.result, 'done');
  assert.strictEqual(log.makeup, true);
  assert.strictEqual(log.plannedSec, 1500);
  assert.strictEqual(log.focusedSec, 1500, '补记按这一轮的计划时长入账');
  assert.strictEqual(log.startedAt, now);
  assert.strictEqual(log.endedAt, now);
  assert.strictEqual(log.dayKey, '2026-12-24');
  assert.strictEqual(log.scene, 'read');
  assert.strictEqual(log.theme, '第 1 章', '未填主题时回落当前章节名');
  assert.strictEqual(log.chapterId, bath.chapters[0].id);
  assert.strictEqual(game.makeupFocusLog(s, 'own_missing', {}, now), null, '功法不存在时不得补记');
  const ci = game.savePlan(s, { name: '喝水', mode: 'checkin', schedule: { kind: 'daily' } }, at(2026, 12, 1, 9, 5)).plan;
  assert.strictEqual(game.makeupFocusLog(s, ci.id, {}, now), null, '打卡单元不走补记');

  const twoState = planState([{
    name: '两章', chapters: [{ id: 'c1', title: '上篇', tomatoes: 1 }, { id: 'c2', title: '下篇', tomatoes: 1 }],
  }], at(2026, 12, 1, 9, 0)).s;
  const two = twoState.focus.plans[0];
  const lg2 = game.makeupFocusLog(twoState, two.id, { chapterId: 'c2', theme: '下篇补记' }, now);
  assert.strictEqual(lg2.chapterId, 'c2');
  assert.strictEqual(lg2.theme, '下篇补记');
  assert.strictEqual(game.makeupFocusLog(twoState, two.id, { chapterId: 'nope' }, now), null);

  game.appendFocusLog(s, log);
  const stats = game.computeFocusStats(s, bath.id, now + 60000);
  assert.strictEqual(stats.done, 1);
  assert.strictEqual(stats.todayMin, 25);
  assert.strictEqual(stats.chapterDone, 1);
  const today = game.pickToday(s, now + 60000);
  assert.strictEqual(today.tasks, 1);
  assert.strictEqual(today.minutes, 25);
  assert.strictEqual(today.list[0].title, '洗澡');
  const r = game.recommendPractice(s, { now: now + 120000, rng: fixed });
  assert.strictEqual(r.primary.planId, read.id, '补记后应让位给还没开始的今日候选');
  assert.strictEqual(r.primary.tier, 'start');
  const back = r.others.filter(function (x) { return x.planId === bath.id; })[0];
  assert.ok(back, '补记过的单元仍留在可尝试事项里');
  assert.strictEqual(back.tier, 'continue');
  assert.strictEqual(back.reason, 'pomoAgain');
  assert.strictEqual(back.doneToday, true);

  const norm = game.normalizeState(s);
  const saved = norm.focus.logs.filter(function (l) { return l.id === log.id; })[0];
  assert.strictEqual(saved.makeup, true, '归一化应保留补记标记');
  const oldLog = game.appendFocusLog(s, mkLog(bath, now, 1500, 'done')).log;
  assert.strictEqual(oldLog.makeup, false, '计时完成的日志补记标记为 false');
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

check('频率归一化与匹配：每天、每周、每月、每年、指定周期与老档升级', function () {
  assert.deepStrictEqual(game.SCHEDULE_KINDS, ['daily', 'weekly', 'monthly', 'yearly', 'cycle']);
  const norm = game.normalizeSchedule({
    kind: 'weekly', days: [7, 3, 3, 9, 0], startMin: 540, endMin: 660, junk: 1,
  });
  assert.deepStrictEqual(norm,
    { kind: 'weekly', days: [3, 7], startMin: 540, endMin: 660, date: '', cycleDays: 0, anchorDate: '', cycleWins: [], times: [], strict: false });
  assert.strictEqual('junk' in norm, false);
  assert.strictEqual(game.scheduleText(norm), '每周三、日 09:00–11:00');
  assert.strictEqual(game.scheduleText({ kind: 'daily', startMin: 0, endMin: 1440 }), '每天');
  assert.strictEqual(game.scheduleText({ kind: 'monthly', days: [1, 15] }), '每月1、15号');
  assert.strictEqual(game.scheduleText({ kind: 'yearly', date: '12-25' }), '每年12月25日');
  assert.strictEqual(game.scheduleText({ kind: 'yearly' }), '每年日期未定');
  // 老档没有逐日数组：每轮第 1 天轮到、其余休息，文字按天写出，行为与旧版一致。
  assert.strictEqual(game.scheduleText({ kind: 'cycle', cycleDays: 3, anchorDate: '2026-12-23' }),
    '每 3 天（从 2026年12月23日起） 第 1 天 全天、第 2–3 天休息');
  assert.strictEqual(game.scheduleText({ kind: 'cycle', cycleDays: 5, anchorDate: '2026-12-23', times: [540] }),
    '每 5 天（从 2026年12月23日起） 09:00');
  // 起止倒挂退回全天；未知类型与老档 any 归每天，老档 once 的年月日升为每年同月日。
  assert.deepStrictEqual(game.normalizeSchedule({ kind: 'daily', startMin: 660, endMin: 540 }),
    { kind: 'daily', days: [], startMin: 0, endMin: 1440, date: '', cycleDays: 0, anchorDate: '', cycleWins: [], times: [], strict: false });
  assert.strictEqual(game.normalizeSchedule({ kind: 'nope' }).kind, 'daily');
  assert.strictEqual(game.normalizeSchedule({ kind: 'any' }).kind, 'daily', '没有不限频率，老档归为每天');
  assert.strictEqual(game.normalizeSchedule({ kind: 'once', date: '2026-12-25' }).kind, 'yearly');
  assert.strictEqual(game.normalizeSchedule({ kind: 'once', date: '2026-12-25' }).date, '12-25');
  assert.strictEqual(game.normalizeSchedule({ kind: 'yearly', date: '02-30' }).date, '', '非法月日不落盘');
  assert.strictEqual(game.normalizeSchedule({ kind: 'cycle', cycleDays: 1 }).cycleDays,
    game.FOCUS_LIMITS.cycleMin, '周期天数至少 2 天');
  assert.strictEqual(game.normalizeSchedule({ kind: 'cycle', cycleDays: 999 }).cycleDays,
    game.FOCUS_LIMITS.cycleMax, '周期天数至多 365 天');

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
  assert.strictEqual(game.scheduleMatch({ kind: 'any' }, wed10).status, 'hit', '老档不限按每天命中');

  const weekly = { kind: 'weekly', days: [3], startMin: 540, endMin: 660 };
  assert.strictEqual(game.scheduleMatch(weekly, wed10).status, 'hit');
  assert.strictEqual(game.scheduleMatch(weekly, thu10).status, 'other-day');
  const monthly = { kind: 'monthly', days: [23] };
  assert.strictEqual(game.scheduleMatch(monthly, wed10).status, 'hit');
  assert.strictEqual(game.scheduleMatch(monthly, thu10).status, 'other-day');
  const yearly = { kind: 'yearly', date: '12-23', startMin: 540, endMin: 660 };
  assert.strictEqual(game.scheduleMatch(yearly, wed10).status, 'hit');
  assert.strictEqual(game.scheduleMatch(yearly, wed11).status, 'passed');
  assert.strictEqual(game.scheduleMatch({ kind: 'yearly', date: '12-24' }, wed10).status, 'other-day');
  assert.strictEqual(game.scheduleMatch({ kind: 'yearly', date: '12-22' }, at(2027, 12, 22, 10, 0)).status,
    'hit', '每年重复，不算过期');
  const cycle = { kind: 'cycle', cycleDays: 3, anchorDate: '2026-12-23' };
  assert.strictEqual(game.scheduleMatch(cycle, wed10).status, 'hit', '起算日当天轮到');
  assert.strictEqual(game.scheduleMatch(cycle, thu10).status, 'other-day');
  assert.strictEqual(game.scheduleMatch(cycle, at(2026, 12, 25, 10, 0)).status, 'other-day');
  assert.strictEqual(game.scheduleMatch(cycle, at(2026, 12, 26, 10, 0)).status, 'hit', '每 3 天一轮');
  assert.strictEqual(game.scheduleMatch(cycle, at(2026, 12, 29, 10, 0)).status, 'hit');
  assert.strictEqual(game.scheduleMatch(cycle, at(2026, 12, 22, 10, 0)).status, 'other-day', '起算日前不算命中');
  assert.strictEqual(game.scheduleMatch({ kind: 'cycle', cycleDays: 3, anchorDate: '2026-12-23', times: [540] },
    at(2026, 12, 26, 8, 59)).status, 'waiting', '周期日也能叠加时刻点');
  assert.strictEqual(game.scheduleMatch({ kind: 'cycle', cycleDays: 3, anchorDate: '2026-12-23', times: [540] },
    at(2026, 12, 26, 10, 0)).status, 'hit');

  // 逐日时段：每轮内每天可以有自己的窗口，标休息的天不算约定日；非法窗口退回统一时段，缺项天按休息补。
  assert.deepStrictEqual(game.normalizeSchedule({ kind: 'cycle', cycleDays: 3, anchorDate: '2026-12-23',
    cycleWins: [{ startMin: 480, endMin: 720 }, { startMin: 1140, endMin: 1260 }, { rest: true }],
  }).cycleWins, [
    { rest: false, startMin: 480, endMin: 720 },
    { rest: false, startMin: 1140, endMin: 1260 },
    { rest: true, startMin: -1, endMin: -1 },
  ], '逐日窗口按天落盘，休息日记为 rest');
  const perDay = { kind: 'cycle', cycleDays: 3, anchorDate: '2026-12-23',
    cycleWins: [{ startMin: 480, endMin: 720 }, { startMin: 1140, endMin: 1260 }, { rest: true }] };
  assert.strictEqual(game.scheduleMatch(perDay, wed10).status, 'hit', '第 1 天按自己的窗口判');
  assert.strictEqual(game.scheduleMatch(perDay, wed11).status, 'hit', '窗口内的时间照常命中');
  assert.strictEqual(game.scheduleMatch(perDay, at(2026, 12, 23, 12, 30)).status, 'passed', '出了第 1 天窗口算已过');
  assert.strictEqual(game.scheduleMatch(perDay, at(2026, 12, 24, 20, 0)).status, 'hit', '第 2 天自己的窗口生效');
  assert.strictEqual(game.scheduleMatch(perDay, at(2026, 12, 24, 10, 0)).status, 'waiting', '第 2 天没到自己窗口算稍后');
  assert.strictEqual(game.scheduleMatch(perDay, at(2026, 12, 25, 10, 0)).status, 'other-day', '休息日不算约定日');
  assert.strictEqual(game.scheduleMatch(perDay, at(2026, 12, 26, 9, 0)).status, 'hit', '下一轮回到第 1 天窗口');
  assert.strictEqual(game.scheduleText(perDay),
    '每 3 天（从 2026年12月23日起） 第 1 天 08:00–12:00、第 2 天 19:00–21:00、第 3 天休息');
  assert.strictEqual(game.scheduleText({ kind: 'cycle', cycleDays: 8, anchorDate: '2026-12-23',
    cycleWins: [{ startMin: 480, endMin: 720 }] }),
    '每 8 天（从 2026年12月23日起），每轮第 1 天 08:00–12:00，其余休息', '天数多的只给摘要');
  assert.deepStrictEqual(game.normalizeSchedule({ kind: 'cycle', cycleDays: 4, anchorDate: '2026-12-23',
    cycleWins: [{ startMin: 660, endMin: 540 }, { startMin: 480, endMin: 720 }] }).cycleWins, [
    { rest: false, startMin: 0, endMin: 1440 },
    { rest: false, startMin: 480, endMin: 720 },
    { rest: true, startMin: -1, endMin: -1 },
    { rest: true, startMin: -1, endMin: -1 },
  ], '倒挂窗口退回统一时段，缺项天按休息补');
});

check('周期逐日时段进推荐：休息日给休息理由，轮到日照常推荐，严格按当天窗口撤留', function () {
  const rest = planState([
    { name: '大扫除', mode: 'checkin',
      schedule: { kind: 'cycle', cycleDays: 3, anchorDate: '2026-12-23',
        cycleWins: [{ startMin: 0, endMin: 1440 }, { rest: true }, { startMin: 0, endMin: 1440 }] } },
  ], at(2026, 12, 24, 10, 0));
  const itemsOf = function (state, now) {
    const r = game.recommendPractice(state, { now: now });
    // 唯一候选是严格事项且当前被撤下时，推荐可以为空，此时直接按空列表处理。
    if (!r.ok) return [];
    return [r.primary].concat(r.others || []);
  };
  const onRest = itemsOf(rest.s, at(2026, 12, 24, 10, 0))
    .filter(function (x) { return x.planId === rest.plans[0].id; })[0];
  assert.ok(onRest, '休息日的周期功法仍留在候选里');
  assert.strictEqual(onRest.reason, 'cycleRest', '休息日的理由应说明是周期里的休息日');
  assert.strictEqual(itemsOf(rest.s, at(2026, 12, 23, 10, 0))
    .filter(function (x) { return x.planId === rest.plans[0].id; })[0].reason, 'never',
    '第 1 天照常按没做过推荐');

  const strict = planState([
    { name: '换床单', mode: 'checkin',
      schedule: { kind: 'cycle', cycleDays: 3, anchorDate: '2026-12-23', strict: true,
        cycleWins: [{ startMin: 0, endMin: 1440 }, { startMin: 1140, endMin: 1260 }, { rest: true }] } },
  ], at(2026, 12, 24, 19, 30));
  const hasStrict = function (state, now) {
    return itemsOf(state, now).some(function (x) { return x.planId === strict.plans[0].id; });
  };
  assert.ok(hasStrict(strict.s, at(2026, 12, 24, 19, 30)), '严格周期在自己窗口内出现');
  assert.ok(!hasStrict(strict.s, at(2026, 12, 24, 10, 0)), '严格周期出了当天窗口撤下推荐');
  assert.ok(!hasStrict(strict.s, at(2026, 12, 25, 10, 0)), '严格周期在休息日撤下推荐');
});

check('自创功法频率落存档与校验：默认每天、每年月日与周期参数落盘', function () {
  const ts = at(2026, 12, 23, 9, 0);
  const o = planState([
    { name: '晨读', schedule: { kind: 'daily', startMin: 540, endMin: 660 } },
    { name: '无频率' },
  ], ts);
  assert.deepStrictEqual(o.plans[0].schedule,
    { kind: 'daily', days: [], startMin: 540, endMin: 660, date: '', cycleDays: 0, anchorDate: '', cycleWins: [], times: [], strict: false });
  assert.deepStrictEqual(o.plans[1].schedule,
    { kind: 'daily', days: [], startMin: 0, endMin: 1440, date: '', cycleDays: 0, anchorDate: '', cycleWins: [], times: [], strict: false });

  const base = { name: '周报', chapters: [{ id: 'ch_1', title: '第 1 章', tomatoes: 1 }] };
  assert.strictEqual(game.validatePlan(Object.assign({}, base, {
    schedule: { kind: 'weekly', days: [] },
  })).ok, false);
  assert.strictEqual(game.validatePlan(Object.assign({}, base, {
    schedule: { kind: 'monthly', days: [] },
  })).ok, false);
  assert.strictEqual(game.validatePlan(Object.assign({}, base, {
    schedule: { kind: 'yearly', date: '' },
  })).ok, false);
  assert.strictEqual(game.validatePlan(Object.assign({}, base, {
    schedule: { kind: 'yearly', date: '12-25', startMin: 540, endMin: 600 },
  })).ok, true);
  assert.strictEqual(game.validatePlan(Object.assign({}, base, {
    schedule: { kind: 'cycle', cycleDays: 7, anchorDate: '2026-12-23' },
  })).ok, true);

  const saved = game.savePlan(o.s, Object.assign({}, base, {
    schedule: { kind: 'yearly', date: '12-25', startMin: 540, endMin: 600 },
  }), ts + 1000);
  assert.ok(saved.ok);
  assert.strictEqual(game.focusPlanOf(o.s, saved.plan.id).schedule.date, '12-25');
  const cyc = game.savePlan(o.s, Object.assign({}, base, {
    schedule: { kind: 'cycle', cycleDays: 7, anchorDate: '2026-12-23' },
  }), ts + 2000);
  assert.ok(cyc.ok);
  const cs = game.focusPlanOf(o.s, cyc.plan.id).schedule;
  assert.strictEqual(cs.cycleDays, 7);
  assert.strictEqual(cs.anchorDate, '2026-12-23');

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
  assert.strictEqual(legacy.focus.plans[1].schedule.kind, 'daily');
  assert.deepStrictEqual(legacy.focus.pick, { tasks: [] });
  const again = game.normalizeState(legacy);
  assert.strictEqual(again.focus.plans.length, 2, '迁移被重复执行了');
});

check('修行推荐：先分三档，继续修行优先，未到日期进自由探索，已达标往后让', function () {
  const fixed = function () { return 0.5; };
  const o = planState([
    { name: '晨读', schedule: { kind: 'daily', startMin: 540, endMin: 660 } },
    { name: '周报', schedule: { kind: 'weekly', days: [3], startMin: 540, endMin: 660 } },
    { name: '随手整理' },
    { name: '阅读', schedule: { kind: 'yearly', date: '12-26' } },
  ], at(2026, 12, 20, 9, 0));
  const s = o.s;
  const B = o.plans[1];
  const D = o.plans[3];
  const day = at(2026, 12, 23, 10, 0);
  let r = game.recommendPractice(s, { now: day, rng: fixed });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.primary.planId, B.id, '每周三命中的功法应排在前面');
  assert.strictEqual(r.primary.tier, 'start');
  const early = r.others.filter(function (x) { return x.planId === D.id; })[0];
  assert.ok(early, '非约定日的功法应留在还可以尝试里');
  assert.strictEqual(early.tier, 'explore');
  assert.strictEqual(early.reason, 'offDay');
  assert.ok(r.others.length <= 3);
  // 已达标仍可记录，但不占主推荐：饮水记满 2000 后让位给还没开始的今日候选。
  const s2 = game.createNewState();
  const water = game.savePlan(s2, {
    name: '饮水诀', mode: 'checkin',
    schedule: { kind: 'daily', startMin: 480, endMin: 1320 },
    measure: { type: 'volume', unit: '毫升', recordMode: 'value', target: 2000 },
  }, at(2026, 12, 20, 9, 0)).plan;
  const med = game.savePlan(s2, {
    name: '吃药', mode: 'checkin', schedule: { kind: 'daily' },
    measure: { type: 'count', unit: '片', recordMode: 'count', target: 2 },
  }, at(2026, 12, 20, 9, 1)).plan;
  const read = game.savePlan(s2, {
    name: '阅读诀', mode: 'pomodoro', schedule: { kind: 'yearly', date: '12-26' },
    chapters: [{ id: 'c1', title: '第一章', tomatoes: 1 }],
  }, at(2026, 12, 20, 9, 2)).plan;
  const now = at(2026, 12, 24, 10, 0);
  game.checkIn(s2, water.id, at(2026, 12, 24, 9, 0), '', 500);
  r = game.recommendPractice(s2, { now: now, rng: fixed });
  assert.strictEqual(r.primary.planId, water.id);
  assert.strictEqual(r.primary.tier, 'continue');
  assert.strictEqual(r.primary.reason, 'inProgress');
  assert.strictEqual(r.primary.bigText, '500 / 2000 毫升');
  assert.strictEqual(r.primary.progressText, '今天 500 / 2000 毫升');
  assert.ok(r.others.some(function (x) { return x.planId === read.id && x.tier === 'explore'; }),
    '计划外的功法应出现在可尝试事项里');
  game.checkIn(s2, water.id, at(2026, 12, 24, 9, 30), '', 1500);
  r = game.recommendPractice(s2, { now: at(2026, 12, 24, 9, 35), rng: fixed });
  assert.strictEqual(r.primary.planId, med.id, '已达标的事项让位给还没开始的今日候选');
  assert.strictEqual(r.primary.tier, 'start');
  const doneWater = r.others.filter(function (x) { return x.planId === water.id; })[0];
  assert.ok(doneWater, '已达标的事项仍留在候选里，可继续记录');
  assert.strictEqual(doneWater.doneToday, true);
  assert.strictEqual(doneWater.reason, 'done');
});

check('修行推荐：严格约束只管推荐、记录不拦时刻与次数，停用的功法与章节不进推荐', function () {
  const fixed = function () { return 0.5; };
  const s = game.createNewState();
  const med = game.savePlan(s, {
    name: '吃药', mode: 'checkin',
    schedule: { kind: 'daily', times: [540, 720, 1260], strict: true },
    measure: { type: 'count', unit: '片', recordMode: 'count', target: 2 },
  }, at(2026, 12, 20, 9, 0)).plan;
  const walk = game.savePlan(s, {
    name: '散步', mode: 'checkin', schedule: { kind: 'daily' },
    measure: { type: 'time', unit: '分钟', recordMode: 'value', target: 30 },
  }, at(2026, 12, 20, 9, 1)).plan;
  const hour = function (h, m) { return at(2026, 12, 24, h, m); };
  const find = function (rec, key) {
    if (rec.primary && (rec.primary.planId === key || rec.primary.unitId === key)) return rec.primary;
    for (let i = 0; i < rec.others.length; i += 1) {
      if (rec.others[i].planId === key || rec.others[i].unitId === key) return rec.others[i];
    }
    return null;
  };
  // 7:00 还没到第一个时刻：严格约束的事项不出现在推荐里，但提前仍可手动记录。
  let r = game.recommendPractice(s, { now: hour(7, 0), rng: fixed });
  assert.strictEqual(find(r, med.id), null);
  assert.ok(find(r, walk.id), '不严格的事项随时可以提前');
  assert.ok(game.checkIn(s, med.id, hour(8, 0), '', 1).ok, '严格约束只管推荐，不拦提前记录');
  // 9:05 到点：出现在推荐里；记下第二次后当天目标已满。
  r = game.recommendPractice(s, { now: hour(9, 5), rng: fixed });
  assert.ok(find(r, med.id), '到点后严格约束的事项应出现在推荐里');
  assert.ok(game.checkIn(s, med.id, hour(9, 5), '', 1).ok);
  // 10:00 不在到点槽位：推荐撤下，但记录仍不拦。
  assert.strictEqual(find(game.recommendPractice(s, { now: hour(10, 0), rng: fixed }), med.id), null);
  assert.ok(game.checkIn(s, med.id, hour(10, 0), '', 1).ok, '两次之间也不得拦住记录');
  // 次数记满（2 片）后当天不再推荐，但超额仍可继续记。
  assert.strictEqual(find(game.recommendPractice(s, { now: hour(21, 5), rng: fixed }), med.id), null);
  assert.ok(game.checkIn(s, med.id, hour(21, 5), '', 1).ok, '次数记满后也不得拦住记录');
  // 停用：功法与独立章节都不进推荐，状态落盘并保留。
  const p2 = planState([{ name: '停用工法' }, { name: '照常工法' }], at(2026, 12, 1, 9, 0));
  const off = p2.plans[0];
  const on = p2.plans[1];
  const saved = game.savePlan(p2.s, Object.assign({}, off, { paused: true }), at(2026, 12, 2, 9, 0));
  assert.ok(saved.ok);
  assert.strictEqual(saved.plan.paused, true);
  r = game.recommendPractice(p2.s, { now: at(2026, 12, 10, 10, 0), rng: fixed });
  assert.strictEqual(find(r, off.id), null, '停用的功法不应进推荐');
  assert.ok(find(r, on.id));
  const life = game.savePlan(p2.s, {
    name: '日常生活', mode: 'checkin', executionMode: 'independent', schedule: { kind: 'daily' },
    measure: { type: 'count', unit: '次', recordMode: 'count', target: 1 },
    chapters: [
      { id: 'cw', title: '喝水', paused: true, schedule: { kind: 'daily' },
        measure: { type: 'volume', unit: '毫升', recordMode: 'value', target: 1000 } },
      { id: 'cm', title: '吃药', schedule: { kind: 'daily' },
        measure: { type: 'count', unit: '片', recordMode: 'count', target: 1 } },
    ],
  }, at(2026, 12, 2, 9, 10)).plan;
  r = game.recommendPractice(p2.s, { now: at(2026, 12, 10, 10, 0), rng: fixed });
  assert.strictEqual(find(r, off.id), null);
  assert.ok(find(r, on.id));
  assert.strictEqual(find(r, life.id + ':cw'), null, '停用的章节不应进推荐');
  assert.ok(find(r, life.id + ':cm'), '同功法里未停用的章节照常参与推荐');
  // 每年与指定周期：严格约束只在推荐侧撤下，手动记录一律放行；非约定日仍留自由探索。
  const per = game.createNewState();
  const ann = game.savePlan(per, {
    name: '生日复盘', mode: 'checkin', schedule: { kind: 'yearly', date: '12-24', strict: true },
    measure: { type: 'count', unit: '次', recordMode: 'count', target: 1 },
  }, at(2026, 12, 1, 9, 0)).plan;
  const cyc = game.savePlan(per, {
    name: '理发', mode: 'checkin', schedule: { kind: 'cycle', cycleDays: 3, anchorDate: '2026-12-23', strict: true },
    measure: { type: 'count', unit: '次', recordMode: 'count', target: 1 },
  }, at(2026, 12, 1, 9, 1)).plan;
  let rp = game.recommendPractice(per, { now: at(2026, 12, 24, 10, 0), rng: fixed });
  assert.ok(find(rp, ann.id), '每年这一天进入推荐');
  assert.strictEqual(find(rp, cyc.id), null, '周期未轮到时严格约束撤下推荐');
  assert.ok(game.checkIn(per, cyc.id, at(2026, 12, 24, 10, 5)).ok, '周期未轮到仍可手动记录');
  rp = game.recommendPractice(per, { now: at(2026, 12, 26, 10, 0), rng: fixed });
  assert.strictEqual(find(rp, ann.id), null, '每年非约定日严格约束撤下推荐');
  assert.ok(find(rp, cyc.id), '周期日轮到时进入推荐');
  assert.ok(game.checkIn(per, ann.id, at(2026, 12, 26, 10, 5)).ok, '每年非约定日仍可手动记录');
  const loose = game.createNewState();
  const every4 = game.savePlan(loose, {
    name: '换床单', mode: 'checkin', schedule: { kind: 'cycle', cycleDays: 4, anchorDate: '2026-12-23' },
    measure: { type: 'count', unit: '次', recordMode: 'count', target: 1 },
  }, at(2026, 12, 1, 9, 0)).plan;
  const rl = game.recommendPractice(loose, { now: at(2026, 12, 24, 10, 0), rng: fixed });
  const offCycle = find(rl, every4.id);
  assert.ok(offCycle && offCycle.tier === 'explore' && offCycle.reason === 'cycleRest',
    '周期未轮到的休息日留在自由探索而不是被隐藏，理由说明是休息日');
});

check('修行推荐：顺序只推当前章、独立一章一件、换一个避开看过的、可尝试事项不重样', function () {
  const fixed = function () { return 0.5; };
  const o = planState([
    { name: '读两章书', chapters: [{ id: 'c1', title: '上篇', tomatoes: 1 }, { id: 'c2', title: '下篇', tomatoes: 1 }] },
  ], at(2026, 12, 1, 9, 0));
  const seq = o.plans[0];
  const now = at(2026, 12, 10, 10, 0);
  let r = game.recommendPractice(o.s, { now: now, rng: fixed });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.total, 1, '顺序执行的功法只按整门功法一个单元参与推荐');
  assert.strictEqual(r.primary.unitId, seq.id);
  assert.strictEqual(r.primary.advanceChapterId, 'c1');
  assert.strictEqual(r.primary.chapterText, '第 1 章 · 上篇');
  game.appendFocusLog(o.s, mkLog(seq, now, 1500, 'done'));
  r = game.recommendPractice(o.s, { now: now + 1000, rng: fixed });
  assert.strictEqual(r.total, 1);
  assert.strictEqual(r.primary.advanceChapterId, 'c2', '第一章做满后指向下一章');
  assert.strictEqual(r.primary.chapterText, '第 2 章 · 下篇');

  // 独立执行：章节各算一件，功法本身不再占推荐位。
  const s = game.createNewState();
  const life = game.savePlan(s, {
    name: '日常生活', mode: 'checkin', executionMode: 'independent', schedule: { kind: 'daily' },
    measure: { type: 'count', unit: '次', recordMode: 'count', target: 1 },
    chapters: [
      { id: 'cw', title: '喝水', schedule: { kind: 'daily' }, measure: { type: 'volume', unit: '毫升', recordMode: 'value', target: 1000 } },
      { id: 'cm', title: '吃药', schedule: { kind: 'daily' }, measure: { type: 'count', unit: '片', recordMode: 'count', target: 1 } },
    ],
  }, at(2026, 12, 1, 9, 0)).plan;
  game.savePlan(s, {
    name: '跑步', mode: 'checkin', schedule: { kind: 'daily' },
    measure: { type: 'time', unit: '分钟', recordMode: 'value', target: 30 },
  }, at(2026, 12, 1, 9, 1));
  game.savePlan(s, {
    name: '阅读', mode: 'pomodoro', schedule: { kind: 'daily' },
    chapters: [{ id: 'c1', title: '第一章', tomatoes: 1 }],
  }, at(2026, 12, 1, 9, 2));
  game.checkIn(s, life.id, at(2026, 12, 10, 9, 0), 'cw', 400);
  r = game.recommendPractice(s, { now: at(2026, 12, 10, 10, 0), rng: fixed });
  assert.strictEqual(r.total, 4, '饮水、吃药两章加跑步、阅读，功法本身不重复占位');
  assert.strictEqual(r.primary.unitId, life.id + ':cw');
  assert.strictEqual(r.primary.tier, 'continue');
  assert.ok(r.others[0].planId !== life.id && r.others[1].planId !== life.id,
    '还可尝试的事项优先换一门功法，不把同一门的章节排在最前');
  assert.notStrictEqual(r.others[0].planId, r.others[1].planId);

  // 换一个：排除这一轮看过的，再从头轮；只剩一件时仍返回它。
  const o2 = planState([{ name: '甲' }, { name: '乙' }, { name: '丙' }], at(2026, 12, 1, 9, 0));
  const A = o2.plans[0];
  const B = o2.plans[1];
  const C = o2.plans[2];
  const t = at(2026, 12, 10, 10, 0);
  let rr = game.recommendPractice(o2.s, { now: t, rng: fixed });
  const first = rr.primary.unitId;
  rr = game.recommendPractice(o2.s, { now: t, rng: fixed, exclude: [first] });
  assert.notStrictEqual(rr.primary.unitId, first, '换一个没有避开已经看过的那件');
  assert.strictEqual(rr.others.length, 2, '换一个之后还可以尝试仍列出其余候选');
  const second = rr.primary.unitId;
  rr = game.recommendPractice(o2.s, { now: t, rng: fixed, exclude: [first, second] });
  assert.ok(rr.primary.unitId !== first && rr.primary.unitId !== second);
  rr = game.recommendPractice(o2.s, { now: t, rng: fixed, exclude: [A.id, B.id, C.id] });
  assert.strictEqual(rr.ok, true, '全部看过之后应从头轮而不是卡死');
  assert.strictEqual(rr.others.length, 2, '全部看过之后还可以尝试仍列出其余候选，不会整段消失');
  const one = planState([{ name: '唯一' }], at(2026, 12, 1, 9, 0));
  rr = game.recommendPractice(one.s, { now: t, rng: fixed, exclude: [one.plans[0].id], avoid: one.plans[0].id });
  assert.strictEqual(rr.ok, true);
  assert.strictEqual(rr.primary.planId, one.plans[0].id);
  // 空池：明确返回 empty。
  assert.deepStrictEqual(game.recommendPractice(game.createNewState(), { now: t }), { ok: false, reason: 'empty' });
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

  // 今天两门都做完了：推荐仍给出其中一门，归在继续修行里且标明今天已练过。
  const r = game.recommendPractice(s, { now: today + 10000000, rng: function () { return 0.5; } });
  assert.strictEqual(r.ok, true);
  assert.ok(r.primary.planId === A.id || r.primary.planId === B.id);
  assert.strictEqual(r.primary.tier, 'continue');
  assert.strictEqual(r.primary.doneToday, true);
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

  let r = game.recommendPractice(s, { now: t0, rng: fixed });
  assert.strictEqual(r.primary.planId, water.id, '窗口内未做过的喝水应排最前');
  assert.strictEqual(r.primary.tier, 'start', '今天还没开始的事项归在开启修行');
  assert.strictEqual(r.primary.mode, 'checkin');
  assert.strictEqual(r.primary.target, 3);
  assert.strictEqual(r.primary.reason, 'never');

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

  // 凑够次数后喝水让出主位，先推今天还没开始的其他事项；喝水仍留在可尝试里。
  const fixed2 = function () { return 0.5; };
  r = game.recommendPractice(s, { now: t0 + 4 * 60000, rng: fixed2 });
  assert.notStrictEqual(r.primary.planId, water.id, '喝水凑够后不应继续占主位');
  assert.strictEqual(r.primary.planId, pom.id, '还没开始的番茄钟应接替主位');
  assert.strictEqual(r.primary.tier, 'start');
  assert.ok(r.others.some(function (x) { return x.planId === bath.id; }), '同类的洗澡也还在候选里');
  const doneWater = r.others.filter(function (x) { return x.planId === water.id; })[0];
  assert.ok(doneWater, '已达标的事项仍留在可尝试里');
  assert.strictEqual(doneWater.reason, 'done');
  assert.strictEqual(doneWater.doneToday, true);

  // 其余功法也都完成或达标后，主位回到继续修行里已做过的番茄钟，压在已达标打卡之上。
  game.appendFocusLog(s, mkLog(pom, t0 + 4 * 60000, 25 * 60, 'done', 'study'));
  game.checkIn(s, bath.id, t0 + 5 * 60000);
  r = game.recommendPractice(s, { now: t0 + 6 * 60000, rng: fixed2 });
  assert.strictEqual(r.primary.planId, pom.id, '三件都做过之后主位落在继续修行的番茄钟');
  assert.strictEqual(r.primary.tier, 'continue');
  assert.strictEqual(r.primary.doneToday, true);
  assert.strictEqual(r.primary.reason, 'pomoAgain');

  // 还没凑够但今天已记过时，归继续修行并报正在积累。
  const s2 = game.createNewState();
  const w2 = game.savePlan(s2, {
    name: '喝水', mode: 'checkin', target: 4, schedule: { kind: 'daily', startMin: 480, endMin: 1320 },
  }, t0).plan;
  game.checkIn(s2, w2.id, t0 + 60000);
  const r2 = game.recommendPractice(s2, { now: t0 + 2 * 60000, rng: fixed });
  assert.strictEqual(r2.primary.planId, w2.id);
  assert.strictEqual(r2.primary.tier, 'continue');
  assert.strictEqual(r2.primary.reason, 'inProgress');
  assert.strictEqual(r2.primary.todayCount, 1);
  assert.strictEqual(r2.primary.doneToday, false);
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
  assert.deepStrictEqual(game.normalizeSchedule({ kind: 'cycle', cycleDays: 3, times: [480] }).times, [480],
    '指定周期频率同样支持具体时刻点');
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

  let r = game.recommendPractice(s, { now: at(2026, 12, 24, 7, 30), rng: fixed });
  assert.strictEqual(r.primary.planId, water.id);
  assert.strictEqual(r.primary.tier, 'start');
  assert.strictEqual(r.primary.reason, 'laterTime');
  assert.strictEqual(r.primary.slotTime, '08:00');
  assert.strictEqual(r.primary.doneToday, false);

  r = game.recommendPractice(s, { now: at(2026, 12, 24, 9, 0), rng: fixed });
  assert.strictEqual(r.primary.reason, 'dueTime');
  assert.strictEqual(r.primary.slotTime, '08:00');
  assert.strictEqual(r.primary.target, 4, '设了时刻点后当天次数由时刻点个数决定');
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
  // 今天已经开始、还没记满：继续修行优先，下一个时刻仍报在 slotTime 上。
  r = game.recommendPractice(s, { now: at(2026, 12, 24, 11, 0), rng: fixed });
  assert.strictEqual(r.primary.planId, water.id);
  assert.strictEqual(r.primary.tier, 'continue');
  assert.strictEqual(r.primary.reason, 'inProgress');
  assert.strictEqual(r.primary.slotTime, '12:00');

  r = game.recommendPractice(s, { now: at(2026, 12, 24, 12, 10), rng: fixed });
  assert.strictEqual(r.primary.tier, 'continue');
  assert.strictEqual(r.primary.reason, 'inProgress');
  assert.strictEqual(r.primary.slotTime, '12:00');
  game.checkIn(s, water.id, at(2026, 12, 24, 12, 10));
  game.checkIn(s, water.id, at(2026, 12, 24, 14, 5));
  slots = game.scheduleSlots(water.schedule, s.focus.logs, at(2026, 12, 24, 15, 0), water.id);
  assert.strictEqual(slots.complete, true);
  assert.strictEqual(slots.doneCount, 4);
  r = game.recommendPractice(s, { now: at(2026, 12, 24, 15, 0), rng: fixed });
  assert.strictEqual(r.primary.doneToday, true);
  assert.strictEqual(r.primary.tier, 'continue');
  assert.strictEqual(r.primary.reason, 'done');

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
    schedule: { kind: 'daily' },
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

  // 章节频率的重复日与每年月日同样要校验。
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
    schedule: { kind: 'daily' },
    chapters: [
      { id: 'ch_water', title: '喝水', tomatoes: 1, schedule: { kind: 'daily', times: [480, 600, 720] } },
      { id: 'ch_meal', title: '吃饭', tomatoes: 1, schedule: { kind: 'daily', times: [540, 1080] } },
      { id: 'ch_sleep', title: '睡觉', tomatoes: 1, schedule: { kind: 'daily', times: [1320] } },
    ],
  }, t0).plan;

  // 08:05：喝水的 08:00 已到点，吃饭 09:00 和睡觉 22:00 还没到。
  let r = game.recommendPractice(s, { now: at(2026, 12, 24, 8, 5), rng: fixed });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.primary.planId, life.id);
  assert.strictEqual(r.primary.chapterId, 'ch_water');
  assert.strictEqual(r.primary.unitId, life.id + ':ch_water');
  assert.strictEqual(r.primary.title, '日常生活 · 喝水');
  assert.strictEqual(r.primary.tier, 'start');
  assert.strictEqual(r.primary.reason, 'dueTime');
  assert.strictEqual(r.primary.slotTime, '08:00');
  assert.strictEqual(r.primary.scheduleText, '每天 08:00、10:00、12:00');

  const c1 = game.checkIn(s, life.id, at(2026, 12, 24, 8, 6), 'ch_water');
  assert.strictEqual(c1.ok, true);
  assert.strictEqual(c1.log.chapterId, 'ch_water');
  assert.strictEqual(c1.log.chapterTitle, '喝水');
  assert.strictEqual(c1.todayCount, 1, '喝水认领了 08:00 的槽位');
  assert.strictEqual(c1.target, 3);
  assert.strictEqual(game.todayCheckinCount(s, life.id, at(2026, 12, 24, 8, 6), 'ch_meal'), 0,
    '喝水记一次不算到吃饭头上');

  // 09:05：喝水已开始但还没记满，继续修行压在前面；吃饭到点，落在还可以尝试里。
  const findUnit = function (rec, unitId) {
    const all = [rec.primary].concat(rec.others);
    for (let i = 0; i < all.length; i += 1) if (all[i].unitId === unitId) return all[i];
    return null;
  };
  r = game.recommendPractice(s, { now: at(2026, 12, 24, 9, 5), rng: fixed });
  assert.strictEqual(r.primary.unitId, life.id + ':ch_water');
  assert.strictEqual(r.primary.tier, 'continue');
  assert.strictEqual(r.primary.reason, 'inProgress');
  assert.strictEqual(r.primary.slotTime, '10:00');
  const meal = findUnit(r, life.id + ':ch_meal');
  assert.ok(meal, '到点的吃饭应出现在可尝试里');
  assert.strictEqual(meal.tier, 'start');
  assert.strictEqual(meal.reason, 'dueTime');
  assert.strictEqual(meal.slotTime, '09:00');
  const c2 = game.checkIn(s, life.id, at(2026, 12, 24, 9, 6), 'ch_meal');
  assert.strictEqual(c2.log.chapterId, 'ch_meal');
  assert.strictEqual(c2.todayCount, 1);
  assert.strictEqual(game.todayCheckinCount(s, life.id, at(2026, 12, 24, 9, 6), 'ch_water'), 1);

  // 10:05：喝水 10:00 的下一时刻已到，仍归继续修行；22:05 睡觉到点，出现在可尝试里。
  r = game.recommendPractice(s, { now: at(2026, 12, 24, 10, 5), rng: fixed });
  assert.strictEqual(r.primary.unitId, life.id + ':ch_water');
  assert.strictEqual(r.primary.slotTime, '10:00');
  game.checkIn(s, life.id, at(2026, 12, 24, 10, 6), 'ch_water');
  r = game.recommendPractice(s, { now: at(2026, 12, 24, 22, 5), rng: fixed });
  assert.strictEqual(r.primary.tier, 'continue', '喝水和吃饭都还有没记满的，继续修行仍在主位');
  const sleep = findUnit(r, life.id + ':ch_sleep');
  assert.ok(sleep, '22:00 到点的睡觉应出现在可尝试里');
  assert.strictEqual(sleep.reason, 'dueTime');
  assert.strictEqual(sleep.slotTime, '22:00');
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
    schedule: { kind: 'daily' },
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

  // 显式执行方式：顺序执行即使残留章节频率也清掉；独立执行缺频率时补「每天」。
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
  assert.strictEqual(norm.chapters[0].schedule.kind, 'daily', '独立执行缺频率时补每天');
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
    name: '学习计划', focusMin: 25, executionMode: 'sequential', schedule: { kind: 'daily' },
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
    id: p.id, name: '学习计划', focusMin: 25, executionMode: 'sequential', schedule: { kind: 'daily' },
    chapters: [{ id: 'ch_b', title: '集合框架', tomatoes: 1 }],
  }, t0 + 3000).plan;
  cur = game.currentChapter(edited, s.focus.logs);
  assert.strictEqual(cur.chapter.id, 'ch_b', '删掉顺序章后由后续章节顺延接上');
  assert.strictEqual(cur.done, 0, '已删章的记录不算到后续章节头上');
  assert.strictEqual(s.focus.logs.length, 2, '删章不抹历史记录');

  // 独立执行功法各章互不依赖，没有顺序推进链。
  const onlyInd = game.savePlan(s, {
    name: '日常生活', mode: 'checkin', executionMode: 'independent', schedule: { kind: 'daily' },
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

// ---------- 计量规则：每个事项独立的计量方式、记录方式与目标值 ----------

check('计量规则：归一、字段校验与摘要文案', function () {
  const w = game.normalizeMeasure({ type: 'volume', unit: '毫升', recordMode: 'value', target: 2000 });
  assert.deepStrictEqual(w, {
    type: 'volume', unit: '毫升', recordMode: 'value', aggregation: 'sum', target: 2000,
  });
  assert.strictEqual(game.measureText(w), '每天累计 2000 毫升');
  assert.strictEqual(game.measureText({ type: 'count', unit: '个', recordMode: 'value', target: 50 }),
    '每天累计 50 个');
  assert.strictEqual(game.measureText({ type: 'count', unit: '片', recordMode: 'count', target: 50 }),
    '每天 20 片', '按次数打卡的目标次数沿用 1–20 的上限');
  const log = game.normalizeMeasure({ type: 'mass', unit: '公斤', recordMode: 'log', target: 88 });
  assert.strictEqual(log.aggregation, 'latest');
  assert.strictEqual(log.target, 1, '不累计的记录方式目标恒为 1');
  assert.strictEqual(game.measureText(log), '每天记一次 公斤');
  const none = game.normalizeMeasure({ type: 'none', recordMode: 'value', target: 9 });
  assert.strictEqual(none.recordMode, 'count', '只记完成只允许计数打卡');
  assert.strictEqual(none.target, 1);
  assert.strictEqual(none.unit, '次');
  assert.strictEqual(game.normalizeMeasure({ type: 'volume', recordMode: 'count', target: 3 }).recordMode,
    'value', '容量不支持计数打卡，退回记录实际量');
  const bad = game.normalizeMeasure({ type: 'weird', unit: '公里', recordMode: 'log', target: 'x' });
  assert.strictEqual(bad.type, 'count');
  assert.strictEqual(bad.unit, '次');
  assert.strictEqual(bad.recordMode, 'count');
  assert.strictEqual(game.normalizeMeasure({ type: 'distance', recordMode: 'value', target: 1.555 }).target, 1.56);
  assert.strictEqual(game.normalizeMeasure({ type: 'volume', recordMode: 'value', target: 99999999 }).target,
    game.FOCUS_LIMITS.measureTargetMax);
  assert.deepStrictEqual(game.MEASURE_TYPES,
    ['count', 'time', 'volume', 'distance', 'quantity', 'mass', 'none']);
  assert.deepStrictEqual(game.MEASURE_RECORD_MODES, ['value', 'count', 'log']);
  assert.strictEqual(game.validatePlan({
    name: '喝水', mode: 'checkin', measure: { type: 'weird' },
  }).ok, false, '未知计量方式应拦下');
  assert.strictEqual(game.validatePlan({
    name: '喝水', mode: 'checkin', measure: { type: 'volume', recordMode: 'weird' },
  }).ok, false, '未知记录方式应拦下');
  assert.strictEqual(game.validatePlan({
    name: '喝水', mode: 'checkin', measure: { type: 'volume', recordMode: 'value', target: 0 },
  }).ok, false, '非正目标值应拦下');
  assert.strictEqual(game.validatePlan({
    name: '喝水', mode: 'checkin', measure: { type: 'volume', unit: '毫升', recordMode: 'value', target: 2000 },
  }).ok, true);
});

check('计量规则：按实际量累计达标，允许超额且仍可继续记录', function () {
  const s = game.createNewState();
  const t0 = at(2026, 12, 24, 8, 0);
  const water = game.savePlan(s, {
    name: '喝水', mode: 'checkin',
    schedule: { kind: 'daily', startMin: 480, endMin: 1320 },
    measure: { type: 'volume', unit: '毫升', recordMode: 'value', target: 2000 },
  }, t0).plan;
  assert.deepStrictEqual(water.measure, {
    type: 'volume', unit: '毫升', recordMode: 'value', aggregation: 'sum', target: 2000,
  });
  assert.strictEqual(water.target, 2000);
  assert.strictEqual(game.checkIn(s, water.id, t0 + 60000).ok, false, '按实际量记录必须先填数量');
  assert.strictEqual(game.checkIn(s, water.id, t0 + 60000, '', 0).ok, false);
  assert.strictEqual(game.checkIn(s, water.id, t0 + 60000, '', -5).ok, false);
  let c = game.checkIn(s, water.id, t0 + 60000, '', 500);
  assert.strictEqual(c.ok, true);
  assert.strictEqual(c.todayCount, 500);
  assert.strictEqual(c.target, 2000);
  assert.strictEqual(c.complete, false);
  assert.strictEqual(c.log.actualValue, 500);
  assert.strictEqual(c.log.unit, '毫升');
  c = game.checkIn(s, water.id, t0 + 120000, '', 600);
  assert.strictEqual(c.todayCount, 1100);
  assert.strictEqual(c.complete, false);
  c = game.checkIn(s, water.id, t0 + 180000, '', 900);
  assert.strictEqual(c.todayCount, 2000);
  assert.strictEqual(c.complete, true, '累计达到目标即自动标记完成');
  c = game.checkIn(s, water.id, t0 + 240000, '', 300);
  assert.strictEqual(c.ok, true, '达标后仍允许继续记录');
  assert.strictEqual(c.todayCount, 2300, '超额继续累加');
  assert.strictEqual(c.complete, true);
  const prog = game.measureProgress(water.measure, s.focus.logs, t0 + 300000, water.id);
  assert.strictEqual(prog.total, 2300);
  assert.strictEqual(prog.count, 4);
  assert.strictEqual(prog.complete, true);
  assert.strictEqual(game.measureProgressText(prog), '今天 2300 / 2000 毫升');
  // 推荐按容量的累计值报进度与理由，单位随计量规则带出。
  const r = game.recommendPractice(s, { now: t0 + 300000, rng: function () { return 0.5; } });
  assert.strictEqual(r.primary.planId, water.id);
  assert.strictEqual(r.primary.tier, 'continue');
  assert.strictEqual(r.primary.unit, '毫升');
  assert.strictEqual(r.primary.target, 2000);
  assert.strictEqual(r.primary.todayCount, 2300);
  assert.strictEqual(r.primary.bigText, '2300 / 2000 毫升');
  assert.strictEqual(r.primary.doneToday, true);
  assert.strictEqual(r.primary.reason, 'done');
  // 存档归一后实际值与单位保留，跨日不占今天累计。
  const norm = game.normalizeState({ version: game.SAVE_VERSION, skills: {}, focus: s.focus });
  assert.strictEqual(norm.focus.logs[0].actualValue, 500);
  assert.strictEqual(norm.focus.logs[0].unit, '毫升');
  assert.strictEqual(norm.focus.plans[0].measure.target, 2000);
  const nextDay = game.measureProgress(norm.focus.plans[0].measure, norm.focus.logs,
    at(2026, 12, 25, 8, 0), water.id);
  assert.strictEqual(nextDay.total, 0);
  assert.strictEqual(nextDay.complete, false, '昨天的记录不占今天的累计');
});

check('计量规则：不累计记一次即完成，独立执行各章各配一套', function () {
  const s = game.createNewState();
  const t0 = at(2026, 12, 24, 8, 0);
  const weight = game.savePlan(s, {
    name: '体重', mode: 'checkin', schedule: { kind: 'daily' },
    measure: { type: 'mass', unit: '公斤', recordMode: 'log', target: 99 },
  }, t0).plan;
  assert.strictEqual(weight.measure.target, 1);
  assert.strictEqual(weight.measure.aggregation, 'latest');
  assert.strictEqual(weight.measure.type, 'mass');
  let p0 = game.measureProgress(weight.measure, [], t0, weight.id);
  assert.strictEqual(p0.complete, false);
  assert.strictEqual(p0.hasRecord, false);
  let c = game.checkIn(s, weight.id, t0 + 60000, '', 70.5);
  assert.strictEqual(c.ok, true);
  assert.strictEqual(c.complete, true, '不累计的事项记一次即算完成');
  assert.strictEqual(c.progress.total, 70.5);
  c = game.checkIn(s, weight.id, t0 + 120000, '', 69.8);
  assert.strictEqual(c.progress.total, 69.8, '不累计取最近一次数值');
  assert.strictEqual(c.progress.count, 2);
  assert.strictEqual(game.measureProgressText(c.progress), '今天 69.8 公斤');

  // 日常生活：喝水按毫升累计、吃药按片计数、体重只记数值，各章各配一套计量规则。
  const life = game.savePlan(s, {
    name: '日常生活', mode: 'checkin', executionMode: 'independent',
    schedule: { kind: 'daily' },
    measure: { type: 'count', unit: '次', recordMode: 'count', target: 1 },
    chapters: [
      { id: 'ch_water', title: '喝水', schedule: { kind: 'daily', times: [480, 600] },
        measure: { type: 'volume', unit: '毫升', recordMode: 'value', target: 1000 } },
      { id: 'ch_med', title: '吃药', schedule: { kind: 'daily', times: [540, 1320] },
        measure: { type: 'count', unit: '片', recordMode: 'count', target: 2 } },
      { id: 'ch_weight', title: '体重', schedule: { kind: 'daily', times: [1320] },
        measure: { type: 'mass', unit: '公斤', recordMode: 'log' } },
    ],
  }, t0).plan;
  const units = game.scheduleUnits(life);
  assert.strictEqual(units.length, 3);
  assert.strictEqual(units[0].measure.unit, '毫升');
  assert.strictEqual(units[1].measure.unit, '片');
  assert.strictEqual(units[2].measure.recordMode, 'log');
  assert.strictEqual(life.measure.target, 1, '功法层保留模板，不覆盖章节各自的计量规则');
  const cw = game.checkIn(s, life.id, at(2026, 12, 24, 8, 5), 'ch_water', 300);
  assert.strictEqual(cw.ok, true);
  assert.strictEqual(cw.todayCount, 300);
  assert.strictEqual(cw.target, 1000);
  assert.strictEqual(cw.complete, false);
  assert.strictEqual(cw.log.chapterId, 'ch_water');
  const medProg = game.measureProgress(units[1].measure, s.focus.logs,
    at(2026, 12, 24, 8, 6), life.id, 'ch_med');
  assert.strictEqual(medProg.total, 0, '喝水的记录不串到吃药头上');
  const waterProg = game.measureProgress(units[0].measure, s.focus.logs,
    at(2026, 12, 24, 8, 6), life.id, 'ch_water');
  assert.strictEqual(waterProg.total, 300);
  // 09:05：喝水已开头继续修行，吃药到点且未达标，落在可尝试里并带各章的计量进度。
  const fixed = function () { return 0.5; };
  const findIn = function (rec, unitId) {
    const all = [rec.primary].concat(rec.others);
    for (let i = 0; i < all.length; i += 1) if (all[i].unitId === unitId) return all[i];
    return null;
  };
  let r = game.recommendPractice(s, { now: at(2026, 12, 24, 9, 5), rng: fixed });
  assert.strictEqual(r.primary.unitId, life.id + ':ch_water');
  assert.strictEqual(r.primary.tier, 'continue');
  assert.strictEqual(r.primary.bigText, '300 / 1000 毫升');
  const medView = findIn(r, life.id + ':ch_med');
  assert.ok(medView, '到点的吃药应出现在可尝试里');
  assert.strictEqual(medView.chapterId, 'ch_med');
  assert.strictEqual(medView.tier, 'start');
  assert.strictEqual(medView.reason, 'dueTime');
  assert.strictEqual(medView.unit, '片');
  assert.strictEqual(medView.target, 2);
  game.checkIn(s, life.id, at(2026, 12, 24, 9, 1), 'ch_med', 1);
  const cm = game.checkIn(s, life.id, at(2026, 12, 24, 9, 5), 'ch_med', 1);
  assert.strictEqual(cm.todayCount, 2);
  assert.strictEqual(cm.target, 2);
  assert.strictEqual(cm.complete, true);
  assert.strictEqual(cm.log.unit, '片');
  const wp2 = game.measureProgress(units[0].measure, s.focus.logs,
    at(2026, 12, 24, 9, 6), life.id, 'ch_water');
  assert.strictEqual(wp2.total, 300, '吃药记录不算进喝水累计');
  const r2 = game.recommendPractice(s, { now: at(2026, 12, 24, 10, 5), rng: fixed });
  assert.strictEqual(r2.primary.chapterId, 'ch_water');
  assert.strictEqual(r2.primary.tier, 'continue');
  assert.strictEqual(r2.primary.reason, 'inProgress');
  assert.strictEqual(r2.primary.unit, '毫升');
  assert.strictEqual(r2.primary.target, 1000);
  assert.strictEqual(r2.primary.todayCount, 300);
  const medDone = findIn(r2, life.id + ':ch_med');
  assert.ok(medDone);
  assert.strictEqual(medDone.doneToday, true);
  assert.strictEqual(medDone.reason, 'done', '吃药记满后让位，仍留在可尝试里');

  // 执行方式切换时计量规则随频率一起搬运与清空；独立章节缺计量规则时继承功法模板。
  const s2 = game.createNewState();
  const vol = { type: 'volume', unit: '毫升', recordMode: 'value', target: 2000 };
  const seq = game.savePlan(s2, {
    name: '喝水', mode: 'checkin', measure: vol, schedule: { kind: 'daily' },
    chapters: [{ id: 'c1', title: '喝水' }],
  }, t0).plan;
  assert.strictEqual(seq.chapters[0].measure, null, '顺序执行章节不持有计量规则');
  const ind = game.savePlan(s2, {
    id: seq.id, name: '喝水', mode: 'checkin', executionMode: 'independent',
    measure: vol, schedule: { kind: 'daily' },
    chapters: [{ id: 'c1', title: '喝水', schedule: { kind: 'daily', times: [480] } }],
  }, t0 + 1).plan;
  assert.strictEqual(ind.chapters[0].measure.unit, '毫升');
  assert.strictEqual(ind.chapters[0].measure.target, 2000);
  const back = game.savePlan(s2, {
    id: seq.id, name: '喝水', mode: 'checkin', executionMode: 'sequential',
    measure: vol, schedule: { kind: 'daily' },
    chapters: [{ id: 'c1', title: '喝水', measure: vol }],
  }, t0 + 2).plan;
  assert.strictEqual(back.chapters[0].measure, null, '改回顺序执行清掉章节计量规则');
  assert.strictEqual(back.measure.target, 2000);
});

check('计量规则：老档打卡按原次数与时刻点补计数规则，二次归一稳定', function () {
  const legacy = game.normalizeState({
    version: game.SAVE_VERSION, skills: {},
    focus: {
      plans: [
        { id: 'own_a', name: '喝水', mode: 'checkin', target: 8,
          schedule: { kind: 'daily', startMin: 480, endMin: 1320 },
          chapters: [{ id: 'ch_1', title: '第 1 章' }] },
        { id: 'own_b', name: '喝水时刻', mode: 'checkin', target: 2,
          schedule: { kind: 'daily', times: [480, 600, 720, 840] },
          chapters: [{ id: 'ch_1', title: '第 1 章' }] },
        { id: 'own_c', name: '日常生活', mode: 'checkin', executionMode: 'independent',
          schedule: { kind: 'daily' },
          chapters: [
            { id: 'c1', title: '喝水', schedule: { kind: 'daily', times: [480, 600] } },
            { id: 'c2', title: '吃药', schedule: { kind: 'daily', times: [540] } },
          ] },
      ],
      logs: [],
    },
  }).focus.plans;
  assert.strictEqual(legacy[0].measure.type, 'count');
  assert.strictEqual(legacy[0].measure.unit, '次');
  assert.strictEqual(legacy[0].measure.target, 8, '老档每天次数转成按次数计量的目标');
  assert.strictEqual(legacy[1].measure.target, 4, '老档设了时刻点按时刻个数补目标');
  assert.strictEqual(legacy[2].chapters[0].measure.target, 2);
  assert.strictEqual(legacy[2].chapters[1].measure.target, 1);
  assert.strictEqual(legacy[2].chapters[1].measure.unit, '次');
  const again = game.normalizeState({
    version: game.SAVE_VERSION, skills: {}, focus: { plans: legacy, logs: [] },
  }).focus.plans;
  assert.deepStrictEqual(again[1].measure, legacy[1].measure);
  assert.deepStrictEqual(again[2].chapters[0].measure, legacy[2].chapters[0].measure);
  const oldPlan = game.normalizeState({
    version: game.SAVE_VERSION, skills: {}, focus: { plans: [{ id: 'own_old', name: '晨读' }], logs: [] },
  }).focus.plans[0];
  assert.strictEqual(oldPlan.measure.type, 'count');
  assert.strictEqual(oldPlan.measure.recordMode, 'count');
  assert.strictEqual(oldPlan.measure.target, 1);
});

check('模式归章节：独立执行每章各自选打卡或番茄，顺序执行跟随功法', function () {
  const s = game.createNewState();
  const t0 = at(2026, 12, 20, 9, 0);
  const life = game.savePlan(s, {
    name: '日常生活', mode: 'pomodoro', executionMode: 'independent',
    schedule: { kind: 'daily' },
    measure: { type: 'count', unit: '次', recordMode: 'count', target: 1 },
    chapters: [
      { id: 'cw', title: '喝水', mode: 'checkin', schedule: { kind: 'daily' },
        measure: { type: 'volume', unit: '毫升', recordMode: 'value', target: 2000 } },
      { id: 'cr', title: '晨读', mode: 'pomodoro', tomatoes: 1, schedule: { kind: 'daily' } },
    ],
  }, t0).plan;
  assert.strictEqual(life.mode, 'checkin', '独立执行时功法层 mode 跟随首章');
  const units = game.scheduleUnits(life);
  assert.strictEqual(units[0].mode, 'checkin');
  assert.strictEqual(units[1].mode, 'pomodoro');
  assert.strictEqual(game.unitOf(life, 'cr').mode, 'pomodoro');

  // 番茄章不接受打卡，打卡章按本章计量规则累计。
  const bad = game.checkIn(s, life.id, at(2026, 12, 21, 10, 0), 'cr', 1);
  assert.strictEqual(bad.ok, false);
  assert.ok(/不是打卡模式/.test(bad.msg));
  const ok = game.checkIn(s, life.id, at(2026, 12, 21, 10, 0), 'cw', 500);
  assert.strictEqual(ok.ok, true);
  assert.strictEqual(ok.todayCount, 500);
  assert.strictEqual(ok.target, 2000);

  // 推荐按章模式分流：打卡章报计量进度，番茄章报分钟数。
  const r = game.recommendPractice(s, { now: at(2026, 12, 21, 11, 0), rng: function () { return 0.5; } });
  assert.strictEqual(r.primary.unitId, life.id + ':cw');
  assert.strictEqual(r.primary.isCheckin, true);
  assert.strictEqual(r.primary.reason, 'inProgress');
  assert.strictEqual(r.primary.bigText, '500 / 2000 毫升');
  const read = r.others.filter(function (x) { return x.unitId === life.id + ':cr'; })[0];
  assert.ok(read, '番茄章应进入可尝试');
  assert.strictEqual(read.isCheckin, false);
  assert.strictEqual(read.bigText, '25 分钟');

  // 老档独立章节没有模式时继承功法模式。
  const legacy = game.normalizeState({
    version: game.SAVE_VERSION, skills: {},
    focus: {
      plans: [
        { id: 'own_l1', name: '日常打卡', mode: 'checkin', executionMode: 'independent',
          chapters: [{ id: 'c1', title: '喝水' }, { id: 'c2', title: '吃药' }] },
        { id: 'own_l2', name: '日常番茄', mode: 'pomodoro', executionMode: 'independent',
          chapters: [{ id: 'c1', title: '晨读' }] },
      ],
      logs: [],
    },
  }).focus.plans;
  assert.strictEqual(legacy[0].chapters[0].mode, 'checkin');
  assert.strictEqual(legacy[0].chapters[1].mode, 'checkin');
  assert.strictEqual(legacy[1].chapters[0].mode, 'pomodoro');

  // 顺序执行只有整门功法一个单元，章节不单独带模式，传了也以功法为准。
  const seq = game.savePlan(s, {
    name: '顺序打卡', mode: 'checkin', executionMode: 'sequential',
    schedule: { kind: 'daily' },
    measure: { type: 'count', unit: '次', recordMode: 'count', target: 2 },
    chapters: [{ id: 's1', title: '第一', mode: 'pomodoro' }],
  }, t0 + 60000).plan;
  assert.strictEqual(seq.chapters[0].mode, null);
  assert.strictEqual(game.scheduleUnits(seq)[0].mode, 'checkin');
  assert.strictEqual(game.checkIn(s, seq.id, at(2026, 12, 21, 10, 0)).ok, true);
});

check('番茄时长归章节：每章各设专注与休息，开轮、休息与补记按章取时长', function () {
  const s = game.createNewState();
  const t0 = at(2026, 12, 27, 9, 0);
  const plan = game.savePlan(s, {
    name: '分章时长', mode: 'pomodoro',
    chapters: [
      { id: 'ch_1', title: '第 1 章', tomatoes: 1, focusMin: 25, breakMin: 5 },
      { id: 'ch_2', title: '第 2 章', tomatoes: 2, focusMin: 40, breakMin: 0 },
    ],
  }, t0).plan;
  assert.strictEqual(plan.chapters[0].focusMin, 25);
  assert.strictEqual(plan.chapters[1].focusMin, 40);
  assert.strictEqual(plan.chapters[1].breakMin, 0);
  // 二次保存（读档后再编辑）不丢章节时长。
  const norm = game.savePlan(s, JSON.parse(JSON.stringify(plan)), t0).plan;
  assert.strictEqual(norm.chapters[1].focusMin, 40);
  assert.strictEqual(norm.chapters[1].breakMin, 0);
  const rt = game.createFocusRuntime(norm, norm.chapters[1], {}, t0);
  assert.strictEqual(rt.plannedSec, 40 * 60, '开轮按章节专注时长');
  const brk = game.startBreakRuntime({ chapterId: norm.chapters[1].id }, norm, at(2026, 12, 27, 9, 40));
  assert.strictEqual(brk.plannedSec, 0, '休息按章节休息时长');
  const mk = game.makeupFocusLog(s, norm.id, { chapterId: norm.chapters[1].id }, at(2026, 12, 27, 10, 0));
  assert.strictEqual(mk.plannedSec, 40 * 60, '补记按章节专注时长');
  // 老档章节缺时长时继承功法默认值，旧行为不退化。
  const legacy = game.savePlan(s, {
    name: '老功法', mode: 'pomodoro', focusMin: 30, breakMin: 8,
    chapters: [{ id: 'ch_l', title: '第 1 章', tomatoes: 1 }], schedule: { kind: 'daily' },
    measure: { type: 'count', unit: '次', recordMode: 'count', target: 1 },
  }, t0).plan;
  assert.strictEqual(legacy.chapters[0].focusMin, 30);
  assert.strictEqual(legacy.chapters[0].breakMin, 8);
  // 老档功法层留着 25 分钟，章节改成 50 后推荐卡也按章节显示。
  const s2 = game.createNewState();
  const gym = game.savePlan(s2, {
    name: '健身', mode: 'pomodoro', focusMin: 25, executionMode: 'independent',
    chapters: [{ id: 'g1', title: '卧推', tomatoes: 1, focusMin: 50 }],
  }, t0).plan;
  assert.strictEqual(gym.focusMin, 25);
  assert.strictEqual(game.recommendPractice(s2, { now: t0 }).primary.bigText, '50 分钟');
});

check('打卡补记指定时间与取消：按实际发生日归账，取消后计量与槽位回退', function () {
  const s = game.createNewState();
  const now = at(2026, 12, 27, 10, 0);
  const yesterday = at(2026, 12, 26, 8, 10);
  const plan = game.savePlan(s, {
    name: '吃药', mode: 'checkin', executionMode: 'independent',
    schedule: { kind: 'daily', times: [480, 720, 1260] },
    measure: { type: 'count', unit: '片', recordMode: 'count', target: 2 },
    chapters: [{
      id: 'ch_1', title: '早药', mode: 'checkin',
      schedule: { kind: 'daily', times: [480, 720, 1260] },
      measure: { type: 'count', unit: '片', recordMode: 'count', target: 2 },
    }],
  }, at(2026, 12, 20, 9, 0)).plan;
  const cid = plan.chapters[0].id;
  const u = game.unitOf(plan, cid);
  // 补记到昨天 8:10：日志时间与 dayKey 按指定时间，不占今天的进度。
  const r = game.checkIn(s, plan.id, now, cid, 1, yesterday, '早餐后服用');
  assert.ok(r.ok, '指定过去时间可以补记');
  assert.strictEqual(r.log.startedAt, yesterday);
  assert.strictEqual(r.log.dayKey, '2026-12-26');
  assert.strictEqual(r.log.note, '早餐后服用', '备注随打卡一起保存');
  assert.strictEqual(r.dayKey, '2026-12-26');
  assert.strictEqual(game.measureProgress(u.measure, s.focus.logs, now, plan.id, cid).total, 0,
    '补记昨天的打卡不计入今天进度');
  const yProg = game.measureProgress(u.measure, s.focus.logs, yesterday, plan.id, cid);
  assert.strictEqual(yProg.total, 1, '补记计入昨天进度');
  assert.strictEqual(game.measureProgressText(yProg, '当日'), '当日 1 / 2 片');
  const ySlots = game.scheduleSlots(u.schedule, s.focus.logs, yesterday, plan.id, cid);
  assert.strictEqual(ySlots.doneCount, 1, '按实际时间认领昨天时刻槽位');
  assert.strictEqual(ySlots.slots[0], 'done');
  // 未来时间与非法时间不可记。
  assert.strictEqual(game.checkIn(s, plan.id, now, cid, 1, at(2026, 12, 28, 9, 0)).ok, false,
    '不能补记到未来');
  assert.strictEqual(game.checkIn(s, plan.id, now, cid, 1, -1).ok, false, '非法时间拒收');
  // 取消这条打卡：日志减少，昨天计量与槽位回退。
  const cancel = game.cancelCheckIn(s, r.log.id);
  assert.ok(cancel.ok);
  assert.strictEqual(s.focus.logs.length, 0);
  assert.strictEqual(game.measureProgress(u.measure, s.focus.logs, yesterday, plan.id, cid).total, 0);
  assert.strictEqual(game.scheduleSlots(u.schedule, s.focus.logs, yesterday, plan.id, cid).doneCount, 0);
  assert.strictEqual(game.cancelCheckIn(s, r.log.id).ok, false, '重复取消返回失败');
  // 取消只针对打卡日志，不动番茄钟记录。
  const chk = game.checkIn(s, plan.id, now, cid, 1);
  assert.ok(chk.ok);
  game.appendFocusLog(s, {
    id: 'pomo_1', planId: plan.id, kind: 'pomodoro', startedAt: now, endedAt: now + 25 * 60000,
    result: 'done', plannedSec: 1500, focusedSec: 1500,
  });
  assert.strictEqual(game.cancelCheckIn(s, 'pomo_1').ok, false, '番茄钟日志不可被打卡取消删掉');
  assert.strictEqual(s.focus.logs.length, 2);
  assert.ok(game.cancelCheckIn(s, chk.log.id).ok);
  assert.strictEqual(s.focus.logs.length, 1);
  assert.strictEqual(s.focus.logs[0].id, 'pomo_1');
});

check('章节推荐优先级：按章归一与保存、同档与跨档排序，记录口径不变', function () {
  const t0 = at(2026, 12, 20, 9, 0);
  const now = at(2026, 12, 27, 10, 0);
  const measure = { type: 'count', unit: '次', recordMode: 'count', target: 2 };
  const sched = { kind: 'daily' };
  function addPlan(s, name, chapters) {
    return game.savePlan(s, {
      name: name, mode: 'checkin', executionMode: 'independent',
      schedule: sched, measure: measure,
      chapters: chapters.map(function (c) {
        return Object.assign({ mode: 'checkin', schedule: sched, measure: measure }, c);
      }),
    }, t0).plan;
  }
  const s = game.createNewState();
  const legacy = addPlan(s, '老喝水', [{ id: 'l1', title: '老章' }]);
  assert.strictEqual(legacy.chapters[0].priority, 'normal', '老档章节补常规');
  assert.strictEqual(game.normalizeState(s).version, game.SAVE_VERSION, '补优先级不升版本');
  const bad = game.savePlan(s, {
    name: '坏优先级', mode: 'checkin', executionMode: 'independent',
    schedule: sched, measure: measure,
    chapters: [{ id: 'bad', title: '章', priority: 'urgent', mode: 'checkin', schedule: sched, measure: measure }],
  }, t0);
  assert.strictEqual(bad.ok, false, '非法优先级被校验拒绝');
  const dirty = game.normalizeState({
    version: game.SAVE_VERSION,
    focus: { plans: [Object.assign({}, legacy, {
      chapters: [{ id: 'x', priority: 'urgent' }],
    })], logs: [] },
  });
  assert.strictEqual(dirty.focus.plans[0].chapters[0].priority, 'normal', '读档归一兜底夹回常规');
  // 顺序执行统一归为常规，不残留章节优先级。
  const seq = game.savePlan(s, {
    name: '顺序功法', mode: 'pomodoro', executionMode: 'sequential',
    schedule: sched, measure: measure,
    chapters: [{ id: 's1', title: '一章', priority: 'high', tomatoes: 1 }],
  }, t0).plan;
  assert.strictEqual(seq.chapters[0].priority, 'normal', '顺序执行章节不单设优先级');
  assert.strictEqual(game.scheduleUnits(seq)[0].priority, 'normal');

  // 同档内：高优先在前，放后沉底；改档后主推荐跟着换。
  const same = game.createNewState();
  const low = addPlan(same, '低', [{ id: 'c1', title: '放后章', priority: 'low' }]);
  const high = addPlan(same, '高', [{ id: 'c2', title: '优先章', priority: 'high' }]);
  const mid = addPlan(same, '中', [{ id: 'c3', title: '常规章', priority: 'normal' }]);
  const opts = { now: now, rng: function () { return 0.5; } };
  const r1 = game.recommendPractice(same, opts);
  assert.strictEqual(r1.primary.unitId, high.id + ':c2', '同档内高优先排在前');
  assert.strictEqual(r1.primary.priority, 'high');
  assert.strictEqual(r1.primary.tier, 'start', '优先级不改分档');
  const lowedPlan = game.savePlan(same, Object.assign({}, high, {
    chapters: [Object.assign({}, high.chapters[0], { priority: 'low' })],
  }), t0).plan;
  assert.strictEqual(lowedPlan.chapters[0].priority, 'low');
  const r2 = game.recommendPractice(same, opts);
  assert.strictEqual(r2.primary.unitId, mid.id + ':c3', '放后与常规同档时常规在前');
  assert.ok(r2.others.some(function (o) { return o.unitId === low.id + ':c1'; }), '放后仍保留候选');

  // 跨档：高优先的开启修行能越过常规继续修行，常规继续修行仍压过常规开启修行。
  const cross = game.createNewState();
  const ongoing = addPlan(cross, '已开始', [{ id: 'o1', title: '常规章' }]);
  const later = addPlan(cross, '想优先', [{ id: 'p1', title: '优先章', priority: 'high' }]);
  assert.ok(game.checkIn(cross, ongoing.id, now, 'o1', 1).ok, '常规事项照常可记');
  assert.strictEqual(game.recommendPractice(cross, opts).primary.unitId, later.id + ':p1',
    '高优先开启修行越过常规继续修行');
  const back = game.savePlan(cross, Object.assign({}, later, {
    chapters: [Object.assign({}, later.chapters[0], { priority: 'normal' })],
  }), t0);
  assert.ok(back.ok);
  assert.strictEqual(game.recommendPractice(cross, opts).primary.unitId, ongoing.id + ':o1',
    '同为常规时继续修行优先');
  // 优先级不改变严格约束与手动记录：高优先但非约定日仍不进推荐，随手记一笔照常落盘。
  const strict = game.savePlan(cross, {
    name: '按周', mode: 'checkin', executionMode: 'independent',
    schedule: { kind: 'weekly', days: [1], strict: true }, measure: measure,
    chapters: [{ id: 'w1', title: '周一', priority: 'high', mode: 'checkin',
      schedule: { kind: 'weekly', days: [1], strict: true }, measure: measure }],
  }, t0).plan;
  const rStrict = game.recommendPractice(cross, opts);
  assert.ok(!rStrict.others.concat([rStrict.primary])
    .some(function (o) { return o.unitId === strict.id + ':w1'; }), '严格约束仍只管推荐');
  assert.ok(game.checkIn(cross, strict.id, now, 'w1', 1).ok, '高优先级不变成记录门槛');
});

console.log('自创功法（番茄钟与打卡）断言全部通过：' + passed + ' 项');
