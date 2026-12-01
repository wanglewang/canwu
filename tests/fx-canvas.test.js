'use strict';

// 参悟页画布粒子层（pages/practice/fx-canvas.js）+ 特效层的画布分支（fx-layer.js canvasOn）。
// 画布层是 2026-11 从 DOM 粒子换过来的：一个 canvas 节点代替几十个 view，粒子上限按机型分档。
// 纯逻辑（emit / step / count）不碰 canvas，这里直接跑；draw 喂一个假 ctx，只验它调了什么。
// 零依赖，直接 node tests/fx-canvas.test.js 即可跑。
const assert = require('assert');
const fs = require('fs');
const path = require('path');

global.wx = { vibrateShort: function () {} };

const visual = require('../data/visual.js');
const sfx = require('../utils/sfx.js');
const fxl = require('../pages/practice/fx-layer.js');
const fxc = require('../pages/practice/fx-canvas.js');

sfx.play = function () {};
sfx.tone = function () {};

let passed = 0;
function ok(name) { passed += 1; console.log('OK  ' + name); }

// 可复现的随机：每次调用给一个 0..0.999 的定值，断言不依赖真随机。
function seqRnd() {
  let k = 0;
  return function () { k = (k * 7 + 3) % 1000; return k / 1000; };
}

function makeCap(cap) { return fxc.createFxCanvas({ cap: cap, rnd: seqRnd() }); }

// 推进 t 毫秒（按 16ms 一帧走，模拟真实帧率；step 单帧封顶 50ms，不能一步推完）。
function run(ms, fx) {
  for (let t = 0; t < ms; t += 16) fx.step(0.016);
}

// 假 ctx：记下每一条画布调用，好断言「这一帧画了什么、用什么合成」。
function fakeCtx() {
  const calls = [];
  const ctx = {};
  ['clearRect', 'beginPath', 'arc', 'stroke', 'fill', 'save', 'restore', 'translate', 'rotate', 'moveTo', 'lineTo', 'closePath', 'fillRect'].forEach(function (m) {
    ctx[m] = function () { calls.push([m].concat(Array.prototype.slice.call(arguments))); };
  });
  ctx.createRadialGradient = function () {
    calls.push(['createRadialGradient'].concat(Array.prototype.slice.call(arguments)));
    // 把色标也记下来：纹色合环 / 光头用的是哪支颜色，光靠画了几个圆看不出来。
    return { addColorStop: function (at, color) { calls.push(['colorStop', at, color]); } };
  };
  // strokeStyle 也要记：终点合环是描边，不是渐变，光数圆圈分不出它用的哪支纹色。
  let stroke = '';
  Object.defineProperty(ctx, 'strokeStyle', {
    get: function () { return stroke; },
    set: function (v) { stroke = v; calls.push(['strokeStyle', v]); },
  });
  // 光头宽度随连收连续加码，只数 arc 看不出来——要能读到每次描边的线宽。
  let lw = 0;
  Object.defineProperty(ctx, 'lineWidth', {
    get: function () { return lw; },
    set: function (v) { lw = v; calls.push(['lineWidth', v]); },
  });
  return { ctx: ctx, calls: calls };
}

function bareVm() {
  return { cells: [], cols: 4, fx: null, comboText: '', progress: 0, scoreText: '0', gradeNow: 'C' };
}

function makeLayer() {
  const patches = [];
  const fx = fxl.createFxLayer({
    setData: function (p) { patches.push(p); },
    isAlive: function () { return true; },
  });
  return { fx: fx, patches: patches };
}

const CUR = { burstList: [], sparkList: [], mineFxList: [], linkPathList: [], lineFlashList: [], popList: [] };
function ON(extra) {
  return Object.assign({ sceneOn: false, haptic: {}, canvasOn: true, glow: '#6fd4e8', cap: 60 }, extra || {});
}

(async function main() {
  // ---- 机型分档：iOS / 开发工具高档，安卓按 benchmarkLevel，取不到按中档 ----
  {
    assert.strictEqual(visual.qualityOf(null), 'mid', '取不到设备信息应按中档');
    assert.strictEqual(visual.qualityOf({ platform: 'ios' }), 'high', 'iOS 应按高档');
    assert.strictEqual(visual.qualityOf({ platform: 'devtools', benchmarkLevel: -1 }), 'high', '开发工具应按高档');
    assert.strictEqual(visual.qualityOf({ platform: 'android', benchmarkLevel: -1 }), 'mid', '安卓 benchmarkLevel=-1 是「不知道」，应按中档');
    assert.strictEqual(visual.qualityOf({ platform: 'android', benchmarkLevel: 0 }), 'low', 'benchmarkLevel 0 应是低档');
    assert.strictEqual(visual.qualityOf({ platform: 'android', benchmarkLevel: 15 }), 'low', '15 应是低档上沿');
    assert.strictEqual(visual.qualityOf({ platform: 'android', benchmarkLevel: 16 }), 'mid', '16 应进中档');
    assert.strictEqual(visual.qualityOf({ platform: 'android', benchmarkLevel: 35 }), 'mid', '35 应是中档上沿');
    assert.strictEqual(visual.qualityOf({ platform: 'android', benchmarkLevel: 36 }), 'high', '36 应进高档');
    assert.strictEqual(visual.canvasCapOf('low'), 24);
    assert.strictEqual(visual.canvasCapOf('mid'), 60);
    assert.strictEqual(visual.canvasCapOf('high'), 120);
    assert.strictEqual(visual.canvasCapOf('nope'), 60, '未知档位应回落中档，不是 undefined');
    assert.ok(visual.MOTION.canvas.low < visual.MOTION.canvas.mid && visual.MOTION.canvas.mid < visual.MOTION.canvas.high, '三档上限应递增');
    assert.strictEqual(visual.MOTION.particleCap, 12, 'DOM 回退档的上限不该被画布档带偏');
    ok('机型分档：iOS 高档、安卓按 benchmarkLevel、未知中档；三档上限递增，DOM 回退线不动');
  }

  // ---- 每种事件都出粒子，且形状合法 ----
  {
    const types = [
      { type: 'hit', x: 50, y: 50, angle: 30, both: true, color: '#fff' },
      { type: 'gold', x: 50, y: 50, color: '#fff', colors: ['#fff', '#eee'] },
      { type: 'bad', x: 50, y: 50, color: '#000' },
      { type: 'combo', x: 50, y: 50, color: '#fff', colors: ['#fff'] },
      { type: 'spark', x: 50, y: 50, color: '#fff' },
      { type: 'ring', x: 50, y: 50, color: '#fff', r1: 0.9, dots: 3 },
      { type: 'line', x0: 0, y0: 50, x1: 100, y1: 50, n: 10, colors: ['#fff'] },
      { type: 'settle', grade: 'S', x: 50, y: 50, color: '#fff', colors: ['#fff', '#eee'] },
      { type: 'settle', grade: 'A', x: 50, y: 50, color: '#fff', colors: ['#fff'] },
      { type: 'settle', grade: 'B', x: 50, y: 50, color: '#fff', colors: ['#fff'] },
    ];
    types.forEach(function (ev) {
      const fx = makeCap(120);
      const n = fx.emit(ev, { w: 300, h: 300, cell: 50, ox: 10, oy: 10 });
      assert.ok(n > 0, ev.type + '/' + (ev.grade || '') + ' 一粒都没出');
      assert.strictEqual(fx.count(), n, 'count 应等于 emit 的返回值');
    });
    assert.strictEqual(fxc.SHAPES.slice().sort().join(','), 'beam,dot,glow,petal,ring,shard,streak', '形状表变了');
    assert.strictEqual(makeCap(120).emit({ type: 'nope' }, null), 0, '未知事件类型应返回 0');
    assert.strictEqual(makeCap(120).emit(null, null), 0, '空事件应返回 0');
    ok('八种事件都出粒子，未知类型 / 空事件返回 0');
  }

  // ---- 粒子上限：永不超过 cap；满了后来的事件少放几粒，有额度至少给 1 粒 ----
  {
    const fx = makeCap(24);
    for (let i = 0; i < 40; i += 1) fx.emit({ type: 'gold', x: 50, y: 50, color: '#fff', colors: ['#fff'] }, null);
    assert.strictEqual(fx.count(), 24, '超出上限了：' + fx.count());
    assert.strictEqual(fx.cap, 24);
    // 额度只剩 1：再来的事件不是整团不画——挤掉最老的 3 粒，至少给出斩光 + 白闪 + 小环。
    // 「不要有一下突然没特效」：那会被读成没点上。
    const fx2 = makeCap(10);
    fx2.emit({ type: 'spark', x: 50, y: 50, color: '#fff' }, null);   // 8 粒碎屑 + 白闪 + 小环 = 10（满）
    assert.strictEqual(fx2.count(), 10, '前置：火花应正好把 10 额度填满');
    const late = fx2.emit({ type: 'hit', x: 20, y: 20, color: '#fff' }, null);
    assert.strictEqual(late, 3, '满额后来的一团应挤掉 ceil(10/4)=3 粒、拿到 3 粒：' + late);
    assert.strictEqual(fx2.count(), 10, '挤掉后总数应仍等于 cap');
    // 后来者不许把先来的整团清光：每团最多挤 ceil(cap/4)
    const fx3 = makeCap(4);
    const a = fx3.emit({ type: 'bad', x: 10, y: 10, color: '#000' }, null);   // 3 粒墨点 + 暗晕 = 4
    const b = fx3.emit({ type: 'spark', x: 90, y: 90, color: '#fff' }, null);  // 挤 2 → 白闪 + 小环
    assert.strictEqual(a, 4);
    assert.strictEqual(b, 2, '后来的火花应只剩白闪 + 小环：' + b);
    assert.strictEqual(fx3.count(), 4, '挤掉后总数应仍等于 cap');
    // 环与白闪是「这一下有多重」的记号：低档机金招放满 24 时，它们一定在——碎屑让位，不让它们
    const fx4 = makeCap(24);
    const f4 = fakeCtx();
    const g = fx4.emit({ type: 'gold', x: 50, y: 50, color: '#fff', colors: ['#fff'] }, null);
    assert.strictEqual(g, 24, '低档机的金招一团应正好填满：' + g);
    run(150, fx4);   // 第二道环迟 120ms，走过去再数
    fx4.draw(f4.ctx, 400, 400, 50);
    const strokes = f4.calls.filter(function (c) { return c[0] === 'stroke'; }).length;
    assert.strictEqual(strokes, 2, '金招的两道环被碎屑挤掉了');
    assert.ok(f4.calls.some(function (c) { return c[0] === 'createRadialGradient'; }), '金招的白闪被碎屑挤掉了');
    ok('粒子上限：永不超过 cap；满了挤最老的给后来者让路（每团 ≤ ceil(cap/4)）；环与白闪不被挤掉');
  }

  // ---- 位置换算：百分比 → 画布像素，ox / oy 偏移算进去 ----
  {
    const fx = makeCap(120);
    // 只放一粒的事件：ring 带 dots=0 → 1 粒 ring
    fx.emit({ type: 'ring', x: 100, y: 50, color: '#fff', r1: 1, dots: 0 }, { w: 300, h: 200, cell: 50, ox: 10, oy: 20 });
    const f = fakeCtx();
    fx.draw(f.ctx, 400, 400, 50);
    const arcs = f.calls.filter(function (c) { return c[0] === 'arc'; });
    assert.strictEqual(arcs.length, 1, 'ring 应画一个圆');
    assert.strictEqual(arcs[0][1], 310, 'x 应是 ox + 100% × w = 310');
    assert.strictEqual(arcs[0][2], 120, 'y 应是 oy + 50% × h = 120');
    assert.ok(arcs[0][3] > 0, '半径应为正');
    // 钉旗 / 解旗 / 拒绝：dots 0 就只有一圈，不能因为「有额度至少给 1 粒」多撒一粒
    assert.strictEqual(fx.count(), 1, 'dots:0 的环旁边多了一粒');
    ok('位置换算：百分比按盘面像素算，盘面偏移 ox / oy 算进去；dots:0 只有一圈');
  }

  // ---- 寿命：到点就死；单帧封顶 50ms，后台切回来不会一步跳到寿命尽头 ----
  {
    const fx = makeCap(120);
    fx.emit({ type: 'ring', x: 50, y: 50, color: '#fff', r1: 1, dots: 0 }, null);
    run(200, fx);
    assert.strictEqual(fx.count(), 1, 'ring 0.42s 的寿命，200ms 还活着');
    run(400, fx);
    assert.strictEqual(fx.count(), 0, '过了寿命还活着');
    const fx2 = makeCap(120);
    fx2.emit({ type: 'ring', x: 50, y: 50, color: '#fff', r1: 1, dots: 0 }, null);
    fx2.step(10);   // 一帧 10 秒：封顶按 50ms 算
    assert.strictEqual(fx2.count(), 1, '单帧 10 秒把 0.42s 的粒子一步弄死了：dt 没封顶');
    fx2.step(-1);
    assert.strictEqual(fx2.count(), 1, '负 dt 不该倒退或报错');
    fx2.clear();
    assert.strictEqual(fx2.count(), 0, 'clear 没清空');
    ok('寿命：到点就死；单帧 dt 封顶 50ms；负 dt 与 clear 安全');
  }

  // ---- 延迟粒子：ring 的第二道环迟一步才画 ----
  {
    const fx = makeCap(120);
    fx.emit({ type: 'gold', x: 50, y: 50, color: '#fff', colors: ['#fff', '#eee'] }, null);
    const rings = 2;   // gold 一团两道环，第二道 delay 0.12
    const f0 = fakeCtx();
    fx.draw(f0.ctx, 400, 400, 50);
    const strokes0 = f0.calls.filter(function (c) { return c[0] === 'stroke'; }).length;
    run(60, fx);   // 还没到 120ms
    const fh = fakeCtx();
    fx.draw(fh.ctx, 400, 400, 50);
    assert.strictEqual(fh.calls.filter(function (c) { return c[0] === 'stroke'; }).length, strokes0, '第二道环该迟一步，60ms 就画出来了');
    run(150, fx);  // 过了 120ms
    const f1 = fakeCtx();
    fx.draw(f1.ctx, 400, 400, 50);
    const strokes1 = f1.calls.filter(function (c) { return c[0] === 'stroke'; }).length;
    assert.ok(strokes1 > strokes0, '第二道环该在 delay 之后才出现：' + strokes0 + ' → ' + strokes1);
    assert.ok(rings === 2, 'gold 一团两道环的约定变了');
    ok('延迟粒子：第二道环迟一步才上屏');
  }

  // ---- draw：失误用普通合成画暗色，其余叠光；画完把 ctx 还原 ----
  {
    const fx = makeCap(120);
    fx.emit({ type: 'bad', x: 50, y: 50, color: '#2b2a2e' }, null);
    let f = fakeCtx();
    fx.draw(f.ctx, 400, 400, 50);
    assert.strictEqual(f.ctx.globalCompositeOperation, 'source-over', '画完没还原合成模式');
    assert.strictEqual(f.ctx.globalAlpha, 1, '画完没还原透明度');
    assert.strictEqual(f.calls[0][0], 'clearRect', '每帧开头应清画布');
    assert.ok(f.calls.some(function (c) { return c[0] === 'arc'; }), '墨点没画');

    const fx2 = makeCap(120);
    fx2.emit({ type: 'spark', x: 50, y: 50, color: '#e6cd8a' }, null);
    f = fakeCtx();
    fx2.draw(f.ctx, 400, 400, 50);
    assert.ok(f.calls.some(function (c) { return c[0] === 'fillRect'; }), '碎屑（长条）没画');

    const fx2b = makeCap(120);
    fx2b.emit({ type: 'hit', x: 50, y: 50, color: '#fff', angle: 30, both: true }, null);
    f = fakeCtx();
    fx2b.draw(f.ctx, 400, 400, 50);
    assert.ok(f.calls.some(function (c) { return c[0] === 'lineTo'; }), '斩光没画');
    const tail = f.calls.filter(function (c) { return c[0] === 'lineTo'; });
    assert.ok(tail.length >= 8, '斩光两头都散：10 粒里至少 8 条线');

    const fx3 = makeCap(120);
    fx3.emit({ type: 'gold', x: 50, y: 50, color: '#fff', colors: ['#fff', '#eee'] }, null);
    f = fakeCtx();
    fx3.draw(f.ctx, 400, 400, 50);
    assert.ok(f.calls.some(function (c) { return c[0] === 'closePath'; }), '花瓣没画');
    assert.ok(f.calls.some(function (c) { return c[0] === 'restore'; }), 'save 没配 restore');

    // 空画布也要清屏：上一帧的残影不能留着
    const fx4 = makeCap(120);
    f = fakeCtx();
    fx4.draw(f.ctx, 400, 400, 50);
    assert.deepStrictEqual(f.calls, [['clearRect', 0, 0, 400, 400]], '空帧应只 clearRect');
    // 没传 cell 也不该炸
    fx3.draw(f.ctx, 400, 400);
    ok('draw：墨点普通合成、碎屑 / 斩光 / 花瓣各有画法，画完还原 ctx，空帧只清屏');
  }

  // ---- 结算星爆：S 满天、A 四成、B/C 只有一圈环；额度不够先清场再放 ----
  {
    const s = makeCap(120); s.emit({ type: 'settle', grade: 'S', x: 50, y: 50, color: '#fff', colors: ['#fff', '#eee'] }, null);
    const a = makeCap(120); a.emit({ type: 'settle', grade: 'A', x: 50, y: 50, color: '#fff', colors: ['#fff', '#eee'] }, null);
    const b = makeCap(120); b.emit({ type: 'settle', grade: 'B', x: 50, y: 50, color: '#fff', colors: ['#fff'] }, null);
    assert.ok(s.count() > a.count() && a.count() > b.count(), '评级差要看得见：S ' + s.count() + ' / A ' + a.count() + ' / B ' + b.count());
    assert.strictEqual(b.count(), 1, 'B / C 只该有一圈环');
    // 低档机 S 也得放得下，且不超过 24
    const low = makeCap(24);
    low.emit({ type: 'settle', grade: 'S', x: 50, y: 50, color: '#fff', colors: ['#fff'] }, null);
    assert.ok(low.count() > 10 && low.count() <= 24, '低档机 S 星爆应在 11–24 粒：' + low.count());
    // 最后一手刚炸完就收工：额度 < 20 时清掉残屑给结算让位
    const tight = makeCap(30);
    tight.emit({ type: 'gold', x: 10, y: 10, color: '#fff', colors: ['#fff'] }, null);
    assert.ok(tight.count() >= 20, '前置：先让盘上有残屑');
    tight.emit({ type: 'settle', grade: 'A', x: 50, y: 50, color: '#fff', colors: ['#fff'] }, null);
    assert.ok(tight.count() <= 30, '结算超上限了：' + tight.count());
    ok('结算星爆：S > A > B/C，低档机放得下，残屑给结算让位');
  }

  // ---- 特效层画布分支：粒子全交给 fxEvents，DOM 三张表清空——同一团粒子不许画两遍 ----
  // 舞台也要开（sceneOn: true）：否则 DOM 爆发本来就是空，去掉守卫断言也不会红，那是空转。
  {
    const L = makeLayer();
    let vm = bareVm();
    vm.cells = new Array(12).fill(0).map(function (_, i) { return { tone: (i % 3) + 1 }; });
    vm.cols = 4;
    L.fx.frame(vm, CUR, ON({ sceneOn: true }));   // 留一帧纹样快照
    vm.cleared = { key: 1, cells: [0, 1, 2, 3, 4, 5, 6, 7] };
    vm.fx = { key: 1, tone: 'gold' };
    vm.mineFx = { key: 1, type: 'strike', index: 8 };
    let p = L.fx.frame(vm, CUR, ON({ sceneOn: true }));
    assert.ok(Array.isArray(p.fxEvents) && p.fxEvents.length > 0, '画布在位却没出事件');
    assert.deepStrictEqual(p.burstList, [], '画布在位还出了 DOM 爆发：粒子画了两遍');
    assert.deepStrictEqual(p.sparkList, [], '画布在位还出了 DOM 迸溅：粒子画了两遍');
    assert.deepStrictEqual(p.mineFxList, [], '画布在位还出了 DOM 探禁环：粒子画两遍了');
    const sparks = p.fxEvents.filter(function (e) { return e.type === 'spark'; });
    assert.strictEqual(sparks.length, 5, '中档机一次收牌最多画 5 格');
    assert.strictEqual(sparks[0].x, '12.50');
    assert.strictEqual(sparks[0].y, '16.67');
    assert.strictEqual(p.fxEvents.filter(function (e) { return e.type === 'gold'; }).length, 1, '金招事件没出');
    assert.strictEqual(p.fxEvents.filter(function (e) { return e.type === 'ring'; }).length, 1, '探禁环事件没出');
    assert.strictEqual(p.fxEvents.filter(function (e) { return e.type === 'ring'; })[0].r1, 0.95, '踩禁的第一道环半径应取 cfg.r1');
    // 残留：画布建起来之前 DOM 粒子已经摆上了节点，画布在位后第一帧必须把它们摘掉，不然画两遍。
    // 这才是返回处那三行守卫真正守的东西——burstList 在画布分支里根本不会被赋值。
    vm.cleared = { key: 2, cells: [9, 10, 11] };
    vm.fx = { key: 2, tone: 'good' };
    p = L.fx.frame(vm, Object.assign({}, CUR, { sparkList: ['keep'], mineFxList: ['keep'] }), ON({ sceneOn: true }));
    assert.deepStrictEqual(p.sparkList, [], '画布在位却把残留的 DOM 迸溅节点留着：粒子画了两遍');
    assert.deepStrictEqual(p.mineFxList, [], '画布在位却把残留的 DOM 探禁环节点留着：粒子画了两遍');
    // 没画布（DOM 回退）：同一帧只出 DOM 粒子，fxEvents 为空
    const L2 = makeLayer();
    vm = bareVm();
    vm.cells = new Array(12).fill(0).map(function () { return { tone: 2 }; }); vm.cols = 4;
    L2.fx.frame(vm, CUR, { sceneOn: true, haptic: {} });
    vm.cleared = { key: 1, cells: [0, 1, 2] };
    vm.fx = { key: 1, tone: 'gold' };
    p = L2.fx.frame(vm, CUR, { sceneOn: true, haptic: {} });
    assert.deepStrictEqual(p.fxEvents, [], 'DOM 回退还出了画布事件');
    assert.strictEqual(p.sparkList.length, 2, 'DOM 回退的迸溅上限应是 2 处');
    assert.strictEqual(p.burstList.length, 1);
    // 画布在位但不放心（sceneOn=false）也要出：画布不受样板开关管
    const L3 = makeLayer();
    vm = bareVm();
    vm.fx = { key: 1, tone: 'good' };
    p = L3.fx.frame(vm, CUR, ON({ sceneOn: false }));
    assert.strictEqual(p.fxEvents[0].type, 'hit', '正判应出 hit 斩光');
    assert.deepStrictEqual(p.burstList, [], 'sceneOn=false 时 DOM 爆发应为空');
    ok('画布分支：粒子只走 fxEvents，DOM 三张表清空，不画两遍；回退路不受影响');
  }

  // ---- 命中落点：玩法交了格就落在那一格，没交落在盘面中上 ----
  {
    const L = makeLayer();
    let vm = bareVm();
    vm.cells = new Array(36).fill(0); vm.cols = 6;
    vm.fx = { key: 1, tone: 'good', cell: 8 };
    let p = L.fx.frame(vm, CUR, ON());
    assert.strictEqual(p.fxEvents[0].x, '41.67', '第 8 格（6 列）应在 x = 2.5/6');
    assert.strictEqual(p.fxEvents[0].y, '25.00', '第 8 格应在 y = 1.5/6');
    vm = bareVm();
    vm.fx = { key: 2, tone: 'good' };
    p = L.fx.frame(vm, CUR, ON());
    assert.strictEqual(p.fxEvents[0].x, '50.00');
    assert.strictEqual(p.fxEvents[0].y, '44.00', '没交格应落在盘面中上');
    vm = bareVm();
    vm.cells = new Array(9).fill(0).map(function () { return { tone: 1 }; }); vm.cols = 3;
    vm.fx = { key: 3, tone: 'good', cell: 99 };   // 越界的格：当作没交
    p = L.fx.frame(vm, CUR, ON());
    assert.strictEqual(p.fxEvents[0].x, '50.00', '越界格号不该落到盘外');
    vm = bareVm();
    vm.fx = { key: 4, tone: 'bad' };
    p = L.fx.frame(vm, CUR, ON());
    assert.strictEqual(p.fxEvents[0].type, 'bad');
    assert.strictEqual(p.fxEvents[0].color, visual.FX.ink, '失误墨点应取 FX.ink');
    assert.strictEqual(p.fxEvents[1], undefined, '失误不该再出别的团');
    ok('命中落点：交了格落格心，没交落中上，越界当没交，失误只一团墨');
  }

  // ---- 整行 / 整列扫光：画布那条线撒几粒碎屑按上限分档；DOM 扫光照旧 ----
  {
    const mk = function (cap) {
      const L = makeLayer();
      const vm = bareVm();
      vm.cells = new Array(100).fill(0); vm.cols = 10;
      vm.match = { rows: 10 };
      vm.linesClear = { key: 1, rows: [3], cols: [2] };
      return L.fx.frame(vm, CUR, ON({ cap: cap }));
    };
    let p = mk(24);
    assert.strictEqual(p.fxEvents.length, 2, '一横一竖该出两条线的事件');
    assert.strictEqual(p.fxEvents[0].n, 6, '低档一条线撒 6 粒');
    assert.strictEqual(p.fxEvents[0].y0, '35.00', '第 3 行的线应在 35%');
    assert.strictEqual(p.fxEvents[1].x0, '25.00', '第 2 列的线应在 25%');
    assert.strictEqual(p.lineFlashList.length, 2, 'DOM 扫光与画布并存：扫光仍要出');
    p = mk(60);
    assert.strictEqual(p.fxEvents[0].n, 10, '中档一条线撒 10 粒');
    p = mk(120);
    assert.strictEqual(p.fxEvents[0].n, 14, '高档一条线撒 14 粒');
    p = mk(60);
    assert.strictEqual(p.fxEvents[0].n, 10);
    ok('整行 / 整列扫光：画布碎屑按上限定 6 / 10 / 14，DOM 扫光照旧');
  }

  // ---- 连击里程碑：画布出 combo 团，DOM 爆发不出；同 combo 不重播（舞台同开，守卫才是真守卫） ----
  {
    const L = makeLayer();
    let vm = bareVm();
    vm.comboText = 'x5';
    let p = L.fx.frame(vm, CUR, ON({ sceneOn: true }));
    assert.strictEqual(p.fxEvents[0].type, 'combo', '连击到 5 应出 combo 团');
    assert.strictEqual(p.fxEvents[0].tier, 5, '里程碑事件没带 tier，画布只能画同一副环');
    assert.strictEqual(p.fxEvents[0].power, 1);
    assert.strictEqual(p.comboFocus, 5, '连击牌没拿到 5 连演出等级');
    assert.deepStrictEqual(p.burstList, [], '画布在位还出了 DOM 爆发');
    p = L.fx.frame(vm, CUR, ON());
    assert.deepStrictEqual(p.fxEvents, [], 'combo 没变却重播了');
    vm = bareVm();
    vm.comboText = 'x20';
    p = L.fx.frame(vm, CUR, ON());
    assert.strictEqual(p.fxEvents[0].tier, 20, '20 连应带 tier 20');
    assert.strictEqual(p.fxEvents[0].power, 1.3, '连击 20 的力度应更大');
    assert.strictEqual(p.comboFocus, 20, '连击牌没拿到 20 连演出等级');
    vm = bareVm();
    vm.comboText = 'x7';
    p = L.fx.frame(vm, CUR, ON());
    assert.deepStrictEqual(p.fxEvents, [], '7 不是里程碑');
    ok('连击里程碑：画布出 combo 团，力度随里程碑递增，同 combo 不重播');
  }

  // ---- 里程碑演出分三级：环数与核心白闪随 tier 变，不是同一圈换个倍数 ----
  {
    function ringsOf(tier, cap) {
      const fx = fxc.createFxCanvas({ cap: cap || 60 });
      fx.emit({ type: 'combo', tier: tier, x: 50, y: 50, color: '#fff', colors: ['#fff', '#f6d'], power: 1 }, null);
      run(250, fx);   // 四道环最后一道延迟 210ms，跑到它出现
      const f = fakeCtx();
      fx.draw(f.ctx, 400, 400, 40);
      return { arcs: f.calls.filter(function (c) { return c[0] === 'arc'; }).length, count: fx.count() };
    }
    const t3 = ringsOf(3), t5 = ringsOf(5), t10 = ringsOf(10), t20 = ringsOf(20);
    assert.strictEqual(t3.arcs, 1, '三层连锁应只有一圈：' + t3.arcs);
    assert.strictEqual(t5.arcs, 3, '五连应两圈加一团核心白闪：' + t5.arcs);
    assert.strictEqual(t10.arcs, 4, '十连应三圈加核心白闪：' + t10.arcs);
    assert.strictEqual(t20.arcs, 5, '二十连应四圈加核心白闪：' + t20.arcs);
    assert.ok(t20.count > t10.count && t10.count > t5.count && t5.count > t3.count, '火花数没随里程碑递增');
    const low = ringsOf(20, 24);
    assert.ok(low.count <= 24, '低档机二十连超出粒子上限：' + low.count);
    assert.strictEqual(low.arcs, 5, '低档机被碎屑挤掉了环与白闪');
    ok('里程碑演出：3/5/10/20 连的环数与火花数逐级递增，低档机也不丢环');
  }

  // ---- 分层音效：映射唯一、接在判定音之后，不与同一帧的判定音叠成和弦 ----
  {
    assert.strictEqual(sfx.chainSound(1), null, '一层连锁不该响连锁音');
    assert.strictEqual(sfx.chainSound(2), 'chain2');
    assert.strictEqual(sfx.chainSound(3), 'chain3');
    assert.strictEqual(sfx.chainSound(9), 'chain5', '五层以上应封顶在 chain5');
    assert.strictEqual(sfx.milestoneSound(7), null, '非里程碑不该响里程碑音');
    assert.strictEqual(sfx.milestoneSound(10), 'combo10');
    assert.strictEqual(sfx.gradeSound('S'), 'settleS');
    assert.strictEqual(sfx.gradeSound('A'), 'clear');
    assert.strictEqual(sfx.gradeSound('C'), 'settle');
    assert.strictEqual(sfx.gradeSound('F'), 'fail');

    const L = makeLayer();
    const played = [];
    const pending = [];
    const realPlay = sfx.play;
    const realTimeout = global.setTimeout;
    const realClear = global.clearTimeout;
    sfx.play = function (name) { played.push(name); };
    global.setTimeout = function (fn, ms) { pending.push({ fn: fn, ms: ms }); return pending.length; };
    global.clearTimeout = function () {};
    try {
      const gold = bareVm();
      gold.fx = { key: 1, tone: 'gold' };
      gold.chain = 3;
      L.fx.frame(gold, CUR, ON());
      const chainTimers = pending.filter(function (x) { return x.ms === 90; });
      assert.strictEqual(chainTimers.length, 1, '连锁音没有排到判定音之后');
      chainTimers[0].fn();
      assert.strictEqual(played[0], 'chain3', '三层连锁响了错的音：' + played[0]);
      const combo = bareVm();
      combo.comboText = 'x10';
      L.fx.frame(combo, CUR, ON());
      const comboTimers = pending.filter(function (x) { return x.ms === 190; });
      assert.strictEqual(comboTimers.length, 1, '里程碑音没有排到连锁音之后');
      comboTimers[0].fn();
      assert.strictEqual(played[1], 'combo10', '十连响了错的音：' + played[1]);
    } finally {
      sfx.play = realPlay;
      global.setTimeout = realTimeout;
      global.clearTimeout = realClear;
    }
    ok('分层音效：2/3/5 连锁与 5/10/20 里程碑各有映射，并在判定音之后一拍响');
  }

  // ---- 粒子配色：画布上的粒子没有 CSS 可挂，三支通用色只在 data/visual.js 写一处 ----
  {
    const dir = path.join(__dirname, '..');
    const fxcSrc = fs.readFileSync(path.join(dir, 'pages', 'practice', 'fx-canvas.js'), 'utf8');
    const fxlSrc = fs.readFileSync(path.join(dir, 'pages', 'practice', 'fx-layer.js'), 'utf8');
    const pjSrc = fs.readFileSync(path.join(dir, 'pages', 'practice', 'practice.js'), 'utf8');
    assert.ok(/#[0-9a-fA-F]{6}/.test(visual.FX.gold) && /#[0-9a-fA-F]{6}/.test(visual.FX.warm) && /#[0-9a-fA-F]{6}/.test(visual.FX.ink), 'FX 三色应为六位十六进制');
    assert.ok(!/#[0-9a-fA-F]{3,6}\b/.test(fxcSrc.replace(/'#[0-9a-fA-F]{6}'/g, '').replace(/rgba\(0,0,0,0\)/g, '')), 'fx-canvas 里写了字面色值（渐变末端的透明色除外）');
    assert.ok(/visual\.FX\.ink/.test(fxcSrc) && /visual\.FX\.warm/.test(fxcSrc), 'fx-canvas 应从 data/visual.js 取色');
    assert.ok(/visual\.FX\.gold/.test(fxlSrc) && /visual\.FX\.warm/.test(fxlSrc) && /visual\.FX\.ink/.test(fxlSrc), 'fx-layer 应从 data/visual.js 取色');
    // 页面：画布事件不进 setData；建不起来退回 DOM 粒子
    assert.ok(/delete fr\.fxEvents/.test(pjSrc) && /self\.emitFx\(events\)/.test(pjSrc), '画布事件该从补丁里摘出去再 setData');
    assert.ok(/canvasOn: false/.test(pjSrc), '画布建不起来没有退路');
    assert.ok(/fxNode\.requestAnimationFrame/.test(pjSrc), '画布帧没用 canvas 节点自己的 rAF');
    // 「量好几何才走画布」：节点挂上到量好之间隔一次异步测量，那一拍仍走 DOM 粒子，不让粒子掉在地上；
    // 换局 / 卸载时上下文与几何一起作废，不许拿着旧节点的上下文接着画。
    assert.ok(/canvasOn: self\.data\.canvasOn && !!self\.fxCtx && !!self\.fxGeom/.test(pjSrc), '画布还没量好就把粒子交给它了（那一拍会什么都没有）');
    assert.ok((pjSrc.match(/this\.fxCtx = null;/g) || []).length >= 3, '换局 / 卸载 / 建不起来三处都要作废上下文：' + (pjSrc.match(/this\.fxCtx = null;/g) || []).length);
    assert.ok(/this\.stopFxLoop\(\);\s*\n\s*this\.fxCtx = null;\s*\n\s*this\.fxGeom = null;/.test(pjSrc), '换局时没把上下文与几何一起作废');
    // WXML：画布盖在盘面上，pointer-events 关掉
    const wxss = fs.readFileSync(path.join(dir, 'pages', 'practice', 'practice.wxss'), 'utf8');
    assert.ok(/\.fx-canvas\s*\{[^}]*pointer-events:\s*none/.test(wxss), '画布没关触摸，会挡住划刀 / 滑块');
    assert.ok(/z-index:\s*6/.test(wxss.match(/\.fx-canvas\s*\{[^}]*\}/)[0]), '画布层级变了');
    ok('配色真源：三支通用色只在 data/visual.js；页面摘事件、退路、rAF、画布不碰触摸');
  }

  // ---- 三秀连锁递进：金招落在收牌重心、力度随层数递增、三层起荡一圈环并轻震盘面 ----
  {
    const mk = function (chain, extra) {
      const L = makeLayer();
      const vm = bareVm();
      vm.cells = new Array(36).fill(0).map(function () { return { tone: 1 }; }); vm.cols = 6;
      vm.chain = chain;
      vm.fx = { key: 1, tone: 'gold' };
      vm.pop = { key: 1, x: 41.7, y: 58.3, text: '+36', tone: 'gold' };
      Object.assign(vm, extra || {});
      return L.fx.frame(vm, Object.assign({}, CUR), ON({ sceneOn: true }));
    };
    // 一层：金招落在飘分重心（收在哪里就在哪里炸），不在盘面中上
    let p = mk(1);
    const gold = p.fxEvents.filter(function (e) { return e.type === 'gold'; })[0];
    assert.strictEqual(gold.x, '41.70', '金招没落在收牌重心');
    assert.strictEqual(gold.y, '58.30', '金招没落在收牌重心');
    assert.strictEqual(gold.power, 1, '一层连锁力度应为 1');
    assert.strictEqual(p.fxEvents.filter(function (e) { return e.type === 'combo'; }).length, 0, '一层不该荡环');
    assert.strictEqual(p.shake, 0, '一层不该震屏');
    // 两层：力度 1.2，还不震
    p = mk(2);
    assert.strictEqual(p.fxEvents.filter(function (e) { return e.type === 'gold'; })[0].power, 1.2, '两层力度应是 1.2');
    assert.strictEqual(p.shake, 0, '两层不该震屏');
    // 三层：力度 1.4 + 盘心一圈环 + 震屏
    p = mk(3);
    assert.strictEqual(p.fxEvents.filter(function (e) { return e.type === 'gold'; })[0].power, 1.4, '三层力度应是 1.4');
    const rings = p.fxEvents.filter(function (e) { return e.type === 'combo'; });
    assert.strictEqual(rings.length, 1, '三层起该从盘心荡一圈环');
    assert.strictEqual(rings[0].power, 1.15);
    assert.strictEqual(p.shake, 1, '三层起该震屏');
    // 五层：力度封顶 1.5，环更大
    p = mk(5);
    assert.strictEqual(p.fxEvents.filter(function (e) { return e.type === 'gold'; })[0].power, 1.5, '五层力度应封顶 1.5');
    assert.strictEqual(p.fxEvents.filter(function (e) { return e.type === 'combo'; })[0].power, 1.3);
    // 没交飘分：落格心；都没交：落中上
    p = mk(1, { pop: null, fx: { key: 1, tone: 'gold', cell: 8 } });
    assert.strictEqual(p.fxEvents[0].x, '41.67', '没飘分时金招该落格心（第 8 格：行 1 列 2）');
    assert.strictEqual(p.fxEvents[0].y, '25.00');
    p = mk(1, { pop: null, fx: { key: 1, tone: 'gold' } });
    assert.strictEqual(p.fxEvents[0].x, '50.00');
    assert.strictEqual(p.fxEvents[0].y, '44.00');
    // 上一帧的旧飘分不算「这一帧交的」：重心不该被旧飘分拖走
    const L = makeLayer();
    let vm = bareVm();
    vm.cells = new Array(36).fill(0).map(function () { return { tone: 1 }; }); vm.cols = 6;
    vm.pop = { key: 1, x: 10, y: 10, text: '+1', tone: 'good' };
    L.fx.frame(vm, Object.assign({}, CUR), ON({ sceneOn: true }));   // 这一帧吃掉 pop.key=1
    vm.fx = { key: 5, tone: 'gold' };
    p = L.fx.frame(vm, Object.assign({}, CUR), ON({ sceneOn: true }));
    assert.strictEqual(p.fxEvents[0].x, '50.00', '旧飘分被当成了这一帧的重心');
    // 失误不震：三层连锁的帧里若是 bad（罚时），盘不该抖
    p = mk(3, { fx: { key: 1, tone: 'bad' } });
    assert.strictEqual(p.shake, 0, '失误不该震屏');
    ok('三秀连锁递进：金招落收牌重心，力度 1 / 1.2 / 1.4 / 1.5，三层起荡环 + 震屏，失误不震');
  }

  // ---- 盘面轻震：符炸 / 同色符 / 踩禁震，钉旗不震；相邻两次各重播；DOM 回退路也震 ----
  {
    const L = makeLayer();
    let vm = bareVm();
    vm.cells = new Array(36).fill(0).map(function () { return { tone: 1 }; }); vm.cols = 6;
    let cur = Object.assign({}, CUR);   // 像页面一样把上一帧的 shake 接着传
    vm.mineFx = { key: 1, type: 'strike', index: 8 };
    let p = L.fx.frame(vm, cur, ON());
    assert.strictEqual(p.shake, 1, '踩禁 / 四邻符该震屏');
    cur = Object.assign({}, cur, { shake: p.shake });
    vm.mineFx = { key: 2, type: 'flag', index: 3 };
    p = L.fx.frame(vm, cur, ON());
    assert.strictEqual(p.shake, 1, '钉旗不该震屏（序号不该动）');
    vm.mineFx = { key: 3, type: 'win', index: 0 };
    p = L.fx.frame(vm, cur, ON());
    assert.strictEqual(p.shake, 2, '同色符 / 通关该震屏，且序号 +1（相邻两次换类才重播）');
    p = L.fx.frame(vm, Object.assign({}, cur, { shake: p.shake }), ON());
    assert.strictEqual(p.shake, 2, '同一个 mineFx.key 重播了震屏');
    // 从页面现状接续：上一帧是 1，这一帧再震 → 2
    vm.mineFx = { key: 4, type: 'strike', index: 1 };
    p = L.fx.frame(vm, Object.assign({}, CUR, { shake: 1 }), ON());
    assert.strictEqual(p.shake, 2, '震屏序号没从页面现状接续');
    // DOM 回退路（没画布）照样震：震屏是 CSS 类，与画布无关
    const L2 = makeLayer();
    vm = bareVm();
    vm.cells = new Array(36).fill(0).map(function () { return { tone: 1 }; }); vm.cols = 6;
    vm.mineFx = { key: 1, type: 'strike', index: 8 };
    p = L2.fx.frame(vm, Object.assign({}, CUR), { sceneOn: true, haptic: {} });
    assert.strictEqual(p.shake, 1, 'DOM 回退路没震屏');
    // 到点撤：240ms 后补一条 shake: 0
    await new Promise(function (r) { setTimeout(r, fxl.SHAKE_MS + 120); });
    assert.deepStrictEqual(L.patches[L.patches.length - 1], { shake: 0 }, '震屏走完没撤类');
    assert.strictEqual(fxl.SHAKE_MS, 240, 'SHAKE_MS 应与 wxss 的 gridShake 时长同值');
    ok('盘面轻震：符炸 / 同色符 / 踩禁震，钉旗不震，序号接续与重播，回退路也震，到点撤');
  }

  // ---- 震屏的样式：只动 transform、WXML 挂奇偶类、flash 交格号真能带到 fx.cell ----
  {
    const dir = path.join(__dirname, '..');
    const wxss = fs.readFileSync(path.join(dir, 'pages', 'practice', 'practice.wxss'), 'utf8');
    const wxml = fs.readFileSync(path.join(dir, 'pages', 'practice', 'practice.wxml'), 'utf8');
    const block = (wxss.match(/@keyframes gridShake\s*\{[^}]*\}[^}]*\}[^}]*\}[^}]*\}[^}]*\}/) || [''])[0];
    assert.ok(block, 'wxss 里没有 gridShake 关键帧');
    assert.ok(!/opacity|left|top|margin|width|height/.test(block), '震屏只许动 transform（减动效关掉时盘要在原位）');
    assert.ok(/\.grid--shake0, \.grid--shake1 \{ animation: gridShake 240ms/.test(wxss), '两个同内容的类与 240ms 时长缺一');
    assert.ok(/hitstop \? 'grid--hitstop' \+ \(hitstop % 2\) : \(shake \? 'grid--shake' \+ \(shake % 2\) : ''\)/.test(wxml), 'WXML 没让顿拍优先并保留震屏奇偶类');
    // C.flash 的第 4 个参数：交了格号就落到 fx.cell；没交不许凭空造出 cell
    const C = require('../minigames/common.js');
    const v = {};
    C.flash(v, 'x', 'good', 7);
    assert.strictEqual(v.fx.cell, 7, 'flash 的格号没带到 fx.cell');
    C.flash(v, 'y', 'good');
    assert.strictEqual(v.fx.cell, undefined, '没交格号却带着 cell');
    C.flash(v, 'z', 'good', -1);
    assert.strictEqual(v.fx.cell, undefined, '负数格号不该带上');
    ok('震屏样式只动 transform、WXML 挂奇偶类、flash 格号真能带到 fx.cell');
  }

  // ---- 里程碑牌面演出：三级类只动 transform，常规 HUD 与沉浸 HUD 都挂 ----
  {
    const dir = path.join(__dirname, '..');
    const wxss = fs.readFileSync(path.join(dir, 'pages', 'practice', 'practice.wxss'), 'utf8');
    const wxml = fs.readFileSync(path.join(dir, 'pages', 'practice', 'practice.wxml'), 'utf8');
    for (const tier of ['5', '10', '20']) {
      const kf = (wxss.match(new RegExp('@keyframes comboFocus' + tier + '\\s*\\{([\\s\\S]*?)\\n\\}')) || ['', ''])[1];
      assert.ok(kf, '缺 comboFocus' + tier + ' 关键帧');
      assert.ok(!/opacity|left|top|margin|width|height/.test(kf), '里程碑演出只许动 transform：' + tier);
      assert.ok(wxss.indexOf('.combo-chip.combo-focus--' + tier) >= 0, '常规连击牌没挂 ' + tier + ' 级演出');
      assert.ok(wxss.indexOf('.scene-hud__combo.combo-focus--' + tier) >= 0, '沉浸连击牌没挂 ' + tier + ' 级演出');
    }
    assert.ok((wxml.match(/comboFocus >= 20 \?/g) || []).length >= 2, '两处连击牌没按演出等级挂类');
    ok('里程碑牌面：5/10/20 三副 transform 动画，常规与沉浸 HUD 都接住');
  }

  // ---- 并蒂引路径流光：光头沿折线行进、沿路光点依次亮，终点闪晚一拍，两端带纹色 ----
  {
    const geom = { w: 400, h: 300, cell: 40, ox: 80, oy: 60 };
    const pts = [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 100 }];
    const pair = ['#c8483c', '#5a8fa8'];   // 苹果 / 茶盏：两端必须演成两回事
    const ev = { type: 'link', points: pts, color: '#6fd4e8', colors: ['#6fd4e8', '#fff6dc'], pairColors: pair };
    const fx = makeCap(60);
    const pushed = fx.emit(ev, geom);
    assert.ok(pushed >= 8 && pushed <= 22, '路径流光粒子数异常：' + pushed);
    assert.strictEqual(fx.count(), pushed, 'emit 报的粒数和画布里的不一致');
    // 一开始只有靠前的光点亮：delay 按累计路径长度给，整条路同时亮等于没走光。
    fx.step(0.04);
    const f0 = fakeCtx();
    fx.draw(f0.ctx, 560, 420, 40);
    const early = f0.calls.filter(function (c) { return c[0] === 'arc'; }).length;
    // 第一拍只该亮路径最前的一小截（<四成）。只比「小于总数」会被终点闪的延迟骗过：
    // 沿路光点全改成 delay 0 时，终点闪仍不亮，early 照样小于 pushed，断言却空转。
    assert.ok(early > 0 && early <= Math.ceil(pushed * 0.4), '流光没有依次亮起：' + early + '/' + pushed);
    // 光头必须真的走：拖尾起点从折线开头一路挪到竖段上，光点全改成静态时这条会红。
    const move0 = f0.calls.filter(function (c) { return c[0] === 'moveTo'; });
    assert.ok(move0.length >= 1, '光头拖尾没画出来');
    assert.ok(f0.calls.some(function (c) { return c[0] === 'colorStop' && c[2] === pair[0]; }),
      '光头没用起端纹色');
    // 终点白闪落在折线最后一格：ox + 50%*w = 280，oy + 100%*h = 360。
    // 它的 delay 是 0.25、life 0.34，观察时刻必须在 0.25–0.34 之间，推过头它就退场了。
    run(240, fx);
    const f1 = fakeCtx();
    fx.draw(f1.ctx, 560, 420, 40);
    const arcs = f1.calls.filter(function (c) { return c[0] === 'arc'; });
    assert.ok(arcs.some(function (c) { return Math.abs(c[1] - 280) < 1 && Math.abs(c[2] - 360) < 1; }),
      '终点白闪没画在折线末端');
    const move1 = f1.calls.filter(function (c) { return c[0] === 'moveTo'; });
    assert.ok(move1.length >= 1 && (move1[0][1] !== move0[0][1] || move1[0][2] !== move0[0][2]),
      '光头停在原地，没有沿折线走');
    assert.ok(f1.calls.some(function (c) { return c[0] === 'strokeStyle' && c[1] === pair[1]; }),
      '终点合环没用末端纹色');
    const low = makeCap(24);
    assert.ok(low.emit(ev, geom) <= 24, '低档机路径流光超出粒子上限');
    ok('并蒂引路径流光：光头沿折线走、沿路依次亮、两端带纹色、终点闪晚一拍、低档机不超预算');
  }

  // ---- 特效层 link 事件：按 key 去重；画布在位才发；DOM 折线回退仍在 ----
  {
    const L = makeLayer();
    const vm = bareVm();
    vm.cells = new Array(36).fill(0).map(function (_, i) { return { tone: i % 2 ? 2 : 1 }; });
    vm.cols = 6;
    L.fx.frame(vm, CUR, ON({ sceneOn: true }));   // 先留一帧收牌前的纹样快照
    vm.link = { cols: 6, rows: 6 };
    vm.cleared = { key: 9, cells: [0, 1] };
    vm.linkPath = { key: 1, points: [{ c: 0, r: 0 }, { c: 2, r: 0 }, { c: 2, r: 2 }] };
    let p = L.fx.frame(vm, CUR, ON({ sceneOn: true }));
    const links = p.fxEvents.filter(function (e) { return e.type === 'link'; });
    assert.strictEqual(links.length, 1, '收对那一帧没发路径流光');
    assert.deepStrictEqual(links[0].pairColors, [visual.CREST_HUE[0], visual.CREST_HUE[1]],
      '流光没带上被收两枚的纹色，整条路演成了同一件事');
    assert.strictEqual(links[0].points.length, 3, '流光没拿到完整折线点');
    assert.strictEqual(links[0].points[2].x, '25.00', '折线坐标没按盘面百分比换算');
    assert.strictEqual(p.linkPathList.length, 2, 'DOM 折线没留着，玩家看不出连的是哪两格');
    p = L.fx.frame(vm, CUR, ON({ sceneOn: true }));
    assert.deepStrictEqual(p.fxEvents, [], '同一条路径 key 重播了流光');
    vm.linkPath = { key: 2, points: [{ c: 1, r: 1 }, { c: 3, r: 1 }] };
    p = L.fx.frame(vm, CUR, ON({ sceneOn: true }));
    assert.strictEqual(p.fxEvents.filter(function (e) { return e.type === 'link'; }).length, 1, '新路径没发流光');
    vm.linkPath = { key: 3, points: [{ c: 1, r: 1 }, { c: 3, r: 1 }] };
    p = L.fx.frame(vm, CUR, ON({ sceneOn: true, canvasOn: false }));
    assert.deepStrictEqual(p.fxEvents, [], 'DOM 回退时还发画布事件');
    assert.strictEqual(p.linkPathList.length, 1, 'DOM 回退的折线也没了');
    ok('并蒂引流光接线：按 key 去重、画布在位才发、DOM 折线照旧');
  }

  // ---- 拐点迸花与连收升温：亮点钉在折点上，层数越高越猛，低档机不超预算 ----
  {
    const geom = { w: 400, h: 300, cell: 40, ox: 0, oy: 0 };
    // 两段折线各 200 / 150 / 200px，两个真拐点在累计长度的 0.364 / 0.636 处。
    const pts = [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 50 }, { x: 100, y: 50 }];
    const knots = [0.364, 0.636];
    const base = { type: 'link', points: pts, colors: ['#333333'],
      pairColors: ['#111111', '#222222'] };
    const none = makeCap(60).emit(Object.assign({}, base, { chain: 1, knots: [] }), geom);
    const one = makeCap(60).emit(Object.assign({}, base, { chain: 1, knots: knots }), geom);
    const hot = makeCap(60).emit(Object.assign({}, base, { chain: 8, knots: knots }), geom);
    // 只查「emit 报了几粒」不够：得证明 knots 真被消费、chain 真改了消费端。
    assert.ok(one > none, 'knots 没被消费：有没有拐点发出来的粒子数一样');
    assert.ok(hot > one, '连收升温没生效：8 连与 1 连的拐点花一样多');
    const low = makeCap(24);
    assert.ok(low.emit(Object.assign({}, base, { chain: 8, knots: knots }), geom) <= 24,
      '低档机拐点花超出粒子上限');
    // 拐点花落在真拐点附近，不是沿路均分（均分时上一条断言仍可能因多撒几粒而假绿）。
    const fx = makeCap(60);
    fx.emit(Object.assign({}, base, { chain: 8, knots: knots }), geom);
    run(200, fx);
    const f = fakeCtx();
    fx.draw(f.ctx, 400, 300, 40);
    const atKnot = f.calls.filter(function (c) {
      return c[0] === 'arc' && Math.abs(c[1] - 200) < 4 && (Math.abs(c[2]) < 4 || Math.abs(c[2] - 150) < 4);
    });
    assert.ok(atKnot.length >= 2, '拐点花没画在折点位置');
    ok('拐点迸花：按 knots 落在折点、连收升温加粒、低档机不超预算');
  }

  // ---- 双端收束再迸散：收对同帧不起爆，等光头走到终点才炸；先有反向收束环 ----
  {
    const geom = { w: 400, h: 300, cell: 40, ox: 0, oy: 0 };
    const fx = makeCap(60);
    fx.emit({ type: 'spark', x: 50, y: 50, color: '#ffffff', delay: 0.25 }, geom);
    const early = fakeCtx();
    fx.draw(early.ctx, 400, 300, 40);
    const earlyArcs = early.calls.filter(function (c) { return c[0] === 'arc'; });
    assert.strictEqual(earlyArcs.length, 1, '碎屑和收束环同帧起了，没有先后两拍');
    // 收束环从格外拢进来：第一帧半径就该接近一格，而不是从零长大。
    assert.ok(earlyArcs[0][3] > 30, '没有从外向内收的收束环');
    run(300, fx);
    const late = fakeCtx();
    fx.draw(late.ctx, 400, 300, 40);
    assert.ok(late.calls.filter(function (c) { return c[0] === 'arc'; }).length > 1,
      '延后的那一簇迸散没出现');

    // 特效层接线：本帧收对时给 delay，并把折点比例交给画布。
    const L = makeLayer();
    const vm = bareVm();
    vm.cells = new Array(36).fill(0).map(function () { return { tone: 1 }; }); vm.cols = 6;
    vm.link = { cols: 6, rows: 6 };
    L.fx.frame(vm, CUR, ON());   // 收牌前的纹样快照
    vm.cleared = { key: 9, cells: [0, 1] };
    // 三点折线两段等长：唯一拐点在路径一半处。
    vm.linkPath = { key: 1, points: [{ c: 0, r: 0 }, { c: 2, r: 0 }, { c: 2, r: 2 }] };
    vm.fx = { key: 1, tone: 'good' };
    const p = L.fx.frame(vm, CUR, ON());
    const sparks = p.fxEvents.filter(function (e) { return e.type === 'spark'; });
    const links = p.fxEvents.filter(function (e) { return e.type === 'link'; });
    assert.ok(sparks.length >= 1, '收对那一帧没发迸溅');
    assert.strictEqual(sparks[0].delay, fxl.LINK_ARRIVE_S, '迸散没等到光头到达那一拍');
    assert.strictEqual(links[0].knots.length, 1, '拐点比例没交给画布');
    assert.ok(Math.abs(links[0].knots[0] - 0.5) < 0.01, '拐点比例算错');
    ok('双端收束再迸散：先收束环后迸溅、特效层按收对帧给 delay 与拐点');
  }

  // ---- 收束跟着光头走：两枚纹在光快到时才被拢住，普通门节奏不动 ----
  {
    const geom = { w: 400, h: 300, cell: 40, ox: 0, oy: 0 };
    const g = fxl.LINK_GATHER_S;
    const at = fxl.LINK_ARRIVE_S;
    assert.ok(g > 0 && g < at, '收束起拍必须落在光头行进途中');

    const fx = makeCap(60);
    fx.emit({ type: 'spark', x: 50, y: 50, color: '#ffffff', delay: at, gather: g }, geom);
    const f0 = fakeCtx();
    fx.draw(f0.ctx, 400, 300, 40);
    assert.strictEqual(f0.calls.filter(function (c) { return c[0] === 'arc'; }).length, 0,
      '收束环没跟着光头走：收对同帧就画了');
    run(200, fx);   // 0.192s，环正从格外往中心收
    const f1 = fakeCtx();
    fx.draw(f1.ctx, 400, 300, 40);
    const mid = f1.calls.filter(function (c) { return c[0] === 'arc'; });
    assert.strictEqual(mid.length, 1, '光头行进途中没看到收束环');
    assert.ok(mid[0][3] > 6 && mid[0][3] < 42, '收束环没在向中心收：' + mid[0][3]);
    run(100, fx);   // 0.288s，迸散接上
    const f2 = fakeCtx();
    fx.draw(f2.ctx, 400, 300, 40);
    assert.ok(f2.calls.filter(function (c) { return c[0] === 'arc'; }).length >= 2,
      '光到终点时迸散没接上收束');

    // 普通门不带 gather：仍从收对同帧起环，原来那一路节奏一行没动。
    const plain = makeCap(60);
    plain.emit({ type: 'spark', x: 50, y: 50, color: '#ffffff' }, geom);
    const fp = fakeCtx();
    plain.draw(fp.ctx, 400, 300, 40);
    // 收束环 + 白闪 + 小环同帧起，共三枚圆；若普通门也被误加了 gather，这里只剩后两枚。
    assert.strictEqual(fp.calls.filter(function (c) { return c[0] === 'arc'; }).length, 3,
      '普通门的即时收束被并蒂引的改动带偏了');

    // 特效层只给并蒂引那一帧交起拍，其它门传 0。
    const L = makeLayer();
    const vm = bareVm();
    vm.cells = new Array(36).fill(0).map(function () { return { tone: 1 }; }); vm.cols = 6;
    vm.link = { cols: 6, rows: 6 };
    L.fx.frame(vm, CUR, ON());
    vm.cleared = { key: 9, cells: [0, 1] };
    vm.linkPath = { key: 1, points: [{ c: 0, r: 0 }, { c: 2, r: 0 }, { c: 2, r: 2 }] };
    vm.fx = { key: 1, tone: 'good' };
    let p = L.fx.frame(vm, CUR, ON());
    let sp = p.fxEvents.filter(function (e) { return e.type === 'spark'; });
    assert.strictEqual(sp[0].gather, fxl.LINK_GATHER_S, '收束起拍没交给画布');
    const vm2 = bareVm();
    vm2.cells = new Array(36).fill(0).map(function () { return { tone: 1 }; }); vm2.cols = 6;
    L.fx.frame(vm2, CUR, ON());
    vm2.cleared = { key: 10, cells: [0, 1] };
    vm2.fx = { key: 2, tone: 'good' };
    p = L.fx.frame(vm2, CUR, ON());
    sp = p.fxEvents.filter(function (e) { return e.type === 'spark'; });
    assert.strictEqual(sp[0].gather, 0, '其它门也被带上了收束延迟');
    ok('收束跟随光头：光行途中才拢、到点即炸，普通门节奏不动');
  }

  // ---- 连收连续加码：光头每层变粗，余温环两层起且随层数荡得更远 ----
  {
    const geom = { w: 400, h: 300, cell: 40, ox: 0, oy: 0 };
    const path = [{ x: 0, y: 0 }, { x: 50, y: 0 }];
    function beamWidth(chain) {
      const fx = makeCap(60);
      fx.emit({ type: 'link', points: path, colors: ['#ffffff'], chain: chain }, geom);
      const f = fakeCtx();
      fx.draw(f.ctx, 400, 300, 40);
      const ws = f.calls.filter(function (c) { return c[0] === 'lineWidth'; }).map(function (c) { return c[1]; });
      return ws.length ? Math.max.apply(null, ws) : 0;
    }
    const widths = [1, 2, 3, 5, 8].map(beamWidth);
    assert.ok(widths[0] < widths[1] && widths[1] < widths[2] && widths[2] < widths[3] && widths[3] < widths[4],
      '连收没逐层加码：光头宽度 ' + widths.join('/'));

    // 0.8s 时其余粒子都退场了，只剩余温环——用它在场与否与半径验证门槛和递进。
    function afterRing(chain) {
      const fx = makeCap(60);
      fx.emit({ type: 'link', points: path, colors: ['#ffffff'], chain: chain }, geom);
      run(800, fx);
      const f = fakeCtx();
      fx.draw(f.ctx, 400, 300, 40);
      const arcs = f.calls.filter(function (c) { return c[0] === 'arc'; });
      return arcs.length ? arcs[0][3] : 0;
    }
    const a1 = afterRing(1), a2 = afterRing(2), a8 = afterRing(8);
    assert.strictEqual(a1, 0, '一层也发了余温环，连收的余韵没有门槛');
    assert.ok(a2 > 0 && a8 > a2, '余温环没随连收荡得更远：' + a2 + '/' + a8);

    const low = makeCap(24);
    assert.ok(low.emit({ type: 'link', points: path, colors: ['#ffffff'], chain: 8, knots: [0.5] }, geom) <= 24,
      '连续加码顶穿低档机预算');
    ok('连收连续加码：2→3→5→8 每层可见，余温环两层起，低档机不超预算');
  }

  // ---- 命中顿拍与链断冷收：顿挫只在收对时给；连收断了才凉，方向与普通迸溅相反 ----
  {
    const dir = path.join(__dirname, '..');
    const wxss = fs.readFileSync(path.join(dir, 'pages', 'practice', 'practice.wxss'), 'utf8');
    const block = (wxss.match(/@keyframes gridHitstop\s*\{[^}]*\}[^}]*\}[^}]*\}[^}]*\}/) || [''])[0];
    assert.ok(block, 'wxss 里没有 gridHitstop 关键帧');
    // 去掉关键帧声明那一行再查：动画名 gridHitstop 里的 "top" 也会命中 top 关键字。
    const stopBody = block.replace(/^@keyframes[^\n]*/, '');
    assert.ok(!/opacity|left|top|margin|width|height/.test(stopBody), '顿拍只许动 transform');
    assert.strictEqual(fxl.HITSTOP_MS, 110, 'HITSTOP_MS 应与 wxss 的 gridHitstop 同值');
    const L = makeLayer();
    const vm = bareVm();
    vm.fx = { key: 1, tone: 'good' };
    let p = L.fx.frame(vm, CUR, ON());
    assert.strictEqual(p.hitstop, 1, '收对那一瞬没给顿拍');
    vm.fx = { key: 2, tone: 'bad' };
    p = L.fx.frame(vm, Object.assign({}, CUR, { hitstop: p.hitstop }), ON());
    assert.strictEqual(p.hitstop, 1, '失误不该给顿拍');
    await new Promise(function (r) { setTimeout(r, fxl.HITSTOP_MS + 120); });
    assert.deepStrictEqual(L.patches[L.patches.length - 1], { hitstop: 0 }, '顿拍走完没撤类');

    const broke = makeLayer();
    const vmB = bareVm();
    vmB.fx = { key: 1, tone: 'good' }; vmB.chain = 5;
    broke.fx.frame(vmB, CUR, ON());   // 上一帧还连着
    vmB.fx = { key: 2, tone: 'bad' }; vmB.chain = 0;
    const bp = broke.fx.frame(vmB, CUR, ON());
    const br = bp.fxEvents.filter(function (e) { return e.type === 'break'; });
    assert.strictEqual(br.length, 1, '连收断了没有冷收反馈');
    assert.strictEqual(br[0].color, visual.FX.cold, '冷收没用冷色真源');
    const shortChain = makeLayer();
    const vmS = bareVm();
    vmS.fx = { key: 1, tone: 'good' }; vmS.chain = 1;
    shortChain.fx.frame(vmS, CUR, ON());
    vmS.fx = { key: 2, tone: 'bad' }; vmS.chain = 0;
    const sp = shortChain.fx.frame(vmS, CUR, ON());
    assert.strictEqual(sp.fxEvents.filter(function (e) { return e.type === 'break'; }).length, 0,
      '没连过三层也发冷收，把普通误判演成了断链');
    const fx = makeCap(60);
    fx.emit({ type: 'break', x: 50, y: 50, color: visual.FX.cold }, { w: 400, h: 300, cell: 40 });
    const f = fakeCtx();
    fx.draw(f.ctx, 400, 300, 40);
    assert.ok(f.calls.some(function (c) { return c[0] === 'strokeStyle' && c[1] === visual.FX.cold; }),
      '冷收环没用冷色描边');
    ok('顿拍与链断：只在收对时顿、到点撤；连过三层才冷收，冷色来自真源');
  }

  // ---- 纹样本体被吸走：收对帧用上一帧快照做同款浮牌，画布回退路也演 ----
  {
    const L = makeLayer();
    const vm = bareVm();
    // 收牌前快照：两枚不同的纹；玩法 paint 后格子会被清成 crest 0。
    vm.cells = new Array(36).fill(0).map(function (_, i) { return { tone: (i % 8) + 1, crest: (i % 8) + 1 }; });
    vm.cols = 6;
    vm.link = { cols: 6, rows: 6 };
    let p = L.fx.frame(vm, CUR, ON());
    assert.strictEqual(p.gatherList.length, 0, '没收牌就画了浮牌');

    vm.cleared = { key: 9, cells: [0, 7] };
    vm.cells[0].crest = 0; vm.cells[7].crest = 0;   // 玩法已经 paint 成空位
    vm.linkPath = { key: 1, points: [{ c: 0, r: 0 }, { c: 2, r: 0 }] };
    vm.fx = { key: 1, tone: 'good' };
    p = L.fx.frame(vm, CUR, ON());
    assert.strictEqual(p.gatherList.length, 2, '收对帧没给两枚浮牌');
    assert.strictEqual(p.gatherList[0].crest, 1, '浮牌没取收牌前的纹样快照');
    assert.strictEqual(p.gatherList[1].crest, 8, '第二枚浮牌取错了纹样');
    assert.ok(Math.abs(Number(p.gatherList[0].x) - 8.33) < 0.1, '浮牌没落在那一格');
    const again = L.fx.frame(vm, Object.assign({}, CUR, { gatherList: p.gatherList }), ON());
    assert.strictEqual(again.gatherList.length, 2, '同 key 又生成了一批浮牌');

    // 画布不在位也演：这是牌本身，不是粒子。
    const L2 = makeLayer();
    const vm2 = bareVm();
    vm2.cells = new Array(4).fill(0).map(function () { return { tone: 3, crest: 3 }; }); vm2.cols = 2;
    L2.fx.frame(vm2, CUR, ON({ canvasOn: false }));
    vm2.cleared = { key: 3, cells: [0, 1] };
    vm2.linkPath = { key: 2, points: [{ c: 0, r: 0 }, { c: 1, r: 0 }] };
    vm2.fx = { key: 2, tone: 'good' };
    assert.strictEqual(L2.fx.frame(vm2, CUR, ON({ canvasOn: false })).gatherList.length, 2,
      '画布回退路把纹样被吸走演丢了');

    const vm3 = bareVm();
    vm3.cells = vm2.cells.slice();
    vm3.cleared = { key: 4, cells: [0, 1] };
    assert.strictEqual(L.fx.frame(vm3, CUR, ON()).gatherList.length, 0, '没有连线的门也发了浮牌');
    await new Promise(function (r) { setTimeout(r, 380); });
    assert.ok(L.patches.some(function (q) { return q.gatherList && q.gatherList.length === 0; }),
      '浮牌走完没撤场');
    ok('纹样被吸走：取收牌前快照、落在原格、同 key 不重播、回退路也演、到点撤');
  }

  // ---- 浮牌样式：只动 transform、复刻纹样，页面三处初始化都接住 ----
  {
    const dir = path.join(__dirname, '..');
    const wxss = fs.readFileSync(path.join(dir, 'pages', 'practice', 'practice.wxss'), 'utf8');
    const block = (wxss.match(/@keyframes gatherSuck\s*\{[^}]*\}[^}]*\}[^}]*\}/) || [''])[0];
    assert.ok(block, 'wxss 里没有 gatherSuck 关键帧');
    const body = block.replace(/^@keyframes[^\n]*/, '');
    assert.ok(!/opacity|left|top|margin|width|height/.test(body), '吸走动画只许动 transform');
    assert.ok(/\.grid__gather\s*\{[^}]*position:\s*absolute[^}]*z-index:\s*3/.test(wxss),
      '浮牌没压在刚空出来的牌位上');
    const wxml = fs.readFileSync(path.join(dir, 'pages', 'practice', 'practice.wxml'), 'utf8');
    assert.ok(/wx:for="\{\{gatherList\}\}"[\s\S]{0,200}crest--\{\{item\.crest\}\}/.test(wxml),
      '浮牌没用收牌前那一枚纹样');
    const js = fs.readFileSync(path.join(dir, 'pages', 'practice', 'practice.js'), 'utf8');
    assert.ok((js.match(/gatherList:\s*\[\]/g) || []).length >= 3, '页面三处初始化没接住浮牌');
    ok('浮牌样式：吸走只动 transform、压在空位上、复刻纹样、页面三处初始化');
  }

  console.log('\nfx-canvas.test: ' + passed + ' assertions passed');
  process.exit(0);
})().catch(function (e) {
  console.error('FAILED: ' + (e && e.stack ? e.stack : e));
  process.exit(1);
});
