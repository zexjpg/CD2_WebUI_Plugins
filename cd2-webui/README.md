# CloudDrive2 书签列表管理器（CD2 WebUI Plugins）

给 [CloudDrive2](https://github.com/CloudDrive2/CloudDrive2) 网页端加一套**播放列表收藏夹 + 视频书签 + 内置播放器**的油猴脚本。
一个脚本同时适配新版（核心 1.2.x）和旧版（核心 1.1.x）WebUI。

> 这是 3.0 重构线（Vite 打包、模块化源码）的仓库。行为与数据格式兼容 2.5.0 原版，可直接覆盖升级。
> 3.1.0 新增「悬停预览影片信息」（新版界面）：鼠标停在文件夹行上读同目录 `.nfo` + 本地海报，无 `.nfo` 显示文件清单；独立缓存库 `cd2pl_mip`（默认 7 天 / 999 条）；开关与配置都在头部 ⚙ 面板（3.1.1 起开关也移入面板）。3.2.0 起：预览浮层底部「▶ 播放」与无 NFO 文件清单里的视频链接（mp4/m4v/webm/mkv/mov）用内置播放器临时单集播放。
> **3.3.0** 新增「在线字幕」（仅内置播放器）：💬 字幕按钮右键菜单 →「在线搜索字幕…」，迅雷 + SubtitleCat 双源检索、候选试播、双语两行浮层（字号/底部距离/透明度/描边/中英位置/拖动）、时间偏移、校时版本下载。`@grant` 从 `none` 改为 `GM_xmlhttpRequest + unsafeWindow`（跨域与页面 window 钩子）。

---

## 安装

1. 安装 [Tampermonkey](https://www.tampermonkey.net/) 或 ScriptCat。
2. 安装脚本：Release 最新版资产 [`CD2_WebUI_Plugins.user.js`](https://github.com/zexjpg/CD2_WebUI_Plugins/releases/latest/download/CD2_WebUI_Plugins.user.js)（`@updateURL` 指向它，装一次以后自动更新；仓库根目录 `CD2_WebUI_Plugins.js` 为同一构建的源码提交副本）。
3. 打开 CloudDrive2 网页端（支持端口 `19798 / 19799 / 29798 / 29799`，http/https 都行）。
4. 右下角出现悬浮球即加载成功；控制台有 `[CD2PL·M] vX.Y.Z 界面模式：…` 一行。

数据全部存在浏览器本地 IndexedDB（库名 `cd2pl`），不上传任何服务器。

## 用法

| 入口 | 说明 |
|---|---|
| 右下角悬浮球 / `Ctrl+L` | 开合抽屉；`Esc` 关闭（抽屉开着时不会连带关掉播放器） |
| 列表页签 | 新建/切换/重命名/删除列表；文件列表每行有 `＋` 可直接收藏，`批量加` 加勾选文件；条目可拖拽排序、编辑别名/备注、删除 |
| 条目展开 | 展开看该书签列表：点书签跳时间、右键编辑、拖刻度改时间、`＋签` 在当前播放时间打点 |
| 导出页签 | WebDAV / 本地路径两种模板生成地址；导出 m3u（可带书签章节、可只含有效条目）；导出/导入 JSON（全量包或单列表） |
| 检测页签 | 用同源 WebDAV HEAD 批量检测失效条目，可一键清理；支持前缀批量替换 |
| 设置（导出页内） | 界面主题/透明度、书签带偏移、内置播放器开关、书签带显示等 |
| 悬停预览影片信息（新版界面） | 鼠标停在文件夹行上：有缓存立即显示，无缓存 0.5 秒后读 `.nfo` + 本地海报（无 `.nfo` 显示文件清单，最多 10 条超出用「…」）；鼠标可移入浮层滚动/选字/点按钮，移开隐藏；底部「▶ 播放」用内置播放器临时播放 NFO 对应视频，文件清单里可播视频（mp4/m4v/webm/mkv/mov）为链接可直接播放；开关与设置都在头部 ⚙ 面板（启用开关、触发/隐藏延时、缓存有效期/上限、清空缓存） |

**播放**

- 点条目播放：新版界面下跨目录也能不刷新页面直接换片（直链换片），失败自动退回「页面内逐级点目录」再退回「整页跳转续接」。
- 勾选「内置播放器」后，列表播放走脚本自带播放器：进度条、音量、倍速、循环、画中画、字幕（srt/vtt、本地字幕文件）、书签刻度、滚轮调音量、`←/→` ±5s、`B` 打书签、`N/P` 上/下一书签、`Esc` 关闭。
- 在线字幕（内置播放器）：右键 💬 字幕按钮 →「在线搜索字幕…」打开面板；关键词自动按片名/番号填入（可改），搜索后在候选里点「试播」；浮层支持双语、字号、位置、透明度、描边、中英交换与拖动；支持时间偏移与校时下载。
- 书签快捷键：`B` 打点、`[` `]` 前后跳（新版刻度带），旧版界面为 `B` / `N` / `P`。

## 开发

```bash
npm install
npm run dev        # Vite 开发服务器（配合油猴加载 dev 脚本）
npm run build      # check-imports → vite build → check-build
npm test           # 单元 + 结构 + 冒烟 + DOM 集成（vitest）
npm run ci         # build + test（CI 同款）
```

- 纯 JavaScript（ESM 源码，无 TypeScript），产物是**单文件**油猴脚本，不压缩（便于对照），CSS 压缩后内联。
- `@grant GM_xmlhttpRequest + unsafeWindow`、`@run-at document-start`、`@include` 正则保持不变；页面级 `window` 访问统一走 `core/utils/page.js` 的 `pageWin()`；`updateURL/downloadURL` 自 3.2.1 起指向 `https://github.com/zexjpg/CD2_WebUI_Plugins/releases/latest/download/CD2_WebUI_Plugins.user.js`（每次发版必须上传同名资产）。
- 版本号单一来源：`package.json` → 构建注入 `__APP_VERSION__` → 运行时 `VERSION`，`check-build.mjs` 强制校验一致。

### 目录

```text
src/
├─ main.js                 入口：先装解码器钩子，再 start()
├─ app/                    装配层：wire（唯一的实例构造处）/ boot（启动与轮询）/ mode（界面模式）
├─ core/                   纯核心：常量、设置、存储（IndexedDB）、导出（url/m3u/json）、gRPC、工具、subtitle-online（片名匹配/字幕解析）
├─ cd2/                    页面适配：路径、文件行、勾选、行内按钮；selectors.js 集中 CD2 选择器
├─ player/
│  ├─ bookmark-overlay.js  两个书签带共享的书签逻辑
│  ├─ new-ui/              decoder-hook / facade(NP) / places / window-mode / bookmark-band / band-view
│  ├─ legacy/              viewer（findVideo + sliderShim）/ bookmark-band / band-view
│  └─ builtin/             自建播放器：player / bindings / controls / subtitles
├─ features/               抽屉、列表、导出、检测、编辑器、Toast、续播提示、movie-preview（悬停预览影片信息）、online-subtitles（在线字幕）
├─ playback/               播放路由：router + controllers（builtin / cd2-new / cd2-legacy）+ helpers + panel
└─ styles/index.css        样式（?inline 导入）
scripts/                   check-build / check-imports / parity-diff
tests/                     unit / smoke / dom
docs/                      架构、适配器、测试、发布、ADR、各阶段报告、待测清单
```

### 文档索引

| 文档 | 内容 |
|---|---|
| [docs/architecture.md](docs/architecture.md) | 分层、三条硬规则（document-start / TDZ / 自由变量）、方法组拆法、数据兼容、生命周期 |
| [docs/adapters.md](docs/adapters.md) | CD2 页面与三种播放器适配的契约、降级路径、CD2 改版时怎么查 |
| [docs/testing.md](docs/testing.md) | 测试金字塔、门禁脚本、等价性对比、怎么加测试 |
| [docs/release.md](docs/release.md) | 版本号、构建、发布、回滚、数据兼容 |
| [docs/adr/](docs/adr/) | 架构决策记录（为什么这么选） |
| [docs/PENDING-TESTS.md](docs/PENDING-TESTS.md) | 还没在真机逐条确认过的项（**发布前先过**） |
| [docs/REGRESSION-CHECKLIST.md](docs/REGRESSION-CHECKLIST.md) | 真机回归清单 |
| [docs/PHASE1-REPORT.md](docs/PHASE1-REPORT.md) / [PHASE2](docs/PHASE2-REPORT.md) / [PHASE3](docs/PHASE3-REPORT.md) | 各阶段范围与等价性证据 |

### 约束（改代码前先看）

- 不要「搬运时顺手现代化」：搬方法体就逐字节搬，改逻辑单独提一次。
- 工厂注入的依赖在**构造时**读取，必须已在声明之前初始化，否则踩 TDZ（用惰性引用或提前声明）。
- 工具函数和单例必须显式 import / 从 ctx 解构，`npm run build` 的 `check-imports` 会拦。
- CD2 的 DOM 选择器只写在 `cd2/selectors.js`，别的地方写会被 `selectors.test.js` 拦。
- 脚本带 `@grant` 后在油猴沙箱运行：需要读写**页面** `window` 的地方（CdMedia 钩子、`__CD2PL_M__`、`__CD2PL_DBG`）一律用 `pageWin()`（内部走 `unsafeWindow`），不要直接写 `window`；`check-build.mjs` 强制校验 `@grant GM_xmlhttpRequest` 与 `unsafeWindow`。
- `player/new-ui/decoder-hook.js` 必须是 `main.js` 的第一个 import，且求值即安装（`document-start` 时序）。
- 旧版界面（核心 1.1.x）冻结：只保证不白屏、基本可用，不新增功能。

### 已知事项

- 自动化测试无法替代真机：书签刻度定位、跨目录换片、wasm 解码等依赖真实 CD2 页面，见 [docs/PENDING-TESTS.md](docs/PENDING-TESTS.md)。
- `src/player/builtin/bindings.js`（490 行）是一个完整的 `bind()`，尚未再拆。
- Phase 5（Preact 接管抽屉）为可选项，暂未做。
