// 通用纯函数工具：不访问 DOM。

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

export const clamp = (n, a, b) => Math.min(b, Math.max(a, n));

export const debounce = (fn, ms) => {
  let t = null;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
};

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const dateStamp = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return '' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes());
};
