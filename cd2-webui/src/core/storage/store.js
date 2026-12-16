import { DB_NAME, DB_VER } from '../constants.js';
import { uid } from '../utils/misc.js';

// 存储层：DB schema 必须与旧版一致。
// 不在模块求值时打开数据库；由 app 启动后调用 init()。

/**
 * @param {import('../types.js').Settings} defaults
 */
export function createStore(defaults) {
  return {
    db: null,
    lists: [],
    settings: Object.assign({}, defaults),

    async init() {
      this.db = await new Promise((res, rej) => {
        const rq = indexedDB.open(DB_NAME, DB_VER);
        rq.onupgradeneeded = () => {
          const db = rq.result;
          if (!db.objectStoreNames.contains('lists')) db.createObjectStore('lists', { keyPath: 'id' });
          if (!db.objectStoreNames.contains('settings')) db.createObjectStore('settings', { keyPath: 'k' });
        };
        rq.onsuccess = () => res(rq.result);
        rq.onerror = () => rej(rq.error);
      });

      this.lists = (await this._all('lists')) || [];
      // 清洗：旧版本曾把单文件临时列表（__single）落盘过，它不该出现在选择框里
      const stale = this.lists.filter((l) => l.id === '__single');
      if (stale.length) {
        this.lists = this.lists.filter((l) => l.id !== '__single');
        for (const l of stale) {
          await new Promise((res) => {
            const r = this._tx('lists', 'readwrite').delete('__single');
            r.onsuccess = () => res();
            r.onerror = () => res();
          });
        }
      }
      const s = await this._get('settings', 'main');
      if (s && s.v) this.settings = Object.assign({}, defaults, s.v);

      // 兼容旧数据里的 mountMap 缺失
      if (!this.settings.mountMap) this.settings.mountMap = Object.assign({}, defaults.mountMap);

      if (!this.lists.length) {
        const l = this.newList('默认列表');
        await this.putList(l);
        this.settings.activeListId = l.id;
        await this.saveSettings();
      }
      if (!this.settings.activeListId || !this.getList(this.settings.activeListId)) {
        this.settings.activeListId = this.lists[0].id;
      }
    },

    _tx(store, mode) { return this.db.transaction(store, mode).objectStore(store); },

    _all(store) {
      return new Promise((res, rej) => {
        const r = this._tx(store, 'readonly').getAll();
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
    },

    _get(store, key) {
      return new Promise((res, rej) => {
        const r = this._tx(store, 'readonly').get(key);
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
    },

    newList(name) {
      return {
        id: uid(),
        name: name || '新列表',
        items: [],
        createdAt: Date.now(),
        updatedAt: Date.now()
      };
    },

    getList(id) { return this.lists.find((l) => l.id === id) || null; },

    get active() { return this.getList(this.settings.activeListId) || this.lists[0]; },

    async putList(list) {
      // 单文件临时播放列表只活在内存里，不落盘（否则会出现在列表选择框里）
      if (!list || list.id === '__single') return;
      list.updatedAt = Date.now();
      const i = this.lists.findIndex((l) => l.id === list.id);
      if (i >= 0) this.lists[i] = list; else this.lists.push(list);
      return new Promise((res, rej) => {
        const r = this._tx('lists', 'readwrite').put(list);
        r.onsuccess = () => res();
        r.onerror = () => rej(r.error);
      });
    },

    async deleteList(id) {
      this.lists = this.lists.filter((l) => l.id !== id);
      await new Promise((res, rej) => {
        const r = this._tx('lists', 'readwrite').delete(id);
        r.onsuccess = () => res();
        r.onerror = () => rej(r.error);
      });
      // 兜底：全删光时自动补一个「默认列表」，保证添加/打书签永远有落点
      if (!this.lists.length) {
        const l = { id: uid(), name: '默认列表', items: [] };
        this.lists.push(l);
        await this.putList(l);
      }
      if (this.settings.activeListId === id || !this.getList(this.settings.activeListId)) {
        this.settings.activeListId = this.lists[0].id;
        await this.saveSettings();
      }
    },

    async saveSettings() {
      this.settings.v = 1;
      return new Promise((res, rej) => {
        const r = this._tx('settings', 'readwrite').put({ k: 'main', v: this.settings });
        r.onsuccess = () => res();
        r.onerror = () => rej(r.error);
      });
    },

    // 全局遍历所有条目的书签
    allItems() {
      const out = [];
      for (const l of this.lists) {
        for (const it of l.items) out.push({ list: l, item: it });
      }
      return out;
    }
  };
}
