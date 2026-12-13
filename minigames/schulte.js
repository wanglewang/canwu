'use strict';

// 顺序点格（循数疾点 / 神识·遍观毫厘诀专属）：舒尔特方格。
//
// 与「数中取大」的区别：那里每一轮换一批数、只要挑最大的那一个；
// 这里数不动，考的是目光按 1→N 一路扫过去、不乱、不回头。
// 与「辨伪择真」的区别：剑法是「认准一个真招」，这里是「按序把一整个盘走完」。
//
// 一局一盘：cols×rows 的**竖盘**上打乱写着 1 到 n（n = cols×rows），按序点过去，点完即完成。
// 点错不换格，罚时并重记一次错；时辰到还没点完是失败 F。
// 得分看用时（含罚时）：每剩 1 秒 10 分，另按格数给 n × 10。评级已退役，只留结论与分数。
//
// 盘面上**不标「下一个在哪」**：HUD 报的是「下一个几」，位置得自己扫出来。
// 这一门练的就是目光按序扫过整盘、不乱不回头；一旦替玩家把目标格圈亮，
// 就只剩「点发亮的格子」，与舒尔特方格本身无关了。
//
// 为什么是竖盘而不是传统 N×N 正方：这是竖屏片刻意做的变体。盘宽被屏宽钉死
// （页面左右各 28rpx 留白之后约 686rpx），正方 6×6 的盘面高度也只有 686rpx，
// 在 2.2 竖横比的机型上只占屏高四成半，上下空出小半屏；而想把它撑满，唯一不亏
// 格形的手段就是让行数多于列数——格子仍见方，盘面自然变高。正方盘一旦被拉高，
// 格子就成了竖条，数字与图案都认不出（2026-12-13 真机截图）。
//
// 五档的难度只走两根轴，不许退化成「同一盘棋换个秒表」：
//   ① 盘面 4×6 → 5×7 → 5×8 → 6×9 → 6×10（规模）；② 点过的格退不退场（信息）。
// 列数到 6 封顶：7 列每格只剩 98rpx（49px），两位数在 26rpx 字号下扫起来吃力；
// 六列每格仍有 114rpx 宽（57px），远在项目「每格 ≥25px」的下限之上。
//
// 为什么必须每档换点东西：同盘面两档只差 1–3 秒时，档差小于同一盘面不同布局的
// 成绩波动（多方舒尔特参照都指向 3–5 秒），玩家感受到的是「今天手气」而不是「这档更难」。
// 所以每一档都同时动「盘面」或「规则」，不靠秒表制造台阶。

const C = require('./common.js');
const K = require('./teach-kit.js');

// 五档整表。每一列都是玩家看得见、且玩法层真的读走的：
//   cols / rows 盘面列数与行数（规格，rows > cols 即竖盘）；fade 点过的格退不退场
//   （信息；不退色 = 盘面始终是满的）；limit 时辰；penalty 点错罚时。
//   评级已退役，表里不再留三条用时线。
//
// 时辰按「成人 18–40 岁舒尔特参照」乘一个宽裕系数定：走通只看点完没有，快慢只进得分，
// 所以时辰必须宽到「点得不快的人也能点完」。每格时辰（时辰 ÷ 格数）逐档递减：
//   未入门 4×6 2.38 秒/格（参照「一般」的 2.7 倍）｜入门 5×7 2.16（2.2 倍）
//   小成 5×8 2.06（约 2 倍）                        ｜大成 6×9 2.00（另有「不退场」加码）
//   圆满 6×10 1.94（1.6 倍）
// 倍数逐档收窄，所以「越往上越紧」在每格口径上成立；秒数随格数变大而变大。
const LEVELS = [
  { cols: 4, rows: 6, fade: true, limit: 57, penalty: 2 },
  { cols: 5, rows: 7, fade: true, limit: 76, penalty: 3 },
  { cols: 5, rows: 8, fade: true, limit: 82, penalty: 4 },
  { cols: 6, rows: 9, fade: false, limit: 108, penalty: 5 },
  { cols: 6, rows: 10, fade: false, limit: 116, penalty: 6 },
];

const GRIDS = LEVELS.map(function (l) { return { cols: l.cols, rows: l.rows }; });
const PENALTIES = LEVELS.map(function (l) { return l.penalty; });
const FADE = LEVELS.map(function (l) { return l.fade; });

// 阶段新法（真源 data/practice.js 的 STAGE_RULES.shumu）。两条都改规则、都可在大成 / 大圆满于准备页关掉。
//   流转（大成）：每点 5 个数，整盘的行往下挪一行（末行绕回首行）。
//     旧版到高档只是「格不退场」，熟练后仍是「提前瞄好后三个、手指按预定路线走」——练的是路线记忆，不是扫视。
//     挪一行之后所有位置作废，每次都得重新找，这一门才回到「目光按序扫过整盘」上。
//   双序（大圆满）：顺序改成两头往中间——1、N、2、N−1…
//     单序时视线只朝一个方向推进；双序要在大数区与小数区之间来回切换，余光覆盖的是整盘。
const FLOW_TIER = 3;
const DUAL_TIER = 5;
const FLOW_EVERY = 5;
const FLOW_NAME = '流转';
const DUAL_NAME = '双序';

// 点的顺序：单序 1..N；双序两头往中间。
function sequenceOf(n, dual) {
  const seq = [];
  if (!dual) {
    for (let v = 1; v <= n; v += 1) seq.push(v);
    return seq;
  }
  let lo = 1;
  let hi = n;
  while (lo <= hi) {
    seq.push(lo);
    lo += 1;
    if (lo <= hi) { seq.push(hi); hi -= 1; }
  }
  return seq;
}

// 整盘的行往下挪一行：第 r 行的内容到第 r+1 行，末行绕回首行。列不动。
// 竖盘（rows > cols）下这一步仍然只是整行平移，行内次序不变。
function shiftRows(order, cols, rows) {
  const out = new Array(order.length);
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) out[((r + 1) % rows) * cols + c] = order[r * cols + c];
  }
  return out;
}

// 时辰的下限（秒）：段内时辰一路收紧，收到最后也要给玩家一个「点得慢但点得完」的余量。
// 低于它，一个正常人的手速就点不完了——那不是难，是不可能。
// 实际兜底写成 `4 + MIN_LIMIT_SEC`（= 12 秒）：4 秒是留给「读题 + 第一眼扫盘」的固定开销，
// 8 秒才是纯点按的余量，两笔分开记才说得清这 12 秒是怎么来的。
const MIN_LIMIT_SEC = 8;
// 档位越界（第 5 章末段的伪档）时兜底到最后一档，别让 size 变成 undefined。
const LEVEL_MAX = LEVELS.length - 1;

function levelOf(depth) {
  const d = Math.max(0, Math.min(LEVEL_MAX, typeof depth === 'number' ? depth : 0));
  return LEVELS[d];
}

// 布局的「走盘长度」：把 1→n 一路走完，平均每一步横竖挪几格。
// 纯随机排列下每轴 |Δ| 的期望是 (L²−1)/(3L)，两轴相加即 idealStep；实测同一盘面上下
// 浮动可达 ±15%，而档与档之间只差一两秒——布局方差大于档差，档位就退化成运气。
const DEAL_BAND = 0.12;
const DEAL_TRIES = 60;

function pathMean(cols, order) {
  const n = order.length;
  const pos = new Array(n + 1);
  for (let i = 0; i < n; i += 1) pos[order[i]] = i;
  let sum = 0;
  for (let v = 2; v <= n; v += 1) {
    const p = pos[v - 1];
    const q = pos[v];
    sum += Math.abs((p % cols) - (q % cols)) + Math.abs(Math.floor(p / cols) - Math.floor(q / cols));
  }
  return sum / Math.max(1, n - 1);
}

function idealStep(cols, rows) {
  return (cols * cols - 1) / (3 * cols) + (rows * rows - 1) / (3 * rows);
}

// 抽一局：随机打乱后按「走盘长度落在带宽内」筛一遍，超带宽就重抽；
// 抽满次数仍不合格时退而取最接近的那一局（宁可偏慢，不许卡死）。
// 内容仍然是一局一图，不固定——固定布局会被背下来，这一门就只剩手速。
function deal(cols, rows) {
  const n = cols * rows;
  const bag = [];
  for (let v = 1; v <= n; v += 1) bag.push(v);
  const ideal = idealStep(cols, rows);
  const tol = ideal * DEAL_BAND;
  let best = null;
  let bestGap = Infinity;
  for (let t = 0; t < DEAL_TRIES; t += 1) {
    const order = C.shuffle(bag.slice());
    const gap = Math.abs(pathMean(cols, order) - ideal);
    if (gap <= tol) return order;
    if (gap < bestGap) { bestGap = gap; best = order; }
  }
  return best;
}

// 说明页与准备页读的是同一张表，所以这里不再有「按每格预算现算」的第二套算法。
// lineScale 是章内那根连续旋钮（真源 data/levels.js 的 tweakParams）：整条尺子按关收紧，
// 三条线与时辰一起缩，比例只在 0.5–1 之间。它是这一门唯一的「每关都不同」的来源——
// 盘面与罚时都是整数、档内不变，没有它，一章 40 关会一字不差。
function linesOf(p) {
  const row = levelOf(p && p.depth);
  const raw = p && typeof p.lineScale === 'number' ? p.lineScale : 1;
  const scale = Math.max(0.5, Math.min(1, raw));
  const pen = p && typeof p.penaltySec === 'number' ? p.penaltySec : row.penalty;
  return {
    row: row,
    scale: scale,
    // 时辰跟着尺子一起收；点完就算走通，时辰到还没点完才是失败。
    limit: Math.max(4 + MIN_LIMIT_SEC, Math.round(row.limit * scale)),
    penalty: pen,
  };
}

function create(ctx) {
  const p = ctx.params || {};
  const theme = ctx.theme || {};
  const depth = Math.max(0, Math.min(LEVEL_MAX, typeof p.depth === 'number' ? p.depth : 0));
  const row = levelOf(depth);
  // 盘面行列优先读注入值，与 penaltySec / fade 一个口径：都由 buildParams 按档注入，
  // 玩法层就得真的读走（不然准备页写「5×8 盘」、局内却按表兜底成 4×6，只有连打两局才看得出）。
  // 注入值与模块表同源，两处不许分叉。
  const cols = typeof p.cols === 'number' && p.cols >= 3 && p.cols <= 8 ? Math.round(p.cols) : row.cols;
  const rows = typeof p.rows === 'number' && p.rows >= 3 && p.rows <= 12 ? Math.round(p.rows) : row.rows;
  const n = cols * rows;
  const lim = linesOf(Object.assign({}, p, { depth: depth }));
  // 罚时由 buildParams 按档注入（与 LEVELS 同源）；
  // 不带 params 的测试探针仍走模块里那张兜底表。
  const penaltySec = lim.penalty;
  // 点过的格退不退场由档位定：高档不退场，盘面始终是满的，找数只能靠眼。
  const fade = typeof p.fade === 'boolean' ? p.fade : row.fade;
  // 章内时辰会被 lineScale 收紧，这里再兜一层下限，保证一局总还有可用的时间。
  const timeLimit = Math.max(4 + MIN_LIMIT_SEC, p.timeLimit || lim.limit);
  const costText = ctx.tip ? ctx.tip + ' · 本段 ' + penaltySec + ' 秒' : '点错不换格，罚 ' + penaltySec + ' 秒';
  // 阶段新法按段位开（perks.tier 是段位下标），关掉的按名字跳过。
  const perks = ctx.perks || {};
  const tier = typeof perks.tier === 'number' ? perks.tier : 0;
  const offTwists = Array.isArray(perks.offTwists) ? perks.offTwists : [];
  const flowOn = tier >= FLOW_TIER && offTwists.indexOf(FLOW_NAME) < 0;
  const dualOn = tier >= DUAL_TIER && offTwists.indexOf(DUAL_NAME) < 0;
  const seq = sequenceOf(n, dualOn);
  // 每个数在顺序里的位次：点过的判据从「v < next」换成「位次 < 已点个数」（双序下两者不等）。
  const seqPos = new Array(n + 1);
  for (let i = 0; i < n; i += 1) seqPos[seq[i]] = i;

  const bag = C.TimerBag();
  const vm = C.makeVm(cols, n, '按 1 到 ' + n + ' 的顺序点过去', costText);
  // 六列起走紧凑一档：沟槽与字号都收细，一百格以上的盘才不显挤。
  vm.extras.compact = cols >= 6;

  let order = [];
  let stepIdx = 0;        // 已点几个 = 下一个该点的数在 seq 里的下标
  let wrong = 0;
  let elapsed = 0;
  let penalty = 0;
  let done = false;
  let started = false;
  let flowSeq = 0;        // 流流动画的交替序号：同名类连挂两帧不重播
  let flowTick = false;   // 这一手刚挪过行：paint 给全盘挂滑入动画

  function render() { ctx.render(vm); }

  // 用时 = 实际经过 + 罚时。罚时只进这一条，不进时辰判定——见 bag.every。
  function used() { return elapsed + penalty; }

  function paint() {
    for (let i = 0; i < n; i += 1) {
      const cell = vm.cells[i];
      const v = order[i];
      cell.arrow = -1;
      cell.end = false;
      cell.label = typeof v === 'number' ? String(v) : '';
      cell.tone = 0;
      cell.cls = 'cell cell--num';
      // 不标「下一个在哪」：没点的与待找的一视同仁。
      // 点过的那一格：低档退成空位（玉牌被取走），高档留在盘上、和没点的一模一样。
      if (fade && typeof v === 'number' && seqPos[v] < stepIdx) cell.cls = 'cell cell--gone';
      // 流转：这一盘刚挪过一行，每一格从上一行滑进来
      if (flowTick) cell.cls += ' cell--flow' + flowSeq;
    }
    flowTick = false;
    vm.schulte = { cols: cols, rows: rows, order: order.slice(), next: seq[stepIdx] || 0, fade: fade, flow: flowOn, dual: dualOn };
  }

  function syncHud() {
    vm.timeText = C.mmss(Math.max(0, timeLimit - elapsed));
    vm.progress = C.pct(stepIdx, n);
    vm.progressText = '已点 ' + stepIdx + ' / ' + n;
    vm.scoreText = '用时 ' + used() + ' 秒';
    vm.goal = stepIdx >= n ? '已点完' : '下一个 ' + seq[stepIdx] + (wrong ? ' · 点错 ' + wrong + ' 次' : '');
    vm.hint = costText + ' · ' + cols + '×' + rows + ' · 时辰 ' + timeLimit + ' 秒';
  }

  // 只有两种结局：时辰到之前把整盘点完（走通），或时辰到还没点完（失败）。
  // 用时只进得分，不再折成档位。
  function finishOnce(failed, summary) {
    if (done) return;
    done = true;
    bag.clear();
    vm.phase = 'done';
    vm.status = failed ? '时辰到' : '点完了';
    render();
    ctx.finish({
      passed: !failed,
      score: failed ? 0 : Math.max(0, (timeLimit - used()) * 10 + n * 10),
      summary: summary,
      notes: notesOf(),
    });
  }

  function notesOf() {
    const notes = [];
    notes.push('用时 ' + used() + ' 秒。');
    
    if (wrong) notes.push('点错 ' + wrong + ' 次，罚了 ' + penalty + ' 秒：别用手指追着数走，目光放中间、用余光扫四周找下一个数。');
    return notes;
  }

  function start() {
    if (started) return;
    started = true;
    vm.phase = 'playing';
    vm.banner = theme.banner || '';
    vm.status = '从 1 开始，按顺序点';
    order = deal(cols, rows);
    stepIdx = 0;
    vm.status = dualOn ? '两头往中间：1、' + n + '、2、' + (n - 1) + ' …' : '从 1 开始，按顺序点';
    paint();
    syncHud();
    render();
    bag.every(function () {
      if (done) return;
      elapsed += 1;
      // 失败只看「实际经过」：罚时改写评级，不改这一局能不能走完。
      // 以前这里比的是「实际 + 罚时」，于是绝境档连错四次就能把一局本来打得不错的人判成 F——
      // 与「点错只是纪录变差」的说法正好相反，也和「本门只奖不罚」的调性相反。
      if (elapsed >= timeLimit) {
        syncHud();
        C.flash(vm, '时辰到 · 还差 ' + (n - stepIdx) + ' 个', 'bad');
        finishOnce(true, '时辰到，还差 ' + (n - stepIdx) + ' 个没点');
        return;
      }
      syncHud();
      render();
    }, 1000);
  }

  paint();
  syncHud();
  render();

  return C.fillController({
    start: start,
    tap: function (index) {
      if (done || vm.phase !== 'playing') return;
      if (index < 0 || index >= n) return;
      if (order[index] !== seq[stepIdx]) {
        wrong += 1;
        penalty += penaltySec;
        C.flash(vm, '该点 ' + seq[stepIdx] + ' · 罚 ' + penaltySec + ' 秒', 'bad', index);
        paint();
        syncHud();
        render();
        return;
      }
      stepIdx += 1;
      if (stepIdx >= n) {
        paint();
        syncHud();
        C.flash(vm, '点完 · 用 ' + used() + ' 秒', 'gold');
        finishOnce(false, '点完 ' + n + ' 格 · 用 ' + used() + ' 秒');
        return;
      }
      // 流转：每点 5 个挪一行。刚好点完那一下不挪（盘都要收了）。
      const shifted = flowOn && stepIdx % FLOW_EVERY === 0;
      if (shifted) {
        order = shiftRows(order, cols, rows);
        flowSeq ^= 1;
        flowTick = true;
      }
      paint();
      syncHud();
      // 挪行是金招：盘心绽一团星爆（特效层按 tone 走），玩家抬头就知道盘变了。
      // 交格号：点对 / 点错的斩光落在点的那一格，不在盘面中上另起一团。
      C.flash(vm, shifted ? FLOW_NAME + ' · 盘挪了一行' : String(seq[stepIdx - 1]) + ' 点过了', shifted ? 'gold' : 'good', index);
      render();
    },
    abandon: function () { finishOnce(true, '中途结束'); },
    destroy: function () { bag.clear(); },
  });
}

// 引导按段走。首段那盘走两步（点 1、再点 2）——「顺序是死的」这件事，
// 走一步看不出来，走两步才看得出「跳号不算」是在跟谁较劲。
// 段界那四盘只走一步，盘面按本段规格（GRIDS）摆：5×8 就真的摆 40 个数，
// 让玩家自己看见「格子变多了」，而不是听一句「5×8」。
//
// 数固定排布，不现抽：同一盘面每次进来都是同一条路，别让「下一步点哪」变成碰运气。
// i×k+5 mod n 是一个全排列（k 与 n 互质），既保证 1..n 各出现一次，
// 又不按行排——按行排的话「1 在左上」这种位置会被记成规则。
function teachDeal(n) {
  // 与 n 互质的步长从 7 起往上找：4×6（24）用 7、5×7（35）用 11……找不到就继续加。
  let k = 7;
  while (gcd(k, n) !== 1) k += 1;
  const out = [];
  for (let i = 0; i < n; i += 1) out.push(((i * k + 5) % n) + 1);
  return out;
}

function gcd(a, b) {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y) { const t = x % y; x = y; y = t; }
  return x;
}

function createTeach(ctx) {
  const stage = Math.max(0, Math.min(4, (ctx && ctx.stage) | 0));
  const grid = GRIDS[stage];
  const cols = grid.cols;
  const rows = grid.rows;
  const n = cols * rows;
  const fade = FADE[stage];
  const penalty = PENALTIES[stage];
  const board = teachDeal(n);
  const cells = K.blank(cols, board.length);
  let next = 1;
  const steps = [];
  // 首段两步，其余一段一步。
  const count = stage === 0 ? 2 : 1;
  for (let i = 0; i < count; i += 1) {
    steps.push({
      at: [board.indexOf(i + 1)],
      text: i === 0
        ? '先点 1 · 之后按 2、3 一路点下去'
        : '再点 2 · 跳号不算，得按顺序来',
      take: (function (v) {
        return function () {
          next = v + 1;
          return {
            text: v === 1
              ? '1 点掉了 · 这一格' + (fade ? '退场了' : '还在，得自己记住点到哪') 
              : '2 也点掉了 · 顺序是死的',
          };
        };
      })(i + 1),
    });
  }
  return K.run(ctx, {
    cols: cols,
    cells: cells,
    status: stage === 0 ? '教学 · 从 1 点到 ' + board.length : '教学 · 这一段 ' + cols + '×' + rows,
    steps: steps,
    paint: function (vm) {
      for (let i = 0; i < cells.length; i += 1) {
        const gone = fade && board[i] < next;
        cells[i].cls = gone ? 'cell cell--gone' : 'cell cell--num';
        cells[i].label = gone ? '' : String(board[i]);
      }
      vm.schulte = { cols: cols, rows: rows, order: board.slice(), next: next };
    },
    doneText: stage === 0
      ? '顺序是死的：1 之后是 2 · 点错罚 ' + penalty + ' 秒'
      : '这一段 ' + cols + '×' + rows + ' · '
        + (fade ? '点过的格会退场' : '点过的格不再退场，得自己记')
        + ' · 点错罚 ' + penalty + ' 秒',
  });
}

const teach = { create: createTeach };

module.exports = {
  id: 'schulte',
  name: '顺序点格',
  create: create,
  teach: teach,
  LEVELS: LEVELS,
  GRIDS: GRIDS,
  PENALTIES: PENALTIES,
  FADE: FADE,
  MIN_LIMIT_SEC: MIN_LIMIT_SEC,
  FLOW_TIER: FLOW_TIER,
  DUAL_TIER: DUAL_TIER,
  FLOW_EVERY: FLOW_EVERY,
  FLOW_NAME: FLOW_NAME,
  DUAL_NAME: DUAL_NAME,
  sequenceOf: sequenceOf,
  shiftRows: shiftRows,
  deal: deal,
  pathMean: pathMean,
  idealStep: idealStep,
};
