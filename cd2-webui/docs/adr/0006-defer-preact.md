# ADR 0006：Phase 5（Preact 接管抽屉）暂缓

## 背景

REFACTOR-PLAN 的 Phase 5 是可选项：用 Preact 只接管抽屉 UI（模板字符串 + 手写 `renderLists` 改组件化）。

## 决策

- **暂缓，不引入任何 UI 框架**。抽屉继续用 `features/drawer/template.js` 的 HTML 模板 +
  `renderLists/renderMarks` 手工渲染。
- 拆分已经完成：抽屉按「外壳 / 事件绑定 / 各页签面板」独立成文件，`Object.assign` 合并，方法体未变。

## 后果

- 零新增运行时依赖，单文件体积不膨胀，视觉与交互零回归风险。
- 抽屉的列表渲染仍是全量 `innerHTML` 重绘：列表条目数量很大时（数千条）可能有卡顿；
  如未来需要虚拟列表或更复杂的交互，再评估是否引入 Preact（届时单文件体积 +8–10 KB，且要重做视觉回归）。
