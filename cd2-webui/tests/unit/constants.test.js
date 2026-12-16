import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import {
  APP,
  VERSION,
  DB_NAME,
  DB_VER,
  MEDIA_RE,
  isMedia
} from '../../src/core/constants.js';

const pkg = JSON.parse(
  readFileSync(new URL('../../package.json', import.meta.url), 'utf8')
);

describe('constants', () => {
  it('keeps the storage identity stable', () => {
    expect(APP).toBe('cd2pl');
    expect(DB_NAME).toBe('cd2pl');
    expect(DB_VER).toBe(1);
  });

  it('uses the package version as the single source of truth', () => {
    expect(VERSION).toBe(pkg.version);
  });

  it('recognizes media extensions case-insensitively', () => {
    expect(MEDIA_RE).toBeInstanceOf(RegExp);
    expect(isMedia('movie.mp4')).toBe(true);
    expect(isMedia('MOVIE.MKV')).toBe(true);
    expect(isMedia('song.flac')).toBe(true);
    expect(isMedia('cover.jpg')).toBe(false);
    expect(isMedia('archive.zip')).toBe(false);
    expect(isMedia('')).toBe(false);
    expect(isMedia(null)).toBe(false);
  });
});
