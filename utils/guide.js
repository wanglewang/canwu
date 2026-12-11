'use strict';

// 界面引导看没看过，跟皮肤、音效一样落本地存储，不进游戏存档码。
// 理由：引导只是「这一台设备上有没有教过」，不属于修行进度；
// 塞进存档码会让换了设备的朋友一导入就被迫重看一遍。

const KEY = 'canwu.guide.v1';

function hasWx() {
    return typeof wx !== 'undefined' && !!wx.getStorageSync && !!wx.setStorageSync;
}

function all() {
    if (!hasWx()) return {};
    const v = wx.getStorageSync(KEY);
    return v && typeof v === 'object' ? v : {};
}

function seen(key) {
    return !!all()[key];
}

function mark(key) {
    if (!hasWx()) return;
    const v = all();
    v[key] = true;
    wx.setStorageSync(KEY, v);
}

function reset(key) {
    if (!hasWx()) return;
    const v = all();
    delete v[key];
    wx.setStorageSync(KEY, v);
}

module.exports = { seen: seen, mark: mark, reset: reset };
