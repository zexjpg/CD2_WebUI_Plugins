import { describe, it, expect, vi } from 'vitest';
import {
  createMovieResolver, pickNfo, pickPoster, pickVideo, posterUrlOf, isBuiltinPlayable,
  RECORD_VERSION, MAX_FILES_STORED
} from '../../src/features/movie-preview/resolver.js';

const NFO_TEXT = `<?xml version="1.0" encoding="UTF-8"?>
<movie>
  <title>FC2-3069915</title>
  <year>2022</year>
  <runtime>25</runtime>
  <genre>业余</genre>
  <genre>片商: FC2</genre>
  <actor><name>未知演员</name></actor>
</movie>`;

function fakeCache() {
  const map = new Map();
  return {
    map,
    peek: (p) => map.get(p) || null,
    get: async (p) => map.get(p) || null,
    put: vi.fn(async (rec) => { map.set(rec.path, rec); }),
    del: vi.fn(async (p) => { map.delete(p); }),
    clear: vi.fn(async () => { map.clear(); }),
    stats: async () => ({ count: map.size, bytes: 0 }),
    trim: vi.fn(async () => {})
  };
}

const DIR = '/115open/JAV/FC2_CN/FC2-3069915-C';
const FILES = [
  { name: 'FC2-3069915-C-fanart.jpg', path: DIR + '/FC2-3069915-C-fanart.jpg', size: 1, thumb: 't-fanart', thumbBig: 'tb-fanart' },
  { name: 'FC2-3069915-C-poster.[MARK].jpg', path: DIR + '/FC2-3069915-C-poster.[MARK].jpg', size: 2, thumb: 't-mark', thumbBig: 'tb-mark' },
  { name: 'FC2-3069915-C-poster.jpg', path: DIR + '/FC2-3069915-C-poster.jpg', size: 3, thumb: 't-poster', thumbBig: 'tb-poster' },
  { name: 'FC2-3069915-C-thumb.jpg', path: DIR + '/FC2-3069915-C-thumb.jpg', size: 4, thumb: 't-thumb', thumbBig: 'tb-thumb' },
  { name: 'FC2-3069915-C.mp4', path: DIR + '/FC2-3069915-C.mp4', size: 5 },
  { name: 'FC2-3069915-C.nfo', path: DIR + '/FC2-3069915-C.nfo', size: 1048 }
];

describe('pickNfo / pickPoster', () => {
  it('优先与视频同名的 nfo', () => {
    const files = [
      { name: 'other.nfo', path: '/d/other.nfo' },
      { name: 'movie.mkv', path: '/d/movie.mkv' },
      { name: 'movie.nfo', path: '/d/movie.nfo' }
    ];
    expect(pickNfo(files).name).toBe('movie.nfo');
    expect(pickNfo([{ name: 'a.nfo' }]).name).toBe('a.nfo');
    expect(pickNfo([{ name: 'a.mp4' }])).toBeNull();
  });

  it('海报优先 -poster.jpg，排除 [MARK]/thumb/fanart', () => {
    const p = pickPoster(FILES);
    expect(p.name).toBe('FC2-3069915-C-poster.jpg');
    expect(posterUrlOf(p)).toBe('tb-poster');
  });

  it('没有 poster 时按 folder/cover → fanart → thumb → 其他 退', () => {
    expect(pickPoster([{ name: 'x-thumb.jpg', thumb: 't' }, { name: 'x-fanart.jpg', thumb: 'f' }]).name).toBe('x-fanart.jpg');
    expect(pickPoster([{ name: 'x-thumb.jpg' }, { name: 'folder.jpg' }]).name).toBe('folder.jpg');
    expect(pickPoster([{ name: 'x-thumb.jpg' }, { name: 'pic.png' }]).name).toBe('x-thumb.jpg');
    expect(pickPoster([{ name: 'a.mp4' }, { name: 'b.nfo' }])).toBeNull();
  });

  it('只有 [MARK] 变体时仍会选一张图（降级分 100）', () => {
    expect(pickPoster([{ name: 'x-poster.[MARK].jpg' }]).name).toBe('x-poster.[MARK].jpg');
  });
});

describe('isBuiltinPlayable / pickVideo', () => {
  it('内置播放器可播类型：mp4/m4v/webm/mkv/mov；wmv/avi/ts 等不可', () => {
    for (const n of ['a.mp4', 'B.M4V', 'c.webm', 'd.mkv', 'e.mov']) expect(isBuiltinPlayable(n), n).toBe(true);
    for (const n of ['a.wmv', 'b.avi', 'c.ts', 'd.flv', 'e.nfo', 'f.jpg', 'g.mp3', 'h']) expect(isBuiltinPlayable(n), n).toBe(false);
  });

  it('优先与 NFO 同名的可播视频，其次目录里第一个可播视频', () => {
    const files = [
      { name: 'a.wmv', path: '/d/a.wmv' },
      { name: 'other.mp4', path: '/d/other.mp4' },
      { name: 'movie.nfo', path: '/d/movie.nfo' },
      { name: 'movie.mkv', path: '/d/movie.mkv' }
    ];
    expect(pickVideo(files, 'movie.nfo').name).toBe('movie.mkv');
    expect(pickVideo(files, 'none.nfo').name).toBe('other.mp4');
    expect(pickVideo([{ name: 'a.wmv' }, { name: 'b.nfo' }], 'b.nfo')).toBeNull();
    expect(pickVideo([], 'x.nfo')).toBeNull();
  });
});

describe('createMovieResolver', () => {
  it('有 nfo：读文本、解析字段、选海报并写缓存', async () => {
    const grpc = {
      getSubFiles: vi.fn(async () => FILES),
      readBytes: vi.fn(async () => new TextEncoder().encode(NFO_TEXT))
    };
    const cache = fakeCache();
    const rv = createMovieResolver({ grpc, cache, now: () => 1000 });
    const rec = await rv.resolve(DIR, { maxEntries: 999 });

    expect(grpc.readBytes).toHaveBeenCalledWith(DIR + '/FC2-3069915-C.nfo', { maxBytes: 262144 });
    expect(rec).toMatchObject({
      path: DIR,
      name: 'FC2-3069915-C',
      status: 'ok',
      ts: 1000,
      nfo: { name: 'FC2-3069915-C.nfo', size: 1048 }
    });
    expect(rec.data.title).toBe('FC2-3069915');
    expect(rec.data.genres).toEqual(['业余', '片商: FC2']);
    expect(rec.poster).toEqual({ file: DIR + '/FC2-3069915-C-poster.jpg', url: 'tb-poster' });
    expect(rec.v).toBe(RECORD_VERSION);
    expect(rec.video).toEqual({ name: 'FC2-3069915-C.mp4', path: DIR + '/FC2-3069915-C.mp4', size: 5 });
    expect(cache.put).toHaveBeenCalledTimes(1);
    expect(cache.map.get(DIR).status).toBe('ok');
  });

  it('没有 nfo：返回文件清单（缓存上限 MAX_FILES_STORED 条，total 是总数）', async () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ name: 'f' + i + '.txt', path: DIR + '/f' + i + '.txt' }));
    const grpc = { getSubFiles: vi.fn(async () => many), readBytes: vi.fn() };
    const cache = fakeCache();
    const rv = createMovieResolver({ grpc, cache, now: () => 2000 });
    const rec = await rv.resolve(DIR);
    expect(rec.status).toBe('files');
    expect(rec.total).toBe(30);
    expect(rec.files.length).toBe(MAX_FILES_STORED);
    expect(rec.files[0]).toBe('f0.txt');
    expect(rec.poster).toBeNull();
    expect(rec.video).toBeNull();
    expect(rec.v).toBe(RECORD_VERSION);
    expect(grpc.readBytes).not.toHaveBeenCalled();
  });

  it('nfo 解析不出内容时抛错（不写缓存）', async () => {
    const grpc = {
      getSubFiles: vi.fn(async () => FILES),
      readBytes: vi.fn(async () => new TextEncoder().encode('<movie></movie>'))
    };
    const cache = fakeCache();
    const rv = createMovieResolver({ grpc, cache });
    await expect(rv.resolve(DIR)).rejects.toThrow('NFO');
    expect(cache.put).not.toHaveBeenCalled();
  });

  it('同一目录并发调用复用同一个 Promise；force 重新读取', async () => {
    const grpc = {
      getSubFiles: vi.fn(async () => FILES),
      readBytes: vi.fn(async () => new TextEncoder().encode(NFO_TEXT))
    };
    const cache = fakeCache();
    const rv = createMovieResolver({ grpc, cache });
    const [a, b] = await Promise.all([rv.resolve(DIR), rv.resolve(DIR)]);
    expect(a).toBe(b);
    expect(grpc.getSubFiles).toHaveBeenCalledTimes(1);
    await rv.resolve(DIR, { force: true });
    expect(grpc.getSubFiles).toHaveBeenCalledTimes(2);
  });
});
