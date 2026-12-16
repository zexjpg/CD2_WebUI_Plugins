// 列表与书签渲染：条目行、拖拽排序、批量操作、状态栏
//
// 这是原脚本 UI 对象里的一个方法组，方法体逐字节搬运，只把外部依赖改成从 ctx 解构。
// 方法之间通过 this.xxx 互调，装配时用 Object.assign 合并成一个 UI 对象，语义不变。

import { $, $$ } from '../../core/utils/dom.js';
import { esc, fmtTime } from '../../core/utils/format.js';

export function createPlaylistPanel(ctx) {
  const { Store, CD2, Toast, Player, PlayerView, BmEditor, ItemEditor } = ctx;
  return {
    async addBatch() {
      // 保留占位，第一版不做目录递归
    },

    /* ---------- 渲染 ---------- */
    renderAll() {
      this.renderLists();
      this.renderMarks();
      this.renderExport();
    },

    // 底部状态行：路径 / 识别到的行数 / 条目数，排查 DOM 不匹配的第一现场
    updateStatus() {
      const st = $('.c2p-status', this.root);
      if (!st) return;
      const p = CD2.getPath();
      const l = Store.active;
      st.textContent = (p || '路径未识别') + ' · ' + CD2.rows().length + ' 行 · ' +
        (l ? l.items.length : 0) + ' 条目';
    },

    renderLists() {
      const r = this.root;
      const sel = $('.c2p-sel', r);
      const l = Store.active;
      this.updateStatus();

      sel.innerHTML = Store.lists
        .filter((x) => x.id !== '__single') // 单文件临时列表不进选择框（双保险）
        .map((x) => '<option value="' + esc(x.id) + '"' + (x.id === (l && l.id) ? ' selected' : '') + '>' +
          esc(x.name) + ' (' + x.items.length + ')</option>')
        .join('');

      const box = $('.c2p-items', r);
      if (!l) { box.innerHTML = '<div class="c2p-empty">还没有列表</div>'; return; }
      if (!l.items.length) {
        box.innerHTML = '<div class="c2p-empty">在文件列表里悬停文件，点右侧的 <b>+</b> 加入</div>';
        return;
      }

      // 展开状态：首次从 settings 恢复（刷新后不收回），此后以内存 Set 为准
      if (!this._openBm) {
        this._openBm = new Set(Array.isArray(Store.settings.openBm) ? Store.settings.openBm : []);
      }

      const onlyBm = $('.c2p-only-bm', r).checked;
      const items = onlyBm ? l.items.filter((it) => (it.bookmarks || []).length) : l.items;
      if (!items.length) {
        box.innerHTML = '<div class="c2p-empty">没有带书签的条目</div>';
        return;
      }

      box.innerHTML = items.map((it) => {
        const n = (it.bookmarks || []).length;
        const cs = it.checkState || '';
        const open = this._openBm && this._openBm.has(it.id);
        const cls = 'c2p-item' + (cs === 'bad' ? ' is-bad' : '') + (open ? ' bm-open' : '');
        const dot = cs
          ? '<span class="c2p-dot c2p-dot-' + cs + '" title="' +
            (cs === 'ok' ? '文件存在' : cs === 'bad' ? '文件已失效' : '未确认') + '"></span>'
          : '';
        // 显示名 = 自定义名 || 文件名；完整路径与备注放 title 悬停
        const name = it.alias || it.title || (it.rel || '').split('/').pop();
        const hover = (it.mount + it.rel) + (it.note ? '\n备注：' + it.note : '');
        const bmBtn = n
          ? '<button class="c2p-item-btn c2p-item-bm' + (open ? ' on' : '') + '" title="展开/收起书签" type="button">' + n + ' 签 ▾</button>'
          : '<span class="c2p-item-badge">' + dot + '</span>';

        let html = '<div class="' + cls + '" draggable="true" data-id="' + esc(it.id) + '" title="' + esc(hover) + '">' +
          '<input type="checkbox" class="c2p-item-cb" title="勾选后可批量操作">' +
          '<span class="c2p-item-drag">≡</span>' +
          '<div class="c2p-item-main">' +
          '<div class="c2p-item-title">' + esc(name) + (it.note ? ' <span class="c2p-item-note">' + esc(it.note) + '</span>' : '') + '</div>' +
          '</div>' +
          bmBtn +
          '<button class="c2p-item-btn c2p-item-edit" title="改显示名 / 备注 / 地址（地址默认锁定）" type="button">✎</button>' +
          '<button class="c2p-item-btn c2p-item-del" title="移除" type="button">×</button>' +
          '</div>';

        // 展开的书签子列表
        if (open && n) {
          html += '<div class="c2p-bms" data-for="' + esc(it.id) + '">' +
            [...it.bookmarks].sort((a, b) => a.t - b.t).map((b) =>
              '<div class="c2p-bms-row" title="点击跳播 · 右键编辑" data-bm="' + esc(b.id) + '">' +
              '<span class="c2p-bms-t">' + esc(fmtTime(b.t)) + '</span>' +
              '<span class="c2p-bms-l">' + esc(b.label || '') + '</span>' +
              '<span class="c2p-bms-n">' + esc(b.note || '') + '</span>' +
              '<button class="c2p-bms-x" type="button" title="删书签">×</button>' +
              '</div>'
            ).join('') +
            '</div>';
        }
        return html;
      }).join('');

      $$('.c2p-item', box).forEach((el) => {
        const id = el.dataset.id;
        const find = () => l.items.find((x) => x.id === id);

        const cb = $('.c2p-item-cb', el);
        if (cb) cb.addEventListener('change', () => el.classList.toggle('sel', cb.checked));

        // 点条目：点在书签展开钮上 = 折叠/展开；点在编辑钮/删除钮上各自处理；其余 = 播放
        el.addEventListener('click', async (e) => {
          if (e.target.closest('.c2p-item-btn') || e.target === cb) return;
          const it = find();
          if (it) await this.playItem(it);
        });

        const bmBtn = $('.c2p-item-bm', el);
        if (bmBtn) bmBtn.addEventListener('click', () => {
          this._openBm = this._openBm || new Set();
          if (this._openBm.has(id)) this._openBm.delete(id);
          else this._openBm.add(id);
          // 展开状态持久化：刷新后不收回
          Store.settings.openBm = [...this._openBm];
          Store.saveSettings();
          this.renderLists();
        });

        $('.c2p-item-edit', el).addEventListener('click', (e) => {
          e.stopPropagation();
          const it = find();
          if (it) ItemEditor.show({ item: it, list: l, anchorEl: el, onDone: () => this.renderLists() });
        });

        $('.c2p-item-del', el).addEventListener('click', async (e) => {
          e.stopPropagation();
          l.items = l.items.filter((x) => x.id !== id);
          if (this._openBm) this._openBm.delete(id);
          Store.settings.openBm = this._openBm ? [...this._openBm] : [];
          await Store.putList(l);
          Store.saveSettings();
          this.renderLists();
          this.renderExport();
        });

        el.addEventListener('dragstart', (e) => {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', id);
          el.classList.add('dragging');
        });
        el.addEventListener('dragend', () => el.classList.remove('dragging'));
        el.addEventListener('dragover', (e) => {
          e.preventDefault();
          const after = e.offsetY > el.offsetHeight / 2;
          el.classList.toggle('drop-after', after);
          el.classList.toggle('drop-before', !after);
        });
        el.addEventListener('dragleave', () => {
          el.classList.remove('drop-after', 'drop-before');
        });
        el.addEventListener('drop', async (e) => {
          e.preventDefault();
          const srcId = e.dataTransfer.getData('text/plain');
          el.classList.remove('drop-after', 'drop-before');
          if (!srcId || srcId === id) return;
          const after = e.offsetY > el.offsetHeight / 2;
          const from = l.items.findIndex((x) => x.id === srcId);
          if (from < 0) return;
          const [moved] = l.items.splice(from, 1);
          let to = l.items.findIndex((x) => x.id === id);
          if (to < 0) to = l.items.length;
          l.items.splice(after ? to + 1 : to, 0, moved);
          await Store.putList(l);
          this.renderLists();
        });
      });

      // 展开的书签子列表：点击跳播、右键编辑、×删除
      $$('.c2p-bms', box).forEach((sub) => {
        const it = l.items.find((x) => x.id === sub.dataset.for);
        if (!it) return;
        $$('.c2p-bms-row', sub).forEach((el) => {
          const b = (it.bookmarks || []).find((x) => x.id === el.dataset.bm);
          if (!b) return;

          el.addEventListener('click', async (e) => {
            if (e.target.classList.contains('c2p-bms-x')) return;
            if (Player.item === it && Player.el) {
              Player.seek(b.t);
              Toast.show('跳到 ' + fmtTime(b.t));
            } else {
              await this.playItem(it, b.t);
              Toast.show('切到「' + (it.alias || it.title || it.rel) + '」' + fmtTime(b.t));
            }
          });

          el.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            BmEditor.show({
              b,
              item: it,
              list: l,
              anchorEl: el,
              onDone: () => {
                this.renderLists();
                if (Player.item === it) Player.render();
              }
            });
          });

          $('.c2p-bms-x', el).addEventListener('click', async (e) => {
            e.stopPropagation();
            it.bookmarks = (it.bookmarks || []).filter((x) => x.id !== b.id);
            await Store.putList(l);
            this.renderLists();
            if (Player.item === it) Player.render();
            if (PlayerView.isOpen && PlayerView.item === it) PlayerView.paintMarks();
          });
        });
      });
    },

    // 书签已并入列表条目（renderLists 的展开区），保留空实现兼容旧调用点
    renderMarks() { this.renderLists(); },
  };
}