// 装载冒烟测试：用最小桩把入口完整跑一遍。
//
// 目的：抓「构建通过、一装就崩」的问题——典型是 TDZ（`Cannot access 'X' before initialization`）。
// 这类错误在 token 级等价性对比里看不出来，因为它是装配顺序问题，不是代码内容差异。
//
// 桩的边界：`window.indexedDB` 故意留空，boot() 会在第一行就退出，
// 所以这里只验证「脚本顶层求值 + 装配 + start()」这一段不抛错（真实浏览器里
// document-start 阶段跑的就是这一段，后面的 DOM 逻辑靠真机回归）。

import { describe, it, expect, beforeAll } from 'vitest';

let importError = null;
let windowStub;

beforeAll(async () => {
  windowStub = { CdMedia: undefined, indexedDB: undefined };
  const documentStub = {
    readyState: 'loading', // 让 boot 挂到 DOMContentLoaded，不进入 DOM 逻辑
    addEventListener() {},
    querySelectorAll: () => [],
    querySelector: () => null,
    createElement: () => ({ style: {}, classList: { add() {}, remove() {} }, addEventListener() {} }),
    head: { appendChild() {} },
    body: { appendChild() {} },
    documentElement: { addEventListener() {} },
    contains: () => false
  };
  const storage = {
    get length() { return 0; },
    key: () => null,
    getItem: () => null,
    setItem() {},
    removeItem() {}
  };

  globalThis.window = windowStub;
  globalThis.document = documentStub;
  globalThis.localStorage = storage;
  globalThis.location = {
    protocol: 'http:',
    host: 'localhost:19798',
    origin: 'http://localhost:19798',
    search: ''
  };
  globalThis.getComputedStyle = () => ({ display: 'block', visibility: 'visible', opacity: '1' });
  globalThis.fetch = () => new Promise(() => {}); // 探针不会真的发出去
  globalThis.innerWidth = 1280;
  globalThis.innerHeight = 800;

  try {
    await import('../../src/main.js');
  } catch (e) {
    importError = e;
  }
});

describe('入口装载', () => {
  it('顶层求值不抛错（装配顺序 / TDZ 回归）', () => {
    expect(importError && importError.stack).toBeFalsy();
  });

  it('脚本主体确实执行了（防重复注入的守卫被置位）', () => {
    expect(windowStub.__CD2PL_M__).toBe(true);
  });

  it('解码器钩子在求值时就把 window.CdMedia 换成了访问器', () => {
    const desc = Object.getOwnPropertyDescriptor(windowStub, 'CdMedia');
    expect(typeof desc.get).toBe('function');
    expect(typeof desc.set).toBe('function');
  });
});
