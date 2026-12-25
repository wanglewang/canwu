'use strict';

// 今日修行：候选直接取自玩家自己建的自创功法（独立执行按章节、顺序执行按整门功法），
// 不设任务池，也不把没做完的事情当成逾期或欠账。推荐先分三档（继续修行、开启修行、自由探索），
// 每档里再按积累空间、偏好、多久没做与计划日期排序，一次给出一件主推荐与几件还可以尝试的。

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

// 推荐理由：引擎给代码，这里拼成一句话。推荐只说明为什么现在合适，不写催促或逾期。
function reasonTextOf(rec) {
  if (rec.reason === 'inProgress') {
    return copy.UI.pick.reasonInProgressPrefix + rec.bigText + copy.UI.pick.reasonInProgressSuffix;
  }
  if (rec.reason === 'done') return copy.UI.pick.reasonDone;
  if (rec.reason === 'pomoAgain') return copy.UI.pick.reasonPomoAgain;
  if (rec.reason === 'dueTime') {
    return copy.UI.pick.reasonDueTimePrefix + rec.slotTime + copy.UI.pick.reasonDueTimeSuffix;
  }
  if (rec.reason === 'laterTime') {
    return copy.UI.pick.reasonLaterTimePrefix + rec.slotTime + copy.UI.pick.reasonLaterTimeSuffix;
  }
  if (rec.reason === 'any') return copy.UI.pick.reasonAny;
  if (rec.reason === 'never') return copy.UI.pick.reasonNever;
  if (rec.reason === 'waiting') return copy.UI.pick.reasonWaiting;
  if (rec.reason === 'passedTime') return copy.UI.pick.reasonPassedTime;
  if (rec.reason === 'early') return copy.UI.pick.reasonEarly;
  if (rec.reason === 'offDay') return copy.UI.pick.reasonOffDay;
  if (rec.reason === 'expired') return copy.UI.pick.reasonExpired;
  if (rec.reason === 'longAgo') {
    return copy.UI.pick.reasonLongAgoPrefix + rec.days + copy.UI.pick.reasonLongAgoSuffix;
  }
  return copy.UI.pick.reasonFree;
}

Page({
  data: {
    themeTone: 'light',
    copy: copy.UI,
    plans: [],
    planCount: 0,
    pick: null,
    others: [],
    todayGain: 0,
    todayText: '',
    todayItems: [],
  },

  // 把所有功法展开成调度单元：独立执行的章节各算一件，顺序执行的功法整体算一件。
  allUnits: function (state) {
    const plans = state && state.focus && Array.isArray(state.focus.plans) ? state.focus.plans : [];
    const out = [];
    for (let i = 0; i < plans.length; i += 1) {
      const us = engine.scheduleUnits(plans[i]);
      for (let j = 0; j < us.length; j += 1) out.push(us[j]);
    }
    return out;
  },

  // 由今日已做列表与计量规则拼出每个调度单元今天记了多少、是否算「今天已达标」；
  // 设了每日时刻点的单元另按时刻点槽位对账，供自创功法清单显示。
  todayProgress: function (units, today) {
    const state = store.get();
    const logs = state && state.focus && Array.isArray(state.focus.logs) ? state.focus.logs : [];
    const byId = {};
    for (let i = 0; i < units.length; i += 1) byId[units[i].unitId] = units[i];
    const counts = {};
    const doneIds = {};
    const slots = {};
    const measures = {};
    const now = Date.now();
    for (let i = 0; i < units.length; i += 1) {
      const u = units[i];
      if (u.mode !== 'checkin') continue;
      const filter = u.strictChapter ? u.chapterId : undefined;
      const prog = engine.measureProgress(u.measure, logs, now, u.plan.id, filter);
      measures[u.unitId] = prog;
      counts[u.unitId] = prog.total;
      doneIds[u.unitId] = prog.complete;
      const s = engine.scheduleSlots(u.schedule, logs, now, u.plan.id, filter);
      if (s) slots[u.unitId] = s;
    }
    for (let i = 0; i < today.list.length; i += 1) {
      const l = today.list[i];
      if (l.kind === 'checkin') continue;
      const uid = l.unitId || l.taskId;
      if (byId[uid]) doneIds[uid] = true;
    }
    return { counts: counts, doneIds: doneIds, slots: slots, measures: measures };
  },

  onLoad: function () {
    pageTheme.syncPage(this);
    // 这一轮已经作为主卡或可尝试项看过的调度单元：换一个时先避开，都看过了再从头轮。
    this.shownIds = [];
    this.refresh(true);
  },

  onShow: function () {
    pageTheme.syncPage(this);
    this.refresh(true);
  },

  // 自创功法清单里的一行：频率、今日计量进度与去练入口。
  buildUnitView: function (u, prog) {
    const s = prog.slots[u.unitId];
    const m = prog.measures[u.unitId];
    const isCheckin = u.mode === 'checkin';
    const measure = u.measure || engine.normalizeMeasure(null);
    const progress = m || engine.measureProgress(measure, [], Date.now(), u.plan.id,
      u.strictChapter ? u.chapterId : undefined);
    const nextText = s && !s.complete && s.nextTime >= 0
      ? ' · ' + copy.UI.pick.reasonLaterTimePrefix + hhmm(s.nextTime)
      : '';
    const direct = isCheckin && measure.recordMode === 'count';
    return {
      id: u.unitId,
      planId: u.plan.id,
      chapterId: u.chapterId,
      title: u.label,
      scheduleText: engine.scheduleText(u.schedule),
      metaText: isCheckin
        ? engine.measureProgressText(progress) + nextText
        : u.plan.focusMin + copy.UI.pick.minUnit,
      isCheckin: isCheckin,
      actionText: isCheckin
        ? (direct ? copy.UI.pick.startCheckin : copy.UI.pick.recordValue)
        : copy.UI.pick.startTask,
      done: isCheckin ? progress.complete : !!prog.doneIds[u.unitId],
      paused: !!u.paused,
    };
  },

  // 自创功法清单统一成组卡：功法一行，调度单元在行下按列表逐行列出，
  // 只有一个单元的功法也占一条子项，点子项才去记录或计时；章节设置仍到编辑页里改。
  buildPlanView: function (plan, prog, logs) {
    const us = engine.scheduleUnits(plan);
    const self = this;
    const cur = engine.currentChapter(plan, logs || []);
    const children = us.map(function (u) {
      const v = self.buildUnitView(u, prog);
      v.title = u.chapter ? u.chapter.title
        : (cur && cur.chapter ? cur.chapter.title : u.label);
      return v;
    });
    const execLabel = engine.executionModeOf(plan) === 'independent'
      ? copy.UI.plan.execIndependent : copy.UI.plan.execSequential;
    return {
      id: plan.id,
      planId: plan.id,
      chapterId: '',
      group: true,
      title: plan.name,
      paused: !!plan.paused,
      metaText: execLabel + ' · '
        + copy.UI.pick.groupCountPrefix + us.length + copy.UI.pick.groupCountSuffix,
      chapters: children,
    };
  },

  // 把引擎返回的推荐项收成页面视图：只带要显示的字，不把整份进度塞进 setData。
  toRecView: function (item) {
    const tierText = item.tier === 'continue'
      ? copy.UI.pick.tierContinue
      : (item.tier === 'start' ? copy.UI.pick.tierStart : copy.UI.pick.tierExplore);
    const direct = item.isCheckin && item.recordMode === 'count';
    return {
      id: item.unitId,
      planId: item.planId,
      chapterId: item.chapterId,
      advanceChapterId: item.advanceChapterId,
      title: item.title,
      chapterText: item.chapterText,
      bigText: item.bigText,
      scheduleText: item.scheduleText,
      tier: item.tier,
      tierText: tierText,
      reasonText: reasonTextOf(item),
      isCheckin: item.isCheckin,
      direct: direct,
      actionText: item.isCheckin
        ? (direct ? copy.UI.pick.startCheckin : copy.UI.pick.recordValue)
        : copy.UI.pick.startTask,
      done: item.complete,
    };
  },

  // 重新算一次推荐：默认清掉「换一个」的排除表，按当前进度给出新的主推荐与可尝试事项。
  refresh: function (resetShown) {
    const state = store.get();
    const now = Date.now();
    const self = this;
    const rawPlans = state && state.focus && Array.isArray(state.focus.plans) ? state.focus.plans : [];
    const units = this.allUnits(state);
    const today = engine.pickToday(state, now);
    const prog = this.todayProgress(units, today);
    if (resetShown !== false) this.shownIds = [];
    if (!this.shownIds) this.shownIds = [];
    const rec = engine.recommendPractice(state, { now: now, exclude: this.shownIds });
    let pick = null;
    const others = [];
    if (rec.ok) {
      pick = this.toRecView(rec.primary);
      for (let i = 0; i < rec.others.length; i += 1) others.push(this.toRecView(rec.others[i]));
      this.shownIds = [rec.primary.unitId];
    }
    const todayItems = today.list.map(function (l) {
      return {
        id: l.id,
        title: l.title,
        metaText: l.kind === 'checkin'
          ? clockOf(l.at) + ' · ' + copy.UI.pick.checkinToastPrefix + l.actualValue + ' ' + l.unit
          : clockOf(l.at) + ' · ' + l.minutes + copy.UI.pick.minUnit,
      };
    });
    let todayText = copy.UI.pick.todayCountPrefix + today.tasks + copy.UI.pick.todayCountMid
      + today.minutes + copy.UI.pick.todayCountSuffix;
    if (today.checkins > 0) {
      todayText += copy.UI.pick.todayCheckinPrefix + today.checkins + copy.UI.pick.todayCheckinSuffix;
    }
    this.setData({
      plans: rawPlans.map(function (p) { return self.buildPlanView(p, prog, state.focus.logs); }),
      planCount: rawPlans.length,
      pick: pick,
      others: others,
      todayGain: today.rounds,
      todayItems: todayItems,
      todayText: todayText,
    });
  },

  // 换一个：从还没看过的候选里重挑一件主推荐，可尝试事项随之刷新。
  onReroll: function () {
    const state = store.get();
    const cur = this.data.pick;
    const rec = engine.recommendPractice(state, {
      now: Date.now(),
      exclude: this.shownIds,
      avoid: cur ? cur.id : '',
    });
    if (!rec.ok) { toast(copy.UI.pick.needTask); return; }
    if (cur && rec.primary.unitId === cur.id) { toast(copy.UI.pick.onlyOne); return; }
    const self = this;
    this.shownIds.push(rec.primary.unitId);
    this.setData({
      pick: this.toRecView(rec.primary),
      others: rec.others.map(function (x) { return self.toRecView(x); }),
    });
  },

  // 把这一笔写进存档并提示结果；计数打卡直接记 1，按实际量或只记数值的先经 onCheckIn 弹框输入。
  commitCheckIn: function (planId, chapterId, value) {
    const now = Date.now();
    const res = store.commit(function (s) { return engine.checkIn(s, planId, now, chapterId, value); });
    if (!res || !res.ok) {
      toast((res && res.msg) || copy.UI.pick.needTask);
      return false;
    }
    toast(copy.UI.pick.checkinToastPrefix + res.log.actualValue + ' ' + res.unit
      + copy.UI.pick.checkinToastMid + engine.measureProgressText(res.progress));
    this.refresh(true);
    return true;
  },

  // 记录：按计量规则落一笔，不进倒计时；需要实际值或数值的先弹出输入框。
  onCheckIn: function (event) {
    const ds = event && event.currentTarget && event.currentTarget.dataset ? event.currentTarget.dataset : {};
    const pick = this.data.pick;
    const fromList = !!ds.planId;
    const planId = ds.planId || (pick && pick.planId);
    const chapterId = fromList ? (ds.chapterId || '') : ((pick && pick.chapterId) || '');
    if (!planId) return;
    const plan = engine.focusPlanOf(store.get(), planId);
    if (!plan) return;
    const u = engine.unitOf(plan, chapterId);
    const measure = u ? u.measure : engine.normalizeMeasure(plan.measure);
    if (measure.recordMode === 'count') {
      this.commitCheckIn(planId, chapterId, 1);
      return;
    }
    const self = this;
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
        self.commitCheckIn(planId, chapterId, v);
      },
    });
  },

  // 开始修行：进入这门功法（或这一章）的番茄钟，并记下来源以便一轮后回到这里。
  onStartTask: function () {
    const pick = this.data.pick;
    if (!pick) return;
    const chapterId = pick.advanceChapterId || pick.chapterId || '';
    let url = '/pages/focus/focus?id=' + encodeURIComponent(pick.planId) + '&from=pick';
    if (chapterId) url += '&chapterId=' + encodeURIComponent(chapterId);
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

  // 点打卡行记一笔，点番茄钟行进对应倒计时；清单、主卡与可尝试事项共用。
  onGoPlan: function (event) {
    const ds = event.currentTarget.dataset;
    const planId = ds.planId;
    const chapterId = ds.chapterId || '';
    const advanceId = ds.advanceId || chapterId;
    if (!planId) return;
    const state = store.get();
    const plan = engine.focusPlanOf(state, planId);
    const u = plan ? engine.unitOf(plan, chapterId || advanceId || '') : null;
    if (u && u.mode === 'checkin') {
      this.onCheckIn(event);
      return;
    }
    let url = '/pages/focus/focus?id=' + encodeURIComponent(planId) + '&from=pick';
    if (advanceId) url += '&chapterId=' + encodeURIComponent(advanceId);
    wx.navigateTo({ url: url });
  },

  onGoHelp: function () {
    wx.navigateTo({ url: nav.helpUrl('pick') });
  },
});
