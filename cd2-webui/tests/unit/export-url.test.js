import { describe, it, expect } from 'vitest';
import { buildExportUrl } from '../../src/core/export/url.js';

const item = {
  mount: '/115open',
  rel: '/视频/第 1 集 #01?.mp4',
  title: '第 1 集'
};

describe('buildExportUrl', () => {
  it('builds a WebDAV URL and encodes URL-breaking characters', () => {
    expect(buildExportUrl(item, 'dav', { davBase: 'http://nas:19798/dav/' })).toBe(
      'http://nas:19798/dav/115open/视频/第%201%20集%20%2301%3F.mp4'
    );
  });

  it('builds a local path by replacing the mount with the mapped root', () => {
    expect(
      buildExportUrl(item, 'local', { mountMap: { '/115open': 'D:\\Media' } })
    ).toBe('D:\\Media\\视频\\第 1 集 #01?.mp4');
  });

  it('normalizes trailing slashes in the local root', () => {
    expect(
      buildExportUrl({ mount: '/m', rel: '/a/b.mp4' }, 'local', {
        mountMap: { '/m': 'D:\\Media\\' }
      })
    ).toBe('D:\\Media\\a\\b.mp4');
  });

  it('returns empty when the mount is not mapped or the template is unknown', () => {
    expect(buildExportUrl(item, 'local', { mountMap: {} })).toBe('');
    expect(buildExportUrl(item, 'unknown', {})).toBe('');
  });
});
