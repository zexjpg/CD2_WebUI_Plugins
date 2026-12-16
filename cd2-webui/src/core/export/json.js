// 打包/解析可迁移 JSON（纯函数）。
// pack 不包含进度和令牌；parse 兼容全量包、单列表包和旧版 { list: {} }。

export function packLists(lists, withSettings, { settings, app, version } = {}) {
  const out = {
    app,
    kind: lists.length > 1 ? 'full' : 'list',
    version,
    exportedAt: new Date().toISOString(),
    lists: lists.map((l) => ({
      name: l.name,
      items: l.items.map((it) => ({
        mount: it.mount || '',
        rel: it.rel || '',
        title: it.title || '',
        duration: Math.round(it.duration || 0),
        bookmarks: (it.bookmarks || []).map((b) => ({
          t: b.t,
          label: b.label || '',
          note: b.note || '',
          color: b.color || ''
        }))
      }))
    }))
  };

  if (withSettings) {
    const s = Object.assign({}, settings);
    delete s.apiToken;
    delete s.tokenRoot; // 历史令牌字段，导出设置时不带出去
    delete s.activeListId;
    out.settings = s;
  }
  return JSON.stringify(out, null, 2);
}

// 导入时不允许覆盖的设置项：原型链键 + 历史令牌字段 + 当前列表（避免导入把界面搞坏/把令牌带进来）
const BLOCKED_SETTINGS = new Set([
  '__proto__', 'constructor', 'prototype', 'apiToken', 'tokenRoot', 'activeListId'
]);

function isPlainObject(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

// 导入文件不可信：settings 只接受「已知设置项 + 类型与当前值一致」的键，
// 其余丢弃（防原型污染、防把 davBase 覆盖成对象之类把界面写崩）。
export function sanitizeSettings(incoming, current) {
  const out = {};
  if (!isPlainObject(incoming) || !isPlainObject(current)) return out;

  for (const k of Object.keys(incoming)) {
    if (BLOCKED_SETTINGS.has(k)) continue;
    if (!Object.prototype.hasOwnProperty.call(current, k)) continue;
    const v = incoming[k];
    const base = current[k];
    if (v === undefined) continue;

    if (base === null) {
      // 默认 null 的设置（pvRect / drawerRect / fabPos / cd2WinRect）：只收 null 或对象
      if (v === null || isPlainObject(v)) out[k] = v;
      continue;
    }
    if (Array.isArray(base)) {
      if (Array.isArray(v)) out[k] = v.filter((x) => typeof x === 'string').slice(0, 5000);
      continue;
    }
    if (isPlainObject(base)) {
      if (!isPlainObject(v)) continue;
      if (k === 'mountMap') {
        const map = {};
        for (const [mk, mv] of Object.entries(v)) {
          if (typeof mv === 'string' && mk.length <= 1024) map[mk] = mv.slice(0, 1024);
        }
        out[k] = map;
      } else {
        out[k] = v;
      }
      continue;
    }
    if (typeof v !== typeof base) continue;
    if (typeof v === 'number' && !Number.isFinite(v)) continue;
    if (typeof v === 'string' && v.length > 2048) continue;
    out[k] = v;
  }
  return out;
}

export function parseImport(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch (e) {
    throw new Error('文件不是有效的 JSON');
  }
  if (!isPlainObject(data)) throw new Error('文件内容不是列表数据');
  let lists = [];

  if (Array.isArray(data.lists)) lists = data.lists;
  else if (data.list) lists = [data.list];
  else if (Array.isArray(data.items)) lists = [{ name: '导入的列表', items: data.items }];

  lists = lists.filter((l) => l && Array.isArray(l.items));
  if (!lists.length) throw new Error('文件里没有可导入的列表');

  return { lists, settings: isPlainObject(data.settings) ? data.settings : null };
}
