'use strict';

const pageTheme = require('../../utils/theme.js');
const tabBar = require('../../utils/tab-bar.js');
const kit = require('../../utils/page-kit.js');
const navParams = require('../../utils/nav-params.js');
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
        quickSkillId: '',
        quickLabel: '去参悟',
        // 在练一门：吸底条与主页共用同一份「现在该练哪门、这一局花多少」。
        practiceCard: null,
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
        const list = engine.getSkillList(state);
        const learned = list.filter(function (s) { return s.unlocked; });
        const rec = engine.recommend(state);

        // 在练一门：名字、当前段位、段位百分比与这一局实价都走引擎现成接口，
        // 页面不自己算系数；没有可练功法时留空，吸底条退回单按钮。
        let practiceCard = null;
        if (rec.id) {
            practiceCard = {
                id: rec.id,
                name: rec.name,
                stageName: rec.rankName || '',
                percent: rec.percent || 0,
                qiCost: engine.practiceCostOf(state, rec.id),
            };
        }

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
            quickSkillId: rec.id || (learned.length > 0 ? learned[0].id : ''),
            // 「参悟」进这一门的详情，「开始参悟」才开一局：两个词分别代表两件事，不再混用。
            quickLabel: rec.id ? '开始参悟' : copy.UI.actions.goSkills,
            practiceCard: practiceCard,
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

    // 宗门把人送进那一门功法的参悟页，不替人开局：难度档、规则速记、上一局评价都在那一屏。
    onQuickPractice: function () {
        const id = this.data.quickSkillId;
        if (!id) {
            wx.switchTab({ url: '/pages/skills/skills' });
            return;
        }
        navParams.setLastSkill(id);
        wx.navigateTo({ url: '/pages/practice/practice?skillId=' + id });
    },

    onGoHelp: function () { wx.navigateTo({ url: nav.helpUrl('index') }); },

    onShareAppMessage: function () { return share.appMessage(store.get()); },
    onShareTimeline: function () { return share.timeline(store.get()); },
});
