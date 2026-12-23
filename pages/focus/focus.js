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
  },

  onLoad: function (query) {
    pageTheme.syncPage(this);
    this.planId = query && query.id ? decodeURIComponent(query.id) : '';
    // 任务推荐复用同一只番茄钟：id 固定为 pick，task 指明这一轮做哪一件。
    this.pick = this.planId === engine.PICK_PLAN_ID;
    this.taskId = query && query.task ? decodeURIComponent(query.task) : '';
    this.pickTask = null;
    this.mode = 'ready';
    this.runtime = null;
    this.settleLog = null;
    this.pendingLogId = '';
    this.lastCommittedNote = '';
    this.timer = null;
    if (!this.planId || !this.loadPlan()) {
      toast(this.pick ? copy.UI.pick.taskGone : copy.UI.focus.deleted);
      goBack();
      return;
    }
    const st = store.get();
    const stats = engine.computeFocusStats(st, this.planId, Date.now());
    this.setData({
      planName: this.basePlanName(),
      scene: this.pick ? this.pickTask.scene : (stats.lastScene || 'study'),
      themeText: this.baseTheme(stats),
    });
    this.syncFromRuntime(true);
    this.applyView();
    // 从任务推荐的「开始任务」进来时直接起表，不用再点一次「开始专注」。
    if (query && query.autostart === '1' && this.mode === 'ready') this.onStart();
  },

  onShow: function () {
    pageTheme.syncPage(this);
    if (!this.planId) return;
    if (!this.loadPlan()) {
      toast(this.pick ? copy.UI.pick.taskGone : copy.UI.focus.deleted);
      goBack();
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
    if (!plan) return false;
    if (this.pick) {
      // 任务被删掉了就当作这门功法已删除：提示并退回，不落空轮。
      const task = engine.pickTaskOf(st, this.taskId);
      if (!task) return false;
      this.pickTask = task;
    }
    this.state = st;
    this.plan = plan;
    wx.setNavigationBarTitle({ title: plan.name });
    return true;
  },

  basePlanName: function () {
    return this.pick && this.pickTask ? this.pickTask.title : (this.plan ? this.plan.name : '');
  },

  baseTheme: function (stats) {
    if (this.pick && this.pickTask) return this.pickTask.title;
    return stats.overtime ? copy.UI.focus.chapterOvertime : (stats.chapterTitle || '');
  },

  // 任务推荐的一轮收尾：完成或休息结束后回到任务推荐页，那里会给出下一件。
  finishPickRound: function () {
    this.commitNote();
    this.stopTimer();
    runtimeStore.clear();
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
      // 任务推荐的休息只为这一轮服务：休息结束直接回任务推荐领下一件。
      if (this.pick) { this.finishPickRound(); return; }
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
    const mode = this.mode;
    const stats = engine.computeFocusStats(st, this.planId, now);
    const sessionMin = this.pick && this.pickTask ? this.pickTask.focusMin : plan.focusMin;
    let totalMs = sessionMin * 60 * 1000;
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
      planName: this.basePlanName(),
      mode: mode,
      clock: mmss(remainSec),
      ringStyle: ringStyleOf(percent, breaking),
      stateLabel: STATE_LABELS[mode] || '',
      todayMin: stats.todayMin,
      streak: stats.streak,
      doneCount: stats.done,
      chapterLabel: '第 ' + (stats.chapterIndex + 1) + ' 章 · ' + stats.chapterTitle,
      progressText: stats.overtime
        ? copy.UI.focus.allDone
        : (copy.UI.focus.progressDone + stats.chapterDone + ' / ' + stats.chapterPlanned + copy.UI.focus.progressUnit),
      chapterPercent: stats.chapterPlanned > 0
        ? Math.min(100, Math.round((stats.chapterDone / stats.chapterPlanned) * 100))
        : 0,
      settleMeta: this.settleLog
        ? (Math.round(this.settleLog.plannedSec / 60) + copy.UI.focus.settleMinute + this.settleLog.chapterTitle)
        : '',
      breakButtonText: copy.UI.focus.startBreakPrefix + mmss(plan.breakMin * 60) + copy.UI.focus.startBreakSuffix,
      editLinkText: this.pick ? copy.UI.pick.backLink : copy.UI.focus.editLink,
      skipText: mode === 'settle' && this.pick ? copy.UI.pick.settleNext : copy.UI.focus.skipBreak,
    };
    if (this.pick && this.pickTask) {
      // 任务推荐：行头写场景与这一件的时长，副行报今天完成了池子里的几件。
      const taskTotal = engine.pickTasks(st).length;
      const today = engine.pickToday(st, now);
      data.chapterLabel = engine.sceneLabel(this.pickTask.scene)
        + ' · ' + this.pickTask.focusMin + copy.UI.pick.minUnit;
      data.progressText = copy.UI.pick.focusTodayPrefix + today.tasks
        + copy.UI.pick.focusTodayMid + taskTotal + copy.UI.pick.focusTodaySuffix;
      data.chapterPercent = taskTotal > 0 ? Math.min(100, Math.round((today.tasks / taskTotal) * 100)) : 0;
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
    if (this.pick) { this.finishPickRound(); return; }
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

  onThemeInput: function (event) {
    if (this.mode !== 'ready') return;
    this.setData({ themeText: String(event.detail.value || '').slice(0, engine.FOCUS_LIMITS.themeMax) });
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
    let chapter = null;
    let focusMin = 0;
    let overtime = false;
    if (this.pick) {
      const task = engine.pickTaskOf(st, this.taskId);
      if (!task) {
        toast(copy.UI.pick.taskGone);
        goBack();
        return;
      }
      this.pickTask = task;
      chapter = { id: task.id, title: task.title, tomatoes: 1 };
      focusMin = task.focusMin;
    } else {
      const cur = engine.currentChapter(plan, st.focus.logs);
      if (!cur) return;
      chapter = cur.chapter;
      overtime = cur.overtime;
    }
    const theme = String(this.data.themeText || '').trim()
      || (overtime ? copy.UI.focus.chapterOvertime : chapter.title);
    const rt = engine.createFocusRuntime(plan, chapter, {
      scene: this.data.scene,
      theme: theme,
      focusMin: focusMin,
    }, Date.now());
    runtimeStore.write(rt);
    this.runtime = rt;
    this.mode = 'focusing';
    this.setData({ themeText: theme });
    setKeepScreen(true);
    this.startTimer();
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
      if (this.pick) { this.finishPickRound(); return; }
      this.commitNote();
      this.stopTimer();
      runtimeStore.clear();
      this.enterReady(false);
      this.applyView();
      return;
    }
    if (this.mode !== 'breaking') return;
    if (this.pick) { this.finishPickRound(); return; }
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
    // 任务推荐没有编辑页：这一栏是「返回任务推荐」，回到任务池去改。
    if (this.pick) {
      wx.navigateBack({
        fail: function () { wx.redirectTo({ url: '/pages/pick/pick' }); },
      });
      return;
    }
    wx.navigateTo({ url: '/pages/plan/plan?id=' + encodeURIComponent(this.planId) });
  },

  onGoHelp: function () {
    wx.navigateTo({ url: nav.helpUrl(this.pick ? 'pick' : 'focus') });
  },

  noop: function () { },

  onShareAppMessage: function () {
    return share.page(copy.SHARE.focus, this.sharePath());
  },

  onShareTimeline: function () {
    return share.pageTimeline(copy.SHARE.focus, this.shareQuery());
  },

  shareQuery: function () {
    return this.pick
      ? 'id=' + encodeURIComponent(engine.PICK_PLAN_ID) + '&task=' + encodeURIComponent(this.taskId)
      : 'id=' + encodeURIComponent(this.planId);
  },

  sharePath: function () {
    return '/pages/focus/focus?' + this.shareQuery();
  },
});
