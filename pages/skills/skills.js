'use strict';

const pageTheme = require('../../utils/theme.js');
const tabBar = require('../../utils/tab-bar.js');
const store = require('../../utils/store.js');
const engine = require('../../utils/game.js');
const copy = require('../../data/copy.js');
const nav = require('../../data/navigation.js');
const skillsData = require('../../data/skills.js');
const share = require('../../utils/share.js');
const navParams = require('../../utils/nav-params.js');
const assetHost = require('../../utils/asset-host.js');

function pad2(n) { return n < 10 ? '0' + n : '' + n; }

// 本页是「洞天宝库」：顶栏山水、功法收藏与自创传承两张读数卡、正在参悟主卡、
// 功法典藏双列卡、自创功法横幅与快捷功能。已持功法整张卡可点，点哪门进哪门静室。
//
// 书封只是视觉外衣，不是数据：同一门功法的书封与色调按 id 固定映射，
// 不随最近练过的顺序漂移（排序只动位置，不动这本书长什么样）。
// 品阶是书封与色彩的唯一规则：黄阶土金、玄阶青蓝、地阶翡翠、天阶紫金。
// 同一品阶内的两副书封（如黄阶的两本金色）按 id 固定取用，排序变动不会换皮。
const COVER_OF = {
  huang: ['goldstar', 'goldseal'],
  xuan: ['blue'],
  di: ['jade', 'bamboo'],
  tian: ['violet'],
};
const COVER_CYCLE = ['goldstar', 'blue', 'jade', 'violet'];
const TONE_OF_COVER = {
  goldstar: 'gold',
  goldseal: 'gold',
  blue: 'blue',
  jade: 'green',
  bamboo: 'green',
  violet: 'violet',
};
const TIER_TONE = { huang: 'gold', xuan: 'blue', di: 'green', tian: 'violet' };
const TIER_ORDER = ['huang', 'xuan', 'di', 'tian'];
const PAGE_SIZE = 6;

function coverOf(skill, index) {
  const pool = COVER_OF[skill.tierKey] || COVER_CYCLE;
  const id = String(skill.id || '');
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) hash = (hash * 31 + id.charCodeAt(i)) % 9973;
  const cover = pool[hash % pool.length] || COVER_CYCLE[index % COVER_CYCLE.length];
  return {
    cover: cover,
    tone: TIER_TONE[skill.tierKey] || TONE_OF_COVER[cover] || 'green',
  };
}

Page({
  data: {
    themeTone: 'light',
    // 页头山水、主卡书卷、自创横幅打坐像走云端素材，地址由 asset-host 统一拼。
    art: {
      landscape: assetHost.bag('landscape'),
      heroBook: assetHost.bag('hero-book'),
      meditate: assetHost.bag('meditate'),
    },
    ov: null,
    cards: [],
    pinned: null,
    learnedCount: 0,
    ownCount: 0,
    ownPlans: [],
    chapterSheet: null,
    allLabel: '',
    showAll: false,
    filterTier: 'all',
    showFilter: false,
    filterOptions: [],
    quickItems: [],
    copy: copy.UI,
  },

  onLoad: function () {
    pageTheme.syncPage(this);
    tabBar.sync(this, 1);
    this.listener = this.refresh.bind(this);
    store.subscribe(this.listener);
    this.refresh();
  },

  // 指南页「去背包」可能带着旧的分区标记切过来；本页已不分分区，读完即清即可。
  onShow: function () {
    pageTheme.syncPage(this);
    tabBar.sync(this, 1);
    navParams.takeSkillsTab();
    this.refresh();
  },

  onUnload: function () { store.unsubscribe(this.listener); },

  refresh: function () {
    const state = store.get();
    const ov = engine.getOverview(state);
    const list = engine.getSkillList(state);
    const learned = list.filter(function (s) { return s.unlocked; });
    // 排序：最近练过的在前（三级顺序见 engine.orderLearned）。
    learned.sort(engine.orderLearned);
    const allCards = learned.map(function (s, i) {
      const book = coverOf(s, i);
      const metaText = s.rankName + ' · ' + s.percent + '%';
      return {
        id: s.id,
        cardName: s.name.split(skillsData.NAME_RULE.sep)[1] || s.name,
        tierLabel: s.tierLabel,
        tierKey: s.tierKey,
        metaText: metaText,
        percent: s.percent,
        cover: book.cover,
        coverUrl: assetHost.bag('cover-' + book.cover),
        tone: book.tone,
        // 进度条颜色也按品阶走，不随书封的色调另起一套。
        barTone: s.tierKey,
        current: false,
      };
    });

    // 品阶筛选项：只列本门已持里出现过的品阶，数量现算，不写死。
    const counts = {};
    const labels = {};
    allCards.forEach(function (c) {
      counts[c.tierKey] = (counts[c.tierKey] || 0) + 1;
      labels[c.tierKey] = c.tierLabel;
    });
    const filterOptions = [{ key: 'all', label: copy.UI.bagPage.filterAll, count: allCards.length }];
    TIER_ORDER.forEach(function (k) {
      if (counts[k]) filterOptions.push({ key: k, label: labels[k], count: counts[k] });
    });

    // 自创功法（番茄钟与打卡）：最近练过的在前，没练过的按创建时间倒序。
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
    const now = Date.now();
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
    // 列表按功法成组：一门功法一行，独立执行的章节收在功法行里当子项，
    // 不再把同一门功法的章节拆成互不相干的平级卡片。
    function unitView(u) {
      const p = u.plan;
      const isCheckin = u.mode === 'checkin';
      const st = engine.computeFocusStats(state, p.id, now);
      const chapterText = st.chapterCount > 0 && !u.chapterId
        ? '第 ' + (st.chapterIndex + 1) + ' / ' + st.chapterCount + ' 章 · '
        : '';
      const slotFilter = u.strictChapter ? u.chapterId : undefined;
      const measure = isCheckin ? engine.normalizeMeasure(u.measure) : null;
      const prog = isCheckin
        ? engine.measureProgress(measure, focusLogs, now, p.id, slotFilter) : null;
      const slots = isCheckin
        ? engine.scheduleSlots(u.schedule, focusLogs, now, p.id, slotFilter) : null;
      const nextText = slots && !slots.complete && slots.nextTime >= 0
        ? ' · 下一次 ' + pad2(Math.floor(slots.nextTime / 60)) + ':' + pad2(slots.nextTime % 60)
        : '';
      const meta = isCheckin
        ? engine.measureProgressText(prog) + nextText
        : chapterText + '累计 ' + st.done + ' 个番茄';
      return {
        id: u.unitId,
        planId: p.id,
        chapterId: u.chapterId,
        name: u.chapter ? u.chapter.title : u.label,
        metaText: (u.paused ? copy.UI.pick.pausedTag + ' · ' : '') + engine.scheduleText(u.schedule) + ' · ' + meta,
        paused: !!u.paused,
        lastAt: lastUnitAt[u.unitId] || lastRunAt[p.id] || 0,
      };
    }
    const ownViews = [];
    for (let i = 0; i < focusPlans.length; i += 1) {
      const p = focusPlans[i];
      const us = engine.scheduleUnits(p);
      if (!us.length) continue;
      const createdAt = Number(p.createdAt) || 0;
      if (us.length === 1) {
        const v = unitView(us[0]);
        v.name = us[0].label;
        v.createdAt = createdAt;
        ownViews.push(v);
        continue;
      }
      // 独立执行多章：背包里只显示功法卡本身，和其他功法同款，章节不铺进列表；
      // 点卡弹出章节目录，章节明细与列表在今日修行页的自创功法清单里看。
      let lastAt = lastRunAt[p.id] || 0;
      for (let j = 0; j < us.length; j += 1) {
        const at = lastUnitAt[us[j].unitId] || 0;
        if (at > lastAt) lastAt = at;
      }
      ownViews.push({
        id: p.id,
        planId: p.id,
        chapterId: '',
        group: true,
        name: p.name,
        paused: !!p.paused,
        metaText: (p.paused ? copy.UI.pick.pausedTag + ' · ' : '')
          + copy.UI.plan.execIndependent + ' · '
          + copy.UI.pick.groupCountPrefix + us.length + copy.UI.pick.groupCountSuffix,
        lastAt: lastAt,
        createdAt: createdAt,
      });
    }
    ownViews.sort(function (a, b) {
      if (a.lastAt !== b.lastAt) return b.lastAt - a.lastAt;
      return b.createdAt - a.createdAt;
    });

    // 置顶在练卡：认「最近真练过的那一门」。learned 已按 orderLearned 排好，
    // 首位带时间戳的就是刚碰过的那门；只有从没练过任何一门（lastAt 全 0）时才退回
    // engine.recommend 给个起手推荐。
    const rec = learned.length > 0 && learned[0].lastAt > 0 ? learned[0] : engine.recommend(state);
    let pinned = null;
    if (rec.id) {
      const rs = list.filter(function (s) { return s.id === rec.id; })[0];
      pinned = {
        id: rec.id,
        name: rec.name,
        tierLabel: rs ? rs.tierLabel : '',
        tierKey: rs ? rs.tierKey : 'huang',
        stageName: rec.rankName || '',
        percent: rec.percent || 0,
        qiCost: engine.practiceCostOf(state, rec.id),
      };
      // 典藏里的同一门不隐藏，补一个「参悟中」标记：收藏保持完整，玩家也能看出这是同一本。
      allCards.forEach(function (c) { c.current = c.id === pinned.id; });
    }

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

    this._allCards = allCards;
    let tier = this.data.filterTier;
    if (!filterOptions.some(function (o) { return o.key === tier; })) tier = 'all';
    this.setData({
      ov: ov,
      pinned: pinned,
      ownPlans: ownViews,
      learnedCount: learned.length,
      ownCount: focusPlans.length,
      filterOptions: filterOptions,
      filterTier: tier,
      quickItems: quickItems,
    });
    this.syncCards();
  },

  // 按当前品阶与展开状态，从全量卡里裁出可见卡片与「全部 N」字样。
  syncCards: function () {
    const all = this._allCards || [];
    const tier = this.data.filterTier;
    const filtered = tier === 'all'
      ? all
      : all.filter(function (c) { return c.tierKey === tier; });
    const cards = this.data.showAll ? filtered : filtered.slice(0, PAGE_SIZE);
    const opt = (this.data.filterOptions || []).filter(function (o) { return o.key === tier; })[0];
    const allLabel = tier === 'all'
      ? copy.UI.bagPage.allPrefix + all.length
      : (opt ? opt.label + ' ' + opt.count : '');
    this.setData({ cards: cards, allLabel: allLabel });
  },

  onStat: function (event) {
    const target = event.currentTarget.dataset.target === 'own' ? '#bag-own' : '#bag-tomes';
    if (wx.pageScrollTo) {
      wx.pageScrollTo({ selector: target, duration: 220, fail: function () {} });
    }
  },

  onToggleAll: function () {
    if (!this._allCards || this._allCards.length === 0) return;
    this.setData({ showAll: !this.data.showAll }, this.syncCards.bind(this));
  },

  onOpenFilter: function () { this.setData({ showFilter: true }); },
  onCloseFilter: function () { this.setData({ showFilter: false }); },
  onPickFilter: function (event) {
    const key = event.currentTarget.dataset.key;
    this.setData({ filterTier: key, showFilter: false, showAll: false }, this.syncCards.bind(this));
  },
  noop: function () {},

  // 已持卡片与置顶在练卡：直接进这一门的参悟页。
  openDetail: function (event) {
    this.goPractice(event.currentTarget.dataset.id);
  },

  goPractice: function (id) {
    navParams.setLastSkill(id);
    wx.navigateTo({ url: '/pages/practice/practice?skillId=' + id });
  },

  onCardAction: function (event) {
    this.goPractice(event.currentTarget.dataset.id);
  },

  onGoHelp: function () { wx.navigateTo({ url: nav.helpUrl('skills') }); },

  // 自创功法横幅：新建进编辑页；番茄钟进倒计时，打卡点一行直接记一次。
  onNewPlan: function () { wx.navigateTo({ url: '/pages/plan/plan' }); },
  // 背包自创列表点打卡类功法：计数打卡直接记 1，按实际量或只记数值的先弹框填数量。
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
        meta = engine.measureProgressText(prog);
      } else {
        meta = plan.focusMin + copy.UI.pick.minUnit;
      }
      return {
        id: u.unitId,
        chapterId: u.chapterId || '',
        name: u.chapter ? u.chapter.title : u.label,
        metaText: (u.paused ? copy.UI.pick.pausedTag + ' · ' : '')
          + engine.scheduleText(u.schedule) + ' · ' + meta,
      };
    });
    this.setData({
      chapterSheet: {
        planId: plan.id,
        name: plan.name,
        metaText: copy.UI.plan.execIndependent + ' · '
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

  // 分享落在背包页本身：接住的人第一眼看到的就是自己手上有哪些功法。
  onShareAppMessage: function () { return share.page(copy.SHARE.skills, '/pages/skills/skills'); },
  onShareTimeline: function () { return share.pageTimeline(copy.SHARE.skills); },
});
