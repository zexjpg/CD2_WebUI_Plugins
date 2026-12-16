// 条目编辑面板：别名/备注/地址（默认锁定）/还原
//
// 从原脚本同名对象逐字节搬运；外部依赖（Store 等）由装配层注入。
import { $, $$ } from '../../core/utils/dom.js';
import { esc } from '../../core/utils/format.js';
import { clamp } from '../../core/utils/misc.js';

export function createItemEditor({ Store }) {
  return {
    el: null,
    outside: null,
    onKey: null,
    bindTimer: null,

    show(opts) {
      const it = opts.item;
      const list = opts.list;
      this.close();

      const fileName = (it.rel || '').split('/').pop();
      const pop = document.createElement('div');
      pop.className = 'c2p-bm-editor c2p-ie';
      pop.innerHTML =
        '<div class="c2p-bm-erow"><span class="c2p-bm-etime">显示名</span>' +
        '<input class="c2p-ie-alias" placeholder="留空 = 用文件名「' + esc(fileName) + '」" value="' + esc(it.alias || '') + '"></div>' +
        '<input class="c2p-bm-enote c2p-ie-note" placeholder="备注（可留空）" value="' + esc(it.note || '') + '">' +
        '<div class="c2p-ie-addr-row">' +
        '<label class="c2p-ie-lock"><input type="checkbox" class="c2p-ie-unlock"> 解锁修改地址</label>' +
        '</div>' +
        '<input class="c2p-bm-enote c2p-ie-addr" spellcheck="false" readonly value="' + esc(it.mount + it.rel) + '">' +
        '<div class="c2p-ie-btnrow">' +
        '<button class="c2p-bm-ebtn c2p-bm-save" type="button">保存</button>' +
        '<button class="c2p-bm-ebtn c2p-bm-del" type="button">还原</button>' +
        '</div>';

      (document.querySelector('.c2p-root') || document.body).appendChild(pop);
      this.el = pop;

      const rect = opts.anchorEl && opts.anchorEl.getBoundingClientRect
        ? opts.anchorEl.getBoundingClientRect()
        : { left: innerWidth / 2, top: 140 };
      pop.style.left = clamp(rect.left - 60, 8, Math.max(8, innerWidth - 320)) + 'px';
      pop.style.top = Math.max(12, rect.top - 150) + 'px';

      this.outside = (e) => {
        if (e.button !== 0) return;
        if (this.el && !this.el.contains(e.target)) this.close();
      };
      this.onKey = (e) => {
        if (e.key === 'Escape') { e.stopPropagation(); this.close(); }
      };
      this.bindTimer = setTimeout(() => {
        document.addEventListener('mousedown', this.outside, true);
        document.addEventListener('keydown', this.onKey, true);
      }, 0);

      const alias = $('.c2p-ie-alias', pop);
      const note = $('.c2p-ie-note', pop);
      const addr = $('.c2p-ie-addr', pop);
      const unlock = $('.c2p-ie-unlock', pop);
      const origFull = it.mount + it.rel;
      alias.focus();
      alias.select();

      // 解锁后地址可编辑；保存时把输入框的完整路径拆回 mount + rel
      unlock.addEventListener('change', () => {
        addr.readOnly = !unlock.checked;
        addr.classList.toggle('c2p-ie-addr-open', unlock.checked);
        if (unlock.checked) addr.focus();
      });

      const finish = () => {
        this.close();
        if (opts.onDone) opts.onDone();
      };

      const commit = async () => {
        it.alias = alias.value.trim();
        it.note = note.value.trim();
        if (unlock.checked) {
          const full = addr.value.trim().replace(/\/+$/, '');
          if (full && full.startsWith('/') && full !== origFull) {
            const i = full.lastIndexOf('/');
            const newMount = '/' + full.slice(1).split('/')[0];
            it.mount = newMount || '/';
            it.rel = full.slice(it.mount.length) || '/';
            it.checkState = ''; // 地址变了，有效性待重新检测
          }
        }
        if (list) await Store.putList(list);
        finish();
      };

      $('.c2p-bm-save', pop).addEventListener('click', commit);
      alias.addEventListener('keydown', (e) => { if (e.key === 'Enter') commit(); });
      note.addEventListener('keydown', (e) => { if (e.key === 'Enter') commit(); });

      // 还原：清空自定义名/备注（地址不动——那是要解锁才改的）
      $('.c2p-bm-del', pop).addEventListener('click', async () => {
        it.alias = '';
        it.note = '';
        if (list) await Store.putList(list);
        finish();
      });
    },

    close() {
      clearTimeout(this.bindTimer);
      if (this.outside) {
        document.removeEventListener('mousedown', this.outside, true);
        this.outside = null;
      }
      if (this.onKey) {
        document.removeEventListener('keydown', this.onKey, true);
        this.onKey = null;
      }
      if (this.el) { this.el.remove(); this.el = null; }
    }
  };
}
