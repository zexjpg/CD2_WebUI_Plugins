// 静态检查：src/ 下每个模块用到的工具函数是否都 import 进来了。
//
// 背景：把代码从「一个大 IIFE 闭包」搬进模块时，闭包里的工具函数（$ / $$ / fmtTime …）
// 会变成未定义的自由变量。构建不会报错（Rollup 当成全局变量），只有运行到那一行才崩。
// 这个检查就是为这类问题兜底。
//
// 用法：node scripts/check-imports.mjs   （退出码 1 表示有缺失）

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

// 工具函数 -> 应该来自哪个模块（只用于报错提示）
const HELPERS = {
  $: 'core/utils/dom.js',
  $$: 'core/utils/dom.js',
  isVisible: 'core/utils/dom.js',
  download: 'core/utils/dom.js',
  esc: 'core/utils/format.js',
  fmtSize: 'core/utils/format.js',
  parseSize: 'core/utils/format.js',
  fmtTime: 'core/utils/format.js',
  parseTime: 'core/utils/format.js',
  safeFile: 'core/utils/format.js',
  uid: 'core/utils/misc.js',
  clamp: 'core/utils/misc.js',
  debounce: 'core/utils/misc.js',
  sleep: 'core/utils/misc.js',
  dateStamp: 'core/utils/misc.js',
  joinMount: 'core/utils/path.js',
  isMedia: 'core/constants.js',
  APP: 'core/constants.js',
  VERSION: 'core/constants.js'
};

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith('.js')) out.push(p);
  }
  return out;
}

// 去掉注释和字符串字面量：否则「CD2 播放器」这类注释文字会被当成标识符引用，误报一片
function stripNoise(src) {
  let s = src.replace(/\/\*[\s\S]*?\*\//g, ' ');
  s = s.replace(/(^|[^:\\])\/\/[^\n]*/g, '$1 ');
  s = s.replace(/"(?:[^"\\\n]|\\.)*"/g, '""');
  s = s.replace(/'(?:[^'\\\n]|\\.)*'/g, "''");
  s = s.replace(/`(?:[^`\\]|\\.)*`/g, '``');
  return s;
}

// 常量（按「标识符出现」检查，不是函数调用）
const CONSTANTS = {
  APP: 'core/constants.js',
  VERSION: 'core/constants.js'
};

const problems = [];

// 模块级单例：这些对象只能从 ctx 解构（或本地声明/导入），不能在模块里当自由变量用
const CONTEXT_OBJECTS = [
  'Store', 'Toast', 'UI', 'CD2', 'NP', 'Player', 'PlayerOld', 'PlayerView',
  'Exporter', 'GRPC', 'BmEditor', 'ItemEditor', 'Sub', 'TEMPLATE', 'LegacyViewer',
  'ResumeTip', 'NEW_UI'
];

for (const file of walk('src')) {
  const src = readFileSync(file, 'utf8');

  const imported = new Set();
  for (const m of src.matchAll(/import\s*\{([^}]*)\}\s*from/g)) {
    for (const part of m[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/).pop().trim();
      if (name) imported.add(name);
    }
  }

  const declared = new Set();
  for (const m of src.matchAll(/(?:const|let|var|function)\s+([A-Za-z_$][\w$]*)/g)) declared.add(m[1]);
  // 解构（含 ctx 解构与普通解构）
  for (const m of src.matchAll(/(?:const|let|var)\s*\{([^}]*)\}\s*=/g)) {
    for (const part of m[1].split(',')) {
      const name = part.trim().split(':').pop().split('=')[0].trim();
      if (name) declared.add(name);
    }
  }
  // 函数参数解构：function createX({ Store, Toast }) / ({ a }, b) => …
  for (const m of src.matchAll(/function\s+[A-Za-z_$][\w$]*\s*\(\s*\{([^}]*)\}/g)) {
    for (const part of m[1].split(',')) {
      const name = part.trim().split(':').pop().split('=')[0].trim();
      if (name) declared.add(name);
    }
  }

  // 去掉 import 行与注释/字符串，避免把 import 本身或注释文字算成使用
  const body = stripNoise(src.split('\n').filter((l) => !/^\s*import\s/.test(l)).join('\n'));

  const missing = [];
  for (const helper of Object.keys(HELPERS)) {
    const esc = helper.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const used = new RegExp('(^|[^\\w$.])' + esc + '\\s*\\(', 'm').test(body);
    if (used && !imported.has(helper) && !declared.has(helper)) missing.push(helper + '（' + HELPERS[helper] + '）');
  }
  for (const obj of CONTEXT_OBJECTS) {
    const esc = obj.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // (?!\s*:) 排除「对象字面量的键」这种用法，例如 __CD2PL_DBG 里的 NEW_UI: () => …
    const used = new RegExp('(^|[^\\w$.])' + esc + '\\b(?!\\s*:)', 'm').test(body);
    if (used && !imported.has(obj) && !declared.has(obj)) missing.push(obj + '（应从 ctx 解构）');
  }
  for (const c of Object.keys(CONSTANTS)) {
    const esc = c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const used = new RegExp('(^|[^\\w$.])' + esc + '\\b(?!\\s*:)', 'm').test(body);
    if (used && !imported.has(c) && !declared.has(c)) missing.push(c + '（' + CONSTANTS[c] + '）');
  }

  if (missing.length) problems.push({ file, missing });
}

if (!problems.length) {
  console.log('check-imports: 工具函数与模块级单例的引用都有来源（import 或 ctx 解构）。');
  process.exit(0);
}

console.error('check-imports: 发现未声明的引用（构建不会报错，运行到才崩）：');
for (const p of problems) {
  console.error('  ' + p.file);
  for (const m of p.missing) console.error('    - ' + m);
}
process.exit(1);
