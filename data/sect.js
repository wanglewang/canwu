'use strict';

// 宗门道统与等级门槛的唯一数据源。阶段 1/6 只落道统分值表。
// 分值真源：docs/specs/spec/系统设计/21-sect.md §3；两个上限口径见
// docs/specs/plan/10-sect-closure.md §3.1：判定池 2502（不含洞天 40）、展示总量 2542。
// 每一项都是「首次越过段界 / 首次破境 / 首次战胜 / 首次走通」型，重复行为增量为零。

const DAO = {
  // 键与 data/levels.js 的 STAGES 一一对应，段界取 STAGE_GATES = [10, 50, 200, 500, 1000]
  skill: { entry: 2, minor: 6, major: 18, full: 45, perfect: 100 },
  // 下标 = 目标境界位 - 1（筑基 / 金丹 / 元婴），下标 0 的炼气无分
  realm: [20, 40, 70],
  // 三处既有秘境 + 五级终局秘境「洞天」；m4 只在五级可达，不进五级判定池
  secret: { m1: 4, m2: 10, m3: 20, m4: 40 },
  // 七位对手首次战胜，按战力由低到高
  opponent: { zhaoyan: 3, zhouchu: 6, qingli: 9, liuhan: 13, puppet: 18, xueshou: 26, xuanzhen: 40 },
};

module.exports = { DAO: DAO };
