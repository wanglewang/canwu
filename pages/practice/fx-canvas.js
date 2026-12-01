'use strict';

// 参悟页 canvas 粒子层：特效事件 → 一团粒子 → 画到盘面上那一层 2d 画布。
//
// 与 fx-layer.js 的分工：fx-layer 决定「这一手该出什么事件、落在盘面哪个百分比位置」，
// 这里决定「一种事件长什么样」：几粒、什么形状、往哪飞、活多久、怎么淡。
// 纯逻辑（emit / step / count）不碰 canvas，Node 里能测；draw 只认 ctx2d 与像素几何。
//
// 为什么从 DOM 粒子换到画布：旧版每粒一个 view 节点，低端机红线把总数卡在 12——
// 12 粒能画出「撒了一把」，画不出带拖尾的斩光、两层冲击环、结算的星爆。
// 一张画布只有一个节点，帧里的 120 次 arc 是毫秒级；画布只在有粒子活着的那几百毫秒
// 里跑帧，粒子清空就停，所以它仍然不是常驻循环动画（07-performance.md 的那条预算）。
//
// 预算：同时在场的粒子数 ≤ cap（按机型分档，data/visual.js 的 canvasCapOf）。
// 满了不是「这一下整团不画」，而是后来的事件少放几粒——宁可 10 粒变 6 粒，
// 也不要有一下突然没特效（那会被读成没点上）。
//
// 形状（kind）：
//   dot     圆点          —— 失误的墨点、连线连开时的小碎屑
//   shard   长条碎屑      —— 收牌迸溅，带旋转与重力
//   streak  斩光拖尾      —— 沿速度方向拉长的线段，命中与金招
//   petal   花瓣（菱形）  —— 金招与结算星爆
//   ring    空心圆环      —— 只长大不位移；冲击环、连锁环、结算环
//   glow    一团柔光      —— 起手白闪：粒子从静止起飞前的那一下「亮」
//   beam    沿折线行进的光头 + 拖尾 —— 并蒂引的「走出来」：光真的在走路，不是一排灯同时亮
// 半径一律写成「一格的几倍」（r0 / r1 / size 是格的倍数），页面按真实格子的像素换算，
// 这样盘从 6×6 推到 12×12、格从 100rpx 缩到 50rpx，特效跟着缩，不会压住邻格。

const visual = require('../../data/visual.js');

const SHAPES = ['dot', 'shard', 'streak', 'petal', 'ring', 'glow', 'beam'];

const INK = visual.FX.ink;      // 失误墨点：故意是暗色，用普通合成（不叠光）
const WARM = visual.FX.warm;    // 起手白闪
const COLD = visual.FX.cold;    // 链断冷环：连收断了那一拍，热场要凉下来

function lerp(a, b, t) { return a + (b - a) * t; }
function easeOut(t) { return 1 - (1 - t) * (1 - t); }

// 折线上按累计长度取点：拖尾、沿路光点、光头共用一次换算，
// 各自算一遍时最容易在拐点处分叉（一边贴着线、一边穿墙）。
function pointAt(pts, atLen, d) {
  if (!pts || pts.length < 2 || !atLen || !atLen.length) return null;
  const total = atLen[atLen.length - 1];
  const dist = Math.max(0, Math.min(total, d));
  let s = 1;
  while (s < atLen.length - 1 && atLen[s] < dist) s += 1;
  const seg = Math.max(1, atLen[s] - atLen[s - 1]);
  const t = (dist - atLen[s - 1]) / seg;
  return {
    x: lerp(pts[s - 1].x, pts[s].x, t),
    y: lerp(pts[s - 1].y, pts[s].y, t),
    dist: dist,
  };
}

// 透明度曲线：前 8% 从 0 冲到 1，55% 开始退，末端到 0。
// 旧版 DOM 粒子「一过 130ms 就淡成半透明，碎屑还没飞到位就没了」，这里把平台期拉到一半以上。
function alphaOf(t) {
  if (t < 0.08) return t / 0.08;
  if (t < 0.55) return 1;
  return 1 - (t - 0.55) / 0.45;
}

function createFxCanvas(opts) {
  const cap = opts && opts.cap > 0 ? opts.cap : visual.canvasCapOf('mid');
  const rnd = opts && typeof opts.rnd === 'function' ? opts.rnd : Math.random;
  const parts = [];
  let seq = 0;
  let pushed = 0;      // 本团真正放进画布的粒数（挤掉的不算进去）

  function room() { return Math.max(0, cap - parts.length); }
  // 想放 n 粒，实际放几粒。三条规矩：
  //   ① 给本团随后要放的环与白闪留 reserve 个位——它们是「这一下有多重」的记号，宁可少几粒碎屑也要保住；
  //   ② 满了不是「这一下整团不画」：挤掉最老的几粒给后来者让路。最老的正在退场、已经淡了一半，
  //      而后来者是刚发生的事。每团最多挤 ceil(cap / 4)，后来者不许把先来的整团清光；
  //   ③ 要 0 粒就是 0 粒（钉旗只有金圈），不能因为「有额度至少给 1 粒」多撒一粒。
  const evictMax = Math.max(2, Math.ceil(cap / 4));
  function fit(n, reserve) {
    if (n <= 0) return 0;
    const keep = reserve || 0;
    let r = room() - keep;
    if (r <= 0) {
      parts.splice(0, Math.min(parts.length, evictMax));
      r = room() - keep;
    }
    return r <= 0 ? 0 : Math.max(1, Math.min(n, r));
  }
  function push(p) {
    if (!room()) return false;
    p.id = ++seq;
    p.age = 0;
    parts.push(p);
    pushed += 1;
    return true;
  }
  function between(a, b) { return a + rnd() * (b - a); }

  // 一次事件 → 一团粒子。ev 的字段：
  //   type    hit / gold / bad / combo / spark / ring / line / settle / link / break
  //   x, y    盘面百分比（0–100）；line 用 x0,y0,x1,y1
  //   color   主色；colors 多色轮转（金招、结算）
  //   power   0.6–1.4，连锁层数越高越大
  //   angle   度；hit 的扇面朝向（划刀那一道的光按刀路方向散）
  //   both    hit 专用：沿 angle 与 angle+180 两头都散（刀路是一条线，不是一支箭）
  //   r1      ring 的终点半径（格的倍数）；dots ring 顺便撒几粒
  function emit(ev, geom) {
    if (!ev || !ev.type) return 0;
    // geom: { w, h, cell, ox, oy } —— 盘面的像素宽高与一格的像素（cell 由 draw 用，这里不取）；
    // ox / oy 是盘面左上角在画布里的偏移（画布比盘面四周各大一圈，粒子飞出盘沿才不会被画布边裁掉）。
    const g = geom || { w: 1, h: 1, cell: 40, ox: 0, oy: 0 };
    const ox = g.ox || 0;
    const oy = g.oy || 0;
    const x = ox + ev.x / 100 * g.w;
    const y = oy + ev.y / 100 * g.h;
    const pw = ev.power || 1;
    const color = ev.color || WARM;
    const colors = ev.colors && ev.colors.length ? ev.colors : [color];
    pushed = 0;

    function streak(cx, cy, deg, sp, life, c, width) {
      const a = deg * Math.PI / 180;
      return push({
        kind: 'streak', x: cx, y: cy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, g: 120,
        life: life, size: width, color: c,
      });
    }

    switch (ev.type) {
      case 'hit': {
        // 命中：沿刀路方向的扇面斩光 + 一圈小环 + 起手白闪
        const n = fit(10, 2);   // 留 2：白闪 + 小环
        const base = ev.angle || 0;
        const heads = ev.both ? [base, base + 180] : [base];
        for (let i = 0; i < n; i++) {
          const h = heads[i % heads.length];
          streak(x, y, h + between(-46, 46), between(220, 420) * pw, between(0.26, 0.4), colors[i % colors.length], between(1.6, 3));
        }
        push({ kind: 'glow', x, y, life: 0.18, r0: 0.2, r1: 0.75, color: WARM });
        push({ kind: 'ring', x, y, life: 0.36, r0: 0.15, r1: 0.95, lw: 2.5, color: color });
        break;
      }
      case 'gold': {
        // 金招（重斩 / 连锁 / 大合成）：花瓣星爆 + 两层环，第二层迟 120ms 跟上
        const n = fit(22, 3);  // 留 3：白闪 + 两道环
        for (let i = 0; i < n; i++) {
          const a = 360 * i / n + between(-10, 10);
          const rad = a * Math.PI / 180;
          const sp = between(260, 480) * pw;
          push({
            kind: 'petal', x, y, vx: Math.cos(rad) * sp, vy: Math.sin(rad) * sp - 40, g: 180,
            life: between(0.7, 1.0), size: between(0.06, 0.12), rot: rad, vr: between(-5, 5),
            color: colors[i % colors.length],
          });
        }
        push({ kind: 'glow', x, y, life: 0.22, r0: 0.3, r1: 1.1, color: WARM });
        push({ kind: 'ring', x, y, life: 0.46, r0: 0.2, r1: 1.5 * pw, lw: 3.5, color: color });
        push({ kind: 'ring', x, y, life: 0.5, delay: 0.12, r0: 0.2, r1: 2.0 * pw, lw: 2, color: colors[colors.length - 1] });
        break;
      }
      case 'bad': {
        // 失误：几粒墨点往下掉，没有环、没有白闪——「冷」一下，不是「炸」一下
        const n = fit(6, 1);   // 留 1：那团暗晕
        for (let i = 0; i < n; i++) {
          const a = between(0, Math.PI * 2);
          const sp = between(50, 150);
          push({
            kind: 'dot', x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 30, g: 460,
            life: between(0.42, 0.6), size: between(1.6, 3.2), color: INK, blend: 'source-over',
          });
        }
        push({ kind: 'glow', x, y, life: 0.3, r0: 0.3, r1: 0.8, color: INK, blend: 'source-over' });
        break;
      }
      case 'combo': {
        // 里程碑不是「同一个环换个倍数」：3 层连锁一圈、5 连两圈、10 连三圈、20 连四圈，
        // 火花同步变多、外圈逐道跟上；20 连再补一团核心白闪当戏眼。
        // tier 由特效层给，画布不认玩法门名，也不自己判「几连算里程碑」。
        const tier = ev.tier >= 20 ? 20 : ev.tier >= 10 ? 10 : ev.tier >= 5 ? 5 : 3;
        const rings = tier >= 20 ? 4 : tier >= 10 ? 3 : tier >= 5 ? 2 : 1;
        const sparks = tier >= 20 ? 34 : tier >= 10 ? 22 : tier >= 5 ? 14 : 10;
        const reserve = rings + (tier >= 5 ? 1 : 0);
        for (let r = 0; r < rings; r += 1) {
          push({
            kind: 'ring', x, y, delay: r * 0.07, life: 0.55 + r * 0.08,
            r0: 0.3, r1: (2.0 + r * 0.55) * pw, lw: 4 - r * 0.6,
            color: r % 2 === 0 ? color : colors[colors.length - 1],
          });
        }
        const n = fit(sparks, reserve);
        for (let i = 0; i < n; i++) {
          streak(x, y, -90 + between(-60, 60), between(300, 540) * pw, between(0.55, 0.9), colors[i % colors.length], between(1.4, 2.6));
        }
        // 核心白闪留得比普通命中久一点：它是里程碑的「戏眼」，最后一圈环跟上时还能看见。
        if (tier >= 5) push({ kind: 'glow', x, y, delay: 0.06, life: 0.6, r0: 0.4, r1: tier >= 20 ? 1.8 : 1.2, color: WARM });
        break;
      }
      case 'spark': {
        // 收牌迸溅改成两拍：先一枚收束环从格外拢进来，再在原位炸开。
        // 旧版两件事同帧发生、两格各自一炸，被读成两次独立消除，不是「一对合上了」。
        // delay 由特效层给（并蒂引要等光头走到终点才迸散）；其余门传 0，节奏不变。
        // 收束环是一枚反向 ring（r0 > r1），不另起一种形状——画法共用，预算只多留一位。
        const at = ev.delay || 0;
        // 收束环的起拍由特效层给：并蒂引等光头走到六成才开始拢，到迸散那一拍正好收死。
        // 旧版固定 delay 0 / life 0.22，光还在半路两枚纹就已经「合完了」，因果是反的。
        // 普通门 gather 为 0，仍旧收对同帧起环、0.22 秒收完，节奏一行没动。
        const gather = Math.max(0, Math.min(at, Number(ev.gather) || 0));
        const n = fit(8, 3);   // 留 3：收束环 + 白闪 + 小环
        for (let i = 0; i < n; i++) {
          const a = 360 * i / n + between(-14, 14);
          const rad = a * Math.PI / 180;
          const sp = between(130, 300) * pw;
          push({
            kind: 'shard', x, y, delay: at,
            vx: Math.cos(rad) * sp, vy: Math.sin(rad) * sp - 90, g: 760,
            life: between(0.5, 0.75), size: between(1.6, 3), rot: rad, vr: between(-8, 8), color: color,
          });
        }
        // life 是绝对时刻：跟光头的那枚环要活到迸散那一拍；普通门仍是 0.22 秒。
        push({ kind: 'ring', x, y, delay: gather, life: gather > 0 ? at : 0.22,
          r0: 1.05, r1: 0.14, lw: 2.2, color: color });
        // life 是「从 emit 起算的绝对时刻」，延时粒子必须把 delay 加进去，
        // 否则 at=0.25 时 life=0.16 的那团闪在出生前就已经过期——一上屏就没，看着像没反馈。
        push({ kind: 'glow', x, y, delay: at, life: at + 0.16, r0: 0.15, r1: 0.55, color: WARM });
        push({ kind: 'ring', x, y, delay: at, life: at + 0.38, r0: 0.12, r1: 0.85, lw: 2.5, color: color });
        break;
      }
      case 'link': {
        // 并蒂引的戏眼：光沿折线从起点跑到终点，不是两格各自炸一下。
        // points 是特效层换算好的盘面百分比；delay 按累计长度给——短段先亮、长段后到，
        // 光点走的是「通路」而不是「直线穿过障碍」，这正是这一门要玩家看见的东西。
        const pts = (ev.points || []).map(function (p) {
          return { x: ox + p.x / 100 * g.w, y: oy + p.y / 100 * g.h };
        });
        if (pts.length < 2) break;
        const atLen = [0];
        let total = 0;
        for (let i = 1; i < pts.length; i += 1) {
          const dx = pts[i].x - pts[i - 1].x;
          const dy = pts[i].y - pts[i - 1].y;
          total += Math.sqrt(dx * dx + dy * dy);
          atLen.push(total);
        }
        if (total <= 0) break;
        // 纹色接两端：同一条路，苹果配茶盏与两枚海星不能演成一个样。pairColors 没交时回落主辉光。
        const pair = ev.pairColors && ev.pairColors.length >= 2 ? ev.pairColors : null;
        // 连收升温：3 连起拐点花多一粒，5 连起光头转暖白，8 连起终点再合一道环。
        // 判据是「不看 HUD 也知道还连着」——玩家眼睛在盘上，不在连击数字上。
        const chain = Math.max(1, Math.round(ev.chain || 1));
        const heat = chain >= 8 ? 2 : chain >= 5 ? 1 : chain >= 3 ? 1 : 0;
        const knots = ev.knots || [];
        const perKnot = heat >= 2 ? 3 : heat >= 1 ? 2 : 1;
        const knotN = Math.min(3, knots.length) * perKnot;
        // 连收加码走连续量：光头的宽度 / 拖尾、终点合环与余温环的半径每层都变一档，
        // 2→3、4→5 在盘面上也读得出。旧版只在 3 / 5 / 8 三档跳变，中间几层看着一模一样。
        // 只改几何不改粒子数：拐点花仍按三档给，低档机预算不随层数涨。
        const width = 2.6 + Math.min(1.8, (chain - 1) * 0.26);
        const tail = 0.26 + Math.min(0.16, (chain - 1) * 0.024);
        const closeR = 0.72 + Math.min(0.4, (chain - 1) * 0.06);
        const after = chain >= 2;   // 余温环从两层起有，层数越高荡得越远
        const afterR = 1.15 + Math.min(0.5, chain * 0.07);
        // 留位：光头 + 终点闪 + 合环 + 拐点花（两层起多一道余温环）。
        // 拐点花不靠 fit 抢位：fit 会挤掉数组最老的几粒，那段拖尾刚 push 进去会被自己挤没。
        const reserve = 3 + knotN + (after ? 1 : 0);
        const want = Math.max(6, Math.min(20, Math.round(total / (g.cell || 40) * 1.5)));
        const n = fit(want, reserve);
        for (let i = 0; i < n; i += 1) {
          const at = pointAt(pts, atLen, total * (i + 0.5) / n);
          const dly = 0.24 * at.dist / total;
          push({
            kind: 'glow', x: at.x, y: at.y,
            delay: dly, life: dly + 0.32,
            r0: 0.1, r1: 0.46, color: pair ? pair[i % 2] : colors[i % colors.length],
          });
        }
        // 拐点迸花：光走到转折点才亮那一簇，和沿路光点同一支时钟。
        // 旧版整条线均匀撒光，看着像一排灯；把亮点钉在拐点上，玩家才数得出「折了几下」。
        for (let k = 0; k < Math.min(3, knots.length); k += 1) {
          const at = pointAt(pts, atLen, total * knots[k]);
          if (!at) continue;
          for (let j = 0; j < perKnot; j += 1) {
            const dly = 0.24 * knots[k] + j * 0.018;
            push({
              kind: 'glow', x: at.x, y: at.y,
              delay: dly, life: dly + 0.28,
              r0: 0.08, r1: heat >= 2 ? 0.62 : 0.4,
              color: heat >= 2 ? WARM : pair ? pair[k % 2] : colors[k % colors.length],
            });
          }
        }
        // 光头是「这一下有一条路走通了」的主动作：拖尾跟着它沿折线拐弯，不是一排灯顺序亮。
        // 只加一粒，所以低档机的碎屑让位后仍画得出，预算不随路径长涨。
        push({
          kind: 'beam', path: pts, atLen: atLen, total: total,
          delay: 0, life: 0.3, tail: tail, width: width,
          color: heat >= 1 ? WARM : pair ? pair[0] : colors[0],
        });
        // 终点那一团白闪比光头晚一拍：路走通了，才在另一枚纹上合上。
        const end = pts[pts.length - 1];
        // life 同为绝对时刻（见 spark 那条注释）：晚一拍的粒子要把 delay 加进去，
        // 否则「终点闪晚一拍」只剩 90ms 可见，玩家看到的是两枚纹悄悄没了。
        push({ kind: 'glow', x: end.x, y: end.y, delay: 0.25, life: 0.59, r0: 0.15, r1: 0.8, color: WARM });
        // 白闪外再合一枚纹色小环：白是「合上了」，纹色是「合的是这一对」。
        push({ kind: 'ring', x: end.x, y: end.y, delay: 0.25, life: 0.61,
          r0: 0.18, r1: closeR, lw: 2.6, color: pair ? pair[1] : color });
        // 余温环：迸散之后慢慢荡开的一圈，两层起就有，连得越高荡得越远。
        // 它是「这一串还热着」的余韵，不是第三档纪念章——断链时由 break 的冷环接走。
        if (after) {
          push({ kind: 'ring', x: end.x, y: end.y, delay: 0.32, life: 0.95,
            r0: 0.24, r1: afterR, lw: 2, color: WARM });
        }
        break;
      }
      case 'break': {
        // 链断不是又一次失误：它是「热了半天，一下凉了」。冷色收束环从外向内塌，
        // 几粒冷屑往中心收（不是往外炸）——方向反过来，玩家不看文字也知道链子断了。
        // 用普通合成：叠光会把冷色烧成白，读不出「凉」。
        const n = fit(ev.dots || 5, 1);
        const spread = (g.cell || 40) * 0.95;
        for (let i = 0; i < n; i += 1) {
          const a = 360 * i / n + between(-12, 12);
          const rad = a * Math.PI / 180;
          push({
            kind: 'dot', x: x + Math.cos(rad) * spread, y: y + Math.sin(rad) * spread,
            vx: -Math.cos(rad) * between(110, 200), vy: -Math.sin(rad) * between(110, 200), g: 0,
            life: between(0.28, 0.42), size: between(1.6, 2.4), color: COLD, blend: 'source-over',
          });
        }
        push({ kind: 'ring', x, y, life: 0.42, r0: 0.95, r1: 0.12, lw: 2.4,
          color: COLD, blend: 'source-over' });
        break;
      }
      case 'ring': {
        // 探禁那一套：翻格 / 踩禁 / 连开 / 钉旗 / 通关。环的大小由 fx-layer 按格算好（格的倍数）
        push({ kind: 'ring', x, y, life: 0.42, r0: 0.1, r1: ev.r1 || 0.9, lw: ev.lw || 3, color: color });
        if (ev.r2) push({ kind: 'ring', x, y, life: 0.46, delay: 0.08, r0: 0.1, r1: ev.r2, lw: 2, color: color });
        const n = fit(ev.dots || 0);
        for (let i = 0; i < n; i++) {
          const a = 360 * i / n + between(-12, 12);
          const rad = a * Math.PI / 180;
          const sp = between(90, 220) * pw;
          push({
            kind: 'dot', x, y, vx: Math.cos(rad) * sp, vy: Math.sin(rad) * sp - 40, g: 300,
            life: between(0.36, 0.56), size: between(1.4, 2.6), color: color,
          });
        }
        break;
      }
      case 'line': {
        // 整行 / 整列扫过的碎屑：沿那条线等距撒一把，往上飘一点再落
        const n = fit(ev.n || 12);
        for (let i = 0; i < n; i++) {
          const t = n > 1 ? i / (n - 1) : 0.5;
          const px = ox + lerp(ev.x0, ev.x1, t) / 100 * g.w;
          const py = oy + lerp(ev.y0, ev.y1, t) / 100 * g.h;
          push({
            kind: 'shard', x: px, y: py, vx: between(-40, 40), vy: between(-260, -120) * pw, g: 640,
            life: between(0.5, 0.8), size: between(1.6, 2.8), rot: between(0, 6), vr: between(-6, 6),
            color: colors[i % colors.length],
          });
        }
        break;
      }
      case 'settle': {
        // 结算：S 满天星爆（70 粒、两层大环），A 四十粒，B/C 只有一圈环——评级差要看得见。
        // 它是全场高潮，额度不够时把还没落尽的碎屑清掉给它让位（平时走到结算前早空了，
        // 这是给「最后一手刚炸完就收工」兜底）。
        if (room() < 20) clear();
        const full = ev.grade === 'S' || ev.grade === 'A';
        const n = fit(ev.grade === 'S' ? 70 : ev.grade === 'A' ? 40 : 0, full ? 3 : 1);   // 留位给环与白闪
        for (let i = 0; i < n; i++) {
          const upward = rnd() < 0.7;
          const a = upward ? between(-165, -15) : between(0, 360);
          const rad = a * Math.PI / 180;
          const sp = between(300, 700) * (upward ? 1 : 0.6);
          push({
            kind: i % 3 === 0 ? 'dot' : 'petal', x, y, vx: Math.cos(rad) * sp, vy: Math.sin(rad) * sp, g: 460,
            life: between(1.1, 1.8), size: between(0.05, 0.11), rot: rad, vr: between(-6, 6),
            color: colors[i % colors.length],
          });
        }
        if (full) {
          push({ kind: 'ring', x, y, life: 0.7, r0: 0.3, r1: 3.2, lw: 4, color: color });
          push({ kind: 'ring', x, y, life: 0.8, delay: 0.16, r0: 0.3, r1: 4.6, lw: 2.5, color: colors[colors.length - 1] });
          push({ kind: 'glow', x, y, life: 0.3, r0: 0.4, r1: 1.6, color: WARM });
        } else {
          push({ kind: 'ring', x, y, life: 0.5, r0: 0.3, r1: 2.2, lw: 3, color: color });
        }
        break;
      }
      default:
        return 0;
    }
    // 返回「这一团放进去几粒」，不是净增：挤掉最老的再放新的，净增是 0，但这一下明明画了。
    return pushed;
  }

  // 推进 dt 秒。单帧最长按 50ms 算：页面从后台切回来，rAF 的那一帧间隔可能是几秒，
  // 不封顶的话整团粒子会一步跳到寿命尽头，玩家看到的是「闪了一下就没了」。
  function step(dt) {
    const d = Math.min(0.05, Math.max(0, dt || 0));
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i];
      p.age += d;
      if (p.age >= p.life) { parts.splice(i, 1); continue; }
      if (p.delay && p.age < p.delay) continue;
      if (p.vx !== undefined) {
        p.vy += (p.g || 0) * d;
        p.x += p.vx * d;
        p.y += p.vy * d;
      }
      if (p.vr) p.rot += p.vr * d;
    }
  }

  function count() { return parts.length; }
  function clear() {
    parts.length = 0;
  }

  // 画一帧。ctx 是 canvas 2d 的 context，w / h 是画布像素尺寸（已乘 dpr），cell 是一格的像素。
  function draw(ctx, w, h, cell) {
    ctx.clearRect(0, 0, w, h);
    const c = cell || 40;
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      if (p.delay && p.age < p.delay) continue;
      const span = p.life - (p.delay || 0);
      const t = Math.min(1, Math.max(0, (p.age - (p.delay || 0)) / span));
      const a = alphaOf(t);
      ctx.globalCompositeOperation = p.blend || 'lighter';
      ctx.globalAlpha = a;
      if (p.kind === 'ring') {
        const r = lerp(p.r0 * c, p.r1 * c, easeOut(t));
        ctx.lineWidth = Math.max(0.6, (p.lw || 2) * (1 - t) + 0.6);
        ctx.strokeStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx.stroke();
      } else if (p.kind === 'glow') {
        const r = Math.max(1, lerp(p.r0 * c, p.r1 * c, t));
        const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
        grad.addColorStop(0, p.color);
        grad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = grad;
        ctx.globalAlpha = a * 0.85;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.kind === 'streak') {
        // 拖尾长度与速度成正比：快的划出长光，慢的只剩一点
        const k = 0.045 * (1 - t * 0.5);
        ctx.strokeStyle = p.color;
        ctx.lineWidth = p.size * (1 - t * 0.6);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - p.vx * k, p.y - p.vy * k);
        ctx.stroke();
      } else if (p.kind === 'shard') {
        const s = p.size * c * 0.08;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot || 0);
        ctx.fillStyle = p.color;
        ctx.fillRect(-s * 1.6, -s * 0.5, s * 3.2, s);
        ctx.restore();
      } else if (p.kind === 'petal') {
        const s = p.size * c * (1 - t * 0.3);
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot || 0);
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.moveTo(0, -s);
        ctx.lineTo(s * 0.45, 0);
        ctx.lineTo(0, s);
        ctx.lineTo(-s * 0.45, 0);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      } else if (p.kind === 'beam') {
        // 光头按累计长度走完整条折线；拖尾取它身后一段，拐点处由 pointAt 贴着线走。
        const headD = p.total * t;
        const tailD = Math.max(0, headD - p.total * p.tail);
        const head = pointAt(p.path, p.atLen, headD);
        const tail = pointAt(p.path, p.atLen, tailD);
        if (head && tail) {
          ctx.strokeStyle = p.color;
          ctx.lineWidth = Math.max(0.6, p.width * (1 - t * 0.5));
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(tail.x, tail.y);
          for (let k = 1; k <= 8; k += 1) {
            const q = pointAt(p.path, p.atLen, lerp(tailD, headD, k / 8));
            ctx.lineTo(q.x, q.y);
          }
          ctx.stroke();
          const hr = Math.max(1, c * 0.42);
          const grad = ctx.createRadialGradient(head.x, head.y, 0, head.x, head.y, hr);
          grad.addColorStop(0, p.color);
          grad.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = grad;
          ctx.globalAlpha = a * 0.9;
          ctx.beginPath();
          ctx.arc(head.x, head.y, hr, 0, Math.PI * 2);
          ctx.fill();
        }
      } else {
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, Math.max(0.5, p.size * (1 - t * 0.5)), 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
  }

  return {
    emit: emit,
    step: step,
    draw: draw,
    count: count,
    clear: clear,
    cap: cap,
    shapes: SHAPES.slice(),
  };
}

module.exports = {
  SHAPES: SHAPES,
  createFxCanvas: createFxCanvas,
};
