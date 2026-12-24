// 悬停预览影片信息（controller）的 DOM 行为测试（happy-dom）。
//
// 覆盖用户确认的规则：有缓存立即显示、无缓存等触发延时再读、鼠标可移入浮层、
// 移开延时隐藏、开关关闭不触发、无 NFO 显示文件清单（超出用 … 表示）、刷新按钮清缓存重读。

import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { Window } from 'happy-dom';
import { createMoviePreview } from '../../src/features/movie-preview/controller.js';
import { RECORD_VERSION } from '../../src/features/movie-preview/resolver.js';

let win;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const live = [];

beforeAll(() => {
  win = new Window({ url: 'http://localhost:19798/?page=files&path=%2F115open%2FJAV%2FFC2_CN' });
  const expose = (n, v) => { try { globalThis[n] = v; } catch (e) { /* 只读全局 */ } };
  expose('window', win);
  expose('document', win.document);
  expose('location', win.location);
  expose('HTMLElement', win.HTMLElement);
  expose('Node', win.Node);
  expose('Event', win.Event);
  expose('MouseEvent', win.MouseEvent);
  expose('KeyboardEvent', win.KeyboardEvent);
  expose('getComputedStyle', win.getComputedStyle.bind(win));
  expose('innerWidth', 1280);
  expose('innerHeight', 800);
});

afterEach(() => {
  while (live.length) {
    const mp = live.pop();
    try { mp.destroy(); } catch (e) { /* 忽略 */ }
  }
  document.body.innerHTML = '';
});

const DIR = '/115open/JAV/FC2_CN';
const PATH = DIR + '/FC2-3069915-C';

function mkRecord(path, extra) {
  return Object.assign({
    v: RECORD_VERSION,
    path,
    name: path.split('/').pop(),
    ts: Date.now(),
    status: 'ok',
    nfo: { name: 'FC2-3069915-C.nfo', size: 1048 },
    data: {
      title: '测试影片',
      year: 2021,
      runtime: 86,
      rating: 4.3,
      mpaa: 'NC-17',
      tagline: '发行日期 2021-08-14',
      genres: ['HEV1', '1080P', '片商: FC2'],
      studio: 'FC2',
      actors: [{ name: '未知演员', role: '' }],
      directors: [],
      credits: [],
      plot: '剧情简介'
    },
    poster: { file: path + '/x-poster.jpg', url: 'https://thumb.example/1' },
    video: { name: 'FC2-3069915-C.mp4', path: path + '/FC2-3069915-C.mp4', size: 5 },
    total: 2,
    files: []
  }, extra || {});
}

function setup(opts = {}) {
  document.body.innerHTML =
    '<div class="c2p-root">' +
      '<div class="c2p-dir-row" data-c2p-dir="1" data-c2p-name="FC2-3069915-C" role="button">FC2-3069915-C</div>' +
      '<div class="c2p-dir-row" data-c2p-dir="1" data-c2p-name="plain" role="button">plain</div>' +
      '<div class="c2p-other">other</div>' +
    '</div>';
  const rows = document.querySelectorAll('[data-c2p-dir]');
  const store = {
    settings: Object.assign({
      moviePreview: true,
      moviePreviewDelay: 30,
      moviePreviewHideDelay: 20,
      moviePreviewCacheDays: 7,
      moviePreviewCacheMax: 999
    }, opts.settings || {}),
    saveSettings() {}
  };
  const mem = new Map();
  const cache = {
    _mem: mem,
    peek: (p) => (opts.peek === false ? null : (mem.get(p) || null)),
    get: async (p) => mem.get(p) || null,
    put: vi.fn(async (r) => { mem.set(r.path, r); }),
    del: vi.fn(async (p) => { mem.delete(p); }),
    clear: vi.fn(async () => { mem.clear(); }),
    stats: async () => ({ count: mem.size, bytes: 0 }),
    trim: vi.fn(async () => {})
  };
  if (opts.cacheRec) mem.set(opts.cacheRec.path, opts.cacheRec);

  const resolve = opts.resolve || vi.fn(async (path) => mkRecord(path));
  const resolver = { resolve };
  const grpc = { has: () => true, getSubFiles: vi.fn(async () => []) };
  const toast = { show: vi.fn() };
  const playerView = opts.playerView || { open: vi.fn(async () => {}) };
  const mp = createMoviePreview({
    Store: store,
    GRPC: grpc,
    CD2: Object.assign({ getPath: () => DIR }, opts.cd2 || {}),
    Toast: toast,
    isNewUi: () => true,
    cache,
    resolver,
    PlayerView: playerView
  });
  mp.mount();
  live.push(mp);
  return { mp, rows, store, cache, resolve, grpc, toast, playerView };
}

const hover = (el) => el.dispatchEvent(new win.MouseEvent('mouseover', { bubbles: true }));
const layer = () => document.querySelector('.c2p-mip');
const visible = () => !!layer() && layer().classList.contains('on');

describe('悬停预览：缓存与延时', () => {
  it('有缓存：立即显示（不等 0.5 秒、不重新读取）', () => {
    const t = setup({ cacheRec: mkRecord(PATH) });
    hover(t.rows[0]);
    expect(visible()).toBe(true);
    expect(layer().textContent).toContain('测试影片');
    expect(layer().textContent).toContain('1h 26m');
    expect(layer().textContent).toContain('片商: FC2');
    expect(layer().querySelector('img.c2p-mip-poster').getAttribute('src')).toBe('https://thumb.example/1');
    expect(t.resolve).not.toHaveBeenCalled();
  });

  it('只有 IndexedDB 缓存（内存无）：异步命中后立即显示', async () => {
    const t = setup({ cacheRec: mkRecord(PATH), peek: false });
    hover(t.rows[0]);
    expect(visible()).toBe(false); // 同一 tick 还在读缓存
    await sleep(5);
    expect(visible()).toBe(true);
    expect(t.resolve).not.toHaveBeenCalled();
  });

  it('无缓存：触发延时前不显示、不读取；延时后才读取并显示', async () => {
    const t = setup({ settings: { moviePreviewDelay: 40 } });
    hover(t.rows[0]);
    expect(visible()).toBe(false);
    await sleep(15);
    expect(visible()).toBe(false);
    expect(t.resolve).not.toHaveBeenCalled();
    await sleep(50);
    expect(t.resolve).toHaveBeenCalledTimes(1);
    expect(t.resolve).toHaveBeenCalledWith(PATH, { maxEntries: 999 });
    expect(visible()).toBe(true);
    expect(layer().textContent).toContain('测试影片');
  });

  it('延时内鼠标移开：取消读取，不弹浮层', async () => {
    const t = setup({ settings: { moviePreviewDelay: 40 } });
    hover(t.rows[0]);
    hover(document.querySelector('.c2p-other'));
    await sleep(70);
    expect(t.resolve).not.toHaveBeenCalled();
    expect(visible()).toBe(false);
  });

  it('开关关闭：悬停不触发', async () => {
    const t = setup({ settings: { moviePreview: false } });
    hover(t.rows[0]);
    await sleep(60);
    expect(t.resolve).not.toHaveBeenCalled();
    expect(visible()).toBe(false);
  });

  it('从已显示的文件夹换到无缓存文件夹：旧卡片立即收起，不残留到新卡片出现', async () => {
    const t = setup({ cacheRec: mkRecord(PATH), settings: { moviePreviewDelay: 60 } });
    hover(t.rows[0]);
    expect(visible()).toBe(true);
    hover(t.rows[1]); // plain：无缓存
    expect(visible()).toBe(false);
    expect(layer().textContent).not.toContain('测试影片');
    await sleep(110);
    expect(visible()).toBe(true);
    expect(t.resolve).toHaveBeenCalledWith(DIR + '/plain', { maxEntries: 999 });
  });
});

describe('悬停预览：鼠标进出浮层', () => {
  it('移到浮层上保持显示；移出浮层后延时隐藏', async () => {
    const t = setup({ cacheRec: mkRecord(PATH), settings: { moviePreviewHideDelay: 30 } });
    hover(t.rows[0]);
    expect(visible()).toBe(true);

    // 鼠标进入浮层
    hover(layer().querySelector('.c2p-mip-body'));
    await sleep(60);
    expect(visible()).toBe(true); // 保持

    // 鼠标移出浮层
    layer().dispatchEvent(new win.MouseEvent('mouseleave', { bubbles: false }));
    expect(visible()).toBe(true);
    await sleep(50);
    expect(visible()).toBe(false);
  });

  it('鼠标从行移到页面其它位置：延时后隐藏', async () => {
    const t = setup({ cacheRec: mkRecord(PATH), settings: { moviePreviewHideDelay: 25 } });
    hover(t.rows[0]);
    expect(visible()).toBe(true);
    hover(document.querySelector('.c2p-other'));
    await sleep(40);
    expect(visible()).toBe(false);
  });

  it('Esc 隐藏浮层', () => {
    const t = setup({ cacheRec: mkRecord(PATH) });
    hover(t.rows[0]);
    expect(visible()).toBe(true);
    document.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(visible()).toBe(false);
  });

  it('滚到页面其它区域时隐藏（浮层内滚动不隐藏）', () => {
    const t = setup({ cacheRec: mkRecord(PATH) });
    hover(t.rows[0]);
    // 浮层内滚动
    layer().querySelector('.c2p-mip-body').dispatchEvent(new win.Event('scroll', { bubbles: false }));
    expect(visible()).toBe(true);
  });
});

describe('悬停预览：无 NFO 文件清单与刷新', () => {
  it('无 NFO：显示文件列表，最多 10 条，超出用「… 还有 N 项」', async () => {
    const files = Array.from({ length: 24 }, (_, i) => 'file-' + String(i + 1).padStart(2, '0') + '.mp4');
    const filesRec = mkRecord(PATH, {
      status: 'files',
      nfo: null,
      data: null,
      poster: null,
      total: 25,
      files
    });
    const t = setup({ resolve: vi.fn(async () => filesRec), settings: { moviePreviewDelay: 10 } });
    hover(t.rows[0]);
    await sleep(40);
    expect(visible()).toBe(true);
    const box = layer();
    expect(box.textContent).toContain('未找到 NFO 文件');
    expect(box.textContent).toContain('共 25 项');
    expect(box.querySelectorAll('.c2p-mip-files li').length).toBe(11); // 10 条 + 省略行
    expect(box.querySelector('.c2p-mip-more').textContent).toContain('… 还有 15 项');
    expect(box.textContent).toContain('file-01.mp4');
  });

  it('点「↻ 刷新」：清掉该目录缓存并强制重读，内容更新', async () => {
    const t = setup({ cacheRec: mkRecord(PATH) });
    hover(t.rows[0]);
    expect(layer().textContent).toContain('测试影片');

    t.resolve.mockImplementationOnce(async (path) => mkRecord(path, {
      data: Object.assign({}, mkRecord(PATH).data, { title: '刷新后的标题' })
    }));
    layer().querySelector('.c2p-mip-refresh').dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
    await sleep(10);

    expect(t.cache.del).toHaveBeenCalledWith(PATH);
    expect(t.resolve).toHaveBeenCalledWith(PATH, { maxEntries: 999, force: true });
    expect(layer().textContent).toContain('刷新后的标题');
    expect(t.toast.show).toHaveBeenCalledWith('已刷新预览缓存');
  });

  it('读取失败：显示错误与刷新按钮', async () => {
    const t = setup({
      resolve: vi.fn(async () => { throw new Error('boom'); }),
      settings: { moviePreviewDelay: 10 }
    });
    hover(t.rows[0]);
    await sleep(40);
    expect(visible()).toBe(true);
    expect(layer().textContent).toContain('读取失败');
    expect(layer().textContent).toContain('boom');
    expect(layer().querySelector('.c2p-mip-refresh')).toBeTruthy();
  });

  it('destroy 之后浮层移除、悬停不再触发', async () => {
    const t = setup({ cacheRec: mkRecord(PATH) });
    hover(t.rows[0]);
    expect(visible()).toBe(true);
    t.mp.destroy();
    live.length = 0;
    expect(document.querySelector('.c2p-mip')).toBeNull();
    hover(t.rows[0]);
    expect(document.querySelector('.c2p-mip')).toBeNull();
  });
});

describe('悬停预览：▶ 播放（内置播放器临时单集）', () => {
  it('有 NFO 且找到视频：底部显示「▶ 播放」，点击后收起浮层并用临时单集打开内置播放器', () => {
    const t = setup({ cacheRec: mkRecord(PATH) });
    hover(t.rows[0]);
    expect(visible()).toBe(true);

    const btn = layer().querySelector('.c2p-mip-play');
    expect(btn).toBeTruthy();
    expect(btn.style.display).not.toBe('none');
    expect(btn.getAttribute('data-file')).toBe('FC2-3069915-C.mp4');

    btn.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
    expect(visible()).toBe(false);
    expect(t.playerView.open).toHaveBeenCalledTimes(1);

    const [list, idx] = t.playerView.open.mock.calls[0];
    expect(idx).toBe(0);
    expect(list.id).toBe('__single');
    expect(list.items.length).toBe(1);
    expect(list.items[0]).toMatchObject({
      mount: '/115open',
      rel: '/JAV/FC2_CN/FC2-3069915-C/FC2-3069915-C.mp4',
      title: 'FC2-3069915-C',
      progress: 0,
      bookmarks: []
    });
  });

  it('优先用 CD2.mountOf / relOf 换算路径（挂载点根目录也不拼出 //）', () => {
    const t = setup({
      cacheRec: mkRecord(PATH),
      cd2: {
        mountOf: (p) => '/115open',
        relOf: (p, m) => p.slice(m.length) // '/JAV/FC2_CN/FC2-3069915-C'
      }
    });
    hover(t.rows[0]);
    layer().querySelector('.c2p-mip-play').dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
    const [list] = t.playerView.open.mock.calls[0];
    expect(list.items[0].mount).toBe('/115open');
    expect(list.items[0].rel).toBe('/JAV/FC2_CN/FC2-3069915-C/FC2-3069915-C.mp4');
  });

  it('没有可播视频（video:null）：「▶ 播放」隐藏', () => {
    const t = setup({ cacheRec: mkRecord(PATH, { video: null }) });
    hover(t.rows[0]);
    const btn = layer().querySelector('.c2p-mip-play');
    expect(btn.style.display).toBe('none');
    expect(btn.getAttribute('data-file')).toBeNull();
  });

  it('无 NFO 文件清单：可播视频（mp4/mkv/mov）变成链接，点了临时播放；wmv/nfo 不是链接', async () => {
    const rec = mkRecord(PATH, {
      status: 'files',
      nfo: null,
      data: null,
      poster: null,
      video: null,
      total: 5,
      files: ['a.mp4', 'b.wmv', 'c.nfo', 'd.mkv', 'e.mov']
    });
    const t = setup({ resolve: vi.fn(async () => rec), settings: { moviePreviewDelay: 10 } });
    hover(t.rows[0]);
    await sleep(40);
    expect(visible()).toBe(true);

    // 底部播放按钮在无 NFO 时隐藏
    expect(layer().querySelector('.c2p-mip-play').style.display).toBe('none');

    const links = layer().querySelectorAll('.c2p-mip-fileplay');
    expect(links.length).toBe(3);
    expect([...links].map((b) => b.getAttribute('data-file'))).toEqual(['a.mp4', 'd.mkv', 'e.mov']);
    // 非可播文件保持纯文本
    const plain = [...layer().querySelectorAll('.c2p-mip-files li')].filter((li) => !li.querySelector('.c2p-mip-fileplay'));
    expect(plain.map((li) => li.textContent)).toEqual(['b.wmv', 'c.nfo']);

    links[1].dispatchEvent(new win.MouseEvent('click', { bubbles: true })); // d.mkv
    expect(visible()).toBe(false);
    expect(t.playerView.open).toHaveBeenCalledTimes(1);
    const [list, idx] = t.playerView.open.mock.calls[0];
    expect(idx).toBe(0);
    expect(list.id).toBe('__single');
    expect(list.items[0].rel).toBe('/JAV/FC2_CN/FC2-3069915-C/d.mkv');
    expect(list.items[0].title).toBe('d');
  });

  it('旧版缓存记录（无 v 字段）按无缓存处理：等延时后重新读取', async () => {
    const old = mkRecord(PATH);
    delete old.v;
    const t = setup({ cacheRec: old, settings: { moviePreviewDelay: 15 } });
    hover(t.rows[0]);
    expect(visible()).toBe(false);
    expect(t.resolve).not.toHaveBeenCalled();
    await sleep(60);
    expect(t.resolve).toHaveBeenCalledTimes(1);
    expect(visible()).toBe(true);
  });
});
