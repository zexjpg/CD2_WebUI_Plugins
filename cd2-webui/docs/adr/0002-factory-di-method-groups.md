# ADR 0002：工厂 + 依赖注入 + 方法组 `Object.assign` 装配

## 背景

原脚本所有东西都在一个 IIFE 里：`UI`（41 个方法）和 `PlayerView`（23 个方法）是两个巨型对象字面量，
模块之间直接引用闭包变量。要拆文件，又不改行为。

## 决策

- 每个模块导出 `createXxx(ctx)` 工厂，从 `ctx` **解构**依赖（不解构改名），方法体保持逐字节不变。
- 巨型对象按职责拆成「方法组」文件，各自导出 `createXxx(ctx)` 返回方法集合，装配层
  `Object.assign({共享状态}, groupA, groupB, ...)` 合并回一个对象。
  - 安全前提：方法之间全部 `this.xxx` 互调，没有 `UI.xxx` 直引，合并后 `this` 仍指向同一对象。
  - 方法清单被结构测试（`ui-panels.test.js`、`builtin-player.test.js`）固定。
- **唯一的实例构造处**是 `src/app/wire.js`；模块之间不互相 `new`。
- 构造时读取的依赖必须在声明之前初始化，否则踩 TDZ：
  - 只在本模块方法里用且声明在后的 → 传惰性引用（`() => dep`、getter、转发对象 `uiRef`/`playerViewRef`）；
  - 纯常量（`TEMPLATE`/`STYLE`）→ 提前声明；
  - 只依赖更底层（`GRPC` 只依赖 `Store`）→ 把装配提前。
- 从闭包搬进模块后，自由变量（`$`、`fmtTime`、`Store`…）必须显式 import / 解构，由
  `scripts/check-imports.mjs` 在构建时强制检查。

## 后果

- 每个文件可以单独读、单独测；`wire.js` 一眼能看出整个依赖图。
- 新增依赖时容易忘传 ctx / 忘 import —— 两个静态门禁 + DOM 集成测试兜底。
- 搬运期间必须坚持「只搬不改」：想改逻辑单独提交，否则等价性对比失去意义。
