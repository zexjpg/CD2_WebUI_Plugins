// CD2 播放器窗口化（NEW_UI 专属，实验功能，设置里可开关）。
//
// 用 CSS 把全屏的 .mc-player 压成右下角浮窗（位置/尺寸记忆），不碰 CD2 的
// 解码与内部状态；注入拖动把手和缩放角。CD2 更新改 DOM 结构时最多失效，
// 关掉开关即可恢复，不影响其他功能。由 Player.watch 循环保持（300ms）。

import { $ } from '../../core/utils/dom.js';
import { clamp } from '../../core/utils/misc.js';
import { SEL } from '../../cd2/selectors.js';

/**
 * @param {object} deps
 * @param {{ settings: object, saveSettings: () => Promise<void> }} deps.store
 * @param {{ show: (msg: string, ms?: number) => void }} deps.toast
 */
export function createCd2WindowMode({ store, toast }) {
  return {
    rz: null,
    tg: null,
    dragBound: null,

    // watch 循环调用：按开关对小窗化做增删；切换按钮始终存在（全屏态也要能一键窗口化）
    watch() {
      const mc = $(SEL.mcPlayer);
      if (!mc) {
        if (this.rz) { this.rz = this.tg = null; this.dragBound = null; }
        return;
      }
      this.ensureToggle(mc);
      if (store.settings.cd2WinMode) {
        // wasm open 进行中改容器尺寸会杀流（时长 0 且进度卡死，且本会话救不回来）——
        // 时长就绪（aria-valuemax > 0）后才应用；未就绪先保持全屏，就绪后下轮自动窗口化
        const seek = mc.querySelector(SEL.seekPlain);
        const dur = seek ? parseFloat(seek.getAttribute('aria-valuemax') || '0') : 0;
        if (dur > 0) this.apply(mc);
        else if (mc.classList.contains('c2p-win')) this.restore(mc);
      } else this.restore(mc);
    },

    apply(mc) {
      if (!mc.classList.contains('c2p-win')) {
        mc.classList.add('c2p-win');
        // 没有记忆位置时放右下角（首次启用）
        if (!store.settings.cd2WinRect) {
          const w = 560, h = 316;
          store.settings.cd2WinRect = {
            x: Math.max(8, innerWidth - w - 24),
            y: Math.max(8, innerHeight - h - 24),
            w, h
          };
          store.saveSettings();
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
          store.settings.cd2WinMode = !store.settings.cd2WinMode;
          store.saveSettings();
          this.watch();
          toast.show(store.settings.cd2WinMode ? '已切换为窗口播放（位置和开关都会记住）' : '已恢复全屏播放', 1500);
        }, true);
      }
      this.paintToggle();
    },

    paintToggle() {
      if (!this.tg) return;
      const win = !!store.settings.cd2WinMode;
      this.tg.textContent = win ? '⛶' : '⧉';
      this.tg.title = win ? '恢复全屏播放' : '窗口化播放（右下浮窗，按住画面拖动移动，位置和状态会记住）';
    },

    paintRect(mc) {
      const r = store.settings.cd2WinRect;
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
      store.settings.cd2WinRect = { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
      store.saveSettings();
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
}
