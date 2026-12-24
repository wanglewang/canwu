'use strict';

// 道统计算（阶段 1/6）：纯函数 score(state)，只读三个既有存档字段：
//   skills[*].cleared（经 practiceData.clearedOf 夹取到 0–1000）
//   realmIndex（夹取到 0–3，对应炼气 / 筑基 / 金丹 / 元婴）
//   defeated（去重后只认 DAO 中已知 id）
// 不读 resources，不写 state，不落盘，也不另立账本。
// 全部里程碑靠「阈值跨越」判定，首次与重复天然同价，重复行为增量为零。

const levelData = require('../../data/levels.js');
const practiceData = require('../../data/practice.js');
const skillData = require('../../data/skills.js');
const sectData = require('../../data/sect.js');

const DAO = sectData.DAO;
const TIER_KEYS = ['entry', 'minor', 'major', 'full', 'perfect'];
const TIER_GATES = levelData.STAGE_GATES; // [10, 50, 200, 500, 1000]
const REALM_KEYS = ['zhuji', 'jindan', 'yuanying'];

function clampInt(v, lo, hi) {
  const n = Math.floor(Number(v) || 0);
  return Math.max(lo, Math.min(hi, n));
}

function daoItems(state) {
  if (!state || typeof state !== 'object') return [];
  const out = [];
  const skills = state.skills && typeof state.skills === 'object' ? state.skills : {};

  for (let i = 0; i < skillData.SKILLS.length; i += 1) {
    const id = skillData.SKILLS[i].id;
    const cleared = practiceData.clearedOf(skills[id]);
    for (let j = 0; j < TIER_KEYS.length; j += 1) {
      const tier = TIER_KEYS[j];
      if (cleared >= TIER_GATES[j]) {
        out.push({
          key: 'skill:' + id + ':' + tier,
          kind: 'skill',
          refId: id,
          tier: tier,
          points: DAO.skill[tier],
        });
      }
    }
  }

  const reached = clampInt(state.realmIndex, 0, DAO.realm.length);
  for (let i = 0; i < reached; i += 1) {
    out.push({
      key: 'realm:' + (i + 1),
      kind: 'realm',
      refId: 'realm:' + (i + 1),
      tier: REALM_KEYS[i],
      points: DAO.realm[i],
    });
  }

  if (Array.isArray(state.defeated)) {
    const seen = new Set();
    for (let i = 0; i < state.defeated.length; i += 1) {
      const id = state.defeated[i];
      if (typeof id === 'string') seen.add(id);
    }
    const secretIds = Object.keys(DAO.secret);
    for (let i = 0; i < secretIds.length; i += 1) {
      const id = secretIds[i];
      if (seen.has(id)) {
        out.push({ key: 'secret:' + id, kind: 'secret', refId: id, tier: 'first', points: DAO.secret[id] });
      }
    }
    const oppIds = Object.keys(DAO.opponent);
    for (let i = 0; i < oppIds.length; i += 1) {
      const id = oppIds[i];
      if (seen.has(id)) {
        out.push({ key: 'npc:' + id, kind: 'opponent', refId: id, tier: 'first', points: DAO.opponent[id] });
      }
    }
  }
  return out;
}

function daoScore(state) {
  const items = daoItems(state);
  let total = 0;
  for (let i = 0; i < items.length; i += 1) total += items[i].points;
  return total;
}

module.exports = { daoItems: daoItems, daoScore: daoScore };
