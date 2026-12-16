import { beforeEach, describe, it, expect } from 'vitest';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { createDefaultSettings } from '../../src/core/settings.js';
import { createStore } from '../../src/core/storage/store.js';

const ORIGIN = 'http://localhost:19798';

beforeEach(() => {
  // 每个测试用独立的假 IndexedDB，避免数据串台。
  globalThis.indexedDB = new IDBFactory();
  globalThis.IDBKeyRange = IDBKeyRange;
});

function makeStore() {
  return createStore(createDefaultSettings(ORIGIN));
}

function getRaw(db, storeName, key) {
  return new Promise((resolve, reject) => {
    const r = db.transaction(storeName, 'readonly').objectStore(storeName).get(key);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

function putRaw(db, storeName, value) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(value);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

describe('store initialization', () => {
  it('creates the v1 schema and a default list on a fresh database', async () => {
    const store = makeStore();
    await store.init();

    expect(store.db.version).toBe(1);
    expect(Array.from(store.db.objectStoreNames).sort()).toEqual(['lists', 'settings']);
    expect(store.lists).toHaveLength(1);
    expect(store.lists[0]).toMatchObject({ name: '默认列表', items: [] });
    expect(store.settings.activeListId).toBe(store.lists[0].id);
    expect(store.active.id).toBe(store.lists[0].id);

    const persisted = await getRaw(store.db, 'lists', store.lists[0].id);
    expect(persisted.name).toBe('默认列表');
  });

  it('removes a stale persisted __single list', async () => {
    const first = makeStore();
    await first.init();
    await putRaw(first.db, 'lists', { id: '__single', name: '临时单集', items: [] });
    first.db.close();

    const second = makeStore();
    await second.init();

    expect(second.lists.some((l) => l.id === '__single')).toBe(false);
    expect(second.lists).toHaveLength(1);
    expect(await getRaw(second.db, 'lists', '__single')).toBeUndefined();
  });

  it('merges old settings with defaults and restores missing mountMap', async () => {
    const first = makeStore();
    await first.init();
    const listId = first.lists[0].id;
    await putRaw(first.db, 'settings', {
      k: 'main',
      v: {
        davBase: 'http://old-nas/dav',
        activeListId: listId,
        uiTheme: 'dark'
      }
    });
    first.db.close();

    const second = makeStore();
    await second.init();

    expect(second.settings.davBase).toBe('http://old-nas/dav');
    expect(second.settings.uiTheme).toBe('dark');
    expect(second.settings.mountMap).toEqual({});
    expect(second.settings.useBuiltinPlayer).toBe(true);
    expect(second.settings.activeListId).toBe(listId);
  });

  it('falls back to the first list when activeListId is missing or invalid', async () => {
    const first = makeStore();
    await first.init();
    const listId = first.lists[0].id;
    first.settings.activeListId = 'missing-list';
    await first.saveSettings();
    first.db.close();

    const second = makeStore();
    await second.init();

    expect(second.settings.activeListId).toBe(listId);
  });
});

describe('store list operations', () => {
  it('never persists the __single temporary list', async () => {
    const store = makeStore();
    await store.init();
    const before = store.lists.length;

    await store.putList({ id: '__single', name: '临时单集', items: [] });

    expect(store.lists).toHaveLength(before);
    expect(await getRaw(store.db, 'lists', '__single')).toBeUndefined();
  });

  it('persists a new list and reloads it', async () => {
    const store = makeStore();
    await store.init();
    const list = store.newList('新列表');

    await store.putList(list);
    expect(store.getList(list.id).name).toBe('新列表');
    store.db.close();

    const reloaded = makeStore();
    await reloaded.init();
    expect(reloaded.getList(list.id).name).toBe('新列表');
  });

  it('recreates a default list when the last list is deleted', async () => {
    const store = makeStore();
    await store.init();
    const only = store.lists[0];

    await store.deleteList(only.id);

    expect(store.lists).toHaveLength(1);
    expect(store.lists[0].name).toBe('默认列表');
    expect(store.lists[0].id).not.toBe(only.id);
    expect(store.settings.activeListId).toBe(store.lists[0].id);

    const persisted = await getRaw(store.db, 'lists', store.lists[0].id);
    expect(persisted.name).toBe('默认列表');
  });

  it('flattens all items across lists', () => {
    const store = makeStore();
    store.lists = [
      { id: 'l1', name: 'A', items: [{ id: 'a' }, { id: 'b' }] },
      { id: 'l2', name: 'B', items: [{ id: 'c' }] }
    ];

    expect(store.allItems().map((x) => x.item.id)).toEqual(['a', 'b', 'c']);
  });
});

describe('store settings persistence', () => {
  it('writes the v1 settings envelope', async () => {
    const store = makeStore();
    await store.init();
    store.settings.davBase = 'http://nas/dav';
    store.settings.openBm = ['item-1'];

    await store.saveSettings();

    const row = await getRaw(store.db, 'settings', 'main');
    expect(row.k).toBe('main');
    expect(row.v.v).toBe(1);
    expect(row.v.davBase).toBe('http://nas/dav');
    expect(row.v.openBm).toEqual(['item-1']);
  });
});
