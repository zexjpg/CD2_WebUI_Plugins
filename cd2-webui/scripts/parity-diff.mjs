// 构建产物等价性对比：把两份 .user.js 切成 token 流（忽略空白、注释、字符串内容差异），
// 做多重集合比较。用途：机械搬代码时确认“只是搬了位置，没有改逻辑”。
//
// 为什么按 token 而不是按行：Rollup 会按模块重新打印代码（缩进、换行、对象字面量展开），
// 按行比较会把纯格式变化当成差异，噪音太大。
//
// 用法：node scripts/parity-diff.mjs <baseline.user.js> <new.user.js>
// 环境变量：PARITY_LIMIT（每个方向最多打印多少条，默认 40）

import { readFileSync } from 'node:fs';

const [, , basePath, newPath] = process.argv;
if (!basePath || !newPath) {
  console.error('用法：node scripts/parity-diff.mjs <baseline.user.js> <new.user.js>');
  process.exit(2);
}

function tokenize(path) {
  let raw = readFileSync(path, 'utf8');
  // 去掉 userscript 元数据头
  raw = raw.replace(/^\/\/ ==UserScript==[\s\S]*?\/\/ ==\/UserScript==\n/, '');
  // 去掉注释（保留字符串字面量）
  raw = raw.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:\\])\/\/[^\n]*/g, '$1 ');
  const re = /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`|[A-Za-z_$][\w$]*|\d+(?:\.\d+)?|===|!==|>>>|<<|>>|=>|\*\*|[+\-*/%&|^!~<>=?:;,.(){}[\]]/g;
  const counts = new Map();
  const bump = (t) => counts.set(t, (counts.get(t) || 0) + 1);
  // Rollup 在多个模块导入同名绑定时会生成 `name$1` 这样的别名（例如 fmtTime -> fmtTime$1、
  // $ -> $1）。这不是代码差异，归一化掉，否则对比全是噪音。
  const normalize = (t) => {
    if (/^[A-Za-z_$][\w$]*\$\d+$/.test(t)) return t.replace(/\$\d+$/, '');
    if (/^\$\d+$/.test(t)) return '$';
    return t;
  };
  for (const m of raw.match(re) || []) bump(normalize(m));
  return counts;
}

const a = tokenize(basePath);
const b = tokenize(newPath);

const onlyBase = [];
const onlyNew = [];
for (const [t, n] of a) {
  const d = n - (b.get(t) || 0);
  if (d > 0) onlyBase.push([t, d]);
}
for (const [t, n] of b) {
  const d = n - (a.get(t) || 0);
  if (d > 0) onlyNew.push([t, d]);
}

const sum = (list) => list.reduce((s, [, n]) => s + n, 0);

console.log(`token 种类：基线 ${a.size}  新版 ${b.size}`);
console.log(`只在基线里出现：${onlyBase.length} 种 / ${sum(onlyBase)} 个`);
console.log(`只在新版里出现：${onlyNew.length} 种 / ${sum(onlyNew)} 个`);

const LIMIT = Number(process.env.PARITY_LIMIT || 40);
const dump = (label, list) => {
  if (!list.length) return;
  console.log(`\n--- ${label} ---`);
  for (const [t, n] of list.slice(0, LIMIT)) console.log(`  ${n}x  ${JSON.stringify(t).slice(0, 120)}`);
  if (list.length > LIMIT) console.log(`  …还有 ${list.length - LIMIT} 种`);
};
dump('只在基线里', onlyBase);
dump('只在新版里', onlyNew);

const identical = !onlyBase.length && !onlyNew.length;
console.log(identical ? '\n结论：token 流完全一致（纯搬运）。' : '\n结论：存在 token 差异，请人工确认是否预期。');
process.exit(identical ? 0 : 1);
