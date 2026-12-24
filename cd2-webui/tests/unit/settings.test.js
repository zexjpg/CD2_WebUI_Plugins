import { describe, it, expect } from 'vitest';
import { createDefaultSettings } from '../../src/core/settings.js';

const EXPECTED_KEYS = [
  'activeListId',
  'apiToken',
  'barOffset',
  'cd2WinMode',
  'cd2WinRect',
  'davBase',
  'drawerOpen',
  'drawerRect',
  'fabPos',
  'loopMode',
  'm3uWithBookmarks',
  'mountMap',
  'moviePreview',
  'moviePreviewCacheDays',
  'moviePreviewCacheMax',
  'moviePreviewDelay',
  'moviePreviewHideDelay',
  'onlineSub',
  'openBm',
  'pinned',
  'playbackRate',
  'pvMode',
  'pvOpacity',
  'pvRect',
  'scrollTop',
  'tab',
  'tokenRoot',
  'uiOpacity',
  'uiTheme',
  'useBuiltinPlayer',
  'volume'
].sort();

describe('createDefaultSettings', () => {
  it('builds the WebDAV base from the supplied origin', () => {
    expect(createDefaultSettings('http://localhost:19798').davBase).toBe(
      'http://localhost:19798/dav'
    );
    expect(createDefaultSettings('https://nas:29799').davBase).toBe(
      'https://nas:29799/dav'
    );
  });

  it('keeps the persisted settings schema stable', () => {
    expect(Object.keys(createDefaultSettings('http://x')).sort()).toEqual(EXPECTED_KEYS);
  });

  it('returns independent mutable values on each call', () => {
    const a = createDefaultSettings('http://x');
    const b = createDefaultSettings('http://x');

    expect(a.mountMap).not.toBe(b.mountMap);
    expect(a.openBm).not.toBe(b.openBm);

    a.mountMap['/115open'] = 'D:\\Media';
    a.openBm.push('item-1');

    expect(b.mountMap).toEqual({});
    expect(b.openBm).toEqual([]);
  });
});
