// 书签逻辑的共享部分：新版刻度带（player/new-ui/bookmark-band.js）和旧版书签带
// （player/legacy/bookmark-band.js）在这几件事上必须完全一致，否则「修一处漏一处」。
//
// 这里只放不依赖具体播放器的时间源/定位方式的部分：加书签、编辑书签、跳转目标计算。

import { uid } from '../core/utils/misc.js';
import { fmtTime } from '../core/utils/format.js';

/**
 * 在指定时间点加书签；当前视频不在列表里时先自动登记。
 * @param {object} ctx 见下面各 band 的 ctx() 方法
 * @param {number} t 秒
 */
export function addBookmarkAt(ctx, t) {
  let auto = false;
  if (!ctx.item) {
    if (!ctx.autoRegister()) {
      ctx.toast.show('认不出当前视频，请先在文件列表里用 ＋ 加入');
      return;
    }
    auto = true;
  }

  t = Math.max(0, Math.floor(t || 0));
  const b = { id: uid(), t, label: fmtTime(t), note: '', color: '' };
  ctx.item.bookmarks = ctx.item.bookmarks || [];
  ctx.item.bookmarks.push(b);
  if (ctx.list) ctx.store.putList(ctx.list);
  ctx.render();
  ctx.ui.renderMarks();
  ctx.toast.show('已加书签 ' + fmtTime(t) + (auto ? '（已自动加入列表）' : '') + '　·　右键可改标题');
}

// 就地编辑书签（委托给通用面板）
export function editBookmark(ctx, b, anchorEl) {
  ctx.bmEditor.show({
    b,
    item: ctx.item,
    list: ctx.list,
    anchorEl,
    onDone: () => { ctx.render(); ctx.ui.renderMarks(); ctx.ui.renderLists(); }
  });
}

// dir > 0 找下一个书签，dir < 0 找上一个；容差 1 秒，避免停在同一刻度上来回跳
export function findJumpTarget(marks, cur, dir) {
  const sorted = marks.slice().sort((a, b) => a.t - b.t);
  if (!sorted.length) return null;
  return dir > 0
    ? sorted.find((b) => b.t > cur + 1) || null
    : sorted.slice().reverse().find((b) => b.t < cur - 1) || null;
}
