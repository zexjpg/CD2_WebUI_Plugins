// 列表面板行为测试（happy-dom）：真正塞数据进去，验证渲染 + 展开书签 + 删书签 + 筛选。
//
// 这些路径是「方法组拆分」后最容易悄悄坏掉的地方（机械搬运、没有单测覆盖）：
// renderLists 里拼 HTML、事件委托、Store 持久化、展开状态持久化。
// 断言只针对结构与文本，不做样式/布局。

import { describe, it, expect, beforeAll } from 'vitest';
import { Window } from 'happy-dom';
import 'fake-indexeddb/auto';

let win;
let dbg;

const flush = () => new Promise((r) => setTimeout(r, 0));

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

  globalThis.fetch = async () => ({ ok: true, status: 200 }); // 新版界面分支
  globalThis.setInterval = () => 0;
  globalThis.clearInterval = () => {};

  await import('../../src/main.js');
  for (let i = 0; i < 40 && !win.__CD2PL_DBG; i++) await flush();
  dbg = win.__CD2PL_DBG;
});

describe('列表面板渲染', () => {
  it('塞进两个条目后渲染出对应的行', async () => {
    const list = dbg.Store.lists[0];
    list.items.push(
      {
        id: 'i1', mount: '/mnt', rel: '/dir/a.mp4', title: 'a', alias: '别名A', note: '备注A',
        size: 1024, duration: 120, progress: 0,
        bookmarks: [
          { id: 'b1', t: 30, label: '0:30', note: '', color: '' },
          { id: 'b2', t: 90, label: '1:30', note: 'n2', color: '' }
        ]
      },
      { id: 'i2', mount: '/mnt', rel: '/dir/b.mp4', title: 'b', size: 2048, duration: 60, progress: 0, bookmarks: [] }
    );
    await dbg.Store.putList(list);
    dbg.UI.renderLists();

    const rows = document.querySelectorAll('.c2p-item');
    expect(rows.length).toBe(2);
    // 显示名 = 别名优先
    expect(rows[0].querySelector('.c2p-item-title').textContent).toContain('别名A');
    expect(rows[0].querySelector('.c2p-item-note').textContent).toBe('备注A');
    expect(rows[1].querySelector('.c2p-item-title').textContent).toBe('b');
    // 书签数徽标
    expect(rows[0].querySelector('.c2p-item-bm').textContent).toContain('2 签');
    expect(rows[1].querySelector('.c2p-item-bm')).toBeNull();
    // 状态栏与列表下拉
    expect(document.querySelector('.c2p-status').textContent).toContain('2 条目');
    expect(document.querySelector('.c2p-sel').innerHTML).toContain('默认列表 (2)');
  });

  it('点书签徽标展开子列表，按时间排序并持久化展开状态', async () => {
    const btn = document.querySelector('.c2p-item[data-id="i1"] .c2p-item-bm');
    btn.click();
    await flush();

    const sub = document.querySelector('.c2p-bms[data-for="i1"]');
    expect(sub).toBeTruthy();
    const bms = sub.querySelectorAll('.c2p-bms-row');
    expect(bms.length).toBe(2);
    expect(bms[0].querySelector('.c2p-bms-t').textContent).toBe('0:30');
    expect(bms[1].querySelector('.c2p-bms-t').textContent).toBe('1:30');
    expect(dbg.Store.settings.openBm).toContain('i1');
  });

  it('删书签会同时改内存与展开区', async () => {
    const firstDel = document.querySelector('.c2p-bms[data-for="i1"] .c2p-bms-x');
    firstDel.click();
    await flush();

    const it = dbg.Store.lists[0].items.find((x) => x.id === 'i1');
    expect(it.bookmarks.length).toBe(1);
    expect(it.bookmarks[0].id).toBe('b2');
    // 展开状态保持，子列表剩 1 行
    expect(document.querySelectorAll('.c2p-bms[data-for="i1"] .c2p-bms-row').length).toBe(1);
    // 徽标同步为 1 签
    expect(document.querySelector('.c2p-item[data-id="i1"] .c2p-item-bm').textContent).toContain('1 签');
  });

  it('「只显示有书签」筛选只留带书签的条目', async () => {
    const only = document.querySelector('.c2p-only-bm');
    only.checked = true;
    dbg.UI.renderLists();
    expect(document.querySelectorAll('.c2p-item').length).toBe(1);
    expect(document.querySelector('.c2p-item').dataset.id).toBe('i1');
    only.checked = false;
    dbg.UI.renderLists();
    expect(document.querySelectorAll('.c2p-item').length).toBe(2);
  });

  it('移除条目后回到空列表提示', async () => {
    // 逐个删掉
    while (document.querySelector('.c2p-item-del')) {
      document.querySelector('.c2p-item-del').click();
      await flush();
    }
    expect(dbg.Store.lists[0].items.length).toBe(0);
    expect(document.querySelector('.c2p-empty').textContent).toContain('加入');
  });
});

describe('导出页与 Toast', () => {
  it('renderExport 不抛错并填好预览与外观控件', () => {
    expect(() => dbg.UI.renderExport()).not.toThrow();
    expect(document.querySelector('.c2p-preview').textContent).toContain('先在列表里加一个条目');
    expect(document.querySelector('.c2p-ui-opacity-val').textContent).toMatch(/%$/);
  });

  it('Toast.show 会创建提示元素并写入文本', () => {
    dbg.Toast.show('测试提示', 10);
    const el = document.querySelector('.c2p-toast');
    expect(el).toBeTruthy();
    expect(el.textContent).toBe('测试提示');
    expect(el.classList.contains('on')).toBe(true);
  });
});
