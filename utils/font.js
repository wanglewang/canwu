'use strict';

// 云端字体加载：霞鹜文楷屏显版（案 A · 2026-12-25 拍板，见 docs/reviews/070）。
// 标题、页头与数字统一走 --font-display 的第一支 'WenKai Screen'；
// 加载失败静默回落到 --font-display 里宋体那一截，正文黑体不受影响。
//
// 三条纪律：
//   1. 只在冷启动加载一次，fire-and-forget：字体晚到一两秒自然生效，不阻塞首屏；
//   2. 地址只出自 utils/asset-host.js 的 font()，带版本号绕缓存；
//   3. fail 不抛错——断网、域名白名单没配、基础库过旧都回落系统字体，游戏照常可玩。

const assetHost = require('./asset-host.js');

// family 名与 styles/tokens.wxss 里 --font-display 的第一支保持一致。
const FAMILY = 'WenKai Screen';

let attempted = false;

function load() {
  if (attempted) return Promise.resolve(false);
  attempted = true;
  if (typeof wx === 'undefined' || !wx.loadFontFace) return Promise.resolve(false);
  return new Promise(function (resolve) {
    wx.loadFontFace({
      global: true,
      family: FAMILY,
      source: 'url("' + assetHost.font('wenkai-screen') + '")',
      desc: { weight: 400 },
      success: function () { resolve(true); },
      fail: function () { resolve(false); },
    });
  });
}

module.exports = { FAMILY: FAMILY, load: load };
