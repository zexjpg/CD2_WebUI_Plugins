// 新版 CD2 播放器控制器（核心 1.2.x）。
//
// 用 CD2 自带播放器播一个条目：
//   1) 播放器开着 -> 直链换片（跨目录不切目录、不刷新，控制条/字幕/音轨全保留）
//   2) 同目录 -> 直接点开文件
//   3) 跨目录且播放器没开 -> 临时拉起再换片（bootstrapPlayer + swapTo）
//   4) 兜底 -> 页面内逐级点过去；再不行才整页跳转续接（sessionStorage.pending）
//
// 方法体从原 playback/core.js 的 playWithCd2 新版分支逐字搬来，只把 this.xxx 换成 helpers.xxx。

import { sleep } from '../../core/utils/misc.js';

export function createNewCd2Playback({ helpers, NP, Player, Toast, GRPC }) {
  return {
    async play({ item, seek, full, dir, name, cur }) {
      // 播放器开着：直链换片（跨目录也不用切目录、不刷新，控制条/字幕/音轨全保留）
      if (GRPC.has() && NP.find() && NP.dec && !NP.dec.destroyed) {
        if (Player.item === item) {
          // 这个视频正在播：不用重开，直接跳过去
          if (seek) await Player.seek(seek);
          return;
        }
        Toast.show('正在换到「' + name + '」…', 1500);
        if (await NP.swapTo(full, seek)) return;
      }

      // 同目录：直接点开
      if (cur === dir) {
        const ok = await helpers.clickFile(name);
        sessionStorage.removeItem('cd2pl.pending');
        if (!ok) { Toast.show('没找到「' + name + '」，可能不在当前视图'); return; }
        if (seek) await helpers.waitSeek(seek, name);
        return;
      }

      // 跨目录且播放器没开：临时拉起 -> 直链换片
      if (GRPC.has() && await helpers.bootstrapPlayer()) {
        Toast.show('正在换到「' + name + '」…', 2000);
        if (await NP.swapTo(full, seek)) {
          sessionStorage.removeItem('cd2pl.pending');
          return;
        }
      }

      // 兜底：页面内逐级点过去（仍不刷新）；再不行才整页跳转续接
      helpers.closePlayer();
      await sleep(350);
      Toast.show('正在切到「' + dir.split('/').pop() + '」…', 2500);
      if (!(await helpers.gotoDir(dir))) {
        sessionStorage.setItem('cd2pl.pending', JSON.stringify({
          mount: item.mount, rel: item.rel, seek: seek || 0, t: Date.now()
        }));
        location.href = location.pathname + '?page=files&path=' + encodeURIComponent(dir);
        return;
      }
      const ok = await helpers.clickFile(name);
      sessionStorage.removeItem('cd2pl.pending');
      if (!ok) {
        Toast.show('没找到「' + name + '」，可能不在当前视图');
        return;
      }
      if (seek) await helpers.waitSeek(seek, name);
    }
  };
}
