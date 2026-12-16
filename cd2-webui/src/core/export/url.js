import { encodePath } from '../utils/path.js';

// 用模板把条目变成可播放 URL（纯函数，不访问 DOM）。
// tpl: 'dav' | 'local' | 其他
export function buildExportUrl(item, tpl, cfg) {
  const mount = item.mount || '/';
  const rel = item.rel || '';

  if (tpl === 'dav') {
    const base = (cfg.davBase || '').replace(/\/+$/, '');
    return base + encodePath(mount + rel);
  }

  if (tpl === 'local') {
    const map = cfg.mountMap || {};
    const localRoot = map[mount];
    if (!localRoot) return '';
    const p = (mount + rel).replace(/^\/+/, '');
    // 去掉挂载点那一段，换成本地根目录
    const seg = mount.replace(/^\/+/, '');
    const rest = p.startsWith(seg) ? p.slice(seg.length).replace(/^\/+/, '') : p;
    const full = localRoot.replace(/[\\/]+$/, '') + '/' + rest;
    return full.replace(/\//g, '\\');
  }

  return '';
}
