'use strict';

const pageTheme = require('../../utils/theme.js');
const tabBar = require('../../utils/tab-bar.js');
const store = require('../../utils/store.js');
const engine = require('../../utils/game.js');
const copy = require('../../data/copy.js');
const nav = require('../../data/navigation.js');
const skillsData = require('../../data/skills.js');
const worldData = require('../../data/world.js');
const share = require('../../utils/share.js');
const navParams = require('../../utils/nav-params.js');

function toast(title) {
  wx.showToast({ title: title, icon: 'none', duration: 1800 });
}

// 图鉴详情统一从引擎出：页面只补「当前资源够不够」这类即时状态。
function detailOf(state, id) {
  const d = engine.getSkillDetail(state, id);
  if (!d) return null;
  // 功法只收灵石： affordability 只看灵石，灵力再厚也换不来一卷功法。
  d.costText = d.cost ? copy.formatCost(d.cost.stone) : '';
  d.affordable = !!d.cost && state.resources.stone >= d.cost.stone;
  d.stateText = d.unlocked ? copy.UI.states.learned
    : (d.canBuy ? copy.UI.states.buyable : d.unlock.label);
  d.primary = primaryOf(d);
  // 段位轴：六档节点从真实数据取，当前档之前点亮、当前档单独标「今」。
  // 图鉴弹窗里用轴的形状回答「这门走到哪、下一档叫什么」，不另写一句话。
  d.stageNodes = worldData.TIERS.map(function (t, i) {
    return { name: t.name, on: i <= d.rankIndex, now: i === d.rankIndex };
  });
  return d;
}

// 弹窗右下角永远给一个能点的动作：未习得不等于死路。
// 已习得 → 直接进这一门的参悟页（那里就是静室：规则、难度、这一门、换门都在）；
// 能换 → 就地换掉，不再跳一个藏经阁页面；
// 其余看解锁条件指向哪（切磋 / 攒资源 / 回主页）。
function primaryOf(d) {
  if (d.unlocked) return { kind: 'practice', text: copy.UI.actions.practice, disabled: false };
  if (d.canBuy) return { kind: 'buy', text: copy.UI.actions.buy, disabled: false };
  return { kind: d.unlock.action || 'home', text: d.unlock.actionText || copy.UI.actions.goHome, disabled: false };
}

Page({
  data: {
    themeTone: 'light',
    ov: null,
    tab: 'learned',
    cards: [],
    pinned: null,
    learnedCount: 0,
    shopCount: 0,
    ownCount: 0,
    ownPlans: [],
    qi: 0,
    stone: 0,
    showDetail: false,
    detail: null,
    guideOpen: false,
    copy: copy.UI,
  },

  onLoad: function () {
    pageTheme.syncPage(this);
    tabBar.sync(this, 1);
    this.listener = this.refresh.bind(this);
    store.subscribe(this.listener);
    this.refresh();
  },

  // 别处（指南页、人物页）想让玩家落在哪个分区，切过来前经 navParams.setSkillsTab 写一次。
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

  // 一个页面两个分区：已持玉简（到手可练）/ 藏经阁（还没拿到，看怎么得）。
  // 藏经阁装的是**全部**未习得功法——含切磋首胜、境界前置那几门，不只可兑换的 12 门，
  // 否则那 4 门的图鉴与获取途径就没有别处可看了。
  refresh: function () {
    const state = store.get();
    const ov = engine.getOverview(state);
    const list = engine.getSkillList(state);
    const learned = [];
    const pending = [];
    for (let i = 0; i < list.length; i += 1) {
      const s = list[i];
      s.costText = s.cost ? copy.formatCost(s.cost.stone) : '';
      s.affordable = !!s.cost && state.resources.stone >= s.cost.stone;
      s.stateText = s.unlocked ? copy.UI.states.learned
        : (s.canBuy ? copy.UI.states.buyable : s.unlock.label);
      if (s.unlocked) learned.push(s);
      else pending.push(s);
    }
    // 排序：**最近练过的在前**（三级顺序见 engine.orderLearned）。
    // 原来这里按 recommendScore（离下一段最近的在前）——那是主页「今日之课」的判据，
    // 用在列表上只会让列表天天变、玩家找不到昨天在练的那门。列表的职责是「我手上有什么」，
    // 顺序就该按「我刚碰过谁」。比较函数放在引擎里，测试才跑得到排序结果本身。
    learned.sort(engine.orderLearned);
    // 藏经阁分区：换得起的在前，其次够不着但能换的，最后是境界没到 / 只能靠切磋的。
    // 与旧藏经阁页同一套排序，玩家换了地方找同一门功法，顺序不该变。
    const rank = function (s) {
      if (s.canBuy && s.affordable && s.realmReady) return 0;
      if (s.canBuy) return 1;
      return 2;
    };
    pending.sort(function (a, b) {
      const d = rank(a) - rank(b);
      if (d !== 0) return d;
      return a.id < b.id ? -1 : (a.id > b.id ? 1 : 0);
    });
    const source = this.data.tab === 'learned' ? learned : pending;
    const cards = source.map(function (s) {
      const bonusText = s.bonusText || s.effectText;
      // 已持：只写「档位 + 进度 + 再练一段能换多少战力」。
      // 原来这行写的是「体魄 +0.8」，而破境读的是战力——单位对不上，玩家无从判断
      // 「练这门到底推不推得动筑基」。属性明细仍留在图鉴里，列表只说结果。
      // 已大圆满没有下一段，回落到属性加成那句，不留一行空话。
      const gainText = s.powerGain > 0
        ? '再练到' + s.nextName + '：战力 +' + s.powerGain
        : '';
      const metaText = s.unlocked
        ? s.rankName + ' ' + s.percent + '% · ' + (gainText || bonusText)
        : s.methodName + ' · ' + s.gameName;
      return {
        id: s.id,
        // 左侧方标已写出类别，列表只留正名（四到六字），不再重复一遍「心法 ·」。
        cardName: s.name.split(skillsData.NAME_RULE.sep)[1] || s.name,
        mark: s.type.slice(0, 1),
        tierLabel: s.tierLabel,
        metaText: metaText,
        costText: s.unlocked ? '' : (s.canBuy ? s.costText : s.stateText),
        percent: s.percent,
        // 档位只分三档、颜色全走 tokens：未入门弱化 / 常规青玉 / 大成以上旧金。
        barTone: s.rankIndex === 0 ? 'imm-bar--dim' : (s.rankIndex >= 3 ? 'imm-bar--gold' : ''),
        actionText: s.unlocked ? copy.UI.actions.practice : (s.canBuy ? copy.UI.actions.buy : ''),
        unlocked: s.unlocked,
        canBuy: s.canBuy,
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
    const detailId = this.data.showDetail && this.data.detail ? this.data.detail.id : '';
    const detail = detailId ? detailOf(state, detailId) : null;
    // 置顶在练卡：默认推荐的那一门（与主页吸底同一份推荐），只报名、段位、百分比与这一局实价。
    const rec = engine.recommend(state);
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
    this.setData({
      ov: ov,
      cards: cards,
      pinned: pinned,
      ownPlans: ownPlans,
      learnedCount: learned.length,
      shopCount: pending.length,
      ownCount: ownPlans.length,
      qi: state.resources.qi,
      stone: state.resources.stone,
      detail: detail,
      showDetail: !!detail,
    });
  },

  onTab: function (event) {
    this.setData({ tab: event.currentTarget.dataset.tab }, this.refresh.bind(this));
  },

  showDetailFor: function (id) {
    const d = detailOf(store.get(), id);
    if (!d) return;
    this.setData({ showDetail: true, detail: d, guideOpen: false });
  },

  // 整行点击分两种：已持的直接进参悟页；没拿到的开图鉴（锁的只是开练，不是查阅）。
  openDetail: function (event) {
    const id = event.currentTarget.dataset.id;
    const card = this.data.cards.filter(function (c) { return c.id === id; })[0];
    if (card && card.unlocked) { this.goPractice(id); return; }
    this.showDetailFor(id);
  },

  // 参悟页就是这一门的静室：印、品阶、修为、这一门、难度与规则都在那一屏。
  // 原来中间还夹着一层「功法详情」页，点进去再点「开始参悟」才开局——那一步已经并掉了。
  goPractice: function (id) {
    navParams.setLastSkill(id);
    wx.navigateTo({ url: '/pages/practice/practice?skillId=' + id });
  },

  // 卡片右侧按钮：
  //   已持 → 参悟（直接进参悟页，规则与难度都在那儿，不在列表里直接开局）；
  //   可换 → 就地换取，不再跳页面。
  onCardAction: function (event) {
    const id = event.currentTarget.dataset.id;
    const card = this.data.cards.filter(function (c) { return c.id === id; })[0];
    if (!card) return;
    if (card.unlocked) { this.goPractice(id); return; }
    if (card.canBuy) { this.buy(id); return; }
    this.showDetailFor(id);
  },

  buy: function (id) {
    const r = store.commitCritical(function (s) { return engine.buySkill(s, id); });
    if (r.ok) navParams.setLastSkill(id);
    toast(r.ok ? '习得《' + r.name + '》，已归入已持玉简' : r.msg);
    this.refresh();
  },

  closeDetail: function () {
    this.setData({ showDetail: false, detail: null, guideOpen: false });
  },

  onToggleGuide: function () {
    this.setData({ guideOpen: !this.data.guideOpen });
  },

  onPrimary: function () {
    const d = this.data.detail;
    if (!d || !d.primary || d.primary.disabled) return;
    const kind = d.primary.kind;
    const id = d.id;
    this.closeDetail();
    if (kind === 'practice') this.goPractice(id);
    else if (kind === 'buy') this.buy(id);
    else if (kind === 'battle') wx.navigateTo({ url: '/pages/battle/battle' });
    else wx.switchTab({ url: '/pages/index/index' });
  },

  onGoHelp: function () { wx.navigateTo({ url: nav.helpUrl('skills') }); },
  onGoGuide: function () { wx.navigateTo({ url: '/pages/guide/guide' }); },

  // 自创分区：新建进编辑页，点一行进这门功法的番茄钟。
  onNewPlan: function () { wx.navigateTo({ url: '/pages/plan/plan' }); },
  onOpenPlan: function (event) {
    const id = event.currentTarget.dataset.id;
    if (id) wx.navigateTo({ url: '/pages/focus/focus?id=' + encodeURIComponent(id) });
  },

  // 分享落在功法页本身：接住的人第一眼看到的就是「有哪些功法、锁的是哪几门」。
  onShareAppMessage: function () { return share.page(copy.SHARE.skills, '/pages/skills/skills'); },
  onShareTimeline: function () { return share.pageTimeline(copy.SHARE.skills); },

  noop: function () {},
});
