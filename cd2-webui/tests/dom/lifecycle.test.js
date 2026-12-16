// 生命周期（DOM 集成）：真实挂载后，卸载 / 停止能收回全局资源。
//
// 覆盖：
// - boot 只起 1 个轮询（旧版 600ms），stop() 后清空
// - UI.unmount() 摘掉 document 快捷键监听、断开主题观察者、移除挂载节点
// - 重复注入：同一份入口连续求值两次，只装配一次、只挂一个根节点

import { describe, it, expect, beforeAll } from 'vitest';
import { Window } from 'happy-dom';
import 'fake-indexeddb/auto';

let win;
let dbg;
let bootError = null;
const live = new Map(); // 脚本起的轮询：id -> ms
let seq = 0;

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

  globalThis.fetch = async () => ({ ok: false, status: 404 }); // 旧版分支

  globalThis.setInterval = (fn, ms) => { const id = ++seq; live.set(id, ms); return id; };
  globalThis.clearInterval = (id) => { live.delete(id); };

  try {
    await import('../../src/main.js');
    for (let i = 0; i < 40 && !win.__CD2PL_DBG; i++) {
      await new Promise((r) => setTimeout(r, 25));
    }
    dbg = win.__CD2PL_DBG;
  } catch (e) {
    bootError = e;
  }
});

describe('生命周期（DOM 集成）', () => {
  it('boot 成功且只起了 1 个轮询', () => {
    expect(bootError && bootError.stack).toBeFalsy();
    expect(dbg).toBeTruthy();
    expect(live.size).toBe(1);
    expect([...live.values()][0]).toBe(600);
  });

  it('重复求值入口不会二次装配（防重复注入）', async () => {
    const { vi } = await import('vitest');
    vi.resetModules();
    await expect(import('../../src/main.js')).resolves.toBeTruthy();
    expect(document.querySelectorAll('.c2p-root').length).toBe(1);
    expect(live.size).toBe(1); // 没有多起轮询
  });

  it('UI.unmount() 摘掉快捷键监听并移除挂载节点', () => {
    const ui = dbg.UI;
    ui.setOpen(false);

    document.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'l', ctrlKey: true }));
    expect(ui.open).toBe(true); // 卸载前快捷键有效

    ui.setOpen(false);
    ui.unmount();
    expect(document.querySelector('.c2p-root')).toBeNull();

    document.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'l', ctrlKey: true }));
    expect(ui.open).toBe(false); // 卸载后监听已摘
  });

  it('stop() 清掉 boot 起的轮询', () => {
    expect(typeof dbg.stop).toBe('function');
    dbg.stop();
    expect(live.size).toBe(0);
  });
});
