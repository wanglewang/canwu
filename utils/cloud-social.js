'use strict';

// 榜单与头像：复用 app 里唯一的 cloud 客户端，不另建连接。
// canwu_scores 的 RLS 是「所有人可读、仅本人可写」，所以榜单里的每行都是别的账号真实上传的战绩。
// 头像落在云存储 users/<uid>/ 下，显示时换短期签名 URL；小程序 SDK 不支持 storage.download，
// 所以这里不尝试下载文件，签名 URL 拿不到就回退到 CSS 道相。

const { cloud } = require('./cloud.js');
const engine = require('./game.js');
const worldData = require('../data/world.js');
const skillData = require('../data/skills.js');

const SCORE_TABLE = 'canwu_scores';
const SCORE_COLS = 'owner_id,role_name,portrait,realm_index,power,battle_payload,updated_at';
const PUBLISH_INTERVAL_MS = 30000;
// 榜单读前 20，这一个数同时决定「距榜尾还差多少」的文案，不许在页面里再写一遍。
const RANK_LIMIT = 20;
// 多维度榜单要在同一批行里重排，取回的行数得比页上显示的多一截。
// 云表只能按战力这一列排序——battle_payload 是 jsonb，SDK 的 order 不认内部路径。
// 所以类别档与功法档是在「战力前 50」这批人里重排，不是全服扫描。
// 战力低但专精一门的人确实会漏掉，这不是「同源所以覆盖得住」，说明页已如实告知玩家。
const BOARD_FETCH_LIMIT = 50;
// 榜单三个维度：战力、类别进展、单门功法进展。
// 顺序就是页面切换的顺序，也是 rankBoard 认的唯一列名，不许页面另写一套。
const RANK_DIMENSIONS = ['power', 'category', 'skill'];

let lastPublishAt = 0;

async function sessionUser() {
  try {
    const result = await cloud.auth.getSession();
    if (result && !result.error && result.data) return result.data.user || null;
  } catch (e) { /* 网络异常等同未登录 */ }
  return null;
}

function realmNameOf(index) {
  const realms = worldData.getWorld('xian').realms;
  return realms[index] ? realms[index].name : '未知境界';
}

// 榜单要按功法进展排名，战绩行就得带上每门走通了几关。
// 字段名用 id 不用正名：改名不动 id（NAME_RULE），榜上历史行照样对得上。
// 只上传已走通的关数这一个整数，不带评级与得分——那些是局内事，榜只比进展。
function progressOf(state) {
  const out = {};
  const skills = state.skills || {};
  for (let i = 0; i < skillData.SKILLS.length; i += 1) {
    const id = skillData.SKILLS[i].id;
    const rec = skills[id];
    out[id] = rec ? Math.max(0, Math.floor(Number(rec.cleared) || 0)) : 0;
  }
  return out;
}

// 竞技要比「对方这门的记录」，所以战绩行也带一份精简的 records：
// 每门只留评级与分数，去掉时间戳——榜上不需要知道对方哪天打的。
function recordsOf(state) {
  const out = {};
  const src = state.records || {};
  for (let i = 0; i < skillData.SKILLS.length; i += 1) {
    const id = skillData.SKILLS[i].id;
    const r = src[id];
    if (!r) continue;
    out[id] = {
      grade: typeof r.grade === 'string' ? r.grade.slice(0, 2) : 'C',
      score: Math.max(0, Math.floor(Number(r.score) || 0)),
    };
  }
  return out;
}

function scoreRowOf(state) {
  const power = engine.computePower(state);
  return {
    role_name: String(state.roleName || '无名道友').slice(0, 12),
    portrait: Math.floor(Number(state.portrait) || 0) % 6,
    realm_index: Math.floor(Number(state.realmIndex) || 0),
    power: power,
    battle_payload: {
      code: engine.battleCode(state),
      power: power,
      progress: progressOf(state),
      records: recordsOf(state),
    },
  };
}

// 上传自己的战绩。owner_id 由数据库 DEFAULT 填充，前端不传，避免伪造他人成绩。
async function publishScore(state, force) {
  const now = Date.now();
  if (!force && now - lastPublishAt < PUBLISH_INTERVAL_MS) return { ok: true, skipped: true };
  const user = await sessionUser();
  if (!user || !user.id) return { ok: false, message: '请先登录' };

  const row = scoreRowOf(state);
  let result;
  try {
    const found = await cloud.database.from(SCORE_TABLE)
      .select('id')
      .eq('owner_id', user.id)
      .limit(1);
    if (found && found.error) return { ok: false, message: found.error.message || '榜单读取失败' };
    const existing = found && Array.isArray(found.data) ? found.data : [];
    if (existing.length > 0) {
      result = await cloud.database.from(SCORE_TABLE)
        .update(row)
        .eq('id', existing[0].id)
        .select('id');
      if (result && result.error) return { ok: false, message: result.error.message || '战绩更新失败' };
      if (!result || !Array.isArray(result.data) || result.data.length === 0) {
        return { ok: false, message: '战绩更新失败：无权修改这一行' };
      }
    } else {
      result = await cloud.database.from(SCORE_TABLE).insert(row).select('id');
      if (result && result.error) {
        if (result.error.code === '23505') return { ok: true, retried: true };
        return { ok: false, message: result.error.message || '战绩上传失败' };
      }
    }
  } catch (e) {
    return { ok: false, message: '榜单连接失败，请检查网络' };
  }
  lastPublishAt = now;
  return { ok: true, skipped: false };
}

async function listScores(limit) {
  const user = await sessionUser();
  let result;
  try {
    result = await cloud.database.from(SCORE_TABLE)
      .select(SCORE_COLS)
      .order('power', { ascending: false })
      .limit(Math.min(Math.max(Number(limit) || 20, 1), BOARD_FETCH_LIMIT));
  } catch (e) {
    return { ok: false, rows: [], message: '榜单连接失败，请检查网络' };
  }
  if (result && result.error) return { ok: false, rows: [], message: result.error.message || '榜单读取失败' };
  const rows = result && Array.isArray(result.data) ? result.data : [];
  const me = user && user.id ? user.id : '';
  return {
    ok: true,
    rows: rows.map(function (r, i) {
      const payload = r.battle_payload && typeof r.battle_payload === 'object' ? r.battle_payload : {};
      return {
        rank: i + 1,
        uid: r.owner_id,
        isMe: r.owner_id === me,
        name: r.role_name || '无名道友',
        portrait: Math.floor(Number(r.portrait) || 0) % 6,
        realmName: realmNameOf(Math.floor(Number(r.realm_index) || 0)),
        power: Math.floor(Number(r.power) || 0),
        // 老行没有 progress / records：给空表，各维度把它当 0，不至于渲染成 undefined。
        progress: payload.progress && typeof payload.progress === 'object' ? payload.progress : {},
        records: payload.records && typeof payload.records === 'object' ? payload.records : {},
      };
    }),
    message: '',
  };
}

// 一次拿到「我的战绩已上榜 + 完整榜单」，供仙门切磋页与仙榜页调用。
// 取回 BOARD_FETCH_LIMIT 行：战力榜页自己截前 20，其余维度在同一批行里重排。
async function refreshBoard(state, force) {
  const published = await publishScore(state, force);
  const board = await listScores(BOARD_FETCH_LIMIT);
  return { published: published, board: board };
}

// ---------------------------------------------------------------- 多维度排名
// 战力是共用的那把尺子（战力高通常是因为功法走得深），但玩家想看的常常是
// 「这门谁走得最远」。三档维度共用同一批行数，只在客户端重排、重编号次，
// 不为每个维度多查一次库——榜单规模很小，这点排序开销比一次网络往返便宜得多。

// 单行的维度值。option 是功法 id 或类别名，由页面传进来。
// 类别取「该类各门关数之和」：练一门阵法与练两门阵法都算这一类的进展，
// 不取最大值——那样练满一门的人永远压着博览群书的人，与「修士靠一类手段修行」的口径不合。
function metricOf(row, dimension, option) {
  const progress = row && row.progress && typeof row.progress === 'object' ? row.progress : {};
  if (dimension === 'skill') {
    return Math.max(0, Math.floor(Number(progress[option]) || 0));
  }
  if (dimension === 'category') {
    let sum = 0;
    for (let i = 0; i < skillData.SKILLS.length; i += 1) {
      const s = skillData.SKILLS[i];
      if (s.type !== option) continue;
      sum += Math.max(0, Math.floor(Number(progress[s.id]) || 0));
    }
    return sum;
  }
  return Math.max(0, Math.floor(Number(row && row.power) || 0));
}

// 按维度重排并重编号次。返回新数组，不改传入的 rows——主页与切磋页读的是同一份，
// 在那里改序会让「我的战力名次」跟着榜单页的切换乱跳。
// 同值时用战力兜底，保证排序稳定：两人关卡一样时，战力高的排在前面。
// 不拿原 rank 兜底——那是 listScores 给的输入，随调用方传什么而变；
// power 是这一行自带的量，与维度口径无关，做第二排序键更稳。
function rankBoard(rows, dimension, option) {
  if (!Array.isArray(rows)) return [];
  const dim = RANK_DIMENSIONS.indexOf(dimension) >= 0 ? dimension : 'power';
  const sorted = rows.slice().sort(function (a, b) {
    const gap = metricOf(b, dim, option) - metricOf(a, dim, option);
    return gap !== 0 ? gap : (Number(b.power) || 0) - (Number(a.power) || 0);
  });
  return sorted.map(function (r, i) {
    const copy = Object.assign({}, r);
    copy.rank = i + 1;
    copy.metric = metricOf(r, dim, option);
    copy.isMe = !!r.isMe;
    return copy;
  });
}

// 页面上的维度切换项：战力是固定的前一项，类别与功法从真源读，不写死门数。
function rankOptions() {
  const categories = [];
  const skills = [];
  for (let i = 0; i < skillData.SKILLS.length; i += 1) {
    const s = skillData.SKILLS[i];
    if (categories.indexOf(s.type) < 0) categories.push(s.type);
    skills.push({ id: s.id, name: s.name, type: s.type });
  }
  return { categories: categories, skills: skills };
}

// 我在榜上的名次：只在已读到的 rows 里找，不另发一次查询。
// 仙榜页与主页共用这一把尺子，各自写循环必然会出现「一页有名次一页没有」。
function myRankOf(rows) {
  if (!Array.isArray(rows)) return 0;
  for (let i = 0; i < rows.length; i += 1) {
    if (rows[i].isMe) return Number(rows[i].rank) || 0;
  }
  return 0;
}

// 没上榜时离榜尾还差几战力：读最后一行（榜单按 power 降序），
// 不为了一个差价去查全服总人数——那既慢，也没有给玩家更多信息。
function rankGapOf(rows, myPower) {
  if (!Array.isArray(rows) || rows.length === 0) return 0;
  if (myRankOf(rows) > 0) return 0;
  const last = Number(rows[rows.length - 1].power) || 0;
  return Math.max(0, last + 1 - Math.floor(Number(myPower) || 0));
}

// 挑一个战力最接近、且不是自己的真实玩家作为对手；榜单不足时返回 null 由页面回退 NPC。
function pickRival(rows, myUid, myPower) {
  if (!Array.isArray(rows)) return null;
  let best = null;
  let bestGap = Infinity;
  for (let i = 0; i < rows.length; i += 1) {
    const r = rows[i];
    if (r.isMe || (myUid && r.uid === myUid)) continue;
    const gap = Math.abs(r.power - myPower);
    if (gap < bestGap) { bestGap = gap; best = r; }
  }
  return best;
}

module.exports = {
  sessionUser: sessionUser,
  publishScore: publishScore,
  listScores: listScores,
  refreshBoard: refreshBoard,
  myRankOf: myRankOf,
  rankGapOf: rankGapOf,
  RANK_LIMIT: RANK_LIMIT,
  pickRival: pickRival,
  realmNameOf: realmNameOf,
  metricOf: metricOf,
  rankBoard: rankBoard,
  rankOptions: rankOptions,
  RANK_DIMENSIONS: RANK_DIMENSIONS,
  BOARD_FETCH_LIMIT: BOARD_FETCH_LIMIT,
};
