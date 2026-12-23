'use strict';

const nav = require('../data/navigation.js');

// 三个 tab 的图标名与 data/navigation.js 的顺序一致；顺序与文案都取 navigation.js，不再另抄一份。
// 图标走 assets/bag 下的描金线稿（亭台 / 钱袋），与洞天宝库页同一套山水底栏。
const ICONS = { profile: 'tab-home', skills: 'tab-bag', index: 'tab-sect' };

Component({
    data: {
        selected: 0,
        themeTone: 'light',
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
