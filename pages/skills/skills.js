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

Page({
  data: {
    themeTone: 'light',
    ov: null,
    tab: 'skills',
    cards: [],
    pinned: null,
    learnedCount: 0,
    ownCount: 0,
    ownPlans: [],
    pickSub: '',
    resItems: [],
    colItems: [],
    itemCount: 0,
    copy: copy.UI,
  },

  onLoad: function () {
    pageTheme.syncPage(this);
    tabBar.sync(this, 1);
    this.listener = this.refresh.bind(this);
    store.subscribe(this.listener);
    this.refresh();
  },

  // 别处（指南页）想让玩家落在哪个分区，切过来前经 navParams.setSkillsTab 写一次。
  // tab 页不能带 query，这是 switchTab 唯一的传参办法；读完即清，免得下次再进还停在那儿。
  onShow: function () {
    pageTheme.syncPage(this);
    tabBar.sync(this, 1);
    const want = navParams.takeSkillsTab();
    if (want) {
      this.setData({ tab: want }, this.refresh.bind(this));
      return;
    }
    this.refresh();
  },

  onUnload: function () { store.unsubscribe(this.listener); },

  // 背包两个分区：功法（已持 + 自创）/ 其他物品（资源 + 收藏）。
  // 藏经阁已经移到宗门六宫格，这里不再列未习得的功法。
  refresh: function () {
    const state = store.get();
    const ov = engine.getOverview(state);
    const list = engine.getSkillList(state);
    const learned = list.filter(function (s) { return s.unlocked; });
    // 排序：**最近练过的在前**（三级顺序见 engine.orderLearned）。
    // 列表的职责是「我手上有什么」，顺序就该按「我刚碰过谁」。
    learned.sort(engine.orderLearned);
    const cards = learned.map(function (s) {
      // 已持：只写「档位 + 进度」。整张卡可点，点哪门进哪门静室，不再单挂动作按钮；
      // 下一段的战力加成也不铺在列表里，战力明细与段位收益留在图鉴与结算里。
      const metaText = s.rankName + ' ' + s.percent + '%';
      return {
        id: s.id,
        // 列表只留正名（四到六字），不再重复一遍「心法 ·」。
        cardName: s.name.split(skillsData.NAME_RULE.sep)[1] || s.name,
        tierLabel: s.tierLabel,
        metaText: metaText,
        percent: s.percent,
        // 档位只分三档、颜色全走 tokens：未入门弱化 / 常规青玉 / 大成以上旧金。
        barTone: s.rankIndex === 0 ? 'imm-bar--dim' : (s.rankIndex >= 3 ? 'imm-bar--gold' : ''),
      };
    });
    // 自创功法（番茄钟）：最近练过的在前，没练过的按创建时间倒序。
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
    const ownPlans = focusPlans.map(function (p) {
      const st = engine.computeFocusStats(state, p.id, Date.now());
      const chapterText = st.chapterCount > 0
        ? '第 ' + (st.chapterIndex + 1) + ' / ' + st.chapterCount + ' 章 · '
        : '';
      return {
        id: p.id,
        name: p.name,
        metaText: chapterText + '累计 ' + st.done + ' 个番茄',
        lastAt: lastRunAt[p.id] || 0,
        createdAt: Number(p.createdAt) || 0,
      };
    });
    ownPlans.sort(function (a, b) {
      if (a.lastAt !== b.lastAt) return b.lastAt - a.lastAt;
      return b.createdAt - a.createdAt;
    });
    // 任务推荐：内置的一门自创功法，入口固定摆在自创小节最上面，副行报池子大小与今天做了几件。
    const pickTasks = engine.pickTasks(state);
    const pickToday = engine.pickToday(state, Date.now());
    const pickSub = pickTasks.length > 0
      ? copy.UI.pick.entrySubPrefix + pickTasks.length + copy.UI.pick.entrySubMid
        + pickToday.tasks + copy.UI.pick.entrySubSuffix
      : copy.UI.pick.entrySubEmpty;
    // 置顶在练卡：认「最近真练过的那一门」。learned 已按 orderLearned 排好，
    // 首位带时间戳的就是刚碰过的那门；只有从没练过任何一门（lastAt 全 0）时才退回
    // engine.recommend 给个起手推荐。否则练了别的功法，卡片仍停在「离下一段最近」那门上。
    const rec = learned.length > 0 && learned[0].lastAt > 0 ? learned[0] : engine.recommend(state);
    let pinned = null;
    if (rec.id) {
      const rs = list.filter(function (s) { return s.id === rec.id; })[0];
      pinned = {
        id: rec.id,
        name: rec.name,
        tierLabel: rs ? rs.tierLabel : '',
        stageName: rec.rankName || '',
        percent: rec.percent || 0,
        qiCost: engine.practiceCostOf(state, rec.id),
      };
    }
    // 其他物品：资源两件（灵石 / 灵力）与收藏两件（称号 / 成就），都取存档里的真数。
    // 文案键必须写全路径 copy.UI.bag.xxx：死键校验只认字面路径，取别名会被判成没人读。
    const achievements = engine.getAchievements(state);
    const achUnlocked = achievements.filter(function (a) { return a.unlocked; }).length;
    const resItems = [
      {
        key: 'stone', icon: 'stone', name: copy.UI.bag.stoneName,
        value: state.resources.stone, unit: '枚', sub: copy.UI.bag.stoneSub, action: 'exchange',
      },
      {
        key: 'qi', icon: 'qi', name: copy.UI.bag.qiName,
        value: state.resources.qi, unit: '/ ' + ov.qiMax, sub: copy.UI.bag.qiSub, action: '',
      },
    ];
    const colItems = [
      {
        key: 'titles', icon: 'titles', name: copy.UI.bag.titlesName,
        value: ov.titlesCount + ' / ' + ov.titlesTotal, unit: '',
        sub: ov.equippedTitleName || copy.UI.bag.titlesSub, action: 'titles',
      },
      {
        key: 'ach', icon: 'trophy', name: copy.UI.bag.achName,
        value: achUnlocked + ' / ' + achievements.length, unit: '',
        sub: copy.UI.bag.achSub, action: '',
      },
    ];
    this.setData({
      ov: ov,
      cards: cards,
      pinned: pinned,
      ownPlans: ownPlans,
      pickSub: pickSub,
      learnedCount: learned.length,
      ownCount: ownPlans.length,
      resItems: resItems,
      colItems: colItems,
      itemCount: resItems.length + colItems.length,
    });
  },

  onTab: function (event) {
    this.setData({ tab: event.currentTarget.dataset.tab }, this.refresh.bind(this));
  },

  // 已持卡片的点击：直接进这一门的参悟页（静室：印、品阶、这一门、难度与规则都在那一屏）。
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

  // 其他物品：灵石可去主页兑换，称号可去称号簿，其余只展示数字。
  onItem: function (event) {
    const action = event.currentTarget.dataset.action;
    if (action === 'exchange') { wx.switchTab({ url: '/pages/profile/profile' }); return; }
    if (action === 'titles') { wx.navigateTo({ url: '/pages/titles/titles' }); return; }
  },

  onGoHelp: function () { wx.navigateTo({ url: nav.helpUrl('skills') }); },

  // 功法分区里的自创功法：新建进编辑页，点一行进这门功法的番茄钟。
  onNewPlan: function () { wx.navigateTo({ url: '/pages/plan/plan' }); },
  onOpenPick: function () { wx.navigateTo({ url: '/pages/pick/pick' }); },
  onOpenPlan: function (event) {
    const id = event.currentTarget.dataset.id;
    if (id) wx.navigateTo({ url: '/pages/focus/focus?id=' + encodeURIComponent(id) });
  },

  // 分享落在背包页本身：接住的人第一眼看到的就是自己手上有哪些功法。
  onShareAppMessage: function () { return share.page(copy.SHARE.skills, '/pages/skills/skills'); },
  onShareTimeline: function () { return share.pageTimeline(copy.SHARE.skills); },
});
