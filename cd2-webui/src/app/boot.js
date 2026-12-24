// 启动流程（原脚本第 10 节）。
//
// 只依赖注入进来的实例：模式探针 → 注入样式 → Store.init → UI.mount → 按界面模式起轮询
// （新版：书签刻度 + 直链换片；旧版：原生 video / slider 书签带）。
//
// 本模块只导出工厂，求值时不做事——document-start 阶段的事由 main.js 的解码器钩子负责。

import { VERSION } from '../core/constants.js';
import { pageWin } from '../core/utils/page.js';
import { mode } from './mode.js';

export function createBoot({
  Store, CD2, UI, Player, PlayerOld, Cd2Win, LegacyViewer, PlayerView,
  Exporter, BmEditor, ItemEditor, Toast, MoviePreview, OnlineSub, STYLE, hookPlayerScript, debounce
}) {
  // 生命周期句柄：boot 里起的所有轮询和观察者都记下来，stop() 统一释放
  let intervals = [];
  let observers = [];
  let stopped = false;

  function stop() {
    stopped = true;
    for (const id of intervals) clearInterval(id);
    intervals = [];
    for (const mo of observers) { try { mo.disconnect(); } catch (e) { /* 已断开 */ } }
    observers = [];
    if (MoviePreview) { try { MoviePreview.destroy(); } catch (e) { /* 忽略 */ } }
    if (OnlineSub) { try { OnlineSub.destroy(); } catch (e) { /* 忽略 */ } }
  }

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
      if (!window.indexedDB) {
        console.warn('[CD2PL·M] 需要 IndexedDB');
        try { Toast.show('浏览器不支持 IndexedDB，书签列表无法保存', 5000); } catch (e) { /* 没有 body 就算了 */ }
        return;
      }

      // 双模式探针：不退出，按结果选择适配层
      mode.newUi = await hasWebPlayer();
      console.log('[CD2PL·M] v' + VERSION + ' 界面模式：' +
        (mode.newUi ? '新版（书签刻度 + 直链换片，跨目录不刷新）' : '旧版（原版书签带 + CD2 播放器流程）'));

      const style = document.createElement('style');
      style.textContent = STYLE;
      document.head.appendChild(style);

      // 旧版脚本也装着时，它的 .pl-root 规则会压到 CD2 播放器自己的 .pl-root 上，这里按官方样式还原回去
      if (pageWin().__CD2PL_LOADED__) {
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
      const mo = new MutationObserver(redecorate);
      mo.observe(document.body, { childList: true, subtree: true });
      observers.push(mo);
      CD2.decorateRows();
      if (stopped) return;

      if (mode.newUi) {
        // 悬停预览影片信息（仅新版界面；旧版冻结不启用）
        if (MoviePreview) {
          try { MoviePreview.mount(); } catch (e) { console.warn('[CD2PL·M] 影片预览浮层挂载失败', e); }
        }
        // 解码器钩子：播放器脚本 cd-player.js 已经加载过就直接包；还没加载就盯着它，
        // 等 <script> 加载完成（window.CdMedia 刚写好、播放器还没开始用）再包一次
        hookPlayerScript();

        // 监听新版播放器（书签刻度 / 直链换片）
        let warned = false;
        intervals.push(setInterval(() => {
          try {
            Player.watch();
            Cd2Win.watch(); // 播放器窗口化（设置开关控制，无播放器时自动空转）
          } catch (e) {
            if (!warned) { warned = true; console.warn('[CD2PL·M] 播放器适配出错（只提示一次）', e); }
          }
        }, 300));
      } else {
        // 旧版界面：轮询旧版播放器（原生 video 或 slider shim），接旧版书签带
        intervals.push(setInterval(() => {
          try {
            const found = LegacyViewer.findVideo();
            if (found) PlayerOld.attach(found.video, found.overlay, found.mode);
            else if (PlayerOld.video) PlayerOld.detach();
          } catch (e) { console.warn('[CD2PL·M] 旧版播放器适配出错', e); }
        }, 600));
      }

      if (pageWin().__CD2PL_LOADED__ || pageWin().__CD2PL2__) {
        setTimeout(() => Toast.show('检测到旧版/新版单版脚本也在运行，建议停用它们（本脚本已覆盖两版界面）', 5000), 800);
      }

      console.log('[CD2PL·M] v' + VERSION + ' 已加载');
      // 调试导出（console 里可查内部状态；不影响功能）
      pageWin().__CD2PL_DBG = { VERSION, CD2, Store, UI, Exporter, PlayerView, BmEditor, ItemEditor, Toast, Cd2Win, MoviePreview, OnlineSub, stop, NEW_UI: () => mode.newUi };
    } catch (e) {
      console.error('[CD2PL·M] 启动失败', e);
      // 给用户一句能看懂的提示（控制台里有完整堆栈）
      try {
        Toast.show('脚本启动失败：' + ((e && e.message) || '未知错误') + '（详见控制台）', 6000);
      } catch (e2) { /* Toast 也不可用（例如页面还没有 body） */ }
    }
  }

  boot.stop = stop;
  return boot;
}
