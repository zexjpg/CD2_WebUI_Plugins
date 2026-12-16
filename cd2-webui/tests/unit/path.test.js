import { describe, it, expect } from 'vitest';
import { joinMount, encodePath } from '../../src/core/utils/path.js';

describe('joinMount', () => {
  it('joins mount and relative path', () => {
    expect(joinMount('/115open', '/视频/a.mp4')).toBe('/115open/视频/a.mp4');
    expect(joinMount('/115open/', '视频/a.mp4')).toBe('/115open/视频/a.mp4');
  });

  it('does not duplicate an already-prefixed mount', () => {
    expect(joinMount('/115open', '/115open/视频/a.mp4')).toBe('/115open/视频/a.mp4');
  });

  it('handles root/empty mount', () => {
    expect(joinMount('/', '/a.mp4')).toBe('/a.mp4');
    expect(joinMount('', 'a.mp4')).toBe('/a.mp4');
    expect(joinMount('', '')).toBe('');
  });
});

describe('encodePath', () => {
  it('encodes only spaces and URL-truncating characters', () => {
    expect(encodePath('/video/a b.mp4')).toBe('/video/a%20b.mp4');
    expect(encodePath('/video/a#b?.mp4')).toBe('/video/a%23b%3F.mp4');
  });

  it('keeps Chinese and slashes intact', () => {
    expect(encodePath('/115open/视频/第1集.mp4')).toBe('/115open/视频/第1集.mp4');
  });
});
