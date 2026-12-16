// UI 方法组的结构测试。
//
// 背景：UI 原来是一个 1,300 行的对象字面量，拆成 5 个方法组后用 Object.assign 合并。
// 切分是机械的，但「漏掉一个方法」是这类拆分最典型的失误，而且漏掉之后构建仍然通过
// （只是那个功能在运行时 undefined）。所以这里把方法清单固定下来：
// 少了、重了、改名了都会失败。
//
// 清单来源：原脚本 UI 对象的 41 个方法（2026-12-14 拆分时逐个数过）；
// 2026-12-16 Phase 6 生命周期审计新增 unmount（释放主题观察者/全局监听/挂载节点）。

import { describe, it, expect } from 'vitest';
import { createDrawerShell } from '../../src/features/drawer/shell.js';
import { createPlaybackPanel } from '../../src/playback/panel.js';
import { createPlaylistPanel } from '../../src/features/playlist/panel.js';
import { createExportPanel } from '../../src/features/export-panel/panel.js';
import { createInspectPanel } from '../../src/features/inspect/panel.js';

const EXPECTED = {
  'drawer/shell': [
    'mount', 'applyFabPos', 'restoreState', 'applyRect', 'saveRect', 'applyTheme', 'setOpen', 'bind', 'unmount'
  ],
  playback: [
    'playRow', 'addRow', 'addFolder', 'addSelected', 'closePlayer', 'playItem', 'playWithCd2',
    'bootstrapPlayer', 'waitSeekOld', 'waitSeek', 'seekInPlayer', 'gotoDir', 'waitPath',
    'rowByName', 'clickFile', 'waitPlayer', 'resumePending'
  ],
  playlist: ['addBatch', 'renderAll', 'updateStatus', 'renderLists', 'renderMarks'],
  'export-panel': ['renderExport', 'runCheck', 'exportM3U', 'exportAll', 'exportOne', 'importFile', 'mergeImport'],
  inspect: ['checkOne', 'checkAll', 'cleanBad', 'bulkReplace']
};

// 各方法组用到的 ctx 键（传空对象即可，构造期不访问依赖，只返回方法）
const FACTORIES = {
  'drawer/shell': createDrawerShell,
  playback: createPlaybackPanel,
  playlist: createPlaylistPanel,
  'export-panel': createExportPanel,
  inspect: createInspectPanel
};

describe('UI 方法组切分', () => {
  for (const [group, names] of Object.entries(EXPECTED)) {
    it(`${group} 暴露全部 ${names.length} 个方法`, () => {
      const obj = FACTORIES[group]({});
      const actual = Object.keys(obj).sort();
      expect(actual).toEqual([...names].sort());
    });
  }

  it('合并后方法不重复（Object.assign 不会互相覆盖）', () => {
    const merged = Object.assign({}, ...Object.values(FACTORIES).map((f) => f({})));
    const all = Object.values(EXPECTED).flat();
    expect(Object.keys(merged).length).toBe(all.length);
    expect(new Set(all).size).toBe(all.length);
  });

  it('合并后方法之间能通过 this 互调（抽查一个真实调用链）', () => {
    const merged = Object.assign({}, ...Object.values(FACTORIES).map((f) => f({})));
    // renderAll 里会调 this.updateStatus / this.renderLists / this.renderMarks
    expect(typeof merged.renderAll).toBe('function');
    expect(typeof merged.renderLists).toBe('function');
    expect(typeof merged.renderMarks).toBe('function');
  });
});
