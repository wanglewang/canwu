'use strict';

const assetHost = require('./asset-host.js');

// 自绘底栏的选中态与主题由所在页面在 onShow / 切肤后同步；这里只收一处写 setData。
// 三个 tab 共用同一套底栏水波与尺寸，不因选中哪一格切换形态。
function sync(page, selected) {
    if (!page || typeof page.getTabBar !== 'function') return;
    const bar = page.getTabBar();
    if (!bar || !bar.setData) return;
    bar.setData({
        selected: selected,
        waveUrl: assetHost.bag('tab-wave'),
        themeTone: (page.data && page.data.themeTone) || 'light',
    });
}

module.exports = { sync: sync };
