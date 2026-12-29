'use strict';

const pageTheme = require('../../utils/theme.js');
const tabBar = require('../../utils/tab-bar.js');
const kit = require('../../utils/page-kit.js');
const store = require('../../utils/store.js');
const engine = require('../../utils/game.js');
const share = require('../../utils/share.js');
const copy = require('../../data/copy.js');
const nav = require('../../data/navigation.js');
const assetHost = require('../../utils/asset-host.js');

// 七座建筑在竖幅全景图上的命中区（百分比矩形：左、上、宽、高，相对图宽高）：
// 多层藏经阁塔、金榜石碑、称号亭、秘境洞窟（蓝色漩涡）、演武台（插剑的石台）、
// 卷册长廊，与右下的执事堂。点击区就是建筑本身，图上不叠任何牌子；换图必须同步重标。
// 命中区按 750×1608 的成品图目测落座，相邻热区横向错开或纵向留间隔。
const SPOT_OF = {
    library: [39, 5, 24, 14],
    board: [10, 18, 21, 14],
    titles: [66, 26, 26, 12],
    secret: [15, 42, 24, 12],
    battle: [47, 51, 34, 11],
    log: [5, 62, 35, 12],
    biz: [45, 73, 44, 15],
};

function spotOf(key) {
    const r = SPOT_OF[key] || [30, 30, 40, 40];
    return { left: r[0], top: r[1], width: r[2], height: r[3] };
}

function toast(title) {
    wx.showToast({ title: title, icon: 'none', duration: 1800 });
}

// 六处去处的热区顺序按图从上到下；执事堂不走页面跳转，单独放在末尾。
const TILE_KEYS = ['library', 'board', 'titles', 'secret', 'battle', 'log'];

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

Page({
    data: {
        themeTone: 'light',
        viewState: 'ready',
        art: { sectFull: assetHost.sect('sect-full') },
        tiles: [],
        ov: null,
        // 执事堂弹层：日常四行（机缘 / 打坐 / 份例 / 三课）与最近事迹都在这一层，
        // 画上只有热区与红点，不再摆任何常驻文字。
        showBiz: false,
        bizDot: false,
        questText: '',
        quest: null,
        chance: null,
        showChance: false,
        dailyReady: false,
        dailyGain: '',
        dailyCount: 0,
        dailyTarget: 0,
        dailyLeft: 0,
        dailyClaimed: false,
        dailyPct: 0,
        idleReady: false,
        idleText: '',
        logs: [],
        // 首次进宗门的分步引导，步骤文案由 data/copy.js 统一给。
        tourSteps: copy.TOURS.home,
        syncLabel: '',
        syncTone: 'ok',
        copy: copy.UI,
    },

    onLoad: function () {
        pageTheme.syncPage(this);
        tabBar.sync(this, 2);
        kit.bind(this);
        this.refresh();
    },

    onShow: function () {
        pageTheme.syncPage(this);
        tabBar.sync(this, 2);
        this.refresh();
    },

    onUnload: function () { kit.unbind(this); },

    refresh: function () {
        const state = store.get();
        const ov = engine.getOverview(state);
        const pending = engine.idlePending(state);
        const idleReady = pending.minutes >= 1 && pending.qi >= 1;
        const idleText = idleReady
            ? '已坐 ' + pending.minutes + ' 分 · 灵力 +' + pending.qi + ' / 上限 ' + pending.qiCap
            : '';
        const quest = questView(ov.quest);
        const questRaw = ov.quest || { doneCount: 0, total: 3, claimed: false, ready: false };

        let questText = '任务 ' + questRaw.doneCount + ' / ' + questRaw.total;
        if (questRaw.claimed) questText += ' · 今日已领';
        else if (questRaw.ready) questText += ' · 可领奖';
        else questText += ' · 尚差 ' + Math.max(0, questRaw.total - questRaw.doneCount) + ' 件';

        // 执事堂热区的红点：三课可领或打坐可收，任一成立才亮。
        const bizDot = questRaw.ready || idleReady;

        const tiles = TILE_KEYS.map(function (key) {
            const t = nav.TILES.filter(function (x) { return x.key === key; })[0];
            return { key: key, label: t ? t.label : '', url: t ? t.url : '', spot: spotOf(key) };
        }).concat([{
            key: 'biz',
            label: copy.UI.sect.biz,
            url: '',
            spot: spotOf('biz'),
        }]);

        const logs = (ov.log || []).slice(0, 2).map(function (item) {
            return { text: item.text };
        });

        const sync = store.getSyncStatus();
        let syncLabel = '';
        let syncTone = 'ok';
        if (sync.conflict) {
            syncLabel = '另一台设备也改过进度，请在弹窗里选保留哪一份';
            syncTone = 'error';
        } else if (sync.error) {
            syncLabel = '进度暂未同步到云端：' + sync.error;
            syncTone = 'error';
        } else if (sync.pending || getApp().globalData.offline) {
            syncLabel = '有改动待同步，联网后会自动补写';
            syncTone = 'warn';
        }

        // 从主页迁来的日常四行：数值全部读引擎现值，页面不另算一份。
        const dailyReady = !ov.daily.claimed && ov.daily.count >= ov.daily.target;
        const dailyWill = Math.min(ov.daily.qi, ov.qiFree);
        const dailyGain = dailyWill >= ov.daily.qi
            ? copy.formatGain(dailyWill, 0)
            : (dailyWill > 0
                ? '灵力 +' + dailyWill + '（气海只余 ' + ov.qiFree + '）'
                : '气海满了 · 先练一局再来领');

        this.setData({
            viewState: 'ready',
            ov: ov,
            tiles: tiles,
            bizDot: bizDot,
            questText: questText,
            quest: quest,
            chance: engine.dailyChance(),
            idleReady: idleReady,
            idleText: idleText,
            logs: logs,
            dailyReady: dailyReady,
            dailyGain: dailyGain,
            dailyCount: ov.daily.count,
            dailyTarget: ov.daily.target,
            dailyLeft: Math.max(0, ov.daily.target - ov.daily.count),
            dailyClaimed: !!ov.daily.claimed,
            dailyPct: ov.daily.target ? Math.min(100, Math.round(ov.daily.count / ov.daily.target * 100)) : 0,
            syncLabel: syncLabel,
            syncTone: syncTone,
        });
    },

    onRetrySync: async function () {
        const r = await store.flushCloud();
        toast(r && r.ok ? '已重新同步' : (r && r.message ? r.message : '同步失败，请稍后再试'));
        this.refresh();
    },

    onTile: function (event) {
        const key = event.currentTarget.dataset.key;
        if (key === 'biz') { this.openBiz(); return; }
        const tile = nav.TILES.filter(function (t) { return t.key === key; })[0];
        if (tile) nav.openTile(getApp(), tile);
    },

    // 执事堂：点开半屏弹层，日常四行与最近事迹都在这一层里。
    openBiz: function () {
        this.refresh();
        this.setData({ showBiz: true });
    },
    closeBiz: function () { this.setData({ showBiz: false }); },

    onMeditate: function () {
        const r = store.commitCritical(function (s) { return engine.meditate(s); });
        if (!r.ok) { toast(r.msg); return; }
        toast('打坐 ' + r.minutes + ' 分：灵力 +' + r.qi + '（' + r.qiCap + ' 满）');
        this.refresh();
    },

    onClaimDaily: function () {
        if (!this.data.dailyReady) return;
        const r = store.commitCritical(function (s) { return engine.claimDaily(s); });
        if (!r.ok) { toast(r.msg); this.refresh(); return; }
        let msg = '每日奖励已领：灵力 +' + r.qi;
        if (r.lost > 0) msg += '（气海只余 ' + r.room + ' 点，余下 ' + r.lost + ' 散去）';
        toast(msg);
        this.refresh();
    },

    onClaimQuest: function () {
        const r = store.commitCritical(function (s) { return engine.claimQuest(s); });
        if (!r.ok) { toast(r.msg); this.refresh(); return; }
        toast('每日任务全成：灵石 +' + r.stone);
        this.refresh();
    },

    // 今日机缘分两步：点机缘行只开弹窗读叙事，点弹窗里的「前往」才落页。
    // 机缘行在执事堂弹层里，点它顺手把弹层收起来。
    onChance: function () { this.setData({ showBiz: false, showChance: true }); },

    onCloseChance: function () { this.setData({ showChance: false }); },

    onChanceGo: function () {
        const action = this.data.chance && this.data.chance.action;
        if (!action || action === 'home') { this.setData({ showChance: false }); return; }
        this.setData({ showChance: false });
        if (action === 'skills') { wx.switchTab({ url: '/pages/skills/skills' }); return; }
        const tile = nav.TILES.filter(function (t) { return t.key === action; })[0];
        if (tile) nav.openTile(getApp(), tile);
    },

    onGoHelp: function () { wx.navigateTo({ url: nav.helpUrl('index') }); },

    noop: function () {},

    onShareAppMessage: function () { return share.appMessage(store.get()); },
    onShareTimeline: function () { return share.timeline(store.get()); },
});
