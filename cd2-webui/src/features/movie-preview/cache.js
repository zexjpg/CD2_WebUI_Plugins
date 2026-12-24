// 影片预览缓存：独立 IndexedDB 库（默认 cd2pl_mip），不碰主库 cd2pl。
//
// 为什么独立库：主库 cd2pl 的 DB_VER=1，升版本会让还装着旧单版脚本的页面 open('cd2pl', 1)
// 直接 VersionError 打不开；缓存丢了无所谓，主数据不能冒险。
//
// 结构：store `info`，keyPath 'path'（文件夹绝对路径），索引 'ts'（时间戳，淘汰用）。
// 记录：{ path, name, ts, status:'ok'|'files', nfo:{name,size}|null, data:Object|null,
//         poster:{file,url}|null, total:number, files:string[] }
// 一级内存 Map（同页会话秒开）+ 二级 IndexedDB（跨刷新持久化）。

export const DEFAULT_DB = 'cd2pl_mip';
export const DEFAULT_STORE = 'info';

export function createMovieCache({
  dbName = DEFAULT_DB,
  storeName = DEFAULT_STORE,
  now = () => Date.now(),
  maxEntries = 999,
  ttlDays = 7
} = {}) {
  const mem = new Map();
  let dbp = null;

  function open() {
    if (dbp) return dbp;
    dbp = new Promise((res, rej) => {
      try {
        const rq = indexedDB.open(dbName, 1);
        rq.onupgradeneeded = () => {
          const db = rq.result;
          if (!db.objectStoreNames.contains(storeName)) {
            const st = db.createObjectStore(storeName, { keyPath: 'path' });
            st.createIndex('ts', 'ts', { unique: false });
          }
        };
        rq.onsuccess = () => res(rq.result);
        rq.onerror = () => rej(rq.error || new Error('IndexedDB open failed'));
      } catch (e) {
        rej(e);
      }
    }).catch((e) => { dbp = null; throw e; });
    return dbp;
  }

  const ttlMs = (days) => Math.max(1, Number(days) || ttlDays) * 24 * 3600 * 1000;

  function isFresh(rec, days) {
    return !!rec && typeof rec.ts === 'number' && (now() - rec.ts) <= ttlMs(days);
  }

  function tx(mode) {
    return open().then((db) => db.transaction(storeName, mode).objectStore(storeName));
  }

  function reqP(rq) {
    return new Promise((res, rej) => {
      rq.onsuccess = () => res(rq.result);
      rq.onerror = () => rej(rq.error);
    });
  }

  const api = {
    isFresh,

    // 同步内存命中（未过期才返回）
    peek(path, days) {
      const rec = mem.get(path);
      return isFresh(rec, days) ? rec : null;
    },

    // 读缓存：内存 → IndexedDB；过期/出错一律返回 null（按无缓存处理）
    async get(path, days) {
      const hot = api.peek(path, days);
      if (hot) return hot;
      try {
        const st = await tx('readonly');
        const rec = await reqP(st.get(path));
        if (isFresh(rec, days)) {
          mem.set(path, rec);
          return rec;
        }
        if (rec) { // 过期记录顺手删掉
          try { const st2 = await tx('readwrite'); st2.delete(path); } catch (e) { /* 忽略 */ }
          mem.delete(path);
        }
      } catch (e) { /* IndexedDB 不可用 → 当无缓存 */ }
      return null;
    },

    // 写缓存并做容量淘汰（超出 maxEntries 时按 ts 淘汰最旧）
    async put(rec, opts = {}) {
      if (!rec || !rec.path) return;
      mem.set(rec.path, rec);
      const max = Math.max(1, Number(opts.maxEntries) || maxEntries);
      try {
        const st = await tx('readwrite');
        await reqP(st.put(rec));
        await api.trim(max);
      } catch (e) { /* 写失败只影响持久化，内存层仍可用 */ }
    },

    async del(path) {
      mem.delete(path);
      try {
        const st = await tx('readwrite');
        await reqP(st.delete(path));
      } catch (e) { /* 忽略 */ }
    },

    async clear() {
      mem.clear();
      try {
        const st = await tx('readwrite');
        await reqP(st.clear());
      } catch (e) { /* 忽略 */ }
    },

    // 条数超限时按 ts 升序删最旧的（索引游标，不整表读）
    async trim(max) {
      const limit = Math.max(1, Number(max) || maxEntries);
      try {
        const db = await open();
        const count = await new Promise((res, rej) => {
          const rq = db.transaction(storeName, 'readonly').objectStore(storeName).count();
          rq.onsuccess = () => res(rq.result);
          rq.onerror = () => rej(rq.error);
        });
        let over = count - limit;
        if (over <= 0) return;
        await new Promise((res) => {
          const st = db.transaction(storeName, 'readwrite').objectStore(storeName);
          const rq = st.index('ts').openCursor();
          rq.onsuccess = () => {
            const cur = rq.result;
            if (!cur || over <= 0) { res(); return; }
            mem.delete(cur.value.path);
            cur.delete();
            over--;
            cur.continue();
          };
          rq.onerror = () => res();
        });
      } catch (e) { /* 忽略 */ }
    },

    // 统计：条数 + 估算占用（JSON 字符数，按 UTF-8 粗估字节）
    async stats() {
      try {
        const st = await tx('readonly');
        const all = await reqP(st.getAll());
        let bytes = 0;
        for (const r of all) {
          try { bytes += JSON.stringify(r).length; } catch (e) { /* 忽略 */ }
        }
        return { count: all.length, bytes };
      } catch (e) {
        return { count: 0, bytes: 0 };
      }
    }
  };

  return api;
}
