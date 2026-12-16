'use strict';

const nav = require('../data/navigation.js');

// 三个 tab 的图标名与 app.json 一致；顺序与文案都取 navigation.js，不再另抄一份。
const ICONS = { index: 'home', skills: 'book', profile: 'seal' };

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
