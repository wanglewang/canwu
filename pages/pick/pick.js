'use strict';

// 任务推荐：任务直接取自玩家自己建的自创功法，不另设任务池。
// 功法与章节都可以各设一套频率（含一天里的多个时刻），设了独立频率的章节各自成为一条候选，
// 其余章节仍随功法频率推进。这里按「现在该不该做、今天做过或凑够次数没有」每次只推荐一件；
// 番茄钟进倒计时，打卡直接记一次。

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

function hhmm(min) {
  const m = Math.max(0, Math.floor(Number(min) || 0));
  return pad2(Math.floor(m / 60)) + ':' + pad2(m % 60);
}

// 推荐理由：引擎给代码，这里拼成一句话。
function reasonTextOf(rec) {
  if (rec.reason === 'dueTime') {
    return copy.UI.pick.reasonDueTimePrefix + rec.slotTime + copy.UI.pick.reasonDueTimeSuffix;
  }
  if (rec.reason === 'laterTime') {
    return copy.UI.pick.reasonLaterTimePrefix + rec.slotTime + copy.UI.pick.reasonLaterTimeSuffix;
  }
  if (rec.reason === 'schedule') return copy.UI.pick.reasonSchedule;
  if (rec.reason === 'any') return copy.UI.pick.reasonAny;
  if (rec.reason === 'never') return copy.UI.pick.reasonNever;
  if (rec.reason === 'progress') {
    return copy.UI.pick.reasonProgressPrefix + rec.todayCount + copy.UI.pick.reasonProgressMid
      + rec.target + copy.UI.pick.reasonProgressSuffix;
  }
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

  // 把所有功法展开成调度单元：设了独立频率的章节各算一件，其余归功法自身。
  allUnits: function (state) {
    const plans = state && state.focus && Array.isArray(state.focus.plans) ? state.focus.plans : [];
    const out = [];
    for (let i = 0; i < plans.length; i += 1) {
      const us = engine.scheduleUnits(plans[i]);
      for (let j = 0; j < us.length; j += 1) out.push(us[j]);
    }
    return out;
  },

  // 由今日已做列表拼出每个调度单元今天记了几次、是否算「今天已经完成」；
  // 设了每日时刻点的单元按时刻点槽位对账，未到点的时刻也算今天还没做完。
  todayProgress: function (units, today) {
    const state = store.get();
    const logs = state && state.focus && Array.isArray(state.focus.logs) ? state.focus.logs : [];
    const byId = {};
    for (let i = 0; i < units.length; i += 1) byId[units[i].unitId] = units[i];
    const counts = {};
    const doneIds = {};
    const slots = {};
    const now = Date.now();
    for (let i = 0; i < today.list.length; i += 1) {
      const l = today.list[i];
      const uid = l.unitId || l.taskId;
      if (!byId[uid]) continue;
      if (l.kind === 'checkin') counts[uid] = (counts[uid] || 0) + 1;
      else doneIds[uid] = true;
    }
    for (let i = 0; i < units.length; i += 1) {
      const u = units[i];
      if (u.mode !== 'checkin') continue;
      const s = engine.scheduleSlots(u.schedule, logs, now, u.plan.id,
        u.strictChapter ? u.chapterId : undefined, u.independentIds);
      if (s) {
        slots[u.unitId] = s;
        counts[u.unitId] = s.doneCount;
        doneIds[u.unitId] = s.complete;
      } else {
        doneIds[u.unitId] = (counts[u.unitId] || 0) >= u.target;
      }
    }
    return { counts: counts, doneIds: doneIds, slots: slots };
  },

  onLoad: function () {
    pageTheme.syncPage(this);
    // 这一轮「重新推荐」已经看过的调度单元 id：换的时候先避开，都看过了再从头轮。
    this.shownIds = [];
    this.refresh(false);
  },

  onShow: function () {
    pageTheme.syncPage(this);
    this.refresh(false);
  },

  buildUnitView: function (u, prog) {
    const s = prog.slots[u.unitId];
    const isCheckin = u.mode === 'checkin';
    const count = s ? s.doneCount : (prog.counts[u.unitId] || 0);
    const target = s ? s.target : u.target;
    const nextText = s && !s.complete && s.nextTime >= 0
      ? ' · ' + copy.UI.pick.reasonLaterTimePrefix + hhmm(s.nextTime)
      : '';
    return {
      id: u.unitId,
      planId: u.plan.id,
      chapterId: u.chapterId,
      title: u.label,
      scheduleText: engine.scheduleText(u.schedule),
      metaText: isCheckin
        ? '今天 ' + count + ' / ' + target + ' 次' + nextText
        : u.plan.focusMin + copy.UI.pick.minUnit,
      isCheckin: isCheckin,
      actionText: isCheckin ? copy.UI.pick.startCheckin : copy.UI.pick.startTask,
      done: isCheckin ? (s ? s.complete : count >= target) : !!prog.doneIds[u.unitId],
    };
  },

  toPickView: function (rec, units, prog) {
    let u = null;
    for (let i = 0; i < units.length; i += 1) {
      if (units[i].unitId === rec.unitId) { u = units[i]; break; }
    }
    if (!u) u = engine.unitOf(rec.plan, rec.chapterId);
    const view = this.buildUnitView(u, prog);
    view.reasonText = reasonTextOf(rec);
    return view;
  },

  // 当前推荐还在、今天没做完、且此刻仍落在它的频率里就留着；否则重新推荐一件。
  refresh: function (forcePick) {
    const state = store.get();
    const now = Date.now();
    const self = this;
    const rawPlans = state && state.focus && Array.isArray(state.focus.plans) ? state.focus.plans : [];
    const units = this.allUnits(state);
    const today = engine.pickToday(state, now);
    const prog = this.todayProgress(units, today);

    const cur = this.data.pick;
    let curUnit = null;
    for (let i = 0; i < units.length; i += 1) {
      if (cur && units[i].unitId === cur.id) { curUnit = units[i]; break; }
    }
    const curMatch = curUnit ? engine.scheduleMatch(curUnit.schedule, now) : null;
    const curSlots = curUnit ? engine.scheduleSlots(curUnit.schedule, state.focus.logs, now,
      curUnit.plan.id, curUnit.strictChapter ? curUnit.chapterId : undefined,
      curUnit.independentIds) : null;
    const curHit = curSlots ? curSlots.due : (curMatch && curMatch.hit);
    let pick = null;
    if (curUnit && !prog.doneIds[curUnit.unitId] && curHit && !forcePick) {
      pick = this.buildUnitView(curUnit, prog);
      pick.reasonText = curSlots
        ? reasonTextOf({ reason: 'dueTime', slotTime: hhmm(curSlots.nextTime) })
        : cur.reasonText;
    } else {
      this.shownIds = [];
      const rec = engine.recommendPick(state, { now: now, exclude: this.shownIds });
      pick = rec.ok ? this.toPickView(rec, units, prog) : null;
      if (rec.ok) this.shownIds = [rec.unitId];
    }

    const todayItems = today.list.map(function (l) {
      return {
        id: l.id,
        title: l.title,
        metaText: l.kind === 'checkin'
          ? clockOf(l.at) + ' · 已记 1 次'
          : clockOf(l.at) + ' · ' + l.minutes + copy.UI.pick.minUnit,
      };
    });
    let todayText = copy.UI.pick.todayCountPrefix + today.tasks + copy.UI.pick.todayCountMid
      + today.minutes + copy.UI.pick.todayCountSuffix;
    if (today.checkins > 0) {
      todayText += copy.UI.pick.todayCheckinPrefix + today.checkins + copy.UI.pick.todayCheckinSuffix;
    }

    this.setData({
      plans: units.map(function (u) { return self.buildUnitView(u, prog); }),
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
    if (cur && rec.unitId === cur.id) { toast(copy.UI.pick.onlyOne); return; }
    const units = this.allUnits(state);
    const today = engine.pickToday(state, Date.now());
    const prog = this.todayProgress(units, today);
    this.shownIds.push(rec.unitId);
    this.setData({ pick: this.toPickView(rec, units, prog) });
  },

  // 打卡：点一下记一次，不进倒计时，记完立刻刷新推荐与今日进度。
  onCheckIn: function (event) {
    const ds = event && event.currentTarget && event.currentTarget.dataset ? event.currentTarget.dataset : {};
    const pick = this.data.pick;
    const planId = ds.planId || (pick && pick.planId);
    const chapterId = ds.chapterId || (pick && pick.chapterId) || '';
    if (!planId) return;
    const now = Date.now();
    const res = store.commit(function (s) { return engine.checkIn(s, planId, now, chapterId); });
    if (!res || !res.ok) {
      toast((res && res.msg) || copy.UI.pick.needTask);
      return;
    }
    toast(res.slots
      ? copy.UI.pick.checkinToastPrefix + res.slots.doneCount + '/' + res.slots.target
        + copy.UI.pick.checkinToastSuffix
      : copy.UI.pick.checkinToastPrefix + res.todayCount + copy.UI.pick.checkinToastSuffix);
    this.refresh(false);
  },

  // 开始任务：直接进这件任务所属的自创功法番茄钟，并记下来源以便一轮后回到这里。
  onStartTask: function () {
    const pick = this.data.pick;
    if (!pick) return;
    let url = '/pages/focus/focus?id=' + encodeURIComponent(pick.planId) + '&from=pick';
    if (pick.chapterId) url += '&chapterId=' + encodeURIComponent(pick.chapterId);
    wx.navigateTo({ url: url });
  },

  onOpenLog: function () {
    wx.navigateTo({ url: '/pages/focus-log/focus-log' });
  },

  onNewPlan: function () {
    wx.navigateTo({ url: '/pages/plan/plan' });
  },

  onEditPlan: function (event) {
    const id = event.currentTarget.dataset.planId;
    if (!id) return;
    wx.navigateTo({ url: '/pages/plan/plan?id=' + encodeURIComponent(id) });
  },

  onGoPlan: function (event) {
    const ds = event.currentTarget.dataset;
    const planId = ds.planId;
    const chapterId = ds.chapterId || '';
    if (!planId) return;
    const state = store.get();
    const plan = engine.focusPlanOf(state, planId);
    if (plan && plan.mode === 'checkin') {
      this.onCheckIn(event);
      return;
    }
    let url = '/pages/focus/focus?id=' + encodeURIComponent(planId) + '&from=pick';
    if (chapterId) url += '&chapterId=' + encodeURIComponent(chapterId);
    wx.navigateTo({ url: url });
  },

  onGoHelp: function () {
    wx.navigateTo({ url: nav.helpUrl('pick') });
  },
});
