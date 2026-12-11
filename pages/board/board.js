'use strict';

const pageTheme = require('../../utils/theme.js');
const store = require('../../utils/store.js');
const engine = require('../../utils/game.js');
const social = require('../../utils/cloud-social.js');
const copy = require('../../data/copy.js');
const nav = require('../../data/navigation.js');
const navParams = require('../../utils/nav-params.js');
const skillsData = require('../../data/skills.js');
const share = require('../../utils/share.js');

function toast(title) {
  wx.showToast({ title: title, icon: 'none', duration: 1800 });
}

// 仙榜：回答三个问题——我排第几、跟我最接近的是谁、这门谁走得最远。
// 三个排名维度共用同一批战绩行，切档只在本地重排，不各查一次库。
// 榜首前十列出来就够了，不在这里复述切磋的规则（那在「说明」里）。
const DIM_LABELS = {
  power: 'rankPower',
  category: 'rankCategory',
  skill: 'rankSkill',
};

Page({
  data: {
    themeTone: 'light',
    ov: null,
    rows: [],
    myRank: 0,
    rankText: copy.formatRank(0),
    rival: null,
    loading: true,
    error: '',
    copy: copy.UI,
    // 维度切换：三档与 social.RANK_DIMENSIONS 同序。
    dims: [],
    dim: 'power',
    // 当前维度行首列写什么：战力榜是「战力」，进展榜是「关」。
    metricName: '',
    // 类别 / 功法档要再选一类或一门；选项从真源读，不写死门数。
    options: [],
    option: '',
    optionPicker: false,
    // 破记录挑战：点榜上一个人的「破记录」，列出他各门的纪录供挑选。
    challenge: null,
    challengeSkills: [],
  },

  onLoad: function () {
    pageTheme.syncPage(this);
    this.listener = this.refreshMe.bind(this);
    store.subscribe(this.listener);
    // 选项一次算好：维度名走文案真源，类别与功法走数据真源。
    const opts = social.rankOptions();
    this.allRows = [];
    this.setData({
      dims: social.RANK_DIMENSIONS.map(function (d) {
        return { key: d, name: copy.UI.sections[DIM_LABELS[d]] };
      }),
      categories: opts.categories,
      skills: opts.skills,
      option: opts.skills[0] ? opts.skills[0].id : '',
    });
    this.refreshMe();
    this.loadBoard(false);
  },

  onShow: function () { pageTheme.syncPage(this); this.refreshMe(); },

  onUnload: function () { store.unsubscribe(this.listener); },

  refreshMe: function () {
    this.setData({ ov: engine.getOverview(store.get()) });
  },

  // 取回的原始行存实例上：切维度只重排这一份，不再发网络请求。
  // 切磋用的 rival 始终按战力挑，跟着维度跳会让「跟我最接近的人」含义漂移。
  applyRows: function (state) {
    const dim = this.data.dim;
    const option = this.data.option;
    const ranked = social.rankBoard(this.allRows, dim, option);
    const myRank = social.myRankOf(ranked);
    const limited = dim === 'power' && !option;
    this.setData({
      rows: ranked.slice(0, 10),
      myRank: myRank,
      // 名次写法走文案真源：主页已经用 copy.formatRank，这里曾自己拼一遍还漏了「名」。
      rankText: myRank > 0 ? copy.formatRank(myRank) : copy.UI.sections.rankUnlisted,
      metricName: limited ? copy.UI.sections.rankPower : '关',
      // WXML 不做三元比较：选项那一行的标题在这里算好，页面只绑定一个字符串。
      optionName: dim === 'category' ? copy.UI.sections.rankCategory : copy.UI.sections.rankSkill,
      rival: social.pickRival(this.allRows, '', engine.computePower(state)),
    });
  },

  loadBoard: async function (force) {
    this.setData({ loading: true });
    const state = store.get();
    const result = await social.refreshBoard(state, !!force);
    const rows = result.board.ok ? result.board.rows : [];
    this.allRows = rows;
    this.applyRows(state);
    this.setData({
      error: result.board.ok ? '' : (result.board.message || '榜单暂不可用'),
      loading: false,
    });
  },

  // 切维度：类别档默认落第一类，功法档默认落第一门（都是真源的第一项）。
  onDim: function (event) {
    const dim = event.currentTarget.dataset.dim;
    if (dim === this.data.dim) return;
    const opts = social.rankOptions();
    const option = dim === 'category'
      ? (opts.categories[0] || '')
      : (dim === 'skill' ? (opts.skills[0] ? opts.skills[0].id : '') : '');
    this.setData({ dim: dim, option: option, optionPicker: false });
    this.applyRows(store.get());
  },

  onToggleOptionPicker: function () {
    if (this.data.dim === 'power') return;
    this.setData({ optionPicker: !this.data.optionPicker });
  },

  onPickOption: function (event) {
    const option = event.currentTarget.dataset.option;
    this.setData({ option: option, optionPicker: false });
    this.applyRows(store.get());
  },

  onRefresh: function () { this.loadBoard(true); },

  onFight: function () {
    const rival = this.data.rival;
    if (!rival) { toast('榜上暂时没有别的道友'); return; }
    const r = store.commitCritical(function (s) { return engine.battleRival(s, rival); });
    if (!r.ok) { toast(r.msg); return; }
    toast((r.win ? '胜 · ' : '负 · ') + r.playerRoll + ' : ' + r.enemyRoll);
    this.refreshMe();
  },

  // 破记录：列这个人练过的门，每门给出他走通的关数与留下的最好成绩。
  // 只列关数 > 0 的门——没练过的门没有纪录可破，摆出来只会占一行空。
  onChallenge: function (event) {
    const uid = event.currentTarget.dataset.uid;
    const person = this.allRows.filter(function (r) { return r.uid === uid; })[0];
    if (!person) return;
    const progress = person.progress || {};
    const records = person.records || {};
    const list = [];
    skillsData.SKILLS.forEach(function (s) {
      const level = Math.floor(Number(progress[s.id]) || 0);
      const rec = records[s.id];
      // 记录必须真实存在才摆出来：老战绩行只有 progress、没有 records，
      // 兜一个 0 分会让玩家去「破」一条对方从没留下的成绩，赢了还白拿灵石。
      if (level <= 0 || !rec || typeof rec !== 'object') return;
      list.push({
        id: s.id,
        name: s.name,
        type: s.type,
        level: level,
        score: Math.floor(Number(rec.score) || 0),
      });
    });
    this.setData({
      challenge: { uid: person.uid, name: person.name },
      challengeSkills: list,
    });
  },

  // 挑一门发起竞技：带上对方的关号与分数进参悟页，打那一关的盘面。
  onStartDuel: function (event) {
    const id = event.currentTarget.dataset.id;
    const item = this.data.challengeSkills.filter(function (s) { return s.id === id; })[0];
    if (!item || !this.data.challenge) return;
    const state = store.get();
    if (!state.skills[id] || !state.skills[id].unlocked) {
      toast('你还没习得这门功法，先去藏经阁换取');
      return;
    }
    // 对方那一关可能远超自己进度——竞技局允许直接打，这是它与普通参悟的区别。
    navParams.setDuel({
      rivalId: this.data.challenge.uid,
      rivalName: this.data.challenge.name,
      skillId: id,
      level: item.level,
      score: item.score,
    });
    navParams.setLastSkill(id);
    this.setData({ challenge: null, challengeSkills: [] });
    wx.navigateTo({ url: '/pages/practice/practice?skillId=' + id + '&mode=duel' });
  },

  onCloseChallenge: function () {
    this.setData({ challenge: null, challengeSkills: [] });
  },

  // 弹层面板本身不吞掉点击（bindtap 在 mask 上关弹层）。
  noop: function () {},

  onGoHelp: function () { wx.navigateTo({ url: nav.helpUrl('board') }); },

  onShareAppMessage: function () { return share.page(copy.SHARE.board, '/pages/board/board'); },
  onShareTimeline: function () { return share.pageTimeline(copy.SHARE.board); },
});
