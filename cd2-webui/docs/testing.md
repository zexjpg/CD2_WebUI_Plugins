# 测试与门禁

> 目标：改完代码跑一遍 `npm run ci`（= `npm run build` + `npm test`）就能知道有没有把东西改坏；
> 剩下的真机项在 [`PENDING-TESTS.md`](PENDING-TESTS.md) 里单独跟踪。

## 一条命令

```bash
npm test            # vitest run：单元 + 结构 + 冒烟 + DOM 集成
npm run build       # check-imports → vite build → check-build
npm run ci          # 上面两个依次跑（CI 用同一套）
```

单独跑某层：

```bash
npx vitest run tests/unit              # 只跑单元/结构
npx vitest run tests/smoke             # 只跑装载冒烟
npx vitest run tests/dom               # 只跑 happy-dom 集成
npx vitest run tests/unit/export-json  # 单个文件
```

## 四层测试（各抓一类错）

| 层 | 位置 | 数量（2026-12-16，共 23 文件 / 159 用例） | 抓什么 | 为什么必须有 |
|---|---|---:|---|---|
| 单元 | `tests/unit/`（16 个文件） | 113 | 纯函数、存储、导出、gRPC、共享书签逻辑、播放路由决策、导入校验、boot 生命周期 | 纯逻辑回归最快最准 |
| 结构 | `ui-panels.test.js`、`builtin-player.test.js`、`selectors.test.js` | 含在上面 | 方法清单（防拆分漏方法/重名）、选择器不散落 | 拆分后「方法丢了」构建仍通过，只有清单能拦 |
| 装载冒烟 | `tests/smoke/load.test.js`、`duplicate-inject.test.js` | 6 | 顶层求值不抛错（TDZ）、`__CD2PL_M__` 守卫、`CdMedia` 访问器、重复注入安全 | 真实事故：`Cannot access 'GRPC' before initialization` |
| DOM 集成/行为 | `tests/dom/mount*.test.js`、`ui-behavior.test.js`、`ui-more.test.js`、`lifecycle.test.js` | 40 | happy-dom 真挂载（新旧两条分支）、列表/书签/筛选、抽屉开合与列表管理、条目与书签编辑、导出/检测/导入合并、CD2 窗口化、卸载与 stop 释放资源 | 抓运行期才暴露的装配问题（缺注入、选择器取不到） |

> 数量会随迭代变化，以 `npm test` 末尾输出为准；新增测试时顺手更新上表。

### 各层怎么写

- **单元**：`import` 源码里的工厂/纯函数直接测；需要 `location`/`localStorage` 的用注入参数（如 `createGrpcClient({ store, loc, ls })`），不要改全局。
- **结构**：把方法清单写成常量数组，`expect(Object.keys(obj).sort()).toEqual([...names].sort())`；新增方法要同步清单（`ui-panels.test.js` 的 `EXPECTED`）。
- **冒烟**：最小全局桩（`window`/`document`/`localStorage`/`location`/`fetch`），`window.indexedDB` 故意留空让 `boot()` 首行退出，只验证「入口求值 + 装配 + start()」；重复注入用 `vi.resetModules()` 再 import 一次入口。
- **DOM**：`happy-dom` 的 `Window` 暴露成全局（只读全局用 try/catch 包一层 `expose()`），`fake-indexeddb/auto` 提供 IndexedDB，`fetch` 桩控制探针走新版还是旧版；轮询用可控的 `setInterval` 桩记录/清理，避免测试跑完还有定时器。

## 静态门禁

### `scripts/check-imports.mjs`（已接进 `npm run build`）

拆模块后最隐蔽的一类错：原脚本是闭包，`$`、`fmtTime`、`Store` 这些是自由变量；搬进模块后忘了 import，Rollup 会把它们当浏览器全局，**构建照样通过，运行时才 `X is not defined`**（真实事故：`$ is not defined`）。

它做三件事（都先剥掉注释与字符串字面量，避免中文注释误报）：

1. 工具函数（`HELPERS`：`$`、`$$`、`esc`、`fmtTime`、`sleep`、`clamp`、`uid`…）被当函数调用时必须已 import；
2. 模块级单例（`CONTEXT_OBJECTS`：`Store`、`Toast`、`UI`、`CD2`、`NP`、`Player`、`GRPC`…）必须来自 ctx 解构（参数或函数体内）；
3. 常量（`APP`、`VERSION`）必须 import。

### `scripts/check-build.mjs`（已接进 `npm run build`）

校验产物：userscript header 关键字段（`@grant none`、`@run-at document-start`、`@include` 正则、`updateURL`）、版本号与 `package.json` 一致、单文件、不含动态 `import()`/代码分割、含 `__CD2PL_M__` 守卫、体积上限。

### `scripts/parity-diff.mjs`（手工，搬代码时用）

与基线构建做 **token 级**对比：去掉注释、把 Rollup 生成的 `$1`/`x$2` 别名归一化，比较多重集合，证明「只搬位置、没改逻辑」。

```bash
node scripts/parity-diff.mjs .parity/baseline.user.js dist/CD2_WebUI_Plugins.user.js
```

> 进入 Phase 6 加固后会有**有意的行为改动**（错误提示、导入校验、生命周期），此时 parity-diff 会报差异——逐条确认差异都是预期改动即可，不再要求 0 差异。

## 改完代码的自检顺序

1. `npm run build` —— 先过静态门禁（imports / 产物）。
2. `npm test` —— 单元 + 结构 + 冒烟 + DOM。
3. 涉及搬代码：`parity-diff` 对照基线。
4. 涉及 CD2 DOM / 播放器：按 [`PENDING-TESTS.md`](PENDING-TESTS.md) 对应小节真机确认，并在文件里勾掉/注明日期。

## 自动化覆盖不到的部分

- 书签刻度在真实 `.pl-seek` 上的位置、控制条自动隐藏时跟随；
- 跨目录直链换片的真实 wasm 解码路径（重试/时长就绪/位置恢复）；
- 旧版界面 canvas（slider shim）模式的拖动；
- 浏览器差异（Firefox、ScriptCat）；
- 从 2.5.0 覆盖升级的数据保留。

以上都在 [`PENDING-TESTS.md`](PENDING-TESTS.md) 里逐条跟踪。
