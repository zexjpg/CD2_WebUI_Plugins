// 在线字幕解析：编码探测、SRT / ASS(SSA) 解析、时间轴偏移与导出（纯函数，无 DOM）。
// 逻辑移植自 115 字幕助手 2.0（JAV 播放器版），输出结构保持一致（{ start, end, text }，毫秒）。

const MAX_BYTES = 3e7;

// 字幕文件可能很大，这里只做防御性检查
export function decodeSubtitle(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.length > MAX_BYTES) throw new Error('字幕文件过大');
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { return new TextDecoder('gb18030').decode(bytes); }
}

export function parseClock(s) {
  const m = String(s).trim().match(/^(\d{1,3}):(\d\d):(\d\d)[,.](\d{1,3})$/);
  if (!m) return NaN;
  return ((Number(m[1]) * 60 + Number(m[2])) * 60 + Number(m[3])) * 1000 + Number(m[4].padEnd(3, '0'));
}

function cleanTags(text) {
  return text.replace(/<[^>]*>/g, '').replace(/\{\\[^}]*\}/g, '').replace(/\\N|\\n/g, '\n').trim();
}

export function parseSRT(text) {
  return text.replace(/^\uFEFF/, '').replace(/\r/g, '').split(/\n\s*\n/).flatMap((block) => {
    const lines = block.trim().split('\n');
    const i = lines.findIndex((line) => /-->/.test(line));
    if (i < 0) return [];
    const m = lines[i].match(/(\d{1,3}:\d\d:\d\d[,.]\d{1,3})\s*-->\s*(\d{1,3}:\d\d:\d\d[,.]\d{1,3})/);
    if (!m) return [];
    const start = parseClock(m[1]), end = parseClock(m[2]);
    if (!(end > start)) return [];
    const body = cleanTags(lines.slice(i + 1).join('\n'));
    return body ? [{ start, end, text: body }] : [];
  });
}

export function parseASS(text) {
  const lines = text.replace(/\r/g, '').split('\n');
  let inEvents = false, format = null;
  const cues = [];
  for (const line of lines) {
    if (/^\s*\[Events\]/i.test(line)) { inEvents = true; continue; }
    if (/^\s*\[.+\]/.test(line)) { inEvents = false; continue; }
    if (!inEvents) continue;
    if (/^\s*Format\s*:/i.test(line)) {
      format = line.replace(/^\s*Format\s*:/i, '').split(',').map((x) => x.trim().toLowerCase());
    }
    if (!/^\s*Dialogue\s*:/i.test(line)) continue;
    const body = line.replace(/^\s*Dialogue\s*:/i, '');
    const cols = format || ['layer', 'start', 'end', 'style', 'name', 'marginl', 'marginr', 'marginv', 'effect', 'text'];
    const parts = body.split(',');
    if (parts.length < cols.length) continue;
    const fixed = parts.slice(0, cols.length - 1).concat([parts.slice(cols.length - 1).join(',')]);
    const start = parseClock(fixed[cols.indexOf('start')]);
    const end = parseClock(fixed[cols.indexOf('end')]);
    const raw = fixed[cols.indexOf('text')];
    if (!(end > start) || !raw) continue;
    const value = cleanTags(raw);
    if (value) cues.push({ start, end, text: value });
  }
  return cues;
}

// 依据格式与内容嗅探判断 SRT / ASS；解析失败时互换再试一次
export function parseSubtitle(text, format) {
  let kind = /^ass|ssa$/i.test(format || '') || /^\s*\[Script Info\]/mi.test(text) ? 'ass' : 'srt';
  let cues = kind === 'ass' ? parseASS(text) : parseSRT(text);
  if (!cues.length) {
    kind = kind === 'ass' ? 'srt' : 'ass';
    cues = kind === 'ass' ? parseASS(text) : parseSRT(text);
  }
  return { kind, cues: cues.sort((a, b) => a.start - b.start) };
}

export function clock(ms) {
  const v = Math.max(0, Math.round(ms));
  const hours = Math.floor(v / 3600000), minutes = Math.floor(v / 60000) % 60;
  const seconds = Math.floor(v / 1000) % 60, centis = Math.floor(v % 1000 / 10);
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(centis).padStart(2, '0')}`;
}

export function srtStamp(ms) {
  const n = Math.max(0, Math.round(ms));
  const h = Math.floor(n / 3600000), m = Math.floor(n / 60000) % 60, s = Math.floor(n / 1000) % 60, milli = n % 1000;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(milli).padStart(3, '0')}`;
}

// 按偏移（秒）导出 SRT；end <= 0 的条目丢弃
export function shiftedSRT(cues, offsetSec) {
  const delta = (Number(offsetSec) || 0) * 1000;
  return cues.map((cue, i) => {
    const start = cue.start + delta;
    const end = cue.end + delta;
    if (end <= 0) return null;
    return `${i + 1}\n${srtStamp(Math.max(0, start))} --> ${srtStamp(Math.max(0, end))}\n${cue.text}`;
  }).filter(Boolean).join('\n\n') + '\n';
}

export function assStamp(ms) {
  const n = Math.max(0, Math.round(ms / 10));
  const h = Math.floor(n / 360000), m = Math.floor(n / 6000) % 60;
  const sec = Math.floor(n / 100) % 60, cs = n % 100;
  return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

// 保留 ASS/SSA 其他内容（样式/特效/注释），只更新 Events 的时间戳
export function shiftedASS(rawText, offsetSec) {
  const delta = (Number(offsetSec) || 0) * 1000;
  let inEvents = false, cols = null;
  return String(rawText || '').split(/(\r?\n)/).map((segment) => {
    if (/^\r?\n$/.test(segment)) return segment;
    if (/^\s*\[Events\]\s*$/i.test(segment)) { inEvents = true; cols = null; return segment; }
    if (/^\s*\[[^\]]+\]\s*$/i.test(segment)) { inEvents = false; return segment; }
    if (!inEvents) return segment;
    const fmt = segment.match(/^\s*Format\s*:(.*)$/i);
    if (fmt) { cols = fmt[1].split(',').map((x) => x.trim().toLowerCase()); return segment; }
    const dlg = segment.match(/^(\s*Dialogue\s*:)(.*)$/i);
    if (!dlg) return segment;
    const columns = cols || ['layer', 'start', 'end', 'style', 'name', 'marginl', 'marginr', 'marginv', 'effect', 'text'];
    const startIdx = columns.indexOf('start'), endIdx = columns.indexOf('end');
    if (startIdx < 0 || endIdx < 0) return segment;
    const parts = dlg[2].split(',');
    if (parts.length < columns.length) return segment;
    const start = parseClock(parts[startIdx]), end = parseClock(parts[endIdx]);
    if (!Number.isFinite(start) || !Number.isFinite(end)) return segment;
    parts[startIdx] = assStamp(start + delta);
    parts[endIdx] = assStamp(Math.max(0, end + delta));
    return dlg[1] + parts.join(',');
  }).join('');
}

// 双语分栏：含中文（CJK）的行归中文，其余归英文
export function formatLines(text) {
  const lines = String(text || '').split('\n').map((x) => x.trim()).filter(Boolean);
  const zh = [], en = [];
  for (const line of lines) {
    if (/[\u3400-\u9fff]/.test(line)) zh.push(line);
    else en.push(line);
  }
  return [zh.join('\n'), en.join('\n')];
}

// 当前时间命中的字幕：二分定位 + 最多返回 3 条重叠条目，防止异常字幕盖满屏幕
export function cueAt(cues, ms) {
  if (!cues || !cues.length) return '';
  let lo = 0, hi = cues.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cues[mid].start <= ms) lo = mid + 1; else hi = mid;
  }
  const hits = [];
  for (let i = lo - 1; i >= 0 && i >= lo - 16; i--) {
    if (cues[i].end >= ms) hits.unshift(cues[i].text);
    if (hits.length >= 3) break;
  }
  return hits.join('\n');
}
