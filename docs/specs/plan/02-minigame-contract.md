# 技术计划（Plan）· 玩法模块契约（create / teach / finish）

> 一个玩法模块由一个 `create(ctx)` 返回控制器、可选的 `teach.create(ctx)` 教导脚本，加上一条 `ctx.finish(result)` 出口组成。结算只交「走通 / 失败」两态里的一个，模块自己不评档、不写分数线。

## 核心前提：把玩法关进一个小黑屋

我想让玩法模块尽量「无知」。它不知道存档、不知道进度、不知道自己属于哪门功法——页面只递给它三样东西：`ctx` 进去、`vm` 出来、`finish(result)` 收尾。它在这个小黑屋里只干一件事：把这一局算完，并说出这一局走通没有。

这样做的好处是玩法可以被单独拎出来测试，`tests/minigames.test.js` 直接驱动它，不用造存档、不用起页面。而且它没法作弊——结算只有 `passed` 一个布尔，模块说不出「打得不错但没走完」这种话，也就无法在玩家看不见的地方给自己加戏。

这份契约读起来像一串字段清单，但每一条边界都是被真机的坑逼出来的：`destroy` 漏了定时器会「结算卡上数字还在跳」，`vm.hint` 整行覆盖会丢掉代价句，`finish` 不设 done 标记会一局结算两次。我把它写全，就是想让下一个写玩法的人绕开这些坑。

## 1. 概述

页面与玩法之间只有三样东西过手：**`ctx`（进去）**、**`vm`（出来）**、**`finish(result)`（收尾）**。其余全是模块内部的事。

```text
          页面 / 引擎
              │
     ctx ─────┼────▶ ┌──────────────┐
   (参数/主题) │      │  玩法模块     │
              │      │  create(ctx) │
              │      │  teach?      │
   vm ◀───────┼──────│  （小黑屋）   │
  (盘面/HUD)  │      └───────┬──────┘
              │              │ finish(result)
              │              ▼
              │   { passed, score, summary, notes }
              ▼         ↓ 引擎算进度
          页面 setData        写存档
```
*（结构示意，非实测截图；方框代表模块边界，不代表界面。）*

## 2. 契约清单

```js
module.exports = {
  id: 'schulte',          // 必填：与 MODULES 的键一致
  name: '顺序点格',        // 必填：玩家看到的中文玩法名
  create: create,         // 必填：(ctx) => controller
  teach: { create },      // 可选：首局手把手
};
```

没有 `lines()`，也没有 `gradeOf()`。评级已于 2026-12 整体退役（`lines()` 早在 2026-11 就先撤了），玩法层不再产出任何档位——它只回一个 `ctx.finish({ passed, score, summary, notes })`。这正是「模块无所知」这条边界的延伸：它不仅不知道存档，也不知道「这一局值几分档」。

## 3. `ctx` 的九个字段

页面通过 `createGame(gameId, ctx)` 传进来：

| 字段 | 类型 | 内容 |
| --- | --- | --- |
| `params` | object | `practiceData.buildParams(method, diffKey)` 的结果（盘面规格、时长、罚时…） |
| `difficulty` | `'normal'` \| `'hard'` | **只有两段手感**。真差异全在 `params` 里 |
| `perks` | object | `{ easy, tier, offTwists }`；突破局是 `{ easy: realmIndex >= 2, tier }` |
| `tip` | string | 代价句（`practiceData.tipFor(method, diffKey)`） |
| `twist` | string | 本门玄机的文案名 |
| `theme` | object | 配色与文案：`accent / soft / ink / bg / frame / glyph / motif / banner / praise / miss` |
| `render` | `(vm) => void` | 把 vm 交回页面 `setData` |
| `finish` | `(result) => void` | 终局唯一出口 |
| `index` / 其他 | — | 页面额外塞的上下文 |

**`difficulty` 只有两段**是刻意的：

> 玩法模块只认 `normal` / `hard` 两段手感；真正的五段差异全部落在 `params` 上。

理由：`gear` 只有两值，玩法拿它分不出「困难」与「绝境」，很容易一段一个样。把五段差异做成**参数**（`minOpt` / `capFactor` / `penaltySec`…）比做成 `if (difficulty === 'hard')` 更可测。

## 4. `vm` 协议

`makeVm(cols, cellCount, status, hint)` 给一份完整骨架，模块只填字段。

| 分组 | 字段 |
| --- | --- |
| 盘面 | `cols` / `cells[]` / `stage` |
| 格子 | `cells[i] = { key, label, crest, emblem, cls, tone, arrow, end, endLive }` |
| 阶段专属 | `lane` / `orbit` / `scroll` / `charge` / `ring` / `trail` / `slash` / `pad` / `klotski` |
| HUD | `progress` / `progressText` / `combo` / `comboText` / `goal` / `banner` / `timeText` / `scoreText` / `hearts` / `meter` |
| 反馈 | `fx`（浮字）/ `fxSeq` / `cleared`（收走哪几格）/ `clearSeq` |
| 开关 | `extras.showUndo / showHint / showReset / showCharge / showGrid / showRing / showHearts / showMeter / showProgress / showReadout / showCombo / showSwipe / showPad / compact` |

`showReadout` 管盘面上方那条读数（剩余 + 得分 + 进度）。评级退役前这里有第二格「当前评级」，删掉之后只剩一格，`showGradeNow` 与 `showTimeReadout` 两个旧开关合并成它——**总分没有失败态的门不要再把读数条关掉**，那一条是玩家判断「还剩多少」的唯一来源。

### 4.1 `stage` 形态

| `stage` | 形态 | 使用者 |
| --- | --- | --- |
| `board` | 方格 | 大多数 |
| `ring` | 圆盘光环 | 心法·吐纳周天诀 |
| `klotski` | 滑盘 | 机关·移星换斗诀 |
| `charge` | 蓄力条 | 突破 |

`common.js` 里还留着 `lane`（竖向河道）/ `orbit`（灯环）/ `scroll`（横向卷轴）三个舞台的数据位，2026-11 删门之后已无玩法使用——渲染链保留，新门要用时直接填这三个字段。

页面按 `stage` 决定渲染哪一块，模块只负责填对应数据。

### 4.2 `costText` 与 `hint` 的坑

`makeVm` 明确记着一条：

> 代价句真源：准备页的 `method.tip` 由第 4 个参数送进来。玩法层若拿 `vm.hint` 显示动态状态，**必须把这一句拼回去，不许整行覆盖**（三连互换 / 阵灯推演都踩过这个坑）。三秀的 `costText` 现在说的是「换不出三连 · 扣 N 手当量分」（不扣手、只按手当量扣分），不再写「罚息」。

正确写法：

```js
vm.hint = costText + ' · 已走 ' + moves + ' 步';
```

错误写法：

```js
vm.hint = '已走 ' + moves + ' 步';   // 代价句没了
```

代价句是「这一门为什么难」，丢了玩家就只剩一个进度数字。

### 4.3 `flash` 与 `fxSeq`

```js
flash(vm, '推了一格', 'good');
```

`tone` 只认 `good` / `bad` / `gold`。**「点了没反应」一律走 `flash`，不许写 `vm.status`**——HUD 那一行取的是 `goal || status`，`goal` 一直有值，写 `status` 等于把话写进一个不显示的字段。

## 5. 控制器的六个方法

| 方法 | 何时调 |
| --- | --- |
| `start()` | 页面 `onLoad` / 重建后第一时间 |
| `tap(index)` | 点格 |
| `longpress(index)` | 长按 |
| `move(dir)` / `swipe(dir)` | 方向 |
| `hint()` / `reset()` / `undo()` / `active()` | 辅助手段，存在才调 |
| `destroy()` | 页面隐藏 / 重建 | **必须清定时器** |

### 5.1 `destroy` 是最容易漏的一个

`TimerBag` 就是为此存在：

```js
const bag = C.TimerBag();
bag.every(fn, 1000);      // setInterval
bag.after(fn, 520);       // setTimeout
bag.everyFlex(fn, msFn);  // 可变间隔循环
bag.clear();              // 全清
```

页面 `onHide` / 重建控制器时调 `destroy()`，模块里 `destroy() { bag.clear(); }`。

**漏了会怎样**：一局结束后旧定时器还在跑，往一个已经 `setData` 过的 vm 上写数据，表现为「结算卡上数字还在跳」或「返回上一页后还能听到计息音」。

## 6. `finish(result)` —— 唯一出口

```js
ctx.finish({
  passed: true,                        // 这一局走通没有；false = 作废
  score: 1240,                         // 只用于纪录与结算演出
  summary: '点完 25 格 · 用 21 秒',
  notes: ['正好走最优', '比最优多走三步就慢在这两处'],
});
```

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `passed` | ✓ | `true` 走通（推进一关）/ `false` 失败（这一局作废，倍率 0） |
| `score` | ✓ | 只用于破纪录与演出，不参与进度、不折档位 |
| `summary` | ✓ | 一句战绩 |
| `notes` | 建议 | 结算卡上的复盘，至少两条：差在哪、下一局先看什么 |

**`finish` 只能调一次**。模块内部用 `done` 标记守住：

```js
function finishOnce(failed, summary) {
  if (done) return;
  done = true;
  ...
  ctx.finish({ passed: !failed, score: score, summary: summary });
}
```

多个失败条件（预算耗尽 / 时辰到 / 盘满）都可能触发，没有 `done` 会出现「一局结算两次」。

### 6.1 有第三态的门只有一门

三连互换在「手数用尽而目标没做成」时交 `passed: true` + `goalMissed: true`：这一局确实打完了（不算作废），但那一关不算通。它是全站唯一一处「走通与推进不是同一件事」，别的门不许照抄——多一处就要多一条玩家要记得的例外。失败条件全表在 `data/practice.js` 的 `FAIL_TEXT`。

## 7. 结算口径：两个结论，一门一条失败条件

十五门的失败条件登记在 `data/practice.js` 的 `FAIL_TEXT`（`failTextOf(game)` 取用），说明页的 `scoring` 与设计文档 `05-grade.md` 都读这一份。填 `null` 的门有自然终点（打满刀路 / 探完本段拍数 / 手数用尽），没有「失败」这个结论。

模块要做的只有一件事：**在真的走到那一步时交 `passed: false`**，并在 `summary` 里说清是哪种失败（「步数用尽，主块未脱身」）。三处消费：

1. **说明页**（`topic=practice`）的「怎么算走通」一节；
2. **局内 HUD** 的第 N 步代价、余量、剩余息；
3. **结算卡**（`passed` + `summary` + `notes`）。

三处必须说同一件事，否则会出现「说明页写时辰到算失败、局内却按余量判走通」这种分叉。

## 8. `teach.create(ctx)` —— 每段第 1 关的引导

可选。`hasTeach(gameId)` 为 true 时，**每段的第 1 关**（第 1 / 11 / 51 / 201 / 501 关）会先走一段教导脚本，一门共五盘：

- 教学不盖整屏、不遮盘面，只用一张窄条说清「这一手做什么」；
- **教学盘不结算、不扣气**，可以照走；跳过算看过本段（`engine.markTaught(state, id, stage)`），存档在 `skills[id].teachSeen[5]`；
- 15 门参悟**全部有**。**首段讲整门机制**（2 步，走完能说清这门在玩什么）；**段界只讲这一段变了什么**（1–3 步，记序复现按音数走最多 5 步），而且**按本段的真参数摆盘**——同尺寸、同禁制数、同起点等级、同判定带，变化是看见的，不是读到的。
- 教学态页面把 `tap / longpress / move / swipe` 都转给教学控制器，否则落石垒基、同源归一、移星换斗、移石归阵、顺光扫斩这五门在教学里收不到输入。

**教学用的 `ctx` 是另一个 ctx**，与 `create(ctx)` 那份不是同一套：

| 字段 | 内容 |
| --- | --- |
| `theme` | 同上（配色与文案） |
| `stage` | 本段下标 0–4，由页面按本关关号算（`practice.teachStage()`），玩法只读它 |
| `params` | `practiceData.buildParamsAt(method, level)` 的本关实参——段界那盘照它摆 |
| `render` | 把 vm 交回页面 |
| `done` | 教学结束（走完或被跳过），页面据此交棒进正式局 |

`tests/minigames.test.js` 会驱动每一个 `teach` 脚本走一遍 5 段：错点不推进、按步走到底、停一拍只交棒一次。驱动靠的是 `teach-kit` 挂在 vm 上的 `teachPlan`（每步「正确那一手」），不去猜盘面。

## 9. 玩法层不许自造档位

```js
typeof mod.lines === 'undefined' && typeof mod.gradeOf === 'undefined'
```

这条看着平淡，实际是防止「说明页一套、局内一套」的最有效手段。**反例（历史）**：`gradeLines()` 曾经把各门的分数线汇总给说明页、HUD、结算三处，改一次标定要改三处，而玩家读到的仍然是一个字母；2026-11 这套东西整体退役，`tests/minigames.test.js` 用一条静态断言守着「十五门都不许再导出评级线或档位」。

## 10. 新增一门玩法的最小改动集

| 序号 | 修改位置 | 具体操作 |
| --- | --- | --- |
| 1 | `minigames/xxx.js` | 写 `create` + 可选 `teach`，结算交 `passed` |
| 2 | `minigames/index.js` | `MODULES` 加一行 |
| 3 | `data/practice.js` | `PRACTICE_METHODS` 加一门（`game` / `base` / `params` / `tip`）、`GAME_LABELS` 加名字、`FAMILIES` 加形态、`FAIL_TEXT` 加这一门的失败条件 |
| 4 | `data/skills.js` | 功法（名、类别、品阶、`bonus`、`effect`、`source`） |
| 5 | `data/visual.js` | `FAMILY_OF` 加一行（漏了会静默落到 sword 兜底，场景辉光与盘面各说各话） |
| 6 | `data/guides.js` | `goal` / `steps` / `terms` / `scoring`（写清怎么算走通、什么算失败）/ `tip` |
| 7 | `data/practice.js` | 若这一门有阶段新法，加 `STAGE_RULES` |
| 8 | 测试 | `tests/minigames.test.js`（整局驱动）、`tests/rank.test.js`（五段区分度） |
| 9 | 文档 | `docs/specs/spec/玩法设计/` 一篇 + README 矩阵 + 根 README 统计 |

漏第 5 步是最隐蔽的一种：不报错，只是颜色不对。

## 11. 被否决的方案

这些否决都指向同一个方向：让玩法保持无知。它一旦自己写存档、自己评档、自己分五段，就会出现「两处算同一个数」——而这正是这套契约存在的全部理由。

| 方案 | 否决理由 |
| --- | --- |
| 玩法模块自己写存档 | 会绕过进度、称号、日志 |
| 玩法模块自己算档位 | 说明页与结算必然分叉，玩家读到两套结论 |
| 用 `difficulty` 直接分五段 | 只有 normal / hard 两值，硬分会一段一个样 |
| 一个模块管两门功法 | 「一门功法一套互不复用的玩法内核」是硬约束 |
| `finish` 可多次调用 | 多个失败条件都会触发，必然重复结算 |
| 不写 `notes` | 玩家不知道「差在哪、怎么改」 |
| 把分数线写进模块 | 改标定要改 20 处，而且难度设计被分数线绑住（评级退役的直接原因） |

## 12. 代码指路

- `minigames/common.js` 的契约注释头在文件前 18 行，是这份文档的第一手来源。
- `minigames/index.js` 定义 `MODULES`、`createGame`、`hasTeach` 与 `PRACTICE_GAMES`。
- `data/practice.js` 定义 `buildParams`、`tipFor`、`STAGE_RULES`、`FAIL_TEXT` 与各段位表。
- `pages/practice/practice.js` 处的 `buildGame()` 负责组装 `ctx`。
- `utils/game/settle.js` 的 `applyPractice` 只看 `passed`：倍率 1 / 0，`advanced` 是进境的唯一判定。
- `tests/minigames.test.js` 负责逐门驱动玩法模块，并把 `teach` 走一遍。
- `tests/rank.test.js` 负责逐门复算五段台阶与「一局只推一关」。
- `docs/specs/spec/00-契约/checklist-puzzle.md` 提供新增玩法前的十二维自检。

## 待验

- `charge.js`（突破蓄力）不进参悟、不结算，是契约的唯一例外，靠 `PRACTICE_GAMES` 排除它；没有断言守着「例外只有 charge 一个」。
- `ctx` 的九个字段是注释约定的，没有 schema。新增字段（如 `index`）散在页面里，玩法侧只能靠读代码知道。
- `setAspect` 只有划刀用，但它在契约里是所有模块的 noop 之一——**新增需要宽高比的玩法时要记得它只在 measureBoard 后被调一次**。
- 二态之后 `notes` 的分量变重了：玩家只剩这一处能知道「下一局先看什么」。目前各门的 `notes` 质量参差，真机上要逐门看一遍它是不是真的说清了差在哪。
