'use strict';

// 生成灵纹牌图（assets/crest.png）与它的样式（styles/crest.wxss）。
//
// 图是 26 格横排：1–8 是原来那套果器（从既有 PNG 里读回来做升采样，不重画），
// 9–26 是三套主题各六格 —— 甜点 / 海洋 / 灵兽。
//
// 三套主题按同一套「轮廓族骨架」画，族序固定：
//   0 圆润  1 方框  2 伞锥  3 竖长  4 成簇  5 带尖
// 换皮不换骨架：玩家学的是「第几族长什么样」，不是「这一格画的是什么东西」。
// 所以四套之间可以互换，识别成本只付一次。
//
// 硬约束两条，都要能逐格核算，所以用脚本画而不是找图：
//   ① 剪影可分 —— 去掉颜色、眯眼，一局之内的六格互不重叠（低视力 / 色觉缺陷也能玩）；
//   ② 明度够 —— 每格主色在暖白牌 #fbf3dd 上要跳出来。灰褐毛色、金属灰一律不上：
//      那不是「不好看」，是读不出。
//
// 精细度来自四件事，缺一件就会退回「几个圆叠平涂」：
//   ① 每块形体给渐变（radial 球感 / linear 柱感），光从左上来；
//   ② 每块形体给一条窄而柔的高光，而不是一层更亮的主色；
//   ③ 结构线（纹理、分层、羽枝、甲片）叠在形体之上，颜色取主色压暗 20–30%；
//   ④ 边缘有细描边（统一 1.7 单位），凹形也照样均匀。
//
// 2026-12 风格调整：色板从糖果色换成国风颜料色（朱砂 / 胭脂 / 藤黄 / 石青 /
// 石绿 / 赭石），描边从西式深褐换成带暖的焦墨。只换风格语汇，不动族序、
// 剪影骨架与序号——data/visual.js 的 CREST_HUE 按同一张色板同步改过，
// 迸溅色仍与图案同相。矿物色不取发灰的陈色，是因为脚本开头那条「明度够」
// 的硬约束：灰褐毛色在暖白牌上读不出。
//
// 旧版本有一处静默失效：细节层写 fill(..., 1) 想跳过描边，但那个参数是「缩放倍数」，
// 于是所有细节被画到超采样画布左上角 64×64 的角落里，downsample 之后一格都没留下。
// 这就是「脚本里写了褶皱 / 糖珠 / 格纹，盘面上却只有两个椭圆」的原因。
// 现在「跳过描边」走 opts.noEdge，坐标空间恒为 CELL。
//
// 用法：node scripts/gen-crest.js
// 产物：assets/crest.png（2496×96，26 格）、styles/crest.wxss（内联 + 26 个类）
//       .workbuddy/tmp/ 下两张验收图（剪影 / 摆上牌面），不入库

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.join(__dirname, '..');
const CELL = 96;           // 每格边长。72rpx 在 3x 屏上约 108 物理像素，96 已接近 1:1，不再发虚
const SS = 4;              // 超采样倍数
const EDGE = 1.5;          // 描边粗细（CELL 空间）：细而均匀，精致感来自精确，不做毛笔提按
const BASE_CELLS = 8;      // 前八格是既有果器图
const THEMES = ['sweet', 'sea', 'beast'];

// ---------- PNG 编码 ----------

const CRC_TABLE = (function () {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i += 1) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

// 逐行自适应选 filter（0–4 里挑绝对值和最小的那个）。
// 这张图从平涂换成渐变之后，行内像素差变小、跨行差变大，只用 filter 0 时
// deflate 基本压不动：140KB 里有一半是这么白扔的。走 Sub/Paeth 之后回到 90KB 量级。
function encodePng(w, h, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const stride = w * 4;
  const raw = Buffer.alloc((stride + 1) * h);
  const cand = [Buffer.alloc(stride), Buffer.alloc(stride), Buffer.alloc(stride), Buffer.alloc(stride), Buffer.alloc(stride)];
  for (let y = 0; y < h; y += 1) {
    const cur = y * stride;
    const prev = (y - 1) * stride;
    let best = 0;
    let bestSum = Infinity;
    for (let f = 0; f < 5; f += 1) {
      const out = cand[f];
      let sum = 0;
      for (let i = 0; i < stride; i += 1) {
        const x = rgba[cur + i];
        const a = i >= 4 ? rgba[cur + i - 4] : 0;
        const b = y > 0 ? rgba[prev + i] : 0;
        const c = (i >= 4 && y > 0) ? rgba[prev + i - 4] : 0;
        let v = x;
        if (f === 1) v = x - a;
        else if (f === 2) v = x - b;
        else if (f === 3) v = x - ((a + b) >> 1);
        else if (f === 4) {
          const pp = a + b - c;
          const pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c);
          v = x - (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
        }
        v &= 255;
        out[i] = v;
        sum += v < 128 ? v : 256 - v;
      }
      if (sum < bestSum) {
        bestSum = sum;
        best = f;
      }
    }
    const base = y * (stride + 1);
    raw[base] = best;
    cand[best].copy(raw, base + 1);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------- 画布 ----------

function makeCanvas(w, h) {
  return { w: w, h: h, data: Buffer.alloc(w * h * 4) };
}

// ---------- 颜色 ----------
// 一律 [r, g, b, a]，a 为 0–255。混色全程浮点，落盘时才取整。

function rgb(s) {
  return [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16), 255];
}

function mix(a, b, t) {
  const u = 1 - t;
  return [a[0] * u + b[0] * t, a[1] * u + b[1] * t, a[2] * u + b[2] * t, a[3] * u + b[3] * t];
}

// 亮 / 暗都尽量留在自己的色相上：往纯白混会褪成灰粉，往纯黑混会发脏，
// 这两条是「一眼廉价」的常见来源。
function lighter(c, t) {
  return [c[0] + (255 - c[0]) * t * 0.92, c[1] + (255 - c[1]) * t * 0.9, c[2] + (255 - c[2]) * t * 0.8, c[3]];
}

function darker(c, t) {
  const k = 1 - 0.72 * t;
  return [c[0] * k + 22 * t, c[1] * k + 12 * t, c[2] * k + 4 * t, c[3]];
}

function fade(c, a) {
  return [c[0], c[1], c[2], Math.round(a * 255)];
}

// ---------- 填充色：纯色 / 线性渐变 / 径向渐变 ----------

function lin(x0, y0, x1, y1, stops) {
  return { linear: true, x0: x0, y0: y0, x1: x1, y1: y1, stops: stops };
}

function rad(cx, cy, rx, ry, stops) {
  return { linear: false, cx: cx, cy: cy, rx: rx, ry: ry, stops: stops };
}

function at(spec, x, y) {
  if (Array.isArray(spec)) return spec;
  let t;
  if (spec.linear) {
    const dx = spec.x1 - spec.x0;
    const dy = spec.y1 - spec.y0;
    t = ((x - spec.x0) * dx + (y - spec.y0) * dy) / (dx * dx + dy * dy || 1);
  } else {
    const dx = (x - spec.cx) / (spec.rx || 1);
    const dy = (y - spec.cy) / (spec.ry || 1);
    t = Math.sqrt(dx * dx + dy * dy);
  }
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const s = spec.stops;
  let i = 0;
  while (i + 1 < s.length && s[i + 1][0] < t) i += 1;
  if (i + 1 >= s.length) return s[s.length - 1][1];
  const t0 = s[i][0];
  const t1 = s[i + 1][0];
  return mix(s[i][1], s[i + 1][1], t1 === t0 ? 0 : (t - t0) / (t1 - t0));
}

// ---------- 光栅化 ----------

// 扫描线与多边形求交，返回排好序的 x 交点。
function spans(p, sy, out) {
  out.length = 0;
  const n = p.length;
  for (let i = 0; i < n; i += 1) {
    const a = p[i];
    const b = p[(i + 1) % n];
    if ((a[1] <= sy && b[1] > sy) || (b[1] <= sy && a[1] > sy)) {
      out.push(a[0] + (sy - a[1]) / (b[1] - a[1]) * (b[0] - a[0]));
    }
  }
  out.sort(function (u, v) { return u - v; });
  return out;
}

function blend(cv, x, y, c) {
  const i = (y * cv.w + x) * 4;
  const a = c[3] / 255;
  if (a <= 0) return;
  if (a >= 0.999) {
    cv.data[i] = c[0];
    cv.data[i + 1] = c[1];
    cv.data[i + 2] = c[2];
    cv.data[i + 3] = 255;
    return;
  }
  const da = cv.data[i + 3] / 255;
  const A = a + da * (1 - a);
  const u = da * (1 - a) / A;
  const v = a / A;
  cv.data[i] = c[0] * v + cv.data[i] * u;
  cv.data[i + 1] = c[1] * v + cv.data[i + 1] * u;
  cv.data[i + 2] = c[2] * v + cv.data[i + 2] * u;
  cv.data[i + 3] = Math.round(A * 255);
}

const XS = [];
const XC = [];

// k 是「画布像素 : 造型坐标」的倍率（= 超采样倍数）。几何被 fill 放大到画布上，
// 但渐变控制点是按 CELL 空间的 0–96 写的 —— 采样时必须把像素坐标除回去。
// 漏了这一步的后果不是「渐变弱一点」：径向距离全被顶到 ≥1，整块形体只剩最暗那一档，
// 于是每个图案都是「平涂 + 压暗」，这正是那版看着灰扑扑、暗沉沉的原因。
function paint(cv, pts, spec, clip, zoom) {
  const inv = 1 / (zoom || 1);
  const p = pts;
  const n = p.length;
  if (n < 3) return;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const q of p) {
    if (q[1] < minY) minY = q[1];
    if (q[1] > maxY) maxY = q[1];
  }
  const y0 = Math.max(0, Math.floor(minY));
  const y1 = Math.min(cv.h - 1, Math.ceil(maxY));
  for (let y = y0; y <= y1; y += 1) {
    const sy = y + 0.5;
    const xs = spans(p, sy, XS);
    if (xs.length < 2) continue;
    let cx = null;
    if (clip) {
      cx = spans(clip, sy, XC);
      if (cx.length < 2) continue;
    }
    for (let s = 0; s + 1 < xs.length; s += 2) {
      let xa = xs[s];
      let xb = xs[s + 1];
      if (cx) {
        let lo = -Infinity;
        let hi = Infinity;
        for (let k = 0; k + 1 < cx.length; k += 2) {
          const a = Math.max(xa, cx[k]);
          const b = Math.min(xb, cx[k + 1]);
          if (a < b) {
            lo = Math.max(lo, a);
            hi = Math.min(hi, b);
          }
        }
        // 可能有多个区间，这里取最近的一处即可（clip 与形状都只用到单区间的情况）
        if (lo === -Infinity || lo >= hi) continue;
        xa = lo;
        xb = hi;
      }
      const ia = Math.max(0, Math.ceil(xa - 0.5));
      const ib = Math.min(cv.w - 1, Math.floor(xb - 0.5));
      for (let x = ia; x <= ib; x += 1) {
        blend(cv, x, y, Array.isArray(spec) ? spec : at(spec, (x + 0.5) * inv, sy * inv));
      }
    }
  }
}

// 描边走均匀细线：精致感来自线条的精确与规整，不做毛笔提按。
// 提按会让边缘出现粗细起伏，放大看像毛糙的手绘线，和「精细」是反着的；
// 早先沿弧长叠过两组正弦做提按，撤掉后线回归均匀，反而更见工艺。

// 沿顶点把多边形往外推 d：逐顶点求两条边的外法线角平分线。
// 旧版用「沿质心方向外推」，凹形（海星、珊瑚、孔雀尾）会明显变形；这里按边法线走。
// widthFn 是可选的逐顶点宽度倍率，当前统一不传——描边走均匀细线。
function offsetPoly(pts, d) {
  const n = pts.length;
  let area = 0;
  for (let i = 0; i < n; i += 1) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    area += a[0] * b[1] - b[0] * a[1];
  }
  const sgn = area > 0 ? 1 : -1;
  const out = [];
  for (let i = 0; i < n; i += 1) {
    const p0 = pts[(i - 1 + n) % n];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % n];
    let e1x = p1[0] - p0[0];
    let e1y = p1[1] - p0[1];
    let e2x = p2[0] - p1[0];
    let e2y = p2[1] - p1[1];
    let l1 = Math.sqrt(e1x * e1x + e1y * e1y);
    let l2 = Math.sqrt(e2x * e2x + e2y * e2y);
    // 零长边（相邻顶点重合）没有法线：旧写法让角平分线的余弦落到 0，被下限 0.35 一顶，
    // 这个点就被推出 4 像素多，在轮廓上留一根尖刺。零长边沿用另一条边的方向。
    if (l1 < 1e-6) { e1x = p2[0] - p1[0]; e1y = p2[1] - p1[1]; l1 = Math.sqrt(e1x * e1x + e1y * e1y); }
    if (l2 < 1e-6) { e2x = p1[0] - p0[0]; e2y = p1[1] - p0[1]; l2 = Math.sqrt(e2x * e2x + e2y * e2y); }
    const l1n = l1 || 1;
    const l2n = l2 || 1;
    e1x /= l1n; e1y /= l1n; e2x /= l2n; e2y /= l2n;
    const n1x = e1y * sgn;
    const n1y = -e1x * sgn;
    const n2x = e2y * sgn;
    const n2y = -e2x * sgn;
    let mx = n1x + n2x;
    let my = n1y + n2y;
    const di = d;
    const ml = Math.sqrt(mx * mx + my * my);
    if (ml < 1e-6) {
      out.push([p1[0] + n1x * di, p1[1] + n1y * di]);
      continue;
    }
    mx /= ml; my /= ml;
    const cosHalf = mx * n1x + my * n1y;
    let len = di / Math.max(0.35, cosHalf);
    if (len > di * 3) len = di * 3;
    out.push([p1[0] + mx * len, p1[1] + my * len]);
  }
  return out;
}

// 描边色：暖褐黑。纯黑会把整盘压死，原图那套果器用的也是这种低饱和深色。
// 墨线：国风勾边取带暖的焦墨，不用西式深褐。仍留一点暖调，
// 免得纯黑描边盖过图案自己的渐变，也免得在暖白牌上显得脏。
const OUTLINE = rgb('#3a302a');

// opts: { noEdge, edge, clip }；坐标空间恒为 CELL，内部乘 SS。
function fill(cv, pts, spec, opts) {
  const o = opts || {};
  if (!o.noEdge) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const q of pts) {
      if (q[0] < minX) minX = q[0];
      if (q[0] > maxX) maxX = q[0];
      if (q[1] < minY) minY = q[1];
      if (q[1] > maxY) maxY = q[1];
    }
    // 太小的细节（眼睛、糖粒）描一圈会糊成一团，直接不描；细触手这类窄而长的
    // 形体宽不过 8 却必须有描边，走 o.forceEdge 显式放行，不抬高统一门槛。
    if ((maxX - minX >= 8 && maxY - minY >= 8) || o.forceEdge) {
      paint(cv, scale(offsetPoly(pts, o.edge === undefined ? EDGE : o.edge), SS), o.edgeColor || OUTLINE,
        o.clip ? scale(o.clip, SS) : null, SS);
    }
  }
  paint(cv, scale(pts, SS), spec, o.clip ? scale(o.clip, SS) : null, SS);
}

function scale(pts, k) {
  const out = new Array(pts.length);
  for (let i = 0; i < pts.length; i += 1) out[i] = [pts[i][0] * k, pts[i][1] * k];
  return out;
}

// ---------- 几何 ----------

function ell(cx, cy, rx, ry, n) {
  const out = [];
  const m = n || 64;
  for (let i = 0; i < m; i += 1) {
    const a = i / m * Math.PI * 2;
    out.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]);
  }
  return out;
}

function circ(cx, cy, r, n) {
  return ell(cx, cy, r, r, n);
}

// 半椭圆弧：a0 → a1（弧度）。用来画伞盖、扇形、肚皮。
function arc(cx, cy, rx, ry, a0, a1, n) {
  const out = [];
  const m = n || 32;
  for (let i = 0; i <= m; i += 1) {
    const a = a0 + (a1 - a0) * i / m;
    out.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]);
  }
  return out;
}

function rrect(x, y, w, h, r) {
  const q = Math.min(r, w / 2, h / 2);
  const out = [];
  const corner = function (cx, cy, from) {
    for (let i = 0; i <= 8; i += 1) {
      const a = from + i / 8 * (Math.PI / 2);
      out.push([cx + Math.cos(a) * q, cy + Math.sin(a) * q]);
    }
  };
  corner(x + w - q, y + q, -Math.PI / 2);
  corner(x + w - q, y + h - q, 0);
  corner(x + q, y + h - q, Math.PI / 2);
  corner(x + q, y + q, Math.PI);
  return out;
}

function tri(ax, ay, bx, by, cx, cy) {
  return [[ax, ay], [bx, by], [cx, cy]];
}

// 二次贝塞尔采样成折线。
function quad(a, c, b, n) {
  const out = [];
  const m = n || 16;
  for (let i = 0; i <= m; i += 1) {
    const t = i / m;
    const u = 1 - t;
    out.push([
      u * u * a[0] + 2 * u * t * c[0] + t * t * b[0],
      u * u * a[1] + 2 * u * t * c[1] + t * t * b[1],
    ]);
  }
  return out;
}

// 极坐标上的一条带（螺旋臂、触手、孔雀羽）。返回闭合多边形。
// r0→r1 向外走，a0 起始角，twist 每单位半径转多少弧度，w0→w1 半宽。
function ribbon(cx, cy, r0, r1, a0, twist, w0, w1, n) {
  const m = n || 18;
  const outer = [];
  const inner = [];
  for (let i = 0; i <= m; i += 1) {
    const t = i / m;
    const r = r0 + (r1 - r0) * t;
    const a = a0 + twist * (r - r0);
    const w = w0 + (w1 - w0) * t;
    outer.push([cx + Math.cos(a) * (r + w), cy + Math.sin(a) * (r + w)]);
    inner.push([cx + Math.cos(a) * (r - w), cy + Math.sin(a) * (r - w)]);
  }
  inner.reverse();
  return outer.concat(inner);
}

// 折线加粗成闭合多边形（触手、藤枝）。
function stroke(pts, w0, w1) {
  const left = [];
  const right = [];
  const n = pts.length;
  for (let i = 0; i < n; i += 1) {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(n - 1, i + 1)];
    let dx = b[0] - a[0];
    let dy = b[1] - a[1];
    const L = Math.sqrt(dx * dx + dy * dy) || 1;
    dx /= L; dy /= L;
    const w = w0 + (w1 - w0) * (i / (n - 1));
    left.push([pts[i][0] - dy * w, pts[i][1] + dx * w]);
    right.push([pts[i][0] + dy * w, pts[i][1] - dx * w]);
  }
  right.reverse();
  return left.concat(right);
}

// 顶点圆滑：每个角用二次贝塞尔抹圆。星形、花瓣这类形状用它，
// 直接用折线会读成「几何图」，抹过之后才有肉感。
function smoothPoly(pts, t) {
  const n = pts.length;
  const k = t || 0.3;
  const out = [];
  for (let i = 0; i < n; i += 1) {
    const p0 = pts[(i - 1 + n) % n];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % n];
    const a = [p1[0] + (p0[0] - p1[0]) * k, p1[1] + (p0[1] - p1[1]) * k];
    const b = [p1[0] + (p2[0] - p1[0]) * k, p1[1] + (p2[1] - p1[1]) * k];
    const seg = quad(a, p1, b, 6);
    for (let j = 0; j < seg.length - 1; j += 1) out.push(seg[j]);
  }
  return out;
}

// 工笔杏眼：细长眼眶 + 上眼睑重墨 + 竖瞳 + 内眼角一点神光。
// 旧版是白圆眼球加黑圆点，那是最典型的卡通画法：眯眼看每个动物都像玩具。
// 工笔画眼睛不画完整的圆眼白，而是先勾一条上重下轻的杏核形眼廓，
// 瞳仁竖而小、上缘被眼睑压住，内眼角留一点高光——神态就从这里出来。
// 尺寸自适应：r<4 的小眼（鹤、鹿、龟、孔雀）细节会被降采样糊掉，
// 只保留眼廓、竖瞳与一点高光，不叠加眼睑褶，免得糊成一团黑。
function eye(cv, cx, cy, r, dark, opts) {
  const d = dark || darker(C.ink, 0.14);
  const o = opts || {};
  const big = r >= 4;
  // 眼廓是杏核形：横向略宽、上下收尖，外眼角微挑。眼底不铺整圈灰边——
  // 灰边一重就像戴了眼镜框，金蟾那格试过，两个白圈配小瞳立刻又变回卡通。
  const w = r * 1.1;
  const h = r * (big ? 0.78 : 0.86);
  const socket = curve([
    [cx - w, cy + h * 0.04],
    [cx - w * 0.5, cy - h * 0.82],
    [cx + w * 0.36, cy - h * 0.88],
    [cx + w, cy - h * 0.16],
    [cx + w * 0.44, cy + h * 0.7],
    [cx - w * 0.46, cy + h * 0.68],
  ]);
  fill(cv, socket, rad(cx - r * 0.2, cy - r * 0.28, r * 1.4, r * 1.4, [
    [0, [255, 253, 246, 255]], [0.68, [248, 244, 236, 255]], [1, [222, 215, 205, 255]],
  ]), Object.assign({ edge: big ? 1.15 : 0.9 }, o));
  // 上眼睑：近乎平直地压过眼廓上缘，尾部微挑。弧度一大就成「哭眼」，
  // 河豚那格试过，两条下垂弧看着像闭眼。所以控制点只比端点高一点点。
  const lid = quad([cx - w * 0.92, cy - h * 0.32], [cx, cy - h * 0.98], [cx + w * 0.96, cy - h * 0.42], 12);
  fill(cv, stroke(lid, big ? 1.3 : 0.9, big ? 0.8 : 0.5), d, { noEdge: true });
  // 竖瞳：略微放大，上缘仍被眼睑压住一点；瞳大才有神，太小就成惊恐的小黑点。
  fill(cv, ell(cx + r * 0.08, cy + h * 0.04, r * (big ? 0.5 : 0.52), r * (big ? 0.64 : 0.6)),
    d, { noEdge: true });
  // 内眼角神光：一点白，压在瞳孔左上，不在正中。
  fill(cv, circ(cx - r * 0.18, cy - r * 0.24, r * (big ? 0.22 : 0.26)),
    fade([255, 255, 255, 255], 0.96), { noEdge: true });
  // 大眼才加的一道下眼睑淡影，给眼廓一点厚度；小眼省掉，省得糊。
  if (big) {
    const low = quad([cx - w * 0.8, cy + h * 0.44], [cx, cy + h * 0.92], [cx + w * 0.8, cy + h * 0.4], 10);
    fill(cv, stroke(low, 0.6, 0.35), fade(darker(C.ink, 0.2), 0.26), { noEdge: true });
  }
}

// 过点的平滑闭合曲线（Catmull-Rom）。果器这类「圆润得看不出折角」的形体用它：
// 折线 + 顶点抹圆在多边形点数少的时候仍会留下棱，摆上牌面就是「多边形苹果」。
function curve(pts) {
  const n = pts.length;
  const out = [];
  const g = function (i) { return pts[(i + n) % n]; };
  for (let i = 0; i < n; i += 1) {
    const p0 = g(i - 1);
    const p1 = g(i);
    const p2 = g(i + 1);
    const p3 = g(i + 2);
    for (let j = 0; j < 8; j += 1) {
      const t = j / 8;
      const t2 = t * t;
      const t3 = t2 * t;
      out.push([
        0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
        0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
      ]);
    }
  }
  return out;
}

// 柔光斑：radial 渐变从实到透明，只 add 不描边。
function glow(cv, cx, cy, rx, ry, color, a, opts) {
  fill(cv, ell(cx, cy, rx, ry), rad(cx, cy, rx, ry, [[0, fade(color, a)], [0.55, fade(color, a * 0.55)], [1, fade(color, 0)]]),
    Object.assign({ noEdge: true }, opts || {}));
}

// 球感主形体：左上受光、右下压暗，并叠一枚偏心高光。
// 高光要小、要淡：一大片纯白会把球面压平成「贴纸」，这正是上一版看着廉价的原因。
function orb(cv, cx, cy, rx, ry, base, opts) {
  const o = opts || {};
  fill(cv, ell(cx, cy, rx, ry), rad(cx - rx * 0.4, cy - ry * 0.44, rx * 1.5, ry * 1.5, [
    [0, lighter(base, 0.22)], [0.42, base], [1, darker(base, 0.16)],
  ]), o);
  glow(cv, cx - rx * 0.38, cy - ry * 0.44, rx * 0.34, ry * 0.24, [255, 255, 255, 255],
    o.hi === undefined ? 0.42 : o.hi, o.clip ? { clip: o.clip } : {});
}

// ---------- 体积与材质 ----------
// 光源固定在左上：受光面提亮并偏暖，背光面压暗并偏冷，最外沿回一线反光。
// lighter / darker 只在明度上动、冷暖不分，形体才一直像充了气的色块；
// 暖受光、冷背光是让形体「转过去」的最省力的一步。
function warm(c, t) {
  const l = lighter(c, t);
  return [Math.min(255, l[0] + 12 * t), Math.min(255, l[1] + 5 * t), Math.max(0, l[2] - 14 * t), 255];
}

function cool(c, t) {
  const d = darker(c, t);
  return [Math.max(0, d[0] - 14 * t), Math.max(0, d[1] - 5 * t), Math.min(255, d[2] + 20 * t), 255];
}

// 形体渐变：亮心落在左上边缘附近，右下缘压到最冷，最外一圈略回亮当反光。
function lit(cx, cy, rx, ry, base, k) {
  const s = k === undefined ? 1 : k;
  return rad(cx - rx * 0.75, cy - ry * 0.75, rx * 2.3, ry * 2.3, [
    [0, warm(base, 0.3 * s)], [0.3, base], [0.8, cool(base, 0.3 * s)],
    [0.93, cool(base, 0.36 * s)], [1, cool(base, 0.15 * s)],
  ]);
}

// 硬边高光：糖衣、樱桃这类光硬的表面，高光有清楚的边，不是一团柔光。
function sheen(cv, pts, a, clip) {
  fill(cv, pts, fade([255, 252, 244, 255], a), { noEdge: true, clip: clip });
}

// 月牙带：同心的两段弧拼成，做光滑曲面上的带状高光。
function crescent(cx, cy, r1, r2, a0, a1, n) {
  return arc(cx, cy, r1, r1, a0, a1, n).concat(arc(cx, cy, r2, r2, a1, a0, n));
}

// 糖衣球：体积渐变 + 左上两枚硬高光 + 右下缘一线反光。糖豆、樱桃、糖珠共用。
// 硬高光一主一次、次高光错开约 120 度，是上光糖果的标志；柔斑做不到这一点。
// body 可由调用方传入（旋转过的豆形），不传就按轴对齐椭圆自己长。
function candy(cv, cx, cy, rx, ry, base, o, body) {
  const k = o || {};
  const b = body || ell(cx, cy, rx, ry);
  fill(cv, b, lit(cx, cy, rx, ry, base), { edge: k.edge });
  fill(cv, stroke(arc(cx, cy, rx * 0.86, ry * 0.86, Math.PI * 0.12, Math.PI * 0.6, 14), 0.9, 0.4),
    fade(lighter(base, 0.5), 0.6), { noEdge: true, clip: b });
  // 高光半径设下限：糖珠只有 1.5px 大，按比例算高光会小于一个像素、等于没画。
  const m = Math.max(Math.min(rx, ry) * 0.2, 0.6);
  sheen(cv, ell(cx - rx * 0.38, cy - ry * 0.44, m, m * 0.72), 0.92, b);
  sheen(cv, circ(cx + rx * 0.3, cy + ry * 0.52, m * 0.38), 0.55, b);
  return b;
}

// 旋转椭圆：叶片、奶油滴、倾斜的糖衣豆。
function rotEll(cx, cy, rx, ry, ang, n) {
  const out = [];
  const m = n || 32;
  const co = Math.cos(ang);
  const si = Math.sin(ang);
  for (let i = 0; i < m; i += 1) {
    const a = i / m * Math.PI * 2;
    const px = Math.cos(a) * rx;
    const py = Math.sin(a) * ry;
    out.push([cx + px * co - py * si, cy + px * si + py * co]);
  }
  return out;
}

// ---------- 色板 ----------
// 明度下限是硬约束：主色要能在 #fbf3dd 上跳出来。

// 国风颜料色板：朱砂 / 胭脂 / 藤黄 / 石青 / 石绿 / 赭石。
// 换色不换骨架——族序、剪影、序号色表都按原样，这里只换风格语汇。
// 明度仍守脚本开头那条硬约束：每格主色在暖白牌 #fbf3dd 上要跳得出来，
// 所以「赭石」「石绿」取偏亮的一档，不取古画里那种发灰的陈色；灰褐一律不上。
const C = {
  cream: rgb('#fbf0d6'),
  cream2: rgb('#f0d9ad'),
  pink: rgb('#e08aa8'),
  pink2: rgb('#c8668a'),
  cherry: rgb('#cc3f3a'),
  cocoa: rgb('#a65f3c'),
  cocoa2: rgb('#85492f'),
  mint: rgb('#63b48c'),
  lemon: rgb('#e6b843'),
  orange: rgb('#e08d45'),
  grape: rgb('#9b83c4'),
  cone: rgb('#cf8f4d'),
  cone2: rgb('#ad6f3a'),
  sky: rgb('#6bb0cf'),
  sky2: rgb('#3e86ad'),
  foam: rgb('#e6f2f8'),
  coral: rgb('#dc7566'),
  coral2: rgb('#bf5348'),
  kelp: rgb('#55a37d'),
  kelp2: rgb('#418563'),
  deep: rgb('#2f6a8c'),
  white: rgb('#e8eef2'),
  grey: rgb('#c9ced6'),
  fawn: rgb('#dfb279'),
  fawn2: rgb('#c48d58'),
  rust: rgb('#cf7939'),
  ink: rgb('#4a5563'),
  tofu: rgb('#fdf4e2'),
};

// ---------- 前八格：灵果 / 灵梨 / 灵珠 / 灵桃 / 灵橘 / 茶盏 / 灵葫 / 灵芝 ----------
// 这八格是「三秀撷英诀」（消消乐）的全部图案 —— 它按序号取前 N 张，
// 所以只改后三套主题，那门功法上是看不到任何变化的。旧版是外部插画稿，
// 升采样到本尺寸会发虚，这里按同一套画法重画，风格与后十八格对齐。

function baseApple(cv) {
  const red = rgb('#d8453c');
  const body = curve([
    [48, 32], [42, 27], [33, 27], [24, 34],
    [17, 44], [14, 56], [16, 70],
    [22, 82], [34, 89], [48, 90],
    [62, 89], [74, 82], [80, 70],
    [82, 56], [79, 44], [72, 34],
    [63, 27], [54, 27],
  ]);
  fill(cv, body, rad(36, 44, 40, 40, [[0, lighter(red, 0.34)], [0.38, red], [1, darker(red, 0.38)]]));
  // 顶部果洼：柄根周围一小片凹陷。没有它苹果就是个纯色圆球，缩到牌面只剩一坨红。
  fill(cv, ell(48, 34, 9, 4), rad(48, 32, 11, 6, [[0, fade(darker(red, 0.5), 0.6)], [1, fade(darker(red, 0.5), 0)]]), { noEdge: true, clip: body });
  glow(cv, 32, 50, 9, 17, [255, 255, 255, 255], 0.55);
  glow(cv, 66, 74, 8, 10, [255, 255, 255, 255], 0.1);
  // 底部萼影：一道短弧，给圆身一个「坐得住」的底，不与顶部果洼抢主体。
  fill(cv, stroke(arc(48, 87, 11, 4, 0.2, Math.PI - 0.2, 16), 2, 1.4), fade(darker(red, 0.42), 0.3), { noEdge: true, clip: body });
  fill(cv, stroke([[48, 33], [49, 23], [53, 16]], 2.3, 1.6), rgb('#6f452e'), { edge: 1.2 });
  // 柄上一道受光 + 叶脉（一条主脉两条侧脉）。叶脉是「画完了」最直接的信号。
  fill(cv, stroke([[49, 30], [50, 23]], 1.2, 0.8), fade(rgb('#d8b98a'), 0.65), { noEdge: true });
  const leaf = smoothPoly([[52, 20], [63, 12], [76, 17], [64, 27]], 0.24);
  fill(cv, leaf, lin(52, 12, 76, 27, [[0, rgb('#6aa884')], [0.55, rgb('#54966f')], [1, rgb('#387456')]]));
  fill(cv, stroke([[55, 20], [74, 17]], 1.6, 1), fade(rgb('#2f5d46'), 0.5), { noEdge: true, clip: leaf });
  fill(cv, stroke([[61, 19.5], [63, 15]], 1.2, 0.8), fade(rgb('#2f5d46'), 0.45), { noEdge: true, clip: leaf });
  fill(cv, stroke([[68, 18.5], [71, 15.5]], 1.2, 0.8), fade(rgb('#2f5d46'), 0.45), { noEdge: true, clip: leaf });
}

function basePear(cv) {
  const yg = rgb('#bccf5e');
  const body = curve([
    [48, 14], [43, 18], [38, 27], [35, 38],
    [32, 48], [26, 57], [22, 68],
    [22, 78], [30, 86], [40, 89],
    [48, 90], [56, 89], [66, 86],
    [74, 78], [74, 68], [70, 57],
    [64, 48], [61, 38], [58, 27],
    [53, 18],
  ]);
  fill(cv, body, rad(38, 56, 36, 40, [[0, lighter(yg, 0.26)], [0.42, yg], [1, darker(rgb('#8fae3f'), 0.24)]]));
  glow(cv, 36, 60, 8, 15, [255, 255, 255, 255], 0.34);
  glow(cv, 64, 76, 7, 8, [255, 255, 255, 255], 0.12);
  // 梨皮的细点排成疏密两档：均匀撒点像噪点，分档才像果皮的果点。
  const pears = [[30, 46, 1.05], [44, 42, 0.8], [57, 47, 1.15], [68, 56, 0.9],
    [34, 62, 1.3], [49, 57, 0.85], [63, 66, 1.15], [42, 72, 1.25], [55, 75, 0.95],
    [39, 53, 0.75], [60, 58, 0.7]];
  pears.forEach(function (d) {
    fill(cv, circ(d[0], d[1], d[2]), fade(darker(yg, 0.3), 0.35), { noEdge: true });
  });
  // 柄弯一下并加受光，柄根压一道果洼弧：直挺挺一根线是「简笔画」的观感。
  fill(cv, stroke([[48, 17], [46.5, 11], [50, 6]], 2.4, 1.5), rgb('#6f452e'), { edge: 1.2 });
  fill(cv, stroke([[48, 15], [47, 10]], 1, 0.7), fade(rgb('#d8b98a'), 0.55), { noEdge: true });
  // 柄上两道短横纹：木本的质感，压暗不提亮。
  fill(cv, stroke([[46.6, 13], [48.8, 12.6]], 0.6, 0.5), fade(rgb('#4a3120'), 0.5), { noEdge: true });
  fill(cv, stroke([[46.8, 9], [49, 8.4]], 0.6, 0.5), fade(rgb('#4a3120'), 0.45), { noEdge: true });
  fill(cv, stroke(arc(48, 17, 7, 3, Math.PI * 0.12, Math.PI * 0.88, 14), 1.8, 1.2),
    fade(darker(yg, 0.34), 0.4), { noEdge: true, clip: body });
}

function baseGrape(cv) {
  const gp = rgb('#8e6bb5');
  fill(cv, stroke([[48, 8], [48, 26], [45, 31]], 2.4, 1.6), rgb('#6f4c33'), { edge: 1.2 });
  const leaf = smoothPoly([[48, 20], [62, 12], [76, 18], [62, 27]], 0.24);
  fill(cv, leaf, lin(48, 12, 76, 27, [[0, rgb('#6aa884')], [1, rgb('#418563')]]));
  const balls = [
    [37, 35, 8], [59, 35, 8],
    [30, 47, 8.6], [48, 46, 8.8], [66, 47, 8.6],
    [37, 59, 8.4], [59, 59, 8.4],
    [48, 70, 8], [40, 79, 6.6], [56, 79, 6.6],
  ];
  balls.forEach(function (b) {
    orb(cv, b[0], b[1], b[2], b[2], gp, { hi: 0.5 });
    // 每颗果子底部一道贴着相邻球的暗弧：果粒之间有了 shading，才不读成一摊同色圆点。
    fill(cv, stroke(arc(b[0], b[1] + b[2] * 0.34, b[2] * 0.7, b[2] * 0.55, Math.PI * 0.15, Math.PI * 0.85, 10), 1.6, 1.1),
      fade(darker(gp, 0.4), 0.42), { noEdge: true });
  });
  glow(cv, 34, 42, 10, 7, [255, 255, 255, 255], 0.18);
  // 叶片主脉 + 一条侧脉；梗顶端一个小结。
  fill(cv, stroke([[50, 21], [72, 19]], 1.5, 1), fade(rgb('#2f5d46'), 0.48), { noEdge: true, clip: leaf });
  fill(cv, stroke([[59, 20], [62, 15]], 1, 0.7), fade(rgb('#2f5d46'), 0.4), { noEdge: true, clip: leaf });
  fill(cv, circ(48, 8, 1.8), rgb('#6f4c33'), { noEdge: true });
}

function basePeach(cv) {
  const pk = rgb('#f79cb0');
  const pk2 = rgb('#df6f8c');
  // 桃的剪影：**上宽下收 + 软尖底 + 双叶**。
  // 早先与苹果同是「圆身 + 右上单叶 + 短柄」，摆上牌只剩颜色差，眯眼就分不开；
  // 苹果改成「矮宽 + 顶凹深 + 单叶」，桃改成「高瘦 + 底收尖 + 双叶」，两格才算两族。
  const body = curve([
    [48, 27], [41, 21], [33, 24], [26, 33],
    [22, 45], [22, 58], [27, 70],
    [34, 80], [41, 87], [48, 92],
    [55, 87], [62, 80], [69, 70],
    [74, 58], [74, 45], [70, 33],
    [63, 24], [55, 21],
  ]);
  fill(cv, body, rad(39, 40, 36, 40, [[0, lighter(pk, 0.34)], [0.4, pk], [1, darker(pk2, 0.12)]]));
  // 阳面红晕：桃与苹果的另一处分界，光从左上，晕在右下
  fill(cv, ell(62, 70, 22, 24), rad(62, 70, 22, 24, [
    [0, fade(darker(pk2, 0.06), 0.55)], [0.6, fade(darker(pk2, 0.06), 0.3)], [1, fade(darker(pk2, 0.06), 0)],
  ]), { noEdge: true, clip: body });
  // 桃沟：从顶凹一直划到尖底，比一根直线更有肉；旁边压一道亮边，沟才「陷」得下去。
  fill(cv, stroke(quad([48, 31], [40, 58], [48, 89], 16), 1.7, 1.1),
    fade(darker(pk2, 0.34), 0.34), { noEdge: true });
  fill(cv, stroke(quad([50, 33], [43, 58], [49, 86], 16), 1.3, 0.9),
    fade([255, 246, 238, 255], 0.42), { noEdge: true, clip: body });
  // 桃身绒毛感：一圈极短的浅色细毛，只沿轮廓内侧点，不铺满（铺满会变成噪点）。
  for (let i = 0; i < 13; i += 1) {
    const a = Math.PI * (0.1 + i / 12 * 0.8);
    fill(cv, stroke([[48 + Math.cos(a) * 26, 58 + Math.sin(a) * 32],
      [48 + Math.cos(a) * 28.5, 58 + Math.sin(a) * 34.5]], 1, 0.6),
      fade([255, 244, 236, 255], 0.5), { noEdge: true });
  }
  glow(cv, 33, 44, 9, 15, [255, 255, 255, 255], 0.5);
  // 双叶：一左一右，压住果顶的两个瓣
  const leafL = smoothPoly([[46, 23], [35, 14], [23, 17], [34, 26]], 0.26);
  const leafR = smoothPoly([[50, 22], [64, 10], [79, 12], [64, 24]], 0.26);
  fill(cv, leafL, lin(34, 12, 46, 25, [[0, rgb('#7ab394')], [1, rgb('#418563')]]));
  fill(cv, leafR, lin(50, 12, 77, 25, [[0, rgb('#7ab394')], [1, rgb('#418563')]]));
  fill(cv, stroke([[34, 18], [45, 23]], 0.8, 0.6), fade(rgb('#2f5d46'), 0.4), { noEdge: true });
  fill(cv, stroke([[62, 18], [50, 23]], 0.8, 0.6), fade(rgb('#2f5d46'), 0.4), { noEdge: true });
  // 短柄：只露一小截，长了会跟梨混
  fill(cv, stroke([[48, 24], [48, 17]], 2.2, 1.8), rgb('#6f452e'), { edge: 1.2 });
}

function baseOrange(cv) {
  const or = rgb('#f0993f');
  fill(cv, circ(48, 56, 28), rad(38, 44, 34, 34, [[0, lighter(or, 0.24)], [0.45, or], [1, darker(rgb('#d1712a'), 0.18)]]));
  // 橘瓣：八条从中心到边缘的浅线
  for (let i = 0; i < 8; i += 1) {
    const a = i / 8 * Math.PI * 2 + 0.2;
    fill(cv, stroke([[48, 56], [48 + Math.cos(a) * 25, 56 + Math.sin(a) * 25]], 0.9, 0.7),
      fade([255, 248, 226, 255], 0.55), { noEdge: true, clip: circ(48, 56, 27) });
  }
  fill(cv, circ(48, 56, 4.4), fade([255, 255, 255, 255], 0.55), { noEdge: true });
  // 橘络：瓣线之间的白色细丝，一圈放射短线让「瓣」的读数更实。
  for (let i = 0; i < 8; i += 1) {
    const a = i / 8 * Math.PI * 2 + 0.2 + Math.PI / 8;
    fill(cv, stroke([[48 + Math.cos(a) * 12, 56 + Math.sin(a) * 12],
      [48 + Math.cos(a) * 24, 56 + Math.sin(a) * 24]], 1.1, 0.7),
      fade([255, 250, 232, 255], 0.6), { noEdge: true, clip: circ(48, 56, 26) });
  }
  // 皮孔
  for (let i = 0; i < 10; i += 1) {
    const a = i / 10 * Math.PI * 2 + 0.5;
    fill(cv, circ(48 + Math.cos(a) * 21, 56 + Math.sin(a) * 21, 1), fade(darker(or, 0.3), 0.3), { noEdge: true });
  }
  glow(cv, 36, 44, 10, 8, [255, 255, 255, 255], 0.35);
  const leaf = smoothPoly([[48, 28], [62, 18], [76, 22], [62, 32]], 0.24);
  fill(cv, leaf, lin(48, 18, 76, 32, [[0, rgb('#6aa884')], [1, rgb('#418563')]]));
  fill(cv, stroke([[50, 28], [72, 23]], 1.4, 1), fade(rgb('#2f5d46'), 0.48), { noEdge: true, clip: leaf });
  fill(cv, stroke([[48, 30], [49, 24]], 2.2, 1.5), rgb('#6f452e'), { edge: 1.2 });
}

function baseCup(cv) {
  // 前三格果子细化后，茶盏这一路青灰明显暗了一档；基色提亮到与果子同档，
  // 不然同一盘里五张亮牌夹一张灰牌，会被读成「这格是不是被封住了」。
  const ce = rgb('#a6d6dd');
  // 碟
  fill(cv, ell(48, 80, 27, 5.4), lin(0, 74, 0, 86, [[0, lighter(ce, 0.3)], [1, darker(ce, 0.24)]]));
  fill(cv, ell(48, 78.5, 20, 3.2), fade(lighter(ce, 0.4), 0.8), { noEdge: true });
  // 杯身
  const cup = smoothPoly([[29, 40], [67, 40], [62, 74], [34, 74]], 0.1);
  fill(cv, cup, lin(29, 0, 67, 0, [[0, lighter(ce, 0.32)], [0.45, ce], [1, darker(ce, 0.26)]]));
  // 杯口内壁
  fill(cv, ell(48, 40, 19, 5.6), lin(0, 34, 0, 46, [[0, lighter(ce, 0.1)], [1, darker(ce, 0.3)]]));
  fill(cv, ell(48, 40.4, 19, 5.4), fade(darker(ce, 0.34), 0.9), { noEdge: true });
  fill(cv, ell(48, 40.8, 15.4, 4), lin(0, 37, 0, 45, [[0, rgb('#9ecf9a')], [1, rgb('#6fae8e')]]), { noEdge: true });
  fill(cv, ell(43, 39, 6, 1.6), fade([255, 255, 255, 255], 0.5), { noEdge: true });
  // 茶汤涟漪：两道偏心细弧，让「杯里有液体」读得出来，不是一个青色实心块。
  fill(cv, stroke(arc(48, 40.6, 11, 3, Math.PI * 0.15, Math.PI * 0.85, 14), 1.2, 0.8),
    fade([255, 255, 244, 255], 0.5), { noEdge: true, clip: ell(48, 40.6, 15, 4) });
  fill(cv, stroke(arc(52, 40.9, 6, 1.8, Math.PI * 0.2, Math.PI * 0.8, 12), 1, 0.6),
    fade([225, 246, 232, 255], 0.6), { noEdge: true, clip: ell(48, 40.6, 15, 4) });
  // 杯壁竖纹与高光
  fill(cv, stroke([[36, 46], [39, 71]], 2.6, 2), fade([255, 255, 255, 255], 0.35), { noEdge: true });
  fill(cv, stroke([[59, 46], [57, 71]], 1.6, 1.2), fade(darker(ce, 0.3), 0.28), { noEdge: true });
  // 杯身一道回纹带：上下两条压边 + 中间四个方块，缩到牌面仍读得出「有纹饰」。
  fill(cv, [[32, 57], [64, 57], [64, 58.4], [32, 58.4]], fade(darker(ce, 0.34), 0.4), { noEdge: true, clip: cup });
  fill(cv, [[32.6, 66], [63.4, 66], [63.4, 67.2], [32.6, 67.2]], fade(darker(ce, 0.34), 0.36), { noEdge: true, clip: cup });
  for (let i = 0; i < 4; i += 1) {
    const x = 36 + i * 8;
    fill(cv, rrect(x, 60, 4.4, 4.4, 1), fade(darker(ce, 0.3), 0.42), { noEdge: true, clip: cup });
  }
  // 杯足
  fill(cv, ell(48, 74.5, 13, 3), lin(0, 71, 0, 78, [[0, ce], [1, darker(ce, 0.2)]]), { edge: 1.6 });
}

function baseGourd(cv) {
  // 葫芦与灵芝是前八格里最暗的两张：土黄与暗红在暖玉牌上会发脏。
  // 提亮基色与渐变尾色，保留腰间红绳那一点深，作为整格的「压住」。
  const gd = rgb('#eec87a');
  const body = curve([
    [48, 12], [56, 17], [59, 26], [54, 36],
    [52, 40], [60, 45], [68, 54],
    [70, 66], [66, 78], [58, 84],
    [48, 87], [38, 84], [30, 78],
    [26, 66], [28, 54], [36, 45],
    [44, 40], [42, 36], [37, 26],
    [40, 17],
  ]);
  fill(cv, body, rad(37, 42, 40, 46, [[0, lighter(gd, 0.32)], [0.4, gd], [1, darker(rgb('#c99b55'), 0.2)]]));
  // 腰
  fill(cv, stroke(quad([33, 41], [48, 47], [63, 41], 12), 1.4, 2.2), fade(darker(gd, 0.36), 0.5), { noEdge: true });
  // 系绳：葫芦腰上缠一圈，两道压边把「束起来」讲清楚，这样葫芦才不像上下两个球摞一起。
  fill(cv, stroke(arc(48, 43, 15.5, 3.4, Math.PI * 0.08, Math.PI * 0.92, 16), 3.2, 3.2),
    rgb('#a8553c'), { edge: 1 });
  fill(cv, stroke(arc(48, 42.4, 15.5, 3.4, Math.PI * 0.08, Math.PI * 0.92, 16), 1.1, 1.1),
    fade(rgb('#e79b78'), 0.7), { noEdge: true });
  glow(cv, 37, 28, 7, 9, [255, 255, 255, 255], 0.4);
  glow(cv, 37, 58, 9, 14, [255, 255, 255, 255], 0.35);
  // 下腹两道浅竖纹：给球面一点「弧度」，不是一整块平涂。
  fill(cv, stroke(arc(48, 66, 17, 20, Math.PI * 0.62, Math.PI * 0.82, 12), 1.4, 1),
    fade(darker(gd, 0.34), 0.28), { noEdge: true, clip: body });
  fill(cv, stroke([[48, 15], [48, 6]], 2.2, 1.6), rgb('#6f452e'), { edge: 1.2 });
  const leaf = smoothPoly([[50, 12], [62, 6], [74, 11], [61, 18]], 0.24);
  fill(cv, leaf, lin(50, 6, 74, 18, [[0, rgb('#6aa884')], [1, rgb('#418563')]]));
}

function baseLingzhi(cv) {
  const cap = arc(48, 46, 31, 24, Math.PI, Math.PI * 2, 40).concat([[79, 50], [17, 50]]);
  // 柄
  fill(cv, smoothPoly([[41, 46], [55, 46], [58, 78], [52, 86], [44, 86], [38, 78]], 0.16),
    lin(0, 46, 0, 86, [[0, rgb('#f8ecd2')], [1, rgb('#d8bd93')]]));
  // 伞盖
  fill(cv, cap, rad(40, 24, 34, 30, [[0, rgb('#f28b6d')], [0.45, rgb('#dc6449')], [1, rgb('#ad4832')]]));
  fill(cv, [[17, 46], [79, 46], [79, 50], [17, 50]], fade(rgb('#f6e6c8'), 0.85), { noEdge: true, clip: cap });
  // 斑点
  [[32, 34, 4.2], [51, 28, 3.6], [64, 38, 3], [44, 41, 2.6], [26, 42, 2.2]].forEach(function (p) {
    fill(cv, circ(p[0], p[1], p[2]), fade(rgb('#fbeeda'), 0.85), { noEdge: true, clip: cap });
    // 斑点下半圈压一道暗弧：每枚斑点从「白纸圆」变成鼓起的菌盖鳞片。
    fill(cv, stroke(arc(p[0], p[1] + 0.6, p[2] * 0.9, p[2] * 0.9, Math.PI * 0.12, Math.PI * 0.88, 10), 1.1, 0.7),
      fade(rgb('#a8472f'), 0.5), { noEdge: true, clip: cap });
  });
  // 年轮：两道同心弧跟着伞盖走，像树的年轮——这是灵芝「老」的唯一一处信号。
  fill(cv, stroke(arc(48, 47, 24, 19, Math.PI * 1.06, Math.PI * 1.94, 22), 1.8, 1.2),
    fade(darker(rgb('#9c3f2d'), 0.18), 0.34), { noEdge: true, clip: cap });
  fill(cv, stroke(arc(48, 47, 15, 12, Math.PI * 1.08, Math.PI * 1.92, 18), 1.4, 1),
    fade(darker(rgb('#9c3f2d'), 0.18), 0.3), { noEdge: true, clip: cap });
  // 伞下菌褶
  for (let i = 0; i < 7; i += 1) {
    const x = 26 + i * 7.4;
    fill(cv, stroke([[x, 47], [x + 1.6, 51]], 1, 0.7), fade(rgb('#cfb287'), 0.6), { noEdge: true });
  }
  glow(cv, 34, 26, 12, 7, [255, 255, 255, 255], 0.3, { clip: cap });
}

const BASE8 = [baseApple, basePear, baseGrape, basePeach, baseOrange, baseCup, baseGourd, baseLingzhi];

// ---------- 三套主题，各六格（族序：圆 / 方 / 伞锥 / 竖长 / 簇 / 尖） ----------

// ---------- 甜点六格：统一左上光源的体积渲染 + 材质区分 ----------
// 058 及以前每格都是「均匀渐变 + 柔斑高光」，冷暖不分、材质不分，形体像充了气的色块。
// 这一版统一走 lit / sheen / candy / scoop：糖衣有硬边高光，奶油是哑光软光，糖纸有折面。

// 甜点 · 0 圆润：马卡龙。上下两片圆壳 + 露出的奶油夹心 + 一圈细密的裙边。
// 旧版夹心是一条深紫色的宽带，两片壳被压成一个粉椭圆，读成糖果或药片；
// 现在夹心收成浅奶油色，壳沿各长一排小裙褶，壳面补气孔与糖粉——
// 近看是马卡龙，缩到牌面仍是一枚圆润的粉饼。
function sweetMacaron(cv) {
  const jam = darker(C.pink2, 0.28);

  // 下壳：朝外的一面圆、朝夹心的一面平，避免上下都画整椭圆读成汉堡。
  const bottom = arc(48, 54, 31, 15, 0, Math.PI, 34).concat([[79, 54], [17, 54]]);
  fill(cv, bottom, lit(48, 61, 31, 15, C.pink));
  // 下壳裙褶：每瓣不描边，一暖一冷的渐变把褶鼓出来；描边会变成一排虚线。
  for (let i = 0; i < 11; i += 1) {
    const x = 20.5 + i * 5.5;
    fill(cv, ell(x, 54.4, 3.1, 2.4), lin(0, 52, 0, 57, [[0, warm(C.pink, 0.18)], [1, cool(C.pink, 0.14)]]), { noEdge: true });
    fill(cv, stroke([[x - 2.1, 56], [x, 56.8], [x + 2.1, 56]], 0.5, 0.5), fade(cool(C.pink2, 0.2), 0.42), { noEdge: true });
  }
  // 下壳近底的接触影压一线冷暗，最外沿再回一线反光：圆饼才坐得住、转得过去。
  fill(cv, stroke(arc(48, 54, 25, 11, Math.PI * 0.14, Math.PI * 0.86, 18), 1.2, 0.8),
    fade(cool(C.pink2, 0.24), 0.34), { noEdge: true, clip: bottom });
  fill(cv, stroke(arc(48, 54, 29.4, 13.8, Math.PI * 0.24, Math.PI * 0.76, 18), 1, 0.4),
    fade(lighter(C.pink, 0.42), 0.4), { noEdge: true, clip: bottom });

  // 夹心：奶油挤出来的波浪边——上沿七瓣、下沿六瓣，瓣是圆弧不是三角波（正弦采样太疏会成锯齿）。
  // 宽度与下壳齐平：比壳宽会从壳缝里探出方角，比壳窄又会在两端露出两个方形豁口。
  const cream = lighter(C.cream, 0.1);
  const fx0 = 17.5;
  const fw = 61;
  const wavy = [];
  for (let i = 0; i < 7; i += 1) {
    arc(fx0 + fw / 7 * (i + 0.5), 48.9, fw / 14, 1.7, Math.PI, Math.PI * 2, 6).forEach(function (q) { wavy.push(q); });
  }
  wavy.push([fx0 + fw, 52.2]);
  for (let i = 5; i >= 0; i -= 1) {
    arc(fx0 + fw / 6 * (i + 0.5), 52.2, fw / 12, 1.5, 0, Math.PI, 6).forEach(function (q) { wavy.push(q); });
  }
  wavy.push([fx0, 48.9]);
  fill(cv, wavy, lin(fx0, 0, fx0 + fw, 0, [[0, warm(cream, 0.3)], [0.45, cream], [1, cool(cream, 0.24)]]), { edge: 1.1 });
  const inFill = { noEdge: true, clip: wavy };
  fill(cv, [[20, 52.7], [76, 52.7], [76, 53.7], [20, 53.7]], fade(jam, 0.5), inFill);
  // 夹心果酱的一点反光：沿下沿的细线加两枚米粒大的高光，让夹心读起来有厚度。
  [[32, 52.3, 1.6], [58, 52.3, 1.2]].forEach(function (p) {
    fill(cv, ell(p[0], p[1], p[2], 0.5), fade([255, 255, 255, 255], 0.5), inFill);
  });
  // 奶油的挤花痕与香草籽：几道极浅的短弧加五粒深色小点，夹心才是「馅」不是色带。
  for (let i = 0; i < 12; i += 1) {
    const x = 25 + i * 4.1;
    fill(cv, stroke([[x - 1.6, 50], [x, 51.2], [x + 1.6, 50]], 0.5, 0.5), fade(cool(cream, 0.3), 0.3), inFill);
  }
  [[27, 49.6], [35, 50.8], [45, 49.2], [57, 50.6], [68, 49.8]].forEach(function (p) {
    fill(cv, ell(p[0], p[1], 0.7, 0.45), fade(C.cocoa2, 0.62), inFill);
  });

  // 上壳：与下壳同宽，圆顶压在夹心上。窄一像素都会让夹心端面从壳缝里探出一个小台阶。
  // 受光比下壳强，但压一档，免得壳顶泛白。
  const top = arc(48, 47, 31, 15.5, Math.PI, Math.PI * 2, 34).concat([[79, 47], [17, 47]]);
  fill(cv, top, lit(48, 47, 31, 15.5, C.pink, 0.74));
  // 上壳裙褶向下鼓，与下壳的交错排开，才不会读成一条拉链。
  for (let i = 0; i < 10; i += 1) {
    const x = 23 + i * 5.4;
    fill(cv, ell(x, 47.2, 2.9, 2.2), lin(0, 45, 0, 49, [[0, warm(C.pink, 0.22)], [1, C.pink]]), { noEdge: true });
  }
  // 壳面气孔与糖粉压在壳内，不跑到夹心上。
  for (let i = 0; i < 20; i += 1) {
    const x = 25 + (i * 31) % 46;
    const y = 34 + (i * 17) % 11;
    fill(cv, circ(x, y, i % 3 === 0 ? 0.9 : 0.6), fade(cool(C.pink2, 0.16), i % 3 === 0 ? 0.34 : 0.2), { noEdge: true, clip: top });
  }
  // 光滑壳面的月牙高光带：有清楚的内缘，是曲面反光的形状，柔斑给不出这条边。
  const band = arc(48, 47, 23, 12.3, Math.PI * 1.18, Math.PI * 1.5, 16)
    .concat(arc(48, 47, 19.5, 10.4, Math.PI * 1.5, Math.PI * 1.18, 16));
  sheen(cv, band, 0.34, top);
  [[30, 37, 1.2], [44, 34.6, 1], [56, 37, 1.2], [63, 41, 0.9]].forEach(function (p) {
    fill(cv, circ(p[0], p[1], p[2]), fade([255, 255, 255, 255], 0.72), { noEdge: true });
  });
}

// 甜点 · 1 方框：方蛋糕。带垂滴的奶油盖 + 分层侧面 + 饼干底 + 挤花 + 樱桃。
function sweetCake(cv) {
  const L = 20, R = 76, T = 42, B = 84;

  // 侧面：横向冷暖渐变把方柱转出体积——左受光偏暖、右背光偏冷。
  fill(cv, [[L, T], [R, T], [R, B], [L, B]],
    lin(L, 0, R, 0, [[0, warm(C.cream, 0.26)], [0.42, C.cream], [1, cool(C.cream, 0.28)]]));
  // 果酱夹层：三条横带里最重的一条，缩到牌面也还读得出「切开的蛋糕」。
  fill(cv, [[L, 60], [R, 60], [R, 67], [L, 67]],
    lin(L, 0, R, 0, [[0, warm(C.pink, 0.3)], [0.42, C.pink], [1, cool(C.pink2, 0.22)]]), { noEdge: true });
  fill(cv, [[L, 61], [R, 61], [R, 62.2], [L, 62.2]], fade([255, 255, 255, 255], 0.34), { noEdge: true });
  fill(cv, [[L, 67], [R, 67], [R, 68.2], [L, 68.2]], fade(cool(C.cream2, 0.3), 0.5), { noEdge: true });
  // 海绵气孔：上下两层各一排。
  for (let i = 0; i < 12; i += 1) {
    const x = L + 5 + (i * 37) % 44;
    const y = 48 + (i * 23) % 11;
    fill(cv, circ(x, y, 0.85), fade(cool(C.cream2, 0.3), 0.46), { noEdge: true });
  }
  for (let i = 0; i < 12; i += 1) {
    const x = L + 6 + (i * 29) % 42;
    const y = 70 + (i * 17) % 7;
    fill(cv, circ(x, y, 0.95), fade(cool(C.cream2, 0.28), 0.42), { noEdge: true });
  }
  // 饼干底：比海绵深一档的焙色，带碎粒。
  fill(cv, [[L, 78], [R, 78], [R, B], [L, B]],
    lin(L, 0, R, 0, [[0, warm(C.cone, 0.3)], [0.42, C.cone], [1, cool(C.cone, 0.3)]]), { noEdge: true });
  fill(cv, [[L, 78], [R, 78], [R, 79.2], [L, 79.2]], fade(cool(C.cone2, 0.2), 0.5), { noEdge: true });
  for (let i = 0; i < 16; i += 1) {
    const x = L + 3 + (i * 37) % 52;
    const y = 80.2 + (i * 23) % 3.2;
    fill(cv, circ(x, y, 0.6), fade(cool(C.cone2, 0.2), 0.5), { noEdge: true });
  }

  // 盖投在侧面上的影：先铺一条自上而下渐隐的冷暗带，盖和垂滴落上去后只在垂滴之间露出。
  fill(cv, [[L, T], [R, T], [R, T + 9], [L, T + 9]],
    lin(0, T, 0, T + 9, [[0, fade(cool(C.cream2, 0.3), 0.36)], [1, fade(cool(C.cream2, 0.3), 0)]]), { noEdge: true });

  // 奶油盖与垂滴合成一个轮廓、只描一次边。走过的弯路：完整菱形透视像「白布剪了个 V 口」，
  // 一排各有描边的垂滴像「CCCO」——都是同一条边描了太多次。
  // 垂滴底沿走连续的余弦波浪：峰与谷都圆、每滴左右对称。逐滴画半圆会让谷底带出斜尖角。
  const sy = T - 2;
  const n = 5;
  const span = (R - L + 4) / n;
  const cap = arc(L + 4.4, T - 4.6, 6.4, 6.4, Math.PI, Math.PI * 1.5, 8)
    .concat(arc(R - 4.4, T - 4.6, 6.4, 6.4, Math.PI * 1.5, Math.PI * 2, 8));
  cap.push([R + 2, sy]);
  for (let x = R + 2; x >= L - 2; x -= 0.5) {
    const u = (R + 2 - x) / span;
    const i = Math.min(n - 1, Math.floor(u));
    // 余弦瓣：峰与谷两处切线都水平。正弦瓣在谷底斜率最大，滴与滴之间会拼出尖谷。
    cap.push([x, sy + (i % 2 === 0 ? 7.4 : 5.6) * (1 - Math.cos(Math.PI * 2 * (u - i))) / 2]);
  }
  fill(cv, cap, lin(0, T - 11, 0, sy + 7, [[0, warm(C.tofu, 0.3)], [0.5, C.tofu], [1, cool(C.cream, 0.14)]]));
  // 每滴的右半压一道冷暗，垂滴之间才有前后。
  for (let i = 0; i < n; i += 1) {
    const cx0 = L - 2 + span * (i + 0.5);
    fill(cv, ell(cx0 + span * 0.22, sy + 2.4, span * 0.3, 4.2), fade(cool(C.cream, 0.3), 0.34), { noEdge: true, clip: cap });
  }
  // 盖顶一道横向带状高光。
  fill(cv, rrect(L + 2, T - 9.4, 52, 3, 1.4), fade([255, 255, 255, 255], 0.55), { noEdge: true, clip: cap });

  // 挤花：沿盖面排两朵小旋（中间让给樱桃），每朵是一枚亮瓣加两道暗缝。
  [32, 64].forEach(function (x) {
    fill(cv, ell(x, T - 3.4, 6.6, 3.6), rad(x - 2.4, T - 5, 7.4, 4.6, [
      [0, warm(C.tofu, 0.3)], [0.5, C.tofu], [1, cool(C.cream, 0.2)],
    ]), { noEdge: true, clip: cap });
    fill(cv, stroke([[x - 3.8, T - 2.6], [x, T - 4.6], [x + 3.8, T - 2.6]], 1, 0.6),
      fade(cool(C.cream2, 0.22), 0.5), { noEdge: true });
    fill(cv, stroke([[x - 2.2, T - 4.4], [x, T - 5.6], [x + 2.2, T - 4.4]], 0.8, 0.5),
      fade(cool(C.cream2, 0.22), 0.36), { noEdge: true });
  });
  // 撒糖
  [[25, T - 7.6, 1.3, C.pink], [39, T - 8, 1.1, C.lemon], [58, T - 8, 1.1, C.mint], [71, T - 7.4, 1.3, C.lemon]].forEach(function (q) {
    candy(cv, q[0], q[1], q[2], q[2], q[3]);
  });

  // 樱桃梗与叶
  fill(cv, stroke(quad([50.6, 22.6], [53.5, 13], [61.5, 11.5], 10), 1.4, 1.1), cool(C.kelp, 0.05), { noEdge: true });
  const leaf = rotEll(56.5, 14.2, 5.6, 2.5, -0.52);
  fill(cv, leaf, lit(56.5, 14.2, 5.6, 2.5, C.kelp), { edge: 0.9 });
  fill(cv, stroke([[52.4, 15.6], [56.5, 14.2], [60.6, 12.8]], 0.5, 0.3),
    fade(cool(C.kelp2, 0.1), 0.5), { noEdge: true, clip: leaf });
  // 樱桃坐在盖上的落影，再落樱桃本体。
  fill(cv, ell(48.8, 33.8, 6.2, 1.5), fade(cool(C.cherry, 0.4), 0.3), { noEdge: true, clip: cap });
  candy(cv, 48, 27.6, 6.6, 6.2, C.cherry);
  fill(cv, ell(48.2, 21.9, 2, 0.9), fade(cool(C.cherry, 0.4), 0.5), { noEdge: true });
}

// 冰淇淋球：哑光体积 + 勺刮纹 + 一点湿润反光。奶油类表面光软，不能用糖衣的硬高光。
function scoop(cv, cx, cy, rx, ry, base) {
  const body = ell(cx, cy, rx, ry);
  fill(cv, body, lit(cx, cy, rx, ry, base));
  // 勺刮纹：一条亮弧下面紧贴一条暗弧，读成球面上一道刮出来的棱。
  const ax = cx;
  const ay = cy + ry * 0.9;
  fill(cv, stroke(arc(ax, ay, rx * 1.15, ry * 1.25, Math.PI * 1.3, Math.PI * 1.72, 12), 1.3, 0.5),
    fade(lighter(base, 0.4), 0.42), { noEdge: true, clip: body });
  fill(cv, stroke(arc(ax, ay, rx * 0.94, ry * 1.02, Math.PI * 1.3, Math.PI * 1.72, 12), 1.1, 0.4),
    fade(cool(base, 0.26), 0.3), { noEdge: true, clip: body });
  glow(cv, cx - rx * 0.36, cy - ry * 0.44, rx * 0.4, ry * 0.28, [255, 255, 255, 255], 0.5, { clip: body });
  sheen(cv, ell(cx - rx * 0.4, cy - ry * 0.5, rx * 0.13, ry * 0.09), 0.7, body);
  return body;
}

// 甜点 · 2 伞锥：冰淇淋。华夫锥 + 融化垂滴 + 三只带刮纹的球 + 糖珠。
function sweetCone(cv) {
  const cone = tri(23, 50, 73, 50, 48, 92);
  fill(cv, cone, lit(48, 70, 25, 22, C.cone));
  for (let i = -3; i < 4; i += 1) {
    const off = i * 8;
    fill(cv, [[23 + off, 50], [27 + off, 50], [53 + off, 92], [49 + off, 92]], fade(C.cone2, 0.58), { noEdge: true, clip: cone });
    fill(cv, [[73 - off, 50], [69 - off, 50], [43 - off, 92], [47 - off, 92]], fade(C.cone2, 0.58), { noEdge: true, clip: cone });
    // 每道格纹的受光边留一线浅色，交叉格才立得起来，不是平面斜线。
    fill(cv, [[27 + off, 50], [28.4 + off, 50], [54.4 + off, 92], [53 + off, 92]], fade(lighter(C.cone, 0.24), 0.32), { noEdge: true, clip: cone });
  }
  // 锥口厚边：一线受光加一线暗，锥口才有卷起来的厚度。
  fill(cv, [[23, 50], [73, 50], [72.2, 53.6], [23.8, 53.6]], fade(cool(C.cone2, 0.15), 0.55), { noEdge: true, clip: cone });
  fill(cv, [[23, 50], [73, 50], [72.6, 51.2], [23.4, 51.2]], fade([255, 255, 255, 255], 0.22), { noEdge: true, clip: cone });

  // 融化的奶油：沿锥口的横带与带下三滴合成一个轮廓、只描一次边，滴是上宽下圆的水滴，
  // 长短不齐。一根根独立的椭圆读成三根柱子，横带的描边还会把滴根横切一刀。
  const drops = [[34, 5, 6.4], [47, 5.6, 8.2], [60, 4.8, 5.4]];
  const my = 51.5;
  const melt = [[21, 47], [75, 47], [75, my]];
  for (let i = drops.length - 1; i >= 0; i -= 1) {
    const d = drops[i];
    const bx = d[0] + d[2] / 2;
    const tip = [d[0], my + d[1 + 1]];
    melt.push([bx, my]);
    quad([bx, my], [bx, my + d[2] * 0.72], tip, 8).forEach(function (q) { melt.push(q); });
    quad(tip, [d[0] - d[2] / 2, my + d[2] * 0.72], [d[0] - d[2] / 2, my], 8).forEach(function (q) { melt.push(q); });
  }
  melt.push([21, my]);
  fill(cv, melt, lin(21, 0, 75, 0, [[0, warm(C.cream, 0.3)], [0.45, C.tofu], [1, cool(C.cream, 0.24)]]));
  drops.forEach(function (d) {
    fill(cv, ell(d[0] + d[2] * 0.2, my + 2.2, d[2] * 0.3, d[2] * 0.36), fade(cool(C.cream, 0.3), 0.34), { noEdge: true, clip: melt });
  });

  // 三球：后薄荷、左奶油、前粉。每球底部压一道暗弧当接影，三球才分层不糊成一团。
  scoop(cv, 63, 31, 13.6, 12.8, C.mint);
  fill(cv, stroke(arc(63, 43.8, 9, 2.6, 0.12, Math.PI - 0.12, 14), 1, 0.7),
    fade(cool(C.mint, 0.4), 0.42), { noEdge: true });
  scoop(cv, 30, 33, 12.6, 11.8, C.cream);
  fill(cv, stroke(arc(30, 44.8, 8.4, 2.4, 0.12, Math.PI - 0.12, 14), 1, 0.7),
    fade(cool(C.cream2, 0.3), 0.42), { noEdge: true });
  // 前球：先画一道压在后两球上的暗影，再落球，接缝就有前后。
  fill(cv, ell(47, 37, 16.2, 14.8), fade(cool(C.pink2, 0.4), 0.32), { noEdge: true });
  scoop(cv, 47, 36, 15.4, 14.4, C.pink);
  // 糖霜：三球面上各点几粒细白点，冰淇淋表面才有冰晶感而不是纯色球。
  [[58, 26, 0.9], [66, 33, 0.8], [26, 30, 0.9], [34, 37, 0.7], [44, 29, 1], [52, 33, 0.8], [48, 43, 0.7]].forEach(function (p) {
    fill(cv, circ(p[0], p[1], p[2]), fade([255, 255, 255, 255], 0.68), { noEdge: true });
  });
  // 糖珠：上光的糖衣，硬高光。
  [[35, 24, 2.1, C.cherry], [52, 24, 2, C.lemon], [65, 22, 2, C.cherry], [44, 41, 1.9, C.grape]].forEach(function (p) {
    candy(cv, p[0], p[1], p[2], p[2], p[3]);
  });
}

// 甜点 · 3 竖长：棒棒糖。玻璃糖壳的螺旋球 + 缠绕柄 + 糖纸褶。
function sweetLolli(cv) {
  // 柄：先画缠绕的糖纸再压在糖球下。斜纹让柄有「卷起来的纸」的质感。
  const stick = rrect(44, 50, 8, 43, 3.4);
  fill(cv, stick, lin(44, 0, 52, 0, [[0, warm(C.tofu, 0.2)], [0.45, C.tofu], [1, cool(C.cream, 0.26)]]));
  for (let i = 0; i < 9; i += 1) {
    const y = 52 + i * 4.4;
    fill(cv, [[44, y], [52, y - 2.4], [52, y - 0.7], [44, y + 1.7]],
      fade(cool(C.cream2, 0.24), 0.55), { noEdge: true, clip: stick });
    // 缠绕的受光边压一道浅线，斜纹才读成卷纸而不是楼梯。
    fill(cv, [[44, y + 1.7], [52, y - 0.7], [52, y], [44, y + 2.4]],
      fade(lighter(C.cream, 0.1), 0.4), { noEdge: true, clip: stick });
  }
  const ball = circ(48, 35, 20);
  // 糖球底子：左上受光偏暖、右下背光偏冷，边缘留一圈更亮的「糖壳」。
  fill(cv, ball, lit(48, 35, 20, 20, C.pink));
  fill(cv, stroke(arc(48, 35, 18.6, 18.6, Math.PI * 0.62, Math.PI * 1.42, 22), 1.5, 0.8),
    fade(lighter(C.pink, 0.5), 0.55), { noEdge: true, clip: ball });
  // 螺旋：四条旋臂，粉白相间，每条带一道贴边的暗影。
  const arms = [0.35, 0.35 + Math.PI / 2, 0.35 + Math.PI, 0.35 + Math.PI * 1.5];
  arms.forEach(function (a, i) {
    const band = ribbon(48, 35, 2.6, 18.4, a, -0.4, 1.5, 3.1, 28);
    fill(cv, band, i % 2 === 0 ? fade(C.tofu, 0.95) : fade(lighter(C.pink, 0.42), 0.9),
      { noEdge: true, clip: ball });
    const shade = ribbon(48, 35, 2.6, 18.4, a - 0.085, -0.4, 0.5, 1, 28);
    fill(cv, shade, fade(cool(C.pink2, 0.2), 0.34), { noEdge: true, clip: ball });
  });
  // 旋心：一圈糖壳高光围住芯，不是简单一个白点。
  fill(cv, circ(48, 35, 4.2), rad(46.4, 33.4, 6.4, 6.4, [[0, C.tofu], [0.6, lighter(C.pink, 0.24)], [1, cool(C.pink2, 0.1)]]), { noEdge: true });
  fill(cv, circ(47, 33.8, 1.5), fade([255, 255, 255, 255], 0.85), { noEdge: true });
  // 糖壳反光：左上一枚月牙硬高光，右下缘回一线冷亮——玻璃糖壳才有的光泽。
  sheen(cv, crescent(48, 35, 17, 14.2, Math.PI * 1.1, Math.PI * 1.36, 12), 0.7, ball);
  sheen(cv, circ(34, 22, 1.7), 0.9, ball);
  fill(cv, stroke(arc(48, 35, 18.4, 18.4, Math.PI * 0.1, Math.PI * 0.42, 14), 1.2, 0.5),
    fade(lighter(C.pink, 0.5), 0.5), { noEdge: true, clip: ball });
  // 糖纸褶（柄头）：三道折痕，让纸有束口。
  fill(cv, [[42, 50], [54, 50], [57, 46], [39, 46]], lin(39, 0, 57, 0, [[0, warm(C.tofu, 0.2)], [0.5, C.tofu], [1, cool(C.cream, 0.2)]]));
  fill(cv, [[45, 46], [51, 46], [53, 50], [43, 50]], fade(C.pink2, 0.45), { noEdge: true });
  [[44, 47, 42, 50], [48, 46.4, 48, 50], [52, 47, 54, 50]].forEach(function (q) {
    fill(cv, stroke([q.slice(0, 2), q.slice(2)], 0.6, 0.6), fade(cool(C.pink2, 0.2), 0.4), { noEdge: true });
  });
}

// 甜点 · 4 成簇：一把糖衣豆。五粒豆错落堆成小丘，每粒有中缝、糖霜与玻璃高光。
// 旧版是五个正圆叠在一起，缩到牌面像五只气球；改成略扁的豆形并压出中缝，
// 才能一眼读成「一把糖」，而且仍守住成族那团簇的剪影。
function sweetBeans(cv) {
  const beans = [
    [48, 27, 12, 8.6, C.lemon, -0.26],
    [30, 43, 12.6, 9, C.orange, 0.3],
    [66, 43, 12.6, 9, C.lemon, -0.3],
    [39, 61, 13, 9.2, C.lemon, 0.24],
    [59, 61, 12.8, 9.1, C.pink, -0.24],
  ];
  // 豆形按各自的倾角旋转，五粒互相压住一点；正圆加等距摆放会读成五只气球。
  const shape = function (b) {
    const co = Math.cos(b[5]);
    const si = Math.sin(b[5]);
    const out = [];
    for (let k = 0; k < 24; k += 1) {
      const t = k / 24 * Math.PI * 2;
      const px = Math.cos(t) * b[2];
      const py = Math.sin(t) * b[3];
      out.push([b[0] + px * co - py * si, b[1] + px * si + py * co]);
    }
    return out;
  };
  beans.forEach(function (b) {
    fill(cv, ell(b[0] + 1, b[1] + b[3] * 0.9, b[2] * 0.9, b[3] * 0.3),
      fade(cool(b[4], 0.5), 0.26), { noEdge: true });
  });
  beans.forEach(function (b) {
    // 接影：沿本粒轮廓偏下铺一圈冷暗再落豆，后落的豆才压得住先落的。
    fill(cv, shape([b[0] + 0.8, b[1] + 1.6].concat(b.slice(2))), fade(cool(b[4], 0.45), 0.34), { noEdge: true });
    const body = candy(cv, b[0], b[1], b[2], b[3], b[4], { edge: 1.2 });
    // 中缝顺着豆的长轴略斜，像糖衣在模子里合上的痕。
    const co = Math.cos(b[5]);
    const si = Math.sin(b[5]);
    const p1 = [b[0] - b[2] * 0.72 * co, b[1] - b[2] * 0.72 * si];
    const pm = [b[0] + b[2] * 0.05 * co, b[1] + b[2] * 0.05 * si];
    const p2 = [b[0] + b[2] * 0.72 * co, b[1] + b[2] * 0.72 * si];
    fill(cv, stroke(quad(p1, pm, p2, 8), 1.1, 0.9),
      fade(cool(b[4], 0.34), 0.6), { noEdge: true, clip: body });
    // 糖霜只撒一侧，全撒会让豆面发白、主色跳不出来。
    [[0.2, -0.2], [0.5, 0.1]].forEach(function (q, k) {
      fill(cv, circ(b[0] + q[0] * b[2], b[1] + q[1] * b[3], k === 0 ? 0.85 : 0.65),
        fade([255, 255, 255, 255], 0.7), { noEdge: true, clip: body });
    });
  });
}

// 甜点 · 5 带尖：糖纸包的一颗糖。两端折面糖纸 + 弧形条纹糖体。
// 这格换过三版「三角蛋糕」，都读成钟 / 帐篷：三角形的顶角一旦被奶油盖平，
// 剪影就只剩一个上窄下宽的梯形。改成横向的糖纸尖，与其余五格的竖向剪影也拉开了。
function sweetSlice(cv) {
  const body = ell(48, 52, 20, 15.6);
  // 左右糖纸：尖角从开叉的燕尾收成合拢的扭结。
  [[-1, 30, 14], [1, 66, 82]].forEach(function (t) {
    const s2 = t[0];
    const inner = t[1];
    const outer = t[2];
    const tipX = outer + s2 * 1.5;
    const pts = [[inner, 44], [outer, 38], [tipX, 52], [outer, 66], [inner, 60]];
    fill(cv, pts, lin(inner, 0, outer, 0, [[0, lighter(C.pink, 0.24)], [0.55, C.pink], [1, darker(C.pink2, 0.16)]]));
    // 折面：上半受光偏暖、下半背光偏冷，糖纸才有折过去的面，而不是两片平涂的翅膀。
    const up = [[inner, 43.6], [outer, 38], [tipX, 52], [inner, 52.6]];
    const dn = [[inner, 52.6], [tipX, 52], [outer, 66], [inner, 60.4]];
    fill(cv, up, lin(inner, 0, outer, 0, [[0, warm(C.pink, 0.34)], [1, C.pink]]), { noEdge: true, clip: pts });
    fill(cv, dn, lin(inner, 0, outer, 0, [[0, C.pink], [1, cool(C.pink2, 0.24)]]), { noEdge: true, clip: pts });
    // 中折痕：暗线在上、亮线紧贴其下，折脊才立得起来。
    fill(cv, stroke([[inner, 52.6], [tipX, 52]], 0.7, 0.5), fade(cool(C.pink2, 0.3), 0.55), { noEdge: true });
    fill(cv, stroke([[inner, 53.9], [tipX - s2 * 0.6, 53.4]], 0.5, 0.4), fade(lighter(C.pink, 0.4), 0.5), { noEdge: true });
    // 两个折面内各一条浅褶。
    fill(cv, stroke([[inner + s2 * 3, 46.5], [outer - s2 * 0.5, 43.5]], 0.8, 0.5),
      fade(cool(C.pink2, 0.2), 0.4), { noEdge: true, clip: pts });
    fill(cv, stroke([[inner + s2 * 3, 58], [outer - s2 * 0.5, 61]], 0.8, 0.5),
      fade(cool(C.pink2, 0.2), 0.34), { noEdge: true, clip: pts });
  });

  // 糖体
  fill(cv, body, lit(48, 52, 20, 15.6, C.pink));
  // 弧形条纹：以远处一点为心画同心弧带，条纹像绕着球面弯过去，不是贴在椭圆上的直带。
  [[68, 74.5], [77, 83.5], [86.5, 93]].forEach(function (r) {
    const band = arc(96, -14, r[0], r[0], 1.94, 2.46, 14).concat(arc(96, -14, r[1], r[1], 2.46, 1.94, 14));
    fill(cv, band, fade(C.tofu, 0.92), { noEdge: true, clip: body });
    fill(cv, stroke(arc(96, -14, r[0], r[0], 1.98, 2.42, 12), 0.6, 0.5),
      fade(cool(C.pink2, 0.2), 0.3), { noEdge: true, clip: body });
  });
  // 糖衣高光与右下反光。
  sheen(cv, crescent(48, 52, 15.5, 12.8, Math.PI * 1.16, Math.PI * 1.4, 12), 0.62, body);
  sheen(cv, circ(36.5, 41.5, 1.5), 0.9, body);
  fill(cv, stroke(arc(48, 52, 17.6, 13.6, Math.PI * 0.14, Math.PI * 0.46, 12), 1, 0.4),
    fade(lighter(C.pink, 0.5), 0.5), { noEdge: true, clip: body });
  // 两端拧口：各三道短褶。
  [[-1, 30], [1, 66]].forEach(function (t) {
    [-1, 0, 1].forEach(function (k) {
      fill(cv, stroke([[t[1], 52 + k * 6.5], [t[1] + t[0] * 3.4, 52 + k * 7.6]], 0.7, 0.5),
        fade(cool(C.pink2, 0.3), 0.5), { noEdge: true });
    });
  });
}

// ---------- 海洋六格：按参考盘面 1:1 复刻的软萌贴纸画法 ----------
// 描边不再是全盘一张焦墨：海洋各格走自己主色压暗的同相深色（河豚深蓝、螃蟹红棕、
// 水母灰紫、鱿鱼深绿、珊瑚红棕、海星暖棕）；亮面是整块贴纸的硬高光，不是一味柔光。
// 形体一律圆头软管、圆眼小豆眼，族序（圆 / 方 / 伞锥 / 竖长 / 簇 / 尖）原样不动。
//
// 圆头软管：沿中心线定宽成带，两端各补半圆帽。触手、蟹腿、钳臂、珊瑚枝都用它——
// 旧 stroke 的平切口缩到牌面上读成剪断的线头，圆帽才像肉长的。
// wm 是腰上的半宽：不传就线性收放；珊瑚枝传一个更细的腰，根粗、腰收、头再鼓成圆瓣。
function seaCapsule(pts, w0, w1, wm) {
  const n = pts.length;
  const mid = wm === undefined ? (w0 + w1) / 2 : wm;
  const A = [];
  const B = [];
  for (let i = 0; i < n; i += 1) {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(n - 1, i + 1)];
    let dx = b[0] - a[0];
    let dy = b[1] - a[1];
    const d = Math.sqrt(dx * dx + dy * dy) || 1;
    dx /= d; dy /= d;
    const t = i / (n - 1);
    const u = 1 - t;
    const w = u * u * w0 + 2 * u * t * mid + t * t * w1;
    A.push([pts[i][0] + dy * w, pts[i][1] - dx * w]);
    B.push([pts[i][0] - dy * w, pts[i][1] + dx * w]);
  }
  const cap = function (p, q, w) {
    // 从 p 朝远离 q 的方向（a0）扫半圆：端点一侧在 -90°，另一侧在 +90°。
    const a0 = Math.atan2(p[1] - q[1], p[0] - q[0]);
    const out = [];
    for (let j = 1; j < 8; j += 1) {
      const a = a0 - Math.PI / 2 + (j / 8) * Math.PI;
      out.push([p[0] + Math.cos(a) * w, p[1] + Math.sin(a) * w]);
    }
    return out;
  };
  return A.concat(cap(pts[n - 1], pts[n - 2], w1), B.reverse(), cap(pts[0], pts[1], w0));
}

// 一条从 (x,y) 垂下的波浪中心线：len 为长度，drift 为整体偏移，amp 为摆幅，
// 越往下摆得越开；相位错开，并排的触手才不会齐步走。
function seaWiggle(x, y, len, drift, amp, phase, n, cyc) {
  const out = [];
  const m = n || 9;
  const c = cyc || 6.2;
  for (let k = 0; k <= m; k += 1) {
    const t = k / m;
    out.push([x + drift * t + Math.sin(t * c + phase) * amp * (0.35 + t * 0.85), y + t * len]);
  }
  return out;
}

// 海洋 · 0 圆润：河豚。蓝圆身 + 一把斜刺 + 大眼小嘴 + 浅脸粉腮。
function seaPuffer(cv) {
  const line = rgb('#486f82');
  const base = rgb('#94d8ed');
  const light = rgb('#c4ecf8');
  const pale = rgb('#dcf3fd');
  const deep = rgb('#79c7df');
  const spike = rgb('#3a5667');
  const pink = rgb('#f8bcd0');
  const eyeW = rgb('#fffefb');
  const eyeG = rgb('#e8eff2');
  const ink = rgb('#213b47');

  // 一圈细刺：先画，根部让圆身盖住。上下各一弧，左右让开胸鳍。
  const spikes = [
    [-170, 6.2], [-150, 6.8], [-128, 7.2], [-106, 7.4], [-84, 7.3], [-62, 7.0], [-40, 6.6], [-18, 6.0],
    [18, 5.6], [40, 5.8], [62, 6.0], [84, 6.1], [106, 6.1], [128, 6.1], [150, 6.0], [170, 6.0],
  ];
  spikes.forEach(function (s) {
    const a = s[0] * Math.PI / 180;
    const ux = Math.cos(a);
    const uy = Math.sin(a);
    const x0 = 46.8 + ux * 22.2;
    const y0 = 47.0 + uy * 18.6;
    const x1 = 46.8 + ux * (22.2 + s[1]);
    const y1 = 47.0 + uy * (18.6 + s[1] * 0.92);
    fill(cv, stroke([[x0, y0], [(x0 + x1) / 2 + uy * 0.16, (y0 + y1) / 2], [x1, y1]], 0.95, 0.16),
      fade(spike, 0.94), { noEdge: true });
  });

  // 两边胸鳍：小叶片，左鳍略小、右鳍略大略低，鳍面压两道鳍纹。
  const finL = smoothPoly([[27.6, 43.8], [22.4, 44.8], [17.6, 46.6], [14.2, 49.4], [13.2, 52.0], [15.4, 54.4], [19.6, 55.8], [24.0, 56.0], [27.6, 54.4]], 0.2);
  fill(cv, finL, lin(28, 45, 13.4, 55.8, [[0, deep], [0.55, base], [0.9, rgb('#8cd7ec')], [1, base]]),
    { edge: 1.3, edgeColor: line });
  const finR = smoothPoly([[66.2, 43.4], [71.2, 44.2], [75.8, 45.8], [79.0, 48.4], [80.8, 51.2], [80.4, 54.0], [77.8, 55.8], [73.6, 56.4], [68.2, 55.2], [66.0, 52.6]], 0.2);
  fill(cv, finR, lin(66, 45, 80.8, 56, [[0, deep], [0.55, base], [0.9, rgb('#8cd7ec')], [1, base]]),
    { edge: 1.3, edgeColor: line });
  fill(cv, stroke([[21.8, 47.2], [23.2, 50.2], [22.2, 53.2]], 0.5, 0.2), fade(line, 0.3), { noEdge: true });
  fill(cv, stroke([[74.2, 46.8], [73.0, 50.0], [74.0, 53.4]], 0.5, 0.2), fade(line, 0.3), { noEdge: true });

  // 圆身：顶背一抹亮青、四周向边压蓝（参考取样：背顶 #b5effe、侧缘 #6ab7d0）。
  const body = ell(46.8, 47.0, 23.0, 19.2);
  fill(cv, body, rad(43.0, 40.4, 31, 27, [[0, rgb('#a4e3f5')], [0.4, rgb('#8ed5eb')], [0.72, rgb('#7ccae2')], [1, rgb('#6bb8d2')]]),
    { edge: 1.35, edgeColor: line });
  fill(cv, ell(44.2, 31.8, 16.0, 5.4), fade(rgb('#d6f3fd'), 0.42), { noEdge: true, clip: body });
  // 浅脸带：眼下一大片奶蓝，往下更浅。
  fill(cv, ell(46.8, 53.4, 20.6, 10.6),
    rad(43.8, 51.0, 25, 16, [[0, fade(pale, 0.82)], [0.62, fade(pale, 0.6)], [1, fade(pale, 0)]]),
    { noEdge: true, clip: body });
  fill(cv, ell(46.8, 64.4, 15.2, 4.4), fade(deep, 0.18), { noEdge: true, clip: body });
  // 腮红：眼下外侧两抹长粉，和浅脸带融在一起。
  fill(cv, rotEll(29.6, 52.8, 9.2, 3.2, 0.05), rad(29.6, 52.8, 9.4, 4.2, [[0, fade(pink, 0.4)], [0.6, fade(pink, 0.26)], [1, fade(pink, 0)]]), { noEdge: true, clip: body });
  fill(cv, rotEll(63.8, 52.8, 9.2, 3.2, -0.05), rad(63.8, 52.8, 9.4, 4.2, [[0, fade(pink, 0.38)], [0.6, fade(pink, 0.24)], [1, fade(pink, 0)]]), { noEdge: true, clip: body });
  fill(cv, rotEll(31.0, 28.6, 6.4, 2.0, 0.12), fade(deep, 0.34), { noEdge: true, clip: body });
  // 细斑：背上一排淡点、肚上几粒亮点。
  [[33.0, 31.4, 0.7], [38.6, 29.4, 0.55], [43.6, 28.8, 0.6], [52.0, 29.0, 0.55], [57.4, 30.4, 0.65],
   [62.0, 33.2, 0.6], [40.4, 34.0, 0.5], [53.0, 34.2, 0.5], [35.2, 37.6, 0.55]].forEach(function (d) {
    fill(cv, circ(d[0], d[1], d[2]), fade(light, 0.5), { noEdge: true, clip: body });
  });
  [[39.4, 59.4, 1.0], [45.2, 62.2, 0.7], [52.4, 61.0, 0.9], [58.2, 58.4, 0.6], [48.0, 57.4, 0.55]].forEach(function (d) {
    fill(cv, circ(d[0], d[1], d[2]), fade([255, 255, 255, 255], 0.4), { noEdge: true, clip: body });
  });

  // 两眼：亮白眼稍横椭；左眼上睑斜压、瞳压成粗月牙；右眼倒三角瞳上开白点。
  const eyes = [[38.6, 39.6, 7.2, 6.1, 0], [56.6, 39.2, 6.9, 5.95, 1]];
  eyes.forEach(function (e) {
    const ex = e[0];
    const ey = e[1];
    const rx = e[2];
    const ry = e[3];
    const sclera = ell(ex, ey, rx, ry);
    fill(cv, sclera, rad(ex - rx * 0.3, ey - ry * 0.4, rx * 1.5, ry * 1.5, [
      [0, eyeW], [0.66, eyeW], [0.88, eyeG], [1, rgb('#cdd9de')],
    ]), { edge: 1.0, edgeColor: line });
    // 上睑压下的阴影：只压上沿一条。
    fill(cv, ell(ex, ey - ry * 0.74, rx * 0.94, ry * 0.5), fade(line, 0.16), { noEdge: true, clip: sclera });
    // 上睑线：贴着眼白上缘的一道深弧。
    fill(cv, stroke(arc(ex, ey, rx * 0.97, ry * 0.95, Math.PI * 1.08, Math.PI * 1.92, 14), 1.35, 0.55),
      fade(line, 0.96), { noEdge: true });
    if (e[4] === 0) {
      // 左眼：粗月牙瞳，右端厚、左端细，向右下留白。
      fill(cv, stroke(quad([ex - 3.4, ey + 0.24], [ex - 0.5, ey + 2.3], [ex + 3.4, ey + 0.12], 12), 0.66, 2.1),
        ink, { noEdge: true });
      fill(cv, circ(ex + 2.46, ey + 0.0, 1.68), ink, { noEdge: true });
      fill(cv, circ(ex - 0.78, ey - 0.56, 0.7), fade([255, 255, 255, 255], 0.94), { noEdge: true });
      fill(cv, stroke(arc(ex + 0.4, ey + 0.1, rx * 0.8, ry * 0.74, 0.12, 0.82, 8), 0.55, 0.35),
        fade(line, 0.45), { noEdge: true, clip: sclera });
    } else {
      // 右眼：倒三角瞳，上缘两瓣、下尖，开一枚白点。
      fill(cv, smoothPoly([[ex - 2.42, ey - 2.09], [ex, ey - 3.07], [ex + 2.42, ey - 2.09],
        [ex + 1.6, ey + 1.32], [ex, ey + 2.4], [ex - 1.6, ey + 1.32]], 0.32), ink, { noEdge: true });
      fill(cv, circ(ex - 0.72, ey - 1.25, 0.72), fade([255, 255, 255, 255], 0.94), { noEdge: true });
      fill(cv, stroke(arc(ex, ey, rx * 0.84, ry * 0.8, 0.2, Math.PI - 0.2, 10), 0.55, 0.35),
        fade(line, 0.4), { noEdge: true, clip: sclera });
    }
    // 上眼睑外的一小撇皮褶（左眼外侧）
    if (e[4] === 0) {
      fill(cv, stroke(quad([ex - rx - 1.0, ey - ry * 0.55], [ex - rx * 0.6, ey - ry * 1.06], [ex + rx * 0.2, ey - ry * 1.14], 8), 0.65, 0.38),
        fade(line, 0.75), { noEdge: true });
    }
  });

  // 小嘴：眼下正中一道小弧，嘴角略上。
  fill(cv, stroke(quad([45.4, 46.8], [48.4, 49.6], [51.3, 46.6], 14), 0.52, 0.38), fade(rgb('#3f6674'), 0.88), { noEdge: true });

  // 脸上柔光：左眼上方一抹。
  glow(cv, 38.2, 33.0, 9.5, 6.0, [255, 255, 255, 255], 0.26, { clip: body });
}

// 海洋 · 1 方框：螃蟹。宽壳 + 细腿外撇 + 两只 V 口大钳 + 眼柱。
function seaCrab(cv) {
  const line = rgb('#9a5a52');
  const base = rgb('#f99c85');
  const light = rgb('#ffc1af');
  const pale = rgb('#ffd4c7');
  const deep = rgb('#ef8370');
  const claw = rgb('#ef9591');
  const clawHi = rgb('#fcc2ba');
  const clawDe = rgb('#dd7a76');
  const legC = rgb('#f6a29b');
  const legHi = rgb('#fdd0ca');
  const legDe = rgb('#e58b83');
  const cream = rgb('#fceadf');
  const M = function (x) { return 96 - x; };
  const flipPts = function (pts) {
    return pts.map(function (q) { return [M(q[0]), q[1]]; });
  };

  // 六条圆腿：壳下往外撇再弯垂下，带膝弯、圆蹄尖。先画腿，根让壳压住。
  const legs = [
    [[28.8, 42.8], [23.8, 42.2], [19.6, 43.8], [16.0, 46.8], [13.6, 50.4], [12.8, 54.2], [14.0, 57.2]],
    [[29.2, 50.8], [24.2, 51.8], [19.8, 54.6], [16.6, 58.4], [15.2, 62.2], [15.8, 65.2]],
    [[31.2, 58.6], [26.8, 60.6], [23.0, 64.0], [20.6, 67.6], [19.8, 70.6], [21.0, 72.8]],
  ];
  [0, 1].forEach(function (side) {
    legs.forEach(function (pts) {
      const q = side ? flipPts(pts) : pts;
      const a = q[0];
      const b = q[q.length - 1];
      fill(cv, seaCapsule(q, 3.2, 2.7, 2.6),
        lin(a[0], a[1], b[0], b[1], [[0, legDe], [0.34, legC], [0.74, legHi], [1, legC]]),
        { edge: 1.25, edgeColor: line });
      // 腿节上一点高光
      const m = q[Math.floor(q.length * 0.55)];
      fill(cv, rotEll(m[0] - (side ? -0.2 : 0.2), m[1] - 0.5, 0.85, 0.5, 0.9),
        fade(legHi, 0.5), { noEdge: true });
    });
  });

  // 壳：高拱宽鹅卵形，顶缘浅、底缘深，底沿一条浅斑带。
  const shell = curve([
    [48.0, 31.8], [55.2, 32.5], [61.6, 34.9], [66.8, 39.2], [70.2, 44.6], [71.6, 50.6],
    [71.6, 56.0], [69.6, 60.4], [65.2, 63.8], [58.2, 66.0], [48.0, 66.7], [37.8, 66.0],
    [30.8, 63.8], [26.4, 60.4], [24.4, 56.0], [24.4, 50.6], [25.8, 44.6], [29.2, 39.2],
    [34.4, 34.9], [40.8, 32.5],
  ]);
  fill(cv, shell, lin(34.0, 33.0, 62.0, 68.0, [[0, light], [0.26, base], [0.66, base], [0.9, deep], [1, deep]]),
    { edge: 1.45, edgeColor: line });
  fill(cv, ell(42.4, 40.2, 8.6, 4.2), fade(pale, 0.3), { noEdge: true, clip: shell });
  fill(cv, stroke(arc(48.2, 36.6, 15.6, 4.8, 0.3, Math.PI - 0.3, 14), 1.7, 0.55), fade(deep, 0.26), { noEdge: true, clip: shell });
  fill(cv, stroke(arc(48.2, 47.6, 18.2, 11.6, 0.6, Math.PI - 0.6, 18), 2.2, 0.85), fade(pale, 0.26), { noEdge: true, clip: shell });
  [[36.6, 61.8, 0.85], [41.0, 63.3, 0.7], [46.0, 64.1, 0.85], [51.4, 64.1, 0.75], [56.2, 63.2, 0.85],
   [60.4, 61.4, 0.65], [63.4, 58.8, 0.55]].forEach(function (d) {
    fill(cv, circ(d[0], d[1], d[2]), fade(pale, 0.44), { noEdge: true, clip: shell });
  });
  [[39.8, 46.6, 0.6], [45.2, 44.4, 0.5], [52.4, 45.4, 0.6], [57.6, 48.8, 0.55], [43.4, 51.2, 0.5], [61.2, 54.2, 0.5]].forEach(function (d) {
    fill(cv, circ(d[0], d[1], d[2]), fade(deep, 0.24), { noEdge: true, clip: shell });
  });

  // 两只大钳：短臂 → 圆掌 → 下指 → 上指（外上），左钳略高、右钳略低略外。
  [0, 1].forEach(function (side) {
    const ox = side ? 0.2 : 0;
    const oy = side ? 1.4 : 0;
    const P = function (x, y) { return [side ? M(x) + ox : x - ox, y + oy]; };
    const armPts = [[33.6, 42.0], [30.6, 38.8], [28.2, 36.0], [26.2, 33.6]].map(function (q) { return P(q[0], q[1]); });
    fill(cv, seaCapsule(armPts, 2.9, 2.7, 2.6),
      lin(armPts[0][0], armPts[0][1], armPts[3][0], armPts[3][1], [[0, claw], [0.5, clawHi], [1, clawHi]]),
      { edge: 1.3, edgeColor: line });
    // 掌
    const pc = P(24.8, 32.4);
    fill(cv, ell(pc[0], pc[1], 8.4, 8.6), rad(pc[0] - (side ? -2.4 : 2.4), pc[1] - 2.6, 13, 13, [[0, clawHi], [0.36, claw], [0.82, clawDe], [1, clawDe]]),
      { edge: 1.4, edgeColor: line });
    fill(cv, rotEll(pc[0] - (side ? -2.0 : 2.0), pc[1] - 2.4, 2.3, 1.3, side ? 0.5 : -0.5), fade(cream, 0.38), { noEdge: true });
    // 下指（外下，粗圆头）
    const lowPts = [[22.0, 34.6], [17.4, 33.8], [12.8, 33.2]].map(function (q) { return P(q[0], q[1]); });
    fill(cv, seaCapsule(lowPts, 3.9, 5.3, 4.9),
      lin(lowPts[0][0], lowPts[0][1], lowPts[2][0], lowPts[2][1], [[0, claw], [0.55, clawHi], [1, claw]]),
      { edge: 1.35, edgeColor: line });
    const lt = lowPts[2];
    fill(cv, rotEll(lt[0] + (side ? 1.6 : -1.6), lt[1] - 1.6, 1.8, 0.95, side ? 0.3 : -0.3), fade(cream, 0.46), { noEdge: true });
    // 上指（外上，圆头）
    const upPts = [[22.4, 29.4], [18.8, 25.0], [15.4, 21.0]].map(function (q) { return P(q[0], q[1]); });
    fill(cv, seaCapsule(upPts, 3.9, 5.0, 5.2),
      lin(upPts[0][0], upPts[0][1], upPts[2][0], upPts[2][1], [[0, claw], [0.55, clawHi], [1, claw]]),
      { edge: 1.35, edgeColor: line });
    const ut = upPts[2];
    fill(cv, rotEll(ut[0] + (side ? 1.5 : -1.5), ut[1] - 1.6, 1.8, 0.95, side ? 0.6 : -0.6), fade(cream, 0.5), { noEdge: true });
    // 钳口一道浅缝（只压在上指根内侧，不横穿两指）
    const cr = P(20.4, 29.4);
    fill(cv, stroke([[cr[0] + (side ? 1.8 : -1.8), cr[1] - 1.4], [cr[0], cr[1] - 0.2], [cr[0] + (side ? 1.4 : -1.4), cr[1] + 1.2]], 0.5, 0.28),
      fade(clawDe, 0.6), { noEdge: true });
  });

  // 眼柱：两根细深色柱，顶着奶白圆环眼。
  [[37.6, 25.8, 38.2, 32.4], [53.1, 25.6, 53.8, 32.4]].forEach(function (e) {
    const sx = e[0];
    const sy = e[1];
    const bx = e[2];
    const stalk = [[bx, e[3]], [bx + (sx - bx) * 0.5, (e[3] + sy + 2.6) / 2], [sx, sy + 2.4]];
    fill(cv, seaCapsule(stalk, 0.7, 0.64, 0.66),
      lin(0, 33, 0, 28, [[0, clawDe], [0.5, cream], [1, rgb('#fff6ee')]]),
      { edge: 0.95, edgeColor: line, forceEdge: true });
    fill(cv, ell(sx, sy, 3.75, 3.5), rad(sx - 1.0, sy - 1.1, 5.8, 5.6, [[0, rgb('#f7fafb')], [0.55, rgb('#e8eef1')], [1, rgb('#d0dce2')]]),
      { edge: 1.28, edgeColor: line, forceEdge: true });
    fill(cv, stroke(arc(sx, sy, 2.6, 2.45, 0.55, Math.PI - 0.55, 10), 0.42, 0.26), fade(rgb('#c3ced4'), 0.32), { noEdge: true });
    fill(cv, circ(sx - 1.0, sy - 1.0, 0.7), fade([255, 255, 255, 255], 0.95), { noEdge: true });
  });
}

// 海洋 · 2 伞锥：水母。平底宽伞盖 + 七条细长粉触手 + 豆眼 ω 嘴。
function seaJelly(cv) {
  const line = rgb('#7d5766');
  const base = rgb('#f9b3c7');
  const light = rgb('#fdd2de');
  const deep = rgb('#f3a4bb');
  const dker = rgb('#e796ae');
  const tent = rgb('#fbc9d7');
  const tentDe = rgb('#eea8bd');
  const ink = rgb('#6b3848');
  const tline = rgb('#82596a');

  // 七条触手：用波浪中心线生成（根让伞盖下缘压住），顺着伞沿摊开、各自摇晃。
  const arms = [
    [24.4, 25.2, -2.4, 2.3, 1.5, 4.8],
    [32.0, 33.4, 2.2, 1.9, 1.2, 5.2],
    [39.4, 35.0, 2.4, 1.8, 1.2, 5.0],
    [46.8, 28.6, 1.0, 1.5, 1.9, 5.2],
    [54.0, 26.6, 0.4, 1.4, 3.4, 5.4],
    [61.0, 31.0, 2.0, 1.7, 2.4, 5.0],
    [68.4, 34.2, 1.6, 2.6, -0.85, 4.8],
  ];
  arms.forEach(function (a) {
    const pts = seaWiggle(a[0], 45.0, a[1], a[2], a[3], a[4], 13, a[5]);
    const tipX = a[0] + a[2];
    const tipY = 45.0 + a[1];
    fill(cv, seaCapsule(pts, 1.26, 1.06, 1.18),
      lin(a[0], 45.0, tipX, tipY, [[0, tentDe], [0.26, tent], [0.6, rgb('#fcdce6')], [0.86, rgb('#fde8ef')], [1, tent]]),
      { edge: 1.0, edgeColor: tline, forceEdge: true });
    fill(cv, stroke(pts, 0.36, 0.26), fade([255, 255, 255, 255], 0.26), { noEdge: true });
  });

  // 伞盖：宽圆顶、下缘平底带小波边，两角圆收。
  const cap = curve([
    [46.8, 14.4], [53.0, 15.0], [59.6, 17.8], [65.2, 22.0], [69.8, 27.2], [72.8, 33.0],
    [74.0, 38.2], [74.0, 41.8], [72.8, 44.8], [70.4, 46.9],
    [67.0, 46.2], [64.0, 48.9], [60.0, 47.2], [56.0, 49.2], [52.0, 48.0],
    [48.0, 49.3], [43.8, 48.0], [39.6, 49.2], [35.4, 47.8], [31.6, 49.1],
    [27.6, 48.0], [23.8, 47.0], [20.6, 44.4], [19.4, 40.4], [19.4, 35.0],
    [21.6, 29.4], [25.0, 24.2], [29.8, 19.6], [35.8, 15.8], [41.8, 14.4],
  ]);
  fill(cv, cap, lin(20, 26, 76, 44, [[0, light], [0.42, base], [0.8, deep], [1, rgb('#ec9cb5')]]),
    { edge: 1.3, edgeColor: line });
  // 下缘一道压深、左下角回亮。
  fill(cv, ell(47.4, 46.8, 25.4, 3.2), fade(dker, 0.32), { noEdge: true, clip: cap });
  fill(cv, ell(30.4, 42.6, 8.6, 5.4), rad(30.4, 42.6, 9.4, 6.2, [[0, fade(light, 0.56)], [0.6, fade(light, 0.26)], [1, fade(light, 0)]]),
    { noEdge: true, clip: cap });
  // 细斑：粉色深浅小点
  [[31.4, 20.8, 0.65], [43.6, 16.6, 0.55], [54.0, 19.4, 0.6], [62.4, 24.0, 0.55], [65.4, 31.0, 0.5],
   [28.4, 31.0, 0.6], [34.0, 37.4, 0.5], [66.6, 40.0, 0.5], [54.2, 43.0, 0.45], [41.4, 45.2, 0.5],
   [30.8, 41.0, 0.5], [58.0, 22.8, 0.45], [48.6, 33.4, 0.45]].forEach(function (d) {
    fill(cv, circ(d[0], d[1], d[2]), fade(light, 0.44), { noEdge: true, clip: cap });
  });
  [[57.2, 35.0, 0.5], [44.0, 41.4, 0.5], [63.8, 45.2, 0.5], [36.0, 41.6, 0.45]].forEach(function (d) {
    fill(cv, circ(d[0], d[1], d[2]), fade(dker, 0.34), { noEdge: true, clip: cap });
  });

  // 脸：两粒深豆眼（内里一点米色反光）、淡腮、小 ω 嘴。
  [[36.4, 35.4, 2.5, 2.25], [58.2, 34.6, 2.15, 2.0]].forEach(function (e) {
    fill(cv, ell(e[0], e[1], e[2], e[3]), ink, { noEdge: true });
    fill(cv, circ(e[0] - e[2] * 0.35, e[1] - e[3] * 0.35, e[2] * 0.27), fade([255, 255, 255, 255], 0.9), { noEdge: true });
  });
  fill(cv, ell(32.8, 39.4, 3.0, 1.5), fade(rgb('#ee9bb2'), 0.16), { noEdge: true, clip: cap });
  fill(cv, ell(62.8, 39.0, 2.8, 1.4), fade(rgb('#ee9bb2'), 0.14), { noEdge: true, clip: cap });
  const m1 = quad([45.7, 36.4], [46.5, 39.4], [48.35, 37.5], 10);
  const m2 = quad([48.35, 37.5], [50.2, 39.4], [51.1, 36.4], 10);
  fill(cv, stroke(m1.concat(m2.slice(1)), 0.62, 0.48), fade(rgb('#723d4f'), 0.95), { noEdge: true });

  // 高光：左上大椭圆软光 + 核；下缘左右两粒圆珠光。
  fill(cv, rotEll(37.4, 21.6, 5.4, 2.7, -0.5), fade([255, 255, 255, 255], 0.44), { noEdge: true, clip: cap });
  fill(cv, rotEll(37.0, 20.8, 3.0, 1.3, -0.5), fade([255, 255, 255, 255], 0.74), { noEdge: true, clip: cap });
  fill(cv, circ(39.4, 28.2, 0.62), fade([255, 255, 255, 255], 0.5), { noEdge: true, clip: cap });
  fill(cv, circ(29.6, 43.2, 1.35), fade([255, 255, 255, 255], 0.6), { noEdge: true, clip: cap });
  fill(cv, circ(62.2, 42.6, 1.0), fade([255, 255, 255, 255], 0.48), { noEdge: true, clip: cap });
  glow(cv, 34.8, 25.6, 12, 9, [255, 255, 255, 255], 0.2, { clip: cap });
}

// 海洋 · 3 竖长：鱿鱼（八爪鱼）。薄荷青圆顶尖帽 + 两粒蓝灰豆眼 + 六条触手（左外卷钩、左中垂、内侧斜片、中垂大球尾、右中 S 卷、右外大球尾）。
function seaSquid(cv) {
  const line = rgb('#5d8788');
  const base = rgb('#a8e2e2');
  const light = rgb('#c6f1ee');
  const deep = rgb('#95d8d8');
  const dker = rgb('#84cfd0');
  const ink = rgb('#3f6a80');
  const inkMid = rgb('#6696aa');
  const tent = rgb('#9adfd8');
  const tentDe = rgb('#88d3cd');
  const tentHi = rgb('#ecfdf9');
  const white = rgb('#f6fffd');

  // 左外卷钩：细茎斜撇出去，兜底回卷成一个圆钩，尾端收在钩心偏右。
  const armL = curve([
    [25.0, 53.0], [24.4, 57.0], [23.7, 60.5], [22.7, 63.6], [21.4, 66.2],
    [19.0, 67.2], [16.6, 67.4], [14.8, 68.6], [13.6, 70.6], [13.2, 73.0],
    [13.4, 75.2], [14.2, 77.0], [15.6, 78.4], [17.8, 79.2], [20.0, 79.5],
    [21.8, 78.8], [22.8, 77.0], [22.4, 75.6], [20.8, 74.2], [19.4, 73.0],
    [19.9, 71.2], [21.3, 69.6], [22.8, 67.0], [24.4, 63.5], [26.2, 59.0],
    [27.8, 53.0],
  ]);
  fill(cv, armL, lin(22, 55, 14, 80, [[0, tentDe], [0.3, tent], [0.62, light], [0.84, tent], [1, rgb('#8fd8d3')]]),
    { edge: 0.92, edgeColor: line });
  fill(cv, stroke([[15.4, 70.6], [14.8, 72.8], [14.8, 75.0], [15.6, 76.8], [17.4, 78.2]], 1.05, 0.42),
    fade(tentHi, 0.85), { noEdge: true });
  fill(cv, stroke([[22.4, 58.4], [21.6, 62.0], [20.6, 64.8]], 1.0, 0.5), fade(tentHi, 0.7), { noEdge: true });

  // 左中垂：细茎略向左弯，垂到左下收一个圆头小脚。
  const armML = curve([
    [29.4, 53.0], [28.8, 58.0], [28.0, 62.6], [27.2, 67.0], [25.8, 70.4],
    [24.8, 73.0], [25.0, 75.2], [25.6, 77.2], [27.0, 78.8], [28.4, 80.8],
    [29.9, 82.0], [31.3, 82.8], [32.7, 82.3], [34.5, 81.7], [36.0, 80.7],
    [35.6, 79.9], [33.4, 79.2], [31.6, 78.8], [31.0, 77.6], [32.0, 76.4],
    [31.0, 74.4], [31.0, 71.2], [31.6, 67.0], [32.0, 61.0], [32.6, 53.0],
  ]);
  fill(cv, armML, lin(30, 55, 30, 83, [[0, dker], [0.3, tent], [0.66, light], [0.86, rgb('#a8e6df')], [1, tent]]),
    { edge: 0.92, edgeColor: line });
  fill(cv, stroke([[29.8, 58.6], [29.0, 64.4], [28.2, 69.4], [27.2, 74.0], [27.6, 77.6]], 1.05, 0.5),
    fade(tentHi, 0.82), { noEdge: true });
  fill(cv, rotEll(31.4, 80.2, 1.9, 1.15, -0.5), fade(white, 0.82), { noEdge: true });

  // 内侧斜片：藏在中垂大尾左肩后的一截细触手，从帽底斜垂下来没入大尾。
  const armS = curve([
    [35.0, 53.0], [34.6, 58.0], [34.3, 63.0], [34.3, 68.0], [34.6, 72.4],
    [35.4, 76.2], [36.6, 79.4], [38.2, 81.4], [40.2, 81.2], [40.7, 78.4],
    [40.3, 74.0], [39.9, 69.0], [39.7, 63.0], [39.7, 58.0], [39.9, 53.0],
  ]);
  fill(cv, armS, lin(36, 55, 38, 82, [[0, dker], [0.4, tent], [0.75, light], [1, rgb('#8ed6d0')]]),
    { edge: 0.88, edgeColor: line });
  fill(cv, stroke([[37.0, 59.0], [36.8, 65.0], [36.8, 71.0], [37.3, 76.0]], 0.95, 0.45),
    fade(tentHi, 0.62), { noEdge: true });

  // 右外大卷：粗茎从帽右肩顺势斜下，甩向右侧盘一颗大圆球，球尖微翘。
  const armR = curve([
    [58.8, 53.0], [58.5, 57.0], [59.0, 61.0], [60.1, 64.6], [61.3, 68.0],
    [62.5, 71.2], [63.8, 73.8], [65.2, 75.2], [67.4, 75.8], [70.6, 76.4],
    [73.8, 77.6], [76.6, 77.8], [79.0, 76.8], [81.2, 75.2], [83.0, 73.4],
    [84.4, 71.0], [84.6, 68.4], [84.0, 66.0], [82.2, 64.5], [80.0, 63.5],
    [77.2, 62.9], [74.8, 62.8], [72.6, 63.4], [70.8, 63.6], [70.6, 60.6],
    [70.6, 57.0], [69.4, 53.0],
  ]);
  fill(cv, armR, lin(62, 55, 80, 78, [[0, dker], [0.26, tent], [0.52, light], [0.76, rgb('#b4ece6')], [1, tent]]),
    { edge: 0.94, edgeColor: line });
  fill(cv, stroke([[64.2, 58.4], [65.8, 62.8], [68.0, 67.0], [70.6, 70.4]], 1.2, 0.55),
    fade(tentHi, 0.82), { noEdge: true });
  fill(cv, rotEll(76.6, 66.8, 2.6, 1.2, -0.42), fade(tentHi, 0.72), { noEdge: true });
  fill(cv, rotEll(76.2, 66.4, 1.4, 0.66, -0.42), fade(white, 0.88), { noEdge: true });

  // 右中 S 卷：细茎略向左收再往下拐向右侧，尾端横卧一颗圆球。
  const armMR = curve([
    [49.4, 53.0], [49.2, 57.0], [49.2, 61.0], [50.2, 65.2], [51.0, 68.6],
    [52.2, 71.4], [53.6, 73.8], [55.0, 75.8], [57.0, 77.4], [58.6, 78.8],
    [59.6, 80.4], [60.8, 81.6], [62.5, 82.3], [64.8, 82.4], [67.2, 81.6],
    [69.2, 79.9], [69.8, 77.6], [69.4, 76.4], [68.2, 75.7], [66.0, 75.6],
    [63.3, 75.8], [60.8, 76.0], [58.8, 75.2], [57.4, 73.0], [55.6, 71.4],
    [53.8, 69.4], [52.8, 65.8], [52.8, 61.0], [53.2, 57.0], [53.8, 53.0],
  ]);
  fill(cv, armMR, lin(54, 55, 62, 82, [[0, dker], [0.3, tent], [0.62, light], [0.86, rgb('#b0ebe4')], [1, tent]]),
    { edge: 0.92, edgeColor: line });
  fill(cv, stroke([[52.6, 59.4], [52.9, 64.0], [53.2, 68.6], [53.6, 72.0], [54.8, 74.6]], 1.0, 0.48),
    fade(tentHi, 0.82), { noEdge: true });
  fill(cv, rotEll(63.4, 78.4, 1.9, 0.95, -0.18), fade(tentHi, 0.66), { noEdge: true });

  // 中垂大尾：宽根收腰，垂到最下撑一颗大圆球，压住左右相邻的触手。
  const armC = curve([
    [40.8, 53.0], [40.6, 57.0], [41.0, 61.0], [42.6, 66.6], [44.2, 71.4],
    [45.2, 74.8], [45.0, 77.0], [45.6, 78.8], [43.2, 79.6], [40.8, 81.0],
    [39.2, 83.2], [39.4, 85.6], [40.8, 87.8], [43.2, 89.4], [46.0, 90.1],
    [49.4, 89.8], [52.0, 88.0], [53.6, 85.6], [53.9, 83.0], [53.0, 80.8],
    [51.2, 79.2], [49.0, 77.8], [47.9, 73.6], [47.3, 68.0], [48.0, 62.0],
    [49.4, 57.0], [49.6, 53.0],
  ]);
  fill(cv, armC, lin(42, 54, 47, 90, [[0, rgb('#86d2cc')], [0.28, tent], [0.62, light], [0.84, rgb('#b0ebe4')], [1, rgb('#9adfd9')]]),
    { edge: 0.95, edgeColor: line });
  fill(cv, stroke([[43.4, 58.6], [43.6, 64.6], [44.4, 70.4], [45.8, 75.2]], 1.2, 0.56),
    fade(tentHi, 0.85), { noEdge: true });
  fill(cv, rotEll(44.2, 83.0, 2.9, 1.6, -0.5), fade(tentHi, 0.72), { noEdge: true });
  fill(cv, rotEll(43.7, 82.5, 1.6, 0.8, -0.5), fade(white, 0.9), { noEdge: true });

  // 圆顶尖帽：上收成尖、两颊放宽，右颊兜得比左颊更满，底缘一道平缓下弧（落到 y≈59 盖住触手根）。
  const bell = curve([
    [44.9, 4.0], [46.6, 4.2], [48.0, 4.9], [49.8, 6.2], [52.0, 8.0],
    [55.0, 10.2], [57.8, 12.6], [61.4, 14.8], [64.4, 17.0], [67.0, 19.4],
    [69.2, 22.2], [70.8, 25.6], [72.4, 29.0], [73.4, 32.0], [74.4, 35.0],
    [75.4, 38.0], [75.5, 41.0], [75.5, 44.0], [75.5, 47.0], [73.4, 50.0],
    [71.6, 53.0], [69.8, 56.0], [67.4, 57.6], [64.0, 58.6], [60.0, 59.2],
    [55.4, 59.6], [50.5, 59.7], [45.5, 59.7], [40.2, 59.5], [35.8, 59.0],
    [31.6, 58.2], [27.8, 57.1], [25.2, 55.4], [21.4, 53.6], [18.8, 51.2],
    [16.4, 48.6], [15.2, 45.6], [15.2, 42.8], [15.1, 39.8], [15.5, 36.8],
    [16.4, 33.8], [17.6, 31.0], [19.0, 28.2], [20.7, 25.6], [22.6, 23.0],
    [24.8, 20.4], [27.2, 17.9], [29.8, 15.4], [32.6, 13.0], [35.4, 10.8],
    [38.2, 8.8], [40.8, 7.0], [43.2, 4.9],
  ]);
  fill(cv, bell, rad(38.0, 25.0, 42, 38, [[0, rgb('#bcefec')], [0.48, base], [0.84, rgb('#a0dfe0')], [1, rgb('#98dadb')]]),
    { edge: 0.95, edgeColor: line });
  // 底缘一道青影、右下压一点深，左下与右颊各一片柔光，让圆帽有体积。
  fill(cv, ell(45.4, 56.6, 26.0, 2.6), fade(dker, 0.22), { noEdge: true, clip: bell });
  fill(cv, rotEll(71.8, 48.0, 4.2, 9.0, 0.22), fade(deep, 0.18), { noEdge: true, clip: bell });
  fill(cv, rotEll(29.8, 51.4, 9.0, 1.7, -0.2), fade(light, 0.24), { noEdge: true, clip: bell });
  fill(cv, stroke([[16.9, 46.6], [18.7, 50.2], [21.9, 52.8], [26.2, 54.6], [31.2, 55.6]], 1.6, 0.8),
    fade(light, 0.4), { noEdge: true, clip: bell });
  fill(cv, stroke([[32.4, 12.2], [27.6, 17.4], [23.6, 23.4], [20.8, 29.8], [18.8, 36.4], [17.6, 42.8]], 2.2, 1.2),
    fade(rgb('#e3f8f5'), 0.34), { noEdge: true, clip: bell });
  // 帽顶左坡一道顺坡斜长高光（上宽下收，略弯），加一个小亮耳。
  fill(cv, stroke([[39.0, 9.6], [38.7, 12.6], [37.8, 16.0], [36.0, 19.2], [33.8, 22.4], [32.0, 25.4]], 2.9, 1.5),
    fade(white, 0.82), { noEdge: true, clip: bell });
  fill(cv, rotEll(40.3, 10.6, 1.2, 0.75, -0.6), fade(white, 0.75), { noEdge: true, clip: bell });
  fill(cv, stroke([[32.2, 23.0], [31.4, 26.0], [31.4, 28.4]], 0.9, 0.4), fade(white, 0.3), { noEdge: true, clip: bell });
  glow(cv, 40.0, 18.6, 13, 11, [240, 255, 252, 255], 0.2, { clip: bell });

  // 脸：两粒蓝灰豆眼（柔边，深瞳偏上）+ 正中一点小圆嘴。
  [[34.3, 40.4, 2.55], [58.5, 40.4, 2.55]].forEach(function (e) {
    const ex = e[0];
    const ey = e[1];
    const r = e[2];
    fill(cv, circ(ex, ey, r + 0.95), fade(rgb('#557d95'), 0.34), { noEdge: true });
    fill(cv, circ(ex, ey, r), rad(ex - 0.8, ey - 0.8, r * 2.2, r * 2.2, [[0, ink], [0.55, rgb('#4d7d93')], [1, inkMid]]),
      { noEdge: true });
  });
  fill(cv, circ(46.2, 45.6, 1.05), fade(rgb('#4c7f8f'), 0.95), { noEdge: true });
}

// 海洋 · 4 成簇：珊瑚。七枝连体珊瑚：球头细颈的圆头枝 + 收腰的肉座 + 小圆墩。
function seaCoral(cv) {
  const line = rgb('#9c5b51');
  const base = rgb('#f7a189');
  const light = rgb('#fec5b0');
  const deep = rgb('#ef917e');
  const dker = rgb('#e18070');
  const hi = rgb('#fff3ea');

  // 高光：圆头上一大一小两枚奶油柔光。
  function shine(poly, tx, ty, w, ang) {
    fill(cv, rotEll(tx - w * 0.2, ty - w * 0.26, w * 0.62, w * 0.38, ang), fade(hi, 0.4), { noEdge: true, clip: poly });
    fill(cv, rotEll(tx - w * 0.32, ty - w * 0.4, w * 0.26, w * 0.14, ang), fade([255, 252, 247, 255], 0.44), { noEdge: true, clip: poly });
  }

  // 后层小枝：中顶最高，左上、右上两枝细颈圆头。
  const branches = [
    { tip: [48.2, 20.6], pts: [[48.4, 52.0], [48.2, 44.0], [48.4, 36.0], [48.2, 28.0], [48.2, 20.6]], w0: 7.2, wm: 7.0, w1: 9.2 },
    { tip: [27.6, 25.4], pts: [[39.4, 46.0], [36.2, 40.6], [32.8, 35.2], [29.8, 30.0], [27.6, 25.4]], w0: 4.8, wm: 4.9, w1: 7.4 },
    { tip: [71.6, 29.2], pts: [[57.8, 45.6], [61.4, 40.2], [65.0, 35.4], [68.4, 31.8], [71.6, 29.2]], w0: 4.8, wm: 4.9, w1: 7.4 },
  ];
  branches.forEach(function (b) {
    const poly = seaCapsule(b.pts, b.w0, b.w1, b.wm);
    const r = b.pts[0];
    fill(cv, poly, lin(b.tip[0], b.tip[1], r[0], r[1], [[0, light], [0.4, base], [0.82, deep], [1, deep]]),
      { edge: 1.3, edgeColor: line });
    const prev = b.pts[b.pts.length - 2];
    shine(poly, b.tip[0], b.tip[1], b.w1, Math.atan2(b.tip[1] - prev[1], b.tip[0] - prev[0]));
  });

  // 左右大横枝：粗头细颈，往内收成手臂的根（根让肉座盖住）。
  const arms = [
    { tip: [17.2, 46.8], pts: [[34.2, 55.4], [29.2, 52.2], [24.2, 49.0], [20.2, 47.4], [17.2, 46.8]], w0: 6.0, wm: 6.6, w1: 8.8 },
    { tip: [77.6, 47.0], pts: [[60.8, 55.4], [66.0, 52.2], [71.2, 49.2], [75.0, 47.6], [77.6, 47.0]], w0: 6.0, wm: 6.6, w1: 8.4 },
  ];
  arms.forEach(function (b) {
    const poly = seaCapsule(b.pts, b.w0, b.w1, b.wm);
    const r = b.pts[0];
    fill(cv, poly, lin(b.tip[0], b.tip[1], r[0], r[1], [[0, light], [0.42, base], [0.84, deep], [1, deep]]),
      { edge: 1.3, edgeColor: line });
    shine(poly, b.tip[0], b.tip[1], b.w1, 0.28);
  });

  // 枝根交界处的压暗：中枝、左枝、右枝根部各一抹。
  fill(cv, ell(48.2, 45.4, 6.2, 2.6), fade(dker, 0.2), { noEdge: true });
  fill(cv, rotEll(35.2, 42.6, 5.4, 2.4, -0.7), fade(dker, 0.18), { noEdge: true });
  fill(cv, rotEll(61.6, 43.2, 5.2, 2.4, 0.7), fade(dker, 0.18), { noEdge: true });

  // 肉座：一整块连体肉，左肩顺大枝头下沿斜溜到墩上、右肩对称，中间收成短干。
  // 先铺面（无描边，盖住各枝根的描边），再只补左右两条外缘分水线。
  const belly = curve([
    [11.0, 52.2], [13.2, 55.2], [16.6, 58.0], [21.6, 61.6], [28.4, 65.6], [36.4, 68.8],
    [42.2, 71.6], [48.4, 72.8], [54.8, 71.9], [60.6, 69.4], [65.2, 66.2], [70.4, 62.0],
    [75.4, 58.2], [79.6, 55.0], [82.0, 51.8], [78.6, 47.2], [66.0, 46.0], [56.0, 47.6],
    [48.4, 48.6], [40.0, 47.6], [30.0, 46.0], [16.0, 47.2],
  ]);
  fill(cv, belly, lin(48.4, 47, 48.4, 74, [[0, base], [0.32, base], [0.62, deep], [0.9, dker], [1, dker]]),
    { noEdge: true });
  // 外缘分水线：左从大枝头下沿顺下去，右从大枝头下沿顺下去。
  fill(cv, stroke([[11.8, 52.4], [13.6, 54.8], [16.6, 57.2], [19.0, 59.4], [21.6, 61.6], [25.0, 63.8],
    [28.2, 66.0], [34.0, 68.2], [38.0, 70.4]], 1.5, 1.35), line, { noEdge: true });
  fill(cv, stroke([[80.2, 52.2], [78.4, 54.6], [75.6, 57.2], [73.2, 59.4], [70.6, 61.6], [67.2, 63.8],
    [64.0, 66.0], [60.2, 68.2], [56.6, 70.4]], 1.5, 1.35), line, { noEdge: true });
  // 肉座明暗：左肩头下沿压深、中段一片软光、腰底压深。
  fill(cv, rotEll(34.6, 58.6, 8.4, 3.0, 0.62), fade(light, 0.4), { noEdge: true, clip: belly });
  fill(cv, rotEll(62.6, 58.4, 8.0, 2.9, -0.62), fade(light, 0.36), { noEdge: true, clip: belly });
  fill(cv, rotEll(35.4, 55.4, 6.0, 2.2, 0.55), fade(dker, 0.26), { noEdge: true, clip: belly });
  fill(cv, rotEll(62.2, 55.2, 5.8, 2.1, -0.55), fade(dker, 0.26), { noEdge: true, clip: belly });
  fill(cv, ell(48.4, 56.4, 16.0, 3.4), fade(light, 0.3), { noEdge: true, clip: belly });
  fill(cv, ell(48.4, 70.6, 18.0, 4.2), fade(dker, 0.34), { noEdge: true, clip: belly });
  [[38.6, 52.4, 1.2], [42.2, 58.2, 0.9], [54.8, 58.6, 0.9], [58.0, 52.6, 1.1]].forEach(function (p) {
    fill(cv, ell(p[0], p[1], p[2], p[2] * 0.7), fade(dker, 0.2), { noEdge: true, clip: belly });
  });

  // 前右小枝：斜向右上的小圆头（根也被肉座压住）。
  const r4 = { tip: [67.2, 44.2], pts: [[61.6, 60.4], [62.6, 54.8], [64.4, 49.2], [67.2, 44.2]], w0: 5.8, wm: 5.5, w1: 6.4 };
  const r4p = seaCapsule(r4.pts, r4.w0, r4.w1, r4.wm);
  fill(cv, r4p, lin(67.2, 44.2, 61.6, 60.4, [[0, light], [0.42, base], [0.84, deep], [1, deep]]), { edge: 1.3, edgeColor: line });
  shine(r4p, r4.tip[0], r4.tip[1], r4.w1, 1.15);

  // 前中圆团：斜蛋形，盖在肉座与中枝根前面；大高光。
  const egg = rotEll(52.4, 54.2, 7.3, 8.9, -0.08);
  fill(cv, egg, rad(49.8, 50.4, 12, 13, [[0, light], [0.34, base], [0.78, deep], [1, dker]]),
    { edge: 1.3, edgeColor: line });
  fill(cv, rotEll(50.4, 51.0, 3.8, 2.3, -0.28), fade(hi, 0.36), { noEdge: true, clip: egg });
  fill(cv, rotEll(50.0, 50.4, 2.1, 1.05, -0.28), fade([255, 252, 247, 255], 0.56), { noEdge: true, clip: egg });
  fill(cv, ell(55.4, 59.6, 3.2, 1.8), fade(dker, 0.28), { noEdge: true, clip: egg });

  // 底墩：矮圆盘，上亮下深，顶心一点硬光，底一道弧影。
  const ped = ell(49.2, 77.0, 17.8, 5.0);
  fill(cv, ped, lin(49.2, 71.7, 49.2, 82.3, [[0, light], [0.3, base], [0.68, deep], [1, dker]]),
    { edge: 1.35, edgeColor: line });
  fill(cv, rotEll(43.4, 74.6, 5.0, 1.55, -0.05), fade(hi, 0.4), { noEdge: true, clip: ped });
  fill(cv, rotEll(42.8, 74.2, 2.7, 0.75, -0.05), fade([255, 252, 247, 255], 0.6), { noEdge: true, clip: ped });
  fill(cv, stroke(arc(49.2, 75.4, 15.6, 4.5, 0.5, Math.PI - 0.5, 14), 1.3, 0.6), fade(dker, 0.5), { noEdge: true, clip: ped });
}

// 海洋 · 5 带尖：海星。胖软五角小饼干：浅奶油心 + 金橙边 + 一排奶点 + 一粒褐点。
function seaStar(cv) {
  const line = rgb('#8d6039');
  const base = rgb('#f9e2aa');
  const cream = rgb('#fff8e4');
  const deep = rgb('#f4d998');
  const rim = rgb('#edc987');
  const dker = rgb('#e2b972');
  const dot = rgb('#96764a');

  const outline = curve([
    [45.2, 20.2], [48.6, 20.8], [51.6, 23.6], [53.8, 28.0], [55.4, 31.8], [57.2, 34.6], [59.8, 36.2],
    [63.2, 37.0], [67.4, 38.0], [71.2, 39.6], [74.2, 41.6], [76.2, 45.0],
    [75.6, 47.4], [73.4, 49.8], [70.8, 52.2], [69.0, 54.8], [67.9, 57.8], [67.4, 60.6],
    [68.3, 63.4], [69.4, 66.4], [69.4, 69.6], [68.4, 72.6], [66.2, 75.0], [62.8, 76.4],
    [59.2, 76.0], [56.6, 73.6], [54.2, 71.0], [51.8, 69.2], [49.2, 68.6],
    [46.6, 69.4], [43.8, 71.2], [41.4, 73.4], [38.8, 75.8], [35.6, 77.0], [32.4, 76.6],
    [29.6, 74.8], [27.6, 72.0], [25.6, 69.0], [25.0, 65.6],
    [25.0, 62.2], [25.2, 59.4], [24.2, 57.0], [22.6, 54.6], [20.4, 52.0], [17.8, 49.6],
    [15.8, 47.0], [14.8, 44.4],
    [16.4, 42.2], [19.6, 40.2], [23.6, 38.4], [28.0, 37.0], [31.8, 35.4], [34.4, 33.6],
    [35.8, 31.0], [37.0, 28.2], [38.8, 25.0], [41.0, 22.2], [43.0, 20.6],
  ]);
  fill(cv, outline, rad(43.4, 41.6, 36, 31, [[0, base], [0.42, base], [0.74, deep], [0.92, rim], [1, rgb('#e6bf76')]]),
    { edge: 1.0, edgeColor: line });
  // 心浅边暖：左上一片淡奶油、底缘与右侧压金橙、左尖边也压一点。
  [[30.0, 44.6, 7.6, 4.4, -0.12, 0.4], [40.8, 46.0, 5.6, 3.6, 0.05, 0.34], [62.6, 44.8, 8.0, 4.6, -0.1, 0.4],
   [40.4, 59.6, 5.6, 3.6, 0.3, 0.34], [55.0, 60.6, 5.4, 3.4, -0.28, 0.32], [45.4, 31.6, 3.0, 5.6, 0.12, 0.32],
   [33.8, 67.0, 4.8, 2.8, 0.24, 0.34], [53.0, 68.4, 4.2, 2.6, -0.2, 0.24]].forEach(function (h) {
    fill(cv, rotEll(h[0], h[1], h[2], h[3], h[4]), fade(rgb('#fff8e4'), h[5]), { noEdge: true, clip: outline });
  });
  [[44.0, 55.2, 4.4, 2.3, 0.1], [56.2, 41.8, 3.4, 2.0, -0.2], [34.6, 54.2, 3.2, 2.1, 0.3], [53.0, 67.8, 4.0, 2.1, 0.1],
   [65.4, 52.4, 2.6, 2.0, -0.3], [31.0, 40.0, 2.6, 1.8, 0.3]].forEach(function (h) {
    fill(cv, rotEll(h[0], h[1], h[2], h[3], h[4]), fade(dker, 0.14), { noEdge: true, clip: outline });
  });
  fill(cv, ell(48.6, 73.6, 21.4, 8.4), fade(rim, 0.28), { noEdge: true, clip: outline });
  fill(cv, ell(70.4, 45.0, 7.6, 4.8), fade(rim, 0.24), { noEdge: true, clip: outline });
  fill(cv, ell(18.4, 44.8, 4.8, 3.4), fade(rim, 0.22), { noEdge: true, clip: outline });
  fill(cv, ell(47.8, 24.0, 3.6, 2.6), fade(deep, 0.28), { noEdge: true, clip: outline });
  // 细斑：饼干面一点烘烤斑
  [[37.4, 33.4, 0.7], [51.6, 35.4, 0.6], [60.2, 50.4, 0.65], [34.6, 53.8, 0.6], [45.0, 65.6, 0.6],
   [59.6, 70.8, 0.55], [33.2, 72.0, 0.55], [67.4, 63.6, 0.5], [28.4, 61.2, 0.5]].forEach(function (d) {
    fill(cv, circ(d[0], d[1], d[2]), fade(dker, 0.24), { noEdge: true, clip: outline });
  });

  // 奶点：横排三枚（左中右）+ 下排两枚 + 顶上一竖 + 左腿一小点，外软里亮。
  const spots = [
    [29.4, 45.6, 5.4, 2.2, -0.08, 0.38],
    [40.6, 46.2, 4.6, 2.0, 0.04, 0.32],
    [62.0, 45.2, 5.4, 2.2, -0.08, 0.38],
    [40.2, 59.4, 4.2, 1.9, 0.24, 0.3],
    [54.8, 60.4, 4.2, 1.9, -0.2, 0.28],
    [45.0, 30.6, 2.2, 3.8, 0.14, 0.28],
    [33.4, 67.2, 3.4, 1.8, 0.22, 0.28],
  ];
  spots.forEach(function (s) {
    fill(cv, rotEll(s[0], s[1], s[2], s[3], s[4]), fade(cream, s[5]), { noEdge: true, clip: outline });
    fill(cv, rotEll(s[0], s[1], s[2] * 0.5, s[3] * 0.5, s[4]), fade([255, 255, 248, 255], s[5] + 0.06),
      { noEdge: true, clip: outline });
  });

  // 中心偏右上一粒褐点（饼干眼）。
  fill(cv, ell(49.2, 43.6, 1.65, 1.55), fade(dot, 0.8), { noEdge: true });
  fill(cv, ell(49.2, 43.6, 1.1, 1.0), fade(rgb('#84623a'), 0.86), { noEdge: true });
  glow(cv, 41.6, 42.6, 13, 11, [255, 250, 232, 255], 0.22, { clip: outline });
}

// 灵兽 · 0 圆润：金蟾。球身 + 突眼 + 疣点 + 蹼。
function beastToad(cv) {
  // 后腿：鼓起的腿根 + 蹼足。旧版是一块梯形，缩到牌面读成两块砖。
  [[26, 72, -1], [70, 72, 1]].forEach(function (p) {
    const d = p[2];
    fill(cv, ell(p[0], p[1], 9.6, 9), rad(p[0] - 2, p[1] - 3.4, 12, 11.4, [[0, lighter(C.fawn, 0.16)], [1, darker(C.fawn2, 0.22)]]));
    fill(cv, ell(p[0] + d * 1.6, p[1] + 7.4, 9.4, 4.6), lin(0, p[1] + 3, 0, p[1] + 12, [[0, C.fawn2], [1, darker(C.fawn2, 0.26)]]));
    for (let k = -1; k <= 1; k += 1) {
      fill(cv, ell(p[0] + k * 5.2, p[1] + 10, 1.7, 2), darker(C.fawn2, 0.28), { noEdge: true });
    }
  });
  // 身体
  fill(cv, ell(48, 54, 30, 24), rad(36, 42, 40, 34, [[0, lighter(C.fawn, 0.3)], [0.45, C.fawn], [1, darker(C.fawn2, 0.18)]]));
  // 肚皮
  fill(cv, ell(48, 63, 21, 13), fade(lighter(C.cream, 0.12), 0.5), { noEdge: true });
  // 疣点
  [[34, 46, 3], [48, 42, 2.6], [62, 47, 3], [40, 58, 2.2], [58, 58, 2.2], [27, 58, 2], [69, 57, 2]].forEach(function (p) {
    fill(cv, circ(p[0], p[1], p[2]), darker(C.fawn2, 0.1), { noEdge: true });
    fill(cv, circ(p[0] - p[2] * 0.3, p[1] - p[2] * 0.35, p[2] * 0.42), fade([255, 255, 255, 255], 0.45), { noEdge: true });
  });
  // 眼睑底座（蟾的眼在头顶鼓起）。底座只比眼球大一点点——
  // 旧版底座半径 10.6 配 7.4 的眼，缩到牌面就是两个大白圈套小瞳，像戴了眼镜。
  fill(cv, circ(35, 33, 8.4), rad(32, 30, 10.6, 10.6, [[0, lighter(C.fawn, 0.2)], [1, darker(C.fawn2, 0.14)]]));
  fill(cv, circ(61, 33, 8.4), rad(58, 30, 10.6, 10.6, [[0, lighter(C.fawn, 0.2)], [1, darker(C.fawn2, 0.14)]]));
  eye(cv, 35, 33, 6.4);
  eye(cv, 61, 33, 6.4);
  // 嘴
  fill(cv, stroke(quad([39, 51], [48, 57.5], [57, 51], 12), 1.2, 1.2), fade(darker(C.fawn2, 0.42), 0.85), { noEdge: true });
  fill(cv, circ(35, 55, 1.8), fade(lighter(C.pink, 0.3), 0.35), { noEdge: true });
  fill(cv, circ(61, 55, 1.8), fade(lighter(C.pink, 0.3), 0.35), { noEdge: true });
  glow(cv, 40, 40, 14, 8, [255, 255, 255, 255], 0.38);
}

// 灵兽 · 1 方框：玄龟。龟甲网格 + 头 + 四肢。
function beastTortoise(cv) {
  // 四肢（带爪）
  [[19, 64], [65, 64]].forEach(function (p) {
    fill(cv, rrect(p[0], p[1], 13, 20, 6), lin(0, p[1], 0, p[1] + 20, [[0, C.kelp], [1, darker(C.kelp2, 0.14)]]), { edge: 1.8 });
    for (let i = 0; i < 3; i += 1) {
      fill(cv, tri(p[0] + 2.5 + i * 4, p[1] + 19, p[0] + 0.5 + i * 4, p[1] + 25, p[0] + 4.5 + i * 4, p[1] + 25), darker(C.kelp2, 0.2), { noEdge: true });
    }
  });
  // 尾
  fill(cv, tri(22, 50, 8, 55, 22, 62), darker(C.kelp2, 0.06), { edge: 1.6 });
  // 头
  fill(cv, ell(74, 48, 13, 10.5), rad(70, 43, 16, 14, [[0, lighter(C.kelp, 0.26)], [0.5, C.kelp], [1, darker(C.kelp2, 0.14)]]));
  eye(cv, 79, 45, 3.4, darker(C.ink, 0.1));
  fill(cv, stroke(quad([74, 54], [80, 55], [84, 51], 8), 1, 0.8), fade(darker(C.kelp2, 0.34), 0.8), { noEdge: true });
  // 甲
  const shell = rrect(17, 26, 56, 40, 18);
  fill(cv, shell, rad(33, 33, 48, 42, [[0, lighter(C.kelp, 0.26)], [0.48, C.kelp], [1, darker(C.kelp2, 0.18)]]));
  // 甲片：七个六边形，描边而不是填色（填色在这个尺寸下会糊成圆点）
  const hex = function (cx, cy, r) {
    const out = [];
    for (let i = 0; i < 6; i += 1) {
      const a = i / 6 * Math.PI * 2 + Math.PI / 6;
      out.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r * 0.84]);
    }
    return out;
  };
  const line = fade(darker(C.kelp2, 0.26), 0.65);
  [[45, 44, 9.6], [45, 30, 7], [31, 37, 7], [59, 37, 7], [31, 52, 7], [59, 52, 7], [45, 59, 7]].forEach(function (h) {
    const cell = hex(h[0], h[1], h[2]);
    fill(cv, cell, fade(lighter(C.kelp, 0.18), 0.3), { noEdge: true, clip: shell });
    fill(cv, stroke(cell.concat([cell[0]]), 1.3, 1.3), line, { noEdge: true, clip: shell });
    // 甲片放射纹：每片从中心往六个顶点各引一条细线，片内不再是空的。
    for (let i = 0; i < 6; i += 1) {
      fill(cv, stroke([[h[0], h[1]], [h[0] + (cell[i][0] - h[0]) * 0.82, h[1] + (cell[i][1] - h[1]) * 0.82]], 0.6, 0.4),
        fade(darker(C.kelp2, 0.22), 0.32), { noEdge: true, clip: shell });
    }
  });
  glow(cv, 31, 33, 16, 8, [255, 255, 255, 255], 0.45, { clip: shell });
}

// 灵兽 · 2 伞锥：孔雀开屏。扇形羽 + 眼斑 + 身首冠。
function beastPeacock(cv) {
  const cx = 48;
  const cy = 62;
  // 尾扇
  const fan = arc(cx, cy, 42, 40, Math.PI, Math.PI * 2, 48).concat([[cx + 42, cy + 4], [cx - 42, cy + 4]]);
  fill(cv, fan, rad(cx, cy + 6, 46, 44, [[0, darker(C.kelp2, 0.2)], [0.6, C.kelp], [1, lighter(C.kelp, 0.2)]]));
  // 羽枝（放射细线）
  for (let i = 0; i <= 12; i += 1) {
    const a = Math.PI + i / 12 * Math.PI;
    fill(cv, stroke([[cx + Math.cos(a) * 12, cy + Math.sin(a) * 11], [cx + Math.cos(a) * 38, cy + Math.sin(a) * 36]], 1.3, 0.7), fade(darker(C.kelp2, 0.32), 0.55), { noEdge: true, clip: fan });
  }
  // 羽端眼斑
  for (let i = 0; i <= 6; i += 1) {
    const a = Math.PI * 1.06 + i / 6 * Math.PI * 0.88;
    const x = cx + Math.cos(a) * 30;
    const y = cy + Math.sin(a) * 29;
    fill(cv, circ(x, y, 5.6), C.sky2, { noEdge: true });
    fill(cv, circ(x, y, 3.4), C.deep, { noEdge: true });
    fill(cv, circ(x, y, 1.6), C.lemon, { noEdge: true });
    fill(cv, circ(x - 1.4, y - 1.6, 1), fade([255, 255, 255, 255], 0.75), { noEdge: true });
  }
  // 身体
  fill(cv, ell(cx, 66, 13, 17), rad(cx - 5, 58, 18, 22, [[0, lighter(C.deep, 0.3)], [0.5, C.deep], [1, darker(C.deep, 0.3)]]));
  // 颈
  fill(cv, stroke(quad([cx, 58], [cx + 3, 40], [cx + 1, 28], 16), 4.6, 3.6), lin(0, 58, 0, 26, [[0, C.deep], [1, darker(C.deep, 0.1)]]));
  // 头（深蓝，眼睛用白瞳才看得见）
  fill(cv, ell(cx + 1, 24, 7.6, 7), rad(cx - 2, 21, 10, 9, [[0, lighter(C.deep, 0.26)], [1, darker(C.deep, 0.12)]]));
  eye(cv, cx + 4, 23.4, 2.8);
  // 喙
  fill(cv, tri(cx + 7, 24.6, cx + 14, 27, cx + 7, 29), C.orange);
  // 冠羽
  [[-3, -6], [1, -8], [5, -6]].forEach(function (p, i) {
    fill(cv, stroke([[cx + 1, 18], [cx + p[0], 18 + p[1] - 2]], 1.1, 0.6), darker(C.deep, 0.1), { noEdge: true });
    fill(cv, circ(cx + p[0], 18 + p[1] - 3, 1.9 - i * 0.1), C.kelp, { noEdge: true });
  });
  glow(cv, 36, 34, 18, 12, [255, 255, 255, 255], 0.3, { clip: fan });
}

// 灵兽 · 3 竖长：白鹤。细长腿 + S 形长颈 + 红顶 + 黑尾羽。
function beastCrane(cv) {
  // 腿：两节，膝弯朝后
  fill(cv, stroke([[44, 64], [42, 78], [36, 94]], 1.9, 1.4), lin(0, 64, 0, 94, [[0, C.orange], [1, darker(C.orange, 0.24)]]), { edge: 1.4 });
  fill(cv, stroke([[52, 66], [55, 80], [52, 94]], 1.9, 1.4), lin(0, 66, 0, 94, [[0, C.orange], [1, darker(C.orange, 0.24)]]), { edge: 1.4 });
  // 黑尾羽：三片向后下方张开。旧版一块梯形，缩到牌面像插了面灰旗。
  [[[32, 51], [16, 51], [7, 56]], [[32, 54], [17, 59], [6, 65]], [[32, 57], [19, 67], [10, 74]]].forEach(function (f, i) {
    fill(cv, stroke(f, 4.6 - i * 0.5, 1.3), lin(32, 0, 6, 0, [[0, C.grey], [1, darker(C.grey, 0.34)]]), { edge: 1.5 });
  });
  // 身体
  fill(cv, ell(46, 53, 20, 14), rad(38, 43, 25, 19, [[0, [255, 255, 255, 255]], [0.55, C.white], [1, darker(C.grey, 0.12)]]));
  // 翅：三层羽片 + 弧线。羽片是白色，不能加高光（会与奶油糊成一团），
  // 只加暗的羽轴与羽枝——颜色取灰压暗，是结构线不是提亮。
  [[38, 54, 15, 9], [40, 60, 12.5, 6.5]].forEach(function (a) {
    fill(cv, ell(a[0], a[1], a[2], a[3]), fade(lighter(C.white, 0.26), 0.75), { noEdge: true });
  });
  for (let i = 0; i < 3; i += 1) {
    fill(cv, stroke(arc(39, 54, 11 + i * 2.6, 7.4 + i * 1.6, -0.45, 1.6, 14), 1, 0.7), fade(darker(C.grey, 0.3), 0.5), { noEdge: true });
  }
  // 飞羽：三道沿羽片走向的短线。早先试过四道再加羽枝，放大后灰线交叉成一片
  // 「缝合网格」，白鹤的身子反而显脏；羽枝全撤，只留顺着羽片的三根羽轴。
  for (let i = 0; i < 3; i += 1) {
    const y = 52 + i * 3.2;
    fill(cv, stroke([[30 - i * 0.5, y], [44 - i * 1.4, y - 1.8]], 0.8, 0.5),
      fade(darker(C.grey, 0.34), 0.38), { noEdge: true });
  }
  // 黑尾羽中轴：三片各一道，纯灰改成有骨有肉的羽片。
  [[[32, 51], [7, 56]], [[32, 54], [6, 65]], [[32, 57], [10, 74]]].forEach(function (f) {
    fill(cv, stroke(f, 0.8, 0.5), fade(lighter(C.grey, 0.5), 0.35), { noEdge: true });
  });
  // 颈：S 形，越上越细
  fill(cv, stroke(quad([54, 46], [63, 34], [56, 21], 18), 5.4, 3.6), lin(0, 48, 0, 18, [[0, C.white], [1, [255, 255, 255, 255]]]), { edge: 1.8 });
  // 头
  fill(cv, ell(55, 17, 8, 6.8), rad(52, 14, 11, 9, [[0, [255, 255, 255, 255]], [0.6, [252, 252, 250, 255]], [1, darker(C.grey, 0.1)]]));
  // 红顶
  fill(cv, ell(54, 12, 4.6, 2.8), rad(53, 11, 6, 4, [[0, lighter(C.cherry, 0.28)], [1, darker(C.cherry, 0.2)]]), { noEdge: true });
  // 长喙
  fill(cv, tri(61, 16.4, 74, 19, 61, 20.6), lin(61, 0, 74, 0, [[0, C.orange], [1, darker(C.orange, 0.2)]]), { edge: 1.3 });
  eye(cv, 57, 16.6, 2.6);
  glow(cv, 40, 46, 12, 7, [255, 255, 255, 255], 0.5);
}

// 灵兽 · 4 成簇：刺猬。两圈刺 + 小脸 + 耳眼。
function beastHedgehog(cv) {
  // 脚
  fill(cv, rrect(30, 76, 9, 7, 3.4), C.cocoa2, { noEdge: true });
  fill(cv, rrect(50, 76, 9, 7, 3.4), C.cocoa2, { noEdge: true });
  // 外层刺：从背上散开（0° ~ 200°）
  for (let i = 0; i < 22; i += 1) {
    const a = Math.PI * (0.98 + i / 21 * 1.0);
    const bx = 40 + Math.cos(a) * 21;
    const by = 54 + Math.sin(a) * 17;
    const tx = 40 + Math.cos(a) * 34;
    const ty = 54 + Math.sin(a) * 29;
    fill(cv, tri(bx - 4, by, bx + 4, by, tx, ty), lin(bx, by, tx, ty, [[0, C.cocoa2], [1, C.cocoa]]), { edge: 1.5 });
  }
  // 内层浅刺
  for (let i = 0; i < 16; i += 1) {
    const a = Math.PI * (1.02 + i / 15 * 0.92);
    const bx = 40 + Math.cos(a) * 18;
    const by = 54 + Math.sin(a) * 15;
    const tx = 40 + Math.cos(a) * 26;
    const ty = 54 + Math.sin(a) * 21;
    fill(cv, tri(bx - 3, by, bx + 3, by, tx, ty), lighter(C.fawn2, 0.24), { noEdge: true });
  }
  // 身体
  fill(cv, ell(40, 54, 22, 18), rad(32, 44, 28, 24, [[0, lighter(C.fawn2, 0.28)], [0.5, C.fawn2], [1, darker(C.fawn2, 0.2)]]));
  // 脸
  fill(cv, ell(64, 60, 14, 12.5), rad(58, 54, 19, 17, [[0, [255, 252, 244, 255]], [0.55, C.cream], [1, darker(C.cream2, 0.06)]]));
  // 耳
  fill(cv, circ(57, 50, 3.4), darker(C.fawn2, 0.06));
  fill(cv, circ(57, 50, 1.6), fade(darker(C.cocoa, 0.1), 0.5), { noEdge: true });
  // 眼 / 鼻 / 胡须
  eye(cv, 65, 57, 3.2);
  fill(cv, ell(76.5, 60.5, 3.4, 2.8), darker(C.cocoa, 0.35), { noEdge: true });
  fill(cv, circ(75.4, 59.4, 1.2), fade([255, 255, 255, 255], 0.55), { noEdge: true });
  fill(cv, stroke([[77, 64], [86, 66]], 0.7, 0.5), fade(C.cocoa2, 0.55), { noEdge: true });
  fill(cv, stroke([[77, 66], [85, 69]], 0.7, 0.5), fade(C.cocoa2, 0.45), { noEdge: true });
}

// 灵兽 · 5 带尖：灵鹿。分叉角 + 身 + 细腿。
function beastDeer(cv) {
  // 腿：上粗下细，带蹄
  [[33, 64, 30, 78, 28, 92], [41, 66, 40, 80, 39, 92], [55, 66, 57, 80, 58, 92], [63, 64, 66, 78, 68, 92]].forEach(function (l) {
    fill(cv, stroke([[l[0], l[1]], [l[2], l[3]], [l[4], l[5]]], 3.2, 1.7), lin(0, l[1], 0, l[5], [[0, C.fawn2], [1, darker(C.fawn2, 0.26)]]), { edge: 1.5 });
    fill(cv, rrect(l[4] - 2.2, l[5] - 3.4, 4.8, 3.6, 1.4), darker(C.cocoa, 0.14), { noEdge: true });
  });
  // 身体
  fill(cv, ell(44, 58, 22, 14), rad(36, 48, 28, 22, [[0, lighter(C.fawn, 0.3)], [0.48, C.fawn], [1, darker(C.fawn2, 0.16)]]));
  // 梅花斑：五枚暗点沿背脊排布，每枚带一圈更淡的边，是工笔灵兽的辨识细节。
  // 只加在赭色的身上，不碰浅色的吻与胸。
  [[32, 54, 2.2], [40, 50, 1.9], [48, 55, 2.1], [36, 62, 1.8], [51, 61, 1.7]].forEach(function (p) {
    fill(cv, circ(p[0], p[1], p[2] + 1), fade(lighter(C.fawn, 0.22), 0.35), { noEdge: true });
    fill(cv, circ(p[0], p[1], p[2]), fade(darker(C.fawn2, 0.34), 0.6), { noEdge: true });
  });
  // 胸
  fill(cv, ell(55, 57, 10, 10), fade(lighter(C.fawn, 0.18), 0.55), { noEdge: true });
  // 颈（前倾）
  fill(cv, stroke(quad([55, 50], [62, 34], [61, 26], 16), 6, 4.6), lin(0, 50, 0, 24, [[0, C.fawn], [1, lighter(C.fawn, 0.14)]]), { edge: 1.9 });
  // 头
  fill(cv, ell(61, 24, 9.4, 7.4), rad(58, 20, 12, 10, [[0, lighter(C.fawn, 0.26)], [1, C.fawn]]));
  // 吻
  fill(cv, ell(69, 27, 4.6, 3.4), lighter(C.fawn, 0.18), { noEdge: true });
  fill(cv, circ(72.4, 26.2, 1.2), darker(C.cocoa, 0.38), { noEdge: true });
  // 眼 / 耳
  eye(cv, 64, 21.4, 2.9);
  fill(cv, [[51, 19], [43, 11], [52, 13.4]], lin(51, 0, 43, 0, [[0, C.fawn2], [1, darker(C.fawn2, 0.12)]]), { edge: 1.5 });
  // 角：两枝，各两叉
  [[53, 0], [63, 1]].forEach(function (base) {
    const bx = base[0];
    fill(cv, stroke([[bx, 18], [bx - 1.5, 9], [bx - 0.5, 2]], 2.4, 1.5), lin(0, 18, 0, 2, [[0, C.fawn2], [1, lighter(C.fawn2, 0.22)]]), { edge: 1.2 });
    fill(cv, stroke([[bx - 1.2, 10], [bx - 7.5, 4.5]], 1.7, 0.9), lighter(C.fawn2, 0.12), { edge: 1.1 });
    fill(cv, stroke([[bx - 0.6, 14], [bx + 6, 9.5]], 1.7, 0.9), lighter(C.fawn2, 0.12), { edge: 1.1 });
  });
  // 尾
  fill(cv, [[23, 50], [15, 55], [23, 59]], C.cream, { edge: 1.5 });
  glow(cv, 36, 52, 12, 7, [255, 255, 255, 255], 0.4);
}

const SWEET = [sweetMacaron, sweetCake, sweetCone, sweetLolli, sweetBeans, sweetSlice];
const SEA = [seaPuffer, seaCrab, seaJelly, seaSquid, seaCoral, seaStar];
const BEAST = [beastToad, beastTortoise, beastPeacock, beastCrane, beastHedgehog, beastDeer];

const SETS = { sweet: SWEET, sea: SEA, beast: BEAST };

// ---------- 出图 ----------

function downsample(cv) {
  const out = Buffer.alloc(CELL * CELL * 4);
  const k = SS * SS;
  for (let y = 0; y < CELL; y += 1) {
    for (let x = 0; x < CELL; x += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let dy = 0; dy < SS; dy += 1) {
        for (let dx = 0; dx < SS; dx += 1) {
          const i = ((y * SS + dy) * cv.w + (x * SS + dx)) * 4;
          const al = cv.data[i + 3] / 255;
          r += cv.data[i] * al;
          g += cv.data[i + 1] * al;
          b += cv.data[i + 2] * al;
          a += al;
        }
      }
      const o = (y * CELL + x) * 4;
      if (a > 0) {
        out[o] = Math.round(r / a);
        out[o + 1] = Math.round(g / a);
        out[o + 2] = Math.round(b / a);
      }
      out[o + 3] = Math.round(a / k * 255);
    }
  }
  return out;
}

// 灵纹的工艺层：图案画完之后，沿轮廓给一圈受光与压暗，让纹样像嵌进玉牌的薄片，
// 而不是贴在牌面上的平涂贴纸。判据是「眯眼仍是原来的剪影，睁眼能看出厚度」——
// 所以只改明暗、不改色相，也不另铺一层会把浅色图案盖住的整块渐变。
//
// 这里按 alpha 找轮廓，二十六格共用一次，不为某一格单开画法；阈值取 128 是为了
// 超采样边缘也能稳定判出来。先前那种「每格自己加一条高光」的做法会让同一盘里
// 甜点的奶油与灵兽的白鹤亮成一团，反而不如统一收口。
// 描边走均匀细线、色块走干净的渐变，都靠形体函数与这一层收口，不逐格手写高光。
function inlayFinish(cv) {
  const d = cv.data;
  const w = cv.w;
  const h = cv.h;
  const alpha = new Uint8Array(w * h);
  for (let i = 0; i < alpha.length; i += 1) alpha[i] = d[i * 4 + 3];
  for (let y = 1; y < h - 1; y += 1) {
    for (let x = 1; x < w - 1; x += 1) {
      const p = y * w + x;
      if (alpha[p] < 8) continue;
      // 左上受光、右下压暗：两档都很轻，重了会盖掉图案自己的渐变与结构线。
      const rim = (alpha[p - w] < 128 ? 1 : 0) + (alpha[p - 1] < 128 ? 1 : 0);
      const shade = (alpha[p + w] < 128 ? 1 : 0) + (alpha[p + 1] < 128 ? 1 : 0);
      const light = 0.055 - 0.11 * ((x + y) / (w + h));
      const k = 1 + rim * 0.09 - shade * 0.065 + light;
      const i = p * 4;
      d[i] = Math.max(0, Math.min(255, Math.round(d[i] * k)));
      d[i + 1] = Math.max(0, Math.min(255, Math.round(d[i + 1] * k)));
      d[i + 2] = Math.max(0, Math.min(255, Math.round(d[i + 2] * k)));
    }
  }
}

// 动物类十二格（海洋 / 灵兽）画幅原本各画各的：竖长的鱿鱼与孔雀几乎顶满整格，
// 河豚与海星只占中间一小团，摆进同一盘就一大一小。这里在渲染之后、工艺层之前，
// 按 alpha 包围盒把图案等比缩放到同一个「等效方边」（sqrt(宽×高)），再摆回格心。
// 只动几何，不改形体函数、配色与描边粗细；工艺层仍在归一后的轮廓上统一收口。
// 甜点与果器不是动物，保持原画幅不动。
const FIT_SIDE = 70;   // 96 格里的等效方边 70，四周至少留 6 像素余量
const FIT_SETS = { sea: FIT_SIDE, beast: FIT_SIDE };

function fitInk(cv, target) {
  const w = cv.w;
  const h = cv.h;
  const d = cv.data;
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      if (d[(y * w + x) * 4 + 3] > 24) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) return cv;
  const bw = x1 - x0 + 1;
  const bh = y1 - y0 + 1;
  const k = (target * SS) / Math.sqrt(bw * bh);
  const cx = (x0 + x1 + 1) / 2;
  const cy = (y0 + y1 + 1) / 2;
  const tx = w / 2;
  const ty = h / 2;
  // 预乘 alpha 再双线性采样，放大后的边缘才不会带一圈发暗的边。
  const sample = function (sx, sy, out) {
    const ix = Math.floor(sx);
    const iy = Math.floor(sy);
    const fx = sx - ix;
    const fy = sy - iy;
    out[0] = 0; out[1] = 0; out[2] = 0; out[3] = 0;
    for (let j = 0; j < 2; j += 1) {
      for (let i = 0; i < 2; i += 1) {
        const px = ix + i;
        const py = iy + j;
        if (px < 0 || py < 0 || px >= w || py >= h) continue;
        const wt = (i ? fx : 1 - fx) * (j ? fy : 1 - fy);
        const p = (py * w + px) * 4;
        const a = d[p + 3] / 255;
        out[0] += d[p] * a * wt;
        out[1] += d[p + 1] * a * wt;
        out[2] += d[p + 2] * a * wt;
        out[3] += a * wt;
      }
    }
  };
  const out = makeCanvas(w, h);
  const acc = [0, 0, 0, 0];
  const dx0 = Math.max(0, Math.floor(tx - (bw * k) / 2) - 2);
  const dx1 = Math.min(w - 1, Math.ceil(tx + (bw * k) / 2) + 2);
  const dy0 = Math.max(0, Math.floor(ty - (bh * k) / 2) - 2);
  const dy1 = Math.min(h - 1, Math.ceil(ty + (bh * k) / 2) + 2);
  for (let y = dy0; y <= dy1; y += 1) {
    for (let x = dx0; x <= dx1; x += 1) {
      sample((x + 0.5 - tx) / k + cx - 0.5, (y + 0.5 - ty) / k + cy - 0.5, acc);
      if (acc[3] <= 0.002) continue;
      const q = (y * w + x) * 4;
      out.data[q] = Math.max(0, Math.min(255, Math.round(acc[0] / acc[3])));
      out.data[q + 1] = Math.max(0, Math.min(255, Math.round(acc[1] / acc[3])));
      out.data[q + 2] = Math.max(0, Math.min(255, Math.round(acc[2] / acc[3])));
      out.data[q + 3] = Math.max(0, Math.min(255, Math.round(acc[3] * 255)));
    }
  }
  return out;
}

function renderCell(draw, fit) {
  let cv = makeCanvas(CELL * SS, CELL * SS);
  draw(cv);
  if (fit) cv = fitInk(cv, fit);
  inlayFinish(cv);
  return downsample(cv);
}

function main() {
  const srcPng = path.join(ROOT, 'assets/crest.png');

  const total = BASE_CELLS + THEMES.length * 6;
  const ROW = total * CELL * 4;
  const sheet = Buffer.alloc(ROW * CELL);

  BASE8.forEach(function (draw, i) {
    const cell = renderCell(draw);
    for (let y = 0; y < CELL; y += 1) {
      cell.copy(sheet, y * ROW + i * CELL * 4, y * CELL * 4, (y + 1) * CELL * 4);
    }
  });

  THEMES.forEach(function (name, t) {
    const set = SETS[name];
    if (!set || set.length !== 6) throw new Error(name + ' 不是六格');
    set.forEach(function (draw, i) {
      const cell = renderCell(draw, FIT_SETS[name]);
      const ox = (BASE_CELLS + t * 6 + i) * CELL * 4;
      for (let y = 0; y < CELL; y += 1) {
        cell.copy(sheet, y * ROW + ox, y * CELL * 4, (y + 1) * CELL * 4);
      }
    });
  });

  fs.writeFileSync(srcPng, encodePng(total * CELL, CELL, sheet));

  // ---------- 样式：base64 与类一次出，图与样式不会错配 ----------
  const wxssPath = path.join(ROOT, 'styles/crest.wxss');
  let css = fs.readFileSync(wxssPath, 'utf8');
  const b64 = encodePng(total * CELL, CELL, sheet).toString('base64');

  const imgRe = /(url\("?data:image\/png;base64,)([A-Za-z0-9+/=]+)("?\))/;
  if (!imgRe.test(css)) throw new Error('crest.wxss 里找不到内联的 base64');
  css = css.replace(imgRe, function (m, a, old2, c) {
    return a + b64 + c;
  });

  const sizeRe = /(\.cell__crest \{[\s\S]*?background-size:\s*)(\d+)%?(\s*auto;)/;
  if (!sizeRe.test(css)) throw new Error('crest.wxss 里没有 background-size');
  css = css.replace(sizeRe, function (m, a, n, c) {
    return a + (total * 100) + '%' + c;
  });

  // 行尾跟着文件走：另一个会话可能用 CRLF 写过这个文件，直接按 \n 匹配会整块失配。
  const eol = css.indexOf('\r\n') >= 0 ? '\r\n' : '\n';
  const classes = [];
  for (let i = 1; i <= total; i += 1) {
    const pct = ((i - 1) / (total - 1) * 100).toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
    classes.push('.crest--' + i + ' { background-position-x: ' + pct + '%; }');
  }
  const blockRe = /\.crest--\d+ \{ background-position-x: [\d.]+%; \}\r?\n(?:\.crest--\d+ \{ background-position-x: [\d.]+%; \}\r?\n)*/;
  if (!blockRe.test(css)) throw new Error('crest.wxss 里没有 crest--N 类块');
  css = css.replace(blockRe, classes.join(eol) + eol);
  fs.writeFileSync(wxssPath, css);

  // ---------- 验收图（不入库） ----------
  const tmpDir = path.join(ROOT, '.workbuddy/tmp');
  if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });

  const flat = Buffer.alloc(ROW * CELL);
  for (let y = 0; y < CELL; y += 1) {
    for (let x = 0; x < total * CELL; x += 1) {
      const s = y * ROW + x * 4;
      const al = sheet[s + 3] / 255;
      const lum = 0.299 * sheet[s] + 0.587 * sheet[s + 1] + 0.114 * sheet[s + 2];
      const v = Math.round(251 - (251 - lum) * al);
      flat[s] = v;
      flat[s + 1] = v;
      flat[s + 2] = Math.round(v * 0.97);
      flat[s + 3] = 255;
    }
  }
  fs.writeFileSync(path.join(tmpDir, 'crest-silhouette.png'), encodePng(total * CELL, CELL, flat));

  const GAP = 8;
  const pw = total * (CELL + GAP) + GAP;
  const ph = CELL + GAP * 2;
  const board = makeCanvas(pw, ph);
  fill(board, [[0, 0], [pw, 0], [pw, ph], [0, ph]], rgb('#0d2420'), { noEdge: true });
  for (let i = 0; i < total; i += 1) {
    const ox = GAP + i * (CELL + GAP);
    fill(board, [[ox, GAP], [ox + CELL, GAP], [ox + CELL, GAP + CELL], [ox, GAP + CELL]], rgb('#fbf3dd'), { noEdge: true });
    for (let y = 0; y < CELL; y += 1) {
      for (let x = 0; x < CELL; x += 1) {
        const s = y * ROW + (i * CELL + x) * 4;
        const al = sheet[s + 3] / 255;
        if (al <= 0) continue;
        const d = ((GAP + y) * pw + ox + x) * 4;
        for (let k = 0; k < 3; k += 1) {
          board.data[d + k] = Math.round(sheet[s + k] * al + board.data[d + k] * (1 - al));
        }
        board.data[d + 3] = 255;
      }
    }
  }
  fs.writeFileSync(path.join(tmpDir, 'crest-onboard.png'), encodePng(pw, ph, board.data));

  // 放大稿：默认看后 18 格的三套主题。设 CREST_ZOOM=sweet|sea|beast 可把一套主题单独放到 6 倍，
  // 再带 :起-止（如 sweet:0-2）只看其中几格；只影响这张不入库的验收图，不影响精灵图。
  const zq = (process.env.CREST_ZOOM || '').split(':');
  const only = THEMES.indexOf(zq[0]);
  const zr = only < 0 || !zq[1] ? null : zq[1].split('-').map(Number);
  const Z = only < 0 ? 3 : 6;
  const zFrom = (only < 0 ? 0 : only * 6) + (zr ? zr[0] : 0);
  const zCount = only < 0 ? 18 : (zr ? zr[1] - zr[0] + 1 : 6);
  const zw = zCount * CELL * Z + (zCount + 1) * 6;
  const zh = CELL * Z + 12;
  const zoom = makeCanvas(zw, zh);
  fill(zoom, [[0, 0], [zw, 0], [zw, zh], [0, zh]], rgb('#0d2420'), { noEdge: true });
  for (let j = 0; j < zCount; j += 1) {
    const i = zFrom + j;
    const ox = 6 + j * (CELL * Z + 6);
    const oy = 6;
    fill(zoom, [[ox, oy], [ox + CELL * Z, oy], [ox + CELL * Z, oy + CELL * Z], [ox, oy + CELL * Z]], rgb('#fbf3dd'), { noEdge: true });
    const ci = BASE_CELLS + i;
    for (let y = 0; y < CELL * Z; y += 1) {
      for (let x = 0; x < CELL * Z; x += 1) {
        const s = Math.floor(y / Z) * ROW + (ci * CELL + Math.floor(x / Z)) * 4;
        const al = sheet[s + 3] / 255;
        if (al <= 0) continue;
        const d = ((oy + y) * zw + ox + x) * 4;
        for (let k = 0; k < 3; k += 1) {
          zoom.data[d + k] = Math.round(sheet[s + k] * al + zoom.data[d + k] * (1 - al));
        }
        zoom.data[d + 3] = 255;
      }
    }
  }
  fs.writeFileSync(path.join(tmpDir, 'crest-zoom.png'), encodePng(zw, zh, zoom.data));

  // 色表长度必须跟着格数走，否则迸溅色会串到别的格上。
  const visual = fs.readFileSync(path.join(ROOT, 'data/visual.js'), 'utf8');
  const hueBlock = (visual.match(/const CREST_HUE = \[[\s\S]*?\];/) || [''])[0];
  // 注释里也会带色值（灵桃那格就注了桃身原色 #f79cb0 说明迸溅色为什么这么选），
  // 直接数 #hex 会把 26 格数成 27、脚本卡在这里出不了图。先剥掉 // 行注释再数，
  // 这条断言守的是「图与色表一一对应」，它自己必须先数对。
  const hueBody = hueBlock.split(/\r?\n/).map(function (line) {
    return line.replace(/\/\/.*$/, '');
  }).join('\n');
  const hueLen = (hueBody.match(/#[0-9a-f]{6}/gi) || []).length;
  if (hueLen !== total) {
    throw new Error('visual.CREST_HUE 有 ' + hueLen + ' 个颜色，图有 ' + total + ' 格 —— 两处必须一一对应');
  }

  process.stdout.write('wrote assets/crest.png ' + (total * CELL) + 'x' + CELL
    + '（' + total + ' 格 @' + CELL + 'px，' + Math.round(b64.length / 1024) + 'KB base64）\n');
}

main();
