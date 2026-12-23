'use strict';

// 存档：新建 / 迁移 / 归一 / 读写（`checkDaily` 也在这——它是读档时的一次日历归零）
// 由 utils/game.js 按关注点拆出；跨文件只用 require，不持有任何模块级可变状态。

const { SAVE_VERSION, STORAGE_KEY, economyData, levelData, practiceData, readStorage, skillData, todayKey, worldData, writeStorage } = require('./base.js');
const { qiCap } = require('./profs.js');
const focus = require('./focus.js');

// ---------------------------------------------------------------- 存档

function createNewState() {
  const w = worldData.getWorld('xian');
  const skills = {};
  for (let i = 0; i < skillData.SKILLS.length; i += 1) {
    const s = skillData.SKILLS[i];
    // onboarded：这门功法看过首段引导没有（旧字段，等价于 teachSeen[0]，分享码与老断言还在读）。
    // teachSeen：五段各看过引导没有。一门有五段，每段第 1 关给一次引导：
    //   首段讲整门机制，后面四次只讲这一段变在哪。老存档没有这两个键时都是「还没看过」。
    skills[s.id] = {
      unlocked: s.source.kind === 'start', cleared: 0,
      onboarded: false, teachSeen: [false, false, false, false, false], lastAt: 0,
    };
  }
  return {
    version: SAVE_VERSION,
    worldId: 'xian',
    roleName: w.roleName,
    portrait: 0,
    realmIndex: 0,
    skills: skills,
    // 灵力是练功的燃料，灵石是通货：开局给 160 灵力（开局气海 174，接近满）与 15 灵石
    // （打一场切磋就够换第一门黄阶），让「练一局」和「换一门」都在第一小时发生。
    resources: { qi: economyData.START_QI, stone: economyData.START_STONE },
    lastPractice: { skillId: '', at: 0 },
    buff: { multiplier: 1, until: 0 },
    defeated: [],
    // 一次性发放的记账：{ 礼包 id: 发放时间 }。只增不减，也不随版本迁移清空——
    // 它是「这份档已经拿过哪几笔」的唯一凭据，丢了就等于又发一次。
    gifts: {},
    stats: {
      practiceCount: 0, wins: 0, comboCount: 0,
      gradeS: 0, dailyClaimed: 0, tierUps: 0,
    },
    // 每门功法的局内最佳：{ score, grade, at }，用于「破纪录」反馈与功法页展示。
    records: {},
    // 破记录切磋：{ 对手 id: { 功法 id: { score, grade, at } } }。
    // 与参悟的 records 分开存：那是自己的历史最佳，这是「我破过谁的哪一门」，
    // 一条只推进度一条只发灵石，混在一起会让「一局只推一关」的护栏失效。
    duelRecords: {},
    // 各门功法被玩家手动关掉的阶段新法：{ 功法 id: ['逆诵', ...] }。
    // 逆诵 / 死门这类是「改规则」，不是「给便利」——练到解锁就该能关，
    // 否则想安心练基础记忆的人没有退路。缺省为空 = 全开（老存档自动是这个行为）。
    twists: {},
    daily: { date: todayKey(Date.now()), count: 0, claimed: false, battleWins: 0, questClaimed: false, duelWins: 0 },
    equippedTitle: '',
    titles: [],
    log: [],
    // 自创功法（番茄钟）：plans 与 logs 都由玩家运行时生成，不进静态功法表、不接经济。
    // pick 是内置的「任务推荐」任务池（tasks），与 logs 共用一套记录（planId = pick）。
    // 老存档没有这个键时 normalizeState 补成空表，不升 SAVE_VERSION。
    focus: { plans: [], logs: [], pick: { tasks: [] } },
    lastSeen: Date.now(),
  };
}

function num(v, fallback) {
  const n = Number(v);
  return isFinite(n) && n >= 0 ? n : fallback;
}

// 存档版本迁移框架：以后每次加字段，在这里补一段 if (v < N)，
// 老档（含 CANWU1: 存档码导入的）就能平滑升级，不必到处写兜底判断。
function migrateState(raw) {
  if (!raw || typeof raw !== 'object') return raw;
  const v = Math.floor(num(raw.version, 1));
  let next = raw;
  // v1 -> v2 当年只为补一个头像路径；头像已下线（道相是唯一形象），这一步没有可补的键。
  // 不必单独占一格版本号：下游 v3/v4/v5 都按原始版本号判断，v1 老档照旧一路升到 5。
  if (v < 3) {
    // v2 -> v3：引入各门功法的局内最佳纪录。
    next = Object.assign({}, next, { version: 3, records: {} });
  }
  if (v < 4) {
    // v3 -> v4：品阶改「天地玄黄」，难度改由熟练度解锁（不再存在存档里的「苦修」开关）。
    // 存档字段未变，只统一版本号；纪录与熟练度原样保留。
    next = Object.assign({}, next, { version: 4 });
  }
  if (v < 5) {
    // v4 -> v5：引入每门功法的连续 S 计数。老档从 0 开始，不补记历史。
    next = Object.assign({}, next, { version: 5, sStreak: {} });
  }
  if (v < 6) {
    // v5 -> v6：三连 S 晋级退役。当轮先换成了「连 S 叠熟练度」；
    // 熟练度整条线又已删掉（见 v10），这里只剩版本号，不再建 sCombo。
    next = Object.assign({}, next, { version: 6 });
    delete next.sStreak;
    delete next.sCombo;
  }
  if (v < 7) {
    // v6 -> v7：经济重做——参悟开始烧灵力、功法只收灵石、突破要备灵石布阵。
    // 旧档的灵力只有「买功法时顺带被扣」这一个出口，余额常常是 0；直接沿用，
    // 玩家更新后第一局就开不了。这里补到初始身家（只补不削），另补当日已战场次，
    // 用于切磋灵石的逐场衰减。
    const res = Object.assign({}, next.resources || {});
    res.qi = Math.max(economyData.START_QI, Math.floor(num(res.qi, 0)));
    res.stone = Math.floor(num(res.stone, 0));
    next = Object.assign({}, next, {
      version: 7,
      resources: res,
      daily: Object.assign({ count: 0, claimed: false, battleWins: 0, questClaimed: false, duelWins: 0 }, next.daily || {}),
    });
  }
  if (v < 9) {
    // v8 -> v9：难度档整组退役，一门一条 1000 关的长线，段位由「走通了几关」定。
    // 老档有两种来路，都要落成 `cleared`（本门已走通几关，0–1000）：
    //   v8 档  有 levels{}（五档各 0–40）：先加总成本门在 200 关制下走到第几关，再 ×5；
    //   v7 及更早只有 prof：按旧规则反推 200 关制的关号（legacyLevelFromProf），再 ×5。
    // 折算系数 5 的来历：老 200 关 = 五档各 40 关，新 1000 关 = 五段，总内容量不变，
    // 所以「老档走到第 N 关」= 「新档走到第 5N 关」。只做加法，不没收任何一段路。
    const skills = {};
    const src = next.skills || {};
    const ids = Object.keys(src);
    for (let i = 0; i < ids.length; i += 1) {
      const id = ids[i];
      const rec = Object.assign({}, src[id]);
      if (typeof rec.cleared !== 'number') {
        let oldCleared = 0;
        if (rec.levels && typeof rec.levels === 'object') {
          const keys = Object.keys(rec.levels);
          for (let j = 0; j < keys.length; j += 1) {
            oldCleared += Math.max(0, Math.min(40, Math.floor(num(rec.levels[keys[j]], 0))));
          }
        } else {
          oldCleared = levelData.legacyLevelFromProf(num(rec.prof, 0)) - 1;
        }
        rec.cleared = Math.max(0, Math.min(levelData.LEVEL_MAX, oldCleared * 5));
      }
      delete rec.levels;
      skills[id] = rec;
    }
    next = Object.assign({}, next, { version: 9, skills: skills });
  }
  if (v < 10) {
    // v9 -> v10：熟练度整条线删掉。功法的级只由「这门走通了几关」算，
    // 属性、新法、特效都读 cleared。存档里那个 prof 字段与 sCombo 一起摘掉，
    // 不留一份没人读又能被误用的旧数。cleared 已在 v9 落定，这里不重算。
    const skills = {};
    const src = next.skills || {};
    const ids = Object.keys(src);
    for (let i = 0; i < ids.length; i += 1) {
      const id = ids[i];
      const rec = Object.assign({}, src[id]);
      delete rec.prof;
      skills[id] = rec;
    }
    next = Object.assign({}, next, { version: 10, skills: skills });
    delete next.sCombo;
  }
  return next;
}

function normalizeState(input) {
  const base = createNewState();
  const raw = migrateState(input);
  if (!raw || typeof raw !== 'object') return base;
  // skills 缺失或类型不对时不能再整档早退：那会把 raw 里其余已恢复的字段一起丢掉。
  // 当空表继续走，其余字段照常读，坏档最多丢功法进度，不再清空整份存档。
  const skills = raw.skills && typeof raw.skills === 'object' ? raw.skills : {};
  base.worldId = worldData.getWorld(raw.worldId).id;
  base.roleName = typeof raw.roleName === 'string' ? raw.roleName.slice(0, 12) : base.roleName;
  base.portrait = Math.floor(num(raw.portrait, 0)) % 6;
  base.realmIndex = Math.floor(num(raw.realmIndex, 0));
  const maxRealm = worldData.getWorld(base.worldId).realms.length - 1;
  if (base.realmIndex > maxRealm) base.realmIndex = maxRealm;

  for (let i = 0; i < skillData.SKILLS.length; i += 1) {
    const s = skillData.SKILLS[i];
    const r = skills[s.id];
    if (!r) continue;
    base.skills[s.id] = {
      // 入门即得的门类不认旧存档里的 false：这一批从藏经阁改成默认赠送之后，
      // 老玩家存档里还写着「没买」，读档不补这一刀，他会一辈子看不到这十门。
      unlocked: !!r.unlocked || s.source.kind === 'start',
      // 关卡进度夹到 0–1000：脏存档写个 9999 也不许把档位顶到不存在的那一档。
      // 这也是功法的级：属性、新法、特效全读它，没有第二个进度字段。
      cleared: practiceData.clearedOf(r),
      // 老存档没有这个数：一律当 0（＝从没练过），列表里自然落在「没玩过」那一段，
      // 不许拿 lastSeen 之类别的钟来顶——那是整份存档的时间，不是这一门的。
      lastAt: Math.floor(num(r.lastAt, 0)),
      onboarded: !!r.onboarded,
      // 老存档只有 onboarded 一个布尔：它等于「首段看过」，其余四段按没看过处理，
      // 于是升级上来的老玩家第一次进第 11 / 51 / 201 / 501 关时还能各看到一次段界引导。
      teachSeen: (function () {
        const src = Array.isArray(r.teachSeen) ? r.teachSeen : [];
        const out = [];
        for (let i = 0; i < 5; i += 1) out.push(!!src[i] || (i === 0 && !!r.onboarded));
        return out;
      })(),
      introed: !!r.introed,
    };
  }
  if (raw.resources) {
    base.resources.qi = Math.floor(num(raw.resources.qi, 0));
    base.resources.stone = Math.floor(num(raw.resources.stone, 0));
  }
  if (raw.lastPractice) {
    base.lastPractice.skillId = typeof raw.lastPractice.skillId === 'string' ? raw.lastPractice.skillId : '';
    base.lastPractice.at = num(raw.lastPractice.at, 0);
  }
  if (raw.buff) {
    // 写入点最高 1.8（加速 30 分钟）；畸形档写 1e300 时不许把结算翻成 Infinity。
    base.buff.multiplier = Math.min(3, Math.max(1, num(raw.buff.multiplier, 1) || 1));
    base.buff.until = num(raw.buff.until, 0);
  }
  if (Array.isArray(raw.defeated)) base.defeated = raw.defeated.filter(function (x) { return typeof x === 'string'; });
  if (raw.stats) {
    const keys = Object.keys(base.stats);
    for (let k = 0; k < keys.length; k += 1) base.stats[keys[k]] = Math.floor(num(raw.stats[keys[k]], 0));
  }
  if (raw.daily && typeof raw.daily.date === 'string') {
    base.daily.date = raw.daily.date;
    base.daily.count = Math.floor(num(raw.daily.count, 0));
    base.daily.claimed = !!raw.daily.claimed;
    base.daily.battleWins = Math.floor(num(raw.daily.battleWins, 0));
    base.daily.questClaimed = !!raw.daily.questClaimed;
    base.daily.duelWins = Math.floor(num(raw.daily.duelWins, 0));
  }
  if (raw.records && typeof raw.records === 'object') {
    const ids = Object.keys(raw.records);
    for (let i = 0; i < ids.length; i += 1) {
      const id = ids[i];
      if (!skillData.SKILL_MAP[id]) continue;
      const r = raw.records[id];
      if (!r || typeof r !== 'object') continue;
      base.records[id] = {
        score: Math.floor(num(r.score, 0)),
        grade: typeof r.grade === 'string' ? r.grade.slice(0, 2) : 'C',
        at: num(r.at, 0),
      };
    }
  }
  // 破记录切磋：老档没有这个字段，读成空表即可——等于「还没破过谁」。
  // 同样不升 SAVE_VERSION：它是可选字段，缺省就是空的成绩册。
  if (raw.duelRecords && typeof raw.duelRecords === 'object') {
    const rivals = Object.keys(raw.duelRecords);
    for (let i = 0; i < rivals.length; i += 1) {
      const rid = rivals[i].slice(0, 32);
      const bySkill = raw.duelRecords[rivals[i]];
      if (!bySkill || typeof bySkill !== 'object') continue;
      const entry = {};
      const sids = Object.keys(bySkill);
      for (let j = 0; j < sids.length; j += 1) {
        if (!skillData.SKILL_MAP[sids[j]]) continue;
        const r = bySkill[sids[j]];
        if (!r || typeof r !== 'object') continue;
        entry[sids[j]] = {
          score: Math.floor(num(r.score, 0)),
          grade: typeof r.grade === 'string' ? r.grade.slice(0, 2) : 'C',
          at: num(r.at, 0),
        };
      }
      base.duelRecords[rid] = entry;
    }
  }
  // 关掉的阶段新法：缺省即空（老档、以及从没关过的人都是这个状态，等于全开）。
  // 不跟着升 SAVE_VERSION —— 它是「有就用、没有就空」的可选字段，
  // 老客户端读到新存档只会忽略它，不需要走迁移。
  if (raw.twists && typeof raw.twists === 'object') {
    const tids = Object.keys(raw.twists);
    for (let i = 0; i < tids.length; i += 1) {
      const id = tids[i];
      if (!skillData.SKILL_MAP[id] || !Array.isArray(raw.twists[id])) continue;
      base.twists[id] = raw.twists[id].filter(function (x) { return typeof x === 'string'; }).slice(0, 8);
    }
  }
  if (Array.isArray(raw.titles)) base.titles = raw.titles.filter(function (x) { return typeof x === 'string'; });
  // 发放记账只认当前在架的礼包 id：老档里可能留着已经下线的 id，没必要一直带着；
  // 反过来，在架的 id 一旦读进来就必须留住——它决定这笔钱还会不会再发一次。
  if (raw.gifts && typeof raw.gifts === 'object') {
    for (let i = 0; i < economyData.GIFTS.length; i += 1) {
      const gid = economyData.GIFTS[i].id;
      if (raw.gifts[gid]) base.gifts[gid] = Math.floor(num(raw.gifts[gid], Date.now()));
    }
  }
  if (typeof raw.equippedTitle === 'string') base.equippedTitle = raw.equippedTitle;
  if (Array.isArray(raw.log)) base.log = raw.log.slice(0, 12);
  // 自创功法逐字段夹取：未知字段丢弃、脏数据夹到合法范围、日志只留最近 300 条。
  base.focus = focus.normalizeFocus(raw.focus);
  base.lastSeen = num(raw.lastSeen, Date.now());
  checkDaily(base);
  // 气海装不下的部分读档时一次夹平：旧版灵力没有上限，老档可能攒到几百点，
  // 直接显示「300 / 174」会让人以为出了 bug。这里只夹一次上限，不额外没收，
  // 之后「超出即散」的规则由 idlePending 与闭关结算接管。
  const cap = qiCap(base);
  if (base.resources.qi > cap) base.resources.qi = cap;
  return base;
}

// 发一次性礼包。幂等：发过就跳过，所以可以放心地挂在每次 settle 上。
// 为什么挂在 settle 而不是挂在 normalizeState（读档）：
//   登录后 hydrate() 会拿云端那份**整个覆盖** state。若在读档里发，云端那份
//   （没有记账）每次冷启动都会被当成「没发过」，于是每次进来又加一千——
//   而下一轮 flush 把带记账的档写回云端时，这一千也跟着变真，等于重开一次赚一次。
//   挂在 settle 上，state 已经是最终那份（本地 / 云端 / 导入都收敛完了），发完即刻落盘，
//   下一秒的 flush 会把记账一起写回云端，之后任何一台设备都不会再发。
function grantGifts(state) {
  if (!state || !state.resources) return null;
  if (!state.gifts || typeof state.gifts !== 'object') state.gifts = {};
  const got = [];
  for (let i = 0; i < economyData.GIFTS.length; i += 1) {
    const g = economyData.GIFTS[i];
    if (!g || !g.id || state.gifts[g.id]) continue;
    const stone = Math.max(0, Math.floor(num(g.stone, 0)));
    state.resources.stone = Math.floor(num(state.resources.stone, 0)) + stone;
    // 时间戳只用来留痕与排查「这笔钱什么时候来的」，不参与任何判定。
    state.gifts[g.id] = Date.now();
    addLog(state, '开山礼：灵石 +' + stone + '（全服一份，只此一次）', 'gift');
    got.push({ id: g.id, stone: stone });
  }
  if (!got.length) return null;
  let total = 0;
  for (let i = 0; i < got.length; i += 1) total += got[i].stone;
  return { items: got, stone: total };
}

function load() {
  const raw = readStorage(STORAGE_KEY);
  if (!raw) return createNewState();
  return normalizeState(raw);
}

function save(state) {
  // 这里**不许**把 lastSeen 写成 now。它是「上次结算闭关的时间」，不是「上次存档的时间」：
  // 存档每改一次都发生（领份例、换门、参悟结算…），写成 now 等于把闭关时长一次次抹掉。
  // 真机上的表现是：明明挂了三小时，弹窗报「灵力 +90」，关掉弹窗还是 0——
  // 因为 store.init() 存过一次档，hydrate() 又用云端那份（lastSeen 更旧但 qi 也没涨）覆盖回来。
  // lastSeen 只在 settleOffline() 里推进（结算即归零），这是它唯一的写入点。
  writeStorage(STORAGE_KEY, state);
  return state;
}

function addLog(state, text, kind) {
  state.log.unshift({ text: text, kind: kind || 'normal', at: Date.now() });
  if (state.log.length > 12) state.log.length = 12;
}


function checkDaily(state) {
  const key = todayKey(Date.now());
  // 单调日历：设备时间被调回过去时不重置，避免把已领过的份例再领一次。
  // 只在日期真正前进时才开启新的一天。
  // 注意：跨设备时钟超前会把日期顶到未来、看起来像「份例锁死」，但这是
  // 防改钟重领的代价，属口径决策，不能在这里单方面改成「未来就重置」。
  if (key <= state.daily.date) return;
  state.daily.date = key;
  state.daily.count = 0;
  state.daily.claimed = false;
  // 切磋灵石的逐场衰减按「当日第几场」算，跨天归零——灵脉第二天又满了。
  state.daily.battleWins = 0;
  // 今日三课的奖励也是跨天重置：没做完的第二天照常能重新做，不累积、不惩罚。
  state.daily.questClaimed = false;
  // 破记录的当日灵脉次数独立计数：它压自己的奖励，不混进切磋胜场白送三课进度。
  state.daily.duelWins = 0;
}
module.exports = {
  addLog: addLog,
  checkDaily: checkDaily,
  createNewState: createNewState,
  grantGifts: grantGifts,
  load: load,
  migrateState: migrateState,
  normalizeState: normalizeState,
  num: num,
  save: save,
};
