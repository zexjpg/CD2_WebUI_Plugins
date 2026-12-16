// 内置播放器控制器：列表里勾了「内置播放器」且拿得到令牌时走这里。
// 普通 <video>，支持列表/书签联动、循环、画中画。

export function createBuiltinPlayback({ PlayerView }) {
  return {
    // @param {object} list 当前列表（Store.active）
    // @param {object} item 要点播的条目
    // @param {number} [seek] 起播时间（秒）
    async play(list, item, seek) {
      const i = Math.max(0, list.items.findIndex((x) => x.id === item.id));
      if (PlayerView.isOpen) {
        // 播放器已经开着：原地换片，不关闭、不重建
        PlayerView.list = list;
        await PlayerView.load(i, seek);
      } else {
        await PlayerView.open(list, i, seek);
      }
    }
  };
}
