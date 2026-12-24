// 在线字幕纯核心测试：片名清洗 / 番号识别 / 相似度、编码探测、SRT/ASS 解析、时间轴偏移。
import { describe, it, expect } from 'vitest';
import {
  MIN_MATCH, stripExt, normalize, codeOf, episodeOf, similarity, cleanFileName, keywordFor
} from '../../src/core/subtitle-online/match.js';
import {
  decodeSubtitle, parseClock, parseSRT, parseASS, parseSubtitle,
  shiftedSRT, shiftedASS, formatLines, cueAt, clock, srtStamp
} from '../../src/core/subtitle-online/parse.js';

describe('match：番号与相似度', () => {
  it('识别常见番号写法（含 FC2 多段前缀与水印）', () => {
    expect(codeOf('ABP-123')).toBe('ABP-123');
    expect(codeOf('FC2-PPV-5003320')).toBe('FC2-PPV-5003320');
    expect(codeOf('4k688.com@ABP-123.mp4')).toBe('ABP-123');
    expect(codeOf('普通电影名')).toBe('');
  });

  it('水印与画质标签清洗后提取关键词', () => {
    expect(cleanFileName('4k688.com@FC2-PPV-5003320.mp4')).toBe('FC2-PPV-5003320.mp4');
    expect(normalize('[字幕组] ABP-123 [1080p].mp4')).toBe('abp 123');
    expect(keywordFor('4k688.com@ABP-123.mp4')).toBe('ABP-123');
    expect(keywordFor('[字幕组] 某部电影 [1080p].mkv')).toBe('某部电影');
    expect(stripExt('a.srt')).toBe('a');
  });

  it('相似度：番号相同最高、数字不同判为不同影片', () => {
    expect(MIN_MATCH).toBe(0.33);
    expect(similarity('ABP-123 中文字幕', 'ABP-123')).toBe(0.99);
    expect(similarity('PPV-5003320', 'FC2-PPV-5003320')).toBe(0.9);
    expect(similarity('ABP-123', 'ABP-456')).toBe(0);
    expect(similarity('第 3 集 某剧', '第 4 集 某剧')).toBe(0);
    expect(similarity('完全无关的名字', 'another title')).toBeLessThan(MIN_MATCH);
  });

  it('集数识别：S01E02 与「第 N 集」', () => {
    expect(episodeOf('Show.S01E02.mp4')).toEqual([1, 2]);
    expect(episodeOf('某剧 第 3 集.mp4')).toEqual([null, 3]);
    expect(episodeOf('ABP-123.mp4')).toBeNull();
  });
});

describe('parse：编码与字幕解析', () => {
  it('编码探测：UTF-8 / UTF-16LE BOM / GB18030 兜底', () => {
    const utf8 = new TextEncoder().encode('你好');
    expect(decodeSubtitle(utf8.buffer)).toBe('你好');

    const utf16 = new Uint8Array([0xff, 0xfe, 0x60, 0x4f, 0x7d, 0x59]);
    expect(decodeSubtitle(utf16.buffer)).toBe('你好');

    const gbk = new Uint8Array([0xc4, 0xe3, 0xba, 0xc3]); // 「你好」的 GBK 字节
    expect(decodeSubtitle(gbk.buffer)).toBe('你好');
  });

  it('解析 SRT：时间码、标签清理（保持原文顺序，parseSubtitle 才排序）', () => {
    const srt = '\uFEFF1\r\n00:00:01,000 --> 00:00:02,500\r\n<i>你好</i>\r\n\r\n2\r\n00:00:00,500 --> 00:00:01,500\r\nHello\r\n';
    const cues = parseSRT(srt);
    expect(cues).toHaveLength(2);
    expect(cues[0]).toEqual({ start: 1000, end: 2500, text: '你好' });
    expect(cues[1]).toEqual({ start: 500, end: 1500, text: 'Hello' });

    const sorted = parseSubtitle(srt, 'srt').cues;
    expect(sorted[0].text).toBe('Hello');
    expect(sorted[1].text).toBe('你好');
  });

  it('解析 ASS：按 Format 列定位 start/end/text，多条逗号文本合并', () => {
    const ass = [
      '[Script Info]',
      'Title: x',
      '',
      '[Events]',
      'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
      'Dialogue: 0,0:00:01.00,0:00:03.50,Default,,0,0,0,,你好，世界',
      'Comment: 0,0:00:01.00,0:00:03.50,Default,,0,0,0,,忽略'
    ].join('\n');
    const cues = parseASS(ass);
    expect(cues).toHaveLength(1);
    expect(cues[0].start).toBe(1000);
    expect(cues[0].end).toBe(3500);
    expect(cues[0].text).toBe('你好，世界');
  });

  it('parseSubtitle 自动嗅探格式并兜底互换', () => {
    const { kind, cues } = parseSubtitle('1\n00:00:01,000 --> 00:00:02,000\nhello\n', 'srt');
    expect(kind).toBe('srt');
    expect(cues).toHaveLength(1);
    const ass = parseSubtitle('[Script Info]\n[Events]\nDialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,你好\n', '');
    expect(ass.kind).toBe('ass');
    expect(ass.cues[0].text).toBe('你好');
  });

  it('时间工具与 SRT 偏移导出', () => {
    expect(parseClock('01:02:03.450')).toBe(3723450);
    expect(clock(3723450)).toBe('01:02:03.45');
    expect(srtStamp(3723450)).toBe('01:02:03,450');

    const cues = [
      { start: 1000, end: 2000, text: 'a' },
      { start: 500, end: 1000, text: 'b' }
    ];
    const out = shiftedSRT(cues, 1.5);
    expect(out).toContain('00:00:02,500 --> 00:00:03,500');
    expect(out.split('\n\n').filter(Boolean)).toHaveLength(2);
    // 负偏移：第二条 end = -200 被丢弃，第一条起始时间钳到 0
    const early = shiftedSRT(cues, -1.2);
    expect(early).toContain('00:00:00,000 --> 00:00:00,800');
    expect(early.split('\n\n').filter(Boolean)).toHaveLength(1);
  });

  it('ASS 偏移只改 Events 时间戳，保留样式与其他段落', () => {
    const ass = [
      '[Script Info]',
      'Title: keep me',
      '',
      '[V4+ Styles]',
      'Style: Default,Arial,20',
      '',
      '[Events]',
      'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
      'Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,你好,世界'
    ].join('\n');
    const out = shiftedASS(ass, 1.5);
    expect(out).toContain('Title: keep me');
    expect(out).toContain('Style: Default,Arial,20');
    expect(out).toContain('Dialogue: 0,0:00:02.50,0:00:03.50,Default,,0,0,0,,你好,世界');
  });

  it('双语分栏与重叠字幕（最多 3 条）', () => {
    expect(formatLines('中文一行\nsecond line\n中文二行')).toEqual(['中文一行\n中文二行', 'second line']);
    const cues = [
      { start: 0, end: 5000, text: 'A' },
      { start: 1000, end: 5000, text: 'B' },
      { start: 2000, end: 5000, text: 'C' },
      { start: 3000, end: 5000, text: 'D' }
    ];
    expect(cueAt(cues, 3500)).toBe('B\nC\nD');
    expect(cueAt(cues, 6000)).toBe('');
    expect(cueAt([], 100)).toBe('');
  });
});
