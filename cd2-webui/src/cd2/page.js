// CD2 页面适配：路径识别、文件行扫描、勾选状态、行内按钮注入。
//
// 依赖注入说明：`store` / `grpc` / `getUi` 全部由装配层传入，本模块不 import UI，
// 从而切断原脚本里 CD2 -> UI -> CD2 的隐式循环依赖。
// 选择器暂时保持原样（后续集中到 cd2/selectors.js，见 REFACTOR-PLAN.md P1）。

import { $, $$ } from '../core/utils/dom.js';
import { isMedia } from '../core/constants.js';
import { SEL } from './selectors.js';

/**
 * @param {object} deps
 * @param {{ settings: { useBuiltinPlayer?: boolean } }} deps.store
 * @param {{ has: () => boolean }} deps.grpc
 * @param {() => { playRow: Function, addRow: Function }} deps.getUi 延迟取值，避免循环依赖
 */
export function createCd2Page({ store, grpc, getUi }) {
  return {
    // 取当前目录的绝对逻辑路径。CD2 把路径放在 URL 的 ?path= 里，最可靠
    getPath() {
      try {
        const raw = new URLSearchParams(location.search).get('path');
        if (raw) return raw.startsWith('/') ? raw : '/' + raw;
      } catch (e) { /* 忽略，走面包屑 */ }

      const bar = $(SEL.breadcrumbBar);
      if (!bar) {
        // 文件页但 URL 没有 path 参数 = 就在根目录
        try {
          if (new URLSearchParams(location.search).get('page') === 'files') return '/';
        } catch (e) { /* 忽略 */ }
        return null;
      }

      let parts = $$(SEL.breadcrumbItem, bar)
        .map((n) => (n.textContent || '').replace(/\s+/g, ' ').trim())
        .filter((t) => t && !/^[/›>»]+$/.test(t));

      if (!parts.length) {
        parts = (bar.textContent || '')
          .replace(/\s+/g, '')
          .split(/[/›>»]/)
          .map((t) => t.trim())
          .filter(Boolean);
      }

      parts = parts.filter((p) => !/^(root|根目录|主页|home|clouddrive)$/i.test(p));
      return parts.length ? '/' + parts.join('/') : '/';
    },

    // 从路径推断挂载点（第一段）
    mountOf(path) {
      const seg = String(path || '').split('/').filter(Boolean)[0];
      return seg ? '/' + seg : '/';
    },

    // 相对挂载点的路径
    relOf(path, mount) {
      const p = String(path || '');
      const m = String(mount || '');
      if (m && m !== '/' && p.startsWith(m)) {
        const r = p.slice(m.length);
        return r.startsWith('/') ? r : '/' + r;
      }
      return p;
    },

    // 扫描当前文件列表：类名优先，兜底用 CD2 行元素自带的 aria-label/title
    rows() {
      const scope = $(SEL.fileListScope) || document;
      let els = $$(SEL.fileRow, scope);
      if (!els.length) els = $$(SEL.fileRowAlt, scope);
      if (!els.length) els = $$(SEL.fileRowAria, scope);
      // 最后一道：脱离 scope 全局找（新版 CD2 的容器类名可能对不上）
      if (!els.length) els = $$(SEL.fileRowAria);

      const seen = new Set();
      const out = [];

      els.forEach((el) => {
        if (seen.has(el)) return;
        seen.add(el);

        const nameEl = $(SEL.fileName, el) || $(SEL.fileNameAlt, el) || $(SEL.fileNameGrid, el);
        let name = (nameEl ? nameEl.textContent : '').replace(/\s+/g, ' ').trim();
        if (!name) name = (el.getAttribute('title') || '').replace(/\s+/g, ' ').trim();
        if (!name) name = (el.getAttribute('aria-label') || '').replace(/^Open\s+/i, '').trim();
        if (!name || /^(添加云盘|添加云存储|Add Cloud)$/i.test(name)) return;

        const sizeTxt = (($(SEL.fileSize, el) || {}).textContent || '').trim();
        const iconEl = $(SEL.fileIcon, el);
        const iconCls = iconEl ? String(iconEl.className) : '';
        const isDir = !!$(SEL.folderIcon, el) || /folder/i.test(iconCls) ||
          !/\.[a-z0-9]{2,5}$/i.test(name);

        out.push({ el, name, sizeTxt, isDir });
      });

      return out;
    },

    isSelected(row) {
      const cb = $(SEL.rowCheckbox, row.el);
      if (cb && cb.checked) return true;
      const box = $(SEL.rowCheckboxBox, row.el);
      if (box && (box.getAttribute('aria-checked') === 'true' || box.classList.contains('checked'))) return true;
      return row.el.classList.contains('selected') || row.el.classList.contains('active');
    },

    selectedRows() { return this.rows().filter((r) => this.isSelected(r) && !r.isDir); },

    // 给每一行注入 ＋
    decorateRows() {
      // 绿色 ▶ 跟随顶部勾选框；蓝色 ▶（CD2 播放器）恒显示
      const canPlay = store.settings.useBuiltinPlayer && grpc.has();

      this.rows().forEach((row) => {
        // 目录行：不打播放/收藏按钮，只打标记给「悬停预览影片信息」用
        // （data-c2p-dir 表示可悬停的文件夹行，data-c2p-name 是它的显示名）
        if (row.isDir) {
          row.el.dataset.c2pDir = '1';
          if (row.el.dataset.c2pName !== row.name) row.el.dataset.c2pName = row.name;
          return;
        }
        if (row.el.dataset.plDecorated) return;
        // 不可播的文件不加按钮
        if (!isMedia(row.name)) return;

        row.el.dataset.plDecorated = '1';
        row.el.classList.add('c2p-row');

        // 绿色 ▶：内置播放器（普通 video：列表/书签联动、循环、画中画）
        if (canPlay) {
          const pb = document.createElement('button');
          pb.className = 'c2p-play';
          pb.type = 'button';
          pb.title = '用内置播放器播放（列表/书签联动，浏览器放不了的格式不支持）';
          pb.textContent = '▶';

          const stop = (e) => { e.stopPropagation(); };
          pb.addEventListener('mousedown', stop);
          pb.addEventListener('pointerdown', stop);
          pb.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            getUi().playRow(row);
          });

          row.el.appendChild(pb);
        }

        // 蓝色 ▶：CD2 自带播放器（全部格式，字幕/音轨/硬解；跨目录由脚本直链换片）
        const cb = document.createElement('button');
        cb.className = 'c2p-play2';
        cb.type = 'button';
        cb.title = '用 CD2 播放器播放（支持全部格式，书签同样可用）';
        cb.textContent = '▶';
        const stop2 = (e) => { e.stopPropagation(); };
        cb.addEventListener('mousedown', stop2);
        cb.addEventListener('pointerdown', stop2);
        cb.addEventListener('click', async (e) => {
          e.preventDefault();
          e.stopPropagation();
          await getUi().playRow(row, true);
        });

        row.el.appendChild(cb);

        const btn = document.createElement('button');
        btn.className = 'c2p-add';
        btn.type = 'button';
        btn.title = '加入播放列表';
        btn.textContent = '+';

        const stop = (e) => { e.stopPropagation(); };
        btn.addEventListener('mousedown', stop);
        btn.addEventListener('pointerdown', stop);
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          getUi().addRow(row);
        });

        row.el.appendChild(btn);
      });
    }
  };
}
