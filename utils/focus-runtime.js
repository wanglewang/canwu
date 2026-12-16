'use strict';

// 专注运行态：只写本机存储，不进主存档、不上云。
// 剩余秒数每秒都在变，写主存档会触发高频落盘与云同步防抖；跨设备继续一轮计时也没有意义。
// 杀进程后的对账只依赖本机时间戳（endsAt / startedAt）。

const KEY = 'canwu_focus_runtime_v1';

function read() {
  try {
    if (typeof wx !== 'undefined' && wx.getStorageSync) {
      const v = wx.getStorageSync(KEY);
      if (v && typeof v === 'object' && typeof v.runId === 'string' && v.runId) return v;
    }
  } catch (e) { /* 存储不可用时当作没有运行态 */ }
  return null;
}

function write(runtime) {
  try {
    if (typeof wx !== 'undefined' && wx.setStorageSync) wx.setStorageSync(KEY, runtime);
  } catch (e) { /* 写不进去只影响跨页恢复，不阻断当前这一轮 */ }
}

function clear() {
  try {
    if (typeof wx !== 'undefined' && wx.removeStorageSync) wx.removeStorageSync(KEY);
  } catch (e) { /* 忽略 */ }
}

module.exports = { KEY: KEY, read: read, write: write, clear: clear };
