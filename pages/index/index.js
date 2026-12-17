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

    onGoHelp: function () { wx.navigateTo({ url: nav.helpUrl('index') }); },

    onShareAppMessage: function () { return share.appMessage(store.get()); },
    onShareTimeline: function () { return share.timeline(store.get()); },
});
