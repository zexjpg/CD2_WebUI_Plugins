import { describe, it, expect } from 'vitest';
import {
  esc,
  fmtSize,
  parseSize,
  fmtTime,
  parseTime,
  safeFile
} from '../../src/core/utils/format.js';

describe('esc', () => {
  it('escapes HTML special characters', () => {
    expect(esc(`<a href="x">Tom & Jerry's</a>`)).toBe(
      '&lt;a href=&quot;x&quot;&gt;Tom &amp; Jerry&#39;s&lt;/a&gt;'
    );
  });

  it('treats null/undefined as empty string', () => {
    expect(esc(null)).toBe('');
    expect(esc(undefined)).toBe('');
  });
});

describe('fmtSize', () => {
  it('returns empty for zero/negative/missing', () => {
    expect(fmtSize(0)).toBe('');
    expect(fmtSize(-1)).toBe('');
    expect(fmtSize(null)).toBe('');
  });

  it('formats common units', () => {
    expect(fmtSize(1)).toBe('1.0 B');
    expect(fmtSize(1024)).toBe('1.0 KB');
    expect(fmtSize(1024 ** 2)).toBe('1.0 MB');
    expect(fmtSize(100 * 1024 ** 2)).toBe('100 MB');
    expect(fmtSize(1024 ** 4)).toBe('1.0 TB');
  });
});

describe('parseSize', () => {
  it('parses text sizes', () => {
    expect(parseSize('1.5 GB')).toBe(1.5 * 1024 ** 3);
    expect(parseSize('10MB')).toBe(10 * 1024 ** 2);
    expect(parseSize('512 KB')).toBe(512 * 1024);
    expect(parseSize('42')).toBe(42);
  });

  it('returns 0 on invalid input', () => {
    expect(parseSize('')).toBe(0);
    expect(parseSize(null)).toBe(0);
    expect(parseSize('abc')).toBe(0);
  });
});

describe('fmtTime', () => {
  it('formats durations', () => {
    expect(fmtTime(0)).toBe('0:00');
    expect(fmtTime(59)).toBe('0:59');
    expect(fmtTime(60)).toBe('1:00');
    expect(fmtTime(3599)).toBe('59:59');
    expect(fmtTime(3600)).toBe('1:00:00');
    expect(fmtTime(3661)).toBe('1:01:01');
  });

  it('clamps invalid/negative values', () => {
    expect(fmtTime(-5)).toBe('0:00');
    expect(fmtTime(NaN)).toBe('0:00');
  });
});

describe('parseTime', () => {
  it('parses seconds and clock formats', () => {
    expect(parseTime('5025')).toBe(5025);
    expect(parseTime('83:45')).toBe(5025);
    expect(parseTime('1:23:45')).toBe(5025);
    expect(parseTime('1:2:3')).toBe(3723);
  });

  it('returns 0 on invalid input', () => {
    expect(parseTime(null)).toBe(0);
    expect(parseTime('')).toBe(0);
    expect(parseTime('abc')).toBe(0);
  });
});

describe('safeFile', () => {
  it('replaces unsafe filename characters', () => {
    expect(safeFile('a/b:c*d?"e<f>g|h i')).toBe('a_b_c_d_e_f_g_h_i');
  });

  it('truncates to 40 characters and falls back to list', () => {
    expect(safeFile('x'.repeat(50))).toHaveLength(40);
    expect(safeFile(null)).toBe('list');
  });
});
