# 技术计划（Plan）· 宗门成长闭环实现计划

> 状态：定稿执行（2026-12-24，数值决策与进入阶段 1 均已批准；阶段 1 已交付）。上游真源是 `spec/系统设计/21-sect.md`（what）与 `spec/数值平衡/06-growth-and-economy.md`（账），本层只回答 how：按什么顺序改、改哪些文件、拿什么断言验收、失败怎么退。
> 读者：按阶段领取任务的开发 Agent。每个阶段独立提交、独立验收、可单独回滚，阶段之间不并行推进。
> 二稿补入的内容：§3.1 洞天两个口径、四级门槛三组成长路径模拟与「保留 450」的建议；§3.2 开山礼完整发放链路核对；§3.4 四项工程审查（道统数据源、解锁入口全覆盖、`sectSeen` 边界、主页晋升提示优先级）；以及与之配套的断言（S9–S11、C7–C8、U9–U10、F4–F6）与第 8 节审计规则的措辞修正。

## 1. 执行规则

1. 一次只做一个阶段。开工前先读第 2 节的清单与对应阶段的全部条目，阶段之外发现的问题只记录、不顺手改。
2. 数值、门槛与名单只有一份真源：`data/sect.js` 与 `utils/game/sect.js`。页面、列表、结算一律调用它们，不复制数字，不另写白名单。
3. 标注「禁止修改」的文件一个字符都不动；确实需要动，停下来写清原因等确认，不自行放宽。
4. 每个阶段交工前必须跑通 `npm run test`、`npm run lint`、`npm run audit:fidelity`；阶段 3 与阶段 6 额外跑 `npm run sim` 并与基线比对（见第 7 节）。
5. 规格与本计划冲突时，行为承诺以规格为准，文件与接口以本计划为准；两者相互矛盾时停下上报，不自行裁定。
6. 三项数值决定已于 2026-12-24 定稿：洞天首过记 40 分、五级门槛 900、判定池 2502、展示总量 2542；四级门槛保留 450，不降到 400；开山礼降到 30 枚并沿用原礼包 id，实际发放与收支以代码为准，改法留到阶段 6 执行。**阶段 1 的批准边界仅限道统数据定义、道统计算与对应测试，不修改开山礼、宗门页面、等级解锁、战斗、购买、主页推荐，也不提前改动灵石与灵力机制。**

## 2. 开工前读取清单

### 2.1 规格

| 文件 | 读什么 | 用途 |
| --- | --- | --- |
| `spec/系统设计/21-sect.md` | 全文，含 §3 分值、§4 门槛、§5 解锁总表、§8 兼容 | 所有行为与名单的真源 |
| `spec/数值平衡/06-growth-and-economy.md` | 全文，含 §5 上限、§6 待拍板、§7 断言清单 | 守恒关系与验收口径 |
| `spec/系统设计/01-currency.md` | §开山礼、§待验 | 开工前调研（下称阶段 0）的证据底稿，本轮已核完 |
| `spec/系统设计/16-secret.md` | 秘境数值与判定口径 | 洞天复用判定 |
| `spec/数值平衡/02-numbers-reference.md` | 既有一览数与段界门槛 | 复算夹具 |
| `spec/00-契约/02-成长.md`、`03-经济.md`、`04-存档.md`、`05-界面.md` | 对应承诺 | 防止新系统越界 |
| `constitution/02-十三条设计原则.md`、`08-待拍板清单.md` | 原则与 D4 | 边界判断 |
| `plan/01-architecture.md`、`08-navigation.md` | 分层、页面注册与跳转约定 | 新增模块落点 |
| `tasks/03-校验链.md` | 提交前跑什么、锚点怎么挂 | 测试接入方式 |

### 2.2 代码（读到能说出每个函数被谁调用）

| 文件 | 关注点 |
| --- | --- |
| `data/economy.js` | `GIFTS`、奖励衰减、破境价目；阶段 1–5 只读 |
| `data/world.js` | 四境界与气海基数、`TIERS` 段界；只读 |
| `data/skills.js` | 13 门功法、`source.kind`（start / shop / battle）、品阶 |
| `data/opponents.js` | 七位对手、三处秘境、`ALL_CHALLENGES`、`getChallenge` |
| `data/practice.js` | 品阶 `needRealm`：炼气只能练 10 门黄阶，筑基加澄心，金丹加地阶 |
| `data/navigation.js` | 六格 `TILES` 与各页标题 |
| `data/titles.js` | 称号结构与 `metric` 机制 |
| `data/copy.js` | `UI.sect`、`UI.goal`、`UI.gift` |
| `utils/game/index.js` | 门面导出，新函数在此登记 |
| `utils/game/view.js` | `getOverview`、`getChallengeList`、`getSkillList`、`unlockInfo` |
| `utils/game/profs.js` | `computeMetrics` 与 `checkTitles` |
| `utils/game/realm.js` | `buySkill` 及品阶门槛 |
| `utils/game/battle.js` | `battle()`：对手与秘境共用的唯一结算入口 |
| `utils/game/settle.js` | `applyPractice`、`applyDuel` 等（阶段 1–6 不改） |
| `utils/game/state.js` | `createNewState`、`normalizeState`、`grantGifts` |
| `utils/store.js` | `settle`、`consumeGiftReport` |
| `pages/index/*` | 宗门页结构、`SPOT_OF` 热区、`tiles` 装配 |
| `pages/profile/profile.js` | 修行动态的判定链与开山礼弹层 |
| `pages/guide/guide.js`、`data/help.js` | 写死了「三处秘境」「共 14 个」等数量词的说明文案 |
| `utils/page-kit.js` | 页面公共骨架，`sectGuard` 落在这里 |
| `pages/battle`、`pages/secret`、`pages/library`、`pages/board`、`pages/titles`、`pages/skills`、`pages/pick`、`pages/plan`、`pages/focus` | 各入口列表与跳转 |
| `tests/run.js`、`tests/game.test.js`、`tests/store.test.js`、`tests/layout.test.js` | 写法、既有断言、静态断言风格 |
| `scripts/fidelity-check.js` | 新增测试名会进锚点表，先弄清它的对应规则 |

## 3. 待决问题与工程审查的结论

### 3.1 洞天 40 分、两个口径与四级门槛

洞天首次走通记 40 分已批准；五级门槛 900、判定池 2502 均不变；展示总量按 2542 记。从此以后这两个数必须分开写，不再合并成一个「上限」：

| 口径 | 定义 | 数值 | 用途 |
| --- | --- | --- | --- |
| 判定池 | 升到五级之前实际可获得的道统上限（不含洞天） | 2502 | 门槛占比（900 / 2502 = 35.97%）、「每一级门槛都低于判定池」类校验、`SECT_LEVELS` 的边界核对 |
| 展示总量 | 所有里程碑走满（含洞天首过 40）的最终累计 | 2542 | `daoScore` 的取值上限断言、文案里的满值、`S2` 断言 |

判定池取 2502 的理由是可达性，而不是函数里做减法：洞天本身挂在五级上，`canEnter` 让 `secret:m4` 只在五级可达，`defeated` 里出现 `m4` 时这份档已经在五级了，所以那 40 分只会落在「已经升到五级之后」。因此 `daoScore(state)` 只保留一个函数、返回含洞天的总分（上限 2542），`sectLevel(state)` 直接拿它比门槛，不另设「扣掉洞天」的第二套算法。伪造档（`defeated` 里塞 `m4`、其余全空）最多白得 40 分，离 900 还差 860，同样不构成捷径；验证「洞天不抬人过门槛」靠可达性与伪造档断言（C7）。

复核全部典型路径时发现原规格 §4 有两行不成立，原因是它们借用了后一级才开放的内容：三级那行把三处秘境全通算进去，而废弃丹房与云海断崖是三级内容；四级那行用了第 6 位对手与第 13 门功法，而魔修血手、峰主玄真与太虚照见诀都是四级内容。改为「只用该级之前已开放的内容」重算如下。

| 等级 | 道统门槛 | 个人条件 | 修正后典型到达状态 | 道统 | 余量 | 该级之前内容池上限 |
| --- | --- | --- | --- | --- | --- | --- |
| 二 立宗传道 | 30 | 筑基 | 6 门入门 12 + 后山灵泉 4 + 前 2 对手 9 + 筑基 20 | 45 | +15 | 1732 |
| 三 名门大宗 | 150 | 金丹 | 11 门小成 88 + 后山灵泉 4 + 前 4 对手 31 + 金丹 60 | 183 | +33 | 1954 |
| 四 一方仙宗 | 450 | 金丹 | 12 门大成 312 + 三处秘境 34 + 前 5 对手 49 + 金丹 60 | 455 | +5 | 2195 |
| 五 洞天仙府 | 900 | 元婴 + 三门圆满 | 10 门圆满 710 + 3 门大成 78 + 三处秘境 34 + 七位对手 115 + 元婴 130 | 1067 | +167 | 2502 |

内容池上限按「可练功法数 × 171 + 可得对手 + 可得秘境 + 境界」逐级累加，其中可练功法数受体样品阶门槛约束：炼气 10 门（澄心默诵诀需筑基、地阶那门需金丹），筑基 11 门，金丹 12 门，元婴加上太虚照见诀共 13 门。正是这个约束让四级只能从 12 门里取分。总额复核：十三门全满 2223、境界 130、三处秘境 34、七位对手 115，合计 2502；再加洞天 40 为 2542。

#### 3.1.1 四级门槛 450：三组成长路径模拟

围绕四级门槛是否降到 400，本轮补了三组成长路径模拟（2026-12-24）。结论是：**455 型典型状态可达，三组路径到达四级时的道统分别为 480 / 462 / 480，余量 +30 / +12 / +30；四级前不存在「很长一段时间没有任何新目标」，但确实存在一段最长约 327 局（按 30 局/日约 11 天）没有道统里程碑的区段，而这段空档与门槛数值无关。最终批准保留 450，不降到 400。**

模拟设定（三组共用）：

1. 调用 `utils/game` 的真实函数（`applyPractice`、`battle` / `breakthrough`、`buySkill`、`claimDaily`、`exchangeQi`、`practiceCostOf`、`qiCap`）与真实战力、耗气公式；随机数固定种子，不领开山礼，不触发机缘残卷。
2. 每天 3 次上线，每次闭关回 240 灵力（受气海封顶）；每日固定局数：正常 30 局、偏慢 15 局、高效 60 局。
3. 选门策略：正常与高效按「就近收尾」（在可练的功法里挑离下一段界最近的一门）；偏慢固定主修三门前三门，推到 500 后才轮换。
4. 灵石先满足破境与澄心（70），不足时反复战胜已过对手凑足（每日最多 6 胜，按同一衰减），余额才换灵力；对手与秘境只在解锁后打首胜、首过，不重复刷首胜；估算胜率门槛正常与偏慢 0.55、高效 0.50。
5. 探测脚本保留在 `.workbuddy/tmp/growth-paths.js`（不入库，可复算）。

表 A 阶段到达（局数 / 第几天 / 道统 / 战力 / 境界）

| 路径 | 二级 | 三级 | 四级 | 五级 |
| --- | --- | --- | --- | --- |
| 正常（30 局/日） | 70 局 / 第 3 天 / 39 / P80 / 筑基 | 1210 / 第 41 天 / 242 / P183 / 金丹 | 2857 / 第 96 天 / 480 / P258 / 金丹 | 5170 / 第 173 天 / 911 / P334 / 元婴 |
| 偏慢（15 局/日） | 320 / 第 22 天 / 69 / P83 / 筑基 | 1870 / 第 125 天 / 335 / P183 / 金丹 | 2721 / 第 182 天 / 462 / P240 / 金丹 | 5155 / 第 344 天 / 911 / P334 / 元婴 |
| 高效（60 局/日） | 80 / 第 2 天 / 41 / P84 / 筑基 | 1199 / 第 20 天 / 242 / P183 / 金丹 | 2828 / 第 48 天 / 480 / P258 / 金丹 | 5147 / 第 88 天 / 911 / P334 / 元婴 |

表 B 四级到达时的构成与四级前的空档

| 路径 | 四级道统构成 | 四级时已练的功法 | 三级到四级最长无里程碑 | 道统首次到 400 / 到 450 |
| --- | --- | --- | --- | --- |
| 正常 | 功法 357 + 境界 60 + 秘境 14 + 对手 49 = 480 | 1 门 500 + 11 门 200 | 327 局（2530→2857，星罗烛天诀 200→500），约 11 天 | 2527 局 / 第 85 天 ↔ 2857 局 / 第 96 天 |
| 偏慢 | 功法 357 + 境界 60 + 秘境 14 + 对手 31 = 462 | 3 门 500 + 4 门 200 + 5 门 50 | 164 局（2557→2721，九宫补缺诀 200→500），约 11 天 | 2237 局 / 第 150 天 ↔ 2721 局 / 第 182 天 |
| 高效 | 功法 357 + 境界 60 + 秘境 14 + 对手 49 = 480 | 1 门 500 + 11 门 200 | 323 局（2505→2828），约 5 天 | 2354 局 / 第 40 天 ↔ 2828 局 / 第 48 天 |

四条判断：

1. **455 型典型状态可达，而且不是唯一凑法。** 典型行的 455 由「12 门大成 312 + 三处秘境 34 + 前 5 对手 49 + 金丹 60」构成，构造上完全成立；三组模拟各自给出了另一条到达路线，与典型行的差异可以逐项换算：正常与高效比典型行多把一门推到 500（+45）、少走云海断崖（−20），净 +25 得 480；偏慢同样多 45 分功法、少 20 分秘境、少 18 分对手，得 462。也就是说，玩家不需要精确凑出 455 才过门槛，把哪一门多推几段都算。
2. **余量最小的是典型行而非模拟路径。** 典型行余量只有 +5，那是「刚好 12 门到 200」的低配构造；只要四级前有任何一门越过 500，余量立刻多 45。三组模拟的余量 +12 到 +30 说明 450 不是贴线门槛，但典型行这份夹具确实贴线，后续改分值或段界时它会第一个报红——这正是它作为夹具的价值，不是把门槛降到 400 的理由。
3. **四级前没有长期停滞，最长空档来自段界跨度。** 三级到四级的整段里，段位跨越共 10 到 11 次、首胜首过另有数次；最长的无里程碑区段是「一门功法从 200 推到 500」这 300 关，对应 164 到 327 局、约 5 到 11 天。注意这只指道统与等级层面没有新事件，功法的关卡进度条每一局都在前进，并不是无事可做。
4. **降 400 不能消除空档，只是把四级挪到空档之前。** 按模拟轨迹，道统到 400 的时点（2527 / 2237 / 2354 局）落在三级末、最长空档之前或之中，四级会提前 330 / 484 / 474 局（约 11 / 32 / 8 天）到来，但随后那段 300 关的空档长度不变。因此「四级前无新目标」的真正杠杆是段界与里程碑本身（首版冻结，不在计划范围），不是宗门门槛；反过来，降到 400 会把四级到五级的间距由 450 拉大到 500，梯度的均匀性反而变差。

因此按批准决定保留 450，四级的余量问题在夹具里留注记。日后若另行决定调整门槛，改动面是：`data/sect.js` 的 `SECT_LEVELS` 一行、本表与 C1 夹具两处数值、`spec/21-sect.md` §4 的对应行；其余断言与文件不动。

两个口径的总额关系再写一次，避免与门槛混淆：十三门全满 2223 + 境界 130 + 三处秘境 34 + 七位对手 115 = 2502（判定池上限），再加洞天 40 为 2542（展示总量上限）。

### 3.2 开山礼：发放链路核对与降额到 30 枚

开山礼已批准由 1000 枚降到 30 枚，阶段 6 执行，且沿用原礼包 id 只改金额。发放机制本身已经查清，先给结论：**「开局 15 加 30 得 45」在代码路径上成立，但要说准三件事——45 是发放后的余额而不是礼包金额，礼包金额是 30，15 来自 `START_STONE` 而不是礼包；45 成立的前提是这次结算之前没有别的灵石收支；新档在 `reset()` 后会重新领一次，这是「新档」而不是「旧档重发」。** 降额后不承诺任何固定的购买顺序，实际收支以代码为准。

现状取证（只读）：

| 项 | 现状 |
| --- | --- |
| 来源 | commit `1abd6b0`（2026-11-19）新增「开山礼——全服一次性发放 1000 灵石」，提交说明只描述机制，未写业务目的 |
| 规格定性 | `01-currency.md` 记它是全服一次性发放，并在待验里写明会让新玩家头几个小时没有取舍；`06` 文档定性为测试期为方便验证发放的赠礼 |
| 现状账 | 一次性收入 466（对手 332 + 秘境 54 + 首胜首过 80）对一次性去处 490（藏经阁 70 + 三次布阵 420），缺口 −24 |
| 发放后 | 1000 + 466 − 490 余 976 枚，按 1 比 100 可兑 97,600 灵力，而炼气气海一次只装 174，兑换本身被气海卡住 |
| 被抹掉的东西 | 藏经阁换功法、切磋攒灵石、当日 0.85 衰减、灵石兑灵力四条线在首日同时失去意义 |
| 代码耦合 | `tests/game.test.js` 32–58 行一处与 `tests/store.test.js` 239–289 行三处依赖 `GIFTS[0]`（其中 `store.test.js:249` 已经断言 `START_STONE + gift.stone`）；`normalizeState` 按在架礼包 id 清账；`grantGifts` 挂在 `store.settle()`；主页有一张开山礼弹层；弹层文案 `copy.UI.gift` 不写金额，金额取凭据里的 `stone` |

#### 3.2.1 实际发放顺序与余额

按调用顺序逐段对照源码，礼包不经过任何页面逻辑，页面只负责显示到账凭据：

| 顺序 | 位置 | 发生什么 | 灵石余额（按降额 30 计） |
| --- | --- | --- | --- |
| ① 建档 | `utils/game/state.js` 的 `createNewState()` | `resources.stone = economyData.START_STONE = 15`，`gifts = {}` | 15 |
| ② 首次结算 | `app.js` 的 `store.settle()` → `utils/store.js:186-198` → `grantGifts(s)` | 遍历 `GIFTS`，`gifts[id]` 为空 → 加 `stone`、写时间戳、写一条「开山礼：灵石 +N」日志，返回 `{ items, stone }` | 45 |
| ③ 落盘 | `settle()` 随后 `saveLocal()`、`scheduleCloudSave()` | 记账随存档一起保存，云端也拿到 `gifts[id]` | 45 |
| ④ 凭据 | `settle()` 把返回值存进模块级 `giftReport`；`profile.js` 的 `maybeShowGift()` 调 `store.consumeGiftReport()`，取后置空 | 只在产生凭据的这一次进程里弹一次卡；若同时有闭关收获弹层，`closeOffline()` 关掉后再补弹 | 不变 |
| ⑤ 再次结算 | `app.js` 共有 6 处 `store.settle()`（冷启动、`onShow`、冲突处理等），都会进 `grantGifts` | 命中 `gifts[id]` 已存在 → 返回 `null`，不发不记不弹 | 不变 |
| ⑥ 重启读档 | `normalizeState` 的 gifts 段（`state.js:280-285`）只保留当前在架 id 的记账 | 记账留住，重启不重发 | 不变 |
| ⑦ 主动重置 | `store.reset()`（`profile.js` 的 `onReset` 确认后）→ `createNewState()`，并清掉 `giftReport`、`offlineReport` | 新档重新回到 ①，下一次 `settle()` 再发一次 | 新档 15 → 45 |
| ⑧ 导入存档 | `store.replace()` → `normalizeState()` → `saveLocal`、`flushCloud` | 按导入档自己的 `gifts` 判定：记过就不发，没记过就在下一次 `settle()` 补发 | 未记过时 +30 |
| ⑨ 换设备/登录 | 云端档覆盖本地（`hydrate`） | 云端档的 `gifts` 决定发不发；游客期间的本地进度在登录时整体作废，不是重复发放 | 以云端档为准 |

由此得到三条要说准的口径：

1. **45 的构成**：`START_STONE`（15）来自建档，礼包（30）来自首次结算，两者相加才是 45；礼包弹层上写的是 30，不是 45。若玩家在首次 `settle()` 之前没有任何灵石收支（建档到结算之间没有可操作窗口），余额恰为 45；若先赢切磋、先领三课（+20），余额会高于 45。`tests/store.test.js:249` 的断言 `START_STONE + gift.stone` 就是这条内容的固化。
2. **45 之后的余额变化**：澄心默诵诀 70、筑基布阵 60，45 买不起任何一笔；赢下赵砚首胜（12 + 首胜 8 = 20）到 65，若据此付筑基布阵 60 则余额是 5，再走通后山灵泉（8 + 首过 8 = 16）余额是 21，仍然买不起澄心。此前「到 81 才够澄心」只做了账面相加、漏扣布阵 60，属于计算错误，现予纠正。这里只核对收支链路，不宣称玩家会按某条固定顺序购买功法或布阵，实际购买顺序与灵石收支以代码结算为准。
3. **清账的唯一凭据是 `gifts[id]`，不是 `giftReport`**：`giftReport` 只在内存里，进程被杀只影响弹不弹卡，不影响记账与余额；记账在 `settle()` 里随 `saveLocal()` 落盘，云端也能拿到。反过来说，**降额必须沿用原 id `stone1000-2026-11` 而不换 id、不删条目**：换 id 等于让所有旧档（包括测试机上的开发档）再领一次；删条目会让 `normalizeState` 把旧档的 `gifts` 清空，以后若再加礼包就会重发。旧开发档里已领的 1000 不追回。

候选方案与代价如下。方案甲是清空清单，`applyGifts` 机制保留，账回到 −24；代价是新手礼消失，且四处测试要改。方案乙是把额度降到 30 枚：开局 15 加 30 得 45，买不起 70 的澄心默诵诀，筑基布阵 60 也要先赢一场（见上），礼还在、叙事不塌，四条线也都还活着。方案丙换成非货币新手礼，例如一次性灵气或引导奖励，但灵力受气海封顶，能给的量很有限，收益不如乙。方案丁改成仅测试构建保留，项目目前没有多环境构建机制，为此引入一套开关不划算。

已定方案乙，阶段 6 只改 `data/economy.js` 的 `GIFTS[0].stone` 一处；`tests/game.test.js` 一处与 `tests/store.test.js` 三处按阶段 6 改为合成礼包夹具（脱离真实清单，避免以后调额度连带改测试），另加一条「发布清单的单个礼包额度不超过 40」的断言防回涨。

### 3.3 单一权威规则

依赖方向只有一条，从数据到函数再到消费点，不出现回路：

```
data/sect.js            唯一数字与名单：DAO、SECT_LEVELS、CONTENT_UNLOCK
  ↓
utils/game/sect.js      唯一判定：daoItems / daoScore / sectLevel / sectView / canEnter / lockedReason
  ↓
消费点                  页面只读 sectView 与 canEnter；结算入口只调 canEnter
```

三条硬规则约束全工程：等级数字只许出现在 `data/sect.js`，其它文件出现等级比较即为违规（页面要判断「到了没有」一律调 `canEnter`，不写 `level >= 4`）；内容与等级的对应只许出现在 `CONTENT_UNLOCK`，页面里不得出现对手、秘境、功法的 id 白名单；入口控制分三层但只有一套规则，即列表过滤使它不出现、引擎结算入口拦截防止旧列表与导入档绕过、页面 `onLoad` 守卫防止深链进入，三层调用同一个 `canEnter`。`canEnter` 的调用点因此也只有一张白名单：`battle()`、`buySkill()`、`getChallengeList()`、`getSkillList()`（只用于 `canBuy`）、`pages/index` 的瓦片锁定、`pages/skills` 的自创功法区块、`page-kit` 的 `sectGuard`；除此之外的任何文件调用它都算新增判定点，审计会报红。

### 3.4 四项工程审查

以下四项是计划进入阶段 1 之前必须写死的约束，结论均来自对现有代码的只读核对。

#### 3.4.1 道统的数据源与不变量

`daoItems(state)` / `daoScore(state)` 只读三个字段，不写任何字段：

| 字段 | 读法 | 归一化口径 | 容错 |
| --- | --- | --- | --- |
| `state.skills[id].cleared` | 只遍历 `data/skills.js` 的 13 个 id | `normalizeState` 已经过 `practiceData.clearedOf` 夹到 0–1000 | 缺 `skills` 当空表，缺某门当 0，未知 id 忽略 |
| `state.realmIndex` | 整数 | 夹到 0 至当前世界最高境界位（仙道为 3） | 非数字、负数按 0；超界按上限；小数向下取整 |
| `state.defeated` | 字符串数组，按 `DAO.opponent` / `DAO.secret` 的键认同 | 只保留字符串项 | 非字符串项忽略；重复 id 只记一次；未知 id 忽略；缺字段当空数组 |

全库只有三个写入点会改动这三个字段（逐行核对）：`utils/game/settle.js:139` 的 `applyPractice`（走通时 `cleared + 1`）、`utils/game/realm.js:94` 的破境（`realmIndex + 1`）、`utils/game/battle.js:211` 的 `battle`（首胜/首过时 `defeated.push`）。`utils/game/profs.js:129` 出现的 `cleared` 只是 `skillPowerGain` 构造的只读副本；`battleMirror`、`battleRival`、`checkTitles`、`buySkill` 都不写这三个字段。三个写入点都只做单向递增，没有任何流程会把它们改小（主动重置与 `store.replace` 导入是整档替换，不走这些函数）。

「首次」由阈值表达，不靠计数器：每一项都是 `cleared >= 10 / 50 / 200 / 500 / 1000`、`realmIndex >= 1 / 2 / 3`、`defeated` 含某 id 的布尔判断，分值只在判断成立时计入。阈值只增不减、`defeated` 只增不减，所以同一里程碑恒记一次，道统是状态的单调函数；「重复行为增量为零」由函数结构本身保证，不需要任何去重记录。

不减少的边界写清楚：对数据完整的存档，`normalizeState` 与 `migrateState` 只做夹取、丢弃未知项和一次性折算（v8 之前按 `旧关数 × 5` 折算 `cleared`，与旧进度单调对应），不会让道统变小；只有两类情况会让读数下降，且都不属于「修复导致」：一是存档里某门功法的记录或某条 `defeated` 物理丢失，无从恢复，只能按 0 计；二是玩家主动 `store.reset()`，那是新档重来，道统回到 0 是新档的自然值。因此表里「归一化后道统不减少」的口径限定为「归一化幂等、对合法档结果逐分不变、对脏值按夹取后的值计分（S9–S11）」。

#### 3.4.2 内容解锁的入口与判定点

先列全入口，再确认每一处都有同一套判定：

| 内容 | 页面入口 | 展示层（不出现） | 引擎入口（强制） | 解锁键与最低等级 |
| --- | --- | --- | --- | --- |
| 演武台对手 | `pages/battle` | `getChallengeList` 按 `canEnter` 过滤 | `battle(state, id)` | `npc:<id>`（一级三位、二级两位、四级两位）、`page:battle`（1） |
| 秘境 | `pages/secret` | 同上 | `battle(state, id)` | `secret:m1`（1）、`m2` `m3`（3）、`m4`（5）、`page:secret`（1） |
| 藏经阁兑换 | `pages/library` | `getSkillList` 的 `canBuy` 加 `canEnter('shop:'+id)`；条目仍作文鉴展示，未达等级时按钮位置显示缺项 | `buySkill(state, skillId)` | `shop:<skillId>`（当前仅 `shop:jingxin`，1）、`page:library`（1） |
| 称号 | `pages/titles` | `checkTitles` 按 `computeMetrics` 的 `sectLevel` 指标自动授予，没有领取按钮 | 无独立入口 | `page:titles`（1）；`t15`–`t18` 的 `target` 为 2–5 |
| 宗门页六处地点 | `pages/index` | `tiles` 每项带 `locked = !canEnter('page:'+key)`，点锁定格只弹缺项卡不跳转 | 同左 | `page:board`（2），其余五格为 1 |
| 自创功法 | `pages/skills` 的四处入口（`onNewPlan`、`onOpenFocus`、`pick`、`focusLog`，见 `skills.js:265-275`）、`pages/pick`、`pages/plan`、`pages/focus`、`pages/focus-log` | 四级以前整块不渲染、四个入口不绑定点击 | 四个页面的 `onLoad` 守卫 | `feature:selfmade`（4） |
| 战力仙榜与实录切磋 | `pages/board` | — | `battleRival` 不写 `defeated` / `cleared` / `realmIndex`，不产道统；只受页面等级约束 | `page:board`（2） |

几条必须落到实现里的规则：

1. **`buySkill()` 自己检查。** 在 `getSkill` 与存在性检查之后、任何扣费之前插入 `const gate = canEnter(state, shopKey(skillId)); if (!gate) return { ok: false, gate: true, detail: lockedReason(state, shopKey(skillId)) };`；被拒时 `resources.stone`、`skills[id].unlocked`、日志与称号全部不变，不写任何字段。
2. **`battle()` 自己检查。** 在 `getChallenge` 之后、`rollWithMoves` 之前插入同样拦截；被拒时不扣灵力、不记胜场、不写 `daily.battleWins`、不写 `defeated`、不发灵石、不评称号，也不推进当日衰减计数。
3. **图鉴不设门槛。** 藏经阁列表本来就是「全部未习得功法」的图鉴（`library.js:72` 的既有约定），不能按等级过滤条目，否则切磋掉落与秘境相关的门会被整批藏掉；等级只卡「能不能换」。`unlockInfo` 与详情页照旧。
4. **页面守卫统一走 `sectGuard`。** `utils/page-kit.js` 新增 `sectGuard(page, key)`：读 `store.get()` 与 `game.canEnter`；不通过时用 `lockedReason` 的文案弹缺项提示并 `wx.switchTab('/pages/index/index')`，返回 `false`；通过返回 `true`。受控页在 `onLoad` 首行写 `if (!kit.sectGuard(this, 'page:board')) return;`（`feature:selfmade` 的四个页面传同一个键）。受控页清单为 `battle`、`secret`、`library`、`board`、`titles`、`log`、`pick`、`plan`、`focus`、`focus-log`；不限页为 `profile`、`skills`、`index`、`practice`、`guide`、`help`、`login`，两类并集等于 `app.json` 的 17 个页面。
5. **不在解锁范围的对战入口**：`battleMirror`（战力码，入口在演武台页内）与 `battleRival`（仙榜实录，入口在仙榜页内）都不写上述三个字段，因此既不产道统也不解锁内容，不设键；仙榜页本身已由 `page:board` 约束。
6. **其他跳转不需要新增守卫**：`pages/guide` 指向图书馆与演武台的按钮、`pages/practice` 指向演武台的按钮，目标都是一级页，且目标页自身 `onLoad` 守卫兜底；`DAILY_CHANCES` 的 7 个动作只落在不限页与一级页（skills / battle / home / secret / log / guide / titles），不会把玩家指向锁着的入口。
7. **写死数量词的文案**：`pages/guide/guide.js` 的「三处秘境」（97、99 行）、「共 14 个」（108 行称号数）与 `data/help.js:263` 的「三处门槛依次抬高」随洞天与四条称号一并改成不计数量的说法；`getOverview` 的 `titlesTotal` 已取 `TITLES.length`，不需要改。

#### 3.4.3 `sectSeen` 只当开关，不碰成长

`state.sectSeen` 是阶段 5 才写入的可选字段，语义只有一个：已经演过晋升揭幕的最高等级。约束如下：

1. 只存 0–5 的整数，`normalizeState` 缺省 0、越界夹取、非数字归 0；`ackSectSeen(state)` 只做 `state.sectSeen = Math.max(num(state.sectSeen, 0), sectLevel(state))`，只增不减，且只经 `store.commitCritical` 调用以立即落盘（避免揭幕刚结束进程被杀而重播）。
2. 它不进入 `daoScore`、`sectLevel`、`canEnter`、`computeMetrics`、`nextGoal` 的数值计算，只决定 `sectView.promoted` 是否非空；改它不会改变道统、等级、任何解锁键的放行结果、列表长度、称号进度（C8 断言这一条）。
3. 清缓存、换设备、恢复旧档导致它丢失或落后，结果是「再演一次、从 0 补到当前等级只演一次」，属于可接受行为，不算缺陷，不补资源、不降级、不补发任何里程碑（规格 §8 已有同样口径）。
4. 回滚安全：字段可选，旧版本 `normalizeState` 不识别时直接丢弃，不影响读档。

#### 3.4.4 主页晋升提示的优先级

现行修行动态是一条五段链（`profile.js:241-284`）：灵力已满 → 有功法即将升段（进度 ≥ 75%）→ 破境条件已足 → 距下一境差多少战力 → 今日之课。目标优先级是「宗门晋升提示 > 当前最重要的成长目标 > 今日机缘与修行建议」，因此晋升分支放在链首，其余五段一字不动；今日机缘（`dailyChance`）是「日常」弹层里的独立卡片，不在这条链上，不会被晋升提示替换。

实现方式：

1. 把这条链从 `profile.js` 抽成 `utils/game/view.js` 的纯函数 `nextGoal(state, ov)`（`ov` 可省略，省略时内部取 `getOverview(state)`），返回对象形状与现在完全一致 `{ kind, kicker, title, sub, action }`，`profile.refresh` 只改为 `const goal = engine.nextGoal(state, ov)`。
2. 链首分支仅以 `ov.sect.promoted` 非空为条件，返回 `{ kind: 'sect', kicker, title: '山门可晋升 · ' + 新等级名号, sub: '回宗门页完成晋升揭幕', action: copy.UI.goal.goSect }`；`data/copy.js` 增加 `UI.goal.goSect` 一行，其余五段的文案与判定条件一字不动。
3. `onGoalTap` 增加一条：`goal.kind === 'sect'` 时 `wx.switchTab('/pages/index/index')`；突破类仍开条件弹层，其余仍切背包。
4. 不长期占用：`promoted` 只在 `level > sectSeen` 时非空，揭幕结束即写回 `sectSeen`，下一次刷新分支自然消失；整个账号生命周期里它最多出现四次（升二、三、四、五级各一次），不需要「七天不再提醒」之类的额外状态。唯一的重复出现在 `sectSeen` 丢失时，属于 3.4.3 已接受的口径。

## 4. 文件落点总表

| 文件 | 动法 | 职责 | 阶段 |
| --- | --- | --- | --- |
| `data/sect.js` | 新增 | 道统分值、五级门槛、内容解锁表 | 1、2、3 |
| `utils/game/sect.js` | 新增 | 全部纯函数 | 1、2、3、5 |
| `utils/game/index.js` | 改（只加导出行） | 门面登记 | 1、2、3、5 |
| `tests/sect.test.js` | 新增 | 宗门阶段全部断言 | 1–3、5 |
| `tests/run.js` | 改（加一行注册） | 常驻测试入口 | 1 |
| `data/opponents.js` | 改（追加 m4 一条） | 终局秘境洞天 | 3 |
| `data/titles.js` | 改（追加四条） | 宗门称号 | 3 |
| `data/help.js` | 改（数量词不写死） | 说明文案 | 3 |
| `pages/guide/guide.js` | 改（秘境与称号数量词） | 指南文案 | 3 |
| `utils/game/view.js` | 改（挑战列表与 `canBuy` 过滤、总览加读数、`nextGoal`） | 展示层收口 | 3、5 |
| `utils/game/profs.js` | 改（`computeMetrics` 加指标） | 称号判定 | 3 |
| `utils/game/battle.js` | 改（入口加拦截，不超过 5 行） | 引擎侧守门 | 3 |
| `utils/game/realm.js` | 改（`buySkill` 入口加拦截） | 引擎侧守门 | 3 |
| `utils/page-kit.js` | 改（加 `sectGuard`） | 页面守卫助手 | 3 |
| `pages/*` 的十个受控页（battle、secret、library、board、titles、log、pick、plan、focus、focus-log） | 改（`onLoad` 守卫） | 页面侧守门 | 3 |
| `pages/skills/skills.js` | 改（四级前不渲染自创功法区块、四个入口不绑定点击） | 页面侧守门 | 3 |
| `pages/index/index.*` | 改（读数、蒙雾、晋升揭幕） | 宗门页 | 4、5 |
| `pages/profile/profile.js` | 改（修行动态改调 `nextGoal`、`onGoalTap` 加分支、礼包弹层） | 主页 | 5、6 |
| `utils/game/state.js` | 改（`normalizeState` 兜 `sectSeen`） | 可选字段兼容 | 5 |
| `data/copy.js` | 改（阶段 3 只加缺项模板，阶段 4 读数、阶段 5 提示、阶段 6 礼包） | 文案 | 3、4、5、6 |
| `tests/game.test.js`、`tests/store.test.js` | 改（礼包夹具化） | 结算与礼包测试 | 6 |
| `tests/fixtures/*.json` | 新增 | 常量快照与四份存档夹具 | 6 |

阶段 1–5 的禁止修改清单：`data/economy.js`、`data/world.js`、`data/practice.js`、`data/levels.js`、`utils/game/settle.js`、`utils/game/idle.js`、`utils/game/view.js` 里的战力与属性算法、`pages/practice/**`、全部玩法模块、`data/copy.js` 在阶段 3 以前的任何内容（阶段 3 只许加 `UI.sect.locked` 一条）。

## 5. 数据结构与接口契约

### 5.1 `data/sect.js`

```js
// 道统分值：只在首次越过段界时记一次。判定池（不含洞天 40）上限 2502，展示总量上限 2542
const DAO = {
  skill: { entry: 2, minor: 6, major: 18, full: 45, perfect: 100 },
  realm: [20, 40, 70],                 // 下标 = 目标境界位 - 1（筑基 / 金丹 / 元婴）
  secret: { m1: 4, m2: 10, m3: 20, m4: 40 },
  opponent: { zhaoyan: 3, zhouchu: 6, qingli: 9, liuhan: 13, puppet: 18, xueshou: 26, xuanzhen: 40 },
};

// realmIndex 是最低境界位（0 炼气 / 1 筑基 / 2 金丹 / 3 元婴）；mastered 指 cleared >= 500 的门数
// 四级 dao 保留 450（已批准不降 400；三组路径模拟余量 +12 至 +30，见 3.1.1）
const SECT_LEVELS = [
  { level: 1, name: '初创宗门', dao: 0,   realmIndex: 0, mastered: 0 },
  { level: 2, name: '立宗传道', dao: 30,  realmIndex: 1, mastered: 0 },
  { level: 3, name: '名门大宗', dao: 150, realmIndex: 2, mastered: 0 },
  { level: 4, name: '一方仙宗', dao: 450, realmIndex: 2, mastered: 0 },
  { level: 5, name: '洞天仙府', dao: 900, realmIndex: 3, mastered: 3 },
];

// 内容解锁：值为最低宗门等级；键的写法见 5.2
const CONTENT_UNLOCK = {
  'page:battle': 1, 'page:secret': 1, 'page:library': 1, 'page:titles': 1, 'page:log': 1,
  'page:board': 2, 'feature:selfmade': 4,
  'npc:zhaoyan': 1, 'npc:zhouchu': 1, 'npc:qingli': 1,
  'npc:liuhan': 2, 'npc:puppet': 2, 'npc:xueshou': 4, 'npc:xuanzhen': 4,
  'secret:m1': 1, 'secret:m2': 3, 'secret:m3': 3, 'secret:m4': 5,
  'shop:jingxin': 1,
};
```

### 5.2 键的写法与缺项规则

`npc:<id>` 与 `secret:<id>` 对应 `data/opponents.js` 的 id；`shop:<skillId>` 对应 `source.kind === 'shop'` 的功法；`page:<pageKey>` 对应 `navigation.TILES` 的六格与带守卫的子页；自创功法用 `feature:selfmade`，同时覆盖 `pages/skills` 的小节与 `pick`、`plan`、`focus`、`focus-log` 四个页面。前缀只允许在 `utils/game/sect.js` 的三个助手 `challengeKey(c)`、`shopKey(skillId)`、`pageKey(key)` 里拼装，其它文件不手写 `'npc:' + id` 一类拼接；页面守卫直接把整键写给 `sectGuard`。任何键在 `CONTENT_UNLOCK` 缺项时，`canEnter` 一律返回 false 并在测试里报红，不默认放行；`canEnter` 每次读表，不在模块加载时缓存映射（U9 的临时改值测试依赖这一点）。

### 5.3 `utils/game/sect.js` 导出

| 函数 | 入参 | 返回 | 约束 |
| --- | --- | --- | --- |
| `daoItems(state)` | state | 里程碑明细数组 `{ key, kind, refId, tier, points }` | 纯函数，不读 `resources`，不写 state；只读三个字段（3.4.1） |
| `daoScore(state)` | state | 数字合计 | 等于 `daoItems` 各条 `points` 之和；上限 2542（判定池 2502） |
| `sectLevel(state)` | state | 1–5 | 只由道统、`realmIndex`、各门 `cleared` 决定；不读 `sectSeen` |
| `sectView(state)` | state | `{ level, name, dao, next, lacks, promoted }` | `next` 为下一级门槛与差值，`lacks` 为缺项代码数组，`promoted` 仅在 `level > sectSeen` 时非空，形如 `{ from, to }` |
| `canEnter(state, key)` | state 或等级数、键 | 布尔 | 表外键返回 false；每次读表不缓存 |
| `lockedReason(state, key)` | state、键 | `{ ok: true }` 或 `{ ok: false, needLevel, needName, key }` | 文案在 `data/copy.js`，不写在这里 |
| `levelOf(key)` | 键 | 数字或 0 | 表外键返回 0 |
| `keysOfLevel(level)` | 等级数 | 键数组 | 供页面与测试枚举 |
| `challengeKey(c)` | 挑战对象或 `(kind, id)` | `npc:<id>` 或 `secret:<id>` | 前缀只在这里出现 |
| `shopKey(skillId)` | 功法 id | `shop:<skillId>` | 同上 |
| `pageKey(key)` | 六格或子页键 | `page:<key>` | 同上 |
| `ackSectSeen(state)` | state | 无 | 仅阶段 5；`state.sectSeen = Math.max(num(state.sectSeen, 0), sectLevel(state))` |

`sectView` 只返回结构与代码，缺项的中文句子由页面按 `data/copy.js` 的模板拼装，避免同一句话在引擎与页面各写一份。`utils/game/view.js` 另增两个纯函数：`nextGoal(state, ov)`（3.4.4）与既有的 `sect` 字段（`getOverview` 里 `sect: sectView(state)`）。

### 5.4 新增可选存档字段

只加一个字段 `sectSeen`（已播过晋升表现的最高等级，默认 0，`normalizeState` 夹到 0–5 的整数，其余值归 0）。它只服务「晋升揭幕只播一次」，不参与道统、等级、解锁、称号与推荐的任何数值计算（3.4.3、C8）；道统与等级本身仍不落盘。其余字段一律不动。

### 5.5 数据与文案改动

`data/opponents.js` 的 `SECRET_REALMS` 追加一条：`{ id: 'm4', kind: 'secret', name: '洞天', title: '秘境探索', power: 360, desc: '……', reward: { stone: 60 }, drop: null, winLine: '……', loseLine: '……' }`，复用 `battle()` 全部判定，不改衰减与首过逻辑。`data/titles.js` 追加四条 `t15` 至 `t18`，名号分别为立宗传道、名门大宗、一方仙宗、洞天仙府，`metric` 均为 `sectLevel`，`target` 为 2、3、4、5，由 `checkTitles` 自动授予，不新增领取动作。`data/help.js:263` 的「三处门槛依次抬高」、`pages/guide/guide.js` 的「三处秘境」（97、99 行）与「共 14 个」（108 行称号数）改成不计数量的说法，避免每加一处秘境或一条称号就改一次文案。

## 6. 阶段细则

### 6.1 阶段 1：数据层与道统计算

目标：道统可算、可核对、重复行为不得分。

新增 `data/sect.js`（只写 `DAO`）、`utils/game/sect.js`（只写 `daoItems` 与 `daoScore`）、`tests/sect.test.js`。修改 `utils/game/index.js` 加两行导出，`tests/run.js` 的 `FILES` 加 `sect.test.js`。禁止修改清单见第 4 节，本阶段连 `data/copy.js` 也不动。

步骤：先把 `21-sect.md` §3 的分值抄进 `DAO` 并注明出处；再写两个纯函数，入参只用 `skills[*].cleared`、`realmIndex`、`defeated`，其中 `defeated` 同时承载对手首胜与秘境首通（`battle.js:211` 对 `c.kind === 'npc'` 与 `'secret'` 共用写入），秘境真实 id 为 `m1` / `m2` / `m3`，洞天 `m4` 待阶段 3 接入挑战表；然后用 `normalizeState` 构造干净档与脏档夹具（S9–S11），并用真实 `battle()` 验证秘境首通、重复通关与未知 id（S12–S14）；最后导出、写测试、跑三条命令；提交说明标注「阶段 1/6」。

自动化测试：

| 编号 | 断言 |
| --- | --- |
| S1 | `DAO` 各档分值与 `21-sect.md` §3 逐项相等 |
| S2 | 十三门全满加全部境界、三处秘境、七位对手等于 2502；再加洞天等于 2542 |
| S3 | 单门累计为 2 / 8 / 26 / 71 / 171，十三门满为 2223 |
| S4 | 纯函数：把 `resources` 改成任意值结果不变；深冻结的 state 调用不抛错；调用后入参不变 |
| S5 | 重复行为零增量：同一 state 连调两次结果相等；`defeated` 里同一 id 出现多次只计一次；`cleared = 1000` 一次记满五档共 171 |
| S6 | 容错：缺 `skills` 字段、未知功法 id、未知 `defeated` id、`realmIndex` 越界，不抛错 |
| S7 | 边界：9 与 10、49 与 50、199 与 200、499 与 500、999 与 1000 五对只差一档 |
| S8 | 五组手算样本与 `daoScore` 相等 |
| S9 | 归一化幂等：`normalizeState(normalizeState(x))` 与一次归一化逐字段相等；对四份数据完整的旧档夹具，归一化前后 `daoScore` 逐分相等 |
| S10 | 脏值不降分也不抛错：`cleared` 取 −5 / 1001 / `'abc'` / `NaN`、`realmIndex` 取 −1 / 9 / 1.9、`defeated` 混入数字与重复 id 时，`daoScore` 等于按夹取后值手算的结果，且不高于同内容的干净档 |
| S11 | 缺字段不误算：`skills` 缺失、某门记录整条缺失、某门只写 `cleared` 无 `unlocked`、未知功法 id 混入时，结果等于按 0 补齐后的手算值；调用不改入参、不写 `state` |
| S12 | 秘境真实链路：未通关秘境 0 分；真实 `battle()` 首通 `m1` / `m2` / `m3` 分别加 4 / 10 / 20 且写入 `defeated`；重复通关零增量；未知秘境 id 不产分 |
| S13 | 洞天口径：阶段 1 不接入 `m4` 挑战；按 `battle()` 首通同款 `defeated` 状态验证 `m4` 加 40，判定池 2502 与展示总量 2542 分开 |
| S14 | 名称对齐：`data/opponents.js` 的三处秘境 id 与 `DAO.secret` 前三项一致，洞天 `m4` 为阶段 3 待接入项 |

人工验收：用一份真机导出的存档跑 `daoItems`，抽三项与手算核对。回滚：`git revert` 本阶段提交，删两个新文件与两行导出。

### 6.2 阶段 2：宗门等级判定

目标：五级门槛可判定、缺什么说得清、只升不降。

在 `data/sect.js` 追加 `SECT_LEVELS`，在 `utils/game/sect.js` 追加 `sectLevel` 与 `sectView`，测试追加。导出两行。不碰页面与文案。依赖阶段 1。

自动化测试：

| 编号 | 断言 |
| --- | --- |
| C1 | 修正表中的四行典型状态各自算出预期等级与道统，数值与表逐项相等 |
| C2 | 两个条件缺一不可：道统够而境界不够停在原级，境界够而道统不够也停在原级 |
| C3 | 五级功法条件：道统 900 且元婴但只有两门圆满停在四级，补到三门圆满升五级 |
| C4 | 等级与 `resources`、`daily`、`log`、`titles` 无关，改这些字段结果不变 |
| C5 | 单调性：任一里程碑前进一步等级不降，等级恒在 1 至 5 |
| C6 | 新档为一级、道统 0；缺字段的空 state 不抛错 |
| C7 | 洞天不进判定池：一级至四级夹具的 `defeated` 均不含 `m4`，这些档的 `daoScore` 不超过 2502；伪造档（`defeated` 只含 `m4`、其余全空）道统 40、等级仍为 1；全部里程碑走满且含 `m4` 时为 2542 且等级为 5；去掉 `m4` 后 2502 仍为五级，说明五级门槛不依赖这 40 分 |
| C8 | `sectSeen` 不影响成长：两个 state 除 `sectSeen` 分别为 0 与 5 外完全相同，`daoScore`、`sectLevel`、逐个解锁键的 `canEnter`、`getChallengeList` 与 `getSkillList` 的长度、`getTitleList` 的进度全部相等，只有 `sectView.promoted` 不同 |

人工验收：对一份旧开发档打印 `sectView`，核对等级与缺项。回滚：`git revert` 本阶段提交。

### 6.3 阶段 3：内容解锁体系

目标：所有入口与结算受同一套规则约束，越级走不通。

新增 `CONTENT_UNLOCK` 与 `canEnter`、`lockedReason`、`levelOf`、`keysOfLevel`，以及 `challengeKey`、`shopKey`、`pageKey` 三个前缀助手。修改处：`data/opponents.js` 加 `m4`；`data/titles.js` 加 `t15` 至 `t18`；`utils/game/profs.js` 的 `computeMetrics` 增加 `sectLevel` 指标（`checkTitles` 不改）；`data/help.js` 与 `pages/guide/guide.js` 的数量词；`data/copy.js` 只加 `UI.sect.locked`（缺项提示模板，供 `sectGuard`、`getSkillList` 与 `battle`/`buySkill` 的返回文案共用，阶段 4 再补读数模板并删 `pending`）；`utils/game/view.js` 的 `getChallengeList` 先按 `canEnter` 过滤、`getSkillList` 的 `canBuy` 加 `canEnter(shopKey(id))`、`getOverview` 增加 `sect: sectView(state)`；`utils/game/battle.js` 在 `battle()` 开头加拦截，未解锁返回 `{ ok: false, gate: true, key, needLevel, msg }` 且不改动灵力、`defeated`、奖励任何计算；`utils/game/realm.js` 的 `buySkill()` 入口加同样拦截（位置与断言见 3.4.2）；`utils/page-kit.js` 增加 `sectGuard(page, key)` 助手，十个受控页在 `onLoad` 首行调用；`pages/skills/skills.js` 在四级以前不渲染自创功法区块、四个入口不绑定点击；`pages/index/index.js` 的 `tiles` 增加 `locked` 字段（只给数据，视觉留给阶段 4）。禁止修改清单见第 4 节。

自动化测试：

| 编号 | 断言 |
| --- | --- |
| U1 | 双向完整：`CONTENT_UNLOCK` 的键集合等于全部挑战 id 加全部 `shop` 功法 id 加受控页键加 `feature:selfmade`，多一个少一个都报红 |
| U2 | 等级清单：五级逐级 `keysOfLevel` 与修订后的解锁总表逐项相等，且五级各自非空 |
| U3 | 列表收口：一级存档的挑战列表只有赵砚、老周、青鳞狸与后山灵泉；二级加柳含烟、护山傀儡；三级加废弃丹房、云海断崖；四级加血手、玄真；五级加洞天 |
| U4 | 引擎拦截：一级直接调 `battle(state, 'liuhan')` 与 `battle(state, 'm2')` 返回 `ok:false` 且带 `gate:true`，前后 `resources`、`defeated`、`daily`、`stats`、`log`、`titles` 完全相等（深比较） |
| U5 | 称号：二级存档经 `checkTitles` 得 `t15`，一级不得；四条新称号 `metric` 均为 `sectLevel` |
| U6 | 洞天：`m4` 战力 360、奖励 60、键等级为 5，四级调 `battle(state, 'm4')` 被拒 |
| U7 | 无占位：源码与文案中不出现「敬请期待」「即将开放」类字样；`pages/skills` 在四级以前不渲染自创功法入口，`pages/pick`、`plan`、`focus`、`focus-log` 的 `onLoad` 均被守卫 |
| U8 | 绕过审计五条规则全部通过（见第 8 节） |
| U9 | 开关注入（覆盖 `buySkill` 与列表同向变化）：测试内临时把 `CONTENT_UNLOCK['shop:jingxin']` 提到 4（`try/finally` 还原），一级档 `buySkill(state,'jingxin')` 返回 `ok:false, gate:true` 且灵石、`skills.jingxin.unlocked`、日志不变，`getSkillList` 里该门 `canBuy` 为假，三级档仍被拒、四级档放行；临时把 `CONTENT_UNLOCK['npc:zhaoyan']` 提到 3，一级档的挑战列表不含赵砚、直接 `battle` 被拒且状态不变，还原后放行 |
| U10 | 页面守卫行为：一级档调用 `sectGuard(page, 'page:board')` 返回假并触发 `switchTab` 到宗门页，四级档对 `feature:selfmade` 返回真；`pages/board` 与 `pages/pick` 的源码含对应 `sectGuard(` 调用 |

人工验收：用夹具导出五份存档码逐一导入，核对列表与按钮状态。回滚：`git revert` 本阶段提交；开发期若需临时放开入口，只允许单独提交一次解锁表改值的改动并在说明里标「临时」，不作为发布状态保留。

### 6.4 阶段 4：宗门页面改造

目标：占位两行换成真实读数，六处建筑有开合状态，点锁定格只说话不跳转。

修改四处：`pages/index/index.wxml` 把两行待设定换成等级名号、道统「当前值 / 下一级门槛」、下一级缺项，六格加锁定类与蒙雾层；`pages/index/index.wxss` 加蒙雾与锁定态，底部留白继续用现有变量与安全区，不改既有规则；`pages/index/index.js` 读 `ov.sect` 拼缺项数组，`onTile` 在锁定时只弹缺项小卡；`data/copy.js` 的 `UI.sect` 增加锁定与缺项模板并删除 `pending`。不新增页面，不改 `SPOT_OF`。

自动化测试：

| 编号 | 断言 |
| --- | --- |
| V1 | 占位清理：wxml、js、copy 中不再出现「待设定」与 `copy.sect.pending` 引用 |
| V2 | 六格状态：一级时只有战力仙榜为锁定，其余五格可用；二级起六格全开；`tiles` 每项带布尔 `locked` |
| V3 | 点击分流：源码断言 `onTile` 在 `locked` 为真时不调用 `openTile` |
| V4 | 缺项文案：一级存档的缺项含「需宗门二级」与「道统 0 / 30」；另造差境界与差功法各一例，缺项逐条列出且已达成者不列 |
| V5 | 留白：沿用既有底部留白变量，未新增魔法数 |
| V6 | 反查：宗门页源码不含 30、150、450、900 字面量 |

人工验收：一级、二级、五级三个状态截图对照开合、进度与缺项卡。回滚：`git revert`。

### 6.5 阶段 5：晋升与成长反馈

目标：晋升只在该发生的时刻演出一次，场景状态随等级变化，常态保持静止。

新增 `state.sectSeen` 与 `ackSectSeen`，`sectView.promoted` 在 `level > sectSeen` 时返回 `{ from, to }`。修改 `utils/game/state.js` 的 `normalizeState` 兜默认值并夹取；`pages/index` 加一次性揭幕层（全屏揭幕、等级名号落款、新解锁条目逐条亮出、结束即停，结束后经 `store.commitCritical` 调 `ackSectSeen` 写回）；`pages/profile/profile.js` 把修行动态判定链抽成 `utils/game/view.js` 的纯函数 `nextGoal(state, ov)`，链首加「山门可晋升」分支，其余五段文案、顺序与条件不变；`onGoalTap` 增加晋升分支跳宗门页；`data/copy.js` 新增 `UI.goal.goSect` 与揭幕文案。实现细则见 3.4.3 与 3.4.4。禁止出现循环动画，不新增场景美术，不改阶段 4 的读数与热区。

自动化测试：

| 编号 | 断言 |
| --- | --- |
| F1 | 只播一次：`sectSeen` 小于当前等级时 `promoted` 非空，`ackSectSeen` 后为空，再进入不再出现；`ackSectSeen` 对更高等级只增不减 |
| F2 | 旧档：缺 `sectSeen` 的存档读入为 0，跨级存档一次补播到当前等级，不动其它字段；越界值（负数、9、1.5、`'x'`）被夹取为 0–5 的整数 |
| F3 | 无循环动效：新增 wxss 不含 `infinite`，已解锁建筑类名不挂动画属性 |
| F4 | 无晋升等价：`promoted` 为空时，`nextGoal` 对五组覆盖全部原分支的夹具（灵力已满 / 即将升段 / 可突破 / 差战力 / 今日之课）返回与被抽离前逐字段相等（golden 表写在测试内） |
| F5 | 晋升优先：同一组夹具在 `promoted` 非空时一律返回 `kind:'sect'` 与 `copy.UI.goal.goSect`；`ackSectSeen` 后回到 F4 的返回；`nextGoal` 与 `sectGuard` 都不含等级数字字面量 |
| F6 | 跳转分流：`onGoalTap` 源码在 `kind === 'sect'` 时切到 `/pages/index/index`，`break` 仍开弹层，其余仍切背包 |

人工验收：用一份差一点达标的存档触发二次晋升，看揭幕只出现一次、退出重进不再出现、主页提示随之消失。回滚：`git revert`；`sectSeen` 为可选字段，回滚后旧档多出的字段被 `normalizeState` 丢弃，不影响读档。

### 6.6 阶段 6：完整回归与上线清理

目标：证明原有玩法与经济一字未动，并完成上线前的清理。

新增 `tests/fixtures/economy-snapshot.json`（`data/economy.js`、`data/world.js`、`data/practice.js`、`data/levels.js` 的全部导出常量基线）与 `tests/fixtures/saves/` 四份存档（炼气新档、筑基中段、金丹中段、元婴后期）。修改按第 11 节拍板结果处理开山礼：若选乙，只改 `data/economy.js` 的 `GIFTS[0].stone` 为 30，id 保持 `stone1000-2026-11` 不换（换 id 会让旧档再领一次，删条目会让记账被清，见 3.2.1）；动手前先把 `tests/game.test.js` 一处与 `tests/store.test.js` 三处对 `GIFTS[0]` 的依赖改成合成礼包夹具，再改额度；选甲则清空 `GIFTS` 并同时删 `data/copy.js` 的礼包文案与 `pages/profile` 的弹层路径。经你确认后回写 `21-sect.md` §13、`06` 文档的代码指路与数值。除这些以外不改生产代码。

自动化测试：

| 编号 | 断言 |
| --- | --- |
| R1 | 经济快照：四个数据文件的导出与基线逐项相等，唯一允许变化的是 `GIFTS`，且单列比对；选乙时发布清单每个礼包 `stone` 不超过 40 且 id 仍为 `stone1000-2026-11`，选甲时为 0 条 |
| R2 | 存档夹具：四份 JSON 经 `normalizeState` 无错读入，道统与等级与 §3.1 表一致，重复读入幂等 |
| R3 | 重复行为零增量：对夹具重复同一胜场、同一秘境、同一关卡，道统不变 |
| R4 | 全量命令：`npm run test`、`npm run sim`、`npm run lint`、`npm run audit:fidelity` 全绿，`sim` 输出与基线 diff 为空 |
| R5 | 无日活依赖：不存在宗门每日或每周可领入口，无新增数据表 |
| R6 | 绕过审计常驻通过（第 8 节） |

人工验收：走一遍完整新档，从一级开局到筑基后二级、金丹且十一门小成后三级、十二门大成后四级、元婴九百分后五级并进入洞天，逐级核对解锁与提示。回滚：清理项与回归断言分两个提交，各自可单独回退。

## 7. 校验链与基线

| 动作 | 命令 | 时机 |
| --- | --- | --- |
| 常驻测试 | `npm run test` | 每阶段 |
| 静态检查 | `npm run lint` | 每阶段 |
| 保真审计 | `npm run audit:fidelity` | 每阶段 |
| 收支与曲线模拟 | `npm run sim` | 阶段 3、6 |
| 一键全跑 | `npm run check` | 阶段 6 |
| 成长路径复算（一次性） | `node .workbuddy/tmp/growth-paths.js` | 仅复核 §3.1.1 的三组数，不入库、不进 npm scripts |

开工前（阶段 0）先把 `node scripts/simulate.js` 的输出存到 `.workbuddy/tmp/sim-baseline.txt`（不入库），阶段 3 与阶段 6 重跑后 `diff`。`simulate.js` 只遍历七位对手，不读秘境表，所以新增洞天按预期不产生差异；一旦出现差异即为意外，必须逐行解释。常量快照与存档夹具入库，随 `npm run test` 常驻。§3.1.1 的三组路径模拟是一次性复核，不新增常驻脚本；若后续改了段界、分值或四级门槛，按 3.1.1 的设定重跑并更新表 A、表 B。

## 8. 绕过审计五条规则

这五条写在 `tests/sect.test.js` 里，作为常驻断言防「第二条判定」：

1. 页面归类：`app.json` 的 17 个页面分成受控页（`battle`、`secret`、`library`、`board`、`titles`、`log`、`pick`、`plan`、`focus`、`focus-log`）与不限页（`profile`、`skills`、`index`、`practice`、`guide`、`help`、`login`）两个集合，并集等于全部页面、交集为空；新增页面必须归类，否则报红。
2. 守卫痕迹：每个受控页的脚本必须出现 `sectGuard(` 调用且位于 `onLoad` 首行，助手由 `utils/page-kit.js` 提供；`pages/skills` 不设守卫，但必须出现对 `feature:selfmade` 的 `canEnter(` 判断。
3. 引擎收口：`battle()` 与 `buySkill()` 两处引擎入口必须调用 `canEnter`，调用点只允许 3.3 列出的白名单（引擎两处、列表两处、页面两处、`sectGuard` 一处）；其它内核文件不出现对手、秘境、shop 的硬编码 id，`utils/game/sect.js` 之外不出现 `'npc:'`、`'secret:'`、`'shop:'`、`'page:'`、`'feature:'` 前缀拼接。
4. 负向扫描：`pages/**` 与 `utils/game/**` 不出现等级数字比较（页面要判断「到了没有」只能调 `canEnter` 或读 `promoted` 之类的结构字段），也不出现对手、秘境的 id 字面量数组；白名单只认 `data/sect.js` 与数据文件自身。
5. 逐键正反验证与开关注入：对每个解锁键构造「门槛减一」的存档，断言 `canEnter` 为假、对应引擎入口被拒且状态不变、列表不可见、受控页被守卫拦下；构造「达到门槛」的存档，断言各处放行；再在测试内临时提高某一串键的最低等级（`try/finally` 还原，见 U9），断言列表、引擎、守卫三者同向变化。键加了却没接上、或某个入口另写一套判断，都会被这一条兜住。

## 9. 范围三分

| 归类 | 内容 |
| --- | --- |
| 首版必须完成 | 道统计算、五级判定、内容解锁表与五级解锁、洞天（含 40 分）、四条宗门称号、宗门页真实读数与蒙雾、引擎与页面双层守门、晋升揭幕一次、主页晋升提示、开山礼清理、全量回归与绕过审计 |
| 首版只预留接口 | 藏经阁逐级供给位：表里留键位，没有内容不显示条目，也不摆「敬请期待」；藏宝阁、传承殿只留命名约定，不建页面；称号沿用 `metric` 通用机制，不再为新称号加代码 |
| 后续版本再做 | 新增功法与每级供给填充、功法组合、复杂随机事件、宗门效率加成（折扣与返还）、秘境分层、榜类深化、场景美术变体 |
| 明确不做 | 每日宗门任务、签到、连续登录、宗门商店、第二钱包、任何可重复的道统来源 |

功法组合另有一个前置条件：现有省灵力与扩气海都有封顶（50% 与 30%），组合效果不先放宽这两个上限会被直接吃掉，因此它必须排在数值层改动之后，不在首版范围内。

## 10. 验收与证明

| 判据 | 证据 | 阶段 |
| --- | --- | --- |
| 成长有记录 | `daoItems` 可由现有字段实时复算，重复行为增量为零；归一化对合法档不降分（S9–S11） | 1、6 |
| 等级有含义 | 五级各自有可进入的内容，门槛与典型路径在夹具里对得上；四级可达由三组模拟佐证（§3.1.1） | 2、3 |
| 入口无绕过 | 三层共用 `canEnter`，五条审计规则常驻通过 | 3、6 |
| 反馈可感知 | 宗门页真实读数、锁定蒙雾、晋升只播一次、主页晋升提示 | 4、5 |
| 旧账未被动过 | 四份数据文件常量快照不变，`sim` 与基线无差异，四份旧档夹具读入正常 | 6 |
| 闭环成立 | 新档从一级走到五级再进洞天，每一步都能说出为什么涨、下一级解锁什么 | 6 |

最后一条的补充判据来自规格 §9：找没玩过的人上手，能自己说出为什么进宗门、宗门等级靠什么涨、下一级解锁什么；说不清就改界面与提示，不加引导弹窗。

## 11. 数值决定与风险

| 项目 | 最终决定（2026-12-24 批准） | 计划采用的写法 | 执行阶段 |
| --- | --- | --- | --- |
| 洞天首通道统 | +40 分；判定池 2502、展示总量 2542 | `DAO.secret.m4 = 40`，五级判定 900 与 2502 的口径分开写 | 阶段 1 已落表 |
| 四级门槛 | 保留 450，不降到 400；三组模拟到达余量 +12 至 +30 | `SECT_LEVELS` 按 450 写，C1 夹具保留典型行注记 | 阶段 2 |
| 开山礼 | 降额到 30 枚，原 id 不变；不承诺固定购买路线 | 只改 `GIFTS[0].stone`，测试夹具化并加额度上限断言 | 阶段 6 |
| 规格 §4 两行旧数与洞天表述的回写 | 数值已定，规格现仍写 213 / 453 与「待定」 | 在规格回写前以本计划与 `DAO` 为准；后续一次性回写 `21-sect.md` §4、§11 与 `06` 文档 | 阶段 6 前 |

| 风险 | 触发信号 | 预案 |
| --- | --- | --- |
| 四级典型行余量只有 +5 | 夹具余量小于 10 或后续调分值时 C1 报红 | 三组模拟已达 462–480，不会卡死；门槛保持 450，除非另行批准调整，否则不改动 |
| 规格与计划数字不一致 | 评审发现 `21-sect.md` 仍是 213 / 453 | 数值已批准，在阶段 6 前一次性回写，不逐处双改 |
| 改礼包打断既有测试 | 阶段 6 改 `GIFTS` 后四处报红 | 先做合成礼包夹具化，再改额度；id 不换，避免旧档重发 |
| 旧开发档跨多级补播 | 进宗门页连播多次 | 只补播一次，从 0 记到当前等级 |
| 新称号影响称号簿与指南数量 | 称号页断言、`page:titles` 排序或指南文案报红 | 只加条目不改排序；指南「共 14 个」改不计数量的说法 |
| 藏经阁按等级过滤条目导致图鉴缺门 | U3 或藏经阁卡数断言报红 | 只过滤 `canBuy`、不过滤条目（3.4.2 规则 3） |
| 缓存解锁结果或另写判断 | U9 开关注入不生效，或审计规则 3 报红 | `canEnter` 每次读表，页面不写等级比较 |
| 洞天抬高终局灵石产出 | `06` §3 收支与基线不符 | 记账为 +44 并在此注明，不改衰减与单价 |
| 页面出现第二份等级数字 | 审计规则 4 报红 | 改回读 `sectView` 或 `canEnter`，不在页面修数字 |
| 包体与渲染 | 新增图片或循环动画 | 首版不新增页面与美术，`npm run size` 应与基线持平 |
