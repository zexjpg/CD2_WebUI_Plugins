// 新版书签带的 DOM 构建与渲染：刻度、进度头、＋书签按钮、快捷打点、拖动微调
//
// 从 player/new-ui/bookmark-band.js 拆出来的方法组：方法体逐字节搬运，
// 通过 Object.assign 合并回原对象（this.xxx 互调语义不变）。
import { $, $$ } from '../../core/utils/dom.js';
import { fmtTime } from '../../core/utils/format.js';
import { clamp } from '../../core/utils/misc.js';
import { SEL } from '../../cd2/selectors.js';
export function createNewUiBandView(ctx) {
  const { np, store, ui, playerView } = ctx;
  return {
    // 每轮轮询对齐一次位置：跟着原生进度条走，控制条隐藏时一起隐藏
    position() {
      const sl = np.seekBar;
      const shown = !!sl && np.chromeShown();
      this.shown = shown;
      if (!shown || !this.bar) {
        this.hideChrome();
        return;
      }

      const r = sl.getBoundingClientRect();
      if (r.width < 60 || r.height < 4) {
        this.hideChrome();
        return;
      }

      // .pl-seek 是 28px 高的触摸区，轨道 .pl-rail 是其中居中的 4px
      const railTop = r.top + (r.height - 4) / 2;
      this.geo = { left: r.left, right: r.right, top: railTop };

      const b = this.bar.style;
      b.display = 'block';
      b.left = Math.round(r.left) + 'px';
      b.width = Math.round(r.width) + 'px';
      b.top = Math.round(railTop - 9) + 'px';

      const pb = this.pbtn;
      if (!pb) return;
      const anchor = $(SEL.plTime, np.el) || $(SEL.apTime, np.el) || $(SEL.plTransport, np.el);
      const firstBtn = $(SEL.plToolsFirstBtn, np.el);
      const lim = firstBtn ? firstBtn.getBoundingClientRect().left : innerWidth;
      let x = r.left;
      let y = r.top - 36;
      if (anchor) {
        const a = anchor.getBoundingClientRect();
        if (a.right + 96 < lim) {
          x = a.right + 14;
          y = a.top + a.height / 2 - 13;
        }
      }
      pb.style.display = 'inline-block';
      pb.style.left = Math.round(x) + 'px';
      pb.style.top = Math.round(y) + 'px';
    },

    timeAt(clientX) {
      const g = this.geo;
      const d = np.duration();
      if (!g || !d) return null;
      const p = clamp((clientX - g.left) / (g.right - g.left || 1), 0, 1);
      return p * d;
    },

    build() {
      // 书签带：贴在 CD2 进度条的轨道上。本身不接收指针事件，拖原生进度条不受影响
      const bar = document.createElement('div');
      bar.className = 'c2p-bm-bar';
      bar.innerHTML = '<div class="c2p-bm-head"></div>';
      document.body.appendChild(bar);
      this.bar = bar;
      this.head = $('.c2p-bm-head', bar);

      // ＋书签：时间显示右侧的空位
      const pbtn = document.createElement('button');
      pbtn.className = 'c2p-pbtn';
      pbtn.type = 'button';
      pbtn.textContent = '＋ 书签';
      pbtn.title = '在当前时间打一个书签（快捷键 B）';
      const stop = (e) => e.stopPropagation();
      pbtn.addEventListener('mousedown', stop);
      pbtn.addEventListener('pointerdown', stop);
      pbtn.addEventListener('pointermove', (e) => np.wake(e.clientX, e.clientY));
      pbtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.add();
      });
      document.body.appendChild(pbtn);
      this.pbtn = pbtn;

      // 鼠标贴近进度条时跟着光标出现的快捷打点
      const qbtn = document.createElement('button');
      qbtn.className = 'c2p-bm-quick';
      qbtn.type = 'button';
      qbtn.title = '在这个时间点加书签';
      qbtn.addEventListener('mousedown', stop);
      qbtn.addEventListener('pointermove', (e) => np.wake(e.clientX, e.clientY));
      qbtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (this.quickT != null) this.addAt(this.quickT);
        this.hideQuick();
      });
      document.body.appendChild(qbtn);
      this.qbtn = qbtn;

      this.onMove = (e) => this.hover(e.clientX, e.clientY);
      document.addEventListener('mousemove', this.onMove);
    },

    bind() {
      // 捕获阶段先于 CD2（它挂在 window 上）拿到按键。
      // B 打书签、[ ] 在书签间跳转；不用 N / P，那两个键 CD2 自己留着切上一集 / 下一集
      this.onKey = (e) => {
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        const tag = (e.target.tagName || '').toLowerCase();
        if (tag === 'input' || tag === 'textarea' || e.target.isContentEditable) return;
        if (!this.el || playerView.isOpen) return;

        const k = e.key;
        if (k === 'b' || k === 'B') { e.preventDefault(); this.add(); }
        else if (k === '[') { e.preventDefault(); this.jump(-1); }
        else if (k === ']') { e.preventDefault(); this.jump(1); }
      };
      document.addEventListener('keydown', this.onKey, true);
    },

    hideChrome() {
      this.geo = null;
      if (this.bar) this.bar.style.display = 'none';
      if (this.pbtn) this.pbtn.style.display = 'none';
      this.hideQuick();
    },

    hideQuick() {
      this.quickT = null;
      if (this.qbtn) this.qbtn.classList.remove('on');
    },

    marks() { return (this.item && this.item.bookmarks) ? this.item.bookmarks : []; },

    render() {
      if (!this.bar) return;
      $$('.c2p-bm-mark', this.bar).forEach((m) => m.remove());
      const dur = np.duration();
      this.marks().forEach((b) => {
        const el = document.createElement('div');
        el.className = 'c2p-bm-mark';
        el.style.left = (dur ? clamp(b.t / dur, 0, 1) * 100 : 0) + '%';
        el.title = fmtTime(b.t) + '  ' + (b.label && b.label !== fmtTime(b.t) ? b.label : '') +
          (b.note ? ' · ' + b.note : '');
        el.addEventListener('pointermove', (e) => np.wake(e.clientX, e.clientY));
        el.addEventListener('click', (e) => {
          e.stopPropagation();
          this.seek(b.t);
        });
        el.addEventListener('dblclick', (e) => {
          e.stopPropagation();
          this.edit(b, el);
        });
        el.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          e.stopPropagation();
          this.edit(b, el);
        });
        this.bindDrag(el, b);
        this.bar.appendChild(el);
      });
      this.renderHead();
    },

    renderHead() {
      if (!this.head) return;
      const d = np.duration();
      this.head.style.left = d ? clamp(np.now() / d, 0, 1) * 100 + '%' : '0%';
    },

    // 拖动刻度微调时间
    bindDrag(el, b) {
      el.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        const move = (ev) => {
          const t = this.timeAt(ev.clientX);
          if (t == null) return;
          b.t = Math.floor(t);
          const d = np.duration() || 1;
          el.style.left = clamp(b.t / d, 0, 1) * 100 + '%';
          el.title = fmtTime(b.t);
          np.wake(ev.clientX, ev.clientY);
        };
        const up = async () => {
          document.removeEventListener('mousemove', move);
          document.removeEventListener('mouseup', up);
          if (this.list) await store.putList(this.list);
          this.render();
          ui.renderMarks();
          ui.renderLists();
        };
        document.addEventListener('mousemove', move);
        document.addEventListener('mouseup', up);
      });
    },
  };
}