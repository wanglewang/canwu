'use strict';

// 任务推荐：一门内置的自创功法。任务池由玩家自己配，页面每次只给一件「现在做」的事。
// 重新推荐换一件；开始任务带着这件任务进番茄钟（planId 固定为 pick，chapterId 即任务 id）。
// 今日已做只认任务推荐里完成的轮次，和番茄钟共用同一份日志。

const pageTheme = require('../../utils/theme.js');
const store = require('../../utils/store.js');
const engine = require('../../utils/game.js');
const nav = require('../../data/navigation.js');
const copy = require('../../data/copy.js');

function toast(title) {
  wx.showToast({ title: title, icon: 'none', duration: 1600 });
}

function pad2(n) { return n < 10 ? '0' + n : '' + n; }

function clockOf(ts) {
  const d = new Date(ts);
  return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
}

// 推荐理由：引擎给代码，这里拼成一句话。
function reasonTextOf(rec) {
  if (rec.reason === 'daily') return copy.UI.pick.reasonDaily;
  if (rec.reason === 'never') return copy.UI.pick.reasonNever;
  if (rec.reason === 'overdue') {
    return copy.UI.pick.reasonOverduePrefix + rec.days + copy.UI.pick.reasonOverdueSuffix;
  }
  if (rec.reason === 'fresh') return copy.UI.pick.reasonFresh;
  return copy.UI.pick.reasonNext;
}

Page({
  data: {
    themeTone: 'light',
    copy: copy.UI,
    scenes: engine.FOCUS_SCENES,
    tasks: [],
    taskCount: 0,
    taskMax: engine.PICK_LIMITS.tasksMax,
    titleMax: engine.PICK_LIMITS.titleMax,
    pick: null,
    todayText: '',
    todayItems: [],
    editingId: '',
    formTitle: '',
    formScene: 'study',
    formMin: engine.FOCUS_LIMITS.focusDefault,
    formDaily: false,
  },

  onLoad: function () {
    pageTheme.syncPage(this);
    // 这一轮「重新推荐」已经看过的任务 id：换的时候先避开，池子都看过了再从头轮。
    this.shownIds = [];
    this.refresh(false);
  },

  onShow: function () {
    pageTheme.syncPage(this);
    this.refresh(false);
  },

  taskMeta: function (task) {
    return engine.sceneLabel(task.scene) + ' · ' + task.focusMin + copy.UI.pick.minUnit;
  },

  buildTaskView: function (task) {
    return {
      id: task.id,
      title: task.title,
      daily: !!task.daily,
      metaText: this.taskMeta(task),
    };
  },

  toPickView: function (rec) {
    const view = this.buildTaskView(rec.task);
    view.reasonText = reasonTextOf(rec);
    return view;
  },

  // 当前推荐还在任务池里、今天也没做完，就留着；否则（或 forcePick 时）重新推荐一件。
  refresh: function (forcePick) {
    const state = store.get();
    const now = Date.now();
    const self = this;
    const rawTasks = engine.pickTasks(state);
    // 传函数引用给 map 会把 this 丢掉，页面的 buildTaskView 就调不起来。
    const tasks = rawTasks.map(function (t) { return self.buildTaskView(t); });
    const today = engine.pickToday(state, now);
    const doneIds = {};
    for (let i = 0; i < today.list.length; i += 1) doneIds[today.list[i].taskId] = true;

    const cur = this.data.pick;
    const curRaw = cur ? rawTasks.filter(function (t) { return t.id === cur.id; })[0] : null;
    let pick = null;
    if (curRaw && !doneIds[curRaw.id] && !forcePick) {
      pick = this.buildTaskView(curRaw);
      pick.reasonText = cur.reasonText;
    } else {
      this.shownIds = [];
      const rec = engine.recommendPick(state, { now: now, exclude: this.shownIds });
      pick = rec.ok ? this.toPickView(rec) : null;
      if (rec.ok) this.shownIds = [rec.task.id];
    }

    const todayItems = today.list.map(function (l) {
      return {
        id: l.id,
        title: l.title,
        metaText: clockOf(l.at) + ' · ' + l.minutes + copy.UI.pick.minUnit,
      };
    });
    const todayText = copy.UI.pick.todayCountPrefix + today.tasks + copy.UI.pick.todayCountMid
      + today.minutes + copy.UI.pick.todayCountSuffix;

    this.setData({
      tasks: tasks,
      taskCount: tasks.length,
      pick: pick,
      todayItems: todayItems,
      todayText: todayText,
    });
  },

  onReroll: function () {
    const state = store.get();
    const cur = this.data.pick;
    const rec = engine.recommendPick(state, {
      now: Date.now(),
      exclude: this.shownIds,
      avoid: cur ? cur.id : '',
    });
    if (!rec.ok) { toast(copy.UI.pick.needTask); return; }
    if (cur && rec.task.id === cur.id) { toast(copy.UI.pick.onlyOne); return; }
    this.shownIds.push(rec.task.id);
    this.setData({ pick: this.toPickView(rec) });
  },

  // 开始任务：带着这件任务进番茄钟并直接起表，主题、场景与时长都取这件任务自己的设置。
  onStartTask: function () {
    const pick = this.data.pick;
    if (!pick) return;
    wx.navigateTo({
      url: '/pages/focus/focus?id=' + engine.PICK_PLAN_ID
        + '&task=' + encodeURIComponent(pick.id) + '&autostart=1',
    });
  },

  onOpenLog: function () {
    wx.navigateTo({ url: '/pages/focus-log/focus-log?id=' + engine.PICK_PLAN_ID });
  },

  onTitleInput: function (event) {
    this.setData({ formTitle: String(event.detail.value || '').slice(0, engine.PICK_LIMITS.titleMax) });
  },

  onFormScene: function (event) {
    const key = event.currentTarget.dataset.key;
    if (key) this.setData({ formScene: key });
  },

  onMinStep: function (dir) {
    const step = engine.FOCUS_LIMITS.focusStep;
    const min = engine.FOCUS_LIMITS.focusMin;
    const max = engine.FOCUS_LIMITS.focusMax;
    const next = Math.max(min, Math.min(max, this.data.formMin + dir * step));
    this.setData({ formMin: next });
  },

  onMinDec: function () { this.onMinStep(-1); },

  onMinInc: function () { this.onMinStep(1); },

  onToggleDailyForm: function () {
    this.setData({ formDaily: !this.data.formDaily });
  },

  onEditTask: function (event) {
    const id = event.currentTarget.dataset.id;
    const task = engine.pickTaskOf(store.get(), id);
    if (!task) return;
    this.setData({
      editingId: task.id,
      formTitle: task.title,
      formScene: task.scene,
      formMin: task.focusMin,
      formDaily: !!task.daily,
    });
  },

  onCancelEdit: function () {
    this.setData({ editingId: '', formTitle: '', formDaily: false });
  },

  onSubmitTask: function () {
    const title = String(this.data.formTitle || '').trim();
    if (!title) { toast(copy.UI.pick.needTitle); return; }
    const editing = !!this.data.editingId;
    const input = {
      id: this.data.editingId || '',
      title: title,
      scene: this.data.formScene,
      focusMin: this.data.formMin,
      daily: !!this.data.formDaily,
    };
    const r = store.commit(function (s) { return engine.savePickTask(s, input, Date.now()); });
    if (!r.ok) { toast(r.msg); return; }
    // 表单一并清空名字与每日标记，场景与时长留着，连着添几件同类任务时少点两下。
    this.setData({ editingId: '', formTitle: '', formDaily: false });
    // 新建的若是每日必做，或者正在改的就是当前推荐，重推一次让它站到该站的位置。
    this.refresh(!!input.daily && !editing);
    toast(editing ? copy.UI.pick.saved : copy.UI.pick.added);
  },

  onToggleDaily: function (event) {
    const id = event.currentTarget.dataset.id;
    const state = store.get();
    const task = engine.pickTaskOf(state, id);
    if (!task) return;
    const nextDaily = !task.daily;
    const r = store.commit(function (s) {
      return engine.savePickTask(s, {
        id: task.id,
        title: task.title,
        scene: task.scene,
        focusMin: task.focusMin,
        daily: nextDaily,
      }, Date.now());
    });
    if (!r.ok) { toast(r.msg); return; }
    // 刚设为每日必做：重推一次，让它和别的每日必做一起进最前那档（件数多时由抖动决定先后）。
    this.refresh(nextDaily);
  },

  onRemoveTask: function (event) {
    const self = this;
    const id = event.currentTarget.dataset.id;
    wx.showModal({
      title: copy.UI.pick.removeTitle,
      content: copy.UI.pick.removeBody,
      confirmText: copy.UI.pick.removeConfirm,
      cancelText: copy.UI.pick.removeCancel,
      success: function (res) {
        if (!res.confirm) return;
        const r = store.commit(function (s) { return engine.removePickTask(s, id); });
        if (!r.ok) { toast(r.msg); return; }
        if (self.data.editingId === id) self.setData({ editingId: '', formTitle: '', formDaily: false });
        self.refresh(false);
        toast(copy.UI.pick.removed);
      },
    });
  },

  onGoHelp: function () {
    wx.navigateTo({ url: nav.helpUrl('pick') });
  },
});
