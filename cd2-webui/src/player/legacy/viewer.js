// 旧版界面（核心 1.1.x / NEW_UI = false）的播放器检测与进度条 shim。
//
// 旧版播放器是 [role=dialog][aria-label=媒体查看器] + 原生 <video controls>；
// webui 3.2.x 页面内解码（canvas）时没有 video，进度条是 role=slider，
// 用 sliderShim 把它包装成「假 video」给书签带用。
//
// 新版界面下这个 slider 属于 .mc-player，由 player/new-ui/facade.js 管，这里不碰。

import { $, $$, isVisible } from '../../core/utils/dom.js';
import { SEL } from '../../cd2/selectors.js';

/**
 * @param {object} deps
 * @param {() => boolean} deps.isNewUi 延迟取值（模式探针在 boot 时才确定）
 */
export function createLegacyViewer({ isNewUi }) {
  return {
    findVideo() {
      const ov = $(SEL.viewerDialog) || $(SEL.viewerOverlay);
      if (ov && isVisible(ov)) {
        const v = $('video', ov) || $(SEL.viewerVideo, ov);
        if (v) return { overlay: ov, video: v, mode: 'video' };
      }

      const sl = $(SEL.legacySlider);
      if (sl && isVisible(sl) && !isNewUi()) {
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
}
