// 书签编辑面板：播放器刻度右键和书签列表共用（改标题/备注/时间/颜色、删除）
//
// 从原脚本同名对象逐字节搬运；外部依赖（Store 等）由装配层注入。
import { $, $$ } from '../../core/utils/dom.js';
import { fmtTime, esc } from '../../core/utils/format.js';
import { clamp } from '../../core/utils/misc.js';

export function createBookmarkEditor({ Store }) {
  return {
    el: null,
    outside: null,
    onKey: null,
    bindTimer: null,

    show(opts) {
      const b = opts.b;
      const item = opts.item;
      const list = opts.list;

      this.close();

      const pop = document.createElement('div');
      pop.className = 'c2p-bm-editor';
      pop.innerHTML =
        '<div class="c2p-bm-erow">' +
        '<span class="c2p-bm-etime">' + esc(fmtTime(b.t)) + '</span>' +
        '<input class="c2p-bm-elabel" placeholder="标题，如 片头结束" value="' + esc(b.label) + '">' +
        '<button class="c2p-bm-ebtn c2p-bm-save" type="button">存</button>' +
        '<button class="c2p-bm-ebtn c2p-bm-del" type="button">删</button>' +
        '</div>' +
        '<input class="c2p-bm-enote" placeholder="备注（可留空）" value="' + esc(b.note) + '">';

      (document.querySelector('.c2p-root') || document.body).appendChild(pop);
      this.el = pop;

      const rect = opts.anchorEl && opts.anchorEl.getBoundingClientRect
        ? opts.anchorEl.getBoundingClientRect()
        : { left: innerWidth / 2, top: 140 };
      pop.style.left = clamp(rect.left - 40, 8, Math.max(8, innerWidth - 300)) + 'px';
      pop.style.top = Math.max(12, rect.top - 92) + 'px';

      // 左键点编辑框以外的地方 -> 取消（不保存）。不碰右键，避免干扰其他插件
      this.outside = (e) => {
        if (e.button !== 0) return;
        if (this.el && !this.el.contains(e.target)) this.close();
      };
      this.onKey = (e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          this.close();
        }
      };
      // 延迟绑定：否则触发本次弹出的事件自己会把它关掉
      this.bindTimer = setTimeout(() => {
        document.addEventListener('mousedown', this.outside, true);
        document.addEventListener('keydown', this.onKey, true);
      }, 0);

      const label = $('.c2p-bm-elabel', pop);
      const note = $('.c2p-bm-enote', pop);
      label.focus();
      label.select();

      const finish = () => {
        this.close();
        if (opts.onDone) opts.onDone();
      };

      const commit = async () => {
        b.label = label.value.trim() || fmtTime(b.t);
        b.note = note.value.trim();
        if (list) await Store.putList(list);
        finish();
      };

      $('.c2p-bm-save', pop).addEventListener('click', commit);
      label.addEventListener('keydown', (e) => { if (e.key === 'Enter') commit(); });
      note.addEventListener('keydown', (e) => { if (e.key === 'Enter') commit(); });

      $('.c2p-bm-del', pop).addEventListener('click', async () => {
        if (item) {
          item.bookmarks = (item.bookmarks || []).filter((x) => x.id !== b.id);
          if (list) await Store.putList(list);
        }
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
