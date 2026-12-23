'use strict';

// 按 project.config.json 的 packOptions.ignore 估算主包体积，口径与托管发布上传的代码包一致：
// 排除 ignore 里的目录、文件与后缀，额外排除 .git 与所有 Markdown。
// 用法：npm run size（或 node scripts/pkg-size.js）
// 输出：文件数、源码字节、压缩后字节（逐文件 deflate，与 zip 实测相差在 1% 内）、按顶层目录的分布，
// 并在压缩后体积超过 2MB 上限时以非零码退出。

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.join(__dirname, '..');
const LIMIT = 2 * 1024 * 1024;
const SKIP_DIRS = ['.git'];

function loadConfig() {
  const raw = fs.readFileSync(path.join(ROOT, 'project.config.json'), 'utf8').replace(/^\uFEFF/, '');
  const cfg = JSON.parse(raw);
  const rules = (cfg.packOptions && cfg.packOptions.ignore) || [];
  return {
    folders: new Set(rules.filter((r) => r.type === 'folder').map((r) => r.value)),
    files: new Set(rules.filter((r) => r.type === 'file').map((r) => r.value)),
    suffixes: rules.filter((r) => r.type === 'suffix').map((r) => r.value),
  };
}

const rules = loadConfig();
const files = [];

function skipped(rel) {
  if (rel.endsWith('.md')) return true;
  if (rules.files.has(rel)) return true;
  return rules.suffixes.some((suffix) => rel.endsWith(suffix));
}

function walk(dir) {
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    const rel = path.relative(ROOT, full).split(path.sep).join('/');
    const stat = fs.statSync(full);
    if (stat.isDirectory()) {
      if (SKIP_DIRS.includes(name) || rules.folders.has(rel)) continue;
      walk(full);
      continue;
    }
    if (skipped(rel)) continue;
    const buf = fs.readFileSync(full);
    files.push({
      rel: rel,
      raw: buf.length,
      zip: zlib.deflateRawSync(buf, { level: 9 }).length,
    });
  }
}

function bucketOf(rel) {
  const parts = rel.split('/');
  // 页面按目录分开列，其余按顶层目录合并，免得二十多个玩法模块把表拉成一页。
  if (parts[0] === 'pages') return parts.slice(0, 2).join('/');
  return parts[0];
}

walk(ROOT);

let rawTotal = 0;
let zipTotal = 0;
const buckets = {};
for (const file of files) {
  rawTotal += file.raw;
  zipTotal += file.zip;
  const key = bucketOf(file.rel);
  if (!buckets[key]) buckets[key] = { raw: 0, zip: 0 };
  buckets[key].raw += file.raw;
  buckets[key].zip += file.zip;
}

function mb(bytes) {
  return (bytes / 1048576).toFixed(2) + ' MB';
}

function kb(bytes) {
  return String(Math.round(bytes / 1024)).padStart(5) + ' KB';
}

console.log('主包体积估算（按 project.config.json 的 packOptions.ignore）');
console.log('文件数 ' + files.length + '，源码 ' + mb(rawTotal) + '（' + rawTotal + ' 字节），压缩后 '
  + mb(zipTotal) + '（' + zipTotal + ' 字节）');
console.log('上限 ' + mb(LIMIT) + '，压缩后余量 ' + mb(LIMIT - zipTotal));
console.log('');
console.log('按目录分布（源码 / 压缩后）');
const rows = Object.keys(buckets)
  .map((key) => ({ key: key, raw: buckets[key].raw, zip: buckets[key].zip }))
  .sort((a, b) => b.raw - a.raw);
for (const row of rows) {
  console.log('  ' + kb(row.raw) + '  ' + kb(row.zip) + '  ' + row.key);
}

if (zipTotal > LIMIT) {
  console.error('');
  console.error('压缩后超过 2MB 上限，发布会被拒（errcode 80051）。请把大素材迁出主包，做法见 docs/发布与运维.md。');
  process.exit(1);
}
