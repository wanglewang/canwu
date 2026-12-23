'use strict';

// 自创功法（番茄钟）：纯逻辑与状态读写，由 utils/game.js 逐键导出，页面与 Node 测试共用。
// 数据落在主存档的 state.focus = { plans, logs, pick }，不进静态功法表，不碰经济。
// 运行态（进行中的那一轮）只写本机存储，见 utils/focus-runtime.js。
//
// pick 是内置的一门「任务推荐」：任务池由玩家配（state.focus.pick.tasks），
// 它没有自己的 plans 记录，但和历史记录走同一套日志——planId 固定为 PICK_PLAN_ID，
// chapterId 就是任务 id。这样番茄钟、对账、专注记录与统计一行都不用另起一套。

const { todayKey } = require('./base.js');

const FOCUS_LIMITS = {
  nameMax: 16,
  focusMin: 5, focusMax: 90, focusStep: 5, focusDefault: 25,
  breakMin: 1, breakMax: 30, breakDefault: 5,
  chaptersMin: 1, chaptersMax: 30,
  chapterTitleMax: 20, tomatoesMin: 1, tomatoesMax: 20,
  themeMax: 40, noteMax: 500,
  logMax: 300, planMax: 50,
};

const FOCUS_SCENES = [
  { key: 'study', label: '学习' },
  { key: 'work', label: '工作' },
  { key: 'read', label: '阅读' },
  { key: 'write', label: '写作' },
];

// 任务推荐：内置功法的固定 id 与任务池上限。任务名沿用章节标题的 20 字口径。
const PICK_PLAN_ID = 'pick';
const PICK_LIMITS = {
  tasksMax: 30,
  titleMax: 20,
};

function sceneOf(key) {
  for (let i = 0; i < FOCUS_SCENES.length; i += 1) {
    if (FOCUS_SCENES[i].key === key) return key;
  }
  return 'study';
}

function sceneLabel(key) {
  const k = sceneOf(key);
  for (let i = 0; i < FOCUS_SCENES.length; i += 1) {
    if (FOCUS_SCENES[i].key === k) return FOCUS_SCENES[i].label;
  }
  return FOCUS_SCENES[0].label;
}

function sliceText(v, max) {
  return String(v === null || v === undefined ? '' : v).slice(0, max);
}

function text(v, max) {
  return sliceText(v, max).trim();
}

function clampInt(v, lo, hi, fallback) {
  const n = Math.floor(Number(v));
  if (!isFinite(n)) return fallback;
  return Math.max(lo, Math.min(hi, n));
}

function snapFocus(v) {
  const n = clampInt(v, FOCUS_LIMITS.focusMin, FOCUS_LIMITS.focusMax, FOCUS_LIMITS.focusDefault);
  const snapped = Math.round(n / FOCUS_LIMITS.focusStep) * FOCUS_LIMITS.focusStep;
  return Math.max(FOCUS_LIMITS.focusMin, Math.min(FOCUS_LIMITS.focusMax, snapped));
}

function uid(prefix, now) {
  const rand = 10 + Math.floor(Math.random() * 90);
  return prefix + '_' + Math.floor(now).toString(36) + rand;
}

function normalizeChapters(raw) {
  const out = [];
  const src = Array.isArray(raw) ? raw : [];
  const seen = {};
  for (let i = 0; i < src.length && out.length < FOCUS_LIMITS.chaptersMax; i += 1) {
    const c = src[i] && typeof src[i] === 'object' ? src[i] : {};
    let id = typeof c.id === 'string' && c.id ? c.id.slice(0, 32) : 'ch_' + (i + 1);
    if (seen[id]) id = id + '_' + (i + 1);
    seen[id] = true;
    out.push({
      id: id,
      title: text(c.title, FOCUS_LIMITS.chapterTitleMax) || ('第 ' + (out.length + 1) + ' 章'),
      tomatoes: clampInt(c.tomatoes, FOCUS_LIMITS.tomatoesMin, FOCUS_LIMITS.tomatoesMax, 1),
    });
  }
  if (!out.length) {
    out.push({ id: 'ch_1', title: '第 1 章', tomatoes: 1 });
  }
  return out;
}

function createPlan(input, now) {
  const ts = now || Date.now();
  const raw = input || {};
  return {
    id: uid('own', ts),
    name: text(raw.name, FOCUS_LIMITS.nameMax) || '未命名功法',
    mode: 'pomodoro',
    focusMin: snapFocus(raw.focusMin),
    breakMin: clampInt(raw.breakMin, FOCUS_LIMITS.breakMin, FOCUS_LIMITS.breakMax, FOCUS_LIMITS.breakDefault),
    chapters: normalizeChapters(raw.chapters),
    createdAt: ts,
    updatedAt: ts,
  };
}

function validatePlan(input) {
  const raw = input || {};
  if (!text(raw.name, FOCUS_LIMITS.nameMax)) return { ok: false, msg: '先给功法起个名字' };
  if (!Array.isArray(raw.chapters) || raw.chapters.length < FOCUS_LIMITS.chaptersMin) {
    return { ok: false, msg: '至少保留一章' };
  }
  if (raw.chapters.length > FOCUS_LIMITS.chaptersMax) return { ok: false, msg: '最多 30 章' };
  return { ok: true, msg: '' };
}

function ensureFocus(state) {
  if (!state.focus || typeof state.focus !== 'object') state.focus = { plans: [], logs: [], pick: { tasks: [] } };
  if (!Array.isArray(state.focus.plans)) state.focus.plans = [];
  if (!Array.isArray(state.focus.logs)) state.focus.logs = [];
  if (!state.focus.pick || typeof state.focus.pick !== 'object') state.focus.pick = { tasks: [] };
  if (!Array.isArray(state.focus.pick.tasks)) state.focus.pick.tasks = [];
  return state.focus;
}

// 「任务推荐」对外是一份现拼出来的功法：任务池里的每一件就是一章，
// chapterId 即任务 id——番茄钟、对账、专注记录与统计都按这份功法读日志。
function pickPlanOf(state) {
  const tasks = pickTasks(state);
  return {
    id: PICK_PLAN_ID,
    name: '任务推荐',
    mode: 'pick',
    focusMin: FOCUS_LIMITS.focusDefault,
    breakMin: FOCUS_LIMITS.breakDefault,
    chapters: tasks.map(function (t) {
      return { id: t.id, title: t.title, tomatoes: 1 };
    }),
    createdAt: 0,
    updatedAt: 0,
  };
}

function focusPlanOf(state, id) {
  if (id === PICK_PLAN_ID) return pickPlanOf(state);
  const focus = state && state.focus;
  if (!focus || !Array.isArray(focus.plans)) return null;
  for (let i = 0; i < focus.plans.length; i += 1) {
    if (focus.plans[i].id === id) return focus.plans[i];
  }
  return null;
}

function chapterOf(plan, chapterId) {
  if (!plan || !Array.isArray(plan.chapters)) return null;
  for (let i = 0; i < plan.chapters.length; i += 1) {
    if (plan.chapters[i].id === chapterId) return plan.chapters[i];
  }
  return null;
}

// ---------- 任务推荐：任务池（state.focus.pick.tasks） ----------

function normalizePickTask(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const title = text(raw.title, PICK_LIMITS.titleMax);
  if (!title) return null;
  const id = typeof raw.id === 'string' && raw.id ? raw.id.slice(0, 32) : '';
  if (!id) return null;
  const createdAt = Number(raw.createdAt) > 0 ? Math.floor(Number(raw.createdAt)) : 0;
  return {
    id: id,
    title: title,
    scene: sceneOf(raw.scene),
    focusMin: snapFocus(raw.focusMin),
    daily: !!raw.daily,
    createdAt: createdAt,
    updatedAt: Number(raw.updatedAt) > 0 ? Math.floor(Number(raw.updatedAt)) : createdAt,
  };
}

// 未知字段丢弃、脏字段夹取、重名 id 丢弃；老档没有 pick 时补成空表。
function normalizePick(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const tasks = [];
  const seen = {};
  const list = Array.isArray(src.tasks) ? src.tasks : [];
  for (let i = 0; i < list.length && tasks.length < PICK_LIMITS.tasksMax; i += 1) {
    const task = normalizePickTask(list[i]);
    if (!task || seen[task.id]) continue;
    seen[task.id] = true;
    tasks.push(task);
  }
  return { tasks: tasks };
}

function pickTasks(state) {
  const focus = state && state.focus;
  if (!focus || !focus.pick || !Array.isArray(focus.pick.tasks)) return [];
  return focus.pick.tasks;
}

function ensurePick(state) {
  const focus = ensureFocus(state);
  return focus.pick;
}

function pickTaskOf(state, id) {
  const tasks = pickTasks(state);
  for (let i = 0; i < tasks.length; i += 1) {
    if (tasks[i].id === id) return tasks[i];
  }
  return null;
}

// 新建或修改一件任务。改的时候保 id 与 createdAt，只换内容与 updatedAt。
function savePickTask(state, input, now) {
  const ts = now || Date.now();
  const raw = input || {};
  const title = text(raw.title, PICK_LIMITS.titleMax);
  if (!title) return { ok: false, msg: '先写下这件事的名字' };
  const pick = ensurePick(state);
  const scene = sceneOf(raw.scene);
  const focusMin = snapFocus(raw.focusMin);
  const daily = !!raw.daily;
  const id = typeof raw.id === 'string' && raw.id ? raw.id.slice(0, 32) : '';
  let found = -1;
  for (let i = 0; i < pick.tasks.length; i += 1) {
    if (pick.tasks[i].id === id) { found = i; break; }
  }
  if (found >= 0) {
    const old = pick.tasks[found];
    const next = {
      id: old.id,
      title: title,
      scene: scene,
      focusMin: focusMin,
      daily: daily,
      createdAt: old.createdAt || ts,
      updatedAt: ts,
    };
    pick.tasks.splice(found, 1, next);
    return { ok: true, task: next, created: false };
  }
  if (pick.tasks.length >= PICK_LIMITS.tasksMax) {
    return { ok: false, msg: '任务池最多放 30 件，先删掉不用的' };
  }
  let newId = uid('task', ts);
  while (pickTaskOf(state, newId)) newId = uid('task', ts);
  const task = {
    id: newId,
    title: title,
    scene: scene,
    focusMin: focusMin,
    daily: daily,
    createdAt: ts,
    updatedAt: ts,
  };
  pick.tasks.push(task);
  return { ok: true, task: task, created: true };
}

function removePickTask(state, taskId) {
  const pick = ensurePick(state);
  for (let i = 0; i < pick.tasks.length; i += 1) {
    if (pick.tasks[i].id === taskId) {
      pick.tasks.splice(i, 1);
      return { ok: true };
    }
  }
  return { ok: false, msg: '这件任务已不在任务池里' };
}

function startOfDay(ts) {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function daysBetween(fromTs, toTs) {
  return Math.max(0, Math.floor((startOfDay(toTs) - startOfDay(fromTs)) / 86400000));
}

// 任务推荐的排序：每次只从任务池里挑一件。
//   · 每日必做且今天没做的最前（拖得越久越前）；
//   · 今天做过的沉底，只有池子里没别的可选才会再推它；
//   · 从没做过的排在中上；其余按「多久没做了」升序，越久越靠前；
//   · 今天已经做过同类场景的降一档，让一天里的场景不撞在一起；
//   · 同分带一点随机抖动，换推荐时用 exclude 避开这一轮已经看过的。
function recommendPick(state, opts) {
  const o = opts || {};
  const tasks = pickTasks(state);
  if (!tasks.length) return { ok: false, reason: 'empty' };
  const now = o.now || Date.now();
  const today = todayKey(now);
  const logs = state && state.focus && Array.isArray(state.focus.logs) ? state.focus.logs : [];
  const lastDone = {};
  const doneToday = {};
  const todayScenes = {};
  let todayDoneRounds = 0;
  for (let i = 0; i < logs.length; i += 1) {
    const l = logs[i];
    if (!l || l.planId !== PICK_PLAN_ID || l.result !== 'done') continue;
    const at = Number(l.endedAt) || Number(l.startedAt) || 0;
    const key = l.dayKey || todayKey(at);
    if (!lastDone[l.chapterId] || at > lastDone[l.chapterId]) lastDone[l.chapterId] = at;
    if (key === today) {
      doneToday[l.chapterId] = true;
      todayScenes[sceneOf(l.scene)] = true;
      todayDoneRounds += 1;
    }
  }
  const exclude = {};
  const ex = Array.isArray(o.exclude) ? o.exclude : [];
  for (let i = 0; i < ex.length; i += 1) exclude[ex[i]] = true;
  let pool = tasks.filter(function (t) { return !exclude[t.id]; });
  if (!pool.length) pool = tasks.filter(function (t) { return t.id !== o.avoid; });
  if (!pool.length) pool = tasks.slice();
  const rng = typeof o.rng === 'function' ? o.rng : Math.random;
  let best = null;
  let bestScore = -Infinity;
  let bestDays = 0;
  for (let i = 0; i < pool.length; i += 1) {
    const t = pool[i];
    const doneTodayFlag = !!doneToday[t.id];
    const last = lastDone[t.id] || 0;
    const days = last ? daysBetween(last, now) : -1;
    let score;
    if (t.daily && !doneTodayFlag) score = 1000 + Math.min(days < 0 ? 14 : days, 14) * 5;
    else if (doneTodayFlag) score = days < 0 ? 0 : Math.min(days, 14);
    else if (!last) score = 60;
    else score = 20 + Math.min(days, 14) * 4;
    if (!doneTodayFlag && todayScenes[t.scene]) score -= 12;
    score += (rng() - 0.5) * 10;
    if (score > bestScore) {
      bestScore = score;
      best = t;
      bestDays = days;
    }
  }
  if (!best) return { ok: false, reason: 'empty' };
  const bestDoneToday = !!doneToday[best.id];
  let reason = 'next';
  if (best.daily && !bestDoneToday) reason = 'daily';
  else if (!lastDone[best.id]) reason = 'never';
  else if (bestDays >= 2) reason = 'overdue';
  else if (todayDoneRounds === 0) reason = 'fresh';
  return {
    ok: true,
    task: best,
    reason: reason,
    days: bestDays < 0 ? 0 : bestDays,
    doneToday: bestDoneToday,
  };
}

// 今日已做：只算任务推荐里完成的轮次。tasks 是今天完成过的不同任务数（同一件做两轮算一件），
// minutes 是完成轮时长之和（每轮向下取整到分钟），list 供页面列出明细。
function pickToday(state, now) {
  const ts = now || Date.now();
  const today = todayKey(ts);
  const logs = state && state.focus && Array.isArray(state.focus.logs) ? state.focus.logs : [];
  const list = [];
  const done = {};
  let minutes = 0;
  for (let i = 0; i < logs.length; i += 1) {
    const l = logs[i];
    if (!l || l.planId !== PICK_PLAN_ID || l.result !== 'done') continue;
    const key = l.dayKey || todayKey(Number(l.startedAt) || ts);
    if (key !== today) continue;
    const min = Math.floor(Math.max(0, Number(l.focusedSec) || 0) / 60);
    minutes += min;
    const title = text(l.chapterTitle, PICK_LIMITS.titleMax) || text(l.theme, FOCUS_LIMITS.themeMax) || '未命名任务';
    list.push({
      id: l.id,
      taskId: l.chapterId || '',
      title: title,
      minutes: min,
      at: Number(l.endedAt) || Number(l.startedAt) || ts,
      scene: sceneOf(l.scene),
    });
    if (l.chapterId) done[l.chapterId] = true;
  }
  list.sort(function (a, b) { return a.at - b.at; });
  return {
    rounds: list.length,
    tasks: Object.keys(done).length,
    minutes: minutes,
    list: list,
  };
}

function savePlan(state, input, now) {
  const ts = now || Date.now();
  const focus = ensureFocus(state);
  const raw = input || {};
  const check = validatePlan(raw);
  if (!check.ok) return check;
  const name = text(raw.name, FOCUS_LIMITS.nameMax);
  const focusMin = snapFocus(raw.focusMin);
  const breakMin = clampInt(raw.breakMin, FOCUS_LIMITS.breakMin, FOCUS_LIMITS.breakMax, FOCUS_LIMITS.breakDefault);
  const chapters = normalizeChapters(raw.chapters);
  const id = typeof raw.id === 'string' && raw.id ? raw.id.slice(0, 48) : '';
  let found = -1;
  for (let i = 0; i < focus.plans.length; i += 1) {
    if (focus.plans[i].id === id) { found = i; break; }
  }
  if (found >= 0) {
    const old = focus.plans[found];
    const next = {
      id: old.id,
      name: name,
      mode: 'pomodoro',
      focusMin: focusMin,
      breakMin: breakMin,
      chapters: chapters,
      createdAt: old.createdAt || ts,
      updatedAt: ts,
    };
    focus.plans.splice(found, 1, next);
    return { ok: true, plan: next, created: false };
  }
  if (focus.plans.length >= FOCUS_LIMITS.planMax) {
    return { ok: false, msg: '最多保存 50 门功法，先删掉不用的' };
  }
  const plan = {
    id: uid('own', ts),
    name: name,
    mode: 'pomodoro',
    focusMin: focusMin,
    breakMin: breakMin,
    chapters: chapters,
    createdAt: ts,
    updatedAt: ts,
  };
  focus.plans.push(plan);
  return { ok: true, plan: plan, created: true };
}

function removePlan(state, planId) {
  const focus = state && state.focus;
  if (!focus || !Array.isArray(focus.plans)) return { ok: false, msg: '这门功法已删除' };
  let idx = -1;
  for (let i = 0; i < focus.plans.length; i += 1) {
    if (focus.plans[i].id === planId) { idx = i; break; }
  }
  if (idx < 0) return { ok: false, msg: '这门功法已删除' };
  focus.plans.splice(idx, 1);
  focus.logs = (focus.logs || []).filter(function (l) { return l.planId !== planId; });
  return { ok: true };
}

function estimateMinutes(tomatoes, focusMin, breakMin, withBreaks) {
  const n = Math.max(0, Math.floor(Number(tomatoes) || 0));
  const f = Math.max(0, Number(focusMin) || 0);
  const b = Math.max(0, Number(breakMin) || 0);
  const rest = withBreaks ? Math.max(0, n - 1) * b : 0;
  return n * f + rest;
}

function formatEstimate(minutes) {
  const m = Math.max(0, Math.round(Number(minutes) || 0));
  if (m < 60) return '约 ' + m + ' 分钟';
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r === 0 ? '约 ' + h + ' 小时' : '约 ' + h + ' 小时 ' + r + ' 分';
}

function chapterDoneCounts(plan, logs) {
  const counts = {};
  const list = Array.isArray(logs) ? logs : [];
  for (let i = 0; i < list.length; i += 1) {
    const l = list[i];
    if (!l || l.planId !== plan.id || l.result !== 'done') continue;
    counts[l.chapterId] = (counts[l.chapterId] || 0) + 1;
  }
  return counts;
}

function currentChapter(plan, logs) {
  const chapters = plan && Array.isArray(plan.chapters) ? plan.chapters : [];
  if (!chapters.length) return null;
  const counts = chapterDoneCounts(plan, logs);
  for (let i = 0; i < chapters.length; i += 1) {
    const done = counts[chapters[i].id] || 0;
    if (done < chapters[i].tomatoes) return { index: i, chapter: chapters[i], done: done, overtime: false };
  }
  const last = chapters.length - 1;
  return { index: last, chapter: chapters[last], done: counts[chapters[last].id] || 0, overtime: true };
}

function normalizePlan(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (typeof raw.id !== 'string' || !raw.id) return null;
  const now = Number(raw.createdAt) || 0;
  return {
    id: raw.id.slice(0, 48),
    name: text(raw.name, FOCUS_LIMITS.nameMax) || '未命名功法',
    mode: 'pomodoro',
    focusMin: snapFocus(raw.focusMin),
    breakMin: clampInt(raw.breakMin, FOCUS_LIMITS.breakMin, FOCUS_LIMITS.breakMax, FOCUS_LIMITS.breakDefault),
    chapters: normalizeChapters(raw.chapters),
    createdAt: now > 0 ? now : 0,
    updatedAt: Number(raw.updatedAt) > 0 ? Number(raw.updatedAt) : now,
  };
}

function normalizeLog(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (typeof raw.id !== 'string' || !raw.id) return null;
  if (typeof raw.planId !== 'string' || !raw.planId) return null;
  const startedAt = Number(raw.startedAt);
  if (!isFinite(startedAt) || startedAt <= 0) return null;
  const result = raw.result === 'abandoned' ? 'abandoned' : (raw.result === 'done' ? 'done' : '');
  if (!result) return null;
  const plannedSec = clampInt(raw.plannedSec, 1, 24 * 3600, 60);
  const endedAt = Number(raw.endedAt);
  return {
    id: raw.id.slice(0, 64),
    planId: raw.planId.slice(0, 48),
    planName: text(raw.planName, 32),
    chapterId: typeof raw.chapterId === 'string' ? raw.chapterId.slice(0, 32) : '',
    chapterTitle: text(raw.chapterTitle, FOCUS_LIMITS.chapterTitleMax),
    scene: sceneOf(raw.scene),
    theme: text(raw.theme, FOCUS_LIMITS.themeMax),
    note: sliceText(raw.note, FOCUS_LIMITS.noteMax),
    startedAt: Math.floor(startedAt),
    endedAt: isFinite(endedAt) && endedAt >= startedAt ? Math.floor(endedAt) : Math.floor(startedAt),
    plannedSec: plannedSec,
    focusedSec: clampInt(raw.focusedSec, 0, plannedSec, plannedSec),
    result: result,
    dayKey: typeof raw.dayKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.dayKey)
      ? raw.dayKey : todayKey(startedAt),
  };
}

function normalizeFocus(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  let plans = [];
  if (Array.isArray(src.plans)) {
    const seen = {};
    for (let i = 0; i < src.plans.length; i += 1) {
      const p = normalizePlan(src.plans[i]);
      if (!p || seen[p.id]) continue;
      seen[p.id] = true;
      plans.push(p);
    }
  }
  if (plans.length > FOCUS_LIMITS.planMax) plans = plans.slice(plans.length - FOCUS_LIMITS.planMax);
  let logs = [];
  if (Array.isArray(src.logs)) {
    for (let i = 0; i < src.logs.length; i += 1) {
      const l = normalizeLog(src.logs[i]);
      if (l) logs.push(l);
    }
  }
  if (logs.length > FOCUS_LIMITS.logMax) logs = logs.slice(logs.length - FOCUS_LIMITS.logMax);
  return { plans: plans, logs: logs, pick: normalizePick(src.pick) };
}

function appendFocusLog(state, log) {
  const focus = ensureFocus(state);
  const norm = normalizeLog(log);
  if (!norm) return { ok: false, duplicate: false };
  for (let i = 0; i < focus.logs.length; i += 1) {
    if (focus.logs[i].id === norm.id) return { ok: true, duplicate: true, log: focus.logs[i] };
  }
  focus.logs.push(norm);
  if (focus.logs.length > FOCUS_LIMITS.logMax) {
    state.focus.logs = focus.logs.slice(focus.logs.length - FOCUS_LIMITS.logMax);
  }
  return { ok: true, duplicate: false, log: norm };
}

function updateFocusLogNote(state, logId, note) {
  const logs = state && state.focus && Array.isArray(state.focus.logs) ? state.focus.logs : [];
  for (let i = 0; i < logs.length; i += 1) {
    if (logs[i].id === logId) {
      logs[i].note = sliceText(note, FOCUS_LIMITS.noteMax);
      return { ok: true };
    }
  }
  return { ok: false };
}

function dayBefore(key) {
  const parts = key.split('-');
  const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]), 12, 0, 0);
  d.setDate(d.getDate() - 1);
  return todayKey(d.getTime());
}

function computeFocusStats(state, planId, now) {
  const ts = now || Date.now();
  const focus = state && state.focus ? state.focus : { plans: [], logs: [] };
  const logs = Array.isArray(focus.logs) ? focus.logs : [];
  const today = todayKey(ts);
  let todaySec = 0;
  let done = 0;
  const doneDays = {};
  for (let i = 0; i < logs.length; i += 1) {
    const l = logs[i];
    if (!l) continue;
    if (l.dayKey === today) todaySec += Math.max(0, Number(l.focusedSec) || 0);
    if (l.result === 'done') {
      doneDays[l.dayKey] = true;
      if (l.planId === planId) done += 1;
    }
  }
  let streak = 0;
  let cursor = today;
  if (!doneDays[cursor]) cursor = dayBefore(cursor);
  while (doneDays[cursor]) {
    streak += 1;
    cursor = dayBefore(cursor);
  }
  const plan = focusPlanOf(state, planId);
  let chapterIndex = 0;
  let chapterCount = 0;
  let chapterTitle = '';
  let chapterDone = 0;
  let chapterPlanned = 0;
  let overtime = false;
  let tomatoes = 0;
  if (plan) {
    chapterCount = plan.chapters.length;
    for (let i = 0; i < plan.chapters.length; i += 1) tomatoes += plan.chapters[i].tomatoes;
    const cur = currentChapter(plan, logs);
    if (cur) {
      chapterIndex = cur.index;
      chapterTitle = cur.chapter.title;
      chapterDone = Math.min(cur.done, cur.chapter.tomatoes);
      chapterPlanned = cur.chapter.tomatoes;
      overtime = cur.overtime;
    }
  }
  let lastScene = 'study';
  for (let i = logs.length - 1; i >= 0; i -= 1) {
    if (logs[i] && (!planId || logs[i].planId === planId)) { lastScene = sceneOf(logs[i].scene); break; }
  }
  return {
    todayMin: Math.floor(todaySec / 60),
    streak: streak,
    done: done,
    tomatoes: tomatoes,
    chapterIndex: chapterIndex,
    chapterCount: chapterCount,
    chapterTitle: chapterTitle,
    chapterDone: chapterDone,
    chapterPlanned: chapterPlanned,
    overtime: overtime,
    lastScene: lastScene,
  };
}

function createFocusRuntime(plan, chapter, opts, now) {
  const ts = now || Date.now();
  const o = opts || {};
  // 任务推荐允许按任务自己的时长开轮（opts.focusMin）；其余功法仍走 plan.focusMin。
  const min = o.focusMin ? snapFocus(o.focusMin) : (Number(plan.focusMin) || FOCUS_LIMITS.focusDefault);
  const plannedSec = Math.max(60, Math.floor(min * 60));
  return {
    runId: uid('run', ts),
    planId: plan.id,
    chapterId: chapter ? chapter.id : (plan.chapters[0] ? plan.chapters[0].id : ''),
    scene: sceneOf(o.scene),
    theme: text(o.theme, FOCUS_LIMITS.themeMax) || (chapter ? chapter.title : ''),
    phase: 'focus',
    status: 'running',
    plannedSec: plannedSec,
    startedAt: ts,
    endsAt: ts + plannedSec * 1000,
    remainingMs: 0,
  };
}

function startBreakRuntime(prev, plan, now) {
  const ts = now || Date.now();
  const p = prev || {};
  const plannedSec = Math.max(60, Math.floor(Number(plan.breakMin) || FOCUS_LIMITS.breakDefault) * 60);
  return {
    runId: 'brk_' + Math.floor(ts).toString(36),
    planId: plan.id,
    chapterId: p.chapterId || (plan.chapters[0] ? plan.chapters[0].id : ''),
    scene: sceneOf(p.scene),
    theme: text(p.theme, FOCUS_LIMITS.themeMax),
    phase: 'break',
    status: 'running',
    plannedSec: plannedSec,
    startedAt: ts,
    endsAt: ts + plannedSec * 1000,
    remainingMs: 0,
  };
}

function buildDoneLog(rt, plan, chapter) {
  const plannedSec = Math.max(1, Math.floor(Number(rt.plannedSec) || 60));
  const startedAt = Math.floor(Number(rt.startedAt) || Date.now());
  const endsAt = Math.floor(Number(rt.endsAt) || startedAt);
  return {
    id: String(rt.runId),
    planId: plan.id,
    planName: plan.name,
    chapterId: chapter.id,
    chapterTitle: chapter.title,
    scene: sceneOf(rt.scene),
    theme: text(rt.theme, FOCUS_LIMITS.themeMax),
    note: '',
    startedAt: startedAt,
    endedAt: endsAt,
    plannedSec: plannedSec,
    focusedSec: plannedSec,
    result: 'done',
    dayKey: todayKey(startedAt),
  };
}

function reconcileFocus(rt, state, now) {
  const ts = now || Date.now();
  if (!rt || typeof rt !== 'object') return { kind: 'discard' };
  const plan = focusPlanOf(state, rt.planId);
  if (!plan) return { kind: 'discard' };
  const chapter = chapterOf(plan, rt.chapterId);
  if (!chapter) return { kind: 'discard' };
  if (rt.phase === 'focus') {
    if (rt.status === 'paused') {
      const plannedMs = Math.max(0, Number(rt.plannedSec) * 1000 || 0);
      const remain = Math.max(0, Math.min(plannedMs, Number(rt.remainingMs) || 0));
      return { kind: 'paused', remainingMs: remain };
    }
    const remain = (Number(rt.endsAt) || 0) - ts;
    if (remain > 0) return { kind: 'running', remainingMs: remain };
    return { kind: 'complete', log: buildDoneLog(rt, plan, chapter) };
  }
  if (rt.phase === 'break') {
    const remain = (Number(rt.endsAt) || 0) - ts;
    if (rt.status === 'running' && remain > 0) return { kind: 'breaking', remainingMs: remain };
    return { kind: 'break-over' };
  }
  return { kind: 'discard' };
}

function abandonFocusLog(rt, state, now) {
  const ts = now || Date.now();
  const plan = focusPlanOf(state, rt && rt.planId);
  if (!plan) return null;
  const chapters = plan.chapters;
  const chapter = chapterOf(plan, rt.chapterId) || chapters[chapters.length - 1];
  const plannedSec = Math.max(1, Math.floor(Number(rt.plannedSec) || 60));
  const plannedMs = plannedSec * 1000;
  const remainMs = rt.status === 'paused'
    ? Math.max(0, Math.min(plannedMs, Number(rt.remainingMs) || 0))
    : Math.max(0, Math.min(plannedMs, (Number(rt.endsAt) || ts) - ts));
  const startedAt = Math.floor(Number(rt.startedAt) || ts);
  return {
    id: String(rt.runId),
    planId: plan.id,
    planName: plan.name,
    chapterId: chapter ? chapter.id : '',
    chapterTitle: chapter ? chapter.title : '',
    scene: sceneOf(rt.scene),
    theme: text(rt.theme, FOCUS_LIMITS.themeMax),
    note: '',
    startedAt: startedAt,
    endedAt: ts,
    plannedSec: plannedSec,
    focusedSec: Math.max(0, Math.min(plannedSec, Math.floor((plannedMs - remainMs) / 1000))),
    result: 'abandoned',
    dayKey: todayKey(startedAt),
  };
}

module.exports = {
  FOCUS_LIMITS: FOCUS_LIMITS,
  FOCUS_SCENES: FOCUS_SCENES,
  PICK_PLAN_ID: PICK_PLAN_ID,
  PICK_LIMITS: PICK_LIMITS,
  sceneOf: sceneOf,
  sceneLabel: sceneLabel,
  createPlan: createPlan,
  validatePlan: validatePlan,
  focusPlanOf: focusPlanOf,
  pickPlanOf: pickPlanOf,
  savePlan: savePlan,
  removePlan: removePlan,
  pickTasks: pickTasks,
  pickTaskOf: pickTaskOf,
  savePickTask: savePickTask,
  removePickTask: removePickTask,
  recommendPick: recommendPick,
  pickToday: pickToday,
  estimateMinutes: estimateMinutes,
  formatEstimate: formatEstimate,
  currentChapter: currentChapter,
  normalizePlan: normalizePlan,
  normalizeLog: normalizeLog,
  normalizeFocus: normalizeFocus,
  appendFocusLog: appendFocusLog,
  updateFocusLogNote: updateFocusLogNote,
  computeFocusStats: computeFocusStats,
  createFocusRuntime: createFocusRuntime,
  startBreakRuntime: startBreakRuntime,
  reconcileFocus: reconcileFocus,
  abandonFocusLog: abandonFocusLog,
};
