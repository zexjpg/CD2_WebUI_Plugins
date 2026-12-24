// 在线字幕面板行为测试（happy-dom）：搜索 → 候选 → 试播 → 双语浮层 → 偏移 → 下载 → 换片重置。
// 请求层用 GM_xmlhttpRequest 桩替换，不真的发网络请求。

import { describe, it, expect, beforeAll } from 'vitest';
import { Window } from 'happy-dom';

let win;
let OnlineSub;
let requests;
let saved;
let Store;
let Sub;
let host;
let video;
let BlobStub;

const flush = (ms = 0) => new Promise((r) => setTimeout(r, ms));

const SRT = '1\n00:00:00,000 --> 00:00:02,000\n你好世界\nHello World\n\n2\n00:00:03,000 --> 00:00:05,000\n第二句\nSecond line\n';
const SRT_BYTES = new TextEncoder().encode(SRT).buffer;

beforeAll(async () => {
  win = new Window({ url: 'http://localhost:19798/?page=files&path=/' });
  const expose = (name, value) => { try { globalThis[name] = value; } catch (e) { /* 只读跳过 */ } };
  expose('window', win);
  expose('document', win.document);
  expose('location', win.location);
  expose('localStorage', win.localStorage);
  expose('DOMParser', win.DOMParser);
  expose('HTMLElement', win.HTMLElement);
  expose('Node', win.Node);
  expose('Event', win.Event);
  expose('PointerEvent', win.PointerEvent);
  expose('innerWidth', 1280);
  expose('innerHeight', 800);
  expose('requestAnimationFrame', (cb) => setTimeout(() => cb(Date.now()), 0));
  expose('cancelAnimationFrame', (id) => clearTimeout(id));
  expose('getComputedStyle', win.getComputedStyle.bind(win));

  requests = [];
  globalThis.GM_xmlhttpRequest = ({ url, responseType, onload }) => {
    requests.push(url);
    setTimeout(() => {
      if (url.includes('api-shoulei-ssl.xunlei.com/oracle/subtitle')) {
        onload({
          status: 200,
          response: JSON.stringify({
            code: 0,
            result: 'ok',
            data: [
              { name: 'ABP-123 中文字幕', url: 'https://cdn.example/abp123.srt', ext: 'srt', score: 10 },
              { name: '完全无关的片子', url: 'https://cdn.example/other.srt', ext: 'srt', score: 9 }
            ]
          })
        });
      } else if (url.includes('subtitlecat.com/index.php')) {
        onload({
          status: 200,
          response: '<table class="sub-table"><tbody><tr><td><a href="/subs/abp-123/zh.srt">ABP-123 字幕</a></td></tr></tbody></table>'
        });
      } else if (url === 'https://cdn.example/abp123.srt') {
        onload({ status: 200, response: responseType === 'arraybuffer' ? SRT_BYTES : SRT });
      } else {
        onload({ status: 404, response: '' });
      }
    }, 0);
  };

  // download 工具用到 URL.createObjectURL / Blob
  BlobStub = globalThis.Blob;
  globalThis.URL.createObjectURL = () => 'blob:mock';
  globalThis.URL.revokeObjectURL = () => {};

  const { createOnlineSubtitles } = await import('../../src/features/online-subtitles/controller.js');
  host = document.createElement('div');
  host.className = 'c2p-pv';
  document.body.appendChild(host);
  video = document.createElement('video');
  host.appendChild(video);
  Object.defineProperty(video, 'currentTime', { value: 0, writable: true, configurable: true });
  video.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 450, right: 800, bottom: 450 });
  host.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 450, right: 800, bottom: 450 });

  saved = 0;
  Store = { settings: { onlineSub: {} }, saveSettings: () => { saved++; } };
  Sub = { cleared: 0, clear() { this.cleared++; } };

  OnlineSub = createOnlineSubtitles({
    Store, Toast: { show() {} }, Sub,
    getVideo: () => video,
    getHost: () => host
  });
});

const panel = () => host.querySelector('.c2p-os-panel');
const overlay = () => host.querySelector('.c2p-os-ov');

describe('在线字幕面板', () => {
  it('换片自动按番号填关键词', () => {
    OnlineSub.onItemChange({ id: 'i1', rel: '/dir/4k688.com@ABP-123.mp4', title: 'ABP-123', alias: '' });
    OnlineSub.openPanel();
    expect(panel()).toBeTruthy();
    expect(panel().hidden).toBe(false);
    expect(panel().querySelector('.c2p-os-keyword').value).toBe('ABP-123');
  });

  it('搜索两个源、按相似度过滤排序并去重', async () => {
    panel().querySelector('.c2p-os-search').click();
    await flush(30);
    const rows = [...panel().querySelectorAll('.c2p-os-result')];
    expect(rows.length).toBe(2);
    expect(requests.some((u) => u.includes('xunlei'))).toBe(true);
    expect(requests.some((u) => u.includes('subtitlecat'))).toBe(true);
    expect(rows[0].textContent).toContain('ABP-123 中文字幕');
    expect(rows[0].textContent).toContain('迅雷');
    expect(panel().querySelector('.c2p-os-status').textContent).toContain('找到 2 条候选字幕');
  });

  it('试播：解析字幕后显示双语浮层并清掉本地 <track>', async () => {
    panel().querySelector('.c2p-os-try').click();
    await flush(30);
    expect(Sub.cleared).toBeGreaterThan(0);
    expect(OnlineSub.isShowing()).toBe(true);
    const ov = overlay();
    expect(ov.classList.contains('on')).toBe(true);
    expect(ov.querySelector('.c2p-os-zh').textContent).toBe('你好世界');
    expect(ov.querySelector('.c2p-os-en').textContent).toBe('Hello World');
    expect(panel().querySelector('.c2p-os-status').textContent).toContain('试播中：2 条字幕');
  });

  it('时间推进换字幕，时间偏移改变命中', async () => {
    video.currentTime = 3.5;
    await flush(30);
    expect(overlay().querySelector('.c2p-os-zh').textContent).toBe('第二句');

    const offsetEl = panel().querySelector('.c2p-os-offset');
    offsetEl.value = '-2.5';
    offsetEl.dispatchEvent(new win.Event('input'));
    await flush(30);
    // 3.5 - (-2.5) = 6s → 没有字幕
    expect(overlay().querySelector('.c2p-os-zh').textContent).toBe('');

    panel().querySelector('.c2p-os-earlier').click();
    expect(offsetEl.value).toBe('-3.0');
    panel().querySelector('.c2p-os-later').click();
    panel().querySelector('.c2p-os-later').click();
    expect(offsetEl.value).toBe('-2.0');

    offsetEl.value = '2';
    offsetEl.dispatchEvent(new win.Event('input'));
    await flush(30);
    // 3.5 - 2 = 1.5s → 命中第一条
    expect(overlay().querySelector('.c2p-os-zh').textContent).toBe('你好世界');
  });

  it('关闭显示 / 互斥：off() 隐藏浮层并可再打开', async () => {
    OnlineSub.off();
    expect(OnlineSub.isShowing()).toBe(false);
    expect(overlay().classList.contains('on')).toBe(false);

    const cb = panel().querySelector('.c2p-os-enabled');
    expect(cb.checked).toBe(false);
    cb.checked = true;
    cb.dispatchEvent(new win.Event('change'));
    await flush(30);
    expect(OnlineSub.isShowing()).toBe(true);
    expect(overlay().classList.contains('on')).toBe(true);
  });

  it('下载：普通与校时版本都会触发下载并更新状态', () => {
    panel().querySelector('.c2p-os-dl').click();
    expect(panel().querySelector('.c2p-os-status').textContent).toContain('已发起下载');

    const adjusted = panel().querySelector('.c2p-os-adjusted');
    adjusted.checked = true;
    panel().querySelector('.c2p-os-dl').click();
    expect(panel().querySelector('.c2p-os-status').textContent).toContain('.adjusted.srt');
  });

  it('换片：清除上一部字幕并更换自动关键词（即使之前手动改过搜索词）', () => {
    panel().querySelector('.c2p-os-keyword').value = '手动改过的旧关键词';
    OnlineSub.onItemChange({ id: 'i2', rel: '/dir/XYZ-999.mp4', title: 'XYZ-999', alias: '' });
    expect(OnlineSub.isShowing()).toBe(false);
    expect(panel().querySelector('.c2p-os-keyword').value).toBe('XYZ-999');
    expect(panel().querySelector('.c2p-os-status').textContent).toContain('检测到视频变化');
    expect(panel().querySelectorAll('.c2p-os-result').length).toBe(0);
  });

  it('关闭播放器收起面板', () => {
    OnlineSub.openPanel();
    expect(panel().hidden).toBe(false);
    OnlineSub.onClose();
    expect(panel().hidden).toBe(true);
  });
});
