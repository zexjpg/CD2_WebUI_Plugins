// 旧版书签带的 DOM 构建与渲染：独立细线、刻度、进度头、打点按钮、鼠标热区、拖动微调
//
// 从 player/legacy/bookmark-band.js 拆出来的方法组：方法体逐字节搬运，
// 通过 Object.assign 合并回原对象（this.xxx 互调语义不变）。
import { $, $$, isVisible } from '../../core/utils/dom.js';
import { fmtTime } from '../../core/utils/format.js';
import { clamp } from '../../core/utils/misc.js';
export function createLegacyBandView(ctx) {
  const { store, ui, playerView } = ctx;
  return {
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

      const off = store.settings.barOffset;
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

    timeAt(clientX) {
      if (!this.track || !this.video || !this.video.duration) return null;
      const r = this.track.getBoundingClientRect();
      const p = clamp((clientX - r.left) / (r.width || 1), 0, 1);
      return p * this.video.duration;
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

    hideChrome() {
      if (this.bar) this.bar.style.display = 'none';
      if (this.pbtn) this.pbtn.style.display = 'none';
      if (this.hot) this.hot.style.display = 'none';
      if (this.qbtn) this.qbtn.classList.remove('on');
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
          if (this.list) await store.putList(this.list);
          el.title = fmtTime(b.t) + (b.label && b.label !== fmtTime(b.t) ? '  ' + b.label : '') + (b.note ? ' · ' + b.note : '');
          ui.renderMarks();
        };
        document.addEventListener('mousemove', move);
        document.addEventListener('mouseup', up);
      });
    },

    bind() {
      if (this.onKey) return;
      this.onKey = (e) => {
        const tag = (e.target.tagName || '').toLowerCase();
        if (tag === 'input' || tag === 'textarea' || e.target.isContentEditable) return;
        if (playerView.isOpen) return;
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
}