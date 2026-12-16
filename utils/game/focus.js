'use strict';

// 自创功法（番茄钟）：纯逻辑与状态读写，由 utils/game.js 逐键导出，页面与 Node 测试共用。
// 数据落在主存档的 state.focus = { plans, logs }，不进静态功法表，不碰经济。
// 运行态（进行中的那一轮）只写本机存储，见 utils/focus-runtime.js。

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
  if (!state.focus || typeof state.focus !== 'object') state.focus = { plans: [], logs: [] };
  if (!Array.isArray(state.focus.plans)) state.focus.plans = [];
  if (!Array.isArray(state.focus.logs)) state.focus.logs = [];
  return state.focus;
}

function focusPlanOf(state, id) {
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
  return { plans: plans, logs: logs };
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
  const plannedSec = Math.max(60, Math.floor(Number(plan.focusMin) || FOCUS_LIMITS.focusDefault) * 60);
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
  sceneOf: sceneOf,
  sceneLabel: sceneLabel,
  createPlan: createPlan,
  validatePlan: validatePlan,
  focusPlanOf: focusPlanOf,
  savePlan: savePlan,
  removePlan: removePlan,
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
