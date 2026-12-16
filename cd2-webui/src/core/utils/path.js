// 路径工具：不访问 DOM。

// 拼完整路径：有些条目存的 rel 里已经带了挂载点，避免拼成 /115open/115open/...
export const joinMount = (mount, rel) => {
  const m = String(mount || '').replace(/\/+$/, '');
  let r = String(rel || '');
  if (m && (r === m || r.indexOf(m + '/') === 0)) r = r.slice(m.length);
  if (r && r.charAt(0) !== '/') r = '/' + r;
  return m + r;
};

// CD2 接受原始中文路径，只转义空格和会截断 URL 的字符
export const encodePath = (p) => {
  return String(p)
    .split('/')
    .map((s) => s.replace(/\s/g, '%20').replace(/#/g, '%23').replace(/\?/g, '%3F'))
    .join('/');
};
