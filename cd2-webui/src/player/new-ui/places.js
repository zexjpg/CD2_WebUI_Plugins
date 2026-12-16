// 新版播放器：接管 CD2 的「记住播放位置」（直链换片后 CD2 会把进度写到旧文件名下）
//
// 从 player/new-ui/facade.js 拆出来的方法组：方法体逐字节搬运，
// 通过 Object.assign 合并回原对象（this.xxx 互调语义不变）。

export function createNewPlayerPlaces(ctx) {


  return {
    /* CD2「记住播放位置」存在 localStorage。直链换片后 CD2 会把新文件的进度
     * 持续写到旧文件名下，这里接管：换片前保住旧文件的真实进度（stashPlaces），
     * 播放期间把进度写到正确的 key（fixPlacesTick），关闭时恢复被污染的旧文件
     * （restorePlaces）。只影响 CD2 自己的续播记忆，脚本的进度另存 IndexedDB。 */
    placesKey() { return 'clouddrive.filePlaces:' + location.origin; },

    readPlaces() {
      try { return JSON.parse(localStorage.getItem(this.placesKey()) || '{}'); }
      catch (e) { return {}; }
    },

    writePlaces(places) {
      try { localStorage.setItem(this.placesKey(), JSON.stringify(places)); } catch (e) { /* 存不下就算了 */ }
    },

    stashPlaces(path) {
      const places = this.readPlaces();
      const old = places[path] || {};
      const rec = { at: Date.now(), length: old.length || 0, ms: Math.round(Math.max(0, this.now()) * 1000) };
      places[path] = rec;
      this.writePlaces(places);
      return rec;
    },

    fixPlacesTick() {
      if (!this.swapCtx) return;
      const now = Date.now();
      if (now - (this._placesAt || 0) < 5000) return;
      this._placesAt = now;
      const to = this.path();
      if (!to) return;
      const d = this.duration();
      const cur = this.now();
      if (!d || !Number.isFinite(cur)) return;
      const places = this.readPlaces();
      const old = places[to] || {};
      places[to] = { at: now, length: old.length || 0, ms: Math.round(cur * 1000) };
      this.writePlaces(places);
    },

    restorePlaces() {
      const ctx = this.swapCtx;
      if (!ctx) return;
      this.swapCtx = null;
      const last = this.path();
      const lastRec = last ? this.stashPlaces(last) : null; // 换片前先把当前文件落盘
      setTimeout(() => {
        if (!ctx.from || !ctx.fromPlaces) { if (last && lastRec) this._overwrite(last, lastRec); return; }
        // 播放器关闭 1.2 秒后再覆盖（CD2 关闭时会写最后一次错值）
        try {
          const places = this.readPlaces();
          places[ctx.from] = ctx.fromPlaces;
          if (last && lastRec) places[last] = lastRec;
          this.writePlaces(places);
        } catch (e) { /* 忽略 */ }
      }, 1200);
    },

    _overwrite(path, rec) {
      try {
        const places = this.readPlaces();
        places[path] = rec;
        this.writePlaces(places);
      } catch (e) { /* 忽略 */ }
    }
  };
}
