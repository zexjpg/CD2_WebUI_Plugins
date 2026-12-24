import { describe, it, expect, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import { createMovieCache } from '../../src/features/movie-preview/cache.js';

let seq = 0;
const freshDb = () => 'cd2pl_mip_test_' + (++seq) + '_' + Math.random().toString(36).slice(2, 6);

const rec = (path, ts) => ({ path, name: path.split('/').pop(), ts, status: 'files', total: 0, files: [] });

describe('createMovieCache', () => {
  it('put → peek（内存）/ get（IndexedDB 持久化）', async () => {
    const dbName = freshDb();
    const c1 = createMovieCache({ dbName, now: () => 1000 });
    await c1.put(rec('/d/a', 1000));
    expect(c1.peek('/d/a', 7)).toMatchObject({ path: '/d/a', status: 'files' });
    expect(await c1.get('/d/a', 7)).toMatchObject({ path: '/d/a' });

    // 新实例（模拟刷新页面）：内存空，从 IndexedDB 读
    const c2 = createMovieCache({ dbName, now: () => 1000 });
    expect(c2.peek('/d/a', 7)).toBeNull();
    expect(await c2.get('/d/a', 7)).toMatchObject({ path: '/d/a' });
  });

  it('超过有效期视为无缓存（peek/get 都返回 null）', async () => {
    const dbName = freshDb();
    let now = 1000;
    const c = createMovieCache({ dbName, now: () => now });
    await c.put(rec('/d/a', 1000));
    const week = 7 * 24 * 3600 * 1000;
    now = 1000 + week; // 刚好 7 天：仍有效
    expect(c.peek('/d/a', 7)).toBeTruthy();
    now = 1000 + week + 1; // 超 1ms：过期
    expect(c.peek('/d/a', 7)).toBeNull();
    expect(await c.get('/d/a', 7)).toBeNull();
  });

  it('超出上限时按 ts 淘汰最旧的', async () => {
    const dbName = freshDb();
    const c = createMovieCache({ dbName, now: () => 9999 });
    for (let i = 1; i <= 5; i++) await c.put(rec('/d/' + i, i), { maxEntries: 3 });
    const s = await c.stats();
    expect(s.count).toBe(3);
    expect(s.bytes).toBeGreaterThan(0);
    // 1、2 被淘汰，3/4/5 还在
    for (const k of ['/d/1', '/d/2']) expect(await c.get(k, 7)).toBeNull();
    for (const k of ['/d/3', '/d/4', '/d/5']) expect(await c.get(k, 7)).toBeTruthy();
  });

  it('del / clear / trim', async () => {
    const dbName = freshDb();
    const c = createMovieCache({ dbName, now: () => 9999 });
    await c.put(rec('/d/a', 1));
    await c.put(rec('/d/b', 2));
    await c.del('/d/a');
    expect(c.peek('/d/a', 7)).toBeNull();
    expect(await c.get('/d/a', 7)).toBeNull();
    expect(await c.get('/d/b', 7)).toBeTruthy();

    await c.trim(1);
    expect((await c.stats()).count).toBe(1);

    await c.clear();
    expect((await c.stats()).count).toBe(0);
    expect(c.peek('/d/b', 7)).toBeNull();
    expect(await c.get('/d/b', 7)).toBeNull();
  });
});
