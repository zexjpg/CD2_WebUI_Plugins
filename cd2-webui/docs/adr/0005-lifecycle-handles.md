# ADR 0005：页面级单例 + 显式可释放句柄

## 背景

脚本跟页面同生命周期，很多东西是「页面级单例」：`boot` 里的两个轮询（新版 300ms / 旧版 600ms）、
DOM 观察者、抽屉的 `document` 快捷键、自建播放器的 `keydown`、旧版书签带的 `<video>` 监听、
解码器钩子的兜底观察者。原脚本从不释放它们——平时没问题，但：
重复注入/卸载时无法收尾；测试里没法证明「能释放」；关闭自建播放器后还留着一个全局 keydown。

## 决策

（Phase 6 生命周期审计）

| 资源 | 释放方式 |
|---|---|
| `boot` 的轮询与 DOM 观察者 | `createBoot` 内部登记句柄，`boot.stop()` 统一清理（幂等）；`__CD2PL_DBG.stop` 可在控制台手动调 |
| 抽屉主题观察者 / `document` keydown / `resize` | `UI.unmount()`：断开观察者、摘监听、移除 `.c2p-root` |
| 自建播放器 `keydown` | 跟着 `open()` / `close()` 成对挂/摘（`bind()` 不再常驻挂载） |
| 旧版书签带 `<video>` 监听 | `attach()` 存引用（`_onMeta/_onDur/_onTime`），`detach()` 摘掉；避免同一元素反复 attach 叠监听 |
| 解码器钩子的兜底观察者 | 找到 `cd-player.js` 立即 `disconnect()`；60 秒超时也断开 |
| 重复注入 | `window.__CD2PL_M__` 守卫（`wire.js`）+ `CdMedia` 访问器 getter 的 `__cd2p` 标记（`decoder-hook.js`） |

## 后果

- 新增任何 `setInterval` / `addEventListener` / `MutationObserver` 时，先问「谁释放它」：
  页面级单例可以只释放一次（stop/unmount），跟着开关走的必须成对挂摘。
- `tests/unit/boot-lifecycle.test.js`、`tests/dom/lifecycle.test.js`、`tests/smoke/duplicate-inject.test.js` 守护这些约定。
