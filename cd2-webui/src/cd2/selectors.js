// CD2 页面 DOM 选择器集中处。
//
// 规则：
// - 这里只放「CD2 自己的 DOM」的选择器（第三方契约）。我们自己的 `.c2p-*` 类名不进这里，
//   它们是我们自己控制的，改了同步改 CSS 即可。
// - 每个选择器注明用途、适用界面版本、以及兜底/已知坑。CD2 改版时先改这个文件。
// - 多级兜底的选择器保持原来的写法（用逗号或 || 串起来），不要「顺手简化」——
//   多一层兜底就多撑一次 CD2 改版。
//
// 改动这个文件后请跑：npm run build（含 check-imports）与 npm test。

export const SEL = {
  /* ---------- 文件列表（新旧版通用） ---------- */

  // 文件列表容器：先限定在容器内找行，找不到再退到全局（新版 CD2 容器类名可能对不上）
  fileListScope: '.file-list, .file-grid, .files-page',
  // 文件行：类名优先，依次兜底到网格项、aria-label 以 Open 开头的按钮
  fileRow: '.file-row',
  fileRowAlt: '.file-grid-item',
  fileRowAria: '[role="button"][aria-label^="Open "]',
  // 兜底：没有 role=button 的裸 aria-label 行（切换目录后找目标文件用）
  fileRowAriaLoose: '[aria-label^="Open "]',
  // 行内文件名：三个类名依次兜底
  fileName: '.file-name-text',
  fileNameAlt: '.file-name',
  fileNameGrid: '.file-grid-name',
  // 行内文件大小
  fileSize: '.file-size',
  // 行内图标（用于判断目录：有 .fa-folder 或 class 含 folder）
  fileIcon: '.file-icon i, .file-icon',
  folderIcon: '.fa-folder',
  // 行内勾选框
  rowCheckbox: 'input[type=checkbox]',
  rowCheckboxBox: '.file-checkbox',
  // 面包屑（URL 没有 ?path= 时用它推断当前目录）
  breadcrumbBar: '.files-breadcrumb-bar',
  breadcrumbItem: '.breadcrumb > *',
  // 面包屑项（切换目录时点它）
  breadcrumbItemAlt: '.files-breadcrumb-bar .breadcrumb-item',

  /* ---------- 新版播放器（核心 1.2.x / .mc-player；音乐是 .ap-root） ---------- */

  // 播放器根节点
  mcPlayer: '.mc-player',
  // 音乐播放器根节点（没有 .mc-player，靠它自己的进度条认）
  apRoot: '.ap-root',
  apSeek: '.ap-root .pl-seek[role="slider"]',
  // 进度条（带 aria-valuenow / aria-valuemax，整秒；任何解码方式下都有）
  seekBar: '.pl-seek[role="slider"]',
  // 进度条裸类名（窗口化时用它读 aria-valuemax 判断时长是否就绪）
  seekPlain: '.pl-seek',
  // 控制条根节点（带 .pl-hidden 表示已自动隐藏）
  plRoot: '.pl-root',
  // 画面点击层（补 pointermove 叫醒控制条时打在这里）
  plTap: '.pl-tap',
  // 标题
  plTitle: '.pl-title',
  apTitle: '.ap-title',
  plTitleBig: '.pl-title-big',
  plTitles: '.pl-titles',
  // 时间显示（校准 aria 单位；「＋书签」按钮的锚点）
  plTime: '.pl-time',
  apTime: '.ap-time',
  // 播放控制区（时间显示的兜底锚点）
  plTransport: '.pl-transport',
  // 工具按钮行第一个按钮（限制「＋书签」按钮不越过它）
  plToolsFirstBtn: '.pl-tools > button',
  // 解码器画面的 aria-label 承载元素（标题兜底）
  mcDecLabel: '.mc-dec[aria-label]',
  mcVideoLabel: '[aria-label].mc-video',
  // 真正出画面的 video：镜像用的 video.mc-dec-copy 不参与播放，不认
  playerVideo: 'video.avplayer-video, video.mc-video',
  // 新版播放器关闭按钮（两套控制条结构都试）
  mcCloseBtn: '.mc-player .pl-top button[aria-label="关闭"]',
  mcCloseBtnAlt: '.mc-player .pl-chrome button[aria-label="关闭"]',

  /* ---------- 旧版播放器（核心 1.1.x / viewer） ---------- */

  // 媒体查看器对话框
  viewerDialog: '[role="dialog"][aria-label="媒体查看器"]',
  viewerDialogClose: '[role="dialog"][aria-label="媒体查看器"] button[aria-label="关闭"]',
  viewerDialogCloseAlt: '[role="dialog"][aria-label="媒体查看器"] [aria-label="关闭"]',
  viewerOverlay: '.viewer-overlay',
  viewerVideo: '.viewer-media video',
  viewerTitle: '.viewer-title',
  // canvas 模式（页面内解码，没有 video）的进度条
  legacySlider: '[role="slider"][aria-label="播放位置"]',

  /* ---------- 其它 ---------- */

  // 解码器钩子的后手：监听 cd-player.js 脚本加载完成
  cdPlayerScript: 'script[src*="cd-player.js"]'
};
