'use strict';

// 番茄钟页：一轮专注按真实时间倒计时（只读日期时间戳，不累加秒数）。
// 运行态写本机（utils/focus-runtime.js），日志在结束或放弃时经 store.commit 写主存档。
// 页面状态：ready / focusing / paused / settle / breaking。

const pageTheme = require('../../utils/theme.js');
const store = require('../../utils/store.js');
const engine = require('../../utils/game.js');
const runtimeStore = require('../../utils/focus-runtime.js');
const nav = require('../../data/navigation.js');
const copy = require('../../data/copy.js');
const share = require('../../utils/share.js');
const sfx = require('../../utils/sfx.js');

const STATE_LABELS = {
  ready: copy.UI.focus.stateReady,
  focusing: copy.UI.focus.stateFocusing,
  paused: copy.UI.focus.statePaused,
  breaking: copy.UI.focus.stateBreaking,
  settle: copy.UI.focus.stateSettle,
};

function pad2(n) { return n < 10 ? '0' + n : '' + n; }

function mmss(sec) {
  const s = Math.max(0, Math.round(sec));
  return pad2(Math.floor(s / 60)) + ':' + pad2(s % 60);
}

function dateKeyOf(ts) {
  const d = new Date(ts);
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}

function dayTextOf(key) {
  const p = String(key || '').split('-');
  return Number(p[1]) + ' 月 ' + Number(p[2]) + ' 日';
}

// 番茄时长归章节：顺序执行按当前章取，独立执行按传入的章节号取。
function chapterForPlan(plan, chapterId, state) {
  let ch = engine.chapterOf(plan, chapterId);
  if (!ch && state) {
    const cur = engine.currentChapter(plan, (state.focus && state.focus.logs) || []);
    ch = cur ? cur.chapter : null;
  }
  return ch;
}

function ringStyleOf(percent, breaking) {
  const color = breaking ? 'var(--c-imm-jade)' : 'var(--c-imm-primary)';
  const p = Math.max(0, Math.min(100, percent));
  return 'background: conic-gradient(' + color + ' 0% ' + p + '%, var(--c-imm-track) ' + p + '% 100%);';
}

function setKeepScreen(on) {
  try {
    if (typeof wx !== 'undefined' && wx.setKeepScreenOn) {
      wx.setKeepScreenOn({ keepScreenOn: !!on, fail: function () { } });
    }
  } catch (e) { /* 不支持常亮的环境忽略 */ }
}

function beep() {
  try { sfx.play('settle'); } catch (e) { /* 音效失败不影响计时结果 */ }
}

function vibrate() {
  try {
    if (typeof wx !== 'undefined' && wx.vibrateShort) wx.vibrateShort({ type: 'medium', fail: function () { } });
  } catch (e) { /* 部分环境不支持震动 */ }
}

function toast(title) {
  wx.showToast({ title: title, icon: 'none', duration: 1600 });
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
    scenes: engine.FOCUS_SCENES,
    scene: 'study',
    planName: '',
    chapterLabel: '',
    progressText: '',
    chapterPercent: 0,
    mode: 'ready',
    clock: '25:00',
    stateLabel: '',
    ringStyle: '',
    todayMin: 0,
    streak: 0,
    doneCount: 0,
    themeText: '',
    settleMeta: '',
    breakButtonText: '',
    editLinkText: '',
    skipText: '',
    note: '',
    checkinOnce: false,
    checkinNote: '',
    recentCheckin: null,
    makeupOpen: false,
    makeupValue: '',
    makeupDate: '',
    makeupTime: '',
    makeupMaxDate: '',
    makeupNeedValue: false,
    makeupUnit: '',
    makeupPlaceholder: '',
  },

  onLoad: function (query) {
    pageTheme.syncPage(this);
    this.planId = query && query.id ? decodeURIComponent(query.id) : '';
    // 带独立频率的章节被单独推荐时，这一轮直接记在该章节名下。
    this.chapterId = query && query.chapterId ? decodeURIComponent(query.chapterId) : '';
    // 从任务推荐的「开始任务」进来时记下来源：这一轮结束后回任务推荐领下一件。
    this.fromPick = !!(query && query.from === 'pick');
    this.mode = 'ready';
    this.runtime = null;
    this.settleLog = null;
    this.pendingLogId = '';
    this.lastCommittedNote = '';
    this.timer = null;
    if (!this.planId || !this.loadPlan()) {
      toast(copy.UI.focus.deleted);
      goBack();
      return;
    }
    const st = store.get();
    const stats = engine.computeFocusStats(st, this.planId, Date.now());
    this.setData({
      planName: this.plan ? this.plan.name : '',
      scene: stats.lastScene || 'study',
      themeText: this.baseTheme(stats),
    });
    // 打卡功法没有计时态：进详情直接看进度、手动记一笔，不走运行态对账。
    if (this.checkinUnit) {
      this.mode = 'checkin';
      this.applyView();
      return;
    }
    this.syncFromRuntime(true);
    this.applyView();
  },

  onShow: function () {
    pageTheme.syncPage(this);
    if (!this.planId) return;
    if (!this.loadPlan()) {
      toast(copy.UI.focus.deleted);
      goBack();
      return;
    }
    if (this.checkinUnit) {
      this.applyView();
      return;
    }
    this.syncFromRuntime(false);
    this.applyView();
  },

  onHide: function () {
    this.stopTimer();
    this.commitNote();
    setKeepScreen(false);
  },

  onUnload: function () {
    this.stopTimer();
    this.commitNote();
    setKeepScreen(false);
  },

  loadPlan: function () {
    const st = store.get();
    const plan = engine.focusPlanOf(st, this.planId);
    this.checkinUnit = null;
    if (!plan) { this.plan = null; return false; }
    this.state = st;
    this.plan = plan;
    this.chapter = null;
    if (this.chapterId) {
      for (let i = 0; i < plan.chapters.length; i += 1) {
        if (plan.chapters[i].id === this.chapterId) { this.chapter = plan.chapters[i]; break; }
      }
    }
    const units = engine.scheduleUnits(plan);
    let unit = engine.unitOf(plan, this.chapterId || '');
    // 独立执行未指定章节时落到第一个可计时的章节；一章都不可计时则拦下。
    if (!unit && !this.chapterId && engine.executionModeOf(plan) === 'independent') {
      for (let i = 0; i < units.length; i += 1) {
        if (units[i].mode === 'pomodoro' && !units[i].paused) { unit = units[i]; break; }
      }
      if (!unit) {
        for (let i = 0; i < units.length; i += 1) {
          if (units[i].mode === 'pomodoro') { unit = units[i]; break; }
        }
      }
      if (unit) {
        this.chapterId = unit.chapterId;
        this.chapter = unit.chapter;
      }
    }
    if (!unit) return false;
    // 打卡单元也进详情：进度与记数在这一页完成，不再由清单页一键标记。
    this.checkinUnit = unit.mode === 'checkin' ? unit : null;
    wx.setNavigationBarTitle({ title: this.chapter ? plan.name + ' · ' + this.chapter.title : plan.name });
    return true;
  },

  baseTheme: function (stats) {
    if (this.chapter) return this.chapter.title;
    return stats.overtime ? copy.UI.focus.chapterOvertime : (stats.chapterTitle || '');
  },

  // 任务推荐的一轮收尾：完成或休息结束后回到任务推荐页，那里会给出下一件。
  // 只清本功法的运行态：补记时本机可能正挂着另一门功法的计时。
  finishPickRound: function () {
    this.commitNote();
    this.stopTimer();
    const rt = runtimeStore.read();
    if (!rt || rt.planId === this.planId) runtimeStore.clear();
    setKeepScreen(false);
    this.runtime = null;
    this.settleLog = null;
    this.pendingLogId = '';
    this.lastCommittedNote = '';
    wx.navigateBack({
      fail: function () { wx.redirectTo({ url: '/pages/pick/pick' }); },
    });
  },

  startTimer: function () {
    this.stopTimer();
    const self = this;
    this.timer = setInterval(function () { self.tick(); }, 500);
  },

  stopTimer: function () {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  },

  enterReady: function (keepScene) {
    this.mode = 'ready';
    this.runtime = null;
    this.settleLog = null;
    this.pendingLogId = '';
    this.lastCommittedNote = '';
    const st = store.get();
    const stats = engine.computeFocusStats(st, this.planId, Date.now());
    const data = {
      note: '',
      themeText: this.baseTheme(stats),
    };
    if (!keepScene || !this.data.scene) data.scene = stats.lastScene || 'study';
    this.setData(data);
  },

  // 进页面与回到前台都跑一次：按运行态与墙上时钟对账。
  syncFromRuntime: function (first) {
    if (this.mode === 'checkin') return;
    const st = store.get();
    const now = Date.now();
    const rt = runtimeStore.read();
    const mine = rt && rt.planId === this.planId ? rt : null;
    if (!mine) {
      if (this.mode === 'settle' || this.mode === 'ready') return;
      this.stopTimer();
      setKeepScreen(false);
      this.enterReady(true);
      return;
    }
    const r = engine.reconcileFocus(mine, st, now);
    if (r.kind === 'discard') {
      runtimeStore.clear();
      this.stopTimer();
      setKeepScreen(false);
      this.enterReady(true);
      return;
    }
    if (r.kind === 'complete') {
      this.stopTimer();
      setKeepScreen(false);
      store.commit(function (s) { return engine.appendFocusLog(s, r.log); });
      runtimeStore.clear();
      this.runtime = null;
      this.mode = 'settle';
      this.settleLog = r.log;
      this.pendingLogId = r.log.id;
      this.lastCommittedNote = '';
      this.setData({ note: '', themeText: r.log.theme || '' });
      beep();
      vibrate();
      return;
    }
    if (r.kind === 'running' || r.kind === 'paused') {
      this.runtime = mine;
      this.mode = r.kind === 'running' ? 'focusing' : 'paused';
      setKeepScreen(r.kind === 'running');
      if (r.kind === 'running') this.startTimer();
      else this.stopTimer();
      return;
    }
    if (r.kind === 'breaking') {
      this.runtime = mine;
      this.mode = 'breaking';
      setKeepScreen(false);
      this.startTimer();
      return;
    }
    if (r.kind === 'break-over') {
      toast(copy.UI.focus.breakOver);
      beep();
      vibrate();
      // 从任务推荐进来的休闲只为这一轮服务：休息结束直接回任务推荐领下一件。
      if (this.fromPick) { this.finishPickRound(); return; }
      runtimeStore.clear();
      this.stopTimer();
      setKeepScreen(false);
      this.enterReady(false);
    }
  },

  applyView: function () {
    const st = store.get();
    const plan = engine.focusPlanOf(st, this.planId);
    if (!plan) return;
    this.state = st;
    this.plan = plan;
    const now = Date.now();
    if (this.mode === 'checkin' && this.checkinUnit) {
      const u = this.checkinUnit;
      const measure = engine.normalizeMeasure(u.measure);
      const logs = st.focus && Array.isArray(st.focus.logs) ? st.focus.logs : [];
      const progress = engine.measureProgress(measure, logs, now, plan.id,
        u.strictChapter ? u.chapterId : undefined);
      // 最近一笔按当前调度单元查，刚记完就能在同一页取消，不必翻记录页。
      const cid = u.chapterId || this.chapterId || '';
      let recent = null;
      for (let i = logs.length - 1; i >= 0; i -= 1) {
        const l = logs[i];
        if (!l || l.kind !== 'checkin' || l.result !== 'done' || l.planId !== plan.id) continue;
        if ((l.chapterId || '') !== cid) continue;
        const at = Number(l.startedAt) || now;
        const d = new Date(at);
        const day = dateKeyOf(at);
        const prefix = day === dateKeyOf(now) ? '' : dayTextOf(day) + ' ';
        recent = {
          id: l.id,
          text: prefix + pad2(d.getHours()) + ':' + pad2(d.getMinutes())
            + ' · ' + (Number(l.actualValue) > 0 ? Number(l.actualValue) : 1) + ' ' + (l.unit || measure.unit)
            + (l.note ? ' · ' + l.note : ''),
          cancelText: copy.UI.focus.recentCheckinCancel,
        };
        break;
      }
      this.setData({
        mode: 'checkin',
        planName: plan.name,
        chapterLabel: this.chapter ? this.chapter.title : (u.chapter ? u.chapter.title : u.label),
        progressText: engine.measureProgressText(progress),
        chapterPercent: progress.target > 0
          ? Math.min(100, Math.round((progress.total / progress.target) * 100))
          : (progress.complete ? 100 : 0),
        checkinOnce: measure.recordMode === 'count',
        recentCheckin: recent,
        themeText: '',
        stateLabel: '',
        clock: '',
        ringStyle: '',
      });
      return;
    }
    const mode = this.mode;
    const stats = engine.computeFocusStats(st, this.planId, now);
    const focusChapter = chapterForPlan(plan, this.chapterId, st);
    const breakMin = engine.chapterBreakMin(plan, focusChapter);
    let totalMs = engine.chapterFocusMin(plan, focusChapter) * 60 * 1000;
    let remainingMs = totalMs;
    let breaking = false;
    if ((mode === 'focusing' || mode === 'paused' || mode === 'breaking') && this.runtime) {
      totalMs = Math.max(1, this.runtime.plannedSec * 1000);
      if (mode === 'paused') remainingMs = Math.max(0, this.runtime.remainingMs);
      else if (mode === 'focusing') remainingMs = Math.max(0, this.runtime.endsAt - now);
      else remainingMs = Math.max(0, this.runtime.endsAt - now);
      breaking = mode === 'breaking';
    } else if (mode === 'settle') {
      remainingMs = 0;
    }
    const remainSec = Math.ceil(remainingMs / 1000);
    const percent = mode === 'ready'
      ? 0
      : Math.max(0, Math.min(100, Math.round((1 - remainingMs / totalMs) * 100)));
    const data = {
      planName: plan.name,
      mode: mode,
      clock: mmss(remainSec),
      ringStyle: ringStyleOf(percent, breaking),
      stateLabel: STATE_LABELS[mode] || '',
      todayMin: stats.todayMin,
      streak: stats.streak,
      doneCount: stats.done,
      chapterLabel: this.chapter
        ? this.chapter.title
        : '第 ' + (stats.chapterIndex + 1) + ' 章 · ' + stats.chapterTitle,
      progressText: stats.overtime
        ? copy.UI.focus.allDone
        : (copy.UI.focus.progressDone + stats.chapterDone + ' / ' + stats.chapterPlanned + copy.UI.focus.progressUnit),
      chapterPercent: stats.chapterPlanned > 0
        ? Math.min(100, Math.round((stats.chapterDone / stats.chapterPlanned) * 100))
        : 0,
      settleMeta: this.settleLog
        ? (Math.round(this.settleLog.plannedSec / 60) + copy.UI.focus.settleMinute + this.settleLog.chapterTitle)
        : '',
      breakButtonText: breakMin === 0
        ? (this.fromPick ? copy.UI.pick.settleNext : copy.UI.focus.nextRound)
        : copy.UI.focus.startBreakPrefix + mmss(breakMin * 60) + copy.UI.focus.startBreakSuffix,
      editLinkText: this.fromPick ? copy.UI.pick.backLink : copy.UI.focus.editLink,
      skipText: breakMin === 0 ? ''
        : (mode === 'settle' && this.fromPick ? copy.UI.pick.settleNext : copy.UI.focus.skipBreak),
    };
    if (this.fromPick) {
      // 从任务推荐进来时，副行报今天做过了几门自创功法，便于接着挑下一件。
      const planTotal = (st.focus.plans || []).length;
      const today = engine.pickToday(st, now);
      data.progressText = copy.UI.pick.focusTodayPrefix + today.tasks
        + copy.UI.pick.focusTodayMid + planTotal + copy.UI.pick.focusTodaySuffix;
      data.chapterPercent = planTotal > 0 ? Math.min(100, Math.round((today.tasks / planTotal) * 100)) : 0;
    }
    if (mode === 'settle' && this.settleLog) data.themeText = this.settleLog.theme || '';
    else if (mode !== 'ready' && this.runtime) data.themeText = this.runtime.theme || '';
    this.setData(data);
  },

  tick: function () {
    if (!this.runtime) return;
    const now = Date.now();
    if (this.mode === 'focusing' && now >= this.runtime.endsAt) {
      this.finishFocus();
      return;
    }
    if (this.mode === 'breaking' && now >= this.runtime.endsAt) {
      this.finishBreak();
      return;
    }
    this.applyView();
  },

  finishFocus: function () {
    this.stopTimer();
    setKeepScreen(false);
    const st = store.get();
    const r = engine.reconcileFocus(this.runtime, st, Date.now());
    if (!r || r.kind !== 'complete') {
      runtimeStore.clear();
      this.enterReady(false);
      this.applyView();
      return;
    }
    store.commit(function (s) { return engine.appendFocusLog(s, r.log); });
    runtimeStore.clear();
    this.runtime = null;
    this.mode = 'settle';
    this.settleLog = r.log;
    this.pendingLogId = r.log.id;
    this.lastCommittedNote = '';
    this.setData({ note: '', themeText: r.log.theme || '' });
    beep();
    vibrate();
    this.applyView();
  },

  finishBreak: function () {
    toast(copy.UI.focus.breakOver);
    beep();
    vibrate();
    if (this.fromPick) { this.finishPickRound(); return; }
    this.stopTimer();
    runtimeStore.clear();
    this.runtime = null;
    this.enterReady(false);
    this.applyView();
  },

  onPickScene: function (event) {
    if (this.mode !== 'ready') return;
    const key = event.currentTarget.dataset.key;
    if (!key) return;
    this.setData({ scene: key });
  },

  // 打卡详情态的两种记法：计数打卡按次记 1；按实际量或只记数值的先弹框填数。
  // 记录动作只在这一页发生——清单页不再一键标记，点是进来看清楚再记。
  onCheckinOnce: function () {
    if (this.mode !== 'checkin') return;
    this.commitCheckin(1);
  },

  onCheckinValue: function () {
    if (this.mode !== 'checkin') return;
    const self = this;
    const measure = engine.normalizeMeasure(this.checkinUnit.measure);
    wx.showModal({
      title: copy.UI.pick.recordDialogTitle,
      editable: true,
      content: '',
      placeholderText: copy.UI.pick.recordPlaceholderPrefix + measure.unit + copy.UI.pick.recordPlaceholderSuffix,
      confirmText: copy.UI.pick.recordConfirm,
      cancelText: copy.UI.pick.recordCancel,
      success: function (r) {
        if (!r.confirm) return;
        const v = Number(String(r.content || '').trim());
        if (!isFinite(v) || v <= 0) {
          toast(copy.UI.pick.recordInvalid);
          return;
        }
        self.commitCheckin(v);
      },
    });
  },

  commitCheckin: function (value, at) {
    const now = Date.now();
    const planId = this.planId;
    const chapterId = this.chapterId || '';
    const note = String(this.data.checkinNote || '');
    const res = store.commit(function (s) { return engine.checkIn(s, planId, now, chapterId, value, at, note); });
    if (!res || !res.ok) {
      toast((res && res.msg) || copy.UI.pick.needTask);
      return false;
    }
    if (res.dayKey !== dateKeyOf(now)) {
      toast(copy.UI.focus.makeupCheckinToastPrefix + dayTextOf(res.dayKey)
        + copy.UI.focus.makeupCheckinToastMid + res.log.actualValue + ' ' + res.unit
        + '，' + engine.measureProgressText(res.progress, '当日'));
    } else {
      toast(copy.UI.pick.checkinToastPrefix + res.log.actualValue + ' ' + res.unit
        + copy.UI.pick.checkinToastMid + engine.measureProgressText(res.progress));
    }
    this.setData({ checkinNote: '' });
    this.applyView();
    return true;
  },

  onCheckinNoteInput: function (event) {
    this.setData({ checkinNote: String(event.detail.value || '') });
  },

  // 取消最近一笔打卡：二次确认后从日志移除，这一页的进度与最近一笔随即重算。
  onCancelRecentCheckin: function () {
    const recent = this.data.recentCheckin;
    if (!recent || !recent.id) return;
    const self = this;
    wx.showModal({
      title: copy.UI.focusLog.cancelTitle,
      content: copy.UI.focusLog.cancelBody,
      confirmText: copy.UI.focusLog.cancelConfirm,
      cancelText: copy.UI.focusLog.cancelKeep,
      success: function (r) {
        if (!r.confirm) return;
        const res = store.commit(function (s) { return engine.cancelCheckIn(s, recent.id); });
        toast((res && res.ok) ? copy.UI.focusLog.cancelDone
          : ((res && res.msg) || copy.UI.focusLog.cancelFail));
        self.applyView();
      },
    });
  },

  // 当时做了、现在才补：选实际日期与时间，默认今天此刻，可改到过去，不能晚于现在。
  onOpenMakeupCheckin: function () {
    if (this.mode !== 'checkin' || !this.checkinUnit) return;
    const now = new Date();
    const measure = engine.normalizeMeasure(this.checkinUnit.measure);
    const today = dateKeyOf(now.getTime());
    this.setData({
      makeupOpen: true,
      makeupValue: '',
      makeupDate: today,
      makeupTime: pad2(now.getHours()) + ':' + pad2(now.getMinutes()),
      makeupMaxDate: today,
      makeupNeedValue: measure.recordMode !== 'count',
      makeupUnit: measure.unit,
      makeupPlaceholder: copy.UI.pick.recordPlaceholderPrefix + measure.unit + copy.UI.pick.recordPlaceholderSuffix,
    });
  },

  onMakeupValue: function (event) {
    this.setData({ makeupValue: String(event.detail.value || '') });
  },

  onMakeupDate: function (event) {
    this.setData({ makeupDate: String(event.detail.value || '') });
  },

  onMakeupTime: function (event) {
    this.setData({ makeupTime: String(event.detail.value || '') });
  },

  onCancelMakeupCheckin: function () {
    this.setData({ makeupOpen: false });
  },

  onConfirmMakeupCheckin: function () {
    const d = this.data;
    let value = 1;
    if (d.makeupNeedValue) {
      const v = Number(String(d.makeupValue || '').trim());
      if (!isFinite(v) || v <= 0) { toast(copy.UI.pick.recordInvalid); return; }
      value = v;
    }
    const dp = String(d.makeupDate || '').split('-');
    const tp = String(d.makeupTime || '').split(':');
    const at = new Date(Number(dp[0]), Number(dp[1]) - 1, Number(dp[2]),
      Number(tp[0]), Number(tp[1]), 0, 0).getTime();
    if (!isFinite(at) || at <= 0) { toast(copy.UI.focus.makeupCheckinInvalid); return; }
    if (this.commitCheckin(value, at)) this.setData({ makeupOpen: false });
  },

  onThemeInput: function (event) {
    if (this.mode !== 'ready') return;
    this.setData({ themeText: String(event.detail.value || '').slice(0, engine.FOCUS_LIMITS.themeMax) });
  },

  // 本轮主题的回落规则：优先用输入框内容，未填时取章节名；加练轮记「加练」。
  resolveTheme: function (chapter, cur) {
    return String(this.data.themeText || '').trim()
      || (this.chapter || !cur || !cur.overtime ? chapter.title : copy.UI.focus.chapterOvertime);
  },

  onStart: function () {
    if (this.mode !== 'ready') return;
    const st = store.get();
    const plan = engine.focusPlanOf(st, this.planId);
    if (!plan) {
      toast(copy.UI.focus.deleted);
      goBack();
      return;
    }
    const cur = engine.currentChapter(plan, st.focus.logs);
    const chapter = this.chapter || (cur && cur.chapter);
    if (!chapter) return;
    const theme = this.resolveTheme(chapter, cur);
    const rt = engine.createFocusRuntime(plan, chapter, {
      scene: this.data.scene,
      theme: theme,
    }, Date.now());
    runtimeStore.write(rt);
    this.runtime = rt;
    this.mode = 'focusing';
    this.setData({ themeText: theme });
    setKeepScreen(true);
    this.startTimer();
    this.applyView();
  },

  // 补记本轮：事情已经做过但当时没开计时，按这一轮的计划时长记一条完成日志，先弹确认再落盘。
  onMakeup: function () {
    if (this.mode !== 'ready') return;
    const self = this;
    wx.showModal({
      title: copy.UI.focus.makeupTitle,
      content: copy.UI.focus.makeupBody,
      confirmText: copy.UI.focus.makeupConfirm,
      cancelText: copy.UI.focus.makeupCancel,
      success: function (res) {
        if (res.confirm) self.doMakeup();
      },
    });
  },

  // 补记不创建专注运行态、不进休息：从任务推荐进来的回今日修行领下一件，其余留在待开始页刷新数字。
  doMakeup: function () {
    if (this.mode !== 'ready') return;
    const st = store.get();
    const plan = engine.focusPlanOf(st, this.planId);
    if (!plan) {
      toast(copy.UI.focus.deleted);
      return;
    }
    const cur = engine.currentChapter(plan, st.focus.logs);
    const chapter = this.chapter || (cur && cur.chapter);
    if (!chapter) return;
    const log = engine.makeupFocusLog(st, this.planId, {
      chapterId: chapter.id,
      scene: this.data.scene,
      theme: this.resolveTheme(chapter, cur),
    }, Date.now());
    if (!log) {
      toast(copy.UI.focus.makeupFail);
      return;
    }
    const res = store.commit(function (s) { return engine.appendFocusLog(s, log); });
    if (!res || !res.ok) {
      toast(copy.UI.focus.makeupFail);
      return;
    }
    toast(copy.UI.focus.makeupDone);
    if (this.fromPick) { this.finishPickRound(); return; }
    this.applyView();
  },

  onPause: function () {
    if (this.mode !== 'focusing' || !this.runtime) return;
    const remainMs = Math.max(0, this.runtime.endsAt - Date.now());
    this.runtime = Object.assign({}, this.runtime, { status: 'paused', remainingMs: remainMs });
    runtimeStore.write(this.runtime);
    this.mode = 'paused';
    this.stopTimer();
    setKeepScreen(false);
    this.applyView();
  },

  onResume: function () {
    if (this.mode !== 'paused' || !this.runtime) return;
    const remainMs = Math.max(1000, this.runtime.remainingMs || 0);
    this.runtime = Object.assign({}, this.runtime, {
      status: 'running',
      endsAt: Date.now() + remainMs,
      remainingMs: 0,
    });
    runtimeStore.write(this.runtime);
    this.mode = 'focusing';
    setKeepScreen(true);
    this.startTimer();
    this.applyView();
  },

  onAbandon: function () {
    if ((this.mode !== 'focusing' && this.mode !== 'paused') || !this.runtime) return;
    const self = this;
    wx.showModal({
      title: copy.UI.focus.abandonTitle,
      content: copy.UI.focus.abandonBody,
      confirmText: copy.UI.focus.abandonConfirm,
      cancelText: copy.UI.focus.abandonCancel,
      success: function (res) {
        if (res.confirm) self.doAbandon();
      },
    });
  },

  doAbandon: function () {
    if (!this.runtime) return;
    const st = store.get();
    const log = engine.abandonFocusLog(this.runtime, st, Date.now());
    this.stopTimer();
    setKeepScreen(false);
    if (log) store.commit(function (s) { return engine.appendFocusLog(s, log); });
    runtimeStore.clear();
    this.enterReady(false);
    this.applyView();
  },

  onStartBreak: function () {
    if (this.mode !== 'settle') return;
    this.commitNote();
    const st = store.get();
    const plan = engine.focusPlanOf(st, this.planId);
    if (!plan) {
      this.enterReady(false);
      this.applyView();
      return;
    }
    const breakChapter = chapterForPlan(plan,
      (this.settleLog && this.settleLog.chapterId) || this.chapterId, store.get());
    if (engine.chapterBreakMin(plan, breakChapter) === 0) { this.onSkipBreak(); return; }
    const prev = this.settleLog
      ? { chapterId: this.settleLog.chapterId, scene: this.settleLog.scene, theme: this.settleLog.theme }
      : {};
    const rt = engine.startBreakRuntime(prev, plan, Date.now());
    runtimeStore.write(rt);
    this.runtime = rt;
    this.settleLog = null;
    this.pendingLogId = '';
    this.lastCommittedNote = '';
    this.mode = 'breaking';
    setKeepScreen(false);
    this.startTimer();
    this.applyView();
  },

  onSkipBreak: function () {
    if (this.mode === 'settle') {
      if (this.fromPick) { this.finishPickRound(); return; }
      this.commitNote();
      this.stopTimer();
      runtimeStore.clear();
      this.enterReady(false);
      this.applyView();
      return;
    }
    if (this.mode !== 'breaking') return;
    if (this.fromPick) { this.finishPickRound(); return; }
    this.stopTimer();
    runtimeStore.clear();
    this.enterReady(false);
    this.applyView();
  },

  onNoteInput: function (event) {
    this.setData({ note: String(event.detail.value || '').slice(0, engine.FOCUS_LIMITS.noteMax) });
  },

  commitNote: function () {
    if (!this.pendingLogId) return;
    const note = String(this.data.note || '').trim();
    if (note === this.lastCommittedNote) return;
    const id = this.pendingLogId;
    this.lastCommittedNote = note;
    store.commit(function (s) { return engine.updateFocusLogNote(s, id, note); });
  },

  onOpenLog: function () {
    wx.navigateTo({ url: '/pages/focus-log/focus-log?id=' + encodeURIComponent(this.planId) });
  },

  onEdit: function () {
    // 从任务推荐进来时，这一栏是「返回任务推荐」，去那边编辑或换一件。
    if (this.fromPick) {
      wx.navigateBack({
        fail: function () { wx.redirectTo({ url: '/pages/pick/pick' }); },
      });
      return;
    }
    wx.navigateTo({ url: '/pages/plan/plan?id=' + encodeURIComponent(this.planId) });
  },

  onGoHelp: function () {
    wx.navigateTo({ url: nav.helpUrl(this.fromPick ? 'pick' : 'focus') });
  },

  noop: function () { },

  onShareAppMessage: function () {
    return share.page(copy.SHARE.focus, this.sharePath());
  },

  onShareTimeline: function () {
    return share.pageTimeline(copy.SHARE.focus, this.shareQuery());
  },

  shareQuery: function () {
    return 'id=' + encodeURIComponent(this.planId) + (this.fromPick ? '&from=pick' : '');
  },

  sharePath: function () {
    return '/pages/focus/focus?' + this.shareQuery();
  },
});
