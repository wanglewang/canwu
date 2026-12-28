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

// 推荐理由：引擎给代码，这里拼成一句话。句子要说清为什么这一件排到了当前位置，
// 这样才能和「还可以尝试」里的其他事项比较，决定要不要换；推荐只说明现状，不写催促或逾期。
function reasonTextOf(rec) {
  let text;
  if (rec.reason === 'inProgress') {
    text = copy.UI.pick.reasonInProgressPrefix + (rec.progressText || rec.bigText) + copy.UI.pick.reasonInProgressSuffix;
  }
  else if (rec.reason === 'done') return copy.UI.pick.reasonDone;
  else if (rec.reason === 'pomoAgain') return copy.UI.pick.reasonPomoAgain;
  else if (rec.reason === 'dueTime') {
    text = copy.UI.pick.reasonDueTimePrefix + rec.slotTime + copy.UI.pick.reasonDueTimeSuffix;
  }
  else if (rec.reason === 'laterTime') {
    text = copy.UI.pick.reasonLaterTimePrefix + rec.slotTime + copy.UI.pick.reasonLaterTimeSuffix;
  }
  else if (rec.reason === 'any') return copy.UI.pick.reasonAny;
  else if (rec.reason === 'never') return copy.UI.pick.reasonNever;
  else if (rec.reason === 'waiting') return copy.UI.pick.reasonWaiting;
  else if (rec.reason === 'passedTime') return copy.UI.pick.reasonPassedTime;
  else if (rec.reason === 'early') return copy.UI.pick.reasonEarly;
  
  else if (rec.reason === 'cycleRest') return copy.UI.pick.reasonCycleRest;
  else if (rec.reason === 'offDay') return copy.UI.pick.reasonOffDay;
  else if (rec.reason === 'expired') return copy.UI.pick.reasonExpired;
  else if (rec.reason === 'longAgo') {
    text = copy.UI.pick.reasonLongAgoPrefix + rec.days + copy.UI.pick.reasonLongAgoSuffix;
  }
  else text = copy.UI.pick.reasonFree;
  // 标记了优先或放后的章节，把标记写进理由：前者解释为什么越过了其他档，后者说明为什么靠后。
  if (rec.priority === 'high') text += copy.UI.pick.reasonPriorityHigh;
  else if (rec.priority === 'low') text += copy.UI.pick.reasonPriorityLow;
  return text;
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

  // 自创功法清单里的一行：频率、今日计量进度与去修行入口。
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
    return {
      id: u.unitId,
      planId: u.plan.id,
      chapterId: u.chapterId,
      title: u.label,
      scheduleText: engine.scheduleText(u.schedule),
      metaText: isCheckin
        ? engine.measureProgressText(progress) + nextText
        : engine.chapterFocusMin(u.plan, u.chapter) + copy.UI.pick.minUnit,
      isCheckin: isCheckin,
      actionText: isCheckin ? copy.UI.pick.planCheckin : copy.UI.pick.startTask,
      done: isCheckin ? progress.complete : !!prog.doneIds[u.unitId],
      paused: !!u.paused,
      priorityText: u.priority === 'high' ? copy.UI.pick.priorityHighTag
        : (u.priority === 'low' ? copy.UI.pick.priorityLowTag : ''),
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
      progressText: item.progressText || '',
      priority: item.priority || 'normal',
      isCheckin: item.isCheckin,
      actionText: item.isCheckin ? copy.UI.pick.planCheckin : copy.UI.pick.startTask,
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

  // 开始修行或打卡：一律进专注详情页，番茄钟与打卡共用同一条进入路径。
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

  // 清单、主卡与可尝试事项共用：点任意一件都进专注详情页，打卡与番茄钟走同一条路径。
  onGoPlan: function (event) {
    const ds = event.currentTarget.dataset;
    const planId = ds.planId;
    const chapterId = ds.advanceId || ds.chapterId || '';
    if (!planId) return;
    let url = '/pages/focus/focus?id=' + encodeURIComponent(planId) + '&from=pick';
    if (chapterId) url += '&chapterId=' + encodeURIComponent(chapterId);
    wx.navigateTo({ url: url });
  },

  onGoHelp: function () {
    wx.navigateTo({ url: nav.helpUrl('pick') });
  },
});
