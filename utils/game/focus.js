'use strict';

// 自创功法（番茄钟）：纯逻辑与状态读写，由 utils/game.js 逐键导出，页面与 Node 测试共用。
// 数据落在主存档的 state.focus = { plans, logs, pick }，不进静态功法表，不碰经济。
// 运行态（进行中的那一轮）只写本机存储，见 utils/focus-runtime.js。
//
// 任务推荐（pages/pick）不另设任务池：候选就是玩家自己建的自创功法，
// 每门功法可设 schedule（每天时段 / 每周周几 / 每月几号 / 指定年月日时间），
// 推荐按「当前时间该不该做」与「今天做过没有」排序，开始任务直接进这门功法的番茄钟。
// 老档里曾单独配过的 state.focus.pick.tasks 会在 normalizeFocus 里一次性转成自创功法。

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

// 自创功法的频率类型：不限、每天时段、每周周几、每月几号、指定年月日时间。
// 星期用 1–7 表示周一到周日，与中文习惯一致；时刻按当天分钟数 0–1440 存，1440 表示 24:00。
const SCHEDULE_KINDS = ['any', 'daily', 'weekly', 'monthly', 'once'];
const SCHEDULE_KIND_BONUS = { any: 60, daily: 100, weekly: 120, monthly: 120, once: 140 };
const WEEK_LABELS = ['一', '二', '三', '四', '五', '六', '日'];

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

function pad2(n) { return n < 10 ? '0' + n : '' + n; }

function hhmm(min) {
  const m = clampInt(min, 0, 1440, 0);
  return pad2(Math.floor(m / 60)) + ':' + pad2(m % 60);
}

// 频率归一化：未知类型退回 any；窗口起止倒挂时退回全天；
// weekly 的 days 为 1–7（周一到周日），monthly 的 days 为 1–31，once 的 date 为 YYYY-MM-DD。
function normalizeSchedule(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const kind = SCHEDULE_KINDS.indexOf(src.kind) >= 0 ? src.kind : 'any';
  const days = [];
  if (kind === 'weekly' || kind === 'monthly') {
    const hi = kind === 'weekly' ? 7 : 31;
    const seen = {};
    const list = Array.isArray(src.days) ? src.days : [];
    for (let i = 0; i < list.length; i += 1) {
      const d = Math.floor(Number(list[i]));
      if (isFinite(d) && d >= 1 && d <= hi && !seen[d]) { seen[d] = true; days.push(d); }
    }
    days.sort(function (a, b) { return a - b; });
  }
  let startMin = clampInt(src.startMin, 0, 1439, 0);
  let endMin = clampInt(src.endMin, 1, 1440, 1440);
  if (endMin <= startMin) { startMin = 0; endMin = 1440; }
  const date = kind === 'once' && typeof src.date === 'string'
    && /^\d{4}-\d{2}-\d{2}$/.test(src.date) ? src.date : '';
  return { kind: kind, days: days, startMin: startMin, endMin: endMin, date: date };
}

function scheduleOf(plan) {
  return normalizeSchedule(plan && plan.schedule);
}

function dateKeyOf(ts) {
  return todayKey(ts);
}

function dayOfWeek1(ts) {
  const w = new Date(ts).getDay();
  return w === 0 ? 7 : w;
}

// 判断这一刻是否落在频率里。status 给页面与推荐理由用：
// hit（正该做）、waiting（今天稍后到点）、passed（今天窗口已过）、
// other-day（不是约定日）、expired（指定日期已过）、any（不限时间）。
function scheduleMatch(schedule, now) {
  const s = normalizeSchedule(schedule);
  if (s.kind === 'any') return { hit: true, status: 'any', window: false, schedule: s };
  const ts = now || Date.now();
  const date = dateKeyOf(ts);
  let dayHit = false;
  let expired = false;
  if (s.kind === 'daily') dayHit = true;
  else if (s.kind === 'weekly') dayHit = s.days.indexOf(dayOfWeek1(ts)) >= 0;
  else if (s.kind === 'monthly') dayHit = s.days.indexOf(new Date(ts).getDate()) >= 0;
  else if (s.kind === 'once') {
    if (s.date === date) dayHit = true;
    else if (s.date && s.date < date) expired = true;
  }
  const hasWindow = !(s.startMin === 0 && s.endMin === 1440);
  const min = new Date(ts).getHours() * 60 + new Date(ts).getMinutes();
  let status = 'other-day';
  if (expired) status = 'expired';
  else if (!dayHit) status = 'other-day';
  else if (!hasWindow || (min >= s.startMin && min < s.endMin)) status = 'hit';
  else if (min < s.startMin) status = 'waiting';
  else status = 'passed';
  return { hit: status === 'hit', status: status, window: hasWindow, schedule: s };
}

// 频率的一句话写法，用在功法卡、任务推荐主卡与编辑页预览上。
function scheduleText(schedule) {
  const s = normalizeSchedule(schedule);
  if (s.kind === 'any') return '不限时间';
  const win = (s.startMin === 0 && s.endMin === 1440)
    ? '' : ' ' + hhmm(s.startMin) + '–' + hhmm(s.endMin);
  if (s.kind === 'daily') return '每天' + win;
  if (s.kind === 'weekly') {
    return '每周' + s.days.map(function (d) { return WEEK_LABELS[d - 1]; }).join('、') + win;
  }
  if (s.kind === 'monthly') return '每月' + s.days.join('、') + '号' + win;
  if (!s.date) return '指定日期未定';
  const p = s.date.split('-');
  return Number(p[0]) + '年' + Number(p[1]) + '月' + Number(p[2]) + '日'
    + (win || ' 全天');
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
    schedule: normalizeSchedule(raw.schedule),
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
  const s = normalizeSchedule(raw.schedule);
  if ((s.kind === 'weekly' || s.kind === 'monthly') && !s.days.length) {
    return { ok: false, msg: '先选至少一个重复的日子' };
  }
  if (s.kind === 'once' && !s.date) return { ok: false, msg: '先选一个具体日期' };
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

// ---------- 老档任务池一次性转成自创功法 ----------

// 2026-12-23 之前任务推荐自带一张 pick.tasks；现在任务统一来自自创功法。
// 老档在 normalizeFocus 里把每件任务转为一门功法（章节名保留原任务名），
// 每日必做转成每天不限时段，转完清空 pick.tasks，不升版本号、不重复迁移。
function normalizeLegacyPickTask(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const title = text(raw.title, 20);
  if (!title || typeof raw.id !== 'string' || !raw.id) return null;
  const createdAt = Number(raw.createdAt) > 0 ? Math.floor(Number(raw.createdAt)) : 0;
  return {
    id: raw.id.slice(0, 32),
    title: title,
    focusMin: snapFocus(raw.focusMin),
    daily: !!raw.daily,
    createdAt: createdAt,
    updatedAt: Number(raw.updatedAt) > 0 ? Math.floor(Number(raw.updatedAt)) : createdAt,
  };
}

function migrateLegacyPickTasks(plans, rawPick) {
  const src = rawPick && typeof rawPick === 'object' ? rawPick : {};
  const list = Array.isArray(src.tasks) ? src.tasks : [];
  for (let i = 0; i < list.length && plans.length < FOCUS_LIMITS.planMax; i += 1) {
    const t = normalizeLegacyPickTask(list[i]);
    if (!t) continue;
    const ts = t.createdAt || Date.now();
    let id = uid('own', ts);
    while (focusPlanOf({ focus: { plans: plans } }, id)) id = uid('own', ts);
    plans.push({
      id: id,
      name: text(t.title, FOCUS_LIMITS.nameMax),
      mode: 'pomodoro',
      focusMin: t.focusMin,
      breakMin: FOCUS_LIMITS.breakDefault,
      chapters: [{ id: 'ch_' + t.id.slice(0, 24), title: t.title, tomatoes: 1 }],
      schedule: normalizeSchedule({ kind: t.daily ? 'daily' : 'any' }),
      createdAt: ts,
      updatedAt: t.updatedAt || ts,
    });
  }
}

function startOfDay(ts) {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function daysBetween(fromTs, toTs) {
  return Math.max(0, Math.floor((startOfDay(toTs) - startOfDay(fromTs)) / 86400000));
}

// 任务推荐的排序：候选就是玩家自己建的自创功法，每次只挑一件「现在就做」。
//   · 当前时刻落在频率里的排最前，具体频率（指定日期 / 每周 / 每月 / 每天）压过不限时间；
//   · 频率没到点的排其次，今天已经做过的沉底；
//   · 同一档里，越久没做越靠前，从没做过的额外靠前；
//   · 今天做过同类场景的降一档，让一天里的场景不撞在一起；
//   · 同分带一点随机抖动，换推荐时用 exclude 避开这一轮已经看过的。
function recommendPick(state, opts) {
  const o = opts || {};
  const plans = state && state.focus && Array.isArray(state.focus.plans) ? state.focus.plans : [];
  if (!plans.length) return { ok: false, reason: 'empty' };
  const now = o.now || Date.now();
  const today = todayKey(now);
  const logs = state && state.focus && Array.isArray(state.focus.logs) ? state.focus.logs : [];
  const known = {};
  for (let i = 0; i < plans.length; i += 1) known[plans[i].id] = plans[i];
  const lastDone = {};
  const doneToday = {};
  const lastScene = {};
  const todayScenes = {};
  let todayDoneRounds = 0;
  for (let i = 0; i < logs.length; i += 1) {
    const l = logs[i];
    if (!l || !known[l.planId] || l.result !== 'done') continue;
    const at = Number(l.endedAt) || Number(l.startedAt) || 0;
    const key = l.dayKey || todayKey(at);
    if (!lastDone[l.planId] || at > lastDone[l.planId]) lastDone[l.planId] = at;
    lastScene[l.planId] = sceneOf(l.scene);
    if (key === today) {
      doneToday[l.planId] = true;
      todayScenes[sceneOf(l.scene)] = true;
      todayDoneRounds += 1;
    }
  }
  const exclude = {};
  const ex = Array.isArray(o.exclude) ? o.exclude : [];
  for (let i = 0; i < ex.length; i += 1) exclude[ex[i]] = true;
  let pool = plans.filter(function (p) { return !exclude[p.id]; });
  if (!pool.length) pool = plans.filter(function (p) { return p.id !== o.avoid; });
  if (!pool.length) pool = plans.slice();
  const rng = typeof o.rng === 'function' ? o.rng : Math.random;
  let best = null;
  let bestMatch = null;
  let bestScore = -Infinity;
  let bestDays = 0;
  for (let i = 0; i < pool.length; i += 1) {
    const p = pool[i];
    const sm = scheduleMatch(p.schedule, now);
    const doneTodayFlag = !!doneToday[p.id];
    const last = lastDone[p.id] || 0;
    const days = last ? daysBetween(last, now) : -1;
    const kindBonus = SCHEDULE_KIND_BONUS[sm.schedule.kind] || 0;
    let score;
    if (sm.hit && !doneTodayFlag) score = 1000 + kindBonus;
    else if (!sm.hit && !doneTodayFlag) score = 200 + (sm.status === 'waiting' ? 30 : 0);
    else if (sm.hit && doneTodayFlag) score = 100 + kindBonus;
    else score = 0;
    score += Math.min(days < 0 ? 14 : days, 14) * 5;
    if (!last) score += 40;
    if (!doneTodayFlag && sm.hit && todayScenes[lastScene[p.id]]) score -= 12;
    score += (rng() - 0.5) * 10;
    if (score > bestScore) {
      bestScore = score;
      best = p;
      bestMatch = sm;
      bestDays = days;
    }
  }
  if (!best) return { ok: false, reason: 'empty' };
  const bestDoneToday = !!doneToday[best.id];
  let reason = 'next';
  if (!bestMatch.hit) reason = bestMatch.status === 'expired' ? 'expired' : 'later';
  else if (bestDoneToday) reason = 'done';
  else if (bestMatch.status !== 'any') reason = 'schedule';
  else if (!lastDone[best.id]) reason = 'never';
  else if (bestDays >= 2) reason = 'overdue';
  else if (todayDoneRounds === 0) reason = 'fresh';
  return {
    ok: true,
    plan: best,
    reason: reason,
    days: bestDays < 0 ? 0 : bestDays,
    doneToday: bestDoneToday,
    match: bestMatch,
    scheduleText: scheduleText(best.schedule),
  };
}

// 今日已做：只算现存自创功法里今天完成的轮次。tasks 是今天做过的不同功法数（同一门做两轮算一件），
// minutes 是完成轮时长之和（每轮向下取整到分钟），list 供页面列出明细。
function pickToday(state, now) {
  const ts = now || Date.now();
  const today = todayKey(ts);
  const plans = state && state.focus && Array.isArray(state.focus.plans) ? state.focus.plans : [];
  const known = {};
  for (let i = 0; i < plans.length; i += 1) known[plans[i].id] = plans[i];
  const logs = state && state.focus && Array.isArray(state.focus.logs) ? state.focus.logs : [];
  const list = [];
  const done = {};
  let minutes = 0;
  for (let i = 0; i < logs.length; i += 1) {
    const l = logs[i];
    if (!l || !known[l.planId] || l.result !== 'done') continue;
    const key = l.dayKey || todayKey(Number(l.startedAt) || ts);
    if (key !== today) continue;
    const min = Math.floor(Math.max(0, Number(l.focusedSec) || 0) / 60);
    minutes += min;
    const title = known[l.planId].name || text(l.planName, FOCUS_LIMITS.nameMax) || '未命名功法';
    list.push({
      id: l.id,
      taskId: l.planId,
      title: title,
      minutes: min,
      at: Number(l.endedAt) || Number(l.startedAt) || ts,
      scene: sceneOf(l.scene),
    });
    done[l.planId] = true;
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
      schedule: normalizeSchedule(raw.schedule),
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
    schedule: normalizeSchedule(raw.schedule),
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
    schedule: normalizeSchedule(raw.schedule),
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
  // 老档单独配过的任务池一次性迁成自创功法，之后 pick.tasks 恒为空。
  migrateLegacyPickTasks(plans, src.pick);
  return { plans: plans, logs: logs, pick: { tasks: [] } };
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
  // 每门功法自带时长，任务推荐直接开对应功法的轮，不必另传时长。
  const min = Number(plan.focusMin) || FOCUS_LIMITS.focusDefault;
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
  SCHEDULE_KINDS: SCHEDULE_KINDS,
  normalizeSchedule: normalizeSchedule,
  scheduleOf: scheduleOf,
  scheduleMatch: scheduleMatch,
  scheduleText: scheduleText,
  sceneOf: sceneOf,
  sceneLabel: sceneLabel,
  createPlan: createPlan,
  validatePlan: validatePlan,
  focusPlanOf: focusPlanOf,
  savePlan: savePlan,
  removePlan: removePlan,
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
