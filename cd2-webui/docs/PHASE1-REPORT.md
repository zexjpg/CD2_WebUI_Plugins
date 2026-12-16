# Phase 1 报告：脚手架与原样打包

日期：2026-12-14  
上游基线：`zexjpg/CD2_WebUI_Plugins` 提交 `6008e79`，`@version 2.5.0`  
构建产物：`dist/CD2_WebUI_Plugins.user.js`

## 做了什么

- 新建 `cd2-webui/`，使用 Vite 8 + `vite-plugin-monkey` 8.x，**纯 JavaScript**，无 TypeScript、无 `tsc`。
- 把上游脚本的 IIFE 主体原样放入 `src/legacy/userscript.js`，仅去掉 userscript 元数据头并包成 `start()`。
- `src/main.js` 同步调用 `start()`，保证 `trapCdMedia()` 仍在脚本求值时立即执行。
- 用 `scripts/check-build.mjs` 做构建门禁。
- 新增 `docs/REGRESSION-CHECKLIST.md`，覆盖新旧界面、播放器、书签、数据兼容和更新链路。

## 等价性证据

### 源码主体

- 去掉元数据头后，`src/legacy/userscript.js` 中的原始 IIFE 与上游脚本主体**逐字节一致**（忽略文件头注释和首位空行）。
- 原始主体长度：222,665 字符。

### 元数据

构建产物与上游脚本的 11 个元数据字段逐项比对，全部一致：

`@name`、`@namespace`、`@version`、`@description`、`@author`、`@include`、`@grant`、`@run-at`、`@license`、`@updateURL`、`@downloadURL`。

### 启动时序

- 产物入口结构为 `(function(){ ... function start(){ (function(){ ... })(); } start(); })();`。
- `start()` 在同一个外层 IIFE 内**同步调用**，没有 `await`、定时器或动态 `import()` 作为前置。
- 原始 `trapCdMedia()` 调用位于 `start()` 内部，因此仍在 `document-start` 阶段同步执行。

## 构建校验

### Phase 1 基线构建（历史）

- 产物大小：198,836 字节（194.2 KB），gzip 48,196 字节（47.1 KB）。
- SHA-256：`fdc60de6d7e6b359c7b4d3c5f8824560d81c75f76cbe5a0e32f5d1220b61695f`。
- 已知警告：运行时 `VERSION = '2.4.8'` 与元数据 `2.5.0` 不一致。

### 当前构建（Phase 2 增量）

- 版本已统一：`package.json 2.5.0` → `__APP_VERSION__` → 运行时 `VERSION`。
- 常量、格式化/路径/通用纯函数已抽到 `src/core/`。
- 产物大小：198,646 字节（194.0 KB），gzip 48,570 字节（47.1 KB）。
- SHA-256：`22d2113dc5dcfe9b69848f5a788e797fd4d106615c1068a70496b930eb676dc7`。
- 单元测试：25 个通过。

两版构建均满足：

- 单文件，无动态 `import()`、`require()`、`System.import`。
- 语法可编译（`new Function`）。
- 元数据 `@version` 与 `package.json` 一致。

## 尚未完成

- Phase 2 剩余部分：设置、IndexedDB 存储、导出、gRPC 的抽取与测试。
- 新版 UI 完整回归（见 `docs/REGRESSION-CHECKLIST.md`）；首轮 smoke 已通过。
- 上游更新链路实测（需要在 Tampermonkey 中安装构建产物后手动检查更新）。
- 旧版 UI 已冻结，只做 smoke。

## 结论

Phase 1 的工程目标已达成：脚手架能稳定产出符合约束的单文件用户脚本，且未改动原始业务逻辑。Phase 2 已完成第一增量（版本单一来源 + 纯函数/常量抽取 + 单元测试），下一步继续抽存储、设置、导出和 gRPC。
