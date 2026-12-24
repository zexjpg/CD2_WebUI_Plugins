// 影片 NFO（Kodi 风格 XML）解码与解析。
//
// NFO 是放在影片文件夹里的 XML（`<movie>` 根），CD2 网页端属性面板的「影片信息」就是
// 读它渲染的。这里用轻量正则提取标签（不依赖 DOMParser，Node 单测里也能跑）：
//   <title> / <num> / <year> / <runtime>（分钟）/ <rating> / <mpaa> / <tagline> /
//   <premiered>|<releasedate>|<release> / <plot> / <genre>|<tag> / <studio>|<maker>|<publisher> /
//   <actor><name>..</name></actor> / <director> / <credits>|<writer> / <countrycode> / <poster>|<cover>
//
// 注意：NFO 内容来自文件，展示时一律走 esc() 文本转义。

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function decodeEntities(s) {
  return String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    const k = String(e).toLowerCase();
    if (k[0] === '#') {
      const code = k[1] === 'x' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10);
      if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) {
        try { return String.fromCodePoint(code); } catch (err) { return m; }
      }
      return m;
    }
    return Object.prototype.hasOwnProperty.call(NAMED, k) ? NAMED[k] : m;
  });
}

function stripCdata(s) {
  return String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
}

// 取 <tag>...</tag> 的内容块（NFO 里没有同名嵌套，够用）
function blocks(xml, tag) {
  const out = [];
  const re = new RegExp('<' + tag + '(?:\\s[^>]*)?>([\\s\\S]*?)<\\/' + tag + '>', 'gi');
  let m;
  while ((m = re.exec(xml))) out.push(m[1]);
  return out;
}

// 文本化：去 CDATA、去嵌套标签（例如标题里的 <b>）、解实体、压空白
// keepLines=true 时保留换行（剧情简介用）
function textOf(raw, keepLines) {
  let s = stripCdata(raw);
  s = s.replace(/<[^>]*>/g, ' ');
  s = decodeEntities(s).replace(/\r\n?/g, '\n');
  if (keepLines) {
    return s.split('\n')
      .map((l) => l.replace(/[ \t\f\v\u00a0]+/g, ' ').trim())
      .filter(Boolean)
      .join('\n');
  }
  return s.replace(/\s+/g, ' ').trim();
}

function first(xml, tags, keepLines) {
  for (const t of tags) {
    for (const b of blocks(xml, t)) {
      const s = textOf(b, keepLines);
      if (s) return s;
    }
  }
  return '';
}

function list(xml, tags) {
  const out = [];
  for (const t of tags) {
    for (const b of blocks(xml, t)) {
      const s = textOf(b);
      if (s) out.push(s);
    }
  }
  return out;
}

// 字节 → 文本：认 BOM / XML 声明的 encoding；UTF-8 解码失败时退回 GBK（老 NFO 常见）
export function decodeNfoBytes(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  if (u8.length >= 3 && u8[0] === 0xef && u8[1] === 0xbb && u8[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(u8.subarray(3));
  }
  if (u8.length >= 2 && u8[0] === 0xff && u8[1] === 0xfe) {
    try { return new TextDecoder('utf-16le').decode(u8.subarray(2)); } catch (e) { /* 往下走 */ }
  }
  let head = '';
  const n = Math.min(u8.length, 200);
  for (let i = 0; i < n; i++) head += String.fromCharCode(u8[i]);
  const m = head.match(/encoding\s*=\s*["']([\w.-]+)["']/i);
  const enc = m ? m[1].toLowerCase() : '';
  if (enc && !/^utf-?8$/.test(enc)) {
    try { return new TextDecoder(enc).decode(u8); } catch (e) { /* 不认识的编码名，走兜底 */ }
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(u8);
  } catch (e) {
    try { return new TextDecoder('gbk').decode(u8); } catch (e2) { return new TextDecoder('utf-8').decode(u8); }
  }
}

/**
 * 解析 NFO 文本。返回 null 表示没解析出任何有用内容。
 * @param {string} xmlText
 */
export function parseNfo(xmlText) {
  const xml = String(xmlText || '');
  if (!xml.trim()) return null;

  const title = first(xml, ['title']);
  const num = first(xml, ['num']);
  const premiered = first(xml, ['premiered', 'releasedate', 'release', 'aired']);
  let year = parseInt(first(xml, ['year']), 10);
  if (!Number.isFinite(year) && /^\d{4}/.test(premiered)) year = parseInt(premiered.slice(0, 4), 10);
  const runtime = parseInt(first(xml, ['runtime']), 10);
  const rating = parseFloat(first(xml, ['rating']));

  let genres = list(xml, ['genre']);
  if (!genres.length) genres = list(xml, ['tag']);
  genres = Array.from(new Set(genres));

  const actors = blocks(xml, 'actor')
    .map((b) => ({ name: textOf(first(b, ['name'])), role: textOf(first(b, ['role'])) }))
    .filter((a) => a.name);

  const data = {
    title: title || num || '',
    num,
    originaltitle: first(xml, ['originaltitle']),
    year: Number.isFinite(year) ? year : 0,
    runtime: Number.isFinite(runtime) ? runtime : 0,
    rating: Number.isFinite(rating) ? rating : 0,
    mpaa: first(xml, ['mpaa', 'customrating']),
    tagline: first(xml, ['tagline']),
    premiered,
    plot: first(xml, ['plot', 'outline'], true),
    genres,
    studio: first(xml, ['studio', 'maker', 'publisher', 'label']),
    country: first(xml, ['countrycode', 'country']),
    actors,
    directors: list(xml, ['director']),
    credits: list(xml, ['credits', 'writer']),
    poster: first(xml, ['poster', 'thumb']),
    cover: first(xml, ['cover'])
  };

  const useful = !!(data.title || data.num || data.year || data.genres.length || data.plot ||
    data.actors.length || data.studio || data.premiered);
  return useful ? data : null;
}

// 分钟 → 「1h 26m」/「25m」；0 或非法返回空串
export function fmtRuntime(min) {
  const n = parseInt(min, 10);
  if (!Number.isFinite(n) || n <= 0) return '';
  const h = Math.floor(n / 60);
  const m = n % 60;
  if (h <= 0) return m + 'm';
  return m > 0 ? h + 'h ' + m + 'm' : h + 'h';
}
