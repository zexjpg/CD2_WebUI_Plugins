// 自建播放器（核心）：DOM 构建、开关、换片、窗口/迷你模式、进度落盘
//
// 原脚本 PlayerView 对象的一个方法组，方法体逐字节搬运；装配时与另一组
// Object.assign 合并成 PlayerView，方法间 this.xxx 互调语义不变。
import { esc, fmtTime } from '../../core/utils/format.js';
import { clamp } from '../../core/utils/misc.js';
import { $, $$ } from '../../core/utils/dom.js';
import { createBuiltinBindings } from './bindings.js';

export function createBuiltinPlayer(ctx) {
  const { Store, Toast, CD2, GRPC, Sub, ResumeTip, OnlineSub } = ctx;
  return Object.assign(createBuiltinBindings(ctx), {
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

    async open(list, index, seek) {
      this.build();
      if (this.onKey) document.addEventListener('keydown', this.onKey); // 同一函数重复 add 不会叠
      this.list = list;
      this.isOpen = true;
      this.el.classList.add('on');
      this.applyPvRect();
      this.wake();
      await this.load(index || 0, seek);
    },

    close() {
      this.isOpen = false;
      if (this.onKey) document.removeEventListener('keydown', this.onKey);
      clearTimeout(this.hideTimer);
      this.hideTimer = null;
      this.el.classList.remove('on');
      this.video.pause();
      this.video.removeAttribute('src');
      this.video.load();
      this.saveProgress();
      if (OnlineSub) OnlineSub.onClose();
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
      // 换集时清掉上一集的字幕（本地与在线字幕一起清）
      Sub.clear();
      const sb = $('.c2p-pv-sub', this.el);
      if (sb) sb.classList.remove('on');
      if (OnlineSub) OnlineSub.onItemChange(item);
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

    saveProgress() {
      if (this.item) {
        this.item.progress = Math.floor(this.video.currentTime || 0);
        if (this.list) Store.putList(this.list);
      }
    },
  });
}
