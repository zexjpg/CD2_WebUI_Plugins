import { describe, it, expect } from 'vitest';
import { parseNfo, decodeNfoBytes, fmtRuntime } from '../../src/features/movie-preview/nfo.js';

const SAMPLE = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<movie>
  <tagline>发行日期 2022-04-15</tagline>
  <premiered>2022-04-15</premiered>
  <releasedate>2022-04-15</releasedate>
  <num>fc2-ppv 2800788</num>
  <title>fc2-ppv 2800788</title>
  <originaltitle>fc2-ppv 2800788 原始标题</originaltitle>
  <mpaa>NC-17</mpaa>
  <year>2022</year>
  <runtime>71</runtime>
  <rating>4.1</rating>
  <studio>FC2</studio>
  <maker>FC2</maker>
  <countrycode>CN</countrycode>
  <tag>HEV1</tag>
  <tag>1080P</tag>
  <tag>片商: FC2</tag>
  <genre>HEV1</genre>
  <genre>1080P</genre>
  <genre>片商: FC2</genre>
  <genre>HEV1</genre>
  <actor>
    <name>未知演员</name>
    <type>Actor</type>
  </actor>
  <actor>
    <name>A &amp; B</name>
    <role>主角</role>
  </actor>
  <director>导演甲</director>
  <credits>编剧乙</credits>
  <plot><![CDATA[第一行
第二行]]></plot>
  <poster>https://c0.example/p.jpg</poster>
  <cover>https://c0.example/c.jpg</cover>
</movie>`;

describe('parseNfo', () => {
  it('解析常见字段并去重类型', () => {
    const d = parseNfo(SAMPLE);
    expect(d).toBeTruthy();
    expect(d.title).toBe('fc2-ppv 2800788');
    expect(d.num).toBe('fc2-ppv 2800788');
    expect(d.year).toBe(2022);
    expect(d.runtime).toBe(71);
    expect(d.rating).toBe(4.1);
    expect(d.mpaa).toBe('NC-17');
    expect(d.tagline).toBe('发行日期 2022-04-15');
    expect(d.premiered).toBe('2022-04-15');
    expect(d.studio).toBe('FC2');
    expect(d.country).toBe('CN');
    expect(d.genres).toEqual(['HEV1', '1080P', '片商: FC2']);
    expect(d.actors).toEqual([
      { name: '未知演员', role: '' },
      { name: 'A & B', role: '主角' }
    ]);
    expect(d.directors).toEqual(['导演甲']);
    expect(d.credits).toEqual(['编剧乙']);
    expect(d.plot).toBe('第一行\n第二行');
    expect(d.poster).toBe('https://c0.example/p.jpg');
    expect(d.cover).toBe('https://c0.example/c.jpg');
  });

  it('没有 genre 时退回 tag；没有 year 时从 premiered 推', () => {
    const d = parseNfo('<movie><title>X</title><tag>A</tag><tag>B</tag><premiered>2021-08-14</premiered></movie>');
    expect(d.genres).toEqual(['A', 'B']);
    expect(d.year).toBe(2021);
  });

  it('空内容 / 无字段返回 null', () => {
    expect(parseNfo('')).toBeNull();
    expect(parseNfo('not xml at all')).toBeNull();
    expect(parseNfo('<movie></movie>')).toBeNull();
  });

  it('标题里的嵌套标签被去掉、空白被压平', () => {
    const d = parseNfo('<movie><title> <b>粗体</b>  标题 </title></movie>');
    expect(d.title).toBe('粗体 标题');
  });
});

describe('decodeNfoBytes', () => {
  it('UTF-8 BOM 正确解码', () => {
    const body = new TextEncoder().encode('<movie><title>中文</title></movie>');
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...body]);
    expect(decodeNfoBytes(bytes)).toContain('<title>中文</title>');
  });

  it('非法 UTF-8 退回 GBK', () => {
    const head = new TextEncoder().encode('<movie><title>');
    const tail = new TextEncoder().encode('</title></movie>');
    // 「中文」的 GBK 字节：D6 D0 CE C4
    const bytes = new Uint8Array([...head, 0xd6, 0xd0, 0xce, 0xc4, ...tail]);
    expect(decodeNfoBytes(bytes)).toContain('<title>中文</title>');
  });

  it('XML 声明 encoding 为 gb2312 时按声明解码', () => {
    const head = new TextEncoder().encode('<?xml version="1.0" encoding="gb2312"?><movie><title>');
    const tail = new TextEncoder().encode('</title></movie>');
    const bytes = new Uint8Array([...head, 0xd6, 0xd0, 0xce, 0xc4, ...tail]);
    expect(decodeNfoBytes(bytes)).toContain('<title>中文</title>');
  });
});

describe('fmtRuntime', () => {
  it('分钟转 Xh Ym', () => {
    expect(fmtRuntime(86)).toBe('1h 26m');
    expect(fmtRuntime(25)).toBe('25m');
    expect(fmtRuntime(60)).toBe('1h');
    expect(fmtRuntime(0)).toBe('');
    expect(fmtRuntime('abc')).toBe('');
  });
});
