// 旧版界面的书签带（NEW_UI = false 时用，原 PlayerOld）。
//
// 寄生在 CD2 旧版播放器（[role=dialog][aria-label=媒体查看器]）上：
// video 模式钩原生 <video> 的 currentTime，canvas（slider shim）模式代理 aria 值。
// 书签带是一条独立细线，按 barOffset 定位在原生控制条上方；类名前缀 c2p-obm-，
// 与新版界面的刻度（player/new-ui/bookmark-band.js）互不相干，由 boot 按探针结果二选一。
import { $, $$, isVisible } from '../../core/utils/dom.js';
import { fmtTime } from '../../core/utils/format.js';
import { clamp, uid } from '../../core/utils/misc.js';
import { addBookmarkAt, editBookmark, findJumpTarget } from '../bookmark-overlay.js';
import { SEL } from '../../cd2/selectors.js';
import { createLegacyBandView } from './band-view.js';
/**
 * @param {object} deps
 * @param {object} deps.store
 * @param {object} deps.cd2 页面适配（cd2/page.js）
 * @param {object} deps.toast
 * @param {object} deps.ui 抽屉 UI（renderMarks / renderLists）
 * @param {object} deps.bmEditor
 * @param {object} deps.resumeTip
 * @param {{ isOpen: boolean }} deps.playerView 自建播放器（开着时不吃快捷键）
 */
export function createLegacyBookmarkBand({ store, cd2, toast, ui, bmEditor, resumeTip, playerView }) {
  const ctx = { store, cd2, toast, ui, bmEditor, resumeTip, playerView };
  return Object.assign(createLegacyBandView(ctx), {
    ctx() {
      const self = this;
      return {
        get item() { return self.item; },
        get list() { return self.list; },
        store,
        toast,
        ui,
        bmEditor,
        autoRegister: () => this.autoRegister(),
        render: () => this.render()
      };
    },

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
        // 存引用：同一个 <video> 被反复 attach/detach 时不会把监听器叠起来
        this._onMeta = () => {
          this.syncVideo();
          setTimeout(() => this.maybeResume(), 350);
        };
        this._onDur = () => this.syncVideo();
        this._onTime = () => { this.renderHead(); this.trackProgress(); };
        video.addEventListener('loadedmetadata', this._onMeta);
        video.addEventListener('durationchange', this._onDur);
        video.addEventListener('timeupdate', this._onTime);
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
      store.putList(this.list);
    },

    maybeResume() {
      if (!this.item || !this.video) return;
      const p = this.item.progress || 0;
      if (p > 60 && (this.video.currentTime || 0) < 10) {
        resumeTip.show(p, () => { this.video.currentTime = p; });
      }
    },

    detach() {
      // 关掉播放器时把进度落一次盘
      if (this.item && this.list && this.video) {
        const d = this.video.duration || 0;
        if (d) {
          const cur = this.video.currentTime || 0;
          this.item.progress = cur > d - 60 ? 0 : Math.floor(cur);
          store.putList(this.list);
        }
      }
      clearInterval(this.tick);
      this.tick = null;
      if (this.video && this._onMeta) {
        this.video.removeEventListener('loadedmetadata', this._onMeta);
        this.video.removeEventListener('durationchange', this._onDur);
        this.video.removeEventListener('timeupdate', this._onTime);
      }
      this._onMeta = this._onDur = this._onTime = null;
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

    // 找到当前播放的视频对应的列表条目。切集后必须重新跑一次
    resolve() {
      const src = this.video ? (this.video.currentSrc || this.video.src || '') : '';
      let hit = null;

      // 1) 从 src 路径匹配（最准，前提是 src 不是 blob:）
      if (src && !src.startsWith('blob:')) {
        let clean = src.split('?')[0];
        try { clean = decodeURIComponent(clean); } catch (e) { /* 保持原样 */ }
        for (const pair of store.allItems()) {
          const base = String(pair.item.rel || '').split('/').pop();
          if (!base) continue;
          if (clean.endsWith(base) || clean.includes(pair.item.rel)) { hit = pair; break; }
        }
      }

      // 2) 退而求其次：在整个播放器文本里搜文件名（CD2 用 blob: 时只能这样）
      if (!hit) {
        const parts = [];
        if (this.overlay) parts.push(this.overlay.textContent || '');
        const tEl = $(SEL.viewerTitle);
        if (tEl) parts.push(tEl.textContent || '');
        const hay = parts.join(' ').replace(/\s+/g, ' ');

        if (hay) {
          for (const pair of store.allItems()) {
            const base = String(pair.item.rel || '').split('/').pop();
            if (base && hay.includes(base)) { hit = pair; break; }
            if (pair.item.title && hay.includes(pair.item.title)) { hit = pair; break; }
          }
        }
      }

      this.item = hit ? hit.item : null;
      this.list = hit ? hit.list : null;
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
      const tEl = $(SEL.viewerTitle, this.overlay || document) || $(SEL.viewerTitle);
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
      const list = store.active;
      if (!list) return false;
      const name = this.videoName();
      const dir = cd2.getPath();
      if (!name || !dir) return false;

      const mount = cd2.mountOf(dir);
      const rel = cd2.relOf(dir, mount) + '/' + name;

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
      store.putList(list);
      this.item = it;
      this.list = list;
      ui.renderLists();
      return true;
    },

    add() {
      if (!this.video) return;
      this.addAt(Math.floor(this.video.currentTime || 0));
    },

    // 直接在指定时间点加书签；当前视频不在列表里时先自动登记
    addAt(t) {
      addBookmarkAt(this.ctx(), t);
    },

    // 就地编辑书签（委托给通用面板）
    edit(b, anchorEl) {
      editBookmark(this.ctx(), b, anchorEl);
    },

    jump(dir) {
      const marks = this.marks().slice().sort((a, b) => a.t - b.t);
      if (!marks.length || !this.video) return;
      const target = findJumpTarget(marks, this.video.currentTime, dir);
      if (target) this.video.currentTime = target.t;
    },

    onKey: null,
  });
}