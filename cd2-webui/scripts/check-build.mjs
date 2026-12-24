// 构建产物校验：防止“脚手架配置改坏元数据 / 时序 / 单文件约束”在无感知的情况下发布。
// 只依赖 Node 内置模块，不引入额外依赖。
import { readFileSync, statSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const file = join(root, 'dist', 'CD2_WebUI_Plugins.user.js');
const metaFile = join(root, 'dist', 'CD2_WebUI_Plugins.meta.js');

const errors = [];
const warnings = [];
const fail = (msg) => errors.push(msg);
const warn = (msg) => warnings.push(msg);

const output = readFileSync(file, 'utf8');
const rawSize = statSync(file).size;
const gzipSize = gzipSync(Buffer.from(output), { level: 9 }).length;

// 1. 元数据头
const headerMatch = output.match(/^\/\/ ==UserScript==\r?\n([\s\S]*?)\r?\n\/\/ ==\/UserScript==/);
if (!headerMatch) {
  fail('找不到 userscript 元数据头');
} else {
  const header = headerMatch[1];
  const requireLine = (re, label) => {
    if (!re.test(header)) fail(`元数据缺少 ${label}`);
  };

  requireLine(/^\/\/ @name\s+\S/m, '@name');
  requireLine(new RegExp(`^// @version\\s+${pkg.version.replace(/\./g, '\\.')}\\s*$`, 'm'), `@version ${pkg.version}`);
  requireLine(/^\/\/ @include\s+\/\^https\?/m, '@include 正则');
  // 3.3.0 起在线字幕要跨域请求（GM_xmlhttpRequest），不再是 @grant none；
  // 同时要 unsafeWindow 安装 document-start 的 CdMedia 钩子（油猴沙箱隔离页面 window）
  requireLine(/^\/\/ @grant\s+GM_xmlhttpRequest\s*$/m, '@grant GM_xmlhttpRequest');
  requireLine(/^\/\/ @grant\s+unsafeWindow\s*$/m, '@grant unsafeWindow');
  if (/^\/\/ @grant\s+none\s*$/m.test(header)) fail('@grant 不能是 none（在线字幕需要 GM_xmlhttpRequest 跨域）');
  requireLine(/^\/\/ @connect\s+api-shoulei-ssl\.xunlei\.com\s*$/m, '@connect api-shoulei-ssl.xunlei.com');
  requireLine(/^\/\/ @connect\s+subtitlecat\.com\s*$/m, '@connect subtitlecat.com');
  requireLine(/^\/\/ @run-at\s+document-start\s*$/m, '@run-at document-start');
  // 更新地址：3.2.1 起是 GitHub Release 最新版资产（releases/latest/download/CD2_WebUI_Plugins.user.js）；
  // 更早版本是 raw.githubusercontent.com 的根 CD2_WebUI_Plugins.js —— 两种都认
  const UPDATE_RE = /^\/\/ @(updateURL|downloadURL)\s+https:\/\/(raw\.githubusercontent\.com|github\.com\/zexjpg\/CD2_WebUI_Plugins\/releases\/)/m;
  requireLine(UPDATE_RE, '@updateURL');
  requireLine(UPDATE_RE, '@downloadURL');

  if (header.includes('@grant      none') && !header.includes('@grant        none')) {
    // 插件默认对齐宽度不同，不强制；只要语义正确即可
  }
}

// 2. 单文件 / 无动态加载
if (/(^|[^\w$.])import\s*\(/m.test(output)) fail('产物中出现动态 import()，会破坏单文件/时序');
if (/(^|[^\w$.])require\s*\(/m.test(output)) fail('产物中出现 require()，油猴脚本不应依赖 CJS');
if (/System\.import/.test(output)) fail('产物中出现 System.import');

// 3. 关键启动标记
if (!output.includes('__CD2PL_M__')) fail('缺少重复注入防护 __CD2PL_M__');
if (!output.includes('CdMedia')) fail('缺少 CdMedia 解码器钩子');
if (!output.includes('DOMContentLoaded')) warn('没有看到 DOMContentLoaded 启动分支，确认启动逻辑是否仍兼容 document-start');

// 4. 体积预算（Phase 1 暂不压缩，先按原始脚本量级设上限）
if (rawSize > 300 * 1024) fail(`产物过大：${(rawSize / 1024).toFixed(1)} KB > 300 KB`);
if (gzipSize > 70 * 1024) fail(`gzip 过大：${(gzipSize / 1024).toFixed(1)} KB > 70 KB`);

// 5. 语法校验（只编译不执行，能抓到 `"use strict"(function...` 这类拼接错误）
try {
  new Function(output);
} catch (e) {
  fail('产物语法校验失败：' + e.message);
}

// 6. 版本单一来源：元数据、运行时常量、package.json 必须一致
const internal = output.match(/VERSION\s*=\s*["']([^"']+)["']/);
if (!internal) {
  fail('产物中找不到运行时 VERSION 常量');
} else if (internal[1] !== pkg.version) {
  fail(`运行时 VERSION=${internal[1]} 与元数据 @version=${pkg.version} 不一致`);
}

// 7. meta 文件（更新检查用）
try {
  const meta = readFileSync(metaFile, 'utf8');
  if (!/^\/\/ ==UserScript==/.test(meta)) fail('meta 文件缺少 userscript 头');
  if (!meta.includes(`@version      ${pkg.version}`) && !meta.includes(`@version       ${pkg.version}`)) {
    warn('meta 文件的 @version 与 package.json 不一致');
  }
} catch {
  warn('没有找到 meta 文件（build.metaFileName 可能未开启）');
}

console.log('');
console.log(`产物：${file}`);
console.log(`大小：${(rawSize / 1024).toFixed(1)} KB（gzip ${(gzipSize / 1024).toFixed(1)} KB）`);
for (const w of warnings) console.log('WARN ' + w);
if (errors.length) {
  for (const e of errors) console.error('ERROR ' + e);
  process.exit(1);
}
console.log('构建校验通过。');
