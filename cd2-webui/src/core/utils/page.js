// 页面全局对象：声明 @grant 后脚本运行在油猴沙箱里，`window` 是沙箱包装；
// 需要读写页面 window 的地方（CdMedia 访问器、防重复注入标记、调试导出）统一走 pageWin()。
// 惰性函数：模块求值阶段不访问 window，Node 单测可安全 import。

export function pageWin() {
  try {
    if (typeof unsafeWindow !== 'undefined' && unsafeWindow) return unsafeWindow;
  } catch (e) { /* 非油猴环境 */ }
  return window;
}
