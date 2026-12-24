// 在线字幕浮层：双语两行渲染、字号/底部距离/透明度/描边、拖动调整位置。
// 挂在内置播放器根节点（.c2p-pv）内，绝对定位跟随 video 元素矩形。
// 渲染逻辑移植自 115 字幕助手 2.0（JAV 播放器版），改成相对播放器根节点定位（播放器
// 有全屏/窗口/最小化三种形态，不能用 position:fixed 贴视口）。

import { clamp } from '../../core/utils/misc.js';

export function createSubtitleOverlay({ getVideo, getHost, getSettings, save }) {
  return {
    el: null,
    zh: null,
    en: null,
    editing: false,
    _rect: '',

    ensure() {
      const host = getHost && getHost();
      if (!host) return null;
      if (this.el && this.el.isConnected && this.el.parentNode === host) return this.el;
      this.destroy();
      const el = document.createElement('div');
      el.className = 'c2p-os-ov';
      el.innerHTML = '<div class="c2p-os-zh"></div><div class="c2p-os-en"></div><div class="c2p-os-drag">拖动调整字幕位置</div>';
      host.appendChild(el);
      this.el = el;
      this.zh = el.querySelector('.c2p-os-zh');
      this.en = el.querySelector('.c2p-os-en');
      el.addEventListener('pointerdown', (ev) => {
        if (!this.editing || !getVideo || !getVideo()) return;
        ev.preventDefault();
        ev.stopPropagation();
        const s = getSettings();
        const startY = ev.clientY, startBottom = s.bottom;
        try { el.setPointerCapture(ev.pointerId); } catch (e) { /* 老浏览器忽略 */ }
        const move = (e) => {
          const video = getVideo();
          if (!video) return;
          const r = video.getBoundingClientRect();
          s.bottom = clamp(startBottom + (startY - e.clientY) * 100 / Math.max(1, r.height), 0, 65);
          if (save) save();
          this.place();
        };
        const end = () => {
          el.removeEventListener('pointermove', move);
          el.removeEventListener('pointerup', end);
          el.removeEventListener('pointercancel', end);
        };
        el.addEventListener('pointermove', move);
        el.addEventListener('pointerup', end);
        el.addEventListener('pointercancel', end);
      });
      return el;
    },

    place() {
      const el = this.el, video = getVideo && getVideo();
      if (!el || !video || !el.isConnected) return;
      const host = getHost && getHost();
      if (!host) return;
      const s = getSettings();
      const vr = video.getBoundingClientRect();
      const hr = host.getBoundingClientRect();
      const key = [
        Math.round(vr.left - hr.left), Math.round(vr.top - hr.top), Math.round(vr.width), Math.round(vr.height),
        s.bottom, s.zhSize, s.enSize, s.opacity, s.outline ? 1 : 0
      ].join(',');
      if (key === this._rect) return;
      this._rect = key;
      el.style.left = `${vr.left - hr.left}px`;
      el.style.top = `${vr.top - hr.top}px`;
      el.style.width = `${vr.width}px`;
      el.style.height = `${vr.height}px`;
      el.style.paddingBottom = `${Math.round(vr.height * s.bottom / 100)}px`;
      el.style.setProperty('--c2p-os-zh', `${s.zhSize}px`);
      el.style.setProperty('--c2p-os-en', `${s.enSize}px`);
      el.style.setProperty('--c2p-os-bg', String((Number(s.opacity) || 0) / 100));
      el.style.setProperty('--c2p-os-shadow', s.outline ? '0 2px 4px #000, 0 0 8px #000' : 'none');
    },

    // 传入已按双语分好栏的文本；空字符串表示当前没有字幕
    paint(zh, en) {
      if (!this.el) return;
      this.zh.textContent = zh || '';
      this.en.textContent = en || '';
    },

    setEditing(on) {
      this.editing = !!on;
      if (this.el) this.el.classList.toggle('editing', this.editing);
    },

    setVisible(on) {
      if (this.el) this.el.classList.toggle('on', !!on);
    },

    destroy() {
      if (this.el) this.el.remove();
      this.el = this.zh = this.en = null;
      this._rect = '';
      this.editing = false;
    }
  };
}
