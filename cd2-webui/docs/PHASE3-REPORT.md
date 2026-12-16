# Phase 3 报告：UI 上帝对象与自建播放器拆分

日期：2026-12-14  
起点：`src/legacy/userscript.js` 2,690 行（Phase 2 结束时）  
终点：**287 行**（纯装配层 + boot）

## 结果

| 模块 | 方法数 | 行数 | 说明 |
|---|---:|---:|---|
| `features/drawer/shell.js` | 8 | 404 | 挂载、悬浮球、拖动/缩放、pin、主题、事件绑定 |
| `playback/panel.js` | 17 | 400 | 播放路由：内置/新版 CD2/旧版 CD2、换片、等就绪、续播 |
| `features/playlist/panel.js` | 5 | 224 | 列表与书签渲染、拖拽排序、批量操作、状态栏 |
| `features/export-panel/panel.js` | 7 | 185 | 导出页：模板、WebDAV、预览、检测、导入导出 |
| `features/inspect/panel.js` | 4 | 116 | 单条检测、全部检测、清理失效、批量替换 |
| `player/builtin/player.js` | 11 | ~600 | 自建播放器：DOM 构建、开关、换片、窗口/迷你、进度落盘 |
| `player/builtin/controls.js` | 12 | ~300 | 控制条绘制：播放/音量/进度/时间/刻度/快捷键/±10s |
| `features/toast/toast.js` | — | 20 | 轻提示 |
| `features/resume-tip/resume-tip.js` | — | 32 | 续播提示条 |
| `features/editors/bookmark-editor.js` | — | 96 | 书签编辑面板 |
| `features/editors/item-editor.js` | — | 114 | 条目编辑面板（别名/备注/地址锁定） |

## 拆分手法：方法组 + `Object.assign`

`UI`（41 个方法）和 `PlayerView`（23 个方法）都是「一个对象字面量装了一堆方法」的形态。
拆法是：

1. 按方法名分组，**方法体逐字节搬到模块里**，不改一个字符；
2. 每个模块导出 `createXxx(ctx)`，把外部依赖从 `ctx` 解构出来（不重命名，所以方法体不用动）；
3. 装配处 `Object.assign(状态字段, group1, group2, …)` 合并。

为什么这样是安全的：对象里的方法之间全部用 `this.xxx` 互调（没有一处 `UI.xxx`），
合并后 `this` 仍指向同一个对象，调用链、事件回调、状态字段读写都和原来完全一致。
拆分脚本本身也做校验：41 + 23 个方法必须「全部分配且只分配一次」，漏一个就报错不写文件。

## 又抓到一个 TDZ（冒烟测试立功）

`uiCtx` 在 7 节构造，但 `TEMPLATE` 原本声明在 8 节 → `Cannot access 'TEMPLATE' before initialization`。
这是上一次真机崩溃的同类问题。修复：把 `const TEMPLATE = DRAWER_TEMPLATE` 上移到顶部常量区。

**装载冒烟测试（`tests/smoke/load.test.js`）在提交前就把它拦下来了**，没有再到真机上才发现。
这条规则现在很明确：`createXxx({ dep })` 的依赖必须在构造点之前初始化，否则传惰性引用。

## 回归：`$ is not defined`（拆分后的自由变量问题）

真机报错：`ReferenceError: $ is not defined at Object.mount`。

原因：切分脚本只把「模块级单例」（Store/Toast/UI…）注入进 ctx，但 `# Phase 3 报告：UI 上帝对象与自建播放器拆分

日期：2026-12-14  
起点：`src/legacy/userscript.js` 2,690 行（Phase 2 结束时）  
终点：**287 行**（纯装配层 + boot）

## 结果

| 模块 | 方法数 | 行数 | 说明 |
|---|---:|---:|---|
| `features/drawer/shell.js` | 8 | 404 | 挂载、悬浮球、拖动/缩放、pin、主题、事件绑定 |
| `playback/panel.js` | 17 | 400 | 播放路由：内置/新版 CD2/旧版 CD2、换片、等就绪、续播 |
| `features/playlist/panel.js` | 5 | 224 | 列表与书签渲染、拖拽排序、批量操作、状态栏 |
| `features/export-panel/panel.js` | 7 | 185 | 导出页：模板、WebDAV、预览、检测、导入导出 |
| `features/inspect/panel.js` | 4 | 116 | 单条检测、全部检测、清理失效、批量替换 |
| `player/builtin/player.js` | 11 | ~600 | 自建播放器：DOM 构建、开关、换片、窗口/迷你、进度落盘 |
| `player/builtin/controls.js` | 12 | ~300 | 控制条绘制：播放/音量/进度/时间/刻度/快捷键/±10s |
| `features/toast/toast.js` | — | 20 | 轻提示 |
| `features/resume-tip/resume-tip.js` | — | 32 | 续播提示条 |
| `features/editors/bookmark-editor.js` | — | 96 | 书签编辑面板 |
| `features/editors/item-editor.js` | — | 114 | 条目编辑面板（别名/备注/地址锁定） |

## 拆分手法：方法组 + `Object.assign`

`UI`（41 个方法）和 `PlayerView`（23 个方法）都是「一个对象字面量装了一堆方法」的形态。
拆法是：

1. 按方法名分组，**方法体逐字节搬到模块里**，不改一个字符；
2. 每个模块导出 `createXxx(ctx)`，把外部依赖从 `ctx` 解构出来（不重命名，所以方法体不用动）；
3. 装配处 `Object.assign(状态字段, group1, group2, …)` 合并。

为什么这样是安全的：对象里的方法之间全部用 `this.xxx` 互调（没有一处 `UI.xxx`），
合并后 `this` 仍指向同一个对象，调用链、事件回调、状态字段读写都和原来完全一致。
拆分脚本本身也做校验：41 + 23 个方法必须「全部分配且只分配一次」，漏一个就报错不写文件。

## 又抓到一个 TDZ（冒烟测试立功）

`uiCtx` 在 7 节构造，但 `TEMPLATE` 原本声明在 8 节 → `Cannot access 'TEMPLATE' before initialization`。
这是上一次真机崩溃的同类问题。修复：把 `const TEMPLATE = DRAWER_TEMPLATE` 上移到顶部常量区。

**装载冒烟测试（`tests/smoke/load.test.js`）在提交前就把它拦下来了**，没有再到真机上才发现。
这条规则现在很明确：`createXxx({ dep })` 的依赖必须在构造点之前初始化，否则传惰性引用。

、`$`、`fmtTime`、
`clamp` 这些**工具函数**原来靠 IIFE 闭包拿，搬进模块后成了未定义的自由变量。
Rollup 不报错（当成浏览器全局），所以构建和 token 对比都是绿的。

系统性排查后一共 8 个模块缺 import，另外还发现 2 处真实缺失的注入：

| 位置 | 缺什么 | 后果 |
|---|---|---|
| 5 个 UI 方法组 + 2 个 PlayerView 组 + subtitles | `# Phase 3 报告：UI 上帝对象与自建播放器拆分

日期：2026-12-14  
起点：`src/legacy/userscript.js` 2,690 行（Phase 2 结束时）  
终点：**287 行**（纯装配层 + boot）

## 结果

| 模块 | 方法数 | 行数 | 说明 |
|---|---:|---:|---|
| `features/drawer/shell.js` | 8 | 404 | 挂载、悬浮球、拖动/缩放、pin、主题、事件绑定 |
| `playback/panel.js` | 17 | 400 | 播放路由：内置/新版 CD2/旧版 CD2、换片、等就绪、续播 |
| `features/playlist/panel.js` | 5 | 224 | 列表与书签渲染、拖拽排序、批量操作、状态栏 |
| `features/export-panel/panel.js` | 7 | 185 | 导出页：模板、WebDAV、预览、检测、导入导出 |
| `features/inspect/panel.js` | 4 | 116 | 单条检测、全部检测、清理失效、批量替换 |
| `player/builtin/player.js` | 11 | ~600 | 自建播放器：DOM 构建、开关、换片、窗口/迷你、进度落盘 |
| `player/builtin/controls.js` | 12 | ~300 | 控制条绘制：播放/音量/进度/时间/刻度/快捷键/±10s |
| `features/toast/toast.js` | — | 20 | 轻提示 |
| `features/resume-tip/resume-tip.js` | — | 32 | 续播提示条 |
| `features/editors/bookmark-editor.js` | — | 96 | 书签编辑面板 |
| `features/editors/item-editor.js` | — | 114 | 条目编辑面板（别名/备注/地址锁定） |

## 拆分手法：方法组 + `Object.assign`

`UI`（41 个方法）和 `PlayerView`（23 个方法）都是「一个对象字面量装了一堆方法」的形态。
拆法是：

1. 按方法名分组，**方法体逐字节搬到模块里**，不改一个字符；
2. 每个模块导出 `createXxx(ctx)`，把外部依赖从 `ctx` 解构出来（不重命名，所以方法体不用动）；
3. 装配处 `Object.assign(状态字段, group1, group2, …)` 合并。

为什么这样是安全的：对象里的方法之间全部用 `this.xxx` 互调（没有一处 `UI.xxx`），
合并后 `this` 仍指向同一个对象，调用链、事件回调、状态字段读写都和原来完全一致。
拆分脚本本身也做校验：41 + 23 个方法必须「全部分配且只分配一次」，漏一个就报错不写文件。

## 又抓到一个 TDZ（冒烟测试立功）

`uiCtx` 在 7 节构造，但 `TEMPLATE` 原本声明在 8 节 → `Cannot access 'TEMPLATE' before initialization`。
这是上一次真机崩溃的同类问题。修复：把 `const TEMPLATE = DRAWER_TEMPLATE` 上移到顶部常量区。

**装载冒烟测试（`tests/smoke/load.test.js`）在提交前就把它拦下来了**，没有再到真机上才发现。
这条规则现在很明确：`createXxx({ dep })` 的依赖必须在构造点之前初始化，否则传惰性引用。

 / `$` / fmtTime / clamp / uid / esc / sleep / parseSize / safeFile / download / dateStamp / joinMount / isVisible / isMedia | 运行到那行就崩 |
| `player/builtin/player.js` | `ResumeTip`（续播提示） | 打开有进度的视频时不弹续播 |
| `player/builtin/subtitles.js` | `GRPC`（列目录取字幕直链） | 选字幕时崩 |

## 新增的两道门禁

1. **`scripts/check-imports.mjs`**（已接进 `npm run build`）
   静态扫描每个模块：用到的工具函数是否 import、用到的模块级单例是否从 ctx 解构。
   会先去掉注释和字符串字面量，避免「CD2 播放器」这类注释文字误报。
2. **`tests/dom/mount.test.js` / `mount-new-ui.test.js`**（happy-dom）
   真的把脚本跑起来：探针 → Store.init（fake-indexeddb）→ UI.mount → renderLists → 开合抽屉。
   旧版/新版两条分支各一个文件。已验证：把 `# Phase 3 报告：UI 上帝对象与自建播放器拆分

日期：2026-12-14  
起点：`src/legacy/userscript.js` 2,690 行（Phase 2 结束时）  
终点：**287 行**（纯装配层 + boot）

## 结果

| 模块 | 方法数 | 行数 | 说明 |
|---|---:|---:|---|
| `features/drawer/shell.js` | 8 | 404 | 挂载、悬浮球、拖动/缩放、pin、主题、事件绑定 |
| `playback/panel.js` | 17 | 400 | 播放路由：内置/新版 CD2/旧版 CD2、换片、等就绪、续播 |
| `features/playlist/panel.js` | 5 | 224 | 列表与书签渲染、拖拽排序、批量操作、状态栏 |
| `features/export-panel/panel.js` | 7 | 185 | 导出页：模板、WebDAV、预览、检测、导入导出 |
| `features/inspect/panel.js` | 4 | 116 | 单条检测、全部检测、清理失效、批量替换 |
| `player/builtin/player.js` | 11 | ~600 | 自建播放器：DOM 构建、开关、换片、窗口/迷你、进度落盘 |
| `player/builtin/controls.js` | 12 | ~300 | 控制条绘制：播放/音量/进度/时间/刻度/快捷键/±10s |
| `features/toast/toast.js` | — | 20 | 轻提示 |
| `features/resume-tip/resume-tip.js` | — | 32 | 续播提示条 |
| `features/editors/bookmark-editor.js` | — | 96 | 书签编辑面板 |
| `features/editors/item-editor.js` | — | 114 | 条目编辑面板（别名/备注/地址锁定） |

## 拆分手法：方法组 + `Object.assign`

`UI`（41 个方法）和 `PlayerView`（23 个方法）都是「一个对象字面量装了一堆方法」的形态。
拆法是：

1. 按方法名分组，**方法体逐字节搬到模块里**，不改一个字符；
2. 每个模块导出 `createXxx(ctx)`，把外部依赖从 `ctx` 解构出来（不重命名，所以方法体不用动）；
3. 装配处 `Object.assign(状态字段, group1, group2, …)` 合并。

为什么这样是安全的：对象里的方法之间全部用 `this.xxx` 互调（没有一处 `UI.xxx`），
合并后 `this` 仍指向同一个对象，调用链、事件回调、状态字段读写都和原来完全一致。
拆分脚本本身也做校验：41 + 23 个方法必须「全部分配且只分配一次」，漏一个就报错不写文件。

## 又抓到一个 TDZ（冒烟测试立功）

`uiCtx` 在 7 节构造，但 `TEMPLATE` 原本声明在 8 节 → `Cannot access 'TEMPLATE' before initialization`。
这是上一次真机崩溃的同类问题。修复：把 `const TEMPLATE = DRAWER_TEMPLATE` 上移到顶部常量区。

**装载冒烟测试（`tests/smoke/load.test.js`）在提交前就把它拦下来了**，没有再到真机上才发现。
这条规则现在很明确：`createXxx({ dep })` 的依赖必须在构造点之前初始化，否则传惰性引用。

 的 import 去掉，这个测试立刻失败。

## 测试

| 类型 | 数量 | 说明 |
|---|---:|---|
| 单元 | 65 | 常量/格式化/路径/设置/存储/导出/gRPC |
| 结构 | 6 | UI 5 个方法组 + PlayerView 2 个方法组的方法清单（防漏方法） |
| 装载冒烟 | 3 | 入口完整求值不抛错、防重复注入、CdMedia 访问器 |
| DOM 集成 | 8 | happy-dom 真实挂载：旧版分支 5 个 + 新版分支 3 个 |
| **合计** | **86** | 全绿 |

结构测试的价值：拆分时「漏掉一个方法」构建不会报错，只会运行时 `undefined`。
现在清单固定，少了/重了/改名了都会失败。

## 等价性说明

`scripts/parity-diff.mjs` 的 token 级对比在本轮噪音变大，原因有三，都属预期：

1. Rollup 对跨模块同名绑定生成别名（`fmtTime` → `fmtTime$1`、`$` → `$1`）——已在脚本里归一化；
2. CSS 由 Vite 压缩成一行，行级对比会把整个样式块算成差异；
3. 书签逻辑去重后，`UI.renderMarks()` 这类调用在基线上出现两次（Player + PlayerOld），现在只有一次。

所以本轮的等价性证据改为「逐字节搬运 + 方法清单结构测试 + 装载冒烟」三者组合，
比单纯的 token 对比更贴近真实风险。

## 现在的 `src/legacy/userscript.js` 是什么

287 行，只剩三件事：

1. **装配**：`Store` / `GRPC` / `CD2` / `NP` / `Player` / `PlayerOld` / `UI` / `PlayerView` 的构造与依赖注入；
2. **惰性引用**：`uiRef`、`playerViewRef`（后定义的模块用 getter/转发，避开 TDZ）；
3. **boot**：模式探针、样式注入、`Store.init()`、`UI.mount()`、轮询循环、调试导出。

## 还没做

1. `app/boot.js` + `app/mode.js`：把 boot 和 `let NEW_UI` 也搬出去（需要把 `let NEW_UI`
   改成 `mode` 对象，CD2/NP/LegacyViewer 的 getter 跟着改，改动小但要跑真机）。
2. `cd2/selectors.js`：选择器仍散落各模块，集中后 CD2 改版只需改一处。
3. `playback/router.js`：把 `playback/panel.js` 的方法组变成三个 controller + 一个 router。
4. Phase 5（可选）：Preact 只接管抽屉。
5. `docs/` 下的 architecture / adapters / testing 三份文档重写。

## 真机验证清单（本轮改动触及）

**抽屉（改动最大）**
- [ ] 打开/关闭抽屉、Ctrl+L、Esc、悬浮球位置记忆、pin、拖动、缩放、滚动位置
- [ ] 列表：切换列表、重命名、删除、加文件、批量加、拖拽排序、删除、清空
- [ ] 书签：展开/收起、点击跳转、右键编辑、删除、改时间、只显示有书签
- [ ] 导出页：模板切换、预览、检测、m3u、导入三种 JSON
- [ ] 亮/暗/跟随主题、透明度、窄屏布局

**自建播放器（改动较大）**
- [ ] 打开/关闭/换片、进度、音量、倍速、循环、PiP、字幕
- [ ] 滚轮音量、侧轮 ±10s、±10s 长按跳集、B / [ / ] / Esc
- [ ] 拖动进度条预览、松手 seek、书签刻度点击/拖动
- [ ] 窗口化 / 迷你模式 / 透明度循环

**旧版界面（一直没测）**
- [ ] 书签带位置、`B` / `N` / `P`、canvas slider 模式跳转
- [ ] 跨目录：关播放器 → pending → 整页跳转 → 续接 → 跳书签
