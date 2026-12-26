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

// 本页是「洞天宝库」：顶栏山水、功法收藏与自创传承两张读数卡、正在参悟主卡与功法典藏双列卡。
// 已持功法整张卡可点，点哪门进哪门静室；自创传承读数卡跳往独立的自创功法页。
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
    },
    ov: null,
    cards: [],
    pinned: null,
    learnedCount: 0,
    ownCount: 0,
    allLabel: '',
    showAll: false,
    filterTier: 'all',
    showFilter: false,
    filterOptions: [],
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

    const focus = state.focus || { plans: [], logs: [] };
    const ownCount = Array.isArray(focus.plans) ? focus.plans.length : 0;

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

    this._allCards = allCards;
    let tier = this.data.filterTier;
    if (!filterOptions.some(function (o) { return o.key === tier; })) tier = 'all';
    this.setData({
      ov: ov,
      pinned: pinned,
      learnedCount: learned.length,
      ownCount: ownCount,
      filterOptions: filterOptions,
      filterTier: tier,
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
    if (event.currentTarget.dataset.target === 'own') {
      wx.navigateTo({ url: '/pages/own/own' });
      return;
    }
    if (wx.pageScrollTo) {
      wx.pageScrollTo({ selector: '#bag-tomes', duration: 220, fail: function () {} });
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

  // 分享落在背包页本身：接住的人第一眼看到的就是自己手上有哪些功法。
  onShareAppMessage: function () { return share.page(copy.SHARE.skills, '/pages/skills/skills'); },
  onShareTimeline: function () { return share.pageTimeline(copy.SHARE.skills); },
});
