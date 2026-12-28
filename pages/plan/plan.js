'use strict';

// 新建 / 编辑功法页：番茄钟配时长与章节，打卡配每天次数；两者共用名称与频率，
// 频率里还能选一天里的多个具体时刻（如喝水 08:00、10:00 等 8 次）。
// 每次字段变化都把草稿写入 canwu_plan_draft_v1，退出重进自动恢复；保存成功或开始专注后清除。

const pageTheme = require('../../utils/theme.js');
const store = require('../../utils/store.js');
const engine = require('../../utils/game.js');
const runtimeStore = require('../../utils/focus-runtime.js');
const nav = require('../../data/navigation.js');
const copy = require('../../data/copy.js');

const DRAFT_KEY = 'canwu_plan_draft_v1';
const LIMITS = engine.FOCUS_LIMITS;
// 指定周期的逐日时段编辑上限：天数超过这个值时不再逐日摆行，统一沿用起止时段。
const CYCLE_WIN_EDIT_MAX = 14;
const MODES_VIEW = [
  { key: 'pomodoro', label: copy.UI.plan.modePomodoro },
  { key: 'checkin', label: copy.UI.plan.modeCheckin },
];
const SCHEDULE_KINDS_VIEW = [
  { key: 'daily', label: copy.UI.plan.schedDaily },
  { key: 'weekly', label: copy.UI.plan.schedWeekly },
  { key: 'monthly', label: copy.UI.plan.schedMonthly },
  { key: 'yearly', label: copy.UI.plan.schedYearly },
  { key: 'cycle', label: copy.UI.plan.schedCycle },
];
const EXEC_VIEW = [
  { key: 'independent', label: copy.UI.plan.execIndependent },
  { key: 'sequential', label: copy.UI.plan.execSequential },
];
const PRIORITY_VIEW = [
  { key: 'high', label: copy.UI.plan.priorityHigh },
  { key: 'normal', label: copy.UI.plan.priorityNormal },
  { key: 'low', label: copy.UI.plan.priorityLow },
];
const MEASURE_TYPE_VIEW = [
  { key: 'count', label: copy.UI.plan.measureCount },
  { key: 'time', label: copy.UI.plan.measureTime },
  { key: 'volume', label: copy.UI.plan.measureVolume },
  { key: 'distance', label: copy.UI.plan.measureDistance },
  { key: 'quantity', label: copy.UI.plan.measureQuantity },
  { key: 'mass', label: copy.UI.plan.measureMass },
  { key: 'none', label: copy.UI.plan.measureNone },
];
const RECORD_MODE_LABEL = {
  value: copy.UI.plan.recordValue,
  count: copy.UI.plan.recordCount,
  log: copy.UI.plan.recordLog,
};

function readDraft() {
  try {
    if (typeof wx !== 'undefined' && wx.getStorageSync) {
      const v = wx.getStorageSync(DRAFT_KEY);
      return v && typeof v === 'object' ? v : null;
    }
  } catch (e) { /* 读不到草稿就当作没有 */ }
  return null;
}

function writeDraft(draft) {
  try {
    if (typeof wx !== 'undefined' && wx.setStorageSync) wx.setStorageSync(DRAFT_KEY, draft);
  } catch (e) { /* 草稿写不进去不影响本次编辑 */ }
}

function clearDraft() {
  try {
    if (typeof wx !== 'undefined' && wx.removeStorageSync) wx.removeStorageSync(DRAFT_KEY);
  } catch (e) { /* 忽略 */ }
}

function clampInt(v, lo, hi, fallback) {
  if (v === null || v === undefined || v === '') return fallback;
  const n = Math.floor(Number(v));
  if (!isFinite(n)) return fallback;
  return Math.max(lo, Math.min(hi, n));
}

function snapFocus(v) {
  const n = clampInt(v, LIMITS.focusMin, LIMITS.focusMax, LIMITS.focusDefault);
  return Math.max(LIMITS.focusMin, Math.min(LIMITS.focusMax, Math.round(n / LIMITS.focusStep) * LIMITS.focusStep));
}

function pad2(n) { return n < 10 ? '0' + n : '' + n; }

function todayStr(ts) {
  const d = new Date(ts || Date.now());
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}

function hhmm(min) {
  const m = clampInt(min, 0, 1440, 0);
  return pad2(Math.floor(m / 60)) + ':' + pad2(m % 60);
}

function toMin(str, fallback) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(str || ''));
  if (!m) return fallback;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return fallback;
  return h * 60 + min;
}

function timeToMin(v) {
  if (typeof v === 'number' && isFinite(v) && v >= 0 && v <= 1439) return Math.floor(v);
  return toMin(v, -1);
}

// 指定周期的逐日时段在草稿里存成 { rest, start, end }（start/end 是界面字符串），
// 存盘时转回引擎的 { rest, startMin, endMin }；天数超限时不带逐日数组，由引擎按旧规则补。
function cycleWinsOfEngine(wins) {
  return (wins || []).map(function (w) {
    return {
      rest: !!w.rest,
      start: w.rest ? '00:00' : hhmm(w.startMin),
      end: w.rest ? '00:00' : (w.endMin >= 1440 ? '24:00' : hhmm(w.endMin)),
    };
  });
}

function cycleWinsToEngine(wins) {
  return (wins || []).map(function (w) {
    if (!w || w.rest) return { rest: true };
    return {
      startMin: toMin(w.start, 0),
      endMin: w.end === '24:00' ? 1440 : toMin(w.end, 1440),
    };
  });
}

// 天数变化时增删逐日行：新增的天按休息补，删掉的多余行直接丢弃；
// 一行都没有时（旧草稿或刚切到周期）按引擎默认补一套「第 1 天活跃、其余休息」。
function resizeCycleWins(wins, days, fallbackStart, fallbackEnd) {
  const out = [];
  for (let i = 0; i < days; i += 1) {
    const w = wins && wins[i];
    if (w && typeof w === 'object') {
      out.push({ rest: !!w.rest, start: w.start, end: w.end });
    } else if (i === 0 && (!wins || !wins.length)) {
      out.push({ rest: false, start: fallbackStart, end: fallbackEnd });
    } else {
      out.push({ rest: true, start: '00:00', end: '00:00' });
    }
  }
  return out;
}

function scheduleOfDraft(d) {
  const days = clampInt(d.schedCycleDays, LIMITS.cycleMin, LIMITS.cycleMax, LIMITS.cycleDefault);
  return engine.normalizeSchedule({
    kind: d.schedKind,
    days: d.schedDays,
    startMin: toMin(d.schedStart, 0),
    endMin: d.schedEnd === '24:00' ? 1440 : toMin(d.schedEnd, 1440),
    date: d.schedDate,
    cycleDays: d.schedCycleDays,
    anchorDate: d.schedAnchorDate,
    cycleWins: d.schedKind === 'cycle' && days <= CYCLE_WIN_EDIT_MAX
      ? cycleWinsToEngine(d.schedCycleWins) : undefined,
    times: (d.schedTimes || []).map(timeToMin).filter(function (t) { return t >= 0; }),
    strict: !!d.schedStrict,
  });
}

function scheduleToDraft(schedule) {
  const s = engine.normalizeSchedule(schedule);
  return {
    schedKind: s.kind,
    schedDays: s.days.slice(),
    schedStart: hhmm(s.startMin),
    schedEnd: s.endMin >= 1440 ? '24:00' : hhmm(s.endMin),
    schedDate: s.date ? '2000-' + s.date : '',
    schedCycleDays: String(s.cycleDays || LIMITS.cycleDefault),
    schedAnchorDate: s.anchorDate,
    schedCycleWins: cycleWinsOfEngine(s.cycleWins),
    schedTimes: s.times.map(hhmm),
    schedStrict: !!s.strict,
  };
}

function sanitizeChapterSched(raw) {
  return scheduleToDraft(engine.normalizeSchedule({
    kind: raw.schedKind,
    days: raw.schedDays,
    startMin: toMin(raw.schedStart, 0),
    endMin: raw.schedEnd === '24:00' ? 1440 : toMin(raw.schedEnd, 1440),
    date: raw.schedDate,
    cycleDays: raw.schedCycleDays,
    anchorDate: raw.schedAnchorDate,
    cycleWins: Array.isArray(raw.schedCycleWins)
      ? raw.schedCycleWins.map(function (w) {
        if (!w || typeof w !== 'object') return { rest: true };
        if (w.rest) return { rest: true };
        return { startMin: toMin(w.start, 0), endMin: w.end === '24:00' ? 1440 : toMin(w.end, 1440) };
      })
      : undefined,
    times: (Array.isArray(raw.schedTimes) ? raw.schedTimes : []).map(timeToMin),
    strict: !!raw.schedStrict,
  }));
}

function measureToDraft(raw) {
  const n = engine.normalizeMeasure(raw);
  return { type: n.type, unit: n.unit, recordMode: n.recordMode, target: String(n.target) };
}

function measureOfDraft(raw) {
  return engine.normalizeMeasure(raw);
}

// 草稿里的计量规则转成页面控件视图；目标值保留输入中的原始字符串，便于清空重填。
function toMeasureView(raw, idx) {
  const n = engine.normalizeMeasure(raw);
  const rawTarget = raw && raw.target !== undefined && raw.target !== null
    ? String(raw.target) : String(n.target);
  const types = MEASURE_TYPE_VIEW.map(function (t) {
    return { key: t.key, label: t.label, on: t.key === n.type };
  });
  const units = (engine.MEASURE_UNITS[n.type] || []).map(function (u) {
    return { key: u, label: u, on: u === n.unit };
  });
  const modes = engine.measureRecordModes(n.type).map(function (k) {
    return { key: k, label: RECORD_MODE_LABEL[k] || k, on: k === n.recordMode };
  });
  const showTarget = n.type !== 'none' && n.recordMode !== 'log';
  return {
    idx: idx === undefined ? '' : idx,
    type: n.type,
    unit: n.unit,
    recordMode: n.recordMode,
    target: showTarget ? rawTarget : String(n.target),
    targetUnit: n.unit,
    showTarget: showTarget,
    typeChips: types,
    unitChips: units,
    recordModeChips: modes,
    summary: engine.measureText(n),
  };
}

function defaultDraft() {
  return {
    editingId: '',
    name: '',
    mode: 'pomodoro',
    paused: false,
    executionMode: 'independent',
    measure: measureToDraft({ type: 'count', recordMode: 'count', target: 1 }),
    chapters: [{
      id: 'ch_new_1', title: '第 1 章', tomatoes: 1,
      focusMin: LIMITS.focusDefault, breakMin: LIMITS.breakDefault,
      mode: 'pomodoro', sched: null, measure: null, paused: false, priority: 'normal',
    }],
    schedKind: 'daily',
    schedDays: [],
    schedStart: '00:00',
    schedEnd: '24:00',
    schedDate: '',
    schedCycleDays: String(LIMITS.cycleDefault),
    schedAnchorDate: todayStr(),
    schedCycleWins: [],
    schedTimes: [],
    schedStrict: false,
  };
}

function sanitizeDraft(raw, editingId) {
  const base = defaultDraft();
  const src = raw || {};
  const own = engine.EXECUTION_MODES.indexOf(src.executionMode) >= 0
    ? src.executionMode === 'independent' : false;
  const baseMode = engine.PLAN_MODES.indexOf(src.mode) >= 0 ? src.mode : base.mode;
  const measure = engine.normalizeMeasure(src.measure, src.target);
  // 老草稿的功法层时长只作缺省，归一后一律落到各章。
  const fallbackFocus = snapFocus(src.focusMin !== undefined ? src.focusMin : LIMITS.focusDefault);
  const fallbackBreak = clampInt(src.breakMin, LIMITS.breakMin, LIMITS.breakMax, LIMITS.breakDefault);
  const chapters = [];
  const list = Array.isArray(src.chapters) ? src.chapters : [];
  for (let i = 0; i < list.length && chapters.length < LIMITS.chaptersMax; i += 1) {
    const c = list[i] && typeof list[i] === 'object' ? list[i] : {};
    chapters.push({
      id: typeof c.id === 'string' && c.id ? c.id.slice(0, 32) : 'ch_new_' + (i + 1),
      title: String(c.title === undefined || c.title === null ? '' : c.title).slice(0, LIMITS.chapterTitleMax),
      tomatoes: clampInt(c.tomatoes, LIMITS.tomatoesMin, LIMITS.tomatoesMax, 1),
      focusMin: snapFocus(c.focusMin !== undefined ? c.focusMin : fallbackFocus),
      breakMin: clampInt(c.breakMin !== undefined ? c.breakMin : fallbackBreak,
        LIMITS.breakMin, LIMITS.breakMax, LIMITS.breakDefault),
      mode: own ? (engine.PLAN_MODES.indexOf(c.mode) >= 0 ? c.mode : baseMode) : null,
      sched: own && c.sched && typeof c.sched === 'object' ? sanitizeChapterSched(c.sched) : null,
      measure: own ? measureToDraft(c.measure && typeof c.measure === 'object' ? c.measure : measure) : null,
      paused: own ? !!c.paused : false,
      priority: own && engine.PRIORITY_LEVELS.indexOf(c.priority) >= 0 ? c.priority : 'normal',
    });
  }
  if (!chapters.length) {
    chapters.push({
      id: 'ch_new_1', title: '第 1 章', tomatoes: 1,
      focusMin: fallbackFocus, breakMin: fallbackBreak,
      mode: own ? baseMode : null, sched: null,
      measure: own ? measureToDraft(measure) : null,
      paused: false,
      priority: 'normal',
    });
  }
  const sched = scheduleToDraft(engine.normalizeSchedule({
    kind: src.schedKind,
    days: src.schedDays,
    startMin: toMin(src.schedStart, 0),
    endMin: src.schedEnd === '24:00' ? 1440 : toMin(src.schedEnd, 1440),
    date: src.schedDate,
    cycleDays: src.schedCycleDays,
    anchorDate: src.schedAnchorDate,
    cycleWins: Array.isArray(src.schedCycleWins)
      ? src.schedCycleWins.map(function (w) {
        if (!w || typeof w !== 'object') return { rest: true };
        if (w.rest) return { rest: true };
        return { startMin: toMin(w.start, 0), endMin: w.end === '24:00' ? 1440 : toMin(w.end, 1440) };
      })
      : undefined,
    times: (Array.isArray(src.schedTimes) ? src.schedTimes : []).map(timeToMin),
    strict: !!src.schedStrict,
  }));
  return {
    editingId: editingId || '',
    name: String(src.name === undefined || src.name === null ? '' : src.name).slice(0, LIMITS.nameMax),
    mode: baseMode,
    paused: !!src.paused,
    executionMode: own ? 'independent' : 'sequential',
    measure: measureToDraft(measure),
    chapters: chapters,
    schedKind: sched.schedKind,
    schedDays: sched.schedDays,
    schedStart: sched.schedStart,
    schedEnd: sched.schedEnd,
    schedDate: sched.schedDate,
    schedCycleDays: sched.schedCycleDays,
    schedAnchorDate: sched.schedAnchorDate,
    schedCycleWins: sched.schedCycleWins,
    schedTimes: sched.schedTimes,
    schedStrict: sched.schedStrict,
  };
}

// 新建时默认独立执行、「高级设置」默认收起；编辑已有功法或恢复草稿时，
// 若用过高级项就自动展开，免得曾经的设置在折叠区里看不出来。
// 独立执行是默认方式，不算高级；切到顺序执行或用过其它细项才自动展开。
function hasAdvancedFields(d) {
  if (d.executionMode === 'sequential' || d.paused) return true;
  const m = engine.normalizeMeasure(d.measure);
  const defM = engine.normalizeMeasure({ type: m.type });
  if (m.unit !== defM.unit || m.recordMode !== defM.recordMode) return true;
  if (d.schedDays.length || d.schedTimes.length || d.schedStrict) return true;
  if (d.schedStart !== '00:00' || d.schedEnd !== '24:00') return true;
  for (let i = 0; i < d.chapters.length; i += 1) {
    const c = d.chapters[i];
    if (c.paused) return true;
    if (c.breakMin !== undefined && c.breakMin !== LIMITS.breakDefault) return true;
    if (c.sched) {
      const s = engine.normalizeSchedule(c.sched);
      // 频率类型、重复日、每年日期与指定周期都在章节基础区，不算高级项。
      if (s.times.length || s.strict || s.startMin !== 0 || s.endMin !== 1440) return true;
    }
    if (c.measure) {
      const cm = engine.normalizeMeasure(c.measure);
      const dm = engine.normalizeMeasure({ type: cm.type });
      if (cm.unit !== dm.unit || cm.recordMode !== dm.recordMode) return true;
    }
  }
  return false;
}

function planToDraft(plan) {
  const own = engine.executionModeOf(plan) === 'independent';
  const planMeasure = engine.normalizeMeasure(plan.measure, plan.target);
  const chapters = plan.chapters.map(function (c) {
    return {
      id: c.id,
      title: c.title,
      tomatoes: c.tomatoes,
      focusMin: snapFocus(c.focusMin !== undefined ? c.focusMin : plan.focusMin),
      breakMin: clampInt(c.breakMin !== undefined ? c.breakMin : plan.breakMin,
        LIMITS.breakMin, LIMITS.breakMax, LIMITS.breakDefault),
      mode: own ? (engine.PLAN_MODES.indexOf(c.mode) >= 0 ? c.mode : plan.mode) : null,
      sched: own && c.schedule ? scheduleToDraft(c.schedule) : null,
      measure: own ? measureToDraft(c.measure || planMeasure) : null,
      paused: !!c.paused,
      priority: own && engine.PRIORITY_LEVELS.indexOf(c.priority) >= 0 ? c.priority : 'normal',
    };
  });
  const sched = scheduleToDraft(plan.schedule);
  return {
    editingId: plan.id,
    name: plan.name,
    mode: plan.mode,
    paused: !!plan.paused,
    executionMode: own ? 'independent' : 'sequential',
    measure: measureToDraft(planMeasure),
    chapters: chapters,
    schedKind: sched.schedKind,
    schedDays: sched.schedDays,
    schedStart: sched.schedStart,
    schedEnd: sched.schedEnd,
    schedDate: sched.schedDate,
    schedCycleDays: sched.schedCycleDays,
    schedAnchorDate: sched.schedAnchorDate,
    schedCycleWins: sched.schedCycleWins,
    schedTimes: sched.schedTimes,
    schedStrict: sched.schedStrict,
  };
}

function goBack() {
  wx.navigateBack({
    fail: function () { wx.switchTab({ url: '/pages/skills/skills' }); },
  });
}

Page({
  data: {
    themeTone: 'light',
    copy: copy.UI,
    editing: false,
    planId: '',
    showAdvanced: false,
    name: '',
    mode: 'pomodoro',
    paused: false,
    isCheckin: false,
    canStart: true,
    startChapterId: '',
    modes: [],
    executionMode: 'independent',
    isIndependent: true,
    execModes: [],
    measure: { typeChips: [], unitChips: [], recordModeChips: [], target: '1' },
    measureSummary: '',
    chapters: [],
    summary: '',
    scheduleKinds: [],
    weekDays: [],
    monthDays: [],
    schedKind: 'daily',
    schedDays: [],
    schedStart: '00:00',
    schedEnd: '24:00',
    schedDate: '',
    schedCycleDays: String(LIMITS.cycleDefault),
    schedAnchorDate: todayStr(),
    schedCycleWins: [],
    schedTimes: [],
    schedStrict: false,
    timePick: '09:00',
    timeChips: [],
    scheduleText: '',
  },

  onLoad: function (query) {
    pageTheme.syncPage(this);
    const id = query && query.id ? decodeURIComponent(query.id) : '';
    const draft = readDraft();
    this.nextChapterNo = 0;
    if (id) {
      const plan = engine.focusPlanOf(store.get(), id);
      if (!plan) {
        wx.showToast({ title: copy.UI.plan.noPlan, icon: 'none', duration: 1500 });
        goBack();
        return;
      }
      this.editing = true;
      this.planId = id;
      this.draft = draft && draft.editingId === id
        ? sanitizeDraft(draft, id)
        : planToDraft(plan);
      wx.setNavigationBarTitle({ title: copy.UI.plan.titleEdit });
    } else {
      this.editing = false;
      this.planId = '';
      this.draft = draft && !draft.editingId
        ? sanitizeDraft(draft, '')
        : defaultDraft();
      wx.setNavigationBarTitle({ title: copy.UI.plan.titleNew });
    }
    // 记下进入时的草稿快照：离开页面时用它判断有没有实质改动，没改就不重复保存。
    this.pristine = JSON.stringify(this.draft);
    this.setData({
      editing: this.editing,
      planId: this.planId,
      showAdvanced: hasAdvancedFields(this.draft),
      name: this.draft.name,
      mode: this.draft.mode,
      paused: this.draft.paused,
      executionMode: this.draft.executionMode,
      measure: toMeasureView(this.draft.measure, ''),
      isIndependent: this.draft.executionMode === 'independent',
      schedKind: this.draft.schedKind,
      schedDays: this.draft.schedDays,
      schedStart: this.draft.schedStart,
      schedEnd: this.draft.schedEnd,
      schedDate: this.draft.schedDate,
      schedCycleDays: this.draft.schedCycleDays,
      schedAnchorDate: this.draft.schedAnchorDate,
      schedCycleWins: this.draft.schedCycleWins,
      cycleWinEditable: this.draft.schedKind === 'cycle'
        && this.draft.schedCycleWins.length > 0
        && this.draft.schedCycleWins.length <= CYCLE_WIN_EDIT_MAX,
      schedTimes: this.draft.schedTimes,
      schedStrict: this.draft.schedStrict,
    });
    this.syncView();
  },

  onShow: function () {
    pageTheme.syncPage(this);
  },

  onUnload: function () {
    if (!this.draft || this.saved) return;
    // 新建未保存的内容继续自动存草稿；编辑已有功法时退出即保存——
    // 改动要当场生效，否则草稿会在重进时冒充已保存的样子，清单看起来就是「改了没变化」。
    if (!this.editing) { this.persistDraft(); return; }
    if (JSON.stringify(this.draft) === this.pristine) return;
    this.doSave(false, true);
  },

  persistDraft: function () {
    if (!this.draft) return;
    writeDraft({
      editingId: this.editing ? this.planId : '',
      name: this.draft.name,
      mode: this.draft.mode,
      paused: this.draft.paused,
      executionMode: this.draft.executionMode,
      measure: this.draft.measure,
      chapters: this.draft.chapters,
      schedKind: this.draft.schedKind,
      schedDays: this.draft.schedDays,
      schedStart: this.draft.schedStart,
      schedEnd: this.draft.schedEnd,
      schedDate: this.draft.schedDate,
      schedCycleDays: this.draft.schedCycleDays,
      schedAnchorDate: this.draft.schedAnchorDate,
      schedCycleWins: this.draft.schedCycleWins,
      schedTimes: this.draft.schedTimes,
      schedStrict: this.draft.schedStrict,
    });
  },

  syncView: function () {
    const d = this.draft;
    const self = this;
    const kindView = function (cur) {
      return SCHEDULE_KINDS_VIEW.map(function (k) {
        return { key: k.key, label: k.label, on: k.key === cur };
      });
    };
    const daySetOf = function (days) {
      const set = {};
      for (let i = 0; i < days.length; i += 1) set[days[i]] = true;
      return set;
    };
    const weekView = function (days) {
      const set = daySetOf(days);
      return copy.UI.plan.weekLabels.map(function (label, i) {
        return { key: i + 1, label: label, on: !!set[i + 1] };
      });
    };
    const monthView = function (days) {
      const set = daySetOf(days);
      return Array.from({ length: 31 }, function (_, i) {
        return { day: i + 1, on: !!set[i + 1] };
      });
    };
    const normSched = scheduleOfDraft(d);
    const normMeasure = measureOfDraft(d.measure);
    const isIndependent = d.executionMode === 'independent';
    const isCheckin = d.mode === 'checkin';
    const modeView = function (cur) {
      return MODES_VIEW.map(function (m) {
        return { key: m.key, label: m.label, on: m.key === cur };
      });
    };
    let totalTomatoes = 0;
    let totalChapterTimes = 0;
    let totalMinutes = 0;
    let timedChapterId = '';
    const chapters = d.chapters.map(function (c, i) {
      const cMode = isIndependent
        ? (engine.PLAN_MODES.indexOf(c.mode) >= 0 ? c.mode : d.mode) : d.mode;
      const cCheckin = cMode === 'checkin';
      const cFocus = snapFocus(c.focusMin);
      const cBreak = clampInt(c.breakMin, LIMITS.breakMin, LIMITS.breakMax, LIMITS.breakDefault);
      if (!cCheckin) {
        totalTomatoes += c.tomatoes;
        totalMinutes += engine.estimateMinutes(c.tomatoes, cFocus, cBreak, true);
        if (!timedChapterId) timedChapterId = c.id;
      }
      const cs = isIndependent && c.sched ? sanitizeChapterSched(c.sched) : null;
      const norm = cs ? scheduleOfDraft(cs) : normSched;
      const cw = cs ? cs.schedCycleWins : d.schedCycleWins;
      const cKind = cs ? cs.schedKind : d.schedKind;
      totalChapterTimes += norm.times.length;
      const prev = self.data.chapters && self.data.chapters[i];
      const cMeasure = isIndependent && cCheckin ? (c.measure || d.measure) : null;
      const cPriority = isIndependent && engine.PRIORITY_LEVELS.indexOf(c.priority) >= 0
        ? c.priority : 'normal';
      return {
        id: c.id,
        title: c.title,
        tomatoes: c.tomatoes,
        focusMin: cFocus,
        breakMin: cBreak,
        breakText: cBreak === 0 ? copy.UI.plan.noBreak : cBreak + ' 分钟',
        mode: cMode,
        modes: modeView(cMode),
        isCheckin: cCheckin,
        estText: engine.formatEstimate(c.tomatoes * cFocus),
        schedText: engine.scheduleText(norm),
        schedKind: cs ? cs.schedKind : d.schedKind,
        schedKinds: kindView(cs ? cs.schedKind : d.schedKind),
        weekDays: weekView(cs ? cs.schedDays : d.schedDays),
        monthDays: monthView(cs ? cs.schedDays : d.schedDays),
        schedStart: cs ? cs.schedStart : d.schedStart,
        schedEnd: cs ? cs.schedEnd : d.schedEnd,
        schedDate: cs ? cs.schedDate : d.schedDate,
        schedCycleDays: cs ? cs.schedCycleDays : d.schedCycleDays,
        schedAnchorDate: cs ? cs.schedAnchorDate : d.schedAnchorDate,
        schedCycleWins: cw,
        cycleWinEditable: cKind === 'cycle' && cw.length > 0 && cw.length <= CYCLE_WIN_EDIT_MAX,
        timeChips: norm.times.map(function (t) { return { min: t, label: hhmm(t) }; }),
        timePick: prev && prev.timePick ? prev.timePick : '09:00',
        measure: cMeasure ? toMeasureView(cMeasure, i) : null,
        measureSummary: cMeasure ? engine.measureText(measureOfDraft(cMeasure)) : '',
        paused: !!c.paused,
        priority: cPriority,
        priorityChips: PRIORITY_VIEW.map(function (p) {
          return { key: p.key, label: p.label, on: p.key === cPriority };
        }),
        schedStrict: cs ? !!cs.schedStrict : !!d.schedStrict,
      };
    });
    const canStart = isIndependent ? !!timedChapterId : !isCheckin;
    const scheduleText = engine.scheduleText(normSched);
    const timeChips = normSched.times.map(function (t) {
      return { min: t, label: hhmm(t) };
    });
    this.setData({
      modes: modeView(d.mode),
      execModes: EXEC_VIEW.map(function (m) {
        return { key: m.key, label: m.label, on: m.key === d.executionMode };
      }),
      executionMode: d.executionMode,
      isIndependent: isIndependent,
      isCheckin: isCheckin,
      canStart: canStart,
      startChapterId: timedChapterId,
      mode: d.mode,
      paused: !!d.paused,
      measure: toMeasureView(d.measure, ''),
      measureSummary: engine.measureText(normMeasure),
      scheduleKinds: kindView(d.schedKind),
      weekDays: weekView(d.schedDays),
      monthDays: monthView(d.schedDays),
      chapters: chapters,
      schedKind: d.schedKind,
      schedDays: d.schedDays.slice(),
      schedStart: d.schedStart,
      schedEnd: d.schedEnd,
      schedDate: d.schedDate,
      schedCycleDays: d.schedCycleDays,
      schedAnchorDate: d.schedAnchorDate,
      schedCycleWins: d.schedKind === 'cycle' ? d.schedCycleWins.slice() : [],
      cycleWinEditable: d.schedKind === 'cycle'
        && d.schedCycleWins.length > 0 && d.schedCycleWins.length <= CYCLE_WIN_EDIT_MAX,
      schedTimes: d.schedTimes.slice(),
      schedStrict: !!d.schedStrict,
      timeChips: timeChips,
      timePick: this.data.timePick || '09:00',
      scheduleText: scheduleText,
      summary: isIndependent
        ? '共 ' + chapters.length + ' 章 · 共 ' + totalChapterTimes + ' 个时刻'
        : (isCheckin
          ? engine.measureText(normMeasure) + ' · ' + scheduleText
          : '共 ' + chapters.length + ' 章 · ' + totalTomatoes + ' 个番茄 · 预计' + engine.formatEstimate(totalMinutes)),
    });
  },

  changed: function () {
    this.persistDraft();
    this.syncView();
  },

  onToggleAdvanced: function () {
    this.setData({ showAdvanced: !this.data.showAdvanced });
  },

  onNameInput: function (event) {
    this.draft.name = String(event.detail.value || '').slice(0, LIMITS.nameMax);
    this.changed();
  },

  onMode: function (event) {
    const mode = event.currentTarget.dataset.key;
    if (engine.PLAN_MODES.indexOf(mode) < 0 || mode === this.draft.mode) return;
    this.draft.mode = mode;
    this.changed();
  },

  // 模式归章节：独立执行时每章各自选打卡或番茄，顺序执行跟随功法模式，章节不再单独选。
  onChapterMode: function (event) {
    if (this.draft.executionMode !== 'independent') return;
    const idx = Number(event.currentTarget.dataset.idx);
    const c = this.draft.chapters[idx];
    const mode = event.currentTarget.dataset.key;
    if (!c || engine.PLAN_MODES.indexOf(mode) < 0 || mode === c.mode) return;
    c.mode = mode;
    if (!c.measure) c.measure = measureToDraft(this.draft.measure);
    this.changed();
  },

  // 停用只是从推荐里撤下，记录、历史与去修行入口都不动。
  onTogglePaused: function () {
    this.draft.paused = !this.draft.paused;
    this.changed();
  },

  onChapterPaused: function (event) {
    const idx = Number(event.currentTarget.dataset.idx);
    const c = this.draft.chapters[idx];
    if (!c) return;
    c.paused = !c.paused;
    this.changed();
  },

  // 优先级归独立执行的章节：只改变推荐先后，不是任务约束，新增章节默认常规。
  onChapterPriority: function (event) {
    if (this.draft.executionMode !== 'independent') return;
    const idx = Number(event.currentTarget.dataset.idx);
    const c = this.draft.chapters[idx];
    const key = event.currentTarget.dataset.key;
    if (!c || engine.PRIORITY_LEVELS.indexOf(key) < 0 || c.priority === key) return;
    c.priority = key;
    this.changed();
  },

  // 计量规则：顺序执行时整门功法一套，独立执行时每章各一套。
  // idx 为空串表示功法层，数字表示对应章节；切换记录方式或计量方式时按允许范围重归。
  measureAt: function (idx) {
    if (idx === undefined || idx === null || idx === '') return this.draft.measure;
    const c = this.draft.chapters[Number(idx)];
    if (!c) return null;
    if (!c.measure) c.measure = measureToDraft(this.draft.measure);
    return c.measure;
  },

  applyMeasure: function (idx, patch) {
    const cur = this.measureAt(idx);
    if (!cur) return;
    const next = measureToDraft(Object.assign({}, cur, patch));
    if (idx === undefined || idx === null || idx === '') this.draft.measure = next;
    else this.draft.chapters[Number(idx)].measure = next;
    this.changed();
  },

  onMeasureType: function (event) {
    const ds = event.currentTarget.dataset || {};
    const key = ds.key;
    if (engine.MEASURE_TYPES.indexOf(key) < 0) return;
    const cur = this.measureAt(ds.idx);
    if (!cur) return;
    if (cur.type === key) return;
    const units = engine.MEASURE_UNITS[key] || [];
    const allowed = engine.measureRecordModes(key);
    const recordMode = allowed.indexOf(cur.recordMode) >= 0 ? cur.recordMode : allowed[0];
    const target = (key === 'none' || recordMode === 'log') ? 1 : cur.target;
    this.applyMeasure(ds.idx, { type: key, unit: units[0], recordMode: recordMode, target: target });
  },

  onMeasureUnit: function (event) {
    const ds = event.currentTarget.dataset || {};
    const cur = this.measureAt(ds.idx);
    if (!cur) return;
    const units = engine.MEASURE_UNITS[cur.type] || [];
    if (units.indexOf(ds.unit) < 0) return;
    this.applyMeasure(ds.idx, { unit: ds.unit });
  },

  onMeasureRecordMode: function (event) {
    const ds = event.currentTarget.dataset || {};
    const cur = this.measureAt(ds.idx);
    if (!cur) return;
    const key = ds.key;
    if (engine.MEASURE_RECORD_MODES.indexOf(key) < 0) return;
    if (engine.measureRecordModes(cur.type).indexOf(key) < 0) return;
    if (cur.recordMode === key) return;
    const target = key === 'log' ? 1 : cur.target;
    this.applyMeasure(ds.idx, { recordMode: key, target: target });
  },

  onMeasureTargetInput: function (event) {
    const ds = event.currentTarget.dataset || {};
    const cur = this.measureAt(ds.idx);
    if (!cur) return;
    // 不立即归一：允许输入中的空串或小数点留在草稿里，保存时再由引擎归一。
    const raw = String(event.detail.value || '').replace(/[^\d.]/g, '').slice(0, 9);
    cur.target = raw;
    this.changed();
  },

  // 番茄时长与轮间休息归章节：每章可以各自配，互不影响。
  onFocusDec: function (event) {
    const c = this.draft.chapters[Number(event.currentTarget.dataset.idx)];
    if (!c) return;
    c.focusMin = snapFocus(c.focusMin - LIMITS.focusStep);
    this.changed();
  },

  onFocusInc: function (event) {
    const c = this.draft.chapters[Number(event.currentTarget.dataset.idx)];
    if (!c) return;
    c.focusMin = snapFocus(c.focusMin + LIMITS.focusStep);
    this.changed();
  },

  onBreakDec: function (event) {
    const c = this.draft.chapters[Number(event.currentTarget.dataset.idx)];
    if (!c) return;
    c.breakMin = clampInt(c.breakMin - LIMITS.breakStep, LIMITS.breakMin, LIMITS.breakMax, LIMITS.breakDefault);
    this.changed();
  },

  onBreakInc: function (event) {
    const c = this.draft.chapters[Number(event.currentTarget.dataset.idx)];
    if (!c) return;
    c.breakMin = clampInt(c.breakMin + LIMITS.breakStep, LIMITS.breakMin, LIMITS.breakMax, LIMITS.breakDefault);
    this.changed();
  },

  onChapterTitleInput: function (event) {
    const idx = Number(event.currentTarget.dataset.idx);
    const c = this.draft.chapters[idx];
    if (!c) return;
    c.title = String(event.detail.value || '').slice(0, LIMITS.chapterTitleMax);
    this.changed();
  },

  onTomatoDec: function (event) {
    const idx = Number(event.currentTarget.dataset.idx);
    const c = this.draft.chapters[idx];
    if (!c) return;
    if (c.tomatoes <= LIMITS.tomatoesMin) {
      wx.showToast({ title: copy.UI.plan.tooFewTomatoes, icon: 'none' });
      return;
    }
    c.tomatoes -= 1;
    this.changed();
  },

  onTomatoInc: function (event) {
    const idx = Number(event.currentTarget.dataset.idx);
    const c = this.draft.chapters[idx];
    if (!c) return;
    if (c.tomatoes >= LIMITS.tomatoesMax) {
      wx.showToast({ title: copy.UI.plan.tooManyTomatoes, icon: 'none' });
      return;
    }
    c.tomatoes += 1;
    this.changed();
  },

  onAddChapter: function () {
    if (this.draft.chapters.length >= LIMITS.chaptersMax) {
      wx.showToast({ title: copy.UI.plan.tooManyChapters, icon: 'none' });
      return;
    }
    this.nextChapterNo += 1;
    const prev = this.draft.chapters[this.draft.chapters.length - 1];
    this.draft.chapters.push({
      id: 'ch_new_' + Date.now().toString(36) + this.nextChapterNo,
      title: '第 ' + (this.draft.chapters.length + 1) + ' 章',
      tomatoes: 1,
      focusMin: prev ? snapFocus(prev.focusMin) : LIMITS.focusDefault,
      breakMin: prev ? clampInt(prev.breakMin, LIMITS.breakMin, LIMITS.breakMax, LIMITS.breakDefault)
        : LIMITS.breakDefault,
      mode: this.draft.executionMode === 'independent' ? this.draft.mode : null,
      sched: this.draft.executionMode === 'independent'
        ? scheduleToDraft(scheduleOfDraft(this.draft)) : null,
      measure: this.draft.executionMode === 'independent'
        ? measureToDraft(this.draft.measure) : null,
      paused: false,
      priority: 'normal',
    });
    this.changed();
  },

  onRemoveChapter: function (event) {
    const idx = Number(event.currentTarget.dataset.idx);
    if (this.draft.chapters.length <= LIMITS.chaptersMin) return;
    this.draft.chapters.splice(idx, 1);
    this.changed();
  },

  onMoveChapter: function (event) {
    const idx = Number(event.currentTarget.dataset.idx);
    const dir = Number(event.currentTarget.dataset.dir);
    const list = this.draft.chapters;
    const to = idx + dir;
    if (to < 0 || to >= list.length) return;
    const tmp = list[idx];
    list[idx] = list[to];
    list[to] = tmp;
    this.changed();
  },

  onScheduleKind: function (event) {
    const kind = event.currentTarget.dataset.key;
    if (engine.SCHEDULE_KINDS.indexOf(kind) < 0) return;
    this.draft.schedKind = kind;
    // 换频率类型时清掉上一类的多选，免得周几与几号混在同一份里。
    if (kind !== 'weekly' && kind !== 'monthly') this.draft.schedDays = [];
    else if (kind === 'weekly') this.draft.schedDays = this.draft.schedDays.filter(function (d) { return d <= 7; });
    else this.draft.schedDays = this.draft.schedDays.filter(function (d) { return d >= 1 && d <= 31; });
    if (kind === 'cycle' && !this.draft.schedAnchorDate) this.draft.schedAnchorDate = todayStr();
    // 切到指定周期时补一套逐日时段：第 1 天沿用当前起止时段，其余天休息，可再逐日改。
    if (kind === 'cycle') {
      this.draft.schedCycleWins = resizeCycleWins(this.draft.schedCycleWins,
        clampInt(this.draft.schedCycleDays, LIMITS.cycleMin, LIMITS.cycleMax, LIMITS.cycleDefault),
        this.draft.schedStart, this.draft.schedEnd);
    }
    this.changed();
  },

  onSchedStrict: function () {
    this.draft.schedStrict = !this.draft.schedStrict;
    this.changed();
  },

  onSchedDay: function (event) {
    const day = Number(event.currentTarget.dataset.day);
    const list = this.draft.schedDays;
    const idx = list.indexOf(day);
    if (idx >= 0) list.splice(idx, 1);
    else { list.push(day); list.sort(function (a, b) { return a - b; }); }
    this.changed();
  },

  onSchedStart: function (event) {
    this.draft.schedStart = String(event.detail.value || '00:00');
    this.changed();
  },

  onSchedEnd: function (event) {
    this.draft.schedEnd = String(event.detail.value || '24:00');
    this.changed();
  },

  onSchedDate: function (event) {
    this.draft.schedDate = String(event.detail.value || '');
    this.changed();
  },

  onSchedCycleDays: function (event) {
    this.draft.schedCycleDays = String(event.detail.value || '');
    // 天数变了逐日行跟着增删：新增的天按休息补，不悄悄变成全天可做。
    this.draft.schedCycleWins = resizeCycleWins(this.draft.schedCycleWins,
      clampInt(this.draft.schedCycleDays, LIMITS.cycleMin, LIMITS.cycleMax, LIMITS.cycleDefault),
      this.draft.schedStart, this.draft.schedEnd);
    this.changed();
  },

  onCycleWinRest: function (event) {
    const wi = Number(event.currentTarget.dataset.wi);
    const w = this.draft.schedCycleWins && this.draft.schedCycleWins[wi];
    if (!w) return;
    w.rest = !w.rest;
    // 休息行不显示时刻选择，占位是 00:00–00:00；转为活跃时按统一时段播种，免得出现 1 分钟窗口。
    if (!w.rest && w.start === '00:00' && w.end === '00:00') {
      w.start = this.draft.schedStart;
      w.end = this.draft.schedEnd;
    }
    this.changed();
  },

  onCycleWinStart: function (event) {
    const wi = Number(event.currentTarget.dataset.wi);
    const w = this.draft.schedCycleWins && this.draft.schedCycleWins[wi];
    if (!w || w.rest) return;
    w.start = String(event.detail.value || '00:00');
    this.changed();
  },

  onCycleWinEnd: function (event) {
    const wi = Number(event.currentTarget.dataset.wi);
    const w = this.draft.schedCycleWins && this.draft.schedCycleWins[wi];
    if (!w || w.rest) return;
    w.end = String(event.detail.value || '24:00');
    this.changed();
  },

  onSchedAnchorDate: function (event) {
    this.draft.schedAnchorDate = String(event.detail.value || '');
    this.changed();
  },

  // 选一个时刻即加进当天时刻表，按先后排好，重复时刻不重复加。
  onAddTime: function (event) {
    const min = toMin(event.detail.value, -1);
    if (min < 0) return;
    const list = scheduleOfDraft(this.draft).times.slice();
    if (list.indexOf(min) >= 0) {
      wx.showToast({ title: copy.UI.plan.timeDup, icon: 'none' });
      return;
    }
    if (list.length >= LIMITS.timesMax) {
      wx.showToast({ title: copy.UI.plan.timeMax, icon: 'none' });
      return;
    }
    list.push(min);
    list.sort(function (a, b) { return a - b; });
    this.draft.schedTimes = list.map(hhmm);
    this.setData({ timePick: hhmm(min) });
    this.changed();
  },

  onRemoveTime: function (event) {
    const min = Number(event.currentTarget.dataset.min);
    this.draft.schedTimes = this.draft.schedTimes.filter(function (t) { return timeToMin(t) !== min; });
    this.changed();
  },

  // 按次数把窗口均分成时刻点；窗口覆盖全天时按 08:00–22:00 排，免得排到半夜。
  // 已经排过时刻点时按当前时刻个数重排；按次数打卡时用目标次数当个数。
  onEvenTimes: function () {
    const s = scheduleOfDraft(this.draft);
    const fullDay = s.startMin === 0 && s.endMin === 1440;
    const a = fullDay ? 480 : s.startMin;
    const b = fullDay ? 1320 : s.endMin;
    const m = measureOfDraft(this.measureAt(''));
    const count = s.times.length || (m.recordMode === 'count' ? m.target : 1);
    this.draft.schedTimes = engine.evenTimes(count, a, b).map(hhmm);
    this.changed();
  },

  // 执行方式归功法：独立执行时每章各自成为一条可推荐的事项，并沿用功法当前频率与
  // 计量规则作为起点；切回顺序执行时清空全部章节配置，由功法统一排程与计量，
  // 历史记录不动，仍按章节号归集。
  ensureChapterSched: function (idx) {
    const c = this.draft.chapters[idx];
    if (!c || this.draft.executionMode !== 'independent') return null;
    if (!c.sched) c.sched = scheduleToDraft(scheduleOfDraft(this.draft));
    return c.sched;
  },

  onExecutionMode: function (event) {
    const execMode = event.currentTarget.dataset.key;
    if (engine.EXECUTION_MODES.indexOf(execMode) < 0 || execMode === this.draft.executionMode) return;
    this.draft.executionMode = execMode;
    if (execMode === 'independent') {
      for (let i = 0; i < this.draft.chapters.length; i += 1) {
        if (engine.PLAN_MODES.indexOf(this.draft.chapters[i].mode) < 0) {
          this.draft.chapters[i].mode = this.draft.mode;
        }
        if (!this.draft.chapters[i].sched) {
          this.draft.chapters[i].sched = scheduleToDraft(scheduleOfDraft(this.draft));
        }
        if (!this.draft.chapters[i].measure) {
          this.draft.chapters[i].measure = measureToDraft(this.draft.measure);
        }
      }
    } else {
      for (let i = 0; i < this.draft.chapters.length; i += 1) {
        this.draft.chapters[i].mode = null;
        this.draft.chapters[i].sched = null;
        this.draft.chapters[i].measure = null;
        this.draft.chapters[i].paused = false;
        this.draft.chapters[i].priority = 'normal';
      }
    }
    this.changed();
  },

  onChapterSchedKind: function (event) {
    const idx = Number(event.currentTarget.dataset.idx);
    const s = this.ensureChapterSched(idx);
    if (!s) return;
    const kind = event.currentTarget.dataset.key;
    if (engine.SCHEDULE_KINDS.indexOf(kind) < 0) return;
    s.schedKind = kind;
    if (kind !== 'weekly' && kind !== 'monthly') s.schedDays = [];
    else if (kind === 'weekly') s.schedDays = s.schedDays.filter(function (d) { return d <= 7; });
    else s.schedDays = s.schedDays.filter(function (d) { return d >= 1 && d <= 31; });
    if (kind === 'cycle' && !s.schedAnchorDate) s.schedAnchorDate = todayStr();
    if (kind === 'cycle') {
      s.schedCycleWins = resizeCycleWins(s.schedCycleWins,
        clampInt(s.schedCycleDays, LIMITS.cycleMin, LIMITS.cycleMax, LIMITS.cycleDefault),
        s.schedStart, s.schedEnd);
    }
    this.changed();
  },

  onChapterSchedStrict: function (event) {
    const s = this.ensureChapterSched(Number(event.currentTarget.dataset.idx));
    if (!s) return;
    s.schedStrict = !s.schedStrict;
    this.changed();
  },

  onChapterSchedDay: function (event) {
    const idx = Number(event.currentTarget.dataset.idx);
    const s = this.ensureChapterSched(idx);
    if (!s) return;
    const day = Number(event.currentTarget.dataset.day);
    const pos = s.schedDays.indexOf(day);
    if (pos >= 0) s.schedDays.splice(pos, 1);
    else { s.schedDays.push(day); s.schedDays.sort(function (a, b) { return a - b; }); }
    this.changed();
  },

  onChapterSchedStart: function (event) {
    const s = this.ensureChapterSched(Number(event.currentTarget.dataset.idx));
    if (s) { s.schedStart = String(event.detail.value || '00:00'); this.changed(); }
  },

  onChapterSchedEnd: function (event) {
    const s = this.ensureChapterSched(Number(event.currentTarget.dataset.idx));
    if (s) { s.schedEnd = String(event.detail.value || '24:00'); this.changed(); }
  },

  onChapterSchedDate: function (event) {
    const s = this.ensureChapterSched(Number(event.currentTarget.dataset.idx));
    if (s) { s.schedDate = String(event.detail.value || ''); this.changed(); }
  },

  onChapterSchedCycleDays: function (event) {
    const s = this.ensureChapterSched(Number(event.currentTarget.dataset.idx));
    if (!s) return;
    s.schedCycleDays = String(event.detail.value || '');
    s.schedCycleWins = resizeCycleWins(s.schedCycleWins,
      clampInt(s.schedCycleDays, LIMITS.cycleMin, LIMITS.cycleMax, LIMITS.cycleDefault),
      s.schedStart, s.schedEnd);
    this.changed();
  },

  // 章节自己的逐日时段：休息切换与起止选择，入口带章节序号与天序号两个 data。
  onChapterCycleWinRest: function (event) {
    const s = this.ensureChapterSched(Number(event.currentTarget.dataset.idx));
    const w = s && s.schedCycleWins && s.schedCycleWins[Number(event.currentTarget.dataset.wi)];
    if (!w) return;
    w.rest = !w.rest;
    // 与功法层一致：休息转活跃时按本章统一时段播种，避免 00:00–00:00 变成 1 分钟窗口。
    if (!w.rest && w.start === '00:00' && w.end === '00:00') {
      w.start = s.schedStart;
      w.end = s.schedEnd;
    }
    this.changed();
  },

  onChapterCycleWinStart: function (event) {
    const s = this.ensureChapterSched(Number(event.currentTarget.dataset.idx));
    const w = s && s.schedCycleWins && s.schedCycleWins[Number(event.currentTarget.dataset.wi)];
    if (!w || w.rest) return;
    w.start = String(event.detail.value || '00:00');
    this.changed();
  },

  onChapterCycleWinEnd: function (event) {
    const s = this.ensureChapterSched(Number(event.currentTarget.dataset.idx));
    const w = s && s.schedCycleWins && s.schedCycleWins[Number(event.currentTarget.dataset.wi)];
    if (!w || w.rest) return;
    w.end = String(event.detail.value || '24:00');
    this.changed();
  },

  onChapterSchedAnchorDate: function (event) {
    const s = this.ensureChapterSched(Number(event.currentTarget.dataset.idx));
    if (s) { s.schedAnchorDate = String(event.detail.value || ''); this.changed(); }
  },

  onChapterAddTime: function (event) {
    const idx = Number(event.currentTarget.dataset.idx);
    const s = this.ensureChapterSched(idx);
    if (!s) return;
    const min = toMin(event.detail.value, -1);
    if (min < 0) return;
    const list = scheduleOfDraft(s).times.slice();
    if (list.indexOf(min) >= 0) {
      wx.showToast({ title: copy.UI.plan.timeDup, icon: 'none' });
      return;
    }
    if (list.length >= LIMITS.timesMax) {
      wx.showToast({ title: copy.UI.plan.timeMax, icon: 'none' });
      return;
    }
    list.push(min);
    list.sort(function (a, b) { return a - b; });
    s.schedTimes = list.map(hhmm);
    const view = this.data.chapters.slice();
    if (view[idx]) { view[idx].timePick = hhmm(min); this.setData({ chapters: view }); }
    this.changed();
  },

  onChapterRemoveTime: function (event) {
    const s = this.ensureChapterSched(Number(event.currentTarget.dataset.idx));
    if (!s) return;
    const min = Number(event.currentTarget.dataset.min);
    s.schedTimes = s.schedTimes.filter(function (t) { return timeToMin(t) !== min; });
    this.changed();
  },

  onChapterEvenTimes: function (event) {
    const idx = Number(event.currentTarget.dataset.idx);
    const s = this.ensureChapterSched(idx);
    if (!s) return;
    const ns = scheduleOfDraft(s);
    const fullDay = ns.startMin === 0 && ns.endMin === 1440;
    const a = fullDay ? 480 : ns.startMin;
    const b = fullDay ? 1320 : ns.endMin;
    const m = measureOfDraft(this.measureAt(idx));
    const count = ns.times.length || (m.recordMode === 'count' ? m.target : 1);
    s.schedTimes = engine.evenTimes(count, a, b).map(hhmm);
    this.changed();
  },

  onSaveOnly: function () {
    this.doSave(false);
  },

  onSaveAndStart: function () {
    this.doSave(true);
  },

  doSave: function (andStart, fromUnload) {
    const measure = measureOfDraft(this.draft.measure);
    const independent = this.draft.executionMode === 'independent';
    // 独立执行时模式归各章，功法层的 mode 只留首章模式作缺省与校验入口。
    const firstMode = independent && this.draft.chapters[0]
      ? (engine.PLAN_MODES.indexOf(this.draft.chapters[0].mode) >= 0
        ? this.draft.chapters[0].mode : this.draft.mode)
      : this.draft.mode;
    const raw = {
      id: this.planId,
      name: String(this.draft.name || '').trim(),
      mode: firstMode,
      measure: measure,
      target: measure.target,
      executionMode: this.draft.executionMode,
      paused: !!this.draft.paused,
      chapters: this.draft.chapters.map(function (c, i) {
        return {
          id: c.id,
          title: String(c.title || '').trim() || ('第 ' + (i + 1) + ' 章'),
          tomatoes: c.tomatoes,
          focusMin: snapFocus(c.focusMin),
          breakMin: clampInt(c.breakMin, LIMITS.breakMin, LIMITS.breakMax, LIMITS.breakDefault),
          mode: independent
            ? (engine.PLAN_MODES.indexOf(c.mode) >= 0 ? c.mode : firstMode) : null,
          schedule: independent && c.sched
            ? scheduleOfDraft(c.sched) : null,
          measure: independent && c.measure
            ? measureOfDraft(c.measure) : null,
          paused: independent ? !!c.paused : false,
          priority: independent && engine.PRIORITY_LEVELS.indexOf(c.priority) >= 0
            ? c.priority : 'normal',
        };
      }),
      schedule: scheduleOfDraft(this.draft),
    };
    const check = engine.validatePlan(raw);
    if (!check.ok) {
      wx.showToast({ title: check.msg, icon: 'none', duration: 1800 });
      return;
    }
    const res = store.commit(function (s) { return engine.savePlan(s, raw, Date.now()); });
    if (!res || !res.ok) {
      wx.showToast({ title: (res && res.msg) || check.msg, icon: 'none', duration: 1800 });
      return;
    }
    this.saved = true;
    clearDraft();
    const startId = this.data.startChapterId || '';
    if (!this.editing && andStart && this.data.canStart) {
      let url = '/pages/focus/focus?id=' + encodeURIComponent(res.plan.id);
      if (independent && startId) url += '&chapterId=' + encodeURIComponent(startId);
      wx.redirectTo({ url: url });
      return;
    }
    if (this.editing) wx.showToast({ title: copy.UI.plan.saved, icon: 'none', duration: 800 });
    // 离开页面触发的自动保存不再导航：此时页面正在卸载，再返回会多弹一层栈。
    if (!fromUnload) goBack();
  },

  onGoHelp: function () {
    wx.navigateTo({ url: nav.helpUrl('plan') });
  },

  onDelete: function () {
    if (!this.editing || !this.planId) return;
    const self = this;
    wx.showModal({
      title: copy.UI.plan.deleteTitle,
      content: copy.UI.plan.deleteBody,
      confirmText: copy.UI.plan.deleteConfirm,
      cancelText: copy.UI.plan.deleteCancel,
      success: function (res) {
        if (!res.confirm) return;
        const r = store.commit(function (s) { return engine.removePlan(s, self.planId); });
        if (!r || !r.ok) {
          wx.showToast({ title: (r && r.msg) || copy.UI.plan.removed, icon: 'none' });
          return;
        }
        const rt = runtimeStore.read();
        if (rt && rt.planId === self.planId) runtimeStore.clear();
        self.saved = true;
        clearDraft();
        wx.showToast({ title: copy.UI.plan.removed, icon: 'none', duration: 800 });
        goBack();
      },
    });
  },
});
