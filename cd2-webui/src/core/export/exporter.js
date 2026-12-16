// 导出器：把列表/条目变成可播放 URL、m3u、可迁移 JSON，并做连通性自检。
// 从原脚本的 Exporter 对象搬过来，`Store` 与版本信息改成注入，其余行为不变。

import { buildExportUrl } from './url.js';
import { buildM3U } from './m3u.js';
import { packLists, parseImport } from './json.js';

/**
 * @param {object} deps
 * @param {{ settings: object }} deps.store
 * @param {string} deps.app
 * @param {string} deps.version
 */
export function createExporter({ store, app, version }) {
  return {
    // 用模板把条目变成可播放 URL
    url: buildExportUrl,

    m3u: buildM3U,

    // 打包成可迁移的 JSON（不含进度、不含令牌）
    pack(lists, withSettings) {
      return packLists(lists, withSettings, {
        settings: store.settings,
        app,
        version
      });
    },

    // 兼容三种格式：全量包 / 单列表包 / 老版本 {list:{}}
    parse: parseImport,

    // 连通性自检：no-cors 只能判断"有没有响应"
    async check(url) {
      if (!url) return { ok: false, msg: '模板无法生成地址' };
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 8000);
        await fetch(url, { method: 'HEAD', mode: 'no-cors', signal: ctrl.signal });
        clearTimeout(timer);
        return { ok: true, msg: '已连通（浏览器不返回具体状态码）' };
      } catch (e) {
        return { ok: false, msg: '请求失败：' + (e && e.name === 'AbortError' ? '超时' : e.message) };
      }
    }
  };
}
