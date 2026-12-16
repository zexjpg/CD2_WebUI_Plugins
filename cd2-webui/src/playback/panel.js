// 播放相关的 UI 方法组：文件行点播（playRow）、采集（addRow/addSelected）、续播（resumePending）。
// 真正的「用哪个播放器、怎么换片、怎么等就绪」在 playback/router.js 与 controllers/ 里，
// 这里只保留对外的薄委托（方法名不变，UI 上原有的 17 个方法一个不少）。
//
// 这是原脚本 UI 对象里的一个方法组，方法体逐字节搬运，只把外部依赖改成从 ctx 解构。

import { parseSize } from '../core/utils/format.js';
import { uid, sleep } from '../core/utils/misc.js';
import { joinMount } from '../core/utils/path.js';
import { createPlaybackRouter } from './router.js';

export function createPlaybackPanel(ctx) {
  const { Store, CD2, Toast, PlayerView } = ctx;
  const router = createPlaybackRouter(ctx);

  return {
    async playRow(row, useCd2) {
      const path = CD2.getPath();
      if (!path) { Toast.show('读取目录路径失败'); return; }

      const mount = CD2.mountOf(path);
      const rel = CD2.relOf(path, mount) + '/' + row.name;
      const list = Store.active;

      const hit = list && list.items.find((x) => x.mount === mount && x.rel === rel);
      if (hit) {
        if (useCd2) await this.playWithCd2(hit);
        else await this.playItem(hit);
        return;
      }

      const tmp = {
        id: '__single',
        name: '单文件播放',
        items: [{
          id: uid(),
          mount,
          rel,
          title: row.name.replace(/\.[a-z0-9]{2,5}$/i, ''),
          size: 0,
          duration: 0,
          progress: 0,
          bookmarks: []
        }]
      };
      if (useCd2) {
        // 没采集过的文件：直接交给 CD2 播放器（同目录单击即可，不涉及换片）
        await this.playWithCd2(tmp.items[0]);
        // 打上书签时会自动归入当前列表（Player.addMark 处理 __single）
      } else {
        await PlayerView.open(tmp, 0);
      }
    },

    async addRow(row) {
      const list = Store.active;
      if (!list) return;
      const path = CD2.getPath();
      if (!path) { Toast.show('读取目录路径失败'); return; }
      const mount = CD2.mountOf(path);
      const rel = CD2.relOf(path, mount) + '/' + row.name;

      if (list.items.some((it) => it.mount === mount && it.rel === rel)) {
        Toast.show('已在「' + list.name + '」中');
        return;
      }

      list.items.push({
        id: uid(),
        mount,
        rel,
        title: row.name.replace(/\.[a-z0-9]{2,5}$/i, ''),
        size: parseSize(row.sizeTxt),
        duration: 0,
        progress: 0,
        bookmarks: []
      });
      await Store.putList(list);
      Toast.show('已加入「' + list.name + '」');
      this.renderLists();
      this.renderMarks();
    },

    async addFolder(row) {
      // 目录内的文件在 DOM 里读不到，只能引导用户进去多选
      Toast.show('进入「' + row.name + '」后勾选文件，再点「加入勾选」', 2600);
    },

    async addSelected() {
      const rows = CD2.selectedRows();
      if (!rows.length) { Toast.show('没有选中的文件'); return; }
      const list = Store.active;
      const path = CD2.getPath();
      if (!list || !path) return;
      const mount = CD2.mountOf(path);
      let n = 0;

      for (const row of rows) {
        const rel = CD2.relOf(path, mount) + '/' + row.name;
        if (list.items.some((it) => it.mount === mount && it.rel === rel)) continue;
        list.items.push({
          id: uid(),
          mount,
          rel,
          title: row.name.replace(/\.[a-z0-9]{2,5}$/i, ''),
          size: parseSize(row.sizeTxt),
          duration: 0,
          progress: 0,
          bookmarks: []
        });
        n++;
      }
      await Store.putList(list);
      Toast.show('已加入 ' + n + ' 项');
      this.renderLists();
      this.renderMarks();
    },

    // 页面重载后，续接上一次的播放请求
    async resumePending() {
      const raw = sessionStorage.getItem('cd2pl.pending');
      if (!raw) return;

      let p = null;
      try { p = JSON.parse(raw); } catch (e) { /* 忽略 */ }
      if (!p || !p.rel || Date.now() - (p.t || 0) > 20000) {
        sessionStorage.removeItem('cd2pl.pending');
        return;
      }

      const full = joinMount(p.mount, p.rel);
      const dir = full.slice(0, full.lastIndexOf('/'));
      const name = p.rel.split('/').pop();
      const t0 = Date.now();

      while (Date.now() - t0 < 15000) {
        if (CD2.getPath() === dir) {
          const ok = await this.clickFile(name);
          if (ok) {
            sessionStorage.removeItem('cd2pl.pending');
            if (p.seek > 0) await this.waitSeek(p.seek, name);
          }
          return;
        }
        await sleep(400);
      }
      sessionStorage.removeItem('cd2pl.pending');
    },

    /* ---------- 对外薄委托：逻辑在 router / controllers，这里只转发 ---------- */
    playItem(item, seek) { return router.play(item, seek); },
    playWithCd2(item, seek) { return router.playWithCd2(item, seek); },
    closePlayer() { return router.helpers.closePlayer(); },
    bootstrapPlayer() { return router.helpers.bootstrapPlayer(); },
    waitSeekOld(sec, timeout) { return router.helpers.waitSeekOld(sec, timeout); },
    waitSeek(sec, name, timeout) { return router.helpers.waitSeek(sec, name, timeout); },
    seekInPlayer(sec) { return router.helpers.seekInPlayer(sec); },
    gotoDir(dir, stepTimeout) { return router.helpers.gotoDir(dir, stepTimeout); },
    waitPath(expected, timeout) { return router.helpers.waitPath(expected, timeout); },
    rowByName(name, timeout) { return router.helpers.rowByName(name, timeout); },
    clickFile(name) { return router.helpers.clickFile(name); },
    waitPlayer(ms) { return router.helpers.waitPlayer(ms); },
  };
}
