// 在线字幕源：迅雷字幕库 + SubtitleCat 检索与下载。
// 跨域请求走 GM_xmlhttpRequest（油猴 @grant）；没有该 API 时退回 fetch（仅测试 / 非油猴环境）。
// 接口与解析逻辑移植自 115 字幕助手 2.0（JAV 播放器版）。

const HTTPS_RE = /^https:\/\//i;

export function request(url, responseType = 'text') {
  if (!HTTPS_RE.test(url)) return Promise.reject(new Error('只允许 HTTPS 字幕地址'));
  return new Promise((resolve, reject) => {
    if (typeof GM_xmlhttpRequest === 'function') {
      GM_xmlhttpRequest({
        method: 'GET',
        url,
        responseType,
        timeout: 30000,
        onload: (r) => {
          if (r.status >= 200 && r.status < 400) resolve(r.response);
          else reject(new Error(`请求失败 HTTP ${r.status}`));
        },
        ontimeout: () => reject(new Error('请求超时')),
        onerror: () => reject(new Error('网络请求失败'))
      });
      return;
    }
    fetch(url).then(async (r) => {
      if (!r.ok) throw new Error(`请求失败 HTTP ${r.status}`);
      resolve(responseType === 'arraybuffer' ? r.arrayBuffer() : r.text());
    }).catch((e) => reject(e && e.message ? e : new Error('网络请求失败')));
  });
}

export async function thunder(keyword) {
  const json = JSON.parse(await request(`https://api-shoulei-ssl.xunlei.com/oracle/subtitle?name=${encodeURIComponent(keyword)}`));
  if (json.code !== 0 || json.result !== 'ok' || !Array.isArray(json.data)) return [];
  return json.data.filter((x) => x.url && HTTPS_RE.test(x.url)).map((x) => ({
    title: x.name || x.extra_name || '迅雷字幕',
    source: '迅雷',
    format: x.ext || '',
    score: Number(x.score) || 0,
    fetch: () => request(x.url, 'arraybuffer')
  }));
}

export async function subtitleCat(keyword) {
  const html = await request(`https://subtitlecat.com/index.php?search=${encodeURIComponent(keyword)}`);
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return [...doc.querySelectorAll('.sub-table tbody tr')].slice(0, 12).flatMap((row, index) => {
    const link = row.querySelector('td:first-child a');
    const href = link && link.getAttribute('href'), title = link && link.textContent && link.textContent.trim();
    if (!href || !title) return [];
    const detailUrl = new URL(href, 'https://subtitlecat.com/');
    if (!/^https?:$/.test(detailUrl.protocol) || !/(^|\.)subtitlecat\.com$/i.test(detailUrl.hostname)) return [];
    return [{
      title,
      source: 'SubtitleCat',
      format: 'srt',
      score: 0,
      index,
      fetch: async () => {
        const page = new DOMParser().parseFromString(await request(detailUrl.href), 'text/html');
        const links = ['#download_zh-CN', '#download_zh', '#download_zh-TW'];
        const selected = links.map((sel) => page.querySelector(sel) && page.querySelector(sel).getAttribute('href')).find(Boolean);
        if (!selected) throw new Error('SubtitleCat该条目没有可用的中文字幕下载链接');
        const download = new URL(selected, detailUrl);
        if (download.protocol !== 'https:') throw new Error('字幕下载地址不是HTTPS');
        return request(download.href, 'arraybuffer');
      }
    }];
  });
}

// 并行检索两个源；单个源失败不影响另一个
export async function searchAll(keyword) {
  const settled = await Promise.allSettled([thunder(keyword), subtitleCat(keyword)]);
  return {
    entries: settled.filter((r) => r.status === 'fulfilled').flatMap((r) => r.value),
    failed: settled.filter((r) => r.status === 'rejected').length
  };
}
