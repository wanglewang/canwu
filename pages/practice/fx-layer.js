'use strict';

// 玩法特效层：vm 通用信号 → 粒子 / 音效 / 触感。
// 从 practice.js 拆出来（2026-11 架构整改）：玩法层只抛带 key 的通用信号
// （fx / cleared / mineFx / linkPath / linesClear / blocks），这里统一决定长什么样。
// 新增一门玩法只要沿用这些信号，页面与本文件都不必为它开分支；
// 玩法专属的只有「信号类型 → 视觉配置」这张表（如探禁的 mineFx cfg）。

const visual = require('../../data/visual.js');
const sfx = require('../../utils/sfx.js');
const worldData = require('../../data/world.js');

// 盘面样式的作用域钩子：只有这几门在 wxss 里有自己的一套尺寸或配色。
// 不挂到钩子上的门，`.grid--cN .cell` 那套通用规格照旧生效。
const BOARD_CLS = {
  mines: 'board--mines',   // 哑光低亮的一套色（探禁）
  link: 'board--link',     // 竖屏盘形的格子高度（并蒂连枝引）
  match: 'board--match',   // 石皮封印那一档牌的底色（三秀撷英诀·大成起）
};

// 盘面轻震：连锁三层起 / 四邻符 / 同色符 / 踩禁那一下，整盘抖 240ms。
// 与 wxss 里 gridShake 的时长同值；只动 transform，减少动效关掉时牌还在原位。
const SHAKE_MS = 240;
// 分层音效比判定音晚一拍：同一帧连发会被 sfx 的全局最小间隔吞掉，
// 而且立刻响会把刚响的判定铃掐掉——玩家要听的是「先判定、再升级」。
const CHAIN_SFX_MS = 90;
const COMBO_SFX_MS = 190;

// 命中顿拍：收对那一瞬盘面微缩再回弹，只动 transform，时长与 practice.wxss 的 gridHitstop 同值。
// 它不拖慢判定、不改倒计时——只是给「咔」的那一下一个落点；没有它，整门看着像滑过去。
const HITSTOP_MS = 110;
// 并蒂引的两枚纹要等光头走到终点才迸散，不能与走光同帧各自炸一下。
// 0.25s 与 fx-canvas 的终点白闪 delay 同值：闪、合环、迸散落在同一拍。
const LINK_ARRIVE_S = 0.25;
// 收束环要比迸散早一拍起步：光走到六成时两枚纹开始被拢住，走到终点正好收拢完成。
// 旧版收束环在收对同帧就收完了（0.22s），光还没到、纹已经「合过一次」，因果是断的。
const LINK_GATHER_S = 0.16;

// 震屏的序号：每次 +1。奇偶映射到两个同内容的动画类（grid--shake0 / grid--shake1），
// 相邻两次各重播一遍——同名类连挂两帧不播动画，与格子抖（cell--shake0/1）同一招。
function bumpShake(id) { return (id || 0) + 1; }

function heartsToFlags(h) {
  const out = [];
  if (!h) return out;
  for (let i = 0; i < h.max; i += 1) out.push({ id: i, on: i < h.value });
  return out;
}

// 纹样色只有 data/visual.js 一张真源：图案是图片，画布粒子取不到色，只能按 sprite 序号查表。
// 迸溅、折线两端都走这一处——两处各写一遍时，改色表会有一处悄悄串到别的纹上。
function crestColor(tone) {
  const hue = visual.CREST_HUE;
  const t = Number(tone) || 1;
  return hue[(t - 1 + hue.length) % hue.length] || hue[0];
}

// 连线拐点的百分比坐标：DOM 折线与画布流光共用一份换算，免得两条路各算一次、走歪了还查不出来。
// 坐标是外扩网格，盘外那一圈刚好落在负百分比上。
function linkPoints(linkPath, cols, rows) {
  if (!linkPath || !linkPath.points || !cols || !rows) return [];
  return linkPath.points.map(function (p) {
    return {
      x: ((p.c - 0.5) / cols * 100).toFixed(2),
      y: ((p.r - 0.5) / rows * 100).toFixed(2),
    };
  });
}

// 连线：转折点换成「横段 / 竖段」。相邻两点必定同行或同列（minigames/link 里压过共线点），
// 所以只算宽高，不用算角度。
function linkSegs(linkPath, cols, rows) {
  const out = [];
  const pts = linkPoints(linkPath, cols, rows);
  if (!pts.length) return out;
  for (let i = 1; i < pts.length; i += 1) {
    const a = pts[i - 1];
    const b = pts[i];
    if (Math.abs(a.y - b.y) < 0.01) {
      out.push({ id: i, dir: 'h', left: Math.min(a.x, b.x), top: a.y, len: Math.abs(b.x - a.x) });
    } else {
      out.push({ id: i, dir: 'v', left: a.x, top: Math.min(a.y, b.y), len: Math.abs(b.y - a.y) });
    }
  }
  return out;
}

// 折线的拐点在路径上的累计长度比例，交给画布把迸花钉在转折点上。
// 百分比坐标的相邻两点必定同行或同列，所以曼哈顿距离 = 画布里算的欧氏距离，比例一致；
// 这里只取中间点（首尾是起止纹），最多三个——超过三个拐点在本门的折数上限里根本不会出现。
function linkKnots(linkPath, cols, rows) {
  const pts = linkPoints(linkPath, cols, rows);
  if (pts.length <= 2) return [];
  const acc = [0];
  let total = 0;
  for (let i = 1; i < pts.length; i += 1) {
    total += Math.abs(Number(pts[i].x) - Number(pts[i - 1].x))
      + Math.abs(Number(pts[i].y) - Number(pts[i - 1].y));
    acc.push(total);
  }
  if (total <= 0) return [];
  return acc.slice(1, -1).map(function (v) { return Number((v / total).toFixed(3)); });
}

// 下一块放不进主盘：它是一块 4×4 以内的小形状，摆成固定的四乘四预告格，
// 玩家一眼看出「来的是长条还是方块」。居中对齐，不给旋转、不给颜色之外的信息。
function previewCells(piece) {
  const out = [];
  for (let i = 0; i < 16; i += 1) out.push({ key: i, on: false, tone: 0 });
  if (!piece || !piece.cells || !piece.cells.length) return out;
  let maxR = 0;
  let maxC = 0;
  for (let i = 0; i < piece.cells.length; i += 1) {
    maxR = Math.max(maxR, piece.cells[i][0]);
    maxC = Math.max(maxC, piece.cells[i][1]);
  }
  const offR = Math.floor((4 - (maxR + 1)) / 2);
  const offC = Math.floor((4 - (maxC + 1)) / 2);
  for (let i = 0; i < piece.cells.length; i += 1) {
    const r = piece.cells[i][0] + offR;
    const c = piece.cells[i][1] + offC;
    if (r < 0 || r > 3 || c < 0 || c > 3) continue;
    const k = r * 4 + c;
    out[k].on = true;
    out[k].tone = piece.tone;
  }
  return out;
}

// 特效层实例：持有「上一帧演到哪」的游标与撤场定时器。
// setData / isAlive 由页面注入——本模块不认识 Page，node 里也能直接测。
// 所有撤场定时器收进一个袋里，页面 onUnload 一把清（旧版散在页面上，卸载时漏清）。
function createFxLayer(opts) {
  const setData = opts.setData;
  const isAlive = opts.isAlive;
  let burstId = 0;
  let lastFxKey = 0;
  let lastCombo = 0;
  let lastBeatKey = -1;
  let lastClearKey = 0;
  let lastMineFxKey = 0;
  let lastLineKey = 0;
  let lastLinkKey = 0;
  let lastPopKey = 0;
  let lastTones = [];
  let lastCrests = []; // 上一帧每格是哪张纹样：收对帧格子已 paint 成空位，只剩这份快照能复刻纹样
  let lastChain = 1;   // 上一帧的连续层数：链断检测要用，开局按一层算
  const timers = {};

  // 到点撤场：字段清成 empty（列表清成 []，数字清成 0）。同一名字的定时器只留最新的一个。
  function scheduleClear(name, field, ms, empty) {
    if (timers[name]) clearTimeout(timers[name]);
    timers[name] = setTimeout(function () {
      timers[name] = null;
      if (!isAlive()) return;
      const patch = {};
      patch[field] = empty === undefined ? [] : empty;
      setData(patch);
    }, ms);
  }

  // 延后一拍的分层音效：同名只留最新的一次，页面销毁时连同其它定时器一起清掉。
  function playAfter(name, ms, key) {
    if (!name) return;
    if (timers[key]) clearTimeout(timers[key]);
    timers[key] = setTimeout(function () {
      timers[key] = null;
      if (isAlive()) sfx.play(name);
    }, ms);
  }

  // 命中爆发：一次判定生成一批粒子，id 自增让 WXML 重建节点，CSS 动画才会重播。
  function makeBurst(level) {
    const dots = [];
    if (level > 0) {
      const n = level >= 3 ? visual.MOTION.particles : level === 2 ? 6 : 4;
      const dist = level >= 3 ? 190 : level === 2 ? 150 : 110;
      for (let i = 0; i < n; i += 1) {
        dots.push({
          id: i,
          a: Math.round(360 * i / n),
          d: dist + (i % 3) * 24,
          delay: (i % 4) * 18,
        });
      }
    }
    burstId += 1;
    return {
      id: burstId,
      level: level,
      dots: dots,
      flash: level === 0 ? 'miss' : level >= 3 ? 'gold' : '',
    };
  }

  // 收牌迸溅：玩法把「这一手收走了哪几格」交上来（vm.cleared），这里按格位算坐标，
  // 在原位炸一小把，颜色取被收走那张牌的纹样色。
  // 为什么不在盘面上做「格子自己炸开」：连连看收完留空格（格子可以演），
  // 消消乐收完立刻掉落重排（格子当场就换了内容，演不出来）。做成独立的浮层，
  // 两门功课才能共用一套；也不会被格子的 overflow 与状态色牵制。
  // 返回 null 表示这一帧没有新迸溅（保持现状）。
  // 画布在位时（canvasOn）不走 DOM 列表，而是把「哪几格、什么色」交成事件给 fx-canvas：
  // 画布上一次能画七八格，不再受「每粒一个节点」的 2 处上限。
  function sparksFrom(vm, out) {
    const c = vm && vm.cleared;
    if (!c || !c.key || c.key === lastClearKey) return null;
    lastClearKey = c.key;
    const n = vm.cells ? vm.cells.length : 0;
    if (!n || !c.cells || !c.cells.length) return null;
    const cols = vm.cols || 6;
    const rows = Math.max(1, Math.round(n / cols));
    const tones = lastTones || [];
    if (out) {
      const max = Math.min(c.cells.length, out.maxCells);
      for (let k = 0; k < max; k++) {
        const i = c.cells[k];
        if (i < 0 || i >= n) continue;
        const tone = tones[i] || 1;
        out.events.push({
          type: 'spark',
          x: ((i % cols + 0.5) / cols * 100).toFixed(2),
          y: ((Math.floor(i / cols) + 0.5) / rows * 100).toFixed(2),
          color: crestColor(tone),
          // 并蒂引等光头走到终点才迸散；其余门传 0，保持原来的即时反馈。
          delay: out.delay || 0,
          // 收束环的起拍：跟光头走的是它，不是迸散。少这一行，字段只停在 sparkOut 上，
          // 画布那边读到的仍是 0，环照样在收对同帧就收完了。
          gather: Number(out.gather) || 0,
          power: out.power || 1,
        });
      }
      return null;
    }
    const dots = [];
    const count = visual.MOTION.sparkDots;
    for (let d = 0; d < count; d += 1) {
      dots.push({
        id: d,
        // 角度错开、距离与大小各不相同：等分角度 + 等大会被读成「一圈珠子挂在环上」，
        // 尺寸差一点点就散成了碎屑。偏移量写死（不用随机），同一次收牌每次呈现都一样。
        a: Math.round(360 * d / count + 12 + (d % 2 ? 9 : -6)),
        d: visual.MOTION.sparkDist - (d % 3) * 18,
        size: 16 + (d % 3) * 3,
        mt: -(16 + (d % 3) * 3) / 2,
        delay: (d % 3) * 22,
      });
    }
    const list = [];
    // 一次最多画 2 处、每处 6 粒 = 12 枚，正好用满动效预算（MOTION.particleCap）。
    // 消消乐一把能收十几格，全画就是满屏烟花，既盖住盘面也顶不住低端机的帧；
    // 相邻格本来就会重叠，取前两处已经够表达「刚刚收了一把」。
    for (let k = 0; k < c.cells.length && list.length < 2; k += 1) {
      const i = c.cells[k];
      if (i < 0 || i >= n) continue;
      const tone = tones[i] || 1;
      list.push({
        // key 里带 clearSeq：相邻两次收牌的下标完全可能相同，靠 id 区分才会重播动画。
        id: c.key + '-' + i,
        x: ((i % cols + 0.5) / cols * 100).toFixed(2),
        y: ((Math.floor(i / cols) + 0.5) / rows * 100).toFixed(2),
        color: crestColor(tone),
        dots: dots,
      });
    }
    if (!list.length) return null;
    // 动画走完就把节点撤掉：这些粒子是绝对定位的浮层，留着不撤会一直在盘面上堆节点。
    scheduleClear('spark', 'sparkList', visual.MOTION.sparkMs + 80);
    return list;
  }

  // 探禁的盘面反馈。玩法层只抛「哪一手、哪一格」，这里决定长什么样：
  // 翻格是青石屑向外散、踩禁是朱砂冲击环、连开是金色扫光、钉旗是一枚小金圈。
  // 颜色写成字面量是因为粒子靠内联 style 上色（跟 visual.CREST_HUE 同一条路），
  // 不落进 wxss；只有这一门用，不进通用动效表。
  // 画布在位时交事件：环的半径按「格的几倍」给（r1 / r2，第二道环迟一步），
  // 不再受「环不越格」的节点尺寸约束，但半径仍按格算——12×12 上一格只有五十几 rpx。
  function mineFxFrom(vm, out) {
    const f = vm && vm.mineFx;
    if (!f || !f.key || f.key === lastMineFxKey) return null;
    lastMineFxKey = f.key;
    const n = vm.cells ? vm.cells.length : 0;
    if (!n) return null;
    const cols = vm.cols || 6;
    const rows = Math.max(1, Math.round(n / cols));
    const cellRpx = Math.round(690 / cols);
    const i = Math.max(0, Math.min(n - 1, f.index | 0));
    const cfg = {
      reveal: { dots: 7, dist: 88, size: 10, color: '#9fd8cf', life: 440, ring: true, r1: 0.95 },
      strike: { dots: 9, dist: 104, size: 13, color: '#e08a7e', life: 540, ring: true, r1: 0.95, r2: 1.45, lw: 4 },
      chord: { dots: 6, dist: 76, size: 9, color: '#e6cd8a', life: 380, ring: true, r1: 0.85 },
      flag: { dots: 0, dist: 0, size: 0, color: '#e6cd8a', life: 380, ring: true, r1: 0.6 },
      unflag: { dots: 0, dist: 0, size: 0, color: '#9fc3d4', life: 300, ring: true, r1: 0.55 },
      deny: { dots: 0, dist: 0, size: 0, color: '#e08a7e', life: 320, ring: true, r1: 0.62 },
      tap: { dots: 3, dist: 40, size: 7, color: '#9fd8cf', life: 380, ring: false, r1: 0 },
      win: { dots: 10, dist: 130, size: 11, color: '#e6cd8a', life: 900, ring: true, r1: Math.min(3, 240 / cellRpx), r2: Math.min(4.2, 330 / cellRpx), lw: 4 },
    }[f.type];
    if (!cfg) return null;
    if (out) {
      out.events.push({
        type: 'ring',
        x: ((i % cols + 0.5) / cols * 100).toFixed(2),
        y: ((Math.floor(i / cols) + 0.5) / rows * 100).toFixed(2),
        color: cfg.color,
        r1: cfg.r1,
        r2: cfg.r2,
        lw: cfg.lw,
        dots: cfg.dots,
      });
      return null;
    }
    // 环不越格：盘宽约 690rpx（750 设计稿扣掉页边距），每格 690/cols，再留 6rpx 给格缘。
    // 写死一个直径在 6×6 上正好、到 12×12 就会压住邻格刚翻开的数字。
    const ringSize = Math.min(92, cellRpx - 6);
    const ringHalf = -Math.round(ringSize / 2);
    const dots = [];
    for (let d = 0; d < cfg.dots; d += 1) {
      const size = cfg.size + (d % 3) * 2;
      dots.push({
        id: d,
        a: Math.round(360 * d / cfg.dots + 11 + (d % 2 ? 8 : -5)),
        d: cfg.dist - (d % 3) * 16,
        size: size,
        mt: -size / 2,
        delay: (d % 4) * 18,
      });
    }
    scheduleClear('mine', 'mineFxList', cfg.life + 80);
    return [{
      id: f.key + '-' + f.type,
      type: f.type,
      x: ((i % cols + 0.5) / cols * 100).toFixed(2),
      y: ((Math.floor(i / cols) + 0.5) / rows * 100).toFixed(2),
      color: cfg.color,
      ring: cfg.ring,
      ringSize: ringSize,
      ringHalf: ringHalf,
      dots: dots,
    }];
  }

  // 一帧 vm → 一揽子 setData 补丁。cur 是页面当前的特效数组（没有新信号时保持现状）。
  // ctx: { sceneOn, haptic, canvasOn, glow, cap }。音效 / 触感 / 拍子 / 迸溅全按 vm 通用信号走，不认具体玩法名；
  // 「误判要不要轻震」由玩法模块自己声明（haptic.bad），这里只读声明。
  // canvasOn：画布在位时粒子全交给 fx-canvas（返回值里的 fxEvents），DOM 的 burstList / sparkList /
  // mineFxList 清空——同一团粒子不许画两遍。glow 是本门色板的主辉光（金招与连击取它当主色）；
  // cap 是本机 canvas 粒子上限，决定一次收牌画几格、一条线撒几粒。
  function frame(vm, cur, ctx) {
    const progress = typeof vm.progress === 'number' ? vm.progress : 0;
    const incense = Math.max(0, Math.min(100, 100 - progress));
    const lampMax = vm.hearts && vm.hearts.max ? vm.hearts.max : 3;
    const lampOn = vm.hearts ? vm.hearts.value : Math.ceil(incense / 34);
    const sceneLamps = [];
    for (let i = 0; i < lampMax; i += 1) sceneLamps.push({ id: i, on: i < lampOn });

    const canvasOn = !!(ctx && ctx.canvasOn);
    const glow = (ctx && ctx.glow) || visual.FX.warm;
    const cap = ctx && ctx.cap > 0 ? ctx.cap : 60;
    const events = [];
    const cellX = function (i) {
      const cols = vm.cols || 6;
      return ((i % cols + 0.5) / cols * 100).toFixed(2);
    };
    const cellY = function (i) {
      const cols = vm.cols || 6;
      const rows = Math.max(1, Math.round((vm.cells ? vm.cells.length : 0) / cols));
      return ((Math.floor(i / cols) + 0.5) / rows * 100).toFixed(2);
    };

    let burstList = cur.burstList;
    let shakeId = cur.shake || 0;
    let hitstopId = cur.hitstop || 0;
    // 里程碑演出等级（0 / 5 / 10 / 20）：页面据此给连击牌挂三级动画，到点撤场。
    let comboFocus = cur.comboFocus || 0;
    // 这一手的连锁层数（玩法交 vm.chain，没交的门当 1）：金招力度按它递增，三层起盘面轻震。
    const chainN = typeof vm.chain === 'number' && vm.chain > 0 ? vm.chain : 1;
    // 浮字是玩法里唯一的「判定结果」信号：音效与视觉反馈都跟着它走。
    if (vm.fx && vm.fx.key !== lastFxKey) {
      lastFxKey = vm.fx.key;
      sfx.tone(vm.fx.tone);
      // 连锁音晚一拍接上判定铃：层数越高音阶越高，不在同一帧叠成和弦。
      if (vm.fx.tone === 'gold') playAfter(sfx.chainSound(chainN), CHAIN_SFX_MS, 'chainSfx');
      // 触感分两档：金招（重斩 / 连锁）中量；误判只给轻震——是否轻震看玩法声明的 haptic.bad
      // （三连互换的无效互换、阵灯推演触了死门或提示用尽都算）。灵植与阵法要温润沉敛，
      // 没声明的门误判不震，别跟着刀法猛震。
      if (typeof wx !== 'undefined' && wx.vibrateShort) {
        const strong = vm.fx.tone === 'gold';
        const gentle = vm.fx.tone === 'bad' && !!(ctx.haptic && ctx.haptic.bad);
        if (strong || gentle) {
          try { wx.vibrateShort({ type: strong ? 'medium' : (ctx.haptic.bad || 'light') }); } catch (e) { /* 部分环境不支持震动 */ }
        }
      }
      // 落点三级：① 玩法这一帧交了飘分（vm.pop），就落在收牌重心——三秀收在哪里就在哪里炸，
      // 不在盘面中上另起一团；② flash 交了格就落格心（C.flash 的第 4 个参数）；③ 都没交落盘面中上，
      // 那是视线落 HUD 与盘面之间的地方，离哪儿都不远。
      const popFresh = vm.pop && vm.pop.key !== lastPopKey;
      const hasCell = typeof vm.fx.cell === 'number' && vm.cells && vm.fx.cell < vm.cells.length && vm.fx.cell >= 0;
      const at = popFresh ? { x: Number(vm.pop.x).toFixed(2), y: Number(vm.pop.y).toFixed(2) }
        : hasCell ? { x: cellX(vm.fx.cell), y: cellY(vm.fx.cell) }
          : { x: '50.00', y: '44.00' };
      // 命中顿拍：收对那一瞬盘面微缩再回弹。与 shake 各用一个序号，wxml 里 hitstop 优先——
      // 顿挫是眼睛先读到的那一下，震动是余波，不叠在同一帧抢同一个 transform。
      if (vm.fx.tone !== 'bad') hitstopId = bumpShake(hitstopId);
      // 链断：上帧还连着三层以上、这一帧判了 bad。冷色收束环 + 向中心塌的冷屑，
      // 方向与普通迸溅相反——不看 HUD 那行连收数，也知道链子断了。
      // 震感仍由玩法层的 haptic.bad 决定，这里只加视觉，不替玩法层表态。
      if (canvasOn && vm.fx.tone === 'bad' && lastChain >= 3) {
        events.push({ type: 'break', x: at.x, y: at.y, color: visual.FX.cold, dots: 5 });
      }
      // 连锁到三层起盘面轻震：两下是「收了一手」，三下往上才是「盘在动」。
      if (vm.fx.tone !== 'bad' && chainN >= 3) shakeId = bumpShake(shakeId);
      if (canvasOn) {
        const tone = vm.fx.tone;
        if (tone === 'bad') {
          events.push({ type: 'bad', x: at.x, y: at.y, color: visual.FX.ink });
        } else if (tone === 'gold') {
          // 力度随连锁递增：第 2 层 1.2、第 3 层 1.4，第 4 层起封顶 1.5——连锁越高那一团越大。
          const power = Math.min(1.5, 1 + 0.2 * (chainN - 1));
          events.push({ type: 'gold', x: at.x, y: at.y, color: glow, colors: [glow, visual.FX.gold, visual.FX.warm], power: power });
          // 三层起再从盘心荡开一圈大环：那一团在收牌处，这一圈告诉玩家「整盘都在跟着动」。
          if (chainN >= 3) events.push({ type: 'combo', tier: chainN >= 5 ? 5 : 3, x: '50.00', y: '50.00', color: glow, colors: [glow, visual.FX.warm], power: chainN >= 5 ? 1.3 : 1.15 });
        } else {
          // 划刀那一门按刀路方向散光（vm.slash 的角度），其余门从格心上下两头散
          const angle = vm.slash && typeof vm.slash.angle === 'number' ? vm.slash.angle : -90;
          events.push({ type: 'hit', x: at.x, y: at.y, angle: angle, both: true, color: glow, colors: [glow, visual.FX.warm] });
        }
      } else if (ctx.sceneOn) {
        const tone = vm.fx.tone;
        if (tone === 'bad') burstList = [makeBurst(0)];
        else if (tone === 'gold') burstList = [makeBurst(3)];
        else burstList = [makeBurst(1)];
      }
      lastChain = chainN;
    }
    const combo = parseInt(String(vm.comboText || '').replace(/\D/g, ''), 10) || 0;
    if (combo !== lastCombo && [5, 10, 20].indexOf(combo) >= 0) {
      comboFocus = combo;
      scheduleClear('comboFocus', 'comboFocus', combo >= 20 ? 900 : 650, 0);
      playAfter(sfx.milestoneSound(combo), COMBO_SFX_MS, 'comboSfx');
      if (canvasOn) {
        // tier 让画布按里程碑分三级演出，不是同一圈环换个倍数。
        events.push({ type: 'combo', tier: combo, x: '50.00', y: '50.00', color: glow, colors: [glow, visual.FX.warm], power: combo >= 20 ? 1.3 : combo >= 10 ? 1.15 : 1 });
      } else if (ctx.sceneOn) {
        burstList = [makeBurst(combo >= 20 ? 3 : combo >= 10 ? 2 : 1)];
      }
    }
    lastCombo = combo;

    // 盘面反馈里那几种「整盘级别」的（四邻符炸开、同色符收全盘、探禁踩禁 / 通关）：盘面也震一下。
    // 只认 key 变了那一帧（与 mineFxFrom 的去重口径一致），别的门读不到 mineFx 直接跳过。
    if (vm.mineFx && vm.mineFx.key !== lastMineFxKey
      && (vm.mineFx.type === 'strike' || vm.mineFx.type === 'win')) {
      shakeId = bumpShake(shakeId);
    }
    if (shakeId !== (cur.shake || 0)) scheduleClear('shake', 'shake', SHAKE_MS, 0);
    if (hitstopId !== (cur.hitstop || 0)) scheduleClear('hitstop', 'hitstop', HITSTOP_MS, 0);

    // 节律判定：拍子到了就响一声。它不改变玩法（光环照走），只把「数拍」
    // 这件本来就靠耳朵的事交还给耳朵——音效关掉时这一门仍然能靠眼睛打。
    // 小节头那一格给重音：没有强弱，一串哒声里数不出小节线在哪，
    // 第三段起提示轨只剩小节头，玩家就没有任何东西可以锚定第几小节了。
    if (vm.beatKey !== undefined && vm.beatKey !== lastBeatKey) {
      lastBeatKey = vm.beatKey;
      sfx.play(vm.beatAccent ? 'beataccent' : 'beat');
    }

    // 迸溅要在 setData 之前算：它读的是上一帧的纹样快照。
    // 画布在位：一次收牌最多画 3 / 5 / 8 格（按本机粒子上限），DOM 回退仍是最多 2 处。
    // 本帧刚收了一对（linkPath 的 key 还没被下面改写）时，迸散要等光头走到终点；
    // 其它门没有 linkPath，delay 为 0，反馈节奏一行未动。
    const linkFresh = !!(vm.linkPath && vm.linkPath.key !== lastLinkKey);
    const sparkOut = canvasOn ? {
      events: events,
      maxCells: cap <= 24 ? 3 : cap <= 60 ? 5 : 8,
      delay: linkFresh ? LINK_ARRIVE_S : 0,
      // 收束环的起拍跟着光头走，普通门没有光头，仍从收对同帧开始收。
      gather: linkFresh ? LINK_GATHER_S : 0,
      power: Math.min(1.4, 1 + 0.1 * (chainN - 1)),
    } : null;
    const sparks = sparksFrom(vm, sparkOut);
    // 探禁的盘面反馈：玩法层带 key 的信号变了才重播，其余门读不到字段直接跳过。
    const mineFx = mineFxFrom(vm, canvasOn ? { events: events } : null);

    // 落石垒基：暂存格 + 三块预告。别的玩法 vm.blocks 为 null，两个数组都是空，
    // 页面不会多摆那一条。
    let nextList = [];
    let holdCells = [];
    if (vm.blocks) {
      holdCells = previewCells(vm.blocks.hold);
      const q = vm.blocks.queue || [];
      for (let qi = 0; qi < q.length; qi += 1) {
        nextList.push({ id: qi, cells: previewCells(q[qi]) });
      }
    }
    // 连连看的连线：只在收走一对的那一帧出现，340ms 后撤。
    // 画布在位时另发一个 link 事件，让光沿这条折线从起点跑到终点——并蒂引的「相合」
    // 是走出来的，不是两格各炸一下。DOM 折线仍保留，它负责指出「连的是哪两格」。
    let linkPathList = cur.linkPathList;
    let gatherList = cur.gatherList;
    if (vm.linkPath && vm.linkPath.key !== lastLinkKey) {
      lastLinkKey = vm.linkPath.key;
      const lk = vm.link;
      const colsLk = (lk && lk.cols) || vm.cols;
      const rowsLk = (lk && lk.rows) || 4;
      linkPathList = linkSegs(vm.linkPath, colsLk, rowsLk);
      if (canvasOn) {
        // 两端取被收走那两枚的纹色：这一门的「元素」是纹样本体，光要跟着纹走，
        // 不能整条路都用门派主辉光——那会把苹果与茶盏演成同一件事。
        // lastTones 是上一帧留下的收牌前快照，此时还没被本帧末尾改写。
        const pair = (vm.cleared && vm.cleared.cells) || [];
        const pairColors = pair.length >= 2
          ? [crestColor(lastTones[pair[0]]), crestColor(lastTones[pair[pair.length - 1]])]
          : null;
        events.push({
          type: 'link', points: linkPoints(vm.linkPath, colsLk, rowsLk),
          knots: linkKnots(vm.linkPath, colsLk, rowsLk),
          chain: chainN,
          color: glow, colors: [glow, visual.FX.warm], pairColors: pairColors,
        });
      }
      // 纹样本体的「被吸走」：玩法在这一帧已经把两格 paint 成 cell--gone 空位，
      // 只剩上一帧快照里有图案。做一张同款浮牌盖回空位，250ms 内缩小旋入中心，
      // 与收束环同一支时钟，等光头到终点才被迸散接走。它不是粒子——画布不在位也要演。
      const pair = (vm.cleared && vm.cleared.cells) || [];
      const cellN = vm.cells ? vm.cells.length : 0;
      const colsN = vm.cols || 6;
      const rowsN = Math.max(1, Math.round(cellN / colsN));
      gatherList = [];
      for (let k = 0; k < Math.min(2, pair.length); k += 1) {
        const i = pair[k];
        const crest = lastCrests[i] || 0;
        if (i < 0 || i >= cellN || !crest) continue;
        gatherList.push({
          id: vm.linkPath.key + '-' + i,
          x: ((i % colsN + 0.5) / colsN * 100).toFixed(2),
          y: ((Math.floor(i / colsN) + 0.5) / rowsN * 100).toFixed(2),
          crest: crest,
          tone: lastTones[i] || 1,
        });
      }
      if (gatherList.length) scheduleClear('gather', 'gatherList', 260, []);
      scheduleClear('link', 'linkPathList', 340);
    }
    // 落石垒基：刚化的行闪一下，460ms 后撤。三秀的直行 / 直列符走同一条：横的给 top / height，
    // 竖的给 left / width。行数按盘面几何取：三秀报 vm.match.rows，落石报 vm.blocks.rows，其余按格数反推。
    let lineFlashList = cur.lineFlashList;
    if (vm.linesClear && vm.linesClear.key !== lastLineKey) {
      lastLineKey = vm.linesClear.key;
      const cellsN = vm.cells ? vm.cells.length : 0;
      const colsN = vm.cols || 6;
      const rowsN = (vm.match && vm.match.rows) || (vm.blocks && vm.blocks.rows)
        || (vm.link && vm.link.rows) || Math.max(1, Math.round(cellsN / colsN));
      const key = vm.linesClear.key;
      lineFlashList = [];
      (vm.linesClear.rows || []).forEach(function (r) {
        lineFlashList.push({
          id: key + '-r' + r,
          dir: 'h',
          left: '0.00', width: '100.00',
          top: (r / rowsN * 100).toFixed(2),
          height: (100 / rowsN).toFixed(2),
        });
      });
      (vm.linesClear.cols || []).forEach(function (c) {
        lineFlashList.push({
          id: key + '-c' + c,
          dir: 'v',
          top: '0.00', height: '100.00',
          left: (c / colsN * 100).toFixed(2),
          width: (100 / colsN).toFixed(2),
        });
      });
      if (lineFlashList.length) scheduleClear('line', 'lineFlashList', 460);
      // 画布在位：扫光之外沿那条线撒一把碎屑，往上飘再落——「化了一层」得有东西飞出来
      if (canvasOn) {
        const n = cap <= 24 ? 6 : cap <= 60 ? 10 : 14;
        (vm.linesClear.rows || []).forEach(function (r) {
          const y = ((r + 0.5) / rowsN * 100).toFixed(2);
          events.push({ type: 'line', x0: 0, y0: y, x1: 100, y1: y, n: n, colors: [glow, visual.FX.warm] });
        });
        (vm.linesClear.cols || []).forEach(function (c) {
          const x = ((c + 0.5) / colsN * 100).toFixed(2);
          events.push({ type: 'line', x0: x, y0: 0, x1: x, y1: 100, n: n, colors: [glow, visual.FX.warm] });
        });
      }
    }

    // 盘面飘分：玩法交「收在哪儿、值多少」，这里只定位置与撤场。一次只飘一个——
    // 连锁每层都飘会叠成一摞，后一句盖前一句；新的来了旧的就让位。
    let popList = cur.popList;
    if (vm.pop && vm.pop.key !== lastPopKey) {
      lastPopKey = vm.pop.key;
      popList = [{
        id: vm.pop.key,
        x: Number(vm.pop.x).toFixed(2),
        y: Number(vm.pop.y).toFixed(2),
        text: vm.pop.text,
        tone: vm.pop.tone || 'good',
      }];
      scheduleClear('pop', 'popList', 720);
    }

    // 留一份「这一帧每格是第几号纹」给下一帧取色。vm.cells 是同一个对象，
    // 下一帧玩法会把它改写成收走后的样子，到那时就读不到被收走那张牌的颜色了。
    const cells = vm.cells || [];
    const tones = [];
    const crests = [];
    for (let i = 0; i < cells.length; i += 1) {
      tones.push(cells[i].tone);
      crests.push(cells[i].crest);
    }
    lastTones = tones;
    lastCrests = crests;

    return {
      vm: vm,
      chargeWidth: vm.charge ? Math.max(0, vm.charge.end - vm.charge.start) : 0,
      gradeNowColor: worldData.GRADE_COLOR[vm.gradeNow] || '#8a8f83',
      heartList: heartsToFlags(vm.hearts),
      meterPercent: vm.meter && vm.meter.max ? Math.round(vm.meter.value / vm.meter.max * 100) : 0,
      slashList: vm.slash ? [vm.slash] : [],
      trailLen: vm.trail ? vm.trail.path.length : 0,
      sceneLamps: sceneLamps,
      incensePercent: incense,
      scoreNum: Number(String(vm.scoreText || '').replace(/\D/g, '')) || 0,
      burstList: canvasOn ? [] : burstList,
      sparkList: canvasOn ? [] : (sparks || cur.sparkList),
      mineFxList: canvasOn ? [] : (mineFx || cur.mineFxList),
      nextList: nextList,
      holdCells: holdCells,
      lineFlashList: lineFlashList,
      linkPathList: linkPathList,
      // 被吸走的纹样浮牌：只由收对帧生成，到点撤；画布回退路也演，这是牌本身不是粒子。
      gatherList: gatherList || cur.gatherList || [],
      popList: popList || cur.popList || [],
      // 盘面轻震的序号（0 = 不震）：页面据此挂 grid--shake0 / 1。两条回退路径都有，与画布无关。
      shake: shakeId,
      // 命中顿拍序号（0 = 不顿）：wxml 里优先于 shake，两者不会同时抢 grid 的 transform。
      hitstop: hitstopId,
      // 里程碑等级（0 / 5 / 10 / 20）：连击牌的三级 transform 演出，到点由 scheduleClear 撤掉。
      comboFocus: comboFocus,
      // 本帧新出的画布事件：页面拿去喂 fx-canvas，不进 setData（没有节点渲染它）。
      fxEvents: events,
    };
  }

  // 换局 / 重开：游标归零，否则新局第一次收牌 / 消行 / 连线可能撞上旧 key，
  // 被当成「已经演过了」而不播。
  function resetRound() {
    lastFxKey = 0;
    lastCombo = 0;
    lastBeatKey = -1;
    lastClearKey = 0;
    lastTones = [];
    lastCrests = [];
    lastMineFxKey = 0;
    lastLineKey = 0;
    lastLinkKey = 0;
    lastPopKey = 0;
    lastChain = 1;
  }

  function fxKey() { return lastFxKey; }

  // 教学盘只要声音，不要粒子 / 触感：学习闭环的一半是「做对了立刻有回应」。
  // 与正式局共用同一组游标与音量，不额外加强。
  function sound(vm) {
    if (vm.fx && vm.fx.key !== lastFxKey) {
      lastFxKey = vm.fx.key;
      sfx.tone(vm.fx.tone);
    }
    if (vm.beatKey !== undefined && vm.beatKey !== lastBeatKey) {
      lastBeatKey = vm.beatKey;
      sfx.play(vm.beatAccent ? 'beataccent' : 'beat');
    }
  }

  function destroy() {
    Object.keys(timers).forEach(function (k) {
      if (timers[k]) { clearTimeout(timers[k]); timers[k] = null; }
    });
  }

  return {
    frame: frame,
    sound: sound,
    resetRound: resetRound,
    fxKey: fxKey,
    destroy: destroy,
  };
}

module.exports = {
  BOARD_CLS: BOARD_CLS,
  SHAKE_MS: SHAKE_MS,
  HITSTOP_MS: HITSTOP_MS,
  LINK_ARRIVE_S: LINK_ARRIVE_S,
  LINK_GATHER_S: LINK_GATHER_S,
  createFxLayer: createFxLayer,
};
