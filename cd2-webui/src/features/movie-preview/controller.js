// 悬停预览影片信息：控制器（状态机 + 浮层 DOM + 定位）。
//
// 交互规则（用户确认版）：
//   - 鼠标进入「文件夹行」（CD2.decorateRows 给目录行打了 data-c2p-dir / data-c2p-name）
//   - 有缓存（7 天内）→ 立即显示；无缓存 → 停留 moviePreviewDelay（默认 500ms）后读取
//   - 鼠标移到浮层上：保持显示，可滚动 / 选字 / 点「↻ 刷新」；移开浮层后延时隐藏
//   - 没有 .nfo 的目录显示文件清单（最多 10 条，超出用「… 还有 N 项」）
//   - 仅新版界面（mode.newUi）启用
//
// 依赖全部注入（Store/GRPC/CD2/Toast/isNewUi），便于 happy-dom 里用假实现测。

import { $ } from '../../core/utils/dom.js';
import { esc } from '../../core/utils/format.js';
import { clamp, uid } from '../../core/utils/misc.js';
import { createMovieCache } from './cache.js';
import { createMovieResolver, pickPoster, RECORD_VERSION } from './resolver.js';
import { movieCardHtml, movieSourceText } from './view.js';

const LAYER_CLASS = 'c2p-mip';

function joinPath(dir, name) {
  const d = String(dir || '/').replace(/\/+$/, '');
  const n = String(name || '').replace(/^\/+/, '');
  return d + '/' + n;
}

function intSetting(v, def, min, max) {
  const n = Number(v);
  return Number.isFinite(n) ? clamp(Math.round(n), min, max) : def;
}

export function createMoviePreview({ Store, GRPC, CD2, Toast, isNewUi, cache, resolver, now, PlayerView }) {
  const mc = cache || createMovieCache();
  const rv = resolver || createMovieResolver({ grpc: GRPC, cache: mc, now });
  // 旧结构缓存记录（缺 video 等）按无缓存处理：下次悬停重读并覆盖
  const usable = (r) => (r && r.v === RECORD_VERSION ? r : null);

  const api = {
    el: null,
    bodyEl: null,
    srcEl: null,
    playEl: null,
    playerView: PlayerView || null,
    cur: null,       // { path, rowEl }
    token: 0,
    hoverTimer: null,
    hideTimer: null,
    loading: false,
    cache: mc,
    resolver: rv,

    /* ---------- 配置读取（每次现读，改设置立即生效） ---------- */
    enabled() {
      if (typeof isNewUi === 'function' && !isNewUi()) return false;
      return Store.settings.moviePreview !== false;
    },
    ttlDays() { return intSetting(Store.settings.moviePreviewCacheDays, 7, 1, 90); },
    maxEntries() { return intSetting(Store.settings.moviePreviewCacheMax, 999, 10, 5000); },
    delayMs() { return intSetting(Store.settings.moviePreviewDelay, 500, 0, 5000); },
    hideMs() { return intSetting(Store.settings.moviePreviewHideDelay, 200, 0, 5000); },

    /* ---------- 挂载 / 卸载 ---------- */
    mount() {
      if (this.el) return;
      const host = $('.c2p-root') || document.body;
      const el = document.createElement('div');
      el.className = LAYER_CLASS;
      el.setAttribute('role', 'dialog');
      el.setAttribute('aria-label', '影片信息预览');
      el.setAttribute('aria-hidden', 'true');
      el.innerHTML =
        '<div class="c2p-mip-body"></div>' +
        '<div class="c2p-mip-foot">' +
          '<span class="c2p-mip-src"></span>' +
          '<span class="c2p-mip-act">' +
            '<button type="button" class="c2p-mip-play" title="用内置播放器临时播放这个视频（不加入列表）" style="display:none">▶ 播放</button>' +
            '<button type="button" class="c2p-mip-refresh" title="清除这个文件夹的预览缓存并重新读取">↻ 刷新</button>' +
          '</span>' +
        '</div>';
      host.appendChild(el);
      this.el = el;
      this.bodyEl = $('.c2p-mip-body', el);
      this.srcEl = $('.c2p-mip-src', el);
      this.playEl = $('.c2p-mip-play', el);

      this._onOver = (e) => this._handleOver(e);
      this._onKey = (e) => {
        if (e.key === 'Escape' && this._visible()) {
          e.stopPropagation();
          this.hide();
        }
      };
      this._onScroll = (e) => {
        if (!this._visible()) return;
        if (this.el && e.target && this.el.contains(e.target)) return; // 浮层内部滚动不算
        this.hide();
      };
      this._onResize = () => { if (this._visible()) this.hide(); };
      this._onClick = (e) => {
        if (!this._visible()) return;
        if (this.el && e.target && this.el.contains(e.target)) return;
        this.hide();
      };

      document.addEventListener('mouseover', this._onOver);
      document.addEventListener('keydown', this._onKey, true);
      document.addEventListener('click', this._onClick, true);
      window.addEventListener('scroll', this._onScroll, true);
      window.addEventListener('resize', this._onResize);

      // 鼠标进入浮层：取消隐藏；移出浮层：延时隐藏
      el.addEventListener('mouseover', () => this._cancelHide());
      el.addEventListener('mouseleave', () => { if (this.cur) this._scheduleHide(); });

      // 浮层内按钮：▶ 播放（底部，或文件清单里的视频链接）/ ↻ 刷新
      el.addEventListener('click', (e) => {
        const t = e.target;
        const playBtn = t && t.closest ? t.closest('.c2p-mip-play, .c2p-mip-fileplay') : null;
        if (playBtn) {
          e.preventDefault();
          e.stopPropagation();
          const f = playBtn.getAttribute('data-file');
          if (f) this._playFile(this.cur && this.cur.path, f);
          return;
        }
        const btn = t && t.closest ? t.closest('.c2p-mip-refresh') : null;
        if (btn) { e.preventDefault(); e.stopPropagation(); this.refresh(); }
      });

      // 海报加载失败（签名 URL 过期等）：重新列一次目录换新缩略图 URL，还不行就隐藏图片
      el.addEventListener('error', (e) => {
        const t = e.target;
        if (t && t.tagName === 'IMG' && t.classList && t.classList.contains('c2p-mip-poster')) {
          if (!t.dataset.retried) { t.dataset.retried = '1'; this._retryPoster(t); }
          else { t.style.display = 'none'; }
        }
      }, true);
    },

    destroy() {
      this.hide();
      if (this._onOver) document.removeEventListener('mouseover', this._onOver);
      if (this._onKey) document.removeEventListener('keydown', this._onKey, true);
      if (this._onClick) document.removeEventListener('click', this._onClick, true);
      if (this._onScroll) window.removeEventListener('scroll', this._onScroll, true);
      if (this._onResize) window.removeEventListener('resize', this._onResize);
      this._onOver = this._onKey = this._onClick = this._onScroll = this._onResize = null;
      if (this.el && this.el.parentNode) this.el.parentNode.removeChild(this.el);
      this.el = null;
      this.bodyEl = null;
      this.srcEl = null;
      this.playEl = null;
    },

    /* ---------- 显隐 ---------- */
    _visible() {
      return !!(this.el && this.el.classList && this.el.classList.contains('on'));
    },

    _open() {
      if (!this.el) return;
      this.el.classList.add('on');
      this.el.setAttribute('aria-hidden', 'false');
    },

    // 只收起浮层外观（不清 cur / 定时器）：换行或未命中缓存时用
    _closeVisual() {
      if (!this.el) return;
      this.el.classList.remove('on');
      this.el.setAttribute('aria-hidden', 'true');
      this._render('');
      this._setSrc('');
      this._setPlay('');
    },

    hide() {
      this._clearTimers();
      this.token++;
      this.cur = null;
      this.loading = false;
      if (this.el) {
        this.el.classList.remove('on');
        this.el.setAttribute('aria-hidden', 'true');
      }
    },

    _clearTimers() {
      if (this.hoverTimer) { clearTimeout(this.hoverTimer); this.hoverTimer = null; }
      if (this.hideTimer) { clearTimeout(this.hideTimer); this.hideTimer = null; }
    },

    _cancelHide() {
      if (this.hideTimer) { clearTimeout(this.hideTimer); this.hideTimer = null; }
    },

    /* ---------- 鼠标事件 ---------- */
    _handleOver(e) {
      if (!this.el) return;
      const t = e.target;
      if (this.el.contains(t)) { this._cancelHide(); return; }

      const row = t && t.closest ? t.closest('[data-c2p-dir]') : null;
      if (row) {
        if (this.cur && this.cur.rowEl === row) {
          this._cancelHide();
          // 之前移出过（待隐藏/定时器被取消）：回到同一行时重新进入
          if (!this._visible() && !this.hoverTimer && !this.loading) this._enter(row);
          return;
        }
        this._enter(row);
        return;
      }
      if (this.cur) this._scheduleHide();
    },

    _scheduleHide() {
      if (!this.cur) return;
      // 还没显示出来：先取消读取定时器（避免鼠标已移开还在读）
      if (this.hoverTimer) { clearTimeout(this.hoverTimer); this.hoverTimer = null; }
      if (this.hideTimer) return;
      const ms = this.hideMs();
      this.hideTimer = setTimeout(() => {
        this.hideTimer = null;
        this.hide();
      }, ms);
    },

    /* ---------- 进入文件夹行 ---------- */
    _enter(row) {
      if (!this.enabled()) return;
      if (GRPC && typeof GRPC.has === 'function' && !GRPC.has()) return;
      const dir = CD2 && CD2.getPath ? CD2.getPath() : null;
      if (!dir) return;
      const name = row.dataset ? (row.dataset.c2pName || '') : '';
      if (!name) return;

      const path = joinPath(dir, name);
      this._clearTimers();
      this.loading = false;
      // 换到另一个文件夹时先把旧卡片收起来（命中缓存会在同一 tick 内重新打开，不闪）
      this._closeVisual();
      const token = ++this.token;
      this.cur = { path, rowEl: row };

      const ttl = this.ttlDays();

      // 1) 内存缓存：立即显示
      const hot = usable(mc.peek ? mc.peek(path, ttl) : null);
      if (hot) { this._showRecord(hot, row); return; }

      // 2) IndexedDB 缓存：命中立即显示；否则等触发延时再读取
      Promise.resolve(mc.get(path, ttl)).then((rec) => {
        if (token !== this.token) return;
        if (this.hideTimer) return; // 鼠标已经移开，别弹
        const hit = usable(rec);
        if (hit) { this._showRecord(hit, row); return; }
        this.hoverTimer = setTimeout(() => {
          this.hoverTimer = null;
          if (token !== this.token) return;
          this._load(path, row, token);
        }, this.delayMs());
      });
    },

    async _load(path, row, token) {
      this.loading = true;
      this._showLoading(row);
      try {
        const rec = await rv.resolve(path, { maxEntries: this.maxEntries() });
        if (token !== this.token) return;
        this.loading = false;
        this._showRecord(rec, row);
      } catch (e) {
        if (token !== this.token) return;
        this.loading = false;
        this._showError(row, e);
      }
    },

    /* ---------- 渲染 ---------- */
    _render(html) {
      if (!this.bodyEl) return;
      this.bodyEl.innerHTML = html;
    },

    _setSrc(txt) {
      if (this.srcEl) this.srcEl.textContent = txt || '';
    },

    // 底部「▶ 播放」按钮：只有「有 NFO 且找到可播视频」时显示
    _setPlay(fileName) {
      const b = this.playEl;
      if (!b) return;
      if (fileName) {
        b.style.display = '';
        b.setAttribute('data-file', fileName);
      } else {
        b.style.display = 'none';
        b.removeAttribute('data-file');
      }
    },

    _showLoading(row) {
      this._render('<div class="c2p-mip-loading">读取影片信息…</div>');
      this._setSrc('读取中…');
      this._setPlay('');
      this._place(row);
      this._open();
    },

    _showRecord(rec, row) {
      this._render(movieCardHtml(rec));
      this._setSrc(movieSourceText(rec));
      this._setPlay(rec.status === 'ok' && rec.video && rec.video.name ? rec.video.name : '');
      this._place(row);
      this._open();
    },

    _showError(row, e) {
      this._render('<div class="c2p-mip-err">读取失败：' + esc((e && e.message) || '未知错误') + '</div>');
      this._setSrc('读取失败');
      this._setPlay('');
      this._place(row);
      this._open();
    },

    /* ---------- 用内置播放器临时播一个文件（单集，不加入列表） ---------- */
    _playFile(dirPath, fileName) {
      if (!dirPath || !fileName) return;
      const PV = this.playerView;
      if (!PV || typeof PV.open !== 'function') {
        if (Toast && Toast.show) Toast.show('内置播放器不可用');
        return;
      }
      const item = this._makeItem(dirPath, fileName);
      const tmp = { id: '__single', name: '单文件播放', items: [item] };
      this.hide();
      try {
        const p = PV.open(tmp, 0);
        if (p && typeof p.then === 'function') p.catch(() => { /* 播放器内部有提示 */ });
      } catch (e) {
        if (Toast && Toast.show) Toast.show('打开内置播放器失败');
      }
    },

    // 目录 + 文件名 → 列表条目（与 playRow 的「临时单集」同结构；__single 不落盘）
    _makeItem(dirPath, fileName) {
      const dir = String(dirPath || '/');
      let mount;
      let rel;
      if (CD2 && typeof CD2.mountOf === 'function' && typeof CD2.relOf === 'function') {
        mount = CD2.mountOf(dir);
        rel = CD2.relOf(dir, mount);
      } else {
        const parts = dir.split('/').filter(Boolean);
        mount = '/' + (parts[0] || '');
        rel = '/' + parts.slice(1).join('/');
      }
      rel = String(rel || '/').replace(/\/+$/, '') + '/' + fileName;
      return {
        id: uid(),
        mount,
        rel,
        title: String(fileName).replace(/\.[a-z0-9]{2,5}$/i, ''),
        size: 0,
        duration: 0,
        progress: 0,
        bookmarks: []
      };
    },

    // 浮层定位：优先贴行右侧，放不下翻到左侧；两侧都放不下（行很宽）就贴行下方/上方；
    // 最后上下夹在视口内。
    _place(rowEl) {
      const el = this.el;
      if (!el) return;
      let r = { left: 0, right: 0, top: 0, bottom: 0 };
      try { if (rowEl && rowEl.getBoundingClientRect) r = rowEl.getBoundingClientRect(); } catch (e) { /* 忽略 */ }
      const vw = typeof innerWidth === 'number' ? innerWidth : 1280;
      const vh = typeof innerHeight === 'number' ? innerHeight : 800;
      const lw = el.offsetWidth || 340;
      const lh = el.offsetHeight || 220;

      let left = r.right + 10;
      let side = true;
      if (left + lw > vw - 8) {
        const leftTry = r.left - lw - 10;
        if (leftTry >= 8) left = leftTry;
        else { side = false; left = Math.max(8, Math.min(vw - lw - 8, r.left)); }
      }

      let top = r.top;
      if (!side) {
        const below = (r.bottom || r.top) + 6;
        if (below + lh <= vh - 8) top = below;
        else if (r.top - lh - 6 >= 8) top = r.top - lh - 6;
      }
      if (top + lh > vh - 8) top = vh - lh - 8;
      if (top < 8) top = 8;
      el.style.left = Math.round(left) + 'px';
      el.style.top = Math.round(top) + 'px';
    },

    /* ---------- 强制刷新（浮层内「↻ 刷新」） ---------- */
    async refresh() {
      if (!this.cur) return;
      const { path, rowEl } = this.cur;
      const token = ++this.token;
      this._clearTimers();
      this.loading = true;
      try { await mc.del(path); } catch (e) { /* 忽略 */ }
      this._showLoading(rowEl);
      try {
        const rec = await rv.resolve(path, { maxEntries: this.maxEntries(), force: true });
        if (token !== this.token) return;
        this.loading = false;
        this._showRecord(rec, rowEl);
        if (Toast && Toast.show) Toast.show('已刷新预览缓存');
      } catch (e) {
        if (token !== this.token) return;
        this.loading = false;
        this._showError(rowEl, e);
      }
    },

    // 海报图加载失败：重新列一次目录拿新的缩略图 URL
    async _retryPoster(img) {
      if (!this.cur) return;
      const path = this.cur.path;
      try {
        const files = (await GRPC.getSubFiles(path)) || [];
        const p = pickPoster(files);
        const url = p ? (p.thumbBig || p.thumb || '') : '';
        if (url && url !== img.getAttribute('src') && this.cur && this.cur.path === path) {
          img.src = url;
          return;
        }
      } catch (e) { /* 忽略 */ }
      img.style.display = 'none';
    },

    /* ---------- 缓存管理（配置面板用） ---------- */
    async clearCache() {
      this.hide();
      await mc.clear();
    },

    async trimCache() {
      await mc.trim(this.maxEntries());
    },

    async cacheStats() {
      return mc.stats();
    }
  };

  return api;
}
