'use strict';

// 自绘底栏的选中态与主题由所在页面在 onShow / 切肤后同步；这里只收一处写 setData。
function sync(page, selected) {
    if (!page || typeof page.getTabBar !== 'function') return;
    const bar = page.getTabBar();
    if (!bar || !bar.setData) return;
    bar.setData({
        selected: selected,
        themeTone: (page.data && page.data.themeTone) || 'light',
    });
}

module.exports = { sync: sync };
