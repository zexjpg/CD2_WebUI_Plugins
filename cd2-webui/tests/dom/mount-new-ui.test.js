// DOM 集成测试（新版界面分支）：探针返回 200 时走新版路径。
//
// 和 mount.test.js 的区别：那边测旧版分支（探针 404），这边测新版分支
// （解码器钩子 + 书签刻度 + 直链换片）。两条分支的装配不同，都要覆盖。

import { describe, it, expect, beforeAll } from 'vitest';
import { Window } from 'happy-dom';
import 'fake-indexeddb/auto';

let win;
let dbg;

beforeAll(async () => {
  win = new Window({ url: 'http://localhost:19798/?page=files&path=/' });

  const expose = (name, value) => {
    try { globalThis[name] = value; } catch (e) { /* 只读全局，跳过 */ }
  };

  expose('window', win);
  expose('document', win.document);
  expose('location', win.location);
  expose('localStorage', win.localStorage);
  expose('sessionStorage', win.sessionStorage);
  expose('MutationObserver', win.MutationObserver);
  expose('PointerEvent', win.PointerEvent);
  expose('Event', win.Event);
  expose('KeyboardEvent', win.KeyboardEvent);
  expose('HTMLElement', win.HTMLElement);
  expose('Node', win.Node);
  expose('getComputedStyle', win.getComputedStyle.bind(win));
  expose('requestAnimationFrame', (cb) => setTimeout(() => cb(Date.now()), 0));
  expose('innerWidth', 1280);
  expose('innerHeight', 800);
  win.indexedDB = globalThis.indexedDB;

  // 探针：200 => 新版界面
  globalThis.fetch = async () => ({ ok: true, status: 200 });
  globalThis.setInterval = () => 0;
  globalThis.clearInterval = () => {};

  await import('../../src/main.js');
  for (let i = 0; i < 40 && !win.__CD2PL_DBG; i++) {
    await new Promise((r) => setTimeout(r, 25));
  }
  dbg = win.__CD2PL_DBG;
});

describe('新版界面分支', () => {
  it('探针判定为新版界面', () => {
    expect(dbg).toBeTruthy();
    expect(dbg.NEW_UI()).toBe(true);
  });

  it('抽屉挂载完成', () => {
    expect(document.querySelector('.c2p-drawer')).toBeTruthy();
  });

  it('新版播放器适配器都在（书签带 + 窗口化 + 门面）', () => {
    expect(typeof dbg.Cd2Win.watch).toBe('function');
    // Player 的方法组来自 player/new-ui/bookmark-band.js
    expect(typeof dbg.UI.renderMarks).toBe('function');
  });
});
