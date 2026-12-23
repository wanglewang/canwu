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

// 六门在宗门竖幅全景插画上的落点（百分比，相对插画宽高）：
// 演武台（插剑的石台）、秘境洞窟（蓝色旋涡）、金榜石碑、红柱印亭、卷册长廊、多层藏经阁。
// 坐标由图上六座建筑的实位读出，改了插画必须同步重标。
const SPOT_OF = {
    battle: [27, 90],
    secret: [86, 65],
    board: [31.5, 63.5],
    titles: [64, 67],
    log: [68, 89],
    library: [61, 32.5],
};

function toast(title) {
    wx.showToast({ title: title, icon: 'none', duration: 1800 });
}

Page({
    data: {
        themeTone: 'light',
        viewState: 'ready',
        art: { sect: assetHost.sect('sect-scroll') },
        ov: null,
        tiles: nav.TILES.map(function (t) {
            return { key: t.key, label: t.label, url: t.url, spot: SPOT_OF[t.key] || [50, 50] };
        }),
        // 宗门事务：今日功课、闭关吐纳与最近事迹都由存档现算，不摆假数据。
        questText: '',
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
        const quest = ov.quest || { doneCount: 0, total: 3, claimed: false, ready: false };

        let questText = '三课 ' + quest.doneCount + ' / ' + quest.total;
        if (quest.claimed) questText += ' · 今日已领';
        else if (quest.ready) questText += ' · 可领奖';
        else questText += ' · 尚差 ' + Math.max(0, quest.total - quest.doneCount) + ' 件';
        const idleText = idleReady
            ? '已坐 ' + pending.minutes + ' 分 · 可收 +' + pending.qi + ' 灵力'
            : (ov.qiFull ? '气海已满 · 暂无可收' : '静候灵气 · 回主页打坐');

        const tiles = nav.TILES.map(function (t) {
            return { key: t.key, label: t.label, url: t.url, spot: SPOT_OF[t.key] || [50, 50] };
        });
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
        this.setData({
            viewState: 'ready',
            ov: ov,
            tiles: tiles,
            questText: questText,
            idleText: idleText,
            logs: logs,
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
        const tile = nav.TILES.filter(function (t) { return t.key === key; })[0];
        if (tile) nav.openTile(getApp(), tile);
    },

    // 宗门事务指向主页的日常弹层所在页：那里才是领取与打坐的操作处。
    onGoDaily: function () { wx.switchTab({ url: '/pages/profile/profile' }); },

    onGoHelp: function () { wx.navigateTo({ url: nav.helpUrl('index') }); },

    onShareAppMessage: function () { return share.appMessage(store.get()); },
    onShareTimeline: function () { return share.timeline(store.get()); },
});
