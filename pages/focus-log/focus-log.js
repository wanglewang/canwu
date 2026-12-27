'use strict';

// 专注记录页：按本地日分组，列出这门功法（或全部）每一轮的主题与笔记。
// 每次渲染 50 条，配合存档 300 条的上限分段加载。

const pageTheme = require('../../utils/theme.js');
const store = require('../../utils/store.js');
const engine = require('../../utils/game.js');
const nav = require('../../data/navigation.js');
const copy = require('../../data/copy.js');

const PAGE_SIZE = 50;

function pad2(n) { return n < 10 ? '0' + n : '' + n; }

function dayLabel(key, today, yesterday) {
  if (key === today) return copy.UI.focusLog.today;
  if (key === yesterday) return copy.UI.focusLog.yesterday;
  const parts = key.split('-');
  return Number(parts[0]) + ' 年 ' + Number(parts[1]) + ' 月 ' + Number(parts[2]) + ' 日';
}

function dayBefore(key) {
  const parts = key.split('-');
  const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]), 12, 0, 0);
  d.setDate(d.getDate() - 1);
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}

function todayKeyOf(ts) {
  const d = new Date(ts);
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}

function minutesText(focusedSec) {
  const sec = Math.max(0, Number(focusedSec) || 0);
  if (sec <= 0) return '0 ' + copy.UI.focusLog.minutesUnit;
  if (sec < 60) return copy.UI.focusLog.underMinute;
  return Math.round(sec / 60) + ' ' + copy.UI.focusLog.minutesUnit;
}

Page({
  data: {
    themeTone: 'light',
    copy: copy.UI,
    groups: [],
    remaining: 0,
  },

  onLoad: function (query) {
    pageTheme.syncPage(this);
    this.planId = query && query.id ? decodeURIComponent(query.id) : '';
    this.shown = PAGE_SIZE;
    this.openIds = {};
    this.allGroups = [];
    this.totalCount = 0;
    this.build();
  },

  onShow: function () {
    pageTheme.syncPage(this);
    if (this.allGroups) this.build();
  },

  build: function () {
    const state = store.get();
    const focus = state.focus || { plans: [], logs: [] };
    const all = Array.isArray(focus.logs) ? focus.logs : [];
    const logs = [];
    for (let i = 0; i < all.length; i += 1) {
      const l = all[i];
      if (!l) continue;
      if (this.planId && l.planId !== this.planId) continue;
      logs.push(l);
    }
    logs.sort(function (a, b) {
      const d = (Number(b.startedAt) || 0) - (Number(a.startedAt) || 0);
      if (d !== 0) return d;
      return (Number(b.endedAt) || 0) - (Number(a.endedAt) || 0);
    });
    const planById = {};
    const focusPlans = Array.isArray(focus.plans) ? focus.plans : [];
    for (let i = 0; i < focusPlans.length; i += 1) planById[focusPlans[i].id] = focusPlans[i];
    const now = Date.now();
    const today = todayKeyOf(now);
    const yesterday = dayBefore(today);
    const groupMap = {};
    const order = [];
    for (let i = 0; i < logs.length; i += 1) {
      const l = logs[i];
      const key = l.dayKey || todayKeyOf(Number(l.startedAt) || now);
      if (!groupMap[key]) {
        groupMap[key] = { key: key, label: dayLabel(key, today, yesterday), sec: 0, count: 0, items: [] };
        order.push(key);
      }
      const g = groupMap[key];
      const isCheckin = l.kind === 'checkin';
      g.sec += Math.max(0, Number(l.focusedSec) || 0);
      if (isCheckin) g.count += 1;
      const startedAt = Number(l.startedAt) || 0;
      const d = new Date(startedAt);
      const plan = planById[l.planId];
      let itemTitle = l.chapterTitle || l.planName || '';
      if (plan && l.chapterId && Array.isArray(plan.chapters)) {
        for (let k = 0; k < plan.chapters.length; k += 1) {
          const c = plan.chapters[k];
          if (c.id === l.chapterId && engine.executionModeOf(plan) === 'independent') {
            itemTitle = plan.name + ' · ' + c.title;
            break;
          }
        }
      }
      const checkinValue = (Number(l.actualValue) > 0 ? Number(l.actualValue) : 1)
        + ' ' + (l.unit || '次');
      g.items.push({
        id: l.id,
        isCheckin: isCheckin,
        time: pad2(d.getHours()) + ':' + pad2(d.getMinutes()),
        sceneLabel: isCheckin ? copy.UI.plan.modeCheckin : engine.sceneLabel(l.scene),
        chapterTitle: itemTitle,
        minutesText: isCheckin
          ? copy.UI.focusLog.checkinPrefix + checkinValue
          : minutesText(l.focusedSec),
        done: l.result === 'done',
        resultText: l.result === 'done'
          ? (l.makeup ? copy.UI.focusLog.makeupDone : copy.UI.focusLog.done)
          : copy.UI.focusLog.abandoned,
        theme: l.theme || '',
        note: l.note || '',
      });
    }
    order.sort(function (a, b) { return a < b ? 1 : (a > b ? -1 : 0); });
    this.allGroups = order.map(function (key) {
      const g = groupMap[key];
      let sumText = copy.UI.focusLog.daySumPrefix + Math.floor(g.sec / 60) + copy.UI.focusLog.daySumSuffix;
      if (g.count > 0) {
        sumText += copy.UI.focusLog.daySumCheckinPrefix + g.count + copy.UI.focusLog.daySumCheckinSuffix;
      }
      return {
        key: g.key,
        label: g.label,
        sumText: sumText,
        items: g.items,
      };
    });
    this.totalCount = logs.length;
    this.render();
  },

  render: function () {
    let left = Math.max(0, this.shown);
    const open = this.openIds;
    const groups = [];
    for (let i = 0; i < this.allGroups.length && left > 0; i += 1) {
      const g = this.allGroups[i];
      const slice = g.items.slice(0, left).map(function (it) {
        return {
          id: it.id,
          isCheckin: it.isCheckin,
          time: it.time,
          sceneLabel: it.sceneLabel,
          chapterTitle: it.chapterTitle,
          minutesText: it.minutesText,
          done: it.done,
          resultText: it.resultText,
          theme: it.theme,
          note: it.note,
          open: !!open[it.id],
        };
      });
      left -= slice.length;
      if (slice.length) {
        groups.push({ key: g.key, label: g.label, sumText: g.sumText, items: slice });
      }
    }
    this.setData({
      groups: groups,
      remaining: Math.max(0, this.totalCount - this.shown),
    });
  },

  onToggleLog: function (event) {
    const id = event.currentTarget.dataset.id;
    if (!id) return;
    if (this.openIds[id]) delete this.openIds[id];
    else this.openIds[id] = true;
    this.render();
  },

  onMore: function () {
    this.shown += PAGE_SIZE;
    this.render();
  },

  // 取消一条记错的打卡：二次确认后从日志里移除，进度与汇总随存档重算。
  onCancelCheckin: function (event) {
    const id = event.currentTarget.dataset.id;
    if (!id) return;
    const self = this;
    wx.showModal({
      title: copy.UI.focusLog.cancelTitle,
      content: copy.UI.focusLog.cancelBody,
      confirmText: copy.UI.focusLog.cancelConfirm,
      cancelText: copy.UI.focusLog.cancelKeep,
      success: function (r) {
        if (!r.confirm) return;
        const res = store.commit(function (s) { return engine.cancelCheckIn(s, id); });
        wx.showToast({
          title: (res && res.ok) ? copy.UI.focusLog.cancelDone
            : ((res && res.msg) || copy.UI.focusLog.cancelFail),
          icon: 'none',
          duration: 1600,
        });
        self.build();
      },
    });
  },

  onGoHelp: function () {
    wx.navigateTo({ url: nav.helpUrl('focus') });
  },
});
