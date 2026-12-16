// 播放路由的共享操作：关播放器、拉起播放器、等就绪、逐级切目录、按名字找行点开。
// 这些是三个 controller 共用的「手和脚」，不含路由决策。
//
// 方法之间仍用 this.xxx 互调（waitSeek→seekInPlayer、gotoDir→waitPath/rowByName、
// clickFile→rowByName/waitPlayer、bootstrapPlayer→clickFile），所以必须作为同一个对象返回。
// 方法体从原 playback/core.js 逐字搬来，只把外部依赖改成从 deps 取。

import { $, $$ } from '../core/utils/dom.js';
import { sleep } from '../core/utils/misc.js';
import { isMedia } from '../core/constants.js';
import { SEL } from '../cd2/selectors.js';

/**
 * @param {object} deps
 * @param {object} deps.CD2 页面适配（cd2/page.js）
 * @param {object} deps.NP 新版播放器门面
 * @param {object} deps.Player 新版书签带（取 .el、调 .seek）
 * @param {object} deps.PlayerOld 旧版书签带（取 .video）
 * @param {object} deps.Toast
 */
export function createPlaybackHelpers({ CD2, NP, Player, PlayerOld, Toast }) {
  return {
    // 新版播放器是盖住整个窗口的 .mc-player，开着时文件列表点不到，换片前先关掉
    closePlayer() {
      const btn = $(SEL.mcCloseBtn) ||
        $(SEL.mcCloseBtnAlt);
      if (btn) btn.click();
      return !!btn;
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
        const items = $$(SEL.breadcrumbItemAlt);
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
        const hit = $$(SEL.fileRowAriaLoose).find((e) => {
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
    }
  };
}
