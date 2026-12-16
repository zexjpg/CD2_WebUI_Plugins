// 生命周期测试：boot 起的轮询 / 观察者都能被 stop() 释放。
//
// 审计结论（Phase 6）：boot 里的 setInterval 和 MutationObserver 原来没有句柄，
// 页面级常驻没问题，但没法在测试里确认「能释放」、也没法在双实例/卸载场景收尾。
// 这里用桩环境直接驱动 createBoot，断言资源登记与释放。

import { describe, it, expect, afterEach } from 'vitest';
import { createBoot } from '../../src/app/boot.js';

let restore = null;

afterEach(() => {
  if (restore) { restore(); restore = null; }
});

function setup({ newUi, legacyLoaded }) {
  const intervals = [];
  const cleared = [];
  const styles = [];
  let seq = 0;

  const origSet = globalThis.setInterval;
  const origClear = globalThis.clearInterval;
  const origMO = globalThis.MutationObserver;

  globalThis.setInterval = (fn, ms) => {
    const id = ++seq;
    intervals.push({ id, ms });
    return id;
  };
  globalThis.clearInterval = (id) => { cleared.push(id); };

  const observers = [];
  globalThis.MutationObserver = class {
    constructor(cb) { this.cb = cb; this.disconnected = false; observers.push(this); }
    observe(target, opts) { this.target = target; this.opts = opts; }
    disconnect() { this.disconnected = true; }
  };

  globalThis.document = {
    createElement: (tag) => ({ tag, textContent: '' }),
    head: { appendChild: (el) => styles.push(el) },
    body: {},
    documentElement: {}
  };
  globalThis.window = { indexedDB: {}, __CD2PL_DBG: null, __CD2PL_LOADED__: !!legacyLoaded };
  globalThis.fetch = async () => ({ ok: !!newUi, status: newUi ? 200 : 404 });

  const calls = { mount: 0, resume: 0, decorate: 0, hook: 0 };
  const deps = {
    Store: { settings: {}, init: async () => {}, saveSettings: async () => {} },
    CD2: { decorateRows: () => calls.decorate++ },
    UI: { mount: () => calls.mount++, resumePending: () => calls.resume++, updateStatus() {} },
    Player: { watch() {} },
    PlayerOld: { attach() {}, detach() {}, video: null },
    Cd2Win: { watch() {} },
    LegacyViewer: { findVideo: () => null },
    PlayerView: {},
    Exporter: {}, BmEditor: {}, ItemEditor: {},
    Toast: { show() {} },
    STYLE: '/* style */',
    hookPlayerScript: () => calls.hook++,
    debounce: (fn) => fn
  };

  restore = () => {
    globalThis.setInterval = origSet;
    globalThis.clearInterval = origClear;
    globalThis.MutationObserver = origMO;
  };

  return { boot: createBoot(deps), intervals, cleared, observers, calls, styles };
}

describe('boot 生命周期', () => {
  it('旧版模式：起 1 个 600ms 轮询 + 1 个 DOM 观察者，stop() 后都释放', async () => {
    const { boot, intervals, cleared, observers } = setup({ newUi: false });
    await boot();

    expect(intervals.length).toBe(1);
    expect(intervals[0].ms).toBe(600);
    expect(observers.length).toBe(1);
    expect(observers[0].disconnected).toBe(false);

    boot.stop();
    expect(cleared).toEqual([intervals[0].id]);
    expect(observers[0].disconnected).toBe(true);

    // 幂等：再 stop 一次不会重复释放
    boot.stop();
    expect(cleared.length).toBe(1);
  });

  it('新版模式：起 1 个 300ms 轮询 + 调解码器钩子，stop() 后释放', async () => {
    const { boot, intervals, cleared, observers, calls } = setup({ newUi: true });
    await boot();

    expect(intervals.length).toBe(1);
    expect(intervals[0].ms).toBe(300);
    expect(calls.hook).toBe(1);
    expect(observers.length).toBe(1);

    boot.stop();
    expect(cleared).toEqual([intervals[0].id]);
    expect(observers[0].disconnected).toBe(true);
  });

  it('调试出口里带 stop（console 可手动收尾）', async () => {
    const { boot } = setup({ newUi: false });
    await boot();
    expect(typeof globalThis.window.__CD2PL_DBG.stop).toBe('function');
    expect(globalThis.window.__CD2PL_DBG.stop).toBe(boot.stop);
  });

  it('检测到旧版单版脚本也在运行时，额外注入 .pl-root 样式还原补丁', async () => {
    const { boot, styles } = setup({ newUi: false, legacyLoaded: true });
    await boot();
    expect(styles.some((s) => String(s.textContent).includes('.mc-player .pl-root'))).toBe(true);
    boot.stop();
  });
});
