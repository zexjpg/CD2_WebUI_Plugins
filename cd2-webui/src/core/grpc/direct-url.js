// 直链模板处理：纯函数，location 由调用方传入（浏览器里传 location 即可）。

// 模板 -> 可播直链。SCHEME 跟页面协议走（http 页面下 http，https 页面下 https）
export function buildDirectUrl(tpl, loc) {
  return tpl
    .replace('{SCHEME}', loc.protocol.replace(':', ''))
    .replace('{HOST}', loc.host);
}

// 直连式模板（旧版对本地盘返回 /static/LocalFsAPI/<盘符>/false/…）：
// 把前两段重写成 CD2 代理流，路径段和查询参数（sign / cloudname / token）保持原样。
// 不匹配时返回 null，由调用方决定是否原样返回。
export function rewriteProxyTemplate(tpl, loc) {
  const m = tpl.match(/^\/static\/[^/]+\/[^/]+\/([Ff]alse)(\/.+?)(\?.*)?$/);
  if (!m) return null;
  const scheme = loc.protocol.replace(':', '') === 'https' ? 'https' : 'http';
  return scheme + '://' + loc.host + '/static/' + scheme + '/' +
    loc.host + '/' + m[1] + m[2] + (m[3] || '');
}
