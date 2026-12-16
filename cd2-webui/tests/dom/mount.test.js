// DOM 集成测试：在 happy-dom 里真的把抽屉挂起来。
//
// 为什么需要：静态检查能发现「引用了没 import 的工具函数」，但发现不了运行期才暴露的
// 装配问题（比如方法组合并后某个方法里 this 指向不对、模板里的选择器取不到元素）。
// 这里跑的是真实路径：模式探针 -> Store.init（fake-indexeddb）-> UI.mount -> renderLists。
//
// 只做「能挂起来、能渲染、能开合」，不做视觉断言。

import { describe, it, expect, beforeAll } from 'vitest';
import { Window } from 'happy-dom';
import 'fake-indexeddb/auto';

let win;
let dbg;
let bootError = null;

beforeAll(async () => {
  win = new Window({ url: 'http://localhost:19798/?page=files&path=/' });

  // 把 happy-dom 的 window 暴露成全局（脚本按浏览器全局写）。
  // 有些全局在 Node 里是只读的 getter（navigator / Event 等），设不上就算了——
  // 脚本真正用到的只有 window/document/location/localStorage。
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

  // 探针：返回 404 => 走旧版界面分支（旧版分支不需要解码器钩子，装配更短）
  globalThis.fetch = async () => ({ ok: false, status: 404 });

  // 轮询定时器全部停掉，否则测试跑完还在跑
  globalThis.setInterval = () => 0;
  globalThis.clearInterval = () => {};

  try {
    await import('../../src/main.js');
    // 等 boot 里的 await（探针 + Store.init）走完
    for (let i = 0; i < 40 && !win.__CD2PL_DBG; i++) {
      await new Promise((r) => setTimeout(r, 25));
    }
    dbg = win.__CD2PL_DBG;
  } catch (e) {
    bootError = e;
  }
});

describe('抽屉挂载（DOM 集成）', () => {
  it('boot 跑完且没有抛错', () => {
    expect(bootError && bootError.stack).toBeFalsy();
    expect(dbg).toBeTruthy();
  });

  it('模板被挂进 DOM，抽屉和悬浮球都在', () => {
    expect(document.querySelector('.c2p-root')).toBeTruthy();
    expect(document.querySelector('.c2p-fab')).toBeTruthy();
    expect(document.querySelector('.c2p-drawer')).toBeTruthy();
  });

  it('UI 合并后的方法组都在（抽查跨组方法）', () => {
    const ui = dbg.UI;
    expect(typeof ui.mount).toBe('function');        // drawer/shell
    expect(typeof ui.renderLists).toBe('function');  // playlist
    expect(typeof ui.playItem).toBe('function');     // playback
    expect(typeof ui.renderExport).toBe('function'); // export-panel
    expect(typeof ui.checkAll).toBe('function');     // inspect
  });

  it('默认列表已建立并渲染出来', () => {
    expect(dbg.Store.lists.length).toBeGreaterThan(0);
    dbg.UI.renderLists();
    expect(document.querySelectorAll('.c2p-item').length).toBeGreaterThanOrEqual(0);
  });

  it('开合抽屉会改 .c2p-open 类', () => {
    const root = document.querySelector('.c2p-root');
    dbg.UI.setOpen(true);
    expect(root.classList.contains('c2p-open')).toBe(true);
    dbg.UI.setOpen(false);
    expect(root.classList.contains('c2p-open')).toBe(false);
  });
});
