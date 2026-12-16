// 自建播放器（PlayerView）方法组结构测试。
//
// 背景：PlayerView 原是 900 行的对象字面量，拆成「生命周期/窗口」+「控制条绘制」两组后
// 用 Object.assign 合并。方法漏掉时构建不会报错（运行时才 undefined），所以把清单固定下来。

import { describe, it, expect } from 'vitest';
import { createBuiltinPlayer } from '../../src/player/builtin/player.js';
import { createBuiltinControls } from '../../src/player/builtin/controls.js';

const LIFECYCLE = [
  'build', 'bind', 'open', 'close', 'load', 'defaultPvRect', 'applyPvRect',
  'setPvMode', 'togglePvWindow', 'cyclePvOpacity', 'saveProgress'
];

const CONTROLS = [
  'paintVolIcon', 'flashVolbar', 'paintScrub', 'paintTime', 'paintBuf', 'paintMarks',
  'toggle', 'seekBy', 'step', 'jump', 'addMark', 'wake'
];

const STATE = {
  el: null, video: null, list: null, item: null, index: 0,
  urlCache: {}, hideTimer: null, onKey: null, isOpen: false, saveTick: 0
};

describe('PlayerView 方法组切分', () => {
  it('生命周期组暴露全部 11 个方法', () => {
    expect(Object.keys(createBuiltinPlayer({})).sort()).toEqual([...LIFECYCLE].sort());
  });

  it('控制条组暴露全部 12 个方法', () => {
    expect(Object.keys(createBuiltinControls({})).sort()).toEqual([...CONTROLS].sort());
  });

  it('合并后两组方法齐全且不冲突', () => {
    const merged = Object.assign(
      { ...STATE },
      createBuiltinPlayer({}),
      createBuiltinControls({})
    );
    for (const name of [...LIFECYCLE, ...CONTROLS]) {
      expect(typeof merged[name]).toBe('function');
    }
    expect(Object.keys(merged).length).toBe(Object.keys(STATE).length + LIFECYCLE.length + CONTROLS.length);
  });
});
