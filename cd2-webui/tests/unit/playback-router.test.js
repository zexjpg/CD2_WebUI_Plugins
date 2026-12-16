// 播放路由决策单测（playback/router.js + controllers/）。
//
// 拆 router 的主要收益就是这里：以前「选哪个播放器、走新版还是旧版分支」埋在 UI 的
// playItem / playWithCd2 里（还带 if (NEW_UI)），没法测；现在可以注入假依赖直接断言
// 哪条路线被选中、参数对不对。
//
// 不测轮询类 helper（waitSeek / clickFile / gotoDir 会 sleep 轮询 DOM），那些靠真机回归。

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createPlaybackRouter } from '../../src/playback/router.js';

function makeDeps(over = {}) {
  const item = { id: 'i1', mount: '/mnt', rel: '/dir/a.mp4', title: 'a' };
  const list = { id: 'l1', items: [item] };
  const deps = {
    Store: { settings: { useBuiltinPlayer: false }, active: list },
    CD2: { getPath: () => '/dir', rows: () => [], mountOf: () => '/mnt', relOf: () => '' },
    GRPC: { has: () => true },
    getNewUi: () => true,
    Toast: { show: vi.fn() },
    NP: {
      find: () => null, dec: null,
      swapTo: vi.fn(async () => true),
      refresh: vi.fn(), duration: () => 0, path: () => '', title: () => '', flowing: () => false
    },
    Player: { item: null, el: null, seek: vi.fn(async () => {}) },
    PlayerOld: { item: null, video: null, overlay: null },
    PlayerView: { isOpen: false, list: null, open: vi.fn(async () => {}), load: vi.fn(async () => {}) },
    ...over
  };
  return { deps, item, list, router: createPlaybackRouter(deps) };
}

const saved = {};
beforeEach(() => {
  // legacy 分支会读 document / location / sessionStorage
  saved.document = globalThis.document;
  saved.location = globalThis.location;
  saved.sessionStorage = globalThis.sessionStorage;
  globalThis.document = { querySelector: () => null, querySelectorAll: () => [] };
  globalThis.location = { pathname: '/', href: '' };
  globalThis.sessionStorage = {
    _m: new Map(),
    setItem(k, v) { this._m.set(k, v); },
    getItem(k) { return this._m.has(k) ? this._m.get(k) : null; },
    removeItem(k) { this._m.delete(k); }
  };
});
afterEach(() => {
  globalThis.document = saved.document;
  globalThis.location = saved.location;
  globalThis.sessionStorage = saved.sessionStorage;
});

describe('router.play：内置播放器 / CD2 的分流', () => {
  it('item 为空直接返回', async () => {
    const { router, deps } = makeDeps();
    await router.play(null, 10);
    expect(deps.PlayerView.open).not.toHaveBeenCalled();
    expect(deps.NP.swapTo).not.toHaveBeenCalled();
  });

  it('勾了内置播放器且有令牌：走 PlayerView.open', async () => {
    const { router, deps, item, list } = makeDeps();
    deps.Store.settings.useBuiltinPlayer = true;
    await router.play(item, 10);
    expect(deps.PlayerView.open).toHaveBeenCalledWith(list, 0, 10);
    expect(deps.PlayerView.load).not.toHaveBeenCalled();
  });

  it('内置播放器已开着：原地换片走 load，并换绑 list', async () => {
    const { router, deps, item, list } = makeDeps();
    deps.Store.settings.useBuiltinPlayer = true;
    deps.PlayerView.isOpen = true;
    await router.play(item, 10);
    expect(deps.PlayerView.load).toHaveBeenCalledWith(0, 10);
    expect(deps.PlayerView.list).toBe(list);
    expect(deps.PlayerView.open).not.toHaveBeenCalled();
  });

  it('没有令牌时即使勾了内置播放器也不走内置', async () => {
    // getNewUi 是函数值，router 构造时就解构了，必须在 makeDeps 里传
    const { router, deps, item } = makeDeps({ GRPC: { has: () => false }, getNewUi: () => false });
    deps.Store.settings.useBuiltinPlayer = true;
    await router.play(item, 30);
    expect(deps.PlayerView.open).not.toHaveBeenCalled();
    // 退回 CD2 路线：旧版分支写了 pending 并跳转
    expect(sessionStorage.getItem('cd2pl.pending')).toBeTruthy();
  });

  it('没勾内置播放器：走 CD2 播放器', async () => {
    const { router, deps, item } = makeDeps();
    deps.NP.find = () => ({});
    deps.NP.dec = { destroyed: false };
    deps.Player.item = item;
    await router.play(item, 30);
    expect(deps.Player.seek).toHaveBeenCalledWith(30);
    expect(deps.PlayerView.open).not.toHaveBeenCalled();
  });
});

describe('router.playWithCd2：新版 / 旧版分支', () => {
  it('新版 + 正在播当前条目 + seek：不换片，直接跳时间', async () => {
    const { router, deps, item } = makeDeps();
    deps.NP.find = () => ({});
    deps.NP.dec = { destroyed: false };
    deps.Player.item = item;
    await router.playWithCd2(item, 42);
    expect(deps.Player.seek).toHaveBeenCalledWith(42);
    expect(deps.NP.swapTo).not.toHaveBeenCalled();
    expect(deps.Toast.show).not.toHaveBeenCalled();
  });

  it('新版 + 播放器开着但换条目：直链换片 swapTo(full, seek)', async () => {
    const { router, deps, item } = makeDeps();
    deps.NP.find = () => ({});
    deps.NP.dec = { destroyed: false };
    await router.playWithCd2(item, 42);
    expect(deps.NP.swapTo).toHaveBeenCalledWith('/mnt/dir/a.mp4', 42);
    expect(deps.Toast.show).toHaveBeenCalledWith(expect.stringContaining('正在换到'), 1500);
  });

  it('新版 + 没有正在播的条目：swapTo 成功后不再走兜底', async () => {
    const { router, deps, item } = makeDeps();
    deps.NP.find = () => ({});
    deps.NP.dec = { destroyed: false };
    await router.playWithCd2(item, 5);
    expect(deps.NP.swapTo).toHaveBeenCalledWith('/mnt/dir/a.mp4', 5);
    // 换了片就直接返回：不会去点文件/跳转
    expect(deps.Toast.show).toHaveBeenCalledTimes(1);
  });

  it('旧版 + 跨目录：写入 pending 并整页跳转，不碰新版接口', async () => {
    const { router, deps, item } = makeDeps({ getNewUi: () => false });
    deps.CD2.getPath = () => '/other';
    deps.NP.find = () => ({});
    deps.NP.dec = { destroyed: false };
    deps.Player.item = item;

    await router.playWithCd2(item, 7);

    const pending = JSON.parse(sessionStorage.getItem('cd2pl.pending'));
    expect(pending).toMatchObject({ mount: '/mnt', rel: '/dir/a.mp4', seek: 7 });
    expect(location.href).toBe('/?page=files&path=' + encodeURIComponent('/mnt/dir'));
    expect(deps.NP.swapTo).not.toHaveBeenCalled();
    expect(deps.Player.seek).not.toHaveBeenCalled();
  });

  it('旧版 + 目标不是当前旧版播放器在播的条目：走整页续接', async () => {
    const { router, deps, item } = makeDeps({ getNewUi: () => false });
    deps.PlayerOld.item = item;
    deps.PlayerOld.video = { currentTime: 0 };
    // overlay 为 null：isVisible 条件不成立（node 环境没有布局），走整页续接
    deps.PlayerOld.overlay = null;
    await router.playWithCd2(item, 9);
    expect(sessionStorage.getItem('cd2pl.pending')).toBeTruthy();
    expect(deps.PlayerOld.video.currentTime).toBe(0);
  });
});

describe('router.helpers', () => {
  it('暴露共享操作（closePlayer / clickFile / waitSeek / gotoDir 等）', () => {
    const { router } = makeDeps();
    for (const name of [
      'closePlayer', 'bootstrapPlayer', 'waitSeekOld', 'waitSeek', 'seekInPlayer',
      'gotoDir', 'waitPath', 'rowByName', 'clickFile', 'waitPlayer'
    ]) {
      expect(typeof router.helpers[name], name).toBe('function');
    }
  });
});
