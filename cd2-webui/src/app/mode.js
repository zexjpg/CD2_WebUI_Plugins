// 界面模式（新版 / 旧版）。
//
// 原来是一个 `let NEW_UI = false` 的闭包变量，被 CD2 适配、播放器适配、UI 方法组到处读。
// 现在收成一个只读对象 + setter：boot 里由探针写入一次，其余地方通过 `mode.newUi` 读，
// 或者传 `() => mode.newUi` 惰性取值（避免构造时把 false 快照下来）。
//
// 为什么不直接 export let：ESM 的 live binding 在 Rollup 打 IIFE 时会退化成普通变量，
// 语义容易和「按值快照」混淆；这里用显式对象，读的地方一眼能看出是共享状态。

let newUi = false;

export const mode = {
  get newUi() { return newUi; },
  set newUi(v) { newUi = !!v; }
};
