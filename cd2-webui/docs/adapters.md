# 适配器说明（CD2 页面与三种播放器）

> 这个脚本寄生在 CloudDrive2 的网页上，所有「适配」都在猜 CD2 的 DOM 与内部对象。
> 本文写清每个适配器**依赖什么、失败时怎么降级、CD2 改版时先查哪里**。

## 总览

```text
cd2/page.js ──────────── 页面级：路径、文件行、勾选、行内按钮
cd2/selectors.js ─────── CD2 的 DOM 契约全部集中在这里（SEL 对象）

player/new-ui/  ──────── 新版播放器（核心 1.2.x）：.mc-player + CdMedia 解码器
  decoder-hook.js         求值即安装：把 window.CdMedia 换成访问器，记录 Decoder 实例
  facade.js  (NP)         门面：找播放器 / 取路径 / 取时长 / 跳转 / 直链换片 swapTo
  places.js               修正 CD2 的「记住播放位置」（CD2 写的 key 是错的）
  window-mode.js          把全屏 .mc-player 压成浮窗（⧉/⛶，位置尺寸记忆）
  bookmark-band.js        每 300ms 认播放器：挂刻度、快捷键、进度落盘
  band-view.js            刻度/＋书签/快捷打点的构建与定位

player/legacy/  ──────── 旧版播放器（核心 1.1.x）：原生 <video> 或 canvas（role=slider）
  viewer.js               findVideo()：找当前播放器与 video 元素（含 sliderShim 桩）
  bookmark-band.js        attach/detach：寄生在 CD2 播放器上的一条细线书签带
  band-view.js            书签带的构建、渲染、拖动

player/builtin/ ──────── 脚本自建播放器（不依赖 CD2 播放器）
  player.js               build/open/close/load、窗口/迷你模式、进度落盘
  bindings.js             bind()：控制条/快捷键/手势/字幕菜单事件
  controls.js             控制条绘制（时间、进度、音量、书签刻度、透明度循环）
  subtitles.js            字幕匹配（gRPC 列目录）与 srt→vtt、本地字幕文件
```

## 1. 页面适配：`cd2/page.js` + `cd2/selectors.js`

`createCd2Page({ store, grpc, getUi })` 提供：

| 方法 | 依赖 | 说明 |
|---|---|---|
| `getPath()` | URL `?path=` 或面包屑 | 当前目录；读不到返回空串 |
| `mountOf(full)` / `relOf(full, mount)` | 挂载点列表 | 把绝对路径拆成「挂载点 + 相对路径」 |
| `rows()` | `SEL.fileRow` 系列（多级兜底） | 当前视图的文件行 |
| `isSelected(row)` / `selectedRows()` | 行内 checkbox / `aria-selected` | 勾选状态 |
| `decorateRows()` | 行结构 | 给每行注入 `＋` 收藏按钮和勾选按钮（`.c2p-*`，自己控制） |

**选择器纪律**

- CD2 的选择器只写在 `cd2/selectors.js` 的 `SEL` 里，每个键带注释（用途 / 适用版本 / 兜底 / 坑）。
- 多级兜底（逗号串 / `||` 串）**不要简化**：多一层兜底就多撑一次 CD2 改版。
- 我们自己的 `.c2p-*` 类名不进 `SEL`（自己控制的，改 CSS 同步改即可）。
- `tests/unit/selectors.test.js` 会拦「src 下别处又出现 CD2 选择器字面量」。

**CD2 改版时**：改 `SEL` → `npm run build` → 真机确认。行内按钮没出现先看 `decorateRows` 的 `rows()` 是否还能取到行。

## 2. 新版播放器适配（`player/new-ui/`）

### 2.1 `decoder-hook.js` —— 唯一必须最早求值的模块

- 新版播放器把浏览器放不了的格式交给 `CdMedia.Decoder`（libmedia）在网页里解封装/解码：画面画在 canvas 或 MSE 喂给 video，**没有统一的 `currentTime` 入口**。
- 所以本模块在**求值时**就把 `window.CdMedia` 换成访问器：CD2 一写入 `CdMedia`，立刻把 `Decoder` 换成 Proxy 记下每个实例（`Hook.decoders`）。
- 注意：CD2 用「`CdMedia === undefined`」判断播放器脚本加载了没有，**不能提前写成 `null`**；访问器 `get` 返回 `undefined` 直到 CD2 写入。
- 幂等：访问器 getter 带 `__cd2p` 标记，重复注入不会重装。
- 后手：访问器装不上（已存在且不可配置）时，`hookPlayerScript()` 监听 `cd-player.js` 的 `<script>` 插入 + `load` 再包一次；60 秒后自动断开观察者（用户一直没开播放器就不常驻）。
- 钩不上时自动退回 video / 进度条方案，功能不断。

### 2.2 `facade.js`（NP）

- `find()` 找 `.mc-player`（`SEL.mcPlayer`）；`bind(el)` 认领当前元素；`refresh()` 重新取 `dec` / `video` / 进度条。
- `path()` 从 URL / 标题推当前播放路径；`duration()` 优先 `dec.duration`，退回 video 时长 / 进度条 `aria-valuemax`。
- `seek(t)`：`dec.seek` → video `currentTime` → 点进度条，三级降级。
- `swapTo(fullPath, seek)`：**跨目录不刷新换片**的核心——
  1. 找正在出画面的 `dec`（`Hook.decoders` 里活着且容器在播放器内的那个）；
  2. `grpc.templateUrl` 拿直链（失败返回 `false`，由路由层兜底）；
  3. 把当前文件的真实进度写回 CD2 的「记住播放位置」（`places.js`）；
  4. 最多 3 次：`stop/destroy` 旧 player → `dec.open(url)`（`opts.start = seek`）→ 等 `duration > 0`（12 秒超时）；
  5. 时长就绪后再补一次 seek，并改标题。
- 失败一律返回 `false`，不抛错——路由层（`playback/controllers/cd2-new.js`）会依次退回：同目录点开 → 临时拉起播放器再换片 → 页面内逐级点目录 → 整页跳转续接。

### 2.3 `places.js`

CD2 自己写的「记住播放位置」key 是错的，直链换片后关掉再开位置会跳。`stashPlaces/restorePlaces/fixPlacesTick` 负责在换片前记下、关闭后恢复、轮询里修正。

### 2.4 `window-mode.js`

- 轮询（`boot` 每 300ms 调 `Cd2Win.watch()`）：按 `settings.cd2WinMode` 给 `.mc-player` 加/去 `c2p-win`，注入 ⧉/⛶ 切换按钮、拖动把手、右下缩放角。
- **时长未就绪（`aria-valuemax` 为 0）时不窗口化**：wasm `open` 进行中改容器尺寸会杀流。
- 点击切换走 `document` capture 阶段（CD2 在祖先级吃 click 也拦不住），只绑一次（`tgDocBound`）。
- 关掉开关即恢复全屏；失效最多是不生效，不影响其他功能。

### 2.5 `bookmark-band.js` + `band-view.js`

- `Player.watch()` 每 300ms：没播放器 → `detach()`；播放器换了 → `attach()`；否则 `refresh` + `syncItem/position/renderHead/trackProgress`。
- 刻度压在 CD2 的 `.pl-seek` 轨道上，控制条自动隐藏时跟着隐藏；时长从 0 变已知时重渲染。
- `detach()` 会摘掉 `mousemove`/`keydown` 监听、移除 `.c2p-obm-*` 节点并清空 `np` 引用——**不要漏**。

## 3. 旧版播放器适配（`player/legacy/`）

- `viewer.js` 的 `findVideo()`：找旧版播放器（`SEL.viewerDialog` / `SEL.viewerOverlay`）里的 `<video>`，或 canvas 模式（`role=slider`）时造一个 `sliderShim`（带 `addEventListener/removeEventListener` 空实现、代理 `aria-valuenow/valuemax`）。
- `bookmark-band.js` 的 `attach(video, overlay, mode)`：建书签带 → `bind()` → 给 video 挂 `loadedmetadata/durationchange/timeupdate`（引用存在 `_onMeta/_onDur/_onTime`）→ 起 250ms 轮询驱动 canvas 模式。
- `detach()`：进度落盘 → `clearInterval` → 摘 video 监听 → 移除节点与 `mousemove` → `unbind()`。
- 旧版界面已冻结：只保证不白屏、基本播放/书签可用；改共享代码后至少跑一遍 `npm test` 的 DOM 挂载（旧版分支）和真机 smoke。

## 4. 自建播放器（`player/builtin/`）

- 不依赖 CD2 播放器，直接 `<video>` + `grpc.directUrl` 直链；`PlayerView` 由 `player.js` + `controls.js` 两个方法组 `Object.assign` 合并。
- 生命周期：`open()` 建 DOM、挂 `document` keydown（同一函数重复 add 不叠加）、`load()`；`close()` 摘 keydown、清 `hideTimer`、暂停并释放 src、进度落盘。**监听器跟着 open/close 走，不要留在 `bind()` 里常驻。**
- `bindings.js` 是唯一超 300 行的模块（一个完整 `bind()`：控制条事件、快捷键、滚轮、长按跳集、字幕菜单、拖动/缩放）。
- 字幕：`subtitles.js` 通过 gRPC 列目录匹配同名字幕，本地字幕读入后 srt→vtt（含 GBK 解码兜底）。

## 5. 症状 → 先查哪里

| 症状 | 先看 |
|---|---|
| 文件行没有 `＋` 按钮 / 勾选错乱 | `cd2/selectors.js` 的 `fileRow*`、`cd2/page.js` 的 `rows()` |
| 新版播放器书签刻度不出现 | `SEL.mcPlayer`/`plSeek` 是否还匹配；控制台 `__CD2PL_DBG.PlayerView`/`NEW_UI()` |
| 换片后黑屏/进度卡住 | `facade.js` 的 `swapTo`（`dec` 是否找对、`duration` 是否到 0）；`places.js` |
| 窗口化后没声音/进度卡死 | 时长未就绪就改了尺寸：`window-mode.js` 的 `dur > 0` 判断 |
| 旧版没书签带 | `viewer.js` 的 `findVideo()` 返回值；`attach` 的 `mode` |
| 自建播放器快捷键串台 | `player.js` `open/close` 是否成对挂/摘 `onKey` |
| 导入报错看不懂 | `core/export/json.js` 的 `parseImport` / `sanitizeSettings` 的提示文案 |
| 启动就崩 | `tests/smoke/*` 与 `docs/architecture.md` 的三条硬规则 |
