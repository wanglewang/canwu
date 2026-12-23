'use strict';

// 新建 / 编辑功法页（番茄钟）：名称、时长、频率、章节与预计时长。
// 每次字段变化都把草稿写入 canwu_plan_draft_v1，退出重进自动恢复；保存成功或开始专注后清除。

const pageTheme = require('../../utils/theme.js');
const store = require('../../utils/store.js');
const engine = require('../../utils/game.js');
const runtimeStore = require('../../utils/focus-runtime.js');
const nav = require('../../data/navigation.js');
const copy = require('../../data/copy.js');

const DRAFT_KEY = 'canwu_plan_draft_v1';
const LIMITS = engine.FOCUS_LIMITS;
const SCHEDULE_KINDS_VIEW = [
  { key: 'any', label: copy.UI.plan.schedAny },
  { key: 'daily', label: copy.UI.plan.schedDaily },
  { key: 'weekly', label: copy.UI.plan.schedWeekly },
  { key: 'monthly', label: copy.UI.plan.schedMonthly },
  { key: 'once', label: copy.UI.plan.schedOnce },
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

function scheduleOfDraft(d) {
  return engine.normalizeSchedule({
    kind: d.schedKind,
    days: d.schedDays,
    startMin: toMin(d.schedStart, 0),
    endMin: d.schedEnd === '24:00' ? 1440 : toMin(d.schedEnd, 1440),
    date: d.schedDate,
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
  };
}

function defaultDraft() {
  return {
    editingId: '',
    name: '',
    focusMin: LIMITS.focusDefault,
    breakMin: LIMITS.breakDefault,
    chapters: [{ id: 'ch_new_1', title: '第 1 章', tomatoes: 1 }],
    schedKind: 'any',
    schedDays: [],
    schedStart: '00:00',
    schedEnd: '24:00',
    schedDate: '',
  };
}

function sanitizeDraft(raw, editingId) {
  const base = defaultDraft();
  const src = raw || {};
  const chapters = [];
  const list = Array.isArray(src.chapters) ? src.chapters : [];
  for (let i = 0; i < list.length && chapters.length < LIMITS.chaptersMax; i += 1) {
    const c = list[i] && typeof list[i] === 'object' ? list[i] : {};
    chapters.push({
      id: typeof c.id === 'string' && c.id ? c.id.slice(0, 32) : 'ch_new_' + (i + 1),
      title: String(c.title === undefined || c.title === null ? '' : c.title).slice(0, LIMITS.chapterTitleMax),
      tomatoes: clampInt(c.tomatoes, LIMITS.tomatoesMin, LIMITS.tomatoesMax, 1),
    });
  }
  if (!chapters.length) chapters.push({ id: 'ch_new_1', title: '第 1 章', tomatoes: 1 });
  const sched = scheduleToDraft(engine.normalizeSchedule({
    kind: src.schedKind,
    days: src.schedDays,
    startMin: toMin(src.schedStart, 0),
    endMin: src.schedEnd === '24:00' ? 1440 : toMin(src.schedEnd, 1440),
    date: src.schedDate,
  }));
  return {
    editingId: editingId || '',
    name: String(src.name === undefined || src.name === null ? '' : src.name).slice(0, LIMITS.nameMax),
    focusMin: snapFocus(src.focusMin !== undefined ? src.focusMin : base.focusMin),
    breakMin: clampInt(src.breakMin, LIMITS.breakMin, LIMITS.breakMax, LIMITS.breakDefault),
    chapters: chapters,
    schedKind: sched.schedKind,
    schedDays: sched.schedDays,
    schedStart: sched.schedStart,
    schedEnd: sched.schedEnd,
    schedDate: sched.schedDate,
  };
}

function planToDraft(plan) {
  const chapters = plan.chapters.map(function (c) {
    return { id: c.id, title: c.title, tomatoes: c.tomatoes };
  });
  const sched = scheduleToDraft(plan.schedule);
  return {
    editingId: plan.id,
    name: plan.name,
    focusMin: plan.focusMin,
    breakMin: plan.breakMin,
    chapters: chapters,
    schedKind: sched.schedKind,
    schedDays: sched.schedDays,
    schedStart: sched.schedStart,
    schedEnd: sched.schedEnd,
    schedDate: sched.schedDate,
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
      focusMin: this.draft.focusMin,
      breakMin: this.draft.breakMin,
      schedKind: this.draft.schedKind,
      schedDays: this.draft.schedDays,
      schedStart: this.draft.schedStart,
      schedEnd: this.draft.schedEnd,
      schedDate: this.draft.schedDate,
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
      focusMin: this.draft.focusMin,
      breakMin: this.draft.breakMin,
      chapters: this.draft.chapters,
      schedKind: this.draft.schedKind,
      schedDays: this.draft.schedDays,
      schedStart: this.draft.schedStart,
      schedEnd: this.draft.schedEnd,
      schedDate: this.draft.schedDate,
    });
  },

  syncView: function () {
    const d = this.draft;
    let totalTomatoes = 0;
    const chapters = d.chapters.map(function (c, i) {
      totalTomatoes += c.tomatoes;
      return {
        id: c.id,
        title: c.title,
        tomatoes: c.tomatoes,
        estText: engine.formatEstimate(c.tomatoes * d.focusMin),
      };
    });
    const totalMinutes = engine.estimateMinutes(totalTomatoes, d.focusMin, d.breakMin, true);
    const daySet = {};
    for (let i = 0; i < d.schedDays.length; i += 1) daySet[d.schedDays[i]] = true;
    this.setData({
      scheduleKinds: SCHEDULE_KINDS_VIEW.map(function (k) {
        return { key: k.key, label: k.label, on: k.key === d.schedKind };
      }),
      weekDays: copy.UI.plan.weekLabels.map(function (label, i) {
        return { key: i + 1, label: label, on: !!daySet[i + 1] };
      }),
      monthDays: Array.from({ length: 31 }, function (_, i) {
        return { day: i + 1, on: !!daySet[i + 1] };
      }),
      chapters: chapters,
      focusMin: d.focusMin,
      breakMin: d.breakMin,
      modeLine: d.focusMin + ' 分钟专注 + ' + d.breakMin + ' 分钟休息',
      schedKind: d.schedKind,
      schedDays: d.schedDays.slice(),
      schedStart: d.schedStart,
      schedEnd: d.schedEnd,
      schedDate: d.schedDate,
      scheduleText: engine.scheduleText(scheduleOfDraft(d)),
      summary: '共 ' + chapters.length + ' 章 · ' + totalTomatoes + ' 个番茄 · 预计' + engine.formatEstimate(totalMinutes),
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

  onFocusDec: function () {
    this.draft.focusMin = Math.max(LIMITS.focusMin, this.draft.focusMin - LIMITS.focusStep);
    this.changed();
  },

  onFocusInc: function () {
    this.draft.focusMin = Math.min(LIMITS.focusMax, this.draft.focusMin + LIMITS.focusStep);
    this.changed();
  },

  onBreakDec: function () {
    this.draft.breakMin = Math.max(LIMITS.breakMin, this.draft.breakMin - LIMITS.breakStep);
    this.changed();
  },

  onBreakInc: function () {
    this.draft.breakMin = Math.min(LIMITS.breakMax, this.draft.breakMin + LIMITS.breakStep);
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

  onSaveOnly: function () {
    this.doSave(false);
  },

  onSaveAndStart: function () {
    this.doSave(true);
  },

  doSave: function (andStart) {
    const raw = {
      id: this.planId,
      name: String(this.draft.name || '').trim(),
      focusMin: this.draft.focusMin,
      breakMin: this.draft.breakMin,
      chapters: this.draft.chapters.map(function (c, i) {
        return {
          id: c.id,
          title: String(c.title || '').trim() || ('第 ' + (i + 1) + ' 章'),
          tomatoes: c.tomatoes,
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
    if (!this.editing && andStart) {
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
