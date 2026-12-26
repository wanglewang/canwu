'use strict';

const pageTheme = require('../../utils/theme.js');
const store = require('../../utils/store.js');
const engine = require('../../utils/game.js');
const copy = require('../../data/copy.js');
const nav = require('../../data/navigation.js');
const assetHost = require('../../utils/asset-host.js');

// 自创功法：从洞天宝库迁出的独立页面，承接新建入口、已建功法清单、
// 章节目录面板与今日修行 / 专注记录 / 修行日志三个快捷入口。
// 清单按功法成组：所有功法都只显示功法卡本身，点卡弹出章节目录，
// 章节明细与列表在今日修行页的自创功法清单里看。
Page({
  data: {
    themeTone: 'light',
    art: {
      meditate: assetHost.bag('meditate'),
    },
    ownPlans: [],
    chapterSheet: null,
    quickItems: [],
    copy: copy.UI,
  },

  onLoad: function () {
    pageTheme.syncPage(this);
    this.listener = this.refresh.bind(this);
    store.subscribe(this.listener);
    this.refresh();
  },

  onShow: function () {
    pageTheme.syncPage(this);
    this.refresh();
  },

  onUnload: function () { store.unsubscribe(this.listener); },

  refresh: function () {
    const state = store.get();
    const focus = state.focus || { plans: [], logs: [] };
    const focusPlans = Array.isArray(focus.plans) ? focus.plans : [];
    const focusLogs = Array.isArray(focus.logs) ? focus.logs : [];
    const lastRunAt = {};
    for (let i = 0; i < focusLogs.length; i += 1) {
      const l = focusLogs[i];
      if (!l || !l.planId) continue;
      const at = Number(l.endedAt) || Number(l.startedAt) || 0;
      if (!lastRunAt[l.planId] || at > lastRunAt[l.planId]) lastRunAt[l.planId] = at;
    }
    const lastUnitAt = {};
    for (let i = 0; i < focusLogs.length; i += 1) {
      const l = focusLogs[i];
      if (!l || !l.planId) continue;
      const owner = engine.focusPlanOf(state, l.planId);
      const u = owner ? engine.unitOf(owner, l.chapterId || '') : null;
      if (!u) continue;
      const at = Number(l.endedAt) || Number(l.startedAt) || 0;
      if (!lastUnitAt[u.unitId] || at > lastUnitAt[u.unitId]) lastUnitAt[u.unitId] = at;
    }
    const ownViews = [];
    for (let i = 0; i < focusPlans.length; i += 1) {
      const p = focusPlans[i];
      const us = engine.scheduleUnits(p);
      if (!us.length) continue;
      const createdAt = Number(p.createdAt) || 0;
      let lastAt = lastRunAt[p.id] || 0;
      for (let j = 0; j < us.length; j += 1) {
        const at = lastUnitAt[us[j].unitId] || 0;
        if (at > lastAt) lastAt = at;
      }
      const execLabel = engine.executionModeOf(p) === 'independent'
        ? copy.UI.plan.execIndependent : copy.UI.plan.execSequential;
      ownViews.push({
        id: p.id,
        planId: p.id,
        chapterId: '',
        group: true,
        name: p.name,
        paused: !!p.paused,
        metaText: (p.paused ? copy.UI.pick.pausedTag + ' · ' : '')
          + execLabel + ' · '
          + copy.UI.pick.groupCountPrefix + us.length + copy.UI.pick.groupCountSuffix,
        lastAt: lastAt,
        createdAt: createdAt,
      });
    }
    ownViews.sort(function (a, b) {
      if (a.lastAt !== b.lastAt) return b.lastAt - a.lastAt;
      return b.createdAt - a.createdAt;
    });

    // 快捷功能三格：任务推荐有可做功法时亮红点；另两格直达专注记录与修行日志。
    const quickItems = [
      {
        key: 'pick', icon: 'icon-quest', name: copy.UI.pick.name,
        sub: copy.UI.bagPage.quickPickSub, dot: focusPlans.length > 0,
      },
      {
        key: 'focusLog', icon: 'icon-focus', name: copy.UI.bagPage.quickFocusLog,
        sub: copy.UI.bagPage.quickFocusLogSub, dot: false,
      },
      {
        key: 'log', icon: 'icon-log', name: copy.UI.bagPage.quickLog,
        sub: copy.UI.bagPage.quickLogSub, dot: false,
      },
    ];

    this.setData({ ownPlans: ownViews, quickItems: quickItems });
  },

  onGoHelp: function () { wx.navigateTo({ url: nav.helpUrl('own') }); },
  onNewPlan: function () { wx.navigateTo({ url: '/pages/plan/plan' }); },
  noop: function () {},

  // 自创清单点打卡类功法：计数打卡直接记 1，按实际量或只记数值的先弹框填数量。
  recordOwn: function (planId, chapterId) {
    const plan = engine.focusPlanOf(store.get(), planId);
    if (!plan) return;
    const u = engine.unitOf(plan, chapterId);
    const measure = u ? u.measure : engine.normalizeMeasure(plan.measure);
    if (measure.recordMode === 'count') {
      this.commitOwn(planId, chapterId, 1);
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
          wx.showToast({ title: copy.UI.pick.recordInvalid, icon: 'none' });
          return;
        }
        self.commitOwn(planId, chapterId, v);
      },
    });
  },

  commitOwn: function (planId, chapterId, value) {
    const now = Date.now();
    const res = store.commit(function (s) { return engine.checkIn(s, planId, now, chapterId, value); });
    if (!res || !res.ok) {
      wx.showToast({ title: (res && res.msg) || copy.UI.pick.needTask, icon: 'none' });
      return;
    }
    wx.showToast({
      title: copy.UI.pick.checkinToastPrefix + res.log.actualValue + ' ' + res.unit
        + copy.UI.pick.checkinToastMid + engine.measureProgressText(res.progress),
      icon: 'none',
    });
    this.refresh();
  },

  // 点某一件去记录或计时：打卡单元直接记一笔，番茄单元进倒计时页。
  openUnit: function (planId, chapterId) {
    const plan = engine.focusPlanOf(store.get(), planId);
    const u = plan ? engine.unitOf(plan, chapterId || '') : null;
    if (u && u.mode === 'checkin') {
      this.recordOwn(planId, chapterId);
      return;
    }
    let url = '/pages/focus/focus?id=' + encodeURIComponent(planId);
    if (chapterId) url += '&chapterId=' + encodeURIComponent(chapterId);
    wx.navigateTo({ url: url });
  },

  // 独立执行多章的功法没有唯一的一件可做：在页内弹出底部面板列出各章，
  // 点一章直接去记录或计时，末项留给编辑功法，不直接跳编辑页。
  onPickChapter: function (planId) {
    const state = store.get();
    const plan = engine.focusPlanOf(state, planId);
    if (!plan) return;
    const us = engine.scheduleUnits(plan);
    if (!us.length) return;
    const logs = state && state.focus && Array.isArray(state.focus.logs) ? state.focus.logs : [];
    const now = Date.now();
    const items = us.map(function (u) {
      const isCheckin = u.mode === 'checkin';
      let meta = '';
      if (isCheckin) {
        const measure = engine.normalizeMeasure(u.measure);
        const prog = engine.measureProgress(measure, logs, now, plan.id,
          u.strictChapter ? u.chapterId : undefined);
        const slots = engine.scheduleSlots(u.schedule, logs, now, plan.id,
          u.strictChapter ? u.chapterId : undefined);
        const nextText = slots && !slots.complete && slots.nextTime >= 0
          ? ' · 下一次 ' + Math.floor(slots.nextTime / 60) + ':' + ('0' + slots.nextTime % 60).slice(-2)
          : '';
        meta = engine.measureProgressText(prog) + nextText;
      } else {
        meta = plan.focusMin + copy.UI.pick.minUnit;
      }
      const cur = engine.currentChapter(plan, logs);
      const itemName = u.chapter ? u.chapter.title
        : (cur && cur.chapter ? cur.chapter.title : u.label);
      return {
        id: u.unitId,
        chapterId: u.chapterId || '',
        name: itemName,
        metaText: (u.paused ? copy.UI.pick.pausedTag + ' · ' : '')
          + engine.scheduleText(u.schedule) + ' · ' + meta,
      };
    });
    const execLabel = engine.executionModeOf(plan) === 'independent'
      ? copy.UI.plan.execIndependent : copy.UI.plan.execSequential;
    this.setData({
      chapterSheet: {
        planId: plan.id,
        name: plan.name,
        metaText: execLabel + ' · '
          + copy.UI.pick.groupCountPrefix + us.length + copy.UI.pick.groupCountSuffix,
        items: items,
      },
    });
  },

  onCloseChapterSheet: function () {
    if (!this.data.chapterSheet) return;
    this.setData({ chapterSheet: null });
  },

  onSheetPick: function (event) {
    const sheet = this.data.chapterSheet;
    if (!sheet) return;
    const chapterId = event.currentTarget.dataset.id || '';
    this.setData({ chapterSheet: null });
    this.openUnit(sheet.planId, chapterId);
  },

  onSheetEdit: function () {
    const sheet = this.data.chapterSheet;
    if (!sheet) return;
    this.setData({ chapterSheet: null });
    wx.navigateTo({ url: '/pages/plan/plan?id=' + encodeURIComponent(sheet.planId) });
  },

  onOpenPlan: function (event) {
    const ds = event.currentTarget.dataset;
    const planId = ds.planId || ds.id;
    const chapterId = ds.chapterId || '';
    if (!planId) return;
    if (ds.group) {
      this.onPickChapter(planId);
      return;
    }
    this.openUnit(planId, chapterId);
  },

  onOpenQuick: function (event) {
    const key = event.currentTarget.dataset.key;
    if (key === 'pick') { wx.navigateTo({ url: '/pages/pick/pick' }); return; }
    if (key === 'focusLog') { wx.navigateTo({ url: '/pages/focus-log/focus-log' }); return; }
    if (key === 'log') { wx.navigateTo({ url: '/pages/log/log' }); }
  },
});
