import { APP, VERSION } from '../core/constants.js';
import { createExporter } from '../core/export/exporter.js';
import { createGrpcClient } from '../core/grpc/client.js';
import { createDefaultSettings } from '../core/settings.js';
import { createStore } from '../core/storage/store.js';
import { esc, fmtTime, parseTime } from '../core/utils/format.js';
import { clamp, debounce } from '../core/utils/misc.js';
import { joinMount } from '../core/utils/path.js';
import { mode } from './mode.js';
import { createBoot } from './boot.js';
import { createCd2Page } from '../cd2/page.js';
import { createLegacyViewer } from '../player/legacy/viewer.js';
import { hookPlayerScript } from '../player/new-ui/decoder-hook.js';
import { createNewPlayerFacade } from '../player/new-ui/facade.js';
import { createCd2WindowMode } from '../player/new-ui/window-mode.js';
import { createNewUiBookmarkBand } from '../player/new-ui/bookmark-band.js';
import { createLegacyBookmarkBand } from '../player/legacy/bookmark-band.js';
// 样式单独放 CSS 文件（?inline 拿字符串，注入方式与原脚本完全一致）
import { DRAWER_TEMPLATE } from '../features/drawer/template.js';
import { createDrawerShell } from '../features/drawer/shell.js';
import { createPlaylistPanel } from '../features/playlist/panel.js';
import { createExportPanel } from '../features/export-panel/panel.js';
import { createInspectPanel } from '../features/inspect/panel.js';
import { createPlaybackPanel } from '../playback/panel.js';
import { createToast } from '../features/toast/toast.js';
import { createResumeTip } from '../features/resume-tip/resume-tip.js';
import { createMoviePreview } from '../features/movie-preview/controller.js';
import { createBookmarkEditor } from '../features/editors/bookmark-editor.js';
import { createItemEditor } from '../features/editors/item-editor.js';
import { createSubtitles } from '../player/builtin/subtitles.js';
import { createBuiltinPlayer } from '../player/builtin/player.js';
import { createOnlineSubtitles } from '../features/online-subtitles/controller.js';
import { pageWin } from '../core/utils/page.js';
import { createBuiltinControls } from '../player/builtin/controls.js';
import STYLES from '../styles/index.css?inline';

export function start() {
// Phase 1 基线：原始脚本主体保留；Phase 2 起纯函数/常量逐步抽到 src/core/。
// 不要在这个文件里新增功能；只做“搬走实现 + 改成 import”的最小改动。


(function () {
  'use strict';
  if (pageWin().__CD2PL_M__) return;
  pageWin().__CD2PL_M__ = true;

  /* ==================================================================
   * 0.1 常量
   * ================================================================== */


  // WebDAV 默认地址跟随当前页面的协议和端口（支持 19798/19799/29798/29799 及 https）
  const CRED_ORIGIN = location.protocol + '//anonymous:@' + location.host;

  const DEFAULT_SETTINGS = createDefaultSettings(CRED_ORIGIN);

  /* ==================================================================
   * 2. 存储层
   * ================================================================== */
  const Store = createStore(DEFAULT_SETTINGS);

  // 装配顺序注意：GRPC 只依赖 Store，但 CD2 / NP 在「构造时」就要拿到它，
  // 所以必须在这里装配（原脚本里 GRPC 声明在 6.5 节，只在方法体里被引用，
  // 改成工厂注入后如果还留在后面就会踩 const 的 TDZ）。
  const GRPC = createGrpcClient({ store: Store });

  // 抽屉模板：UI.mount() 要用，而 UI 在 7 节构造，所以常量必须在它之前就位
  const TEMPLATE = DRAWER_TEMPLATE;

  /* ==================================================================
   * 3. CD2 页面适配
   * ================================================================== */
  const CD2 = createCd2Page({ store: Store, grpc: GRPC, getUi: () => UI });

  // 旧版界面的播放器检测（只给 PlayerOld 用；新版界面不碰）
  const LegacyViewer = createLegacyViewer({ isNewUi: () => mode.newUi });

  const NP = createNewPlayerFacade({
    grpc: GRPC,
    // 换片成功后让书签带按 path 重新认条目（原来直接写 Player.resumed）
    onSwap: () => { Player.resumed = false; }
  });

  /* ==================================================================
   * 4. Toast
   * ================================================================== */
  const Toast = createToast();

  /* ==================================================================
   * 4.5 续播提示条
   * ================================================================== */
  const ResumeTip = createResumeTip({ fmtTime });

  /* ==================================================================
   * 4.6 书签编辑面板（播放器内和书签列表共用）
   * ================================================================== */
  const BmEditor = createBookmarkEditor({ Store, fmtTime, parseTime, esc, clamp });

  /* 条目编辑器：显示名（alias）、备注（note）、地址（rel，默认锁定）。
   * alias/note 留空 = 回到文件名；地址要勾「解锁修改」才能动，防止误改匹配不上文件 */
  const ItemEditor = createItemEditor({ Store, esc, clamp });

  // UI / PlayerView 在下面才定义，这里用惰性引用，避免 const 的 TDZ（同时切断循环依赖）
  const uiRef = {
    renderMarks: (...a) => UI.renderMarks(...a),
    renderLists: (...a) => UI.renderLists(...a)
  };
  // PlayerView（自建播放器）在 7.5 才定义，这里用惰性引用：属性走 getter/setter，方法走转发
  const playerViewRef = {
    get isOpen() { return PlayerView.isOpen; },
    get item() { return PlayerView.item; },
    get list() { return PlayerView.list; },
    set list(v) { PlayerView.list = v; },
    open: (...a) => PlayerView.open(...a),
    load: (...a) => PlayerView.load(...a),
    paintMarks: (...a) => PlayerView.paintMarks(...a)
  };

  const Player = createNewUiBookmarkBand({
    np: NP, store: Store, cd2: CD2, toast: Toast,
    ui: uiRef, bmEditor: BmEditor, resumeTip: ResumeTip, playerView: playerViewRef
  });

  const Cd2Win = createCd2WindowMode({ store: Store, toast: Toast });

  const PlayerOld = createLegacyBookmarkBand({
    store: Store, cd2: CD2, toast: Toast,
    ui: uiRef, bmEditor: BmEditor, resumeTip: ResumeTip, playerView: playerViewRef
  });

  /* ==================================================================
   * 6. 导出
   * ================================================================== */
  const Exporter = createExporter({ store: Store, app: APP, version: VERSION });

  /* ==================================================================
   * 6.5 gRPC-Web 轻客户端：只用来把「路径」换成「浏览器可播的直链」
   * 实现在 core/grpc/client.js；装配已提前到 Store 之后（见上面的注释）。
   * ================================================================== */

  /* ==================================================================
   * 7. UI
   * ================================================================== */
  // UI 拆成 5 个方法组（features/ 与 playback/），装配时用 Object.assign 合并：
  // 方法之间用 this.xxx 互调，合并后 this 仍指向 UI，行为与原单一对象完全一致。
  const uiCtx = {
    Store, CD2, Toast, NP, Player, PlayerOld, Exporter, GRPC, BmEditor, ItemEditor, TEMPLATE,
    MoviePreview: null,           // 7.6 才构造（要 PlayerView），构造后补进 uiCtx；bind() 在 boot 才跑
    PlayerView: playerViewRef,   // 惰性引用：PlayerView 在 7.5 才定义
    getNewUi: () => mode.newUi       // 界面模式在 boot 里才由探针确定，不能按值传
  };

  const UI = Object.assign(
    {root: null, drawer: null, open: false, tab: 'lists', lastCheck: null,},
    createDrawerShell(uiCtx),
    createPlaybackPanel(uiCtx),
    createPlaylistPanel(uiCtx),
    createExportPanel(uiCtx),
    createInspectPanel(uiCtx)
  );

  /* ==================================================================
   * 7.4 字幕（srt / vtt）与在线字幕（迅雷 / SubtitleCat）
   * ================================================================== */
  const Sub = createSubtitles({ GRPC });

  // 在线字幕面板/浮层：getVideo/getHost 用惰性取值（PlayerView 在下面才装配），
  // 面板与浮层挂在内置播放器根节点内，只适配自建播放器。
  const OnlineSub = createOnlineSubtitles({
    Store, Toast, Sub,
    getVideo: () => PlayerView.video,
    getHost: () => PlayerView.el
  });

  /* ==================================================================
   * 7.5 自建播放器：播播放列表，不刷新页面、跨目录连播、书签嵌在进度条
   * ================================================================== */
  // 自建播放器拆成「生命周期」+「控制条绘制」两组，装配时合并（this 语义不变）
  const pvCtx = { Store, Toast, UI, CD2, GRPC, BmEditor, Sub, ResumeTip, joinMount, OnlineSub };

  const PlayerView = Object.assign(
    {el: null, video: null, list: null, item: null, index: 0, urlCache: {}, hideTimer: null, onKey: null, isOpen: false, saveTick: 0,},
    createBuiltinPlayer(pvCtx),
    createBuiltinControls(pvCtx)
  );

  /* ==================================================================
   * 7.6 悬停预览影片信息（仅新版界面；boot 里 UI 挂载后再 mount 浮层）
   * ================================================================== */
  // 放在 PlayerView 之后构造：浮层里的「▶ 播放」/ 无 NFO 文件清单里的视频链接
  // 用 PlayerView.open 临时单集播放。uiCtx 已建好，这里补上引用（drawer bind() 在 boot 才跑）。
  const MoviePreview = createMoviePreview({
    Store, GRPC, CD2, Toast, PlayerView,
    isNewUi: () => mode.newUi
  });
  uiCtx.MoviePreview = MoviePreview;

  /* ==================================================================
   * 8. 模板
   * ================================================================== */
  // 模板已抽到 features/drawer/template.js；装配提前到顶部（UI 构造时要用）

  /* ==================================================================
   * 9. 样式
   * ================================================================== */
  const STYLE = STYLES;

  /* ==================================================================
   * 10. 启动
   * ================================================================== */
  const boot = createBoot({
    Store, CD2, UI, Player, PlayerOld, Cd2Win, LegacyViewer, PlayerView,
    Exporter, BmEditor, ItemEditor, Toast, MoviePreview, OnlineSub, STYLE, hookPlayerScript, debounce
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();
}
