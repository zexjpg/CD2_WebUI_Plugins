import { describe, it, expect, beforeEach, afterEach, vi as vimock } from 'vitest';
import { createGrpcClient } from '../../src/core/grpc/client.js';
import { str, frame } from '../../src/core/grpc/codec.js';

function fakeStorage(entries) {
  const map = new Map(Object.entries(entries));
  return {
    get length() { return map.size; },
    key: (i) => Array.from(map.keys())[i] ?? null,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v))
  };
}

const LOC = { origin: 'http://localhost:19798', protocol: 'http:', host: 'localhost:19798' };

// 让 gRPC call 返回一条“模板字符串”响应（field 1 = string）
function mockTemplate(tpl, status = '0') {
  global.fetch = vimock.fn(async () => ({
    headers: { get: (h) => (h === 'grpc-status' ? status : null) },
    arrayBuffer: async () => frame(str(1, tpl)).buffer
  }));
}

const TOKEN = 'a'.repeat(32);

describe('grpc client: 令牌探测', () => {
  it('没有令牌时 has() 为 false', () => {
    const g = createGrpcClient({ store: { settings: {} }, loc: LOC, ls: fakeStorage({}) });
    expect(g.has()).toBe(false);
  });

  it('优先用 cd_token:<origin>', () => {
    const ls = fakeStorage({ 'cd_token:http://localhost:19798': TOKEN, cd_token: 'short' });
    const g = createGrpcClient({ store: { settings: {} }, loc: LOC, ls });
    expect(g.token()).toBe(TOKEN);
  });

  it('退回裸 cd_token', () => {
    const g = createGrpcClient({ store: { settings: {} }, loc: LOC, ls: fakeStorage({ cd_token: TOKEN }) });
    expect(g.token()).toBe(TOKEN);
  });

  it('前缀扫描只认长度 >= 16 的值', () => {
    const ls = fakeStorage({ cd_token_old: 'short', cd_token_backup: TOKEN });
    const g = createGrpcClient({ store: { settings: {} }, loc: LOC, ls });
    expect(g.token()).toBe(TOKEN);
  });

  it('localStorage 抛错时不崩', () => {
    const ls = { get length() { throw new Error('denied'); }, key: () => null, getItem: () => null };
    const g = createGrpcClient({ store: { settings: {} }, loc: LOC, ls });
    expect(g.token()).toBe('');
  });
});

describe('grpc client: directUrl', () => {
  let originalFetch;
  beforeEach(() => { originalFetch = global.fetch; });
  afterEach(() => { global.fetch = originalFetch; });

  const client = (token = TOKEN) =>
    createGrpcClient({ store: { settings: {} }, loc: LOC, ls: fakeStorage({ cd_token: token }) });

  it('占位符模板替换 {SCHEME}/{HOST}', async () => {
    // 注意：String.replace 只替换第一个匹配（原脚本行为，保留不改）；
    // 真实模板里 {HOST} 只出现一次，所以不影响实际使用。
    mockTemplate('{SCHEME}://{HOST}/static/http/{HOST}/false/{{PATH}}');
    const url = await client().directUrl({ mount: '/mnt', rel: '/a.mp4' });
    expect(url).toBe('http://localhost:19798/static/http/{HOST}/false/{{PATH}}');
  });

  it('直连式模板重写成 CD2 代理流，保留查询参数', async () => {
    mockTemplate('/static/LocalFsAPI/C/false/mnt/a.mp4?sign=x&token=y');
    const url = await client().directUrl({ mount: '/mnt', rel: '/a.mp4' });
    expect(url).toBe('http://localhost:19798/static/http/localhost:19798/false/mnt/a.mp4?sign=x&token=y');
  });

  it('未知模板原样返回', async () => {
    mockTemplate('/whatever/path');
    const url = await client().directUrl({ mount: '/mnt', rel: '/a.mp4' });
    expect(url).toBe('/whatever/path');
  });

  it('没令牌直接抛错', async () => {
    await expect(client('').directUrl({ mount: '/mnt', rel: '/a.mp4' })).rejects.toThrow('令牌');
  });

  it('模板为空时抛错', async () => {
    mockTemplate('');
    await expect(client().directUrl({ mount: '/mnt', rel: '/a.mp4' })).rejects.toThrow('模板');
  });

  it('grpc-status 非 0 时抛出后端消息', async () => {
    global.fetch = vimock.fn(async () => ({
      headers: { get: (h) => (h === 'grpc-status' ? '2' : h === 'grpc-message' ? '%E6%97%A0%E6%9D%83%E9%99%90' : null) },
      arrayBuffer: async () => new ArrayBuffer(0)
    }));
    await expect(client().templateUrl('/x')).rejects.toThrow('无权限');
  });
});

describe('grpc client: 路径换算', () => {
  it('abs() 直接返回绝对路径（网页登录令牌）', () => {
    const g = createGrpcClient({ store: { settings: {} }, loc: LOC, ls: fakeStorage({}) });
    expect(g.abs('/mnt/a/b.mp4')).toBe('/mnt/a/b.mp4');
  });

  it('toRoot() 按 tokenRoot 裁掉前缀（已弃用，仅保留参考）', () => {
    const g = createGrpcClient({ store: { settings: { tokenRoot: '/mnt/' } }, loc: LOC, ls: fakeStorage({}) });
    expect(g.toRoot('/mnt/a/b.mp4')).toBe('/a/b.mp4');
    expect(g.toRoot('/other/b.mp4')).toBe('/other/b.mp4');
  });
});

describe('grpc client: getSubFiles 缩略图字段', () => {
  let originalFetch;
  beforeEach(() => { originalFetch = global.fetch; });
  afterEach(() => { global.fetch = originalFetch; });

  it('解析字段 10（thumb）与 11（thumbBig）', async () => {
    const { vi, cat } = await import('../../src/core/grpc/codec.js');
    const entry = cat(
      str(2, 'poster.jpg'),
      str(3, '/mnt/a/poster.jpg'),
      cat(vi((4 << 3) | 0), vi(123)),
      str(10, 'https://thumb.example/100'),
      str(11, 'https://thumb.example/1440')
    );
    const msg = str(1, 'x'); // 占位，真实响应是 field1=entry
    // 响应体：field 1 (len) = entry
    const bodyMsg = cat(vi((1 << 3) | 2), vi(entry.length), entry);
    global.fetch = vimock.fn(async () => ({
      headers: { get: () => null },
      arrayBuffer: async () => frame(bodyMsg).buffer
    }));
    const g = createGrpcClient({ store: { settings: {} }, loc: LOC, ls: fakeStorage({ cd_token: TOKEN }) });
    const files = await g.getSubFiles('/mnt/a');
    expect(msg.length).toBeGreaterThan(0);
    expect(files.length).toBe(1);
    expect(files[0]).toMatchObject({
      name: 'poster.jpg',
      path: '/mnt/a/poster.jpg',
      size: 123,
      thumb: 'https://thumb.example/100',
      thumbBig: 'https://thumb.example/1440'
    });
  });
});

describe('grpc client: readBytes', () => {
  let originalFetch;
  beforeEach(() => { originalFetch = global.fetch; });
  afterEach(() => { global.fetch = originalFetch; });

  it('模板 → 代理直链 → 带 Range 取字节', async () => {
    const calls = [];
    global.fetch = vimock.fn(async (url, opts) => {
      calls.push({ url, opts });
      if (String(url).includes('GetDownloadUrlPath')) {
        return {
          headers: { get: (h) => (h === 'grpc-status' ? '0' : null) },
          arrayBuffer: async () => frame(str(1, '/static/{SCHEME}/{HOST}/false/a.nfo?sign=s')).buffer
        };
      }
      return {
        ok: true,
        status: 206,
        arrayBuffer: async () => new TextEncoder().encode('<movie><title>T</title></movie>').buffer
      };
    });
    const g = createGrpcClient({ store: { settings: {} }, loc: LOC, ls: fakeStorage({ cd_token: TOKEN }) });
    const bytes = await g.readBytes('/mnt/a/a.nfo');
    expect(new TextDecoder().decode(bytes)).toContain('<title>T</title>');
    const get = calls.find((c) => !String(c.url).includes('GetDownloadUrlPath'));
    expect(get.url).toBe('/static/http/localhost:19798/false/a.nfo?sign=s');
    expect(get.opts.headers.Range).toBe('bytes=0-262143');
  });

  it('HTTP 非 2xx 抛错', async () => {
    global.fetch = vimock.fn(async (url) => {
      if (String(url).includes('GetDownloadUrlPath')) {
        return {
          headers: { get: (h) => (h === 'grpc-status' ? '0' : null) },
          arrayBuffer: async () => frame(str(1, '/static/{SCHEME}/{HOST}/false/a.nfo')).buffer
        };
      }
      return { ok: false, status: 404 };
    });
    const g = createGrpcClient({ store: { settings: {} }, loc: LOC, ls: fakeStorage({ cd_token: TOKEN }) });
    await expect(g.readBytes('/mnt/a/a.nfo')).rejects.toThrow('404');
  });
});
