// 目录影片信息读取：GetSubFiles → 找 .nfo → 取直链读前 256KB → 解析 XML → 选本地海报。
//
// 与 CD2 3.2.4 属性面板「影片信息」同一条链路（实测）：
//   GetSubFiles（文件条目字段 10/11 带缩略图 URL）
//   → GetDownloadUrlPath(.nfo) → /static/{SCHEME}/{HOST}/false/... 带 Range 取文本
//   → 本地 poster 图的缩略图 URL 作封面（NFO 里的 <poster> 外链不用）
// 没有 .nfo 的目录返回 status:'files'（只带文件清单，供浮层显示文件列表）。

import { isMedia } from '../../core/constants.js';
import { decodeNfoBytes, parseNfo } from './nfo.js';

export const MAX_NFO_BYTES = 262144;
export const MAX_FILES_STORED = 24; // 缓存里最多存这么多条文件名（显示时再截断）

// 缓存记录版本：结构变了就加一，旧记录按无缓存处理（下次悬停重读覆盖）
// v2：新增 video（NFO 对应的视频文件，供浮层「▶ 播放」用）
export const RECORD_VERSION = 2;

// 内置播放器（普通 <video> + CD2 代理直链）实测可播的容器：
//   mp4 / m4v：H.264/AAC、HEVC（Edge 159：canPlayType "probably"）
//   webm：VP8/VP9；mkv：Chromium 支持 Matroska 解封装（canPlayType video/x-matroska "maybe"）
//   mov：实测 Edge 159 能播（H.264 1080x1920，loadedmetadata 成功）
// 不列入：wmv（实测 DEMUXER_ERROR）、avi / ts / m2ts / flv / mpg / vob / rmvb 等
export const BUILTIN_VIDEO_RE = /\.(mp4|m4v|webm|mkv|mov)$/i;

export function isBuiltinPlayable(name) {
  return BUILTIN_VIDEO_RE.test(String(name || ''));
}

const IMG_RE = /\.(jpe?g|png|webp|gif|bmp|avif)$/i;

// 选 NFO 对应的视频：优先与 NFO 同名的可播视频，其次目录里第一个可播视频（没有返回 null）
export function pickVideo(files, nfoName) {
  const vids = (Array.isArray(files) ? files : [])
    .filter((f) => f && f.name && BUILTIN_VIDEO_RE.test(f.name));
  if (!vids.length) return null;
  if (nfoName) {
    const base = String(nfoName).replace(/\.nfo$/i, '').toLowerCase();
    const hit = vids.find((v) => v.name.replace(/\.[^.]+$/, '').toLowerCase() === base);
    if (hit) return hit;
  }
  return vids[0];
}

// 选 NFO：优先与视频同名的 .nfo，其次任意 .nfo
export function pickNfo(files) {
  const list = Array.isArray(files) ? files : [];
  const nfos = list.filter((f) => f && /\.nfo$/i.test(f.name || ''));
  if (!nfos.length) return null;
  const videos = list.filter((f) => f && f.name && !/\.nfo$/i.test(f.name) && isMedia(f.name));
  for (const v of videos) {
    const base = v.name.replace(/\.[^.]+$/, '').toLowerCase();
    const hit = nfos.find((n) => n.name.replace(/\.nfo$/i, '').toLowerCase() === base);
    if (hit) return hit;
  }
  return nfos[0];
}

// 选海报：优先 <视频名>-poster.* / poster.*（排除 [MARK] 等方括号变体），
// 再退 folder/cover → fanart/backdrop → thumb → 任意图片。
export function pickPoster(files) {
  const imgs = (Array.isArray(files) ? files : []).filter((f) => f && IMG_RE.test(f.name || ''));
  if (!imgs.length) return null;
  const clean = (n) => !/\[[^\]]*\]/.test(n);
  const base = (n) => String(n).replace(/\.[^.]+$/, '').toLowerCase();
  const score = (f) => {
    const n = String(f.name || '').toLowerCase();
    const b = base(f.name);
    if (!clean(f.name)) return 100;
    if (/(^|[-_. ])poster$/.test(b)) return 1;
    if (b === 'folder' || b === 'cover') return 2;
    if (/fanart|backdrop/.test(n)) return 3;
    if (/thumb/.test(n)) return 4;
    return 5;
  };
  return imgs.slice().sort((a, b) =>
    score(a) - score(b) ||
    String(a.name).length - String(b.name).length ||
    String(a.name).localeCompare(String(b.name))
  )[0];
}

export function posterUrlOf(file) {
  return (file && (file.thumbBig || file.thumb)) || '';
}

function baseName(path) {
  const parts = String(path || '').split('/').filter(Boolean);
  return parts.length ? parts[parts.length - 1] : '/';
}

/**
 * @param {object} deps
 * @param {{ getSubFiles: Function, readBytes: Function }} deps.grpc
 * @param {object} deps.cache createMovieCache 的实例
 * @param {() => number} [deps.now]
 */
export function createMovieResolver({ grpc, cache, now = () => Date.now() }) {
  const inflight = new Map();

  const api = {
    inflight,

    /**
     * 读取目录影片信息并写缓存。同一目录并发调用复用同一个 Promise。
     * @param {string} path 目录绝对路径
     * @param {{ force?: boolean, maxEntries?: number }} [opts]
     */
    resolve(path, opts = {}) {
      const key = String(path || '');
      if (!key) return Promise.reject(new Error('目录路径为空'));
      if (opts.force) inflight.delete(key);
      if (inflight.has(key)) return inflight.get(key);

      const p = (async () => {
        const files = (await grpc.getSubFiles(key)) || [];
        const nfo = pickNfo(files);
        let rec;

        if (nfo) {
          const nfoPath = nfo.path || (key.replace(/\/+$/, '') + '/' + nfo.name);
          const bytes = await grpc.readBytes(nfoPath, { maxBytes: MAX_NFO_BYTES });
          const data = parseNfo(decodeNfoBytes(bytes));
          if (!data) throw new Error('NFO 内容无法解析');
          const poster = pickPoster(files);
          const video = pickVideo(files, nfo.name);
          rec = {
            v: RECORD_VERSION,
            path: key,
            name: baseName(key),
            ts: now(),
            status: 'ok',
            nfo: { name: nfo.name, size: nfo.size || 0 },
            data,
            poster: poster
              ? { file: poster.path || (key.replace(/\/+$/, '') + '/' + poster.name), url: posterUrlOf(poster) }
              : null,
            video: video
              ? { name: video.name, path: video.path || (key.replace(/\/+$/, '') + '/' + video.name), size: video.size || 0 }
              : null,
            total: files.length,
            files: []
          };
        } else {
          rec = {
            v: RECORD_VERSION,
            path: key,
            name: baseName(key),
            ts: now(),
            status: 'files',
            nfo: null,
            data: null,
            poster: null,
            video: null,
            total: files.length,
            files: files.slice(0, MAX_FILES_STORED).map((f) => String(f.name || '')).filter(Boolean)
          };
        }

        if (cache) await cache.put(rec, { maxEntries: opts.maxEntries });
        return rec;
      })();

      inflight.set(key, p);
      p.then(() => { if (inflight.get(key) === p) inflight.delete(key); },
        () => { if (inflight.get(key) === p) inflight.delete(key); });
      return p;
    }
  };

  return api;
}
