// 选择器集中化的守卫测试。
//
// 1) SEL 里每个值都必须是非空字符串（防止改名/漏值）。
// 2) src/ 下除 cd2/selectors.js 外，不允许再出现 CD2 侧的选择器字面量——
//    否则「CD2 改版只改一处」就又退化了。
//
// 判断「CD2 侧选择器」的口径：字符串看起来像选择器（以 . 或 [ 开头，或含逗号分隔的类名），
// 且命中 CD2 的类名/属性特征，且不是我们自己的 .c2p-* 前缀。

import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { SEL } from '../../src/cd2/selectors.js';

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith('.js')) out.push(p);
  }
  return out;
}

// 从源码里抠出所有字符串字面量（去注释后）
function stringLiterals(src) {
  let s = src.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:\\])\/\/[^\n]*/g, '$1 ');
  const out = [];
  for (const m of s.matchAll(/'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"/g)) {
    out.push(m[1] !== undefined ? m[1] : m[2]);
  }
  return out;
}

const CD2_HINTS = [
  '.mc-player', '.ap-root', '.pl-', '.ap-', '.file-', '.files-', '.viewer',
  '.breadcrumb', '.fa-folder', 'role="dialog"', 'role="slider"', 'cd-player',
  'aria-label^="Open "'
];

function looksLikeCd2Selector(s) {
  if (!s || s.includes('c2p-')) return false;
  // CSS 文本（注入 <style> 的那段双脚本兼容补丁）不是选择器查询，跳过
  if (s.includes('{') || s.includes('}')) return false;
  // 我们自己的 data-* 属性（data-pl-decorated 等）不算 CD2 选择器
  if (/^\[data-/.test(s)) return false;
  if (!/(^|[\s,>])(\.[a-z]|\[[a-z])/i.test(s)) return false;
  return CD2_HINTS.some((h) => s.includes(h));
}

describe('选择器集中化', () => {
  it('SEL 每个值都是非空字符串', () => {
    const entries = Object.entries(SEL);
    expect(entries.length).toBeGreaterThan(20);
    for (const [k, v] of entries) {
      expect(typeof v, k).toBe('string');
      expect(v.trim().length, k).toBeGreaterThan(0);
    }
  });

  it('没有重复的键（防止 copy-paste 覆盖）', () => {
    const keys = Object.keys(SEL);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('src 下不再散落 CD2 选择器字面量（selectors.js 除外）', () => {
    const offenders = [];
    for (const file of walk('src')) {
      if (file.replace(/\\/g, '/').endsWith('cd2/selectors.js')) continue;
      for (const lit of stringLiterals(readFileSync(file, 'utf8'))) {
        if (looksLikeCd2Selector(lit)) offenders.push({ file, lit });
      }
    }
    expect(offenders).toEqual([]);
  });
});
