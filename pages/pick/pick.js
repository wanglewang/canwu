'use strict';

// 任务推荐：任务直接取自玩家自己建的自创功法，不另设任务池。
// 每门功法在自己的编辑页里设频率（每天时段 / 每周周几 / 每月几号 / 指定年月日时间），
// 这里按「现在该不该做、今天做过没有」每次只推荐一件，开始任务直接进这门功法的番茄钟。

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
  if (rec.reason === 'schedule') return copy.UI.pick.reasonSchedule;
  if (rec.reason === 'any') return copy.UI.pick.reasonAny;
  if (rec.reason === 'never') return copy.UI.pick.reasonNever;
  if (rec.reason === 'overdue') {
    return copy.UI.pick.reasonOverduePrefix + rec.days + copy.UI.pick.reasonOverdueSuffix;
  }
  if (rec.reason === 'fresh') return copy.UI.pick.reasonFresh;
  if (rec.reason === 'later') return copy.UI.pick.reasonLater;
  if (rec.reason === 'expired') return copy.UI.pick.reasonExpired;
  if (rec.reason === 'done') return copy.UI.pick.reasonDone;
  return copy.UI.pick.reasonNext;
}

Page({
  data: {
    themeTone: 'light',
    copy: copy.UI,
    plans: [],
    planCount: 0,
    pick: null,
    todayText: '',
    todayItems: [],
  },

  onLoad: function () {
    pageTheme.syncPage(this);
    // 这一轮「重新推荐」已经看过的功法 id：换的时候先避开，都看过了再从头轮。
    this.shownIds = [];
    this.refresh(false);
  },

  onShow: function () {
    pageTheme.syncPage(this);
    this.refresh(false);
  },

  buildPlanView: function (plan, doneIds) {
    return {
      id: plan.id,
      title: plan.name,
      scheduleText: engine.scheduleText(plan.schedule),
      metaText: plan.focusMin + copy.UI.pick.minUnit,
      done: !!doneIds[plan.id],
    };
  },

  toPickView: function (rec, doneIds) {
    const view = this.buildPlanView(rec.plan, doneIds);
    view.reasonText = reasonTextOf(rec);
    return view;
  },

  // 当前推荐还在、今天没做完、且此刻仍落在它的频率里就留着；否则重新推荐一件。
  refresh: function (forcePick) {
    const state = store.get();
    const now = Date.now();
    const self = this;
    const rawPlans = state && state.focus && Array.isArray(state.focus.plans) ? state.focus.plans : [];
    const today = engine.pickToday(state, now);
    const doneIds = {};
    for (let i = 0; i < today.list.length; i += 1) doneIds[today.list[i].taskId] = true;

    const cur = this.data.pick;
    const curRaw = cur ? rawPlans.filter(function (p) { return p.id === cur.id; })[0] : null;
    const curMatch = curRaw ? engine.scheduleMatch(curRaw.schedule, now) : null;
    let pick = null;
    if (curRaw && !doneIds[curRaw.id] && curMatch.hit && !forcePick) {
      pick = this.buildPlanView(curRaw, doneIds);
      pick.reasonText = cur.reasonText;
    } else {
      this.shownIds = [];
      const rec = engine.recommendPick(state, { now: now, exclude: this.shownIds });
      pick = rec.ok ? this.toPickView(rec, doneIds) : null;
      if (rec.ok) this.shownIds = [rec.plan.id];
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
      plans: rawPlans.map(function (p) { return self.buildPlanView(p, doneIds); }),
      planCount: rawPlans.length,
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
    if (cur && rec.plan.id === cur.id) { toast(copy.UI.pick.onlyOne); return; }
    const today = engine.pickToday(state, Date.now());
    const doneIds = {};
    for (let i = 0; i < today.list.length; i += 1) doneIds[today.list[i].taskId] = true;
    this.shownIds.push(rec.plan.id);
    this.setData({ pick: this.toPickView(rec, doneIds) });
  },

  // 开始任务：直接进这件任务所属的自创功法番茄钟，并记下来源以便一轮后回到这里。
  onStartTask: function () {
    const pick = this.data.pick;
    if (!pick) return;
    wx.navigateTo({
      url: '/pages/focus/focus?id=' + encodeURIComponent(pick.id) + '&from=pick',
    });
  },

  onOpenLog: function () {
    wx.navigateTo({ url: '/pages/focus-log/focus-log' });
  },

  onNewPlan: function () {
    wx.navigateTo({ url: '/pages/plan/plan' });
  },

  onEditPlan: function (event) {
    const id = event.currentTarget.dataset.id;
    if (!id) return;
    wx.navigateTo({ url: '/pages/plan/plan?id=' + encodeURIComponent(id) });
  },

  onGoPlan: function (event) {
    const id = event.currentTarget.dataset.id;
    if (!id) return;
    wx.navigateTo({ url: '/pages/focus/focus?id=' + encodeURIComponent(id) + '&from=pick' });
  },

  onGoHelp: function () {
    wx.navigateTo({ url: nav.helpUrl('pick') });
  },
});
