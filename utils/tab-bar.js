'use strict';

const assetHost = require('./asset-host.js');

// 自绘底栏的选中态与主题由所在页面在 onShow / 切肤后同步；这里只收一处写 setData。
// 主页（第 0 格）用带远景山水的整幅底栏水波（home 目录），其余两格仍用原来的短水波（bag 目录）。
function sync(page, selected) {
    if (!page || typeof page.getTabBar !== 'function') return;
    const bar = page.getTabBar();
    if (!bar || !bar.setData) return;
    const home = selected === 0;
    bar.setData({
        selected: selected,
        home: home,
        waveUrl: home ? assetHost.home('tab-wave') : assetHost.bag('tab-wave'),
        themeTone: (page.data && page.data.themeTone) || 'light',
    });
}

module.exports = { sync: sync };
