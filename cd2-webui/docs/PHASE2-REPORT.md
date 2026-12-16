# Phase 2/3 进展报告：core 收尾 + 页面/播放器适配拆分

日期：2026-12-14  
上游基线：`zexjpg/CD2_WebUI_Plugins` 提交 `6008e79`，`@version 2.5.0`  
当前产物：`dist/CD2_WebUI_Plugins.user.js`（188.9 KB / gzip 46.1 KB）

## 一句话结论

`src/legacy/userscript.js` 从 **5,417 行降到 2,685 行**（约 -50%），
纯核心、页面适配、新版/旧版播放器适配、书签带、窗口化、字幕、抽屉模板、样式全部独立成模块；
**业务逻辑一行未改**，用 token 级等价性对比逐条确认。

## 本轮做了什么

| 模块 | 来源（原脚本分区） | 行数 | 依赖注入方式 |
|---|---|---:|---|
| `core/grpc/client.js` | 6.5 gRPC | 194 | `store` / `loc` / `ls` 注入，可单测 |
| `core/export/exporter.js` | 6 导出 | 47 | `store` / `app` / `version` 注入 |
| `core/utils/dom.js` | 1 工具 | 25 | 无 |
| `cd2/page.js` | 3 CD2 页面适配 | 180 | `store` / `grpc` / `getUi`（惰性） |
| `player/legacy/viewer.js` | 3 旧版播放器检测 | 91 | `isNewUi()` 惰性取值 |
| `player/new-ui/decoder-hook.js` | 0 解码器钩子 | 80 | 模块求值即安装（document-start 关键） |
| `player/new-ui/facade.js` | 3.5 新版播放器门面 NP | 356 | `grpc` / `onSwap` 注入 |
| `player/new-ui/window-mode.js` | 5a2 播放器窗口化 | 213 | `store` / `toast` 注入 |
| `player/new-ui/bookmark-band.js` | 5 新版书签带 Player | 469 | 7 个依赖注入 |
| `player/legacy/bookmark-band.js` | 5b 旧版书签带 PlayerOld | 483 | 同上 |
| `player/bookmark-overlay.js` | 5 / 5b 的重复部分 | 52 | 纯函数 + ctx 契约 |
| `player/builtin/subtitles.js` | 7.4 字幕 | 137 | 实例化，不做全局单例 |
| `features/drawer/template.js` | 8 模板 | 118 | 纯字符串常量 |
| `styles/index.css` | 9 样式 | 488 | `?inline` 导入，注入方式不变 |

## 关键改动（都不是行为改动）

1. **切断 CD2 -> UI 的隐式循环依赖**：`decorateRows()` 不再直接调 `UI.playRow/addRow`，
   改成 `getUi()` 惰性取值；UI 仍是唯一入口，但 cd2 层不再 import UI。
2. **播放器门面去耦合**：`NP.swapTo()` 原来直接写 `Player.resumed = false`，改成 `onSwap()` 回调。
3. **UI / PlayerView 的 TDZ 处理**：两个书签带在 UI 之前构造，用 `uiRef`（转发调用）和
   `playerViewRef`（getter）避免 `const` 提前访问报错。
4. **书签逻辑去重**：`addAt` / `edit` / 跳转目标计算抽到 `player/bookmark-overlay.js`。
   注意 `ctx()` 里 `item` / `list` 必须用 getter——`autoRegister()` 之后才认到条目，
   原脚本在 `addAt` 里是重新读 `this.item` 的。
5. **样式改为真 CSS 文件**：`index.css?inline` 取字符串，`boot()` 里仍用
   `style.textContent = STYLE` 注入，注入时机和方式与基线完全一致（只是 CSS 会被压缩）。
6. **构建产物变小**：193.9 KB -> 188.9 KB（CSS 压缩所致），gzip 46.1 KB。

## 等价性验证方法

新增 `scripts/parity-diff.mjs`：把基线产物和当前产物的**代码切成 token 流**做多重集合比较
（忽略空白/缩进/注释/换行，因为这些会被 Rollup 按模块重新排版）。

```bash
node scripts/parity-diff.mjs .parity/baseline.user.js dist/CD2_WebUI_Plugins.user.js
```

每步都人工过一遍差异，全部属于以下四类预期变化：

- 对象字面量变成 `createXxx({...})` 工厂调用；
- 自由变量变成注入参数（`Store` -> `store`、`NP` -> `np`、`UI` -> `ui` …）；
- 单次使用的常量被 Rollup 内联（`DEFAULT_SETTINGS`、`VERSION` 字符串拼接）；
- 共享函数搬出后 `this.xxx` 计数减少（`addAt` / `edit` / `jump`）。

## 当前门禁状态

```text
npm run build      # 通过（单文件、无动态 import、header/版本一致）
npm test           # 68 个测试通过（65 单元 + 3 装载冒烟）
check-build.mjs    # 通过
```

## 回归与修复：装配顺序踩了 TDZ

第一次真机安装时报：

```text
Uncaught (in promise) ReferenceError: Cannot access 'GRPC' before initialization
```

原因：原脚本里 `GRPC` 声明在 6.5 节，但只在 `CD2.decorateRows()` / `NP.swapTo()` 的**方法体**里被引用
（调用时早就初始化完了）。改成工厂注入后，`createCd2Page({ grpc: GRPC })` 和
`createNewPlayerFacade({ grpc: GRPC })` 在**构造时**就读取 `GRPC`，而它此时还在 TDZ 里。

修复：把 `const GRPC = createGrpcClient({ store: Store })` 的装配提前到 `Store` 之后
（它只依赖 `Store`，提前没有副作用），并在原位置留注释说明为什么不能挪回去。

**这类问题 token 级等价性对比看不出来**（它不是代码内容差异，是求值顺序），所以补了一个装载冒烟测试
`tests/smoke/load.test.js`：用最小 DOM 桩把入口完整跑一遍，断言顶层求值不抛错、
防重复注入守卫被置位、`window.CdMedia` 已被换成访问器。
已验证：把修复回退后该测试会失败，恢复后通过。

规则（写进后续拆分）：**任何 `createXxx({ dep })` 的依赖必须在构造点之前完成初始化**；
如果依赖声明在后面，就传惰性引用（`() => dep`、getter 或转发对象），不要直接传值。

## 还没做（下一步顺序）

1. **`UI` 上帝对象拆分**（原 1,305 行，现仍是最大一块）：按 `features/` 拆成
   `drawer/shell`、`playlist/panel`、`export-panel`、`editors`、`toast`、`resume-tip`。
   建议先用「对象字面量分文件 + `Object.assign`」保持 `this` 语义，再逐步收窄。
2. **`PlayerView` 自建播放器**（908 行）拆 `controls` / `progress` / `gestures`。
3. **`Toast` / `ResumeTip` / `BmEditor` / `ItemEditor`** 四个小组件（约 280 行）先落地。
4. **选择器集中**到 `cd2/selectors.js`（现在仍是散落的字面量）。
5. **Phase 4 播放路由**：`playback/router.js` + 三个 controller，把 `UI.playWithCd2` /
   `bootstrapPlayer` / `gotoWait` 等从 UI 里搬出来。
6. **Phase 5（可选）** Preact 只接管抽屉。

## 需要真机验证的点（本轮改动触及）

- [ ] 新版界面：书签刻度位置、控制条隐藏跟随、`B` / `[` / `]`、快捷打点 `+ 时间`。
- [ ] 新版界面：跨目录直链换片后书签是否按新 path 重新认条目（`onSwap` 回调）。
- [ ] 旧版界面：书签带位置（`barOffset`）、`B` / `N` / `P`、canvas slider 模式。
- [ ] 窗口化：开关、拖动、缩放、位置记忆（`store` 注入后 `saveSettings` 仍生效）。
- [ ] 抽屉样式：确认没有因为 CSS 压缩出现视觉回归。
- [ ] 文件行内 ▶ / ⏵ / ＋ 三个按钮仍然正常（`getUi()` 惰性取值）。
