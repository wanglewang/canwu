'use strict';

const pageTheme = require('../../utils/theme.js');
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
    cards: [],
    pendingCount: 0,
    qi: 0,
    stone: 0,
    showDetail: false,
    detail: null,
    guideOpen: false,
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

  // 藏经阁装的是**全部**未习得功法——含切磋首胜、境界前置那几门，不只可兑换的那几门，
  // 否则那几门的图鉴与获取途径就没有别处可看了。
  refresh: function () {
    const state = store.get();
    const ov = engine.getOverview(state);
    const list = engine.getSkillList(state);
    const pending = [];
    for (let i = 0; i < list.length; i += 1) {
      const s = list[i];
      s.costText = s.cost ? copy.formatCost(s.cost.stone) : '';
      s.affordable = !!s.cost && state.resources.stone >= s.cost.stone;
      s.stateText = s.unlocked ? copy.UI.states.learned
        : (s.canBuy ? copy.UI.states.buyable : s.unlock.label);
      if (s.unlocked) continue;
      pending.push(s);
    }
    // 兑换顺序：换得起的在前，其次够不着但能换的，最后是境界没到 / 只能靠切磋的。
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
    const cards = pending.map(function (s) {
      return {
        id: s.id,
        // 左侧方标已写出类别，列表只留正名（四到六字），不再重复一遍「心法 ·」。
        cardName: s.name.split(skillsData.NAME_RULE.sep)[1] || s.name,
        mark: s.type.slice(0, 1),
        tierLabel: s.tierLabel,
        metaText: s.methodName + ' · ' + s.gameName,
        costText: s.canBuy ? s.costText : s.stateText,
        percent: s.percent,
        barTone: s.rankIndex === 0 ? 'imm-bar--dim' : (s.rankIndex >= 3 ? 'imm-bar--gold' : ''),
        actionText: s.canBuy ? copy.UI.actions.buy : '',
        unlocked: false,
        canBuy: s.canBuy,
      };
    });
    const detailId = this.data.showDetail && this.data.detail ? this.data.detail.id : '';
    const detail = detailId ? detailOf(state, detailId) : null;
    this.setData({
      ov: ov,
      cards: cards,
      pendingCount: pending.length,
      qi: state.resources.qi,
      stone: state.resources.stone,
      detail: detail,
      showDetail: !!detail,
    });
  },

  showDetailFor: function (id) {
    const d = detailOf(store.get(), id);
    if (!d) return;
    this.setData({ showDetail: true, detail: d, guideOpen: false });
  },

  // 整行点击：藏经阁里全是未习得的门，点开先读图鉴（锁的只是开练，不是查阅）。
  openDetail: function (event) {
    this.showDetailFor(event.currentTarget.dataset.id);
  },

  // 卡片右下按钮：
  //   可换 → 就地换取，不再跳页面；
  //   其余 → 打开图鉴写清获取途径。
  onCardAction: function (event) {
    const id = event.currentTarget.dataset.id;
    const card = this.data.cards.filter(function (c) { return c.id === id; })[0];
    if (!card) return;
    if (card.canBuy) { this.buy(id); return; }
    this.showDetailFor(id);
  },

  buy: function (id) {
    const r = store.commitCritical(function (s) { return engine.buySkill(s, id); });
    if (r.ok) navParams.setLastSkill(id);
    toast(r.ok ? '习得《' + r.name + '》，已归入背包' : r.msg);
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
    if (kind === 'practice') { navParams.setLastSkill(id); wx.navigateTo({ url: '/pages/practice/practice?skillId=' + id }); }
    else if (kind === 'buy') this.buy(id);
    else if (kind === 'battle') wx.navigateTo({ url: '/pages/battle/battle' });
    // 其余（去攒灵石 / 机缘去参悟）都回主页：资源胶囊与闭关打坐、机缘都在那一屏。
    else wx.switchTab({ url: '/pages/profile/profile' });
  },

  onGoHelp: function () { wx.navigateTo({ url: nav.helpUrl('library') }); },

  onShareAppMessage: function () { return share.page(copy.SHARE.library, '/pages/library/library'); },
  onShareTimeline: function () { return share.pageTimeline(copy.SHARE.library); },

  noop: function () {},
});
