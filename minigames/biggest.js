'use strict';

// 数中取大（择大辨微 / 神识·摘星辨魁诀专属）：一眼挑出盘上最大的那个数。
//
// 与「顺序点格」的区别：舒尔特是固定盘从 1 点到 N，考的是按序扫一遍；
// 这里每一轮都换一批数，只要当场认出最大的一个，考的是比较而不是记忆。
// 与「辨伪择真」的区别：剑法是数道剑光里认一道真招，靠的是「真 / 假」两态；
// 这里是十几个数字里挑最大，靠的是大小关系。
//
// 一局固定若干轮：每轮盘上重排一批数，点最大的那个进下一轮，走完即完成。
// 点错不换轮，只罚 2 秒；时辰到还没走完是失败 F。
// 评级只看用时（含罚时），三条线由本模块 linesOf 按本段轮数与档位推。

const C = require('./common.js');
const K = require('./teach-kit.js');

const WRONG_PENALTY = 2;
const COLS = 4;
const CELLS = 16;

// 每轮盘上有几个数：3×3 起，最高摆满 4×4。
const COUNTS = [9, 11, 13, 15, 16];
// 一局几轮：轮数越多越考耐力，档越高轮数越多。
const ROUNDS = [8, 10, 12, 14, 16];

// 阶段新法（真源 data/practice.js 的 STAGE_RULES.zeda）。两条都改规则、都可在大成 / 大圆满于准备页关掉。
//   两仪（大成）：每轮先点最大，再在同一批里点最小；两下都对才换下一批。
//     旧版一批只看一眼「谁最大」，比的是单向扫视；加一步「谁最小」，同一批得看全两遍、方向相反。
//   叠数（大圆满）：约四分之一的格写成「9×3」这种形式，按乘积比大小；最大的那个永远写成普通数。
//     「先看位数」是这一门的捷径（两位一定比一位大）；带乘号的格要算一步才位数，捷径失效，
//     而最大的那个仍是普通写法——答案是找得到的，难在别被 9×3 骗过去。
const YINYANG_TIER = 3;
const STACK_TIER = 5;
const YINYANG_NAME = '两仪';
const STACK_NAME = '叠数';
const STACK_RATE = 4;

function linesOf(p) {
  const depth = Math.max(0, Math.min(4, (p && p.depth) || 0));
  const rounds = Math.max(4, p && p.rounds ? p.rounds : ROUNDS[depth]);
  // 一轮约 2.2 秒：扫一遍、比一遍、点一下。
  const s = Math.round(rounds * (2.2 - depth * 0.15));
  return [Math.max(8, s), Math.max(12, Math.round(s * 1.5)), Math.max(16, Math.round(s * 2.2))];
}

function create(ctx) {
  const p = ctx.params || {};
  const theme = ctx.theme || {};
  const depth = Math.max(0, Math.min(4, typeof p.depth === 'number' ? p.depth : 0));
  const count = Math.max(6, Math.min(CELLS, p.count || COUNTS[depth]));
  const rounds = Math.max(4, p.rounds || ROUNDS[depth]);
  const lim = linesOf(Object.assign({}, p, { depth: depth, count: count, rounds: rounds }));
  const timeLimit = Math.max(lim[0] + 10, p.timeLimit || Math.round(lim[2] * 1.3));
  // 章内结构副轴：最大的那个与次大的那个差几。差得远一眼扫得出，差 2 就得逐位比。
  // 由 data/levels.js 的 tweakParams 按全书关号给出，不按章回卷；玩法层真的拿它造盘。
  const nearGap = Math.max(1, Math.round(typeof p.nearGap === 'number' ? p.nearGap : 12));
  const costText = ctx.tip || '点错不换轮，罚 ' + WRONG_PENALTY + ' 秒';
  // 阶段新法按段位开（perks.tier 是段位下标），关掉的按名字跳过。
  const perks = ctx.perks || {};
  const tier = typeof perks.tier === 'number' ? perks.tier : 0;
  const offTwists = Array.isArray(perks.offTwists) ? perks.offTwists : [];
  const yinYangOn = tier >= YINYANG_TIER && offTwists.indexOf(YINYANG_NAME) < 0;
  const stackOn = tier >= STACK_TIER && offTwists.indexOf(STACK_NAME) < 0;

  const bag = C.TimerBag();
  const vm = C.makeVm(COLS, CELLS, '点出盘上最大的那个数', costText);
  vm.extras.compact = true;

  let order = new Array(CELLS).fill(0);
  let mult = new Array(CELLS).fill(0);   // 叠数：这一格写成的乘数（0 = 普通写法）
  let maxVal = 0;
  let minVal = 0;
  let phase = 'max';                     // 两仪：这一轮先 max 后 min
  let round = 1;
  let wrong = 0;
  let elapsed = 0;
  let penalty = 0;
  let done = false;
  let started = false;

  function render() { ctx.render(vm); }

  function used() { return elapsed + penalty; }

  function deal() {
    // 数值范围随轮数往上抬：越往后数越长，扫起来越费眼。
    // span 必须容得下 count−1 个互异的干扰数：绝境档一批 16 个数，而 1..10 只有十个数，
    // 旧的 while 循环会永远凑不满（旧代码也埋着这个雷，只有高档首轮才撞上）。
    const span = Math.max(count + 2, 10 + Math.floor((round - 1) * 6));
    const pool = [];
    // 先抽 count−1 个互不相同的「干扰数」，再把最大值钉成 次大值 + nearGap：
    // 这一批的「最大 vs 次大」之差恰好是本关的数距，玩家在盘面上真的看得见。
    while (pool.length < count - 1) {
      const v = 1 + C.randInt(span);
      if (pool.indexOf(v) < 0) pool.push(v);
    }
    const near = Math.max.apply(null, pool);
    // 一局之内也在收：前几批差得开，越往后越贴近，末批正好是本关的数距。
    // 玩家不必等 20 关才察觉变化——同一局里就能看见数字越来越难辨。
    const gap = Math.max(1, nearGap + Math.max(0, Math.round((rounds - round) * 0.25)));
    maxVal = near + gap;
    pool.push(maxVal);
    minVal = Math.min.apply(null, pool);
    const slots = [];
    for (let i = 0; i < CELLS; i += 1) slots.push(i);
    C.shuffle(slots);
    order = new Array(CELLS).fill(0);
    mult = new Array(CELLS).fill(0);
    for (let i = 0; i < count; i += 1) {
      const v = pool[i];
      const slot = slots[i];
      order[slot] = v;
      // 叠数：最大值不写乘号（答案得是找得到的）；其余格里每四个抽一个，能整除 3 写 ×3、
      // 否则能整除 2 写 ×2——只许整除，否则「7.5×2」这种半数会让玩家以为盘面坏了。
      if (stackOn && v !== maxVal && C.randInt(STACK_RATE) === 0) {
        mult[slot] = v % 3 === 0 ? 3 : (v % 2 === 0 ? 2 : 0);
      }
    }
    phase = 'max';
  }

  function paint() {
    for (let i = 0; i < CELLS; i += 1) {
      const cell = vm.cells[i];
      const v = order[i];
      cell.arrow = -1;
      cell.end = false;
      const shown = v && mult[i] ? v / mult[i] : v;
      // 盘面不写汉字：乘号是符号，不是字；「9×3」读出来还是数字
      cell.label = v ? String(shown) + (mult[i] ? '×' + mult[i] : '') : '';
      // 分色按「这一批的数位」整批给一个色，不按单个数：数距收到 2 时最大值与次大值
      // 只差末位，若按绝对数值分档，颜色会在临界处（9 / 10、49 / 50）把答案直接标出来。
      cell.tone = v ? (maxVal >= 50 ? 3 : maxVal >= 10 ? 2 : 1) : 0;
      // 两仪：最大那一下点对后，那一格退场，剩下的留给你找最小
      cell.cls = v ? 'cell cell--num' : 'cell cell--void';
      if (yinYangOn && phase === 'min' && v === maxVal) { cell.cls = 'cell cell--gone'; cell.label = ''; }
    }
    vm.biggest = { cols: COLS, values: order.slice(), max: maxVal, min: minVal, phase: phase, mult: mult.slice() };
  }

  function syncHud() {
    vm.timeText = C.mmss(Math.max(0, timeLimit - used()));
    vm.progress = C.pct(round - 1, rounds);
    vm.progressText = '第 ' + round + ' / ' + rounds + ' 轮';
    vm.scoreText = '用时 ' + used() + ' 秒';
    vm.goal = '第 ' + round + ' / ' + rounds + ' 轮'
      + (yinYangOn ? (phase === 'min' ? ' · 再点最小的' : ' · 先点最大的') : '')
      + (wrong ? ' · 点错 ' + wrong + ' 次' : '');
    vm.gradeNow = used() <= lim[0] ? 'S' : used() <= lim[1] ? 'A' : used() <= lim[2] ? 'B' : 'C';
    vm.hint = costText + ' · 本段 ' + rounds + ' 轮 · ' + lim[0] + ' 秒内 S';
  }

  function finishOnce(grade, summary) {
    if (done) return;
    done = true;
    bag.clear();
    vm.phase = 'done';
    vm.status = grade === 'F' ? '时辰到' : '走完了';
    vm.gradeNow = grade;
    vm.banner = grade === 'S' ? (theme.praise || '') : '';
    render();
    ctx.finish({
      grade: grade,
      score: grade === 'F' ? 0 : Math.max(0, (lim[2] - used()) * 10 + rounds * 20),
      summary: summary,
      notes: notesOf(),
    });
  }

  function gradeOf() {
    if (used() <= lim[0]) return 'S';
    if (used() <= lim[1]) return 'A';
    if (used() <= lim[2]) return 'B';
    return 'C';
  }

  function notesOf() {
    const notes = [];
    const g = gradeOf();
    if (g === 'S') notes.push('用时 ' + used() + ' 秒，进了 S 线（' + lim[0] + ' 秒）。');
    else notes.push('用时 ' + used() + ' 秒 · S 线 ' + lim[0] + ' 秒、A 线 ' + lim[1] + ' 秒。');
    if (wrong) notes.push('点错 ' + wrong + ' 次，罚了 ' + penalty + ' 秒：先看位数，位数相同再比大小。'
      + (stackOn ? '带 × 的格先算乘积再比。' : ''));
    return notes;
  }

  function start() {
    if (started) return;
    started = true;
    vm.phase = 'playing';
    vm.banner = theme.banner || '';
    round = 1;
    deal();
    paint();
    syncHud();
    vm.status = '点最大的那个数';
    render();
    bag.every(function () {
      if (done) return;
      elapsed += 1;
      if (used() >= timeLimit) {
        syncHud();
        C.flash(vm, '时辰到 · 第 ' + round + ' 轮没走完', 'bad');
        finishOnce('F', '时辰到，走到第 ' + round + ' / ' + rounds + ' 轮');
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
      if (index < 0 || index >= CELLS) return;
      if (!order[index]) return;
      const wantMin = yinYangOn && phase === 'min';
      if (order[index] !== (wantMin ? minVal : maxVal)) {
        wrong += 1;
        penalty += WRONG_PENALTY;
        C.flash(vm, '这个不是' + (wantMin ? '最小' : '最大') + ' · 罚 ' + WRONG_PENALTY + ' 秒', 'bad', index);
        render();
        return;
      }
      // 两仪：最大点对了先不换批，同一批里再点最小；两下都对才算走完这一轮
      if (wantMin === false && yinYangOn) {
        phase = 'min';
        paint();
        syncHud();
        C.flash(vm, '最大对了 · 再点最小的', 'good', index);
        render();
        return;
      }
      if (round >= rounds) {
        paint();
        syncHud();
        C.flash(vm, '走完 ' + rounds + ' 轮 · ' + used() + ' 秒', 'gold');
        finishOnce(gradeOf(), '走完 ' + rounds + ' 轮 · 用 ' + used() + ' 秒');
        return;
      }
      round += 1;
      deal();
      paint();
      syncHud();
      C.flash(vm, '对了 · 第 ' + round + ' 轮', 'good');
      render();
    },
    abandon: function () { finishOnce('F', '中途结束'); },
    destroy: function () { bag.clear(); },
  });
}

function lines(p) {
  const lim = linesOf(p);
  const rounds = Math.max(4, (p && p.rounds) || 8);
  return {
    rule: '按用时评级（含点错的罚时；' + rounds + ' 轮全走完才算完成）',
    items: [
      'S：' + lim[0] + ' 秒内走完',
      'A：' + lim[1] + ' 秒内',
      'B：' + lim[2] + ' 秒内',
      'C：超过 ' + lim[2] + ' 秒才走完',
    ],
    fail: '时辰到还没走完 → 失败 F，这一局没有收益',
  };
}

// 引导按段走。首段那盘走两轮：一轮只会让你认一次「最大的」，两轮才看得出
// 「一批接一批、每批只挑一个」这件事。段界那四盘只走一轮，盘面按本段的真实规格摆
// （COUNTS / ROUNDS 就是玩法层读的那张表），让玩家在 13 个数里找一次，而不是听一句「变多了」。
//
// 数字写死，不现抽：教学盘要求「同一段每次进来都是同一条路」。现抽一批会让呼吸的那一格
// 每局换位置，玩家学到的就不是「怎么比大小」，而是「上一局点的是第几格」。
// 每批里的数互不相同，最大的那个唯一——两个一样大时「最大的」就没有唯一答案了。
const TEACH_ROUNDS = [
  [[7, 12, 4, 9, 15, 3, 21, 6, 8], [26, 19, 8, 14, 16, 3, 11, 7, 5]],
  [[6, 24, 13, 9, 31, 5, 18, 27, 11, 7, 35]],
  [[8, 29, 17, 5, 41, 23, 12, 36, 9, 19, 44, 27, 14]],
  [[7, 33, 19, 5, 48, 26, 14, 39, 11, 22, 51, 30, 17, 44, 9]],
  [[9, 33, 19, 5, 48, 26, 14, 39, 11, 22, 51, 30, 17, 44, 7, 25]],
];

function createTeach(ctx) {
  const stage = Math.max(0, Math.min(4, (ctx && ctx.stage) | 0));
  const rounds = TEACH_ROUNDS[stage];
  const count = rounds[0].length;
  const cells = K.blank(COLS, count);
  let round = 0;
  const steps = rounds.map(function (vals, i) {
    const max = Math.max.apply(null, vals);
    const last = i === rounds.length - 1;
    return {
      at: [vals.indexOf(max)],
      text: i === 0
        ? '点这一批里最大的数 · 每批只有一个答案'
        : '这一批换过了 · 再点最大的那个',
      take: function () {
        round = Math.min(rounds.length - 1, i + 1);
        return {
          text: max + ' 最大 · 先比位数，位数相同再比大小'
            + (last ? '' : ' · 点对了就换下一批'),
        };
      },
    };
  });
  return K.run(ctx, {
    cols: COLS,
    cells: cells,
    status: stage === 0 ? '教学 · 只挑最大的一个' : '教学 · 这一批 ' + count + ' 个数',
    steps: steps,
    paint: function (vm) {
      const vals = rounds[round];
      for (let i = 0; i < cells.length; i += 1) {
        cells[i].cls = 'cell cell--num';
        cells[i].label = String(vals[i]);
        cells[i].tone = 2;
      }
      vm.biggest = { cols: COLS, values: vals.slice(), max: Math.max.apply(null, vals) };
    },
    doneText: stage === 0
      ? '每批只挑一个 · 一局 ' + ROUNDS[0] + ' 轮，错一个就判负'
      : '这一段一批 ' + count + ' 个、一局 ' + ROUNDS[stage] + ' 轮 · 比的是扫得快',
  });
}

const teach = { create: createTeach };

module.exports = {
  id: 'biggest',
  name: '数中取大',
  create: create,
  lines: lines,
  teach: teach,
  COUNTS: COUNTS,
  ROUNDS: ROUNDS,
  YINYANG_TIER: YINYANG_TIER,
  STACK_TIER: STACK_TIER,
  YINYANG_NAME: YINYANG_NAME,
  STACK_NAME: STACK_NAME,
};
