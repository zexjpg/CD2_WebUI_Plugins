> **⚠️ 这是 v2.5.0 单文件时代的开发文档（历史存档）。**
> 自 v3.0.0 起脚本已重构为 Vite + 模块化源码，源码与最新文档全部在 [`cd2-webui/`](./cd2-webui/)：
> - 架构与开发约定：[`cd2-webui/docs/architecture.md`](./cd2-webui/docs/architecture.md)
> - 发布产物与更新链路：[`cd2-webui/docs/release.md`](./cd2-webui/docs/release.md)
> - 文档总索引：[`cd2-webui/README.md`](./cd2-webui/README.md)
>
> 下面内容仍是**极有价值的逆向知识**（CD2 DOM 契约、直链分流、wasm 时序、各版本坑），
> 重构代码完全继承这些结论，所以原文保留。但"模块清单""单文件结构"等描述对应旧的 v2.5.0 脚本，看新结构请以上面的文档为准。

---

# CD2 播放列表 · 全版本合并 · 开发文档（v2.5.0 历史存档）

对应脚本 `cd2-playlist-merged.user.js`。一个脚本同时适配 CloudDrive2 新旧两版网页界面（WEBUI 3.1.x / 3.2.x），启动时探针自动选模式。本文档只写合并版自己的结构；两版界面各自的逆向结论见 `DEVELOPMENT-V2.md`（新版）和 `DEVELOPMENT.md`（旧版），合并版完全继承。

---

## 一、概览

| 项 | 值 |
|---|---|
| 形态 | 单文件油猴脚本，无构建、无依赖、无外链 |
| 版本 | v2.5.0（已发布：github.com/zexjpg/CD2_WebUI_Plugins，主脚本 `CD2_WebUI_Plugins.js`） |
| 体量 | 约 5300 行 |
| 适用环境 | CloudDrive2 网页端任意界面（19798/19799/29798/29799） |
| 注入时机 | `@run-at document-start`（两版统一；旧版界面上无副作用） |
| 权限声明 | `@grant none` |
| 本地数据 | IndexedDB `cd2pl`，与两个单版脚本同名同结构，数据互通 |
| 全局标记 | `window.__CD2PL_M__`（防重复注入） |
| 日志前缀 | `[CD2PL·M]` |

**令牌**：全自动使用网页登录态（`localStorage['cd_token:*']`，新旧版界面都有，用户隐私窗口双端实测过）。没有任何令牌配置入口；旧版本填过的手动令牌残留会在 boot 清空。

---

## 二、双模式：探针与分流

boot 第一步 `HEAD /public/media/cd-player.js`（WEBUI 3.2.x 才有的新版播放器脚本，不用登录就能访问）：

| 探针结果 | `NEW_UI` | 适配层 |
| --- | --- | --- |
| 200（新版界面） | `true` | 解码器钩子（`Hook`/`trapCdMedia`）+ `NP` 门面 + `Player`（书签刻度）+ 直链换片 |
| 404/失败（旧版界面） | `false` | `CD2.findVideo` 轮询（原生 video / slider shim）+ `PlayerOld`（原版书签带）+ 整页跳转换目录 |

日志里会打印 `[CD2PL·M] v2.0.0 界面模式：新版/旧版…`，一眼可查。

**注意**：界面版本跟服务器核心版本可以脱钩（用户只升级 webui 的情况），探针检测的是 webui，不是核心版本号。

---

## 三、模块清单

### 共享（两种界面都用）

| 模块 | 说明 |
| --- | --- |
| `Store` | IndexedDB `cd2pl`，lists/settings 两个 store |
| `UI` / `TEMPLATE` / `STYLE` | 抽屉（`c2p-` 前缀）、顶部「内置播放器」勾选框、两页签（列表/导出）、绿/蓝双图标、状态行 |
| `Exporter` | m3u / JSON 导出导入、WebDAV 有效性检测 |
| `PlayerView` | 脚本自带的简易播放器（独立 `<video>`，勾选内置时直接拉起，两版界面行为一致） |
| `BmEditor` / `ItemEditor` / `Toast` / `ResumeTip` | 书签编辑面板、条目编辑器（显示名/备注/锁定地址）、提示、续播条 |
| `Sub` | 字幕（内置播放器的 `<track>`，两版通用） |
| `CD2.getPath / rows / decorateRows / clickFile / mountOf / relOf` | 文件行选择器（`[aria-label^="Open "]`）、路径读取、行内按钮——两版界面通吃 |
| `GRPC` | gRPC-Web 客户端。令牌多 key 探测；`directUrl` 按模式分流（见下） |

### 新版界面专属（`NEW_UI = true`）

| 模块 | 说明 |
| --- | --- |
| `Hook` / `wrapDecoders` / `trapCdMedia` / `hookPlayerScript` | 解码器钩子（要抢在 CD2 加载 cd-player.js 之前，所以统一 document-start） |
| `NP` | 新版播放器门面：时间/时长/跳转/标题/路径 + `swapTo`（直链换片）+ filePlaces 修正 |
| `Player` | 书签刻度（压在 `.pl-seek` 轨道上）、快捷打点、B / `[` / `]` |
| `UI.playWithCd2` 的新版分支 | swapTo / bootstrapPlayer / gotoDir |

### 旧版界面专属（`NEW_UI = false`）

| 模块 | 说明 |
| --- | --- |
| `CD2.findVideo / sliderShim / seekBySlider` | 旧版播放器检测：原生 `<video>` 或把 canvas 模式的进度条包装成假 video |
| `PlayerOld` | 原版书签带（独立一条带子，`c2p-obm-*` 类名，`barOffset` 定位），快捷键 B / `N` / `P` |
| `UI.playWithCd2` 的旧版分支 | 关播放器 → 记 `cd2pl.pending` → 整页跳转 → `resumePending` 续接；`waitSeekOld` 轮询跳书签 |

---

## 四、播放分流（与单版脚本一致）

抽屉页签上方的全局开关「点击列表/书签用内置播放器」：

| 开关 | 点列表/书签 | 绿 ▶ | 蓝 ⏵ |
| --- | --- | --- | --- |
| 勾选 | `PlayerView.open`（直接拉起，不刷新） | 显示 | CD2 播放器（`playWithCd2`） |
| 不勾 | `playWithCd2` | 隐藏 | CD2 播放器 |

`playWithCd2`：

- **两版通用前置**：目标文件正在播放器里播（`Player.item === item` / `PlayerOld.item === item` 且播放器可见）→ **直接跳时间**，不关播放器、不跳目录、不重开（同一集换书签不再「假刷新」）
- **新版界面**：播放器开着 → `NP.swapTo`（直链换片）；同目录没开 → `clickFile`；跨目录没开 → `bootstrapPlayer`（点当前目录任意媒体文件拉起播放器，**等 CD2 自己的 open 完成：时长出来后再缓冲 1.2 秒**）再 `swapTo`；兜底 `gotoDir` → 整页跳转
- **旧版界面**：关播放器 → 记 pending → 整页跳转 → 续接（地址栏跟着走，方便看文件在哪）；`waitSeekOld` 轮询跳书签

**swapTo 的重试**：open 抛错或「12 秒内时长未就绪」（AVPlayer 的流错误是事件式的，`open()` 不抛错）都算失败，最多 3 次、间隔 800ms。第一次最容易失败——wasm 的 open 刚收尾，worker 状态没完全落定；`bootstrapPlayer` 的 1.2 秒缓冲就是为此。

**书签刻度的显隐**：`Player.watch` 检测时长变化（`_renderedDur !== dur`）时重渲染刻度——播放器刚打开时时长还是 0，书签位置会全部算成 0% 挤在左端，看起来像没有标记；不修的话按一次 B 才会出现。

---

## 四A、列表页结构（v2.1.0 重构）

「书签」独立页签已取消（两页签：列表 / 导出），书签并入列表条目：

| 元素 | 说明 |
| --- | --- |
| 条目行 | checkbox + 拖动柄 + 显示名（`alias \|\| title \|\| 文件名`，备注内联小字）+「N 签 ▾」展开钮 + ✎ 编辑钮 + × 移除 |
| 悬停 | 完整路径（`mount+rel`）+ 备注，不再单独占一行 |
| 展开区（`c2p-bms`） | 该条目的书签：时间 + 名称 + 备注，**点击直接跳播**（正在播就 seek，否则 `playItem(item, t)`），右键 `BmEditor`，× 删除 |
| 「只看有书签的」 | listpick 下的过滤 checkbox |
| ✎ 条目编辑器（`ItemEditor`） | 显示名（空 = 回到文件名）、备注、地址（**默认只读**，勾「解锁修改地址」才能改；改完 `checkState` 清空待重测）；「还原」按钮清空 alias/note |
| 展开状态 | `UI._openBm` Set，持久化到 settings.openBm（刷新不收回）；条目删除时同步清理 |

数据结构兼容：条目新增 `alias` / `note` 字段，旧数据无此字段照常工作；`renderMarks()` 保留为 `renderLists()` 的别名，所有旧调用点不用改。settings 里残留的 `tab: 'marks'` 会自动指回列表页。

### 内置播放器的鼠标滚轮 / 侧键（v2.2.1）

绑定在 `PlayerView` 根元素上，只在播放器区域内生效（`preventDefault` 阻止页面滚动和浏览器导航）：

| 操作 | 效果 |
| --- | --- |
| 滚轮向上滚 | 音量 +5%（上滚增、下滚减，PotPlayer/YouTube 惯例） |
| 滚轮向下滚 | 音量 -5%，音量滑块与 settings 同步 |
| 倾斜滚轮右滑（deltaX > 0） | 快进 **10 秒** |
| 倾斜滚轮左滑（deltaX < 0） | 快退 **10 秒** |

上下滚管音量、侧轮管进度（±10 秒），功能互斥不混淆。**进度提示实时更新**（v2.3.3，按用户反馈从「停 350ms 合并」改回实时）：每次滚动立即提示「跳转到 XX:XX」（Toast 自动覆盖，连滑时持续跟随最新位置，停止 ~0.7 秒消失）。

### ±10 秒按钮的两段式交互（v2.3.2）

| 阶段 | 图标 | 松手行为 |
| --- | --- | --- |
| 0 ~ 0.5 秒 | `>>`（双箭头） | **±10 秒**（短按） |
| 按住满 0.5 秒 | 前进切成 `>\|`（下一集）、后退切成 `|<`（上一集），圆环开始走 1 秒 | — |
| 圆环走满（累计 1.5 秒） | 自动**跳上一集/下一集**，按钮蓝底闪烁确认 | — |
| 0.5 ~ 1.5 秒之间松手 | 恢复 `>>` | **取消**（不跳集也不 ±10） |

镜像规则：基础形状 fast=`>>`、skip=`|<`（上一集）；后退的 fast 镜像成 `<<`，**前进的 skip 镜像成 `>|`**（两个图标镜像方向相反，v2.3.3 修正）。跳集后 done 高亮 400ms。侧键（XButton1/XButton2）**不做**——默认行为是浏览器历史导航，preventDefault 在部分浏览器拦不住，容易误触。时长没就绪时忽略；Toast 提示步长。

### GitHub 发布（v2.5.0）

仓库：https://github.com/zexjpg/CD2_WebUI_Plugins（公开，MIT）

- 收录：主脚本、README（用法+兼容性）、DEVELOPMENT-MERGED.md、LICENSE、预览图；.gitignore 排除历史脚本/工作区/token
- metadata：@name「CloudDrive2 书签列表管理器」、@include 正则（**@match 不支持正则语法**，实测失效必须用 @include）、@updateURL/@downloadURL → raw 主脚本（用户装一次自动更新）
- git config 仓库级 user（zexjpg / noreply 邮箱）；push 走 remote URL 内嵌 token（x-access-token）

### 列表兜底与「单文件播放」隐藏（v2.5.0）

- **`__single`（单文件临时播放）不再落盘**：`Store.putList` 入口拦截 `id==='__single'`——内存态照常（本次会话进度/书签可用），不进 IndexedDB，选择框不再出现；init 时清洗历史落盘残留
- **列表全删兜底**：`deleteList` 删到 0 个时自动补一个「默认列表」并把 active 指过去——添加条目/打书签永远有落点
- 选择框渲染双保险过滤 `__single`

### 内置播放器可拖进度条（v2.3.0，路线 A）

`.c2p-pv-track` 升级为 pointer events 实现（鼠标/触屏/触控笔通吃，`touch-action: none`）：

- **拖动 = 预览**：按住后填充条与时间跟随手指，时间变橙色高亮（`paintScrub`），视频**不实际跳**（`_scrubbing` 标志挡掉 timeupdate 覆盖）——网络流实时 seek 会卡顿跳帧
- **松手才 seek**：pointerup 时 `currentTime = 预览比例 × 时长`，一次跳到位
- **把手**：hover 或拖动时显示蓝色圆点（`--c2p-scrub-x` CSS 变量驱动位置），填充条加粗
- 书签刻度自身有点击行为，pointerdown 时排除；setPointerCapture 保证移出进度条也能继续拖
- 真机验证：50% 预览 13:13 → 拖 80% 预览 21:10 → 松手 1270s（精确 80%）；触屏点 20% → 318s

后续（用户提的方向）：给新版 CD2 播放器做窗口播放（CSS 小窗化 .mc-player），可行性与风险见「全新播放器界面讨论」——路线 B，做成设置项开关后再试。

### 音量控件（v2.3.1，参考旧版 CD2 播放器样式）

水平滑条改为**图标 + 垂直柱状图**（`.c2p-pv-volbox`）：

- 平时只显示 22px 的喇叭图标，不占横排空间
- 图标随音量档位变化：0=斜线（静音）、1/2/3=一条波纹/两条半/两条全显（`data-v` 属性驱动 CSS）
- **hover 图标**或**音量变化（flash）**时向上弹出垂直柱状图（`writing-mode: vertical-lr` 竖直 range），可拖动，1.2 秒无操作自动收起
- 图标点击 = 静音 / 恢复（记住静音前的音量）
- 滚轮上下调音量时柱状图同步闪现；音量变化都会落盘 settings

### CD2 播放器窗口化（v2.4.0，路线 B，实验功能）

**开关已内嵌到播放器**（v2.4.5）：**左上角关闭按钮的正下方**（22,60；右侧是视频名称区 `.pl-titles` 会盖住按钮——v2.4.3 曾放在关闭键右边导致点不了），同款圆形按钮——全屏态「⧉ 窗口化」、小窗态「⛶ 全屏」，点击即切换，`cd2WinMode` 持久化。控制条闲置隐藏（`.pl-root.pl-hidden`）时按钮和缩放角**视觉淡出但保留可点**（v2.4.7 关键修复：原 pointer-events:none 让 CD2 隐藏控制条的几秒里按钮整个失效，用户物理点击全部落空）；hover 时强制显形。**点击处理挂 document capture 阶段**（v2.4.6）——CD2 祖先级事件拦截对它无效，按钮自身 listener 会被祖先 capture 先拦，document 是最外层一定先收到。按钮纯图标（⧉/⛶，文字进 title）。导出页 checkbox 已移除（v2.4.2）。

**寄生错位的坑（v2.4.8 修复）**：旧版界面的 `CD2.findVideo()` 兜底分支「找视口内面积最大的 video」全页面扫——CD2 播放器关掉、自建播放器（PlayerView）开着时，PlayerOld 会寄生到自建播放器的 video 上，书签带和「+ 书签」按钮跟着 PlayerView 窗口跑（用户误报为「元素跟窗口走」的 bug）。修复：兜底过滤 `v.closest('.c2p-pv')`。

**致命坑（v2.4.4 修复）**：wasm open 进行中（时长未就绪，aria-valuemax=0）改变容器尺寸会**杀死流**——时长 0、进度卡死，且 wasm 崩溃后本会话内所有 open 全失败，只能刷新页面。修复：watch 循环里时长就绪才 apply 窗口化，未就绪保持全屏等待（下一轮自动应用）。

**移动方式改为画面直接拖动**（v2.4.2，替换原「⠿ 移动」把手）：按住画面任意处拖动即可移动小窗，移动超过 6px 才算拖（阈值内不拦事件，CD2 的点击/暂停正常）；进入拖动后松手拦截一次 click，防止 CD2 把拖完误判成点击翻转控制条。控制条/按钮/缩放角上的按下不触发拖动。原理：CSS 把全屏 `.mc-player` 压成浮窗，**不碰 CD2 的解码与内部状态**；`Cd2Win` 模块挂在 Player.watch 的 300ms 循环里保持（打开新播放器自动窗口化，关开关立即恢复全屏）。

| 要素 | 实现 |
| --- | --- |
| 小窗样式 | `.mc-player.c2p-win`：fixed + `--c2p-win-x/y/w/h` 变量驱动位置尺寸，圆角阴影边框，画面 object-fit contain |
| 移动 | 画面区直接拖动（6px 阈值区分点击，拖后拦一次 click），无独立把手；**down/move/up 全部 capture 阶段**（.pl-root 包裹一切，排除列表不能含它——v2.4.2 首版因排除 .pl-root 导致拖不动；CD2 内部 stopPropagation 也拦不住 capture） |
| 缩放 | 右下角把手，最小 320×200 |
| 记忆 | `settings.cd2WinRect`，拖完落盘 |
| 恢复滚动 | `body:has(.mc-player.c2p-win){overflow:auto!important}`——CD2 全屏播放时锁了 body，小窗模式放开让页面能浏览 |
| 层级修复 | 小窗 z-index(2147483000+) 会盖住书签刻度/快捷打点——`body:has(.mc-player.c2p-win)` 时把它们提到 2147483012 |
| 关闭/ESC/换片 | 不动，行为与全屏一致；书签刻度基于每 250ms 的 rect 定位，小窗下自动跟随 |

风险与边界：CD2 更新改 DOM 结构时窗口化可能失效（关开关即恢复，不影响其他功能）；浏览器原生全屏（内部元素 requestFullscreen）不受小窗样式影响；`.ap-root` 音乐播放器不处理。

真机验证（HK1）：右下浮窗 560×316、拖动/缩放/记忆、播放与刻度正常、开关即切即恢复。测试踩坑：重载脚本造成新旧双实例 300ms 循环互相打架（旧的 restore 新的 apply）——**验证这类持续型适配必须在干净页面测**；`setPointerCapture` 对合成事件抛 NotFoundError，两处把手都要 try。

### 触屏手势（讨论稿，未实现）

左滑右滑控制进度，方案要点：

1. **事件**：pointerdown/pointermove/pointerup 且 `pointerType === 'touch'`（一套代码同时覆盖触屏和触控笔）；播放器根元素加 `touch-action: none` 禁掉浏览器自带的滑动手势
2. **映射**：`dx / 播放器宽度 × (时长 × 比例)`，比例做设置项（1/3 / 1/2 / 全量，默认 1/3）——整个播放器宽度滑一遍 = 跳转三分之一的时长，避免横扫一次就跳到片尾
3. **交互**：按住后**实时预览**（时间浮层跟随手指 + 进度条高亮），松手才真正 seek（跟主流播放器一致）；松手前的 preview 用 currentTime 预设而 video 不动，松手 `video.currentTime = 预览值`
4. **手势冲突**：移动距离 < 10px 且时长 < 300ms 判定为点击（暂停/按钮不受影响）。**窗口拖动与手势的分工**（v2.2.3 确认）：触屏上不做播放器内部拖拽——窗口移动只靠标题栏（c2p-pv-hd，鼠标触屏都能拖），边缘抓手（grip）对手指太窄；中央区域全留给手势，互不重叠
5. **风险**：触屏浏览器对 long-press 选择、系统级手势的拦截程度不一，需要真机（平板/手机浏览器）调试；自动化环境没有触屏，只能发你真机验证

### 界面外观（v2.2.0）

导出页新增「界面外观」区块，实时生效、存 settings：

| 设置 | 值 | 说明 |
| --- | --- | --- |
| 主题模式 | 跟随 CD2 / 亮色 / 暗色 | 跟随时沿用页面主题检测；手动指定时用内置亮/暗两套预设色（压过页面变量，写在 `.c2p-root` 内联样式） |
| 透明度 | 0.2 ~ 1 | 只作用于背景/柔色/边框/次要文字的 alpha，正文文字不透明，始终可读 |

实现：`applyTheme()` 按模式取预设色值 + `uiOpacity` 拼成 rgba 写进 CSS 变量（`--c2p-bg` 等），滑块 `input` 防抖 120ms 落盘。

顶部勾选框的 title 是完整的播放方式说明（内置/CD2 的区别、令牌全自动、绿 ▶ / 蓝 ⏵ 的含义），导出页不再重复放这段文字。

---

## 五、GRPC 直链分流

`GetDownloadUrlPath` 返回模板 `/static/{SCHEME}/{HOST}/false/<路径>?sign=…&cloudname=…`。

**统一走 CD2 代理流**（v2.1.1 起，网盘和本地磁盘通吃）：

| 模板形态 | 处理 |
| --- | --- |
| 带占位符（1.2.x）：`/static/{SCHEME}/{HOST}/false/…` | `buildDirect` 替换成 `<页面协议>/<页面地址>` |
| 直连式（1.1.x）：`/static/LocalFsAPI/W:/false/…`（本地盘）或 `/static/115open/<id>/false/…`（网盘） | 把 `/static/<类型>/<主机>/false` 段重写成 `/static/http/<页面host>/false`，路径和查询参数（sign/token/cloudname）原样保留 |

直连云盘格式**已弃用**：它对本地磁盘 404（`LocalFsAPI` 没有 `/static/LocalFsAPI/<盘符>/` 直链；用户 localhost 真机日志证实），而代理流双端实测有效——1.1.3 的 viewer 自己就用 `/static/http/<host>/False/…` 播本地盘。`cloudOf()` 保留作备用。

**大小写兜底**：不同版本代理流的路径段大小写不一致（1.1.3 viewer 用 `False`，1.2.x 用 `false`），PlayerView 的 video 加载失败时自动互换 `false`/`False` 重试一次（`_flipTried` 防循环）。

`GetSubFiles` / `GetDownloadUrlPath` 两种界面都直接吃**绝对路径**（登录令牌，隐私窗口双端实测）。

---

## 六、已知限制 / 未验证

| 项 | 说明 |
|---|---|
| 旧版界面的真机回归 | 合并版的旧版分支逻辑从 legacy 原样移植（语法校验过），但自动化测试环境里旧版 UI 显示「Browser Not Supported」不渲染（UA 覆盖无效，它做的是特性检测），需要在 Edge 真机上过一遍：书签带出现、打点、跨目录跳转续接 |
| 音乐播放器 | 只按样式规则（`.ap-root .pl-seek`）适配过，没实测；合并版行为与 v2 一致 |
| https / localhost（安全上下文） | 解码路径不同，脚本按播放器源码写的退回逻辑，未实测 |
| 手动 API 令牌 | 入口已移除（两版界面都确认有登录令牌）；如遇极端情况需要手动令牌，恢复 legacy 的输入框代码即可 |
| 双脚本共存 | 合并版启动时若检测到 `__CD2PL_LOADED__`（legacy）或 `__CD2PL2__`（v2）在运行会弹提示；旧脚本的 `.pl-root` 样式污染仍会被自动还原 |

---

## 七、调试方法

1. console 看 `[CD2PL·M]` 前缀：界面模式、版本、换片重试
2. 抽屉底部状态行：`路径 · 行数 · 条目数`
3. 新版界面播放器状态：`document.querySelector('.mc-player .pl-seek').getAttribute('aria-valuenow')`
4. 令牌探测结果：`localStorage.getItem('cd_token:' + location.origin)`

## 八、改动指引

| 想改什么 | 位置 |
| --- | --- |
| 两版共享的界面 / 数据 | `UI` / `Store` / `TEMPLATE` / `STYLE`（`c2p-` 前缀） |
| 新版界面的播放器交互 | `NP` / `Player` / `UI.playWithCd2` 的新版分支 |
| 旧版界面的播放器交互 | `PlayerOld` / `CD2.findVideo` / `UI.playWithCd2` 的旧版分支 |
| 直链格式 | `GRPC.directUrl` / `buildDirect` / `cloudOf` |
| 模式判定 | `hasWebPlayer()`（boot 开头） |
| 播放分流 | `UI.playItem`（勾选框条件） |

## 九、与两个单版脚本的关系

| 文件 | 状态 |
| --- | --- |
| `cd2-playlist-merged.user.js` | **主力，后续只改这个** |
| `cd2-playlist-v2.2.user.js`（v1.4.1） | 冻结保留作对照；确认合并版稳定后可退役 |
| `cd2-playlist-legacy.user.js`（v0.7.0） | 冻结保留作对照；确认合并版稳定后可退役 |
| `cd2-playlist.user.js` / `cd2-playlist-v2.user.js` | 历史原版，永久不动 |

合并版稳定跑一两周后（覆盖两台机器），把 Tampermonkey 里的单版脚本停用，只留合并版。
