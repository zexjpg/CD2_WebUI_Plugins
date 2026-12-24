// gRPC-Web 轻客户端：只用来把「路径」换成「浏览器可播的直链」。
//
// 说明：这是从原脚本的 GRPC 对象原样搬过来的，方法名和调用方式保持不变，
// 只把 `location` / `localStorage` / `Store` 改成显式注入，方便单测；
// 浏览器里由 app 装配层传入真实对象。

import { joinMount } from '../utils/path.js';
import {
  vi as encodeVarint,
  cat as concatBytes,
  str as encodeStringField,
  frame as frameMessage,
  body as unwrapMessageBody,
  readVarint as readVarintField,
  fields as decodeFields
} from './codec.js';
import { buildDirectUrl, rewriteProxyTemplate } from './direct-url.js';

/**
 * @param {object} deps
 * @param {{ settings: { tokenRoot?: string } }} deps.store 只用于已弃用的 toRoot
 * @param {Location} [deps.loc]
 * @param {Storage} [deps.ls]
 */
export function createGrpcClient({ store, loc = location, ls = localStorage }) {
  return {
    base: '/clouddrive.CloudDriveFileSrv/',
    cloudCache: {},

    // 令牌：网页登录态（CD2 网页自己调 gRPC 用的就是它，存在 localStorage，登录后自动可读，
    // 新旧版界面都有）。多 key 探测：cd_token:<origin> / cd_token / cd_token 前缀扫描
    token() {
      return this.autoToken();
    },

    autoToken() {
      try {
        const direct = ls.getItem('cd_token:' + loc.origin) || ls.getItem('cd_token');
        if (direct) return direct;
        for (let i = 0; i < ls.length; i++) {
          const k = ls.key(i);
          if (k && k.indexOf('cd_token') === 0) {
            const v = ls.getItem(k) || '';
            if (v.length >= 16) return v;
          }
        }
      } catch (e) { /* localStorage 不可用 */ }
      return '';
    },

    has() { return !!this.token(); },

    vi: encodeVarint,

    cat: concatBytes,

    str: encodeStringField,

    frame: frameMessage,

    body: unwrapMessageBody,

    readVarint: readVarintField,

    fields: decodeFields,

    async call(method, msg, timeout = 12000) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeout);
      try {
        const r = await fetch(this.base + method, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/grpc-web+proto',
            'X-Grpc-Web': '1',
            'Authorization': 'Bearer ' + this.token()
          },
          body: this.frame(msg),
          signal: ctrl.signal
        });
        const st = r.headers.get('grpc-status');
        const gm = r.headers.get('grpc-message') || '';
        const buf = new Uint8Array(await r.arrayBuffer());
        if (st && st !== '0') throw new Error(decodeURIComponent(gm) || ('grpc-status ' + st));
        return this.body(buf);
      } finally {
        clearTimeout(timer);
      }
    },

    async getSubFiles(path) {
      const body = await this.call('GetSubFiles', this.str(1, path || '/'));
      const dec = new TextDecoder();
      const out = [];

      for (const [fn, t, v] of this.fields(body)) {
        if (fn !== 1 || t !== 'b') continue;
        const f = {};
        for (const [f2, t2, v2] of this.fields(v)) {
          if (f2 === 2 && t2 === 'b') f.name = dec.decode(v2);
          else if (f2 === 3 && t2 === 'b') f.path = dec.decode(v2);
          else if (f2 === 4) f.size = v2;
          else if (f2 === 9 && t2 === 'b') {
            const c = {};
            for (const [f3, t3, v3] of this.fields(v2)) {
              if (f3 === 1 && t3 === 'b') c.type = dec.decode(v3);
              else if (f3 === 2 && t3 === 'b') c.host = dec.decode(v3);
            }
            f.cloud = c;
          } else if (f2 === 10 && t2 === 'b') {
            // 100px 缩略图 URL（115 等云盘是带签名的 thumb.115.com 链接；本地盘可能为空）
            f.thumb = dec.decode(v2);
          } else if (f2 === 11 && t2 === 'b') {
            // 1440px 大缩略图 URL（CD2 属性面板的海报图就用它）
            f.thumbBig = dec.decode(v2);
          }
        }
        if (f.name) out.push(f);
      }
      return out;
    },

    async templateUrl(path) {
      const body = await this.call('GetDownloadUrlPath', this.str(1, path));
      const dec = new TextDecoder();
      for (const [fn, t, v] of this.fields(body)) {
        if (fn === 1 && t === 'b') return dec.decode(v);
      }
      return '';
    },

    // 读文件内容（NFO 等小文本）：模板 → 代理直链 → fetch 带 Range 只取前 maxBytes 字节。
    // 新版界面（1.2.x）返回占位符模板，直连式模板同样重写成代理流；返回 Uint8Array。
    async readBytes(path, { maxBytes = 262144, signal } = {}) {
      const rel = this.abs(path);
      const tpl = await this.templateUrl(rel);
      if (!tpl) throw new Error('拿不到直链模板');
      let url = tpl;
      if (tpl.indexOf('{SCHEME}') >= 0 && tpl.indexOf('{HOST}') >= 0) url = this.buildDirect(tpl);
      else url = rewriteProxyTemplate(tpl, loc) || tpl;
      const r = await fetch(url, {
        headers: { Range: 'bytes=0-' + (Math.max(1, maxBytes) - 1) },
        signal
      });
      if (!r || !r.ok) {
        throw new Error('读取文件失败' + (r && r.status ? '（HTTP ' + r.status + '）' : ''));
      }
      return new Uint8Array(await r.arrayBuffer());
    },

    // 绝对逻辑路径 -> 相对 token 根目录的路径
    toRoot(full) {
      const root = (store.settings.tokenRoot || '').replace(/\/+$/, '');
      if (root && full.startsWith(root)) {
        const r = full.slice(root.length);
        return r.startsWith('/') ? r : '/' + r;
      }
      return full;
    },

    // 当前令牌对应的请求路径。
    // 网页登录令牌直接吃绝对路径（/挂载点/目录/文件）。
    // 手动 API 令牌（相对令牌根的换算）随 v1.3.0 的入口移除而不再使用，toRoot 仅保留作参考
    abs(full) {
      return full;
    },

    // 播放列表条目 -> 浏览器可直接播放的直链。
    // 统一走 CD2 代理流（/static/http/<页面host>/false/<路径>）：网盘和本地磁盘都适用，
    // 1.2.x（HK1）和 1.1.x（localhost，CD2 自己的 viewer 就是这个格式）双端实测。
    // 直连云盘格式（/static/<cloud类型>/<账号id>/…）只对网盘有效，本地盘 404，已弃用
    async directUrl(item) {
      if (!this.has()) throw new Error('拿不到登录令牌（网页未登录？）');
      const full = joinMount(item.mount, item.rel);
      const rel = this.abs(full);

      const tpl = await this.templateUrl(rel);
      if (!tpl) throw new Error('拿不到直链模板');

      // 占位符模板（1.2.x）：直接替换 {SCHEME}/{HOST}
      if (tpl.indexOf('{SCHEME}') >= 0 && tpl.indexOf('{HOST}') >= 0) {
        return this.buildDirect(tpl);
      }

      // 直连式模板（1.1.x 对本地盘返回 /static/LocalFsAPI/<盘符>/false/…，网盘返回
      // /static/<云盘类型>/<账号id>/…——这类 URL 对本地盘 404）：把前两段重写成代理流，
      // 路径段和查询参数（sign / cloudname / token）保持原样
      const proxied = rewriteProxyTemplate(tpl, loc);
      if (proxied) return proxied;

      // 未知格式原样返回（说不定后端直接认）
      return tpl;
    },

    // 模板 -> 可播直链。SCHEME 跟页面协议走（http 页面下 http，https 页面下 https）
    buildDirect(tpl) {
      return buildDirectUrl(tpl, loc);
    },

    // 备用：直连云盘模式（不走 CD2 代理）。需要 GetSubFiles 的 cloud 字段，
    // 想改回直连时把 directUrl 里 buildDirect 换成 cloudOf 的 scheme/host 即可
    async cloudOf(item, relPath) {
      const key = item.mount || '/';
      if (this.cloudCache[key]) return this.cloudCache[key];

      const dir = relPath.slice(0, relPath.lastIndexOf('/')) || '/';
      try {
        const list = await this.getSubFiles(dir);
        for (const f of list) {
          if (f.cloud && f.cloud.type) {
            this.cloudCache[key] = { scheme: f.cloud.type, host: f.cloud.host };
            return this.cloudCache[key];
          }
        }
      } catch (e) { /* 交给上层报错 */ }
      return null;
    }
  };
}
