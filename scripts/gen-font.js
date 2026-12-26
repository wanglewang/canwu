'use strict';

/* global TextDecoder */
// 本脚本是本地构建工具（非小程序运行时代码），用 WHATWG 的 TextDecoder 解 GB2312 字表；
// 项目 eslint 全局表只列小程序运行时对象，这里单独声明一次。

// 霞鹜文楷屏显版 · 云端子集生成器。
//
// 源字体：LXGWWenKaiGBScreen.ttf（github.com/lxgw/LxgwWenKai-Screen，SIL OFL 开源可商用），
// 手动下载后放 .workbuddy/tmp/font/（大文件不进 git）。产物 dist/font/wenkai-screen.woff2
// 上传云主机 /opt/apps/canwu/font/ 后，由 utils/font.js 经 wx.loadFontFace 全局加载。
//
// 字符集三层叠加，防止两类「落到系统字」的漏字：
//   1. ASCII 可见字符 + 常用全角标点与符号（间隔号 · 是功法名分隔符，必收）；
//   2. GB2312 全部汉字（6768 字）：玩家道号、榜单上别人的名字都是任意汉字，
//      只收项目文案会让生僻昵称回落系统字，所以整表收进来；
//   3. 项目玩家可见文件里出现的全部非 ASCII 字符（含注释），兜住 GB2312 之外的生僻字。
//
// 用法：node scripts/gen-font.js [可选：源 TTF 路径]

const fs = require('fs');
const path = require('path');
const subsetFont = require('subset-font');

const ROOT = path.join(__dirname, '..');
const DEFAULT_SRC = path.join(ROOT, '.workbuddy', 'tmp', 'font', 'LXGWWenKaiGBScreen.ttf');
const OUT_DIR = path.join(ROOT, 'dist', 'font');
const OUT_FILE = path.join(OUT_DIR, 'wenkai-screen.woff2');

// GB2312 双字节汉字区：高位 0xB0–0xF7、低位 0xA1–0xFE。
const GB2312_HI = [0xB0, 0xF7];
const GB2312_LO = [0xA1, 0xFE];

function asciiRun() {
  let out = '';
  for (let i = 0x20; i <= 0x7E; i += 1) out += String.fromCharCode(i);
  return out;
}

// 全角标点与符号：间隔号、省略号、破折号、弯引号、书名号等常驻文案符号。
// 弯引号一律用码位转义：源文件经 Windows 编辑链容易把 U+2018/2019 写成直引号截断字符串。
const PUNCT = '\uFF0C\u3002\uFF01\uFF1F\uFF1B\uFF1A\u3001\u00B7\u300C\u300D\u300E\u300F\uFF08\uFF09\u300A\u300B\u3008\u3009\u3010\u3011\u3014\u3015\u2026\u2014\uFF5E\uFFE5\uFF05\uFF0B\uFF0D\u00D7\u00F7\uFF1D\u201C\u201D\u2018\u2019';

function gb2312Run() {
  const decoder = new TextDecoder('gb2312');
  let out = '';
  for (let hi = GB2312_HI[0]; hi <= GB2312_HI[1]; hi += 1) {
    for (let lo = GB2312_LO[0]; lo <= GB2312_LO[1]; lo += 1) {
      const ch = decoder.decode(Buffer.from([hi, lo]));
      // 未映射的码位解出替换符，跳过；单字节结果也不可能是汉字区产物，同样跳过。
      if (ch.length === 1 && ch !== '\uFFFD') out += ch;
    }
  }
  return out;
}

// 玩家可见字符兜底：扫描渲染相关源文件里的全部非 ASCII 字符。
const SCAN_DIRS = ['data', 'minigames', 'utils', 'pages', 'components'];

function collectProjectChars() {
  const seen = new Set();
  const walk = function (dir) {
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      const stat = fs.statSync(full);
      if (stat.isDirectory()) { walk(full); continue; }
      if (!/\.(js|wxml|json)$/.test(name)) continue;
      const text = fs.readFileSync(full, 'utf8');
      for (const ch of text) {
        if (ch.charCodeAt(0) > 0x7F) seen.add(ch);
      }
    }
  };
  SCAN_DIRS.forEach(function (d) { walk(path.join(ROOT, d)); });
  return Array.from(seen).join('');
}

async function main() {
  const src = process.argv[2] || DEFAULT_SRC;
  if (!fs.existsSync(src)) {
    console.error('找不到源字体：' + src);
    console.error('先从 https://github.com/lxgw/LxgwWenKai-Screen/releases 下载 LXGWWenKaiGBScreen.ttf，');
    console.error('放到 .workbuddy/tmp/font/ 或把路径作为参数传入。');
    process.exit(1);
  }
  const charset = asciiRun() + PUNCT + gb2312Run() + collectProjectChars();
  const unique = Array.from(new Set(charset.split(''))).join('');
  console.log('字符集大小：' + unique.length);

  const result = await subsetFont(fs.readFileSync(src), unique, { targetFormat: 'woff2' });
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(OUT_FILE, result);
  console.log('产物：' + OUT_FILE + '（' + Math.round(result.length / 1024) + ' KB）');
}

main().catch(function (e) { console.error(e); process.exit(1); });
