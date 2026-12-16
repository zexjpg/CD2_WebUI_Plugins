import { buildExportUrl } from './url.js';

// 生成 m3u 播放列表；withMarks=true 时每个书签追加一条带 start-time 的记录。
export function buildM3U(list, tpl, cfg, withMarks, onlyValid) {
  const lines = ['#EXTM3U'];
  const items = onlyValid
    ? list.items.filter((it) => it.checkState !== 'bad')
    : list.items;

  items.forEach((it) => {
    const u = buildExportUrl(it, tpl, cfg);
    if (!u) return;
    lines.push('#EXTINF:-1,' + (it.title || it.rel));
    lines.push(u);

    if (withMarks && it.bookmarks && it.bookmarks.length) {
      [...it.bookmarks].sort((a, b) => a.t - b.t).forEach((b) => {
        lines.push('#EXTINF:-1,' + ((it.title || '') + ' · ' + b.label).replace(/^ · /, ''));
        lines.push('#EXTVLCOPT:start-time=' + b.t);
        lines.push(u);
      });
    }
  });
  return lines.join('\n') + '\n';
}
