'use strict';

// 视觉标准唯一真源：四支主题色板、动效预算、结算分镜。舞台色归 styles/scene.wxss 与 tokens.wxss。
// 色板只有四支——兵刃 / 心法 / 丹道（赤金）/ 阵法；功法类别有十六种，
// 多族共用一支，映射见下方 FAMILY_OF。原「符箓」一类已随功法归类调整撤掉：
// 那门改为阵法·洞微勘禁诀，色板归阵法；太虚照见诀是心法，归心法。
// 只被 pages/practice 与 styles/scene.wxss 消费；minigames/ 下一行都不许引用。
// 舞台固定深色（盘面要跳出来，台必须暗）；页面跟随系统深浅两套皮肤，
// 页面挂 .pg--imm 把 --c-* 映到 --c-imm-*；参悟页挂上 .pg--scene 时，
// 再由 styles/scene.wxss 把同一组令牌映射到「夜里的那一支」。
// 舞台与页面夜皮肤共用 tokens.wxss 的 --night-*，所以系统深色模式下两者同色、进局无硬切。

// 统一的是品质与骨架，不同的是母题、色彩、道具、动画与音色。
// 每类 = 主辉光 + 辅光 + 场景暗底；盘面永远是全场最高对比。
const FAMILIES = {
  // key 只是内部标识，不对外显示；刀法与剑法共用这一类青蓝锋芒色板。
  sword: {
    key: 'sword', name: '兵刃', glow: '#6FD4E8', deep: '#2B7FA8', well: '#0D202B',
    motif: '山门 · 锋芒 · 刃痕',
  },
  mind: {
    key: 'mind', name: '心法', glow: '#A8E6CF', deep: '#3D8C74', well: '#0D2420',
    motif: '经脉 · 呼吸光环',
  },
  alchemy: {
    key: 'alchemy', name: '丹道', glow: '#F0A35C', deep: '#B4453C', well: '#291713',
    motif: '丹炉 · 灵液 · 火',
  },
  array: {
    key: 'array', name: '阵法', glow: '#B39CE8', deep: '#6F5B9E', well: '#191628',
    motif: '阵盘 · 灯阵 · 五行环',
  },
};

const FAMILY_OF = {
  forge: 'sword',
  recite: 'mind', absorb: 'mind',
  // 洞微勘禁诀练的是格盘推演，不是画符，色板归阵法；太虚照见诀是心法，归心法。
  tanlei: 'array', seal: 'mind',
  arrayEye: 'array',
  // 三套经典盘面按各自主题的色相归支：契纹青蓝归兵刃，垒石土褐归赤金，灵畦青绿归心法。
  // 少一行不会报错——stageTheme 会静默落到 sword 兜底，于是场景辉光与盘面各说各话。
  linkpair: 'sword', stackstone: 'alchemy', harvest: 'mind',
  // 经典盘面按「修士靠什么手段」归门类，但视觉族只有四支，多族共用一支：
  // 填数 / 让路 / 推箱归阵法色板（「神识」「机关」两族也用它）；
  // 毫厘 / 辨魁归心法色板；叠元归丹道那一支暖色——它现在就是丹道门类。
  // 少一行不会报错，只会静默落到 sword 兜底，于是场景辉光与盘面各说各话。
  shudu: 'array', rongdao: 'array', tuisuo: 'array',
  shumu: 'mind', zeda: 'mind', heyuan: 'alchemy',
  breakthrough: 'alchemy',
};

// 样板阶段只给刀法·开锋破军诀开沉浸舞台。真机验过再逐个放开，避免一次改十套、方向错了全废。
const ENABLED = { forge: true };

// 低端机红线：粒子与循环动画有上限，所有动画只动 transform / opacity。
// 两套粒子预算（2026-11）：
//   · DOM 回退档（particles / particleCap / sparkDots）：canvas 建不起来时才走，每粒一个 view 节点，
//     上限仍是 12——这条线不动；
//   · canvas 档（canvas）：一层 type="2d" 画布，一个节点，粒子数按机型分三档。
//     画布只在有粒子活着的那几百毫秒里跑帧，空了就停——它仍然不是常驻循环动画。
const MOTION = {
  particles: 8,
  particleCap: 12,
  loops: 3,
  hitMs: 180,
  missMs: 120,
  slashMs: 260,
  blurMax: 12,
  cloudSec: 18,
  qiSec: 12,
  // 收牌迸溅：一处几粒、飞多远、活多久。颜色跟着「被收走的那张牌」走，
  // 所以同色只收同色，盘面上不会混出一团杂色。
  sparkDots: 6,
  sparkDist: 148,
  sparkMs: 500,
  // canvas 粒子层的总粒子上限（同时在场的所有粒子，含环与拖尾）。
  // 低档机 24 粒够表达「崩开一团」，中档 60 粒能画出带拖尾的斩光与两层冲击环，
  // 高档 120 粒给连锁与结算的星爆。一帧 120 次 arc 在 2d 画布上是毫秒级。
  canvas: { low: 24, mid: 60, high: 120 },
};

// 机型分档：canvas 粒子上限按它取。
// 输入是 wx.getDeviceInfo() 的结果（取不到就传 null，按中档走——Node 测试与开发工具都在这条路上）。
// benchmarkLevel 是安卓按机型给的性能等级（-2 / -1 未知，0–50 越大越强）；iOS 与开发者工具恒为 -1，
// 不是「低」，是「不知道」——iOS 机型性能分布窄，按高档走；未知平台一律中档，不冒进也不自废。
function qualityOf(info) {
  if (!info || typeof info !== 'object') return 'mid';
  const platform = String(info.platform || '').toLowerCase();
  if (platform === 'ios' || platform === 'mac' || platform === 'devtools') return 'high';
  const lvl = typeof info.benchmarkLevel === 'number' ? info.benchmarkLevel : -1;
  if (lvl < 0) return 'mid';
  if (lvl <= 15) return 'low';
  if (lvl <= 35) return 'mid';
  return 'high';
}

function canvasCapOf(quality) {
  const q = MOTION.canvas[quality] ? quality : 'mid';
  return MOTION.canvas[q];
}

// 粒子层的三支通用色：不归任何一族、也不进 wxss（画布上的粒子没有 CSS 可挂）。
// 金招的金取阵法 / 藤黄那一支的柔版；起手白闪是暖白，不是纯白（纯白在墨玉台上会「炸」）；
// 失误的墨取夜底那支深墨，故意比台面还暗，用普通合成画——它要「冷」一下，不要「亮」一下。
// cold 是「连收断掉」那一拍的冷色：比 ink 亮一档（墨玉台上 ink 看不见），
// 比纹色低饱和（不能读成某一种纹的反馈）。它是状态色，不绑任何一族图案。
const FX = { gold: '#e6cd8a', warm: '#fff6dc', ink: '#2b2a2e', cold: '#7f9aa8' };

// 灵纹牌的主色（顺序 = crest--N 的顺序）。盘面迸溅取这一张表：
// 图案是图片，颜色取不到，只能在这里登记一次；改图时跟着改这里。
//
// 二十六格 = 果器八格 + 三套主题各六格（甜点 / 海洋 / 灵兽）。长度必须与图同长，
// scripts/gen-crest.js 跑完会核一次，不等就报错 —— 迸溅色按 crest 序号取，
// 两处错一格就会把「茶」的颜色溅到「果」上，而且界面上看不出来是哪一步错的。
const CREST_HUE = [
  '#c8483c', // 1 灵果
  '#a8bf5a', // 2 灵梨
  '#7a5aa8', // 3 灵珠
  '#ef93a8', // 4 灵桃（桃身 #f79cb0：迸溅色跟图案同相，别让它跳成另一个粉）
  '#e08a3c', // 5 灵橘
  '#5a8fa8', // 6 茶盏
  '#c9a24a', // 7 灵葫
  '#a86a4a', // 8 灵芝
  '#f4a6be', // 9 甜点 · 马卡龙（圆润）
  '#f7e3bd', // 10 甜点 · 方蛋糕（方框）
  '#d9a05f', // 11 甜点 · 冰淇淋（伞锥）
  '#f4a6be', // 12 甜点 · 棒棒糖（竖长）
  '#f7d060', // 13 甜点 · 糖豆（成簇）
  '#f091ae', // 14 甜点 · 糖果（带尖）
  '#8ec9e0', // 15 海洋 · 河豚（圆润）
  '#f08a7a', // 16 海洋 · 螃蟹（方框）
  '#e8a8bb', // 17 海洋 · 水母（伞锥）
  '#7ac09a', // 18 海洋 · 鱿鱼（竖长）
  '#d96b5c', // 19 海洋 · 珊瑚（成簇）
  '#f5a05a', // 20 海洋 · 海星（带尖）
  '#e8c08a', // 21 灵兽 · 金蟾（圆润）
  '#7ac09a', // 22 灵兽 · 玄龟（方框）
  '#5fa8c8', // 23 灵兽 · 孔雀（伞锥）
  '#e6edf2', // 24 灵兽 · 白鹤（竖长）
  '#b06a45', // 25 灵兽 · 刺猬（成簇）
  '#cf9d63', // 26 灵兽 · 灵鹿（带尖）
];

// 结算五段：暗场 → 评级落定 → 关卡进度条 → 奖励逐条 → 按钮淡入。
// S/A 满演出；B/C/F 压到 900ms，一局才十几秒，不让人天天等演出。
const SETTLE = {
  full: [0, 300, 700, 1200, 1800],
  short: [0, 150, 350, 600, 900],
  fullGrades: ['S', 'A'],
};

function isOn(themeKey) {
  return !!ENABLED[themeKey];
}

function stageOf(themeKey) {
  const f = FAMILIES[FAMILY_OF[themeKey] || 'sword'];
  return {
    family: f.key,
    familyName: f.name,
    glow: f.glow,
    deep: f.deep,
    well: f.well,
    motif: f.motif,
    on: isOn(themeKey),
  };
}

function settleTimeline(grade) {
  const full = SETTLE.fullGrades.indexOf(grade) >= 0;
  return (full ? SETTLE.full : SETTLE.short).slice();
}

module.exports = {
  FAMILIES: FAMILIES,
  FAMILY_OF: FAMILY_OF,
  ENABLED: ENABLED,
  MOTION: MOTION,
  CREST_HUE: CREST_HUE,
  SETTLE: SETTLE,
  isOn: isOn,
  stageOf: stageOf,
  settleTimeline: settleTimeline,
  qualityOf: qualityOf,
  canvasCapOf: canvasCapOf,
  FX: FX,
};
