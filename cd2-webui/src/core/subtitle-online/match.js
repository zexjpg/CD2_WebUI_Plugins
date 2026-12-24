// 在线字幕匹配：片名清洗、番号 / 集数识别、相似度打分（纯函数，无 DOM）。
// 逻辑移植自 115 字幕助手 2.0（JAV 播放器版），阈值与打分方式保持一致。

/** 低于该相似度的候选会被过滤掉 */
export const MIN_MATCH = 0.33;

const VIDEO_EXT_RE = /\.(mp4|mkv|avi|mov|ts|webm|rmvb?)\b/i;

export const stripExt = (s) =>
  String(s || '').replace(/\.(mp4|mkv|avi|mov|webm|wmv|flv|ts|m2ts|rmvb?|srt|ass|ssa|vtt)$/i, '');

export const normalize = (s) =>
  stripExt(s).toLowerCase()
    .replace(/[\[【(（][^\]】)）]{0,60}[\]】)）]/g, ' ')
    .replace(/\b(2160p|1080p|720p|480p|4k|uhd|bluray|blu-ray|bdrip|webrip|web-dl|hdtv|remux|x26[45]|h\.?26[45]|hevc|aac|dts|hdr|10bit)\b/gi, ' ')
    .replace(/[._\-]+/g, ' ').replace(/\s+/g, ' ').trim();

// 支持多段字母前缀（FC2-PPV）与 7~8 位数字番号（FC2-PPV-5003320）。
export function codeOf(s) {
  const t = String(s).toUpperCase().replace(/[_\s]+/g, '-');
  const m = t.match(/(?:^|[^A-Z0-9])((?:[A-Z]{2,10}\d{0,2}-){0,2}[A-Z]{2,10}\d{0,2})-(\d{2,8})(?=$|[^A-Z0-9])/);
  return m ? `${m[1]}-${m[2]}` : '';
}

export function episodeOf(s) {
  let m = String(s).match(/\bS(\d{1,2})[ ._-]*E(\d{1,3})\b/i);
  if (m) return [Number(m[1]), Number(m[2])];
  m = String(s).match(/第\s*(\d{1,3})\s*[集话]/);
  return m ? [null, Number(m[1])] : null;
}

export function similarity(a, b) {
  const x = normalize(a), y = normalize(b);
  if (!x || !y) return 0;
  const cx = codeOf(a), cy = codeOf(b);
  if (cx && cy) {
    if (cx === cy) return 0.99;
    // 兼容同一番号的不同写法：FC2-PPV-5003320 / PPV-5003320
    const nx = cx.split('-').pop(), ny = cy.split('-').pop();
    if (nx === ny && nx.length >= 4) return 0.9;
    return 0; // 两边番号都明确且数字不同，判定为不同影片
  }
  // 只有一方能抽出番号时不再全量否决，交给下面的文本相似度判断
  const ex = episodeOf(a), ey = episodeOf(b);
  if (ex && ey && (ex[1] !== ey[1] || (ex[0] !== null && ey[0] !== null && ex[0] !== ey[0]))) return 0;
  if (x === y) return 1;
  const grams = (text) => {
    const v = text.replace(/\s/g, '');
    const out = new Set();
    for (let i = 0; i < v.length - 1; i++) out.add(v.slice(i, i + 2));
    return out;
  };
  const g1 = grams(x), g2 = grams(y);
  let common = 0;
  g1.forEach((g) => { if (g2.has(g)) common++; });
  const dice = (g1.size + g2.size) ? 2 * common / (g1.size + g2.size) : 0;
  const tx = new Set(x.split(' ')), ty = new Set(y.split(' '));
  const tokens = 2 * [...tx].filter((t) => ty.has(t)).length / (tx.size + ty.size);
  const score = Math.max(dice * 0.78 + tokens * 0.22, x.includes(y) || y.includes(x) ? 0.79 : 0)
    + (ex && ey ? 0.05 : 0);
  return Math.max(0, Math.min(1, score));
}

// 片名常带站点水印，如 4k688.com@FC2-PPV-5003320.mp4
export function cleanFileName(s) {
  return String(s || '')
    .replace(/^\s*(?:https?:\/\/)?(?:www\.)?[a-z0-9-]+(?:\.[a-z]{2,}){1,2}\s*[@＠]\s*/i, '')
    .replace(/[@＠][a-z0-9-]+(?:\.[a-z]{2,}){1,2}\s*/gi, ' ')
    .replace(/[\u00a0\u3000]+/g, ' ')
    .trim();
}

// 从片名里挑出搜索关键词：能识别番号就用番号，否则用清洗后的片名
export function keywordFor(raw) {
  const name = cleanFileName(stripExt(raw));
  if (!name) return '';
  return codeOf(name) || normalize(name);
}

export { VIDEO_EXT_RE };
