'use strict';

// 零依赖生成界面图标：
//   1. 底部 tab 图标：81x81 RGBA，无外圈，纯线稿（assets/tab/*.png）；
//   2. 圆徽线性图标：96x96 RGBA，细环 + 内线稿（assets/ui/*.png）。
// 两套都从 theme.json 读取当日 / 夜里的墨色，输出日间一份、夜间一份（-night）。
// 用法：node scripts/gen-icons.js

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

// ---------- 距离场：单位坐标 [0,1] 里的一组形状，返回到最近笔画的距离 ----------

function distSeg(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy || 1e-9;
  let t = ((px - x1) * dx + (py - y1) * dy) / len2;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const qx = x1 + t * dx;
  const qy = y1 + t * dy;
  return Math.hypot(px - qx, py - qy);
}

function distShape(px, py, s) {
  if (s.t === 'seg') {
    return distSeg(px, py, s.a[0], s.a[1], s.b[0], s.b[1]) - s.w / 2;
  }
  if (s.t === 'poly') {
    let best = Infinity;
    const pts = s.pts;
    const n = s.closed ? pts.length : pts.length - 1;
    for (let i = 0; i < n; i += 1) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      const d = distSeg(px, py, a[0], a[1], b[0], b[1]);
      if (d < best) best = d;
    }
    return best - s.w / 2;
  }
  if (s.t === 'circle') {
    return Math.abs(Math.hypot(px - s.c[0], py - s.c[1]) - s.r) - s.w / 2;
  }
  if (s.t === 'arc') {
    const dx = px - s.c[0];
    const dy = py - s.c[1];
    const d = Math.hypot(dx, dy);
    let deg = Math.atan2(dy, dx) * 180 / Math.PI;
    if (deg < 0) deg += 360;
    if (deg >= s.a0 && deg <= s.a1) return Math.abs(d - s.r) - s.w / 2;
    const p0 = [s.c[0] + s.r * Math.cos(s.a0 * Math.PI / 180), s.c[1] + s.r * Math.sin(s.a0 * Math.PI / 180)];
    const p1 = [s.c[0] + s.r * Math.cos(s.a1 * Math.PI / 180), s.c[1] + s.r * Math.sin(s.a1 * Math.PI / 180)];
    const e = Math.min(Math.hypot(px - p0[0], py - p0[1]), Math.hypot(px - p1[0], py - p1[1]));
    return e - s.w / 2;
  }
  return Infinity;
}

function insideFill(px, py, s) {
  const pts = s.pts;
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i, i += 1) {
    const xi = pts[i][0], yi = pts[i][1];
    const xj = pts[j][0], yj = pts[j][1];
    if (((yi > py) !== (yj > py)) && (px < (xj - xi) * (py - yi) / (yj - yi) + xi)) inside = !inside;
  }
  return inside;
}

function coverage(size, shapes) {
  const SS = 4;
  const alpha = new Uint8Array(size * size);
  // 描金勾线：inner 是「笔画内部」的覆盖率（距笔画边界深于 rimW），
  // alpha 是整笔覆盖率。两者相减留下的边缘带就是那一线金。
  const inner = new Uint8Array(size * size);
  const RIM = 0.012;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let hit = 0;
      let hitIn = 0;
      for (let sy = 0; sy < SS; sy += 1) {
        for (let sx = 0; sx < SS; sx += 1) {
          const px = (x + (sx + 0.5) / SS) / size;
          const py = (y + (sy + 0.5) / SS) / size;
          let inside = false;
          let deep = false;
          for (let i = 0; i < shapes.length; i += 1) {
            const s = shapes[i];
            if (s.t === 'fill') {
              if (insideFill(px, py, s)) { inside = true; deep = true; break; }
              continue;
            }
            const d = distShape(px, py, s);
            if (d <= 0) { inside = true; if (d < -RIM) deep = true; break; }
          }
          if (inside) hit += 1;
          if (deep) hitIn += 1;
        }
      }
      alpha[y * size + x] = Math.round(hit / (SS * SS) * 255);
      inner[y * size + x] = Math.round(hitIn / (SS * SS) * 255);
    }
  }
  return { alpha: alpha, inner: inner };
}

// ---------- 形状助手 ----------

function seg(x1, y1, x2, y2, w) { return { t: 'seg', a: [x1, y1], b: [x2, y2], w: w || 0.05 }; }
function poly(pts, closed, w) { return { t: 'poly', pts: pts, closed: !!closed, w: w || 0.05 }; }
function circle(c, r, w) { return { t: 'circle', c: c, r: r, w: w || 0.05 }; }
function arc(c, r, a0, a1, w) { return { t: 'arc', c: c, r: r, a0: a0, a1: a1, w: w || 0.05 }; }
function rect(x0, y0, x1, y1, w) {
  return poly([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], true, w);
}
function wave(y, x0, x1, amp, n, w) {
  const pts = [];
  for (let i = 0; i <= n; i += 1) {
    const t = i / n;
    pts.push([x0 + (x1 - x0) * t, y + Math.sin(t * Math.PI * 2) * amp]);
  }
  return poly(pts, false, w);
}

const RING = circle([0.5, 0.5], 0.452, 0.03);
const W = 0.052;

// 一套线性符号：以笔画为主，不填色，线宽一致，统一落在圆徽内。
const GLYPHS = {
  // 机缘：四角星芒
  chance: [
    poly([[0.50, 0.24], [0.57, 0.43], [0.76, 0.50], [0.57, 0.57], [0.50, 0.76], [0.43, 0.57], [0.24, 0.50], [0.43, 0.43]], true, W * 0.9),
  ],
  // 气：三道水波纹
  qi: [
    wave(0.35, 0.28, 0.72, 0.032, 8, W),
    wave(0.50, 0.28, 0.72, 0.032, 8, W),
    wave(0.65, 0.33, 0.67, 0.028, 6, W),
  ],
  // 灵石：菱形晶石 + 腰带 + 切面
  stone: [
    poly([[0.50, 0.23], [0.72, 0.42], [0.62, 0.73], [0.38, 0.73], [0.28, 0.42]], true, W),
    seg(0.28, 0.42, 0.72, 0.42, W * 0.85),
    seg(0.50, 0.23, 0.41, 0.42, W * 0.85),
    seg(0.50, 0.23, 0.59, 0.42, W * 0.85),
  ],
  // 打坐：头与肩弧
  practice: [
    circle([0.50, 0.35], 0.09, W),
    arc([0.50, 0.78], 0.24, 200, 340, W),
    seg(0.34, 0.70, 0.66, 0.70, W * 0.8),
  ],
  // 份例：碗与热气
  daily: [
    seg(0.30, 0.44, 0.70, 0.44, W),
    arc([0.50, 0.44], 0.18, 10, 170, W),
    seg(0.42, 0.68, 0.58, 0.68, W * 0.9),
    poly([[0.43, 0.34], [0.45, 0.30], [0.43, 0.25]], false, W * 0.75),
    poly([[0.57, 0.34], [0.59, 0.30], [0.57, 0.25]], false, W * 0.75),
  ],
  // 剑：交叉双剑
  battle: [
    seg(0.32, 0.70, 0.68, 0.26, W * 0.95),
    seg(0.32, 0.70, 0.273, 0.756, W),
    seg(0.32 - 0.075, 0.70 - 0.062, 0.32 + 0.075, 0.70 + 0.062, W * 0.9),
    seg(0.68, 0.70, 0.32, 0.26, W * 0.95),
    seg(0.68, 0.70, 0.727, 0.756, W),
    seg(0.68 - 0.075, 0.70 + 0.062, 0.68 + 0.075, 0.70 - 0.062, W * 0.9),
  ],
  // 秘境：两座山峰
  secret: [
    poly([[0.25, 0.68], [0.40, 0.38], [0.50, 0.52], [0.62, 0.30], [0.75, 0.68]], false, W),
    seg(0.24, 0.68, 0.76, 0.68, W * 0.85),
  ],
  // 榜单：三根高低柱
  board: [
    rect(0.29, 0.56, 0.39, 0.72, W * 0.9),
    rect(0.45, 0.38, 0.55, 0.72, W * 0.9),
    rect(0.61, 0.48, 0.71, 0.72, W * 0.9),
    seg(0.24, 0.72, 0.76, 0.72, W * 0.85),
  ],
  // 称号：方印 + 十字
  titles: [
    rect(0.33, 0.33, 0.67, 0.67, W),
    seg(0.33, 0.50, 0.67, 0.50, W * 0.85),
    seg(0.50, 0.33, 0.50, 0.67, W * 0.85),
  ],
  // 日志：纸页 + 三行
  log: [
    rect(0.34, 0.25, 0.66, 0.75, W),
    seg(0.41, 0.38, 0.59, 0.38, W * 0.75),
    seg(0.41, 0.50, 0.59, 0.50, W * 0.75),
    seg(0.41, 0.62, 0.54, 0.62, W * 0.75),
  ],
  // 藏经阁：经卷轴与卷内两行
  library: [
    rect(0.35, 0.31, 0.65, 0.69, W * 0.9),
    seg(0.28, 0.31, 0.72, 0.31, W),
    seg(0.28, 0.69, 0.72, 0.69, W),
    seg(0.42, 0.44, 0.58, 0.44, W * 0.7),
    seg(0.42, 0.53, 0.58, 0.53, W * 0.7),
  ],
  // 说明：摊开的书
  guide: [
    poly([[0.27, 0.34], [0.475, 0.30], [0.475, 0.68], [0.27, 0.72]], true, W * 0.9),
    poly([[0.525, 0.30], [0.73, 0.34], [0.73, 0.72], [0.525, 0.68]], true, W * 0.9),
    seg(0.50, 0.30, 0.50, 0.68, W * 0.8),
  ],
  // 主页：屋脊与门
  home: [
    poly([[0.27, 0.48], [0.50, 0.27], [0.73, 0.48]], false, W),
    poly([[0.34, 0.45], [0.34, 0.71], [0.66, 0.71], [0.66, 0.45]], false, W * 0.95),
    poly([[0.44, 0.71], [0.44, 0.57], [0.56, 0.57], [0.56, 0.71]], false, W * 0.8),
  ],
  // 人物：头与肩弧
  profile: [
    circle([0.50, 0.36], 0.10, W),
    arc([0.50, 0.80], 0.25, 200, 340, W),
  ],
  // 功法：书页
  book: [
    poly([[0.27, 0.34], [0.475, 0.30], [0.475, 0.68], [0.27, 0.72]], true, W * 0.9),
    poly([[0.525, 0.30], [0.73, 0.34], [0.73, 0.72], [0.525, 0.68]], true, W * 0.9),
    seg(0.50, 0.30, 0.50, 0.68, W * 0.8),
  ],
  // 成就：双耳奖杯
  trophy: [
    poly([[0.38, 0.30], [0.62, 0.30], [0.60, 0.48], [0.54, 0.56], [0.46, 0.56], [0.40, 0.48]], true, W * 0.9),
    arc([0.37, 0.38], 0.08, 90, 270, W * 0.8),
    arc([0.63, 0.38], 0.08, -90, 90, W * 0.8),
    seg(0.50, 0.56, 0.50, 0.68, W),
    seg(0.39, 0.70, 0.61, 0.70, W),
  ],
  // 背包：束口行囊 + 搭扣
  bag: [
    poly([[0.38, 0.36], [0.62, 0.36], [0.68, 0.62], [0.62, 0.72], [0.38, 0.72], [0.32, 0.62]], true, W * 0.9),
    arc([0.50, 0.36], 0.13, 190, 350, W * 0.8),
    seg(0.42, 0.52, 0.58, 0.52, W * 0.8),
    seg(0.50, 0.48, 0.50, 0.58, W * 0.75),
  ],
  // 设置：中心小环 + 八向齿线
  gear: (function () {
    const out = [circle([0.50, 0.50], 0.10, W * 0.9)];
    for (let i = 0; i < 8; i += 1) {
      const a = Math.PI / 4 * i;
      out.push(seg(0.50 + Math.cos(a) * 0.20, 0.50 + Math.sin(a) * 0.20,
        0.50 + Math.cos(a) * 0.28, 0.50 + Math.sin(a) * 0.28, W * 0.95));
    }
    return out;
  })(),
  // 诸界：经纬球
  world: [
    circle([0.50, 0.50], 0.24, W * 0.9),
    seg(0.27, 0.50, 0.73, 0.50, W * 0.75),
    poly([[0.50, 0.26], [0.40, 0.36], [0.39, 0.50], [0.40, 0.64], [0.50, 0.74]], false, W * 0.7),
    poly([[0.50, 0.26], [0.60, 0.36], [0.61, 0.50], [0.60, 0.64], [0.50, 0.74]], false, W * 0.7),
  ],
  // 任务推荐：罗盘指针（圆环里一枚斜置的菱形针）
  pick: [
    circle([0.50, 0.50], 0.25, W * 0.9),
    poly([[0.50, 0.29], [0.585, 0.50], [0.50, 0.71], [0.415, 0.50]], true, W * 0.85),
    seg(0.50, 0.29, 0.50, 0.71, W * 0.55),
  ],
};

const UI_NAMES = ['qi', 'stone', 'chance', 'practice', 'daily', 'battle', 'secret', 'board', 'titles', 'log', 'guide', 'library', 'pick', 'home', 'book', 'profile', 'trophy', 'bag', 'gear', 'world'];
const TAB = { home: 'home', book: 'book', seal: 'profile' };

// ---------- PNG 编码 ----------

const CRC_TABLE = (function () {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
}());

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function encodePng(alpha, size, rgb) {
  const stride = size * 4 + 1;
  const raw = Buffer.alloc(stride * size);
  for (let y = 0; y < size; y += 1) {
    raw[y * stride] = 0;
    for (let x = 0; x < size; x += 1) {
      const dst = y * stride + 1 + x * 4;
      raw[dst] = rgb[0];
      raw[dst + 1] = rgb[1];
      raw[dst + 2] = rgb[2];
      raw[dst + 3] = alpha[y * size + x];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// 描金两色版：alpha 是整笔覆盖率，inner 是笔画内部。内部上墨，外沿那一线露出金
// ——工笔勾线的金边。金色取 --c-gold-bright（#d8bd78，tokens 注明「明暗通用」），
// 夜档底色深、这支亮金同样成立，所以昼夜同值。
function encodeTwoTone(cov, size, inkRgb, goldRgb) {
  const stride = size * 4 + 1;
  const raw = Buffer.alloc(stride * size);
  for (let y = 0; y < size; y += 1) {
    raw[y * stride] = 0;
    for (let x = 0; x < size; x += 1) {
      const i = y * size + x;
      const dst = y * stride + 1 + x * 4;
      const aInk = cov.inner[i];
      raw[dst] = aInk > 0 ? inkRgb[0] : goldRgb[0];
      raw[dst + 1] = aInk > 0 ? inkRgb[1] : goldRgb[1];
      raw[dst + 2] = aInk > 0 ? inkRgb[2] : goldRgb[2];
      raw[dst + 3] = cov.alpha[i];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// 圆徽描金：外环整笔金，内线稿走「金边 + 墨芯」。环与线稿同一 PNG 分像素合成。
function encodeRingGlyph(ring, glyph, size, inkRgb, goldRgb) {
  const stride = size * 4 + 1;
  const raw = Buffer.alloc(stride * size);
  for (let y = 0; y < size; y += 1) {
    raw[y * stride] = 0;
    for (let x = 0; x < size; x += 1) {
      const i = y * size + x;
      const dst = y * stride + 1 + x * 4;
      const aRing = ring.alpha[i];
      const aInk = glyph.inner[i];
      const aGlyph = glyph.alpha[i];
      const a = Math.max(aRing, aGlyph);
      let rgb = goldRgb;
      if (aRing === 0 && aInk > 0) rgb = inkRgb;
      raw[dst] = rgb[0];
      raw[dst + 1] = rgb[1];
      raw[dst + 2] = rgb[2];
      raw[dst + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function hexToRgb(hex) {
  const s = hex.replace('#', '');
  return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];
}

function main() {
  const root = path.join(__dirname, '..');
  const tabDir = path.join(root, 'assets', 'tab');
  const uiDir = path.join(root, 'assets', 'ui');
  fs.mkdirSync(tabDir, { recursive: true });
  fs.mkdirSync(uiDir, { recursive: true });

  // 色值不写死：真源在 theme.json（与 tokens.wxss 的 tab 令牌同值）。
  const theme = JSON.parse(fs.readFileSync(path.join(root, 'theme.json'), 'utf8'));
  const SETS = [
    { suffix: '', mode: 'light' },
    { suffix: '-night', mode: 'dark' },
  ];

  // tab 图标：81x81，无外圈；用与圆徽同一组线稿。描金勾线：墨芯 + 外沿一线金。
  const GOLD = hexToRgb('#d8bd78'); /* --c-gold-bright，明暗通用（tokens.wxss） */
  let count = 0;
  for (const key of Object.keys(TAB)) {
    const cov = coverage(81, GLYPHS[TAB[key]]);
    for (const set of SETS) {
      const normal = hexToRgb(theme[set.mode].tabColor);
      const active = hexToRgb(theme[set.mode].tabSelectedColor);
      fs.writeFileSync(path.join(tabDir, key + set.suffix + '.png'), encodeTwoTone(cov, 81, normal, GOLD));
      fs.writeFileSync(path.join(tabDir, key + set.suffix + '-on.png'), encodeTwoTone(cov, 81, active, GOLD));
      count += 1;
    }
  }

  // 圆徽图标：96x96，外环整笔描金 + 内线稿金边墨芯；每个符号昼 / 夜各一份。
  for (const name of UI_NAMES) {
    const covRing = coverage(96, [RING]);
    const covGlyph = coverage(96, GLYPHS[name]);
    for (const set of SETS) {
      const rgb = hexToRgb(theme[set.mode].tabColor);
      fs.writeFileSync(path.join(uiDir, name + set.suffix + '.png'), encodeRingGlyph(covRing, covGlyph, 96, rgb, GOLD));
      count += 1;
    }
  }
  console.log('generated ' + count + ' png assets (tab + ui)');
}

main();
