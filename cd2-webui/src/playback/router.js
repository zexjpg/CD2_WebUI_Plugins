// 播放路由：决定「用哪个播放器」，把条目交给对应的 controller。
//
// 三条路线：
//   - 内置播放器   -> controllers/builtin.js     （勾了「内置播放器」且拿得到令牌）
//   - 新版 CD2     -> controllers/cd2-new.js     （直链换片 / 逐级点 / 整页续接）
//   - 旧版 CD2     -> controllers/cd2-legacy.js  （整页跳转续接）
//
// 之前这三条分支混在 UI 的 playItem / playWithCd2 里（含 if (NEW_UI) 判断）；
// 现在 UI 只调 router.play(item, t) / router.playWithCd2(item, t)，不再关心换片与等待。

import { joinMount } from '../core/utils/path.js';
import { createPlaybackHelpers } from './helpers.js';
import { createBuiltinPlayback } from './controllers/builtin.js';
import { createNewCd2Playback } from './controllers/cd2-new.js';
import { createLegacyCd2Playback } from './controllers/cd2-legacy.js';

export function createPlaybackRouter(ctx) {
  const { Store, CD2, GRPC, getNewUi, Toast, NP, Player, PlayerOld, PlayerView } = ctx;

  const helpers = createPlaybackHelpers({ CD2, NP, Player, PlayerOld, Toast });
  const builtin = createBuiltinPlayback({ PlayerView });
  const newCd2 = createNewCd2Playback({ helpers, NP, Player, Toast, GRPC });
  const legacyCd2 = createLegacyCd2Playback({ helpers, PlayerOld, Toast });

  return {
    helpers,

    // 点列表条目 -> 勾了「内置播放器」就用它（直接拉起，不刷新页面）；
    // 没勾则交给 CD2 播放器（playWithCd2：换目录时地址栏会跟着走，方便看文件在哪）
    async play(item, seek) {
      if (!item) return;

      const list = Store.active;
      if (Store.settings.useBuiltinPlayer && GRPC.has() && list) {
        return builtin.play(list, item, seek);
      }

      // 没勾内置播放器：交给 CD2 播放器
      return this.playWithCd2(item, seek);
    },

    // 用 CD2 自带播放器播一个条目。
    // 新版界面：播放器开着 -> 直链换片；没开且跨目录 -> 临时拉起再换片（全程不刷新）
    // 旧版界面：切目录 = 整页跳转，记下待播由 resumePending 续接（地址栏跟着走，方便看文件在哪）
    async playWithCd2(item, seek) {
      if (!item) return;

      const full = joinMount(item.mount, item.rel);
      const idx = full.lastIndexOf('/');
      const dir = idx > 0 ? full.slice(0, idx) : '/';
      const name = (item.rel || '').split('/').pop();
      const cur = CD2.getPath();
      const target = { item, seek, full, dir, name, cur };

      if (!getNewUi()) return legacyCd2.play(target);
      return newCd2.play(target);
    }
  };
}
