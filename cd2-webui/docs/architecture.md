# 架构说明

> 面向「要改这个脚本的人」。看完这篇应该知道：一个功能该改哪个文件、依赖能往哪个方向走、
> 以及哪些地方是踩过坑的（改之前先读注释）。

## 分层

```text
main.js                 入口：先装解码器钩子（求值即安装），再 start()
  └─ app/wire.js        装配层：创建所有实例并互相注入（唯一的 new/工厂调用处）
       ├─ app/boot.js   启动流程：探针 → 样式 → Store.init → UI.mount → 轮询
       └─ app/mode.js   界面模式（新版/旧版），boot 写一次，其余只读

features/   抽屉、列表、导出页、检测、编辑器、Toast、续播条   ← 只碰 core + 适配器接口
playback/   播放路由
  ├─ router.js        router.play(item, seek) → 选路线；playWithCd2 → 按界面模式分派
  ├─ controllers/     builtin（内置播放器）/ cd2-new（新版：直链换片/逐级点/整页续接）
  │                   / cd2-legacy（旧版：整页跳转续接）
  ├─ helpers.js       共享操作：closePlayer / bootstrapPlayer / waitSeek / clickFile / gotoDir …
  └─ panel.js         UI 方法组：playRow / addRow / addSelected / resumePending + 对外薄委托
player/     播放器适配 + 书签带 + 自建播放器
  ├─ new-ui/    decoder-hook（document-start）/ facade(NP) / places(记住播放位置) /
  │             window-mode / bookmark-band(轮询与状态) / band-view(刻度构建与定位)
  ├─ legacy/    viewer(findVideo + sliderShim) / bookmark-band / band-view
  └─ builtin/   player(生命周期) / bindings(事件绑定) / controls(控制条绘制) / subtitles
cd2/        页面适配：路径、文件行、勾选、行内按钮；selectors.js 集中 CD2 的 DOM 选择器
core/       纯核心：常量、设置、存储、导出、gRPC、工具函数（不依赖 DOM）
styles/     CSS（?inline 导入成字符串，仍由 boot 注入 <style>）
```

依赖方向只能向下：`app → features/playback → player/cd2 → core`。
`core` 不 import 任何上层模块，也不在求值时访问 `document`。

## 三条硬规则（都是踩过坑总结的）

### 1. `document-start` 钩子必须最早安装

`player/new-ui/decoder-hook.js` 在**模块求值时**就把 `window.CdMedia` 换成访问器，
抢在 CD2 动态插入 `cd-player.js` 之前。所以：

- `main.js` 里它必须是第一个 import；
- 它的安装函数带幂等守卫，重复注入只装一次；
- 不能在它之前放任何 `await` / 动态 `import()` / 需要 `document.body` 的代码。

### 2. 构造时注入的依赖必须已经初始化（TDZ）

拆成工厂注入之后，`createXxx({ dep })` 会在**构造那一刻**读 `dep`。
如果 `dep` 在后面才用 `const` 声明，就会 `Cannot access 'X' before initialization`。

三种处理方式：

| 情况 | 做法 |
|---|---|
| 依赖只在本模块方法里用，且声明在后面 | 传惰性引用：`() => dep`、`getter`、转发对象（见 `wire.js` 的 `uiRef` / `playerViewRef`） |
| 依赖是纯常量（`TEMPLATE`、`STYLE`） | 把声明提到装配之前 |
| 依赖只依赖更底层的东西（`GRPC` 只依赖 `Store`） | 把装配提前到 `Store` 之后 |

`tests/smoke/load.test.js` 专门抓这个（入口求值即失败）。

### 3. 从闭包搬进模块，自由变量必须显式接上

原脚本是一个大 IIFE，`$` / `fmtTime` / `Store` 这些都在闭包里。搬到模块后：

- 工具函数要 `import`（`scripts/check-imports.mjs` 会查，已接进 `npm run build`）；
- 模块级单例要从 `ctx` 解构（同一个脚本也会查）；
- 运行期才暴露的问题靠 `tests/dom/*` 兜（happy-dom 真挂载，新旧两条分支各一个文件）。

**「方法体逐字节搬运」只保证逻辑不变，不保证作用域不变。**

## 方法组：UI 与 PlayerView 的拆法

`UI`（42 个方法：原 41 个 + Phase 6 新增 `unmount`）和 `PlayerView`（23 个方法）原来是两个巨型对象字面量，现在按职责切成方法组，
每个模块导出 `createXxx(ctx)` 返回一个「方法集合」，装配时 `Object.assign` 合并：

```js
const UI = Object.assign(
  { root: null, drawer: null, open: false, tab: 'lists', lastCheck: null },  // 共享状态
  createDrawerShell(uiCtx),
  createPlaybackPanel(uiCtx),
  createPlaylistPanel(uiCtx),
  createExportPanel(uiCtx),
  createInspectPanel(uiCtx)
);
```

为什么安全：方法之间全部用 `this.xxx` 互调（没有一处 `UI.xxx`），合并后 `this` 仍指向同一对象。

**约束**：新增方法时不要用 `UI.xxx` 直引，否则跨文件就断了；用 `this.xxx`。
方法清单被 `tests/unit/ui-panels.test.js`、`builtin-player.test.js` 固定，漏了会失败。

## 数据兼容（不能动）

- IndexedDB：`cd2pl` v1，stores `lists`（keyPath `id`）、`settings`（keyPath `k`）。
- settings 主键 `{ k: 'main', v: {...}, v: 1 }`。
- 列表 `id/name/items/createdAt/updatedAt`；条目 `id/mount/rel/title/alias?/note?/size/duration/progress/bookmarks/checkState?/checkedAt?`；书签 `id/t/label?/note?/color?`。
- `__single`（单文件临时列表）只存内存，不落盘。
- 导入兼容三种格式：全量包 / 单列表包 / 老版本 `{list:{}}`。
- 导入校验（Phase 6）：
  - `parseImport` 只接受 JSON 对象（`null`/数组/原始值直接报错），错误文案可读（「文件不是有效的 JSON」等）；
  - 设置走 `sanitizeSettings(incoming, current)` 白名单：只收**已知设置项**且**类型与当前值一致**的键，
    屏蔽 `__proto__`/`constructor`/`prototype`/`apiToken`/`tokenRoot`/`activeListId`；
  - 条目字段收成安全基本类型（`rel` 强制字符串、`duration` 仅有限数字、书签 `label/note/color` 截断长度）；
  - `importFile` 限制文件 ≤ 5 MB，读取失败给提示。

字段说明集中在 `core/types.js`（JSDoc），改结构前先看那里。

## 生命周期与清理（Phase 6 审计）

页面级单例的资源都登记了句柄，可释放；跟开关走的资源成对挂/摘。详见
[`adr/0005-lifecycle-handles.md`](adr/0005-lifecycle-handles.md)。

| 资源 | 位置 | 释放方式 |
|---|---|---|
| 轮询（新版 300ms / 旧版 600ms） | `app/boot.js` | 登记在 `intervals`，`boot.stop()` 清理（幂等）；`__CD2PL_DBG.stop` 可手动调 |
| DOM 观察者（行内按钮重绘） | `app/boot.js` | 登记在 `observers`，`boot.stop()` 断开 |
| 抽屉主题观察者 / `document` keydown / `resize` | `features/drawer/{shell,bindings}.js` | `UI.unmount()` 断开并移除 `.c2p-root` |
| 自建播放器 `keydown` | `player/builtin/{player,bindings}.js` | `open()` 挂、`close()` 摘；`bind()` 不再常驻挂载 |
| 旧版书签带 `<video>` 监听 | `player/legacy/bookmark-band.js` | `attach()` 存引用、`detach()` 摘掉 |
| 新版书签带 `mousemove`/`keydown` | `player/new-ui/bookmark-band.js` | `detach()` 已摘（原有） |
| 解码器钩子兜底观察者 | `player/new-ui/decoder-hook.js` | 找到 `cd-player.js` 即断开；60 秒超时也断开 |
| 重复注入 | `app/wire.js` + `decoder-hook.js` | `window.__CD2PL_M__` 守卫；访问器 getter 的 `__cd2p` 标记防重装 |

## 选择器：`cd2/selectors.js`

CD2 自己的 DOM 选择器（`.file-row`、`.mc-player`、`.pl-seek`、`.viewer-overlay`…）全部收在
`SEL` 对象里，每个键带注释（用途 / 适用界面版本 / 兜底 / 坑）。

- 只放 **CD2 的** DOM 契约；我们自己的 `.c2p-*` 类名不进去（自己控制的，改 CSS 同步改即可）。
- 多级兜底（逗号串 / `||` 串）保持原样，不要「顺手简化」——多一层兜底就多撑一次 CD2 改版。
- `tests/unit/selectors.test.js` 是守卫：src 下除 `selectors.js` 外再出现 CD2 选择器字面量会失败，
  防止「CD2 改版只改一处」退化。

CD2 改版时：改 `selectors.js` → `npm run build` → 真机确认。

## 现状与剩余

已完成：Phase 1 脚手架、Phase 2 纯核心、Phase 3 适配器与 UI/自建播放器拆分、Phase 4 播放路由与选择器集中、
Phase 6 加固（安全审计、生命周期审计、导入校验、错误提示、文档、CI）。

剩余项与暂缓原因（都不是「忘了」）：

| 项 | 状态 | 说明 |
|---|---|---|
| 播放路由 router + controller | 已完成 | `router.js` 决策、`controllers/{builtin,cd2-new,cd2-legacy}.js` 三条路线、`helpers.js` 共享操作；UI 只调 `router.play(item, seek)`，`if (getNewUi())` 判断全部收进 router。路由决策有 11 个单测（`tests/unit/playback-router.test.js`）。**换片/等待的调用路径动过，真机回归项见 PENDING-TESTS 2.4** |
| 安全审计 | 已完成 | 全量 `innerHTML` 审计（修掉 1 处 `err.message` 未转义）；无 `eval`/`new Function`/`document.write`；导入 JSON 校验 + 设置白名单（防原型污染/类型错位）；令牌只走 CD2 登录态，`apiToken/tokenRoot` 在启动时清空且导入时屏蔽 |
| 生命周期审计 | 已完成 | 见上表「生命周期与清理」；`tests/unit/boot-lifecycle.test.js`、`tests/dom/lifecycle.test.js`、`tests/smoke/duplicate-inject.test.js` |
| 错误处理 | 已完成 | 启动失败/无 IndexedDB 给 Toast；导入失败文案可读（JSON 非法/无列表/文件过大/读取失败）；检测页鉴权失败提示 + `btoa` 中文凭据不再抛错；播放路由各级兜底均有提示（「没找到…」「正在换到…」「等播放器就绪超时」） |
| 模块行数「都 < 300」 | 基本达成 | 只剩 `player/builtin/bindings.js`（490 行）超 300 —— 它是一个完整的 `bind()` 方法（控制条事件/快捷键/手势/字幕菜单），再拆要改方法体 |
| Phase 5：Preact 接管抽屉 | 未做（可选，已暂缓） | 见 [`adr/0006-defer-preact.md`](adr/0006-defer-preact.md) |
| 旧版界面真机回归 | 整体已确认可用 | 2026-12-16 用户确认可用；细项保留在 [`PENDING-TESTS.md`](PENDING-TESTS.md) §1 作回归参照 |
| 发布 3.0.0 | 待发布 | 待 PENDING-TESTS 关键项过完 + 自用灰度一周，见 [`release.md`](release.md) |

已完成的大文件拆分（都是方法组搬运，方法体逐字节不变、`Object.assign` 合并）：
`drawer/shell.js` → `shell.js` + `bindings.js`（`bind` 266 行）；
`new-ui/facade.js` → `facade.js` + `places.js`；
两个 `bookmark-band.js` → 各拆 `band-view.js`（构建/渲染/定位）；
`builtin/player.js` → `player.js` + `bindings.js`；
`playback/core.js` → `router.js` + `controllers/*` + `helpers.js`（这一项是真正的方法搬迁：`this.xxx` 改成 `helpers.xxx`，`playWithCd2` 的两条分支拆进两个 controller）。

## 测试与门禁

```bash
npm run build          # check-imports → vite build → check-build
npm test               # 单元 + 结构 + 装载冒烟 + DOM 集成
npm run ci             # 上面两个（CI 同款）
node scripts/parity-diff.mjs .parity/baseline.user.js dist/CD2_WebUI_Plugins.user.js
```

| 层 | 位置 | 数量（2026-12-16，共 23 文件 / 159 用例） | 抓什么 |
|---|---|---:|---|
| 单元 + 结构 | `tests/unit/`（16 文件） | 113 | 纯函数、存储、导出、gRPC、共享书签逻辑、播放路由决策、导入校验、boot 生命周期；方法清单与选择器不散落 |
| 装载冒烟 | `tests/smoke/`（2 文件） | 6 | TDZ / 入口求值异常、`CdMedia` 访问器、重复注入安全 |
| DOM 集成/行为 | `tests/dom/`（5 文件） | 40 | 真实挂载（新旧两条分支）、列表/书签/筛选、抽屉与列表管理、编辑器、导出/检测/导入合并、窗口化、卸载与 stop 释放 |
| 静态 | `scripts/check-imports.mjs` | — | 自由变量、单例引用来源 |
| 产物 | `scripts/check-build.mjs` | — | header、版本一致、单文件、体积 |

测试写法与各层职责见 [`testing.md`](testing.md)。自动化覆盖不到的部分见 [`PENDING-TESTS.md`](PENDING-TESTS.md)。
