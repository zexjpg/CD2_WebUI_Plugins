// 默认设置工厂：不直接访问 location，由调用方传入 origin，
// 这样 core 可以在 Node/测试环境里导入而不依赖 DOM。

/**
 * @param {string} credOrigin 例如 `http://localhost:19798`
 * @returns {import('./types.js').Settings}
 */
export function createDefaultSettings(credOrigin) {
  return {
    davBase: `${credOrigin}/dav`,
    // 挂载点 -> 本机目录，只有用 {local} 模板导出时才需要，留空即可
    mountMap: {},
    pinned: false,
    // v1.3.0 起令牌全自动（网页登录态），这两个字段只作历史残留的清空目标
    apiToken: '',
    tokenRoot: '',
    useBuiltinPlayer: true,
    // 旧版界面书签带的定位偏移（video 底部到书签带的距离，避开原生控制条）
    barOffset: 92,
    volume: 1,
    pvMode: 'full',
    pvRect: null,
    pvOpacity: 1,
    playbackRate: 1,
    loopMode: 'off',
    drawerOpen: false,
    drawerRect: null,
    fabPos: null,
    tab: 'lists',
    scrollTop: 0,
    m3uWithBookmarks: false,
    activeListId: '',
    // 界面外观：auto=跟随 CD2 页面主题；light/dark 手动指定
    uiTheme: 'auto',
    // 抽屉背景透明度（0.2~1，1=不透明）；只作用于背景色，文字始终清晰
    uiOpacity: 1,
    // CD2 播放器窗口化（仅新版界面；把全屏 .mc-player 压成浮窗）
    cd2WinMode: false,
    cd2WinRect: null,
    // 悬停预览影片信息（仅新版界面）：鼠标停在文件夹行上读取同目录 .nfo + 本地海报
    moviePreview: true,
    moviePreviewDelay: 500,      // 无缓存时悬停多久才开始读取（毫秒）
    moviePreviewHideDelay: 200,  // 鼠标离开行/浮层后多久隐藏（毫秒）
    moviePreviewCacheDays: 7,    // 预览缓存有效期（天）
    moviePreviewCacheMax: 999,   // 预览缓存条数上限（超出淘汰最旧）
    // 展开过书签的条目 id（保持展开状态，刷新不收起）
    openBm: [],
    // 在线字幕（内置播放器）：字号 / 距画面底部距离 / 底色透明度 / 描边 / 中英位置
    onlineSub: { zhSize: 30, enSize: 23, bottom: 9, opacity: 0, outline: true, inverted: false }
  };
}
