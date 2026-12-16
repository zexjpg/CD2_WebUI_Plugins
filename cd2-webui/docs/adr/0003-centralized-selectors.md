# ADR 0003：CD2 DOM 选择器集中到 `cd2/selectors.js`

## 背景

脚本寄生在 CD2 的页面上，选择器（`.file-row`、`.mc-player`、`.pl-seek`、`.viewer-overlay`…）
原来散落在 8 个文件的 95 处字面量里，很多还带多级兜底。CD2 一改版，要满仓库找字符串。

## 决策

- 新建 `cd2/selectors.js`，导出 `SEL` 对象，每个键带注释（用途 / 适用界面版本 / 兜底 / 坑）。
- **只收 CD2 的 DOM 契约**；自己的 `.c2p-*` 类名不收（自己控制的，改 CSS 同步改即可）。
- 多级兜底（逗号串 / `||` 串）保持原样，不「顺手简化」。
- `tests/unit/selectors.test.js` 作为守卫：src 下除 `selectors.js` 外再出现 CD2 选择器字面量就失败
  （跳过含 `{}` 的 CSS 文本块与 `[data-` 自有属性，避免误报）。
- 迁移方式：脚本做 95 处字面量替换，再用「字符串字面量集合对比」证明替换前后集合完全一致。

## 后果

- CD2 改版时只改一个文件；改完 `npm run build` + 真机确认。
- 选择器键名需要起得清楚（`fileRow` / `fileRowAlt` / `fileRowAria` / `fileRowAriaLoose`…），
  新增前先看已有的，避免重复键。
- 守卫测试对新增的 CD2 选择器写法敏感：如果确实需要新写法，先在测试的允许规则里确认不会误报。
