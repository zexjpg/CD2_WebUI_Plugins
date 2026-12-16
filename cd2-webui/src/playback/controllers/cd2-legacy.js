// 旧版 CD2 播放器控制器（核心 1.1.x）。
//
// 旧版 CD2 播放器没有页面内换目录/换片能力，走整页跳转续接（sessionStorage.pending）。
// 例外：目标文件正在旧版播放器里播（比如点同一集的另一个书签）——直接跳时间，
// 不关播放器、不跳目录、不重开。
//
// 方法体从原 playback/core.js 的 playWithCd2 旧版分支逐字搬来，只把 this.xxx 换成 helpers.xxx。

import { $, isVisible } from '../../core/utils/dom.js';
import { sleep } from '../../core/utils/misc.js';
import { SEL } from '../../cd2/selectors.js';

export function createLegacyCd2Playback({ helpers, PlayerOld, Toast }) {
  return {
    async play({ item, seek, dir, name, cur }) {
      // 旧版界面：CD2 播放器没有页面内换目录/换片能力，走整页跳转续接。
      // 例外：目标文件正在旧版播放器里播（比如点同一集的另一个书签）——
      // 直接跳时间，不关播放器、不跳目录、不重开
      if (PlayerOld.item === item && PlayerOld.video && PlayerOld.overlay && isVisible(PlayerOld.overlay)) {
        if (seek != null) PlayerOld.video.currentTime = seek;
        return;
      }
      sessionStorage.setItem('cd2pl.pending', JSON.stringify({
        mount: item.mount, rel: item.rel, seek: seek || 0, t: Date.now()
      }));
      const closeBtn = $(SEL.viewerDialogClose) ||
        $(SEL.viewerDialogCloseAlt);
      if (closeBtn) { closeBtn.click(); await sleep(260); }
      if (cur !== dir) {
        location.href = location.pathname + '?page=files&path=' + encodeURIComponent(dir);
        return;
      }
      const ok = await helpers.clickFile(name);
      sessionStorage.removeItem('cd2pl.pending');
      if (!ok) { Toast.show('没找到「' + name + '」，可能不在当前视图'); return; }
      if (seek) await helpers.waitSeekOld(seek);
    }
  };
}
