// ==UserScript==
// @name         CloudDrive2 书签列表管理器
// @namespace    https://github.com/zexjpg/CD2_WebUI_Plugins
// @version      2.5.0
// @description  给 CloudDrive2 网页端加一套播放列表收藏夹：文件收藏、视频书签（进度条刻度+跳转）、内置播放器（免配置令牌、滚轮/快捷键控制）、导出 WebDAV/m3u/本地路径。一个脚本同时适配新版（核心 1.2.x，书签刻度+跨目录不刷新换片）与旧版（核心 1.1.x，原版书签带）界面
// @author       zexjpg
// @include      /^https?:\/\/.*:(19798|19799|29798|29799)(\/|$)/
// @grant        none
// @run-at       document-start
// @license      MIT
// @updateURL    https://raw.githubusercontent.com/zexjpg/CD2_WebUI_Plugins/main/cd2-playlist-merged.user.js
// @downloadURL  https://raw.githubusercontent.com/zexjpg/CD2_WebUI_Plugins/main/cd2-playlist-merged.user.js
// ==/UserScript==

(function () {
  'use strict';
  if (window.__CD2PL_M__) return;
  window.__CD2PL_M__ = true;

  /* ==================================================================
   * 0. 解码器钩子（要抢在 CD2 加载播放器脚本之前，所以 @run-at document-start）
   * 新版播放器把浏览器直接放不了的格式交给 CdMedia.Decoder（libmedia）在网页里
   * 解封装、解码：画面画在 canvas 上，或者用 MSE 喂给一个 video；浏览器放得了的
   * 直接用 video。两种情况都没有一个"读写 currentTime 就能跳转"的统一入口。
   * 这里记下每一个 Decoder 实例，时间 / 时长 / 跳转都走它自己的接口。
   * 钩不上（CD2 改了内部实现）时自动退回 video 和进度条方案，功能不会断。
   * ================================================================== */
  const Hook = { decoders: new Set() };

  function wrapDecoders(lib) {
    if (!lib || typeof lib.Decoder !== 'function' || lib.Decoder.__cd2pWrapped) return;
    try {
      const proxy = new Proxy(lib.Decoder, {
        construct(target, args) {
          const inst = Reflect.construct(target, args, target);
          Hook.decoders.add(inst);
          return inst;
        }
      });
      Object.defineProperty(proxy, '__cd2pWrapped', { value: true });
      lib.Decoder = proxy;
    } catch (e) { /* 退回进度条方案 */ }
  }

  // 播放器脚本写出 window.CdMedia 之前，它必须一直是 undefined：
  // CD2 用「是不是 undefined」判断播放器脚本加载了没有，换成 null 会被它当成已加载而报「不能播放」
  let cdMediaLib;

  // CD2 第一次要播放时才把 /public/media/cd-player.js 插进页面，加载完写出 window.CdMedia，
  // 并且马上记住 CdMedia.Decoder。所以要在赋值的那一刻就把 Decoder 换成记实例的版本（访问器）。
  // 正常情况下本脚本抢在它前面（document-start）；万一脚本管理器注入得晚、值已经写好了，
  // 就先留住现有值再换成访问器
  function trapCdMedia() {
    try {
      const current = window.CdMedia;
      if (current) {
        cdMediaLib = current;
        wrapDecoders(current);
      }
      Object.defineProperty(window, 'CdMedia', {
        configurable: true,
        enumerable: true,
        get: () => cdMediaLib,
        set: (v) => { cdMediaLib = v; wrapDecoders(v); }
      });
    } catch (e) { /* 已存在且不可配置：靠下面的后手 */ }
  }
  trapCdMedia();

  // 后手：访问器没装上时，等 <script> 加载完成再包一次
  function hookPlayerScript() {
    wrapDecoders(window.CdMedia);
    const seen = new WeakSet();
    const watch = (node) => {
      if (node.nodeType !== 1 || node.tagName !== 'SCRIPT' || seen.has(node)) return false;
      if (!/cd-player\.js/.test(node.src || '')) return false;
      seen.add(node);
      node.addEventListener('load', () => wrapDecoders(window.CdMedia));
      return true;
    };
    // 已经在页面里的（脚本刚插进来、还没加载完）
    if ([...document.querySelectorAll('script[src*="cd-player.js"]')].some(watch)) return;

    const mo = new MutationObserver((mutations) => {
      for (const m of mutations) {
        for (const n of m.addedNodes) {
          if (watch(n)) { mo.disconnect(); return; }
        }
      }
    });
    mo.observe(document.documentElement, { childList: true, subtree: true });
  }

  /* ==================================================================
   * 0.1 常量
   * ================================================================== */
  const APP = 'cd2pl';
  const VERSION = '2.4.8';
  const DB_NAME = 'cd2pl';
  const DB_VER = 1;

  // 双模式标志：boot 时探针（HEAD /public/media/cd-player.js）决定。
  // true = 新版界面（核心 1.2.x / WEBUI 3.2.x）：解码器钩子 + 书签刻度 + 直链换片
  // false = 旧版界面（核心 1.1.x / WEBUI 3.1.x）：旧版 viewer 书签带 + CD2 播放器流程
  let NEW_UI = false;

  // WebDAV 默认地址跟随当前页面的协议和端口（支持 19798/19799/29798/29799 及 https）
  const CRED_ORIGIN = location.protocol + '//anonymous:@' + location.host;

  const DEFAULT_SETTINGS = {
    davBase: `${CRED_ORIGIN}/dav`,
    // 挂载点 -> 本机目录，只有用 {local} 模板导出时才需要，留空即可
    mountMap: {},
    pinned: false,
    // v1.3.0 起令牌全自动（网页登录态），这两个字段只作历史残留的清空目标
    apiToken: '',
    tokenRoot: '',
    useBuiltinPlayer: true,
    // 旧版界面书签带的定位偏移（video 底部到书签带的距离，避开原生控制条）
    barOffset: 92,
    volume: 1,
    pvMode: 'full',
    pvRect: null,
    pvOpacity: 1,
    playbackRate: 1,
    loopMode: 'off',
    drawerOpen: false,
    drawerRect: null,
    fabPos: null,
    tab: 'lists',
    scrollTop: 0,
    m3uWithBookmarks: false,
    activeListId: '',
    // 界面外观：auto=跟随 CD2 页面主题；light/dark 手动指定
    uiTheme: 'auto',
    // 抽屉背景透明度（0.2~1，1=不透明）；只作用于背景色，文字始终清晰
    uiOpacity: 1,
    // CD2 播放器窗口化（仅新版界面；把全屏 .mc-player 压成浮窗）
    cd2WinMode: false,
    cd2WinRect: null,
    // 展开过书签的条目 id（保持展开状态，刷新不收起）
    openBm: []
  };

  /* ==================================================================
   * 1. 工具
   * ================================================================== */
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  const esc = (s) =>
    String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));

  const clamp = (n, a, b) => Math.min(b, Math.max(a, n));

  const fmtSize = (bytes) => {
    if (!bytes || bytes < 1) return '';
    const u = ['B', 'KB', 'MB', 'GB', 'TB'];
    let i = 0, v = bytes;
    while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
    return (v >= 100 ? v.toFixed(0) : v.toFixed(1)) + ' ' + u[i];
  };

  const parseSize = (txt) => {
    if (!txt) return 0;
    const m = String(txt).match(/([\d.]+)\s*([KMGT]?)B?/i);
    if (!m) return 0;
    const mul = { '': 1, K: 1024, M: 1024 ** 2, G: 1024 ** 3, T: 1024 ** 4 };
    return Math.round(parseFloat(m[1]) * (mul[(m[2] || '').toUpperCase()] || 1));
  };

  const fmtTime = (sec) => {
    sec = Math.max(0, Math.floor(sec || 0));
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    const p = (n) => String(n).padStart(2, '0');
    return h > 0 ? `${h}:${p(m)}:${p(s)}` : `${m}:${p(s)}`;
  };

  // "1:23:45" / "83:45" / "5025" -> 秒
  const parseTime = (txt) => {
    if (txt == null) return 0;
    const t = String(txt).trim();
    if (!t) return 0;
    if (/^\d+(\.\d+)?$/.test(t)) return parseFloat(t);
    const parts = t.split(':').map(Number);
    if (parts.some(isNaN)) return 0;
    return parts.reduce((acc, n) => acc * 60 + n, 0);
  };

  const debounce = (fn, ms) => {
    let t = null;
    return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  };

  // 注意：不能用 offsetParent 判断——CD2 的播放器是 position:fixed，offsetParent 恒为 null
  const isVisible = (el) => {
    if (!el || !document.contains(el)) return false;
    const st = getComputedStyle(el);
    if (st.display === 'none' || st.visibility === 'hidden' || st.opacity === '0') return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  const download = (filename, content, mime) => {
    const blob = new Blob([content], { type: mime || 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1000);
  };

  const dateStamp = () => {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return '' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes());
  };

  const safeFile = (s) => String(s || 'list').replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 40);

  /* ==================================================================
   * 2. 存储层
   * ================================================================== */
  const Store = {
    db: null,
    lists: [],
    settings: Object.assign({}, DEFAULT_SETTINGS),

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
      if (s && s.v) this.settings = Object.assign({}, DEFAULT_SETTINGS, s.v);

      // 兼容旧数据里的 mountMap 缺失
      if (!this.settings.mountMap) this.settings.mountMap = Object.assign({}, DEFAULT_SETTINGS.mountMap);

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

  /* ==================================================================
   * 3. CD2 页面适配
   * ================================================================== */
  // 可播媒体扩展名（目录、图片、压缩包都不算）
  const MEDIA_RE = /\.(mp4|m4v|mkv|avi|ts|m2ts|mov|flv|wmv|webm|mpg|mpeg|vob|iso|rmvb|mp3|flac|m4a|aac|wav|ogg|oga|opus|ape|wv|dsf|dff|mka|ac3|dts)$/i;
  const isMedia = (name) => MEDIA_RE.test(name || '');

  // 拼完整路径：有些条目存的 rel 里已经带了挂载点，避免拼成 /115open/115open/...
  const joinMount = (mount, rel) => {
    const m = String(mount || '').replace(/\/+$/, '');
    let r = String(rel || '');
    if (m && (r === m || r.indexOf(m + '/') === 0)) r = r.slice(m.length);
    if (r && r.charAt(0) !== '/') r = '/' + r;
    return m + r;
  };

  const CD2 = {
    // 取当前目录的绝对逻辑路径。CD2 把路径放在 URL 的 ?path= 里，最可靠
    getPath() {
      try {
        const raw = new URLSearchParams(location.search).get('path');
        if (raw) return raw.startsWith('/') ? raw : '/' + raw;
      } catch (e) { /* 忽略，走面包屑 */ }

      const bar = $('.files-breadcrumb-bar');
      if (!bar) {
        // 文件页但 URL 没有 path 参数 = 就在根目录
        try {
          if (new URLSearchParams(location.search).get('page') === 'files') return '/';
        } catch (e) { /* 忽略 */ }
        return null;
      }

      let parts = $$('.breadcrumb > *', bar)
        .map((n) => (n.textContent || '').replace(/\s+/g, ' ').trim())
        .filter((t) => t && !/^[/›>»]+$/.test(t));

      if (!parts.length) {
        parts = (bar.textContent || '')
          .replace(/\s+/g, '')
          .split(/[/›>»]/)
          .map((t) => t.trim())
          .filter(Boolean);
      }

      parts = parts.filter((p) => !/^(root|根目录|主页|home|clouddrive)$/i.test(p));
      return parts.length ? '/' + parts.join('/') : '/';
    },

    // 从路径推断挂载点（第一段）
    mountOf(path) {
      const seg = String(path || '').split('/').filter(Boolean)[0];
      return seg ? '/' + seg : '/';
    },

    // 相对挂载点的路径
    relOf(path, mount) {
      const p = String(path || '');
      const m = String(mount || '');
      if (m && m !== '/' && p.startsWith(m)) {
        const r = p.slice(m.length);
        return r.startsWith('/') ? r : '/' + r;
      }
      return p;
    },

    // 扫描当前文件列表：类名优先，兜底用 CD2 行元素自带的 aria-label/title
    rows() {
      const scope = $('.file-list, .file-grid, .files-page') || document;
      let els = $$('.file-row', scope);
      if (!els.length) els = $$('.file-grid-item', scope);
      if (!els.length) els = $$('[role="button"][aria-label^="Open "]', scope);
      // 最后一道：脱离 scope 全局找（新版 CD2 的容器类名可能对不上）
      if (!els.length) els = $$('[role="button"][aria-label^="Open "]');

      const seen = new Set();
      const out = [];

      els.forEach((el) => {
        if (seen.has(el)) return;
        seen.add(el);

        const nameEl = $('.file-name-text', el) || $('.file-name', el) || $('.file-grid-name', el);
        let name = (nameEl ? nameEl.textContent : '').replace(/\s+/g, ' ').trim();
        if (!name) name = (el.getAttribute('title') || '').replace(/\s+/g, ' ').trim();
        if (!name) name = (el.getAttribute('aria-label') || '').replace(/^Open\s+/i, '').trim();
        if (!name || /^(添加云盘|添加云存储|Add Cloud)$/i.test(name)) return;

        const sizeTxt = (($('.file-size', el) || {}).textContent || '').trim();
        const iconEl = $('.file-icon i, .file-icon', el);
        const iconCls = iconEl ? String(iconEl.className) : '';
        const isDir = !!$('.fa-folder', el) || /folder/i.test(iconCls) ||
          !/\.[a-z0-9]{2,5}$/i.test(name);

        out.push({ el, name, sizeTxt, isDir });
      });

      return out;
    },

    isSelected(row) {
      const cb = $('input[type=checkbox]', row.el);
      if (cb && cb.checked) return true;
      const box = $('.file-checkbox', row.el);
      if (box && (box.getAttribute('aria-checked') === 'true' || box.classList.contains('checked'))) return true;
      return row.el.classList.contains('selected') || row.el.classList.contains('active');
    },

    selectedRows() { return this.rows().filter((r) => this.isSelected(r) && !r.isDir); },

    // 给每一行注入 ＋
    decorateRows() {
      // 绿色 ▶ 跟随顶部勾选框；蓝色 ⏵（CD2 播放器）恒显示
      const canPlay = Store.settings.useBuiltinPlayer && GRPC.has();

      this.rows().forEach((row) => {
        if (row.el.dataset.plDecorated) return;
        // 目录和不可播的文件不加按钮
        if (row.isDir || !isMedia(row.name)) return;

        row.el.dataset.plDecorated = '1';
        row.el.classList.add('c2p-row');

        // 绿色 ▶：内置播放器（普通 video：列表/书签联动、循环、画中画）
        if (canPlay) {
          const pb = document.createElement('button');
          pb.className = 'c2p-play';
          pb.type = 'button';
          pb.title = '用内置播放器播放（列表/书签联动，浏览器放不了的格式不支持）';
          pb.textContent = '▶';

          const stop = (e) => { e.stopPropagation(); };
          pb.addEventListener('mousedown', stop);
          pb.addEventListener('pointerdown', stop);
          pb.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            UI.playRow(row);
          });

          row.el.appendChild(pb);
        }

        // 蓝色 ⏵：CD2 自带播放器（全部格式，字幕/音轨/硬解；跨目录由脚本直链换片）
        const cb = document.createElement('button');
        cb.className = 'c2p-play2';
        cb.type = 'button';
        cb.title = '用 CD2 播放器播放（支持全部格式，书签同样可用）';
        cb.textContent = '⏵';
        const stop2 = (e) => { e.stopPropagation(); };
        cb.addEventListener('mousedown', stop2);
        cb.addEventListener('pointerdown', stop2);
        cb.addEventListener('click', async (e) => {
          e.preventDefault();
          e.stopPropagation();
          await UI.playRow(row, true);
        });

        row.el.appendChild(cb);

        const btn = document.createElement('button');
        btn.className = 'c2p-add';
        btn.type = 'button';
        btn.title = '加入播放列表';
        btn.textContent = '+';

        const stop = (e) => { e.stopPropagation(); };
        btn.addEventListener('mousedown', stop);
        btn.addEventListener('pointerdown', stop);
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          UI.addRow(row);
        });

        row.el.appendChild(btn);
      });
    },

    /* ---------- 旧版界面（NEW_UI = false）的播放器检测 ----------
     * 旧版播放器是 [role=dialog][aria-label=媒体查看器] + 原生 <video controls>；
     * webui 3.2.x 页面内解码（canvas）时没有 video，进度条是 role=slider，
     * 用 sliderShim 把它包装成「假 video」给书签带用（仅旧版界面分支会用） */
    findVideo() {
      const ov = $('[role="dialog"][aria-label="媒体查看器"]') || $('.viewer-overlay');
      if (ov && isVisible(ov)) {
        const v = $('video', ov) || $('.viewer-media video', ov);
        if (v) return { overlay: ov, video: v, mode: 'video' };
      }

      const sl = $('[role="slider"][aria-label="播放位置"]');
      if (sl && isVisible(sl) && !NEW_UI) {
        // 注意：新版界面下这个 slider 属于 .mc-player，由 NP/PlayerNew 管，这里不碰
        return { overlay: ov || document.body, video: this.sliderShim(sl), mode: 'slider', slider: sl };
      }

      // 兜底：视口内面积最大的可见 video（应对 DOM 改版）。
      // 必须排除脚本自建播放器的 video——否则 CD2 播放器关掉、PlayerView 开着时，
      // PlayerOld 会寄生到它上面，书签带和「+ 书签」按钮跟着自建播放器窗口跑
      const vids = $$('video').filter((v) => {
        if (v.closest('.c2p-pv')) return false;
        const r = v.getBoundingClientRect();
        return r.width > 240 && r.height > 135;
      });
      if (vids.length) {
        vids.sort((a, b) => {
          const ra = a.getBoundingClientRect();
          const rb = b.getBoundingClientRect();
          return rb.width * rb.height - ra.width * ra.height;
        });
        return { overlay: ov || vids[0].parentElement, video: vids[0], mode: 'video' };
      }
      return null;
    },

    // 把 CD2 的进度条包装成「假 video」：currentTime / duration / rect 全部代理过去
    sliderShim(sl) {
      this._shims = this._shims || new WeakMap();
      if (this._shims.has(sl)) return this._shims.get(sl);
      const self = this;
      const shim = {
        paused: false,
        currentSrc: '',
        src: '',
        addEventListener() {},
        removeEventListener() {},
        getBoundingClientRect: () => sl.getBoundingClientRect()
      };
      Object.defineProperty(shim, 'currentTime', {
        configurable: true,
        get: () => parseFloat(sl.getAttribute('aria-valuenow')) || 0,
        set: (v) => self.seekBySlider(sl, v)
      });
      Object.defineProperty(shim, 'duration', {
        configurable: true,
        get: () => parseFloat(sl.getAttribute('aria-valuemax')) || 0
      });
      this._shims.set(sl, shim);
      return shim;
    },

    // 用指针事件让 CD2 自己的进度条跳转（sliderShim 的 currentTime setter 走这里）
    seekBySlider(sl, sec) {
      const r = sl.getBoundingClientRect();
      const max = parseFloat(sl.getAttribute('aria-valuemax')) || 0;
      if (!r.width || !max) return;

      const x = r.left + (Math.min(Math.max(sec, 0), max) / max) * r.width;
      const y = r.top + r.height / 2;
      const base = {
        bubbles: true, cancelable: true, view: window,
        clientX: x, clientY: y, button: 0, pointerId: 1, isPrimary: true, pointerType: 'mouse'
      };
      const target = sl.parentElement || sl;
      target.dispatchEvent(new PointerEvent('pointerdown', Object.assign({ buttons: 1 }, base)));
      target.dispatchEvent(new PointerEvent('pointerup', Object.assign({ buttons: 0 }, base)));
    }
  };

  /* ==================================================================
   * 3.5 新版播放器适配
   * 1.2.x 的播放器是 .mc-player（音乐是 .ap-root）里的一套自绘控制条：
   *   .pl-root          控制条根节点，带 .pl-hidden 表示已自动隐藏
   *   .pl-chrome        控制条层（隐藏时 opacity:0 且不响应指针）
   *   .pl-top           顶栏（关闭、标题、徽标、保持显示控制条）
   *   .pl-bottom        底栏：.pl-seek[role=slider] 进度条 + .pl-tools 按钮行
   * 进度条带 aria-valuenow / aria-valuemax（整秒），任何解码方式下都有。
   * 这里把「当前时间 / 时长 / 跳转 / 标题 / 路径」收拢成一个门面，书签带只跟它打交道。
   * ================================================================== */
  const NP = {
    el: null,       // 播放器根节点
    seekBar: null,  // CD2 自己的进度条
    chrome: null,   // 控制条根节点
    dec: null,      // 网页内解码器实例（钩到才有）
    video: null,    // 浏览器自己播的 video
    scale: 1,       // aria 数值 -> 秒
    _wakeAt: 0,

    find() {
      const on = (e) => {
        if (!document.contains(e)) return false;
        const r = e.getBoundingClientRect();
        return r.width > 160 && r.height > 60;
      };
      const player = $$('.mc-player').find(on);
      if (player) return player;
      // 音乐播放器没有 .mc-player，靠它自己的进度条认
      const seek = $$('.ap-root .pl-seek[role="slider"]').find(on);
      return seek ? (seek.closest('.ap-root') || seek) : null;
    },

    bind(el) {
      this.el = el;
      this.seekBar = $('.pl-seek[role="slider"]', el);
      this.chrome = $('.pl-root', el) || el;
      this.dec = this.video = null;
      this.refresh();
      this.calibrate();
    },

    // 解码器 / video 可能比播放器节点晚出现，每轮轮询都重新认一次
    refresh() {
      if (!this.el) return;
      wrapDecoders(window.CdMedia);

      this.dec = null;
      for (const d of Hook.decoders) {
        if (d.destroyed) { Hook.decoders.delete(d); continue; }
        if (d.container && this.el.contains(d.container)) { this.dec = d; break; }
      }
      // 镜像用的 video.mc-dec-copy 不参与播放，只认真正出画面的两个
      this.video = $('video.avplayer-video, video.mc-video', this.el);
    },

    /* ---------- 读 ---------- */
    aria(name) {
      return this.seekBar ? (parseFloat(this.seekBar.getAttribute(name)) || 0) : 0;
    },

    // aria 值正常是整秒；万一哪天改成毫秒，用控制条上显示的时间校准回来
    calibrate() {
      this.scale = 1;
      const max = this.aria('aria-valuemax');
      const tEl = $('.pl-time', this.el) || $('.ap-time', this.el);
      if (!max || !tEl) return;

      // 「10:01 / −16:26」第二个带负号是剩余时间（加起来才是总长），「10:01 / 26:27」第二个就是总时长
      const parts = (tEl.textContent || '').match(/−?\s*\d{1,2}:\d{2}(?::\d{2})?/g) || [];
      let total = 0;
      if (parts.length >= 2) {
        const rest = parts[1].indexOf('−') >= 0;
        total = parseTime(parts[1].replace('−', '')) + (rest ? parseTime(parts[0]) : 0);
      }
      if (!total) total = (this.dec && this.dec.duration) || 0;
      if (!total) return;

      const ratio = max / total;
      if (ratio > 500) this.scale = 0.001;
      else if (ratio > 50) this.scale = 0.01;
    },

    now() {
      const d = this.dec;
      if (d && !d.destroyed) {
        const t = d.now();
        if (Number.isFinite(t)) return t;
      }
      if (this.video) return this.video.currentTime || 0;
      return this.aria('aria-valuenow') * this.scale;
    },

    duration() {
      const d = this.dec;
      const v = this.video;
      if (d && !d.destroyed && d.duration) return d.duration;
      if (v && isFinite(v.duration) && v.duration > 0) return v.duration;
      return this.aria('aria-valuemax') * this.scale;
    },

    title() {
      const el = this.el;
      if (!el) return '';
      const t = $('.pl-title', el) || $('.ap-title', el) || $('.pl-title-big', el) ||
        $('.mc-dec[aria-label]', el) || $('[aria-label].mc-video', el);
      return t ? (t.getAttribute('aria-label') || t.textContent || '').trim() : '';
    },

    // 当前播放文件的逻辑路径（/挂载点/目录/文件名）；直链是 blob: 时拿不到，返回空
    path() {
      const d = this.dec;
      const v = this.video;
      let u = (d && !d.destroyed && d.url) || (v && (v.currentSrc || v.src)) || '';
      if (!u || u.startsWith('blob:')) return '';
      try { u = decodeURIComponent(String(u).split('?')[0]); } catch (e) { /* 保持原样 */ }
      // 1.2.3 的直链是 /static/http/<host>/false/<路径>，旧格式是 /static/http://<host>/…，两种都认
      const m = u.match(/\/static\/(?:https?:\/\/|https?\/)[^/]+\/(?:true|false)(\/.+)$/);
      return m ? m[1] : '';
    },

    // 画面是不是真的在走：没有正在跳转，并且比 0.15~0.6 秒前采的样往前走了。
    // 播放器刚打开时不能跳转——CD2 自己还会跳到它记住的上次位置，两个跳转撞在一起，
    // libmedia 会卡在「一直 seeking」上。所以等它自己走起来再跳
    flowing() {
      const t = this.now();
      const at = Date.now();
      const v = this.video;
      const busy = (v && v.seeking) || (this.dec && this.dec.seeking);
      const ok = !busy && this._flowAt && at - this._flowAt < 1500 && t > this._flowT + 0.15;
      if (!ok || at - this._flowAt > 600) {
        this._flowT = t;
        this._flowAt = at;
      }
      return !!ok;
    },

    chromeShown() {
      return !!this.el && (!this.chrome || !this.chrome.classList.contains('pl-hidden'));
    },

    /* ---------- 写 ---------- */
    // 跳到 t 秒。解码器 > 浏览器直接播放的 video > 模拟指针拖动进度条
    async seek(t) {
      const d = this.dec;
      if (d && !d.destroyed) {
        try { await d.seek(t); return true; } catch (e) { /* 往下退 */ }
      }
      // 只有浏览器直接播放的 video.mc-video 才能直接改 currentTime。
      // 解码器用 MSE 喂出来的 video.avplayer-video 不能直接改：解码器不知情，会卡在缓冲上
      const v = this.video;
      if (v && v.classList.contains('mc-video')) {
        try { v.currentTime = t; return true; } catch (e) { /* 往下退 */ }
      }
      return this.seekByPointer(t);
    },

    // 兜底：像用户那样在 CD2 自己的进度条上按下、移动、松开
    seekByPointer(t) {
      const sl = this.seekBar;
      if (!sl) return false;
      const max = this.aria('aria-valuemax') * this.scale;
      const r = sl.getBoundingClientRect();
      if (!max || !r.width) return false;

      const x = r.left + (clamp(t, 0, max) / max) * r.width;
      const y = r.top + r.height / 2;
      const fire = (type, buttons) => sl.dispatchEvent(new PointerEvent(type, {
        bubbles: true, cancelable: true, composed: true, view: window,
        clientX: x, clientY: y, screenX: x, screenY: y,
        button: 0, buttons, pointerId: 1, pointerType: 'mouse', isPrimary: true, detail: 1
      }));
      fire('pointerdown', 1);
      fire('pointermove', 1);
      fire('pointerup', 0);
      return true;
    },

    // 控制条闲置几秒会自动隐藏。鼠标停在我们自己的书签刻度 / 按钮上时它收不到指针事件，
    // 替它补一个 pointermove 让控制条保持显示（新版监听的是 .pl-tap 上的 pointer 事件）
    wake(x, y) {
      const now = Date.now();
      if (now - this._wakeAt < 1000) return;
      this._wakeAt = now;
      const target = $('.pl-tap', this.el) || this.el;
      const r = target.getBoundingClientRect();
      target.dispatchEvent(new PointerEvent('pointermove', {
        bubbles: true, pointerId: 1, pointerType: 'mouse', isPrimary: true,
        clientX: x == null ? r.left + r.width / 2 : x,
        clientY: y == null ? r.top + r.height / 2 : y
      }));
    },

    /* ---------- 直链换片（跨目录播放的核心） ---------- */
    // CD2 打开播放器时把文件直链交给 CdMedia.Decoder.open()。同一个实例直接 open
    // 新的直链就能换任何目录的文件：URL 不变、页面不刷新、控制条完好。
    // 前提是先把旧 player 停掉销毁——open 自己不清理，连开两次会 WASM 内存泄漏，
    // 而且 CD2 自己的「下一个」按钮会撞上失控的 worker 直接崩掉。
    // 副作用：CD2 不知道换了文件（标题不更新、「记住播放位置」会记到旧文件名下），
    // 标题这里自己改，进度由 fixPlaces* 三个方法接管。
    swapCtx: null,

    async swapTo(fullPath, seek) {
      // 认准正在出画面的实例：refresh 之后再兜底找 player 还活着的那个
      // （换集 / 重开时 CD2 可能建过不止一个实例，refresh 挑到的未必是活跃的）
      this.refresh();
      let dec = this.dec;
      if (!dec || dec.destroyed || !dec.player) {
        for (const d of Hook.decoders) {
          if (!d.destroyed && d.player && this.el && this.el.contains(d.container)) { dec = d; this.dec = d; break; }
        }
      }
      if (!dec || dec.destroyed || !dec.player) return false;

      let tpl = '';
      try { tpl = await GRPC.templateUrl(GRPC.abs(fullPath)); } catch (e) { console.warn('[CD2PL·M] 换片拿直链失败', e); return false; }
      if (!tpl) return false;
      const url = GRPC.buildDirect(tpl);

      // 换片前把当前文件的真实进度写回 CD2 的「记住播放位置」（CD2 自己写的 key 是错的）
      const from = this.path();
      let fromPlaces = null;
      if (from && !this.swapCtx) {
        // 第一次换片：记录「被换走的第一个文件」和它此刻的真实进度，
        // 播放器关闭后把它恢复（CD2 关闭时还会写最后一次，要等一等再覆盖）
        fromPlaces = this.stashPlaces(from);
      } else if (from) {
        // 后续换片：当前文件的进度就写在这里，落一次盘即可（CD2 不会写它）
        this.stashPlaces(from);
      }

      const cleanup = async () => {
        const old = dec.player;
        if (old) {
          try { await old.stop(true); } catch (e) { /* 已经停了 */ }
          try { await old.destroy(); } catch (e) { /* 已经没了 */ }
        }
        dec.player = null;
      };
      // open 不抛错也可能流失败（AVPlayer 的错误是事件式的）：等时长出来确认真的在放。
      // 第一次最容易失败（wasm 的 open 刚收尾，worker 状态没完全落定），多给几次机会
      for (let tries = 0; tries < 3; tries++) {
        try {
          await cleanup();
          dec.opts.start = Math.max(0, seek || 0);
          await dec.open(url);
        } catch (e) {
          console.warn('[CD2PL·M] 换片 open 失败（第 ' + (tries + 1) + ' 次）', e);
          if (tries === 2) return false;
          await sleep(800);
          continue;
        }
        const t0 = Date.now();
        while (Date.now() - t0 < 12000 && !(dec.duration > 0)) await sleep(250);
        if (dec.duration > 0) break;
        console.warn('[CD2PL·M] 换片后流未就绪（第 ' + (tries + 1) + ' 次），重试');
        if (tries === 2) return false;
        await sleep(800);
      }

      // 新文件起播位置双保险：opts.start（起播即到位）+ duration 就绪后再补一次 seek
      if (seek > 0) {
        const t0 = Date.now();
        while (Date.now() - t0 < 8000 && !(dec.duration > 0)) await sleep(150);
        if (dec.duration > 0 && dec.seek) {
          try { await dec.seek(Math.min(seek, dec.duration - 2)); } catch (e) { /* start 已带位置 */ }
        }
      }

      // CD2 的标题还停在旧文件上，自己改（它不会覆盖回来）
      const name = fullPath.split('/').pop();
      const tEl = $('.pl-titles', this.el) || $('.pl-title', this.el);
      if (tEl) tEl.textContent = name;

      this.swapCtx = this.swapCtx || { from: from, fromPlaces: fromPlaces };
      Player.resumed = false; // 书签带按 path 重新认条目（syncItem）
      return true;
    },

    /* CD2「记住播放位置」存在 localStorage。直链换片后 CD2 会把新文件的进度
     * 持续写到旧文件名下，这里接管：换片前保住旧文件的真实进度（stashPlaces），
     * 播放期间把进度写到正确的 key（fixPlacesTick），关闭时恢复被污染的旧文件
     * （restorePlaces）。只影响 CD2 自己的续播记忆，脚本的进度另存 IndexedDB。 */
    placesKey() { return 'clouddrive.filePlaces:' + location.origin; },

    readPlaces() {
      try { return JSON.parse(localStorage.getItem(this.placesKey()) || '{}'); }
      catch (e) { return {}; }
    },

    writePlaces(places) {
      try { localStorage.setItem(this.placesKey(), JSON.stringify(places)); } catch (e) { /* 存不下就算了 */ }
    },

    stashPlaces(path) {
      const places = this.readPlaces();
      const old = places[path] || {};
      const rec = { at: Date.now(), length: old.length || 0, ms: Math.round(Math.max(0, this.now()) * 1000) };
      places[path] = rec;
      this.writePlaces(places);
      return rec;
    },

    fixPlacesTick() {
      if (!this.swapCtx) return;
      const now = Date.now();
      if (now - (this._placesAt || 0) < 5000) return;
      this._placesAt = now;
      const to = this.path();
      if (!to) return;
      const d = this.duration();
      const cur = this.now();
      if (!d || !Number.isFinite(cur)) return;
      const places = this.readPlaces();
      const old = places[to] || {};
      places[to] = { at: now, length: old.length || 0, ms: Math.round(cur * 1000) };
      this.writePlaces(places);
    },

    restorePlaces() {
      const ctx = this.swapCtx;
      if (!ctx) return;
      this.swapCtx = null;
      const last = this.path();
      const lastRec = last ? this.stashPlaces(last) : null; // 换片前先把当前文件落盘
      setTimeout(() => {
        if (!ctx.from || !ctx.fromPlaces) { if (last && lastRec) this._overwrite(last, lastRec); return; }
        // 播放器关闭 1.2 秒后再覆盖（CD2 关闭时会写最后一次错值）
        try {
          const places = this.readPlaces();
          places[ctx.from] = ctx.fromPlaces;
          if (last && lastRec) places[last] = lastRec;
          this.writePlaces(places);
        } catch (e) { /* 忽略 */ }
      }, 1200);
    },

    _overwrite(path, rec) {
      try {
        const places = this.readPlaces();
        places[path] = rec;
        this.writePlaces(places);
      } catch (e) { /* 忽略 */ }
    }
  };
  /* ==================================================================
   * 4. Toast
   * ================================================================== */
  const Toast = {
    el: null,
    timer: null,
    show(msg, ms = 1800) {
      if (!this.el) {
        this.el = document.createElement('div');
        this.el.className = 'c2p-toast';
        document.body.appendChild(this.el);
      }
      this.el.textContent = msg;
      this.el.classList.add('on');
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.el.classList.remove('on'), ms);
    }
  };

  /* ==================================================================
   * 4.5 续播提示条
   * ================================================================== */
  const ResumeTip = {
    el: null,
    timer: null,

    show(sec, onGo) {
      this.hide();
      const el = document.createElement('div');
      el.className = 'c2p-resume';
      el.innerHTML = '<span>上次看到 ' + fmtTime(sec) + '</span>' +
        '<button class="c2p-resume-go" type="button">继续</button>' +
        '<button class="c2p-resume-no" type="button">知道了</button>';
      (document.querySelector('.c2p-root') || document.body).appendChild(el);
      this.el = el;
      requestAnimationFrame(() => el.classList.add('on'));

      $('.c2p-resume-go', el).addEventListener('click', () => {
        try { onGo(); } catch (e) { /* 忽略 */ }
        this.hide();
      });
      $('.c2p-resume-no', el).addEventListener('click', () => this.hide());

      this.timer = setTimeout(() => this.hide(), 9000);
    },

    hide() {
      clearTimeout(this.timer);
      if (this.el) { this.el.remove(); this.el = null; }
    }
  };

  /* ==================================================================
   * 4.6 书签编辑面板（播放器内和书签列表共用）
   * ================================================================== */
  const BmEditor = {
    el: null,
    outside: null,
    onKey: null,
    bindTimer: null,

    show(opts) {
      const b = opts.b;
      const item = opts.item;
      const list = opts.list;

      this.close();

      const pop = document.createElement('div');
      pop.className = 'c2p-bm-editor';
      pop.innerHTML =
        '<div class="c2p-bm-erow">' +
        '<span class="c2p-bm-etime">' + esc(fmtTime(b.t)) + '</span>' +
        '<input class="c2p-bm-elabel" placeholder="标题，如 片头结束" value="' + esc(b.label) + '">' +
        '<button class="c2p-bm-ebtn c2p-bm-save" type="button">存</button>' +
        '<button class="c2p-bm-ebtn c2p-bm-del" type="button">删</button>' +
        '</div>' +
        '<input class="c2p-bm-enote" placeholder="备注（可留空）" value="' + esc(b.note) + '">';

      (document.querySelector('.c2p-root') || document.body).appendChild(pop);
      this.el = pop;

      const rect = opts.anchorEl && opts.anchorEl.getBoundingClientRect
        ? opts.anchorEl.getBoundingClientRect()
        : { left: innerWidth / 2, top: 140 };
      pop.style.left = clamp(rect.left - 40, 8, Math.max(8, innerWidth - 300)) + 'px';
      pop.style.top = Math.max(12, rect.top - 92) + 'px';

      // 左键点编辑框以外的地方 -> 取消（不保存）。不碰右键，避免干扰其他插件
      this.outside = (e) => {
        if (e.button !== 0) return;
        if (this.el && !this.el.contains(e.target)) this.close();
      };
      this.onKey = (e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          this.close();
        }
      };
      // 延迟绑定：否则触发本次弹出的事件自己会把它关掉
      this.bindTimer = setTimeout(() => {
        document.addEventListener('mousedown', this.outside, true);
        document.addEventListener('keydown', this.onKey, true);
      }, 0);

      const label = $('.c2p-bm-elabel', pop);
      const note = $('.c2p-bm-enote', pop);
      label.focus();
      label.select();

      const finish = () => {
        this.close();
        if (opts.onDone) opts.onDone();
      };

      const commit = async () => {
        b.label = label.value.trim() || fmtTime(b.t);
        b.note = note.value.trim();
        if (list) await Store.putList(list);
        finish();
      };

      $('.c2p-bm-save', pop).addEventListener('click', commit);
      label.addEventListener('keydown', (e) => { if (e.key === 'Enter') commit(); });
      note.addEventListener('keydown', (e) => { if (e.key === 'Enter') commit(); });

      $('.c2p-bm-del', pop).addEventListener('click', async () => {
        if (item) {
          item.bookmarks = (item.bookmarks || []).filter((x) => x.id !== b.id);
          if (list) await Store.putList(list);
        }
        finish();
      });
    },

    close() {
      clearTimeout(this.bindTimer);
      if (this.outside) {
        document.removeEventListener('mousedown', this.outside, true);
        this.outside = null;
      }
      if (this.onKey) {
        document.removeEventListener('keydown', this.onKey, true);
        this.onKey = null;
      }
      if (this.el) { this.el.remove(); this.el = null; }
    }
  };

  /* 条目编辑器：显示名（alias）、备注（note）、地址（rel，默认锁定）。
   * alias/note 留空 = 回到文件名；地址要勾「解锁修改」才能动，防止误改匹配不上文件 */
  const ItemEditor = {
    el: null,
    outside: null,
    onKey: null,
    bindTimer: null,

    show(opts) {
      const it = opts.item;
      const list = opts.list;
      this.close();

      const fileName = (it.rel || '').split('/').pop();
      const pop = document.createElement('div');
      pop.className = 'c2p-bm-editor c2p-ie';
      pop.innerHTML =
        '<div class="c2p-bm-erow"><span class="c2p-bm-etime">显示名</span>' +
        '<input class="c2p-ie-alias" placeholder="留空 = 用文件名「' + esc(fileName) + '」" value="' + esc(it.alias || '') + '"></div>' +
        '<input class="c2p-bm-enote c2p-ie-note" placeholder="备注（可留空）" value="' + esc(it.note || '') + '">' +
        '<div class="c2p-ie-addr-row">' +
        '<label class="c2p-ie-lock"><input type="checkbox" class="c2p-ie-unlock"> 解锁修改地址</label>' +
        '</div>' +
        '<input class="c2p-bm-enote c2p-ie-addr" spellcheck="false" readonly value="' + esc(it.mount + it.rel) + '">' +
        '<div class="c2p-ie-btnrow">' +
        '<button class="c2p-bm-ebtn c2p-bm-save" type="button">保存</button>' +
        '<button class="c2p-bm-ebtn c2p-bm-del" type="button">还原</button>' +
        '</div>';

      (document.querySelector('.c2p-root') || document.body).appendChild(pop);
      this.el = pop;

      const rect = opts.anchorEl && opts.anchorEl.getBoundingClientRect
        ? opts.anchorEl.getBoundingClientRect()
        : { left: innerWidth / 2, top: 140 };
      pop.style.left = clamp(rect.left - 60, 8, Math.max(8, innerWidth - 320)) + 'px';
      pop.style.top = Math.max(12, rect.top - 150) + 'px';

      this.outside = (e) => {
        if (e.button !== 0) return;
        if (this.el && !this.el.contains(e.target)) this.close();
      };
      this.onKey = (e) => {
        if (e.key === 'Escape') { e.stopPropagation(); this.close(); }
      };
      this.bindTimer = setTimeout(() => {
        document.addEventListener('mousedown', this.outside, true);
        document.addEventListener('keydown', this.onKey, true);
      }, 0);

      const alias = $('.c2p-ie-alias', pop);
      const note = $('.c2p-ie-note', pop);
      const addr = $('.c2p-ie-addr', pop);
      const unlock = $('.c2p-ie-unlock', pop);
      const origFull = it.mount + it.rel;
      alias.focus();
      alias.select();

      // 解锁后地址可编辑；保存时把输入框的完整路径拆回 mount + rel
      unlock.addEventListener('change', () => {
        addr.readOnly = !unlock.checked;
        addr.classList.toggle('c2p-ie-addr-open', unlock.checked);
        if (unlock.checked) addr.focus();
      });

      const finish = () => {
        this.close();
        if (opts.onDone) opts.onDone();
      };

      const commit = async () => {
        it.alias = alias.value.trim();
        it.note = note.value.trim();
        if (unlock.checked) {
          const full = addr.value.trim().replace(/\/+$/, '');
          if (full && full.startsWith('/') && full !== origFull) {
            const i = full.lastIndexOf('/');
            const newMount = '/' + full.slice(1).split('/')[0];
            it.mount = newMount || '/';
            it.rel = full.slice(it.mount.length) || '/';
            it.checkState = ''; // 地址变了，有效性待重新检测
          }
        }
        if (list) await Store.putList(list);
        finish();
      };

      $('.c2p-bm-save', pop).addEventListener('click', commit);
      alias.addEventListener('keydown', (e) => { if (e.key === 'Enter') commit(); });
      note.addEventListener('keydown', (e) => { if (e.key === 'Enter') commit(); });

      // 还原：清空自定义名/备注（地址不动——那是要解锁才改的）
      $('.c2p-bm-del', pop).addEventListener('click', async () => {
        it.alias = '';
        it.note = '';
        if (list) await Store.putList(list);
        finish();
      });
    },

    close() {
      clearTimeout(this.bindTimer);
      if (this.outside) {
        document.removeEventListener('mousedown', this.outside, true);
        this.outside = null;
      }
      if (this.onKey) {
        document.removeEventListener('keydown', this.onKey, true);
        this.onKey = null;
      }
      if (this.el) { this.el.remove(); this.el = null; }
    }
  };

  /* ==================================================================
   * 5. 播放器书签带（新版播放器）
   *   书签刻度压在 CD2 自己的进度条轨道上，控制条自动隐藏时跟着一起隐藏；
   *   「＋书签」放在时间显示右侧的空位；鼠标贴近进度条时冒出「+ 时间」快捷打点。
   * ================================================================== */
  const Player = {
    el: null,
    bar: null,
    head: null,
    pbtn: null,
    qbtn: null,
    item: null,
    list: null,
    key: '',
    shown: false,
    geo: null,
    quickT: null,
    progTick: 0,
    resumed: false,
    onMove: null,
    onKey: null,

    // 每 300ms 认一次播放器：开着就接上，换了文件就重新绑定书签，关了就收尾
    watch() {
      const el = NP.find();
      if (!el) {
        if (this.el) this.detach();
        return;
      }
      if (el !== this.el) this.attach(el);
      else NP.refresh();

      this.syncItem();
      this.position();
      this.renderHead();
      this.trackProgress();
      NP.fixPlacesTick(); // 直链换片后接管 CD2 的「记住播放位置」

      // 时长从无到有（或换片变化）时重渲染刻度：刚打开时时长还是 0，
      // 书签位置全部算成 0% 挤在左端，看起来就像没有标记
      const dur = NP.duration();
      if (dur > 0 && this._renderedDur !== dur) {
        this._renderedDur = dur;
        this.render();
      }

      if (!this.resumed && NP.duration() > 0) {
        this.resumed = true;
        this.maybeResume();
      }
    },

    attach(el) {
      this.detach();
      this.el = el;
      NP.bind(el);
      this.build();
      this.bind();
    },

    detach() {
      this.saveProgress();
      NP.restorePlaces(); // 恢复被直链换片污染的 CD2「记住播放位置」
      if (this.bar) this.bar.remove();
      if (this.pbtn) this.pbtn.remove();
      if (this.qbtn) this.qbtn.remove();
      if (this.onMove) document.removeEventListener('mousemove', this.onMove);
      if (this.onKey) document.removeEventListener('keydown', this.onKey, true);

      this.bar = this.pbtn = this.qbtn = this.head = null;
      this.onMove = this.onKey = null;
      this.el = this.item = this.list = null;
      this.key = '';
      this.geo = null;
      this.shown = false;
      this.resumed = false;
      this.progTick = 0;
      NP.el = NP.seekBar = NP.chrome = NP.dec = NP.video = null;
      NP._flowAt = 0;
    },

    // 换片后重新找当前视频对应的列表条目
    syncItem() {
      const key = NP.path() || ('title:' + NP.title());
      if (key === this.key) return;
      this.key = key;
      this.resumed = false;
      this.resolve();
      this.render();
    },

    resolve() {
      const full = NP.path();
      const name = (full || NP.title()).split('/').pop();
      const all = Store.allItems();

      let hit = null;
      // 1) 直链里的路径能对上（最准）
      if (full) hit = all.find((p) => joinMount(p.item.mount, p.item.rel) === full) || null;
      // 2) 退而求其次：按文件名找
      if (!hit && name) {
        hit = all.find((p) => String(p.item.rel || '').split('/').pop() === name) || null;
      }

      this.item = hit ? hit.item : null;
      this.list = hit ? hit.list : null;
    },

    // 记录观看进度，存在 IndexedDB（浏览器本地）
    saveProgress() {
      const d = NP.duration();
      if (!this.item || !this.list || !d) return;
      const cur = NP.now();
      // 看到最后 60 秒内就算看完，清掉进度
      this.item.progress = cur > d - 60 ? 0 : Math.floor(cur);
      this.item.duration = Math.round(d);
      Store.putList(this.list);
    },

    trackProgress() {
      const now = Date.now();
      if (now - this.progTick < 5000) return;
      this.progTick = now;
      this.saveProgress();
    },

    maybeResume() {
      if (!this.item) return;
      const p = this.item.progress || 0;
      if (p > 60 && NP.now() < 20) {
        ResumeTip.show(p, () => this.seek(p));
      }
    },

    /* ---------- 界面 ---------- */
    build() {
      // 书签带：贴在 CD2 进度条的轨道上。本身不接收指针事件，拖原生进度条不受影响
      const bar = document.createElement('div');
      bar.className = 'c2p-bm-bar';
      bar.innerHTML = '<div class="c2p-bm-head"></div>';
      document.body.appendChild(bar);
      this.bar = bar;
      this.head = $('.c2p-bm-head', bar);

      // ＋书签：时间显示右侧的空位
      const pbtn = document.createElement('button');
      pbtn.className = 'c2p-pbtn';
      pbtn.type = 'button';
      pbtn.textContent = '＋ 书签';
      pbtn.title = '在当前时间打一个书签（快捷键 B）';
      const stop = (e) => e.stopPropagation();
      pbtn.addEventListener('mousedown', stop);
      pbtn.addEventListener('pointerdown', stop);
      pbtn.addEventListener('pointermove', (e) => NP.wake(e.clientX, e.clientY));
      pbtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.add();
      });
      document.body.appendChild(pbtn);
      this.pbtn = pbtn;

      // 鼠标贴近进度条时跟着光标出现的快捷打点
      const qbtn = document.createElement('button');
      qbtn.className = 'c2p-bm-quick';
      qbtn.type = 'button';
      qbtn.title = '在这个时间点加书签';
      qbtn.addEventListener('mousedown', stop);
      qbtn.addEventListener('pointermove', (e) => NP.wake(e.clientX, e.clientY));
      qbtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (this.quickT != null) this.addAt(this.quickT);
        this.hideQuick();
      });
      document.body.appendChild(qbtn);
      this.qbtn = qbtn;

      this.onMove = (e) => this.hover(e.clientX, e.clientY);
      document.addEventListener('mousemove', this.onMove);
    },

    bind() {
      // 捕获阶段先于 CD2（它挂在 window 上）拿到按键。
      // B 打书签、[ ] 在书签间跳转；不用 N / P，那两个键 CD2 自己留着切上一集 / 下一集
      this.onKey = (e) => {
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        const tag = (e.target.tagName || '').toLowerCase();
        if (tag === 'input' || tag === 'textarea' || e.target.isContentEditable) return;
        if (!this.el || PlayerView.isOpen) return;

        const k = e.key;
        if (k === 'b' || k === 'B') { e.preventDefault(); this.add(); }
        else if (k === '[') { e.preventDefault(); this.jump(-1); }
        else if (k === ']') { e.preventDefault(); this.jump(1); }
      };
      document.addEventListener('keydown', this.onKey, true);
    },

    // 每轮轮询对齐一次位置：跟着原生进度条走，控制条隐藏时一起隐藏
    position() {
      const sl = NP.seekBar;
      const shown = !!sl && NP.chromeShown();
      this.shown = shown;
      if (!shown || !this.bar) {
        this.hideChrome();
        return;
      }

      const r = sl.getBoundingClientRect();
      if (r.width < 60 || r.height < 4) {
        this.hideChrome();
        return;
      }

      // .pl-seek 是 28px 高的触摸区，轨道 .pl-rail 是其中居中的 4px
      const railTop = r.top + (r.height - 4) / 2;
      this.geo = { left: r.left, right: r.right, top: railTop };

      const b = this.bar.style;
      b.display = 'block';
      b.left = Math.round(r.left) + 'px';
      b.width = Math.round(r.width) + 'px';
      b.top = Math.round(railTop - 9) + 'px';

      const pb = this.pbtn;
      if (!pb) return;
      const anchor = $('.pl-time', NP.el) || $('.ap-time', NP.el) || $('.pl-transport', NP.el);
      const firstBtn = $('.pl-tools > button', NP.el);
      const lim = firstBtn ? firstBtn.getBoundingClientRect().left : innerWidth;
      let x = r.left;
      let y = r.top - 36;
      if (anchor) {
        const a = anchor.getBoundingClientRect();
        if (a.right + 96 < lim) {
          x = a.right + 14;
          y = a.top + a.height / 2 - 13;
        }
      }
      pb.style.display = 'inline-block';
      pb.style.left = Math.round(x) + 'px';
      pb.style.top = Math.round(y) + 'px';
    },

    hideChrome() {
      this.geo = null;
      if (this.bar) this.bar.style.display = 'none';
      if (this.pbtn) this.pbtn.style.display = 'none';
      this.hideQuick();
    },

    hideQuick() {
      this.quickT = null;
      if (this.qbtn) this.qbtn.classList.remove('on');
    },

    // 光标贴近进度条：冒出「+ 时间」，并把控制条叫醒
    hover(x, y) {
      const q = this.qbtn;
      if (!q) return;
      // 控制条刚从隐藏里出来、还没轮到下一次轮询时，先就地量一次位置
      if (!this.geo) this.position();
      const g = this.geo;
      if (!g) { this.hideQuick(); return; }

      const on = q.classList.contains('on');
      if (on) {
        const qr = q.getBoundingClientRect();
        if (x >= qr.left && x <= qr.right && y >= qr.top && y <= qr.bottom) {
          NP.wake(x, y);
          return;
        }
      }
      if (!this.shown || x < g.left - 8 || x > g.right + 8 || y < g.top - 26 || y > g.top + 16) {
        this.hideQuick();
        return;
      }

      const t = this.timeAt(x);
      if (t == null) return;
      NP.wake(x, y);
      this.quickT = t;
      q.textContent = '+ ' + fmtTime(t);
      q.style.left = Math.round(clamp(x, g.left + 44, g.right - 44)) + 'px';
      q.style.top = Math.round(g.top - 36) + 'px';
      q.classList.add('on');
    },

    timeAt(clientX) {
      const g = this.geo;
      const d = NP.duration();
      if (!g || !d) return null;
      const p = clamp((clientX - g.left) / (g.right - g.left || 1), 0, 1);
      return p * d;
    },

    async seek(t) {
      const d = NP.duration();
      if (d) t = clamp(t, 0, Math.max(0, d - 1));
      this.renderHead();
      return NP.seek(t);
    },

    marks() { return (this.item && this.item.bookmarks) ? this.item.bookmarks : []; },

    render() {
      if (!this.bar) return;
      $$('.c2p-bm-mark', this.bar).forEach((m) => m.remove());
      const dur = NP.duration();
      this.marks().forEach((b) => {
        const el = document.createElement('div');
        el.className = 'c2p-bm-mark';
        el.style.left = (dur ? clamp(b.t / dur, 0, 1) * 100 : 0) + '%';
        el.title = fmtTime(b.t) + '  ' + (b.label && b.label !== fmtTime(b.t) ? b.label : '') +
          (b.note ? ' · ' + b.note : '');
        el.addEventListener('pointermove', (e) => NP.wake(e.clientX, e.clientY));
        el.addEventListener('click', (e) => {
          e.stopPropagation();
          this.seek(b.t);
        });
        el.addEventListener('dblclick', (e) => {
          e.stopPropagation();
          this.edit(b, el);
        });
        el.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          e.stopPropagation();
          this.edit(b, el);
        });
        this.bindDrag(el, b);
        this.bar.appendChild(el);
      });
      this.renderHead();
    },

    renderHead() {
      if (!this.head) return;
      const d = NP.duration();
      this.head.style.left = d ? clamp(NP.now() / d, 0, 1) * 100 + '%' : '0%';
    },

    // 拖动刻度微调时间
    bindDrag(el, b) {
      el.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        const move = (ev) => {
          const t = this.timeAt(ev.clientX);
          if (t == null) return;
          b.t = Math.floor(t);
          const d = NP.duration() || 1;
          el.style.left = clamp(b.t / d, 0, 1) * 100 + '%';
          el.title = fmtTime(b.t);
          NP.wake(ev.clientX, ev.clientY);
        };
        const up = async () => {
          document.removeEventListener('mousemove', move);
          document.removeEventListener('mouseup', up);
          if (this.list) await Store.putList(this.list);
          this.render();
          UI.renderMarks();
          UI.renderLists();
        };
        document.addEventListener('mousemove', move);
        document.addEventListener('mouseup', up);
      });
    },

    // 当前视频不在列表里时，按路径（或目录 + 标题）自动登记一条
    autoRegister() {
      const list = Store.active;
      if (!list) return false;

      let full = NP.path();
      if (!full) {
        const name = NP.title();
        const dir = CD2.getPath();
        if (!name || !dir) return false;
        full = dir.replace(/\/+$/, '') + '/' + name;
      }

      const mount = CD2.mountOf(full);
      const rel = CD2.relOf(full, mount);
      const exist = list.items.find((it) => joinMount(it.mount, it.rel) === full);
      if (exist) {
        this.item = exist;
        this.list = list;
        return true;
      }

      const base = rel.split('/').pop();
      const it = {
        id: uid(),
        mount,
        rel,
        title: base.replace(/\.[a-z0-9]{2,5}$/i, ''),
        size: 0,
        duration: Math.round(NP.duration() || 0),
        progress: 0,
        bookmarks: []
      };
      list.items.push(it);
      Store.putList(list);
      this.item = it;
      this.list = list;
      UI.renderLists();
      return true;
    },

    add() {
      if (!this.el) return;
      this.addAt(Math.floor(NP.now()));
    },

    // 在指定时间点加书签；当前视频不在列表里时先自动登记
    addAt(t) {
      let auto = false;
      if (!this.item) {
        if (!this.autoRegister()) {
          Toast.show('认不出当前视频，请先在文件列表里用 ＋ 加入');
          return;
        }
        auto = true;
      }

      t = Math.max(0, Math.floor(t || 0));
      const b = { id: uid(), t, label: fmtTime(t), note: '', color: '' };
      this.item.bookmarks = this.item.bookmarks || [];
      this.item.bookmarks.push(b);
      if (this.list) Store.putList(this.list);
      this.render();
      UI.renderMarks();
      Toast.show('已加书签 ' + fmtTime(t) + (auto ? '（已自动加入列表）' : '') + '　·　右键可改标题');
    },

    // 就地编辑书签（委托给通用面板）
    edit(b, anchorEl) {
      BmEditor.show({
        b,
        item: this.item,
        list: this.list,
        anchorEl,
        onDone: () => { this.render(); UI.renderMarks(); UI.renderLists(); }
      });
    },

    jump(dir) {
      const marks = this.marks().slice().sort((a, b) => a.t - b.t);
      if (!marks.length) { Toast.show('这一集还没有书签'); return; }
      const cur = NP.now();
      const target = dir > 0
        ? marks.find((b) => b.t > cur + 1)
        : marks.slice().reverse().find((b) => b.t < cur - 1);
      if (target) this.seek(target.t);
      else Toast.show(dir > 0 ? '后面没有书签了' : '前面没有书签了');
    }
  };

  /* ==================================================================
   * 5a2. CD2 播放器窗口化（NEW_UI 专属，实验功能，设置里可开关）
   * 用 CSS 把全屏的 .mc-player 压成右下角浮窗（位置/尺寸记忆），不碰 CD2 的
   * 解码与内部状态；注入拖动把手和缩放角。CD2 更新改 DOM 结构时最多失效，
   * 关掉开关即可恢复，不影响其他功能。由 Player.watch 循环保持（300ms）
   * ================================================================== */
  const Cd2Win = {
    rz: null,
    tg: null,
    dragBound: null,

    // watch 循环调用：按开关对小窗化做增删；切换按钮始终存在（全屏态也要能一键窗口化）
    watch() {
      const mc = $('.mc-player');
      if (!mc) {
        if (this.rz) { this.rz = this.tg = null; this.dragBound = null; }
        return;
      }
      this.ensureToggle(mc);
      if (Store.settings.cd2WinMode) {
        // wasm open 进行中改容器尺寸会杀流（时长 0 且进度卡死，且本会话救不回来）——
        // 时长就绪（aria-valuemax > 0）后才应用；未就绪先保持全屏，就绪后下轮自动窗口化
        const seek = mc.querySelector('.pl-seek');
        const dur = seek ? parseFloat(seek.getAttribute('aria-valuemax') || '0') : 0;
        if (dur > 0) this.apply(mc);
        else if (mc.classList.contains('c2p-win')) this.restore(mc);
      } else this.restore(mc);
    },

    apply(mc) {
      if (!mc.classList.contains('c2p-win')) {
        mc.classList.add('c2p-win');
        // 没有记忆位置时放右下角（首次启用）
        if (!Store.settings.cd2WinRect) {
          const w = 560, h = 316;
          Store.settings.cd2WinRect = {
            x: Math.max(8, innerWidth - w - 24),
            y: Math.max(8, innerHeight - h - 24),
            w, h
          };
          Store.saveSettings();
        }
        this.paintRect(mc);
      }
      this.ensureHandles(mc);
    },

    restore(mc) {
      mc.classList.remove('c2p-win');
      mc.classList.remove('c2p-win-drag');
      mc.style.removeProperty('--c2p-win-x');
      mc.style.removeProperty('--c2p-win-y');
      mc.style.removeProperty('--c2p-win-w');
      mc.style.removeProperty('--c2p-win-h');
      if (this.rz) { this.rz.remove(); this.rz = null; }
      this.paintToggle();
    },

    // 切换按钮：左上角关闭按钮的正下方（右边是视频名称区 .pl-titles，会盖住按钮）。
    // 纯图标（⧉/⛶），文字进 title。点击处理挂在 document 的 capture 阶段——
    // CD2 在祖先级拦截/吃掉 click 的行为对它无效（按钮自身的 listener 会被
    // 祖先 capture 先拦，document 是最外层，一定先收到）
    ensureToggle(mc) {
      if (!this.tg || !mc.contains(this.tg)) {
        if (this.tg) this.tg.remove();
        const tg = document.createElement('button');
        tg.type = 'button';
        tg.className = 'c2p-win-tg';
        tg.addEventListener('pointerdown', (e) => e.stopPropagation());
        mc.appendChild(tg);
        this.tg = tg;
      }
      if (!this.tgDocBound) {
        this.tgDocBound = true;
        document.addEventListener('click', (e) => {
          const tg = e.target && e.target.closest && e.target.closest('.c2p-win-tg');
          if (!tg || !this.tg || tg !== this.tg) return;
          e.preventDefault();
          e.stopPropagation();
          Store.settings.cd2WinMode = !Store.settings.cd2WinMode;
          Store.saveSettings();
          this.watch();
          Toast.show(Store.settings.cd2WinMode ? '已切换为窗口播放（位置和开关都会记住）' : '已恢复全屏播放', 1500);
        }, true);
      }
      this.paintToggle();
    },

    paintToggle() {
      if (!this.tg) return;
      const win = !!Store.settings.cd2WinMode;
      this.tg.textContent = win ? '⛶' : '⧉';
      this.tg.title = win ? '恢复全屏播放' : '窗口化播放（右下浮窗，按住画面拖动移动，位置和状态会记住）';
    },

    paintRect(mc) {
      const r = Store.settings.cd2WinRect;
      if (!r) return;
      mc.style.setProperty('--c2p-win-x', r.x + 'px');
      mc.style.setProperty('--c2p-win-y', r.y + 'px');
      mc.style.setProperty('--c2p-win-w', r.w + 'px');
      mc.style.setProperty('--c2p-win-h', r.h + 'px');
    },

    saveRect(mc) {
      const x = parseFloat(mc.style.getPropertyValue('--c2p-win-x')) || 0;
      const y = parseFloat(mc.style.getPropertyValue('--c2p-win-y')) || 0;
      const w = parseFloat(mc.style.getPropertyValue('--c2p-win-w')) || 560;
      const h = parseFloat(mc.style.getPropertyValue('--c2p-win-h')) || 316;
      Store.settings.cd2WinRect = { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
      Store.saveSettings();
    },

    // 小窗状态：右下角缩放把手 + 画面区直接拖动移动（不用专门的移动把手）。
    // 排除列表只排交互元素——注意 .pl-root 包裹整个播放器（含画面 .pl-tap），
    // 不能拿它当排除条件，否则画面永远拖不动。down/move/up 都用 capture 阶段绑
    // 在 .mc-player 上，CD2 内部 stopPropagation 也拦不住。
    // 拖动与 CD2 画面点击的区分：按下后移动超过 6px 才算拖动（不拦事件）；一旦
    // 进入拖动，松手时拦一次 click，防止 CD2 把「拖完松手」误判成点击画面
    ensureHandles(mc) {
      if (!this.dragBound) {
        this.dragBound = true;
        let sx = 0, sy = 0, ox = 0, oy = 0, dragging = false, pid = null;
        mc.addEventListener('pointerdown', (e) => {
          if (e.button !== 0) return;
          if (e.target.closest('button, .pl-seek, [role="slider"], .pl-top, .c2p-win-tg, .c2p-win-rz')) return;
          sx = e.clientX; sy = e.clientY;
          ox = parseFloat(mc.style.getPropertyValue('--c2p-win-x')) || 0;
          oy = parseFloat(mc.style.getPropertyValue('--c2p-win-y')) || 0;
          dragging = false;
          pid = e.pointerId;

          const move = (ev) => {
            if (ev.pointerId !== pid) return;
            const dx = ev.clientX - sx, dy = ev.clientY - sy;
            if (!dragging && Math.abs(dx) + Math.abs(dy) < 6) return; // 阈值内不算拖
            if (!dragging) {
              dragging = true;
              try { mc.setPointerCapture(ev.pointerId); } catch (err) { /* 合成事件忽略 */ }
              mc.classList.add('c2p-win-drag');
            }
            const nx = clamp(ox + dx, 4, Math.max(4, innerWidth - 120));
            const ny = clamp(oy + dy, 4, Math.max(4, innerHeight - 80));
            mc.style.setProperty('--c2p-win-x', nx + 'px');
            mc.style.setProperty('--c2p-win-y', ny + 'px');
          };
          const up = (ev) => {
            mc.removeEventListener('pointermove', move, true);
            mc.removeEventListener('pointerup', up, true);
            mc.removeEventListener('pointercancel', up, true);
            if (dragging) {
              mc.classList.remove('c2p-win-drag');
              this.saveRect(mc);
              // 拖完拦一次 click：CD2 收到会翻转控制条显隐/暂停
              const eat = (ce) => { ce.stopPropagation(); ce.preventDefault(); };
              mc.addEventListener('click', eat, { capture: true, once: true });
              setTimeout(() => mc.removeEventListener('click', eat, true), 300);
            }
            dragging = false;
          };
          mc.addEventListener('pointermove', move, true);
          mc.addEventListener('pointerup', up, true);
          mc.addEventListener('pointercancel', up, true);
        }, true);
      }

      if (!this.rz || !mc.contains(this.rz)) {
        if (this.rz) this.rz.remove();
        const rz = document.createElement('div');
        rz.className = 'c2p-win-rz';
        rz.title = '拖动调整大小';
        mc.appendChild(rz);
        this.rz = rz;

        let sx = 0, sy = 0, ow = 0, oh = 0;
        rz.addEventListener('pointerdown', (e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          e.stopPropagation();
          try { rz.setPointerCapture(e.pointerId); } catch (err) { /* 合成事件没有活动 pointer，忽略 */ }
          sx = e.clientX; sy = e.clientY;
          const cs = mc.style;
          ow = parseFloat(cs.getPropertyValue('--c2p-win-w')) || 560;
          oh = parseFloat(cs.getPropertyValue('--c2p-win-h')) || 316;
          const move = (ev) => {
            const nw = clamp(ow + ev.clientX - sx, 320, innerWidth - 40);
            const nh = clamp(oh + ev.clientY - sy, 200, innerHeight - 40);
            mc.style.setProperty('--c2p-win-w', nw + 'px');
            mc.style.setProperty('--c2p-win-h', nh + 'px');
          };
          const up = () => {
            rz.removeEventListener('pointermove', move);
            rz.removeEventListener('pointerup', up);
            rz.removeEventListener('pointercancel', up);
            this.saveRect(mc);
          };
          rz.addEventListener('pointermove', move);
          rz.addEventListener('pointerup', up);
          rz.addEventListener('pointercancel', up);
        });
      }
    }
  };

  /* ==================================================================
   * 5b. 旧版界面的书签带（NEW_UI = false 时用）
   * 寄生在 CD2 旧版播放器（[role=dialog][aria-label=媒体查看器]）上：
   * video 模式钩原生 <video> 的currentTime，canvas（slider shim）模式代理 aria 值。
   * 书签带是一条独立细线，按 barOffset 定位在原生控制条上方；类名前缀 c2p-obm-，
   * 与新版界面的刻度（Player）互不相干，由 boot 按探针结果二选一
   * ================================================================== */
  const PlayerOld = {
    video: null,
    overlay: null,
    mode: 'video',
    bar: null,
    track: null,
    head: null,
    item: null,
    list: null,
    tick: null,
    lastKey: '',
    lastSrc: '',

    attach(video, overlay, mode) {
      if (this.video === video) return;
      this.detach();
      this.video = video;
      this.overlay = overlay;
      this.mode = mode || 'video';
      this.build();
      this.syncVideo();
      this.bind();

      if (this.mode === 'video') {
        video.addEventListener('loadedmetadata', () => {
          this.syncVideo();
          setTimeout(() => this.maybeResume(), 350);
        });
        video.addEventListener('durationchange', () => this.syncVideo());
        video.addEventListener('timeupdate', () => { this.renderHead(); this.trackProgress(); });
      }

      // canvas 模式没有 timeupdate 事件，靠这个轮询驱动表头和进度记录
      this.tick = setInterval(() => {
        this.position();
        if (this.mode === 'slider') {
          this.renderHead();
          this.trackProgress();
        }
      }, 250);

      if (this.mode === 'slider') setTimeout(() => this.maybeResume(), 900);
    },

    // 视频源变化时重新绑定书签（切上一集/下一集）
    syncVideo() {
      if (!this.video) return;
      this.lastSrc = this.video.currentSrc || this.video.src || '';
      this.resolve();
      this.render();
    },

    // 记录观看进度，存在 IndexedDB（浏览器本地）
    trackProgress() {
      if (!this.item || !this.video || !this.list) return;
      const now = Date.now();
      if (now - (this.progTick || 0) < 5000) return;
      this.progTick = now;

      const d = this.video.duration || 0;
      if (!d) return;
      const cur = this.video.currentTime || 0;
      // 看到最后 60 秒内就算看完，清掉进度
      this.item.progress = cur > d - 60 ? 0 : Math.floor(cur);
      this.item.duration = Math.round(d);
      Store.putList(this.list);
    },

    maybeResume() {
      if (!this.item || !this.video) return;
      const p = this.item.progress || 0;
      if (p > 60 && (this.video.currentTime || 0) < 10) {
        ResumeTip.show(p, () => { this.video.currentTime = p; });
      }
    },

    detach() {
      // 关掉播放器时把进度落一次盘
      if (this.item && this.list && this.video) {
        const d = this.video.duration || 0;
        if (d) {
          const cur = this.video.currentTime || 0;
          this.item.progress = cur > d - 60 ? 0 : Math.floor(cur);
          Store.putList(this.list);
        }
      }
      clearInterval(this.tick);
      this.tick = null;
      if (this.bar) this.bar.remove();
      if (this.pbtn) this.pbtn.remove();
      if (this.hot) this.hot.remove();
      if (this.qbtn) this.qbtn.remove();
      if (this.onMove) document.removeEventListener('mousemove', this.onMove);
      this.bar = this.track = this.head = this.pbtn = null;
      this.hot = this.qbtn = null;
      this.onMove = null;
      this.mode = 'video';
      this.video = this.overlay = this.item = this.list = null;
      this.lastSrc = '';
      this.unbind();
    },

    build() {
      const bar = document.createElement('div');
      bar.className = 'c2p-obm-bar';
      bar.innerHTML = '<div class="c2p-obm-track"><div class="c2p-obm-head"></div></div>';
      document.body.appendChild(bar);
      this.bar = bar;
      this.track = $('.c2p-obm-track', bar);
      this.head = $('.c2p-obm-head', bar);

      bar.addEventListener('click', (e) => {
        if (e.target.classList.contains('c2p-obm-mark')) return;
        const t = this.timeAt(e.clientX);
        if (t != null && this.video) this.video.currentTime = t;
      });

      // 打点按钮：放左端（右侧会被 CD2 自己的工具栏占住）
      const pbtn = document.createElement('button');
      pbtn.className = 'c2p-opbtn';
      pbtn.type = 'button';
      pbtn.textContent = '+ 书签';
      pbtn.title = '在当前时间打一个书签（快捷键 B）';
      pbtn.addEventListener('mousedown', (e) => e.stopPropagation());
      pbtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.add();
      });
      document.body.appendChild(pbtn);
      this.pbtn = pbtn;

      // 靠近进度条时跟随鼠标出现的快捷打点按钮
      const hot = document.createElement('div');
      hot.className = 'c2p-obm-hot';
      document.body.appendChild(hot);
      this.hot = hot;

      const qbtn = document.createElement('button');
      qbtn.className = 'c2p-obm-quick';
      qbtn.type = 'button';
      document.body.appendChild(qbtn);
      this.qbtn = qbtn;

      this.onMove = (e) => {
        if (!this.hot || !this.qbtn || !this.bar || !this.video) return;
        const h = this.hot.getBoundingClientRect();
        const q = this.qbtn.getBoundingClientRect();
        const inHot = e.clientX >= h.left && e.clientX <= h.right && e.clientY >= h.top && e.clientY <= h.bottom;
        const inBtn = e.clientX >= q.left && e.clientX <= q.right && e.clientY >= q.top && e.clientY <= q.bottom;

        if (inHot || inBtn) {
          const t = this.timeAt(e.clientX);
          if (t == null) return;
          this.quickT = t;
          this.qbtn.textContent = '+ ' + fmtTime(t);
          this.qbtn.style.left = Math.round(e.clientX) + 'px';
          this.qbtn.style.top = Math.round(h.top - 18) + 'px';
          this.qbtn.classList.add('on');
        } else if (this.qbtn.classList.contains('on')) {
          this.qbtn.classList.remove('on');
          this.quickT = null;
        }
      };
      document.addEventListener('mousemove', this.onMove);

      this.qbtn.addEventListener('mousedown', (e) => e.stopPropagation());
      this.qbtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (this.quickT != null) this.addAt(this.quickT);
        this.qbtn.classList.remove('on');
        this.quickT = null;
      });

      this.position();
    },

    position() {
      if (!this.bar || !this.video) return;

      const r = this.video.getBoundingClientRect();
      const isSlider = this.mode === 'slider';

      // slider 模式的 rect 是细长条，不能用 video 的尺寸标准去卡
      if (!r.width || (isSlider ? r.height < 8 : (r.width < 120 || r.height < 80))) {
        this.hideChrome();
        return;
      }

      if (!isSlider) {
        if (!isVisible(this.video)) { this.detach(); return; }
        // 切集兜底：src 变了就重新绑定（不然书签带还是上一集的）
        const curSrc = this.video.currentSrc || this.video.src || '';
        if (curSrc && curSrc !== this.lastSrc) this.syncVideo();
      }

      const off = Store.settings.barOffset;
      // 原生 video：浮在控制条上方；canvas 模式：直接压在 CD2 自己的进度条上
      const barTop = isSlider ? r.top + (r.height - 16) / 2 : r.bottom - off;

      this.bar.style.display = 'block';
      this.bar.style.left = Math.round(r.left) + 'px';
      this.bar.style.width = Math.round(r.width) + 'px';
      this.bar.style.top = Math.round(barTop) + 'px';
      // 压在 CD2 进度条上时不能拦事件，否则拖不动它的滑块
      this.bar.style.pointerEvents = isSlider ? 'none' : '';

      if (this.pbtn) {
        this.pbtn.style.display = 'inline-block';
        this.pbtn.style.left = Math.round(r.left + 12) + 'px';
        this.pbtn.style.top = Math.round(barTop - 30) + 'px';
      }

      if (this.hot) {
        this.hot.style.display = 'block';
        this.hot.style.left = Math.round(r.left) + 'px';
        this.hot.style.width = Math.round(r.width) + 'px';
        this.hot.style.top = Math.round(barTop - 46) + 'px';
      }
    },

    hideChrome() {
      if (this.bar) this.bar.style.display = 'none';
      if (this.pbtn) this.pbtn.style.display = 'none';
      if (this.hot) this.hot.style.display = 'none';
      if (this.qbtn) this.qbtn.classList.remove('on');
    },

    timeAt(clientX) {
      if (!this.track || !this.video || !this.video.duration) return null;
      const r = this.track.getBoundingClientRect();
      const p = clamp((clientX - r.left) / (r.width || 1), 0, 1);
      return p * this.video.duration;
    },

    // 找到当前播放的视频对应的列表条目。切集后必须重新跑一次
    resolve() {
      const src = this.video ? (this.video.currentSrc || this.video.src || '') : '';
      let hit = null;

      // 1) 从 src 路径匹配（最准，前提是 src 不是 blob:）
      if (src && !src.startsWith('blob:')) {
        let clean = src.split('?')[0];
        try { clean = decodeURIComponent(clean); } catch (e) { /* 保持原样 */ }
        for (const pair of Store.allItems()) {
          const base = String(pair.item.rel || '').split('/').pop();
          if (!base) continue;
          if (clean.endsWith(base) || clean.includes(pair.item.rel)) { hit = pair; break; }
        }
      }

      // 2) 退而求其次：在整个播放器文本里搜文件名（CD2 用 blob: 时只能这样）
      if (!hit) {
        const parts = [];
        if (this.overlay) parts.push(this.overlay.textContent || '');
        const tEl = $('.viewer-title');
        if (tEl) parts.push(tEl.textContent || '');
        const hay = parts.join(' ').replace(/\s+/g, ' ');

        if (hay) {
          for (const pair of Store.allItems()) {
            const base = String(pair.item.rel || '').split('/').pop();
            if (base && hay.includes(base)) { hit = pair; break; }
            if (pair.item.title && hay.includes(pair.item.title)) { hit = pair; break; }
          }
        }
      }

      this.item = hit ? hit.item : null;
      this.list = hit ? hit.list : null;
    },

    marks() { return (this.item && this.item.bookmarks) ? this.item.bookmarks : []; },

    render() {
      if (!this.track) return;
      $$('.c2p-obm-mark', this.track).forEach((m) => m.remove());
      const dur = this.video && this.video.duration ? this.video.duration : 0;

      this.marks().forEach((b) => {
        const el = document.createElement('div');
        el.className = 'c2p-obm-mark' + (b.color ? ' c2p-obm-' + b.color : '');
        el.style.left = (dur ? clamp(b.t / dur, 0, 1) * 100 : 0) + '%';
        el.dataset.id = b.id;
        el.title = fmtTime(b.t) + (b.label && b.label !== fmtTime(b.t) ? '  ' + b.label : '') + (b.note ? ' · ' + b.note : '');
        el.addEventListener('click', (e) => {
          e.stopPropagation();
          if (this.video) this.video.currentTime = b.t;
        });
        el.addEventListener('dblclick', (e) => {
          e.stopPropagation();
          this.edit(b, el);
        });
        el.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          e.stopPropagation();
          this.edit(b, el);
        });
        this.bindDrag(el, b);
        this.track.appendChild(el);
      });

      this.renderHead();
    },

    renderHead() {
      if (!this.head || !this.video) return;
      const d = this.video.duration || 0;
      this.head.style.left = d ? clamp(this.video.currentTime / d, 0, 1) * 100 + '%' : '0%';
    },

    // 拖动标记微调时间
    bindDrag(el, b) {
      el.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        const move = (ev) => {
          const t = this.timeAt(ev.clientX);
          if (t == null) return;
          b.t = Math.floor(t);
          const d = this.video.duration || 1;
          el.style.left = clamp(b.t / d, 0, 1) * 100 + '%';
          el.title = fmtTime(b.t);
        };
        const up = async () => {
          document.removeEventListener('mousemove', move);
          document.removeEventListener('mouseup', up);
          if (this.list) await Store.putList(this.list);
          el.title = fmtTime(b.t) + (b.label && b.label !== fmtTime(b.t) ? '  ' + b.label : '') + (b.note ? ' · ' + b.note : '');
          UI.renderMarks();
        };
        document.addEventListener('mousemove', move);
        document.addEventListener('mouseup', up);
      });
    },

    // 从 video.src 或播放器标题里取文件名（兼容带空格的中文名）
    videoName() {
      const src = this.video ? (this.video.currentSrc || this.video.src || '') : '';
      if (src && !src.startsWith('blob:')) {
        try {
          const u = decodeURIComponent(src.split('?')[0]);
          const m = u.match(/\/([^/]+\.(?:mp4|mkv|m4v|mov|webm|ts|avi|flv|wmv))$/i);
          if (m) return m[1];
        } catch (e) { /* 忽略 */ }
      }

      // 播放器标题通常直接就是文件名
      const tEl = $('.viewer-title', this.overlay || document) || $('.viewer-title');
      if (tEl) {
        const t = (tEl.textContent || '').replace(/\s+/g, ' ').trim();
        if (/\.(mp4|mkv|m4v|mov|webm|ts|avi|flv|wmv)$/i.test(t)) return t;
      }

      if (this.overlay) {
        const txt = (this.overlay.textContent || '').replace(/\s+/g, ' ').trim();
        const m = txt.match(/([^/\\]*?\.(?:mp4|mkv|m4v|mov|webm|ts|avi|flv|wmv))\b/i);
        if (m) return m[1].replace(/^[\s\d/]+/, '').trim();
      }
      return '';
    },

    // 当前视频不在列表里时，按「URL 路径 + 文件名」自动登记一条
    autoRegister() {
      const list = Store.active;
      if (!list) return false;
      const name = this.videoName();
      const dir = CD2.getPath();
      if (!name || !dir) return false;

      const mount = CD2.mountOf(dir);
      const rel = CD2.relOf(dir, mount) + '/' + name;

      const exist = list.items.find((it) => it.mount === mount && it.rel === rel);
      if (exist) {
        this.item = exist;
        this.list = list;
        return true;
      }

      const it = {
        id: uid(),
        mount,
        rel,
        title: name.replace(/\.[a-z0-9]{2,5}$/i, ''),
        size: 0,
        duration: Math.round(this.video.duration || 0),
        progress: 0,
        bookmarks: []
      };
      list.items.push(it);
      Store.putList(list);
      this.item = it;
      this.list = list;
      UI.renderLists();
      return true;
    },

    add() {
      if (!this.video) return;
      this.addAt(Math.floor(this.video.currentTime || 0));
    },

    // 直接在指定时间点加书签；当前视频不在列表里时先自动登记
    addAt(t) {
      let auto = false;
      if (!this.item) {
        if (!this.autoRegister()) {
          Toast.show('认不出当前视频，请先在文件列表里用 ＋ 加入');
          return;
        }
        auto = true;
      }

      t = Math.max(0, Math.floor(t || 0));
      const b = { id: uid(), t, label: fmtTime(t), note: '', color: '' };
      this.item.bookmarks = this.item.bookmarks || [];
      this.item.bookmarks.push(b);
      if (this.list) Store.putList(this.list);
      this.render();
      UI.renderMarks();
      Toast.show('已加书签 ' + fmtTime(t) + (auto ? '（已自动加入列表）' : '') + '　·　右键可改标题');
    },

    // 就地编辑书签（委托给通用面板）
    edit(b, anchorEl) {
      BmEditor.show({
        b,
        item: this.item,
        list: this.list,
        anchorEl,
        onDone: () => { this.render(); UI.renderMarks(); UI.renderLists(); }
      });
    },

    jump(dir) {
      const list = this.marks().slice().sort((a, b) => a.t - b.t);
      if (!list.length || !this.video) return;
      const cur = this.video.currentTime;
      const target = dir > 0
        ? list.find((b) => b.t > cur + 1)
        : [...list].reverse().find((b) => b.t < cur - 1);
      if (target) this.video.currentTime = target.t;
    },

    onKey: null,
    bind() {
      if (this.onKey) return;
      this.onKey = (e) => {
        const tag = (e.target.tagName || '').toLowerCase();
        if (tag === 'input' || tag === 'textarea' || e.target.isContentEditable) return;
        if (PlayerView.isOpen) return;
        if (!this.video || !isVisible(this.overlay)) return;

        if (e.key === 'b' || e.key === 'B') { e.preventDefault(); this.add(); }
        else if (e.key === 'n' || e.key === 'N') { e.preventDefault(); this.jump(1); }
        else if (e.key === 'p' || e.key === 'P') { e.preventDefault(); this.jump(-1); }
      };
      document.addEventListener('keydown', this.onKey);
    },
    unbind() {
      if (this.onKey) document.removeEventListener('keydown', this.onKey);
      this.onKey = null;
    }
  };
  /* ==================================================================
   * 6. 导出
   * ================================================================== */
  const Exporter = {
    // 用模板把条目变成可播放 URL
    url(item, tpl, cfg) {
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
    },

    m3u(list, tpl, cfg, withMarks, onlyValid) {
      const lines = ['#EXTM3U'];
      const items = onlyValid
        ? list.items.filter((it) => it.checkState !== 'bad')
        : list.items;

      items.forEach((it) => {
        const u = this.url(it, tpl, cfg);
        if (!u) return;
        lines.push('#EXTINF:-1,' + (it.title || it.rel));
        lines.push(u);

        if (withMarks && it.bookmarks && it.bookmarks.length) {
          [...it.bookmarks].sort((a, b) => a.t - b.t).forEach((b) => {
            lines.push('#EXTINF:-1,' + ((it.title || '') + ' · ' + b.label).replace(/^ · /, ''));
            lines.push('#EXTVLCOPT:start-time=' + b.t);
            lines.push(u);
          });
        }
      });
      return lines.join('\n') + '\n';
    },

    // 打包成可迁移的 JSON（不含进度、不含令牌）
    pack(lists, withSettings) {
      const out = {
        app: APP,
        kind: lists.length > 1 ? 'full' : 'list',
        version: VERSION,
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
        const s = Object.assign({}, Store.settings);
        delete s.apiToken;
        delete s.activeListId;
        out.settings = s;
      }
      return JSON.stringify(out, null, 2);
    },

    // 兼容三种格式：全量包 / 单列表包 / 老版本 {list:{}}
    parse(text) {
      const data = JSON.parse(text);
      let lists = [];

      if (Array.isArray(data.lists)) lists = data.lists;
      else if (data.list) lists = [data.list];
      else if (Array.isArray(data.items)) lists = [{ name: '导入的列表', items: data.items }];

      lists = lists.filter((l) => l && Array.isArray(l.items));
      if (!lists.length) throw new Error('文件里没有可导入的列表');

      return { lists, settings: data.settings || null };
    },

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

  // CD2 接受原始中文路径，只转义空格和会截断 URL 的字符
  function encodePath(p) {
    return String(p)
      .split('/')
      .map((s) => s.replace(/\s/g, '%20').replace(/#/g, '%23').replace(/\?/g, '%3F'))
      .join('/');
  }

  /* ==================================================================
   * 6.5 gRPC-Web 轻客户端：只用来把「路径」换成「浏览器可播的直链」
   * ================================================================== */
  const GRPC = {
    base: '/clouddrive.CloudDriveFileSrv/',
    cloudCache: {},

    // 令牌：网页登录态（CD2 网页自己调 gRPC 用的就是它，存在 localStorage，登录后自动可读，
    // 新旧版界面都有）。多 key 探测：cd_token:<origin> / cd_token / cd_token 前缀扫描
    token() {
      return this.autoToken();
    },

    autoToken() {
      try {
        const direct = localStorage.getItem('cd_token:' + location.origin) || localStorage.getItem('cd_token');
        if (direct) return direct;
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && k.indexOf('cd_token') === 0) {
            const v = localStorage.getItem(k) || '';
            if (v.length >= 16) return v;
          }
        }
      } catch (e) { /* localStorage 不可用 */ }
      return '';
    },

    has() { return !!this.token(); },

    vi(n) {
      const o = [];
      while (true) {
        const b = n & 0x7f;
        n >>>= 7;
        if (n) o.push(b | 0x80); else { o.push(b); break; }
      }
      return new Uint8Array(o);
    },

    cat(...arrs) {
      const total = arrs.reduce((s, a) => s + a.length, 0);
      const out = new Uint8Array(total);
      let p = 0;
      for (const a of arrs) { out.set(a, p); p += a.length; }
      return out;
    },

    str(field, s) {
      const b = new TextEncoder().encode(s);
      return this.cat(this.vi((field << 3) | 2), this.vi(b.length), b);
    },

    frame(msg) {
      const out = new Uint8Array(5 + msg.length);
      out[0] = 0;
      out[1] = (msg.length >>> 24) & 0xff;
      out[2] = (msg.length >>> 16) & 0xff;
      out[3] = (msg.length >>> 8) & 0xff;
      out[4] = msg.length & 0xff;
      out.set(msg, 5);
      return out;
    },

    body(buf) {
      if (buf.length < 5) return new Uint8Array(0);
      const len = (buf[1] << 24) | (buf[2] << 16) | (buf[3] << 8) | buf[4];
      return buf.slice(5, 5 + Math.min(len < 0 ? 0 : len, buf.length - 5));
    },

    readVarint(b, i) {
      let r = 0, s = 0;
      while (i < b.length) {
        const x = b[i++];
        r |= (x & 0x7f) << s;
        if (!(x & 0x80)) return [r >>> 0, i];
        s += 7;
        if (s > 35) return [r >>> 0, i];
      }
      return [r >>> 0, i];
    },

    fields(b) {
      const out = [];
      let i = 0;
      while (i < b.length) {
        const r1 = this.readVarint(b, i);
        const fn = r1[0] >>> 3;
        const wt = r1[0] & 7;
        i = r1[1];

        if (wt === 0) {
          const r2 = this.readVarint(b, i);
          out.push([fn, 'i', r2[0]]);
          i = r2[1];
        } else if (wt === 2) {
          const r3 = this.readVarint(b, i);
          out.push([fn, 'b', b.slice(r3[1], r3[1] + r3[0])]);
          i = r3[1] + r3[0];
        } else if (wt === 5) {
          i += 4;
        } else if (wt === 1) {
          i += 8;
        } else {
          break;
        }
      }
      return out;
    },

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

    // 绝对逻辑路径 -> 相对 token 根目录的路径
    toRoot(full) {
      const root = (Store.settings.tokenRoot || '').replace(/\/+$/, '');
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
      const m = tpl.match(/^\/static\/[^/]+\/[^/]+\/([Ff]alse)(\/.+?)(\?.*)?$/);
      if (m) {
        const scheme = location.protocol.replace(':', '') === 'https' ? 'https' : 'http';
        return scheme + '://' + location.host + '/static/' + scheme + '/' +
          location.host + '/' + m[1] + m[2] + (m[3] || '');
      }

      // 未知格式原样返回（说不定后端直接认）
      return tpl;
    },

    // 模板 -> 可播直链。SCHEME 跟页面协议走（http 页面下 http，https 页面下 https）
    buildDirect(tpl) {
      return tpl
        .replace('{SCHEME}', location.protocol.replace(':', ''))
        .replace('{HOST}', location.host);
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

  /* ==================================================================
   * 7. UI
   * ================================================================== */
  const UI = {
    root: null,
    drawer: null,
    open: false,
    tab: 'lists',
    lastCheck: null,

    mount() {
      const root = document.createElement('div');
      root.className = 'c2p-root';
      root.innerHTML = TEMPLATE;
      document.body.appendChild(root);
      this.root = root;
      this.drawer = $('.c2p-drawer', root);

      this.applyTheme();
      new MutationObserver(() => this.applyTheme())
        .observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class'] });

      this.bind();
      this.renderAll();
      this.restoreState();
    },

    // 悬浮球位置：没拖过就走 CSS 默认（右下角），拖过则用绝对坐标
    applyFabPos() {
      const fab = $('.c2p-fab', this.root);
      if (!fab) return;
      const p = Store.settings.fabPos;
      if (!p || typeof p.x !== 'number') return;

      const rect = fab.getBoundingClientRect();
      const w = rect.width || 88;
      const h = rect.height || 34;

      fab.style.left = Math.round(clamp(p.x, 4, Math.max(4, innerWidth - w - 4))) + 'px';
      fab.style.top = Math.round(clamp(p.y, 4, Math.max(4, innerHeight - h - 4))) + 'px';
      fab.style.right = 'auto';
      fab.style.bottom = 'auto';
    },

    // 还原上一次的抽屉状态：位置尺寸、页签、展开与否、滚动位置
    restoreState() {
      const s = Store.settings;

      this.applyRect();
      this.applyFabPos();

      // 书签页签已并入列表条目，旧记录里的 marks 指回列表页
      if (s.tab && s.tab !== this.tab && s.tab !== 'marks') {
        this.tab = s.tab;
        $$('.c2p-tabs button', this.root).forEach((b) => b.classList.toggle('on', b.dataset.tab === this.tab));
        $$('.c2p-pane', this.root).forEach((p) => p.classList.toggle('on', p.dataset.pane === this.tab));
      }

      if (s.pinned) this.root.classList.add('c2p-pinned');
      if (s.drawerOpen || s.pinned) this.setOpen(true);

      const body = $('.c2p-body', this.root);
      if (body && s.scrollTop > 0) {
        requestAnimationFrame(() => { body.scrollTop = s.scrollTop; });
      }
    },

    // 抽屉是独立浮窗：默认贴右、最高占屏幕 2/3，内容超出时内部滚动
    applyRect() {
      const saved = Store.settings.drawerRect;
      const vw = innerWidth;
      const vh = innerHeight;
      const maxH = Math.max(240, Math.round(vh * 0.66));

      let w = vw < 720 ? Math.min(vw - 16, 420) : 360;
      let h = Math.min(vh, maxH);
      let x = vw - w;
      let y = 0;

      if (saved && saved.w && saved.h) {
        w = clamp(saved.w, 260, vw - 20);
        h = clamp(saved.h, 200, maxH);
        x = clamp(saved.x, 0, Math.max(0, vw - 80));
        y = clamp(saved.y, 0, Math.max(0, vh - 50));
      }

      this.drawer.style.width = w + 'px';
      this.drawer.style.height = h + 'px';
      this.drawer.style.left = x + 'px';
      this.drawer.style.top = y + 'px';
    },

    saveRect() {
      const r = this.drawer.getBoundingClientRect();
      Store.settings.drawerRect = {
        x: Math.round(r.left),
        y: Math.round(r.top),
        w: Math.round(r.width),
        h: Math.round(r.height)
      };
      Store.saveSettings();
    },

    // 主题应用：settings.uiTheme 三选（auto=跟随 CD2 页面 / light / dark），
    // settings.uiOpacity（0.2~1）控制抽屉背景透明度（只调背景色 alpha，文字保持清晰）。
    // 实现：亮/暗两套预设色值直接写进 .c2p-root 的内联 CSS 变量，压过跟随主题的那套
    applyTheme() {
      if (!this.root) return;
      const pageDark = (document.documentElement.getAttribute('data-theme') || '').toLowerCase() === 'dark' ||
        document.documentElement.classList.contains('dark');
      const mode = Store.settings.uiTheme || 'auto';
      const dark = mode === 'dark' || (mode === 'auto' && pageDark);

      // 两套预设（与 STYLE 里 fallback 的亮/暗变量一致）
      const PAL = dark
        ? { bg: '28,28,30', soft: '44,44,46', fg: '248,249,250', sub: '152,152,159', bd: '56,56,58', hl: '77,171,247' }
        : { bg: '248,249,250', soft: '233,236,239', fg: '33,37,41', sub: '89,95,102', bd: '222,226,230', hl: '13,110,253' };

      const a = clamp(parseFloat(Store.settings.uiOpacity != null ? Store.settings.uiOpacity : 1), 0.2, 1);
      const rgba = (rgb, alpha) => 'rgba(' + rgb + ',' + alpha + ')';
      const st = this.root.style;
      st.setProperty('--c2p-bg', rgba(PAL.bg, a));
      st.setProperty('--c2p-soft', rgba(PAL.soft, Math.min(1, a + 0.15)));
      st.setProperty('--c2p-fg', rgba(PAL.fg, 1));
      st.setProperty('--c2p-sub', rgba(PAL.sub, Math.max(0.55, a)));
      st.setProperty('--c2p-bd', rgba(PAL.bd, Math.max(0.35, a)));
      st.setProperty('--c2p-hl', rgba(PAL.hl, 1));

      this.root.classList.toggle('c2p-dark', dark);
      this.root.classList.toggle('c2p-light', !dark);
    },

    setOpen(v) {
      this.open = v;
      if (v) this.applyRect();
      this.root.classList.toggle('c2p-open', v);
      Store.settings.drawerOpen = v;
      Store.saveSettings();
    },

    bind() {
      const r = this.root;

      // 悬浮球：可拖动；拖过一段距离就算移动，松手不触发点击
      const fab = $('.c2p-fab', r);
      let fabMoved = false;

      fab.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        fabMoved = false;

        const sx = e.clientX;
        const sy = e.clientY;
        const rect = fab.getBoundingClientRect();
        const x0 = rect.left;
        const y0 = rect.top;

        const move = (ev) => {
          if (!fabMoved && Math.abs(ev.clientX - sx) < 4 && Math.abs(ev.clientY - sy) < 4) return;
          fabMoved = true;
          fab.style.cursor = 'grabbing';

          const nx = clamp(x0 + ev.clientX - sx, 4, innerWidth - rect.width - 4);
          const ny = clamp(y0 + ev.clientY - sy, 4, innerHeight - rect.height - 4);
          fab.style.left = Math.round(nx) + 'px';
          fab.style.top = Math.round(ny) + 'px';
          fab.style.right = 'auto';
          fab.style.bottom = 'auto';
        };

        const up = () => {
          document.removeEventListener('mousemove', move);
          document.removeEventListener('mouseup', up);
          fab.style.cursor = '';
          if (fabMoved) {
            const r2 = fab.getBoundingClientRect();
            Store.settings.fabPos = { x: Math.round(r2.left), y: Math.round(r2.top) };
            Store.saveSettings();
          }
        };

        document.addEventListener('mousemove', move);
        document.addEventListener('mouseup', up);
      });

      fab.addEventListener('click', () => {
        if (fabMoved) { fabMoved = false; return; }
        this.setOpen(!this.open);
      });
      $('.c2p-x', r).addEventListener('click', () => { this.setOpen(false); Store.settings.pinned = false; Store.saveSettings(); });
      $('.c2p-pin', r).addEventListener('click', () => {
        Store.settings.pinned = !Store.settings.pinned;
        r.classList.toggle('c2p-pinned', Store.settings.pinned);
        Store.saveSettings();
        Toast.show(Store.settings.pinned ? '已钉住' : '已取消钉住');
      });

      $$('.c2p-tabs button', r).forEach((b) => {
        b.addEventListener('click', () => {
          this.tab = b.dataset.tab;
          $$('.c2p-tabs button', r).forEach((x) => x.classList.toggle('on', x === b));
          $$('.c2p-pane', r).forEach((p) => p.classList.toggle('on', p.dataset.pane === this.tab));
          Store.settings.tab = this.tab;
          Store.saveSettings();
          this.renderAll();
        });
      });

      // 列表页
      $('.c2p-new', r).addEventListener('click', async () => {
        const name = prompt('列表名称', '新列表');
        if (!name) return;
        const l = Store.newList(name.trim());
        await Store.putList(l);
        Store.settings.activeListId = l.id;
        await Store.saveSettings();
        this.renderAll();
      });

      $('.c2p-sel', r).addEventListener('change', async (e) => {
        Store.settings.activeListId = e.target.value;
        await Store.saveSettings();
        this.renderLists();
        this.renderMarks();
      });

      $('.c2p-rename', r).addEventListener('click', async () => {
        const l = Store.active;
        if (!l) return;
        const name = prompt('重命名列表', l.name);
        if (!name) return;
        l.name = name.trim();
        await Store.putList(l);
        this.renderAll();
      });

      $('.c2p-del-list', r).addEventListener('click', async () => {
        const l = Store.active;
        if (!l) return;
        if (!confirm('删除列表「' + l.name + '」及其 ' + l.items.length + ' 个条目？')) return;
        await Store.deleteList(l.id);
        this.renderAll();
      });

      // 批量替换
      $('.c2p-replace', r).addEventListener('click', () => this.bulkReplace());
      $('.c2p-add-sel', r).addEventListener('click', () => this.addSelected());
      $('.c2p-bulk-del', r).addEventListener('click', async () => {
        const l = Store.active;
        if (!l) return;
        const sel = $$('.c2p-item.sel', r).map((el) => el.dataset.id);
        if (!sel.length) { Toast.show('先选中条目'); return; }
        if (!confirm('删除选中的 ' + sel.length + ' 个条目？')) return;
        l.items = l.items.filter((it) => !sel.includes(it.id));
        await Store.putList(l);
        this.renderLists();
        this.renderMarks();
      });

      // 导出页（令牌已全自动使用网页登录态，不再有手动入口）

      $$('input[name=c2p-tpl]', r).forEach((inp) => {
        inp.addEventListener('change', () => this.renderExport());
      });
      $('.c2p-dav-base', r).addEventListener('input', debounce((e) => {
        Store.settings.davBase = e.target.value.trim();
        Store.saveSettings();
        this.renderExport();
      }, 400));
      $('.c2p-dav-reset', r).addEventListener('click', () => {
        Store.settings.davBase = CRED_ORIGIN + '/dav';
        Store.saveSettings();
        this.renderExport();
        Toast.show('已改为当前页面地址');
      });
      $('.c2p-check', r).addEventListener('click', () => this.runCheck());
      $('.c2p-export-m3u', r).addEventListener('click', () => this.exportM3U());
      $('.c2p-exp-all', r).addEventListener('click', () => this.exportAll());
      $('.c2p-exp-one', r).addEventListener('click', () => this.exportOne());
      $('.c2p-import-json', r).addEventListener('change', (e) => this.importFile(e));
      $('.c2p-check-all', r).addEventListener('click', () => this.checkAll());
      $('.c2p-clean-bad', r).addEventListener('click', () => this.cleanBad());
      $('.c2p-bm-chapter', r).addEventListener('change', (e) => {
        Store.settings.m3uWithBookmarks = e.target.checked;
        Store.saveSettings();
      });

      // 顶部：内置播放器开关（点列表/书签是否用内置播放器）
      $('.c2p-use-pv', r).checked = !!Store.settings.useBuiltinPlayer;
      $('.c2p-use-pv', r).addEventListener('change', (e) => {
        Store.settings.useBuiltinPlayer = e.target.checked;
        Store.saveSettings();
        // 绿色 ▶ 的显隐跟随勾选；重新装饰文件行
        $$('[data-pl-decorated]', document.body).forEach((el) => {
          delete el.dataset.plDecorated;
          el.classList.remove('c2p-row');
          $$('.c2p-play', el).forEach((b) => b.remove());
          $$('.c2p-play2', el).forEach((b) => b.remove());
          $$('.c2p-add', el).forEach((b) => b.remove());
        });
        CD2.decorateRows();
      });

      // 只看有书签的条目
      $('.c2p-only-bm', r).addEventListener('change', () => this.renderLists());

      // 快捷键
      document.addEventListener('keydown', (e) => {
        const tag = (e.target.tagName || '').toLowerCase();
        if (tag === 'input' || tag === 'textarea' || e.target.isContentEditable) return;
        if ((e.ctrlKey || e.metaKey) && (e.key === 'l' || e.key === 'L')) {
          e.preventDefault();
          this.setOpen(!this.open);
        }
        // Esc：先关抽屉，不再往上交给 CD2 播放器（否则播放器会跟着一起关掉）
        if (e.key === 'Escape' && this.open && !BmEditor.el) {
          e.preventDefault();
          e.stopPropagation();
          this.setOpen(false);
        }
      });

      // 拖动标题栏移动整个抽屉（独立浮窗，不依赖 CD2 的布局）
      const hd = $('.c2p-hd', r);
      hd.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        if (e.target.closest('button, input, select')) return;
        e.preventDefault();

        const rect = this.drawer.getBoundingClientRect();
        const sx = e.clientX;
        const sy = e.clientY;
        const x0 = rect.left;
        const y0 = rect.top;
        r.classList.add('c2p-resizing');

        const move = (ev) => {
          const nx = clamp(x0 + ev.clientX - sx, 80 - rect.width, innerWidth - 80);
          const ny = clamp(y0 + ev.clientY - sy, 0, innerHeight - 50);
          this.drawer.style.left = Math.round(nx) + 'px';
          this.drawer.style.top = Math.round(ny) + 'px';
        };
        const up = () => {
          document.removeEventListener('mousemove', move);
          document.removeEventListener('mouseup', up);
          r.classList.remove('c2p-resizing');
          this.saveRect();
        };
        document.addEventListener('mousemove', move);
        document.addEventListener('mouseup', up);
      });

      // 双击标题栏复位
      hd.addEventListener('dblclick', (e) => {
        if (e.target.closest('button, input, select')) return;
        Store.settings.drawerRect = null;
        Store.saveSettings();
        this.applyRect();
        Toast.show('已复位位置');
      });

      // 右下角拖拽调整尺寸
      $('.c2p-grip', r).addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();

        const rect = this.drawer.getBoundingClientRect();
        const sx = e.clientX;
        const sy = e.clientY;
        const w0 = rect.width;
        const h0 = rect.height;
        r.classList.add('c2p-resizing');

        const move = (ev) => {
          const nw = clamp(w0 + ev.clientX - sx, 280, innerWidth - rect.left - 8);
          const maxH = Math.min(Math.round(innerHeight * 0.66), innerHeight - rect.top - 8);
          const nh = clamp(h0 + ev.clientY - sy, 200, Math.max(200, maxH));
          this.drawer.style.width = Math.round(nw) + 'px';
          this.drawer.style.height = Math.round(nh) + 'px';
        };
        const up = () => {
          document.removeEventListener('mousemove', move);
          document.removeEventListener('mouseup', up);
          r.classList.remove('c2p-resizing');
          this.saveRect();
        };
        document.addEventListener('mousemove', move);
        document.addEventListener('mouseup', up);
      });

      // 窗口变小后把抽屉拉回可视范围
      window.addEventListener('resize', debounce(() => {
        if (!this.open) return;
        const rect = this.drawer.getBoundingClientRect();
        if (rect.left > innerWidth - 80 || rect.top > innerHeight - 50 || rect.right < 60) {
          this.applyRect();
        }
      }, 200));

      // 记住滚动位置
      $('.c2p-body', r).addEventListener('scroll', debounce((e) => {
        Store.settings.scrollTop = e.target.scrollTop;
        Store.saveSettings();
      }, 300));
    },

    /* ---------- 采集 ---------- */
    // 直接播单个文件：已在列表里就复用（书签可用），否则建临时单集列表
    // 点文件行上的播放按钮。useCd2=true 走 CD2 自带播放器，否则用内置播放器
    async playRow(row, useCd2) {
      const path = CD2.getPath();
      if (!path) { Toast.show('读取目录路径失败'); return; }

      const mount = CD2.mountOf(path);
      const rel = CD2.relOf(path, mount) + '/' + row.name;
      const list = Store.active;

      const hit = list && list.items.find((x) => x.mount === mount && x.rel === rel);
      if (hit) {
        if (useCd2) await this.playWithCd2(hit);
        else await this.playItem(hit);
        return;
      }

      const tmp = {
        id: '__single',
        name: '单文件播放',
        items: [{
          id: uid(),
          mount,
          rel,
          title: row.name.replace(/\.[a-z0-9]{2,5}$/i, ''),
          size: 0,
          duration: 0,
          progress: 0,
          bookmarks: []
        }]
      };
      if (useCd2) {
        // 没采集过的文件：直接交给 CD2 播放器（同目录单击即可，不涉及换片）
        await this.playWithCd2(tmp.items[0]);
        // 打上书签时会自动归入当前列表（Player.addMark 处理 __single）
      } else {
        await PlayerView.open(tmp, 0);
      }
    },

    async addRow(row) {
      const list = Store.active;
      if (!list) return;
      const path = CD2.getPath();
      if (!path) { Toast.show('读取目录路径失败'); return; }
      const mount = CD2.mountOf(path);
      const rel = CD2.relOf(path, mount) + '/' + row.name;

      if (list.items.some((it) => it.mount === mount && it.rel === rel)) {
        Toast.show('已在「' + list.name + '」中');
        return;
      }

      list.items.push({
        id: uid(),
        mount,
        rel,
        title: row.name.replace(/\.[a-z0-9]{2,5}$/i, ''),
        size: parseSize(row.sizeTxt),
        duration: 0,
        progress: 0,
        bookmarks: []
      });
      await Store.putList(list);
      Toast.show('已加入「' + list.name + '」');
      this.renderLists();
      this.renderMarks();
    },

    async addFolder(row) {
      // 目录内的文件在 DOM 里读不到，只能引导用户进去多选
      Toast.show('进入「' + row.name + '」后勾选文件，再点「加入勾选」', 2600);
    },

    async addSelected() {
      const rows = CD2.selectedRows();
      if (!rows.length) { Toast.show('没有选中的文件'); return; }
      const list = Store.active;
      const path = CD2.getPath();
      if (!list || !path) return;
      const mount = CD2.mountOf(path);
      let n = 0;

      for (const row of rows) {
        const rel = CD2.relOf(path, mount) + '/' + row.name;
        if (list.items.some((it) => it.mount === mount && it.rel === rel)) continue;
        list.items.push({
          id: uid(),
          mount,
          rel,
          title: row.name.replace(/\.[a-z0-9]{2,5}$/i, ''),
          size: parseSize(row.sizeTxt),
          duration: 0,
          progress: 0,
          bookmarks: []
        });
        n++;
      }
      await Store.putList(list);
      Toast.show('已加入 ' + n + ' 项');
      this.renderLists();
      this.renderMarks();
    },

    /* ---------- 播放：把条目交给 CD2 新版播放器 ---------- */
    // 新版播放器是盖住整个窗口的 .mc-player，开着时文件列表点不到，换片前先关掉
    closePlayer() {
      const btn = $('.mc-player .pl-top button[aria-label="关闭"]') ||
        $('.mc-player .pl-chrome button[aria-label="关闭"]');
      if (btn) btn.click();
      return !!btn;
    },

    // 点列表条目 -> 勾了「内置播放器」就用它（直接拉起，不刷新页面）；
    // 没勾则交给 CD2 播放器（playWithCd2：换目录时地址栏会跟着走，方便看文件在哪）
    async playItem(item, seek) {
      if (!item) return;

      const list = Store.active;
      if (Store.settings.useBuiltinPlayer && GRPC.has() && list) {
        const i = Math.max(0, list.items.findIndex((x) => x.id === item.id));
        if (PlayerView.isOpen) {
          // 播放器已经开着：原地换片，不关闭、不重建
          PlayerView.list = list;
          await PlayerView.load(i, seek);
        } else {
          await PlayerView.open(list, i, seek);
        }
        return;
      }

      // 没勾内置播放器：交给 CD2 播放器
      await this.playWithCd2(item, seek);
    },

    // 用 CD2 自带播放器播一个条目。
    // 新版界面：播放器开着 -> 直链换片；没开且跨目录 -> 临时拉起再换片（全程不刷新）
    // 旧版界面：切目录 = 整页跳转，记下待播由 resumePending 续接（地址栏跟着走，方便看文件在哪）
    async playWithCd2(item, seek) {
      if (!item) return;

      const full = joinMount(item.mount, item.rel);
      const idx = full.lastIndexOf('/');
      const dir = idx > 0 ? full.slice(0, idx) : '/';
      const name = (item.rel || '').split('/').pop();
      const cur = CD2.getPath();

      // 旧版界面：CD2 播放器没有页面内换目录/换片能力，走整页跳转续接。
      // 例外：目标文件正在旧版播放器里播（比如点同一集的另一个书签）——
      // 直接跳时间，不关播放器、不跳目录、不重开
      if (!NEW_UI) {
        if (PlayerOld.item === item && PlayerOld.video && PlayerOld.overlay && isVisible(PlayerOld.overlay)) {
          if (seek != null) PlayerOld.video.currentTime = seek;
          return;
        }
        sessionStorage.setItem('cd2pl.pending', JSON.stringify({
          mount: item.mount, rel: item.rel, seek: seek || 0, t: Date.now()
        }));
        const closeBtn = $('[role="dialog"][aria-label="媒体查看器"] button[aria-label="关闭"]') ||
          $('[role="dialog"][aria-label="媒体查看器"] [aria-label="关闭"]');
        if (closeBtn) { closeBtn.click(); await sleep(260); }
        if (cur !== dir) {
          location.href = location.pathname + '?page=files&path=' + encodeURIComponent(dir);
          return;
        }
        const ok = await this.clickFile(name);
        sessionStorage.removeItem('cd2pl.pending');
        if (!ok) { Toast.show('没找到「' + name + '」，可能不在当前视图'); return; }
        if (seek) await this.waitSeekOld(seek);
        return;
      }

      // ---- 以下仅新版界面 ----
      // 播放器开着：直链换片（跨目录也不用切目录、不刷新，控制条/字幕/音轨全保留）
      if (GRPC.has() && NP.find() && NP.dec && !NP.dec.destroyed) {
        if (Player.item === item) {
          // 这个视频正在播：不用重开，直接跳过去
          if (seek) await Player.seek(seek);
          return;
        }
        Toast.show('正在换到「' + name + '」…', 1500);
        if (await NP.swapTo(full, seek)) return;
      }

      // 同目录：直接点开
      if (cur === dir) {
        const ok = await this.clickFile(name);
        sessionStorage.removeItem('cd2pl.pending');
        if (!ok) { Toast.show('没找到「' + name + '」，可能不在当前视图'); return; }
        if (seek) await this.waitSeek(seek, name);
        return;
      }

      // 跨目录且播放器没开：临时拉起 -> 直链换片
      if (GRPC.has() && await this.bootstrapPlayer()) {
        Toast.show('正在换到「' + name + '」…', 2000);
        if (await NP.swapTo(full, seek)) {
          sessionStorage.removeItem('cd2pl.pending');
          return;
        }
      }

      // 兜底：页面内逐级点过去（仍不刷新）；再不行才整页跳转续接
      this.closePlayer();
      await sleep(350);
      Toast.show('正在切到「' + dir.split('/').pop() + '」…', 2500);
      if (!(await this.gotoDir(dir))) {
        sessionStorage.setItem('cd2pl.pending', JSON.stringify({
          mount: item.mount, rel: item.rel, seek: seek || 0, t: Date.now()
        }));
        location.href = location.pathname + '?page=files&path=' + encodeURIComponent(dir);
        return;
      }
      const ok = await this.clickFile(name);
      sessionStorage.removeItem('cd2pl.pending');
      if (!ok) {
        Toast.show('没找到「' + name + '」，可能不在当前视图');
        return;
      }
      if (seek) await this.waitSeek(seek, name);
    },

    // 在当前目录点开任意一个媒体文件，把 CD2 播放器拉起来（供跨目录直链换片用）。
    // 返回 true = 播放器出现、解码器就绪、且 CD2 自己那次 open 已完成（时长出来，
    // moov 解析完）。等不到就 swap：中途打断 wasm 的 open 会跟我们的换片撞车
    async bootstrapPlayer() {
      const row = CD2.rows().find((r) => !r.isDir && isMedia(r.name));
      if (!row) return false; // 当前目录没有可播文件（纯目录/图片），只能逐级点过去
      if (!(await this.clickFile(row.name))) return false;
      // 等解码器就绪 + wasm 的 open 走完（cd-player.js 按需加载 + 拉流解析要几秒），
      // 时长出来后再缓冲 1.2 秒——wasm 的 open 收尾（事件回调等）还没落定时就换片，
      // 两个 open 会撞车（open stream failed / moov not found）
      const t0 = Date.now();
      while (Date.now() - t0 < 15000) {
        NP.refresh();
        if (NP.dec && !NP.dec.destroyed && NP.dec.player && NP.duration() > 0) {
          await sleep(1200);
          return true;
        }
        await sleep(250);
      }
      return false;
    },

    // 旧版界面：轮询等 CD2 播放器就绪（metadata 已解析），再跳到指定时间
    async waitSeekOld(sec, timeout = 12000) {
      const t0 = Date.now();
      while (Date.now() - t0 < timeout) {
        const v = PlayerOld.video;
        if (v && v.readyState >= 1 && v.duration) {
          if (sec < v.duration - 2) v.currentTime = sec;
          return true;
        }
        await sleep(200);
      }
      Toast.show('等播放器就绪超时，没跳成');
      return false;
    },

    // 等播放器真正开始播 name 这个文件（画面在走），再跳到 sec。
    // 刚打开就跳会和 CD2 自己的「回到上次位置」撞车，画面卡住
    async waitSeek(sec, name, timeout = 20000) {
      const t0 = Date.now();
      const want = String(name || '').split('/').pop();
      while (Date.now() - t0 < timeout) {
        const cur = (NP.path() || NP.title()).split('/').pop();
        if (Player.el && NP.duration() > 0 && (!want || cur === want) && NP.flowing()) {
          await this.seekInPlayer(sec);
          return true;
        }
        await sleep(150);
      }
      // 一直没走起来（比如浏览器拦了自动播放）：时长已经知道就照跳
      if (Player.el && NP.duration() > 0) await this.seekInPlayer(sec);
      return false;
    },

    async seekInPlayer(sec) {
      if (sec < NP.duration() - 2) await Player.seek(sec);
    },

    // 在页面内切到目录，不刷新页面。
    // 新版前端切目录只是改地址栏，不整页跳转。做法：先点面包屑回到两个目录的共同上级，
    // 再按目标路径逐级点进文件夹，每一步都等地址栏里的 path 变成预期的值
    async gotoDir(dir, stepTimeout = 10000) {
      const cur = CD2.getPath();
      if (!cur || cur === dir) return cur === dir;

      const to = dir.split('/');        // ['', '115open', '视频', …]
      const from = cur.split('/');
      let i = 1;
      while (i < to.length && i < from.length && to[i] === from[i]) i++;

      // 1) 回到共同上级（没有共同上级就回首页）
      if (i < from.length) {
        const items = $$('.files-breadcrumb-bar .breadcrumb-item');
        const btn = i === 1
          ? items.find((b) => b.classList.contains('breadcrumb-root'))
          : items.find((b) => b.textContent.trim() === to[i - 1]);
        if (!btn) return false;
        btn.click();
        if (!(await this.waitPath(from.slice(0, i).join('/'), stepTimeout))) return false;
      }

      // 2) 逐级点进
      for (let k = i; k < to.length; k++) {
        const row = await this.rowByName(to[k], stepTimeout);
        if (!row) return false;
        row.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window, detail: 1 }));
        if (!(await this.waitPath(to.slice(0, k + 1).join('/'), stepTimeout))) return false;
      }
      return true;
    },

    async waitPath(expected, timeout) {
      const t0 = Date.now();
      while (Date.now() - t0 < timeout) {
        if (CD2.getPath() === expected) return true;
        await sleep(150);
      }
      return false;
    },

    // 等文件列表里出现这个名字的条目（文件或文件夹）
    async rowByName(name, timeout = 6000) {
      const t0 = Date.now();
      while (Date.now() - t0 < timeout) {
        const hit = $$('[aria-label^="Open "]').find((e) => {
          const t = (e.getAttribute('title') || '').trim();
          if (t === name) return true;
          const n = (e.getAttribute('aria-label') || '').replace(/^Open\s+/i, '').trim();
          return n === name;
        });
        if (hit) return hit;
        await sleep(200);
      }
      return null;
    },

    // 找到文件并打开。新版单击即开；没反应就补一次双击
    async clickFile(name) {
      const el = await this.rowByName(name);
      if (!el) return false;

      el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window, detail: 1 }));
      if (await this.waitPlayer(2500)) return true;

      el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, view: window, detail: 2 }));
      return this.waitPlayer(3000);
    },

    // 等新版播放器出现
    async waitPlayer(ms) {
      const t0 = Date.now();
      while (Date.now() - t0 < ms) {
        if (NP.find()) return true;
        await sleep(100);
      }
      return false;
    },

    // 页面重载后，续接上一次的播放请求
    async resumePending() {
      const raw = sessionStorage.getItem('cd2pl.pending');
      if (!raw) return;

      let p = null;
      try { p = JSON.parse(raw); } catch (e) { /* 忽略 */ }
      if (!p || !p.rel || Date.now() - (p.t || 0) > 20000) {
        sessionStorage.removeItem('cd2pl.pending');
        return;
      }

      const full = joinMount(p.mount, p.rel);
      const dir = full.slice(0, full.lastIndexOf('/'));
      const name = p.rel.split('/').pop();
      const t0 = Date.now();

      while (Date.now() - t0 < 15000) {
        if (CD2.getPath() === dir) {
          const ok = await this.clickFile(name);
          if (ok) {
            sessionStorage.removeItem('cd2pl.pending');
            if (p.seek > 0) await this.waitSeek(p.seek, name);
          }
          return;
        }
        await sleep(400);
      }
      sessionStorage.removeItem('cd2pl.pending');
    },

    async addBatch() {
      // 保留占位，第一版不做目录递归
    },

    /* ---------- 渲染 ---------- */
    renderAll() {
      this.renderLists();
      this.renderMarks();
      this.renderExport();
    },

    // 底部状态行：路径 / 识别到的行数 / 条目数，排查 DOM 不匹配的第一现场
    updateStatus() {
      const st = $('.c2p-status', this.root);
      if (!st) return;
      const p = CD2.getPath();
      const l = Store.active;
      st.textContent = (p || '路径未识别') + ' · ' + CD2.rows().length + ' 行 · ' +
        (l ? l.items.length : 0) + ' 条目';
    },

    renderLists() {
      const r = this.root;
      const sel = $('.c2p-sel', r);
      const l = Store.active;
      this.updateStatus();

      sel.innerHTML = Store.lists
        .filter((x) => x.id !== '__single') // 单文件临时列表不进选择框（双保险）
        .map((x) => '<option value="' + esc(x.id) + '"' + (x.id === (l && l.id) ? ' selected' : '') + '>' +
          esc(x.name) + ' (' + x.items.length + ')</option>')
        .join('');

      const box = $('.c2p-items', r);
      if (!l) { box.innerHTML = '<div class="c2p-empty">还没有列表</div>'; return; }
      if (!l.items.length) {
        box.innerHTML = '<div class="c2p-empty">在文件列表里悬停文件，点右侧的 <b>+</b> 加入</div>';
        return;
      }

      // 展开状态：首次从 settings 恢复（刷新后不收回），此后以内存 Set 为准
      if (!this._openBm) {
        this._openBm = new Set(Array.isArray(Store.settings.openBm) ? Store.settings.openBm : []);
      }

      const onlyBm = $('.c2p-only-bm', r).checked;
      const items = onlyBm ? l.items.filter((it) => (it.bookmarks || []).length) : l.items;
      if (!items.length) {
        box.innerHTML = '<div class="c2p-empty">没有带书签的条目</div>';
        return;
      }

      box.innerHTML = items.map((it) => {
        const n = (it.bookmarks || []).length;
        const cs = it.checkState || '';
        const open = this._openBm && this._openBm.has(it.id);
        const cls = 'c2p-item' + (cs === 'bad' ? ' is-bad' : '') + (open ? ' bm-open' : '');
        const dot = cs
          ? '<span class="c2p-dot c2p-dot-' + cs + '" title="' +
            (cs === 'ok' ? '文件存在' : cs === 'bad' ? '文件已失效' : '未确认') + '"></span>'
          : '';
        // 显示名 = 自定义名 || 文件名；完整路径与备注放 title 悬停
        const name = it.alias || it.title || (it.rel || '').split('/').pop();
        const hover = (it.mount + it.rel) + (it.note ? '\n备注：' + it.note : '');
        const bmBtn = n
          ? '<button class="c2p-item-btn c2p-item-bm' + (open ? ' on' : '') + '" title="展开/收起书签" type="button">' + n + ' 签 ▾</button>'
          : '<span class="c2p-item-badge">' + dot + '</span>';

        let html = '<div class="' + cls + '" draggable="true" data-id="' + esc(it.id) + '" title="' + esc(hover) + '">' +
          '<input type="checkbox" class="c2p-item-cb" title="勾选后可批量操作">' +
          '<span class="c2p-item-drag">≡</span>' +
          '<div class="c2p-item-main">' +
          '<div class="c2p-item-title">' + esc(name) + (it.note ? ' <span class="c2p-item-note">' + esc(it.note) + '</span>' : '') + '</div>' +
          '</div>' +
          bmBtn +
          '<button class="c2p-item-btn c2p-item-edit" title="改显示名 / 备注 / 地址（地址默认锁定）" type="button">✎</button>' +
          '<button class="c2p-item-btn c2p-item-del" title="移除" type="button">×</button>' +
          '</div>';

        // 展开的书签子列表
        if (open && n) {
          html += '<div class="c2p-bms" data-for="' + esc(it.id) + '">' +
            [...it.bookmarks].sort((a, b) => a.t - b.t).map((b) =>
              '<div class="c2p-bms-row" title="点击跳播 · 右键编辑" data-bm="' + esc(b.id) + '">' +
              '<span class="c2p-bms-t">' + esc(fmtTime(b.t)) + '</span>' +
              '<span class="c2p-bms-l">' + esc(b.label || '') + '</span>' +
              '<span class="c2p-bms-n">' + esc(b.note || '') + '</span>' +
              '<button class="c2p-bms-x" type="button" title="删书签">×</button>' +
              '</div>'
            ).join('') +
            '</div>';
        }
        return html;
      }).join('');

      $$('.c2p-item', box).forEach((el) => {
        const id = el.dataset.id;
        const find = () => l.items.find((x) => x.id === id);

        const cb = $('.c2p-item-cb', el);
        if (cb) cb.addEventListener('change', () => el.classList.toggle('sel', cb.checked));

        // 点条目：点在书签展开钮上 = 折叠/展开；点在编辑钮/删除钮上各自处理；其余 = 播放
        el.addEventListener('click', async (e) => {
          if (e.target.closest('.c2p-item-btn') || e.target === cb) return;
          const it = find();
          if (it) await this.playItem(it);
        });

        const bmBtn = $('.c2p-item-bm', el);
        if (bmBtn) bmBtn.addEventListener('click', () => {
          this._openBm = this._openBm || new Set();
          if (this._openBm.has(id)) this._openBm.delete(id);
          else this._openBm.add(id);
          // 展开状态持久化：刷新后不收回
          Store.settings.openBm = [...this._openBm];
          Store.saveSettings();
          this.renderLists();
        });

        $('.c2p-item-edit', el).addEventListener('click', (e) => {
          e.stopPropagation();
          const it = find();
          if (it) ItemEditor.show({ item: it, list: l, anchorEl: el, onDone: () => this.renderLists() });
        });

        $('.c2p-item-del', el).addEventListener('click', async (e) => {
          e.stopPropagation();
          l.items = l.items.filter((x) => x.id !== id);
          if (this._openBm) this._openBm.delete(id);
          Store.settings.openBm = this._openBm ? [...this._openBm] : [];
          await Store.putList(l);
          Store.saveSettings();
          this.renderLists();
          this.renderExport();
        });

        el.addEventListener('dragstart', (e) => {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', id);
          el.classList.add('dragging');
        });
        el.addEventListener('dragend', () => el.classList.remove('dragging'));
        el.addEventListener('dragover', (e) => {
          e.preventDefault();
          const after = e.offsetY > el.offsetHeight / 2;
          el.classList.toggle('drop-after', after);
          el.classList.toggle('drop-before', !after);
        });
        el.addEventListener('dragleave', () => {
          el.classList.remove('drop-after', 'drop-before');
        });
        el.addEventListener('drop', async (e) => {
          e.preventDefault();
          const srcId = e.dataTransfer.getData('text/plain');
          el.classList.remove('drop-after', 'drop-before');
          if (!srcId || srcId === id) return;
          const after = e.offsetY > el.offsetHeight / 2;
          const from = l.items.findIndex((x) => x.id === srcId);
          if (from < 0) return;
          const [moved] = l.items.splice(from, 1);
          let to = l.items.findIndex((x) => x.id === id);
          if (to < 0) to = l.items.length;
          l.items.splice(after ? to + 1 : to, 0, moved);
          await Store.putList(l);
          this.renderLists();
        });
      });

      // 展开的书签子列表：点击跳播、右键编辑、×删除
      $$('.c2p-bms', box).forEach((sub) => {
        const it = l.items.find((x) => x.id === sub.dataset.for);
        if (!it) return;
        $$('.c2p-bms-row', sub).forEach((el) => {
          const b = (it.bookmarks || []).find((x) => x.id === el.dataset.bm);
          if (!b) return;

          el.addEventListener('click', async (e) => {
            if (e.target.classList.contains('c2p-bms-x')) return;
            if (Player.item === it && Player.el) {
              Player.seek(b.t);
              Toast.show('跳到 ' + fmtTime(b.t));
            } else {
              await this.playItem(it, b.t);
              Toast.show('切到「' + (it.alias || it.title || it.rel) + '」' + fmtTime(b.t));
            }
          });

          el.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            BmEditor.show({
              b,
              item: it,
              list: l,
              anchorEl: el,
              onDone: () => {
                this.renderLists();
                if (Player.item === it) Player.render();
              }
            });
          });

          $('.c2p-bms-x', el).addEventListener('click', async (e) => {
            e.stopPropagation();
            it.bookmarks = (it.bookmarks || []).filter((x) => x.id !== b.id);
            await Store.putList(l);
            this.renderLists();
            if (Player.item === it) Player.render();
            if (PlayerView.isOpen && PlayerView.item === it) PlayerView.paintMarks();
          });
        });
      });
    },

    // 书签已并入列表条目（renderLists 的展开区），保留空实现兼容旧调用点
    renderMarks() { this.renderLists(); },

    renderExport() {
      const r = this.root;
      const l = Store.active;
      const tpl = ($('input[name=c2p-tpl]:checked', r) || {}).value || 'dav';

      $('.c2p-dav-base', r).value = Store.settings.davBase;

      // 界面外观
      const theme = Store.settings.uiTheme || 'auto';
      $$('input[name=c2p-ui-theme]', r).forEach((inp) => {
        inp.checked = inp.value === theme;
        inp.addEventListener('change', () => {
          Store.settings.uiTheme = inp.value;
          Store.saveSettings();
          this.applyTheme();
        });
      });
      const op = $('.c2p-ui-opacity', r);
      op.value = clamp(parseFloat(Store.settings.uiOpacity != null ? Store.settings.uiOpacity : 1), 0.2, 1);
      $('.c2p-ui-opacity-val', r).textContent = Math.round(op.value * 100) + '%';
      op.addEventListener('input', debounce(() => {
        Store.settings.uiOpacity = parseFloat(op.value);
        $('.c2p-ui-opacity-val', r).textContent = Math.round(op.value * 100) + '%';
        Store.saveSettings();
        this.applyTheme();
      }, 120));

      // CD2 播放器窗口化：开关已内嵌到播放器右上角（⧉/⛶ 按钮），这里只同步勾选状态显示
      const cd2win = $('.c2p-cd2win', r);
      if (cd2win) cd2win.parentElement.style.display = 'none';
      $('.c2p-dav-row', r).style.display = tpl === 'dav' ? '' : 'none';
      $('.c2p-local-row', r).style.display = tpl === 'local' ? '' : 'none';
      $('.c2p-local-row', r).textContent = Object.entries(Store.settings.mountMap || {})
        .map(([m, p]) => m + '  →  ' + p).join('\n');

      const first = l && l.items[0] ? Exporter.url(l.items[0], tpl, Store.settings) : '';
      $('.c2p-preview', r).textContent = first || '（先在列表里加一个条目）';

      $('.c2p-bm-chapter', r).checked = !!Store.settings.m3uWithBookmarks;
      $('.c2p-bm-chapter-row', r).style.display = tpl === 'dav' || tpl === 'local' ? '' : 'none';

      const info = this.lastCheck;
      $('.c2p-check-result', r).textContent = info ? (info.ok ? '✓ ' : '✗ ') + info.msg : '';
      $('.c2p-check-result', r).className = 'c2p-check-result ' + (info ? (info.ok ? 'ok' : 'bad') : '');
    },

    async runCheck() {
      const r = this.root;
      const tpl = ($('input[name=c2p-tpl]:checked', r) || {}).value || 'dav';
      const l = Store.active;
      if (!l || !l.items.length) { Toast.show('列表是空的'); return; }

      $('.c2p-check', r).disabled = true;
      $('.c2p-check', r).textContent = '检测中…';
      const url = Exporter.url(l.items[0], tpl, Store.settings);
      const res = await Exporter.check(url);
      this.lastCheck = res;
      $('.c2p-check', r).disabled = false;
      $('.c2p-check', r).textContent = '检测首个链接';
      this.renderExport();
    },

    exportM3U() {
      const r = this.root;
      const l = Store.active;
      if (!l || !l.items.length) { Toast.show('列表是空的'); return; }
      const tpl = ($('input[name=c2p-tpl]:checked', r) || {}).value || 'dav';
      const withMarks = $('.c2p-bm-chapter', r).checked;
      const onlyValid = $('.c2p-exp-valid', r).checked;
      const text = Exporter.m3u(l, tpl, Store.settings, withMarks, onlyValid);
      const missing = l.items.filter((it) => !Exporter.url(it, tpl, Store.settings)).length;
      if (missing) Toast.show(missing + ' 个条目无法用当前模板生成地址（已跳过）', 2600);
      if (onlyValid) {
        const bad = l.items.filter((it) => it.checkState === 'bad').length;
        if (bad) Toast.show('已排除 ' + bad + ' 个失效条目', 2600);
      }
      download((l.name || 'playlist') + '-' + tpl + '.m3u', text, 'audio/x-mpegurl;charset=utf-8');
    },

    exportAll() {
      download('cd2pl-全部-' + dateStamp() + '.json', Exporter.pack(Store.lists, true), 'application/json;charset=utf-8');
    },

    exportOne() {
      const l = Store.active;
      if (!l) return;
      download('cd2pl-' + safeFile(l.name) + '-' + dateStamp() + '.json',
        Exporter.pack([l], false), 'application/json;charset=utf-8');
    },

    importFile(e) {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const fr = new FileReader();
      fr.onload = () => {
        try {
          const data = Exporter.parse(fr.result);
          this.mergeImport(data.lists, data.settings);
        } catch (err) {
          Toast.show('导入失败：' + err.message, 3000);
        }
        e.target.value = '';
      };
      fr.readAsText(file);
    },

    // 按「挂载点 + 相对路径」合并：同名列表合并、书签按时间点去重、进度不动
    async mergeImport(incoming, settings) {
      let newLists = 0, added = 0, merged = 0;

      for (const src of incoming) {
        const name = String(src.name || '导入的列表').trim() || '导入的列表';
        let target = Store.lists.find((x) => x.name === name);

        if (!target) {
          target = Store.newList(name);
          Store.lists.push(target);
          newLists++;
        }

        for (const it of src.items) {
          if (!it || !it.rel) continue;
          const mount = it.mount || '/';
          const exist = target.items.find((x) => x.mount === mount && x.rel === it.rel);

          if (exist) {
            exist.bookmarks = exist.bookmarks || [];
            const have = new Set(exist.bookmarks.map((b) => b.t));
            for (const b of (it.bookmarks || [])) {
              if (typeof b.t !== 'number' || have.has(b.t)) continue;
              exist.bookmarks.push({
                id: uid(),
                t: b.t,
                label: b.label || fmtTime(b.t),
                note: b.note || '',
                color: b.color || ''
              });
              have.add(b.t);
            }
            if (!exist.title && it.title) exist.title = it.title;
            merged++;
          } else {
            target.items.push({
              id: uid(),
              mount,
              rel: it.rel,
              title: it.title || String(it.rel).split('/').pop(),
              size: 0,
              duration: Math.round(it.duration || 0),
              progress: 0,
              bookmarks: (it.bookmarks || [])
                .filter((b) => typeof b.t === 'number')
                .map((b) => ({
                  id: uid(),
                  t: b.t,
                  label: b.label || fmtTime(b.t),
                  note: b.note || '',
                  color: b.color || ''
                }))
            });
            added++;
          }
        }
      }

      if (settings) {
        for (const k of Object.keys(settings)) {
          if (k === 'apiToken' || k === 'activeListId') continue;
          if (settings[k] !== undefined) Store.settings[k] = settings[k];
        }
      }

      for (const l of Store.lists) await Store.putList(l);
      await Store.saveSettings();
      this.renderAll();
      Toast.show('导入完成：新增 ' + added + ' 条 · 合并 ' + merged + ' 条 · 新列表 ' + newLists, 3600);
    },

    /* ---------- 有效性检测：同源 WebDAV HEAD，不需要 API 令牌 ---------- */
    async checkOne(item) {
      const full = joinMount(item.mount, item.rel);
      const path = full.split('/')
        .map((s) => s.replace(/\s/g, '%20').replace(/#/g, '%23').replace(/\?/g, '%3F'))
        .join('/');

      let auth = '';
      const m = String(Store.settings.davBase || '').match(/^https?:\/\/([^@/]+)@/);
      if (m) {
        const cred = m[1].includes(':') ? m[1] : m[1] + ':';
        auth = 'Basic ' + btoa(cred);
      }

      try {
        const headers = auth ? { Authorization: auth } : {};
        const r = await fetch('/dav' + path, { method: 'HEAD', headers, cache: 'no-store' });
        if (r.status === 401 || r.status === 403) return 'auth';
        return r.ok ? 'ok' : 'bad';
      } catch (e) {
        return 'unknown';
      }
    },

    async checkAll() {
      const l = Store.active;
      if (!l || !l.items.length) { Toast.show('列表是空的'); return; }

      const btn = $('.c2p-check-all', this.root);
      const info = $('.c2p-check-info', this.root);
      const total = l.items.length;
      const queue = l.items.slice();
      let done = 0, bad = 0, authFail = 0;

      btn.disabled = true;
      btn.textContent = '检测中…';
      if (info) info.textContent = '0 / ' + total;

      const worker = async () => {
        while (queue.length) {
          const it = queue.shift();
          const st = await this.checkOne(it);
          it.checkState = st;
          it.checkedAt = Date.now();
          if (st === 'bad') bad++;
          if (st === 'auth') authFail++;
          done++;
          if (info) info.textContent = done + ' / ' + total;
        }
      };

      await Promise.all([worker(), worker(), worker(), worker()]);
      await Store.putList(l);

      btn.disabled = false;
      btn.textContent = '检测全部';

      if (authFail) {
        if (info) info.textContent = '匿名访问被拒，检测无效';
        Toast.show('WebDAV 匿名访问被拒，先去 CD2 设置里确认匿名是开着的', 3600);
      } else if (info) {
        info.textContent = '正常 ' + (total - bad) + ' · 失效 ' + bad;
      }

      this.renderLists();
    },

    async cleanBad() {
      const l = Store.active;
      if (!l) return;
      const bad = l.items.filter((it) => it.checkState === 'bad');
      if (!bad.length) { Toast.show('没有失效条目'); return; }
      if (!confirm('删除 ' + bad.length + ' 个检测为失效的条目？')) return;

      l.items = l.items.filter((it) => it.checkState !== 'bad');
      await Store.putList(l);
      this.renderLists();
      this.renderMarks();
      Toast.show('已删除 ' + bad.length + ' 个');
    },

    async bulkReplace() {
      const r = this.root;
      const l = Store.active;
      if (!l) return;
      const from = $('.c2p-find', r).value;
      const to = $('.c2p-repl', r).value;
      if (!from) { Toast.show('填要替换的前缀'); return; }

      const sel = $$('.c2p-item.sel', r).map((el) => el.dataset.id);
      const targets = sel.length ? l.items.filter((it) => sel.includes(it.id)) : l.items;
      let n = 0;

      targets.forEach((it) => {
        const full = it.mount + it.rel;
        if (!full.includes(from)) return;
        const next = full.split(from).join(to);
        const mount = CD2.mountOf(next);
        it.mount = mount;
        it.rel = CD2.relOf(next, mount);
        n++;
      });

      if (!n) { Toast.show('没有条目命中「' + from + '」'); return; }
      await Store.putList(l);
      this.renderLists();
      Toast.show('已替换 ' + n + ' 个条目');
    }
  };

  /* ==================================================================
   * 7.4 字幕（srt / vtt）
   * ================================================================== */
  const Sub = {
    track: null,
    url: null,
    name: '',

    clear() {
      if (this.track) { this.track.remove(); this.track = null; }
      if (this.url) { URL.revokeObjectURL(this.url); this.url = null; }
      this.name = '';
    },

    // SRT → WebVTT：去序号、时间码逗号换点、补头部
    toVtt(text) {
      const t = text.replace(/\r+/g, '').replace(/^\uFEFF/, '');
      if (/^\s*WEBVTT/.test(t)) return t;

      const body = t.split(/\n{2,}/).map((blk) => {
        const lines = blk.split('\n').filter((l) => l.trim() !== '');
        if (!lines.length) return '';
        if (/^\d+$/.test(lines[0].trim())) lines.shift();
        if (!lines.length) return '';
        lines[0] = lines[0].replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
        // 整体上移一点，别贴着进度条
        if (!/line:/.test(lines[0])) lines[0] += ' line:86%';
        return lines.join('\n');
      }).filter(Boolean).join('\n\n');

      return 'WEBVTT\n\n' + body;
    },

    // 中文 srt 多半是 GBK：先按 UTF-8 读，出现替换字符再退回 GB18030
    decode(buf) {
      let t = new TextDecoder('utf-8').decode(buf);
      if (t.indexOf('\uFFFD') >= 0) {
        try { t = new TextDecoder('gb18030').decode(buf); } catch (e) { /* 保持原样 */ }
      }
      return t;
    },

    attach(video, vtt, label) {
      this.clear();
      const url = URL.createObjectURL(new Blob([vtt], { type: 'text/vtt' }));
      const tr = document.createElement('track');
      tr.kind = 'subtitles';
      tr.label = label || '字幕';
      tr.srclang = 'zh';
      tr.src = url;
      video.appendChild(tr);
      // 必须手动设 showing，否则新加的轨道默认是 disabled
      requestAnimationFrame(() => {
        if (tr.track) tr.track.mode = 'showing';
      });
      this.track = tr;
      this.url = url;
      this.name = label || '';
    },

    // 列出同目录下与视频同名的字幕文件
    async findFor(item) {
      const full = joinMount(item.mount, item.rel);
      const idx = full.lastIndexOf('/');
      const dir = idx > 0 ? full.slice(0, idx) : '/';
      const base = (item.rel || '').split('/').pop().replace(/\.[a-z0-9]{2,5}$/i, '').toLowerCase();

      // GetSubFiles 要的是带挂载点的完整路径；手动令牌的基准是令牌根，用 abs() 换算
      let list = [];
      try {
        list = await GRPC.getSubFiles(dir);
      } catch (e) {
        list = [];
      }
      if (!list.length) {
        try {
          list = await GRPC.getSubFiles(GRPC.abs(dir));
        } catch (e) {
          list = [];
        }
      }

      return list
        .filter((f) => /\.(srt|vtt)$/i.test(f.name))
        .filter((f) => f.name.toLowerCase().indexOf(base) === 0)
        .map((f) => ({ name: f.name, mount: item.mount, rel: dir + '/' + f.name }))
        .sort((a, b) => {
          const an = a.name.toLowerCase();
          const bn = b.name.toLowerCase();
          // 和视频完全同名的排最前
          const aExact = (an === base + '.srt' || an === base + '.vtt') ? 0 : 1;
          const bExact = (bn === base + '.srt' || bn === base + '.vtt') ? 0 : 1;
          if (aExact !== bExact) return aExact - bExact;
          // 中文优先
          const aZh = /\.(zh|chs|cht|sc|tc|cn)\b/.test(an) ? 0 : 1;
          const bZh = /\.(zh|chs|cht|sc|tc|cn)\b/.test(bn) ? 0 : 1;
          if (aZh !== bZh) return aZh - bZh;
          // 名字越短越接近
          return an.length - bn.length;
        });
    },

    // 目录里所有字幕（不过滤名字），供手动挑选
    async listAll(item) {
      const full = joinMount(item.mount, item.rel);
      const idx = full.lastIndexOf('/');
      const dir = idx > 0 ? full.slice(0, idx) : '/';

      let list = [];
      try {
        list = await GRPC.getSubFiles(dir);
      } catch (e) {
        list = [];
      }
      if (!list.length) {
        try {
          list = await GRPC.getSubFiles(GRPC.abs(dir));
        } catch (e) {
          list = [];
        }
      }

      return list
        .filter((f) => /\.(srt|vtt)$/i.test(f.name))
        .map((f) => ({ name: f.name, mount: item.mount, rel: dir + '/' + f.name }));
    },

    async load(item, sub) {
      const url = await GRPC.directUrl(sub);
      const res = await fetch(url);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const buf = await res.arrayBuffer();
      return this.decode(buf);
    }
  };

  /* ==================================================================
   * 7.5 自建播放器：播播放列表，不刷新页面、跨目录连播、书签嵌在进度条
   * ================================================================== */
  const PlayerView = {
    el: null,
    video: null,
    list: null,
    item: null,
    index: 0,
    urlCache: {},
    hideTimer: null,
    onKey: null,
    isOpen: false,
    saveTick: 0,

    build() {
      if (this.el) return;
      const el = document.createElement('div');
      el.className = 'c2p-pv';
      el.innerHTML =
        '<video class="c2p-pv-v" playsinline preload="metadata"></video>' +
        '<div class="c2p-pv-hd">' +
        '<div class="c2p-pv-tt"></div>' +
        '<button class="c2p-pv-op" type="button" title="透明度">◐</button>' +
        '<button class="c2p-pv-min" type="button" title="最小化">—</button>' +
        '<button class="c2p-pv-win" type="button" title="窗口 / 全屏">⤢</button>' +
        '<button class="c2p-pv-x" type="button" title="关闭 (Esc)">×</button>' +
        '</div>' +
        '<div class="c2p-pv-ft">' +
        '<button class="c2p-pv-seek" data-dir="-1" type="button" title="后退 10 秒（短按）｜按住 0.5 秒开始转圆环，转满 1 秒跳上一集">' +
        '<svg class="c2p-pv-ico c2p-pv-i-fast" viewBox="0 0 24 24"><path d="M4.6 5l7 7-7 7z"/><path d="M13 5l7 7-7 7z"/></svg>' +
        '<svg class="c2p-pv-ico c2p-pv-i-skip" viewBox="0 0 24 24"><path d="M6.5 5h2.4v14H6.5z"/><path d="M19 5l-8 7 8 7z"/></svg>' +
        '<svg class="c2p-pv-ring" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/></svg></button>' +
        '<button class="c2p-pv-play" type="button" title="播放 / 暂停（空格）">' +
        '<svg class="c2p-pv-ico c2p-pv-i-play" viewBox="0 0 24 24"><path d="M8 5l11 7-11 7z"/></svg>' +
        '<svg class="c2p-pv-ico c2p-pv-i-pause" viewBox="0 0 24 24"><path d="M7 5h3.4v14H7zM13.6 5H17v14h-3.4z"/></svg></button>' +
        '<button class="c2p-pv-seek" data-dir="1" type="button" title="前进 10 秒（短按）｜按住 0.5 秒开始转圆环，转满 1 秒跳下一集">' +
        '<svg class="c2p-pv-ico c2p-pv-i-fast" viewBox="0 0 24 24"><path d="M4.6 5l7 7-7 7z"/><path d="M13 5l7 7-7 7z"/></svg>' +
        '<svg class="c2p-pv-ico c2p-pv-i-skip" viewBox="0 0 24 24"><path d="M6.5 5h2.4v14H6.5z"/><path d="M19 5l-8 7 8 7z"/></svg>' +
        '<svg class="c2p-pv-ring" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/></svg></button>' +
        '<span class="c2p-pv-time">0:00 / 0:00</span>' +
        '<div class="c2p-pv-track">' +
        '<div class="c2p-pv-buf"></div>' +
        '<div class="c2p-pv-prog"></div>' +
        '<div class="c2p-pv-marks"></div>' +
        '</div>' +
        '<button class="c2p-pv-addmark" type="button" title="在当前时间加书签（B）">＋签</button>' +
        '<button class="c2p-pv-rate" type="button" title="播放速度">1×</button>' +
        '<button class="c2p-pv-loop" type="button" title="循环：关 / 单集 / 列表">⟳</button>' +
        '<button class="c2p-pv-pip" type="button" title="画中画">⧉</button>' +
        '<button class="c2p-pv-sub" type="button" title="字幕：点一下自动匹配，右键选本地文件">💬</button>' +
        '<div class="c2p-pv-volbox" data-v="3">' +
        '<div class="c2p-pv-volbar"><input class="c2p-pv-vol" type="range" min="0" max="1" step="0.05" title="音量"></div>' +
        '<button class="c2p-pv-volbtn" type="button" title="静音 / 恢复（滚轮上下也能调音量）">' +
        '<svg viewBox="0 0 24 24">' +
        '<path class="vv-body" d="M4 9v6h4l5 4.4V4.6L8 9H4z"/>' +
        '<path class="vv-w1" d="M16.2 8.8a4.6 4.6 0 0 1 0 6.4"/>' +
        '<path class="vv-w2" d="M18.6 6.6a8 8 0 0 1 0 10.8"/>' +
        '<line class="vv-mute" x1="16.4" y1="9" x2="21.4" y2="15"/>' +
        '</svg></button>' +
        '</div>' +
        '<button class="c2p-pv-fs" type="button" title="全屏">⛶</button>' +
        '</div>' +
        '<div class="c2p-pv-tip"></div>' +
        '<div class="c2p-pv-grip" title="拖动调整大小"></div>';

      (document.querySelector('.c2p-root') || document.body).appendChild(el);
      this.el = el;
      this.video = $('.c2p-pv-v', el);
      this.bind();
    },

    bind() {
      const el = this.el;
      const v = this.video;

      // 滚轮调进度：每次滚动立即提示最新目标位置「跳转到 XX:XX」（Toast 自动覆盖，
      // 连滑时就是持续更新的效果，停止 ~0.7 秒后消失；前后交替滑也只显示当前位置）
      const seekBy = (sec) => {
        if (!this.video || !this.video.duration) return;
        const t = clamp(this.video.currentTime + sec, 0, Math.max(0, this.video.duration - 0.5));
        if (t === this.video.currentTime) return;
        this.video.currentTime = t;
        Toast.show('跳转到 ' + fmtTime(this.video.currentTime), 700);
      };
      el.addEventListener('wheel', (e) => {
        const dx = e.deltaX, dy = e.deltaY;
        if (!dx && !dy) return;
        e.preventDefault();
        e.stopPropagation();
        if (Math.abs(dx) > Math.abs(dy)) {
          seekBy(dx > 0 ? 10 : -10);
          return;
        }
        // 上下滚 = 音量（上滚增、下滚减）
        if (!this.video) return;
        const nv = clamp(this.video.volume + (dy < 0 ? 0.05 : -0.05), 0, 1);
        this.video.volume = nv;
        Store.settings.volume = nv;
        Store.saveSettings();
        const vol = $('.c2p-pv-vol', el);
        if (vol) vol.value = nv;
        this.paintVolIcon();
        this.flashVolbar();
        Toast.show('音量 ' + Math.round(nv * 100) + '%', 700);
      }, { passive: false });

      $('.c2p-pv-x', el).addEventListener('click', () => this.close());
      $('.c2p-pv-play', el).addEventListener('click', () => this.toggle());
      $('.c2p-pv-addmark', el).addEventListener('click', () => this.addMark());

      const vol = $('.c2p-pv-vol', el);
      vol.value = Store.settings.volume == null ? 1 : Store.settings.volume;
      v.volume = +vol.value;
      this.paintVolIcon();
      vol.addEventListener('input', () => {
        v.volume = +vol.value;
        Store.settings.volume = +vol.value;
        Store.saveSettings();
        this.paintVolIcon();
        this.flashVolbar();
      });

      // 音量图标点击 = 静音 / 恢复
      $('.c2p-pv-volbtn', el).addEventListener('click', () => {
        if (v.volume > 0) {
          this._lastVol = v.volume;
          v.volume = 0;
        } else {
          v.volume = this._lastVol || 1;
        }
        vol.value = v.volume;
        Store.settings.volume = v.volume;
        Store.saveSettings();
        this.paintVolIcon();
        this.flashVolbar();
        Toast.show(v.volume === 0 ? '已静音' : '音量 ' + Math.round(v.volume * 100) + '%', 700);
      });

      // 倍速
      const rateBtn = $('.c2p-pv-rate', el);
      const rates = [1, 1.25, 1.5, 2, 0.75, 0.5];
      v.playbackRate = Store.settings.playbackRate || 1;
      rateBtn.textContent = v.playbackRate + '×';
      rateBtn.addEventListener('click', () => {
        const i = rates.indexOf(v.playbackRate);
        const next = rates[(i + 1) % rates.length];
        v.playbackRate = next;
        Store.settings.playbackRate = next;
        Store.saveSettings();
        rateBtn.textContent = next + '×';
        Toast.show('倍速 ' + next + '×', 900);
      });

      // 循环：关 / 单集 / 列表
      const loopBtn = $('.c2p-pv-loop', el);
      const loopSeq = ['off', 'one', 'all'];
      const loopText = { off: '⟳', one: '⟳1', all: '⟳∞' };
      const paintLoop = () => {
        const m = Store.settings.loopMode || 'off';
        loopBtn.textContent = loopText[m];
        loopBtn.classList.toggle('on', m !== 'off');
      };
      paintLoop();
      loopBtn.addEventListener('click', () => {
        const cur = Store.settings.loopMode || 'off';
        const next = loopSeq[(loopSeq.indexOf(cur) + 1) % 3];
        Store.settings.loopMode = next;
        Store.saveSettings();
        paintLoop();
        Toast.show(next === 'off' ? '不循环' : next === 'one' ? '单集循环' : '列表循环', 900);
      });

      // 画中画
      $('.c2p-pv-pip', el).addEventListener('click', async () => {
        try {
          if (document.pictureInPictureElement) await document.exitPictureInPicture();
          else await v.requestPictureInPicture();
        } catch (e) {
          Toast.show('画中画不可用');
        }
      });

      // 字幕：点击自动匹配同名字幕，右键选本地文件
      const subBtn = $('.c2p-pv-sub', el);

      const pickLocalSub = () => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.srt,.vtt,text/plain';
        input.addEventListener('change', async () => {
          const f = input.files && input.files[0];
          if (!f) return;
          try {
            const buf = await f.arrayBuffer();
            Sub.attach(v, Sub.toVtt(Sub.decode(buf)), f.name);
            subBtn.classList.add('on');
            Toast.show('已加载 ' + f.name, 1200);
          } catch (err) {
            Toast.show('字幕读取失败');
          }
        });
        input.click();
      };

      subBtn.addEventListener('click', async () => {
        if (Sub.track) {
          Sub.clear();
          subBtn.classList.remove('on');
          Toast.show('字幕已关闭', 900);
          return;
        }
        if (!this.item) return;

        try {
          Toast.show('查找同名字幕…', 800);
          const subs = await Sub.findFor(this.item);
          if (!subs.length) {
            Toast.show('没找到同名字幕，右键可载入本地文件', 2000);
            return;
          }
          const text = await Sub.load(this.item, subs[0]);
          Sub.attach(v, Sub.toVtt(text), subs[0].name);
          subBtn.classList.add('on');
          Toast.show('已加载 ' + subs[0].name, 1200);
        } catch (err) {
          Toast.show('字幕加载失败：' + err.message, 2000);
        }
      });

      // 右键：列出这个文件夹里所有字幕，随便挑
      const closeSubMenu = () => {
        const m = document.querySelector('.c2p-sub-menu');
        if (m) m.remove();
      };

      const openSubMenu = async () => {
        closeSubMenu();
        if (!this.item) return;

        const menu = document.createElement('div');
        menu.className = 'c2p-sub-menu';
        menu.innerHTML = '<div class="c2p-sub-hd">选择字幕</div>' +
          '<div class="c2p-sub-list"><div class="c2p-sub-tip">读取中…</div></div>' +
          '<button class="c2p-sub-local" type="button">从本地文件…</button>';
        document.body.appendChild(menu);

        const br = subBtn.getBoundingClientRect();
        menu.style.left = Math.max(8, Math.min(br.left - 40, innerWidth - 268)) + 'px';
        menu.style.bottom = Math.max(8, innerHeight - br.top + 10) + 'px';

        const outside = (ev) => {
          if (!menu.contains(ev.target)) {
            closeSubMenu();
            document.removeEventListener('mousedown', outside, true);
          }
        };
        setTimeout(() => document.addEventListener('mousedown', outside, true), 0);

        $('.c2p-sub-local', menu).addEventListener('click', () => {
          closeSubMenu();
          pickLocalSub();
        });

        try {
          const subs = await Sub.listAll(this.item);
          const box = $('.c2p-sub-list', menu);
          if (!box) return;
          box.innerHTML = '';

          if (!subs.length) {
            box.innerHTML = '<div class="c2p-sub-tip">这个文件夹里没有字幕文件</div>';
            return;
          }

          subs.forEach((s) => {
            const b = document.createElement('button');
            b.className = 'c2p-sub-item';
            b.type = 'button';
            b.textContent = s.name;
            b.title = s.name;
            b.addEventListener('click', async () => {
              closeSubMenu();
              try {
                Toast.show('加载 ' + s.name + '…', 800);
                const text = await Sub.load(this.item, s);
                Sub.attach(v, Sub.toVtt(text), s.name);
                subBtn.classList.add('on');
                Toast.show('已加载 ' + s.name, 1200);
              } catch (err) {
                Toast.show('字幕加载失败：' + err.message, 2000);
              }
            });
            box.appendChild(b);
          });
        } catch (err) {
          const box = $('.c2p-sub-list', menu);
          if (box) box.innerHTML = '<div class="c2p-sub-tip">读取失败：' + err.message + '</div>';
        }
      };

      subBtn.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        openSubMenu();
      });

      // 双击标题栏：窗口 / 全屏互换
      $('.c2p-pv-hd', el).addEventListener('dblclick', (e) => {
        if (e.target.closest('button')) return;
        const mode = Store.settings.pvMode || 'full';
        if (mode === 'mini') this.setPvMode('window');
        else this.togglePvWindow();
      });

      // 窗口模式下按住画面也能拖动窗口（移动超过 5px 才算拖）
      v.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        if ((Store.settings.pvMode || 'full') !== 'window') return;

        const rect = el.getBoundingClientRect();
        const sx = e.clientX;
        const sy = e.clientY;
        const x0 = rect.left;
        const y0 = rect.top;
        let moved = false;

        const move = (ev) => {
          if (!moved && Math.abs(ev.clientX - sx) < 5 && Math.abs(ev.clientY - sy) < 5) return;
          moved = true;
          el.style.cursor = 'grabbing';
          const nx = clamp(x0 + ev.clientX - sx, 80 - rect.width, innerWidth - 80);
          const ny = clamp(y0 + ev.clientY - sy, 0, innerHeight - 40);
          el.style.left = Math.round(nx) + 'px';
          el.style.top = Math.round(ny) + 'px';
        };
        const up = () => {
          document.removeEventListener('mousemove', move);
          document.removeEventListener('mouseup', up);
          el.style.cursor = '';
          if (moved) {
            const r2 = el.getBoundingClientRect();
            Store.settings.pvRect = {
              x: Math.round(r2.left), y: Math.round(r2.top),
              w: Math.round(r2.width), h: Math.round(r2.height)
            };
            Store.saveSettings();
          }
        };
        document.addEventListener('mousemove', move);
        document.addEventListener('mouseup', up);
      });

      // 双击画面暂停 / 继续
      v.addEventListener('dblclick', () => this.toggle());
      // 快退/快进按钮：两段式。
      // 0~0.5 秒松手 = ±10 秒（图标 >> 不变）；
      // 按住 0.5 秒 = 图标切 >| 且圆环开始走 1 秒；
      // 圆环走满（累计 1.5 秒）= 自动跳上一集/下一集；
      // 0.5~1.5 秒之间松手 = 取消，恢复 >> 图标（不跳集也不 ±10）
      $$('.c2p-pv-seek', el).forEach((btn) => {
        const dir = +btn.dataset.dir || 1;
        let stage1 = null; // 0.5 秒计时（切图标 + 开圆环）
        let stage2 = null; // 1 秒计时（跳集）
        let holding = false;

        const reset = () => {
          clearTimeout(stage1);
          clearTimeout(stage2);
          stage1 = stage2 = null;
          holding = false;
          btn.classList.remove('holding');
        };

        btn.addEventListener('pointerdown', (e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          reset();
          stage1 = setTimeout(() => {
            holding = true;
            btn.classList.add('holding'); // 图标 >> → >|，圆环开始走 1 秒
            stage2 = setTimeout(() => {
              reset();
              btn.classList.add('done');
              setTimeout(() => btn.classList.remove('done'), 400);
              this.step(dir);
            }, 1000);
          }, 500);
        });

        btn.addEventListener('pointerup', () => {
          const shortPress = !!stage1 && !holding; // 0~0.5 秒
          reset();
          if (shortPress) this.seekBy(dir * 10);
          // holding 中松手：取消，恢复 >>（什么都不做）
        });

        btn.addEventListener('pointerleave', reset);
        btn.addEventListener('pointercancel', reset);
      });
      $('.c2p-pv-fs', el).addEventListener('click', () => this.togglePvWindow());
      $('.c2p-pv-win', el).addEventListener('click', () => this.togglePvWindow());
      $('.c2p-pv-op', el).addEventListener('click', () => this.cyclePvOpacity());
      $('.c2p-pv-min', el).addEventListener('click', () => this.setPvMode('mini'));

      // 最小化状态下点标题栏直接恢复成窗口
      $('.c2p-pv-hd', el).addEventListener('click', (e) => {
        if ((Store.settings.pvMode || 'full') !== 'mini') return;
        if (e.target.closest('button')) return;
        this.setPvMode('window');
      });

      // 窗口模式下拖标题栏移动
      $('.c2p-pv-hd', el).addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        if ((Store.settings.pvMode || 'full') !== 'window') return;
        if (e.target.closest('button')) return;
        e.preventDefault();

        const rect = el.getBoundingClientRect();
        const sx = e.clientX;
        const sy = e.clientY;
        const x0 = rect.left;
        const y0 = rect.top;

        const move = (ev) => {
          const nx = clamp(x0 + ev.clientX - sx, 80 - rect.width, innerWidth - 80);
          const ny = clamp(y0 + ev.clientY - sy, 0, innerHeight - 40);
          el.style.left = Math.round(nx) + 'px';
          el.style.top = Math.round(ny) + 'px';
        };
        const up = () => {
          document.removeEventListener('mousemove', move);
          document.removeEventListener('mouseup', up);
          const r2 = el.getBoundingClientRect();
          Store.settings.pvRect = {
            x: Math.round(r2.left), y: Math.round(r2.top),
            w: Math.round(r2.width), h: Math.round(r2.height)
          };
          Store.saveSettings();
        };
        document.addEventListener('mousemove', move);
        document.addEventListener('mouseup', up);
      });

      // 右下角拖拽调整窗口大小
      $('.c2p-pv-grip', el).addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();

        const rect = el.getBoundingClientRect();
        const sx = e.clientX;
        const sy = e.clientY;
        const w0 = rect.width;
        const h0 = rect.height;

        const move = (ev) => {
          const w = clamp(w0 + ev.clientX - sx, 380, innerWidth - rect.left - 8);
          const h = clamp(h0 + ev.clientY - sy, 260, innerHeight - rect.top - 8);
          el.style.width = Math.round(w) + 'px';
          el.style.height = Math.round(h) + 'px';
        };
        const up = () => {
          document.removeEventListener('mousemove', move);
          document.removeEventListener('mouseup', up);
          const r2 = el.getBoundingClientRect();
          Store.settings.pvRect = {
            x: Math.round(r2.left), y: Math.round(r2.top),
            w: Math.round(r2.width), h: Math.round(r2.height)
          };
          Store.saveSettings();
        };
        document.addEventListener('mousemove', move);
        document.addEventListener('mouseup', up);
      });

      const track = $('.c2p-pv-track', el);
      // 进度条：pointer events（鼠标/触屏/触控笔通吃）。拖动时只预览（填充条+时间跟随
      // 手指，视频不实际跳），松手才 seek——网络流实时 seek 会卡顿跳帧。
      // 书签刻度（c2p-pv-mark）自身有点击行为，不触发拖动
      this._scrubbing = false;
      const previewAt = (clientX) => {
        const r = track.getBoundingClientRect();
        return clamp((clientX - r.left) / (r.width || 1), 0, 1);
      };
      track.addEventListener('pointerdown', (e) => {
        if (e.target.classList.contains('c2p-pv-mark')) return;
        if (!v.duration) return;
        e.preventDefault();
        this._scrubbing = true;
        track.classList.add('scrub');
        this.paintScrub(previewAt(e.clientX));
        try { track.setPointerCapture(e.pointerId); } catch (err) { /* 老浏览器不支持就随它 */ }
        const move = (ev) => this.paintScrub(previewAt(ev.clientX));
        const up = (ev) => {
          this._scrubbing = false;
          track.classList.remove('scrub');
          try { track.releasePointerCapture(e.pointerId); } catch (err) { /* 同上 */ }
          track.removeEventListener('pointermove', move);
          track.removeEventListener('pointerup', up);
          track.removeEventListener('pointercancel', up);
          if (v.duration) v.currentTime = previewAt(ev.clientX) * v.duration;
          this.paintTime();
        };
        track.addEventListener('pointermove', move);
        track.addEventListener('pointerup', up);
        track.addEventListener('pointercancel', up);
      });

      v.addEventListener('timeupdate', () => this.paintTime());
      v.addEventListener('progress', () => this.paintBuf());
      v.addEventListener('durationchange', () => { this.paintTime(); this.paintMarks(); });
      v.addEventListener('ended', () => {
        const m = Store.settings.loopMode || 'off';
        if (m === 'one') {
          v.currentTime = 0;
          v.play().catch(() => {});
          return;
        }
        const total = (this.list && this.list.items.length) || 0;
        const next = this.index + 1;
        if (next >= total) {
          if (m === 'all') { this.load(0); return; }
          Toast.show('已是最后一集', 1000);
          return;
        }
        this.step(1);
      });
      v.addEventListener('play', () => el.classList.add('playing'));
      v.addEventListener('pause', () => el.classList.remove('playing'));

      el.addEventListener('mousemove', () => this.wake());
      el.addEventListener('click', () => this.wake());

      this.onKey = (e) => {
        if (!this.isOpen) return;
        const tag = (e.target.tagName || '').toLowerCase();
        if (tag === 'input' || tag === 'textarea' || e.target.isContentEditable) return;

        if (e.key === ' ') { e.preventDefault(); this.toggle(); }
        else if (e.key === 'Escape') { e.preventDefault(); this.close(); }
        else if (e.key === 'b' || e.key === 'B') { e.preventDefault(); this.addMark(); }
        else if (e.key === 'n' || e.key === 'N') { e.preventDefault(); this.jump(1); }
        else if (e.key === 'p' || e.key === 'P') { e.preventDefault(); this.jump(-1); }
        else if (e.key === 'ArrowRight') { e.preventDefault(); this.seekBy(5); }
        else if (e.key === 'ArrowLeft') { e.preventDefault(); this.seekBy(-5); }
      };
      document.addEventListener('keydown', this.onKey);
    },

    async open(list, index, seek) {
      this.build();
      this.list = list;
      this.isOpen = true;
      this.el.classList.add('on');
      this.applyPvRect();
      this.wake();
      await this.load(index || 0, seek);
    },

    defaultPvRect() {
      const w = Math.min(900, Math.max(420, Math.round(innerWidth * 0.6)));
      const h = Math.min(innerHeight - 80, Math.round(w * 9 / 16) + 96);
      return { x: Math.round((innerWidth - w) / 2), y: Math.round((innerHeight - h) / 2), w, h };
    },

    // 三种形态：full（铺满）/ window（悬浮窗口）/ mini（只剩标题栏）
    applyPvRect() {
      const el = this.el;
      if (!el) return;

      const mode = Store.settings.pvMode || 'full';
      el.classList.toggle('c2p-pv-small', mode === 'window');
      el.classList.toggle('c2p-pv-mini', mode === 'mini');

      if (mode === 'mini') {
        el.style.left = 'auto';
        el.style.top = 'auto';
        el.style.right = '16px';
        el.style.bottom = '66px';
        el.style.width = '300px';
        el.style.height = '44px';
        return;
      }

      if (mode === 'window') {
        const r = Store.settings.pvRect || this.defaultPvRect();
        el.style.left = Math.round(r.x) + 'px';
        el.style.top = Math.round(r.y) + 'px';
        el.style.width = Math.round(r.w) + 'px';
        el.style.height = Math.round(r.h) + 'px';
        el.style.right = 'auto';
        el.style.bottom = 'auto';
        el.style.opacity = Store.settings.pvOpacity == null ? 1 : Store.settings.pvOpacity;
        return;
      }

      el.style.left = '0';
      el.style.top = '0';
      el.style.right = '0';
      el.style.bottom = '0';
      el.style.width = '';
      el.style.height = '';
      el.style.opacity = '1';
    },

    setPvMode(mode) {
      Store.settings.pvMode = mode;
      if (mode === 'window' && !Store.settings.pvRect) Store.settings.pvRect = this.defaultPvRect();
      Store.saveSettings();
      this.applyPvRect();
    },

    togglePvWindow() {
      const mode = Store.settings.pvMode || 'full';
      this.setPvMode(mode === 'full' ? 'window' : 'full');
    },

    cyclePvOpacity() {
      if ((Store.settings.pvMode || 'full') !== 'window') {
        Toast.show('透明度只在窗口模式下可调');
        return;
      }
      const seq = [1, 0.88, 0.75, 0.6];
      const cur = Store.settings.pvOpacity == null ? 1 : Store.settings.pvOpacity;
      const i = seq.findIndex((v) => Math.abs(v - cur) < 0.02);
      const next = seq[(i + 1) % seq.length];
      Store.settings.pvOpacity = next;
      Store.saveSettings();
      this.el.style.opacity = next;
      Toast.show('不透明度 ' + Math.round(next * 100) + '%', 900);
    },

    close() {
      this.isOpen = false;
      this.el.classList.remove('on');
      this.video.pause();
      this.video.removeAttribute('src');
      this.video.load();
      this.saveProgress();
    },

    saveProgress() {
      if (this.item) {
        this.item.progress = Math.floor(this.video.currentTime || 0);
        if (this.list) Store.putList(this.list);
      }
    },

    async load(i, seek) {
      const list = this.list;
      if (!list || !list.items.length) return;

      // 换片前先把当前这条的进度存下来
      if (this.item && this.video && this.video.duration) {
        const d = this.video.duration;
        const cur = this.video.currentTime || 0;
        this.item.progress = cur > d - 60 ? 0 : Math.floor(cur);
        Store.putList(list);
      }

      this.index = clamp(i, 0, list.items.length - 1);
      const item = list.items[this.index];
      this.item = item;

      $('.c2p-pv-tt', this.el).textContent =
        (item.title || item.rel) + '  ·  ' + (this.index + 1) + ' / ' + list.items.length;
      $('.c2p-pv-marks', this.el).innerHTML = '';
      $('.c2p-pv-prog', this.el).style.width = '0%';
      $('.c2p-pv-buf', this.el).style.width = '0%';

      let cached = this.urlCache[item.id];
      if (cached && Date.now() - cached.t > 5 * 60 * 1000) cached = null;

      let url = cached ? cached.url : '';
      if (!url) {
        try {
          $('.c2p-pv-tip', this.el).textContent = '解析直链…';
          url = await GRPC.directUrl(item);
          this.urlCache[item.id] = { url, t: Date.now() };
          $('.c2p-pv-tip', this.el).textContent = '';
        } catch (e) {
          $('.c2p-pv-tip', this.el).textContent = '播不了：' + e.message;
          return;
        }
      }

      const resume = item.progress || 0;
      this.video.playbackRate = Store.settings.playbackRate || 1;
      // 换集时清掉上一集的字幕
      Sub.clear();
      const sb = $('.c2p-pv-sub', this.el);
      if (sb) sb.classList.remove('on');
      this.video.addEventListener('loadedmetadata', () => {
        this.paintMarks();
        if (seek) {
          // 显式跳转（点书签）：无条件生效
          if (seek < (this.video.duration || 0) - 2) this.video.currentTime = seek;
        } else if (resume > 60) {
          // 续播：给选择，不打断播放
          ResumeTip.show(resume, () => { this.video.currentTime = resume; });
        }
      }, { once: true });

      // 直链 404 兜底：不同版本 CD2 的代理流路径段大小写不一致（1.1.3 的 viewer 用
      // /False/，1.2.x 用 /false/），video 报错时互换大小写再试一次
      this.video.addEventListener('error', () => {
        const cur = this.video.src || '';
        const flipped = /\/false\//i.test(cur)
          ? cur.replace(/\/false\//i, (s) => (s === '/false/' ? '/False/' : '/false/'))
          : '';
        if (!flipped || flipped === cur || this._flipTried) return;
        this._flipTried = true;
        console.warn('[CD2PL·M] 直链加载失败，尝试互换 false/False 大小写重试');
        this.video.src = flipped;
        try { this.video.play(); } catch (e) { /* 自动播放被拦就算了 */ }
      }, { once: true });

      this._flipTried = false;
      this.video.src = url;
      try { await this.video.play(); } catch (e) { /* 浏览器可能拦截自动播放 */ }
    },

    // 音量图标档位：0=静音（斜线），1/2/3=波纹一条/两条半/两条全显
    paintVolIcon() {
      const box = this.el && $('.c2p-pv-volbox', this.el);
      if (!box || !this.video) return;
      const v0 = this.video.volume;
      box.dataset.v = v0 === 0 ? '0' : v0 < 0.33 ? '1' : v0 < 0.66 ? '2' : '3';
    },

    // 音量柱状图闪现 1.2 秒（滚轮/滑条调音量时的反馈；hover 也会常显）
    flashVolbar() {
      const box = this.el && $('.c2p-pv-volbox', this.el);
      if (!box) return;
      box.classList.add('flash');
      clearTimeout(this._volFlash);
      this._volFlash = setTimeout(() => box.classList.remove('flash'), 1200);
    },

    // 拖动预览：填充条指到比例 p，时间显示目标值（橙色高亮），视频不实际跳
    paintScrub(p) {
      if (!this.video) return;
      $('.c2p-pv-prog', this.el).style.width = (p * 100) + '%';
      const track = $('.c2p-pv-track', this.el);
      if (track) track.style.setProperty('--c2p-scrub-x', (p * 100) + '%');
      const d = this.video.duration || 0;
      const t = $('.c2p-pv-time', this.el);
      t.textContent = fmtTime(p * d) + ' / ' + fmtTime(d);
      t.classList.add('scrubbing');
    },

    paintTime() {
      if (this._scrubbing) return; // 拖动预览中，不被 timeupdate 覆盖
      const v = this.video;
      const d = v.duration || 0;
      const t = $('.c2p-pv-time', this.el);
      t.textContent = fmtTime(v.currentTime) + ' / ' + fmtTime(d);
      t.classList.remove('scrubbing');
      $('.c2p-pv-prog', this.el).style.width = (d ? clamp(v.currentTime / d, 0, 1) * 100 : 0) + '%';
      const track = $('.c2p-pv-track', this.el);
      if (track) track.style.setProperty('--c2p-scrub-x', (d ? clamp(v.currentTime / d, 0, 1) * 100 : 0) + '%');

      const now = Date.now();
      if (this.item && now - this.saveTick > 5000) {
        this.saveTick = now;
        this.item.progress = Math.floor(v.currentTime || 0);
        this.item.duration = Math.round(d || 0);
        if (this.list) Store.putList(this.list);
      }
    },

    paintBuf() {
      const v = this.video;
      const d = v.duration || 0;
      if (!d || !v.buffered.length) return;
      const end = v.buffered.end(v.buffered.length - 1);
      $('.c2p-pv-buf', this.el).style.width = clamp(end / d, 0, 1) * 100 + '%';
    },

    paintMarks() {
      const box = $('.c2p-pv-marks', this.el);
      if (!box) return;
      box.innerHTML = '';
      if (!this.item) return;

      const dur = this.video.duration || this.item.duration || 0;
      (this.item.bookmarks || []).forEach((b) => {
        const el = document.createElement('i');
        el.className = 'c2p-pv-mark';
        el.style.left = (dur ? clamp(b.t / dur, 0, 1) * 100 : 0) + '%';
        el.title = fmtTime(b.t) + (b.label ? '  ' + b.label : '') + (b.note ? '  · ' + b.note : '');
        el.addEventListener('mousedown', (e) => e.stopPropagation());
        el.addEventListener('click', (e) => {
          e.stopPropagation();
          this.video.currentTime = b.t;
        });
        // 右键直接改这条书签
        el.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          e.stopPropagation();
          BmEditor.show({
            b,
            item: this.item,
            list: this.list,
            anchorEl: el,
            onDone: () => { this.paintMarks(); UI.renderMarks(); UI.renderLists(); }
          });
        });
        box.appendChild(el);
      });
    },

    toggle() {
      if (this.video.paused) this.video.play().catch(() => {});
      else this.video.pause();
    },

    seekBy(s) {
      if (!this.video.duration) return;
      this.video.currentTime = clamp(this.video.currentTime + s, 0, this.video.duration);
      Toast.show((s > 0 ? '快进 ' : '快退 ') + Math.abs(s) + ' 秒', 900);
    },

    step(dir) {
      const next = this.index + dir;
      if (!this.list || next < 0 || next >= this.list.items.length) {
        Toast.show(dir > 0 ? '已经是最后一个' : '已经是第一个');
        return;
      }
      this.saveProgress();
      this.load(next);
    },

    jump(dir) {
      const marks = (this.item && this.item.bookmarks ? this.item.bookmarks.slice() : [])
        .sort((a, b) => a.t - b.t);
      if (!marks.length) { Toast.show('这一集还没有书签'); return; }

      const cur = this.video.currentTime;
      const t = dir > 0
        ? marks.find((b) => b.t > cur + 1)
        : marks.slice().reverse().find((b) => b.t < cur - 1);
      if (t) this.video.currentTime = t.t;
    },

    addMark() {
      if (!this.item) { Toast.show('当前没有可加书签的视频'); return; }

      // 单文件临时播放时：先把条目并入当前选中的列表，再往那上面打书签
      if (this.list && this.list.id === '__single') {
        const target = Store.active;
        if (!target) {
          Toast.show('请先在「列表」页选一个列表');
          return;
        }

        const full = joinMount(this.item.mount, this.item.rel);
        let hit = target.items.find((x) => joinMount(x.mount, x.rel) === full);

        if (!hit) {
          hit = {
            id: uid(),
            mount: this.item.mount,
            rel: this.item.rel,
            title: this.item.title,
            size: this.item.size || 0,
            duration: this.video.duration || 0,
            progress: Math.floor(this.video.currentTime || 0),
            bookmarks: (this.item.bookmarks || []).slice()
          };
          target.items.push(hit);
          Toast.show('已加入「' + target.name + '」', 1400);
        } else {
          // 列表里已经有了：把临时书签并过去，按秒去重
          hit.bookmarks = hit.bookmarks || [];
          const have = new Set(hit.bookmarks.map((x) => Math.round(x.t)));
          (this.item.bookmarks || []).forEach((x) => {
            if (!have.has(Math.round(x.t))) hit.bookmarks.push(x);
          });
        }

        Store.putList(target);
        this.list = target;
        this.item = hit;
        this.index = Math.max(0, target.items.indexOf(hit));
        UI.renderLists();
      }

      const t = Math.floor(this.video.currentTime || 0);
      const b = { id: uid(), t, label: fmtTime(t), note: '', color: '' };
      this.item.bookmarks = this.item.bookmarks || [];
      this.item.bookmarks.push(b);
      if (this.list) Store.putList(this.list);
      this.paintMarks();
      UI.renderMarks();
      Toast.show('已加书签 ' + fmtTime(t));
    },

    wake() {
      if (!this.el) return;
      this.el.classList.remove('c2p-pv-idle');
      clearTimeout(this.hideTimer);
      this.hideTimer = setTimeout(() => {
        if (this.isOpen && !this.video.paused) this.el.classList.add('c2p-pv-idle');
      }, 3000);
    }
  };

  /* ==================================================================
   * 8. 模板
   * ================================================================== */
  const TEMPLATE = `
<button class="c2p-fab" type="button" title="播放列表与书签（Ctrl+L）｜可拖动">📕 书签</button>
<aside class="c2p-drawer">
  <div class="c2p-grip" title="拖动调整大小"></div>
  <header class="c2p-hd">
    <span class="c2p-title">播放列表</span>
    <button class="c2p-pin" type="button" title="钉住">钉</button>
    <button class="c2p-x" type="button" title="关闭">×</button>
  </header>
  <label class="c2p-topbar" title="勾选：点列表/书签用内置播放器（脚本自带的简易播放器，直接拉起、不刷新页面，跨目录也一样；浏览器放不了的格式不支持）。
不勾：交给 CD2 自带播放器（支持全部格式和字幕/音轨），换目录时地址栏会跟着走，方便看文件在哪个目录；新版界面播放器开着时还能跨目录直接换片不刷新。

令牌全自动使用网页登录状态，无需配置任何东西。文件行上绿色 ▶ = 内置播放器，蓝色 ⏵ = CD2 播放器，两者书签通用。">
    <input type="checkbox" class="c2p-use-pv"> 点击列表/书签用<b>内置播放器</b>
  </label>
  <div class="c2p-tabs">
    <button data-tab="lists" class="on" type="button">列表</button>
    <button data-tab="export" type="button">导出</button>
  </div>
  <div class="c2p-body">

    <section class="c2p-pane on" data-pane="lists">
      <div class="c2p-listpick">
        <select class="c2p-sel"></select>
        <button class="c2p-new" type="button" title="新建列表">＋</button>
        <button class="c2p-rename" type="button" title="重命名">改</button>
        <button class="c2p-del-list" type="button" title="删除列表">删</button>
      </div>
      <label class="c2p-only-bm-row" title="只显示带书签的条目">
        <input type="checkbox" class="c2p-only-bm"> 只看有书签的
      </label>
      <div class="c2p-items"></div>
      <div class="c2p-bulk">
        <div class="c2p-bulk-row">
          <input class="c2p-find" placeholder="原前缀，如 /115网盘">
          <input class="c2p-repl" placeholder="替换为">
          <button class="c2p-replace" type="button">替换</button>
        </div>
        <div class="c2p-bulk-row">
          <button class="c2p-add-sel" type="button">加入勾选的文件</button>
          <button class="c2p-bulk-del" type="button">删除选中</button>
        </div>
        <div class="c2p-bulk-row">
          <button class="c2p-check-all" type="button">检测全部</button>
          <button class="c2p-clean-bad" type="button">清理失效</button>
          <span class="c2p-check-info"></span>
        </div>
        <div class="c2p-bulk-row">
          <span class="c2p-hint">勾选条目可批量操作；未勾选时替换作用于全部</span>
        </div>
      </div>
    </section>

    <section class="c2p-pane" data-pane="export">
      <div class="c2p-field">
        <label class="c2p-lbl">界面外观</label>
        <div class="c2p-btnrow" style="margin-bottom:6px">
          <label class="c2p-tpl"><input type="radio" name="c2p-ui-theme" value="auto" checked> 跟随 CD2</label>
          <label class="c2p-tpl"><input type="radio" name="c2p-ui-theme" value="light"> 亮色</label>
          <label class="c2p-tpl"><input type="radio" name="c2p-ui-theme" value="dark"> 暗色</label>
        </div>
        <div class="c2p-bulk-row" style="margin-bottom:0">
          <span style="white-space:nowrap;font-size:12px;color:var(--c2p-sub)">透明度</span>
          <input type="range" class="c2p-ui-opacity" min="0.2" max="1" step="0.05" style="flex:1">
          <span class="c2p-ui-opacity-val" style="font-size:11px;color:var(--c2p-sub);width:34px;text-align:right">100%</span>
        </div>
        <div class="c2p-tip">改的是本抽屉的外观（背景/文字/边框），立即生效；文字不跟着变透明，始终可读。</div>
      </div>
      <div class="c2p-field">
        <label class="c2p-tpl"><input type="radio" name="c2p-tpl" value="dav" checked> 局域网 WebDAV（MX / VLC / PotPlayer）</label>
        <label class="c2p-tpl"><input type="radio" name="c2p-tpl" value="local"> 本机挂载路径</label>
      </div>
      <div class="c2p-field c2p-dav-row">
        <label class="c2p-lbl">WebDAV 根地址</label>
        <input class="c2p-dav-base" spellcheck="false">
        <div class="c2p-btnrow" style="margin-top:6px">
          <button class="c2p-dav-reset" type="button">用当前页面地址</button>
        </div>
        <div class="c2p-tip">手机播放要把 localhost 换成局域网 IP，端口与本页一致。</div>
      </div>
      <div class="c2p-field c2p-local-row"></div>
      <div class="c2p-field">
        <label class="c2p-lbl">首条预览</label>
        <div class="c2p-preview"></div>
      </div>
      <div class="c2p-field">
        <button class="c2p-check" type="button">检测首个链接</button>
        <div class="c2p-check-result"></div>
      </div>
      <div class="c2p-field c2p-bm-chapter-row">
        <label class="c2p-cb"><input type="checkbox" class="c2p-bm-chapter"> 把书签导出成 VLC 章节（#EXTVLCOPT:start-time）</label>
      </div>
      <div class="c2p-field">
        <label class="c2p-cb"><input type="checkbox" class="c2p-exp-valid"> 导出 m3u 时只包含检测有效的条目</label>
      </div>
      <div class="c2p-field">
        <label class="c2p-lbl">播放列表文件</label>
        <button class="c2p-export-m3u" type="button">导出 m3u</button>
      </div>
      <div class="c2p-field">
        <label class="c2p-lbl">数据备份 · 可跨机器迁移</label>
        <button class="c2p-exp-all" type="button">导出全部</button>
        <button class="c2p-exp-one" type="button">导出此列表</button>
        <label class="c2p-import"><input type="file" class="c2p-import-json" accept=".json" hidden>导入…</label>
        <div class="c2p-tip">同名列表自动合并，书签按时间点去重，进度不同步，界面设置会一起带过去。令牌不导出。</div>
      </div>
    </section>

  </div>
  <footer class="c2p-ft">
    <span class="c2p-status">读取中…</span>
    <span class="c2p-keys">Ctrl+L · B · [ / ]</span>
  </footer>
</aside>
`;

  /* ==================================================================
   * 9. 样式
   * ================================================================== */
  const STYLE = `
/* 浮层容器：尺寸归零、不拦事件，避免被宿主页面的通用规则撑开变成一块挡板 */
.c2p-root{
position:static!important;width:0!important;height:0!important;
margin:0!important;padding:0!important;border:0!important;
overflow:visible!important;pointer-events:none!important;background:none!important;
--c2p-bg:var(--bg-secondary,#f8f9fa);--c2p-fg:var(--text-primary,#212529);
--c2p-sub:var(--text-secondary,#595f66);--c2p-bd:var(--border,#dee2e6);
--c2p-hl:var(--primary,#0d6efd);--c2p-soft:var(--bg-tertiary,#e9ecef);}
.c2p-root > *{pointer-events:auto;}

/* CD2 3.2.x 把文件卡片文字恒定设成白色（它假设卡片底色是黑的），
   但实际底色是浅灰 —— 让文字跟随主题色，避免白字贴浅底看不见 */
[role="button"][aria-label^="Open "]{color:var(--text-primary,#212529)!important;}
.c2p-root.c2p-dark{
--c2p-bg:var(--bg-secondary,#1C1C1E);--c2p-fg:var(--text-primary,#f8f9fa);
--c2p-sub:var(--text-secondary,#98989F);--c2p-bd:var(--border,#38383A);
--c2p-hl:var(--primary,#4dabf7);--c2p-soft:var(--bg-tertiary,#2C2C2E);}
.c2p-root *{box-sizing:border-box;}
.c2p-root{font:13px/1.5 -apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;color:var(--c2p-fg);}

.c2p-fab{position:fixed;right:16px;bottom:66px;z-index:2147482940;height:34px;padding:0 13px;border-radius:17px;
cursor:grab;
border:.5px solid var(--c2p-bd);background:var(--c2p-bg);color:var(--c2p-fg);cursor:pointer;font-size:13px;
opacity:.55;transition:opacity .15s;}
.c2p-fab:hover{opacity:1;}

.c2p-drawer{position:fixed;z-index:2147482950;background:var(--c2p-bg);min-width:280px;
border:.5px solid var(--c2p-bd);border-radius:10px;display:flex;flex-direction:column;
box-shadow:0 10px 34px rgba(0,0,0,.26);overflow:hidden;
opacity:0;visibility:hidden;transition:opacity .16s ease;}
.c2p-open .c2p-drawer{opacity:1;visibility:visible;}
.c2p-hd{cursor:move;}
/* 顶部内置播放器开关（页签上方，全局可见） */
.c2p-topbar{display:flex!important;align-items:center;gap:6px;padding:7px 12px 6px;
border-bottom:.5px solid var(--c2p-bd);font-size:12px;color:var(--c2p-fg);
cursor:pointer;user-select:none;}
.c2p-topbar input{margin:0;accent-color:var(--c2p-hl);flex:none;}
.c2p-topbar b{font-weight:600;}
.c2p-grip{position:absolute;right:0;bottom:0;width:16px;height:16px;cursor:nwse-resize;z-index:4;}
.c2p-grip::after{content:"";position:absolute;right:3px;bottom:3px;width:7px;height:7px;
border-right:2px solid var(--c2p-sub);border-bottom:2px solid var(--c2p-sub);opacity:.55;}
.c2p-resizing{user-select:none;cursor:nwse-resize;}
.c2p-resizing .c2p-drawer{transition:none;}

.c2p-hd{display:flex;align-items:center;gap:6px;padding:12px 14px;border-bottom:.5px solid var(--c2p-bd);}
.c2p-title{font-weight:500;font-size:14px;flex:1;}
.c2p-hd button{height:24px;min-width:24px;padding:0 8px;border:.5px solid var(--c2p-bd);border-radius:6px;
background:transparent;color:var(--c2p-sub);font-size:12px;cursor:pointer;}
.c2p-hd button:hover{color:var(--c2p-fg);}

.c2p-tabs{display:grid!important;grid-auto-flow:column!important;grid-auto-columns:1fr!important;
width:100%!important;align-self:stretch!important;box-sizing:border-box;
gap:0;border-bottom:.5px solid var(--c2p-bd);padding:0 8px;overflow:hidden;}
.c2p-tabs button{display:block!important;width:100%!important;min-width:0;height:34px;border:0;background:transparent;
color:var(--c2p-sub)!important;font-size:13px;white-space:nowrap;font-family:inherit;
border-radius:0;cursor:pointer;position:relative;
border-bottom:2px solid transparent;}
.c2p-tabs button.on{color:var(--c2p-fg)!important;border-bottom-color:var(--c2p-hl);font-weight:500;}

.c2p-body{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;}
.c2p-pane{display:none;padding:12px 14px 20px;}
.c2p-pane.on{display:block;}

.c2p-listpick{display:flex;gap:6px;margin-bottom:10px;}
.c2p-sel{flex:1;height:28px;border:.5px solid var(--c2p-bd);border-radius:6px;background:var(--c2p-bg);
color:var(--c2p-fg);font-size:12px;padding:0 6px;}
.c2p-listpick button{height:28px;padding:0 8px;border:.5px solid var(--c2p-bd);border-radius:6px;
background:transparent;color:var(--c2p-sub);font-size:12px;cursor:pointer;}
.c2p-listpick button:hover{color:var(--c2p-fg);border-color:var(--c2p-hl);}

.c2p-items{display:flex;flex-direction:column;gap:2px;}
.c2p-item{display:flex;align-items:center;gap:8px;padding:7px 8px;border-radius:7px;cursor:pointer;
border:.5px solid transparent;}
.c2p-item:hover{background:var(--c2p-soft);}
.c2p-item.sel{background:var(--c2p-soft);border-color:var(--c2p-hl);}
.c2p-item.dragging{opacity:.4;}
.c2p-item.drop-before{border-top-color:var(--c2p-hl);}
.c2p-item.drop-after{border-bottom-color:var(--c2p-hl);}
.c2p-item-drag{color:var(--c2p-sub);font-size:12px;cursor:grab;user-select:none;}
.c2p-item-cb{width:13px;height:13px;margin:0;flex:0 0 auto;cursor:pointer;accent-color:var(--c2p-hl);}
.c2p-item-main{flex:1;min-width:0;}
.c2p-item-title{font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.c2p-item-sub{font-size:11px;color:var(--c2p-sub);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.c2p-item-badge{font-size:11px;color:var(--c2p-sub);white-space:nowrap;}
.c2p-dot{display:inline-block;width:6px;height:6px;border-radius:50%;margin-right:5px;
vertical-align:middle;position:relative;top:-1px;}
.c2p-dot-ok{background:#22c55e;}
.c2p-dot-bad{background:#ef4444;}
.c2p-dot-auth,.c2p-dot-unknown{background:#9ca3af;}
.c2p-item.is-bad .c2p-item-title{text-decoration:line-through;opacity:.55;}
.c2p-check-info{font-size:11px;color:var(--c2p-sub);}
.c2p-item-btn{width:20px;height:20px;border:0;background:transparent;color:var(--c2p-sub);
cursor:pointer;border-radius:4px;font-size:14px;line-height:1;flex:0 0 auto;}
.c2p-item-btn:hover{background:var(--c2p-soft);color:var(--c2p-fg);}
/* 书签展开钮（有书签的条目行尾）与展开态 */
.c2p-item-bm{width:auto;padding:0 7px;height:20px;font-size:11px;border-radius:10px;
border:.5px solid var(--c2p-bd);color:var(--c2p-sub);cursor:pointer;background:transparent;
white-space:nowrap;flex:0 0 auto;}
.c2p-item-bm:hover{color:var(--c2p-fg);border-color:var(--c2p-hl);}
.c2p-item-bm.on{color:var(--c2p-hl);border-color:var(--c2p-hl);}
.c2p-item.bm-open{background:var(--c2p-soft);}
/* 条目备注（内联小字） */
.c2p-item-note{color:var(--c2p-sub);font-size:11px;margin-left:5px;}
/* 展开的书签子列表 */
.c2p-bms{margin:-2px 0 4px 30px;padding:3px 6px;border-left:2px solid var(--c2p-hl);
display:flex;flex-direction:column;gap:1px;background:var(--c2p-soft);border-radius:0 6px 6px 0;}
.c2p-bms-row{display:flex;gap:7px;align-items:center;padding:4px 5px;border-radius:5px;
cursor:pointer;font-size:12px;}
.c2p-bms-row:hover{background:var(--c2p-bg);}
.c2p-bms-t{color:var(--c2p-hl);font-variant-numeric:tabular-nums;white-space:nowrap;font-size:11.5px;}
.c2p-bms-l{flex:0 1 auto;max-width:100px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.c2p-bms-n{flex:1;color:var(--c2p-sub);font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.c2p-bms-x{width:18px;height:18px;border:0;background:transparent;color:var(--c2p-sub);
cursor:pointer;font-size:13px;flex:0 0 auto;}
.c2p-bms-x:hover{color:#d33;}
/* 只看有书签的过滤行 */
.c2p-only-bm-row{display:flex;align-items:center;gap:6px;padding:2px 4px 8px;
font-size:11.5px;color:var(--c2p-sub);cursor:pointer;user-select:none;}
.c2p-only-bm-row input{margin:0;accent-color:var(--c2p-hl);width:12px;height:12px;}
/* 条目编辑器（ItemEditor，复用 BmEditor 面板样式） */
.c2p-ie{width:320px;}
.c2p-ie .c2p-bm-etime{flex:0 0 auto;width:42px;}
.c2p-ie-alias{flex:1;min-width:0;height:24px;border:.5px solid var(--c2p-bd);border-radius:5px;
background:var(--c2p-bg);color:var(--c2p-fg);font-size:12px;padding:0 6px;}
.c2p-ie-addr-row{display:flex;align-items:center;gap:6px;margin:6px 0 4px;}
.c2p-ie-lock{display:flex;align-items:center;gap:5px;font-size:11.5px;color:var(--c2p-sub);
cursor:pointer;user-select:none;}
.c2p-ie-lock input{margin:0;accent-color:var(--c2p-hl);width:12px;height:12px;}
.c2p-ie-addr{color:var(--c2p-sub);background:var(--c2p-soft)!important;}
.c2p-ie-addr-open{color:var(--c2p-fg);background:var(--c2p-bg)!important;border-color:var(--c2p-hl)!important;}
.c2p-ie-btnrow{display:flex;gap:6px;justify-content:flex-end;margin-top:6px;}

.c2p-empty{padding:24px 8px;text-align:center;color:var(--c2p-sub);font-size:12px;line-height:1.8;}
.c2p-empty b{color:var(--c2p-hl);}

.c2p-bulk{margin-top:14px;padding-top:12px;border-top:.5px solid var(--c2p-bd);}
.c2p-bulk-row{display:flex;gap:6px;margin-bottom:8px;align-items:center;}
.c2p-bulk-row input{flex:1;min-width:0;height:26px;border:.5px solid var(--c2p-bd);border-radius:6px;
background:var(--c2p-bg);color:var(--c2p-fg);font-size:12px;padding:0 7px;}
.c2p-bulk-row button{height:26px;padding:0 9px;border:.5px solid var(--c2p-bd);border-radius:6px;
background:transparent;color:var(--c2p-sub);font-size:12px;cursor:pointer;white-space:nowrap;}
.c2p-bulk-row button:hover{color:var(--c2p-fg);border-color:var(--c2p-hl);}
.c2p-hint{font-size:11px;color:var(--c2p-sub);}

.c2p-mk-group{margin-bottom:14px;}
.c2p-mk-file{font-size:12px;font-weight:500;margin-bottom:4px;padding-bottom:4px;
border-bottom:.5px solid var(--c2p-bd);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.c2p-mk{display:flex;gap:8px;align-items:center;padding:5px 6px;border-radius:6px;cursor:pointer;font-size:12px;}
.c2p-mk:hover{background:var(--c2p-soft);}
.c2p-mk-t{color:var(--c2p-hl);font-variant-numeric:tabular-nums;white-space:nowrap;}
.c2p-mk-l{flex:0 0 auto;max-width:88px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.c2p-mk-n{flex:1;color:var(--c2p-sub);font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.c2p-mk-x{width:18px;height:18px;border:0;background:transparent;color:var(--c2p-sub);cursor:pointer;font-size:13px;}

.c2p-field{margin-bottom:14px;}
.c2p-lbl{display:block;font-size:11px;color:var(--c2p-sub);margin-bottom:4px;}
.c2p-tip{margin-top:5px;font-size:11px;color:var(--c2p-sub);line-height:1.5;opacity:.85;}
.c2p-tpl{display:flex;align-items:center;gap:6px;font-size:12px;padding:5px 0;cursor:pointer;}
.c2p-cb{display:flex;align-items:center;gap:6px;font-size:12px;cursor:pointer;}
.c2p-dav-base{width:100%;height:28px;border:.5px solid var(--c2p-bd);border-radius:6px;
background:var(--c2p-bg);color:var(--c2p-fg);font-size:12px;padding:0 8px;font-family:ui-monospace,monospace;}
.c2p-local-row{font-size:11px;color:var(--c2p-sub);font-family:ui-monospace,monospace;white-space:pre-wrap;line-height:1.7;}
.c2p-preview{font-size:11px;color:var(--c2p-sub);font-family:ui-monospace,monospace;word-break:break-all;
padding:8px;background:var(--c2p-soft);border-radius:6px;line-height:1.6;min-height:30px;}
.c2p-check-result{margin-top:6px;font-size:11px;}
.c2p-check-result.ok{color:#1a9e57;}
.c2p-check-result.bad{color:#d33;}
.c2p-field button{height:27px;padding:0 10px;border:.5px solid var(--c2p-bd);border-radius:6px;
background:transparent;color:var(--c2p-fg);font-size:12px;cursor:pointer;margin-right:6px;}
.c2p-field button:hover{border-color:var(--c2p-hl);}
.c2p-import{display:inline-block;height:27px;line-height:25px;padding:0 10px;border:.5px solid var(--c2p-bd);
border-radius:6px;font-size:12px;cursor:pointer;}

.c2p-ft{padding:8px 14px;border-top:.5px solid var(--c2p-bd);font-size:11px;color:var(--c2p-sub);
display:flex;gap:10px;align-items:center;}
.c2p-status{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.c2p-keys{flex:0 0 auto;opacity:.7;}

/* 行内加入按钮 */
.c2p-row{position:relative;}
/* 加入按钮：用蓝色实心 + 投影，不跟随主题色 —— 否则遇到 CD2 的白字主题会白底白字 */
.c2p-add{position:absolute!important;right:6px;top:50%;transform:translateY(-50%);width:20px;height:20px;
padding:0;border-radius:50%;border:0;background:var(--c2p-hl,#0d6efd);color:#fff;
font-size:14px;line-height:1;cursor:pointer;opacity:0;transition:opacity .12s;z-index:5;
display:flex;align-items:center;justify-content:center;
box-shadow:0 1px 4px rgba(0,0,0,.3);}
.c2p-row:hover .c2p-add{opacity:1;}
.c2p-add:hover{filter:brightness(1.15);box-shadow:0 2px 8px rgba(0,0,0,.4);}

/* 直接播放按钮：绿色（内置播放器），排在加入按钮左侧 */
.c2p-play{position:absolute!important;right:56px;top:50%;transform:translateY(-50%);width:20px;height:20px;
padding:0;border-radius:50%;border:0;background:#10a34a;color:#fff;
font-size:9px;line-height:1;cursor:pointer;opacity:0;transition:opacity .12s;z-index:5;
display:flex;align-items:center;justify-content:center;
box-shadow:0 1px 4px rgba(0,0,0,.3);}
.c2p-row:hover .c2p-play{opacity:1;}
.c2p-play:hover{filter:brightness(1.14);box-shadow:0 2px 8px rgba(0,0,0,.4);}

/* CD2 播放器按钮：蓝色，排在绿色左侧 */
.c2p-play2{position:absolute!important;right:32px;top:50%;transform:translateY(-50%);width:20px;height:20px;
padding:0;border-radius:50%;border:0;background:#2b7cf0;color:#fff;
font-size:10px;line-height:1;cursor:pointer;opacity:0;transition:opacity .12s;z-index:5;
display:flex;align-items:center;justify-content:center;
box-shadow:0 1px 4px rgba(0,0,0,.3);}
.c2p-row:hover .c2p-play2{opacity:1;}
.c2p-play2:hover{filter:brightness(1.14);box-shadow:0 2px 8px rgba(0,0,0,.4);}

/* 书签带：压在新版播放器自己的进度条轨道（.pl-seek 里居中的 4px 轨道）上。
   本身不接收指针事件，原生进度条照常可以拖；只有书签刻度可以点 */
.c2p-bm-bar{position:fixed;z-index:2147482200;height:18px;pointer-events:none;display:none;}
.c2p-bm-head{position:absolute;bottom:2px;width:2px;height:12px;margin-left:-1px;border-radius:1px;
background:rgba(255,255,255,.92);box-shadow:0 0 3px rgba(0,0,0,.75);pointer-events:none;}
.c2p-bm-mark{position:absolute;bottom:1px;width:5px;height:14px;margin-left:-2.5px;border-radius:2px;
background:#f5a623;cursor:pointer;pointer-events:auto;transition:transform .1s;
box-shadow:0 0 0 1px rgba(0,0,0,.6),0 1px 3px rgba(0,0,0,.5);}
.c2p-bm-mark:hover{transform:scaleY(1.35);background:#ffc043;}

/* ＋书签：放在时间显示右侧的空位 */
.c2p-pbtn{position:fixed;z-index:2147482210;height:26px;padding:0 11px;border-radius:13px;
border:.5px solid rgba(255,255,255,.3);background:rgba(18,18,22,.72);color:#fff;font-size:12px;
line-height:24px;cursor:pointer;display:none;box-sizing:border-box;
font-family:-apple-system,"Segoe UI","PingFang SC",sans-serif;}
.c2p-pbtn:hover{background:rgba(10,108,245,.92);border-color:rgba(10,108,245,.92);}

/* 贴近进度条时跟着光标出现的快捷打点 */
.c2p-bm-quick{position:fixed;z-index:2147482215;height:22px;padding:0 9px;border-radius:11px;
border:.5px solid rgba(255,255,255,.36);background:rgba(18,18,22,.86);color:#fff;font-size:12px;
line-height:20px;cursor:pointer;display:none;transform:translateX(-50%);white-space:nowrap;box-sizing:border-box;
font-family:-apple-system,"Segoe UI","PingFang SC",sans-serif;}
.c2p-bm-quick.on{display:inline-block;}
.c2p-bm-quick:hover{background:rgba(10,108,245,.95);border-color:rgba(10,108,245,.95);}

.c2p-bm-editor{position:fixed;z-index:2147482990;width:288px;padding:8px;border-radius:8px;
background:var(--c2p-bg);border:.5px solid var(--c2p-bd);box-shadow:0 6px 20px rgba(0,0,0,.18);
font:13px/1.4 -apple-system,"Segoe UI","PingFang SC",sans-serif;color:var(--c2p-fg);}
.c2p-bm-erow{display:flex;gap:5px;align-items:center;margin-bottom:6px;}
.c2p-bm-etime{font-size:11px;color:var(--c2p-sub);font-variant-numeric:tabular-nums;}
.c2p-bm-elabel{flex:1;min-width:0;height:24px;border:.5px solid var(--c2p-bd);border-radius:5px;
background:var(--c2p-bg);color:var(--c2p-fg);font-size:12px;padding:0 6px;}
.c2p-bm-enote{width:100%;height:24px;border:.5px solid var(--c2p-bd);border-radius:5px;
background:var(--c2p-bg);color:var(--c2p-fg);font-size:12px;padding:0 6px;}
.c2p-bm-ebtn{height:24px;padding:0 8px;border:.5px solid var(--c2p-bd);border-radius:5px;background:transparent;
color:var(--c2p-fg);font-size:12px;cursor:pointer;}
.c2p-bm-save{color:var(--c2p-hl);border-color:var(--c2p-hl);}
.c2p-bm-del{color:#d33;}

/* ---- 旧版界面的书签带（PlayerOld，c2p-obm-*）----
   独立一条带子浮在原生控制条上方（barOffset 定位）；canvas 模式压在 CD2 自己的进度条上 */
.c2p-obm-bar{position:fixed;z-index:2147482200;height:16px;cursor:pointer;display:none;}
.c2p-obm-track{position:relative;width:100%;height:100%;}
.c2p-obm-track::before{content:"";position:absolute;left:0;right:0;bottom:2px;height:1px;
background:rgba(255,255,255,.3);}
.c2p-obm-mark{position:absolute;bottom:0;width:9px;height:9px;margin-left:-4.5px;border-radius:50%;
pointer-events:auto;
background:#3b82f6;cursor:pointer;transition:transform .1s;
box-shadow:0 0 0 1px rgba(255,255,255,.6),0 0 4px rgba(0,0,0,.5);}
.c2p-obm-mark:hover{transform:scale(1.5);}
.c2p-obm-mark.c2p-obm-amber{background:#f59e0b;}
.c2p-obm-mark.c2p-obm-red{background:#ef4444;}
.c2p-obm-mark.c2p-obm-green{background:#22c55e;}
.c2p-obm-head{position:absolute;bottom:0;width:1px;height:16px;background:rgba(255,255,255,.65);
margin-left:-.5px;pointer-events:none;}

.c2p-opbtn{position:fixed;z-index:2147482210;height:22px;padding:0 10px;border-radius:11px;
border:.5px solid rgba(255,255,255,.3);background:rgba(18,18,22,.72);color:#fff;font-size:12px;
line-height:20px;cursor:pointer;display:none;
font-family:-apple-system,"Segoe UI","PingFang SC",sans-serif;}
.c2p-opbtn:hover{background:rgba(10,108,245,.92);border-color:rgba(10,108,245,.92);}

.c2p-obm-hot{position:fixed;z-index:2147482190;height:46px;pointer-events:none;display:none;}
.c2p-obm-quick{position:fixed;z-index:2147482215;height:22px;padding:0 9px;border-radius:11px;
border:.5px solid rgba(255,255,255,.36);background:rgba(18,18,22,.86);color:#fff;font-size:12px;
line-height:20px;cursor:pointer;display:none;transform:translateX(-50%);white-space:nowrap;
font-family:-apple-system,"Segoe UI","PingFang SC",sans-serif;}
.c2p-obm-quick.on{display:inline-block;}
.c2p-obm-quick:hover{background:rgba(10,108,245,.95);border-color:rgba(10,108,245,.95);}

.c2p-token,.c2p-token-root{width:100%;height:28px;border:.5px solid var(--c2p-bd);border-radius:6px;
background:var(--c2p-bg);color:var(--c2p-fg);font-size:12px;padding:0 8px;font-family:ui-monospace,monospace;}
.c2p-pv-opts{display:none;}
.c2p-pv-opts.on{display:block;}

/* 续播提示 */
.c2p-resume{position:fixed;left:50%;bottom:120px;transform:translateX(-50%);z-index:2147482600;
display:flex;align-items:center;gap:12px;padding:9px 14px;border-radius:10px;
background:rgba(24,24,28,.9);color:#fff;font-size:12.5px;
font-family:-apple-system,"Segoe UI","PingFang SC",sans-serif;
opacity:0;pointer-events:none;transition:opacity .18s;}
.c2p-resume.on{opacity:1;pointer-events:auto;}
.c2p-resume button{height:24px;padding:0 10px;border-radius:6px;border:.5px solid rgba(255,255,255,.32);
background:transparent;color:#fff;font-size:12px;cursor:pointer;}
.c2p-resume .c2p-resume-go{background:#0d6efd;border-color:#0d6efd;}

/* 自建播放器（黑底，不跟随站点主题） */
.c2p-pv{position:fixed;inset:0;z-index:2147482900;background:#000;display:none;
font-family:-apple-system,"Segoe UI","PingFang SC",sans-serif;}
.c2p-pv.on{display:block;}
/* 窗口模式：圆角 + 投影，标题栏可拖 */
.c2p-pv.c2p-pv-small{border-radius:10px;overflow:hidden;box-shadow:0 18px 50px rgba(0,0,0,.55);}
.c2p-pv.c2p-pv-small .c2p-pv-hd{cursor:move;}
/* 最小化：只剩一条标题栏 */
.c2p-pv.c2p-pv-mini{height:44px!important;}
.c2p-pv.c2p-pv-mini .c2p-pv-v,.c2p-pv.c2p-pv-mini .c2p-pv-ft,
.c2p-pv.c2p-pv-mini .c2p-pv-grip{display:none;}
.c2p-pv.c2p-pv-mini .c2p-pv-hd{position:static;height:44px;background:#141416;cursor:default;
opacity:1!important;pointer-events:auto!important;}
.c2p-pv-grip{position:absolute;right:0;bottom:0;width:16px;height:16px;cursor:nwse-resize;z-index:5;display:none;}
.c2p-pv-small .c2p-pv-grip{display:block;}
.c2p-pv-grip::after{content:"";position:absolute;right:3px;bottom:3px;width:7px;height:7px;
border-right:2px solid rgba(255,255,255,.5);border-bottom:2px solid rgba(255,255,255,.5);}
.c2p-pv-v{width:100%;height:100%;object-fit:contain;background:#000;display:block;}
.c2p-pv-hd{position:absolute;top:0;left:0;right:0;height:54px;display:flex;align-items:center;gap:10px;
padding:0 18px;background:linear-gradient(rgba(0,0,0,.6),rgba(0,0,0,0));color:#fff;transition:opacity .2s;}
.c2p-pv-tt{flex:1;min-width:0;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.c2p-pv-op,.c2p-pv-min,.c2p-pv-win,.c2p-pv-x{width:30px;height:30px;border:0;border-radius:50%;
background:rgba(255,255,255,.15);color:#fff;line-height:1;cursor:pointer;flex:0 0 auto;
display:flex;align-items:center;justify-content:center;font-size:14px;}
.c2p-pv-op:hover,.c2p-pv-min:hover,.c2p-pv-win:hover{background:rgba(255,255,255,.3);}
.c2p-pv-x{font-size:18px;}
.c2p-pv-x:hover{background:rgba(229,72,77,.9);}
.c2p-pv-ft{position:absolute;left:0;right:0;bottom:0;height:58px;display:flex;align-items:center;gap:12px;
padding:0 18px;background:linear-gradient(rgba(0,0,0,0),rgba(0,0,0,.72));color:#fff;transition:opacity .2s;}
.c2p-pv-idle{cursor:none;}
.c2p-pv-idle .c2p-pv-hd,.c2p-pv-idle .c2p-pv-ft{opacity:0;pointer-events:none;}
.c2p-pv-play,.c2p-pv-fs{width:34px;height:34px;border:0;background:transparent;
color:#fff;font-size:16px;line-height:1;cursor:pointer;opacity:.9;flex:0 0 auto;border-radius:50%;
display:flex;align-items:center;justify-content:center;}
.c2p-pv-play:hover,.c2p-pv-fs:hover{opacity:1;background:rgba(255,255,255,.14);}
.c2p-pv-play{background:rgba(10,108,245,.92);}
.c2p-pv-play:hover{background:rgba(10,108,245,1);}
.c2p-pv-ico{width:17px;height:17px;fill:#fff;display:block;}
.c2p-pv-i-pause{display:none;}
.c2p-pv.playing .c2p-pv-i-play{display:none;}
.c2p-pv.playing .c2p-pv-i-pause{display:block;}

/* 快退 / 快进：默认显示 >>（快进 10 秒），按住 0.5 秒切跳集图标 + 圆环走 1 秒，
   走完自动切集；0.5~1.5 秒松手取消。
   基础形状：i-fast = >>（前进向右）、i-skip = |<（上一集，竖条在左尖朝左）。
   后退按钮的 fast 镜像成 <<；前进按钮的 skip 镜像成 >| —— 两个图标镜像方向相反 */
.c2p-pv-seek{position:relative;width:38px;height:38px;border:0;padding:0;
color:#fff;cursor:pointer;flex:0 0 auto;border-radius:50%;opacity:.95;
background:rgba(255,255,255,.1);display:flex;align-items:center;justify-content:center;}
.c2p-pv-seek:hover{opacity:1;background:rgba(255,255,255,.2);}
.c2p-pv-seek .c2p-pv-ico{width:16px;height:16px;}
.c2p-pv-seek[data-dir="-1"] .c2p-pv-i-fast{transform:scaleX(-1);}
.c2p-pv-seek[data-dir="1"] .c2p-pv-i-skip{transform:scaleX(-1);}
.c2p-pv-i-skip{display:none;}
.c2p-pv-seek.holding .c2p-pv-i-fast{display:none;}
.c2p-pv-seek.holding .c2p-pv-i-skip{display:block;}
.c2p-pv-ring{position:absolute;inset:0;width:100%;height:100%;transform:rotate(-90deg);
opacity:0;pointer-events:none;}
.c2p-pv-ring circle{fill:none;stroke:#4dabf7;stroke-width:2;stroke-dasharray:63;stroke-dashoffset:63;}
.c2p-pv-seek.holding .c2p-pv-ring{opacity:1;}
.c2p-pv-seek.holding .c2p-pv-ring circle{stroke-dashoffset:0;transition:stroke-dashoffset 1s linear;}
.c2p-pv-seek.done{background:rgba(77,171,247,.55);}

/* 进度条上的书签：细竖线（参考播放器自带的章节标记） */
.c2p-pv-mark{position:absolute;top:50%;transform:translate(-50%,-50%);width:2px;height:11px;
border-radius:1px;background:rgba(255,255,255,.92);cursor:pointer;transition:height .12s,background .12s;}
.c2p-pv-mark::after{content:"";position:absolute;left:-4px;right:-4px;top:-6px;bottom:-6px;}
.c2p-pv-mark:hover{height:16px;background:#4dabf7;}

/* 加书签按钮 */
.c2p-pv-addmark{height:28px;padding:0 10px;border:.5px solid rgba(255,255,255,.34);border-radius:14px;
background:rgba(255,255,255,.1);color:#fff;font-size:12px;line-height:1;cursor:pointer;
flex:0 0 auto;font-family:inherit;}
.c2p-pv-addmark:hover{background:rgba(10,108,245,.9);border-color:rgba(10,108,245,.9);}
/* 音量：图标 + 垂直柱状图（参考旧版 CD2 播放器）。平时只显示 22px 图标，
   hover 或音量变化（flash）时向上弹出柱状图；图标波纹/斜线随音量档位变化 */
.c2p-pv-volbox{position:relative;width:22px;height:22px;flex:0 0 auto;display:flex;
align-items:center;justify-content:center;}
.c2p-pv-volbtn{all:unset;width:22px;height:22px;cursor:pointer;display:flex;
align-items:center;justify-content:center;border-radius:4px;}
.c2p-pv-volbtn:hover{background:rgba(255,255,255,.12);}
.c2p-pv-volbtn svg{width:20px;height:20px;overflow:visible;}
.c2p-pv-volbtn .vv-body{fill:rgba(255,255,255,.85);}
.c2p-pv-volbtn .vv-w1,.c2p-pv-volbtn .vv-w2,.c2p-pv-volbtn .vv-mute{fill:none;
stroke:rgba(255,255,255,.85);stroke-width:1.8;stroke-linecap:round;opacity:0;}
.c2p-pv-volbox[data-v="0"] .vv-mute{opacity:1;}
.c2p-pv-volbox[data-v="1"] .vv-w1{opacity:1;}
.c2p-pv-volbox[data-v="2"] .vv-w1{opacity:1;}
.c2p-pv-volbox[data-v="2"] .vv-w2{opacity:.5;}
.c2p-pv-volbox[data-v="3"] .vv-w1{opacity:1;}
.c2p-pv-volbox[data-v="3"] .vv-w2{opacity:1;}
.c2p-pv-volbar{position:absolute;left:-8px;bottom:26px;width:38px;height:116px;display:none;
align-items:center;justify-content:center;background:rgba(18,18,22,.92);border-radius:7px;
box-shadow:0 4px 14px rgba(0,0,0,.35);padding:10px 0;z-index:6;}
.c2p-pv-volbox:hover .c2p-pv-volbar,.c2p-pv-volbox.flash .c2p-pv-volbar{display:flex;}
.c2p-pv-vol{writing-mode:vertical-lr;direction:rtl;width:16px;height:88px;margin:0;
accent-color:#3b82f6;cursor:pointer;background:transparent;border:0;}
.c2p-pv-vol::-webkit-slider-runnable-track{width:5px;border-radius:3px;background:rgba(255,255,255,.25);}
.c2p-pv-vol::-webkit-slider-thumb{-webkit-appearance:none;width:12px;height:12px;border-radius:50%;
background:#3b82f6;margin-left:-3.5px;}

/* ---- CD2 播放器窗口化（实验，v2.4.0）----
   把全屏 .mc-player 压成浮窗；位置/尺寸由 --c2p-win-* 变量驱动（settings 记忆）。
   恢复滚动：CD2 全屏播放时把 body 锁了，小窗模式下放开，让页面能继续浏览 */
body:has(.mc-player.c2p-win){overflow:auto!important;}
/* 小窗时把书签刻度/快捷打点提到浮窗之上（它们的 z-index 原本低于 .mc-player） */
body:has(.mc-player.c2p-win) .c2p-bm-bar,
body:has(.mc-player.c2p-win) .c2p-bm-quick,
body:has(.mc-player.c2p-win) .c2p-pbtn{z-index:2147483012!important;}
.mc-player.c2p-win{position:fixed!important;left:var(--c2p-win-x,auto);top:var(--c2p-win-y,auto);
right:auto!important;bottom:auto!important;width:var(--c2p-win-w,560px)!important;height:var(--c2p-win-h,316px)!important;
border-radius:10px!important;overflow:hidden!important;
box-shadow:0 10px 34px rgba(0,0,0,.45)!important;border:.5px solid var(--c2p-bd,#38383A)!important;}
.mc-player.c2p-win video,.mc-player.c2p-win canvas{object-fit:contain!important;}
/* 画面区可直接按住拖动移动窗口（超 6px 才算拖，不干扰 CD2 的点击/暂停）；拖动时光标 */
.mc-player.c2p-win-drag{cursor:grabbing!important;}
.mc-player.c2p-win:not(.c2p-win-drag){cursor:default;}
/* 窗口化切换按钮：左上角关闭按钮的正下方（右边是视频名称区 .pl-titles，会盖住按钮），
   同款圆形风格；控制条闲置隐藏时（.pl-root.pl-hidden）跟着隐藏 */
.c2p-win-tg{position:absolute;top:60px;left:22px;z-index:2147483010;width:40px;height:40px;
border-radius:50%;border:0.666667px solid rgba(255,255,255,.12);padding:0;
background:rgba(255,255,255,.1);color:#fff;font-size:15px;cursor:pointer;
user-select:none;transition:opacity .25s,background .15s;
font-family:-apple-system,"Segoe UI","PingFang SC",sans-serif;
display:flex;align-items:center;justify-content:center;}
.c2p-win-tg:hover{background:rgba(255,255,255,.2);}
/* 控制条闲置隐藏时按钮视觉淡出（不挡画面），但保留可点：鼠标悬停到按钮上
   即刻显形（物理点击前必然先 hover，不会误点隐形按钮）——v2.4.5 用
   pointer-events:none 把按钮整个禁用，CD2 隐藏控制条的几秒里点它全部落空 */
.mc-player:has(.pl-root.pl-hidden) .c2p-win-tg{opacity:0;}
.mc-player:has(.pl-root.pl-hidden) .c2p-win-tg:hover{opacity:1;background:rgba(255,255,255,.2);}
/* 右下角缩放把手，同样跟随控制条隐藏（hover 显形可拖） */
.c2p-win-rz{position:absolute;right:0;bottom:0;width:18px;height:18px;z-index:2147483010;
cursor:nwse-resize;opacity:.5;transition:opacity .15s;}
.c2p-win-rz:hover{opacity:1;}
.mc-player:has(.pl-root.pl-hidden) .c2p-win-rz{opacity:0;}
.mc-player:has(.pl-root.pl-hidden) .c2p-win-rz:hover{opacity:1;}
.c2p-win-rz::after{content:"";position:absolute;right:3px;bottom:3px;width:9px;height:9px;
border-right:2px solid #fff;border-bottom:2px solid #fff;border-radius:1px;
filter:drop-shadow(0 1px 2px rgba(0,0,0,.6));}
.c2p-pv-rate,.c2p-pv-loop,.c2p-pv-pip{height:26px;min-width:32px;padding:0 7px;border:0;border-radius:13px;
background:rgba(255,255,255,.1);color:#fff;font-size:11.5px;line-height:1;cursor:pointer;
flex:0 0 auto;font-family:inherit;}
.c2p-pv-rate:hover,.c2p-pv-loop:hover,.c2p-pv-pip:hover{background:rgba(255,255,255,.22);}
.c2p-pv-loop.on{background:rgba(10,108,245,.85);}
.c2p-pv-sub{height:26px;min-width:32px;padding:0 7px;border:0;border-radius:13px;
background:rgba(255,255,255,.1);color:#fff;font-size:12px;line-height:1;cursor:pointer;
flex:0 0 auto;font-family:inherit;}
.c2p-pv-sub:hover{background:rgba(255,255,255,.22);}
.c2p-pv-sub.on{background:rgba(10,108,245,.85);}
.c2p-pv-v::cue{font-size:20px;line-height:1.35;background:rgba(0,0,0,.62);color:#fff;
text-shadow:0 1px 3px rgba(0,0,0,.9);}

/* 字幕选择菜单 */
.c2p-sub-menu{position:fixed;z-index:2147482995;width:260px;max-height:340px;display:flex;flex-direction:column;
background:#1c1c1e;border:.5px solid rgba(255,255,255,.18);border-radius:10px;
box-shadow:0 12px 32px rgba(0,0,0,.55);padding:6px;color:#fff;font-size:12.5px;
font-family:-apple-system,"Segoe UI","PingFang SC",sans-serif;}
.c2p-sub-hd{padding:6px 8px;color:rgba(255,255,255,.5);font-size:11.5px;}
.c2p-sub-list{overflow:auto;max-height:250px;display:flex;flex-direction:column;min-height:0;}
.c2p-sub-item{text-align:left;padding:7px 9px;border:0;border-radius:6px;background:transparent;
color:#fff;font-size:12.5px;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
font-family:inherit;flex:0 0 auto;}
.c2p-sub-item:hover{background:rgba(255,255,255,.12);}
.c2p-sub-tip{padding:8px 9px;color:rgba(255,255,255,.42);}
.c2p-sub-local{margin-top:4px;padding:8px 9px;border:0;border-top:.5px solid rgba(255,255,255,.14);
background:transparent;color:#4dabf7;font-size:12.5px;cursor:pointer;text-align:left;font-family:inherit;}
.c2p-sub-local:hover{background:rgba(77,171,247,.14);}
.c2p-pv.c2p-pv-small .c2p-pv-v{cursor:grab;}
.c2p-pv-time{font-size:12px;font-variant-numeric:tabular-nums;color:rgba(255,255,255,.85);min-width:92px;}
/* 拖动预览时目标时间高亮 */
.c2p-pv-time.scrubbing{color:#fbbf24;font-weight:500;}
.c2p-pv-track{position:relative;flex:1;height:18px;cursor:pointer;touch-action:none;}
.c2p-pv-track::before{content:"";position:absolute;left:0;right:0;top:8px;height:3px;
background:rgba(255,255,255,.22);border-radius:2px;}
.c2p-pv-buf{position:absolute;left:0;top:8px;height:3px;background:rgba(255,255,255,.4);border-radius:2px;width:0;}
.c2p-pv-prog{position:absolute;left:0;top:8px;height:3px;background:#3b82f6;border-radius:2px;width:0;}
/* 进度条把手：hover 或拖动时出现，位置由 --c2p-scrub-x（百分比）驱动 */
.c2p-pv-track::after{content:"";position:absolute;top:5px;left:var(--c2p-scrub-x,0%);width:9px;height:9px;
margin-left:-4.5px;border-radius:50%;background:#3b82f6;opacity:0;transition:opacity .15s,width .1s,height .1s;
pointer-events:none;box-shadow:0 1px 4px rgba(0,0,0,.5);}
.c2p-pv-track:hover::after,.c2p-pv-track.scrub::after{opacity:1;width:11px;height:11px;margin-left:-5.5px;top:4px;}
.c2p-pv-track:hover .c2p-pv-prog,.c2p-pv-track.scrub .c2p-pv-prog{height:5px;top:7px;}
.c2p-pv-marks{position:absolute;left:0;right:0;top:0;height:18px;}
.c2p-pv-mark{position:absolute;top:2px;width:9px;height:9px;margin-left:-4.5px;border-radius:50%;
background:#f59e0b;cursor:pointer;box-shadow:0 0 0 1px rgba(0,0,0,.55);}
.c2p-pv-mark:hover{transform:scale(1.45);}
.c2p-pv-tip{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);color:#fff;font-size:13px;
background:rgba(0,0,0,.62);padding:8px 14px;border-radius:8px;display:none;max-width:70%;text-align:center;}
.c2p-pv-tip:not(:empty){display:block;}

.c2p-toast{position:fixed;left:50%;bottom:80px;transform:translate(-50%,10px);z-index:2147483000;
padding:8px 16px;border-radius:18px;background:rgba(30,30,34,.92);color:#fff;font-size:12.5px;
opacity:0;pointer-events:none;transition:opacity .18s,transform .18s;
font-family:-apple-system,"Segoe UI","PingFang SC",sans-serif;}
.c2p-toast.on{opacity:1;transform:translate(-50%,0);}
`;

  /* ==================================================================
   * 10. 启动
   * ================================================================== */
  // 版本探针：/public/media/cd-player.js 是 WEBUI 3.2.x（核心 1.2.x）才有的新版网页
  // 播放器脚本，不用登录就能访问。存在 = 新版界面，决定走哪一套播放器适配
  function hasWebPlayer() {
    return new Promise((res) => {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 5000);
      fetch('/public/media/cd-player.js', { method: 'HEAD', cache: 'force-cache', signal: ctrl.signal })
        .then((r) => res(r.ok), () => res(false))
        .finally(() => clearTimeout(timer));
    });
  }

  async function boot() {
    try {
      if (!window.indexedDB) { console.warn('[CD2PL·M] 需要 IndexedDB'); return; }

      // 双模式探针：不退出，按结果选择适配层
      NEW_UI = await hasWebPlayer();
      console.log('[CD2PL·M] v' + VERSION + ' 界面模式：' +
        (NEW_UI ? '新版（书签刻度 + 直链换片，跨目录不刷新）' : '旧版（原版书签带 + CD2 播放器流程）'));

      const style = document.createElement('style');
      style.textContent = STYLE;
      document.head.appendChild(style);

      // 旧版脚本也装着时，它的 .pl-root 规则会压到 CD2 播放器自己的 .pl-root 上，这里按官方样式还原回去
      if (window.__CD2PL_LOADED__) {
        const fix = document.createElement('style');
        fix.textContent = '.mc-player .pl-root,.ap-root .pl-root{position:absolute!important;inset:0!important;' +
          'width:auto!important;height:auto!important;margin:0!important;padding:0!important;border:0!important;' +
          'overflow:hidden!important;pointer-events:auto!important;background:none!important;' +
          'font:inherit!important;color:inherit!important;}';
        document.head.appendChild(fix);
      }

      await Store.init();
      // 清掉手动令牌时代的历史残留：填错过的令牌会一直优先于登录令牌，导致「令牌无效」
      if (Store.settings.apiToken || Store.settings.tokenRoot) {
        Store.settings.apiToken = '';
        Store.settings.tokenRoot = '';
        Store.saveSettings();
      }
      UI.mount();
      UI.resumePending();

      // 监听文件列表变化，持续注入 ＋
      const redecorate = debounce(() => {
        CD2.decorateRows();
        UI.updateStatus();
      }, 120);
      new MutationObserver(redecorate).observe(document.body, { childList: true, subtree: true });
      CD2.decorateRows();

      if (NEW_UI) {
        // 解码器钩子：播放器脚本 cd-player.js 已经加载过就直接包；还没加载就盯着它，
        // 等 <script> 加载完成（window.CdMedia 刚写好、播放器还没开始用）再包一次
        hookPlayerScript();

        // 监听新版播放器（书签刻度 / 直链换片）
        let warned = false;
        setInterval(() => {
          try {
            Player.watch();
            Cd2Win.watch(); // 播放器窗口化（设置开关控制，无播放器时自动空转）
          } catch (e) {
            if (!warned) { warned = true; console.warn('[CD2PL·M] 播放器适配出错（只提示一次）', e); }
          }
        }, 300);
      } else {
        // 旧版界面：轮询旧版播放器（原生 video 或 slider shim），接旧版书签带
        setInterval(() => {
          try {
            const found = CD2.findVideo();
            if (found) PlayerOld.attach(found.video, found.overlay, found.mode);
            else if (PlayerOld.video) PlayerOld.detach();
          } catch (e) { console.warn('[CD2PL·M] 旧版播放器适配出错', e); }
        }, 600);
      }

      if (window.__CD2PL_LOADED__ || window.__CD2PL2__) {
        setTimeout(() => Toast.show('检测到旧版/新版单版脚本也在运行，建议停用它们（本脚本已覆盖两版界面）', 5000), 800);
      }

      console.log('[CD2PL·M] v' + VERSION + ' 已加载');
      // 调试导出（console 里可查内部状态；不影响功能）
      window.__CD2PL_DBG = { VERSION, CD2, Store, UI, Exporter, PlayerView, BmEditor, ItemEditor, Toast, Cd2Win, NEW_UI: () => NEW_UI };
    } catch (e) {
      console.error('[CD2PL·M] 启动失败', e);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();
