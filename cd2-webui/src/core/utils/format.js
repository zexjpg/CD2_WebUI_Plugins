// 纯格式化/转义函数：不访问 DOM，保持与原始脚本逐字符等价。

export const esc = (s) =>
  String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));

export const fmtSize = (bytes) => {
  if (!bytes || bytes < 1) return '';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0, v = bytes;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return (v >= 100 ? v.toFixed(0) : v.toFixed(1)) + ' ' + u[i];
};

export const parseSize = (txt) => {
  if (!txt) return 0;
  const m = String(txt).match(/([\d.]+)\s*([KMGT]?)B?/i);
  if (!m) return 0;
  const mul = { '': 1, K: 1024, M: 1024 ** 2, G: 1024 ** 3, T: 1024 ** 4 };
  return Math.round(parseFloat(m[1]) * (mul[(m[2] || '').toUpperCase()] || 1));
};

export const fmtTime = (sec) => {
  sec = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const p = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${p(m)}:${p(s)}` : `${m}:${p(s)}`;
};

// "1:23:45" / "83:45" / "5025" -> 秒
export const parseTime = (txt) => {
  if (txt == null) return 0;
  const t = String(txt).trim();
  if (!t) return 0;
  if (/^\d+(\.\d+)?$/.test(t)) return parseFloat(t);
  const parts = t.split(':').map(Number);
  if (parts.some(isNaN)) return 0;
  return parts.reduce((acc, n) => acc * 60 + n, 0);
};

export const safeFile = (s) => String(s || 'list').replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 40);
