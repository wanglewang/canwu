'use strict';

const pageTheme = require('../../utils/theme.js');
const tabBar = require('../../utils/tab-bar.js');
const store = require('../../utils/store.js');
const engine = require('../../utils/game.js');
const worldData = require('../../data/world.js');
const { cloud } = require('../../utils/cloud.js');
const social = require('../../utils/cloud-social.js');
const share = require('../../utils/share.js');
const sfx = require('../../utils/sfx.js');
const copy = require('../../data/copy.js');
const skillsData = require('../../data/skills.js');
const privacy = require('../../utils/privacy.js');
const nav = require('../../data/navigation.js');
const assetHost = require('../../utils/asset-host.js');

const SFX_LABEL = { low: '轻', mid: '中', off: '关' };

// 自创功法浮标：动态内联 style 只写 px，避免小程序运行时把 rpx 当 1px 解析导致浮标飞出屏幕。
// 边界按 750rpx 设计稿比例折算成 px，下界贴着底栏波浪上沿上方 16rpx，
// 左右与上沿各留 16rpx，保证拖到任何位置都不会滑出屏幕或压住导航。
const FLOAT_KEY = 'canwu.home.float';
const FLOAT_SIZE_RPX = 104;
const FLOAT_EDGE_RPX = 16;
const FLOAT_BOTTOM_RPX = 180;
const FLOAT_TAP_SLOP = 6;

function clamp(n, lo, hi) {
  return Math.min(hi, Math.max(lo, n));
}

function floatBounds() {
  let info = null;
  try { info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync(); } catch (e) { info = null; }
  const winW = (info && info.windowWidth) || 375;
  const winH = (info && info.windowHeight) || 667;
  const safe = info && info.safeArea;
  const safeBottom = safe ? Math.max(0, winH - safe.bottom) : 0;
  const ratio = winW / 750;
  const size = FLOAT_SIZE_RPX * ratio;
  const edge = FLOAT_EDGE_RPX * ratio;
  const bottomClear = FLOAT_BOTTOM_RPX * ratio + safeBottom;
  return {
    ratio: ratio,
    size: size,
    minX: edge,
    maxX: Math.max(edge, winW - size - edge),
    minY: edge,
    maxY: Math.max(edge, winH - bottomClear - size),
    defaultX: winW - 21 * ratio - size,
  };
}

function floatStyle(p) {
  const x = isFinite(p.x) ? p.x : 0;
  const y = isFinite(p.y) ? p.y : 0;
  return 'left:' + x + 'px;top:' + y + 'px;right:auto;bottom:auto;';
}

function floatPos() {
  const b = floatBounds();
  const fallback = { x: b.defaultX, y: b.maxY };
  let saved = null;
  try { saved = wx.getStorageSync(FLOAT_KEY); } catch (e) { saved = null; }
  if (!saved || !isFinite(saved.x) || !isFinite(saved.y)) return fallback;
  // 兼容早期按 rpx 写下的坐标，带 unit:'px' 的新存档直接沿用。
  const factor = saved.unit === 'px' ? 1 : b.ratio;
  return {
    x: Math.round(clamp(saved.x * factor, b.minX, b.maxX)),
    y: Math.round(clamp(saved.y * factor, b.minY, b.maxY)),
  };
}

// 成就徽章按分组共用一枚象形图标，形状认组、文字认具体条目。
// 值对应 wxss 里的 sig--* 类，都是 CSS 画的形状，不接图片、不用彩色 emoji。
const ACH_SIG = { '修行': 'scroll', '切磋': 'sword', '收藏': 'casket', '境界': 'cauldron' };

// 主页画屏宽恒 750rpx、高为一屏视口；底图按 750×1608 原比例从顶部铺开，
// 超出部分由画屏裁去，前景收进首屏，页面不产生纵向滚动。

function toast(title) {
  wx.showToast({ title: title, icon: 'none', duration: 1800 });
}

// 三课步骤的圆徽图标名：引擎只报 key，图标资源名在这里对上，页面不再各写一套。
const QUEST_ICON = { practice: 'practice', battle: 'battle', fene: 'daily' };

function questView(q) {
  if (!q) return null;
  return Object.assign({}, q, {
    steps: q.steps.map(function (s) {
      return Object.assign({}, s, { icon: QUEST_ICON[s.key] || 'daily' });
    }),
  });
}

// 版本号只用来给玩家报「你在哪个版本」，出问题好对账。
// 开发者工具里 getAccountInfoSync().miniProgram.version 是空串，此时报「开发版」。
function appVersion() {
  try {
    const info = wx.getAccountInfoSync();
    const v = info && info.miniProgram && info.miniProgram.version;
    return v ? 'v' + v : '开发版';
  } catch (e) {
    return '开发版';
  }
}

function timeLabel(ts) {
  if (!ts) return '暂未同步';
  const d = new Date(ts);
  const pad = function (n) { return n < 10 ? '0' + n : '' + n; };
  return pad(d.getHours()) + ':' + pad(d.getMinutes());
}

function syncView(status) {
  if (status.conflict) {
    return { label: '进度有冲突，请回洞府选择保留哪一份', tone: 'error' };
  }
  if (status.error) {
    return { label: '未同步：' + status.error, tone: 'error' };
  }
  if (status.pending) {
    return { label: '有改动待同步，联网后会自动补写', tone: 'warn' };
  }
  return { label: '已同步 · ' + timeLabel(status.lastSyncedAt), tone: 'ok' };
}

Page({
  data: {
    themeTone: 'light',
    ov: null,
    worlds: [],
    accountLabel: '',
    guest: false,
    versionLabel: '',
    syncLabel: '',
    syncTone: 'ok',
    achievements: [],
    achievementShown: [],
    achievementUnlocked: 0,
    achievementTotal: 0,
    showAllAchievements: false,
    showSaveCode: false,
    saveCode: '',
    showImport: false,
    importCode: '',
    showNameEditor: false,
    showPortraitEditor: false,
    draftName: '',
    draftPortrait: 0,
    portraits: [0, 1, 2, 3, 4, 5],
    sfxLabel: '轻',
    themeLabel: '跟随系统',
    breakList: [],
    showBreak: false,
    showTitles: false,
    titleItems: [],
    // 进度条百分比：人物页的战力 / 称号 / 成就都画成条，数字仍常驻，条只补「差多少」的直觉。
    powerPct: 0,
    titlePct: 0,
    achPct: 0,
    // 工具栏三格各自点开的详情弹层。
    showAch: false,
    showSettings: false,
    showWorld: false,
    // 从宗门页迁来的日常与资源：灵力/灵石胶囊、今日机缘、打坐、份例与三课。
    goal: null,
    chance: null,
    dailyReady: false,
    dailyGain: '',
    dailyCount: 0,
    dailyTarget: 0,
    dailyLeft: 0,
    dailyClaimed: false,
    dailyPct: 0,
    dailyDot: false,
    showDaily: false,
    quest: null,
    idleReady: false,
    idleText: '',
    idleShort: '',
    exchange: null,
    showExchange: false,
    // 页头两枚资源胶囊各自点开的详情弹层，以及灵力条百分比。
    showQiDetail: false,
    showStoneDetail: false,
    qiPct: 0,
    showChance: false,
    showOffline: false,
    offline: null,
    showGift: false,
    gift: null,
    copy: copy.UI,
    // 山水底图与日常匾额走云端；其余前景牌面由本页 CSS 绘制，避免不透明贴片形成方块边界。
    art: {
      bg: assetHost.home('bg'),
    },
    // 自创功法浮标的实时位置样式，初始留空由 wxss 兜底；同步过主题与窗口后转为内联坐标。
    floatStyle: '',
    floatDragging: false,
  },

  onLoad: function () {
    pageTheme.syncPage(this);
    tabBar.sync(this, 0);
    this.initFloat();
    this.listener = this.refresh.bind(this);
    store.subscribe(this.listener);
    this.setData({ sfxLabel: SFX_LABEL[sfx.level()] || '轻', versionLabel: appVersion() });
    this.refresh();
    this.loadAccount();
  },

  onShow: function () {
    pageTheme.syncPage(this);
    tabBar.sync(this, 0);
    this.initFloat();
    this.refresh();
    this.loadAccount();
    // 仙榜只在宗门六宫格的「战力仙榜」子页，主页不再摆名次带或榜单弹层；
    // 进主页仍把自己的战绩写一次榜，名字与战力才能被别人看到。
    social.publishScore(store.get());
    // 挂机吐纳要自己走：每半分钟只重算打坐那一格，不重算整页。
    const self = this;
    this.clearTick();
    this.tick = setInterval(function () { self.refreshIdle(); }, 30000);
    this.maybeShowOffline();
    this.maybeShowGift();
  },

  onHide: function () { this.clearTick(); },

  // 仙榜只在宗门六宫格的「战力仙榜」子页，主页不读榜、不摆名次带。

  onUnload: function () {
    this.clearTick();
    store.unsubscribe(this.listener);
  },

  clearTick: function () {
    if (this.tick) { clearInterval(this.tick); this.tick = 0; }
  },

  loadAccount: async function () {
    // 游客没有会话，问一次必然是失败；直接按「本机进度」报，别让账号那行显示「已登录」。
    if (getApp().globalData.guest) {
      this.setData({ accountLabel: '本机进度 · 未登录', guest: true });
      return;
    }
    try {
      const result = await getApp().ensureSession();
      const user = result && result.data && result.data.user;
      const label = user && (user.email || user.name) ? (user.email || user.name) : '已登录';
      this.setData({ accountLabel: label, guest: false });
    } catch (e) {
      this.setData({ accountLabel: '已登录', guest: false });
    }
  },

  refresh: function () {
    const state = store.get();
    const ov = engine.getOverview(state);
    const top = engine.getTopSkills(state, 3);
    // 今日之课提示要用主修名字：取走通关数最多的那门，名字只取正名。
    const main = top[0];
    const worlds = worldData.WORLDS.map(function (w) {
      return { id: w.id, label: w.label, name: w.name, enabled: w.enabled, intro: w.intro, style: w.style };
    });
    const sync = syncView(store.getSyncStatus());
    const achievements = engine.getAchievements(state).map(function (a) {
      // 徽章图标按分组取形：修行=卷册、切磋=双剑、收藏=宝匣、境界=丹炉。
      // 图标是分组共用的形状，不是每个成就一张图——形状认组，文字认具体哪一条。
      a.sig = ACH_SIG[a.group] || 'scroll';
      return a;
    });
    const sorted = achievements.slice().sort(function (a, b) {
      return Number(a.unlocked) - Number(b.unlocked);
    });
    // 突破有两道门槛，都打勾叉：战力到没到（硬门槛）、布阵灵石备齐没有（花钱）。
    // 主修三门只报当前段位、用中性点标，勾不满也能突破——写成条件会让人白练。
    const bt = ov.breakthrough;
    // 三条进度都从同一批现成读数算，页面不再自己减。境界封顶时按满格画。
    const achUnlocked = achievements.filter(function (a) { return a.unlocked; }).length;
    const powerPct = bt.maxed || bt.need <= 0 ? 100 : Math.min(100, Math.round(bt.power / bt.need * 100));
    const titlePct = ov.titlesTotal ? Math.min(100, Math.round(ov.titlesCount / ov.titlesTotal * 100)) : 0;
    const achPct = achievements.length ? Math.min(100, Math.round(achUnlocked / achievements.length * 100)) : 0;
    const qiPct = ov.qiMax ? Math.min(100, Math.round(ov.qi / ov.qiMax * 100)) : 0;
    // 称号簿弹层：条目与进度全由 getTitleList 现算，佩戴/卸下后 refresh 会连带刷新这一份。
    const titleItems = engine.getTitleList(state).map(function (t) {
      return {
        id: t.id,
        name: t.name,
        desc: t.desc,
        unlocked: t.unlocked,
        equipped: t.equipped,
        progressText: t.unlocked ? '' : t.progress + ' / ' + t.target,
        percent: t.target > 0 ? Math.min(100, Math.round(t.progress / t.target * 100)) : 0,
      };
    });

    // 从宗门页迁来的资源与日常：数值全部读引擎现值，页面不另算一份。
    const quote = engine.exchangeQuote(state);
    const shortName = function (name) { return String(name || '').split(skillsData.NAME_RULE.sep).pop(); };
    const near = engine.getSkillList(state).filter(function (s) { return s.unlocked && !s.maxed && s.percent >= 75; });
    near.sort(function (a, b) { return b.percent - a.percent; });
    // 修行动态：优先报当下最该动的那一步，只给一条，不做任务列表。
    let goal = null;
    if (ov.qiFull) {
      goal = {
        kind: 'skill',
        kicker: copy.UI.goal.kicker,
        title: '灵力已满 ' + ov.qi + ' / ' + ov.qiMax,
        sub: '去参一局，气海才存得下更多',
        action: copy.UI.goal.goPractice,
      };
    } else if (near.length > 0) {
      goal = {
        kind: 'skill',
        kicker: copy.UI.goal.kicker,
        title: near[0].name + ' 即将升段',
        sub: '当前 ' + near[0].percent + '% · 再走通几关入「' + near[0].nextName + '」',
        action: copy.UI.goal.goPractice,
      };
    } else if (bt.available) {
      goal = {
        kind: 'break',
        kicker: copy.UI.goal.kicker,
        title: '境界已足，可突破',
        sub: '突破后战力 +' + (bt.powerGain || 0),
        action: copy.UI.goal.goBreak,
      };
    } else if (!bt.maxed && bt.need > 0) {
      goal = {
        kind: 'skill',
        kicker: copy.UI.goal.kicker,
        title: '距「' + bt.nextName + '」还差 ' + Math.max(0, bt.need - bt.power) + ' 战力',
        sub: bt.fastest && bt.fastest.gain > 0
          ? '练「' + shortName(bt.fastest.name) + '」到' + bt.fastest.nextName + ' 可 +' + bt.fastest.gain + ' 战力'
          : '回背包挑一门继续参悟',
        action: copy.UI.goal.goPractice,
      };
    } else {
      goal = {
        kind: 'skill',
        kicker: copy.UI.goal.kicker,
        title: '今日之课：' + (main ? main.name : '择一门参悟'),
        sub: '从背包挑一门继续参悟',
        action: copy.UI.goal.goBag,
      };
    }
    const dailyReady = !ov.daily.claimed && ov.daily.count >= ov.daily.target;
    const dailyWill = Math.min(ov.daily.qi, ov.qiFree);
    const dailyGain = dailyWill >= ov.daily.qi
      ? copy.formatGain(dailyWill, 0)
      : (dailyWill > 0
        ? '灵力 +' + dailyWill + '（气海只余 ' + ov.qiFree + '）'
        : '气海满了 · 先练一局再来领');
    const dailyClaimed = !!ov.daily.claimed;
    const dailyPct = ov.daily.target ? Math.min(100, Math.round(ov.daily.count / ov.daily.target * 100)) : 0;
    const questViewData = questView(ov.quest);
    // 右上角红点：打坐可收 / 份例可领 / 三课可领，任一成立才亮。
    const dailyDot = dailyReady || !!(questViewData && questViewData.ready) || this.data.idleReady;
    const breakList = [{
      text: '战力 ' + ov.power + ' / ' + (bt.need || ov.power),
      pct: powerPct,
      mark: bt.available ? '✓' : '✕',
      markCls: bt.available ? 'imm-check__mark--on' : 'imm-check__mark--off',
      off: !bt.available,
    }].concat(bt.maxed || bt.available || !bt.fastest ? [] : [{
      // 「还差 2 点」如果不说该练哪门，玩家只能把各门挨个试一遍。
      // 这里给的是「离下一段最近的那门」，不是加成最大的那门——今天就能动的那一步。
      // 只用短名：一行里塞不下「阵法·星罗烛天诀到入门」。
      text: '还差 ' + bt.lack + ' 点 · 最近：「'
        + String(bt.fastest.name).split(skillsData.NAME_RULE.sep).pop()
        + '」到' + bt.fastest.nextName + '（+' + bt.fastest.gain + '）',
      mark: '·',
      markCls: 'imm-check__mark--ref',
      off: false,
    }]).concat(bt.maxed ? [] : [{
      text: '布阵灵石 ' + ov.stone + ' / ' + bt.stoneCost + (bt.stoneReady ? '' : ' · 去切磋或秘境挣'),
      pct: bt.stoneCost ? Math.min(100, Math.round(ov.stone / bt.stoneCost * 100)) : 100,
      mark: bt.stoneReady ? '✓' : '✕',
      markCls: bt.stoneReady ? 'imm-check__mark--on' : 'imm-check__mark--off',
      off: !bt.stoneReady,
    }]).concat(bt.maxed ? [] : [{
      // 气海不是条件而是所得：破境之后一趟能多练几局，比「战力 +46」更贴日常。
      // 用中性点标，不参与「够不够格」的判断。
      text: '气海 ' + bt.qiCap + ' → ' + bt.qiCapAfter + '（+' + bt.qiCapGain + '）· 破境即补满',
      mark: '·',
      markCls: 'imm-check__mark--ref',
      off: false,
    }]).concat(top.map(function (s) {
      return {
        text: '主修 · ' + s.name + ' ' + s.tierLabel,
        mark: '·',
        markCls: 'imm-check__mark--ref',
        off: false,
      };
    }));
    this.setData({
      breakList: breakList,
      titleItems: titleItems,
      ov: Object.assign({}, ov, {
        attrs: ov.attrs,
      }),
      worlds: worlds,
      syncLabel: sync.label,
      syncTone: sync.tone,
      achievements: achievements,
      achievementShown: this.data.showAllAchievements ? sorted : sorted.slice(0, 6),
      achievementUnlocked: achUnlocked,
      achievementTotal: achievements.length,
      powerPct: powerPct,
      titlePct: titlePct,
      achPct: achPct,
      goal: goal,
      chance: engine.dailyChance(),
      dailyReady: dailyReady,
      quest: questViewData,
      dailyCount: ov.daily.count,
      dailyTarget: ov.daily.target,
      dailyLeft: Math.max(0, ov.daily.target - ov.daily.count),
      dailyGain: dailyGain,
      dailyClaimed: dailyClaimed,
      dailyPct: dailyPct,
      dailyDot: dailyDot,
      qiPct: qiPct,
      exchange: quote,
    });
    this.refreshIdle();
    // 结算（store.settle）是先 notify 再返回的，弹窗只能在这里补一次。
    this.maybeShowOffline();
    this.maybeShowGift();
  },

  // 修行动态入口：突破类点开条件弹层，其余直接去背包。
  onGoalTap: function () {
    const goal = this.data.goal;
    if (!goal) return;
    if (goal.kind === 'break') {
      this.openBreak();
      return;
    }
    wx.switchTab({ url: '/pages/skills/skills' });
  },

  // 打坐能收多少：只算不写，结算在引擎里（与冷启动那次闭关同一套算法）。
  refreshIdle: function () {
    const state = store.get();
    if (!state) return;
    const pending = engine.idlePending(state);
    // 一分钟只有 0.5 点，取整后可能还是 0：那一行写着「灵力 +0」比不出现更糟。
    // 闭关只有灵力这一条产出（不推进度），满池就没有可收的东西——不摆一个收不到的入口，
    // 满池这件事由修行动态的「灵力已满」去说。
    const ready = pending.minutes >= 1 && pending.qi >= 1;
    const text = ready
      ? '已坐 ' + pending.minutes + ' 分 · 灵力 +' + pending.qi + ' / 上限 ' + pending.qiCap
      : '';
    const dailyDot = this.data.dailyReady || !!(this.data.quest && this.data.quest.ready) || ready;
    this.setData({
      idleReady: ready,
      idleText: text,
      idleShort: ready ? '可收 +' + pending.qi : '',
      dailyDot: dailyDot,
    });
  },

  // 日常弹层：右上角按钮点开，四行（机缘 / 打坐 / 份例 / 三课）都在这一层里。
  openDaily: function () {
    this.refresh();
    this.setData({ showDaily: true });
  },
  closeDaily: function () { this.setData({ showDaily: false }); },

  onMeditate: function () {
    const r = store.commitCritical(function (s) { return engine.meditate(s); });
    if (!r.ok) { toast(r.msg); return false; }
    toast('打坐 ' + r.minutes + ' 分：灵力 +' + r.qi + '（' + r.qiCap + ' 满）');
    this.refresh();
    return true;
  },

  // 灵力详情弹层里点「领取」：领完顺手收起详情，回主页看新数值。
  onMeditateDetail: function () {
    if (this.onMeditate()) this.setData({ showQiDetail: false });
  },

  maybeShowOffline: function () {
    if (this.data.showOffline) return;      // 已经开着，别被后来的空报告覆盖
    const report = store.consumeOfflineReport();
    if (!report) return;
    const hours = Math.floor(report.minutes / 60);
    const mins = report.minutes % 60;
    this.setData({
      showOffline: true,
      offline: {
        duration: hours > 0 ? hours + ' 时 ' + mins + ' 分' : mins + ' 分',
        qi: report.qi,
        qiCap: report.qiCap,
        overflow: report.overflow || 0,
        overflowText: report.overflow > 0 ? '气海已满，散去的 ' + report.overflow + ' 点未收' : '',
      },
    });
  },

  closeOffline: function () {
    this.setData({ showOffline: false, offline: null });
    // 两个弹层排队：闭关收获在前，关掉再让开山礼上来。
    this.maybeShowGift();
  },

  maybeShowGift: function () {
    if (this.data.showGift || this.data.showOffline) return;
    const report = store.consumeGiftReport();
    if (!report) return;
    this.setData({ showGift: true, gift: { stone: report.stone } });
  },

  closeGift: function () {
    this.setData({ showGift: false, gift: null });
  },

  onClaimDaily: function () {
    if (!this.data.dailyReady) return;
    const r = store.commitCritical(function (s) { return engine.claimDaily(s); });
    if (!r.ok) { toast(r.msg); this.refresh(); return; }
    let msg = '份例已领：灵力 +' + r.qi;
    if (r.lost > 0) msg += '（气海只余 ' + r.room + ' 点，余下 ' + r.lost + ' 散去）';
    toast(msg);
    this.refresh();
  },

  onClaimQuest: function () {
    const r = store.commitCritical(function (s) { return engine.claimQuest(s); });
    if (!r.ok) { toast(r.msg); this.refresh(); return; }
    toast('今日三课全成：灵石 +' + r.stone);
    this.refresh();
  },

  // 页头两枚资源胶囊：各开各的详情弹层，数值取 refresh 后的现值。
  openQiDetail: function () {
    this.refresh();
    this.setData({ showQiDetail: true });
  },
  closeQiDetail: function () { this.setData({ showQiDetail: false }); },

  openStoneDetail: function () {
    this.refresh();
    this.setData({ showStoneDetail: true });
  },
  closeStoneDetail: function () { this.setData({ showStoneDetail: false }); },

  // 灵石详情底部的「灵石兑灵力」：收起详情，转到原有的兑换弹层。
  openExchangeFromStone: function () {
    this.setData({ showStoneDetail: false, showExchange: true });
  },

  onOpenExchange: function () {
    this.refresh();
    this.setData({ showExchange: true });
  },

  onCloseExchange: function () { this.setData({ showExchange: false }); },

  onExchange: function () {
    const r = store.commitCritical(function (s) { return engine.exchangeQi(s, 1); });
    if (!r.ok) { toast(r.msg); this.refresh(); return; }
    toast('灵石 -' + r.stones + ' · 灵力 +' + r.qi);
    this.refresh();
  },

  // 今日机缘分两步：点入口只开弹窗读叙事，点弹窗里的「前往」才落页。
  // 入口现在在「日常」弹层里，点它顺手把日常收起来。
  onChance: function () { this.setData({ showDaily: false, showChance: true }); },

  onCloseChance: function () { this.setData({ showChance: false }); },

  onChanceGo: function () {
    const action = this.data.chance && this.data.chance.action;
    if (!action || action === 'home') { this.setData({ showChance: false }); return; }
    this.setData({ showChance: false });
    if (action === 'skills') { wx.switchTab({ url: '/pages/skills/skills' }); return; }
    const tile = nav.TILES.filter(function (t) { return t.key === action; })[0];
    if (tile) nav.openTile(getApp(), tile);
  },

  onToggleAchievements: function () {
    const show = !this.data.showAllAchievements;
    const sorted = this.data.achievements.slice().sort(function (a, b) {
      return Number(a.unlocked) - Number(b.unlocked);
    });
    this.setData({ showAllAchievements: show, achievementShown: show ? sorted : sorted.slice(0, 6) });
  },

  // 工具栏三格：成就 / 设置 / 诸界各自点开弹层看详情。
  openAch: function () {
    this.refresh();
    this.setData({ showAch: true });
  },
  closeAch: function () { this.setData({ showAch: false }); },
  openSettings: function () { this.setData({ showSettings: true }); },
  closeSettings: function () { this.setData({ showSettings: false }); },
  openWorld: function () { this.setData({ showWorld: true }); },
  closeWorld: function () { this.setData({ showWorld: false }); },

  openBreak: function () { this.setData({ showBreak: true }); },
  closeBreak: function () { this.setData({ showBreak: false }); },
  // 称号行直接开弹层，不切到称号页：佩戴/卸下当场生效，列表随 refresh 重算。
  openTitles: function () {
    this.refresh();
    this.setData({ showTitles: true });
  },
  closeTitles: function () { this.setData({ showTitles: false }); },

  onBreakthrough: function () {
    const bt = this.data.ov && this.data.ov.breakthrough;
    // 两件事分开判：条件是「够不够格」，灵石是「备不备得齐」。
    // 原来只判前者，灵石不够也会跳进参悟页，再被那边拦下——等于白跳一次。
    if (!bt || !bt.available) {
      toast('条件未齐，先修功法或积战力');
      return;
    }
    if (!bt.stoneReady) {
      toast('布阵灵石还差 ' + Math.max(0, bt.stoneCost - this.data.ov.stone) + ' 枚，去切磋或秘境挣');
      return;
    }
    this.setData({ showBreak: false });
    wx.navigateTo({ url: '/pages/practice/practice?mode=breakthrough' });
  },

  onRetrySync: async function () {
    const r = await store.flushCloud();
    toast(r && r.ok ? '已重新同步' : (r && r.message ? r.message : '同步失败'));
    this.refresh();
  },

  onGoHelp: function () { wx.navigateTo({ url: nav.helpUrl('profile') }); },

  // 自创功法悬浮入口：读回上次拖到的位置，转屏或换机时夹回当前视口的可拖区域。
  initFloat: function () {
    if (typeof wx === 'undefined' || !wx.getStorageSync) return;
    this.floatBounds = floatBounds();
    this.ownPos = floatPos();
    this.setData({ floatStyle: floatStyle(this.ownPos), floatDragging: false });
  },

  onOwnTouchStart: function (event) {
    const t = event.touches && event.touches[0];
    if (!t || !isFinite(t.clientX) || !isFinite(t.clientY)) return;
    this.floatBounds = floatBounds();
    const p = this.ownPos || floatPos();
    this.ownDrag = { sx: t.clientX, sy: t.clientY, x: p.x, y: p.y, moved: false, origin: { x: p.x, y: p.y } };
  },

  onOwnTouchMove: function (event) {
    const d = this.ownDrag;
    const t = event.touches && event.touches[0];
    if (!d || !t || !isFinite(t.clientX) || !isFinite(t.clientY)) return;
    const dx = t.clientX - d.sx;
    const dy = t.clientY - d.sy;
    if (!d.moved && Math.abs(dx) < FLOAT_TAP_SLOP && Math.abs(dy) < FLOAT_TAP_SLOP) return;
    const b = this.floatBounds || floatBounds();
    const x = Math.round(clamp(d.x + dx, b.minX, b.maxX));
    const y = Math.round(clamp(d.y + dy, b.minY, b.maxY));
    d.moved = true;
    d.x = x;
    d.y = y;
    this.ownPos = { x: x, y: y };
    this.setData({ floatStyle: floatStyle(this.ownPos), floatDragging: true });
  },

  onOwnTouchEnd: function () {
    const d = this.ownDrag;
    this.ownDrag = null;
    if (!d) return;
    this.ownPos = { x: d.x, y: d.y };
    this.setData({ floatStyle: floatStyle(this.ownPos), floatDragging: false });
    if (!d.moved) {
      this.openOwn();
      return;
    }
    try { wx.setStorageSync(FLOAT_KEY, { x: d.x, y: d.y, unit: 'px' }); } catch (e) {}
  },

  onOwnTouchCancel: function () {
    const d = this.ownDrag;
    this.ownDrag = null;
    const p = (d && d.origin) || this.ownPos || floatPos();
    this.ownPos = p;
    this.setData({ floatStyle: floatStyle(p), floatDragging: false });
  },

  // 自创功法悬浮入口：轻点跳往独立的自创功法页，不再借背包中转。
  openOwn: function () { wx.navigateTo({ url: '/pages/own/own' }); },

  // 头像是换道相入口：弹层里六尊道相平铺，点中一尊先只看样，定下才写存档。
  openPortraitEditor: function () {
    const s = store.get();
    this.setData({
      showPortraitEditor: true,
      draftPortrait: s.portrait || 0,
    });
  },

  closePortraitEditor: function () { this.setData({ showPortraitEditor: false }); },

  onPickPortrait: function (event) {
    const idx = Number(event.currentTarget.dataset.index);
    if (!isFinite(idx)) return;
    this.setData({ draftPortrait: ((Math.floor(idx) % 6) + 6) % 6 });
  },

  onSavePortrait: function () {
    const portrait = this.data.draftPortrait;
    const r = store.commitCritical(function (s) {
      return engine.updateRole(s, { portrait: portrait });
    });
    if (!r.ok) { toast(r.msg); return; }
    this.setData({ showPortraitEditor: false });
    this.refresh();
    toast('道相已换');
  },

  // 名字是立道号入口。弹窗里那个输入框是 type="nickname"，属于隐私接口：
  // 没过授权就开，输入框会静默带不出微信昵称，玩家只会以为是自己手机的问题。
  openNameEditor: function () {
    const self = this;
    privacy.ensure().then(function (ok) {
      if (!ok) { toast('同意隐私保护指引后才能立道号'); return; }
      const s = store.get();
      self.setData({
        showNameEditor: true,
        draftName: s.roleName || '',
      });
    });
  },

  closeNameEditor: function () { this.setData({ showNameEditor: false }); },

  onRoleNameInput: function (event) { this.setData({ draftName: event.detail.value }); },

  onSaveName: function () {
    const name = this.data.draftName;
    const r = store.commitCritical(function (s) {
      return engine.updateRole(s, { name: name });
    });
    if (!r.ok) { toast(r.msg); return; }
    this.setData({ showNameEditor: false });
    this.refresh();
    toast('道号已定下');
  },

  onGoGuide: function () { wx.navigateTo({ url: '/pages/guide/guide' }); },

  onOpenPrivacy: function () { wx.navigateTo({ url: '/pages/help/help?topic=privacy' }); },

  // 游客想去登录：先摘掉游客标记，再进登录页（那边还能再选一次本机玩）。
  onGoLogin: function () {
    getApp().leaveGuest();
    wx.reLaunch({ url: '/pages/login/login' });
  },

  onToggleSfx: function () {
    const self = this;
    const keys = ['low', 'mid', 'off'];
    wx.showActionSheet({
      itemList: ['轻 · 最柔和', '中 · 标准音量', '关 · 完全静音'],
      success: function (res) {
        const next = sfx.setLevel(keys[res.tapIndex] || 'low');
        self.setData({ sfxLabel: SFX_LABEL[next] || '轻' });
        if (next !== 'off') sfx.play('hit');
      },
      fail: function () { /* 取消就不动 */ },
    });
  },

  // 皮肤三档：跟随系统 / 白天 / 夜晚。选完当场生效，不做「下次进来才变」——
  // 玩家点它就是想立刻看一眼；原生栏、tabBar、页面底色一起换（都在 theme.syncPage 里）。
  onPickTheme: function () {
    const self = this;
    const keys = ['auto', 'light', 'night'];
    wx.showActionSheet({
      itemList: ['跟随系统 · 手机开深色就用夜里这套', '白天 · 宣纸彩墨', '夜晚 · 墨玉夜'],
      success: function (res) {
        const mode = keys[res.tapIndex] || 'auto';
        pageTheme.setMode(mode);
        pageTheme.syncPage(self);
        tabBar.sync(self, 0);
        self.setData({ themeLabel: pageTheme.label(mode) });
      },
      fail: function () { /* 取消就不动 */ },
    });
  },

  onEquipTitle: function (event) {
    const id = event.currentTarget.dataset.id;
    const r = store.commitCritical(function (s) { return engine.equipTitle(s, id); });
    toast(r.ok ? (r.equipped ? '已佩戴' : '已卸下') : r.msg);
    this.refresh();
  },

  onExportSave: function () {
    const code = engine.exportSaveCode(store.get());
    // 存档码要落到剪贴板：被拒时仍然把码显示出来，玩家可以长按手动复制。
    privacy.guard(function () {
      wx.setClipboardData({
        data: code,
        success: function () { toast('存档码已复制，记得存到别处'); },
        fail: function () { toast('存档码已显示，请长按复制'); },
      });
    }, function () { toast('同意隐私保护指引后自动复制；现在可长按手动复制'); });
    this.setData({ showSaveCode: true, saveCode: code });
  },

  closeSaveCode: function () { this.setData({ showSaveCode: false }); },

  openImport: function () { this.setData({ showImport: true }); },
  closeImport: function () { this.setData({ showImport: false }); },

  onImportInput: function (event) { this.setData({ importCode: event.detail.value }); },

  onPasteImport: function () {
    const self = this;
    privacy.guard(function () {
      wx.getClipboardData({
        success: function (res) { self.setData({ importCode: (res.data || '').trim() }); },
        fail: function () { toast('读取剪贴板失败'); },
      });
    }, function () { toast('同意隐私保护指引后即可读取剪贴板'); });
  },

  onImportSave: function () {
    const r = engine.importSaveCode((this.data.importCode || '').trim());
    if (!r.ok) { toast(r.msg); return; }
    const self = this;
    wx.showModal({
      title: '导入存档',
      content: '会覆盖当前全部进度，确定导入？',
      confirmText: '确定导入',
      success: function (res) {
        if (!res.confirm) return;
        store.replace(r.state);
        self.setData({ showImport: false, importCode: '' });
        toast('存档已导入');
        self.refresh();
      },
    });
  },

  onReset: function () {
    const self = this;
    wx.showModal({
      title: '重置存档',
      content: '所有关卡进度、功法、称号与灵力灵石都会清空，且无法撤销。',
      confirmText: '确认重置',
      confirmColor: '#b4453c',
      success: function (res) {
        if (!res.confirm) return;
        store.reset();
        toast('已重置，从头再来');
        self.refresh();
      },
    });
  },

  onSignOut: function () {
    wx.showModal({
      title: '退出登录',
      content: '本机缓存会被清空，云端存档保留。下次用同一账号登录可继续。',
      confirmText: '退出',
      success: async function (res) {
        if (!res.confirm) return;
        const flushed = await store.flushCloud();
        if (!flushed.ok) {
          wx.showModal({
            title: '同步未成功',
            content: '当前有改动暂未写入云端，退出会清掉本机缓存。仍要退出吗？',
            confirmText: '仍要退出',
            confirmColor: '#b4453c',
            success: async function (again) {
              if (!again.confirm) return;
              const out = await cloud.auth.signOut();
              if (out && out.error) { toast('退出失败：' + (out.error.message || '请重试')); return; }
              await store.signOut();
              getApp().resetSession();
              getApp().awaitingLogin = true;
              wx.reLaunch({ url: '/pages/login/login' });
            },
          });
          return;
        }
        const out = await cloud.auth.signOut();
        if (out && out.error) { toast('退出失败：' + (out.error.message || '请重试')); return; }
        await store.signOut();
        getApp().resetSession();
        getApp().awaitingLogin = true;
        wx.reLaunch({ url: '/pages/login/login' });
      },
    });
  },

  onShareAppMessage: function () { return share.appMessage(store.get()); },
  onShareTimeline: function () { return share.timeline(store.get()); },

  noop: function () {},
});
