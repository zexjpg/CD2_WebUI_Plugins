# ADR 0001：Vite + vite-plugin-monkey 打包成单文件油猴脚本

## 背景

原脚本是单个 5,797 行的 `.js` 文件，无构建、无测试、无模块边界。要在保持「油猴装一个文件」的
安装/更新方式（`@updateURL` 指向仓库根目录的 `CD2_WebUI_Plugins.js`）的前提下拆模块，必须有构建。

## 决策

- 源码用原生 ESM 拆成模块，构建用 **Vite + vite-plugin-monkey** 打成单文件 userscript。
- **纯 JavaScript**，不引入 TypeScript（减少迁移成本；类型信息用 JSDoc 放在 `core/types.js`）。
- 产物**不压缩**（`minify: false`），便于与基线做 token 级对比；CSS 压缩后 `?inline` 内联。
- 保持 `@grant none`、`@run-at document-start`、`@include` 正则、`updateURL/downloadURL` 不变。
- 禁止动态 `import()` / 代码分割 / top-level await（会破坏 `document-start` 时序与单文件约束）。
- 版本号单一来源：`package.json` → `__APP_VERSION__` → `VERSION`，由 `check-build.mjs` 校验。
- 入口用 `start()` 包一层，避免 Rollup 未压缩 IIFE 产物出现 `"use strict"(function...` 非法拼接。

## 后果

- 需要 Node ≥ 22 与 `npm install`；发布前跑 `npm run ci`。
- 单文件体积约 200 KB（gzip ~49 KB），比原脚本略大（多了模块边界与加固代码）。
- 可以用 `scripts/parity-diff.mjs` 与基线产物做 token 级等价性验证。
