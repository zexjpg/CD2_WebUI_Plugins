// 共享书签逻辑单测（player/bookmark-overlay.js）。
//
// 这里是新版/旧版两个书签带共用的部分：加书签、编辑书签、跳转目标计算。
// 当时踩过的坑：ctx.item 必须是 getter——autoRegister() 之后才认到条目，
// 如果在 ctx() 里按值快照成 null，addAt 就会崩。

import { describe, it, expect, vi } from 'vitest';
import { addBookmarkAt, editBookmark, findJumpTarget } from '../../src/player/bookmark-overlay.js';

function makeCtx(overrides = {}) {
  const item = overrides.item !== undefined ? overrides.item : { id: 'i1', bookmarks: [] };
  const list = overrides.list !== undefined ? overrides.list : { id: 'l1', items: [item] };
  const ctx = {
    item,
    list,
    store: { putList: vi.fn(async () => {}) },
    toast: { show: vi.fn() },
    ui: { renderMarks: vi.fn(), renderLists: vi.fn() },
    bmEditor: { show: vi.fn() },
    autoRegister: vi.fn(() => true),
    render: vi.fn()
  };
  return Object.assign(ctx, overrides);
}

describe('findJumpTarget', () => {
  const marks = [{ t: 10 }, { t: 50 }, { t: 90 }];

  it('向后找第一个严格大于 cur+1 的书签', () => {
    expect(findJumpTarget(marks, 10, 1).t).toBe(50);
    expect(findJumpTarget(marks, 50, 1).t).toBe(90);
  });

  it('向前找第一个严格小于 cur-1 的书签', () => {
    expect(findJumpTarget(marks, 90, -1).t).toBe(50);
    expect(findJumpTarget(marks, 50, -1).t).toBe(10);
  });

  it('1 秒容差：停在刻度上不会原地来回跳', () => {
    expect(findJumpTarget(marks, 9.5, 1).t).toBe(50);
    expect(findJumpTarget(marks, 50.6, 1).t).toBe(90);
    expect(findJumpTarget(marks, 50.4, -1).t).toBe(10);
  });

  it('没有下一个/上一个时返回 null', () => {
    expect(findJumpTarget(marks, 90, 1)).toBeNull();
    expect(findJumpTarget(marks, 10, -1)).toBeNull();
    expect(findJumpTarget([], 0, 1)).toBeNull();
  });

  it('不改动传入数组的顺序', () => {
    const input = [{ t: 90 }, { t: 10 }, { t: 50 }];
    findJumpTarget(input, 0, 1);
    expect(input.map((x) => x.t)).toEqual([90, 10, 50]);
  });
});

describe('addBookmarkAt', () => {
  it('已有条目：追加书签并落盘、重绘、提示', () => {
    const ctx = makeCtx();
    addBookmarkAt(ctx, 83.9);

    expect(ctx.item.bookmarks.length).toBe(1);
    const b = ctx.item.bookmarks[0];
    expect(b.t).toBe(83); // 向下取整
    expect(b.label).toBe('1:23');
    expect(b.note).toBe('');
    expect(ctx.store.putList).toHaveBeenCalledWith(ctx.list);
    expect(ctx.render).toHaveBeenCalled();
    expect(ctx.ui.renderMarks).toHaveBeenCalled();
    expect(ctx.toast.show).toHaveBeenCalledWith(expect.stringContaining('已加书签 1:23'));
    expect(ctx.autoRegister).not.toHaveBeenCalled();
  });

  it('没有条目：先 autoRegister，成功后自动带上「已自动加入列表」', () => {
    const ctx = makeCtx({ item: null, list: null });
    // 模拟 autoRegister 之后才认到条目（原脚本是在这里重新读 this.item 的）
    ctx.autoRegister = vi.fn(() => {
      ctx.item = { id: 'auto', bookmarks: [] };
      ctx.list = { id: 'l1', items: [ctx.item] };
      return true;
    });
    addBookmarkAt(ctx, 5);

    expect(ctx.autoRegister).toHaveBeenCalled();
    expect(ctx.item.bookmarks.length).toBe(1);
    expect(ctx.toast.show).toHaveBeenCalledWith(expect.stringContaining('已自动加入列表'));
  });

  it('认不出当前视频：只提示，不加书签', () => {
    const ctx = makeCtx({ item: null, list: null });
    ctx.autoRegister = vi.fn(() => false);
    addBookmarkAt(ctx, 5);

    expect(ctx.toast.show).toHaveBeenCalledWith(expect.stringContaining('认不出当前视频'));
    expect(ctx.store.putList).not.toHaveBeenCalled();
    expect(ctx.render).not.toHaveBeenCalled();
  });

  it('负数/空值时间归零', () => {
    const ctx = makeCtx();
    addBookmarkAt(ctx, -3);
    expect(ctx.item.bookmarks[0].t).toBe(0);
    expect(ctx.item.bookmarks[0].label).toBe('0:00');
  });

  it('item.bookmarks 缺失时自动补数组', () => {
    const ctx = makeCtx({ item: { id: 'x' } });
    addBookmarkAt(ctx, 12);
    expect(Array.isArray(ctx.item.bookmarks)).toBe(true);
    expect(ctx.item.bookmarks.length).toBe(1);
  });
});

describe('editBookmark', () => {
  it('把面板参数原样传给 BmEditor，onDone 触发三处重绘', () => {
    const ctx = makeCtx();
    const b = { id: 'b1', t: 10 };
    const anchor = { tagName: 'DIV' };

    editBookmark(ctx, b, anchor);
    expect(ctx.bmEditor.show).toHaveBeenCalledTimes(1);
    const arg = ctx.bmEditor.show.mock.calls[0][0];
    expect(arg.b).toBe(b);
    expect(arg.item).toBe(ctx.item);
    expect(arg.list).toBe(ctx.list);
    expect(arg.anchorEl).toBe(anchor);

    arg.onDone();
    expect(ctx.render).toHaveBeenCalled();
    expect(ctx.ui.renderMarks).toHaveBeenCalled();
    expect(ctx.ui.renderLists).toHaveBeenCalled();
  });
});
