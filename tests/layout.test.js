'use strict';

// 布局与按钮约定常驻断言：零依赖，直接 node tests/layout.test.js 即可跑。
// 目标是把「按钮位置/层级」这类容易在后续迭代中被改回去的约定固化下来。
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.join(__dirname, '..');
let passed = 0;

function check(name, fn) {
  fn();
  passed += 1;
  console.log('OK  ' + name);
}

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

// 读回 assets/crest.png 的 RGBA 像素（8 位、filter 0–4），用来量真实图而不是只读源码锚点。
function decodePng(file) {
  const buf = fs.readFileSync(file);
  let w = 0;
  let h = 0;
  const idat = [];
  let off = 8;
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); }
    if (type === 'IDAT') idat.push(data);
    off += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = w * 4;
  const out = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y += 1) {
    const f = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let i = 0; i < stride; i += 1) {
      const a = i >= 4 ? out[y * stride + i - 4] : 0;
      const b = y > 0 ? out[(y - 1) * stride + i] : 0;
      const c = (i >= 4 && y > 0) ? out[(y - 1) * stride + i - 4] : 0;
      let v = line[i];
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) {
        const pp = a + b - c;
        const pa = Math.abs(pp - a);
        const pb = Math.abs(pp - b);
        const pc = Math.abs(pp - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      out[y * stride + i] = v & 255;
    }
  }
  return { w: w, h: h, data: out };
}

// 内核源码：2026-11 起拆到 utils/game/ 下（state / profs / idle / settle / battle / realm / view）。
// 读内核源码的断言一律走这里——只读门面 utils/game.js 的话，
// 正向断言会报红（还算好），负向断言（「不许再出现 xxx」）会静默通过，闸门等于被拆掉。
function readEngine() {
  const dir = path.join(ROOT, 'utils', 'game');
  if (!fs.existsSync(dir)) return read('utils/game.js');
  return fs.readdirSync(dir)
    .filter(function (f) { return f.endsWith('.js'); })
    .map(function (f) { return fs.readFileSync(path.join(dir, f), 'utf8'); })
    .join('\n');
}
// 参悟页同理（2026-11 起拆出 settle-view / fx-layer / level-picker）：
// 读参悟页逻辑的断言一律走这里，不然搬一次函数就红一次，红的还不是代码。
function readPracticePage() {
  const dir = path.join(ROOT, 'pages', 'practice');
  return fs.readdirSync(dir)
    .filter(function (f) { return f.endsWith('.js'); })
    .map(function (f) { return fs.readFileSync(path.join(dir, f), 'utf8'); })
    .join('\n');
}

function pageFiles(ext) {
  const out = [];
  const dir = path.join(ROOT, 'pages');
  for (const d of fs.readdirSync(dir)) {
    const f = path.join(dir, d, d + ext);
    if (fs.existsSync(f)) out.push({ name: d, rel: 'pages/' + d + '/' + d + ext });
  }
  return out;
}

function walkWxml(dirRel) {
  const out = [];
  const dir = path.join(ROOT, dirRel);
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = dirRel + '/' + entry.name;
    if (entry.isDirectory()) out.push(...walkWxml(rel));
    else if (entry.name.endsWith('.wxml')) out.push(rel);
  }
  return out;
}

const WXML = walkWxml('pages').concat(walkWxml('components'));

check('所有 wxml 的主要标签都配平', function () {
  for (const rel of WXML) {
    const s = read(rel);
    for (const tag of ['view', 'block', 'button', 'text']) {
      const open = (s.match(new RegExp('<' + tag + '(?=[\\s>])', 'g')) || []).length;
      const self = (s.match(new RegExp('<' + tag + '[^>]*/>', 'g')) || []).length;
      const close = (s.match(new RegExp('</' + tag + '>', 'g')) || []).length;
      assert.strictEqual(open - self, close, rel + ' 的 <' + tag + '> 未配平');
    }
  }
});

check('每个页面绑定的事件处理方法都在同名 js 里有定义', function () {
  const re = /bind(?:tap|longpress|input|chooseavatar|touchstart|touchend|touchcancel|signedin)="([A-Za-z_$][\w$]*)"/g;
  for (const p of pageFiles('.wxml')) {
    const wxml = read(p.rel);
    const js = read(p.rel.replace(/\.wxml$/, '.js'));
    const names = [...new Set([...wxml.matchAll(re)].map(function (m) { return m[1]; }))];
    for (const n of names) {
      const defined = new RegExp('(^|[^\\w])' + n.replace(/\$/g, '\\$') + '\\s*[:(]', 'm').test(js);
      assert.ok(defined, p.rel + ' 绑定了 ' + n + '，但 js 中找不到该方法');
    }
  }
});

check('宗门页只留画屏热区与执事堂弹层，不再挂参悟吸底条', function () {
  const s = read('pages/index/index.wxml');
  assert.ok(!/sticky-bar/.test(s), '宗门页还挂着参悟吸底条');
  assert.ok(!/onQuickPractice/.test(s), '宗门页还留着「开始参悟」按钮');
  assert.ok(!/pg--with-bar/.test(s), '宗门页还替吸底条预留底部空间');
  assert.ok(!/bindtap="onGoBattle"/.test(s), '仍保留与 tabBar 重复的「去切磋」');
  assert.ok(!/>看道牒</.test(s), '仍保留与 tabBar 重复的「看道牒」');
});

// 信息载体：今日机缘是一桩叙事钩子，不是状态摘要。机缘行随日常四行住在宗门执事堂弹层里，
// 只留短信号入口，整段叙事放进按需唤起的弹窗；提示条同样降为弱小字，不再做成通知条。
// 这条守的是「摆放时机与载体」，和下面的禁词断言（句子怎么写）不是一层。
check('今日机缘叙事按需唤起，只住在执事堂弹层里；提示条是弱载体', function () {
  const wxml = read('pages/index/index.wxml');
  const js = read('pages/index/index.js');
  const css = read('pages/profile/profile.wxss');
  const chanceCard = read('data/world.js');

  // 机缘行只有标题、短信号与入口文案，不渲染 world.js 里的叙事原文。
  const row = (wxml.match(/<view wx:if="\{\{chance\}\}"[\s\S]*?<\/view>\s*<\/view>/) || [])[0] || '';
  assert.ok(row.length > 0 && /bindtap="onChance"/.test(row), '执事堂弹层里机缘入口行不存在');
  assert.ok(/chanceHint/.test(row), '机缘入口行没有短信号，可能又把叙事铺回去了');
  assert.ok(!/chance\.text/.test(row), '机缘叙事又常驻到机缘入口行了');
  // 叙事只在弹窗里出现一次，且弹窗由 showChance 控制、可关闭。
  assert.strictEqual((wxml.match(/\{\{chance\.text\}\}/g) || []).length, 1,
    '机缘叙事必须且只能在弹窗里出现一次');
  assert.ok(/wx:if="\{\{showChance && chance\}\}"/.test(wxml), '叙事弹窗没有独立的显示开关');
  assert.ok(/bindtap="onCloseChance"/.test(wxml), '叙事弹窗没有关闭入口');
  assert.ok(/DAILY_CHANCES\s*=\s*\[[\s\S]*?text:/.test(chanceCard), '机缘叙事的真源丢了');

  // onChance 只开弹窗，落页由 onChanceGo 承担；两步分开才不会「读了文字就直接跳走」。
  const start = js.indexOf('onChance: function');
  const open = js.slice(start, js.indexOf('onCloseChance: function', start));
  assert.ok(start >= 0 && /showChance: true/.test(open) && !/switchTab|navigateTo|openTile/.test(open),
    '点机缘入口应当只开弹窗，不能顺手跳页');
  assert.ok(/onChanceGo: function/.test(js) && /nav\.openTile/.test(js),
    '机缘弹窗缺少真正的落页动作');
  // 主页不再有机缘入口：叙事与入口都归执事堂一处。
  const profileWxml = read('pages/profile/profile.wxml');
  const profileJs = read('pages/profile/profile.js');
  assert.ok(!/onChance|showChance|chance/.test(profileWxml + profileJs),
    '主页又把机缘入口或叙事摆回来了');

  // 提示条：主页作用域把全局通知条的色底与左边框去掉，只留注脚色小字。
  const hint = (css.match(/\.pg--imm \.imm-hint \{[\s\S]*?\}/) || [])[0] || '';
  assert.ok(hint.length > 0, '主页没有覆盖提示条样式');
  assert.ok(/background:\s*none/.test(hint) && /border-left:\s*0/.test(hint),
    '提示条仍带通知条的色底或左边框');
  assert.ok(/var\(--c-imm-text-3\)/.test(hint), '提示条没有降为注脚色');
});

check('低频信息不占首屏：日志独立成页，诸界与设置以弹层看详情', function () {
  const index = read('pages/index/index.wxml');
  const profile = read('pages/profile/profile.wxml');
  const log = read('pages/log/log.wxml');
  assert.ok(!/onToggleWorld|worlds|修行记录/.test(index), '主页还留着日志 / 诸界长区块');
  assert.ok(/bindtap="openWorld"/.test(profile) && /wx:if="\{\{showWorld\}\}"/.test(profile), '人物页诸界不能点开弹层');
  assert.ok(/bindtap="onToggleWorld"/.test(log) && /wx:if="\{\{worldOpen\}\}"/.test(log), '日志页诸界不能折叠');
  assert.ok(/openWorld\s*:/.test(read('pages/profile/profile.js')));
  assert.ok(/onToggleWorld\s*:/.test(read('pages/log/log.js')));
  // 人物页低频区块全部改成弹层：成就 / 设置 / 诸界各有开启与关闭方法，不再在页面里展开面板。
  for (const fn of ['openAch', 'closeAch', 'openSettings', 'closeSettings', 'openWorld', 'closeWorld']) {
    assert.ok(new RegExp(fn + '\\s*:').test(read('pages/profile/profile.js')), '人物页缺弹层方法 ' + fn);
  }
  assert.ok(!/imm-rail__panel/.test(profile), '工具栏仍把面板展开在页面里');
  // 称号簿走身份卡称号行点开的弹层，不再切到称号页；人物页也不再留页面内折叠状态。
  assert.ok(/bindtap="openTitles"/.test(profile) && /wx:if="\{\{showTitles\}\}"/.test(profile),
    '人物页称号簿弹层入口缺失');
  assert.ok(/onEquipTitle/.test(profile), '称号弹层里没有佩戴/卸下');
  assert.ok(!/onGoTitles/.test(profile), '称号行仍在跳称号页');
  assert.ok(!/titlesOpen/.test(profile), '称号仍然埋在人物页折叠区里');
});

// 假断言比没有断言更坏：闸门是绿的，人却以为有人守着。这些坑都在真项目里出现过——
// 截取长度刚好漏掉目标、纯函数自己和自己比。
check('关键守卫不是恒真的：截取范围、对比对象都真的能分出对错', function () {
  const mini = read('tests/minigames.test.js');
  // 用字符串查找而不是再写一层套娃正则：那正是这些断言当初写软的原因。
  assert.ok(mini.indexOf('const rsh = src.slice(rshStart, rshEnd)') >= 0,
    '重排断言还在截固定字符数，刚好漏掉函数尾部的判负');
  assert.ok(mini.indexOf('assert.notDeepStrictEqual(other, first502,') >= 0,
    '劫变候选断言还是自己和自己比');
});

// globalData 里写了却没人读的字段，等于注释在说谎。lastSkillId 的兜底承诺过、
// 却只写不读；加了这条守卫，谁再删掉读取端就会红。
// 读写都收在 utils/nav-params.js 之后，断言分两层：参悟页必须经 skillIdOf 认门、
// skillIdOf 必须兜到 lastSkill()；并且任何页面都不再直写这两个字段（否则又是两处真源）。
check('globalData 的约定字段都有读取端，不是只写不读', function () {
  const app = read('app.js');
  const practice = readPracticePage();
  const navParams = read('utils/nav-params.js');
  assert.ok(app.indexOf('lastSkillId') >= 0, 'app.js 不再声明 lastSkillId');
  assert.ok(practice.indexOf('navParams.skillIdOf(query)') >= 0,
    '参悟页没经 navParams.skillIdOf 认门：分享深链缺 skillId 时没了兜底');
  assert.ok(/function skillIdOf\(query\)\s*\{\s*return \(query && query\.skillId\) \|\| lastSkill\(\)/.test(navParams),
    'navParams.skillIdOf 不再兜底到 lastSkill()');
  const pages = pageFiles('.js').map(function (p) { return p.rel; });
  for (const f of pages) {
    const src = read(f);
    assert.ok(src.indexOf('globalData.lastSkillId') < 0, f + ' 直写了 globalData.lastSkillId：应走 navParams.setLastSkill');
    assert.ok(src.indexOf('globalData.skillsTab') < 0, f + ' 直写了 globalData.skillsTab：应走 navParams.setSkillsTab / takeSkillsTab');
  }
});

// 引擎的 apply* 在「境界不够 / 灵石不够 / 功法未解锁」时返回 {ok:false,msg}，
// 没有结算字段。页面若直接读 r.buffMultiplier.toFixed 就会抛异常，玩家只看到空卡。
// 三个结算口都要先拦再构造 rv。
check('每次结算都拦住引擎的 ok:false，不读空结果的字段', function () {
  const js = readPracticePage();
  const guards = (js.match(/\.ok === false/g) || []).length;
  assert.ok(guards >= 3, '结算守卫不足 3 处（参悟 / 突破成功 / 突破失败），实际 ' + guards);
  const calls = (js.match(/engine\.apply(Practice|Breakthrough)\(/g) || []).length;
  assert.strictEqual(calls, 3, '结算调用点数量变了，守卫要跟着加');
});

// 境界门槛 / 超限 ×1.5 这些耗气修正口径已从准备屏撤走：
// 公式全文在说明页「段位 · 关卡 · 耗气」，加价结果在结算 notes 逐条给出。
// 反向守卫：准备页不再算、也不渲染，避免旧口径贴回首屏。
check('耗气修正口径收进说明页，准备页不算不渲染', function () {
  const js = readPracticePage();
  const wxml = read('pages/practice/practice.wxml');
  const help = read('data/help.js');
  assert.ok(js.indexOf('decayTip') < 0, '准备页又在算 decayTip：耗气修正该在说明页');
  assert.ok(wxml.indexOf('{{decayTip}}') < 0, 'decayTip 又贴回准备屏了');
  assert.ok(/境界超限（超可修上限时 ×1\.5）/.test(help), '说明页没写境界超限的修正口径');
});

// 突破结算的金按钮写「回洞府」=主页，但 onPrimary 走 onBack()：
// 从人物页 navigateTo 进来时栈深>1，navigateBack 回的是人物页，按钮说了谎。
check('结算「回洞府」按钮真的回主页，不是回来源页', function () {
  const js = readPracticePage();
  const start = js.indexOf('onPrimary: function');
  const body = js.slice(start, js.indexOf('onStay: function', start));
  assert.ok(body.indexOf('switchTab({ url: ') >= 0 && body.indexOf('/pages/index/index') >= 0,
    '突破结算点「回洞府」没走 switchTab 回主页');
});

check('所有弹窗统一「次操作在左、主操作在右」，原生弹窗按钮不超 4 字', function () {
  let blocks = 0;
  for (const rel of WXML) {
    const s = read(rel);
    const re = /<view class="modal__actions">([\s\S]*?)<\/view>/g;
    let m = re.exec(s);
    while (m) {
      const buttons = [...m[1].matchAll(/<button[^>]*class="([^"]*)"[^>]*>/g)].map(function (x) { return x[1]; });
      const major = [];
      let lastMinor = -1;
      buttons.forEach(function (c, i) {
        if (/btn--primary|btn--gold|imm-btn(?![\w-])/.test(c)) major.push(i);
        else lastMinor = i;
      });
      if (major.length > 0) {
        // wx:if / wx:elif 互斥的主按钮在静态文本里会同时出现，全部都必须在次要按钮之后
        assert.ok(Math.min(...major) > lastMinor, rel + ' 的主按钮没有排在次要按钮之后：' + buttons.join(' | '));
      }
      blocks += 1;
      m = re.exec(s);
    }
  }
  assert.ok(blocks >= 7, '弹窗数量异常：' + blocks);
  // wx.showModal 的按钮文字最多 4 个字，超长由基础库截断；自绘弹窗不受此限，
  // 所以只扫原生 showModal 的字面量参数，变量文案由真源自己负责。
  const jsFiles = ['app.js'].concat(pageFiles('.js').map(function (p) { return p.rel; }));
  for (const rel of jsFiles) {
    const src = read(rel);
    for (const m of src.matchAll(/(?:confirmText|cancelText):\s*'([^']*)'/g)) {
      assert.ok([...m[1]].length <= 4,
        rel + ' 的原生弹窗按钮「' + m[1] + '」超过 4 字，真机会被截断');
    }
  }
});

check('不可撤销操作使用警示样式并与常规操作分区', function () {
  const s = read('pages/profile/profile.wxml');
  const reset = (s.match(/<button[^>]*bindtap="onReset"[^>]*>/) || [])[0] || '';
  const signOut = (s.match(/<button[^>]*bindtap="onSignOut"[^>]*>/) || [])[0] || '';
  assert.ok(/imm-btn--danger/.test(reset), '重置存档未用警示样式');
  assert.ok(/imm-btn--danger/.test(signOut), '退出登录未用警示样式');
  assert.ok(/以下操作不可撤销/.test(s), '缺少危险操作提示');
  // 危险按钮只有一支：immortal.wxss 的 .imm-btn--danger。旧通用按钮族的 .btn--warn 已随改版删除。
  assert.ok(/\.imm-btn--danger\s*\{/.test(read('styles/immortal.wxss')), 'immortal.wxss 未定义 .imm-btn--danger');
});

check('参悟局内结束放在屏幕上方且带二次确认', function () {
  const s = read('pages/practice/practice.wxml');
  const js = readPracticePage();
  assert.ok(/class="hud__quit" bindtap="onAbandon"/.test(s), '结束不在局内 HUD 上方的独立小入口');
  const bar = (s.match(/<view[^>]*class="sticky-bar[^"]*"[\s\S]*?<\/view>/) || [])[0] || '';
  assert.ok(bar.length > 0, '局内缺少吸底辅助操作条');
  assert.ok(!/onAbandon/.test(bar), '结束仍放在拇指热区，容易误触');
  assert.ok(/bindtap="onUndo"/.test(s) && /bindtap="onHint"/.test(s), '撤销/提示未放进吸底条');
  assert.ok(/中途结束/.test(js) && /wx\.showModal/.test(js), '结束缺少二次确认');
});

check('参悟局内隐藏功法头卡，盘面优先', function () {
  const s = read('pages/practice/practice.wxml');
  assert.ok(/wx:if="\{\{!started \|\| showResult\}\}" class="card card--ink pr-head"/.test(s), '局内仍渲染功法头卡，挤占盘面');
});

check('参悟吸底条只在有操作时出现', function () {
  const s = read('pages/practice/practice.wxml');
  const js = readPracticePage();
  assert.ok(/class="pg pg--imm pg--t-\{\{themeTone\}\} \{\{barMode \? 'pg--with-bar' : ''\}\}[^"]*"/.test(s), '页面未按 barMode 留底部空间（或根节点没挂 pg--t-{{themeTone}}）');
  // 局内一律是夜舞台：各门共用「气机」氛围（ambientOn），都挂 .pg--scene。
  assert.ok(/\(sceneOn \|\| ambientOn\) && started && !showResult \? 'pg--scene' : ''/.test(s), '沉浸舞台没有按样板开关与局内状态挂载');
  assert.ok(/sceneOn \? '' : 'scene--ambient'/.test(s), '气机氛围档没挂 scene--ambient');
  assert.ok(/barMode === 'start'/.test(s) && /barMode === 'tools'/.test(s), '吸底条缺少开始/工具两种形态');
  assert.ok(/syncBar: function/.test(js), '缺少吸底条状态同步');
  const start = (s.match(/barMode === 'start'[\s\S]*?<\/view>/) || [])[0] || '';
  assert.ok(/bindtap="onStart"/.test(start), '准备页的开始按钮不在吸底条里');
  assert.ok(/bindtap="onBack"/.test(start), '准备页缺少退出入口');
});

check('两种 F 分开处置：结束作废，失败照常结算', function () {
  // 同一条 grade === 'F' 有两个来历，处置必须不同：
  //   ① 玩家点「结束」→ 整局作废，不进 applyPractice，只走 closeAbandonedRound 记钟；
  //   ② 玩法判负（阵溃 / 心神尽 / 时辰到）→ 一局打完的结果，进结算，但零收益。
  // 旧写法把所有 F 都当 ①，于是「蓄力偏离」「阵溃」也被显示成「中途结束 · 这回不算数」，
  // 玩家既看不到自己栽在哪，也拿不到结算卡。
  const js = readPracticePage();
  assert.ok(/this\.aborting = false/.test(js), '新一局没清掉结束标记');
  assert.ok(/self\.aborting = true/.test(js), '玩家结束时没置位，结算分不出是哪种 F');
  // 2026-11 起判定与文案搬进 settle-view.js（ctx.aborting 由页面传入），页面只负责置位与传入。
  assert.ok(/!passed && \((ctx)\.aborting \|\| mode === 'breakthrough'\)/.test(js),
    '所有失败都被当成结束，失败拿不到结算');
  assert.ok(/aborting: this\.aborting/.test(js), '页面没把 aborting 传给结算视图，结算分不出是哪种 F');
  assert.ok(/本局未走完，本门不推进度/.test(js), '失败结算没写清「进度不推」');
  assert.ok(/点灵力不退/.test(js), '失败结算没写清灵力不退');
  assert.ok(/r\.wiped/.test(js), '结算卡没把失败与正常局分开，会显示一排 +0');
  // 三条出口共用一个结账口，且那个口子不进 applyPractice。
  assert.ok(/closeAbandonedRound: function/.test(js), '没有统一的中途结束结账口');
  assert.ok(!/abandonRound/.test(js), '还在调已经删掉的 abandonRound');
  assert.ok(/本局作废，不计所得；起手耗去的灵力不退/.test(js), '结束确认框没写清代价');
});

check('说明页只讲怎么算走通，不再摆出四档评级线', function () {
  // 评级整体退役后，玩家要问的是「这一局怎么算过、怎么算没过」。
  const help = require('../data/help.js');
  const pd = require('../data/practice.js');
  for (const m of pd.PRACTICE_METHODS) {
    const t = help.practiceTopic({ method: m.id, stage: 'minor' });
    const sec = t.sections.filter(function (x) { return x.key === 'score'; })[0];
    assert.ok(sec, m.id + ' 的说明页没有走通口径');
    assert.strictEqual(sec.title, '怎么算走通', m.id + ' 的说明页还在叫「怎么评级」');
    const text = sec.lines.join(' ');
    assert.ok(!/S 线|A 线|B 线|四成|S、A|评级/.test(text), m.id + ' 的说明页还在讲评级：' + text);
    assert.ok(text.length > 10, m.id + ' 的走通口径太短');
  }
  // 链接没带档时也要有一句完整口径，不许留空或写「见局内」。
  const plain = help.practiceTopic({ method: 'tanlei' });
  const line = plain.sections.filter(function (x) { return x.key === 'score'; })[0].lines.join(' ');
  assert.ok(line.indexOf('诀窍：') >= 0, '没带段位时走通口径缺了诀窍');
});

check('说明页每一行都是给人读的话：不冒 NaN、不丢句', function () {
  const help = require('../data/help.js');
  const pd = require('../data/practice.js');
  // diffLines 那种「逗号 + 下一行一元加号」会把整句求成 NaN，
  // WXML 直接 {{line}} 渲染，玩家就看到一行「NaN」，原来的句子还整句丢了。
  // 遍历每门、每段、每节：任何一行都必须是非空文字，且不冒空值字面量。
  for (const m of pd.PRACTICE_METHODS) {
    for (const st of [0, 2, 4]) {
      const t = help.practiceTopic({ method: m.id, stage: st });
      for (const sec of t.sections) {
        for (const line of sec.lines) {
          assert.strictEqual(typeof line, 'string',
            m.id + ' 段' + st + '「' + sec.title + '」节有一行不是文字：' + String(line));
          assert.ok(!/NaN|undefined|null|\[object/.test(line),
            m.id + ' 段' + st + '「' + sec.title + '」节冒出空值：' + line);
        }
      }
    }
  }
  // 正向：耗气节那句「级 = 段位」必须真的在，防止有人靠删行来「修」NaN。
  const diff = help.practiceTopic({ method: pd.PRACTICE_METHODS[0].id, stage: 0 })
    .sections.filter(function (x) { return x.key === 'difficulty'; })[0];
  assert.ok(diff.lines.some(function (l) { return /它同时也是这门功法的级/.test(l); }),
    '耗气节丢了「段位就是这门功法的级」那句——不许靠删行掩盖 NaN');
});

check('规则分层：准备页不摆规则、说明页整篇、局内不摆操作与术语', function () {
  const s = read('pages/practice/practice.wxml');
  const js = readPracticePage();
  // 连「本局规则一行」也撤了：整篇步骤与术语表只在说明页，准备页一句规则都不摆。
  assert.ok(s.indexOf('{{ruleText}}') < 0, '准备页又摆回一行「本局规则」');
  assert.ok(!/guide\.steps/.test(s) && !/guide\.terms/.test(s),
    '准备页又在铺整篇步骤与术语表（一屏塞不下，等于没人看）');
  // 长解释只有一个入口：按功法现拼的说明页。局中切页即本局作废，所以入口只能在开局前。
  assert.ok(/bindtap="onGoHelp"/.test(s) && /onGoHelp: function/.test(js), '准备页缺「说明」入口');
  assert.ok(/nav\.practiceHelpUrl/.test(js), '说明入口没走导航真源');
  const navSrc = read('data/navigation.js');
  assert.ok(/function practiceHelpUrl/.test(navSrc) && /topic=practice/.test(navSrc),
    '导航真源没有按功法生成的说明入口');
  const help = read('data/help.js');
  assert.ok(/function practiceTopic/.test(help) && /guides\.guideOf\(gameId\)/.test(help),
    '说明页没有按功法现拼规则');
  assert.ok(/guide\.steps/.test(help) && /guide\.terms/.test(help), '说明页没接住步骤与术语表');
  assert.ok(/practiceTopic/.test(read('pages/help/help.js')), '说明页没接上 practice 主题');
  // 局内不摆操作与术语：整篇在说明页，局内只留横幅与盘面。
  assert.ok(!/class="pr-hint/.test(s) && !/\{\{guide\.inline\}\}/.test(s),
    '局内又常驻了操作与术语速记，应统一进右上角说明页');
});

check('音效保持柔和不叠加（刺耳问题不退回去）', function () {
  const sfx = read('utils/sfx.js');
  const gen = read('scripts/gen-sfx.js');
  assert.ok(/const VOICE = \[/.test(sfx) && /cutVoice\(/.test(sfx), '判定音没有共用单声道，连击会叠成嗡鸣');
  assert.ok(/GLOBAL_GAP/.test(sfx), '缺少全局最小间隔');
  for (const m of sfx.matchAll(/volume:\s*([\d.]+)/g)) {
    assert.ok(Number(m[1]) <= 0.4, '播放音量又调大了：' + m[1]);
  }
  for (const m of sfx.matchAll(/pool:\s*(\d+)/g)) {
    assert.strictEqual(Number(m[1]), 1, '音效池又允许并发叠加');
  }
  assert.ok(/soften\(/.test(gen) && /PEAK = 0\.52/.test(gen), '合成端没有低通软起音与峰值限制');
});

check('局内音效有资源、有开关、跟着判定浮字走', function () {
  const sfx = read('utils/sfx.js');
  const practice = readPracticePage();
  const profile = read('pages/profile/profile.wxml');
  for (const f of ['tap', 'hit', 'miss', 'gold', 'chain2', 'chain3', 'chain5', 'combo5', 'combo10', 'combo20',
    'tick', 'go', 'settle', 'fail']) {
    assert.ok(new RegExp('\\b' + f + ':\\s*\\{').test(sfx), 'sfx 缺少音效：' + f);
    assert.ok(fs.existsSync(path.join(ROOT, 'assets/sfx', f + '.wav')), '缺少音效文件 assets/sfx/' + f + '.wav');
  }
  assert.ok(/sfx\.tone\(vm\.fx\.tone\)/.test(practice), '局内浮字没有接音效');
  // 必须是真实代码行：注释掉调用后源码里还有同样一串字，普通字符串搜索会被骗过去。
  assert.ok(/^\s*if \(vm\.fx\.tone === 'gold'\) playAfter\(sfx\.chainSound\(chainN\)/m.test(practice), '连锁升级没有接分层音效');
  assert.ok(/^\s*playAfter\(sfx\.milestoneSound\(combo\)/m.test(practice), '里程碑没有接分层音效');
  assert.ok(/^\s*sfx\.play\(sfx\.resultSound\(passed\)\);/m.test(practice), '结算音没有按走通与失败分层');
  assert.ok(/sfx\.warm\(\)/.test(practice), '进入参悟页没有预热音频上下文');
  assert.ok(/onToggleSfx/.test(profile), '道牒页缺少音效开关');
});

check('切磋与秘境拆成两页：各自只排自己的列表，按钮层级也不一样', function () {
  const battle = read('pages/battle/battle.wxml');
  const secret = read('pages/secret/secret.wxml');
  // 切磋页只剩同门对手，按钮是行内紧凑按钮；再不出现「入秘境」。
  let fights = 0;
  for (const line of battle.split('\n')) {
    if (/bindtap="onFight"/.test(line)) {
      fights += 1;
      assert.ok(!/imm-btn--block/.test(line), '仍有整宽重复按钮：' + line.trim());
      assert.ok(/imm-btn--sm/.test(line), '未使用行内紧凑按钮：' + line.trim());
    }
  }
  // 同门那一段是一个 wx:for 里的行内按钮（六位对手共用一行模板），不再有第二个列表。
  assert.strictEqual(fights, 1, '切磋页出现了第二个对手列表（秘境是不是又搬回来了）');
  assert.ok(battle.indexOf('入秘境') < 0, '秘境列表又回到切磋页了：两页各排一份必然有一页先改');
  assert.ok(battle.indexOf('onGoSecret') < 0, '切磋页又留了一条去秘境的指路：秘境在自己的宫格里，不必在别页再开一个门');
  // 秘境行必须是细描边的次操作，不能和「挑战」同为金色实心。
  let walks = 0;
  for (const line of secret.split('\n')) {
    if (!/bindtap="onFight"/.test(line)) continue;
    walks += 1;
    assert.ok(/imm-btn--ghost/.test(line), '秘境按钮没和战斗按钮拉开层级：' + line.trim());
    assert.ok(/imm-btn--sm/.test(line), '秘境按钮不是行内紧凑按钮：' + line.trim());
  }
  assert.ok(walks >= 1, '秘境页没有「入秘境」按钮');
  // 两页共用一份结算卡：抄成两份的话，改一处就有一处会忘。
  for (const src of [battle, secret]) {
    assert.ok(/<duel-result\b/.test(src), '对决结算没走共用组件');
    assert.ok(!/class="modal"/.test(src), '页面里又自绘了一份结算弹窗');
  }
  // 秘境页不复述对手名单，也不在页尾再开一个去切磋的门：两页都由主页宫格进。
  assert.ok(secret.indexOf('onGoBattle') < 0 && secret.indexOf('战力码') < 0, '秘境页又把切磋那份东西抄过来了');
});

check('不再使用会被 .btn-row 覆盖的 mt12 / mt16 组合', function () {
  for (const rel of WXML) {
    assert.ok(!/class="btn-row mt\d+"/.test(read(rel)), rel + ' 仍有失效的间距组合');
  }
});

check('按钮与文字链尺寸取自令牌，且令牌满足最小触控高度', function () {
  const css = read('app.wxss');
  const tokens = read('styles/tokens.wxss');
  const size = function (name) {
    const m = tokens.match(new RegExp('--' + name + ':\\s*(\\d+)rpx'));
    return m ? Number(m[1]) : 0;
  };
  assert.ok(size('touch') >= 84, '--touch 低于 84rpx 主操作下限');
  assert.ok(size('touch-sm') >= 72, '--touch-sm 低于 72rpx 次操作下限');
  assert.ok(size('touch-xs') >= 64, '--touch-xs 低于 64rpx 紧凑操作下限');
  const btn = (css.match(/\.btn \{[\s\S]*?\}/) || [])[0] || '';
  assert.ok(/min-height:\s*var\(--touch\)/.test(btn), '.btn 没有取主操作令牌');
  const small = (css.match(/\.btn--small \{[^}]*\}/) || [])[0] || '';
  assert.ok(/min-height:\s*var\(--touch-sm\)/.test(small), '.btn--small 没有取次操作令牌');
  const link = (css.match(/\.text-link \{[\s\S]*?\}/) || [])[0] || '';
  assert.ok(/min-height:\s*var\(--touch-xs\)/.test(link), '.text-link 没有可点热区');
});

check('吸底条适配安全区且有高优先级底部留白', function () {
  const css = read('app.wxss');
  assert.ok(/env\(safe-area-inset-bottom\)/.test((css.match(/\.sticky-bar \{[\s\S]*?\}/) || [])[0] || ''));
  assert.ok(/\.pg\.pg--with-bar \{/.test(css), '留白选择器优先级不足');
});

check('视觉标准落在唯一真源，沉浸舞台暂无功法启用', function () {
  const v = require('../data/visual.js');
  assert.strictEqual(Object.keys(v.FAMILIES).length, 4, '四类主题色板不齐（兵刃 / 心法 / 丹道 / 阵法）');
  assert.deepStrictEqual(Object.keys(v.ENABLED), [], '删门后不该还有功法占着沉浸舞台');
  assert.ok(!v.isOn('forge') && !v.isOn('seal'), '沉浸舞台不该在删门后还开着');
  assert.ok(v.MOTION.particles <= v.MOTION.particleCap && v.MOTION.particleCap <= 12, '粒子超预算');
  assert.ok(v.MOTION.loops <= 3, '常驻循环动画超预算');
  assert.strictEqual(v.settleTimeline(true)[4], 1800, '走通结算不是 1.8 秒');
  assert.strictEqual(v.settleTimeline(false)[4], 900, '失败结算没压到 900ms');
  assert.ok(/@import\s+"\.\/styles\/scene\.wxss"/.test(read('app.wxss')), '场景样式没有全局引入');
});

check('气机场景与游戏化 HUD 已接线，玩法模块不碰视觉', function () {
  const s = read('pages/practice/practice.wxml');
  const js = readPracticePage();
  for (const cls of ['scene__sky', 'scene__qi']) {
    assert.ok(s.indexOf(cls) >= 0, '缺少场景层：' + cls);
  }
  for (const cls of ['scene-hud__incense', 'scene-hud__lamp', 'scene-hud__meter', 'scene-hud__score-num']) {
    assert.ok(s.indexOf(cls) >= 0, '缺少游戏化 HUD：' + cls);
  }
  assert.ok(/visual\.stageOf\(this\.theme\.key\)/.test(js), '舞台主题没有从唯一真源取');
  assert.ok(/incensePercent/.test(js) && /makeBurst/.test(js), '香炷或命中爆发没接线');
  for (const f of fs.readdirSync(path.join(ROOT, 'minigames'))) {
    if (!/\.js$/.test(f)) continue;
    const src = read('minigames/' + f);
    assert.ok(!/require\(.*visual|scene__|--glow/.test(src), '玩法模块混进了视觉字段：' + f);
  }
});

check('结算五段演出可跳过，且只替换样板玩法的弹窗', function () {
  const s = read('pages/practice/practice.wxml');
  const js = readPracticePage();
  for (let i = 1; i <= 4; i += 1) {
    assert.ok(s.indexOf('settlePhase >= ' + i) >= 0, '结算缺少第 ' + i + ' 段');
  }
  assert.ok(/bindtap="onSkipSettle"/.test(s), '演出没有跳过入口');
  assert.ok(/onSkipSettle: function/.test(js) && /startSettle: function/.test(js), '演出时序没有落地');
  assert.ok(/visual\.settleTimeline\(passed\)/.test(js), '没有按走通与失败选满/短演出');
  const settleAt = s.indexOf('class="settle"');
  const oldModal = s.indexOf('wx:elif="{{showResult && result}}"');
  assert.ok(settleAt > 0 && oldModal > settleAt, '旧结算卡没有作为非样板玩法的 wx:elif 分支保留');
  assert.ok(/catchtap="onPrimary"/.test(s), '结算按钮会冒泡触发跳过');
});

check('舞台动画只动 transform / opacity，不超循环预算', function () {
  const css = read('styles/scene.wxss');
  const blocks = css.match(/@keyframes\s+[\w-]+\s*\{[\s\S]*?\n\}/g) || [];
  // 下限是「舞台动画别被删空」的守卫。原来写 10，评级圆章的 gradeDrop / gradeCrack /
  // goldSweep 三条随评级一起删掉后实际是 9，所以门槛跟着落到 9——不许再往下掉。
  assert.ok(blocks.length >= 9, '关键帧数量不对：' + blocks.length + ' 条，舞台动画被删空了');
  for (const b of blocks) {
    assert.ok(!/\b(left|top|right|bottom|width|height|background|box-shadow|filter)\s*:/.test(b),
      '关键帧里出现会触发重排 / 重绘的属性：' + b.slice(0, 40));
  }
  const v = require('../data/visual.js');
  assert.ok((css.match(/infinite/g) || []).length <= v.MOTION.loops, '常驻循环动画超过 3 路');
});

check('战力明细收进「说明」真源，首屏只留数值；指南保留完整算法', function () {
  const help = require('../data/help.js');
  const power = help.topicOf('home').sections.filter(function (s) { return s.key === 'power'; })[0];
  const lines = (power ? power.lines : []).join('');
  assert.ok(lines.length > 0, '说明页缺战力专节');
  assert.ok(/体魄 ×1\.0/.test(lines) && /境界加成/.test(lines) && /功法特效/.test(lines), '说明没讲公式三项');
  assert.ok(/突破境界/.test(lines) && /大圆满/.test(lines) && /换一门修习/.test(lines)
    && /不减所得/.test(lines), '说明没讲突破、特效与「只奖不罚」');
  const profile = read('pages/profile/profile.wxml');
  const profileJs = read('pages/profile/profile.js');
  assert.ok(!/powerOpen|powerLines|怎么提升战力/.test(profile + profileJs), '主页又把长公式印回脸上');
  assert.ok(/ov\.power/.test(profile), '主页连战力数值都不显示了');
  const guide = read('pages/guide/guide.js');
  assert.ok(/title: '四 · 战力从哪来'/.test(guide), '修行指南没有战力专节');
  assert.ok(/战力 = 属性加权/.test(guide) && /同一门连练不减所得/.test(guide), '指南没讲公式与「只奖不罚」');
  assert.ok(/title: '二 · 离线吐纳之规'/.test(guide), '插了新专节，后面章节编号没顺延');
});

check('洞微勘禁诀按经典扫雷深耕：无猜、首点空白、连开、分数方向', function () {
  const m = read('minigames/mines.js');
  const g = read('data/guides.js');
  const p = read('data/practice.js');
  assert.ok(/function solvable/.test(m) && /LAYOUT_TRIES/.test(m), '布禁制没验「不用猜」');
  assert.ok(/firstZone/.test(m), '首点及其八邻没有免禁制');
  assert.ok(/function chord/.test(m), '布符后没有连开');
  assert.ok(/scoreOf\(\)/.test(m) && !/score: elapsed/.test(m), '结算分仍是耗时，破纪录方向是反的');
  assert.ok(!/hard \? 3/.test(m), '还在 ctx.difficulty 上叠 +3，三档会挤成一盘');
  assert.ok(/MINE_GLYPH = '✕'/.test(m) && /FLAG_GLYPH = '⚑'/.test(m), '盘面还在写汉字');
  assert.ok(/不必猜/.test(g) && /连开/.test(g) && /⚑/.test(g), '玩法说明没讲无猜与连开');
  assert.ok(/tanlei: \[/.test(p) && /洞玄/.test(p), '阶段新法没登记洞微勘禁诀');
});

check('洞微勘禁诀：推理深度真被生成端读走，盘面反馈有专属层', function () {
  const m = read('minigames/mines.js');
  const p = read('data/practice.js');
  const w = read('pages/practice/practice.wxml');
  const wxss = read('pages/practice/practice.wxss');
  const tokens = read('styles/tokens.wxss');
  assert.ok(/out\.deduce = lv\.deduce/.test(p), '段位表没把 deduce 注入 params');
  assert.ok(/p\.deduce/.test(m) && /res\.deep/.test(m),
    '生成端没读走 deduce，段差只是界面上的一行字');
  assert.ok(/function pairStep/.test(m), '没有两处数字相减的推演');
  assert.ok(/function globalStep/.test(m), '全局雷数约束没进求解器，可解性判定偏紧');
  assert.ok(/if \(res\.deep < needDeep\) continue/.test(m), '没按段筛盘，高阶段可能发到基础盘');
  assert.ok(/allowGuess \? res\.ok : !res\.ok/.test(m), '前段保证无猜、后段保证有猜的闸门没了');
  assert.ok(/out\.allowGuess = lv\.allowGuess/.test(p), '猜局开关没注入 params');
  assert.ok(/cols: 11, rows: 13/.test(p), '圆满段没推到竖盘手机可读上限（11 列封顶、行多于列）');
  assert.ok(/mineFxList/.test(w) && /mine-fx/.test(wxss), '探禁的盘面特效层没接上');
  assert.ok(/--night-mine-hidden-a/.test(tokens), '夜色石盘没有令牌');
});

check('探禁特效不挡数字：翻片半秒内收、环随列数缩不越格', function () {
  const wxss = read('pages/practice/practice.wxss');
  const js = readPracticePage();
  const wxml = read('pages/practice/practice.wxml');
  const base = Number((wxss.match(/animation:\s*mineRing\s+(\d+)ms/) || [])[1]);
  const strike = Number((wxss.match(/\.mine-fx--strike \.mine-fx__ring \{[^}]*animation-duration:\s*(\d+)ms/) || [])[1]);
  const chord = Number((wxss.match(/\.mine-fx--chord \.mine-fx__ring \{[^}]*animation-duration:\s*(\d+)ms/) || [])[1]);
  assert.ok(base > 0 && base <= 460, '翻片环又退回 600ms，压住刚翻开的数字');
  assert.ok(strike > 0 && strike <= 560, '踩禁环超时');
  assert.ok(chord > 0 && chord < base, '连开没有比石屑更快，读起来像烟花而不是扫光');
  assert.ok(/--fx-size/.test(wxss) && /--fx-half/.test(wxss), '环尺寸没走 CSS 变量');
  assert.ok(/item\.ringSize/.test(wxml) && /item\.ringHalf/.test(wxml), '玩法层没把逐段环尺寸下发');
  assert.ok(/690 \/ cols/.test(js), '环尺寸不随列数收，11×13 末段必然跨格');
  const reveal = (js.match(/reveal:\s*\{[^}]*\}/) || [''])[0];
  assert.ok(/life:\s*440/.test(reveal), '翻片 life 没跟 CSS 时长对齐');
});

check('洞微勘禁诀：局内只报剩余格数与进度，不摆档位', function () {
  const m = read('minigames/mines.js');
  const g = read('data/guides.js');
  const w = read('pages/practice/practice.wxml');
  // 评级已整体退役：局内没有「当前档位」这回事，也不能再出现按用时反推的档位。
  assert.ok(!/gradeNow|GRADE_LINE|paceGoal/.test(m), '洞微勘禁诀还留着档位或评级线');
  // 目标句只报「还剩几格」之外的进度差，不重复「已探 X / Y」——那一行在 progressText 里。
  assert.ok(/还剩 ' \+ Math\.max\(0, safeTotal - opened\)/.test(m), '局内没给「还剩几格」的进度句');
  // 扫雷原生词一律换题材词：旗 → 阵钉（盘面上的 ⚑ 只是个记号，不落汉字）。
  assert.ok(!/插旗|旗数/.test(m + g), '还在用「插旗 / 旗数」，扫雷既视感没洗掉');
  assert.ok(/阵钉/.test(m) && /阵钉/.test(g), '阵钉没进玩法与说明');
  // 玩法名一屏只写一处：页头那一处，其余卡片的 tag 都该收掉。
  assert.strictEqual((w.match(/\{\{gameName\}\}/g) || []).length, 1, '同一屏上写了两遍玩法名');
});

check('突破只有战力一个门槛：文案不许再讲「功法条件」', function () {
  // world.realms[].power 是唯一判据，「主修三门大成」只是面板上的参考项。
  // 上一版把参考项写成了条件，主页还会提示「还差功法条件」——那是永远不会出现的状态
  //（战力够了就已经 available），属于死分支 + 误导文案。
  const index = read('pages/index/index.js');
  const help = read('data/help.js');
  const profile = read('pages/profile/profile.js');
  assert.ok(!/功法条件/.test(index + help), '又把「功法条件」当成突破门槛了');
  assert.ok(/imm-check__mark--ref/.test(profile), '主修三门又被当成条件打了勾叉');
});

check('战力是阶梯：结算与主页都要说「跳到多少」，不能只报缺口', function () {
  const game = require('../utils/game.js');
  const s = game.createNewState();
  // 境界加成是乘数：突破之后战力必然高于现在。只写「还差 46」玩家算不出这一步的收益。
  const bt = game.breakthroughInfo(s);
  assert.ok(bt.powerAfter > bt.power, '没算出突破后的战力：' + bt.power + ' → ' + bt.powerAfter);
  assert.ok(bt.powerGain > 0, '突破的战力增量算成了 0');

  // 属性 = 功法条目 × 段位系数，段位是阶梯。所以练一局常常「熟练度涨了、战力没动」，
  // 这不是 bug，是设计。界面必须能如实表达它，而不是每局丢一个 +0 给玩家。
  const id = 'tuna';   // 黄阶入门门：按 id 取第一把会落到地阶阵灯，结算会被境界拦下
  const r = game.applyPractice(s, id, 'S', { difficulty: 'novice', score: 100 });
  assert.ok(r.ok, '参悟结算没跑通');
  assert.ok(typeof r.powerBefore === 'number' && typeof r.powerAfter === 'number', '结算没带战力前后值');
  assert.strictEqual(r.advanced, true, '进度没推，断言前提不成立');
  assert.strictEqual(r.clearedAfter, r.clearedBefore + 1);

  const page = readPracticePage();
  assert.ok(/k: '战力'/.test(page), '结算面板没摆战力');
  assert.ok(/距离「/.test(page), '结算面板没摆「离下一境还差多少」');
  assert.ok(/跨段才涨/.test(page), '战力没跳时没解释原因，玩家会以为白练');
  assert.ok(/powerBefore: info\.power/.test(readEngine()), '突破结算没带战力前后值');

  const index = read('pages/profile/profile.js');
  assert.ok(/powerGain/.test(index), '主页只报缺口，没说突破能得到什么');
});

check('局内两行不说同一句话：tip 讲代价，inline 讲操作', function () {
  const practice = require('../data/practice.js');
  const guides = require('../data/guides.js');
  for (const m of practice.PRACTICE_METHODS) {
    const gd = guides.guideOf(m.game);
    assert.ok(gd && gd.inline, m.id + ' 没有局内速记');
    // 中文里连续 6 个字一模一样，读起来就是同一句话说了两遍；两行的分工是
    // 「这一局的代价」vs「手怎么动」，不该有长段落重合。
    const a = m.tip;
    const b = gd.inline;
    let best = 0;
    for (let i = 0; i < a.length; i += 1) {
      for (let j = 0; j < b.length; j += 1) {
        let k = 0;
        while (a[i + k] && b[j + k] && a[i + k] === b[j + k]) k += 1;
        if (k > best) best = k;
      }
    }
    assert.ok(best < 6, m.id + ' 的提示与速记重合了 ' + best + ' 个字：' + a + ' / ' + b);
  }
});

check('各档收益点段位印才弹出，不预先写在准备屏；本段收紧照常交代', function () {
  const wxml = read('pages/practice/practice.wxml');
  const js = readPracticePage();
  const world = require('../data/world.js');
  const practice = require('../data/practice.js');
  // 收益从 world.TIERS 现拼进 tierBoard，点段位印弹出；页面不再预先写「会获得啥」。
  assert.ok(/bindtap="onOpenTierBoard"/.test(wxml) && /tierBoardOpen/.test(wxml)
    && /tierBoard: tierBoard/.test(js) && /worldData\.TIERS\.map/.test(js),
    '点段位印弹出各档收益的机制没接上');
  assert.ok(!/nextBenefit|rankRewardText/.test(wxml + js), '收益预告文字又写回页面了');
  for (const t of world.TIERS) assert.ok(t.desc && t.desc.length >= 4, t.name + ' 没写收益');
  // 难度档：倍率之外实际收紧了哪几处，收进说明页——准备屏不摆 stageBoardBrief 文字。
  assert.ok(!/stageBoardBrief/.test(wxml + js), '本段收紧的文字又写回准备屏了');
  const d = practice.stageDetail(practice.getMethod('recite'), 'entry');
  assert.ok(d.brief.indexOf('→') >= 0, '难度对比没算出任何变化：' + d.brief);
});

check('局内速记只列已解锁的进阶机制，收起态不吓新手', function () {
  const wxml = read('pages/practice/practice.wxml');
  const guides = require('../data/guides.js');
  const practice = require('../data/practice.js');
  // 逆诵（大成）与死门（大成）都是后面才有的规则，收起态里不该先出现。
  assert.ok(guides.guideOf('memory').inline.indexOf('逆诵') < 0, '记序复现的速记又提前写了逆诵');
  assert.ok(guides.guideOf('lights').inline.indexOf('忌') < 0, '阵灯推演的速记又提前写了死门');
  // 阶段新法的名字按档归进点开的收益面板（tier-row__law），未到的档压暗但仍可查；
  // 准备屏不再单列一行速记，也没给新法单独立折叠块。
  assert.ok(/tier-row__law/.test(wxml) && /laws\.map/.test(readPracticePage()),
    '各档收益面板没接本门新法');
  assert.ok(!/stageBrief|onToggleStage|onToggleArchive/.test(wxml + readPracticePage()),
    '本门新法 / 简介又在准备屏立了折叠块');
  assert.ok(!/guide__inline-more/.test(wxml), '速记里又塞了一遍未解锁的规则');
  for (const id of Object.keys(practice.STAGE_RULES)) {
    for (const r of practice.STAGE_RULES[id]) {
      assert.ok(r.short && r.short.length >= 2, id + '/' + r.name + ' 缺速记写法 short');
    }
  }
});

check('阶段新法可关：只有「改规矩」的才给开关，关了真的不触发', function () {
  const practice = require('../data/practice.js');
  const engine = require('../utils/game.js');
  const wxml = read('pages/practice/practice.wxml');
  const js = readPracticePage();

  // 逆诵会改点击方向、死门会多一格不能碰的——这些是「改规矩」，
  // 练到解锁之后玩家该能关掉。照影 / 照纹是纯加成，关掉没有任何好处，
  // 给它们开关只是多一处看不懂的东西。
  assert.ok(practice.STAGE_RULES.recite.some(function (r) { return r.name === '逆诵' && r.hard; }),
    '逆诵没被标成可关');
  assert.ok(practice.STAGE_RULES.arrayEye.some(function (r) { return r.hard; }),
    '死门没被标成可关');
  assert.ok(!practice.STAGE_RULES.tanlei.some(function (r) { return r.hard; }),
    '洞微勘禁诀的纯加成也被给了开关');

  // 开关要一路通到底：点段位印弹出的档位面板里有它、页面把开关塞进 perks、玩法模块真的读它。
  // 用自己的胶囊不用原生 switch：后者在墨底上未选中轨道是一块白，与皮肤冲突。
  assert.ok(/tier-switch/.test(wxml) && /onToggleTwist/.test(wxml), '档位面板里没有阶段新法的开关');
  assert.ok(/tierBoard: tierBoard/.test(js) && /switches/.test(js), '开关状态没进档位面板');
  assert.ok(!/<switch/.test(wxml), '档位面板又用回了原生 switch');
  assert.ok(/offTwists: engine\.twistsOff/.test(js), '开关没传进这一局');
  for (const m of ['memory', 'lights']) {
    assert.ok(/perks\.offTwists/.test(read('minigames/' + m + '.js')), m + ' 玩法没读开关');
  }

  // 关掉的要跟着存档走，重开还在；新档默认全开。
  const s = engine.createNewState();
  assert.deepStrictEqual(engine.twistsOff(s, 'tuna'), [], '新档默认应是全开');
  engine.setTwist(s, 'tuna', '逆诵', false);
  assert.deepStrictEqual(engine.twistsOff(s, 'tuna'), ['逆诵'], '关掉的规则没记下来');
  assert.deepStrictEqual(engine.normalizeState(JSON.parse(JSON.stringify(s))).twists.tuna, ['逆诵'],
    '关掉的规则没跟着存档往返');
  engine.setTwist(s, 'tuna', '逆诵', true);
  assert.deepStrictEqual(engine.twistsOff(s, 'tuna'), [], '开回来之后还挂着关闭记录');
});

check('局内代价句用阿拉伯数字，与 HUD 的「余 12.3 息」同一套写法', function () {
  const practice = require('../data/practice.js');
  const bad = [];
  for (const m of practice.PRACTICE_METHODS) {
    // 局内是实时读的，「罚一息半」要在脑子里换算，「罚 1.5 息」不用。
    if (/[一二两三四五六七八九十][息盏秒]/.test(m.tip)) bad.push(m.id + ': ' + m.tip);
  }
  assert.deepStrictEqual(bad, [], '代价句里还有中文数词：' + bad.join(' / '));
  assert.ok(/折 1 盏心神/.test(read('minigames/memory.js')), '记序复现的浮字又写成「一盏」');
  assert.ok(/罚 ' \+ DEAD_PENALTY \+ ' 步/.test(read('minigames/lights.js')), '阵灯推演的浮字又写成「三步」');
});

check('「圆满」是段位名：任何玩法都不许拿它讲评级', function () {
  const dir = path.join(ROOT, 'minigames');
  for (const name of fs.readdirSync(dir)) {
    if (!/\.js$/.test(name)) continue;
    const s = read('minigames/' + name);
    // 只查「已入圆满」这类拿段位名当评级说的句子；注释里说明段位体系不算。
    const code = s.split('\n').filter(function (line) { return !/^\s*\/\//.test(line); }).join('\n');
    assert.ok(!/已入圆满/.test(code), 'minigames/' + name + ' 又用段位名讲「已拿到 S」');
  }
  const common = read('minigames/common.js');
  assert.ok(!/已入 S|可入 S/.test(common), '目标句又把「已入 S」摆回来了');
  assert.ok(/再做一点就完成/.test(common), '目标句没有统一的走通口径');
});

check('「息」有解释：HUD、香炷与罚时都按它走，名词速查里查得到', function () {
  const copy = read('data/copy.js');
  assert.ok(/key: 'xi', name: '息'/.test(copy), '术语表没有「息」，玩家不知道一息是多久');
  assert.ok(/一息即一秒/.test(copy), '「息」没说清等于几秒');
  assert.ok(/息/.test(read('data/guides.js')) && /一息即一秒/.test(read('data/guides.js')),
    '玩法说明的盘上所见里也该有「息」');
});

check('八套经典玩法落地：注册、黄阶定位、盘面与方向键都接进页面', function () {
  const skills = read('data/skills.js');
  const practice = read('data/practice.js');
  const index = read('minigames/index.js');
  const wxml = read('pages/practice/practice.wxml');
  const js = readPracticePage();
  const guides = read('data/guides.js');
  const classics = [
    ['lingqi', 'link', '灵纹连线'], ['sanxiu', 'match', '三连互换'],
    ['shudu', 'sudoku', '九宫填数'], ['heyuan', 'merge', '滑格相合'], ['shumu', 'schulte', '顺序点格'],
    ['rongdao', 'klotski', '滑块让路'], ['tuisuo', 'pushbox', '推石入位'], ['zeda', 'biggest', '数中取大'],
  ];
  for (const [skillId, game, label] of classics) {
    const re = new RegExp("id: '" + skillId + "'[^\\n]*tier: 'huang'");
    assert.ok(re.test(skills), skillId + ' 没挂黄阶');
    assert.ok(new RegExp(game + ": require\\('\\./" + game + "\\.js'\\)").test(index), game + ' 没进注册表');
    assert.ok(new RegExp(game + ": '" + label + "'").test(practice), game + ' 的玩法名没登记');
    assert.ok(new RegExp('\\b' + game + ': \\{').test(guides), game + ' 没有「怎么玩」说明');
  }
  assert.ok(/onPad/.test(js) && /data-dir/.test(wxml) && /controller\.move\(dir\)/.test(js), '方向键没有接进页面');
  assert.ok(/showPad/.test(wxml) && /grid--compact/.test(wxml), '盘面没接矮格与按键台');
});

check('连 S 那套已从页面上撤干净：不摆层数、不留回执、指南不再有专节', function () {
  const js = readPracticePage();
  const wxml = read('pages/practice/practice.wxml');
  const css = read('pages/practice/practice.wxss');
  const guide = read('pages/guide/guide.js');
  const engine = readEngine();
  const world = require('../data/world.js');
  // 页面上给「连 S」画的那几样东西（十格点、下一局点数、回执）必须一起消失，
  // 否则会留下一条只画不用的空行——比留着数字更让玩家困惑。
  assert.ok(!/COMBO_MAX|comboNextGain|comboDots|combo-line|combo-dot/.test(js + wxml + css + engine),
    '给「连 S」画的那几样东西还没删干净');
  assert.ok(!/连 S 叠倍率/.test(guide), '指南还挂着连 S 专节');
  // 顶上那一行改成「段位 + 已走通几关」，进度只有这一条线。
  assert.ok(/class="pr-rank"/.test(wxml), '准备页没摆段位那一行');
  assert.ok(!/\{\{prof\}\}/.test(wxml), '准备页还在印熟练度');
  // 结算要报「+1 关」或「—」，而不是一串点数。
  assert.ok(/settleGainLabel/.test(js) && /settleGainLabel/.test(wxml), '结算没写「这一局推了几关」');
  // 大字位与上局战绩读的是 rv，不是结算明细里的 lines。只写进 lines 会
  // 让推进一关也恒显示「— / 未推进」——曾真发生过，字段名断言拦不住。
  for (const key of ['advanced', 'clearedAfter', 'goalMissed', 'levelBelowCap', 'wiped']) {
    assert.ok(new RegExp(key + ': (!!)?r\\.' + key + ',').test(js),
      '结算对象 rv 没带上引擎的 ' + key + '：演出大字与上局战绩会恒为默认值');
  }
  assert.ok(!/@media\s*\(\s*prefers-color-scheme/.test(css), '参悟页又按系统明暗翻转了，盘面会突然换色');
  assert.ok(/title: '五 · 段位与境界'/.test(guide), '指南缺「段位与境界」专节');
  assert.ok(/title: '二 · 离线吐纳之规'/.test(guide), '新增专节后章节编号没顺延');
  assert.strictEqual(world.COMBO_MAX, undefined);
  assert.strictEqual(world.PROF_S_RUNS, undefined);
});

check('页面骨架统一：三 tab + 子页用仙箓皮肤，导航只留原生一层', function () {
  const main = ['index', 'skills', 'library', 'profile', 'battle', 'board', 'titles', 'guide', 'help', 'log'];
  // 说明页是解释本身，指南页是整本手册，两页不挂说明入口；
  // 背包与主页把「说明 ›」收进页头右上，页尾不再摆解释文字，子页沿用页尾一行。
  // 宗门页画屏化后没有页头：说明入口收进执事堂弹层，不落页尾。
  // 自创功法页已并入背包的「自创传承」页签，不再是独立页面。
  const mastHelp = ['skills', 'profile'];
  const noHelpEntry = ['help', 'guide'];
  for (const name of main) {
    const wxml = read('pages/' + name + '/' + name + '.wxml');
    assert.ok(/^<view class="pg pg--imm/m.test(wxml), name + ' 根节点不是 .pg--imm');
    // 返回箭头与标题都由小程序原生导航栏承担。
    // 页面里再画一遍就是两层导航：用户看到两个返回，点哪个、回到哪一层都说不清。
    assert.ok(!/imm-head/.test(wxml), name + ' 又在顶部留了一条只放「说明」的空行');
    if (name === 'index') {
      assert.ok(/class="biz-sheet__help[^"]*"[^>]*bindtap="onGoHelp"/.test(wxml),
        '宗门页说明入口没收进执事堂弹层');
      assert.ok(!/pg-mast__help|class="pg__foot"/.test(wxml),
        '宗门页画屏上又摆出了页头说明或页尾说明');
    } else if (noHelpEntry.indexOf(name) < 0) {
      assert.ok(/bindtap="onGoHelp"/.test(wxml), name + ' 缺「说明」入口');
      if (mastHelp.indexOf(name) >= 0) {
        assert.ok(/class="pg-mast__help[^"]*"[^>]*bindtap="onGoHelp"/.test(wxml),
          name + ' 的说明入口没收进页头右上');
        assert.ok(!/class="pg__foot"[\s\S]*本页说明/.test(wxml),
          name + ' 页尾还留着「本页说明」');
      } else {
        assert.ok(/class="pg__foot"[\s\S]*本页说明/.test(wxml), name + ' 页尾缺「说明」入口');
      }
    }
    assert.ok(!/class="pg__head"|class="muted mt8"/.test(wxml),
      name + ' 又把「大标题 + 说明句」印回首屏');
  }
  // 每个页面只有一个说明入口，不再有重复的页脚口号。
  for (const name of main) {
    const wxml = read('pages/' + name + '/' + name + '.wxml');
    assert.strictEqual((wxml.match(/bindtap="onGoHelp"/g) || []).length, noHelpEntry.indexOf(name) < 0 ? 1 : 0,
      name + ' 的说明入口不唯一');
    assert.ok(!/copy\.footHint|BRAND\.slogan/.test(wxml), name + ' 还留着重复页脚口号');
  }
  assert.ok(/\{\{copy\.footGuide\}\}/.test(read('pages/guide/guide.wxml')), '指南页页脚品牌行丢了');
  assert.ok(/class="pg--imm pg--t-\{\{themeTone\}\} login-page"/.test(read('pages/login/login.wxml')), '登录页根节点没接上墨金映射');
  // 参悟页也进仙箓皮肤：根容器同时是 .pg（页面骨架）与 .pg--imm（墨金映射）。
  assert.ok(/^<view class="pg pg--imm/.test(read('pages/practice/practice.wxml')), '参悟页根节点不是 .pg--imm');
});

check('加载 / 空 / 错误状态统一用 .state 占位，不再白屏', function () {
  const index = read('pages/index/index.wxml');
  assert.ok(/class="state"/.test(index) && /\{\{copy\.errorTitle\}\}/.test(index), '洞府页状态占位不完整');
  for (const name of ['skills', 'library', 'battle', 'profile', 'board']) {
    assert.ok(/class="state[ "]/.test(read('pages/' + name + '/' + name + '.wxml')),
      name + ' 数据未就绪时没有状态占位');
  }
  // 参悟页不设空态：没习得这门功法就直接说一句并退回，不把人留在一张空页上。
  assert.ok(/toast\('暂未习得这门功法'\)/.test(readPracticePage()),
    '参悟页没有「暂未习得」的兜底');
  // 榜单的内联错误态跟着榜单走，现在它在战力仙榜页。
  assert.ok(/class="state state--inline"/.test(read('pages/board/board.wxml')), '榜单错误没有用内嵌状态');
  const css = read('app.wxss');
  for (const cls of ['.state {', '.state--inline', '.state__glyph', '.state__title', '.state__desc']) {
    assert.ok(css.indexOf(cls) >= 0, '全局基础层缺少 ' + cls);
  }
});

check('洞天宝库：山水页头、双页签、正在参悟主卡、功法典藏与自创传承都在本页收口', function () {
  const wxml = read('pages/skills/skills.wxml');
  const wxss = read('pages/skills/skills.wxss');
  const js = read('pages/skills/skills.js');
  assert.ok(/src="\{\{art\.landscape\}\}"/.test(wxml) && /src="\{\{art\.heroBook\}\}"/.test(wxml),
    '页头山水或正在参悟主卡的插画没接上');
  assert.ok(/src="\{\{item\.coverUrl\}\}"/.test(wxml)
    && /assetHost\.bag\('cover-' \+ book\.cover\)/.test(js),
    '功法典藏书封没按书封字段取图');
  assert.ok(/class="bag-pin[\s\S]{0,600}bindtap="openDetail"/.test(wxml),
    '正在参悟主卡不可点进静室');
  assert.ok(/class="bag-all[\s\S]{0,300}bindtap="onToggleAll"/.test(wxml)
    && /bindtap="onOpenFilter"/.test(wxml), '功法典藏的「全部」折叠或「筛选」入口丢了');
  assert.ok(!/sk-tabs-bar|imm-tabs/.test(wxml) && !/bindtap="onTab"/.test(wxml + js),
    '又回到旧的「功法 / 其他物品」分区页签');
  // 自创传承收进背包的第二枚页签：读数卡即页签本体，横幅新建卡与快捷功能都在本页，独立页已删。
  assert.ok(/data-tab="own"[\s\S]{0,400}bindtap="onSwitchTab"/.test(wxml)
    && /id="bag-own"/.test(wxml) && /class="bag-quick"/.test(wxml)
    && /onSwitchTab:\s*function/.test(js)
    && js.indexOf('/pages/own/own') < 0,
    '自创传承没收进背包页签，或还留着跳往独立页的旧路');
  assert.ok(/\.bag-pin\s*\{[\s\S]*?border-radius:\s*26rpx/.test(wxss)
    && /\.bag-card\s*\{[\s\S]*?width:\s*calc\(50% - 8rpx\)/.test(wxss), '主卡或双列书卡的版式没落地');
  // 书封只做外衣：同一门功法的书封与色调由固定映射给出，不随最近练习顺序漂移。
  assert.ok(/const COVER_OF = \{/.test(js) && /const COVER_CYCLE = \[/.test(js),
    '书封映射不是固定表，排序一变书就换皮');
});

check('远端素材：插画与道相走 asset-host 的 https 直链，主包不再带大图', function () {
  const host = require('../utils/asset-host.js');
  assert.strictEqual(host.ASSET_HOST, 'https://aiteacherpro.cn/canwu', '远端素材域名真源丢了');
  assert.strictEqual(host.bag('landscape'), 'https://aiteacherpro.cn/canwu/bag/landscape.png',
    '洞天宝库插画地址拼法变了');
  assert.strictEqual(host.portrait(2), 'https://aiteacherpro.cn/canwu/portrait/p2.png',
    '道相地址拼法变了');
  const js = read('pages/skills/skills.js');
  assert.ok(/assetHost\.bag\('landscape'\)/.test(js) && /assetHost\.bag\('hero-book'\)/.test(js)
    && /assetHost\.bag\('meditate'\)/.test(js), '背包页（含自创页签）插画没从 asset-host 取地址');
  assert.ok(/assetHost\.bag\('tab-wave'\)/.test(read('custom-tab-bar/index.js')),
    '底栏水波没从 asset-host 取地址');
  const portrait = read('components/portrait/portrait.js');
  assert.ok(/assetHost\.portrait\(0\)/.test(portrait) && /assetHost\.portrait\(i\)/.test(portrait),
    '道相组件还在用主包本地图片');
  // 大图已被迁到云主机（/opt/apps/canwu/），主包只留小图标；本地不留副本，防止又把包体顶回 2MB。
  ['assets/bag/landscape.png', 'assets/bag/hero-book.png', 'assets/bag/meditate.png',
    'assets/bag/tab-wave.png', 'assets/bag/cover-jade.png', 'assets/portrait/p0.png'].forEach(function (rel) {
    assert.ok(!fs.existsSync(path.join(ROOT, rel)), rel + ' 又回到主包了，会把包体顶回 2MB 上限');
  });
  // 生成中间产物（底图源图、字体子集）只留在本地或云主机，不打进小程序代码包。
  const cfg = JSON.parse(read('project.config.json'));
  ['assets/generated', 'dist', 'generated-images'].forEach(function (dir) {
    assert.ok(cfg.packOptions.ignore.some(function (x) {
      return x.type === 'folder' && x.value === dir;
    }), dir + ' 没排除出打包，中间产物会把代码包顶爆');
  });
});

check('可点 view 统一按压反馈，反馈样式落在全局基础层', function () {
  const css = read('app.wxss');
  assert.ok(/\.pressable \{/.test(css) && /\.pressable--on \{/.test(css), '按压反馈样式没定义');
  let total = 0;
  const perPage = {};
  for (const rel of WXML) {
    const text = read(rel);
    // 按「出现次数」数，不按标签切：practice.wxml 里有 `wx:if="{{a > b}}"` 这种含 `>` 的标签，
    // 用 `<view[^>]*>` 去切会漏掉一大半（曾经就这么少算了 11 处）。
    const hover = (text.match(/hover-class="pressable--on"/g) || []).length;
    const cls = (text.match(/class="[^"]*\bpressable\b[^"]*"/g) || []).length;
    assert.ok(cls >= hover, rel + ' 的按压元素没挂常态类：' + cls + ' 处 class / ' + hover + ' 处 hover-class');
    total += hover;
    perPage[rel] = hover;
  }
  // 门槛按页面算，不是全项目一个数：原来是「总数 ≥ 5」，删掉四五十处也不会红——
  // 它守的是「样式类存在」，不是「覆盖完整」（见 07-已修归档.md C1）。
  // 每个页面至少一处；四个主交互页按现状留两成余量（现 6 / 18 / 9 / 4）。
  const floor = {
    'pages/index/index.wxml': 2,
    'pages/practice/practice.wxml': 12,
    'pages/profile/profile.wxml': 6,
    'pages/skills/skills.wxml': 3,
  };
  Object.keys(floor).forEach(function (page) {
    assert.ok((perPage[page] || 0) >= floor[page],
      '主页面的按压反馈掉了：' + page + ' 只有 ' + (perPage[page] || 0) + ' 处，下限 ' + floor[page]);
  });
  Object.keys(perPage).forEach(function (page) {
    // 纯展示组件（duel-result）本来就没有可点元素，不按页面算。
    if (page.indexOf('components/') === 0) return;
    assert.ok(perPage[page] >= 1, page + ' 整页没有一处按压反馈');
  });
  assert.ok(total >= WXML.length * 3, '按压反馈总数不足：' + total + ' 处 / ' + WXML.length + ' 页');
});

check('全局基础层与常规页样式不写裸色值，尺寸走令牌', function () {
  const files = [
    'app.wxss', 'styles/immortal.wxss',
    'pages/index/index.wxss',
    'pages/skills/skills.wxss', 'pages/library/library.wxss', 'pages/battle/battle.wxss',
    'pages/profile/profile.wxss', 'pages/guide/guide.wxss',
    'pages/help/help.wxss', 'pages/log/log.wxss', 'pages/login/login.wxss',
    'pages/pick/pick.wxss',
  ];
  const raw = /#[0-9a-fA-F]{6}\b|rgba?\(\s*\d+\s*,\s*\d+\s*,\s*\d+/g;
  for (const f of files) {
    const hits = read(f).match(raw) || [];
    assert.strictEqual(hits.length, 0, f + ' 出现裸色值：' + hits.join(', '));
  }
  const css = read('app.wxss');
  assert.ok(/padding: var\(--page-top\) var\(--page-x\)/.test(css), '页面留白没走令牌');
  assert.ok(/var\(--z-sticky\)/.test(css) && /var\(--z-mask\)/.test(css), '层级没走令牌');
  assert.ok(/var\(--r-lg\)/.test(css) && /var\(--sh-card\)/.test(css), '圆角或阴影没走令牌');
  assert.ok(/var\(--fs-body\)/.test(css) && /var\(--fs-caption\)/.test(css), '字号没走令牌');
});

check('导航栏标题简洁统一，tab 页不重复 tabBar，配色交给主题变量', function () {
  const titles = require('../data/navigation.js').PAGE_TITLES;
  const appCfg = require('../app.json');
  const tabs = appCfg.tabBar.list.map(function (t) { return t.pagePath; });
  // 说明页的标题在 onLoad 里按主题动态设置（人物 · 说明），json 里留空。
  const dynamic = ['pages/help/help'];
  for (const p of pageFiles('.json')) {
    const cfg = JSON.parse(read(p.rel));
    const page = p.rel.replace(/\.json$/, '');
    if (dynamic.indexOf(page) >= 0 || tabs.indexOf(page) >= 0) {
      assert.ok(!cfg.navigationBarTitleText,
        p.rel + ' 的标题已交给别处（tabBar / 动态设置），json 里不该再写：' + cfg.navigationBarTitleText);
    } else {
      assert.ok(titles.indexOf(cfg.navigationBarTitleText) >= 0, p.rel + ' 标题不在统一命名表：' + cfg.navigationBarTitleText);
    }
    assert.ok(!cfg.navigationBarBackgroundColor && !cfg.navigationBarTextStyle,
      p.rel + ' 写死了导航栏配色，暗色下会穿帮');
  }
  // 说明页把「看的是哪一页」写进导航栏，页内就不再画第二个标题。
  const helpJs = read('pages/help/help.js');
  assert.ok(/setNavigationBarTitle/.test(helpJs), '说明页没有把主题写进导航栏');
  assert.ok(!/help-topic/.test(read('pages/help/help.wxml')), '说明页又画了页内标题');
});

// 每页都要同步皮肤：onLoad 一次（首屏就得上对色调）、onShow 一次（从别页回来时
// 玩家可能在设置里换过档）。这条原本只由 `scripts/verify.js` 静态守着，那个脚本
// 在 563c18b 被删后没人接手，于是「每页 syncPage」成了没人验的承诺。
check('每页都在 onLoad 与 onShow 里同步皮肤', function () {
  const appCfg = require('../app.json');
  const pages = appCfg.pages;
  assert.ok(pages.length >= 12, '页面清单少了：' + pages.length + ' 页');
  for (const page of pages) {
    const js = read(page + '.js');
    assert.ok(/onLoad/.test(js), page + ' 没有 onLoad');
    assert.ok(/onShow/.test(js), page + ' 没有 onShow');
    // 允许 `theme.syncPage(this)` 与 `pageTheme.syncPage(this)` 两种取名。
    const hits = (js.match(/syncPage\s*\(\s*this\s*\)/g) || []).length;
    assert.ok(hits >= 2,
      page + ' 只调了 ' + hits + ' 次 syncPage，onLoad 与 onShow 各要有一次');
  }
});

check('设计令牌覆盖色彩 / 字号 / 间距 / 圆角 / 层级 / 触控 / 动效 / 安全区', function () {
  const t = read('styles/tokens.wxss');
  for (const key of ['--c-bg', '--fs-body', '--sp-4', '--r-lg', '--sh-card', '--z-sticky',
    '--touch:', '--dur-fast', '--safe-bottom', '--lh-body', '--page-x', '--card-gap']) {
    assert.ok(t.indexOf(key) >= 0, '令牌表缺少 ' + key);
  }
  // 夜皮肤是一块类选择器（.pg--t-night），由 utils/theme.js 解析档位后挂上去；
  // 不许回到媒体查询——那样玩家手选白天就压不住「系统说是夜」。
  assert.ok(/\.pg--t-night\s*\{/.test(t), '没有 .pg--t-night 夜皮肤块');
  assert.ok(!/@media\s*\(\s*prefers-color-scheme/.test(t), '令牌表又按系统明暗翻色，手选档位会失效');
  assert.ok(/--night-bg:|--night-text:/.test(t), '夜色原色板缺失');
  assert.ok(/@import\s+"\.\/styles\/tokens\.wxss"/.test(read('app.wxss')), 'app.wxss 没引入令牌表');
});

check('文案真源：跨页复用文案只在 data/copy.js 写一次', function () {
  const copy = require('../data/copy.js');
  const all = WXML.map(read).join('\n');
  const shared = [
    copy.UI.loading, copy.UI.errorTitle, copy.UI.errorDesc,
    copy.UI.emptyLog, copy.UI.emptyBoard, copy.UI.emptySkills,
    copy.UI.sections.today, copy.UI.sections.battleCode,
    copy.UI.labels.boardSpec, copy.UI.labels.boardChange,
    copy.UI.labels.dailyLeft, copy.UI.labels.times,
  ];
  for (const text of shared) {
    assert.ok(all.indexOf('>' + text + '<') < 0, '页面又硬编码了共享文案：' + text);
  }
  for (const name of ['index', 'skills', 'library', 'battle', 'profile', 'guide', 'practice', 'help', 'log']) {
    const js = read('pages/' + name + '/' + name + '.js');
    assert.ok(/require\('\.\.\/\.\.\/data\/copy\.js'\)/.test(js), name + ' 没有引用文案真源');
    assert.ok(/copy: copy\.UI/.test(js), name + ' 没有把文案挂进 data');
  }
  // 「参悟」是入口，「开始参悟」才是打一局，两级不许混成一个词：
  //   practice = 从功法列表点进参悟页（不开局，看关卡与这一门）
  //   start    = 在参悟页里真的打一局（换熟练度）
  assert.ok(copy.UI.actions.start === '开始参悟', '打一局的按钮不叫「开始参悟」');
  assert.ok(copy.UI.actions.practice === '参悟', '进详情的按钮不叫「参悟」');
  assert.notStrictEqual(copy.UI.actions.start, copy.UI.actions.practice,
    '两个动作又叫成一个名字了');
  for (const bad of ['正在推演气机', '正在翻检藏经阁', '正在整理论道台', '正在展开道牒',
    '就差一点', '参 悟 · 等是保底，练才是加速']) {
    assert.ok(all.indexOf(bad) < 0, '旧文案口径又回来了：' + bad);
  }
});

check('术语解释：组件、词典与指南速查读同一份数据', function () {
  const copy = require('../data/copy.js');
  const keys = new Set();
  for (const t of copy.TERMS) {
    assert.ok(t.key && t.name && t.desc && t.group, '术语字段不全：' + JSON.stringify(t));
    assert.ok(!keys.has(t.key), '术语 key 重复：' + t.key);
    assert.ok(t.desc.length >= 10, t.name + ' 的解释太短');
    keys.add(t.key);
  }
  assert.ok(copy.TERMS.length >= 15, '术语词典覆盖不足');
  assert.strictEqual(copy.termOf('fene').name, '份例', 'termOf 查不到术语');
  assert.strictEqual(copy.termOf('not-exist'), null, 'termOf 对未知 key 应返回 null');
  let used = 0;
  for (const rel of WXML) {
    for (const m of read(rel).matchAll(/<term[^>]*term-key="([^"]+)"/g)) {
      // 动态绑定（{{item.demo}}）读页面里的字面量常量，见下面单独一条断言。
      if (m[1].indexOf('{{') === 0) continue;
      assert.ok(keys.has(m[1]), rel + ' 引用了不存在的术语：' + m[1]);
      used += 1;
    }
  }
  const demoTerm = /DEMO_TERM = '([^']+)'/.exec(read('pages/guide/guide.js'));
  assert.ok(demoTerm && keys.has(demoTerm[1]),
    '指南名词速查的示范术语不存在：' + (demoTerm ? demoTerm[1] : '未声明 DEMO_TERM'));
  // 术语释义统一进说明页的「名词速查」；就地角标按「一页最多一个问号」收敛，
  // 不设下限（能进说明页的不再单挂），但要挡住角标反弹成满屏「名词?」。
  assert.ok(used <= 4, '就地术语角标又铺开了：' + used + ' 处，应收敛进说明页名词速查');
  assert.ok(/copy\.TERMS/.test(read('pages/help/help.js')) && /help-term/.test(read('pages/help/help.wxml')),
    '说明页没有由词典生成的名词速查');
  for (const rel of WXML) {
    if (!/<term[^>]*term-key=/.test(read(rel))) continue;
    const cfgPath = rel.replace(/\.wxml$/, '.json');
    const cfg = JSON.parse(read(cfgPath));
    assert.ok(cfg.usingComponents && cfg.usingComponents.term === '../../components/term/term',
      cfgPath + ' 用了术语组件却没注册');
  }
  for (const ext of ['.js', '.json', '.wxml', '.wxss']) {
    assert.ok(fs.existsSync(path.join(ROOT, 'components/term/term' + ext)), '术语组件缺 ' + ext);
  }
  const guide = read('pages/guide/guide.js');
  assert.ok(/glossarySection\('十一'\)/.test(guide) && /copy\.TERMS/.test(guide),
    '指南名词速查不是由术语词典生成的');
});

check('信息架构：主页只做导航，说明独立成页，低频内容默认折叠', function () {
  const nav = require('../data/navigation.js');
  const appJson = require('../app.json');
  assert.strictEqual(appJson.tabBar.list.length, 3, 'tabBar 不是三页结构');
  assert.deepStrictEqual(appJson.tabBar.list.map(function (x) { return x.text; }),
    ['主页', '背包', '宗门'], '三个 tab 的名称或顺序不对');
  // 参悟不是 tab：它要带 ?skillId 才能对着某一门，而 tab 页不能带 query。
  // 留成 tab 的话，「点哪门功法练哪门」就做不到——只会进「上一次练的那门」。
  assert.ok(appJson.tabBar.list.every(function (t) { return t.pagePath !== 'pages/practice/practice'; }),
    '参悟页又回到 tabBar 了：那样点功法卡片只能进「上一次练的那门」');
  assert.strictEqual(nav.TILES.length, 6, '主页宫格不是 6 个入口');
  const index = read('pages/index/index.wxml');
  assert.ok(/class="imm-grid"/.test(index) && /bindtap="onTile"/.test(index), '主页没有宫格导航');
  assert.strictEqual((index.match(/bindtap="onQuickPractice"/g) || []).length, 0,
    '宗门页又挂回了参悟吸底按钮：参悟从背包与藏经阁进');
  assert.ok(index.indexOf('近况') < 0 && index.indexOf('就差一点') < 0, '主页仍有含糊区块标题');
  assert.ok(!/class="card card--ink rec-card"/.test(index), '主页还留着整张「今日之课」长卡');
  const skills = read('pages/skills/skills.wxml');
  assert.ok(/bindtap="openDetail"/.test(skills) && /bindtap="onToggleAll"/.test(skills),
    '洞天宝库：整张功法卡可点、典藏可展开');
  // 背包是双页签：功法收藏 / 自创传承两枚读数卡即页签本体，点谁亮谁；
  // 旧的「功法 / 其他物品」分区页签（copy.skillsTabs / onTab）不许回来。
  assert.ok(/bindtap="onSwitchTab"/.test(skills) && /bag-stat--on/.test(skills),
    '背包没有功法收藏 / 自创传承双页签');
  assert.ok(!/copy\.skillsTabs/.test(skills) && !/bindtap="onTab"/.test(skills),
    '背包还留着旧的「功法 / 其他物品」分区页签');
  assert.ok(/copy\.bagPage\.sectionTomes/.test(skills), '功法典藏标题没走文案真源');
  assert.ok(appJson.pages.indexOf('pages/library/library') >= 0, '藏经阁没有注册为独立子页');
  assert.ok(nav.TILES.some(function (t) { return t.url === '/pages/library/library'; }),
    '宗门宫格里没有藏经阁那一格');
  assert.ok(nav.TILES.every(function (t) { return t.url !== '/pages/shop/shop'; }),
    '宗门宫格里还留着旧的藏经阁路径');
  const battle = read('pages/battle/battle.wxml');
  assert.ok(/onToggleCode/.test(battle) && /\{\{codeOpen\}\}/.test(battle), '战力码没折叠');
  const profile = read('pages/profile/profile.wxml');
  assert.ok(/onToggleSfx/.test(profile) && /bindtap="openSettings"/.test(profile)
    && /wx:if="\{\{showSettings\}\}"/.test(profile), '设置没做成独立弹层');
  assert.ok(/imm-attrs/.test(profile) && /breakList/.test(profile), '人物页缺属性格或突破清单');
  const help = read('pages/help/help.wxml');
  assert.ok(/bindtap="onToggle"/.test(help) && /bindtap="onToggleTerms"/.test(help), '说明页分节不能展开');
  assert.ok(/open: false/.test(read('pages/help/help.js')), '说明页没有默认折叠');
  const guide = read('pages/guide/guide.wxml');
  assert.ok(/guide-toc/.test(guide) && /onJump/.test(guide) && /onToggleAll/.test(guide), '指南缺目录或全部展开');
  // 展开态只有 sections[i].open 一套：再并存一个 showAll，全局展开时点单节标题会「点了没反应」。
  assert.ok(/wx:if="\{\{item\.open\}\}"/.test(guide), '指南章节不能折叠');
  assert.ok(!/showAll/.test(guide), '指南又并存了 showAll 与 item.open 两套展开状态');
  assert.ok(/copy\.actions\.collapseAll/.test(guide) && /copy\.actions\.expandAll/.test(guide),
    '「全部展开」没有配套的「全部收起」');
  assert.ok(/onGoAction/.test(guide), '指南章节里没有「前去 XX」的下一步按钮');
  assert.ok(/guide-demo/.test(guide) && /<term term-key="\{\{item\.demo\}\}" \/>/.test(guide),
    '名词速查没有真的「?」示范');
  assert.ok(/id="\{\{item\.id\}\}"/.test(guide) && /pageScrollTo/.test(read('pages/guide/guide.js')),
    '目录点了只展开不滚动，不算直达');
  // 进度只有「X / Y」一种写法：斜杠两侧留空格，不写成 a/b，也不在 WXML 里拼中文单位。
  let progress = 0;
  for (const rel of WXML) {
    const s = read(rel);
    const pairs = s.match(/\}\}[ \t]*\/[ \t]*\{\{/g) || [];
    const bad = pairs.filter(function (x) { return x !== '}} / {{'; });
    assert.deepStrictEqual(bad, [], rel + ' 的进度写成了无空格的 a/b');
    progress += pairs.length;
  }
  assert.ok(progress >= 5, '进度写法疑似被改散：只找到 ' + progress + ' 处「X / Y」');
  assert.ok(/copy\.formatCost/.test(read('pages/library/library.js'))
    && /copy\.formatGain/.test(read('pages/index/index.js')), '文案真源的格式化函数没接进页面');
});

check('指南目录按新手阅读流排：先挂机保底与资源，主动玩法在后', function () {
  const src = read('pages/guide/guide.js');
  const names = [];
  for (const m of src.matchAll(/title: '[一二三四五六七八九十]+ · ([^']+)'/g)) names.push(m[1]);
  assert.deepStrictEqual(names, [
    '怎么变强', '离线吐纳之规', '灵力与灵石', '战力从哪来', '段位与境界',
    '参悟与盘面', '切磋与战力码', '称号与道牒',
    '存档与换设备', '成就与榜单',
  ], '指南目录顺序又变了：新手要先搞懂挂机保底与资源，再学主动玩法');
  assert.ok(/SECTIONS\.push\(glossarySection\('十一'\)\)/.test(src), '名词速查不在最后一节');
  // 段位举例的关数必须跟着真源走：038 轮战力表改对后，相邻的「小成＝第 11 关」
  // 还是错的（11 是入门），只有对着 world.TIERS 算才拦得住。
  const tiers = require('../data/world.js').TIERS;
  const minor = tiers.filter(function (t) { return t.name === '小成'; })[0];
  assert.ok(minor && src.indexOf('「这门小成了」与「这门走通第 ' + minor.threshold + ' 关」') >= 0,
    '指南的段位举例关数与 world.TIERS 不一致');
  const no = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一'];
  let i = 0;
  for (const m of src.matchAll(/title: '([一二三四五六七八九十]+) · /g)) {
    assert.strictEqual(m[1], no[i], '第 ' + (i + 1) + ' 节编号不是「' + no[i] + '」');
    i += 1;
  }
});

check('功法命名统一：类别·四到六字正名，前缀严格等于类别', function () {
  const skills = require('../data/skills.js');
  const practice = require('../data/practice.js');
  assert.deepStrictEqual(skills.validateNames(), [], '命名规范校验没通过');
  assert.ok(skills.NAME_RULE && skills.NAME_RULE.sep === '·', '缺少命名规则真源');
  assert.ok(skills.NAME_RULE.titleMin >= 4, '正名下限低于四字：三字说不清盘上做什么');
  assert.ok(skills.NAME_RULE.titleMax <= 6, '正名上限高于六字：卡片一行放不下');
  for (const s of skills.SKILLS) {
    const parts = s.name.split(skills.NAME_RULE.sep);
    assert.strictEqual(parts.length, 2, s.id + ' 名字不是两段式');
    assert.strictEqual(parts[0], s.type, s.id + ' 前缀与类别不一致');
    assert.ok(parts[1].length >= skills.NAME_RULE.titleMin && parts[1].length <= skills.NAME_RULE.titleMax,
      s.id + ' 正名「' + parts[1] + '」不在 ' + skills.NAME_RULE.titleMin + '–' + skills.NAME_RULE.titleMax + ' 字之间');
    assert.ok(skills.NAME_RULE.suffixes.indexOf(parts[1].slice(-1)) >= 0, s.id + ' 正名末字不是体裁字');
    assert.ok(!/入门|基础|初级|小|大/.test(parts[1]), s.id + ' 正名带了等级词');
    assert.ok(practice.FAMILIES[s.type], s.id + ' 类别不在游戏族表内');
    // 三字名一律退役：它们正是「看不懂这一门干什么」的来源。
    assert.notStrictEqual(parts[1].length, 3, s.id + ' 又出现了三字正名');
  }
  // 现存功法里不许再出现「有的没前缀」或「前缀和类别对不上」。
  assert.strictEqual(skills.SKILLS.length, 13, '功法数变了，命名断言要同步');
  const names = skills.SKILLS.map(function (s) { return s.name; });
  assert.strictEqual(new Set(names).size, names.length, '功法名重复');
  // 旧三字名不许回表。
  const legacy = ['阵法·点灯诀', '灵植·三秀诀', '合术·叠元诀', '辨术·辨魁诀', '御灵·并蒂引'];
  for (const old of legacy) {
    assert.ok(names.indexOf(old) < 0, '旧三字名又回到功法表：' + old);
  }
});

check('功法图鉴：未习得也能查全玩法、收益与习得路径', function () {
  const game = require('../utils/game.js');
  const skills = require('../data/skills.js');
  const js = read('pages/library/library.js');
  const wxml = read('pages/library/library.wxml');
  const wxss = read('pages/library/library.wxss');
  assert.ok(/getSkillDetail\(/.test(js), '藏经阁没有从引擎取图鉴详情');
  assert.ok(/onPrimary: function/.test(js) && /onToggleGuide: function/.test(js), '图鉴缺主按钮或玩法展开');
  assert.ok(/detail\.guide\.steps/.test(wxml) && /detail\.guide\.terms/.test(wxml), '弹窗没展示玩法步骤与盘面符号');
  assert.ok(/detail\.gainLines/.test(wxml) && /detail\.stageRules/.test(wxml), '弹窗没写练成收益与本门新法');
  assert.ok(/detail\.unlock\.(label|text|hint|percent)/.test(wxml), '弹窗没写习得路径与进度');
  assert.ok(/bindtap="openDetail"/.test(wxml) && /onCardAction/.test(wxml) && /item\.actionText/.test(wxml),
    '卡片没有明确的可点详情 / 动作入口');
  assert.ok(!/skill-card--dim|opacity/.test(wxml + wxss), '未习得卡片又被压灰成不可点的样子');
  assert.ok(/\.codex__block/.test(wxss) && /\.codex__note/.test(wxss), '图鉴分区样式没落地');
  // 引擎层：锁定的掉落功法也必须返回完整说明与可执行的下一步。
  // 2026-11 起唯一一门「切磋掉落」是太虚照见诀（天阶已无功法，但这条路径必须还在）。
  const s = game.createNewState();
  const d = game.getSkillDetail(s, 'taixu');
  assert.ok(!d.unlocked, '掉落功法初始不该是已习得');
  assert.ok(d.guide && d.guide.steps.length >= 2 && d.guide.terms.length >= 2, '锁定功法看不到玩法说明');
  assert.ok(d.gainLines.length >= 3 && d.stageRules !== undefined, '锁定功法看不到练成收益');
  assert.ok(d.unlock.kind === 'battle' && d.unlock.action === 'battle', '掉落功法没给去切磋的路径');
  assert.ok(d.statusText && d.effectNote, '缺状态或特效生效说明');
  for (const sk of skills.SKILLS) {
    const item = game.getSkillDetail(s, sk.id);
    assert.ok(item.previewInline && item.unlock.label, sk.id + ' 卡片缺玩法速记或习得标签');
  }
});

check('图鉴文案走文案真源，解释统一收进「说明」页', function () {
  const copy = require('../data/copy.js');
  const help = require('../data/help.js');
  const wxml = read('pages/library/library.wxml');
  const helpJs = read('pages/help/help.js');
  assert.ok(copy.termOf('codex'), '术语词典缺「功法图鉴」');
  assert.ok(/copy\.TERMS/.test(helpJs), '说明页名词速查不是由术语词典生成的');
  assert.ok(/topics|topicOf\(/.test(helpJs), '说明页没按主题取真源');
  // 弹窗只保留三个必要小标题；盘面符号与本门新法不另起标题，直接跟在区块里。
  for (const k of ['codexPlay', 'codexGain', 'codexUnlock']) {
    assert.ok(copy.UI.sections[k], '区块文案缺 ' + k);
    assert.ok(wxml.indexOf('copy.sections.' + k) >= 0 || wxml.indexOf('sections.' + k) >= 0, '弹窗没引用 ' + k);
  }
  // 「锁的是开练不是查阅」这句话从列表移到说明真源，列表只留数值与按钮。
  const codex = help.topicOf('skills').sections.filter(function (s) { return s.key === 'codex'; })[0];
  assert.ok(codex && /未习得也能查全本/.test(codex.lines.join('')), '说明真源没讲清图鉴的锁与不锁');
  assert.ok(!/copy\.hints\./.test(wxml), '功法页又把提示长句印回列表');
  assert.ok(copy.UI.states.learned && copy.UI.states.buyable, '状态文案没进真源');
  assert.ok(copy.UI.actions.goSkills && copy.UI.actions.goBattle, '动作文案没进真源');
});

check('主页宫格各进各的子页，不再借道别的 tab', function () {
  const nav = require('../data/navigation.js');
  const app = JSON.parse(read('app.json'));
  const tabs = app.tabBar.list.map(function (t) { return t.pagePath; });
  assert.strictEqual(nav.TILES.length, 6, '主页宫格不再是六格');
  const urls = nav.TILES.map(function (t) { return t.url; });
  assert.strictEqual(new Set(urls).size, urls.length, '宫格有重复去处');
  for (const t of nav.TILES) {
    const rel = t.url.replace(/^\//, '');
    assert.ok(app.pages.indexOf(rel) >= 0, t.label + ' 指向不存在的页面');
    // 关键：不能一格「看着是子页、点进去跳到别的 tab」。
    assert.ok(tabs.indexOf(rel) < 0, t.label + ' 仍然跳去 tab 页 ' + rel);
  }
  // 子页都是独立四件套，且页面里不再自绘返回。
  for (const name of ['board', 'titles', 'secret', 'library']) {
    for (const ext of ['.js', '.json', '.wxml', '.wxss']) {
      assert.ok(fs.existsSync(path.join(ROOT, 'pages/' + name + '/' + name + ext)), name + ' 缺 ' + ext);
    }
    assert.ok(!/imm-head__back/.test(read('pages/' + name + '/' + name + '.wxml')), name + ' 又画了页内返回');
    assert.ok(!/onBack/.test(read('pages/' + name + '/' + name + '.js')), name + ' 还留着没人调用的 onBack');
  }
  // 参悟直达：功法页卡片与藏经阁图鉴都直达 pages/practice，
  // 中间那层「功法详情」页已经并进参悟页，全项目不许再出现它的路径。
  for (const name of ['index', 'skills', 'profile', 'practice', 'battle', 'secret']) {
    const src = read('pages/' + name + '/' + name + '.js');
    assert.ok(src.indexOf('/pages/cultivate/') < 0, name + ' 还指向已经删掉的功法详情页');
  }
  assert.ok(!/\/pages\/practice\/practice\?skillId=/.test(read('pages/index/index.js')),
    '宗门页又挂回了参悟入口');
  assert.ok(/\/pages\/practice\/practice\?skillId=/.test(read('pages/skills/skills.js')),
    '功法页点卡片没有直达参悟页');
  assert.ok(/\/pages\/practice\/practice\?skillId=/.test(read('pages/library/library.js')),
    '藏经阁图鉴没有直达参悟页');
  // 榜单只在一个页面里出现：仙门切磋页不再复述前十，否则两处都能打、两处都要刷新。
  assert.ok(!/refreshBoard|onFightRival/.test(read('pages/battle/battle.js')),
    '仙门切磋页又接回了榜单（榜单只在战力仙榜页）');
  assert.ok(/onGoBoard/.test(read('pages/battle/battle.js')), '仙门切磋页缺少去仙榜的指路');
});

check('三连互换：局内 hint 必须留住代价句，不许被纯计数覆盖', function () {
  const m = read('minigames/match.js');
  const pd = require('../data/practice.js');
  const tip = pd.getMethod('harvest').tip;
  assert.ok(/扣 \d+ 手当量分/.test(tip), '准备页代价句没写清扣多少：' + tip);
  assert.ok(/const costText = ctx\.tip \|\|/.test(m), '局内没接住准备页的代价句');
  assert.ok(/vm\.hint = costText \+/.test(m), 'syncHud 又把 hint 冲成纯计数了');
  assert.ok(!/vm\.hint = '照畦/.test(m), 'hint 又变回提示按钮的说明');
  const page = readPracticePage();
  assert.ok(/tip = practiceData\.tipFor\(/.test(page), '准备页没把按档代价句传给玩法');
  assert.ok(!/tip: method\.tip/.test(page), '参悟页还有一处写死的功法表代价句没跟着档走');
  // 扣分权重按档变，代价句不能还是那句写死的「扣 2 手当量」。
  assert.ok(/扣 1 手当量分/.test(pd.tipFor(pd.getMethod('harvest'), 'novice'))
    && /扣 3 手当量分/.test(pd.tipFor(pd.getMethod('harvest'), 'full')),
    '代价句没跟着本档扣分权重走');
});

check('「错换」已统一为「无效互换」：玩家可见文件不留旧词', function () {
  const files = [
    'minigames/match.js', 'data/guides.js', 'data/skills.js', 'data/practice.js',
    'data/help.js', 'pages/practice/practice.js', 'pages/practice/practice.wxml',
    'README.md',
  ];
  for (const f of files) {
    assert.ok(!/错换/.test(read(f)), f + ' 还留着旧词「错换」');
  }
  assert.ok(/无效互换/.test(read('data/guides.js')), '玩法说明没定义「无效互换」');
  assert.ok(/无效互换/.test(read('minigames/match.js')), '局内 HUD 没用新词');
});

check('三连互换：目标文案与提示按钮名各只有一份真源', function () {
  const pd = require('../data/practice.js');
  const method = pd.getMethod('harvest');
  // 评级退役后，这一门只剩「本局目标」一条会写数字的线：五段目标都要带数量上屏，
  // 并与局内 meter 共用 matchGoalLine——准备页写 18 株、局内判定 15 株就是骗人。
  const pdSrc = read('data/practice.js');
  const matchSrc = read('minigames/match.js');
  assert.ok(!/MATCH_GRADE_X|gradeLinesOf|sLineOf/.test(pdSrc),
    'data/practice.js 还留着三连互换的评级线');
  assert.ok(!/gradeLimits|gradeLinesOf|MATCH_GRADE_X/.test(matchSrc),
    'match.js 还按评级线判档');
  const goalLines = [1, 11, 51, 201, 501].map(function (lv) {
    return pd.matchGoalLine(pd.buildParamsAt(method, lv));
  });
  ['收灵草 100 株', '收够指定色 18 株', '做出 5 次连锁', '破开 5 格石皮', '2 枚灵种全部落到底行']
    .forEach(function (want, i) {
      assert.ok(goalLines[i].indexOf(want) >= 0, '第 ' + (i + 1) + ' 段目标没写出数量：' + goalLines[i]);
    });
  assert.ok(read('pages/practice/practice.wxml').indexOf('roundGoalText') < 0,
    '准备页又摆回本局目标那一行：目标在局内横幅给');
  assert.ok(/function goalText\(\)/.test(matchSrc),
    '局内目标没由玩法模块从真源给');
  // 局内那张「评级卡」随评级一起撤了；留下的是计数型目标句（goalText）与进度条。
  assert.ok(/function goalText\(\)/.test(matchSrc) && /goalText\(\)/.test(matchSrc),
    '局内目标句不见了，玩家看不出这一局要收多少');
  assert.ok(!/gradeBy|gradeNow|gradeLimits|showGradeNow/.test(matchSrc), 'match.js 还留着评级代码');
  assert.ok(/vm\.extras\.showMeter = true/.test(read('minigames/match.js')),
    '局内目标进度条被 showMeter 挡着，目标算出来却不上屏');
  const gd = require('../data/guides.js').guideOf('match');
  const rules = gd.scoring + gd.steps.join('');
  assert.ok(/做成即收工/.test(rules), '目标口径没写清「做成即收工」');
  assert.ok(!/控制无效互换次数|同时控制/.test(rules), '把无效互换错写成拿 S 的附加条件');
  assert.ok(!/S 档|S 线|评级/.test(rules), '玩法说明里还留着评级口径');
  assert.strictEqual(pd.hintLabelOf('match'), '照畦', '提示按钮名没和局内、名词速查统一');
  assert.ok(/hintLabel: practiceData\.hintLabelOf\(gameId\)/.test(readPracticePage()),
    '页面又把提示按钮名硬编码成三元');
});

check('局内代价句不再被覆盖：所有玩法的 vm.hint 都要带着它', function () {
  const methods = require('../data/practice.js').PRACTICE_METHODS;
  let covered = 0;
  for (const m of methods) {
    const src = read('minigames/' + m.game + '.js');
    const lines = src.split('\n').filter(function (l) { return /vm\.hint\s*=/.test(l); });
    for (const line of lines) {
      covered += 1;
      assert.ok(/vm\.costText|costText|deadCost/.test(line),
        'minigames/' + m.game + '.js 的 hint 又把代价句冲掉了：' + line.trim());
    }
  }
  assert.ok(covered >= 9, '覆盖点数量不对，断言可能没扫全：' + covered);
  assert.ok(/costText: hint/.test(read('minigames/common.js')), 'makeVm 没把代价句存成 vm.costText');
});

check('阵灯推演：代价句按阶段出现，盘面只画图形不写汉字', function () {
  const L = require('../minigames/lights.js');
  const pd = require('../data/practice.js');
  const method = pd.getMethod('arrayEye');
  function boot(perks) {
    let vm = null;
    const c = L.create({
      params: pd.buildParams(method, 'novice'), perks: perks, theme: { glyph: '●' },
      tip: method.tip, render: function (v) { vm = v; }, finish: function () { },
    });
    c.destroy();
    return vm;
  }
  const base = boot({ tier: 0 });
  // 感应的代价写在按钮旁边，而且是「花步数」不是「封顶」——它和走错落在同一把尺子上。
  assert.ok(/每看一眼算 2 步/.test(base.hint), '简单档没讲阵眼感应的代价：' + base.hint);
  assert.ok(/余量 \d+ 步/.test(base.hint), '简单档没讲步数余量：' + base.hint);
  assert.ok(!/死门/.test(base.hint), '未解锁死门就提前讲死门了：' + base.hint);
  const high = boot({ tier: 4 });
  assert.ok(/触死门罚 2 步/.test(high.hint), '大成档没讲死门代价：' + high.hint);
  assert.ok(/每看一眼算 2 步/.test(high.hint), '大成档把阵眼感应的代价丢了');

  const src = read('minigames/lights.js');
  assert.ok(/OFF_GLYPH = '○'/.test(src) && /DEAD_GLYPH = '✕'/.test(src), '盘面符号没换成图形');
  assert.ok(!/label = '忌'|label = '暗'|\(theme\.glyph \|\| '明'\)/.test(src), '盘面又写回汉字了');
  for (const cell of high.cells) {
    assert.ok(!/[一-龥]/.test(cell.label), '盘面格子里还有汉字：' + cell.label);
  }
  const css = read('pages/practice/practice.wxss');
  assert.ok(/\.cell--dead \{[^}]*background: #8d3b32/.test(css), '死门没和暗格拉开颜色');
  const gd = require('../data/guides.js').guideOf('lights');
  assert.ok(/● \/ ○/.test(gd.terms.map(function (t) { return t.name; }).join('')), '名词速查没讲图形');
  assert.ok(gd.inline.indexOf('忌') < 0, '速记又提前写死门');
  assert.ok(/比(本盘)?最优多走了几步/.test(gd.scoring), '走通口径没写清按「比最优多走几步」比');
  assert.ok(/阵溃/.test(gd.scoring), '评级口径没写清阵溃');
});

check('星罗烛天诀：简介对齐熄灯谜题，死门误触有独立触感', function () {
  const sk = require('../data/skills.js').SKILLS.filter(function (s) { return s.method === 'arrayEye'; })[0];
  assert.ok(/上下左右四格/.test(sk.desc), '功法简介没讲清翻转四格');
  assert.ok(/上下左右四格/.test(read('data/practice.js')), '准备页副标题没讲清翻转四格');
  const page = readPracticePage();
  // 死门误触的轻震：由玩法模块声明（haptic.bad），页面经 hapticOf 带进特效层——不再按门名判断。
  assert.strictEqual(require('../minigames/index.js').hapticOf('lights').bad, 'light', '阵灯推演没声明「误判轻震」，触了死门没有触感');
  assert.ok(/haptic: self\.haptic/.test(page) && /ctx\.haptic && ctx\.haptic\.bad/.test(page),
    '页面没把玩法的触感声明带进特效层，死门误触不震');
  assert.ok(/触了死门/.test(read('minigames/lights.js')), '死门没有独立浮字');
  assert.ok(/HINT_LABELS[\s\S]{0,120}lights: '阵眼感应'/.test(read('data/practice.js')),
    '提示按钮名没和 HUD 统一');
});

check('境界超限：文案只从 copy.js 出，讲清加价的是耗气而不是进度', function () {
  const copy = require('../data/copy.js');
  const page = readPracticePage();
  const eng = readEngine();
  // 准备屏不再摆境界修正句（公式全文在说明页），只保留图鉴从真源出文案。
  assert.ok(!/copy\.decayText\(/.test(page), '准备页又拼回衰减文案，该只在说明页讲口径');
  assert.ok(/copy\.decayText\(/.test(eng), '图鉴又自己拼衰减文案');
  assert.ok(!/收益只剩三成/.test(page) && !/收益仅剩 30%/.test(eng), '还有硬编码的衰减句');
  // 超上限是加价，还能练：三句都要在。
  const above = copy.decayText('above', '元婴');
  assert.ok(/人物境界已超/.test(above) && /耗气 ×1\.5/.test(above), '没说清加价落在耗气上');
  assert.ok(/照样能练/.test(above), '超过上限那条没写明「还能练」，会被读成这门作废了');
  assert.ok(/进度照推/.test(above) && /属性加成照拿/.test(above),
    '没排除属性与进度的误解');
  assert.ok(!/评级/.test(above), '超上限文案又提评级了');
  // 未到门槛是硬门槛：这里只能说「修不动」，不许再写 ×1.5——那是加价，不是禁练。
  const below = copy.decayText('below', '金丹');
  assert.ok(/修不动/.test(below), '未到门槛没写清是硬门槛');
  assert.ok(!/×1\.5/.test(below), '未到门槛却说「加价」，会把禁练读成还能练');
});

check('「练不了」只由学习门槛决定：收益上限不许拿去拦人', function () {
  // 金丹期练黄阶是这条的活样本：黄阶上限只到筑基，把上限当门槛就会说「需炼气境界方能修习」。
  const wxml = read('pages/library/library.wxml');
  const js = read('pages/library/library.js');
  assert.ok(/wx:if="\{\{!detail\.realmReady\}\}"[^>]*>需「/.test(wxml),
    '功法图鉴的门槛句没挂 realmReady');
  assert.ok(!/realmOk/.test(wxml) && !/realmOk/.test(js), '又把门槛与收益合成一个布尔了');
  assert.ok(/realmReady/.test(js), '藏经阁分区的排序没按学习门槛判断');
});

check('评级机制整体退役：评级名与分档倍率都不再留真源', function () {
  const copy = require('../data/copy.js');
  assert.strictEqual(copy.GRADE_TITLE, undefined, '评级中文名表还在');
  assert.ok(!/GRADE_TITLE|GRADE_FACTOR|GRADE_COLOR/.test(read('data/copy.js')), '文案层还留着评级常量');
  assert.ok(!/GRADE_TITLE|GRADE_FACTOR|GRADE_COLOR/.test(read('data/world.js')), '世界数据还留着评级常量');
  assert.ok(!/gradeName = \{/.test(readPracticePage()), '参悟页还自写一套评级名');
  assert.ok(!/copy\.GRADE_TITLE/.test(readPracticePage()), '参悟页还在读评级名');
  assert.ok(!/copy\.GRADE_TITLE/.test(readEngine()), 'utils/game/ 还在读评级名');
});

check('每套玩法的代价句在局内真的看得见（运行时探针）', function () {
  const pd = require('../data/practice.js');
  for (const m of pd.PRACTICE_METHODS) {
    const M = require('../minigames/' + m.game + '.js');
    let vm = null;
    const c = M.create({
      params: pd.buildParams(m, 'novice'), perks: { tier: 0 }, theme: {},
      tip: m.tip, render: function (v) { vm = v; }, finish: function () { },
    });
    // 死门是大成才解锁的进阶规则，未解锁时阵灯推演只讲阵眼感应与步数余量的代价，不提前讲死门。
    const expected = m.game === 'lights' ? '每看一眼算 2 步' : m.tip;
    assert.ok(vm.hint.indexOf(expected) >= 0,
      m.game + ' 开局后代价句不见了：' + vm.hint);
    c.destroy();
  }
});

check('只奖不罚：连练递减全站清零，换门的「省气」有单一真源', function () {
  const files = ['pages/practice/practice.js', 'pages/guide/guide.js',
    'data/help.js', 'data/world.js', 'data/copy.js'];
  for (const f of files) {
    assert.ok(!/心浮气躁|收益递减|restless|repeatCount/.test(read(f)),
      f + ' 还留着连练递减的旧口径');
  }
  assert.ok(!/心浮气躁|收益递减|restless|repeatCount/.test(readEngine()),
    'utils/game/ 还留着连练递减的旧口径');
  // 触类旁通从「多拿资源」换成了「少花灵力」，真源搬进了 data/economy.js。
  const economy = require('../data/economy.js');
  assert.strictEqual(economy.CROSS_QI, 0.92, '换门省气系数没进数值真源');
  assert.ok(/const CROSS_QI = 0\.92;/.test(read('data/economy.js')), '省气真源没写在常量段');
  assert.ok(/if \(opt\.cross\) cost \*= CROSS_QI/.test(read('data/economy.js')),
    'practiceQiCost 没把换门省气乘进去');
  const world = require('../data/world.js');
  assert.strictEqual(world.CROSS_BONUS, undefined, 'world.js 还留着旧换门倍率');
  // 换门省气 / 连练不减的口径已收进说明页，准备屏不再摆 repeatNote 文字。
  assert.ok(!/copy\.practiceNote|repeatNote/.test(readPracticePage() + read('pages/practice/practice.wxml')),
    '换门口径文字又贴回准备屏了');
  assert.ok(/连练不减所得/.test(read('data/help.js')), '说明页没接住连练不减的口径');
  // 回关护栏：现在这条是**结构性**的，不再靠折减系数。
  // 「回关不推进度」⇒ 往回刷的进度恒为 0，所以「哪条曲线更划算」这个问题不再需要算折减。
  // 旧版的「6000 点预算下只刷第 1 关不许反超逐关进」从 v9 起就空跑：刷法名改名之后
  // 两条曲线都落进 else 分支，等于拿逐关进比逐关进（见 08-待拍板清单.md D12）。
  const sim = read('scripts/simulate.js');
  assert.ok(/只刷第 1 关推了/.test(sim), '模拟里没有断言守着「往回刷推不动关」');
  assert.ok(/easy\.steps === 1/.test(sim) && /belowOne\.steps === 1/.test(sim),
    '两条「往回刷」的曲线没被断言卡在第 1 关');
  assert.ok(!/mode: 'novice'|mode: 'below'/.test(sim),
    '刷法名又写回了 runBudget 不认识的值——那两条曲线会静默变成逐关进');
});

check('已持功法按最近练过的在前，藏经阁仍是兑换顺序', function () {
  const js = read('pages/skills/skills.js');
  const libJs = read('pages/library/library.js');
  const engine = readEngine();
  // 列表的职责是「我手上有什么」，顺序就该按「我刚碰过谁」。
  // 「离下一段最近」是主页「今日之课」的判据；搬到列表上只会让列表天天变，
  // 玩家找不到昨天在练的那门——2026-11 按实际反馈改成「最近练过的在前」。
  assert.ok(/learned\.sort\(engine\.orderLearned\)/.test(js),
    '已持玉简没按 lastAt 排：最近练过的那门会沉下去');
  assert.ok(!/learned\.sort\([\s\S]{0,400}recommendScore/.test(js),
    '已持玉简又改回推荐排序了：列表会跟着推荐算法天天变');
  // 第二级兜底必须是「已走通关数降序」，不能直接落到正名。
  // 2026-11 实测踩过：那份存档的 lastAt 与 records.at 全是 0，两级排序每次都落到
  // 字典序（13 门按码点 4e00 / 4e07 / 4e09 / 4e5d … 严格递增），玩家看到的是
  // 「改了但跟没改一样」。字典序是最没有信息量的顺序，兜底必须再带一层「投入」。
  // 比较函数在引擎里（`orderLearned`），另一头有跑结果的断言（`rank.test`）。
  assert.ok(/function orderLearned[\s\S]{0,600}a\.cleared !== b\.cleared/.test(engine),
    '引擎里的 orderLearned 少了「已走通关数降序」这一级：全表无时间戳时会退化成按门名');
  // 置顶在练卡必须认「最近练过的那门」，不能拿 recommend 顶替：练了别的功法卡片要跟着换人。
  assert.ok(/learned\[0\]\.lastAt > 0 \? learned\[0\] : engine\.recommend\(state\)/.test(js),
    '背包置顶在练卡没认最近练过的那门：练了别的仍停在推荐门上');
  // 时间戳必须真的被写进去。只声明不写，全表 lastAt 恒 0，
  // 排序会静默退化成「按门名」——看起来正常，其实「最近玩」根本没生效。
  assert.ok(/rec\.lastAt = Date\.now\(\)/.test(engine), '参悟结算没有写 rec.lastAt');
  assert.ok(/lastAt: Math\.floor\(num\(r\.lastAt, 0\)\)/.test(engine), '读档没给 lastAt 兜底');
  // 「确实打了但不出结算」的两条路也必须记钟，否则玩家结束/返回十次，列表纹丝不动。
  // 2026-11 真机反馈就是这么来的：applyPractice 里早写着「失败也记」，
  // 可中途结束与局中返回根本不经过它。两头都守：函数在引擎，两处在页面调。
  assert.ok(/function touchSkill/.test(engine) && /touchSkill: touchSkill/.test(engine),
    '引擎没有 touchSkill：结束 / 返回这两条路没法记钟');
  const pg = readPracticePage();
  // 记钟只有一处实现（markTouched），结束 / 返回 / 切页都调它。
  assert.ok(/markTouched: function[\s\S]{0,400}engine\.touchSkill\(s, skillId\)/.test(pg),
    '记钟没走到 engine.touchSkill：结束一局回去列表顺序不变（玩家判定为「没生效」）');
  // 主页「今日之课」仍只由 recommendScore 出，不许被列表顺序带过去。
  assert.ok(/function recommendScore/.test(engine) && /recommendScore: recommendScore/.test(engine),
    '推荐口径没有单一真源');
  // 藏经阁是兑换顺序，不是推荐顺序：换得起的不该被「离圆满最近但买不起」的顶下去。
  assert.ok(/pending\.sort\(/.test(libJs), '藏经阁没有自己的排序');
  assert.ok(!/pending\.sort\([\s\S]{0,240}recommendScore/.test(libJs),
    '藏经阁改用推荐排序了：换得起的会被换不起的顶到下面');
});

// 2026-11-24 从「玉简排序」那条里拆出：原来断言体里验了三出口作废，但用例标题
// 只讲排序，机器按输出标题做差集时认不出这个场景（R_D 报缺陷 SC-RUN-LEAVE-VOID）。
// 一条断言指认一个场景，标题本身就是观测特征。
check('局中切页与导航返回都走统一作废结账口', function () {
  const pg = readPracticePage();
  assert.ok(/onAbandon:[\s\S]{0,1600}self\.closeAbandonedRound\(\)/.test(pg),
    '中途结束没走统一结账：离开路径各写一套，早晚分叉');
  assert.ok(/onHide:[\s\S]{0,600}this\.closeAbandonedRound\(\)/.test(pg) &&
    /onUnload:[\s\S]{0,400}this\.closeAbandonedRound\(\)/.test(pg),
    '局中离开没结账：onHide 管切页/切后台，onUnload 管导航返回（返回只走后者）');
  // 结账只写一处：记钟在 closeAbandonedRound 里。
  // 这一局作废，是靠「进度只在 applyPractice 里推」保证的——那个口子根本不进它。
  const abandonBody = (pg.match(/closeAbandonedRound: function[\s\S]*?\n  \},/) || [''])[0];
  assert.ok(abandonBody.length > 0, '没找到 closeAbandonedRound 的函数体');
  assert.ok(/this\.markTouched\(\)/.test(abandonBody), '局中离开没记钟：列表看不到「刚碰过这门」');
  assert.ok(!/applyPractice/.test(abandonBody),
    '作废这一局竟然能走到 applyPractice：进度会被白送');
});

check('左上角返回与「结束」是同一件事：都先问一句', function () {
  const pg = readPracticePage();
  // 2026-11 真机反馈：右上角「结束」会弹确认，左上角返回静默丢盘，同一个页面两种脾气。
  // 小程序没有 onBackPress，拦原生返回只有官方这一个口子：
  // wx.enableAlertBeforeUnload —— 导航栏返回 / 安卓 back 键会先弹询问。
  assert.ok(/wx\.enableAlertBeforeUnload\(/.test(pg),
    '没挂返回询问：左上角返回仍然一句不问就把这一局丢掉');
  assert.ok(/armLeaveGuard:[\s\S]{0,320}inRound\(\)/.test(pg),
    '返回询问没按「在局中」判据挂：准备页、结算卡上也会弹');
  // 撤守卫的点要够：出结算 / 留在终局那一屏 / 再来一局 / 返回 / 倒数中反悔 / 离开页面。
  // 少一处就会在「这一局早打完了」的时候被问「本局作废」。
  const disarms = (pg.match(/this\.disarmLeaveGuard\(\)/g) || []).length;
  assert.ok(disarms >= 6, '撤返回询问的地方只有 ' + disarms + ' 处，打完一局还会挨弹窗');
  // 两处文案同源：结束弹窗与返回询问要说同一句话，各写一份早晚改漏一处。
  assert.ok(/content: this\.abandonText\(true\)/.test(pg) &&
    /enableAlertBeforeUnload\(\{ message: this\.abandonText\(false\)/.test(pg),
    '结束弹窗与返回询问各写了一套文案');
  // 冲关局起手不扣灵力（布阵灵石结算才扣），不许沿用那句「起手耗去的灵力不退」。
  assert.ok(/abandonText:[\s\S]{0,300}breakthrough[\s\S]{0,200}本局作废，冲关失败/.test(pg),
    '冲关局套用了练习局的结束文案：它不扣灵力，却告诉玩家「灵力不退」');
});

check('结算与终局底栏的「返回功法」都回本门静室，不是退回列表', function () {
  const pg = readPracticePage();
  const wxml = read('pages/practice/practice.wxml');
  // 2026-11 真机反馈两次：先是中途结束点「返回」落到列表，后来打完一局点
  // 「返回功法」又落到列表。玩家要的是这一门的静室准备屏（品阶、火候、连 S、
  // 最佳、规则、本局法度）——不是退出页面。「多退了一层」不是 navigateBack
  // 退多了，是这一层本来就不该退出。旧版只特判了结束，另两个入口漏了。
  assert.ok(/onSecondary:\s*function \(\) \{\s*this\.onBackToSkill\(\);/.test(pg),
    '结算次按钮没统一走 onBackToSkill：普通结算还会退出页面落到列表');
  assert.ok(!/onSecondary:[\s\S]{0,300}rv\.kind === 'abandon'/.test(pg),
    '还留着「只有结束才回静室」的特判：正常结算仍掉到功法列表');
  assert.ok(/bindtap="onBackToSkill"[^>]*>\{\{copy\.actions\.backSkills\}\}/.test(wxml),
    '终局底栏的「返回功法」仍绑 onBack：留在本页后点它照样退出页面');
  assert.ok(/onBackToSkill:[\s\S]{0,400}this\.onQuitToPrep\(\)/.test(pg),
    'onBackToSkill 没回准备屏');
  assert.ok(/onQuitToPrep:[\s\S]{0,700}started: false/.test(pg),
    '没有回准备屏的收口：结束后只能退出页面');
  // 两个标记必须一起清：aborting 留着，下一局照常结算也会被当成「中途结束」；
  // roundClosed 留着，下一局中途离开就不结账（记钟与断连 S 全跳过）。
  assert.ok(/onQuitToPrep:[\s\S]{0,700}this\.aborting = false/.test(pg),
    '回准备屏没清 aborting：下一局的正常结算仍被当成中途结束');
  assert.ok(/onQuitToPrep:[\s\S]{0,700}this\.roundClosed = false/.test(pg),
    '回准备屏没清 roundClosed：下一局中途离开不记钟、不断连 S');
  // 2026-11-17 真机反馈：打完一局点「返回」回到准备屏，再点「开始参悟」毫无反应，
  // 从列表重新进来却能打。根因是 onQuitToPrep 只摘控制器不重造，而 onStart 第一步就是
  // `if (!this.controller) return`——准备屏那颗金按钮成了死键。
  assert.ok(/onQuitToPrep:[\s\S]{0,1400}this\.buildGame\(\)/.test(pg),
    '回准备屏没重造盘：「开始参悟」会点不动（摘了控制器就必须再造一副）');
  assert.ok(/onStart:[\s\S]{0,400}if \(!this\.controller\) this\.buildGame\(\);/.test(pg),
    'onStart 缺「没有控制器就现造一副」的兜底：静默 return 等于按钮失灵');
  // 「留在本页」是留刚打完那一屏，回准备屏是回开局前那一屏——两件事不能合成一个函数。
  assert.ok(/onStay:[\s\S]{0,400}boardHeld: true/.test(pg),
    '「留在本页」不再留终局那一屏');
  // 冲关局没有「这一门」，它的次按钮仍去功法页。
  assert.ok(/mode === 'breakthrough'\)[\s\S]{0,200}switchTab[\s\S]{0,120}skills/.test(pg),
    '冲关局的次按钮没去功法页');
  // 上一版试过「回功法页再自动弹这门的详情」，是个浮层，玩家不要浮层要真页面。
  assert.ok(!/returnSkillId/.test(pg), '还留着 returnSkillId 那套跨页递话，返回仍会弹浮层');
});

check('选段在外层、选关只铺当前段：未至的关也显示，只是不可选', function () {
  const pg = readPracticePage();
  const wxml = read('pages/practice/practice.wxml');
  // 2026-11 真机反馈：面板只列到「已到达」，后半段关号凭空消失，
  // 玩家读不出这一段还有多少关。走没走到是进度，看不看得见是面板的事。
  assert.ok(/for \(let lv = d\.from; lv <= d\.to; lv \+= 1\)/.test(pg),
    '选关网格只铺到已到达的关，整段被截断');
  assert.ok(/locked: lv > levelMax/.test(pg), '未至的关没有标记，样式挂不上');
  assert.ok(/lv-cell--lock/.test(wxml), '未至的关没有压暗');
  // 压暗只是提示不是禁用：真点下去必须答一句差在哪，否则就是「点了没反应」。
  // 选关器（level-picker.js）只返回 { toast }，由页面负责弹——两处都要在。
  assert.ok(/lv > data\.levelMax\) \{\s*return \{ toast: /.test(pg),
    '点未至的关一声不响，玩家会以为面板卡住');
  assert.ok(/if \(r\.toast\) \{ toast\(r\.toast\); return; \}/.test(pg),
    '选关器答了话，页面没把它弹出来');
  // 段在外层切：胶囊要能点，弹层里不许再摆一套段位条。
  assert.ok(/bindtap="onPickStage"/.test(wxml), '外层段位胶囊没有切段入口');
  assert.ok(!/lv-segs|onPickSegment|pickerSegs|buildPickerSegs/.test(wxml + pg),
    '弹层里又摆回段位分栏：外面切段、里面选关只剩一层');
  // 段的锁只问有没有走到：回打到早段时，进度所在的段仍要能点回去。
  assert.ok(/locked: !reached/.test(pg), '段的锁仍按「是否走完」算，回打后进度段被误锁');
  // 判定在选关器 pickStage（返回 { toast }），弹由页面 applyPick 负责——两处都要在。
  assert.ok(/function pickStage\([\s\S]{0,600}levelMax < d\.from[\s\S]{0,120}toast: /.test(pg)
    && /onPickStage:[\s\S]{0,200}applyPick\(/.test(pg),
    '点未至的段没有任何回应');
});

check('关卡大字分母取当前段末关，不写全局 1000', function () {
  const pg = readPracticePage();
  const wxml = read('pages/practice/practice.wxml');
  // 段已切到准备页外层：大字读「第 500 / 500 关」（大成段末关），
  // 全局进度仍由下一行「已走通 657 / 1000 关」说，段内位置由标题右侧说。
  assert.ok(/stageTotal: stageDef\.to/.test(pg), '大字分母没取当前段末关');
  assert.ok(/第 \{\{level\}\} \/ \{\{stageTotal\}\} 关/.test(wxml),
    '关卡大字仍写全局总关数');
  assert.ok(!/第 \{\{level\}\} \/ \{\{levelTotal\}\} 关/.test(wxml),
    '全局 1000 又回到大字上：同一屏两个坐标混着读');
});

check('节律判定：写下拍速、响出拍子、环在正中', function () {
  const tempo = read('minigames/tempo.js');
  const pg = readPracticePage();
  const sx = read('utils/sfx.js');
  const gen = read('scripts/gen-sfx.js');
  const wxml = read('pages/practice/practice.wxml');
  const wxss = read('pages/practice/practice.wxss');
  // 2026-11 真机反馈：局内只有「第 3 / 3 小节」，没写这一局多快，也没有任何声音。
  // 后来玩家又追一句：「你为啥要写每拍多少秒呢」——秒数确实是给节拍器对表用的，
  // 这一门靠耳朵走，人玩游戏不读表。改成写**一小节响几下**：数得出来，对得上提示轨。
  assert.ok(/vm\.beatText\s*=\s*'一小节 '\s*\+\s*s\.bar/.test(tempo),
    '局内没写一小节几下：玩家数不出这一局一格多长');
  assert.ok(!/speedText/.test(tempo), '拍速那套秒数文案又回来了：玩家不会拿它做判断');
  assert.ok(!/每格\s*\d*\s*秒|每格 '?\s*\+/.test(tempo), 'HUD 又写「每格几秒」了');
  assert.ok(/vm\.beatKey/.test(tempo), '没暴露拍号，页面无从知道什么时候该响');
  // 小节头要有重音：一串同样轻重的哒声里，玩家数不出小节线在哪，
  // 第三段起提示轨只剩小节头，那就没有东西可以锚定第几小节了。
  assert.ok(/vm\.beatAccent\s*=/.test(tempo), '没标小节头，节拍音没有轻重');
  assert.ok(/sfx\.play\(vm\.beatAccent \? 'beataccent' : 'beat'\)/.test(pg),
    '节拍音没按重音分强弱');
  assert.ok(/beat:\s*\{[^}]*beat\.wav/.test(sx), '音效表里没有节拍音');
  assert.ok(/beataccent:\s*\{[^}]*beataccent\.wav/.test(sx), '音效表里没有小节头的重音');
  // 重音靠低八度，不靠音量：播放音量已经顶在「不刺耳」的上限 0.4，再加就是拿响度硬砸。
  assert.ok(/beataccent: function[\s\S]{0,220}freq:\s*196/.test(gen),
    '小节头没有做成低八度：它会和普通格一样高，一串哒声里分不出小节线');
  // 节拍音必须预热。新建 InnerAudioContext 后立刻 play，真机上首声经常直接丢掉——
  // 而节律这一门是「第一拍就要响」，首拍哑掉等于整门进不去节奏。
  assert.ok(/const WARM\s*=\s*\[[^\]]*'beat'/.test(sx), '节拍音没进预热表，开局第一拍会哑');
  assert.ok(/const WARM\s*=\s*\[[^\]]*'beataccent'/.test(sx), '重音没进预热表');
  // 音量按「比 tick 更轻」给过：0.15 × 轻档 0.75 × 峰值 0.52 ≈ 0.058，真机上等于没响。
  const beatVol = Number((/beat:\s*\{[^}]*volume:\s*([\d.]+)/.exec(sx) || [])[1]);
  assert.ok(beatVol >= 0.3, '节拍音音量只有 ' + beatVol + '，真机上听不见（tick.wav 峰值才 0.52）');
  // 节拍音不许进 VOICE 声道：进了就会掐掉紧随其后的判定音——
  // 玩家踩在拍点上点击时，那一下反而没有声音。
  assert.ok(!/VOICE\s*=\s*\[[^\]]*'beat'/.test(sx), '节拍音进了判定声道，会掐掉判定音');
  // 段首关（1 / 11 / 51 / 201 / 501）是引导关：预拍那一小节盘面正中放一个「听」。
  // 这一门没法用文字教，只能让人先听一小节——那一段不用做任何事的时间就是教程。
  assert.ok(/class="ring-listen"[^>]*>听</.test(wxml), '模板里没有预拍那个「听」字');
  assert.ok(/vm\.coachListen/.test(tempo) && /vm\.coachListen/.test(wxml),
    '没把「现在只用听」这个状态下发/渲染出来');
  assert.ok(/\.ring-listen\s*\{[\s\S]{0,420}pointer-events:\s*none/.test(wxss),
    '「听」压在环心却没放行点击，玩家点正中会漏掉第一手');
  assert.ok(/coachLv\s*===\s*L\.STAGES\[stageNo\]\.from/.test(tempo),
    '段首关判定没了：引导会铺到每一关上，变成常驻提示');
  // 预拍那一小节里点盘面不许判成「太早 · 空拍」：引导就摆在那一小节上，
  // 玩家跟着「先听」好奇碰一下先吃一个零分，这一课就白上了。
  assert.ok(/nowMs\s*<\s*s\.leadMs[\s\S]{0,160}C\.flash/.test(tempo),
    '预拍里点一下会被记成空拍，引导那一小节不是无代价的');
  // 环要绝对居中：混在版流里会被下面的提示轨顶偏半个身位，判定点跟着歪。
  assert.ok(/position:\s*absolute/.test(wxss) && /\.ring-cells\s*\{[\s\S]{0,220}top:\s*50%/.test(wxss),
    '环没脱离版流：提示轨会把它顶偏');
  assert.ok(/class="ring-cells"/.test(wxml), '模板里没有环的定位层');
  assert.ok(!/\.ring-area\s*\{[\s\S]{0,200}flex-wrap/.test(wxss),
    'ring-area 又变回 flex 换行排版：环会被顶偏');
  // 2026-11 真机第二轮：「这个还是不对」——字挤成两行、两环一大一小。
  // ① 小字不许跟在小节号后面一起写：右侧「评级 / 结束」一挤，行尾就剩一个孤字「秒」。
  assert.ok(/vm\.timeText\s*=[^\n]*小节'/.test(tempo), '小节号没有单独成句');
  assert.ok(/class="hud__speed"/.test(wxml), '模板里没有小字那一行');
  assert.ok(/\.hud__time\s*\{[\s\S]{0,400}white-space:\s*nowrap/.test(wxss),
    '小节号没锁单行：右侧读数一变宽它就会折行');
  // ② 环的尺寸只许玩法下发。wxss 自己写一个 200rpx，判定带按别的基准算，珠子扫过红圈的时刻就偏了。
  assert.ok(/vm\.ringGeom\s*=\s*\{[^}]*orb[^}]*track/.test(tempo),
    '没把环的基准尺寸下发给页面，页面只能自己猜一个数');
  assert.ok(/vm\.ringGeom\.orb/.test(wxml) && /vm\.ringGeom\.track/.test(wxml),
    '模板没用玩法下发的环尺寸');
  assert.ok(/ORB_RPX\s*\/\s*2\s*\+\s*ORB_RPX\s*\/\s*2\s*\*\s*scaleWin/.test(tempo),
    '判定带的盒子没从环的基准尺寸换算，是另写的一份常数');
  // ③ 每一格要有一圈恒定的归位圈：一手刚起、一手已收到底时，没有它两格看着就是一大一小两个环。
  assert.ok(/class="ring-track"/.test(wxml), '盘面没有归位圈：两环会被读成一大一小');
  assert.ok(/\.ring-track\s*\{[\s\S]{0,260}border-radius:\s*50%/.test(wxss), '归位圈不是圆的');
  // 归位圈必须等于珠子的最外沿（基准 × START_SCALE），小了珠子会跑出圈外。
  assert.ok(/TRACK_RPX\s*=\s*Math\.round\(ORB_RPX\s*\*\s*START_SCALE\)/.test(tempo),
    '归位圈不等于珠子最外沿，珠子起步时会溢出圈外');
});

check('节律盘装得下：环格子、提示轨、提示句三层不互相压', function () {
  const tempo = read('minigames/tempo.js');
  const wxss = read('pages/practice/practice.wxss');
  // 三层各占一块：环格子纵向取正中，提示轨与提示句绝对贴底。高度不够就是「环压着字」，
  // 之前 500rpx 配 350rpx 的珠子，双手段两行提示轨正好顶到珠子下沿。
  const area = /\.ring-area\s*\{([\s\S]*?)\}/.exec(wxss);
  const h = area ? Number((/height:\s*(\d+)rpx/.exec(area[1]) || [])[1]) : 0;
  const cell = /\.ring-cell\s*\{[\s\S]*?width:\s*(\d+)rpx/.exec(wxss);
  const cellRpx = cell ? Number(cell[1]) : 0;
  const orb = Number((/const ORB_RPX\s*=\s*(\d+)/.exec(tempo) || [])[1]);
  const start = Number((/const START_SCALE\s*=\s*([\d.]+)/.exec(tempo) || [])[1]);
  assert.ok(h > 0 && cellRpx > 0 && orb > 0 && start > 0, '读不到环区的尺寸');
  // 珠子最外沿必须装进格子，否则判定带的圆心与格子圆心对不上（格子按内容居中）。
  assert.ok(Math.round(orb * start) <= cellRpx,
    '珠子最外沿 ' + Math.round(orb * start) + 'rpx 超出格子 ' + cellRpx + 'rpx');
  // 格子居中 → 下沿 = H/2 + 格子/2；提示轨两行 52rpx、贴底 60rpx → 上沿 = H − 112。中间至少留 24rpx。
  // 整理后就是一条：H ≥ 格子 + 272。
  const need = cellRpx + 272;
  assert.ok(h >= need, '环区高 ' + h + 'rpx 装不下：珠子下沿会压住两行提示轨（至少要 ' + need + 'rpx）');
});

check('功法卡片网格：名字不竖排、双列卡片、阶段色走令牌', function () {
  const js = read('pages/skills/skills.js');
  const libJs = read('pages/library/library.js');
  const wxml = read('pages/skills/skills.wxml');
  const libWxml = read('pages/library/library.wxml');
  const wxss = read('pages/skills/skills.wxss');
  const shared = read('styles/immortal.wxss');
  // 真机上出现过「名字被 flex 压到一字宽、整张卡片竖排撑成半屏高」，从根上守住。
  assert.ok(/\.sk-name[\s\S]*?white-space:\s*nowrap/.test(shared), '功法名没有强制单行，会被压成竖排');
  assert.ok(/\.sk-name[\s\S]*?min-width:\s*0/.test(shared), '功法名缺 min-width:0');
  assert.ok(/\.sk-meta[\s\S]*?text-overflow:\s*ellipsis/.test(shared), '元信息没有截断兜底');
  assert.ok(/\.sk-grid\s*\{[\s\S]*?flex-wrap:\s*wrap/.test(shared), '功法卡片不是可换行的网格');
  assert.ok(/\.sk-card\s*\{[\s\S]*?width:\s*calc\(\(100% - var\(--sp-4\)\) \/ 2\)/.test(shared),
    '功法卡片不是双列');
  assert.ok(!/skill-name|skill-game|skill-sub|detailText|catchtap="openDetail"/.test(wxml + js),
    '又回到「一行塞名字 + 玩法名 + 品阶 + 详情链接」的挤压布局');
  assert.ok(/item\.cardName/.test(wxml) && /item\.metaText/.test(wxml), '卡片没用重排后的字段');
  assert.ok(/item\.cardName/.test(libWxml) && /item\.metaText/.test(libWxml), '藏经阁卡片没用重排后的字段');
  assert.ok(/metaText: metaText/.test(js), '卡片没用统一的元信息字段');
  // 两个分区各写一行：已持讲「练到哪了」，藏经阁讲「这一门怎么玩」。
  // 已持那行只留「段位 进度」，不写玩法名（小屏会先截掉），也不再写「再练到某段：战力 +N」
  // ——那行把卡面塞满，玩家看卡片只想认「哪门、练到哪」，收益明细留在图鉴与结算里。
  assert.ok(/s\.rankName \+ ' · ' \+ s\.percent \+ '%'/.test(js) && /metaText: metaText/.test(js),
    '已持卡片的元信息没写成「段位 · 进度」一行');
  assert.ok(!/再练到/.test(js + wxml), '已持卡片又把「再练到某段：战力 +N」塞回列表了');
  // 整张卡可点：点哪门进哪门静室，不再给每张卡单挂一枚参悟按钮。
  assert.ok(!/sk-act/.test(wxml) && !/actionText/.test(js), '已持卡片又挂了参悟按钮：整张卡可点就够了');
  // 这个数必须从引擎来：页面自己再算一遍，就会与破境页各说各话。
  assert.ok(/powerGain: rec\.unlocked \? skillPowerGain\(state, s\.id\) : 0/.test(readEngine()),
    '战力增量没在引擎里算（页面自算会与破境页对不上）');
  assert.ok(libJs.indexOf("s.methodName + ' · ' + s.gameName") >= 0,
    '藏经阁卡片的元信息没写成「参悟方式 · 盘面」');
  assert.ok(/barTone/.test(js) && /item\.barTone/.test(wxml), '进度条没按阶段分档');
  assert.ok(/imm-bar--gold/.test(shared) && /imm-bar--dim/.test(shared), '阶段色类名没落地');
  assert.ok(!/#[0-9a-fA-F]{3,8}/.test(wxss), '背包 wxss 又写了裸色值');
  assert.ok(!/copy\.hints\./.test(wxml), '背包又把提示长句印回列表');
});

check('洞天宝库：读数卡现算、筛选按已持品阶生成、典藏可展开', function () {
  const copy = require('../data/copy.js');
  const nav = require('../data/navigation.js');
  const wxml = read('pages/skills/skills.wxml');
  const js = read('pages/skills/skills.js');
  assert.strictEqual(copy.UI.mast.bagTitle, '洞天宝库');
  assert.ok(/copy\.mast\.bagTitle/.test(wxml) && /copy\.mast\.bagKicker/.test(wxml),
    '页头标题与眉标没走文案真源');
  assert.ok(/copy\.bagPage\.statOwned/.test(wxml) && /copy\.bagPage\.statOwn/.test(wxml)
    && /\{\{learnedCount\}\}/.test(wxml) && /\{\{ownCount\}\}/.test(wxml),
    '两张读数卡没有走真源或没有绑现算数量');
  // 品阶筛选只列已持功法里出现过的品阶；计数与「全部 N」都从当前列表现算。
  assert.ok(/TIER_ORDER/.test(js) && /filterOptions/.test(js) && /counts\[c\.tierKey\]/.test(js),
    '筛选没有按已持功法的品阶现算');
  assert.ok(/PAGE_SIZE = 6/.test(js) && /showAll/.test(js) && /syncCards/.test(js),
    '功法典藏没有「先展示六张、全部 N 展开」的裁剪');
  assert.ok(/cards\.length === 0/.test(wxml) && /copy\.emptySkills/.test(wxml),
    '一门都没持时没有空态兜底');
  assert.ok(/bindtap="onToggleAll"/.test(wxml) && /bindtap="onOpenFilter"/.test(wxml)
    && /bindtap="onPickFilter"/.test(wxml), '展开、筛选入口或缺');
  assert.ok(!/可解锁|未习得/.test(wxml), '背包 tab 还写着「可解锁 / 未习得」');
  assert.ok(nav.TILES.some(function (t) { return t.key === 'library' && t.url === '/pages/library/library'; }),
    '宗门宫格缺少藏经阁');
});

check('藏经阁装全部未习得，不是只装能换的那几门', function () {
  const js = read('pages/library/library.js');
  // 2026-11 与 2026-12 两轮删门之后：13 门里只剩 1 门（澄心默诵诀）挂在藏经阁卖，
  // 1 门（太虚照见诀）靠切磋首胜，12 门初始赠送。若这一区只装 canBuy 的，那门掉落功法在没拿到之前就没有图鉴与路径可看——
  // 合并时最容易挨的一刀，正是「反正按钮只对能换的画，那就先滤一道」。
  assert.ok(js.indexOf('if (s.unlocked) continue;') >= 0,
    '已持与未得没有分开归堆');
  assert.ok(js.indexOf('pending.push(s);') >= 0,
    '未习得的门没有全部进藏经阁');
  assert.ok(!/if\s*\(\s*!s\.canBuy\s*\)\s*continue/.test(js),
    '藏经阁把「不能兑换的门」滤掉了：切磋来源那门的图鉴会消失');
});

check('参悟页带 ?skillId 认门，「这一门」与换门都在页内', function () {
  const js = readPracticePage();
  const wxml = read('pages/practice/practice.wxml');
  const cfg = JSON.parse(read('pages/practice/practice.json'));
  // 认门收在 utils/nav-params.js（query 优先、缺参兜底 lastSkill），页面只调 skillIdOf。
  assert.ok(/query && query\.skillId/.test(read('utils/nav-params.js')) && /navParams\.skillIdOf\(query\)/.test(js),
    '参悟页不认 ?skillId：点哪门都进同一门');
  // 页面名是「参悟」，功法名由卡片里的 h1 承担：导航标题再写一遍功法名，
  // 一屏两处同字，而且冲关局根本没有功法可写。
  assert.strictEqual(cfg.navigationBarTitleText, '参悟', '参悟页导航标题被改成别的了');
  // 详情页并进来之后，换门与档案都得在本页解决，否则等于把那一页又建回来。
  assert.ok(/onToggleSwap/.test(js) && /onSwapTo/.test(js), '换功法又退回列表页了，页内弹层没了');
  assert.ok(/key: 'about'/.test(read('data/help.js')) && /thisSkill\.flavor/.test(read('data/help.js')),
    '本门来历与风味没收进说明页');
  assert.ok(!/onToggleArchive/.test(js) && !/copy\.sections\.archive/.test(wxml),
    '本门简介又在准备屏立了块');
  assert.ok(/wx\.redirectTo\(\{ url: '\/pages\/practice\/practice\?skillId=' \+ id \}\)/.test(js),
    '换门没有整页重开：难度、规则、盘面都得跟着新功法重算');
});

check('玩家可见文案不写「看详情 / 去看看」这类口语前缀', function () {
  // 曾经这里钉着一个「详情 ›」按钮的措辞；那个按钮随功法列表改版一起没了，
  // 键也一并删掉，只留下面这条全局扫写法的闸门。
  const files = [
    'pages/practice/practice.wxml', 'pages/profile/profile.wxml',
    'pages/skills/skills.wxml', 'pages/skills/skills.js',
    'pages/library/library.wxml', 'pages/library/library.js',
    'pages/index/index.js', 'data/copy.js', 'data/help.js',
  ];
  for (const f of files) {
    assert.ok(!/看详情|去看看|去功法页看看|查看全部成就|看全本/.test(read(f)),
      f + ' 还残留口语化的「看」字措辞');
  }
  assert.ok(/copy\.actions\.continuePractice/.test(read('pages/skills/skills.wxml')), '背包在练卡的动作没走文案真源');
  assert.ok(/copy\.UI\.actions\.buy/.test(read('pages/library/library.js')), '藏经阁换取没走文案真源');
  assert.ok(/copy\.UI\.actions\.goSkills/.test(read('pages/guide/guide.js')), '指南「去背包」没走文案真源');
  assert.ok(/copy\.actions\.allAchievements/.test(read('pages/profile/profile.wxml')), '成就入口没走文案真源');
});

check('页面引文案真源只允许写顶层导出：copy.actions 会把主页整张打白', function () {
  // 2026-11-16 真机：主页全空白只剩「此处说明」。根因是一行 copy.actions.claim——
  // UI 文案挂在 copy.UI 下，require 回来的 copy 是模块。这行抛的 TypeError 让
  // setData 没跑，ov 一直是 null，模板里 viewState==='ready' && ov 整块不渲染。
  // 从 copy.js 的实际导出自动推白名单，不许手维护一份会过期的键表。
  const copyMod = require('../data/copy.js');
  const top = new Set(Object.keys(copyMod));
  const jsFiles = pageFiles('.js').map(function (x) { return x.rel; });
  ['duel-result', 'term'].forEach(function (c) {
    jsFiles.push('components/' + c + '/' + c + '.js');
  });
  const bad = [];
  jsFiles.forEach(function (rel) {
    const src = read(rel);
    // 负向后顾排掉 require('../../data/copy.js') 路径里的 copy.js。
    const re = /(?<![/\w$])copy\.([A-Za-z_$][\w$]*)/g;
    let m;
    while ((m = re.exec(src))) {
      if (!top.has(m[1])) bad.push(rel + ' 写了 ' + m[0]);
    }
  });
  assert.deepStrictEqual(bad, [], '文案真源的层级写错（会抛 TypeError 让整页空白）：' + bad.join('；'));
  assert.ok(/copy\.actions\.claim/.test(read('pages/profile/profile.wxml')),
    '主页弹层的领取按钮没走文案真源');
});

check('领奖只写「领取」，关弹层只写「确定」', function () {
  const c = require('../data/copy.js');
  assert.ok(c.UI.actions.claim === '领取', '领奖按钮没写「领取」');
  assert.ok(c.UI.actions.confirm === '确定', '通用弹层按钮不是标准的「确定」');
  // 「领受」是本门自造的词，游戏里没人这么写；存档码弹层也跟着用，读起来尤其怪。
  const files = ['data/copy.js', 'pages/index/index.js', 'pages/index/index.wxml',
    'pages/guide/guide.js', 'pages/profile/profile.wxml',
    'components/duel-result/duel-result.wxml'];
  files.forEach(function (f) {
    assert.ok(!/领受/.test(read(f)), f + ' 还在写「领受」');
  });
  assert.ok(/bindtap="closeOffline">\{\{copy\.actions\.claim\}\}/.test(read('pages/profile/profile.wxml')),
    '离线收获的按钮没走 claim 文案');
  assert.ok(!/收下 ›/.test(read('pages/profile/profile.wxml')),
    '同一屏领奖还写着「收下」：一个动作两个说法');
});

check('阵灯破阵：四路反馈齐备、破阵即结算、规则写进游戏内', function () {
  const lights = read('minigames/lights.js');
  const wxss = read('pages/practice/practice.wxss');
  const themes = require('../minigames/theme.js');
  const guides = require('../data/guides.js');
  assert.ok(/C\.flash\(vm, vm\.status, 'gold'\)/.test(lights), '破阵没走最亮的一档浮字');
  assert.ok(/cell--solved/.test(lights) && /@keyframes solvedGlow/.test(wxss), '整盘一次性泛金没落地');
  assert.strictEqual(themes.themeOf('arrayEye', 'lights').solved, '破阵', '破阵文案没进主题真源');
  const said = guides.GUIDES.lights.steps.join('') + guides.GUIDES.lights.scoring;
  assert.ok(/比(本盘)?最优多走了几步/.test(said), '说明没讲按最优步数记分');
  assert.ok(/阵溃/.test(said), '说明没讲阵溃');
  assert.ok(/复原本局/.test(said), '说明没讲复原本局的代价');
  for (const f of ['data/practice.js', 'minigames/theme.js', 'data/guides.js']) {
    assert.ok(!/立刻换下一盘|限时连解/.test(read(f)), f + ' 还写着限时连解的旧口径');
  }
});

check('阵灯推演：盘面规格与步数预算同源、阵眼术语收敛、HUD 步数成对照', function () {
  const pd = require('../data/practice.js');
  const lights = read('minigames/lights.js');
  const themes = require('../minigames/theme.js');
  const skills = require('../data/skills.js');
  const method = pd.getMethod('arrayEye');
  const skill = skills.SKILLS.filter(function (s) { return s.method === 'arrayEye'; })[0];

  // 规格与预算只有一份表：准备页那行与玩法层共用，换难度档跟着变。
  assert.ok(Array.isArray(pd.LIGHTS_LEVELS)
    && pd.LIGHTS_LEVELS.length === pd.STAGES.length, '档位表没盖住全部难度档');
  assert.strictEqual(pd.lightsLevelOf('minor').size, 4, '困难档盘面规格变了');
  assert.strictEqual(pd.lightsLevelOf('full').size, 5, '绝境档盘面规格变了');
  const hp = pd.buildParams(method, 'minor');
  assert.deepStrictEqual([hp.size, hp.minSteps, hp.hiSteps, hp.budgetSlack],
    [pd.LIGHTS_LEVELS[2].size, pd.LIGHTS_LEVELS[2].min, pd.LIGHTS_LEVELS[2].hi, pd.LIGHTS_LEVELS[2].slack],
    '玩法层没拿到按档注入的盘面规格、最优区间与余量');
  assert.ok(/p\.size/.test(lights) && !/const LIGHTS_LEVELS|const LIGHTS_TARGETS/.test(lights),
    'lights.js 又抄了一份档位表');
  assert.ok(/本段 3×3 盘 · 最优 2～3 步 · 最多多走 7 步/.test(pd.levelBrief(method, 'novice')),
    '准备页没写出本档规格、最优区间与余量');
  // 预算不再是写死的参数：它是「本盘最优 + 余量」，在玩法层现算。表里若又出现 cap，
  // 说明那两处迟早会脱钩（旧表预算是最优的 3–4.5 倍，文档却写着「够 A、不够乱点」）。
  assert.ok(!/cap:/.test(JSON.stringify(pd.LIGHTS_LEVELS)), '档位表又写回了绝对步数预算');
  // 规格长句已从准备屏撤走（全文在说明页），页面不再调用 levelBrief 摆字。
  assert.ok(!/practiceData\.levelBrief\(/.test(readPracticePage()),
    '准备页又摆回规格长句：该在说明页讲，或由局内短版 stageBoardShort 给');

  // 「阵眼」只留给提示技能：开局横幅、印章、风味与特效不再混用这个词。
  assert.ok(themes.themeOf('arrayEye', 'lights').banner.indexOf('阵眼') < 0,
    '开局横幅还在用「阵眼」');
  assert.ok(!/阵眼/.test(skill.flavor + skill.effect.text), '风味与特效名还在用「阵眼」');
  assert.strictEqual(pd.HINT_LABELS.lights, '阵眼感应', '提示技能名不该跟着改');

  // HUD 摆「已走 / 最优」对照，说明里也要讲清它不参与评级。
  assert.ok(/已走 ' \+ moves \+ ' 步/.test(lights) && /最优 ' \+ optimal \+ ' 步/.test(lights),
    'HUD 没把已走步数并进对照');
  // 「已亮 N / M」不许回到 HUD：这一门的亮盏数与离解开还有多远无关，
  // 实测正确的一手也可能让已亮数变少，摆出来就是一句反向信息。
  // 教学盘也算在内——正式局没有这个数，教学里先教会玩家看它，
  // 等于教一个下一局就消失的判据。整份文件一起守，不切片。
  assert.ok(!/progressText\s*=/.test(lights) && !/vm\.progress\s*=/.test(lights),
    'HUD 又把「已亮几盏 / 进度条」摆回来了（教学盘也不许）');
  const duel = lights.slice(lights.indexOf('function create(ctx)'), lights.indexOf('// 五档的宽窄写在这里'));
  assert.ok(/extras\.showProgress = false/.test(duel), '对局进度条没关');
  assert.ok(/extras\.showReadout = false/.test(duel), '对局读数条没关（这一门只有步数对照）');
  assert.ok(!/本盘最少/.test(lights), 'HUD 还摆着容易误读的「本盘最少 N 步」');
  const gd = require('../data/guides.js').guideOf('lights');
  const terms = gd.terms.map(function (t) { return t.name; }).join('');
  assert.ok(/最优 N 步/.test(terms), '名词速查没讲最优步数');
  assert.ok(/比(本盘)?最优多走了几步/.test(gd.scoring), '没讲清按「比最优多走几步」记分');
  assert.ok(!/评级/.test(gd.scoring), '还在说步数与评级的关系');
});

check('阵灯推演：翻转范围微光是一次性动画，不占常驻预算', function () {
  const lights = read('minigames/lights.js');
  const wxss = read('pages/practice/practice.wxss');
  assert.ok(/return hit/.test(lights), 'toggle 没把被翻的格子交回来');
  assert.ok(/cell--flip/.test(lights) && /clearFlip/.test(lights), '微光没有收回逻辑');
  assert.ok(/const FLIP_MS = (\d+)/.exec(lights), '没设一次性时长');
  assert.ok(/@keyframes flipGlow/.test(wxss), '盘面没画翻转微光');
  assert.ok(/animation: flipGlow[^;]*1;/.test(wxss), '微光没设成只跑一次');
  const rule = (wxss.match(/\.cell--flip-a, \.cell--flip-b \{[^}]*\}/) || [''])[0];
  assert.ok(rule && !/infinite/.test(rule), '翻转微光成了常驻循环动画');
  assert.ok(/flipSeq \+= 1/.test(lights), '连点 / 破阵没让旧定时器作废');
});

check('参悟结算：金按钮再来一局、留在本页留的是刚打完那一屏', function () {
  const wxml = read('pages/practice/practice.wxml');
  const js = readPracticePage();
  const copy = require('../data/copy.js');
  assert.strictEqual(copy.UI.actions.stay, '留在本页', '「留在本页」文案没进真源');
  assert.strictEqual(copy.UI.actions.again, '再来一局', '「再来一局」文案没进真源');
  // 位置对调：金按钮是再来一局，留在本页退成下方文字链。
  assert.ok(/primary: copy\.UI\.actions\.again/.test(js), '金按钮没换成再来一局');
  assert.ok(!/primary: copy\.UI\.actions\.stay/.test(js), '金按钮仍是留在本页');
  assert.ok(/result\.canStay[\s\S]{0,120}catchtap="onStay"/.test(wxml)
    && /result\.canStay[\s\S]{0,120}bindtap="onStay"/.test(wxml), '文字链没换成留在本页');
  assert.ok(!/onAgain}}/.test(wxml), '结算里还留着一条「再来一局」文字链');
  // 留在本页 = 留在刚打完的那一屏：不 rebuild、不回准备页，盘面还立着，控制器摘掉。
  const stay = /onStay: function \(\) \{[\s\S]*?\n  \}/.exec(js);
  assert.ok(stay && /showResult: false, started: true, boardHeld: true/.test(stay[0]),
    '留在本页没把盘面留在屏上');
  assert.ok(stay && /controller\.destroy/.test(stay[0]) && /controller = null/.test(stay[0]),
    '留在本页仍留着能点的控制器');
  // 终局底栏：回看 / 离开 / 再来一局，三个去处各一格。
  assert.ok(/boardHeld\) mode = 'done'/.test(js), '终局底栏没接进 syncBar');
  const bar = /barMode === 'done'[\s\S]{0,520}?<\/view>/.exec(wxml);
  assert.ok(bar && /onOpenRecord/.test(bar[0]) && /onBack/.test(bar[0]) && /onAgain/.test(bar[0]),
    '终局底栏缺去处');
  // 盘面已终：结束按钮不该还在邀请玩家点。操作提示已整块撤出局内，不再单独守卫。
  assert.ok(/wx:if="\{\{!boardHeld\}\}" class="scene-hud__quit"/.test(wxml),
    '本局已终还挂着结束按钮');
  // 留住的盘面是「这一局」的，不能在换局路上活着：建局与再来一局都要把标记清掉，
  // 否则下一局开局就被当成已终局，底栏摆着终局三项却点不动盘面。
  // 上一帧纹样游标（lastTones）已随特效层搬进 fx-layer.js，这里只按方法边界截 buildGame。
  const build = /buildGame: function \(\) \{[\s\S]*?\n  \},/.exec(js);
  assert.ok(build && /boardHeld: false/.test(build[0]), '建新局没清掉「盘面留住」标记');
  assert.ok(/function resetRound\(\) \{[\s\S]{0,400}lastTones = \[\];/.test(js),
    '特效层换局没清上一帧纹样游标，新局第一次收牌会取错颜色');
  const again = /onAgain: function \(\) \{[\s\S]*?\n  \}/.exec(js);
  assert.ok(again && /boardHeld: false/.test(again[0]), '再来一局没清掉「盘面留住」标记');
  assert.ok(/onOpenRecord: function/.test(js) && /recordBrief && !showResult/.test(wxml),
    '没有可回看上局战绩的入口');
  assert.ok(/onCancelCountdown: function/.test(js) && /catchtap="onCancelCountdown"/.test(wxml),
    '倒数三秒不能反悔');
  const cancel = /onCancelCountdown: function \(\) \{[\s\S]*?\n  \}/.exec(js);
  assert.ok(cancel && !/controller\.start/.test(cancel[0]), '取消倒计时却已经开局了');
  // 金按钮直接把下一局开起来：默认动作就是连刷，不再绕准备页。
  const primary = /onPrimary: function \(\) \{[\s\S]*?\n  \}/.exec(js);
  assert.ok(primary && /onAgain\(\)/.test(primary[0]), '金按钮没把下一局开起来');
  assert.ok(!/goalText/.test(wxml), '本档规格/S 线文字又摆回准备页了，该在说明页');
});

check('首局手把手：盘上引导而不是全屏弹窗，跳过有入口、文案走真源', function () {
  const wxml = read('pages/practice/practice.wxml');
  const js = readPracticePage();
  const copy = require('../data/copy.js');
  const game = require('../utils/game.js');
  const index = require('../minigames/index.js');

  // 引导必须贴在盘面上，不能是盖住整页的遮罩：要教的就是「点这一格会发生什么」，
  // 遮住盘面的教程等于把要教的东西挡在外面。
  const teachTag = /<view wx:if="\{\{tutorial\}\}" class="teach">/.exec(wxml);
  assert.ok(teachTag, '引导卡没挂在局内卡片里');
  const playAt = wxml.indexOf('class="card pr-play"');
  const maskAt = wxml.indexOf('<view class="mask"');
  assert.ok(playAt >= 0 && maskAt > playAt, '没找到局内卡片或结算遮罩');
  assert.ok(teachTag.index > playAt && teachTag.index < maskAt, '引导卡跑到遮罩里去了，会盖住盘面');
  assert.ok(/catchtap="onSkipTeach"/.test(wxml), '引导没有跳过入口');
  assert.ok(/onSkipTeach: function/.test(js), '跳过入口没有对应方法');
  assert.strictEqual(copy.UI.actions.skipTeach, '跳过指引');
  assert.ok(wxml.indexOf('跳过指引') < 0, '引导文案被写死在 WXML 里');

  // 教学盘只对自带脚本的玩法生效，且**每次**进本段第 1 关都给一盘：
  // 弹不弹只看「是不是段的第 1 关」，不看存档里「这一段看过没有」。
  // 记过一次就再也不弹，代价是错过即永别（教学盘整批重做过一次，
  // 老档标记还停在旧内容上，玩家回第一关再也见不到新盘）。
  // 想不看的走「跳过指引」，跳过只对这一次有效——所以 canTeach 里不许再读 hasTaught。
  assert.ok(/canTeach: function/.test(js) && /minigames\.hasTeach/.test(js), '页面没接教学判断');
  assert.ok(/if \(this\.canTeach\(\)\) \{ this\.startTeach\(\); return; \}/.test(js), '开局没先走引导');
  const canTeachBody = /canTeach: function \(\) \{([\s\S]*?)\n  \},/.exec(js);
  assert.ok(canTeachBody, '没找到 canTeach 函数体');
  assert.ok(canTeachBody[1].indexOf('hasTaught') < 0,
    'canTeach 又拿「这一段看过没有」拦弹窗了：错过一次就永远看不到');
  // 「这一屏给过没有」是防死循环的闸：走完教学会回头调 onStart，onStart 又判 canTeach，
  // 而存档那道闸已经被拿掉了——少了它，教学盘会无限重进。
  assert.ok(canTeachBody[1].indexOf('teachGiven') >= 0, 'canTeach 少了「这一屏给过」的闸');
  assert.ok(/this\.teachGiven = true/.test(js), 'startTeach 没记「这一屏已经给过一盘」');
  assert.ok(/engine\.markTaught/.test(js), '走完引导没留「这一段见过」的记录');
  assert.strictEqual(index.hasTeach('lights'), true, '星罗烛天诀没有教学脚本');
  assert.ok(game.markOnboarded && game.hasOnboarded, '引擎没有引导标记接口');

  // 教学盘不该出现评级、重置与结束：那是一局才有的压力。
  const lights = read('minigames/lights.js');
  assert.ok(/showReadout = false/.test(lights) && /showReset = false/.test(lights), '教学盘还挂着正式局的控件');
  assert.ok(/不计步/.test(lights), '教学盘没写清不计步');
  assert.ok(/!tutorial/.test(wxml), '局内 HUD 没被教学态挡掉');
});

check('阵灯推演：结算说清走了几步与最优差多少，用了辅助如实说明', function () {
  const lights = read('minigames/lights.js');
  const js = readPracticePage();
  assert.ok(/function reviewNotes/.test(lights), '没有结算依据');
  assert.ok(/正好走最优/.test(lights) && /比最优多走/.test(lights), '没写清步数与最优的差');
  assert.ok(!/S 要一步不差|最高只到 A/.test(lights), '结算说明还在讲评级档位');
  assert.ok(/阵溃：/.test(lights) && /最优只要/.test(lights), '阵溃没给下一步');
  assert.ok(/notes: reviewNotes\(\)/.test(lights), '结算依据没交给结算卡');
  assert.ok(/Array\.isArray\(res\.notes\)/.test(js), '结算没接玩法层的说明');
});

check('收牌迸溅与选中跳动：只动 transform / opacity，都是一次性动画', function () {
  const wxml = read('pages/practice/practice.wxml');
  const css = read('pages/practice/practice.wxss');
  const crest = read('styles/crest.wxss');
  const js = readPracticePage();
  const v = require('../data/visual.js');

  // 「这一手收走了哪几格」必须由玩法交出来。让页面去 diff 盘面是不成立的：
  // 消消乐收完立刻掉落重排，前后两帧每格都「有牌」，分不出「收走」和「换了一张」。
  assert.ok(/function markCleared/.test(read('minigames/common.js')), 'vm 协议里没有「刚收走哪几格」');
  assert.ok(/C\.markCleared\(vm, \[a, b\]\)/.test(read('minigames/link.js')), '连连看收牌没上报格位');
  assert.ok(/C\.markCleared\(vm, hits\)/.test(read('minigames/match.js')), '消消乐消除没上报格位');

  assert.ok(/class="spark"/.test(wxml) && /class="spark__ring"/.test(wxml) && /class="spark__dot"/.test(wxml),
    '盘面没有迸溅节点');
  assert.ok(/@keyframes sparkFly/.test(css) && /@keyframes sparkRing/.test(css), '迸溅没画关键帧');
  const blocks = css.match(/@keyframes\s+(sparkFly|sparkRing)\s*\{[\s\S]*?\n\}/g) || [];
  assert.strictEqual(blocks.length, 2, '迸溅关键帧数量不对');
  for (const b of blocks) {
    assert.ok(!/\b(left|top|right|bottom|width|height|background|box-shadow|filter)\s*:/.test(b),
      '迸溅关键帧里有会触发重排 / 重绘的属性：' + b.slice(0, 40));
  }
  const dotRule = (css.match(/\.spark__dot \{[\s\S]*?\n\}/) || [''])[0];
  assert.ok(dotRule && !/infinite/.test(dotRule), '迸溅成了常驻循环动画');
  assert.ok(dotRule.indexOf(v.MOTION.sparkMs + 'ms') >= 0, '迸溅时长与 MOTION.sparkMs 不一致');

  // 颜色取真源：图案是图片，取不到色，只能在 visual.CREST_HUE 登记一次。
  // 这条同时守「图与色表同长」：迸溅色按 crest 序号取，错一格就把别的格的颜色溅出来，
  // 而界面上看不出来是哪一步错的。scripts/gen-crest.js 出图时也核一次。
  assert.ok(/visual\.CREST_HUE/.test(js), '迸溅颜色没走 visual.CREST_HUE');
  assert.strictEqual(v.CREST_HUE.length, 26, '纹样色表要与二十六格一一对应');

  // 选中跳动只动纹样自己的 transform。格子的 transform 归按压反馈（.cell--press），
  // 两处写同一个属性会互相顶掉，按下就没反馈了。
  assert.ok(/@keyframes crestPick/.test(crest), '选中没有跳动');
  assert.ok(/\.cell--chip\.cell--sel \.cell__crest \{/.test(crest), '选中跳动没挂在纹样上');
  const selRule = (css.match(/\.cell--chip\.cell--sel \{[^}]*\}/) || [''])[0];
  assert.ok(selRule && !/transform/.test(selRule), '选中态动了格子本身的 transform，会和按压反馈打架');
});

check('灵纹工艺层：二十六格同一道受光收口，动物十二格尺寸统一，图与样式同一次生成', function () {
  const gen = read('scripts/gen-crest.js');
  const css = read('styles/crest.wxss');
  // 工艺层必须是「渲染 → 统一收口 → 降采样」这一条路。只在某几格里手写高光，
  // 同一盘就会出现奶油与白鹤亮成一团、其余格子发闷，和玉牌的工艺层打架。
  assert.ok(/function inlayFinish\(cv\)/.test(gen), '灵纹没有统一的工艺层');
  assert.ok(/inlayFinish\(cv\);\s*\r?\n\s*return downsample\(cv\);/.test(gen),
    '出图没过工艺层就降采样了');
  assert.ok(/alpha\[p - w\] < 128/.test(gen) && /alpha\[p \+ w\] < 128/.test(gen),
    '工艺层没有按上下轮廓判受光与压暗');
  assert.ok(/rim \* 0\.09/.test(gen) && /shade \* 0\.065/.test(gen),
    '工艺层的两档明暗被改掉了（太重会盖掉图案本身）');
  // 图与样式由同一次生成：格数变了只改脚本，背景尺寸必须跟着走。
  assert.ok(/background-size:\s*2600%/.test(css), '二十六格图的背景尺寸不是 2600%');
  assert.ok((css.match(/\.crest--\d+ \{ background-position-x:/g) || []).length === 26,
    'crest 类不是二十六格');
  // 动物十二格（海洋 15–20 / 灵兽 21–26）画幅不再各画各的：按 alpha 包围盒
  // 等比缩到同一个等效方边并摆回格心，不然同一盘里鱿鱼顶满、海星缩成一小团。
  assert.ok(/const FIT_SIDE = 70;/.test(gen), '动物尺寸归一的目标边被改了');
  assert.ok(/const FIT_SETS = \{ sea: FIT_SIDE, beast: FIT_SIDE \};/.test(gen),
    '尺寸归一没盖到海洋与灵兽两套动物');
  assert.ok(/function fitInk\(cv, target\)/.test(gen), '缺少按 alpha 包围盒归一的函数');
  assert.ok(/if \(fit\) cv = fitInk\(cv, fit\);/.test(gen), '出图没走尺寸归一');
  assert.ok(/renderCell\(draw, FIT_SETS\[name\]\)/.test(gen), '主题格没按套传尺寸归一边');
  // 同样量真图：海洋六格等效方边落在统一档内且回到格心，空白与描边不靠源码锚点自证。
  const sheet = decodePng(path.join(ROOT, 'assets/crest.png'));
  assert.strictEqual(sheet.w, 26 * 96, 'crest.png 不是二十六格横排');
  for (let i = 14; i < 20; i += 1) {
    let x0 = 96;
    let y0 = 96;
    let x1 = -1;
    let y1 = -1;
    for (let y = 0; y < 96; y += 1) {
      for (let x = 0; x < 96; x += 1) {
        if (sheet.data[(y * sheet.w + i * 96 + x) * 4 + 3] > 40) {
          x0 = Math.min(x0, x);
          y0 = Math.min(y0, y);
          x1 = Math.max(x1, x);
          y1 = Math.max(y1, y);
        }
      }
    }
    const eq = Math.sqrt((x1 - x0 + 1) * (y1 - y0 + 1));
    assert.ok(eq >= 67 && eq <= 73,
      '海洋第 ' + (i - 13) + ' 格大小跑出统一档：等效方边 ' + eq.toFixed(1));
    assert.ok(Math.abs((x0 + x1 + 1) / 2 - 48) <= 1.5 && Math.abs((y0 + y1 + 1) / 2 - 48) <= 1.5,
      '海洋第 ' + (i - 13) + ' 格没摆回格心');
  }
});

check('国风色板与盘面读数：矿物色不回退、奶油棋盘、读数成组', function () {
  const gen = read('scripts/gen-crest.js');
  const visual = require('../data/visual.js');
  const tokens = read('styles/tokens.wxss');
  const wxss = read('pages/practice/practice.wxss');
  const wxml = read('pages/practice/practice.wxml');
  const common = read('minigames/common.js');
  const link = read('minigames/link.js');
  const copySrc = read('data/copy.js');

  // 一、色板走国风矿物色，不是原来的糖果色。色值由脚本与色表各存一份，
  // 两处必须同相，否则迸溅会把甲格的颜色溅到乙格上，而界面上看不出是哪一步错。
  assert.ok(/朱砂 \/ 胭脂 \/ 藤黄 \/ 石青/.test(gen), '色板注释丢了国风颜料的约定');
  assert.ok(visual.CREST_HUE[0].toLowerCase() === '#cc3f3a',
    '灵果的迸溅色退回糖果红了，色表与图案不同相');
  // 墨线勾边：描边不能退回西式深褐。
  assert.ok(/const OUTLINE = rgb\('#3a302a'\)/.test(gen), '勾边退回西式深褐了');

  // 四、精细工艺：描边走均匀细线，色块走干净渐变，不做毛笔提按与颜料斑驳。
  // 「手绘感」靠提按起伏与低频斑驳做旧，放大看线毛糙、色块脏，与精致精细相反；
  // 精致感来自细而匀的墨线、干净的渐变、逐格的暗结构线，全在通用层收口，
  // 逐格函数只管形体——回退成逐格手写高光会让奶油与白鹤先糊成一团，项目里踩过。
  assert.ok(!/brushProfile|pigmentGrain|grainHash/.test(gen), '做旧笔触（提按/斑驳）又回来了');
  assert.ok(/const EDGE = 1\.5/.test(gen), '描边粗细不是精细档 1.5');
  assert.ok(/offsetPoly\(pts, o\.edge === undefined \? EDGE : o\.edge\)/.test(gen),
    '外扩描边没走均匀细线，参数接错了');
  assert.ok(/function inlayFinish\(cv\)/.test(gen), '轮廓明暗收口没了，色块退回纯平涂');
  // 逐格暗结构线是精细感的来源，必须还在：白鹤羽轴、龟甲放射纹、蟹钳口浅缝、鹿身斑。
  assert.ok(/羽轴/.test(gen) && /放射/.test(gen) && /钳口一道浅缝/.test(gen) && /梅花斑/.test(gen),
    '逐格暗结构线丢了，精细度回退');
  // 五、工笔杏眼：眼睛不许退回白圆眼球加黑圆点的卡通画法。眼廓用杏核曲线、
  // 上眼睑重墨、竖瞳、内眼角神光四件缺一不可；小眼尺寸自适应避免糊。
  assert.ok(/工笔杏眼/.test(gen) && /杏核形/.test(gen), '工笔杏眼的约定丢了');
  assert.ok(/const socket = curve\(/.test(gen) && /const lid = quad\(/.test(gen),
    '眼廓或上眼睑没了，退回卡通圆眼');
  assert.ok(/const big = r >= 4/.test(gen), '小眼尺寸自适应没了，鹤鹿龟会糊成黑点');
  // 六、重画的三格：棒棒糖的粉白双色螺旋、海星的奶点与褐点、海星高光必须裁进星形。
  assert.ok(/粉白相间/.test(gen) && /i % 2 === 0 \? fade\(C\.tofu/.test(gen),
    '棒棒糖的双色螺旋退回单色漩涡了');
  assert.ok(/心浅边暖/.test(gen) && /奶点：横排三枚/.test(gen),
    '海星的结构线丢了，退回五角饼');
  assert.ok(/glow\(cv, 41\.6, 42\.6, 13, 11, \[255, 250, 232, 255\], 0\.22, \{ clip: outline \}\)/.test(gen),
    '海星高光没裁进星形，左臂外会漏一块白');

  // 七、057 逐格重画的两格：马卡龙要有浅奶油夹心与两排裙褶，糖衣豆要旋转成豆形并压中缝。
  assert.ok(/奶油夹心/.test(gen) && /const wavy = \[\]/.test(gen) && /壳面气孔与糖粉/.test(gen),
    '马卡龙退回深色夹心的粉椭圆了');
  assert.ok(/糖衣豆/.test(gen) && /const shape = function \(b\)/.test(gen) && /中缝/.test(gen),
    '糖衣豆退回五个正圆气球了');
  // 海洋六格按软萌贴纸画法逐格复刻：圆身一圈细刺、宽壳举钳、平底伞盖 + 波浪触手、
  // 薄荷青圆顶尖帽 + 六条卷尾触手、连体肉座珊瑚、胖五角小饼干星；不再是工笔杏眼那一路。
  assert.ok(/一圈细刺/.test(gen) && /眼柱：两根细深色柱/.test(gen)
    && /七条触手：用波浪中心线生成/.test(gen) && /六条触手（左外卷钩/.test(gen)
    && /枝根交界处的压暗/.test(gen) && /奶点：横排三枚/.test(gen),
    '海洋六格的贴纸画法回退了');
  assert.ok(/两粒蓝灰豆眼/.test(gen) && /钳口一道浅缝/.test(gen) && /正中一点小圆嘴/.test(gen),
    '鱿鱼的豆眼/圆嘴或螃蟹的钳缝丢了');

  // 八、甜点六格的结构：每格都要有实质结构，不是调色加深。
  assert.ok(/夹心果酱的一点反光/.test(gen) && /下壳近底的接触影/.test(gen),
    '马卡龙的夹心厚度与落地感丢了');
  assert.ok(/挤花：沿盖面排两朵小旋/.test(gen), '方蛋糕退回光板奶油盖了');
  assert.ok(/三球面上各点几粒细白点/.test(gen) && /每道格纹的受光边/.test(gen),
    '冰淇淋的冰晶感与立体格纹丢了');
  assert.ok(/i < 9; i \+= 1/.test(gen) && /缠绕的受光边压一道浅线/.test(gen),
    '棒棒糖柄的缠绕纹退回稀疏楼梯了');
  assert.ok(/12, 8\.6, C\.lemon/.test(gen) && /12\.6, 9, C\.orange/.test(gen) && /k < 24/.test(gen),
    '糖衣豆退回偏小偏空的一簇，或豆形又变回有棱角的十四边形');
  assert.ok(/折面：上半受光偏暖/.test(gen) && /合拢的扭结/.test(gen),
    '糖包糖纸丢了折面，退回蝴蝶结式的两片平涂翅膀');

  // 九、甜点的体积渲染：统一左上光源、冷暖分明、材质有别。回退成「均匀渐变 + 柔斑」，
  // 形体就又像充了气的色块——058 及以前正是卡在这里。
  ['function warm(', 'function cool(', 'function lit(', 'function sheen(', 'function candy(', 'function scoop('].forEach(function (k) {
    assert.ok(gen.indexOf(k) >= 0, '体积与材质工具缺了 ' + k);
  });
  assert.ok(/最外沿回一线反光/.test(gen) && /硬高光一主一次/.test(gen) && /奶油类表面光软/.test(gen),
    '体积工具的冷暖、硬高光与哑光约定被改掉了');
  // 描边外扩的零长边修复：轮廓里相邻顶点重合时，旧写法会把该点推出四像素多，留一根尖刺。
  assert.ok(/零长边（相邻顶点重合）没有法线/.test(gen) && /if \(l1 < 1e-6\)/.test(gen),
    'offsetPoly 的零长边修复被撤了，带重复顶点的轮廓会长尖刺');
  // 一次描边的复合轮廓：垂滴、融化滴都要和主体合成一个多边形，分开描边会互相切断。
  assert.ok(/奶油盖与垂滴合成一个轮廓/.test(gen) && /余弦瓣/.test(gen) && /盖投在侧面上的影/.test(gen),
    '方蛋糕的垂滴盖退回逐滴描边、尖谷，或丢了盖影');
  assert.ok(/带下三滴合成一个轮廓/.test(gen) && /const melt = /.test(gen),
    '冰淇淋的融化滴退回一根根独立的柱子');
  assert.ok(/宽度与下壳齐平/.test(gen) && /与下壳同宽/.test(gen),
    '马卡龙三层端面不对齐了：夹心会探出方角或露出豁口');
  assert.ok(/弧形条纹：以远处一点为心画同心弧带/.test(gen), '糖包条纹退回贴在椭圆上的直带');

  // 二、盘面是一块奶油棋盘：底板、沟槽、格面与受光令牌都在 tokens 里，各只有一份；
  // 底板画在 .grid::before 上向外扩一圈（板沿留白），格子在它之上，不被压灰。
  ['--board-panel', '--board-panel-2', '--board-gap', '--tile-face',
    '--tile-hi', '--tile-edge', '--tile-shade', '--board-shadow'].forEach(function (k) {
    assert.strictEqual((tokens.match(new RegExp(k + '\s*:', 'g')) || []).length, 1,
      '棋盘令牌 ' + k + ' 不在 tokens 真源里，或写了两份');
  });
  assert.ok(/\.grid::before[\s\S]{0,320}var\(--board-panel[,\-]/.test(wxss),
    '奶油底板没挂上 .grid::before');
  assert.ok(/\.grid::before[\s\S]{0,160}top:\s*-10rpx/.test(wxss),
    '底板伪元素没向外扩出板沿，或反过来盖住格子');
  assert.ok(/\.grid::before[\s\S]{0,320}z-index:\s*0/.test(wxss),
    '底板压在格子上，整盘会被压灰');
  assert.ok(!/--frame-wood|--frame-cloud|--frame-carve|--well-vein|--well-sheen/.test(tokens + wxss),
    '雕花框 / 石纹 / 玉絮的旧令牌与新盘面并存，材质又成了两套');
  // 探禁仍守「整盘落低亮区」：它把底板与沟槽换回页面底色，不铺亮奶油。
  assert.ok(/\.board--mines \{[\s\S]{0,420}--board-panel:\s*var\(--c-imm-bg/.test(wxss),
    '探禁也铺上了奶油底板，深青石格会浮在亮板上');
  assert.ok(/\.grid\.board--mines::before \{[\s\S]{0,120}box-shadow:\s*none/.test(wxss),
    '探禁的底盘还留着奶油板的落影');

  // 三、剩余 / 得分 / 进度成一组胶囊读数，评级徽章已整体退役；
  // 得分与计量的标签 / 数值由页面在渲染口拆开（readout.scoreLabel / scoreValue），数值走金色。
  const pageJs = read('pages/practice/practice.js');
  assert.ok(/class="readout"/.test(wxml), '盘面上方的读数条没了');
  assert.ok(/readout__field-mark.*vm\.progressText/.test(wxml), '读数条没显示剩余');
  assert.ok(/readout__score[\s\S]{0,180}readout\.scoreLabel/.test(wxml)
    && /readout__score-value.*readout\.scoreValue/.test(wxml), '读数条没显示得分，或标签与数值没拆开');
  assert.ok(/readout__progress[\s\S]{0,160}readout\.meterValue/.test(wxml),
    '计量进度没显示在胶囊里');
  assert.ok(/readoutOf: function \(vm\)/.test(pageJs) && /fr\.readout = self\.readoutOf\(vm\)/.test(pageJs),
    '读数拆分函数没接进渲染补丁');
  assert.ok(/readout: \{ scoreLabel: '', scoreValue: '', meterValue: '' \}/.test(pageJs),
    '读数胶囊字段缺默认值，首帧会渲染出 undefined');
  assert.ok(!/vm\.gradeNow|readout__grade/.test(wxml), '评级徽章或评级样式又回到了 WXML');

  // 四、读数条不得挑门：并蒂引按剩余息读，其余门报剩余档位，都要摆一条，
  // 只是进度格按本门口径换成已收对数或计量值。
  assert.ok(/showReadout: true/.test(common), 'vm.extras 没有读数条的默认位');
  assert.ok(!/vm\.extras\.showReadout = false/.test(link), '并蒂引把读数条关掉了，剩余息就看不见');
  assert.ok(/vm\.extras\.showReadout/.test(wxml), '读数条没挂上盘面');
  assert.ok(/readout__field\b/.test(wxml) && /readout__field\b/.test(wxss),
    '读数格没有样式落点');
  assert.ok(/readout__field-name.*copy\.labels\.remaining/.test(wxml)
    && /readout__field-mark.*vm\.progressText/.test(wxml),
    '剩余没顶到读数格里，或标签写死在 WXML 里');
  assert.ok(/remaining: '剩余'/.test(copySrc), '读数标签没进 copy 文案真源');
});

check('局内收成目标横幅 + 满宽盘面，格子不拉变形，操作与术语不在局内', function () {
  const wxml = read('pages/practice/practice.wxml');
  const wxss = read('pages/practice/practice.wxss');
  const js = readPracticePage();
  // 顶上四块合成一条目标横幅：包裹层起于 HUD 之前、止于读数条之后。
  const head = /class="play-head"[\s\S]*?<\/view><!-- \/play-head 目标横幅 -->/.exec(wxml);
  assert.ok(head, '目标横幅包裹层没了，四块文字又散回盘面上方');
  assert.ok(/class="hud"/.test(head[0]) && /class="banner"/.test(head[0])
    && /class="readout"/.test(head[0]), 'HUD / 判定 / 读数没有都收进目标横幅');
  // 页头按海幕构图分两行：上排是两行身份（哪一门·哪一档 / 第几关）+ 计时 + 描边胶囊「结束」，
  // 下排是「剩余 / 得分 / 已收录」三枚半透明胶囊；各块都不带卡片底与底线，不再各成焦点。
  assert.ok(/\.play-head \{[\s\S]{0,160}display:\s*flex[\s\S]{0,80}flex-direction:\s*column/.test(wxss),
    '目标横幅没有改成上下两行（身份行 + 读数胶囊行）');
  assert.ok(/\.play-head \.hud,[\s\S]{0,60}\.play-head \.scene-hud \{[\s\S]{0,120}display:\s*block/.test(wxss),
    '横幅里的 HUD 还压成一行，身份与读数仍在抢同一条横格');
  assert.ok(/class="hud__level">第 \{\{level\}\} 关<\/text>/.test(wxml) && /\.hud__level \{/.test(wxss)
    && /\.hud__level\s*\{[\s\S]{0,220}font-size:\s*36rpx/.test(wxss),
    '关号没有单起一行大字');
  assert.ok(/class="hud__quit" bindtap="onAbandon"/.test(head[0])
    && /\.hud__quit \{[\s\S]{0,320}border-radius:\s*999rpx/.test(wxss)
    && /\.hud__quit \{[\s\S]{0,320}border:\s*2rpx solid rgba\(222, 245, 242, 0\.62\)/.test(wxss),
    '结束按钮没做成细白描边的圆角胶囊');
  assert.ok(/\.play-head \.readout \{[\s\S]{0,220}background: transparent/.test(wxss),
    '读数条还留着独立卡片的底色，仍是第二个焦点');
  assert.ok(/\.readout__field,[\s\S]{0,80}\.readout__score,[\s\S]{0,80}\.readout__progress \{[\s\S]{0,360}border-radius:\s*999rpx/.test(wxss),
    '读数没有做成圆角胶囊');
  assert.ok(/\.readout__field,[\s\S]{0,80}\.readout__score,[\s\S]{0,80}\.readout__progress \{[\s\S]{0,320}background:\s*rgba\(8, 36, 46, 0\.55\)/.test(wxss),
    '读数胶囊没有深青半透明底');
  assert.ok(/\.readout__field-mark,[\s\S]{0,90}\.readout__score-value,[\s\S]{0,90}\.readout__progress-value \{[\s\S]{0,140}color:\s*var\(--c-imm-gold/.test(wxss),
    '读数数值没走金色，和标签分不开');
  assert.ok(/\.play-head \.banner \{[\s\S]{0,220}border-top: 0/.test(wxss),
    '判定口播还带着上下金线框，仍自成一个焦点');
  // 原生导航栏在局内随海幕转深青底白字：不处理的话最顶上会切出一条纸白亮边。
  assert.ok(/syncSceneChrome: function/.test(js) && /wx\.setNavigationBarColor\(\{[\s\S]{0,120}backgroundColor: '#132d39'/.test(js),
    '局内原生导航栏没跟着海幕转深青底');
  assert.ok(/this\.syncSceneChrome\(\)/.test(js) && /pageTheme\.applyChrome\(pageTheme\.tone\(\)\)/.test(js),
    '出局后原生导航栏没交还当前皮肤的主题色');  // 操作与术语整块撤出局内：盘面是唯一的下方焦点，不再有底部细提示。
  assert.ok(/<view class="stage">/.test(wxml) && !/class="pr-hint/.test(wxml),
    '局内又摆回了操作与术语提示');
  // 得分只在读数条报一次，不在 HUD 里重复第二遍。
  assert.ok(/class="tiny hud__goal mt8">\{\{vm\.goal \|\| vm\.status\}\}/.test(wxml)
    && !/hud__goal[\s\S]{0,120}vm\.scoreText/.test(wxml),
    '得分又在 HUD 里报了一遍，横幅内信息重复');

  // 每格严格正方形：高与宽取同一个数，只留一条算法。宽高只要各算各的，
  // 长屏上玉牌就被拉成竖条（2026-12-13 的「视口高÷行数」/ 12-14 的「宽×1.1 再回压」，
  // 两次真机都判成变形）。竖盘行数多、矮屏装不下时页面 min-height 自然往下长，不裁格。
  assert.ok(/boardCellHeight: function \(vm\)/.test(js), '页面没有算格高');
  assert.ok(/const cellW = \(750 - 56 - 8\) \/ cols/.test(js), '格宽没按盘宽 ÷ 列数算');
  assert.ok(/return Math\.round\(cellW\);/.test(js), '格高没有严格等于格宽，格子不是正方形');
  assert.ok(!/cellW \* 1\.1|room \/ rows|vh \* 0\.7|target \/ rows/.test(js),
    '格高又引入第二条算法（1.1 倍 / 视口回压），宽高分叉就会变形');
  assert.ok(/fr\.cellH = self\.boardCellHeight\(vm\)/.test(js), '算出的格高没送进渲染补丁');
  assert.ok(/height:\{\{cellH\}\}rpx/.test(wxml), '格子没吃上算出的高度');
  assert.ok(/\.pg--scene \.grid \{ margin-top: 8rpx; \}/.test(wxss),
    '盘面上方仍留着旧提示的空白，盘面被顶小');
  // 竖盘列数必须都有百分比宽度，否则格子按内容挤、内联格高再正也只是竖条。
  // 探禁圆满 11 列是新竖盘才出现的档位，曾漏掉宽度规则，这里钉住。
  assert.ok(/\.grid--c11\.board--mines \.cell/.test(wxss)
    && /width:\s*9\.0909%/.test(wxss), '探禁 11 列没有满宽格子规则');
  assert.ok(/\.grid--c11 \.cell::before/.test(wxss), '11 列细格没撤角花，噪点会盖住数字');
  assert.ok(!/height:\s*min\([^;]*100vh/.test(wxss),
    'wxss 又留了视口回压格高，与内联边长形成第二条算法');
});

check('每门盘面图案化：果器纹 / 卦象器物纹 / 数字纸纹三层覆盖，盘上不留汉字', function () {
  const pd = require('../data/practice.js');
  const wxml = read('pages/practice/practice.wxml');
  // 渲染优先级只有一条链：灵纹牌画 crest → 其余盘画 emblem → 都不是才退回文字。
  // 少了 elif 那一层，汉字 / dingbat 就会重新上屏。
  const crestAt = wxml.indexOf('class="cell__crest crest--{{item.crest}}"');
  const emblemAt = wxml.indexOf('class="cell__emblem emblem--{{item.emblem}}"');
  const labelAt = wxml.indexOf('<text wx:else>{{item.label}}</text>', emblemAt);
  assert.ok(crestAt > 0 && emblemAt > crestAt && labelAt > emblemAt,
    '格子的 crest → emblem → label 三层渲染顺序被拆开了');
  assert.ok(/<view wx:if="\{\{item\.crest\}\}"/.test(wxml)
    && /<view wx:elif="\{\{item\.emblem\}\}"/.test(wxml),
    'crest / emblem 不是同一条 if-elif 链，汉字会重新上屏');
  assert.ok(/item\.emblem\}\}" class="klotski__emblem/.test(wxml), '华容道主块没画图案');
  assert.ok(/item\.emblem\}\}" class="orbit__emblem/.test(wxml), '五行环灯没画图案');

  // 运行时探针：开局那一帧，凡是 label 还留着汉字的格子，必须已经有 emblem 顶上去；
  // 数字 / 形状盘允许纯文字，但绝不能是汉字。华容道块与五行环灯同理。
  const han = /[一-龥]/;
  // 承诺的另一半（062 补）：符号一律 CSS 画。要守的是「会走彩色渲染」的这批 Dingbat——
  // ✦ ✿ ❋ ✧ 在部分安卓上被系统换成彩色字形，所以不许拿它们当盘子里的 label。
  // 刻意保留的文本字形不进这个集：✕（禁制）⚑（阵钉）★ ☆（难易星）☰ ☷（卦符）☉（引路灯）。
  // 那几枚字形在 Android 上没有彩色变体，且它们本身就是盘面语义，不是装饰。
  const riskyGlyph = /[\u2726\u2727\u273F\u274B]/;
  for (const m of pd.PRACTICE_METHODS) {
    const M = require('../minigames/' + m.game + '.js');
    let vm = null;
    const c = M.create({
      params: pd.buildParams(m, 'novice'), perks: { tier: 0 }, theme: {},
      tip: m.tip, render: function (v) { vm = v; }, finish: function () { },
    });
    c.start();
    c.destroy();
    for (const cell of vm.cells || []) {
      if (han.test(cell.label || '') && !cell.emblem) {
        assert.fail(m.game + ' 盘面还有没被图案盖住的汉字：' + cell.label);
      }
      if (riskyGlyph.test(cell.label || '') && !cell.crest && !cell.emblem) {
        assert.fail(m.game + ' 盘面还拿彩色符号当字形，该由 CSS / 图案画：' + cell.label);
      }
    }
    for (const b of (vm.klotski && vm.klotski.blocks) || []) {
      if (han.test(b.label || '') && !b.emblem) assert.fail('华容道块还写着汉字：' + b.label);
    }
    for (const l of (vm.orbit && vm.orbit.lamps) || []) {
      if (han.test(l.label || '') && !l.emblem) assert.fail('五行环灯还写着汉字：' + l.label);
    }
  }

  // 全覆盖的另一半：数字 / 形状盘不换内容，但纸纹角花与一次性命中金圈要真的在。
  const css = read('pages/practice/practice.wxss');
  assert.ok(/@import "\.\.\/\.\.\/styles\/crest\.wxss"/.test(css)
    && /@import "\.\.\/\.\.\/styles\/emblems\.wxss"/.test(css), '两张 sprite 样式没导进参悟页');
  assert.ok(/\.cell::before \{/.test(css) && /linear-gradient\(135deg/.test(css), '全盘四角纸纹没画');
  assert.ok(/@keyframes cellEtch/.test(css), '命中一次性金圈没画');
  const etch = (css.match(/@keyframes cellEtch \{[\s\S]*?\n\}/) || [''])[0];
  assert.ok(/opacity/.test(etch) && /transform/.test(etch), '金圈动了会重排的属性');
  assert.ok(!/infinite/.test(etch), '金圈变成了常驻循环动画，动效预算会爆');
});

check('灵纹牌按剪影族取，不按 sprite 序号取；四套主题共用一套族骨架', function () {
  const L = require('../minigames/link.js');
  const src = read('minigames/link.js');
  const fams = L.THEME_FAMILIES;
  const themes = L.CREST_THEMES;

  // 一、族序是合同：四套主题都按这一串画，玩家学的是「第几族长什么样」。
  assert.ok(Array.isArray(fams) && fams.length >= 6, '族序不足六种，kinds 到不了 6');
  assert.strictEqual(new Set(fams).size, fams.length, '族序里有同名族');
  assert.ok(themes.length >= 2, '只有一套主题，等于没轮换');

  // 二、每套主题六格、精灵索引不许撞、不许越出 26 格。
  const seen = new Set();
  for (const t of themes) {
    assert.ok(t.name && Array.isArray(t.ids), '主题缺名字或格位表');
    assert.strictEqual(t.ids.length, fams.length,
      t.name + ' 有 ' + t.ids.length + ' 格，族序有 ' + fams.length + ' 个 —— 换皮不换骨架被破坏了');
    for (const id of t.ids) {
      assert.ok(Number.isInteger(id) && id >= 1 && id <= 26, t.name + ' 的格位越界：' + id);
      assert.ok(!seen.has(id), '第 ' + id + ' 格被两套主题重复占用');
      seen.add(id);
    }
  }

  // 三、纹种数封顶只能读族序长度。写死 6 与写死门槛是同一个毛病。
  assert.ok(/kinds = Math\.min\(THEME_FAMILIES\.length/.test(src), 'kinds 的封顶没有读族序长度');
  assert.ok(!/Math\.min\(GLYPHS\.length/.test(src), 'kinds 又按字符表长度封顶了');

  // 四、防回归：按序号取是这条规则最容易复发的地方。
  assert.ok(!/cell\.crest = v\b/.test(src), 'paint 又按序号直接取 sprite 了');
  assert.ok(!/cell\.tone = v\b/.test(src), 'tone 又按序号直接取色了，迸溅色会跟着串主题');

  // 五、主题由生成端注入，玩法层只消费。自己算兜底一旦与生成端不一致，
  //     盘面会悄悄跳主题，而换皮不换难度，界面上看不出是哪一步错了。
  assert.ok(/out\.theme = linkThemeOf\(lv\)/.test(read('data/levels.js')),
    'levels.js 没有按关号注入纹样主题');
  assert.ok(/linkThemeOf\(levelData\.stageRange/.test(read('data/practice.js')),
    'buildParamsAt 没给段基准主题，段级读者会拿到 undefined');

  // 六、运行时：每一套主题都要能真的起一局，盘上的 crest 必须整份来自该套，
  //     且一盘之内不重格（重格就是同族内部两格混在一起）。
  const pd = require('../data/practice.js');
  const method = pd.PRACTICE_METHODS.filter(function (m) { return m.game === 'link'; })[0];
  assert.ok(method, '找不到并蒂引这一门');
  for (let t = 0; t < themes.length; t += 1) {
    const params = Object.assign({}, pd.buildParams(method, 'minor'), { theme: t, kinds: 6 });
    let vm = null;
    const c = L.create({
      params: params, perks: { tier: 0 }, theme: {},
      tip: method.tip, render: function (v) { vm = v; }, finish: function () { },
    });
    c.start();
    c.destroy();
    const onBoard = new Set();
    for (const cell of vm.cells || []) if (cell.crest) onBoard.add(cell.crest);
    assert.strictEqual(onBoard.size, 6, themes[t].name + ' 主题开局盘上不是六种纹');
    for (const id of onBoard) {
      assert.ok(themes[t].ids.indexOf(id) >= 0,
        themes[t].name + ' 主题下盘上出现了别的主题的格：' + id);
    }
  }

  // 七、轮换节奏：每 5 关换一套，四套循环；同一段内相邻两关不许同主题连续太久。
  const ld = require('../data/levels.js');
  assert.strictEqual(ld.linkThemeOf(1), 0, '第 1 关不是第一套主题');
  assert.strictEqual(ld.linkThemeOf(5), 0, '第 5 关还没换主题，节奏被改短了');
  assert.strictEqual(ld.linkThemeOf(6), 1, '第 6 关没换主题');
  assert.strictEqual(ld.linkThemeOf(21), 0, '四套没有循环回第一套');
  let switches = 0;
  for (let lv = 2; lv <= 20; lv += 1) if (ld.linkThemeOf(lv) !== ld.linkThemeOf(lv - 1)) switches += 1;
  assert.strictEqual(switches, 3, '前 20 关应换三次主题，实际 ' + switches + ' 次');

  // 八、教学盘走同一条映射：教学校里写 sprite 序号会绕过族序，
  //     换主题那天教学盘会悄悄换一整套图，而且没有任何断言会报红。
  const teach = L.teach.create({
    render: function () { }, finish: function () { }, params: {},
  });
  teach.start();
  if (teach.destroy) teach.destroy();
  assert.ok(/crestOf\(board\[i\], 0\)/.test(src), '教学盘没走族序映射（且没钉在第一套主题）');
});

check('三连互换按剪影族取图、按段换一整副纹样', function () {
  const M = require('../minigames/match.js');
  const CREST = require('../minigames/crest.js');
  const pd = require('../data/practice.js');
  const ld = require('../data/levels.js');
  const src = read('minigames/match.js');
  const sets = M.MATCH_CRESTS;
  const method = pd.PRACTICE_METHODS.filter(function (m) { return m.game === 'match'; })[0];

  // 一、七族骨架：三秀最多七色，每套七格；段内不重复、不越出 26 格。
  // 跨段允许借到同一格（玩家不会同时看见两段），段内重复就是两色撞脸。
  assert.strictEqual(M.MATCH_FAMILIES.length, 7, '三秀族序不是七族');
  assert.strictEqual(sets.length, ld.STAGES.length, '五段没有各配一套纹样');
  assert.strictEqual(CREST.MATCH_CRESTS, sets, 'match 导出的表不是共用真源那一张');
  for (const s of sets) {
    assert.ok(s.name && Array.isArray(s.ids), '主题缺名字或格位表');
    assert.strictEqual(s.ids.length, M.MATCH_FAMILIES.length,
      s.name + ' 不是七格，七色时会出现空牌');
    assert.strictEqual(new Set(s.ids).size, s.ids.length, s.name + ' 段内出现重复格');
    for (const id of s.ids) {
      assert.ok(Number.isInteger(id) && id >= 1 && id <= 26, s.name + ' 的格位越界：' + id);
    }
  }

  // 二、段间真的换了副图案：相邻两段最多只允许共享两格（借来的异纹）。
  for (let i = 1; i < sets.length; i += 1) {
    const prev = new Set(sets[i - 1].ids);
    const same = sets[i].ids.filter(function (id) { return prev.has(id); }).length;
    assert.ok(same <= 2, sets[i - 1].name + ' → ' + sets[i].name
      + ' 只换了 ' + (7 - same) + ' 格，段界看不出换过纹样');
  }

  // 三、数据层的主题名与玩法层的格位表同序同名；段基准与按关号注入同源。
  assert.deepStrictEqual(ld.MATCH_THEME_NAMES, sets.map(function (s) { return s.name; }),
    '主题名表与 MATCH_CRESTS 不同序');
  assert.strictEqual(ld.MATCH_THEME_COUNT, sets.length, '主题数与纹样套数不一致');
  for (let st = 0; st < ld.STAGES.length; st += 1) {
    const r = ld.stageRange(st);
    const t0 = pd.buildParamsAt(method, r.from).theme;
    assert.strictEqual(t0, st, '第 ' + st + ' 段段首不是本段那一套纹样');
    for (const lv of [r.from, Math.floor((r.from + r.to) / 2), r.to]) {
      assert.strictEqual(pd.buildParamsAt(method, lv).theme, t0,
        '第 ' + lv + ' 关段内纹样跳套了');
    }
    const base = pd.buildParams(method, st);
    assert.strictEqual(base.theme, t0, '段级读者 buildParams 没拿到本段主题');
    // 段界常驻规格要写出本段纹样名，玩家进段第一眼知道换了哪一套。
    if (st > 0) {
      assert.ok(pd.stageSpec(method, r.from).indexOf(sets[st].name) >= 0,
        '第 ' + st + ' 段常驻规格没写本段纹样');
    }
  }

  // 四、防回归：不许再按花色序号直接取 sprite（前八格五个是果子，取前五就是一盘圆）。
  assert.ok(!/cell\.crest = raw\b/.test(src), 'paint 又按花色序号直接取 sprite 了');
  assert.ok(!/cell\.tone = raw\b/.test(src), 'tone 又按花色序号取了，迸溅色会串回果器');
  assert.ok(/CREST\.matchCrestOf\(raw, crestTheme\)/.test(src), 'paint 没走族序映射');
  assert.ok(/Math\.min\(CREST\.MATCH_FAMILIES\.length/.test(src), 'kinds 上限没读族序长度');
  assert.ok(/CREST\.matchCrestOf\(board\[i\], stage\)/.test(src),
    '教学盘没走族序映射，或没摆本段那一套');
  // 迸溅色按 tone 查二十六格色表，所以 crest 与 tone 必须是同一个数。
  // 收走那一拍 crest 回落到上一帧纹样（lastCrest）演「爆」，tone 跟着 crest 走即可，不另算。
  assert.ok(/cell\.tone = (crest|cell\.crest);/.test(src), 'crest 与 tone 不同源，收牌会溅出错色');
  assert.ok(/cell\.crest = crest \|\| \(gone \? lastCrest\[i\] : 0\);/.test(src),
    '收走那一拍牌撤早了：该留上一帧纹样演「爆」，凹坑里没东西可看');
  // chip 牌面自己铺瓷白底，tone 变成 9–26 也不会被 cell--tN 的主题色染掉。
  assert.ok(/\.cell--lit\.cell--chip \{[\s\S]*?background-color:/.test(read('pages/practice/practice.wxss')),
    '灵纹牌没铺自己的底色，换主题后 cell--tN 会染掉牌面');

  // 五、运行时：每段起一局，盘上 crest 全来自本段表、不重复、tone 跟着 crest 走。
  for (let st = 0; st < sets.length; st += 1) {
    const lv = ld.stageRange(st).from;
    const q = pd.buildParamsAt(method, lv);
    let vm = null;
    const c = M.create({
      params: q, difficulty: 1, perks: { tier: st }, tip: method.tip, theme: {},
      render: function (v) { vm = v; }, finish: function () { },
    });
    c.start();
    if (vm.phase === 'twist') c.pickTwist(vm.twistPick[0].id);
    c.destroy();
    const onBoard = new Set();
    for (const cell of vm.cells || []) {
      if (!cell.crest) continue;
      assert.strictEqual(cell.tone, cell.crest, '第 ' + st + ' 段有格子的 tone 与 crest 不同');
      onBoard.add(cell.crest);
    }
    assert.strictEqual(onBoard.size, q.kinds,
      sets[st].name + ' 主题开局盘上不是 ' + q.kinds + ' 种纹');
    for (const id of onBoard) {
      assert.ok(sets[st].ids.indexOf(id) >= 0,
        sets[st].name + ' 主题下盘上出现了别的段的格：' + id);
    }
  }
});

check('并蒂引满盘：一格缺口都不许有、对数是格数一半、台阶内恒定', function () {
  const L = require('../minigames/link.js');
  const ld = require('../data/levels.js');
  const pd = require('../data/practice.js');
  const method = pd.PRACTICE_METHODS.filter(function (m) { return m.game === 'link'; })[0];

  // 一、盘面是一整块矩形：不许再带空位表，也不许留「盘形」这根假轴
  //     （参数在动而盘上什么都没变，比没有这根轴更糟）。
  // 台阶内对数恒定：换盘那一关由 linkDurationAt 拿上一台阶的实际每对封顶，
  // 玩家不会读到「每对时辰忽然宽了一点」。台阶之间换盘正是我们要的模式变化。
  const phases = pd.LINK_PHASES;
  for (let i = 0; i < phases.length; i += 1) {
    const from = phases[i].from;
    const to = i + 1 < phases.length ? phases[i + 1].from - 1 : ld.LEVEL_MAX;
    const pairs = (phases[i].cols * phases[i].rows) / 2;
    for (let lv = from; lv <= to; lv += 1) {
      const q = pd.buildParamsAt(method, lv);
      assert.ok(!('gaps' in q), '第 ' + lv + ' 关的参数还带着空位表——盘上会有缺口');
      assert.ok(!('layout' in q), '第 ' + lv + ' 关的参数还带着盘形轴——盘上没有东西会跟着变');
      assert.strictEqual((q.cols * q.rows) % 2, 0, '第 ' + lv + ' 关整盘是奇数格，配不成对');
      assert.strictEqual(pd.linkPairsAt(lv, q.cols, q.rows), pairs,
        '第 ' + lv + ' 关的对数和本台阶别的关不一样——每对预算会被取整顶回松的一档');
    }
  }

  // 二、台阶与段界都要换东西：前 50 关就有两次真变化，段界也各有一条规则。
  const specOf = function (lv) { return pd.buildParamsAt(method, lv); };
  const changedAt = [];
  for (let lv = 2; lv <= ld.LEVEL_MAX; lv += 1) {
    const a = specOf(lv - 1);
    const b = specOf(lv);
    if (a.cols !== b.cols || a.rows !== b.rows || a.kinds !== b.kinds || a.turns !== b.turns) changedAt.push(lv);
  }
  assert.ok(changedAt.length >= 8, '一千关里真换规则的台阶不足八次：' + changedAt.join(','));
  assert.ok(changedAt[0] <= 10, '前十关没有一次真规则变化，玩家会以为这门只有一种盘');
  for (const boundary of [11, 51, 201, 501]) {
    assert.ok(changedAt.indexOf(boundary) >= 0, '段界第 ' + boundary + ' 关没有换规则');
  }
  assert.ok(Math.max.apply(null, changedAt.slice(1).map(function (x, i) { return x - changedAt[i]; })) <= 150,
    '相邻两次真变化隔了超过一百五十关：' + changedAt.join(','));

  // 三、玩法层开出来就是满盘：没有透空格，牌数 = 对数 × 2。
  const base = ld.stageRange(1).from;
  for (const lv of [1, base, 300, 700]) {
    const q = pd.buildParamsAt(method, lv);
    let vm = null;
    const c = L.create({
      params: q, perks: { tier: 0 }, theme: {}, tip: method.tip,
      render: function (v) { vm = v; }, finish: function () { },
    });
    c.start();
    c.destroy();
    const holes = vm.cells.filter(function (x) { return x.cls.indexOf('cell--hole') >= 0; });
    assert.strictEqual(holes.length, 0, '第 ' + lv + ' 关盘上还有透空缺口——连连看不该缺块');
    assert.strictEqual(vm.cells.length, q.cols * q.rows, '第 ' + lv + ' 关盘上的格数不是整盘');
    assert.strictEqual(vm.link.pairs, pd.linkPairsOf(q),
      '第 ' + lv + ' 关玩法层与数据层算出的对数不一样（时辰的分母会跟着错）');
    const tokens = vm.cells.filter(function (x) { return x.crest; }).length;
    assert.strictEqual(tokens, vm.link.pairs * 2, '第 ' + lv + ' 关牌数不是对数的两倍');
  }

  // 四、主题名只有一处：数据层的名字表与玩法层的 CREST_THEMES 必须同序同名，
  //     否则「本关变化」会写着「纹样 甜点 → 海洋」而盘上换的是别的两套。
  assert.deepStrictEqual(ld.LINK_THEME_NAMES, L.CREST_THEMES.map(function (t) { return t.name; }),
    '主题名表与 CREST_THEMES 不同序');
  assert.strictEqual(ld.LINK_THEME_COUNT, L.CREST_THEMES.length, '主题数与纹样套数不一致');
});

check('并蒂引折数：生成端按段收紧、玩法层真读走、教学盘示范对在本段折数下可连', function () {
  const L = require('../minigames/link.js');
  const ld = require('../data/levels.js');
  const pd = require('../data/practice.js');
  const method = pd.PRACTICE_METHODS.filter(function (m) { return m.game === 'link'; })[0];
  const src = read('minigames/link.js');

  // 一、生成端：前三段 2 折、大成与圆满 1 折；段内恒定（折数只在换段动）。
  const want = [2, 2, 2, 1, 1];
  for (let st = 0; st < ld.STAGES.length; st += 1) {
    const range = ld.stageRange(st);
    for (let lv = range.from; lv <= range.to; lv += 1) {
      assert.strictEqual(pd.buildParamsAt(method, lv).turns, want[st],
        '第 ' + lv + ' 关折数与段规格不符');
    }
  }
  // 换段关的「本关变化」必须报折数，否则玩家照两折的点法进大成只会一直吃罚息。
  assert.ok(pd.levelDelta(method, 201).some(function (x) { return x.key === 'turns'; }),
    '踏入大成的那一关没报折数收紧');

  // 二、消费端：提示、重排、判定三处都得带 turnsLimit。只改判定不改提示，
  //     就会出现「照纹说能连、点上去连不上」——界面上完全看不出是哪一处漏了。
  assert.ok(/const turnsLimit = turnsOf\(p\)/.test(src), '玩法层没从参数读折数');
  const calls = src.match(/(?:findPath|findPair|canLink)\([^)]*\)/g) || [];
  const inside = calls.filter(function (s) { return /board, cols, rows/.test(s); });
  assert.ok(inside.length >= 6, '局内判定调用点太少，参数传递链可能断了');
  assert.ok(inside.every(function (s) { return /turnsLimit/.test(s); }),
    '有判定调用点没传折数：' + inside.filter(function (s) { return !/turnsLimit/.test(s); }).join(' / '));

  // 三、教学盘：五段的示范对都必须在本段折数下真能连上。旧版按列铺纹，
  //     1 折段同纹都在同一列彼此挡死，教学目标是 -1——第一步就点不到。
  for (let stage = 0; stage <= 4; stage += 1) {
    let vm = null;
    L.teach.create({ stage: stage, render: function (v) { vm = v; } }).start();
    const plan = vm.teachPlan;
    assert.strictEqual(plan.length, 2, '第 ' + stage + ' 段教学不是两步');
    assert.ok(plan[1].at[0] >= 0, '第 ' + stage + ' 段教学没有可点的第二枚');
    assert.notStrictEqual(plan[0].at[0], plan[1].at[0], '第 ' + stage + ' 段教学两步点同一格');
  }
});

check('26 格器纹 sprite：单份 base64、三处容器、PNG 尺寸与打包排除', function () {
  const css = read('styles/emblems.wxss');
  const png = fs.readFileSync(path.join(ROOT, 'assets/emblems.png'));
  assert.strictEqual(png.readUInt32BE(16), 1664, 'sprite 宽度不是 26×64');
  assert.strictEqual(png.readUInt32BE(20), 64, 'sprite 高度不是 64');
  const classes = (css.match(/\.emblem--\d+/g) || []).filter(function (v, i, a) { return a.indexOf(v) === i; });
  assert.strictEqual(classes.length, 26, '26 格图案没配齐');
  // 小程序 WXSS 不能引用包内图片，只能内联；base64 只许出现一次，否则包体翻倍。
  assert.strictEqual((css.match(/data:image\/png;base64,/g) || []).length, 1, 'base64 被内联了多份');
  for (const sel of ['.cell__emblem', '.klotski__emblem', '.orbit__emblem']) {
    assert.ok(css.indexOf(sel) >= 0, '缺容器：' + sel);
  }
  assert.ok(/filter: brightness\(0\) invert\(1\)/.test(css), '深色格上的图案没翻白，会看不清');
  // 源文件只是用来生成样式，不该进小程序包。
  const cfg = JSON.parse(read('project.config.json'));
  assert.ok(cfg.packOptions.ignore.some(function (x) { return x.value === 'assets/emblems.png'; }),
    'assets/emblems.png 没排除出打包');

});

// 文档明细表与代码同源。这三类错在 2026-11 整批改门时全部真实发生过，而且静态校验全绿：
//
// ① 批量替换只改了数字的一半。「19 门 → 15 门」跑完，同一句里的「19 套玩法」还留着，
//    文档于是写着「15 门功法 = 19 套互不复用的玩法」——自相矛盾，没有任何断言会报。
// ② 文档抄了一份代码的值，代码改了文档没跟。effect 的门面词从「归位」改成「归阵」，
//    `12-effect.md` 的表格仍写「归位：」。玩家在图鉴里读到的是另一个词。
// ③ 删了门，举例还引用它。剑法已删，README 仍拿「剑法·截锋断岳诀」当例子讲规矩。
//
// 判据：凡是「文档里抄了一份代码的值」，就必须有断言把两份钉在一起——
// 否则改代码的人不会知道还有第二处。
check('文档明细表与代码同源：门数、effect 门面词、F 列', function () {
  const skills = require(path.join(ROOT, 'data/skills.js'));
  const practice = require(path.join(ROOT, 'data/practice.js'));
  const n = skills.SKILLS.length;
  const games = new Set(skills.SKILLS.map(function (k) { return k.method; }));

  // 门数 = 玩法数（一门一套内核）。这两个数在任何一句里都必须同步，所以直接抓数字比。
  assert.strictEqual(games.size, n, '有功法共用同一套玩法，「一门一套内核」不成立');
  const numDocs = ['README.md',
    'docs/specs/constitution/01-产品定位与体验目标.md',
    'docs/specs/constitution/02-十三条设计原则.md',
    'docs/specs/tasks/04-测试职责.md',
    'docs/specs/spec/00-契约/checklist-puzzle.md'];
  for (const f of numDocs) {
    const s = read(f);
    // 「N 套互不复用」「N 门功法对应 M 套」两种写法，抓到就跟真源比。
    for (const m of s.matchAll(/(\d+)\s*套互不复用/g)) {
      assert.strictEqual(Number(m[1]), n, f + ' 写「' + m[1] + ' 套互不复用的玩法」，实际 ' + n + ' 套');
    }
    for (const m of s.matchAll(/(\d+)\s*门功法对应\s*(\d+)\s*套/g)) {
      assert.strictEqual(Number(m[1]), n, f + ' 的门数与真源不符');
      assert.strictEqual(Number(m[2]), n, f + ' 的玩法数与真源不符');
    }
  }

  // 12-effect 的表格第三列是代码里 effect.text 的原文。抄过去就得钉住。
  const effectDoc = read('docs/specs/spec/系统设计/12-effect.md');
  for (const k of skills.SKILLS) {
    assert.ok(k.effect && k.effect.text, k.name + ' 没写 effect.text');
    assert.ok(effectDoc.indexOf(k.effect.text) >= 0,
      '12-effect 的表格里没有「' + k.effect.text + '」（' + k.name + '），文档停在旧门面词上');
  }

  // 评级退役后，结算只剩「走通 / 失败」。失败条件只有一处真源：data/practice.js 的
  // FAIL_TEXT。这里守两件事：每门一门不落都登记了（漏一门等于玩家不知道什么算输），
  // 且说明页对每一门都写了「什么算失败」——没有失败态的门 null，说明里也不许凭空造一个。
  const noFail = [];
  const hasFail = [];
  for (const k of skills.SKILLS) {
    const m = practice.getMethod(k.method);
    const t = practice.failTextOf(m.game);
    assert.ok(t !== undefined, 'FAIL_TEXT 里没有 ' + m.game + '（' + k.name + '）');
    const gd = require(path.join(ROOT, 'data/guides.js')).guideOf(m.game);
    const saysFail = /失败/.test(gd.scoring);
    if (t === null || t === '') {
      noFail.push(k.name);
      assert.ok(!saysFail, k.name + '：FAIL_TEXT 说这一门没有失败态，说明页却写了「失败」');
    } else {
      hasFail.push(k.name);
      assert.ok(saysFail, k.name + '：这一门有失败态（' + t + '），说明页没写出来');
    }
  }
  assert.ok(noFail.length > 0 && hasFail.length > 0, '失败态的解析没读到东西');

  // 已删的门不许再当例子出现。历史叙述另算：讲「改版前」「旧名」「已删」的行必须能提它，
  // 否则历史记录会变成假话——所以逐行看，命中历史语境就放过这一行。
  for (const gone of ['剑法·截锋断岳诀', '水术·叠纹凝露诀', '身法·踏云连环步', '阵法·五灯相生诀']) {
    for (const f of ['README.md', 'docs/specs/constitution/01-产品定位与体验目标.md', 'docs/specs/tasks/04-测试职责.md']) {
      read(f).split('\n').forEach(function (line, i) {
        if (line.indexOf(gone) < 0) return;
        if (/改版前|旧名|已删|退役|删掉/.test(line)) return;
        assert.fail(f + ':' + (i + 1) + ' 还在引用已删的 ' + gone + '（不是历史叙述）');
      });
    }
  }
});

check('说明页接住当前段：导航传 stage，说明页读 stage 并随分享带走', function () {
  const nav = require('../data/navigation.js');
  const helpData = require('../data/help.js');
  const skills = require('../data/skills.js');
  const url = nav.practiceHelpUrl(skills.SKILLS[0].method, '', 'xiaocheng');
  assert.ok(url.indexOf('&stage=xiaocheng') > 0, '准备页的段号没进说明链接：' + url);
  const helpJs = read('pages/help/help.js');
  assert.ok(/stage:\s*q\.stage/.test(helpJs), '说明页没接 q.stage');
  assert.ok(/practiceTopic\(\{[\s\S]*?stage:\s*q\.stage/.test(helpJs), '说明页生成时没把段号传下去');
  assert.ok(/parts\.push\('stage=' \+ t\.stage\)/.test(helpJs), '分享出去的说明丢了段号');
  const method = skills.SKILLS[0].method;
  const first = JSON.stringify(helpData.practiceTopic({ method: method, stage: 0 }).sections);
  const later = JSON.stringify(helpData.practiceTopic({ method: method, stage: 3 }).sections);
  assert.notStrictEqual(first, later, '传了 stage 说明页却还是同一册：这段参数没生效');
});

check('局内与结算的盘面规格取自同一份 stageDetail', function () {
  const practice = require('../data/practice.js');
  const skills = require('../data/skills.js');
  for (const s of skills.SKILLS) {
    const method = practice.getMethod(s.method);
    for (let i = 0; i < practice.STAGES.length; i += 1) {
      const d = practice.stageDetail(method, i);
      assert.ok(d.short && d.short.length > 0, s.name + ' 第 ' + (i + 1) + ' 段缺局内短版');
      assert.strictEqual(d.brief.indexOf(d.short), 0, s.name + ' 的短版不是整句的前两截');
      assert.ok(d.short.split(' · ').length <= 2, s.name + ' 的短版塞进了第三截');
    }
  }
  const js = readPracticePage();
  const wxml = read('pages/practice/practice.wxml');
  assert.ok(/stageBoardShort:\s*stageInfo\.short/.test(js), '准备页没把短版送进 data');
  assert.strictEqual((wxml.match(/wx:if="\{\{stageBoardShort\}\}"/g) || []).length, 2,
    '普通 HUD 与样板 HUD 都要显示本段盘面，且只各显示一次');
  assert.ok(/k: copy\.UI\.labels\.boardSpec/.test(js), '结算没列本段盘面');
  assert.ok(/k: copy\.UI\.labels\.boardChange/.test(js), '结算没列本关变化');
});

check('主页把今日份例摆在明处，称号与境界签同样用金框胶囊，仙榜留在宗门', function () {
  const copy = require('../data/copy.js');
  const profileJs = read('pages/profile/profile.js');
  const profileWxml = read('pages/profile/profile.wxml');
  // 仙榜归宗门六宫格，主页不再读榜、不摆名次带或榜单弹层。
  assert.ok(!/refreshBoard|myRankOf|loadRank|openRank|showRank|imm-rank/.test(profileWxml + profileJs),
    '主页还在读仙榜或摆名次带');
  // 身份卡不再摆「功法进度」长句：走到哪一段在功法页与静室里看。
  assert.ok(!/progressLine|copy\.labels\.progress/.test(profileWxml + profileJs),
    '主页还留着功法进度那一行');
  // 头像与名字各管各的：点头像换道相，点名字立道号，两件事拆成两个弹层。
  assert.ok(/class="imm-idcard__crest pressable"[^>]*bindtap="openPortraitEditor"/.test(profileWxml),
    '身份卡的头像没接上换道相弹层');
  assert.ok(/class="imm-idcard__name pressable"[^>]*bindtap="openNameEditor"/.test(profileWxml),
    '身份卡的名字没接上立道号弹层');
  assert.ok(/wx:if="\{\{showPortraitEditor\}\}"/.test(profileWxml) && /wx:if="\{\{showNameEditor\}\}"/.test(profileWxml),
    '换道相与立道号没拆成两个弹层');
  assert.ok(!/showRoleEditor|openRoleEditor|onNextPortrait/.test(profileWxml + profileJs),
    '旧的「立道号 · 塑道相」合并弹层还在');
  assert.ok(!/imm-idcard__edit|立道号 ›/.test(profileWxml + profileJs),
    '身份卡还挂着独立的「立道号 ›」按钮');
  // 工具栏三格（成就 / 设置 / 诸界）各自打开弹层看详情，不在页面里展开面板。
  assert.ok(/bindtap="openAch"/.test(profileWxml) && /wx:if="\{\{showAch\}\}"/.test(profileWxml),
    '成就没接上弹层');
  assert.ok(/bindtap="openSettings"/.test(profileWxml) && /wx:if="\{\{showSettings\}\}"/.test(profileWxml),
    '设置没接上弹层');
  assert.ok(/bindtap="openWorld"/.test(profileWxml) && /wx:if="\{\{showWorld\}\}"/.test(profileWxml),
    '诸界没接上弹层');
  assert.ok(!/achOpen|settingsOpen|worldOpen/.test(profileWxml + profileJs),
    '人物页还留着旧的页面内展开状态');
  // 工具栏只留成就 / 设置 / 诸界三格：战力码面板整块撤掉，剪贴板分享那一份不再挂在主页。
  assert.ok(!/onToggleMore|moreOpen|背包 · 战力码|onMakeCard|onCopyCardText/.test(profileWxml + profileJs),
    '人物页工具栏还留着「背包」格或战力码面板');
  // 日常四行已整体迁往宗门执事堂弹层：主页不再有日常入口，也不再把日常铺回首屏。
  assert.ok(!/openDaily|showDaily|pg-mast__daily|onMeditate|onClaimDaily|onClaimQuest|showChance/
    .test(profileWxml + profileJs), '主页又把日常入口、日常弹层或领取操作摆回来了');
  assert.ok(!/class="home-daily"/.test(profileWxml) && !/class="imm-list home-quest"/.test(profileWxml),
    '日常三格或三课又铺回主页首屏');
  // 执事堂弹层在宗门页：点热区开弹层，日常四行的领取操作只此一份。
  const indexWxml = read('pages/index/index.wxml');
  const indexJs = read('pages/index/index.js');
  assert.ok(/key === 'biz'\) \{ this\.openBiz\(\)/.test(indexJs), '执事堂热区没接上弹层');
  assert.ok(/wx:if="\{\{showBiz\}\}"/.test(indexWxml), '执事堂弹层缺失');
  assert.ok(/onMeditate: function/.test(indexJs) && /onClaimDaily: function/.test(indexJs)
    && /onClaimQuest: function/.test(indexJs), '日常领取操作没随日常四行迁到宗门');
  assert.ok(/dailyCount/.test(indexWxml) && /dailyLeft/.test(indexWxml),
    '执事堂弹层里今日份例未达三次前仍是隐形行');
  assert.ok(/sect-spot__dot/.test(indexWxml) && /bizDot/.test(indexJs),
    '执事堂热区缺可领红点');
  // 资源是顶部 HUD：两枚小图标胶囊贴在页头下方，点开各自详情弹层，不再铺在身份卡下的面板里。
  assert.ok(/class="mast-res"/.test(profileWxml) && /bindtap="openQiDetail"/.test(profileWxml)
    && /bindtap="openStoneDetail"/.test(profileWxml),
    '灵力 / 灵石胶囊没挪到页头，或没接上详情弹层');
  assert.ok(/wx:if="\{\{showQiDetail\}\}"/.test(profileWxml) && /wx:if="\{\{showStoneDetail\}\}"/.test(profileWxml),
    '灵力 / 灵石详情弹层缺失');
  assert.ok(profileWxml.indexOf('class="mast-res"') < profileWxml.indexOf('class="imm-idcard"'),
    '资源条不在身份卡上方（页面头部）');
  assert.ok(!/home-pill/.test(profileWxml), '旧的资源胶囊面板还在');
  assert.ok(/openQiDetail\s*:/.test(profileJs) && /openStoneDetail\s*:/.test(profileJs),
    '资源胶囊点击方法缺失');
  // 称号收进身份卡称号签，境界突破收进境界签点开的弹层，首屏不再各占一整块。
  assert.ok(/class="imm-chip imm-chip--gold pressable"[^>]*bindtap="openBreak"/.test(profileWxml),
    '身份卡境界签没接上境界突破弹层');
  assert.ok(/class="imm-chip imm-chip--gold pressable"[^>]*bindtap="openTitles"/.test(profileWxml),
    '称号签没做成与境界签同样的金框胶囊');
  assert.ok(/\.imm-idcard__foot \.imm-chip--gold/.test(read('pages/profile/profile.wxss')),
    '称号签的金框样式没和境界签共用一套');
  assert.ok(/bindtap="openTitles"/.test(profileWxml) && /wx:if="\{\{showTitles\}\}"/.test(profileWxml),
    '身份卡称号签没有打开称号簿弹层');
  assert.ok(/bindtap="onEquipTitle"/.test(profileWxml), '称号簿弹层里没有佩戴/卸下按钮');
  assert.ok(!/class="imm-break"/.test(profileWxml) && !/class="imm-panel imm-list"/.test(profileWxml),
    '首屏又摆回独立的突破卡或称号簿行');
  assert.ok(/wx:if="\{\{showBreak\}\}"/.test(profileWxml)
    && profileWxml.slice(profileWxml.indexOf('wx:if="{{showBreak}}"')).indexOf('bindtap="onBreakthrough"') > 0,
    '境界突破弹层里没有突破按钮');

  // 榜单辅助函数在 node 下没有 wx 也能加载（只用到纯数组运算）。
  global.wx = global.wx || {};
  const social = require('../utils/cloud-social.js');
  assert.strictEqual(social.myRankOf([{ rank: 3, isMe: false }, { rank: 7, isMe: true }]), 7);
  assert.strictEqual(social.myRankOf([]), 0, '榜单为空时不该报一个假名次');
  assert.strictEqual(social.rankGapOf([{ power: 100, isMe: false }], 90), 11);
  assert.strictEqual(social.rankGapOf([{ rank: 1, power: 100, isMe: true }], 90), 0, '已上榜不该再报差价');
  assert.ok(/social\.myRankOf/.test(read('pages/board/board.js')), '仙榜页没和主页共用名次算法');

  assert.strictEqual(copy.formatRank(0), '暂未上榜');
  assert.strictEqual(copy.formatRank(7), '榜上第 7 名');
  assert.ok(copy.formatRankGap(9, social.RANK_LIMIT).indexOf('第 20 名') > 0, '差价没说出够到哪一名');
  assert.strictEqual(copy.formatRankGap(0, social.RANK_LIMIT), '');
});

// 2026-11 用户口径：本作是现代背景的修仙，不是古代修仙。设定名词（气海、灵石、功法）照旧，
// 句子与按钮一律白话。这里守的是「别说回仿古句」——只改一次文案不算数，要有闸门。
check('文案用现代汉语：仿古词不许进玩家文案', function () {
  const copy = require('../data/copy.js');
  const help = require('../data/help.js');
  const guides = require('../data/guides.js');
  const skillData = require('../data/skills.js');
  // 「走火 / 收功」也进黑名单：它们不是仿古虚词，而是设定味的暗号——
  // 2026-11-17 定下 F 写「失败」、中途退出写「结束」、达成写「完成」，不许再回来。
  const BANNED = ['暂且退去', '留于此处', '再参一局', '容再思量', '略过指引', '另择',
    '本局法度', '本门要略', '尚未', '尚无', '方能', '无从', '自此', '且去', '阖上', '尚需',
    '走火', '收功', '此局未竟', '还没上榜', '再想想',
    // 2026-12 人眼扫页面补进来的四个：静态词表原来只扫三份真源，
    // world 的提示、对手的 flavor、指南整本和 WXML 写死的按钮全在盲区里，
    // 「与之过招」「满则不再生」这类仿古句因此活着过了很久。见 reviews/050。
    '与之', '则不再生', '逢人便说', '不出半分'];
  const blobs = [JSON.stringify([copy.UI, copy.TERMS, copy.SHARE, copy.GRADE_TITLE,
    help.TOPICS, guides.GUIDES])];
  // 补上盲区：world 的 hint、opponents 的 flavor、指南整本、以及所有 WXML 字面量。
  // 后两份直接读源码文本（指南的 SECTIONS 没导出，WXML 的文案不进真源），
  // 这正是「WXML 写死文案」欠账在闸门上的临时兜底，搬进真源后仍保留，防回退。
  const world = require('../data/world.js');
  const opponents = require('../data/opponents.js');
  blobs.push(JSON.stringify(world));
  blobs.push(JSON.stringify(opponents));
  blobs.push(read('pages/guide/guide.js'));
  pageFiles('.wxml').forEach(function (f) { blobs.push(read(f.rel)); });
  // 说明页按功法现拼，每门都要过一遍（写「每门都」就得逐门验，见 05-待修欠账.md）。
  skillData.SKILLS.forEach(function (s) {
    blobs.push(JSON.stringify(help.practiceTopic({ method: s.method })));
  });
  BANNED.forEach(function (w) {
    blobs.forEach(function (blob, i) {
      assert.ok(blob.indexOf(w) < 0, '玩家文案里还有禁用词「' + w + '」（第 ' + (i + 1) + ' 份），'
        + '口径见 docs/specs/constitution/04-文案口吻规范.md §一');
    });
  });
  // 04 §五 硬规则 3：分享标题不写招揽语。此前只写在文档里，没有任何闸门，
  // copy.SHARE 与 utils/share.js 各漏了一句，直到人眼扫到才发现。
  const SOLICIT = ['来试试', '来切磋吗', '快来玩', '快来看', '试试吧'];
  const shareBlobs = [JSON.stringify(copy.SHARE), read('utils/share.js')];
  SOLICIT.forEach(function (w) {
    shareBlobs.forEach(function (blob) {
      assert.ok(blob.indexOf(w) < 0, '分享标题还有招揽语「' + w + '」，口径见 04-文案口吻规范.md §五');
    });
  });
});

// 2026-11-17 用户口径：品类名**不违法**，禁令只在正名层。理由从一开始就不是侵权——
// 「连连看」这类词多是通用品类名（《商标法》49 条：成为核定商品的通用名称可被撤销），
// 拿它描述玩法谁也拦不住；真要躲的是照抄某一款的美术、界面、关卡与音乐。
// 所以这里只守「正名与系统标签必须自造」，人物口吻（flavor / 对白）里点出品类名是允许的。
check('正名层不用现实游戏名，口语层允许（禁令只在名字上）', function () {
  const skillData = require('../data/skills.js');
  const practice = require('../data/practice.js');
  const REAL = ['俄罗斯方块', '2048', '消消乐', '数独', '华容道', '推箱子', '连连看',
    '舒尔特', '扫雷', '找最大', 'Tetris', 'Sokoban'];
  skillData.SKILLS.forEach(function (s) {
    const m = practice.getMethod(s.method);
    const names = [s.name, s.desc, m && m.name, m && m.gameName].join(' ');
    REAL.forEach(function (w) {
      assert.ok(names.indexOf(w) < 0, '「' + s.name + '」的正名/玩法名/简介里还写着现实游戏名「'
        + w + '」：正名必须自造，口径见 04-文案口吻规范.md 第三族');
    });
  });
  // 口语层那句包袱要在：它是「师父叫并蒂、玩家觉得叫连连看」，认梗不是命名。
  // 下一次整批清理文案时最容易顺手抹掉它——抹掉不等于更安全，只是把禁令又扩大了一圈。
  const lingqi = skillData.SKILLS.filter(function (s) { return s.id === 'lingqi'; })[0];
  assert.ok(lingqi && /连连看/.test(lingqi.flavor),
    '并蒂那句「你觉得这叫连连看」被抹了：口语层允许点出品类名');
});

// 2026-11 拆内核之后新增的三条结构守卫。都不是「有没有这行代码」，而是问
// 「这层结构还在不在」：门面薄不薄、导出键有没有写错、上层有没有绕过门面。
check('内核门面是薄的一层，导出键没有一个是空的', function () {
  const facade = read('utils/game.js');
  assert.ok(facade.split('\n').length <= 12,
    'utils/game.js 又长回去了：它只该转发到 game/index.js，代码搬回门面等于把拆分撤销');
  assert.ok(/module\.exports = require\('\.\/game\/index\.js'\);/.test(facade),
    '门面没转发到 game/index.js（写成 require(\'./game\') 目录形式，小程序打包解析不到）');
  // index.js 是手写的 70 个键，写错一个名字不会报错，只会在页面调用时变成
  // 「xxx is not a function」。这里直接把门面跑一遍，空值当场红。
  const api = require('../utils/game.js');
  const empty = Object.keys(api).filter(function (k) { return api[k] === undefined || api[k] === null; });
  assert.strictEqual(empty.length, 0, '门面导出了空值（index.js 里名字写错了）：' + empty.join(', '));
  assert.ok(Object.keys(api).length >= 60, '门面导出面突然变小，页面会大面积 undefined');
});

check('页面调用的引擎键都在门面里导出', function () {
  const api = require('../utils/game.js');
  const missing = [];
  const dirs = ['pages', 'utils', 'data', 'minigames', 'components'];
  function walk(d) {
    if (!fs.existsSync(d)) return;
    fs.readdirSync(d).forEach(function (n) {
      const p = path.join(d, n);
      if (fs.statSync(p).isDirectory()) return walk(p);
      if (!n.endsWith('.js')) return;
      const s = fs.readFileSync(p, 'utf8');
      if (!/require\(['"][^'"]*utils\/game(?:\.js)?['"]\)/.test(s)) return;
      const re = /\bengine\.([A-Za-z0-9_]+)/g;
      let m = re.exec(s);
      while (m) {
        if (api[m[1]] === undefined || api[m[1]] === null) {
          missing.push(m[1] + '（' + path.relative(ROOT, p) + '）');
        }
        m = re.exec(s);
      }
    });
  }
  dirs.forEach(walk);
  assert.strictEqual(missing.length, 0,
    '页面调用了门面没导出的引擎方法，运行时会抛 xxx is not a function 并停在空态：' + missing.join('、'));
});

check('上层只许走门面，不许直接 require 内核里的子文件', function () {
  const offenders = [];
  const dirs = ['pages', 'utils', 'data', 'minigames', 'components'];
  function walk(d) {
    if (!fs.existsSync(d)) return;
    fs.readdirSync(d).forEach(function (n) {
      const p = path.join(d, n);
      // 内核目录自己内部互相 require 是正常的；门面本身当然要 require 内核
      if (p === path.join(ROOT, 'utils', 'game')) return;
      if (p === path.join(ROOT, 'utils', 'game.js')) return;
      if (fs.statSync(p).isDirectory()) return walk(p);
      if (!n.endsWith('.js')) return;
      const src = fs.readFileSync(p, 'utf8');
      if (/require\(['"][^'"]*\/?game\/(?:index|[a-z]+)\.js['"]\)/.test(src)) {
        offenders.push(path.relative(ROOT, p).replace(/\\/g, '/'));
      }
    });
  }
  dirs.forEach(function (d) { walk(path.join(ROOT, d)); });
  assert.strictEqual(offenders.length, 0,
    '这些文件绕过了门面直接 require 内核子文件：' + offenders.join(', ')
    + '（分层靠路径守住，不靠自觉；要新接口就往 game/index.js 上加）');
});

// 文案是会「自己死掉」的：删一个页面、换一个入口，引用的那几条就没人读了，
// 但键还躺在 copy.js 里，看着像还在用。2026-11 清过一批（删 pages/cultivate 后
// 六个 hints 有五个成了孤儿），这条断言让它们死不了第二回。
// 判据只看「页面/组件/数据层有没有人静态引用」，不看键名长短——
// 因此页面里不许对 copy.UI 取别名（如 const A = copy.UI.actions），必须写全路径。
check('文案真源不留死键：copy.UI 每一条都得有人引用', function () {
  const copy = require('../data/copy.js');
  let all = '';
  (function walk(rel) {
    fs.readdirSync(path.join(ROOT, rel), { withFileTypes: true }).forEach(function (e) {
      const r = rel + '/' + e.name;
      if (e.isDirectory()) walk(r);
      else if (/\.(js|wxml)$/.test(e.name)) all += read(r) + '\n';
    });
  })('pages');
  ['utils', 'components', 'minigames'].forEach(function (d) {
    (function walk(rel) {
      fs.readdirSync(path.join(ROOT, rel), { withFileTypes: true }).forEach(function (e) {
        const r = rel + '/' + e.name;
        if (e.isDirectory()) walk(r);
        else if (/\.(js|wxml)$/.test(e.name)) all += read(r) + '\n';
      });
    })(d);
  });
  ['data/help.js', 'data/practice.js', 'data/navigation.js'].forEach(function (f) {
    if (fs.existsSync(path.join(ROOT, f))) all += read(f) + '\n';
  });

  const dead = [];
  (function scan(obj, prefix) {
    Object.keys(obj).forEach(function (k) {
      // brand 是 BRAND 的副本，真正引用走 copy.BRAND.x，按 BRAND 单独查。
      if (k === 'brand') return;
      const v = obj[k];
      const p = prefix ? prefix + '.' + k : k;
      if (v && typeof v === 'object' && !Array.isArray(v)) return scan(v, p);
      if (typeof v !== 'string') return;
      if (all.indexOf('copy.UI.' + p) < 0 && all.indexOf('copy.' + p) < 0) {
        dead.push(p + '（' + v + '）');
      }
    });
  })(copy.UI, '');
  Object.keys(copy.BRAND).forEach(function (k) {
    if (all.indexOf('BRAND.' + k) < 0) dead.push('BRAND.' + k + '（' + copy.BRAND[k] + '）');
  });

  assert.strictEqual(dead.length, 0,
    '这些文案没人读了，删掉或接上：' + dead.join(' / '));
});

// 石皮封印曾经被后写的瓷白牌规则整个盖掉：三秀每张牌都带 cell--lit cell--chip，
// 两条规则优先级相同时后写的赢，结果石皮只剩 6% 缩放 + 一点降饱和，玩家看不出哪几格封了。
// 这条钉住「写满四个类、排在瓷白规则之后、底色/石壳/四角石钉都在且不靠透明度」。
check('三秀石皮盖得住瓷白牌规则：四角石钉、中间纹样露全', function () {
  const wxss = read('pages/practice/practice.wxss');
  const chip = /\.cell--lit\.cell--chip\s*\{/.exec(wxss);
  const sealed = /\.board--match \.cell--lit\.cell--chip\.cell--sealed\s*\{/.exec(wxss);
  assert.ok(chip && sealed, '瓷白牌规则或石皮规则不在了');
  assert.ok(sealed.index > chip.index, '石皮规则排在瓷白规则前面，石壳会被后写的瓷白底盖掉');
  const body = wxss.slice(sealed.index, wxss.indexOf('}', sealed.index));
  // 锚到行首：普通正则会把注释掉的 `/* background-color: ... */` 也算成「有底色」。
  assert.ok(/^[ \t]*background-color:\s*#[0-9a-f]{6};/im.test(body), '石皮没有自己的底色，和瓷白牌一个样');
  assert.ok(/inset 0 0 0 8rpx/.test(body), '石壳边被撤了');
  assert.ok(!/opacity/.test(body), '石皮又靠透明度区分了');
  const rivets = /\.board--match \.cell--lit\.cell--chip\.cell--sealed:after\s*\{([\s\S]*?)\}/.exec(wxss);
  assert.ok(rivets, '四角石钉没画');
  assert.strictEqual((rivets[1].match(/radial-gradient\(circle at/g) || []).length, 4,
    '石钉不是四角各一枚');
  assert.ok(/pointer-events:\s*none/.test(rivets[1]), '石钉挡住了点击');
  assert.ok(!/opacity/.test(rivets[1]), '石钉靠透明度画，截首帧会消失');
});

// 并蒂引的连收以前只写在 HUD 文本里，特效层读不到：层数不上报、三连仍是 good 语气，
// 连收再长画面也和第一对一样。锚行首搜真实代码——把调用注释掉必须变红。
check('并蒂引连收接进特效层：层数上报、三层起金招', function () {
  const src = read('minigames/link.js');
  assert.ok(/^[ \t]*vm\.chain = combo;/m.test(src), '连收层数没交给特效层');
  assert.ok(/^[ \t]*vm\.chain = 0;/m.test(src), '开局没清连收层数');
  assert.ok(/^[ \t]*C\.flash\(vm, '灵契相合 \+' \+ gain, combo >= 3 \? 'gold' : 'good'\);/m.test(src),
    '连收三层起没给 gold 语气，金招与连锁音接不上');
});

// 玉牌原来只有一道顶高光，远看像贴纸；这一轮补上四面倒角与玉絮、釉光。
// 断言钉的是「工艺层真的在，并且走令牌真源」——改回裸色或删掉任一面都会变红。
check('奶油棋盘：圆角底板托凸起格面，格间缝就是板本身', function () {
  const css = read('pages/practice/practice.wxss');
  const tokens = read('styles/tokens.wxss');
  ['--board-panel', '--board-gap', '--tile-face', '--tile-hi', '--tile-edge',
    '--tile-shade', '--board-shadow'].forEach(function (k) {
    assert.strictEqual((tokens.match(new RegExp(k + '\s*:', 'g')) || []).length, 1,
      k + ' 不在令牌真源里，或写了两份');
  });
  const cell = /\.cell\s*\{([\s\S]*?)\n\}/.exec(css);
  assert.ok(cell, '.cell 规则不在了');
  const body = cell[1];
  assert.ok(/border:\s*4rpx solid var\(--board-gap/.test(body), '格间沟槽没取底板色');
  assert.ok(/background-color:\s*var\(--tile-face/.test(body), '格面没取奶油令牌');
  assert.ok(/linear-gradient\(180deg, var\(--tile-hi/.test(body), '格面上缘受光丢了');
  assert.ok(/linear-gradient\(180deg, rgba\(255, 255, 255, 0\) 64%, var\(--tile-shade/.test(body),
    '格面下缘暖暗丢了');
  const shadow = /box-shadow:\s*([^;]+);/.exec(body);
  assert.ok(shadow, '.cell 没有 box-shadow');
  assert.ok(/inset 0 0 0 2rpx var\(--tile-edge/.test(shadow[1]), '格缘暖色内描边丢了');
  assert.ok(/inset 0 3rpx 0 var\(--tile-hi/.test(shadow[1]), '格面上缘高光丢了');
  assert.ok(/0 3rpx 0 rgba\(206, 184, 150, 0\.36\)/.test(shadow[1]), '格面底下 3rpx 厚度丢了');
  // 旧材质整组退役：玉絮、釉光带、四面玉倒角、墨玉台石纹、雕花木框都不许借尸还魂。
  assert.ok(!/repeating-linear-gradient\(118deg/.test(body) && !/--jade-veil|--jade-glaze/.test(body),
    '玉牌的絮纹 / 釉光带又回到了格面上');
  const grid = /^\.grid\s*\{([\s\S]*?)\n\}/m.exec(css);
  assert.ok(grid, '.grid 规则不在了');
  assert.ok(!/repeating-linear-gradient/.test(grid[1]) && !/--frame-wood|--frame-carve/.test(css),
    '墨玉台石纹或雕花木框又回到了盘面上');
  // 底板向外扩一圈但不改格子内容宽：格宽仍是 686 ÷ 列数（boardCellHeight 唯一的算法）。
  const panel = /\.grid::before\s*\{\s*([\s\S]*?)\n\}/.exec(css);
  assert.ok(panel, '奶油底板 .grid::before 不在了');
  assert.ok(/var\(--board-panel/.test(panel[1]) && /top:\s*-10rpx/.test(panel[1]),
    '底板没挂令牌，或没向外扩出板沿');
  assert.ok(/z-index:\s*0/.test(panel[1]), '底板层级不在格子之下');
  // 格面柔光仍挂伪元素、走 135deg：状态类用 background 简写不会把它擦掉。
  assert.ok(/\.cell::before \{[\s\S]{0,260}linear-gradient\(135deg/.test(css),
    '格面左上柔光没挂上或方向改了');
  // 另三块盘面（滑块 / 卷轴 / 五行环）跟格子盘共用同一块奶油板，不再回到墨玉或引用已退役令牌。
  assert.ok(/\.klotski,\s*\n\.scroll,\s*\n\.orbit \{[\s\S]{0,160}var\(--board-panel/.test(css),
    '另三块盘面没换成同一块奶油板');
  assert.ok(!/--well-vein|--well-sheen/.test(css), '样式里还在引用已退役的石纹令牌');
});

// 落下旧版只做过冲、不做形变，读起来是「滑进去」而不是「落在台上」。
// 这轮加 squash / stretch 与过肩回位；锚关键帧里的具体数值，删一帧就红。
check('落位与命中动效带回弹挤压，不靠透明度起跳', function () {
  const css = read('pages/practice/practice.wxss');
  function frame(name) {
    const m = new RegExp('@keyframes ' + name + '\\s*\\{([\\s\\S]*?)\\n\\}').exec(css);
    assert.ok(m, '缺 @keyframes ' + name);
    return m[1];
  }
  const fall = frame('crestFall');
  assert.ok(/scale\(1\.08, 0\.86\)/.test(fall), '落下没有横向拉伸、纵向压扁');
  assert.ok(/scale\(0\.97, 1\.05\)/.test(fall), '压扁后没有回弹');
  const pop = frame('litPop');
  assert.ok(/scale\(1\.09\)/.test(pop) && /scale\(0\.97\)/.test(pop), '命中过冲与回落丢了');
  assert.ok(!/opacity:\s*0\s*;/.test(pop), '命中从全透明起跳，关动效时牌会消失');
  ['crestSwapFr', 'crestSwapFl', 'crestSwapFu', 'crestSwapFd'].forEach(function (n) {
    assert.ok(/86%/.test(frame(n)), n + ' 没有过肩回位，换位读不出重量');
  });
  const press = /\.cell--press\s*\{([\s\S]*?)\}/.exec(css);
  assert.ok(press && /cubic-bezier\(0\.2, 0\.9, 0\.25, 1\.4\)/.test(press[1]),
    '按压过冲曲线丢了');
  assert.ok(!/opacity/.test(press[1]), '按压靠透明度，关动效就没反馈了');
});

// 【强制原则·用户拍板·2026-12-13 三次收口】游戏与准备页不摆规则文字：
// 规则、代价、盘面规格、门面介绍、入门卡一律不进页面，全文只在右上「说明」一处；
// 玩法靠局内一步步教学教会；首屏只留做决定要用的数字与控件。
// 与此前「收进本局规则折叠块」版相比，这一版连折叠入口都撤了——一个说明总入口足够。
check('规则全收进说明页，准备屏只留数字与控件', function () {
  const p = read('pages/practice/practice.wxml');
  const js = readPracticePage();
  const help = read('data/help.js');
  // 页面不再有任何规则折叠入口或规则文字，JS 也不再算这些字段。
  assert.ok(!/onToggleRules|rulesOpen|ruleBrief/.test(p + js), '本局规则折叠入口又回来了');
  for (const v of ['{{ruleText}}', '{{decayTip}}', '{{retreatText}}', '{{repeatNote}}',
    '{{stageBoardBrief}}', '{{stageChange}}', '{{roundGoalText}}', '{{goalText}}',
    '{{levelChange}}', '{{subtitle}}', '{{intro.goal}}', '{{guide.inline}}']) {
    assert.ok(p.indexOf(v) < 0, '规则/介绍文字 ' + v + ' 又铺回准备屏了');
  }
  assert.ok(!/本局规则没有点击入口|section__title">段位/.test(p),
    '规则或「段位」重复文字标签又上首屏了');
  assert.ok(!/退一半|1000 关即大圆满|闭关可补上/.test(p), '代价与口径文字又贴回页面了');

  // 做决定要用的数字与控件常驻。
  assert.ok(/布阵灵石 \{\{stoneCost\}\} · 余 \{\{stone\}\}/.test(p),
    '布阵灵石的数字与余额不在常驻层');
  assert.ok(/class="lv-cost__v">\{\{qiCost\}\}/.test(p) && /\{\{qi\}\} \/ \{\{qiMax\}\}/.test(p),
    '耗气与余额数字不在常驻层');
  assert.ok(/bindtap="onPickStage"/.test(p) && /bindtap="onOpenLevelPicker"/.test(p),
    '段位与选关控件没了');

  // 说明页必须全文承载：本门介绍、玩法三句、耗气公式、回关口径。
  assert.ok(/key: 'about'/.test(help) && /key: 'goal'/.test(help)
    && /lines: \[guide\.goal\]\.concat\(guide\.steps\)/.test(help),
    '说明页没接住门面介绍与玩法三句');
  assert.ok(/境界超限（超可修上限时 ×1\.5）/.test(help) && /回关/.test(help),
    '说明页没接住耗气修正与回关口径');

  // 右上角「说明 ›」是整页唯一的解释总入口；问号组件只剩 slot 机制备用，准备页一个都不挂。
  assert.ok(/bindtap="onGoHelp"/.test(p), '右上角说明入口没了，次要解释无处可去');
  const marks = (p.match(/<info\b|<term\b/g) || []).length;
  assert.ok(marks <= 1, '准备页问号又铺开了：' + marks + ' 个，一页最多一个');

  // 问号组件本身仍守着「点开才读、藏而不删」的机制，供真正需要就地补充时用。
  const info = read('components/info/info.wxml');
  assert.ok(/<slot>\s*<\/slot>/.test(info) && /wx:if="\{\{open\}\}"/.test(info),
    '问号组件的按需开关或 slot 被拆了');
});

// 逐条典型解释句反查：准备页的规则与代价句已整块收进右上「说明」（藏而不删，
// 连折叠入口都不留）；其余页面沿用的问号收纳同样保持「藏而不删」。
check('准备页规则句全收进说明不丢失，其余页解释句藏在问号里不丢失', function () {
  const whole = read('pages/practice/practice.wxml');
  // 只看准备屏这一段：局内教学条、劫变/换门弹窗里的句子是交互必要文字，不算规则平铺。
  const endAt = whole.indexOf('<view wx:if="{{started && !showResult && vm}}" class="card pr-play">');
  assert.ok(endAt > 0, '准备屏与局内屏的边界找不到了');
  const practiceBare = whole.slice(0, endAt)
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<info\b[^>]*>[\s\S]*?<\/info>/g, '');
  const ruleLines = [
    '走通第 1000 关即大圆满', '冲关不成，退一半', '回洞府闭关可补上',
  ];
  const help = read('data/help.js');
  assert.ok(/每局生效|逐条解锁/.test(help), '新法生效口径没进说明页');
  for (const phrase of ruleLines) {
    assert.ok(practiceBare.indexOf(phrase) < 0,
      '准备页规则句「' + phrase + '」又摆回页面了，该在说明页');
  }

  // 其余页面：解释句仍收在问号里，且没被整段删掉（藏而不删）。
  const cases = {
    'battle': ['首胜功法已得', '不用同时在线', '与朋友的镜像过招', '粘贴对方发来的码'],
    'login': ['登录后接续你的修行'],
    'secret': ['不掉功法，只出灵石', '再走一遍同样要运功', '首次走通再'],
    'index': [],
    'board': ['打他那关的盘面', '不推进你的关卡'],
    'skills': [],
    'library': ['境界才能修炼', '{{detail.decayText}}'],
    'profile': ['以下操作不可撤销', '最多累计 8 小时', '换来即刻可用'],
  };
  for (const name of Object.keys(cases)) {
    const rel = 'pages/' + name + '/' + name + '.wxml';
    const body = read(rel).replace(/<!--[\s\S]*?-->/g, '');
    const outside = body.replace(/<info\b[^>]*>[\s\S]*?<\/info>/g, '');
    for (const phrase of cases[name]) {
      assert.ok(outside.indexOf(phrase) < 0,
        rel + ' 的解释句「' + phrase + '」裸铺到页面上了');
      assert.ok(body.indexOf(phrase) >= 0,
        rel + ' 的解释句「' + phrase + '」被整段删掉了：藏进问号不是删');
    }
  }
});

// 界面引导最容易出的两种回退：一是步骤写在数据里但页面锚点没了，引导静默失效；
// 二是把引导做成全屏黑遮罩，把「提示」变成「拦路」。两种都要挡住。
check('界面引导按锚点分步高亮，步骤与页面锚点一一对上', function () {
  const js = read('components/guide-tour/guide-tour.js');
  const wxml = read('components/guide-tour/guide-tour.wxml');
  assert.ok(/data-tour=/.test(js), '引导没有按 data-tour 锚点定位，改皮肤就会指错控件');
  assert.ok(/guide\.mark/.test(js), '引导看完没记进度，每进一次页都重播');
  assert.ok(/triggerEvent\('finish'\)/.test(js), '引导结束没通知页面');
  assert.ok(!/mask/.test(wxml), '引导又铺了全屏遮罩，打断探索');
  assert.ok(/跳过/.test(wxml), '引导没有跳过入口，玩家被困在流程里');

  const tours = require('../data/copy.js').TOURS;
  const pageOf = { home: 'index', practice: 'practice' };
  for (const key of Object.keys(tours)) {
    const page = pageOf[key];
    assert.ok(page, key + ' 没有对应页面映射');
    const p = read('pages/' + page + '/' + page + '.wxml');
    const json = read('pages/' + page + '/' + page + '.json');
    assert.ok(/components\/guide-tour\/guide-tour/.test(json), page + ' 没注册引导组件');
    assert.ok(/<guide-tour/.test(p), page + ' 没挂引导组件');
    for (const step of tours[key]) {
      assert.ok(step.tip && step.tip.length <= 15,
        key + ' 有一句提示超过十五字：' + step.tip);
      assert.ok(p.indexOf('data-tour="' + step.anchor + '"') >= 0,
        key + ' 的锚点 ' + step.anchor + ' 在页面里不存在，引导会静默失效');
    }
  }
});

// 人物页的游戏感靠图形承载，不靠堆更多文字：战力做主视觉、属性用 glyph 方章、
// 进度一律走通用 imm-bar、成就展开有徽章墙。文字仍只留「做决定要用的」那些，
// 不许借「游戏化」之名把说明/代价句铺回页面。
check('人物页图形化：战力主视觉、属性方章、进度条与成就徽章墙就位', function () {
  const wxml = read('pages/profile/profile.wxml');
  const js = read('pages/profile/profile.js');
  const wxss = read('pages/profile/profile.wxss');
  // 战力主视觉：display 字号只给战力一处，且道相放大成 large。
  assert.ok(/imm-idcard__power-num/.test(wxml), '战力没有独立的主视觉数字');
  assert.ok(/size="large"/.test(wxml), '道相没放大，身份卡仍是小头像配文字');
  assert.ok(/imm-idcard__top \.imm-chip--gold/.test(wxss)
    && /border-radius:\s*999rpx/.test(wxss), '境界签没有独立胶囊边界');
  assert.ok(/imm-idcard__foot \.imm-chip--gold/.test(wxss)
    && /background-color:\s*var\(--c-home-panel\)/.test(wxss), '称号签没有回到活层牌面');
  assert.ok(/\.pg--profile \.imm-attr__seal\s*\{[\s\S]*?opacity:\s*1/.test(wxss),
    '属性图章被隐藏，牌面会只剩四块空卡');
  assert.ok(/imm-idcard__power-bar/.test(wxss)
    && /width:\s*280rpx/.test(wxss), '身份卡战力条没有可见轨道');
  assert.ok(/\.pg\.pg--profile\s*\{[\s\S]*?--fs-display:\s*76rpx;/.test(wxss)
    && /\.imm-idcard__power-bar\s*\{[\s\S]*?top:\s*240rpx;/.test(wxss),
    '战力数字与进度条挤在一起或重新过大');
  assert.ok(/\.pg--profile \.imm-attr::before\s*\{[\s\S]*?top:\s*110rpx;/.test(wxss),
    '属性格分隔线没有让开读数');
  const attrVal = wxss.match(/\.pg--profile \.imm-attr__value\s*\{([^}]*)\}/);
  assert.ok(attrVal && /font-size:\s*36rpx/.test(attrVal[1]) && /bottom:\s*4rpx/.test(attrVal[1]),
    '属性格读数过大或离分隔线太近');
  assert.ok(/imm-idcard__power-num\s*\{[^}]*font-size:\s*var\(--fs-display\)/.test(wxss),
    '战力没走 display 字号，整页没有主次');
  // 属性方章：用 CSS 象形图标（按 item.key 取形），不再是方框里搁汉字，也不上彩色。
  assert.ok(/imm-attr__seal"><view class="sig sig--attr-\{\{item\.key\}\}"/.test(wxml),
    '属性方章退回汉字方块，没用 CSS 象形图标');
  ['ti', 'ling', 'wu', 'shen'].forEach(function (k) {
    assert.ok(new RegExp('\\.sig--attr-' + k + '(?:\\s*\\{|::)').test(wxss),
      '属性图标 sig--attr-' + k + ' 没画（山峰/气海/心形/气流）');
  });
  assert.ok(/imm-attr__role">{{item\.role}}/.test(wxml), '「这一项管什么」被图形化挤掉了');
  // 进度条一律复用通用组件，页面不另起一套。
  assert.ok(/imm-bar/.test(wxml) && /imm-bar__fill/.test(wxml), '人物页没有进度条');
  assert.ok(/powerPct/.test(js) && /titlePct/.test(js) && /achPct/.test(js),
    '战力 / 称号 / 成就的百分比没在 js 里算，页面只能画死条');
  // 成就徽章墙：解锁与未解锁两态，里面是 CSS 图标不是汉字，按 group 映射形状。
  assert.ok(/ach-wall__seal--on/.test(wxml), '成就没有解锁/未解锁两态的徽章墙');
  assert.ok(/class="sig sig--\{\{item\.sig\}\}"/.test(wxml), '徽章里还是汉字，没换 CSS 象形图标');
  assert.ok(/ACH_SIG = \{[^}]*'修行'[^}]*'切磋'[^}]*'收藏'[^}]*'境界'/.test(js),
    '成就图标没按四个分组映射');
  ['scroll', 'sword', 'casket', 'cauldron'].forEach(function (k) {
    assert.ok(new RegExp('\\.sig--' + k + '(?:\\s*\\{|::)').test(wxss),
      '成就图标 sig--' + k + ' 没画（卷册/双剑/宝匣/丹炉）');
  });
  // 图标只用 currentColor 继承状态色，页面 wxss 不许为图标写裸色值。
  assert.ok(/color:\s*inherit/.test(wxss), '图标没继承外层状态色，颜色会写死');
  assert.ok((wxss.match(/currentColor/g) || []).length >= 8,
    '图标形状没走 currentColor，状态色会写死');
  // 入场动效只动 transform，不许 opacity 起跳（安卓先闪空白）。
  assert.ok(/@keyframes sigRise/.test(wxss) && /@keyframes sigBarGrow/.test(wxss)
    && /@keyframes sigPop/.test(wxss), '入场动效没就位');
  assert.ok(!/@keyframes\s+\w+\s*\{\s*from\s*\{[^}]*opacity:\s*0/.test(wxss),
    '动效用了 opacity:0 起跳，安卓会先闪一下空白');
  // 图形化不能变成规则文字回潮：新加的文案一个都不许是解释句。
  assert.ok(!/\{\{intro|\{\{guide|\{\{ruleText|\{\{decayTip/.test(wxml), '规则文字借图形化之名铺回人物页');

  // 三页统一：宗门、背包、主页共用 .pg-mast 页头（眉标 + 56rpx 宋体标题 + 朱砂方印）；
  // 主页底图上的画内题字已改回文字节点，画屏按 750 满宽跟随一屏视口，不再整幅缩放；
  // 背包左右与底部留白统一到公共栅格令牌。
  const skillsWxml = read('pages/skills/skills.wxml');
  const skillsWxss = read('pages/skills/skills.wxss');
  assert.ok(/class="pg-mast"/.test(skillsWxml) && /copy\.mast\.bagTitle/.test(skillsWxml)
    && /class="pg-mast"/.test(wxml) && /copy\.mast\.profileTitle/.test(wxml),
  '背包或主页页头没有改用公共 .pg-mast');
  assert.ok(!/bag-head__title|BagTitle/.test(skillsWxml + skillsWxss), '背包又挂回专属书法标题字体');
  assert.ok(!/pg-mast__art|art\.head/.test(wxml + js), '主页页头又画回底图题字');
  assert.ok(!/homeFit|homeScale|homeStageH|homeViewH/.test(wxml + js + wxss),
    '主页又回到整幅缩放，宽度应恒为 750rpx、高度应跟随一屏视口');
  assert.ok(/\.home-view\s*\{[\s\S]*?width:\s*750rpx;[\s\S]*?height:\s*100vh;/.test(wxss),
    '主页画屏没有跟随一屏视口，固定高度会撑出纵向滚动');
  assert.ok(/\.home-bg\s*\{[\s\S]*?width:\s*750rpx;[\s\S]*?height:\s*1608rpx;/.test(wxss),
    '主页底图不是 750×1608 原比例，纵向裁切会拉伸画面');
  assert.ok(/\.pg--profile\s+\.imm-rail\s*\{[\s\S]*?position:\s*fixed;[\s\S]*?right:\s*19rpx;[\s\S]*?top:\s*88rpx;/.test(wxss),
    '主页快捷入口没有固定在首屏可触达的天空带');
  assert.ok(/\.pg\.pg--profile\s*\{[\s\S]*?height:\s*100vh;[\s\S]*?padding:\s*0;/.test(wxss),
    '主页根容器没有锁定一屏高度，页面会产生纵向滚动');
  assert.ok(/\.pg--profile\s+\.pg-mast__help\s*\{[\s\S]*?right:\s*213rpx;[\s\S]*?top:\s*8rpx;/.test(wxss),
    '主页说明入口没有收进页头右上');
  // 右上角两层（快捷栏 88-136、资源铭牌 150）互不叠压；
  // 四块主体左右齐平到 21-731，纵向主间距统一为 14rpx。
  assert.ok(/\.pg--profile\s+\.mast-res__chip\s*\{[\s\S]*?top:\s*150rpx;/.test(wxss)
    && /\.pg--profile\s+\.imm-idcard\s*\{[\s\S]*?left:\s*21rpx;\s*\n\s*top:\s*230rpx;/.test(wxss)
    && /\.pg--profile\s+\.home-goal\s*\{[\s\S]*?left:\s*21rpx;\s*\n\s*top:\s*590rpx;\s*\n\s*width:\s*710rpx;/.test(wxss)
    && /\.pg--profile\s+\.imm-attrs\s*\{[\s\S]*?top:\s*792rpx;[\s\S]*?height:\s*352rpx;/.test(wxss),
    '主页主区块没有按统一节奏重排位置');
  assert.ok(/\.pg--profile\s+\.mast-res__chip--qi\s*\{\s*left:\s*21rpx;\s*\n\s*width:\s*343rpx;/.test(wxss)
    && /\.pg--profile\s+\.mast-res__chip--stone\s*\{\s*left:\s*388rpx;\s*\n\s*width:\s*343rpx;/.test(wxss)
    && /\.pg--profile\s+\.imm-attr:nth-child\(1\)\s*\{\s*left:\s*21rpx;\s*top:\s*0;[\s\S]*?nth-child\(2\)\s*\{\s*left:\s*388rpx;\s*top:\s*0;[\s\S]*?nth-child\(3\)\s*\{\s*left:\s*21rpx;\s*top:\s*188rpx;[\s\S]*?nth-child\(4\)\s*\{\s*left:\s*388rpx;\s*top:\s*188rpx;/.test(wxss),
    '资源两牌与属性四格没有共用同一套两列对齐基准与 24rpx 行列间距');
  // 主页前景不放旋转与斜对角异形圆角，内圈圆角同心内缩，避免边角歪斜或挤出外框。
  assert.ok(/\.pg--profile \.pg-mast__seal\s*\{[\s\S]*?transform:\s*none;/.test(wxss),
    '主页朱砂方印还带着旧样式的歪斜旋转');
  for (const panel of ['mast-res__chip', 'imm-idcard', 'home-goal']) {
    const block = wxss.match(new RegExp('\\.pg--profile \\.' + panel + '\\s*\\{([^}]*)\\}'));
    assert.ok(block && /border-radius:\s*\d+rpx;/.test(block[1]), panel + ' 没用统一的对称圆角');
  }
  assert.ok(/\.pg--profile \.imm-attr,\s*\.pg--profile \.imm-attr:nth-child\(odd\)[\s\S]*?\{([^}]*)\}/.test(wxss)
    && /\.pg--profile \.imm-attr,\s*\.pg--profile \.imm-attr:nth-child\(odd\)[\s\S]*?border-radius:\s*24rpx;/.test(wxss),
    '属性四格没用统一的对称圆角');
  assert.ok(/\.pg--profile \.imm-idcard::before\s*\{[\s\S]*?border-radius:\s*16rpx;/.test(wxss)
    && !/\.pg--profile \.home-goal::after/.test(wxss),
    '身份卡承托区或修行横幅还留着不同心的内嵌圆角');
  // 波浪保持舒展高度以与主页背景自然衔接，选中金徽只比普通图标略大并沉在浪里；
  // --tabbar-h 必须与底栏实际盒高同步，--tabbar-clear 按波浪与微凸金徽留出余量。
  const tbWxss = read('custom-tab-bar/index.wxss');
  const tbTokens = read('styles/tokens.wxss');
  assert.ok(/\.tb__wave\s*\{[\s\S]*?height:\s*164rpx;/.test(tbWxss)
    && /\.tb\s*\{[\s\S]*?height:\s*calc\(96rpx \+ env\(safe-area-inset-bottom\)\);/.test(tbWxss)
    && /\.tb__item--on \.tb__badge\s*\{[\s\S]*?width:\s*80rpx;\s*\n\s*height:\s*80rpx;\s*\n\s*margin-bottom:\s*2rpx;/.test(tbWxss)
    && /--tabbar-h:\s*96rpx;/.test(tbTokens)
    && /--tabbar-clear:\s*280rpx;/.test(tbTokens),
    '底栏波浪与金徽占高、页面留白令牌没同步，底部会出现接缝或金徽过度凸出');
  assert.ok(!/\.pg--profile\s+\.pg__foot/.test(wxss), '主页页尾说明样式没清干净');
  assert.ok(/\.pg--profile\s+\.home-goal__cta\s*\{[\s\S]*?left:\s*556rpx;\s*\n\s*top:\s*82rpx;/.test(wxss),
    '修行动态按钮没有给标题留出完整宽度');
  // 默认 6 张书卡收进一屏，底部按 --tabbar-clear 留白；展开「全部」时恢复 --page-bottom 并允许滚动。
  assert.ok(/class="pg pg--imm pg--tab pg--t-\{\{themeTone\}\} bagp\{\{showAll \? ' bagp--all' : ''\}\}"/.test(read('pages/skills/skills.wxml'))
    && /\.pg\.pg--tab\.bagp\s*\{[\s\S]*?padding:\s*0 var\(--page-x\) calc\(var\(--tabbar-clear\) \+ env\(safe-area-inset-bottom\)\);/.test(skillsWxss)
    && /\.pg\.pg--tab\.bagp\.bagp--all\s*\{[\s\S]*?padding-bottom:\s*calc\(var\(--tabbar-clear\) \+ var\(--page-bottom\) \+ env\(safe-area-inset-bottom\)\);/.test(skillsWxss),
    '背包默认态没有收成一屏底留白，或展开全部时没恢复滚动余量');
  assert.ok(/\.bag-stats\s*\{[\s\S]*?padding:\s*4rpx 0 0;/.test(skillsWxss)
    && /\.bag-stat\s*\{[\s\S]*?height:\s*96rpx;/.test(skillsWxss)
    && /\.bag-pin\s*\{[\s\S]*?height:\s*292rpx;[\s\S]*?margin:\s*14rpx 0 0;/.test(skillsWxss)
    && /\.bag-pin__art\s*\{[\s\S]*?width:\s*306rpx;\s*\n\s*height:\s*296rpx;/.test(skillsWxss)
    && /\.bag-sec\s*\{[\s\S]*?min-height:\s*44rpx;[\s\S]*?margin:\s*12rpx 0 6rpx;/.test(skillsWxss)
    && /\.bag-grid\s*\{[\s\S]*?row-gap:\s*14rpx;/.test(skillsWxss)
    && /\.bag-card\s*\{[\s\S]*?height:\s*160rpx;/.test(skillsWxss),
    '背包一屏化的纵向节奏没有落到位，或压坏了主卡与书卡');
});

// 今日修行从自创功法里取候选，频率在新建/编辑功法页设置。
// 入口在背包的「自创传承」页签（快捷功能三格），页面在 pages/pick，说明是 help 的 pick / plan 主题；规则只讲在说明页。
check('今日修行入口挂在背包自创页签的快捷功能里，页面注册、标题与说明主题对齐', function () {
  const appCfg = require('../app.json');
  const nav = require('../data/navigation.js');
  const skillsWxml = read('pages/skills/skills.wxml');
  const skillsJs = read('pages/skills/skills.js');
  const help = read('data/help.js');
  assert.ok(appCfg.pages.indexOf('pages/pick/pick') >= 0, 'app.json 没有注册今日修行页');
  assert.ok(nav.PAGE_TITLES.indexOf('今日修行') >= 0, '导航标题表缺「今日修行」');
  assert.strictEqual(nav.HELP_TOPICS.pick, 'pick', '今日修行的说明去向没接上 pick 主题');
  assert.strictEqual(nav.HELP_TOPICS.plan, 'plan', '新建功法的说明去向没接上 plan 主题');
  assert.ok(/pick:\s*\{\s*\n\s*title:\s*'今日修行'[\s\S]*?key:\s*'rule'/.test(help),
    '说明页缺今日修行的「推荐怎么选」一节');
  assert.ok(/pick:\s*\{\s*\n\s*title:\s*'今日修行'[\s\S]*?key:\s*'run'/.test(help),
    '说明页缺「开始修行与今日已做」一节');
  assert.ok(/plan:\s*\{\s*\n\s*title:\s*'新建与编辑功法'[\s\S]*?key:\s*'schedule'/.test(help),
    '说明页缺频率设置一节');
  assert.ok(/key:\s*'constraint'/.test(help.slice(help.indexOf('plan: {'))),
    '说明页缺停用与严格执行一节');
  // 入口挂在背包自创页签的「快捷功能」三格里，图标走 assets/bag，红点表示已有可做的自创功法。
  assert.ok(/class="bag-quick__item[\s\S]{0,500}?bindtap="onOpenQuick"/.test(skillsWxml),
    '背包自创页签的快捷功能没有挂今日修行入口');
  assert.ok(/src="\/assets\/bag\/\{\{item\.icon\}\}\.png"/.test(skillsWxml),
    '快捷功能入口图标没走本地资源');
  assert.ok(/\{\{item\.sub\}\}/.test(skillsWxml) && /quickItems:/.test(skillsJs) && /quickItems/.test(skillsWxml),
    '快捷功能卡片没有副行，或列表没由页面拼出');
  assert.ok(/copy\.UI\.pick\.name/.test(skillsJs) && /copy\.UI\.bagPage\.quickPickSub/.test(skillsJs),
    '今日修行入口的文案没用 copy.UI 真源');
  assert.ok(/dot: focusPlans\.length > 0/.test(skillsJs),
    '今日修行入口的红点没按「有没有建过自创功法」点亮');
  assert.ok(/engine\.scheduleText\(u\.schedule\)/.test(skillsJs),
    '背包自创功法行没显示频率');
  assert.ok(/onOpenQuick:\s*function[\s\S]{0,400}\/pages\/pick\/pick/.test(skillsJs),
    'onOpenQuick 没跳到今日修行页');
});

check('自创功法编辑页能设频率：五类（默认每天、每年、指定周期）、周几、几号与起止时刻', function () {
  const js = read('pages/plan/plan.js');
  const wxml = read('pages/plan/plan.wxml');
  const wxss = read('pages/plan/plan.wxss');
  const copySrc = read('data/copy.js');
  const engineSrc = read('utils/game/focus.js');
  assert.ok(/engine\.SCHEDULE_KINDS/.test(js), '频率类型没取引擎真源');
  assert.ok(/const SCHEDULE_KINDS = \['daily', 'weekly', 'monthly', 'yearly', 'cycle'\]/.test(engineSrc),
    '引擎频率没有去掉不限并补上每年与指定周期');
  assert.ok(/const SCHEDULE_KINDS_VIEW = \[[\s\S]*?\{ key: 'daily',[\s\S]*?\{ key: 'weekly',[\s\S]*?\{ key: 'monthly',[\s\S]*?\{ key: 'yearly',[\s\S]*?\{ key: 'cycle',/.test(js)
    && !/'any'/.test(js) && !/'once'/.test(js) && !/schedAny|schedOnce/.test(copySrc),
    '编辑页频率类型或文案仍留着不限/指定日期');
  assert.ok(/schedKind: 'daily'/.test(js)
    && /schedCycleDays: String\(LIMITS\.cycleDefault\)/.test(js)
    && /schedAnchorDate: todayStr\(\)/.test(js), '默认频率不是每天或周期参数没给默认值');
  assert.ok(/LIMITS\.breakStep/.test(js) && /onBreakDec:[\s\S]*?clampInt\(/.test(js)
    && /onBreakInc:[\s\S]*?clampInt\(/.test(js), '休息步进没用有定义的步进常量与夹取');
  assert.ok(/copy\.UI\.plan\.noBreak/.test(js), '0 分钟休息没显示不休息');
  const focusJs = read('pages/focus/focus.js');
  const focusWxml = read('pages/focus/focus.wxml');
  assert.ok(/const breakMin = engine\.chapterBreakMin\(plan, focusChapter\)/.test(focusJs)
    && /breakMin === 0/.test(focusJs)
    && /copy\.UI\.focus\.nextRound/.test(focusJs)
    && /wx:if="\{\{skipText\}\}"/.test(focusWxml), '完成卡没处理 0 分钟休息');
  assert.ok(/engine\.scheduleText\(normSched\)/.test(js), '编辑页没有频率预览');
  assert.ok(/schedule:\s*scheduleOfDraft\(this\.draft\)/.test(js), '保存时没把频率写进功法');
  assert.ok(/schedKind:\s*this\.draft\.schedKind[\s\S]*schedDays:\s*this\.draft\.schedDays[\s\S]*schedCycleDays:\s*this\.draft\.schedCycleDays[\s\S]*schedAnchorDate:\s*this\.draft\.schedAnchorDate/
    .test(js), '草稿没存频率与周期参数');
  for (const fn of ['onScheduleKind', 'onSchedDay', 'onSchedStart', 'onSchedEnd', 'onSchedDate',
    'onSchedCycleDays', 'onSchedAnchorDate', 'onChapterSchedCycleDays', 'onChapterSchedAnchorDate', 'onGoHelp']) {
    assert.ok(new RegExp(fn + ':').test(js), '编辑页缺 ' + fn);
  }
  assert.ok(/mode="time"[\s\S]*?bindchange="onSchedStart"/.test(wxml)
    && /mode="time"[\s\S]*?bindchange="onSchedEnd"/.test(wxml), '起止时刻没有时间选择器');
  assert.ok(/schedKind === 'yearly'[\s\S]{0,300}?mode="date"[\s\S]*?bindchange="onSchedDate"/.test(wxml),
    '每年频率没有月日选择器');
  assert.ok(/schedKind === 'cycle'[\s\S]{0,500}?bindinput="onSchedCycleDays"[\s\S]{0,400}?mode="date"[\s\S]*?bindchange="onSchedAnchorDate"/.test(wxml)
    && /ch\.schedKind === 'cycle'[\s\S]{0,500}?bindinput="onChapterSchedCycleDays"[\s\S]{0,400}?mode="date"[\s\S]*?bindchange="onChapterSchedAnchorDate"/.test(wxml),
    '指定周期没有周期天数与起算日控件');
  // 指定周期的逐日时段：两层都要有逐日起止选择与休息开关，天数超限时给提示且不摆行；
  // 通用起止时段在逐日可编辑时隐藏，避免两套时段同时出现。
  for (const fn of ['onCycleWinRest', 'onCycleWinStart', 'onCycleWinEnd',
    'onChapterCycleWinRest', 'onChapterCycleWinStart', 'onChapterCycleWinEnd']) {
    assert.ok(new RegExp(fn + ':').test(js), '编辑页缺逐日时段处理 ' + fn);
  }
  assert.ok(/resizeCycleWins[\s\S]*?rest: true/.test(js) && /CYCLE_WIN_EDIT_MAX/.test(js)
    && /cycleWinsToEngine[\s\S]*?startMin: toMin\(w\.start, 0\)/.test(js),
    '逐日时段草稿转换或天数增删缺实现');
  assert.ok(/bindchange="onCycleWinStart"[\s\S]*?bindchange="onCycleWinEnd"[\s\S]*?bindtap="onCycleWinRest"/.test(wxml)
    && /bindchange="onChapterCycleWinStart"[\s\S]*?bindchange="onChapterCycleWinEnd"[\s\S]*?bindtap="onChapterCycleWinRest"/.test(wxml),
    '逐日时段控件或休息开关没接线');
  assert.ok(/cycleWinEditable[\s\S]{0,600}?bindchange="onCycleWinStart"/.test(wxml)
    && /wx:elif="\{\{schedKind === 'cycle'\}\}" class="pl-hint"/.test(wxml)
    && /ch\.cycleWinEditable[\s\S]{0,600}?bindchange="onChapterCycleWinStart"/.test(wxml),
    '逐日时段没按可编辑上限摆行或没给超限提示');
  assert.ok(/timeChips\.length === 0 && !\(schedKind === 'cycle' && cycleWinEditable\)/.test(wxml)
    && /ch\.timeChips\.length === 0 && !\(ch\.schedKind === 'cycle' && ch\.cycleWinEditable\)/.test(wxml),
    '周期逐日可编辑时通用起止时段没有隐藏');
  assert.ok(/\.pl-cwins__row/.test(wxss), '逐日时段行样式没定义');
  assert.ok(!/schedKind !== 'any'/.test(wxml), '所有频率都该支持时刻与时段，不该再排除不限');
  assert.ok(/bindtap="onSchedDay"/.test(wxml) && /bindtap="onScheduleKind"/.test(wxml),
    '频率类型或重复日没有点选入口');
  assert.ok(/\.pl-chip--on/.test(wxss) && /\.pl-picker/.test(wxss), '频率控件样式没定义');
  assert.ok(!/#[0-9a-fA-F]{6}\b|rgba?\(/.test(wxss), '编辑页样式写了裸色值');
  assert.strictEqual((wxml.match(/bindtap="onGoHelp"/g) || []).length, 1, '编辑页说明入口不唯一');
});

check('今日修行页：候选取自自创功法，分三档给一件主推荐与可尝试，可换可开始，规则只在说明页', function () {
  const js = read('pages/pick/pick.js');
  const wxml = read('pages/pick/pick.wxml');
  const wxss = read('pages/pick/pick.wxss');
  // 引擎能力：候选是 state.focus.plans，按三档推荐取一件主推荐与几件还可以尝试的。
  assert.ok(/state\.focus\.plans/.test(js) && /engine\.recommendPractice\(/.test(js),
    '页面没有从自创功法取修行推荐');
  assert.ok(/exclude:\s*this\.shownIds/.test(js) && /avoid:\s*cur \? cur\.id : ''/.test(js),
    '换一个没把这一轮看过的排除掉或没避开当前这件');
  assert.ok(/&from=pick/.test(js) && !/PICK_PLAN_ID|autostart=1/.test(js),
    '开始修行没有直接进对应自创功法的详情页');
  // 配置都在功法自己的编辑页，本页只给新建、编辑、进详情的入口；打卡不在清单一键直记。
  for (const fn of ['onNewPlan', 'onEditPlan', 'onGoPlan', 'onOpenLog', 'onReroll', 'onStartTask']) {
    assert.ok(new RegExp(fn + ':').test(js), '今日修行页缺 ' + fn);
  }
  assert.ok(!/savePickTask|removePickTask|onSubmitTask/.test(js), '今日修行页还留着独立任务池');
  assert.ok(!/engine\.checkIn\(/.test(js), '今日修行页还留着一键直记打卡');
  // 三档与理由都走文案真源，页面不自己写死一套分档名。
  assert.ok(/copy\.UI\.pick\.tierContinue/.test(js) && /copy\.UI\.pick\.tierStart/.test(js)
    && /copy\.UI\.pick\.tierExplore/.test(js), '三档推荐标签没走文案真源');
  assert.ok(/copy\.UI\.pick\.reasonInProgressPrefix/.test(js) && /copy\.UI\.pick\.reasonEarly/.test(js)
    && /copy\.UI\.pick\.reasonNever/.test(js), '推荐理由没走文案真源');
  // 页面结构：页头、主卡、还可以尝试、今日已做、自创功法清单齐，空态各有去处。
  for (const cls of ['pk-head', 'pk-hero', 'pk-others', 'pk-today', 'pk-tasks']) {
    assert.ok(wxml.indexOf(cls) >= 0, '页面缺区块 ' + cls);
  }
  assert.ok(/\{\{copy\.pick\.gainPrefix\}\}\{\{todayGain\}\}\{\{copy\.pick\.gainSuffix\}\}/.test(wxml)
    && /\{\{copy\.pick\.gainMotto\}\}/.test(wxml), '页头缺今日成长次数或座右铭');
  assert.ok(/\{\{copy\.pick\.primaryLabel\}\}/.test(wxml) && /\{\{copy\.pick\.othersTitle\}\}/.test(wxml),
    '主卡或还可以尝试的标题没走真源');
  assert.ok(/\{\{copy\.pick\.emptyHero\}\}/.test(wxml) && /\{\{copy\.pick\.poolEmpty\}\}/.test(wxml)
    && /\{\{copy\.pick\.todayEmpty\}\}/.test(wxml), '页面缺某个空态');
  assert.ok(/bindtap="onReroll"[\s\S]*?bindtap="onStartTask"/.test(wxml)
    && !/bindtap="onCheckIn"/.test(wxml), '主卡两个动作没摆在一起，或还留着一键直记');
  assert.ok(/catchtap="onEditPlan"/.test(wxml) && /catchtap="onGoPlan"/.test(wxml),
    '自创功法清单缺编辑或直接去修行入口');
  // 2026-12-28 用户拍板：清单里番茄钟行的按钮文案用「修行」，不再写「去练」。
  assert.strictEqual(require('../data/copy.js').UI.pick.planGo, '修行',
    '清单按钮文案没按用户拍板改成「修行」');
  // 自创功法清单统一成组卡：今日修行页把调度单元在功法行下按列表逐行列出，
  // 只有一个单元的功法也走组卡（不再有单项形态）；自创页只显示功法卡本身，不铺章节，点卡弹出章节目录。
  assert.ok(/buildPlanView:\s*function/.test(js) && /group:\s*true/.test(js)
    && /chapters:\s*children/.test(js)
    && !/us\.length\s*===\s*1/.test(js) && !/!item\.group/.test(wxml)
    && /wx:for="\{\{item\.chapters\}\}"/.test(wxml)
    && /pk-task__sub/.test(wxml), '今日修行页清单没把独立执行的章节列在功法行下');
  assert.ok(/engine\.executionModeOf\(plan\)/.test(js) && /copy\.UI\.plan\.execSequential/.test(js),
    '单一单元的组卡没按执行方式写对抬头');
  const bagWxml = read('pages/skills/skills.wxml');
  const bagJs = read('pages/skills/skills.js');
  assert.ok(/group:\s*true/.test(bagJs) && !/chapters:\s*children/.test(bagJs)
    && !/item\.chapters/.test(bagWxml) && !/bag-plan--group/.test(bagWxml)
    && /data-group="\{\{item\.group/.test(bagWxml), '自创页清单不该铺独立执行的章节');
  assert.ok(!/us\.length\s*===\s*1/.test(bagJs) && /engine\.executionModeOf\(p\)/.test(bagJs)
    && /engine\.executionModeOf\(plan\)/.test(bagJs),
    '自创页清单没统一成组卡，或目录抬头没按执行方式写');
  // 章节目录用页内底部面板（跟随暖纸卡片），不用原生 action sheet。
  assert.ok(/onPickChapter:\s*function/.test(bagJs) && /chapterSheet/.test(bagJs)
    && !/wx\.showActionSheet\(/.test(bagJs) && /onCloseChapterSheet:\s*function/.test(bagJs)
    && /onSheetPick:\s*function/.test(bagJs) && /onSheetEdit:\s*function/.test(bagJs)
    && /bag-sheet-mask/.test(bagWxml) && /bag-sheet__item/.test(bagWxml)
    && /copy\.pick\.groupEdit/.test(bagWxml) && /copy\.pick\.sheetCancel/.test(bagWxml),
  '点独立执行多章的功法卡没弹出页内章节目录面板，而是用了原生组件或直接跳去别处');
  assert.ok(/copy\.pick\.pausedTag/.test(wxml), '自创功法清单没标出已停用');
  assert.strictEqual((wxml.match(/bindtap="onGoHelp"/g) || []).length, 1, '今日修行页说明入口不唯一');
  assert.ok(/class="pg__foot"[\s\S]*本页说明/.test(wxml), '页尾缺本页说明');
  // 规则不铺回页面，也不许裸色值。
  assert.ok(!/ruleText|decayTip|goalText|intro|guideText/.test(js + wxml), '规则文字又铺回今日修行页');
  assert.ok(!/#[0-9a-fA-F]{6}\b|rgba?\(/.test(wxss), '今日修行页样式写了裸色值');
  assert.ok(/var\(--/.test(wxss), '今日修行页样式没走令牌');
  assert.ok(/engine\.chapterFocusMin\(u\.plan, u\.chapter\)/.test(js)
    && /engine\.chapterFocusMin\(plan, u\.chapter\)/.test(bagJs)
    && !/u\.plan\.focusMin \+ copy\.UI\.pick\.minUnit/.test(js)
    && !/plan\.focusMin \+ copy\.UI\.pick\.minUnit/.test(bagJs),
  '清单与章节目录的番茄时长没按章节取');
});

check('章节推荐优先级：编辑页基础区可设，清单展示与文案真源齐备', function () {
  const planJs = read('pages/plan/plan.js');
  const planWxml = read('pages/plan/plan.wxml');
  const pickJs = read('pages/pick/pick.js');
  const pickWxml = read('pages/pick/pick.wxml');
  const focusJs = read('utils/game/focus.js');
  const copy = require('../data/copy.js').UI;
  const help = require('../data/help.js').TOPICS;
  assert.ok(/PRIORITY_LEVELS/.test(focusJs) && /PRIORITY_BONUS/.test(focusJs)
    && /score \+= PRIORITY_BONUS\[u\.priority\]/.test(focusJs),
  '引擎排序没读章节优先级');
  assert.ok(/PRIORITY_VIEW/.test(planJs) && /onChapterPriority:\s*function/.test(planJs)
    && /priority:\s*independent/.test(planJs) && /priority:\s*'normal'/.test(planJs),
  '编辑页草稿、视图或保存没落章节优先级');
  const chapterBlock = /<view class="pl-chapters">([\s\S]*?)<view class="pl-add/.exec(planWxml);
  const advancedFn = planJs.slice(planJs.indexOf('function hasAdvancedFields'), planJs.indexOf('function planToDraft'));
  assert.ok(chapterBlock && /bindtap="onChapterPriority"/.test(chapterBlock[1])
    && /\{\{copy\.plan\.priorityLabel\}\}/.test(chapterBlock[1])
    && !/priority/.test(advancedFn),
  '章节优先级没放在每章基础区，或误算进高级设置');
  assert.ok(/priorityText/.test(pickJs) && /\{\{ch\.priorityText\}\}/.test(pickWxml),
  '今日修行清单没显示章节优先级标签');
  assert.ok(copy.plan.priorityLabel && copy.plan.priorityHigh && copy.plan.priorityNormal
    && copy.plan.priorityLow && copy.pick.priorityHighTag && copy.pick.priorityLowTag,
  '优先级文案没进文案真源');
  assert.ok(help.plan.sections.some(function (s) {
    return s.lines.some(function (l) { return l.indexOf('推荐优先级') >= 0; });
  }) && help.pick.sections.some(function (s) {
    return s.lines.some(function (l) { return l.indexOf('推荐优先级') >= 0; });
  }), '说明页没讲清章节优先级');
  // 理由句要说清为什么排到这个位置：优先级标记写进理由，积累中的理由用计量进度句而非主卡大数字。
  assert.ok(/reasonPriorityHigh/.test(pickJs) && /reasonPriorityLow/.test(pickJs)
    && /rec\.priority === 'high'/.test(pickJs) && /rec\.priority === 'low'/.test(pickJs),
  '推荐理由没把优先级标记写进句子');
  assert.ok(/reason = 'cycleRest'/.test(read('utils/game/focus.js'))
    && /rec\.reason === 'cycleRest'/.test(pickJs)
    && require('../data/copy.js').UI.pick.reasonCycleRest,
  '周期休息日的理由没接进引擎与页面文案');
  assert.ok(/reasonInProgressPrefix \+ \(rec\.progressText \|\| rec\.bigText\)/.test(pickJs)
    && /progressText: item\.progressText \|\| ''/.test(pickJs),
  '积累中的推荐理由没用计量进度句');
  assert.ok(copy.pick.reasonPriorityHigh && copy.pick.reasonPriorityLow
    && copy.pick.reasonInProgressPrefix.indexOf('排') >= 0 && copy.pick.reasonFree.indexOf('随机') >= 0,
  '理由文案没说清排序依据');
});

check('计量规则：编辑页可配计量方式、单位、记录方式与目标值，推荐与自创页按计量进度记录', function () {
  const planJs = read('pages/plan/plan.js');
  const planWxml = read('pages/plan/plan.wxml');
  const planWxss = read('pages/plan/plan.wxss');
  const pickJs = read('pages/pick/pick.js');
  const pickWxml = read('pages/pick/pick.wxml');
  const skillsJs = read('pages/skills/skills.js');
  const logJs = read('pages/focus-log/focus-log.js');
  const help = require('../data/help.js').TOPICS;
  assert.ok(/engine\.PLAN_MODES/.test(planJs) && /engine\.MEASURE_TYPES/.test(planJs)
    && /engine\.MEASURE_UNITS/.test(planJs) && /engine\.measureRecordModes/.test(planJs),
  '模式或计量规则没取引擎真源');
  for (const fn of ['onMode', 'onChapterMode', 'onMeasureType', 'onMeasureUnit', 'onMeasureRecordMode', 'onMeasureTargetInput']) {
    assert.ok(new RegExp(fn + ':').test(planJs), '编辑页缺 ' + fn);
  }
  assert.ok(/bindtap="onMode"/.test(planWxml) && /bindtap="onChapterMode"/.test(planWxml)
    && /bindtap="onMeasureType"/.test(planWxml)
    && /bindtap="onMeasureUnit"/.test(planWxml) && /bindtap="onMeasureRecordMode"/.test(planWxml)
    && /bindinput="onMeasureTargetInput"/.test(planWxml), '编辑页计量规则控件没接线');
  assert.ok(/wx:if="\{\{!ch\.isCheckin\}\}"/.test(planWxml)
    && /bindtap="onFocusDec"[\s\S]{0,300}?bindtap="onFocusInc"/.test(planWxml)
    && /wx:if="\{\{showAdvanced\}\}" class="pl-chapter__bottom"[\s\S]{0,300}?bindtap="onBreakDec"/.test(planWxml)
    && /wx:if="\{\{isCheckin && !isIndependent\}\}"/.test(planWxml)
    && /wx:if="\{\{isIndependent && ch\.isCheckin\}\}"/.test(planWxml)
    && /wx:if="\{\{!isIndependent\}\}"[\s\S]{0,500}?bindtap="onMode"/.test(planWxml),
  '模式、章节番茄时长与计量规则卡没有按章节与执行方式切换');
  assert.ok(/measure:\s*measure/.test(planJs)
    && /measure:\s*independent && c\.measure/.test(planJs)
    && /schedule:\s*scheduleOfDraft\(this\.draft\)/.test(planJs), '保存或草稿没带计量规则');
  assert.ok(/copy\.UI\.plan\.modeCheckin/.test(planJs) && /copy\.plan\.measureTitle/.test(planWxml),
    '打卡与计量规则文案没走真源');
  // 2026-12-28 用户拍板：编辑已有功法退出即自动保存，改动要当场生效；
  // 草稿只留给新建，免得重进时草稿冒充已保存、清单看起来「改了没变化」。
  assert.ok(/onUnload: function[\s\S]{0,400}if \(!this\.editing\) \{ this\.persistDraft\(\); return; \}[\s\S]{0,300}this\.doSave\(false, true\)/.test(planJs)
    && /this\.pristine = JSON\.stringify\(this\.draft\)/.test(planJs)
    && /doSave: function \(andStart, fromUnload\)/.test(planJs)
    && /if \(!fromUnload\) goBack\(\)/.test(planJs),
  '编辑态退出没有自动保存或卸载路径还在导航');
  assert.strictEqual(require('../data/copy.js').UI.plan.draftHint,
    '新建未保存的内容自动存为草稿；编辑已有功法退出时自动保存', '页尾草稿提示没按新语义更新');
  assert.ok(!/#[0-9a-fA-F]{6}\b|rgba?\(/.test(planWxss), '编辑页样式写了裸色值');
  assert.ok(/engine\.measureProgress\(/.test(pickJs) && /engine\.measureProgressText\(/.test(pickJs)
    && /bindtap="onStartTask"/.test(pickWxml) && /catchtap="onGoPlan"/.test(pickWxml)
    && !/bindtap="onCheckIn"/.test(pickWxml), '今日修行没按计量进度显示或打卡没统一进详情页');
  assert.ok(/copy\.UI\.pick\.planCheckin/.test(pickJs)
    && /copy\.UI\.pick\.reasonInProgressPrefix/.test(pickJs), '推荐按钮与进度理由没走真源');
  assert.ok(/engine\.measureProgress\(/.test(read('pages/focus/focus.js'))
    && /engine\.checkIn\(s, planId, now, chapterId, value, at, note\)/.test(read('pages/focus/focus.js'))
    && /editable:\s*true/.test(read('pages/focus/focus.js')), '专注详情页没接计量进度与输入记录');
  assert.ok(/l\.kind === 'checkin'/.test(logJs) && /l\.actualValue/.test(logJs), '专注记录没显示打卡实际值');
  assert.ok(/unit\.mode === 'checkin'/.test(read('pages/focus/focus.js'))
    && /copy\.focus\.checkinOnce/.test(read('pages/focus/focus.wxml'))
    && /bindtap="onCheckinOnce"|bindtap="onCheckinValue"/.test(read('pages/focus/focus.wxml')),
  '专注详情页没接住打卡章节：打卡功法要与番茄钟一样进详情');
  // 2026-12-28 用户拍板：场景签（学习/工作/阅读/写作）没有用，专注页整块撤掉；
  // 场景只作引擎内部字段沿用上一轮，专注记录对番茄钟行不再显示场景名。
  assert.ok(!/fc-scene|onPickScene|\{\{scenes\}\}/.test(read('pages/focus/focus.wxml'))
    && !/onPickScene/.test(read('pages/focus/focus.js'))
    && !/fc-scenes/.test(read('pages/focus/focus.wxss')),
  '场景签没撤干净');
  const planText = help.plan.sections.map(function (s) { return s.lines.join(' '); }).join(' ');
  assert.ok(/计量方式决定量什么/.test(planText) && /记录方式有三种/.test(planText),
    '说明页没讲清计量规则');
  assert.ok(/打卡事项按计量规则记录/.test(help.pick.sections[2].lines[1]), '说明页没讲清打卡记录方式');
});

check('每日时刻：编辑页可加删时刻与按次数均分，推荐与自创页按槽位显示', function () {
  const focusJs = read('utils/game/focus.js');
  const planJs = read('pages/plan/plan.js');
  const planWxml = read('pages/plan/plan.wxml');
  const planWxss = read('pages/plan/plan.wxss');
  const pickJs = read('pages/pick/pick.js');
  const skillsJs = read('pages/skills/skills.js');
  const help = require('../data/help.js').TOPICS;
  assert.ok(/timesMax/.test(focusJs) && /function evenTimes/.test(focusJs)
    && /function scheduleSlots/.test(focusJs), '引擎缺时刻点归一、均分或槽位对账');
  for (const fn of ['onAddTime', 'onRemoveTime', 'onEvenTimes']) {
    assert.ok(new RegExp(fn + ':').test(planJs), '编辑页缺 ' + fn);
  }
  assert.ok(/engine\.evenTimes\(/.test(planJs) && /schedTimes:\s*this\.draft\.schedTimes/.test(planJs)
    && /schedule:\s*scheduleOfDraft\(this\.draft\)/.test(planJs), '时刻点没进草稿或保存');
  assert.ok(/bindchange="onAddTime"/.test(planWxml) && /bindtap="onRemoveTime"/.test(planWxml)
    && /bindtap="onEvenTimes"/.test(planWxml) && /copy\.plan\.timesLabel/.test(planWxml),
  '编辑页时刻点控件没接线');
  assert.ok(!/#[0-9a-fA-F]{6}\b|rgba?\(/.test(planWxss), '时刻点样式写了裸色值');
  assert.ok(/engine\.scheduleSlots\(/.test(pickJs) && /rec\.slotTime/.test(pickJs)
    && /copy\.UI\.pick\.reasonDueTimePrefix/.test(pickJs), '今日修行没接时刻点槽位与到点理由');
  assert.ok(/engine\.scheduleSlots\(/.test(skillsJs), '自创功法列表没接时刻点进度');
  const planText = help.plan.sections.map(function (s) { return s.lines.join(' '); }).join(' ');
  const pickText = help.pick.sections.map(function (s) { return s.lines.join(' '); }).join(' ');
  assert.ok(/多个具体时刻/.test(planText) && /每记一次就认领一个时刻/.test(pickText)
    && /槽位推进/.test(pickText), '说明页没讲清多个时刻');
});

check('番茄钟按来源回任务推荐，一轮收尾回到任务推荐领下一件', function () {
  const js = read('pages/focus/focus.js');
  const wxml = read('pages/focus/focus.wxml');
  assert.ok(/from === 'pick'/.test(js), '番茄钟没认任务推荐来源');
  assert.ok(!/PICK_PLAN_ID|pickTaskOf|autostart/.test(js), '番茄钟还留着旧的内置 pick 分支');
  assert.ok(/engine\.pickToday/.test(js), '番茄钟副行没读今日已做');
  assert.ok(/finishPickRound:\s*function/.test(js), '任务推荐缺一轮收尾回跳');
  assert.ok(/finishPickRound\(\)/.test(js.slice(js.indexOf('finishPickRound: function'))),
    '一轮收尾没被调用');
  assert.ok(/&from=pick/.test(js), '分享没带任务推荐来源');
  assert.ok(/this\.fromPick \? 'pick' : 'focus'/.test(js), '任务推荐的说明入口没指向 pick 主题');
  assert.ok(/this\.fromPick \? copy\.UI\.pick\.backLink/.test(js), '任务推荐里「编辑功法」没换成返回任务推荐');
  assert.ok(/\{\{skipText\}\}/.test(wxml) && /\{\{editLinkText\}\}/.test(wxml),
    '番茄钟模板没接任务推荐的可变按钮与返回链接');
});

check('补记本轮：待开始页入口、确认后落完成日志，记录页标出补记', function () {
  const js = read('pages/focus/focus.js');
  const wxml = read('pages/focus/focus.wxml');
  const wxss = read('pages/focus/focus.wxss');
  const logJs = read('pages/focus-log/focus-log.js');
  const engineSrc = read('utils/game/focus.js');
  const help = read('data/help.js');
  assert.ok(/function makeupFocusLog/.test(engineSrc) && /makeup: true/.test(engineSrc)
    && /makeup: !!raw\.makeup/.test(engineSrc) && /makeupFocusLog: makeupFocusLog/.test(engineSrc),
    '引擎缺补记日志或 makeup 标记没进归一化');
  assert.ok(/onMakeup: function/.test(js) && /doMakeup: function/.test(js)
    && /engine\.makeupFocusLog\(/.test(js) && /engine\.appendFocusLog\(s, log\)/.test(js)
    && /wx\.showModal\(\{[\s\S]{0,240}copy\.UI\.focus\.makeupTitle/.test(js),
    '番茄钟待开始页没接补记入口或没弹确认');
  assert.ok(/onMakeup/.test(wxml) && /\{\{copy\.focus\.makeup\}\}/.test(wxml)
    && /mode === 'ready'/.test(wxml.split('onMakeup')[0].slice(-600)),
    '补记入口只该出现在待开始状态');
  assert.ok(/\.fc-makeup\s*\{/.test(wxss), '补记入口缺样式');
  assert.ok(/l\.makeup \? copy\.UI\.focusLog\.makeupDone/.test(logJs), '专注记录没标出补记轮次');
  assert.ok(/已经做过，补记本轮/.test(help) && /已完成 · 补记/.test(help), '说明页没写清补记入口与记录标记');
});

check('功法执行方式：按单元推荐与页面接线', function () {
  const planJs = read('pages/plan/plan.js');
  const planWxml = read('pages/plan/plan.wxml');
  const pickJs = read('pages/pick/pick.js');
  const pickWxml = read('pages/pick/pick.wxml');
  const skillsJs = read('pages/skills/skills.js');
  const focusJs = read('pages/focus/focus.js');
  const logJs = read('pages/focus-log/focus-log.js');
  const help = read('data/help.js');
  assert.ok(/onExecutionMode/.test(planWxml) && /execModes/.test(planWxml)
    && /wx:if="\{\{!isIndependent\}\}"/.test(planWxml)
    && /wx:if="\{\{isIndependent\}\}"/.test(planWxml)
    && /onChapterAddTime/.test(planWxml) && /onChapterEvenTimes/.test(planWxml),
    '功法执行方式没有切换按钮，或章节频率控件没按独立执行收起');
  assert.ok(/executionMode: this\.draft\.executionMode/.test(planJs)
    && /schedule:\s*independent && c\.sched/.test(planJs)
    && /mode:\s*independent\s*\n?\s*\? \(engine\.PLAN_MODES\.indexOf\(c\.mode\)/.test(planJs),
    '功法执行方式、章节频率或章节模式没写进存档');
  assert.ok(/engine\.scheduleUnits/.test(pickJs) && /engine\.scheduleUnits/.test(skillsJs),
    '今日修行与自创页没按调度单元展开');
  // 模式归章节：独立执行时每章可切换打卡或番茄，页面与推荐都按单元模式分流。
  assert.ok(/onChapterMode:/.test(planJs) && /mode:\s*own \? \(engine\.PLAN_MODES/.test(planJs)
    && /ch\.modes/.test(planWxml) && /bindtap="onChapterMode"/.test(planWxml),
    '独立执行的章节缺模式切换或没写进草稿');
  // 打卡与番茄钟统一进专注详情页：清单页只按单元模式区分按钮文案，不再一键标记。
  assert.ok(/const isCheckin = u\.mode === 'checkin'/.test(pickJs)
    && !/engine\.checkIn\(/.test(pickJs)
    && /unit\.mode === 'checkin'/.test(read('pages/focus/focus.js')),
    '今日修行与专注详情页没按单元模式分流打卡与番茄');
  assert.ok(/chapterModeOf\(c, plan\)/.test(read('utils/game/focus.js')),
    '引擎调度单元没按章节取模式');
  assert.ok(/模式归每个事项/.test(help) && /每章各自选打卡或番茄/.test(help),
    '说明页没讲清模式归章节');
  assert.ok(!/engine\.checkIn\(/.test(pickJs)
    && /engine\.checkIn\(s, planId, now, chapterId, value, at, note\)/.test(read('pages/focus/focus.js')),
  '打卡没统一在详情页把章节号、实际值、时间与备注带进引擎');
  assert.ok(/&chapterId=/.test(pickJs) && /query\.chapterId/.test(focusJs),
    '章节级番茄钟没把章节号传到专注页');
  assert.ok(/data-chapter-id/.test(pickWxml) && /data-chapter-id/.test(read('pages/skills/skills.wxml')),
    '清单与自创页签行没带章节号');
  assert.ok(/engine\.executionModeOf\(plan\) === 'independent'/.test(logJs),
    '专注记录没按功法执行方式认独立章节');
  assert.ok(/创建功法时先选定整门功法的执行方式/.test(help)
    && /顺序执行的功法以整门功法为推荐单位/.test(help),
    '说明页没讲清执行方式与推荐粒度');
});

check('执行方式切换：功法层频率搬运、清空与一致性校验落到页面与说明', function () {
  const planJs = read('pages/plan/plan.js');
  const copySrc = read('data/copy.js');
  const help = read('data/help.js');
  const engineSrc = read('utils/game/focus.js');
  assert.ok(/engine\.EXECUTION_MODES/.test(planJs)
    && /this\.draft\.executionMode = execMode/.test(planJs),
    '编辑页没把执行方式切换落到功法层');
  assert.ok(/if \(execMode === 'independent'\)/.test(planJs)
    && /scheduleToDraft\(scheduleOfDraft\(this\.draft\)\)/.test(planJs)
    && /this\.draft\.chapters\[i\]\.sched = null;/.test(planJs),
    '切换执行方式时没有搬运或清空各章频率');
  assert.ok(/execLabel: '执行方式'/.test(copySrc)
    && /execIndependent: '独立执行'/.test(copySrc)
    && /execSequential: '顺序执行'/.test(copySrc),
    '执行方式文案没走真源');
  assert.ok(/顺序执行改为独立执行时/.test(help) && /独立执行改回顺序执行时/.test(help)
    && /删除顺序执行的章节后/.test(help),
    '说明页没写清切换与删章的迁移规则');
  assert.ok(/EXECUTION_MODES = \['independent', 'sequential'\]/.test(engineSrc)
    && /executionModeOf\(plan\) === 'independent'/.test(engineSrc)
    && /同一门功法的章节执行方式必须一致/.test(engineSrc)
    && /c\.execMode && c\.execMode !== execMode/.test(engineSrc),
    '引擎没按功法执行方式生成调度单元或漏了一致性校验');
});

check('修行推荐：停用与严格约束落到引擎、编辑页、推荐页与说明', function () {
  const engineSrc = read('utils/game/focus.js');
  const planJs = read('pages/plan/plan.js');
  const planWxml = read('pages/plan/plan.wxml');
  const planWxss = read('pages/plan/plan.wxss');
  const pickWxml = read('pages/pick/pick.wxml');
  const copySrc = read('data/copy.js');
  assert.ok(/function strictScheduleOpen/.test(engineSrc)
    && /if \(!strictScheduleOpen\(schedule, now, slots\)\) continue;/.test(engineSrc)
    && !/strictScheduleOpen\(wholeSchedule, ts, beforeSlots\)/.test(engineSrc),
  '严格约束应只在推荐侧过滤，记录入口不得再拦');
  assert.ok(/PRACTICE_TIER_BASE = \{ continue: 3000, start: 2000, explore: 1000 \}/.test(engineSrc)
    && /let tier = 'explore'/.test(engineSrc) && /if \(hasToday\) tier = 'continue'/.test(engineSrc)
    && /else if \(onDay\) tier = 'start'/.test(engineSrc),
  '引擎没有按继续、开启、探索三档划分推荐');
  assert.ok(/if \(!p \|\| p\.paused\) continue;/.test(engineSrc) && /if \(u\.paused\) continue;/.test(engineSrc),
    '停用的功法或章节没从推荐里排除');
  assert.ok(/schedule\.strict/.test(engineSrc)
    && !/还没到设定的时刻/.test(engineSrc)
    && !/今天的时刻已经记满了/.test(engineSrc)
    && !/今天的次数已经记满了/.test(engineSrc), '严格约束不该在记录入口拦住提前或超额');
  for (const fn of ['onTogglePaused', 'onChapterPaused', 'onSchedStrict', 'onChapterSchedStrict']) {
    assert.ok(new RegExp(fn + ':').test(planJs), '编辑页缺 ' + fn);
  }
  assert.ok(/strict: !!d\.schedStrict/.test(planJs) && /paused: !!this\.draft\.paused/.test(planJs)
    && /paused: independent \? !!c\.paused : false/.test(planJs),
  '编辑页保存没带停用或严格约束');
  assert.ok(/bindtap="onTogglePaused"/.test(planWxml) && /bindtap="onSchedStrict"/.test(planWxml)
    && /bindtap="onChapterPaused"/.test(planWxml) && /bindtap="onChapterSchedStrict"/.test(planWxml),
  '编辑页停用或严格约束控件没接线');
  assert.ok(/copy\.plan\.planStatusOff/.test(planWxml) && /copy\.plan\.strictOn/.test(planWxml)
    && /copy\.plan\.chapterPause/.test(planWxml), '编辑页状态与严格约束文案没走真源');
  assert.ok(/planStatusOff: '已停用'/.test(copySrc) && /strictOn: '严格按时刻'/.test(copySrc)
    && /strictLabel: '推荐约束'/.test(copySrc),
  '停用与严格约束文案没进真源');
  assert.ok(/copy\.pick\.pausedTag/.test(pickWxml), '今日修行清单没标出已停用');
  assert.ok(/copy\.UI\.pick\.pausedTag/.test(read('pages/skills/skills.js')), '自创功法列表没标出已停用');
  assert.ok(!/#[0-9a-fA-F]{6}\b|rgba?\(/.test(planWxss), '编辑页样式写了裸色值');
  const pickText = require('../data/help.js').TOPICS.pick.sections
    .map(function (s) { return s.lines.join(' '); }).join(' ');
  const planText = require('../data/help.js').TOPICS.plan.sections
    .map(function (s) { return s.lines.join(' '); }).join(' ');
  assert.ok(/还没到计划日期或今天不是约定日的事项不会被藏起来/.test(pickText)
    && /日期只影响排序先后，不是硬性门槛/.test(pickText),
  '说明页没讲清日期只影响排序、可以提前体验');
  assert.ok(/不统计逾期、不记欠账/.test(pickText), '说明页没讲清不制造逾期压力');
  assert.ok(/严格按时刻/.test(pickText) && /已停用后不再进入今日修行/.test(planText)
    && /只管推荐，时间范围之外仍能手动记一笔/.test(pickText),
  '说明页没讲清停用与严格约束只影响推荐');
});

check('新建功法：基础项默认可见，执行方式与时刻等细项收进高级设置', function () {
  const js = read('pages/plan/plan.js');
  const wxml = read('pages/plan/plan.wxml');
  const wxss = read('pages/plan/plan.wxss');
  const copySrc = read('data/copy.js');
  const planText = require('../data/help.js').TOPICS.plan.sections
    .map(function (s) { return s.lines.join(' '); }).join(' ');
  assert.ok(/onToggleAdvanced:/.test(js)
    && /showAdvanced:\s*false/.test(js)
    && /showAdvanced:\s*hasAdvancedFields\(this\.draft\)/.test(js)
    && /function hasAdvancedFields/.test(js),
  '新建页缺高级设置开关，或编辑已有高级项时没自动展开');
  assert.ok(/function defaultDraft\(\)[\s\S]{0,400}?executionMode: 'independent'/.test(js)
    && /executionMode: 'independent',\s*\n\s*isIndependent: true,/.test(js)
    && /if \(d\.executionMode === 'sequential' \|\| d\.paused\) return true;/.test(js)
    && /if \(s\.times\.length \|\| s\.strict \|\| s\.startMin !== 0 \|\| s\.endMin !== 1440\) return true;/.test(js),
  '新建默认该是独立执行，章节频率属基础项，只有高级项才自动展开');
  assert.ok(/bindtap="onToggleAdvanced"/.test(wxml)
    && /<block wx:if="\{\{showAdvanced\}\}">/.test(wxml)
    && /\.pl-adv\s*\{/.test(wxss), '高级设置折叠入口或样式没接上');
  const gate = '<block wx:if="{{showAdvanced}}">';
  const basic = wxml.slice(0, wxml.indexOf(gate));
  const advanced = wxml.slice(wxml.indexOf(gate), wxml.indexOf('<view class="pl-section-head">'));
  for (const fn of ['onNameInput', 'onMode', 'onMeasureType', 'onMeasureTargetInput',
    'onScheduleKind']) {
    assert.ok(basic.indexOf('"' + fn + '"') >= 0, '基础区缺 ' + fn);
  }
  for (const fn of ['onChapterMode', 'onChapterTitleInput', 'onTomatoInc', 'onFocusDec']) {
    assert.ok(wxml.indexOf('"' + fn + '"') >= 0 && advanced.indexOf('"' + fn + '"') < 0,
      fn + ' 不该收进高级设置');
  }
  for (const fn of ['onExecutionMode', 'onTogglePaused', 'onMeasureUnit',
    'onMeasureRecordMode', 'onAddTime', 'onRemoveTime', 'onEvenTimes', 'onSchedStrict',
    'onSchedStart', 'onSchedEnd']) {
    assert.ok(basic.indexOf('"' + fn + '"') < 0, fn + ' 不该出现在新建默认界面');
    assert.ok(advanced.indexOf('"' + fn + '"') >= 0, fn + ' 没收进高级设置');
  }
  assert.ok(basic.indexOf('"onBreakDec"') < 0 && basic.indexOf('"onBreakInc"') < 0
    && /wx:if="\{\{showAdvanced\}\}" class="pl-chapter__bottom"[\s\S]{0,300}?bindtap="onBreakDec"/.test(wxml)
    && /<block wx:if="\{\{!ch\.isCheckin\}\}">[\s\S]{0,1000}?bindtap="onFocusDec"/.test(wxml),
  '番茄时长该在章节基础区，轮间休息该收进章节高级设置，不该留在功法层');
  assert.ok((wxml.match(/wx:if="\{\{isIndependent && showAdvanced\}\}"/g) || []).length === 2
    && /wx:if="\{\{isIndependent && showAdvanced\}\}" class="pl-op[\s\S]{0,160}bindtap="onChapterPaused"/.test(wxml)
    && /wx:if="\{\{isIndependent && showAdvanced\}\}" class="pl-csched"[\s\S]{0,600}?bindchange="onChapterAddTime"/.test(wxml)
    && /wx:if="\{\{isIndependent\}\}" class="pl-csched"[\s\S]{0,600}?bindtap="onChapterSchedKind"/.test(wxml),
  '独立执行章节的频率类型该在基础区，时刻与停用等细项才跟高级设置一起收起');
  assert.ok(/advancedTitle: '高级设置'/.test(copySrc)
    && /copy\.plan\.advancedTitle/.test(wxml), '高级设置文案没进真源');
  assert.ok(/新建时只显示最常用的几项/.test(planText) && /默认独立执行/.test(planText)
    && /每章的模式、标题、频率类型与重复日/.test(planText)
    && /高级设置/.test(planText) && /自动展开/.test(planText),
  '说明页没讲清默认独立执行、章节频率基础项与高级设置');
  assert.ok(!/#[0-9a-fA-F]{6}\b|rgba?\(/.test(wxss), '编辑页样式写了裸色值');
});

check('打卡补记指定时间与取消：入口、归账与文案真源齐备', function () {
  const focusJs = read('pages/focus/focus.js');
  const focusWxml = read('pages/focus/focus.wxml');
  const focusWxss = read('pages/focus/focus.wxss');
  const logJs = read('pages/focus-log/focus-log.js');
  const logWxml = read('pages/focus-log/focus-log.wxml');
  const copySrc = read('data/copy.js');
  const engineSrc = read('utils/game/focus.js');
  const pickText = require('../data/help.js').TOPICS.pick.sections
    .map(function (s) { return s.lines.join(' '); }).join(' ');
  assert.ok(/function cancelCheckIn/.test(engineSrc)
    && /cancelCheckIn: M\.cancelCheckIn/.test(read('utils/game/index.js'))
    && /checkIn\(state, planId, now, chapterId, actualValue, at, note\)/.test(engineSrc)
    && /note: sliceText\(note, FOCUS_LIMITS\.noteMax\)/.test(engineSrc),
  '引擎没支持指定时间补记、备注与打卡取消');
  assert.ok(/bindtap="onOpenMakeupCheckin"/.test(focusWxml)
    && /mode="date" end="\{\{makeupMaxDate\}\}"/.test(focusWxml)
    && /mode="time"/.test(focusWxml)
    && /onConfirmMakeupCheckin/.test(focusJs)
    && /engine\.checkIn\(s, planId, now, chapterId, value, at, note\)/.test(focusJs)
    && /\.fc-cmake\s*\{/.test(focusWxss),
  '打卡详情页没接指定时间补记');
  assert.ok(/bindinput="onCheckinNoteInput"/.test(focusWxml)
    && /onCheckinNoteInput:\s*function/.test(focusJs)
    && /bindtap="onCancelRecentCheckin"/.test(focusWxml)
    && /onCancelRecentCheckin:\s*function/.test(focusJs)
    && /engine\.cancelCheckIn\(s, recent\.id\)/.test(focusJs)
    && /recentCheckin/.test(focusJs) && /\.fc-checkin__recent/.test(focusWxss),
  '打卡详情页没接本次备注与最近一笔取消');
  assert.ok(/bindtap="onCancelCheckin"/.test(logWxml)
    && /item\.isCheckin && item\.done/.test(logWxml)
    && /engine\.cancelCheckIn\(s, id\)/.test(logJs)
    && /wx\.showModal\(/.test(logJs)
    && /\.fl-item__cancel/.test(read('pages/focus-log/focus-log.wxss')),
  '专注记录页没接打卡取消入口');
  assert.ok(/makeupCheckin: '补记其它时间'/.test(copySrc)
    && /cancelCheckin: '取消这条打卡'/.test(copySrc)
    && /checkinNoteLabel: '本次备注'/.test(copySrc)
    && /recentCheckinCancel: '取消这一笔'/.test(copySrc)
    && /补记其它时间/.test(pickText) && /取消这一笔/.test(pickText),
  '补记、备注与取消文案没进真源与说明页');
});

// ---------- 云端标题字体（案 A · 霞鹜文楷，见 docs/reviews/070） ----------
// --font-display 是标题与数字字体的单一真源：页面 wxss 不再写裸字体字面量，
// 加载器只认 asset-host 的地址、全局加载一次、失败静默回落。

const WXSS_SCAN_DIRS = ['styles', 'pages', 'components'];

function collectWxss() {
  const files = ['app.wxss'];
  WXSS_SCAN_DIRS.forEach(function (d) {
    const base = path.join(ROOT, d);
    const walk = function (dir) {
      fs.readdirSync(dir).forEach(function (name) {
        const full = path.join(dir, name);
        if (fs.statSync(full).isDirectory()) { walk(full); return; }
        if (name.endsWith('.wxss')) files.push(path.relative(ROOT, full));
      });
    };
    walk(base);
  });
  return files;
}

check('标题字体声明单一真源', function () {
  const tokens = read('styles/tokens.wxss');
  const display = /--font-display:\s*'([^']+)'/g;
  const first = display.exec(tokens);
  assert.ok(first, 'tokens.wxss 里没有 --font-display');
  assert.strictEqual(first[1], 'WenKai Screen',
    '--font-display 第一支必须是与 utils/font.js 的 FAMILY 同名的 WenKai Screen');
  // 裸字体字面量只许留在 --font-display 的回落链里，页面一律走令牌。
  // 特意用回无衬线的正文恢复（含系统黑体）不受字体工程管，同样放行；
  // serif 系字面量（宋体 / Georgia / 裸 serif）是标题字体散落的旧写法，一律报红。
  collectWxss().forEach(function (f) {
    const src = read(f);
    src.split('\n').forEach(function (line, i) {
      if (!/font-family\s*:/.test(line)) return;
      const v = line.trim();
      if (/font-family\s*:\s*var\(--font-display\)/.test(v)) return;
      if (/font-family\s*:\s*inherit/.test(v)) return;
      if (/sans-serif/.test(v)) return;
      assert.ok(false, f + ':' + (i + 1) + ' 的 font-family 没走 --font-display：' + v);
    });
  });
});

check('云字体加载器守卫', function () {
  const src = read('utils/font.js');
  assert.ok(/global:\s*true/.test(src), 'loadFontFace 没开 global，页面级字体进不了后续页面');
  assert.ok(/assetHost\.font\(/.test(src), '字体地址没走 asset-host 真源');
  assert.ok(/fail:\s*function\s*\(\)\s*\{\s*resolve\(false\)/.test(src),
    '加载失败必须静默回落，不许把断网玩成报错');
  const appSrc = read('app.js');
  assert.ok(/font\.load\(\)/.test(appSrc), 'app.js 冷启动没有接入云端字体');
});

check('云字体地址真源', function () {
  const assetHost = require('../utils/asset-host.js');
  assert.strictEqual(assetHost.font('wenkai-screen'),
    'https://aiteacherpro.cn/canwu/font/wenkai-screen.woff2?v=1',
    'font() 地址与版本号口径漂了');
});

// ---------- 阶段三动效守卫（生动档低预算，见 docs/reviews/070 §十一之后） ----------
// 铁律的落点：入场与弹层只动 transform、时长走令牌、数字滚动的预算有上限。
// 参悟页舞台特效（scene/practice 的盘面演出）不在入场铁律范围，这里不扫它们。

check('入场编排只动 transform 且时长走令牌', function () {
  const immortal = read('styles/immortal.wxss');
  const riseIn = /@keyframes riseIn \{[\s\S]*?\n\}/.exec(immortal);
  assert.ok(riseIn, 'immortal.wxss 里没有 riseIn 关键帧');
  assert.ok(!/opacity|width|height|color/.test(riseIn[0]), 'riseIn 里动了 transform 以外的属性');
  const tab = read('custom-tab-bar/index.wxss');
  const tbPop = /@keyframes tbPop \{[\s\S]*?\n\}/.exec(tab);
  assert.ok(tbPop, 'custom-tab-bar 里没有 tbPop 关键帧');
  assert.ok(!/opacity|width|height|color/.test(tbPop[0]), 'tbPop 里动了 transform 以外的属性');
  // .enter 与弹层的时长必须走令牌（tab 栏脱离页面令牌树，有本文件先例白名单）。
  const enterDecl = /\.enter \{[\s\S]*?animation: riseIn ([^;]+);/.exec(immortal);
  assert.ok(enterDecl && /var\(--dur-/.test(enterDecl[1]), '.enter 的时长没走 --dur-* 令牌');
  const modalDecl = /\.pg--imm \.modal \{[\s\S]*?animation: riseIn ([^;]+);/.exec(immortal);
  assert.ok(modalDecl && /var\(--dur-/.test(modalDecl[1]), '弹层入场的时长没走 --dur-* 令牌');
  // 换装页必须挂着编排：页面重写时不许把入场悄悄丢掉。
  ['pages/board/board.wxml', 'pages/log/log.wxml', 'pages/battle/battle.wxml',
    'pages/secret/secret.wxml', 'pages/titles/titles.wxml', 'pages/library/library.wxml']
    .forEach(function (f) {
      assert.ok(/class="[^"]*\benter\b/.test(read(f)), f + ' 没挂入场编排');
    });
});

check('数字滚动组件预算守卫', function () {
  const cu = read('components/count-up/count-up.js');
  assert.ok(/Math\.min\(24/.test(cu), '滚动步数上限超过 24 步，低端机预算会顶穿');
  assert.ok(/clearInterval/.test(cu), '滚动结束必须清定时器，不许挂常驻轮询');
  assert.ok(/detached/.test(cu), '组件卸载必须清定时器');
  // 全项目 count-up 实例 ≤3：同屏滚动的 setData 压力按页收口。
  let instances = 0;
  const wxmlFiles = [];
  ['pages'].forEach(function (d) {
    const base = path.join(ROOT, d);
    const walk = function (dir) {
      fs.readdirSync(dir).forEach(function (name) {
        const full = path.join(dir, name);
        if (fs.statSync(full).isDirectory()) { walk(full); return; }
        if (name.endsWith('.wxml')) wxmlFiles.push(path.relative(ROOT, full));
      });
    };
    walk(base);
  });
  wxmlFiles.forEach(function (f) {
    instances += (read(f).match(/<count-up/g) || []).length;
  });
  assert.ok(instances > 0 && instances <= 3,
    'count-up 实例数 ' + instances + ' 超出预算（应为 1–3）');
  const profileJson = JSON.parse(read('pages/profile/profile.json'));
  const boardJson = JSON.parse(read('pages/board/board.json'));
  assert.ok(profileJson.usingComponents['count-up'], '主页没注册 count-up');
  assert.ok(boardJson.usingComponents['count-up'], '仙榜没注册 count-up');
});

// ---------- 素材层守卫（工笔描金图标 + 宣纸纹理，见 docs/reviews/070 §十三） ----------

check('图标描金管线与宣纸纹理守卫', function () {
  // 图标一律由脚本生成：描金两色编码（墨芯 + 外沿一线金）与圆徽描金合成必须存在，
  // 距离场的边缘带宽度是描金粗细的唯一旋钮。
  const gen = read('scripts/gen-icons.js');
  assert.ok(/function encodeTwoTone/.test(gen), '图标生成器没有描金两色编码');
  assert.ok(/function encodeRingGlyph/.test(gen), '圆徽的描金环合成没有挂上');
  assert.ok(/const RIM = 0\.012/.test(gen), '描金边缘带宽度 RIM 漂移或缺失');
  assert.ok(/d8bd78/i.test(gen), '描金必须取 --c-gold-bright 的同值（#d8bd78，明暗通用）');
  // 宣纸纤维层是 .pg--imm 的最上层背景，摘掉它页面就退化成纯色渐层。
  const paper = read('styles/paper.wxss');
  assert.ok(/--paper-tex:\s*url\("data:image\/png;base64/.test(paper),
    'paper.wxss 的 --paper-tex 纹理缺失');
  const immortal = read('styles/immortal.wxss');
  assert.ok(/background-image:\s*\n?\s*var\(--paper-tex\)/.test(immortal),
    '.pg--imm 的背景第一层不再是宣纸纤维');
});

// README 里抄了本文件的项数，抄错不红就等于文档可以随便漂移。
// 这条算上自己：跑完它之后 passed 才递增到文档里写的那个数。
// 正则必须锁在同一行：README 的目录树里前后还有别的测试文件也写着「（N 项）」，
// 跨行匹配会先吃到 game.test.js 那一行，报出来的差数是别人的项数（曾经踩过）——读起来像本文件丢了 76 条。
check('README 里的布局断言项数与本文件实际条数一致', function () {
  const doc = read('README.md');
  const match = /layout\.test\.js[^\n]*?（(\d+) 项）/.exec(doc);
  assert.ok(match, 'README 里找不到 layout.test.js 的项数');
  const stated = Number(match[1]);
  assert.strictEqual(stated, passed + 1,
    'README 写 ' + stated + ' 项，本文件实际 ' + (passed + 1) + ' 项');
});

console.log('\n布局断言全部通过：' + passed + ' 项');

check('主页日常悬浮入口与背包自创页签：浮标直达今日修行，自创收进背包不再有独立页', function () {
  const cfg = require('../app.json');
  const nav = require('../data/navigation.js');
  const profileWxml = read('pages/profile/profile.wxml');
  const profileWxss = read('pages/profile/profile.wxss');
  const profileJs = read('pages/profile/profile.js');
  const skillsWxml = read('pages/skills/skills.wxml');
  const skillsWxss = read('pages/skills/skills.wxss');
  const skillsJs = read('pages/skills/skills.js');
  assert.ok(cfg.pages.indexOf('pages/own/own') < 0, '自创功法独立页还挂在 app.json 里');
  assert.strictEqual(nav.PAGE_TITLES.indexOf('自创功法'), -1, '导航标题表还留着「自创功法」');
  assert.ok(nav.HELP_TOPICS.own === undefined, '自创页的说明主题还挂着');
  const floatWxs = read('pages/profile/float-drag.wxs');
  assert.ok(/<wxs module="floatDrag" src="\.\/float-drag\.wxs"><\/wxs>/.test(profileWxml)
    && /<view id="home-own" class="home-own"[\s\S]{0,180}floatReady[\s\S]{0,160}data-x="\{\{floatX\}\}"[\s\S]{0,220}data-min-y="\{\{floatMinY\}\}"[\s\S]{0,140}bind:touchstart="\{\{floatDrag\.onStart\}\}"[\s\S]{0,160}catch:touchmove="\{\{floatDrag\.onMove\}\}"[\s\S]{0,160}bind:touchend="\{\{floatDrag\.onEnd\}\}"[\s\S]{0,160}bind:touchcancel="\{\{floatDrag\.onCancel\}\}"/.test(profileWxml)
    && !/movable-area|movable-view/.test(profileWxml)
    && /\{\{copy\.own\.floatLabel\}\}/.test(profileWxml)
    && /src="\/assets\/bag\/icon-focus\.png"/.test(profileWxml),
  '主页日常悬浮入口或 WXS 视图层跟手拖拽没接上');
  assert.ok(/ownerInstance\.selectComponent\('#home-own'\)/.test(floatWxs)
    && /\.setStyle\(\{ transform: 'translate3d\('/.test(floatWxs)
    && /Math\.abs\(dx\) < 6 && Math\.abs\(dy\) < 6/.test(floatWxs)
    && /ownerInstance\.callMethod\('openToday'\)/.test(floatWxs)
    && /ownerInstance\.callMethod\('onOwnDrop'/.test(floatWxs),
  '浮标 WXS 手势没做视图层跟手、轻点分流或丢手存位');
  assert.ok(/openToday:\s*function[\s\S]{0,120}\/pages\/pick\/pick/.test(profileJs),
    '主页悬浮入口没跳往今日修行页');
  assert.ok(/\.pg--profile \.home-own\s*\{[\s\S]*?position:\s*absolute;[\s\S]*?z-index:\s*5;[\s\S]*?width:\s*104rpx;[\s\S]*?height:\s*104rpx;[\s\S]*?transform:\s*translate3d\(625rpx, 1164rpx, 0\);[\s\S]*?border-radius:\s*50%;/.test(profileWxss)
    && !/home-own-area/.test(profileWxss),
  '日常悬浮入口没用对称圆浮标或残留全屏可拖容器');
  // 自创收进背包双页签：横幅新建卡、清单（复用书卡卡面）与章节目录都落在背包页。
  assert.ok(/id="bag-own"/.test(skillsWxml) && /\{\{copy\.own\.title\}\}/.test(skillsWxml)
    && /bindtap="onNewPlan"/.test(skillsWxml), '背包自创页签横幅或新建入口丢了');
  assert.ok(/data-tab="own"/.test(skillsWxml) && /tab === 'own'/.test(skillsWxml)
    && /onSwitchTab:\s*function/.test(skillsJs), '背包双页签没接切换');
  assert.ok(/\.bag-own\s*\{[\s\S]*?border-radius:\s*22rpx/.test(skillsWxss)
    && /\.bag-quick\s*\{[\s\S]*?margin-top:\s*28rpx/.test(skillsWxss)
    && /\.bag-sheet-mask\s*\{/.test(skillsWxss)
    && !/#[0-9a-fA-F]{3,8}/.test(skillsWxss), '自创页签卡片材质或页内目录样式没落地，或写了裸色值');
  assert.ok(/onPickChapter:\s*function/.test(skillsJs) && /chapterSheet/.test(skillsJs)
    && /onSheetEdit:\s*function/.test(skillsJs) && /onOpenQuick:\s*function/.test(skillsJs),
  '自创页签没接章节目录或快捷功能');
  assert.ok(/const FLOAT_KEY = 'canwu\.home\.float'/.test(profileJs)
    && /const FLOAT_SIZE_RPX = 104/.test(profileJs)
    && /function floatGeom\(\)/.test(profileJs)
    && /minX: minX,[\s\S]{0,80}maxX: maxX,[\s\S]{0,80}minY: minY,[\s\S]{0,80}maxY: maxY/.test(profileJs)
    && /function floatPos\(\)/.test(profileJs)
    && /initFloat:\s*function/.test(profileJs)
    && /floatMinX: g\.minX,[\s\S]{0,120}floatMaxY: g\.maxY,[\s\S]{0,60}floatReady: true/.test(profileJs)
    && /wx\.getStorageSync\(FLOAT_KEY\)/.test(profileJs)
    && /unit: 'px'/.test(profileJs)
    && /wx\.setStorageSync\(FLOAT_KEY/.test(profileJs),
  '主页浮标没接位移初值、本地位置读写或视口边界');
  assert.ok(/onOwnDrop:\s*function/.test(profileJs)
    && /this\.setData\(\{ floatX: x, floatY: y \}\)/.test(profileJs)
    && /clamp\(d\.x, g\.minX, g\.maxX\)/.test(profileJs)
    && /clamp\(d\.y, g\.minY, g\.maxY\)/.test(profileJs)
    && !/onOwnMove|onOwnTouchMove/.test(profileJs),
  '主页浮标松手同步位置、边界夹取或逐帧 setData 残留没落地');
});
