import { describe, it, expect, vi, afterEach } from 'vitest';
import { packLists, parseImport, sanitizeSettings } from '../../src/core/export/json.js';

afterEach(() => {
  vi.useRealTimers();
});

const settings = {
  davBase: 'http://nas/dav',
  apiToken: 'secret',
  tokenRoot: '/secret-root',
  activeListId: 'l1',
  mountMap: { '/m': 'D:\\Media' }
};

const list = {
  name: '列表 A',
  items: [
    {
      id: 'i1',
      mount: '/m',
      rel: '/a.mp4',
      title: 'A',
      duration: 61.6,
      progress: 30,
      size: 123,
      bookmarks: [{ id: 'b1', t: 12.5, label: '点', note: 'n', color: '#f00' }]
    }
  ]
};

describe('packLists', () => {
  it('packs a single list without progress or item ids', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-14T08:00:00.000Z'));

    const out = JSON.parse(
      packLists([list], false, { settings, app: 'cd2pl', version: '2.5.0' })
    );

    expect(out.app).toBe('cd2pl');
    expect(out.kind).toBe('list');
    expect(out.version).toBe('2.5.0');
    expect(out.exportedAt).toBe('2026-12-14T08:00:00.000Z');
    expect(out.lists).toEqual([
      {
        name: '列表 A',
        items: [
          {
            mount: '/m',
            rel: '/a.mp4',
            title: 'A',
            duration: 62,
            bookmarks: [{ t: 12.5, label: '点', note: 'n', color: '#f00' }]
          }
        ]
      }
    ]);
    expect(out.settings).toBeUndefined();
    expect(JSON.stringify(out)).not.toContain('progress');
    expect(JSON.stringify(out)).not.toContain('i1');
  });

  it('marks multiple lists as full and strips secrets from settings', () => {
    const out = JSON.parse(
      packLists([list, { name: 'B', items: [] }], true, {
        settings,
        app: 'cd2pl',
        version: '2.5.0'
      })
    );

    expect(out.kind).toBe('full');
    expect(out.settings.davBase).toBe('http://nas/dav');
    expect(out.settings.mountMap).toEqual({ '/m': 'D:\\Media' });
    expect(out.settings.apiToken).toBeUndefined();
    expect(out.settings.tokenRoot).toBeUndefined();
    expect(out.settings.activeListId).toBeUndefined();
  });

  it('fills missing optional item/bookmark fields with defaults', () => {
    const out = JSON.parse(
      packLists(
        [{ name: 'x', items: [{ bookmarks: [{}] }] }],
        false,
        { app: 'cd2pl', version: '2.5.0' }
      )
    );

    expect(out.lists[0].items[0]).toEqual({
      mount: '',
      rel: '',
      title: '',
      duration: 0,
      bookmarks: [{ t: undefined, label: '', note: '', color: '' }]
    });
  });
});

describe('parseImport', () => {
  it('parses the full package format', () => {
    const res = parseImport(
      JSON.stringify({ lists: [{ name: 'A', items: [] }], settings: { uiTheme: 'dark' } })
    );
    expect(res.lists).toHaveLength(1);
    expect(res.settings).toEqual({ uiTheme: 'dark' });
  });

  it('parses a single-list package', () => {
    expect(parseImport(JSON.stringify({ list: { name: 'A', items: [] } })).lists).toEqual([
      { name: 'A', items: [] }
    ]);
  });

  it('parses the old bare items format', () => {
    expect(parseImport(JSON.stringify({ items: [{ id: '1' }] })).lists).toEqual([
      { name: '导入的列表', items: [{ id: '1' }] }
    ]);
  });

  it('drops invalid lists and throws when none remain', () => {
    expect(() => parseImport(JSON.stringify({ lists: [{ name: 'bad' }] }))).toThrow(
      '文件里没有可导入的列表'
    );
  });

  it('reports unreadable JSON with a readable message', () => {
    expect(() => parseImport('{not json')).toThrow('文件不是有效的 JSON');
  });

  it('rejects non-object payloads', () => {
    expect(() => parseImport('null')).toThrow('文件内容不是列表数据');
    expect(() => parseImport('[]')).toThrow('文件内容不是列表数据');
    expect(() => parseImport('123')).toThrow('文件内容不是列表数据');
    expect(() => parseImport('"x"')).toThrow('文件内容不是列表数据');
  });

  it('ignores non-object settings', () => {
    const res = parseImport(JSON.stringify({ lists: [{ name: 'A', items: [] }], settings: 'oops' }));
    expect(res.settings).toBeNull();
  });
});

describe('sanitizeSettings（导入设置白名单）', () => {
  const base = {
    davBase: 'http://localhost:19798/dav',
    mountMap: {},
    volume: 1,
    useBuiltinPlayer: true,
    pvRect: null,
    openBm: [],
    apiToken: '',
    tokenRoot: '',
    activeListId: ''
  };

  it('keeps known keys whose type matches the current value', () => {
    const out = sanitizeSettings(
      { davBase: 'http://nas/dav', volume: 0.5, useBuiltinPlayer: false, openBm: ['i1', 'i2'] },
      base
    );
    expect(out).toEqual({
      davBase: 'http://nas/dav',
      volume: 0.5,
      useBuiltinPlayer: false,
      openBm: ['i1', 'i2']
    });
  });

  it('drops unknown keys, tokens and active list', () => {
    const out = sanitizeSettings(
      { unknownKey: 1, apiToken: 'evil', tokenRoot: '/', activeListId: 'x', davBase: 'ok' },
      base
    );
    expect(out).toEqual({ davBase: 'ok' });
  });

  it('does not pollute prototypes via __proto__', () => {
    const incoming = JSON.parse('{"__proto__":{"polluted":1},"constructor":{"x":1},"davBase":"ok"}');
    const out = sanitizeSettings(incoming, base);
    expect(out).toEqual({ davBase: 'ok' });
    expect(({}).polluted).toBeUndefined();
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
  });

  it('drops values of the wrong type or non-finite numbers', () => {
    const out = sanitizeSettings(
      { davBase: { evil: true }, volume: 'loud', useBuiltinPlayer: 'yes', pvRect: 'not-a-rect' },
      base
    );
    expect(out).toEqual({});
    expect(sanitizeSettings({ volume: Infinity }, base)).toEqual({});
    expect(sanitizeSettings({ davBase: 'x'.repeat(3000) }, base)).toEqual({});
  });

  it('accepts null or object for nullable settings', () => {
    expect(sanitizeSettings({ pvRect: { x: 1, y: 2, w: 100, h: 80 } }, base)).toEqual({
      pvRect: { x: 1, y: 2, w: 100, h: 80 }
    });
    expect(sanitizeSettings({ pvRect: null }, base)).toEqual({ pvRect: null });
    expect(sanitizeSettings({ pvRect: [1, 2] }, base)).toEqual({});
  });

  it('cleans mountMap to string-to-string and openBm to strings', () => {
    expect(
      sanitizeSettings({ mountMap: { '/m': 'D:\\Media', '/bad': 123 }, openBm: ['a', 1, null] }, base)
    ).toEqual({ mountMap: { '/m': 'D:\\Media' }, openBm: ['a'] });
  });
});
