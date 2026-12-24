// 悬停预览浮层的内容 HTML（纯字符串函数，方便单测）。
// 所有来自 NFO / 文件名的文本都走 esc()；图片只接受 URL 字符串。

import { esc } from '../../core/utils/format.js';
import { fmtRuntime } from './nfo.js';
import { isBuiltinPlayable } from './resolver.js';

export const MAX_FILES_SHOWN = 10;

function infoCard(rec) {
  const d = rec.data || {};
  const title = d.title || d.num || '未命名';

  const meta = [];
  if (d.year) meta.push('<span>' + esc(String(d.year)) + '</span>');
  const rt = fmtRuntime(d.runtime);
  if (rt) meta.push('<span>' + esc(rt) + '</span>');
  if (d.rating > 0) meta.push('<span class="c2p-mip-rating">★ ' + esc(String(d.rating)) + '</span>');
  if (d.mpaa) meta.push('<span class="c2p-mip-mpaa">' + esc(d.mpaa) + '</span>');

  const tagline = d.tagline || (d.premiered ? ('发行日期 ' + d.premiered) : '');

  const chips = [];
  const inline = [];
  for (const g of (d.genres || [])) {
    if (/[:：]/.test(g)) inline.push(g); else chips.push(g);
  }

  const url = rec.poster && rec.poster.url;
  const poster = url
    ? '<img class="c2p-mip-poster" src="' + esc(url) + '" alt="" referrerpolicy="no-referrer" loading="eager" decoding="async">'
    : '';

  let html = '<div class="c2p-mip-main">' + poster +
    '<div class="c2p-mip-info">' +
      '<div class="c2p-mip-title" title="' + esc(title) + '">' + esc(title) + '</div>' +
      (meta.length ? '<div class="c2p-mip-meta">' + meta.join('') + '</div>' : '') +
      (tagline ? '<p class="c2p-mip-tagline">' + esc(tagline) + '</p>' : '') +
    '</div></div>';

  if (chips.length || inline.length) {
    html += '<div class="c2p-mip-sec">';
    if (chips.length) {
      html += '<div class="c2p-mip-chips"><span class="c2p-mip-k">类型</span>' +
        chips.map((g) => '<span class="c2p-mip-chip">' + esc(g) + '</span>').join('') + '</div>';
    }
    if (inline.length) {
      html += '<div class="c2p-mip-inline">' +
        inline.map((g) => '<span>' + esc(g) + '</span>').join('') + '</div>';
    }
    html += '</div>';
  }

  const row = (k, v) => (v
    ? '<div class="c2p-mip-row"><span class="c2p-mip-k">' + k + '</span><span class="c2p-mip-v">' + esc(v) + '</span></div>'
    : '');
  if (d.studio) html += row('制片公司', d.studio);
  if (d.country) html += row('国家', d.country);
  if (d.directors && d.directors.length) html += row('导演', d.directors.slice(0, 6).join(' / '));
  if (d.credits && d.credits.length) html += row('编剧', d.credits.slice(0, 6).join(' / '));
  if (d.actors && d.actors.length) {
    const names = d.actors.slice(0, 8).map((a) => a.name).filter(Boolean);
    if (names.length) html += row('演员', names.join(' / ') + (d.actors.length > 8 ? ' …' : ''));
  }
  if (d.plot) html += '<div class="c2p-mip-plot">' + esc(d.plot) + '</div>';
  return html;
}

function filesCard(rec) {
  const total = Number(rec.total) || (rec.files ? rec.files.length : 0);
  const names = (rec.files || []).slice(0, MAX_FILES_SHOWN);
  let html = '<div class="c2p-mip-main c2p-mip-nonfo"><div class="c2p-mip-info">' +
    '<div class="c2p-mip-title">' + esc(rec.name || '文件夹') + '</div>' +
    '<div class="c2p-mip-meta"><span>未找到 NFO 文件</span><span>共 ' + total + ' 项</span></div>' +
    '</div></div>';
  html += '<ul class="c2p-mip-files">';
  if (!names.length) html += '<li class="c2p-mip-more">（空文件夹）</li>';
  for (const n of names) {
    if (isBuiltinPlayable(n)) {
      // 内置播放器可播的视频：文件名做成链接，点了临时播放（单集，不加入列表）
      html += '<li class="c2p-mip-file-li"><button type="button" class="c2p-mip-fileplay" data-file="' +
        esc(n) + '" title="用内置播放器临时播放这个视频">▶ ' + esc(n) + '</button></li>';
    } else {
      html += '<li title="' + esc(n) + '">' + esc(n) + '</li>';
    }
  }
  const rest = total - names.length;
  if (rest > 0) html += '<li class="c2p-mip-more">… 还有 ' + rest + ' 项</li>';
  html += '</ul>';
  return html;
}

export function movieCardHtml(rec) {
  if (!rec) return '';
  if (rec.status === 'files') return filesCard(rec);
  return infoCard(rec);
}

export function movieSourceText(rec) {
  if (!rec) return '';
  if (rec.status === 'ok') return 'NFO · ' + ((rec.nfo && rec.nfo.name) || '');
  return '无 NFO · 共 ' + (Number(rec.total) || 0) + ' 项';
}
