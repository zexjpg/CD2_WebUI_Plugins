// 抽屉/列表/导出/检测/窗口化 的行为测试（happy-dom）。
//
// 对应 docs/PENDING-TESTS.md 里原本需要真机逐条点的项：能在 DOM 里驱动的都在这里钉死，
// 剩下的（真实刻度定位、换片、wasm 解码、浏览器差异）才留给真机。
//
// 只断言结构、文本与持久化结果，不做视觉/布局断言。

import { describe, it, expect, beforeAll } from 'vitest';
import { Window } from 'happy-dom';
import 'fake-indexeddb/auto';

let win;
let dbg;

const flush = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => { await flush(); await flush(); };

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
  expose('MouseEvent', win.MouseEvent);
  expose('HTMLElement', win.HTMLElement);
  expose('Node', win.Node);
  expose('getComputedStyle', win.getComputedStyle.bind(win));
  expose('requestAnimationFrame', (cb) => setTimeout(() => cb(Date.now()), 0));
  expose('innerWidth', 1280);
  expose('innerHeight', 800);
  expose('prompt', () => null);
  expose('confirm', () => false);
  win.indexedDB = globalThis.indexedDB;

  globalThis.fetch = async () => ({ ok: true, status: 200 }); // 新版界面分支
  globalThis.setInterval = () => 0;
  globalThis.clearInterval = () => {};

  await import('../../src/main.js');
  for (let i = 0; i < 40 && !win.__CD2PL_DBG; i++) await flush();
  dbg = win.__CD2PL_DBG;
});

describe('抽屉开合与外观', () => {
  it('悬浮球点击 / Ctrl+L 切换，Esc 关闭', () => {
    const root = document.querySelector('.c2p-root');
    const fab = document.querySelector('.c2p-fab');

    dbg.UI.setOpen(false);
    fab.click();
    expect(root.classList.contains('c2p-open')).toBe(true);

    document.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'l', ctrlKey: true }));
    expect(root.classList.contains('c2p-open')).toBe(false);

    document.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'l', ctrlKey: true }));
    expect(root.classList.contains('c2p-open')).toBe(true);

    document.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape' }));
    expect(root.classList.contains('c2p-open')).toBe(false);
    expect(dbg.UI.open).toBe(false);
  });

  it('pin 钉住 / 取消钉住，关闭按钮同时取消钉住', () => {
    const root = document.querySelector('.c2p-root');
    const pin = document.querySelector('.c2p-pin');

    pin.click();
    expect(dbg.Store.settings.pinned).toBe(true);
    expect(root.classList.contains('c2p-pinned')).toBe(true);

    pin.click();
    expect(dbg.Store.settings.pinned).toBe(false);
    expect(root.classList.contains('c2p-pinned')).toBe(false);

    pin.click();
    dbg.UI.setOpen(true);
    document.querySelector('.c2p-x').click();
    expect(root.classList.contains('c2p-open')).toBe(false);
    expect(dbg.Store.settings.pinned).toBe(false);
  });

  it('悬浮球位置记忆与窄屏布局', () => {
    const fab = document.querySelector('.c2p-fab');
    dbg.Store.settings.fabPos = { x: 100, y: 120 };
    dbg.UI.applyFabPos();
    expect(fab.style.left).toBe('100px');
    expect(fab.style.top).toBe('120px');

    const drawer = document.querySelector('.c2p-drawer');
    dbg.Store.settings.drawerRect = null;
    globalThis.innerWidth = 700;
    dbg.UI.applyRect();
    expect(parseInt(drawer.style.width, 10)).toBe(420); // <720px 时最宽 420
    globalThis.innerWidth = 1280;
    dbg.UI.applyRect();
    expect(parseInt(drawer.style.width, 10)).toBe(360);
  });

  it('滚动位置记忆（debounce 后落盘）', async () => {
    dbg.Store.settings.scrollTop = 0;
    const body = document.querySelector('.c2p-body');
    body.scrollTop = 123;
    body.dispatchEvent(new win.Event('scroll'));
    await new Promise((r) => setTimeout(r, 350));
    expect(dbg.Store.settings.scrollTop).toBe(123);
  });

  it('亮/暗主题切换写进内联变量', () => {
    dbg.Store.settings.uiTheme = 'dark';
    dbg.UI.applyTheme();
    expect(document.querySelector('.c2p-root').classList.contains('c2p-dark')).toBe(true);
    dbg.Store.settings.uiTheme = 'light';
    dbg.UI.applyTheme();
    expect(document.querySelector('.c2p-root').classList.contains('c2p-light')).toBe(true);
    dbg.Store.settings.uiTheme = 'auto';
    dbg.UI.applyTheme();
  });
});

describe('列表管理', () => {
  it('新建列表并切为当前列表', async () => {
    globalThis.prompt = () => '测试列表';
    document.querySelector('.c2p-new').click();
    await settle();
    expect(dbg.Store.lists.length).toBe(2);
    expect(dbg.Store.active.name).toBe('测试列表');
    expect(document.querySelector('.c2p-sel').innerHTML).toContain('测试列表 (0)');
  });

  it('重命名当前列表', async () => {
    globalThis.prompt = () => '改名后';
    document.querySelector('.c2p-rename').click();
    await settle();
    expect(dbg.Store.active.name).toBe('改名后');
    expect(document.querySelector('.c2p-sel').textContent).toContain('改名后');
  });

  it('下拉框切换当前列表', async () => {
    const sel = document.querySelector('.c2p-sel');
    const firstId = dbg.Store.lists[0].id;
    sel.value = firstId;
    sel.dispatchEvent(new win.Event('change'));
    await settle();
    expect(dbg.Store.settings.activeListId).toBe(firstId);
    expect(dbg.Store.active.id).toBe(firstId);
  });

  it('删除列表；全部删光后自动补一个「默认列表」', async () => {
    globalThis.confirm = () => true;
    while (dbg.Store.lists.length > 1) {
      document.querySelector('.c2p-del-list').click();
      await settle();
    }
    expect(dbg.Store.lists.length).toBe(1);

    document.querySelector('.c2p-del-list').click();
    await settle();
    expect(dbg.Store.lists.length).toBe(1);
    expect(dbg.Store.lists[0].name).toBe('默认列表');
    expect(document.querySelector('.c2p-sel').textContent).toContain('默认列表');
  });
});

describe('条目编辑（别名 / 备注 / 地址）', () => {
  it('默认地址锁定；保存别名与备注', async () => {
    const list = dbg.Store.active;
    list.items = [{
      id: 'e1', mount: '/mnt', rel: '/dir/a.mp4', title: 'a', alias: '', note: '',
      size: 0, duration: 0, progress: 0, bookmarks: []
    }];
    await dbg.Store.putList(list);
    dbg.UI.renderLists();

    document.querySelector('.c2p-item-edit').click();
    const pop = document.querySelector('.c2p-ie');
    expect(pop).toBeTruthy();
    expect(pop.querySelector('.c2p-ie-addr').readOnly).toBe(true);

    pop.querySelector('.c2p-ie-alias').value = '新别名';
    pop.querySelector('.c2p-ie-note').value = '新备注';
    pop.querySelector('.c2p-bm-save').click();
    await settle();

    const it = dbg.Store.active.items[0];
    expect(it.alias).toBe('新别名');
    expect(it.note).toBe('新备注');
    expect(it.mount).toBe('/mnt');
    expect(document.querySelector('.c2p-ie')).toBeNull();
    expect(document.querySelector('.c2p-item-title').textContent).toContain('新别名');
  });

  it('解锁后可改地址，并清空旧的检测状态', async () => {
    dbg.Store.active.items[0].checkState = 'ok';
    document.querySelector('.c2p-item-edit').click();
    const pop = document.querySelector('.c2p-ie');
    const unlock = pop.querySelector('.c2p-ie-unlock');
    const addr = pop.querySelector('.c2p-ie-addr');

    unlock.checked = true;
    unlock.dispatchEvent(new win.Event('change'));
    expect(addr.readOnly).toBe(false);

    addr.value = '/mnt2/other/z.mp4';
    pop.querySelector('.c2p-bm-save').click();
    await settle();

    const it = dbg.Store.active.items[0];
    expect(it.mount).toBe('/mnt2');
    expect(it.rel).toBe('/other/z.mp4');
    expect(it.checkState).toBe('');
  });

  it('还原：清空别名与备注，地址不动', async () => {
    document.querySelector('.c2p-item-edit').click();
    document.querySelector('.c2p-ie .c2p-bm-del').click();
    await settle();

    const it = dbg.Store.active.items[0];
    expect(it.alias).toBe('');
    expect(it.note).toBe('');
    expect(it.mount).toBe('/mnt2');
    expect(it.rel).toBe('/other/z.mp4');
  });
});

describe('书签面板（列表内）', () => {
  it('展开、右键编辑标题/备注并保存', async () => {
    const list = dbg.Store.active;
    list.items[0].bookmarks = [
      { id: 'b1', t: 30, label: '0:30', note: '', color: '' },
      { id: 'b2', t: 90, label: '1:30', note: '', color: '' }
    ];
    await dbg.Store.putList(list);
    dbg.UI.renderLists();

    document.querySelector('.c2p-item[data-id="e1"] .c2p-item-bm').click();
    await settle();
    expect(document.querySelectorAll('.c2p-bms[data-for="e1"] .c2p-bms-row').length).toBe(2);

    const row = document.querySelector('.c2p-bms-row[data-bm="b1"]');
    row.dispatchEvent(new win.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    const pop = document.querySelector('.c2p-bm-editor');
    expect(pop).toBeTruthy();

    pop.querySelector('.c2p-bm-elabel').value = '片头结束';
    pop.querySelector('.c2p-bm-enote').value = '备注2';
    pop.querySelector('.c2p-bm-save').click();
    await settle();

    const b = dbg.Store.active.items[0].bookmarks.find((x) => x.id === 'b1');
    expect(b.label).toBe('片头结束');
    expect(b.note).toBe('备注2');
    expect(document.querySelector('.c2p-bms-row[data-bm="b1"] .c2p-bms-l').textContent).toBe('片头结束');
  });

  it('右键编辑面板里删除书签', async () => {
    const row = document.querySelector('.c2p-bms-row[data-bm="b1"]');
    row.dispatchEvent(new win.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    document.querySelector('.c2p-bm-editor .c2p-bm-del').click();
    await settle();

    const it = dbg.Store.active.items[0];
    expect(it.bookmarks.length).toBe(1);
    expect(it.bookmarks[0].id).toBe('b2');
  });
});

describe('导出页与检测', () => {
  it('模板切换：dav/local 行显隐与本地路径预览', () => {
    dbg.Store.settings.davBase = 'http://localhost:19798/dav';
    dbg.Store.settings.mountMap = { '/mnt2': 'D:\\Media' };
    dbg.UI.renderExport();

    expect(document.querySelector('.c2p-dav-row').style.display).toBe('');
    expect(document.querySelector('.c2p-local-row').style.display).toBe('none');
    expect(document.querySelector('.c2p-preview').textContent).toContain('http://localhost:19798/dav');

    const local = document.querySelector('input[name=c2p-tpl][value=local]');
    local.checked = true;
    local.dispatchEvent(new win.Event('change'));
    expect(document.querySelector('.c2p-local-row').style.display).toBe('');
    expect(document.querySelector('.c2p-dav-row').style.display).toBe('none');
    expect(document.querySelector('.c2p-local-row').textContent).toContain('/mnt2');
    expect(document.querySelector('.c2p-local-row').textContent).toContain('D:\\Media');
    expect(document.querySelector('.c2p-preview').textContent).toBe('D:\\Media\\other\\z.mp4');

    const dav = document.querySelector('input[name=c2p-tpl][value=dav]');
    dav.checked = true;
    dav.dispatchEvent(new win.Event('change'));
    expect(document.querySelector('.c2p-preview').textContent).toContain('http://localhost:19798/dav');
  });

  it('检测首个链接：成功显示 ✓', async () => {
    globalThis.fetch = async () => ({ ok: true, status: 200 });
    await dbg.UI.runCheck();
    expect(dbg.UI.lastCheck.ok).toBe(true);
    expect(document.querySelector('.c2p-check-result').textContent).toContain('✓');
  });

  it('检测全部：401 记为 auth 并提示匿名访问被拒', async () => {
    const list = dbg.Store.active;
    list.items.push({
      id: 'e2', mount: '/mnt2', rel: '/other/y.mp4', title: 'y',
      size: 0, duration: 0, progress: 0, bookmarks: []
    });
    await dbg.Store.putList(list);

    globalThis.fetch = async () => ({ ok: false, status: 401 });
    await dbg.UI.checkAll();

    expect(dbg.Store.active.items.every((it) => it.checkState === 'auth')).toBe(true);
    expect(document.querySelector('.c2p-check-info').textContent).toContain('被拒');
    expect(document.querySelector('.c2p-toast').textContent).toContain('匿名');
  });

  it('清理失效：删除 bad 条目，保留 ok 条目', async () => {
    const list = dbg.Store.active;
    list.items[0].checkState = 'bad';
    list.items[1].checkState = 'ok';
    globalThis.confirm = () => true;
    await dbg.UI.cleanBad();

    expect(dbg.Store.active.items.length).toBe(1);
    expect(dbg.Store.active.items[0].id).toBe('e2');
    expect(dbg.Store.active.items[0].checkState).toBe('ok');
  });

  it('导入合并：书签按时间点去重、字段收敛、设置走白名单', async () => {
    const list = dbg.Store.active;
    list.items = [{
      id: 'm1', mount: '/mnt2', rel: '/other/z.mp4', title: 'old',
      size: 0, duration: 0, progress: 0,
      bookmarks: [{ id: 'b1', t: 10, label: '0:10', note: '', color: '' }]
    }];
    await dbg.Store.putList(list);

    const incoming = JSON.parse(
      '{"name":"默认列表","items":[' +
      '{"mount":"/mnt2","rel":"/other/z.mp4","title":"","duration":"oops","bookmarks":[' +
      '{"t":10,"label":"dup"},{"t":20,"label":"new","note":123,"color":{"x":1}},{"t":"bad"}]},' +
      '{"mount":"/mnt2","rel":"/new/file.mp4","title":123,"duration":61.6,"bookmarks":null}' +
      ']}'
    );
    const settings = JSON.parse(
      '{"davBase":"http://nas/dav","apiToken":"evil","tokenRoot":"/x","activeListId":"evil",' +
      '"unknownKey":1,"volume":"loud","uiTheme":"dark","__proto__":{"polluted":1}}'
    );

    await dbg.UI.mergeImport([incoming], settings);

    const merged = dbg.Store.active.items.find((x) => x.rel === '/other/z.mp4');
    expect(merged.bookmarks.map((b) => b.t)).toEqual([10, 20]);
    const added = merged.bookmarks.find((b) => b.t === 20);
    expect(added.label).toBe('new');
    expect(added.note).toBe('');
    expect(added.color).toBe('');

    const nw = dbg.Store.active.items.find((x) => x.rel === '/new/file.mp4');
    expect(nw.title).toBe('123');
    expect(nw.duration).toBe(62);

    expect(dbg.Store.settings.davBase).toBe('http://nas/dav');
    expect(dbg.Store.settings.uiTheme).toBe('dark');
    expect(dbg.Store.settings.apiToken).toBe('');
    expect(dbg.Store.settings.tokenRoot).toBe('');
    expect(dbg.Store.settings.activeListId).not.toBe('evil');
    expect(dbg.Store.settings.unknownKey).toBeUndefined();
    expect(dbg.Store.settings.volume).toBe(1);
    expect(({}).polluted).toBeUndefined();
    expect(document.querySelector('.c2p-toast').textContent).toContain('导入完成');
  });
});

describe('CD2 播放器窗口化（Cd2Win）', () => {
  it('时长未就绪不窗口化；就绪后加 c2p-win 与缩放把手', () => {
    const mc = document.createElement('div');
    mc.className = 'mc-player';
    const seek = document.createElement('div');
    seek.className = 'pl-seek';
    seek.setAttribute('role', 'slider');
    seek.setAttribute('aria-valuemax', '0');
    mc.appendChild(seek);
    document.body.appendChild(mc);

    dbg.Store.settings.cd2WinMode = true;
    dbg.Store.settings.cd2WinRect = null;
    dbg.Cd2Win.watch();

    expect(mc.classList.contains('c2p-win')).toBe(false); // 时长 0：保持全屏
    expect(mc.querySelector('.c2p-win-tg')).toBeTruthy(); // 切换按钮始终存在

    seek.setAttribute('aria-valuemax', '600');
    dbg.Cd2Win.watch();

    expect(mc.classList.contains('c2p-win')).toBe(true);
    expect(mc.querySelector('.c2p-win-rz')).toBeTruthy();
    expect(mc.style.getPropertyValue('--c2p-win-w')).toMatch(/px$/);
    expect(dbg.Store.settings.cd2WinRect).toBeTruthy();
  });

  it('点 ⧉/⛶ 切换按钮翻转开关并恢复全屏', () => {
    const mc = document.querySelector('.mc-player');
    const tg = mc.querySelector('.c2p-win-tg');

    tg.click();
    expect(dbg.Store.settings.cd2WinMode).toBe(false);
    expect(mc.classList.contains('c2p-win')).toBe(false);
    expect(mc.querySelector('.c2p-win-rz')).toBeNull();

    tg.click();
    expect(dbg.Store.settings.cd2WinMode).toBe(true);
    expect(mc.classList.contains('c2p-win')).toBe(true);

    // 关掉开关后再 watch：恢复全屏
    dbg.Store.settings.cd2WinMode = false;
    dbg.Cd2Win.watch();
    expect(mc.classList.contains('c2p-win')).toBe(false);
  });
});
