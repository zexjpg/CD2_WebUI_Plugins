import { SEL } from '../../cd2/selectors.js';
import { pageWin } from '../../core/utils/page.js';

// 解码器钩子。必须在最早求值的模块里安装，不能等 DOMContentLoaded / await。
//
// 新版播放器把浏览器直接放不了的格式交给 CdMedia.Decoder（libmedia）在网页里
// 解封装、解码：画面画在 canvas 上，或者用 MSE 喂给一个 video；浏览器放得了的
// 直接用 video。两种情况都没有一个"读写 currentTime 就能跳转"的统一入口。
// 这里记下每一个 Decoder 实例，时间 / 时长 / 跳转都走它自己的接口。
// 钩不上（CD2 改了内部实现）时自动退回 video 和进度条方案，功能不会断。

export const Hook = { decoders: new Set() };

export function wrapDecoders(lib) {
  if (!lib || typeof lib.Decoder !== 'function' || lib.Decoder.__cd2pWrapped) return;
  try {
    const proxy = new Proxy(lib.Decoder, {
      construct(target, args) {
        const inst = Reflect.construct(target, args, target);
        Hook.decoders.add(inst);
        return inst;
      }
    });
    Object.defineProperty(proxy, '__cd2pWrapped', { value: true });
    lib.Decoder = proxy;
  } catch (e) { /* 退回进度条方案 */ }
}

// 播放器脚本写出 window.CdMedia 之前，它必须一直是 undefined：
// CD2 用「是不是 undefined」判断播放器脚本加载了没有，换成 null 会被它当成已加载而报「不能播放」
let cdMediaLib;

// CD2 第一次要播放时才把 /public/media/cd-player.js 插进页面，加载完写出 window.CdMedia，
// 并且马上记住 CdMedia.Decoder。所以要在赋值的那一刻就把 Decoder 换成记实例的版本（访问器）。
// 正常情况下本脚本抢在它前面（document-start）；万一脚本管理器注入得晚、值已经写好了，
// 就先留住现有值再换成访问器
let installed = false;

export function installCdMediaTrap() {
  if (installed) return;
  installed = true;
  try {
    const w = pageWin();
    // 同一页面被注入两次时，window.CdMedia 已经是本脚本装的访问器：
    // 保持原来的（它闭包里还拿着已经加载好的 CdMedia），不再重装
    const prev = Object.getOwnPropertyDescriptor(w, 'CdMedia');
    if (prev && prev.get && prev.get.__cd2p) return;

    const current = w.CdMedia;
    if (current) {
      cdMediaLib = current;
      wrapDecoders(current);
    }
    const get = () => cdMediaLib;
    get.__cd2p = true; // 标记：识别「已是我们装的」用
    Object.defineProperty(w, 'CdMedia', {
      configurable: true,
      enumerable: true,
      get,
      set: (v) => { cdMediaLib = v; wrapDecoders(v); }
    });
  } catch (e) { /* 已存在且不可配置：靠下面的后手 */ }
}

// 模块求值时立即安装：这是「抢在 cd-player.js 之前」的关键，
// 不要挪到任何函数里延后执行（见 REFACTOR-PLAN.md 的 document-start 说明）。
installCdMediaTrap();

// 后手：访问器没装上时，等 <script> 加载完成再包一次
export function hookPlayerScript() {
  wrapDecoders(pageWin().CdMedia);
  const seen = new WeakSet();
  const watch = (node) => {
    if (node.nodeType !== 1 || node.tagName !== 'SCRIPT' || seen.has(node)) return false;
    if (!/cd-player\.js/.test(node.src || '')) return false;
    seen.add(node);
    node.addEventListener('load', () => wrapDecoders(pageWin().CdMedia));
    return true;
  };
  // 已经在页面里的（脚本刚插进来、还没加载完）
  if ([...document.querySelectorAll(SEL.cdPlayerScript)].some(watch)) return;

  const mo = new MutationObserver((mutations) => {
    for (const m of mutations) {
      for (const n of m.addedNodes) {
        if (watch(n)) { mo.disconnect(); return; }
      }
    }
  });
  mo.observe(document.documentElement, { childList: true, subtree: true });
  // 兜底用：用户一直没打开播放器（cd-player.js 从未插入）就别常驻观察整页
  const timer = setTimeout(() => mo.disconnect(), 60000);
  if (timer && typeof timer.unref === 'function') timer.unref();
}
