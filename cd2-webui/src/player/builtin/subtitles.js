// 字幕：srt / vtt 的解析、编码探测与 <track> 挂载（原脚本 Sub 对象）。
// 状态（track / url / name）挂在实例上，由自建播放器持有，不做全局单例。


import { joinMount } from '../../core/utils/path.js';

export function createSubtitles({ GRPC }) {
  return {
    track: null,
    url: null,
    name: '',

    clear() {
      if (this.track) { this.track.remove(); this.track = null; }
      if (this.url) { URL.revokeObjectURL(this.url); this.url = null; }
      this.name = '';
    },

    // SRT → WebVTT：去序号、时间码逗号换点、补头部
    toVtt(text) {
      const t = text.replace(/\r+/g, '').replace(/^\uFEFF/, '');
      if (/^\s*WEBVTT/.test(t)) return t;

      const body = t.split(/\n{2,}/).map((blk) => {
        const lines = blk.split('\n').filter((l) => l.trim() !== '');
        if (!lines.length) return '';
        if (/^\d+$/.test(lines[0].trim())) lines.shift();
        if (!lines.length) return '';
        lines[0] = lines[0].replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
        // 整体上移一点，别贴着进度条
        if (!/line:/.test(lines[0])) lines[0] += ' line:86%';
        return lines.join('\n');
      }).filter(Boolean).join('\n\n');

      return 'WEBVTT\n\n' + body;
    },

    // 中文 srt 多半是 GBK：先按 UTF-8 读，出现替换字符再退回 GB18030
    decode(buf) {
      let t = new TextDecoder('utf-8').decode(buf);
      if (t.indexOf('\uFFFD') >= 0) {
        try { t = new TextDecoder('gb18030').decode(buf); } catch (e) { /* 保持原样 */ }
      }
      return t;
    },

    attach(video, vtt, label) {
      this.clear();
      const url = URL.createObjectURL(new Blob([vtt], { type: 'text/vtt' }));
      const tr = document.createElement('track');
      tr.kind = 'subtitles';
      tr.label = label || '字幕';
      tr.srclang = 'zh';
      tr.src = url;
      video.appendChild(tr);
      // 必须手动设 showing，否则新加的轨道默认是 disabled
      requestAnimationFrame(() => {
        if (tr.track) tr.track.mode = 'showing';
      });
      this.track = tr;
      this.url = url;
      this.name = label || '';
    },

    // 列出同目录下与视频同名的字幕文件
    async findFor(item) {
      const full = joinMount(item.mount, item.rel);
      const idx = full.lastIndexOf('/');
      const dir = idx > 0 ? full.slice(0, idx) : '/';
      const base = (item.rel || '').split('/').pop().replace(/\.[a-z0-9]{2,5}$/i, '').toLowerCase();

      // GetSubFiles 要的是带挂载点的完整路径；手动令牌的基准是令牌根，用 abs() 换算
      let list = [];
      try {
        list = await GRPC.getSubFiles(dir);
      } catch (e) {
        list = [];
      }
      if (!list.length) {
        try {
          list = await GRPC.getSubFiles(GRPC.abs(dir));
        } catch (e) {
          list = [];
        }
      }

      return list
        .filter((f) => /\.(srt|vtt)$/i.test(f.name))
        .filter((f) => f.name.toLowerCase().indexOf(base) === 0)
        .map((f) => ({ name: f.name, mount: item.mount, rel: dir + '/' + f.name }))
        .sort((a, b) => {
          const an = a.name.toLowerCase();
          const bn = b.name.toLowerCase();
          // 和视频完全同名的排最前
          const aExact = (an === base + '.srt' || an === base + '.vtt') ? 0 : 1;
          const bExact = (bn === base + '.srt' || bn === base + '.vtt') ? 0 : 1;
          if (aExact !== bExact) return aExact - bExact;
          // 中文优先
          const aZh = /\.(zh|chs|cht|sc|tc|cn)\b/.test(an) ? 0 : 1;
          const bZh = /\.(zh|chs|cht|sc|tc|cn)\b/.test(bn) ? 0 : 1;
          if (aZh !== bZh) return aZh - bZh;
          // 名字越短越接近
          return an.length - bn.length;
        });
    },

    // 目录里所有字幕（不过滤名字），供手动挑选
    async listAll(item) {
      const full = joinMount(item.mount, item.rel);
      const idx = full.lastIndexOf('/');
      const dir = idx > 0 ? full.slice(0, idx) : '/';

      let list = [];
      try {
        list = await GRPC.getSubFiles(dir);
      } catch (e) {
        list = [];
      }
      if (!list.length) {
        try {
          list = await GRPC.getSubFiles(GRPC.abs(dir));
        } catch (e) {
          list = [];
        }
      }

      return list
        .filter((f) => /\.(srt|vtt)$/i.test(f.name))
        .map((f) => ({ name: f.name, mount: item.mount, rel: dir + '/' + f.name }));
    },

    async load(item, sub) {
      const url = await GRPC.directUrl(sub);
      const res = await fetch(url);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const buf = await res.arrayBuffer();
      return this.decode(buf);
    }
  };
}
