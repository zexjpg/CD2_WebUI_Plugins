// 重复注入冒烟测试：脚本管理器把同一份脚本执行两遍（或页面里同时有别的版本）时，
// 第二次必须是安全的空操作——不抛错、不二次挂载、不重复装访问器。
//
// 第一道闸是 wire.js 里的 window.__CD2PL_M__；第二道是 decoder-hook 的访问器标记
// （它在 start() 之前求值，守卫拦不住它）。

import { describe, it, expect, beforeAll } from 'vitest';

let err = null;
let windowStub;
const docListeners = [];

beforeAll(async () => {
  windowStub = { CdMedia: undefined, indexedDB: undefined }; // indexedDB 空 => boot 首行退出

  const documentStub = {
    readyState: 'loading',
    addEventListener(type) { docListeners.push(type); },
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
  globalThis.location = { protocol: 'http:', host: 'localhost:19798', origin: 'http://localhost:19798', search: '' };
  globalThis.getComputedStyle = () => ({ display: 'block', visibility: 'visible', opacity: '1' });
  globalThis.fetch = () => new Promise(() => {});
  globalThis.innerWidth = 1280;
  globalThis.innerHeight = 800;

  try {
    await import('../../src/main.js');   // 第一次注入
    const { vi } = await import('vitest');
    vi.resetModules();
    await import('../../src/main.js');   // 第二次注入（重新求值整个入口）
  } catch (e) {
    err = e;
  }
});

describe('重复注入', () => {
  it('连续执行两次入口不抛错', () => {
    expect(err && err.stack).toBeFalsy();
  });

  it('守卫只让第一次启动流程跑一次（DOMContentLoaded 只挂一次）', () => {
    expect(windowStub.__CD2PL_M__).toBe(true);
    expect(docListeners.filter((t) => t === 'DOMContentLoaded').length).toBe(1);
  });

  it('第二次不会重装 CdMedia 访问器，原访问器仍然可用', () => {
    const desc = Object.getOwnPropertyDescriptor(windowStub, 'CdMedia');
    expect(typeof desc.get).toBe('function');
    expect(desc.get.__cd2p).toBe(true);

    const lib = { Decoder: function Decoder() {} };
    windowStub.CdMedia = lib;
    expect(windowStub.CdMedia).toBe(lib);
    expect(typeof windowStub.CdMedia.Decoder).toBe('function');
  });
});
