'use strict';

// 自创功法（番茄钟）：纯逻辑与状态读写，由 utils/game.js 逐键导出，页面与 Node 测试共用。
// 数据落在主存档的 state.focus = { plans, logs, pick }，不进静态功法表，不碰经济。
// 运行态（进行中的那一轮）只写本机存储，见 utils/focus-runtime.js。
//
// 任务推荐（pages/pick）不另设任务池：候选就是玩家自己建的自创功法，
// 每门功法可设 schedule（每天 / 每周周几 / 每月几号 / 每年哪一天 / 每 N 天周期，另可设时段与时刻），
// 推荐按「当前时间该不该做」与「今天做过没有」排序，开始任务直接进这门功法的番茄钟。
// 老档里曾单独配过的 state.focus.pick.tasks 会在 normalizeFocus 里一次性转成自创功法。

const { todayKey } = require('./base.js');

const FOCUS_LIMITS = {
  nameMax: 16,
  focusMin: 5, focusMax: 90, focusStep: 5, focusDefault: 25,
  breakMin: 0, breakMax: 30, breakStep: 1, breakDefault: 5,
  chaptersMin: 1, chaptersMax: 30,
  chapterTitleMax: 20, tomatoesMin: 1, tomatoesMax: 20,
  targetMin: 1, targetMax: 20, targetStep: 1, targetDefault: 1,
  measureTargetMax: 999999, measureUnitMax: 8,
  timesMax: 20,
  cycleMin: 2, cycleMax: 365, cycleDefault: 3,
  themeMax: 40, noteMax: 500,
  logMax: 300, planMax: 50,
};

// 自创功法两种模式：pomodoro 按番茄钟计时，checkin 按次数打卡（喝水、洗澡、理发这类）。
const PLAN_MODES = ['pomodoro', 'checkin'];
// 功法层执行方式：independent 时各章节独立排程，sequential 时全章按功法频率顺序推进。
// 一门功法只能取其一，章节不再各自声明执行方式，保证「同一门功法内章节执行模式一致」。
const EXECUTION_MODES = ['independent', 'sequential'];

// 章节推荐优先级：只影响推荐排序，不构成任务、逾期或记录门槛；独立执行时各章各设一份。
const PRIORITY_LEVELS = ['high', 'normal', 'low'];
const PRIORITY_BONUS = { high: 1400, normal: 0, low: -500 };

// 计量规则：功法与章节负责定义事项和执行关系，调度规则管「什么时候做」，计量规则管「做多少算完成」。
// 计量规则与调度规则同处一个调度单元：顺序执行归功法，独立执行时每章各带一套。
const MEASURE_TYPES = ['count', 'time', 'volume', 'distance', 'quantity', 'mass', 'none'];
const MEASURE_UNITS = {
  count: ['次', '个', '片', '粒', '组'],
  time: ['分钟', '小时'],
  volume: ['毫升', '升'],
  distance: ['米', '公里'],
  quantity: ['页', '件', '组'],
  mass: ['公斤', '克'],
  none: ['次'],
};
// 记录方式：value 每次输入实际量并按调度周期累计；count 每次点一下 +1；log 每次记一个独立数值不累计。
const MEASURE_RECORD_MODES = ['value', 'count', 'log'];
const MEASURE_AGGREGATION = { value: 'sum', count: 'count', log: 'latest' };

function measureRecordModes(type) {
  if (type === 'none') return ['count'];
  if (type === 'count') return ['count', 'value'];
  return ['value', 'log'];
}

function roundNum(n) {
  return Math.round(Number(n) * 100) / 100;
}

function numText(n) {
  const r = roundNum(isFinite(Number(n)) ? Number(n) : 0);
  return String(r);
}

// 计量规则归一：未知类型退回按次数，单位不在该类型表里退回默认单位，
// 记录方式按类型允许的范围归一；只记录完成与不累计的记录方式目标恒为 1。
function normalizeMeasure(raw, fallbackTarget) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const type = MEASURE_TYPES.indexOf(src.type) >= 0 ? src.type : 'count';
  const units = MEASURE_UNITS[type];
  const unit = units.indexOf(src.unit) >= 0 ? src.unit : units[0];
  const allowed = measureRecordModes(type);
  const recordMode = allowed.indexOf(src.recordMode) >= 0 ? src.recordMode : allowed[0];
  const fb = fallbackTarget === undefined || fallbackTarget === null || fallbackTarget === ''
    ? 1 : Number(fallbackTarget);
  const rawTarget = src.target === undefined || src.target === null || src.target === ''
    ? fb : Number(src.target);
  let target = 1;
  if (type !== 'none' && recordMode !== 'log') {
    if (recordMode === 'count') {
      target = clampInt(rawTarget, FOCUS_LIMITS.targetMin, FOCUS_LIMITS.targetMax, 1);
    } else {
      const n = isFinite(rawTarget) && rawTarget > 0 ? rawTarget : 1;
      target = roundNum(Math.max(0.01, Math.min(FOCUS_LIMITS.measureTargetMax, n)));
    }
  }
  return {
    type: type,
    unit: unit,
    recordMode: recordMode,
    aggregation: MEASURE_AGGREGATION[recordMode],
    target: target,
  };
}

// 计量规则的一句话摘要，用在编辑页预览与保存摘要上。
function measureText(measure) {
  const m = normalizeMeasure(measure);
  if (m.recordMode === 'log') return '每天记一次 ' + m.unit;
  if (m.type === 'none') return '每天记一次';
  if (m.recordMode === 'value') return '每天累计 ' + numText(m.target) + ' ' + m.unit;
  return '每天 ' + numText(m.target) + ' ' + m.unit;
}

// 同一调度周期（本地日）内的计量汇总：实际值、累计值、是否达标。
// 达到目标自动判定完成，但记录仍可继续追加，超额不改判定。
function measureProgress(measure, logs, now, planId, chapterId) {
  const m = normalizeMeasure(measure);
  const ts = now || Date.now();
  const today = todayKey(ts);
  const list = Array.isArray(logs) ? logs : [];
  let count = 0;
  let sum = 0;
  let latest = 0;
  let lastAt = -1;
  for (let i = 0; i < list.length; i += 1) {
    const l = list[i];
    if (!l || l.result !== 'done' || l.kind !== 'checkin') continue;
    if (planId && l.planId !== planId) continue;
    if (chapterId !== undefined && (l.chapterId || '') !== chapterId) continue;
    const key = l.dayKey || todayKey(Number(l.startedAt) || ts);
    if (key !== today) continue;
    const at = Number(l.endedAt) || Number(l.startedAt) || 0;
    const rawVal = Number(l.actualValue);
    const v = isFinite(rawVal) && rawVal > 0 ? rawVal : 1;
    count += 1;
    if (m.recordMode === 'value') sum += v;
    if (at >= lastAt) { lastAt = at; latest = v; }
  }
  sum = roundNum(sum);
  let total = count;
  let complete = count >= m.target;
  if (m.recordMode === 'value') {
    total = sum;
    complete = sum >= m.target;
  } else if (m.recordMode === 'log') {
    total = latest;
    complete = count > 0;
  }
  return {
    type: m.type,
    unit: m.unit,
    recordMode: m.recordMode,
    aggregation: m.aggregation,
    target: m.target,
    total: total,
    count: count,
    sum: sum,
    latest: latest,
    hasRecord: count > 0,
    complete: complete,
    ratio: m.target > 0 ? Math.min(1, total / m.target) : 0,
  };
}

// 计量进度的一句话写法，供任务推荐、背包自创小节与补记回执共用。
// dayLabel 默认是「今天」，补记到其它日期时由调用方传入该日期 label。
function measureProgressText(progress, dayLabel) {
  const p = progress || {};
  const unit = p.unit || '';
  const prefix = dayLabel || '今天';
  if (p.recordMode === 'log') {
    return p.hasRecord ? prefix + ' ' + numText(p.latest) + ' ' + unit : prefix + '未记';
  }
  return prefix + ' ' + numText(p.total) + ' / ' + numText(p.target) + ' ' + unit;
}

const FOCUS_SCENES = [
  { key: 'study', label: '学习' },
  { key: 'work', label: '工作' },
  { key: 'read', label: '阅读' },
  { key: 'write', label: '写作' },
];

// 自创功法的频率类型：每天、每周周几、每月几号、每年哪一天、指定周期（固定每 N 天）。
// 没有「不限」频率，缺省与老档一律按每天；星期用 1–7 表示周一到周日，与中文习惯一致；
// 时刻按当天分钟数 0–1440 存，1440 表示 24:00。
const SCHEDULE_KINDS = ['daily', 'weekly', 'monthly', 'yearly', 'cycle'];
const SCHEDULE_KIND_BONUS = { daily: 100, weekly: 120, monthly: 120, yearly: 140, cycle: 120 };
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
  if (v === null || v === undefined || v === '') return fallback;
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

function validDateParts(y, m, d) {
  if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31)) return false;
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

function parseDateKey(str) {
  const m = typeof str === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(str) : null;
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  return validDateParts(y, mo, d) ? { y: y, m: mo, d: d } : null;
}

// 频率归一化：没有不限，未知类型与老档 any 一律退回每天；老档 once 的 YYYY-MM-DD
// 升为 yearly 的 MM-DD；窗口起止倒挂时退回全天。
// weekly 的 days 为 1–7（周一到周日），monthly 的 days 为 1–31；
// yearly 的 date 为 MM-DD；cycle 的 cycleDays 为 2–365 天，anchorDate 为起算日 YYYY-MM-DD。
// times 是一天里的多个具体时刻（当天分钟数 0–1439、升序去重，最多 20 个），
// 所有频率通用；设了 times 就按时刻点逐次安排，不再按起止窗口判一段。
function normalizeSchedule(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const kind = src.kind === 'any' ? 'daily'
    : src.kind === 'once' ? 'yearly'
      : (SCHEDULE_KINDS.indexOf(src.kind) >= 0 ? src.kind : 'daily');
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
  let date = '';
  if (kind === 'yearly') {
    const s = typeof src.date === 'string' ? src.date : '';
    const full = parseDateKey(s);
    const md = /^(\d{2})-(\d{2})$/.exec(s);
    if (full) date = pad2(full.m) + '-' + pad2(full.d);
    else if (md && validDateParts(2000, Number(md[1]), Number(md[2]))) date = md[0];
  }
  const cycleDays = kind === 'cycle'
    ? clampInt(src.cycleDays, FOCUS_LIMITS.cycleMin, FOCUS_LIMITS.cycleMax, FOCUS_LIMITS.cycleDefault) : 0;
  const anchorDate = kind === 'cycle'
    ? (parseDateKey(src.anchorDate) ? src.anchorDate : todayKey()) : '';
  // 周期内逐日时段：每项 { rest, startMin, endMin }，rest 为休息日。缺项时第 1 天沿用统一
  // 时段、其余天休息——与旧版「每 N 天只在起算位轮到」的行为完全一致；补齐后逐日可各自设窗。
  const cycleWins = [];
  if (kind === 'cycle') {
    // 没带逐日数组的老档：第 1 天沿用统一时段、其余休息，与旧版「每 N 天只在起算位轮到」一致；
    // 带了数组但长度不足的，缺的天按休息补，不会凭空变成全天可做。
    const rawWins = Array.isArray(src.cycleWins) ? src.cycleWins : null;
    for (let i = 0; i < cycleDays; i += 1) {
      let w;
      if (rawWins) w = rawWins[i] && typeof rawWins[i] === 'object' ? rawWins[i] : { rest: true };
      else w = i === 0 ? null : { rest: true };
      if (w && typeof w === 'object' && w.rest) {
        cycleWins.push({ rest: true, startMin: -1, endMin: -1 });
      } else {
        let ws = clampInt(w && w.startMin, 0, 1439, startMin);
        let we = clampInt(w && w.endMin, 1, 1440, endMin);
        if (we <= ws) { ws = startMin; we = endMin; }
        cycleWins.push({ rest: false, startMin: ws, endMin: we });
      }
    }
  }
  const times = [];
  const seenT = {};
  const list = Array.isArray(src.times) ? src.times : [];
  for (let i = 0; i < list.length; i += 1) {
    const t = Math.floor(Number(list[i]));
    if (isFinite(t) && t >= 0 && t <= 1439 && !seenT[t]) { seenT[t] = true; times.push(t); }
  }
  times.sort(function (a, b) { return a - b; });
  if (times.length > FOCUS_LIMITS.timesMax) times.length = FOCUS_LIMITS.timesMax;
  return {
    kind: kind, days: days, startMin: startMin, endMin: endMin,
    date: date, cycleDays: cycleDays, anchorDate: anchorDate, cycleWins: cycleWins,
    times: times, strict: !!src.strict,
  };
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
// hit（正该做）、waiting（今天稍后到点）、passed（今天窗口已过）、other-day（不是约定日）。
function scheduleMatch(schedule, now) {
  const s = normalizeSchedule(schedule);
  const ts = now || Date.now();
  const date = dateKeyOf(ts);
  let dayHit = false;
  let winStart = s.startMin;
  let winEnd = s.endMin;
  let cycleDay = -1;
  let cycleRest = false;
  if (s.kind === 'daily') dayHit = true;
  else if (s.kind === 'weekly') dayHit = s.days.indexOf(dayOfWeek1(ts)) >= 0;
  else if (s.kind === 'monthly') dayHit = s.days.indexOf(new Date(ts).getDate()) >= 0;
  else if (s.kind === 'yearly') dayHit = !!s.date && s.date === date.slice(5);
  else if (s.kind === 'cycle') {
    const p = parseDateKey(s.anchorDate);
    if (p && s.cycleDays >= FOCUS_LIMITS.cycleMin) {
      const anchorTs = new Date(p.y, p.m - 1, p.d).getTime();
      if (anchorTs <= startOfDay(ts)) {
        const idx = daysBetween(anchorTs, ts) % s.cycleDays;
        const w = s.cycleWins[idx];
        if (w && !w.rest) {
          dayHit = true;
          cycleDay = idx;
                     winStart = w.startMin;
          winEnd = w.endMin;
        } else {
          cycleRest = true;
        }
      }
    }
  }
  const hasWindow = !(winStart === 0 && winEnd === 1440);
  const min = new Date(ts).getHours() * 60 + new Date(ts).getMinutes();
  let passed = 0;
  for (let i = 0; i < s.times.length; i += 1) if (s.times[i] <= min) passed += 1;
  let status = 'other-day';
  if (!dayHit) status = 'other-day';
  else if (s.times.length) status = passed > 0 ? 'hit' : 'waiting';
  else if (!hasWindow || (min >= winStart && min < winEnd)) status = 'hit';
  else if (min < winStart) status = 'waiting';
  else status = 'passed';
  return {
    hit: status === 'hit', status: status, window: hasWindow,
    times: s.times, minute: min, schedule: s,
    winStart: winStart, winEnd: winEnd, cycleDay: cycleDay, cycleRest: cycleRest,
  };
}

// 周期单日时段的两种写法：全天只写「全天」，其余写起止；两条完全一致才算同一天窗。
function cycleWinText(w) {
  return (w.startMin === 0 && w.endMin === 1440) ? '全天'
    : hhmm(w.startMin) + '–' + hhmm(w.endMin);
}

function sameCycleWin(a, b) {
  return a.rest === b.rest && a.startMin === b.startMin && a.endMin === b.endMin;
}

// 频率的一句话写法，用在功法卡、任务推荐主卡与编辑页预览上。
function scheduleText(schedule) {
  const s = normalizeSchedule(schedule);
  let prefix;
  if (s.kind === 'daily') prefix = '每天';
  else if (s.kind === 'weekly') {
    prefix = '每周' + s.days.map(function (d) { return WEEK_LABELS[d - 1]; }).join('、');
  } else if (s.kind === 'monthly') {
    prefix = '每月' + s.days.join('、') + '号';
  } else if (s.kind === 'yearly') {
    if (!s.date) return '每年日期未定';
    const p = s.date.split('-');
    prefix = '每年' + Number(p[0]) + '月' + Number(p[1]) + '日';
  } else {
    const anchor = parseDateKey(s.anchorDate);
    prefix = '每 ' + s.cycleDays + ' 天'
      + (anchor ? '（从 ' + anchor.y + '年' + Number(anchor.m) + '月' + Number(anchor.d) + '日起）' : '');
  }
  if (s.times.length) {
    const head = s.times.slice(0, 3).map(hhmm).join('、');
    return prefix + ' ' + head + (s.times.length > 3 ? ' 等 ' + s.times.length + ' 个时刻' : '');
  }
  // 指定周期配了逐日时段（有休息日或各天窗口不同）时按天列出；天数多的只给摘要，
  // 细节在编辑页里看。没配逐日差异时沿用统一时段的写法。
  if (s.kind === 'cycle') {
    const custom = s.cycleWins.some(function (w) {
      return w.rest || w.startMin !== s.startMin || w.endMin !== s.endMin;
    });
    if (custom) {
      if (s.cycleDays <= 7) {
        const parts = [];
        let i = 0;
        while (i < s.cycleWins.length) {
          let j = i;
          while (j + 1 < s.cycleWins.length && sameCycleWin(s.cycleWins[j], s.cycleWins[j + 1])) j += 1;
          const days = i === j ? '第 ' + (i + 1) + ' 天' : '第 ' + (i + 1) + '–' + (j + 1) + ' 天';
          parts.push(days + (s.cycleWins[i].rest ? '休息' : ' ' + cycleWinText(s.cycleWins[i])));
          i = j + 1;
        }
        return prefix + ' ' + parts.join('、');
      }
      const active = s.cycleWins.filter(function (w) { return !w.rest; });
      if (active.length === 1 && !s.cycleWins[0].rest) {
        return prefix + '，每轮第 1 天 ' + cycleWinText(s.cycleWins[0]) + '，其余休息';
      }
      return prefix + '，各天时段单独设置';
    }
  }
  const win = (s.startMin === 0 && s.endMin === 1440)
    ? '' : ' ' + hhmm(s.startMin) + '–' + hhmm(s.endMin);
  return prefix + win;
}

// 严格模式（吃药这类需要守时刻与次数的事项）：只控制推荐是否出现，
// 不在约定日、未到点、时刻或次数记满时从推荐中撤下；记录入口一律放行，随时可手动补记。
function strictScheduleOpen(schedule, now, slots) {
  const s = normalizeSchedule(schedule);
  if (!s.strict) return true;
  const m = scheduleMatch(s, now);
  if (s.kind === 'weekly' || s.kind === 'monthly' || s.kind === 'yearly' || s.kind === 'cycle') {
    if (m.status === 'other-day' || m.status === 'expired') return false;
  }
  if (s.times.length) return !!(slots && slots.due);
  // 时刻点没设时按当天生效的窗口判：指定周期各天的窗口可以不同，用匹配结果而非统一时段。
  if (m.winStart === 0 && m.winEnd === 1440) return true;
  return m.hit;
}

// 按次数把一段窗口均分成多个时刻点，供「每天 8 次」一键排时间用。
function evenTimes(count, startMin, endMin) {
  const n = clampInt(count, 1, FOCUS_LIMITS.timesMax, 1);
  let a = clampInt(startMin, 0, 1439, 480);
  let b = clampInt(endMin, 1, 1439, 1320);
  if (b <= a) { a = 480; b = 1320; }
  if (n === 1) return [Math.round((a + b) / 2)];
  const out = [];
  for (let i = 0; i < n; i += 1) out.push(Math.round(a + (b - a) * i / (n - 1)));
  return out;
}

// 时刻点槽位对账：把今天的完成记录按时刻认领给「不晚于它的最后一个未做时刻」，
// 更早没做的时刻随之作废（不补旧账），这样刚记过一次不会立刻又推上一次。
// 未认领且时刻已到的槽位会一直待办，直到被记下或被下一次记录顶过。
function scheduleSlots(schedule, logs, now, planId, chapterId) {
  const s = normalizeSchedule(schedule);
  if (!s.times.length) return null;
  const ts = now || Date.now();
  const today = todayKey(ts);
  const min = new Date(ts).getHours() * 60 + new Date(ts).getMinutes();
  const slots = s.times.map(function () { return ''; });
  const list = Array.isArray(logs) ? logs : [];
  const recs = [];
  for (let i = 0; i < list.length; i += 1) {
    const l = list[i];
    if (!l || l.result !== 'done') continue;
    if (planId && l.planId !== planId) continue;
    // chapterId 不传时沿用整门功法口径；传章节号只算该章节，传空串只算未归章节的记录。
    if (chapterId !== undefined && (l.chapterId || '') !== chapterId) continue;
    const key = l.dayKey || todayKey(Number(l.startedAt) || ts);
    if (key !== today) continue;
    recs.push(l);
  }
  recs.sort(function (a, b) { return (Number(a.startedAt) || 0) - (Number(b.startedAt) || 0); });
  for (let i = 0; i < recs.length; i += 1) {
    const at = Number(recs[i].startedAt) || ts;
    const d = new Date(at);
    const t = d.getHours() * 60 + d.getMinutes();
    let pick = -1;
    for (let j = s.times.length - 1; j >= 0; j -= 1) {
      if (s.times[j] <= t && slots[j] === '') { pick = j; break; }
    }
    if (pick >= 0) {
      for (let j = 0; j < pick; j += 1) if (slots[j] === '') slots[j] = 'skipped';
      slots[pick] = 'done';
    }
  }
  let doneCount = 0;
  let skippedCount = 0;
  let dueIndex = -1;
  let futureIndex = -1;
  for (let i = 0; i < s.times.length; i += 1) {
    if (slots[i] === 'done') doneCount += 1;
    else if (slots[i] === 'skipped') skippedCount += 1;
    else if (s.times[i] <= min) dueIndex = i;
    else if (futureIndex < 0) futureIndex = i;
  }
  const nextIndex = dueIndex >= 0 ? dueIndex : futureIndex;
  return {
    times: s.times.slice(),
    slots: slots,
    doneCount: doneCount,
    skippedCount: skippedCount,
    target: s.times.length,
    complete: nextIndex < 0,
    nextIndex: nextIndex,
    nextTime: nextIndex >= 0 ? s.times[nextIndex] : -1,
    due: dueIndex >= 0,
    minute: min,
  };
}

// 执行方式归功法层。老档没有 executionMode 时按旧结构判断：全部章节都单独设了频率
// 才归为独立执行，其余（含部分章节设频率的混合档）归为顺序执行，并清掉章节频率。
function executionModeOf(raw) {
  if (raw && EXECUTION_MODES.indexOf(raw.executionMode) >= 0) return raw.executionMode;
  const chapters = raw && Array.isArray(raw.chapters) ? raw.chapters : [];
  if (chapters.length) {
    let allOwn = true;
    for (let i = 0; i < chapters.length; i += 1) {
      const c = chapters[i];
      if (!c || !c.schedule || typeof c.schedule !== 'object') { allOwn = false; break; }
    }
    if (allOwn) return 'independent';
  }
  return 'sequential';
}

// 老档没有 measure 时按原打卡字段补：设了时刻点则该单元按时刻点个数计完成，
// 否则用原来的每天次数；番茄钟与没设时刻点的打卡都落回按次数计 1 次。
function legacyMeasureTarget(raw, schedule) {
  const s = normalizeSchedule(schedule);
  if (raw && raw.mode === 'checkin' && s.times.length) return s.times.length;
  return raw && raw.target !== undefined && raw.target !== null && raw.target !== ''
    ? raw.target : 1;
}

// 模式、计量规则与频率一样归调度单元：独立执行时每章各带一套，顺序执行时只有功法自身持有。
// 老档的独立章节没有自己的模式时继承功法模式；若设了时刻点且没有自己的计量规则，
// 就按该章时刻点个数计次，保持旧口径。
function normalizeChapters(raw, executionMode, fallbackMeasure, fallbackMode, fallbackFocusMin, fallbackBreakMin) {
  const own = executionMode === 'independent';
  const fallback = normalizeMeasure(fallbackMeasure);
  const baseMode = PLAN_MODES.indexOf(fallbackMode) >= 0 ? fallbackMode : 'pomodoro';
  // 番茄时长归章节；老档章节没带时长时继承功法层默认值，保证旧档口径不变。
  const defaultFocusMin = snapFocus(fallbackFocusMin);
  const defaultBreakMin = clampInt(fallbackBreakMin, FOCUS_LIMITS.breakMin, FOCUS_LIMITS.breakMax, FOCUS_LIMITS.breakDefault);
  const out = [];
  const src = Array.isArray(raw) ? raw : [];
  const seen = {};
  for (let i = 0; i < src.length && out.length < FOCUS_LIMITS.chaptersMax; i += 1) {
    const c = src[i] && typeof src[i] === 'object' ? src[i] : {};
    let id = typeof c.id === 'string' && c.id ? c.id.slice(0, 32) : 'ch_' + (i + 1);
    if (seen[id]) id = id + '_' + (i + 1);
    seen[id] = true;
    const cs = own ? normalizeSchedule(c.schedule) : null;
    let cm = null;
    if (own) {
      if (c.measure && typeof c.measure === 'object') {
        cm = normalizeMeasure(c.measure);
      } else if (fallback.type === 'count' && fallback.recordMode === 'count' && cs.times.length) {
        cm = normalizeMeasure({ type: 'count', unit: fallback.unit, recordMode: 'count', target: cs.times.length });
      } else {
        cm = normalizeMeasure(fallback);
      }
    }
    out.push({
      id: id,
      title: text(c.title, FOCUS_LIMITS.chapterTitleMax) || ('第 ' + (out.length + 1) + ' 章'),
      tomatoes: clampInt(c.tomatoes, FOCUS_LIMITS.tomatoesMin, FOCUS_LIMITS.tomatoesMax, 1),
      focusMin: snapFocus(c.focusMin !== undefined && c.focusMin !== null ? c.focusMin : defaultFocusMin),
      breakMin: clampInt(c.breakMin !== undefined && c.breakMin !== null ? c.breakMin : defaultBreakMin,
        FOCUS_LIMITS.breakMin, FOCUS_LIMITS.breakMax, FOCUS_LIMITS.breakDefault),
      // 独立执行才有自己的模式、频率与计量规则；顺序执行一律跟随功法，不残留旧配置。
      mode: own ? (PLAN_MODES.indexOf(c.mode) >= 0 ? c.mode : baseMode) : null,
      schedule: cs,
      measure: cm,
      paused: own ? !!c.paused : false,
      priority: own && PRIORITY_LEVELS.indexOf(c.priority) >= 0 ? c.priority : 'normal',
    });
  }
  if (!out.length) {
    out.push({
      id: 'ch_1', title: '第 1 章', tomatoes: 1,
      focusMin: defaultFocusMin,
      breakMin: defaultBreakMin,
      mode: own ? baseMode : null,
      schedule: own ? normalizeSchedule(null) : null,
      measure: own ? normalizeMeasure(fallback) : null,
      paused: false,
      priority: 'normal',
    });
  }
  return out;
}

function chapterOf(plan, chapterId) {
  if (!plan || !Array.isArray(plan.chapters) || !chapterId) return null;
  for (let i = 0; i < plan.chapters.length; i += 1) {
    if (plan.chapters[i].id === chapterId) return plan.chapters[i];
  }
  return null;
}

// 番茄时长归章节，老档或草稿缺字段时回退功法层默认值。
function chapterFocusMin(plan, chapter) {
  if (chapter && chapter.focusMin !== undefined && chapter.focusMin !== null) return snapFocus(chapter.focusMin);
  return snapFocus(plan && plan.focusMin);
}

function chapterBreakMin(plan, chapter) {
  const raw = (chapter && chapter.breakMin !== undefined && chapter.breakMin !== null)
    ? chapter.breakMin : (plan && plan.breakMin);
  return clampInt(raw, FOCUS_LIMITS.breakMin, FOCUS_LIMITS.breakMax, FOCUS_LIMITS.breakDefault);
}

function modeOf(raw) {
  return raw && PLAN_MODES.indexOf(raw.mode) >= 0 ? raw.mode : 'pomodoro';
}

// 独立执行的章节各带模式，老档或旧草稿缺省时继承功法模式；顺序执行跟随功法。
function chapterModeOf(chapter, plan) {
  if (chapter && PLAN_MODES.indexOf(chapter.mode) >= 0) return chapter.mode;
  return modeOf(plan);
}

function targetOf(raw) {
  return clampInt(raw && raw.target, FOCUS_LIMITS.targetMin, FOCUS_LIMITS.targetMax, FOCUS_LIMITS.targetDefault);
}

// 调度单元：任务推荐与打卡计时真正面向的最小单位。
// 执行方式归功法：独立执行的功法按章节展开成多个单元，每章按本章频率与时刻排程；
// 顺序执行的功法只有功法自身一个单元，按功法频率与章节顺序推进。
// 执行配置归调度单元，因此同一门功法内不会出现两种推进语义。
function scheduleUnits(plan) {
  if (!plan || !Array.isArray(plan.chapters)) return [];
  if (executionModeOf(plan) === 'independent') {
    return plan.chapters.map(function (c) {
      return {
        unitId: plan.id + ':' + c.id,
        plan: plan,
        chapter: c,
        chapterId: c.id,
        label: plan.name + ' · ' + c.title,
        schedule: normalizeSchedule(c.schedule),
        measure: normalizeMeasure(c.measure),
        mode: chapterModeOf(c, plan),
        target: targetOf(plan),
        execMode: 'independent',
        strictChapter: true,
        paused: !!plan.paused || !!c.paused,
        priority: PRIORITY_LEVELS.indexOf(c.priority) >= 0 ? c.priority : 'normal',
      };
    });
  }
  return [{
    unitId: plan.id,
    plan: plan,
    chapter: null,
    chapterId: '',
    label: plan.name,
    schedule: scheduleOf(plan),
    measure: normalizeMeasure(plan.measure),
    mode: modeOf(plan),
    target: targetOf(plan),
    execMode: 'sequential',
    strictChapter: false,
    paused: !!plan.paused,
    priority: 'normal',
  }];
}

function unitOf(plan, chapterId) {
  const units = scheduleUnits(plan);
  if (executionModeOf(plan) === 'independent') {
    if (!chapterId) return null;
    for (let i = 0; i < units.length; i += 1) {
      if (units[i].chapterId === chapterId) return units[i];
    }
    return null;
  }
  return units[0] || null;
}

function createPlan(input, now) {
  const ts = now || Date.now();
  const raw = input || {};
  const execMode = executionModeOf(raw);
  const schedule = normalizeSchedule(raw.schedule);
  const measure = normalizeMeasure(raw.measure, legacyMeasureTarget(raw, schedule));
  const baseMode = modeOf(raw);
  const focusMin = snapFocus(raw.focusMin);
  const breakMin = clampInt(raw.breakMin, FOCUS_LIMITS.breakMin, FOCUS_LIMITS.breakMax, FOCUS_LIMITS.breakDefault);
  const chapters = normalizeChapters(raw.chapters, execMode, measure, baseMode, focusMin, breakMin);
  return {
    id: uid('own', ts),
    name: text(raw.name, FOCUS_LIMITS.nameMax) || '未命名功法',
    // 顺序执行的模式归功法；独立执行的模式归各章，功法层只留首章模式作缺省。
    mode: execMode === 'independent' ? chapterModeOf(chapters[0], { mode: baseMode }) : baseMode,
    target: measure.target,
    focusMin: focusMin,
    breakMin: breakMin,
    executionMode: execMode,
    paused: !!raw.paused,
    chapters: chapters,
    schedule: schedule,
    measure: measure,
    createdAt: ts,
    updatedAt: ts,
  };
}

function validatePlan(input) {
  const raw = input || {};
  if (!text(raw.name, FOCUS_LIMITS.nameMax)) return { ok: false, msg: '先给功法起个名字' };
  const mode = modeOf(raw);
  const execModeCheck = executionModeOf(raw);
  // 顺序执行只有打卡允许不建章节；番茄与独立执行都要有章节可排。
  if (mode === 'pomodoro' || execModeCheck === 'independent') {
    if (!Array.isArray(raw.chapters) || raw.chapters.length < FOCUS_LIMITS.chaptersMin) {
      return { ok: false, msg: '至少保留一章' };
    }
  }
  if (Array.isArray(raw.chapters) && raw.chapters.length > FOCUS_LIMITS.chaptersMax) {
    return { ok: false, msg: '最多 30 章' };
  }
  if (raw.executionMode !== undefined && EXECUTION_MODES.indexOf(raw.executionMode) < 0) {
    return { ok: false, msg: '先选定功法执行方式' };
  }
  if (raw.measure && typeof raw.measure === 'object') {
    if (raw.measure.type !== undefined && MEASURE_TYPES.indexOf(raw.measure.type) < 0) {
      return { ok: false, msg: '先选定计量方式' };
    }
    if (raw.measure.recordMode !== undefined && MEASURE_RECORD_MODES.indexOf(raw.measure.recordMode) < 0) {
      return { ok: false, msg: '先选定记录方式' };
    }
    if (raw.measure.target !== undefined && raw.measure.target !== null && raw.measure.target !== ''
      && !(isFinite(Number(raw.measure.target)) && Number(raw.measure.target) > 0)) {
      return { ok: false, msg: '目标值要大于 0' };
    }
  }
  const execMode = executionModeOf(raw);
  const chapters = Array.isArray(raw.chapters) ? raw.chapters : [];
  // 数据校验规则：同一门功法内章节执行模式必须一致，章节不得再各自声明执行方式。
  for (let i = 0; i < chapters.length; i += 1) {
    const c = chapters[i];
    if (c && c.execMode && c.execMode !== execMode) {
      return { ok: false, msg: '同一门功法的章节执行方式必须一致' };
    }
    if (c && c.priority !== undefined && PRIORITY_LEVELS.indexOf(c.priority) < 0) {
      return { ok: false, msg: '第 ' + (i + 1) + ' 章先选定优先级' };
    }
  }
  const s = normalizeSchedule(raw.schedule);
  if (execMode === 'sequential') {
    if ((s.kind === 'weekly' || s.kind === 'monthly') && !s.days.length) {
      return { ok: false, msg: '先选至少一个重复的日子' };
    }
    if (s.kind === 'yearly' && !s.date) return { ok: false, msg: '先选每年重复的月日' };
  } else {
    for (let i = 0; i < chapters.length; i += 1) {
      const c = chapters[i];
      if (!c || !c.schedule || typeof c.schedule !== 'object') continue;
      const cs = normalizeSchedule(c.schedule);
      if ((cs.kind === 'weekly' || cs.kind === 'monthly') && !cs.days.length) {
        return { ok: false, msg: '第 ' + (i + 1) + ' 章先选至少一个重复的日子' };
      }
      if (cs.kind === 'yearly' && !cs.date) {
        return { ok: false, msg: '第 ' + (i + 1) + ' 章先选每年重复的月日' };
      }
    }
  }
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
// 频率一律转成每天，转完清空 pick.tasks，不升版本号、不重复迁移。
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
      target: FOCUS_LIMITS.targetDefault,
      focusMin: t.focusMin,
      breakMin: FOCUS_LIMITS.breakDefault,
      executionMode: 'sequential',
      paused: false,
      chapters: [{ id: 'ch_' + t.id.slice(0, 24), title: t.title, tomatoes: 1, mode: null, schedule: null, measure: null, paused: false }],
      schedule: normalizeSchedule({ kind: 'daily' }),
      measure: normalizeMeasure(null),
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

// 修行推荐：不把事项当待办，也不制造逾期压力，只回答「现在做什么比较合适」。
// 候选是去掉停用后的全部调度单元：独立执行按章节、顺序执行按整门功法，功法自身不与章节重复。
// 第一阶段判断能不能推荐：停用的排除；严格执行的单元只在约定日、到点或时段内出现，
// 时刻或次数记满后不再出现；其余单元的日期与时段只是排序参考，没到日子也能提前做。
// 第二阶段按推荐类型分三档（继续修行 > 开启修行 > 自由探索），档内再看积累空间、
// 近来的偏好、多久没做与计划日期，同分带一点随机；返回一件主推荐与至多三件可尝试事项。
const PRACTICE_TIER_BASE = { continue: 3000, start: 2000, explore: 1000 };

// 主卡上的大数字：按实际量写「1000 / 2000 毫升」，只记数值写最近一次读数。
function measureAmountText(progress) {
  const p = progress || {};
  if (p.recordMode === 'log') {
    return p.hasRecord ? numText(p.latest) + ' ' + (p.unit || '') : '今天未记';
  }
  return numText(p.total) + ' / ' + numText(p.target) + ' ' + (p.unit || '');
}

function recommendPractice(state, opts) {
  const o = opts || {};
  const now = o.now || Date.now();
  const today = todayKey(now);
  const rng = typeof o.rng === 'function' ? o.rng : Math.random;
  const plans = state && state.focus && Array.isArray(state.focus.plans) ? state.focus.plans : [];
  const logs = state && state.focus && Array.isArray(state.focus.logs) ? state.focus.logs : [];
  const known = {};
  for (let i = 0; i < plans.length; i += 1) known[plans[i].id] = plans[i];
  const pref = {};
  const unitLast = {};
  const todayUnits = {};
  const todayTypes = {};
  for (let i = 0; i < logs.length; i += 1) {
    const l = logs[i];
    if (!l || !known[l.planId] || l.result !== 'done') continue;
    const at = Number(l.endedAt) || Number(l.startedAt) || 0;
    const key = l.dayKey || todayKey(at || now);
    const plan = known[l.planId];
    const u = unitOf(plan, l.chapterId || '');
    if (!u) continue;
    if (!unitLast[u.unitId] || at > unitLast[u.unitId]) unitLast[u.unitId] = at;
    if (key === today) {
      todayUnits[u.unitId] = true;
      if (l.kind === 'checkin') todayTypes[normalizeMeasure(u.measure).type] = true;
    } else if (now - at <= 14 * 86400000) {
      pref[l.planId] = (pref[l.planId] || 0) + 1;
    }
  }
  const list = [];
  for (let i = 0; i < plans.length; i += 1) {
    const p = plans[i];
    if (!p || p.paused) continue;
    const us = scheduleUnits(p);
    for (let j = 0; j < us.length; j += 1) {
      const u = us[j];
      if (u.paused) continue;
      const isCheckin = u.mode === 'checkin';
      const schedule = u.schedule;
      const filter = u.strictChapter ? u.chapterId : undefined;
      const match = scheduleMatch(schedule, now);
      const slots = scheduleSlots(schedule, logs, now, p.id, filter);
      const measure = normalizeMeasure(u.measure);
      const progress = isCheckin ? measureProgress(measure, logs, now, p.id, filter) : null;
      if (!strictScheduleOpen(schedule, now, slots)) continue;
      if (schedule.strict) {
        if (slots && slots.complete) continue;
        if (isCheckin && progress.recordMode === 'count' && progress.count >= progress.target) continue;
      }
      const last = unitLast[u.unitId] || 0;
      const days = last ? daysBetween(last, now) : -1;
      const hasToday = isCheckin ? progress.hasRecord : !!todayUnits[u.unitId];
      const doneToday = isCheckin ? progress.complete : !!todayUnits[u.unitId];
      const onDay = match.status === 'hit' || match.status === 'waiting' || match.status === 'passed';
      let tier = 'explore';
      if (hasToday) tier = 'continue';
      else if (onDay) tier = 'start';
      let reason;
      if (tier === 'continue') {
        reason = isCheckin ? (progress.complete ? 'done' : 'inProgress') : 'pomoAgain';
      } else if (tier === 'start') {
        if (slots && slots.due) reason = 'dueTime';
        else if (slots && slots.nextTime >= 0) reason = 'laterTime';
        else if (match.status === 'waiting') reason = 'waiting';
        else if (match.status === 'passed') reason = 'passedTime';
        else if (last) reason = 'any';
        else reason = 'never';
      } else if (schedule.kind === 'cycle' && match.cycleRest) {
        reason = 'cycleRest';
      } else if (schedule.kind === 'weekly' || schedule.kind === 'monthly'
        || schedule.kind === 'yearly' || schedule.kind === 'cycle') {
        reason = 'offDay';
      } else if (last && days >= 3) {
        reason = 'longAgo';
      } else {
        reason = 'free';
      }
      let score = PRACTICE_TIER_BASE[tier];
      if (tier === 'continue') {
        if (isCheckin) {
          // 还在积累的继续修行最优先；已达标的保留在档内但降到开启修行之后，不长期占主位。
          if (!progress.complete) {
            score = PRACTICE_TIER_BASE.continue + 220
              + Math.round((1 - Math.min(1, progress.ratio)) * 120);
          } else {
            score = 1800;
          }
        } else {
          score = 1940;
        }
      } else if (tier === 'start') {
        score += (SCHEDULE_KIND_BONUS[schedule.kind] || 0) * 0.5;
        if (slots && slots.due) score += 80;
        else if (match.status === 'hit') score += 60;
        else if (match.status === 'waiting') score -= 20;
        else if (match.status === 'passed') score -= 40;
      } else {
        if (!last) score += 60;
        else score += Math.min(days, 14) * 8;
      }
      score += Math.min(10, pref[p.id] || 0) * 6;
      if (isCheckin && !hasToday && todayTypes[progress.type]) score -= 15;
      // 章节优先级只改变推荐先后：优先往前推、放后往后让，不改分档、理由与记录口径。
      score += PRIORITY_BONUS[u.priority] || 0;
      score += (rng() - 0.5) * 10;

      let chapter = u.chapter;
      let chapterText = '';
      let advanceChapterId = u.chapterId;
      if (u.execMode === 'sequential' && !chapter) {
        const cc = currentChapter(p, logs);
        if (cc) {
          chapter = cc.chapter;
          advanceChapterId = cc.chapter.id;
          chapterText = '第 ' + (cc.index + 1) + ' 章 · ' + cc.chapter.title;
        }
      } else if (chapter) {
        chapterText = chapter.title;
      }
      list.push({
        unitId: u.unitId,
        planId: p.id,
        planName: p.name,
        chapterId: u.chapterId,
        advanceChapterId: advanceChapterId,
        chapterTitle: chapter ? chapter.title : '',
        chapterText: chapterText,
        title: u.label,
        mode: u.mode,
        isCheckin: isCheckin,
        measure: measure,
        schedule: schedule,
        scheduleText: scheduleText(schedule),
        strict: !!schedule.strict,
        progress: progress,
        recordMode: isCheckin ? progress.recordMode : '',
        unit: isCheckin ? progress.unit : '',
        todayCount: isCheckin ? progress.total : 0,
        target: isCheckin ? progress.target : 0,
        doneToday: doneToday,
        complete: doneToday,
        tier: tier,
        reason: reason,
        priority: u.priority,
        days: days,
        lastAt: last,
        slotTime: slots && slots.nextTime >= 0 ? hhmm(slots.nextTime) : '',
        progressText: isCheckin ? measureProgressText(progress) : '',
        bigText: isCheckin ? measureAmountText(progress) : (chapterFocusMin(p, chapter) + ' 分钟'),
        typeKey: isCheckin ? 'm:' + progress.type : 'pomo',
        score: Math.round(score * 100) / 100,
      });
    }
  }
  if (!list.length) return { ok: false, reason: 'empty' };
  list.sort(function (a, b) { return b.score - a.score; });
  const exclude = {};
  const ex = Array.isArray(o.exclude) ? o.exclude : [];
  for (let i = 0; i < ex.length; i += 1) exclude[ex[i]] = true;
  let fresh = list.filter(function (c) { return !exclude[c.unitId]; });
  if (!fresh.length) fresh = list.slice();
  if (o.avoid && fresh.length > 1) {
    const without = fresh.filter(function (c) { return c.unitId !== o.avoid; });
    if (without.length) fresh = without;
  }
  const primary = fresh[0];
  const rest = list.filter(function (c) { return c.unitId !== primary.unitId; });
  const chosen = [];
  function addDiverse(mode) {
    for (let i = 0; i < rest.length && chosen.length < 3; i += 1) {
      const c = rest[i];
      if (chosen.indexOf(c) >= 0) continue;
      if (mode === 1) {
        if (c.planId === primary.planId || c.typeKey === primary.typeKey) continue;
        let dup = false;
        for (let k = 0; k < chosen.length; k += 1) {
          if (chosen[k].planId === c.planId || chosen[k].typeKey === c.typeKey) { dup = true; break; }
        }
        if (dup) continue;
      } else if (mode === 2) {
        if (c.planId === primary.planId) continue;
        let dup = false;
        for (let k = 0; k < chosen.length; k += 1) {
          if (chosen[k].planId === c.planId) { dup = true; break; }
        }
        if (dup) continue;
      }
      chosen.push(c);
    }
  }
  addDiverse(1);
  addDiverse(2);
  addDiverse(3);
  return { ok: true, primary: primary, others: chosen, total: list.length };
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
  const kindOf = {};
  let minutes = 0;
  let checkins = 0;
  for (let i = 0; i < logs.length; i += 1) {
    const l = logs[i];
    if (!l || !known[l.planId] || l.result !== 'done') continue;
    const key = l.dayKey || todayKey(Number(l.startedAt) || ts);
    if (key !== today) continue;
    const min = Math.floor(Math.max(0, Number(l.focusedSec) || 0) / 60);
    const kind = l.kind === 'checkin' ? 'checkin' : 'pomodoro';
    minutes += min;
    if (kind === 'checkin') checkins += 1;
    const plan = known[l.planId];
    const u = unitOf(plan, l.chapterId || '');
    const title = u ? u.label : (plan.name || text(l.planName, FOCUS_LIMITS.nameMax) || '未命名功法');
    list.push({
      id: l.id,
      taskId: l.planId,
      chapterId: l.chapterId || '',
      chapterTitle: l.chapterTitle || '',
      unitId: u ? u.unitId : l.planId,
      title: title,
      minutes: min,
      kind: kind,
      actualValue: Number(l.actualValue) > 0 ? Number(l.actualValue) : 1,
      unit: l.unit || '次',
      at: Number(l.endedAt) || Number(l.startedAt) || ts,
      scene: sceneOf(l.scene),
    });
    done[l.planId] = true;
    kindOf[l.planId] = kind;
  }
  list.sort(function (a, b) { return a.at - b.at; });
  return {
    rounds: list.length,
    tasks: Object.keys(done).length,
    minutes: minutes,
    checkins: checkins,
    kinds: kindOf,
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
  const execMode = executionModeOf(raw);
  const schedule = normalizeSchedule(raw.schedule);
  const measure = normalizeMeasure(raw.measure, legacyMeasureTarget(raw, schedule));
  const target = measure.target;
  const focusMin = snapFocus(raw.focusMin);
  const breakMin = clampInt(raw.breakMin, FOCUS_LIMITS.breakMin, FOCUS_LIMITS.breakMax, FOCUS_LIMITS.breakDefault);
  const baseMode = modeOf(raw);
  const chapters = normalizeChapters(raw.chapters, execMode, measure, baseMode, focusMin, breakMin);
  const mode = execMode === 'independent' ? chapterModeOf(chapters[0], { mode: baseMode }) : baseMode;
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
      mode: mode,
      target: target,
      focusMin: focusMin,
      breakMin: breakMin,
      executionMode: execMode,
      paused: !!raw.paused,
      chapters: chapters,
      schedule: schedule,
      measure: measure,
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
    mode: mode,
    target: target,
    focusMin: focusMin,
    breakMin: breakMin,
    executionMode: execMode,
    paused: !!raw.paused,
    chapters: chapters,
    schedule: schedule,
    measure: measure,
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

// 顺序推进只存在于顺序执行功法；独立执行功法按章节各自排程，没有顺序链。
function chapterDoneCounts(plan, logs) {
  const counts = {};
  if (!plan || executionModeOf(plan) !== 'sequential') return counts;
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
  if (!plan || executionModeOf(plan) !== 'sequential' || !chapters.length) return null;
  const counts = chapterDoneCounts(plan, logs);
  for (let i = 0; i < chapters.length; i += 1) {
    const done = counts[chapters[i].id] || 0;
    if (done < chapters[i].tomatoes) {
      return { index: i, chapter: chapters[i], done: done, overtime: false };
    }
  }
  const last = chapters[chapters.length - 1];
  return {
    index: chapters.length - 1,
    chapter: last,
    done: counts[last.id] || 0,
    overtime: true,
  };
}

function normalizePlan(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (typeof raw.id !== 'string' || !raw.id) return null;
  const now = Number(raw.createdAt) || 0;
  const execMode = executionModeOf(raw);
  const baseMode = modeOf(raw);
  const schedule = normalizeSchedule(raw.schedule);
  const measure = normalizeMeasure(raw.measure, legacyMeasureTarget({ mode: baseMode, target: raw.target }, schedule));
  const focusMin = snapFocus(raw.focusMin);
  const breakMin = clampInt(raw.breakMin, FOCUS_LIMITS.breakMin, FOCUS_LIMITS.breakMax, FOCUS_LIMITS.breakDefault);
  const chapters = normalizeChapters(raw.chapters, execMode, measure, baseMode, focusMin, breakMin);
  return {
    id: raw.id.slice(0, 48),
    name: text(raw.name, FOCUS_LIMITS.nameMax) || '未命名功法',
    mode: execMode === 'independent' ? chapterModeOf(chapters[0], { mode: baseMode }) : baseMode,
    target: measure.target,
    focusMin: snapFocus(raw.focusMin),
    breakMin: clampInt(raw.breakMin, FOCUS_LIMITS.breakMin, FOCUS_LIMITS.breakMax, FOCUS_LIMITS.breakDefault),
    executionMode: execMode,
    paused: !!raw.paused,
    chapters: chapters,
    schedule: schedule,
    measure: measure,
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
  const actual = Number(raw.actualValue);
  return {
    id: raw.id.slice(0, 64),
    planId: raw.planId.slice(0, 48),
    planName: text(raw.planName, 32),
    kind: raw.kind === 'checkin' ? 'checkin' : 'pomodoro',
    chapterId: typeof raw.chapterId === 'string' ? raw.chapterId.slice(0, 32) : '',
    chapterTitle: text(raw.chapterTitle, FOCUS_LIMITS.chapterTitleMax),
    actualValue: isFinite(actual) && actual > 0 ? roundNum(actual) : 1,
    unit: text(raw.unit, FOCUS_LIMITS.measureUnitMax) || '次',
    scene: sceneOf(raw.scene),
    theme: text(raw.theme, FOCUS_LIMITS.themeMax),
    note: sliceText(raw.note, FOCUS_LIMITS.noteMax),
    startedAt: Math.floor(startedAt),
    endedAt: isFinite(endedAt) && endedAt >= startedAt ? Math.floor(endedAt) : Math.floor(startedAt),
    plannedSec: plannedSec,
    focusedSec: clampInt(raw.focusedSec, 0, plannedSec, plannedSec),
    result: result,
    makeup: !!raw.makeup,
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

// 取消一条已记的打卡：只撤这条打卡日志，番茄钟日志与运行态不动。
// 撤掉后当日计量、时刻槽位、今日已做与专注记录会同步回退。
function cancelCheckIn(state, logId) {
  const logs = state && state.focus && Array.isArray(state.focus.logs) ? state.focus.logs : [];
  for (let i = 0; i < logs.length; i += 1) {
    const l = logs[i];
    if (!l || l.id !== logId) continue;
    if (l.kind !== 'checkin' || l.result !== 'done') {
      return { ok: false, msg: '只能取消已完成的打卡' };
    }
    logs.splice(i, 1);
    return { ok: true, log: l };
  }
  return { ok: false, msg: '这条打卡已不存在' };
}

// 今天的打卡次数：只算现存功法当天 kind=checkin 且 result=done 的记录。
// 传 chapterId 时按章节归集，不传则沿用整门功法口径，空串表示只算未归章节的记录。
function todayCheckinCount(state, planId, now, chapterId) {
  const ts = now || Date.now();
  const today = todayKey(ts);
  const plan = focusPlanOf(state, planId);
  if (!plan) return 0;
  const logs = state.focus && Array.isArray(state.focus.logs) ? state.focus.logs : [];
  let n = 0;
  for (let i = 0; i < logs.length; i += 1) {
    const l = logs[i];
    if (!l || l.planId !== planId || l.result !== 'done' || l.kind !== 'checkin') continue;
    if (chapterId !== undefined && (l.chapterId || '') !== chapterId) continue;
    const key = l.dayKey || todayKey(Number(l.startedAt) || ts);
    if (key === today) n += 1;
  }
  return n;
}

// 记一笔打卡：写一条 kind=checkin 的日志进同一份 focus.logs，不占番茄钟运行态、不记专注分钟。
// 记什么、记多少由该单元的计量规则决定：count 每次 +1；value 与 log 必须带实际值。
// 传 chapterId 时这次记录记在该章节名下，功法层与章节层共用同一份日志。
// 模式归调度单元：独立执行按章节判是否打卡，顺序执行按功法判。
// at 是可选的实际发生时间（毫秒时间戳）：当时做了现在才补时传它，日志日期、计量与时刻槽位按它归账。
// note 是可选的本次备注，随日志一起保存。
function checkIn(state, planId, now, chapterId, actualValue, at, note) {
  const ts = now || Date.now();
  let logAt = ts;
  if (at !== undefined && at !== null && at !== '') {
    const n = Number(at);
    if (!isFinite(n) || n <= 0) return { ok: false, msg: '记录时间无效' };
    if (n > ts + 60 * 1000) return { ok: false, msg: '记录时间不能晚于现在' };
    logAt = Math.floor(n);
  }
  const plan = focusPlanOf(state, planId);
  if (!plan) return { ok: false, msg: '这门功法不是打卡模式' };
  let chapter = null;
  if (chapterId) {
    for (let i = 0; i < plan.chapters.length; i += 1) {
      if (plan.chapters[i].id === chapterId) { chapter = plan.chapters[i]; break; }
    }
    if (!chapter) return { ok: false, msg: '这一章已删除' };
  }
  const cid = chapter ? chapter.id : '';
  const u = unitOf(plan, cid);
  if ((u ? u.mode : modeOf(plan)) !== 'checkin') {
    return { ok: false, msg: chapter ? '这一章不是打卡模式' : '这门功法不是打卡模式' };
  }
  const measure = u ? u.measure : normalizeMeasure(plan.measure);
  let value = 1;
  if (measure.recordMode === 'count') {
    value = 1;
  } else {
    const n = Number(actualValue);
    if (actualValue === undefined || actualValue === null || actualValue === ''
      || !isFinite(n) || n <= 0) {
      return { ok: false, msg: '先填一个大于 0 的数' };
    }
    value = roundNum(Math.min(FOCUS_LIMITS.measureTargetMax, n));
  }
  const count = todayCheckinCount(state, planId, logAt, cid);
  const log = {
    id: uid('chk', ts) + '_' + (count + 1),
    planId: plan.id,
    planName: plan.name,
    kind: 'checkin',
    chapterId: cid,
    chapterTitle: chapter ? chapter.title : plan.name,
    actualValue: value,
    unit: measure.unit,
    scene: 'study',
    theme: '',
    note: sliceText(note, FOCUS_LIMITS.noteMax),
    startedAt: logAt,
    endedAt: logAt,
    plannedSec: 60,
    focusedSec: 0,
    result: 'done',
    dayKey: todayKey(logAt),
  };
  const res = appendFocusLog(state, log);
  if (!res.ok) return { ok: false, msg: '记录没有写进去' };
  const slotFilter = u && u.strictChapter ? cid : undefined;
  const slots = scheduleSlots(u ? u.schedule : plan.schedule,
    state.focus.logs, logAt, plan.id, slotFilter);
  const progress = measureProgress(measure, state.focus.logs, logAt, plan.id, slotFilter);
  return {
    ok: true,
    log: res.log,
    at: logAt,
    dayKey: log.dayKey,
    chapterId: cid,
    chapterTitle: log.chapterTitle,
    actualValue: value,
    unit: measure.unit,
    recordMode: measure.recordMode,
    todayCount: progress.total,
    target: progress.target,
    complete: progress.complete,
    progress: progress,
    measure: measure,
    slots: slots,
  };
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
      if (l.kind !== 'checkin' && l.planId === planId) done += 1;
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
  // 番茄时长归章节，老档缺字段时回退功法默认值。
  const min = chapterFocusMin(plan, chapter);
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
  const breakMin = chapterBreakMin(plan, chapterOf(plan, p.chapterId));
  const plannedSec = breakMin * 60;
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

// 补记一轮：事情已经做过、当时没开计时，按这一轮的计划时长直接记一条完成日志。
// 日志带 makeup: true 与计时到点完成的轮次区分；章节推进、今日已做、专注分钟与推荐都按普通完成轮处理。
// 只能补记番茄钟单元；打卡单元走 checkIn，功法或章节已删除时返回 null。
function makeupFocusLog(state, planId, opts, now) {
  const ts = now || Date.now();
  const o = opts || {};
  const plan = focusPlanOf(state, planId);
  if (!plan) return null;
  const logs = state && state.focus && Array.isArray(state.focus.logs) ? state.focus.logs : [];
  let chapter = null;
  if (o.chapterId) {
    chapter = chapterOf(plan, o.chapterId);
    if (!chapter) return null;
  } else {
    const cur = currentChapter(plan, logs);
    chapter = cur ? cur.chapter : plan.chapters[plan.chapters.length - 1];
  }
  if (!chapter) return null;
  const u = unitOf(plan, chapter.id);
  const mode = u ? u.mode : modeOf(plan);
  if (mode !== 'pomodoro') return null;
  const min = chapterFocusMin(plan, chapter);
  const plannedSec = Math.max(60, Math.floor(min * 60));
  return {
    id: uid('mkp', ts),
    planId: plan.id,
    planName: plan.name,
    kind: 'pomodoro',
    chapterId: chapter.id,
    chapterTitle: chapter.title,
    scene: sceneOf(o.scene),
    theme: text(o.theme, FOCUS_LIMITS.themeMax) || chapter.title,
    note: '',
    startedAt: Math.floor(ts),
    endedAt: Math.floor(ts),
    plannedSec: plannedSec,
    focusedSec: plannedSec,
    result: 'done',
    makeup: true,
    dayKey: todayKey(ts),
  };
}

module.exports = {
  FOCUS_LIMITS: FOCUS_LIMITS,
  FOCUS_SCENES: FOCUS_SCENES,
  PLAN_MODES: PLAN_MODES,
  EXECUTION_MODES: EXECUTION_MODES,
  PRIORITY_LEVELS: PRIORITY_LEVELS,
  executionModeOf: executionModeOf,
  MEASURE_TYPES: MEASURE_TYPES,
  MEASURE_UNITS: MEASURE_UNITS,
  MEASURE_RECORD_MODES: MEASURE_RECORD_MODES,
  measureRecordModes: measureRecordModes,
  normalizeMeasure: normalizeMeasure,
  measureText: measureText,
  measureProgress: measureProgress,
  measureProgressText: measureProgressText,
  SCHEDULE_KINDS: SCHEDULE_KINDS,
  normalizeSchedule: normalizeSchedule,
  scheduleOf: scheduleOf,
  scheduleMatch: scheduleMatch,
  scheduleText: scheduleText,
  evenTimes: evenTimes,
  scheduleSlots: scheduleSlots,
  scheduleUnits: scheduleUnits,
  unitOf: unitOf,
  sceneOf: sceneOf,
  sceneLabel: sceneLabel,
  createPlan: createPlan,
  validatePlan: validatePlan,
  focusPlanOf: focusPlanOf,
  savePlan: savePlan,
  removePlan: removePlan,
  recommendPractice: recommendPractice,
  measureAmountText: measureAmountText,
  pickToday: pickToday,
  todayCheckinCount: todayCheckinCount,
  checkIn: checkIn,
  cancelCheckIn: cancelCheckIn,
  estimateMinutes: estimateMinutes,
  formatEstimate: formatEstimate,
  currentChapter: currentChapter,
  chapterOf: chapterOf,
  chapterFocusMin: chapterFocusMin,
  chapterBreakMin: chapterBreakMin,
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
  makeupFocusLog: makeupFocusLog,
};
