import { describe, it, expect } from 'vitest';
import { buildM3U } from '../../src/core/export/m3u.js';

const cfg = { davBase: 'http://nas:19798/dav' };

function item(overrides = {}) {
  return {
    mount: '/115open',
    rel: '/a.mp4',
    title: 'A',
    checkState: 'ok',
    bookmarks: [],
    ...overrides
  };
}

describe('buildM3U', () => {
  it('writes EXTINF and URL for each valid item', () => {
    const list = { items: [item(), item({ rel: '/b.mp4', title: 'B' })] };
    expect(buildM3U(list, 'dav', cfg, false, false)).toBe(
      '#EXTM3U\n' +
        '#EXTINF:-1,A\nhttp://nas:19798/dav/115open/a.mp4\n' +
        '#EXTINF:-1,B\nhttp://nas:19798/dav/115open/b.mp4\n'
    );
  });

  it('adds sorted bookmark entries with VLC start time', () => {
    const list = {
      items: [
        item({
          bookmarks: [
            { t: 90, label: '后' },
            { t: 10, label: '前' }
          ]
        })
      ]
    };
    expect(buildM3U(list, 'dav', cfg, true, false)).toBe(
      '#EXTM3U\n' +
        '#EXTINF:-1,A\nhttp://nas:19798/dav/115open/a.mp4\n' +
        '#EXTINF:-1,A · 前\n#EXTVLCOPT:start-time=10\nhttp://nas:19798/dav/115open/a.mp4\n' +
        '#EXTINF:-1,A · 后\n#EXTVLCOPT:start-time=90\nhttp://nas:19798/dav/115open/a.mp4\n'
    );
  });

  it('filters bad items only when onlyValid is enabled', () => {
    const list = { items: [item(), item({ rel: '/bad.mp4', checkState: 'bad' })] };
    expect(buildM3U(list, 'dav', cfg, false, true)).not.toContain('bad.mp4');
    expect(buildM3U(list, 'dav', cfg, false, false)).toContain('bad.mp4');
  });

  it('skips items whose template cannot build a URL', () => {
    const list = { items: [item({ mount: '/unmapped' })] };
    expect(buildM3U(list, 'local', { mountMap: {} }, false, false)).toBe('#EXTM3U\n');
  });
});
