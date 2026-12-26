'use strict';

const nav = require('../data/navigation.js');
const assetHost = require('../utils/asset-host.js');

// 三个 tab 的图标名与 data/navigation.js 的顺序一致；顺序与文案都取 navigation.js，不再另抄一份。
// 小图标留在 assets/bag 本地，起伏水波底图走云端素材（asset-host）。
const ICONS = { profile: 'tab-home', skills: 'tab-bag', index: 'tab-sect' };

Component({
    data: {
        selected: 0,
        themeTone: 'light',
        // 波图在服务端整体换过一版（旧合成图烤着整套旧底栏），bag() 没有版本
        // 参数，真机会一直吃旧缓存——这里单独带 v=2 击穿，以后换波图记得升版本。
        waveUrl: assetHost.bag('tab-wave') + '?v=2',
        list: nav.TAB_ORDER.map(function (key) {
            return {
                pagePath: '/pages/' + key + '/' + key,
                text: nav.TAB_LABELS[key],
                icon: ICONS[key],
            };
        }),
    },

    methods: {
        onSwitch: function (event) {
            const index = Number(event.currentTarget.dataset.index);
            const item = this.data.list[index];
            if (!item || index === this.data.selected) return;
            wx.switchTab({ url: item.pagePath });
        },
    },
});
