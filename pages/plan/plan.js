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
const MODES_VIEW = [
  { key: 'pomodoro', label: copy.UI.plan.modePomodoro },
  { key: 'checkin', label: copy.UI.plan.modeCheckin },
];
const SCHEDULE_KINDS_VIEW = [
  { key: 'any', label: copy.UI.plan.schedAny },
  { key: 'daily', label: copy.UI.plan.schedDaily },
  { key: 'weekly', label: copy.UI.plan.schedWeekly },
  { key: 'monthly', label: copy.UI.plan.schedMonthly },
  { key: 'once', label: copy.UI.plan.schedOnce },
];
const EXEC_VIEW = [
  { key: 'independent', label: copy.UI.plan.execIndependent },
  { key: 'sequential', label: copy.UI.plan.execSequential },
];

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

function scheduleOfDraft(d) {
  return engine.normalizeSchedule({
    kind: d.schedKind,
    days: d.schedDays,
    startMin: toMin(d.schedStart, 0),
    endMin: d.schedEnd === '24:00' ? 1440 : toMin(d.schedEnd, 1440),
    date: d.schedDate,
    times: (d.schedTimes || []).map(timeToMin).filter(function (t) { return t >= 0; }),
  });
}

function scheduleToDraft(schedule) {
  const s = engine.normalizeSchedule(schedule);
  return {
    schedKind: s.kind,
    schedDays: s.days.slice(),
    schedStart: hhmm(s.startMin),
    schedEnd: s.endMin >= 1440 ? '24:00' : hhmm(s.endMin),
    schedDate: s.date,
    schedTimes: s.times.map(hhmm),
  };
}

function sanitizeChapterSched(raw) {
  return scheduleToDraft(engine.normalizeSchedule({
    kind: raw.schedKind,
    days: raw.schedDays,
    startMin: toMin(raw.schedStart, 0),
    endMin: raw.schedEnd === '24:00' ? 1440 : toMin(raw.schedEnd, 1440),
    date: raw.schedDate,
    times: (Array.isArray(raw.schedTimes) ? raw.schedTimes : []).map(timeToMin),
  }));
}

function defaultDraft() {
  return {
    editingId: '',
    name: '',
    mode: 'pomodoro',
    target: LIMITS.targetDefault,
    focusMin: LIMITS.focusDefault,
    breakMin: LIMITS.breakDefault,
    executionMode: 'sequential',
    chapters: [{ id: 'ch_new_1', title: '第 1 章', tomatoes: 1, sched: null }],
    schedKind: 'any',
    schedDays: [],
    schedStart: '00:00',
    schedEnd: '24:00',
    schedDate: '',
    schedTimes: [],
  };
}

function sanitizeDraft(raw, editingId) {
  const base = defaultDraft();
  const src = raw || {};
  const own = engine.EXECUTION_MODES.indexOf(src.executionMode) >= 0
    ? src.executionMode === 'independent' : false;
  const chapters = [];
  const list = Array.isArray(src.chapters) ? src.chapters : [];
  for (let i = 0; i < list.length && chapters.length < LIMITS.chaptersMax; i += 1) {
    const c = list[i] && typeof list[i] === 'object' ? list[i] : {};
    chapters.push({
      id: typeof c.id === 'string' && c.id ? c.id.slice(0, 32) : 'ch_new_' + (i + 1),
      title: String(c.title === undefined || c.title === null ? '' : c.title).slice(0, LIMITS.chapterTitleMax),
      tomatoes: clampInt(c.tomatoes, LIMITS.tomatoesMin, LIMITS.tomatoesMax, 1),
      sched: own && c.sched && typeof c.sched === 'object' ? sanitizeChapterSched(c.sched) : null,
    });
  }
  if (!chapters.length) {
    chapters.push({ id: 'ch_new_1', title: '第 1 章', tomatoes: 1, sched: null });
  }
  const sched = scheduleToDraft(engine.normalizeSchedule({
    kind: src.schedKind,
    days: src.schedDays,
    startMin: toMin(src.schedStart, 0),
    endMin: src.schedEnd === '24:00' ? 1440 : toMin(src.schedEnd, 1440),
    date: src.schedDate,
    times: (Array.isArray(src.schedTimes) ? src.schedTimes : []).map(timeToMin),
  }));
  return {
    editingId: editingId || '',
    name: String(src.name === undefined || src.name === null ? '' : src.name).slice(0, LIMITS.nameMax),
    mode: engine.PLAN_MODES.indexOf(src.mode) >= 0 ? src.mode : base.mode,
    target: clampInt(src.target, LIMITS.targetMin, LIMITS.targetMax, base.target),
    focusMin: snapFocus(src.focusMin !== undefined ? src.focusMin : base.focusMin),
    breakMin: clampInt(src.breakMin, LIMITS.breakMin, LIMITS.breakMax, LIMITS.breakDefault),
    executionMode: own ? 'independent' : 'sequential',
    chapters: chapters,
    schedKind: sched.schedKind,
    schedDays: sched.schedDays,
    schedStart: sched.schedStart,
    schedEnd: sched.schedEnd,
    schedDate: sched.schedDate,
    schedTimes: sched.schedTimes,
  };
}

function planToDraft(plan) {
  const own = engine.executionModeOf(plan) === 'independent';
  const chapters = plan.chapters.map(function (c) {
    return {
      id: c.id,
      title: c.title,
      tomatoes: c.tomatoes,
      sched: own && c.schedule ? scheduleToDraft(c.schedule) : null,
    };
  });
  const sched = scheduleToDraft(plan.schedule);
  return {
    editingId: plan.id,
    name: plan.name,
    mode: plan.mode,
    target: plan.target,
    focusMin: plan.focusMin,
    breakMin: plan.breakMin,
    executionMode: own ? 'independent' : 'sequential',
    chapters: chapters,
    schedKind: sched.schedKind,
    schedDays: sched.schedDays,
    schedStart: sched.schedStart,
    schedEnd: sched.schedEnd,
    schedDate: sched.schedDate,
    schedTimes: sched.schedTimes,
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
    name: '',
    mode: 'pomodoro',
    isCheckin: false,
    modes: [],
    executionMode: 'sequential',
    isIndependent: false,
    execModes: [],
    target: LIMITS.targetDefault,
    focusMin: LIMITS.focusDefault,
    breakMin: LIMITS.breakDefault,
    chapters: [],
    summary: '',
    modeLine: '',
    scheduleKinds: [],
    weekDays: [],
    monthDays: [],
    schedKind: 'any',
    schedDays: [],
    schedStart: '00:00',
    schedEnd: '24:00',
    schedDate: '',
    schedTimes: [],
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
    this.setData({
      editing: this.editing,
      planId: this.planId,
      name: this.draft.name,
      mode: this.draft.mode,
      target: this.draft.target,
      focusMin: this.draft.focusMin,
      breakMin: this.draft.breakMin,
      executionMode: this.draft.executionMode,
      isIndependent: this.draft.executionMode === 'independent',
      schedKind: this.draft.schedKind,
      schedDays: this.draft.schedDays,
      schedStart: this.draft.schedStart,
      schedEnd: this.draft.schedEnd,
      schedDate: this.draft.schedDate,
      schedTimes: this.draft.schedTimes,
    });
    this.syncView();
  },

  onShow: function () {
    pageTheme.syncPage(this);
  },

  onUnload: function () {
    if (this.draft && !this.saved) this.persistDraft();
  },

  persistDraft: function () {
    if (!this.draft) return;
    writeDraft({
      editingId: this.editing ? this.planId : '',
      name: this.draft.name,
      mode: this.draft.mode,
      target: this.draft.target,
      focusMin: this.draft.focusMin,
      breakMin: this.draft.breakMin,
      executionMode: this.draft.executionMode,
      chapters: this.draft.chapters,
      schedKind: this.draft.schedKind,
      schedDays: this.draft.schedDays,
      schedStart: this.draft.schedStart,
      schedEnd: this.draft.schedEnd,
      schedDate: this.draft.schedDate,
      schedTimes: this.draft.schedTimes,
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
    const isIndependent = d.executionMode === 'independent';
    let totalTomatoes = 0;
    let totalChapterTimes = 0;
    const chapters = d.chapters.map(function (c, i) {
      totalTomatoes += c.tomatoes;
      const cs = isIndependent && c.sched ? sanitizeChapterSched(c.sched) : null;
      const norm = cs ? scheduleOfDraft(cs) : normSched;
      totalChapterTimes += norm.times.length;
      const prev = self.data.chapters && self.data.chapters[i];
      return {
        id: c.id,
        title: c.title,
        tomatoes: c.tomatoes,
        estText: engine.formatEstimate(c.tomatoes * d.focusMin),
        schedText: engine.scheduleText(norm),
        schedKind: cs ? cs.schedKind : d.schedKind,
        schedKinds: kindView(cs ? cs.schedKind : d.schedKind),
        weekDays: weekView(cs ? cs.schedDays : d.schedDays),
        monthDays: monthView(cs ? cs.schedDays : d.schedDays),
        schedStart: cs ? cs.schedStart : d.schedStart,
        schedEnd: cs ? cs.schedEnd : d.schedEnd,
        schedDate: cs ? cs.schedDate : d.schedDate,
        timeChips: norm.times.map(function (t) { return { min: t, label: hhmm(t) }; }),
        timePick: prev && prev.timePick ? prev.timePick : '09:00',
      };
    });
    const totalMinutes = engine.estimateMinutes(totalTomatoes, d.focusMin, d.breakMin, true);
    const isCheckin = d.mode === 'checkin';
    const scheduleText = engine.scheduleText(normSched);
    const timeChips = normSched.times.map(function (t) {
      return { min: t, label: hhmm(t) };
    });
    this.setData({
      modes: MODES_VIEW.map(function (m) {
        return { key: m.key, label: m.label, on: m.key === d.mode };
      }),
      execModes: EXEC_VIEW.map(function (m) {
        return { key: m.key, label: m.label, on: m.key === d.executionMode };
      }),
      executionMode: d.executionMode,
      isIndependent: isIndependent,
      isCheckin: isCheckin,
      mode: d.mode,
      target: d.target,
      scheduleKinds: kindView(d.schedKind),
      weekDays: weekView(d.schedDays),
      monthDays: monthView(d.schedDays),
      chapters: chapters,
      focusMin: d.focusMin,
      breakMin: d.breakMin,
      modeLine: d.focusMin + ' 分钟专注 + '
        + (d.breakMin === 0 ? copy.UI.plan.noBreak : d.breakMin + ' 分钟休息'),
      schedKind: d.schedKind,
      schedDays: d.schedDays.slice(),
      schedStart: d.schedStart,
      schedEnd: d.schedEnd,
      schedDate: d.schedDate,
      schedTimes: d.schedTimes.slice(),
      timeChips: timeChips,
      timePick: this.data.timePick || '09:00',
      scheduleText: scheduleText,
      summary: isCheckin
        ? (isIndependent
          ? '共 ' + chapters.length + ' 章 · 共 ' + totalChapterTimes + ' 个时刻'
          : '每天 ' + (normSched.times.length || d.target) + ' 次 · ' + scheduleText)
        : '共 ' + chapters.length + ' 章 · ' + totalTomatoes + ' 个番茄 · 预计' + engine.formatEstimate(totalMinutes),
    });
  },

  changed: function () {
    this.persistDraft();
    this.syncView();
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

  onTargetDec: function () {
    if (this.draft.target <= LIMITS.targetMin) {
      wx.showToast({ title: copy.UI.plan.tooFewTargets, icon: 'none' });
      return;
    }
    this.draft.target -= LIMITS.targetStep;
    this.changed();
  },

  onTargetInc: function () {
    if (this.draft.target >= LIMITS.targetMax) {
      wx.showToast({ title: copy.UI.plan.tooManyTargets, icon: 'none' });
      return;
    }
    this.draft.target += LIMITS.targetStep;
    this.changed();
  },

  onFocusDec: function () {
    this.draft.focusMin = clampInt(
      this.draft.focusMin - LIMITS.focusStep, LIMITS.focusMin, LIMITS.focusMax, LIMITS.focusDefault);
    this.changed();
  },

  onFocusInc: function () {
    this.draft.focusMin = clampInt(
      this.draft.focusMin + LIMITS.focusStep, LIMITS.focusMin, LIMITS.focusMax, LIMITS.focusDefault);
    this.changed();
  },

  onBreakDec: function () {
    this.draft.breakMin = clampInt(
      this.draft.breakMin - LIMITS.breakStep, LIMITS.breakMin, LIMITS.breakMax, LIMITS.breakDefault);
    this.changed();
  },

  onBreakInc: function () {
    this.draft.breakMin = clampInt(
      this.draft.breakMin + LIMITS.breakStep, LIMITS.breakMin, LIMITS.breakMax, LIMITS.breakDefault);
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
    this.draft.chapters.push({
      id: 'ch_new_' + Date.now().toString(36) + this.nextChapterNo,
      title: '第 ' + (this.draft.chapters.length + 1) + ' 章',
      tomatoes: 1,
      sched: this.draft.executionMode === 'independent'
        ? scheduleToDraft(scheduleOfDraft(this.draft)) : null,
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
    if (kind === 'any') this.draft.schedTimes = [];
    if (kind !== 'weekly' && kind !== 'monthly') this.draft.schedDays = [];
    else if (kind === 'weekly') this.draft.schedDays = this.draft.schedDays.filter(function (d) { return d <= 7; });
    else this.draft.schedDays = this.draft.schedDays.filter(function (d) { return d >= 1 && d <= 31; });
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

  // 按每天次数把窗口均分成时刻点；窗口覆盖全天时按 08:00–22:00 排，免得排到半夜。
  // 已经排过时刻点时按当前时刻个数重排，不必回到「每天次数」步进器。
  onEvenTimes: function () {
    const s = scheduleOfDraft(this.draft);
    const fullDay = s.startMin === 0 && s.endMin === 1440;
    const a = fullDay ? 480 : s.startMin;
    const b = fullDay ? 1320 : s.endMin;
    const count = s.times.length || this.draft.target;
    this.draft.schedTimes = engine.evenTimes(count, a, b).map(hhmm);
    this.changed();
  },

  // 执行方式归功法：独立执行时每章各自成为一条可推荐的事项，并沿用功法当前频率作为起点；
  // 切回顺序执行时清空全部章节频率，由功法频率统一排程，历史记录不动，仍按章节号归集。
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
        if (!this.draft.chapters[i].sched) {
          this.draft.chapters[i].sched = scheduleToDraft(scheduleOfDraft(this.draft));
        }
      }
    } else {
      for (let i = 0; i < this.draft.chapters.length; i += 1) {
        this.draft.chapters[i].sched = null;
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
    if (kind === 'any') s.schedTimes = [];
    if (kind !== 'weekly' && kind !== 'monthly') s.schedDays = [];
    else if (kind === 'weekly') s.schedDays = s.schedDays.filter(function (d) { return d <= 7; });
    else s.schedDays = s.schedDays.filter(function (d) { return d >= 1 && d <= 31; });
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
    const s = this.ensureChapterSched(Number(event.currentTarget.dataset.idx));
    if (!s) return;
    const ns = scheduleOfDraft(s);
    const fullDay = ns.startMin === 0 && ns.endMin === 1440;
    const a = fullDay ? 480 : ns.startMin;
    const b = fullDay ? 1320 : ns.endMin;
    const count = ns.times.length || this.draft.target;
    s.schedTimes = engine.evenTimes(count, a, b).map(hhmm);
    this.changed();
  },

  onSaveOnly: function () {
    this.doSave(false);
  },

  onSaveAndStart: function () {
    this.doSave(true);
  },

  doSave: function (andStart) {
    const self = this;
    const raw = {
      id: this.planId,
      name: String(this.draft.name || '').trim(),
      mode: this.draft.mode,
      target: this.draft.target,
      focusMin: this.draft.focusMin,
      breakMin: this.draft.breakMin,
      executionMode: this.draft.executionMode,
      chapters: this.draft.chapters.map(function (c, i) {
        return {
          id: c.id,
          title: String(c.title || '').trim() || ('第 ' + (i + 1) + ' 章'),
          tomatoes: c.tomatoes,
          schedule: self.draft.executionMode === 'independent' && c.sched
            ? scheduleOfDraft(c.sched) : null,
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
    if (!this.editing && andStart && res.plan.mode !== 'checkin') {
      wx.redirectTo({ url: '/pages/focus/focus?id=' + encodeURIComponent(res.plan.id) });
      return;
    }
    if (this.editing) wx.showToast({ title: copy.UI.plan.saved, icon: 'none', duration: 800 });
    goBack();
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
