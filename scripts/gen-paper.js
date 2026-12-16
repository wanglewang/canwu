'use strict';

// 生成宣纸纹理并内联成 styles/paper.wxss（WXSS 的 background-image 不能引用包内图片，只能内联）。
// 纹理为 128×128 无缝平铺：云状明暗 + 短纤维 + 细颗粒，只写 alpha，颜色按昼夜各一支；
// 页面底色仍由 tokens.wxss 的令牌给出，纹理只是压在最上面的一层薄纤维。
// 用法：node scripts/gen-paper.js

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const SIZE = 128;
const ROOT = path.join(__dirname, '..');

function rng(seed) {
  let s = seed | 0;
  return function () {
    s = (s + 0x6D2B79F5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function lattice(n, rand) {
  const a = new Float32Array(n * n);
  for (let i = 0; i < a.length; i += 1) a[i] = rand();
  return a;
}

function sample(grid, n, x, y) {
  const fx = x * n;
  const fy = y * n;
  const x0 = Math.floor(fx) % n;
  const y0 = Math.floor(fy) % n;
  const x1 = (x0 + 1) % n;
  const y1 = (y0 + 1) % n;
  const tx = fx - Math.floor(fx);
  const ty = fy - Math.floor(fy);
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);
  const a = grid[y0 * n + x0] * (1 - sx) + grid[y0 * n + x1] * sx;
  const b = grid[y1 * n + x0] * (1 - sx) + grid[y1 * n + x1] * sx;
  return a * (1 - sy) + b * sy;
}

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

function encodePng(alpha, rgb) {
  const stride = SIZE * 4 + 1;
  const raw = Buffer.alloc(stride * SIZE);
  for (let y = 0; y < SIZE; y += 1) {
    raw[y * stride] = 0;
    for (let x = 0; x < SIZE; x += 1) {
      const dst = y * stride + 1 + x * 4;
      raw[dst] = rgb[0];
      raw[dst + 1] = rgb[1];
      raw[dst + 2] = rgb[2];
      raw[dst + 3] = alpha[y * SIZE + x];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(SIZE, 0);
  ihdr.writeUInt32BE(SIZE, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function buildAlpha(seed) {
  const rand = rng(seed);
  const g1 = lattice(7, rand);
  const g2 = lattice(17, rand);
  const g3 = lattice(31, rand);
  const cloud = new Float32Array(SIZE * SIZE);
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      const u = x / SIZE;
      const v = y / SIZE;
      cloud[y * SIZE + x] =
        sample(g1, 7, u, v) * 0.52 + sample(g2, 17, u, v) * 0.30 + sample(g3, 31, u, v) * 0.18;
    }
  }

  // 短纤维：在 alpha 场上叠细线，超出边界的部分按平铺回绕，保证无缝。
  const fiber = new Float32Array(SIZE * SIZE);
  for (let k = 0; k < 46; k += 1) {
    let x = rand() * SIZE;
    let y = rand() * SIZE;
    let ang = rand() * Math.PI * 2;
    const bend = (rand() - 0.5) * 0.045;
    const len = 9 + rand() * 22;
    const strength = 0.55 + rand() * 0.45;
    for (let t = 0; t < len; t += 1) {
      const xi = Math.round(x);
      const yi = Math.round(y);
      for (let oy = -1; oy <= 1; oy += 1) {
        for (let ox = -1; ox <= 1; ox += 1) {
          const w = ox === 0 && oy === 0 ? 1 : 0.32;
          const px = ((xi + ox) % SIZE + SIZE) % SIZE;
          const py = ((yi + oy) % SIZE + SIZE) % SIZE;
          fiber[py * SIZE + px] += strength * w * (1 - t / len * 0.35);
        }
      }
      x += Math.cos(ang);
      y += Math.sin(ang);
      ang += bend;
    }
  }

  const out = new Uint8Array(SIZE * SIZE);
  for (let i = 0; i < out.length; i += 1) {
    const grain = rand();
    const v = (cloud[i] - 0.5) * 16 + (grain - 0.5) * 5 + fiber[i] * 6.2;
    out[i] = Math.max(0, Math.min(30, Math.round(v + 10)));
  }
  return out;
}

const dayAlpha = buildAlpha(20261216);
const nightAlpha = buildAlpha(20261217).map(function (a) { return Math.round(a * 0.62); });
const dayPng = encodePng(dayAlpha, [96, 74, 44]);
const nightPng = encodePng(nightAlpha, [188, 214, 228]);

const css = [
  '/* 由 scripts/gen-paper.js 生成，勿手改；改纹理请改脚本后重跑。',
  '   宣纸纤维底：128×128 无缝平铺，只写 alpha；昼为墨褐纤维、夜为淡青玉纤维。',
  '   页面底色与顶部受光仍由 tokens / immortal 的令牌给出，这里只是最上面那层纸。 */',
  'page {',
  '    --paper-tex: url("data:image/png;base64,' + dayPng.toString('base64') + '");',
  '}',
  '',
  '.pg--t-night {',
  '    --paper-tex: url("data:image/png;base64,' + nightPng.toString('base64') + '");',
  '}',
  '',
].join('\n');

fs.writeFileSync(path.join(ROOT, 'styles', 'paper.wxss'), css, 'utf8');
console.log('paper.wxss written: day ' + dayPng.length + 'B, night ' + nightPng.length + 'B');
