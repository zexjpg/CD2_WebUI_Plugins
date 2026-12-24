// 新版播放器门面（原 NP）。
//
// 1.2.x 的播放器是 .mc-player（音乐是 .ap-root）里的一套自绘控制条：
//   .pl-root          控制条根节点，带 .pl-hidden 表示已自动隐藏
//   .pl-chrome        控制条层（隐藏时 opacity:0 且不响应指针）
//   .pl-top           顶栏（关闭、标题、徽标、保持显示控制条）
//   .pl-bottom        底栏：.pl-seek[role=slider] 进度条 + .pl-tools 按钮行
// 进度条带 aria-valuenow / aria-valuemax（整秒），任何解码方式下都有。
// 这里把「当前时间 / 时长 / 跳转 / 标题 / 路径」收拢成一个门面，书签带只跟它打交道。

import { $, $$ } from '../../core/utils/dom.js';
import { parseTime } from '../../core/utils/format.js';
import { clamp, sleep } from '../../core/utils/misc.js';
import { Hook, wrapDecoders } from './decoder-hook.js';
import { SEL } from '../../cd2/selectors.js';
import { createNewPlayerPlaces } from './places.js';
import { pageWin } from '../../core/utils/page.js';

/**
 * @param {object} deps
 * @param {{ templateUrl: Function, abs: Function, buildDirect: Function }} deps.grpc
 * @param {() => void} deps.onSwap 换片成功后通知书签带按 path 重新认条目
 */
export function createNewPlayerFacade({ grpc, onSwap }) {
  return Object.assign(createNewPlayerPlaces({}), {
    find() {
      const on = (e) => {
        if (!document.contains(e)) return false;
        const r = e.getBoundingClientRect();
        return r.width > 160 && r.height > 60;
      };
      const player = $$(SEL.mcPlayer).find(on);
      if (player) return player;
      // 音乐播放器没有 .mc-player，靠它自己的进度条认
      const seek = $$(SEL.apSeek).find(on);
      return seek ? (seek.closest(SEL.apRoot) || seek) : null;
    },

    bind(el) {
      this.el = el;
      this.seekBar = $(SEL.seekBar, el);
      this.chrome = $(SEL.plRoot, el) || el;
      this.dec = this.video = null;
      this.refresh();
      this.calibrate();
    },

    // 解码器 / video 可能比播放器节点晚出现，每轮轮询都重新认一次
    refresh() {
      if (!this.el) return;
      wrapDecoders(pageWin().CdMedia);

      this.dec = null;
      for (const d of Hook.decoders) {
        if (d.destroyed) { Hook.decoders.delete(d); continue; }
        if (d.container && this.el.contains(d.container)) { this.dec = d; break; }
      }
      // 镜像用的 video.mc-dec-copy 不参与播放，只认真正出画面的两个
      this.video = $(SEL.playerVideo, this.el);
    },

    /* ---------- 读 ---------- */
    aria(name) {
      return this.seekBar ? (parseFloat(this.seekBar.getAttribute(name)) || 0) : 0;
    },

    // aria 值正常是整秒；万一哪天改成毫秒，用控制条上显示的时间校准回来
    calibrate() {
      this.scale = 1;
      const max = this.aria('aria-valuemax');
      const tEl = $(SEL.plTime, this.el) || $(SEL.apTime, this.el);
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
      const t = $(SEL.plTitle, el) || $(SEL.apTitle, el) || $(SEL.plTitleBig, el) ||
        $(SEL.mcDecLabel, el) || $(SEL.mcVideoLabel, el);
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
      const target = $(SEL.plTap, this.el) || this.el;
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
      try { tpl = await grpc.templateUrl(grpc.abs(fullPath)); } catch (e) { console.warn('[CD2PL·M] 换片拿直链失败', e); return false; }
      if (!tpl) return false;
      const url = grpc.buildDirect(tpl);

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
      const tEl = $(SEL.plTitles, this.el) || $(SEL.plTitle, this.el);
      if (tEl) tEl.textContent = name;

      this.swapCtx = this.swapCtx || { from: from, fromPlaces: fromPlaces };
      onSwap(); // 书签带按 path 重新认条目（syncItem）
      return true;
    },
  });
}
