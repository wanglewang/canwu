'use strict';

const pageTheme = require('../../utils/theme.js');
const store = require('../../utils/store.js');
const worldData = require('../../data/world.js');
const nav = require('../../data/navigation.js');
const copy = require('../../data/copy.js');
const share = require('../../utils/share.js');

Page({
    data: {
        themeTone: 'light',
        logs: [],
        worlds: [],
        worldOpen: false,
        copy: copy.UI,
    },

    onLoad: function () {
        pageTheme.syncPage(this);
        this.listener = this.refresh.bind(this);
        store.subscribe(this.listener);
        this.setData({
            worlds: worldData.WORLDS.map(function (w) {
                return { id: w.id, label: w.label, name: w.name, enabled: w.enabled };
            }),
        });
        this.refresh();
    },

    onShow: function () { pageTheme.syncPage(this); this.refresh(); },

    onUnload: function () { store.unsubscribe(this.listener); },

    refresh: function () {
        const state = store.get();
        // 落款时间只在展示层格式化一次，存档里仍是原始时间戳，不另存字段。
        const pad = function (n) { return n < 10 ? '0' + n : '' + n; };
        const seal = function (at) {
            if (!at) return '';
            const d = new Date(at);
            return (d.getMonth() + 1) + '月' + d.getDate() + '日 · ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
        };
        const logs = (state.log || []).slice(0, 30).map(function (l) {
            return { text: l.text, at: l.at, time: seal(l.at) };
        });
        this.setData({ logs: logs });
    },

    onToggleWorld: function () { this.setData({ worldOpen: !this.data.worldOpen }); },

    onGoHelp: function () { wx.navigateTo({ url: nav.helpUrl('log') }); },

    onShareAppMessage: function () { return share.page(copy.SHARE.log, '/pages/log/log'); },
    onShareTimeline: function () { return share.pageTimeline(copy.SHARE.log); },
});
