'use strict';

// 跨页传参的唯一出入口。tab 页不能带 query，switchTab 只能先把参数暂存一次；
// 子页深链（分享卡 / 手工链接）缺参时也要有兜底。这两件事此前散落在各页直写
// getApp().globalData——谁写、谁读、什么时候清，全靠注释约定（2026-11 架构整改收拢）。
//
// 两种语义分开：
//   · lastSkillId —— 常驻兜底：上次对着练的是哪一门。背包、主页吸底、换门三处写，
//     参悟页没带 ?skillId 时读它。不清除（下一次进参悟页仍要兜得住）。
//   · skillsTab —— 一次性传参：别处想让玩家落在背包的哪个分区（'skills' 功法 / 'items' 其他物品），
//     切过去前写一次，背包 onShow 读完即清，免得下次再进还停在那儿。
//
// 存储仍挂 globalData（小程序冷启动即重置，正合「本次会话」的语义），
// 但页面一律走这里，不再各处直写字段名。

function gd() {
  const app = getApp();
  return (app && app.globalData) || {};
}

// 常驻兜底：记「上次对着练的那一门」。
function setLastSkill(id) { gd().lastSkillId = id || ''; }
function lastSkill() { return gd().lastSkillId || ''; }

// 参悟页认门：query 优先，缺参用上次那门兜底。
function skillIdOf(query) {
  return (query && query.skillId) || lastSkill() || '';
}

// 一次性传参：发起破记录切磋前先写好对手那一关的信息，参悟页 onLoad 读完即清。
// 走 globalData 而不是 query：竞技参数里有对方关号与分数，拼在 URL 上既长又难看，
// 而且从分享深链进来时这些参数就不该生效（那是回放，不是同一次挑战）。
function setDuel(duel) {
  const g = gd();
  g.duel = duel && duel.rivalId ? {
    rivalId: String(duel.rivalId).slice(0, 32),
    rivalName: String(duel.rivalName || '道友').slice(0, 12),
    skillId: String(duel.skillId || ''),
    level: Math.max(1, Math.floor(Number(duel.level) || 1)),
    score: Math.max(0, Math.floor(Number(duel.score) || 0)),
  } : null;
}

function takeDuel() {
  const g = gd();
  const d = g.duel;
  g.duel = null;   // 读完即清：回准备屏再来一局，不该还挂在竞技模式里
  return d || null;
}

// 一次性传参：切到背包前先写去向，背包 takeSkillsTab() 读完即清。
function setSkillsTab(tab) { gd().skillsTab = tab || ''; }
function takeSkillsTab() {
  const g = gd();
  const want = g.skillsTab;
  if (want === 'skills' || want === 'items') {
    g.skillsTab = '';
    return want;
  }
  return '';
}

module.exports = {
  setLastSkill: setLastSkill,
  lastSkill: lastSkill,
  skillIdOf: skillIdOf,
  setDuel: setDuel,
  takeDuel: takeDuel,
  setSkillsTab: setSkillsTab,
  takeSkillsTab: takeSkillsTab,
};
