'use strict';

const pageTheme = require('../../utils/theme.js');
const tabBar = require('../../utils/tab-bar.js');
const kit = require('../../utils/page-kit.js');
const store = require('../../utils/store.js');
const engine = require('../../utils/game.js');
const share = require('../../utils/share.js');
const copy = require('../../data/copy.js');
const nav = require('../../data/navigation.js');

function toast(title) {
    wx.showToast({ title: title, icon: 'none', duration: 1800 });
}

Page({
    data: {
        themeTone: 'light',
        viewState: 'ready',
        ov: null,
        tiles: nav.TILES,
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

        // 六格各报一条真实读数：入口不只是功能名，也顺手说明这里现在有什么。
        const logCount = (state.log || []).length;
        const metaOf = {
            battle: '已胜 ' + ov.wins + ' 场',
            secret: '寻灵探宝',
            board: '战力 ' + ov.power,
            titles: '已得 ' + ov.titlesCount + ' / ' + ov.titlesTotal,
            log: '共 ' + logCount + ' 条',
            library: '未得 ' + Math.max(0, ov.skillTotal - ov.unlockedCount) + ' 门',
        };
        const tiles = nav.TILES.map(function (t) {
            return {
                key: t.key,
                label: t.label,
                glyph: t.glyph,
                url: t.url,
                meta: metaOf[t.key] || '',
            };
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
