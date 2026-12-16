// 抽屉外壳：挂载、悬浮球、拖动/缩放、pin、主题、事件绑定
//
// 这是原脚本 UI 对象里的一个方法组，方法体逐字节搬运，只把外部依赖改成从 ctx 解构。
// 方法之间通过 this.xxx 互调，装配时用 Object.assign 合并成一个 UI 对象，语义不变。

import { $, $$ } from '../../core/utils/dom.js';
import { clamp, debounce } from '../../core/utils/misc.js';
import { createDrawerBindings } from './bindings.js';

export function createDrawerShell(ctx) {
  const { Store, CD2, TEMPLATE } = ctx;
  return Object.assign(createDrawerBindings(ctx), {
    mount() {
      const root = document.createElement('div');
      root.className = 'c2p-root';
      root.innerHTML = TEMPLATE;
      document.body.appendChild(root);
      this.root = root;
      this.drawer = $('.c2p-drawer', root);

      this.applyTheme();
      this.themeMo = new MutationObserver(() => this.applyTheme());
      this.themeMo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class'] });

      this.bind();
      this.renderAll();
      this.restoreState();
    },

    // 卸载（目前只有测试/调试会用）：释放主题观察者、全局监听和挂载节点。
    // 正常使用下脚本跟页面同生命周期，不需要调用
    unmount() {
      if (this.themeMo) { this.themeMo.disconnect(); this.themeMo = null; }
      if (this._onDocKey) { document.removeEventListener('keydown', this._onDocKey); this._onDocKey = null; }
      if (this._onResize) { window.removeEventListener('resize', this._onResize); this._onResize = null; }
      if (this.root) { this.root.remove(); this.root = null; }
      this.drawer = null;
      this.open = false;
    },

    // 悬浮球位置：没拖过就走 CSS 默认（右下角），拖过则用绝对坐标
    applyFabPos() {
      const fab = $('.c2p-fab', this.root);
      if (!fab) return;
      const p = Store.settings.fabPos;
      if (!p || typeof p.x !== 'number') return;

      const rect = fab.getBoundingClientRect();
      const w = rect.width || 88;
      const h = rect.height || 34;

      fab.style.left = Math.round(clamp(p.x, 4, Math.max(4, innerWidth - w - 4))) + 'px';
      fab.style.top = Math.round(clamp(p.y, 4, Math.max(4, innerHeight - h - 4))) + 'px';
      fab.style.right = 'auto';
      fab.style.bottom = 'auto';
    },

    // 还原上一次的抽屉状态：位置尺寸、页签、展开与否、滚动位置
    restoreState() {
      const s = Store.settings;

      this.applyRect();
      this.applyFabPos();

      // 书签页签已并入列表条目，旧记录里的 marks 指回列表页
      if (s.tab && s.tab !== this.tab && s.tab !== 'marks') {
        this.tab = s.tab;
        $$('.c2p-tabs button', this.root).forEach((b) => b.classList.toggle('on', b.dataset.tab === this.tab));
        $$('.c2p-pane', this.root).forEach((p) => p.classList.toggle('on', p.dataset.pane === this.tab));
      }

      if (s.pinned) this.root.classList.add('c2p-pinned');
      if (s.drawerOpen || s.pinned) this.setOpen(true);

      const body = $('.c2p-body', this.root);
      if (body && s.scrollTop > 0) {
        requestAnimationFrame(() => { body.scrollTop = s.scrollTop; });
      }
    },

    // 抽屉是独立浮窗：默认贴右、最高占屏幕 2/3，内容超出时内部滚动
    applyRect() {
      const saved = Store.settings.drawerRect;
      const vw = innerWidth;
      const vh = innerHeight;
      const maxH = Math.max(240, Math.round(vh * 0.66));

      let w = vw < 720 ? Math.min(vw - 16, 420) : 360;
      let h = Math.min(vh, maxH);
      let x = vw - w;
      let y = 0;

      if (saved && saved.w && saved.h) {
        w = clamp(saved.w, 260, vw - 20);
        h = clamp(saved.h, 200, maxH);
        x = clamp(saved.x, 0, Math.max(0, vw - 80));
        y = clamp(saved.y, 0, Math.max(0, vh - 50));
      }

      this.drawer.style.width = w + 'px';
      this.drawer.style.height = h + 'px';
      this.drawer.style.left = x + 'px';
      this.drawer.style.top = y + 'px';
    },

    saveRect() {
      const r = this.drawer.getBoundingClientRect();
      Store.settings.drawerRect = {
        x: Math.round(r.left),
        y: Math.round(r.top),
        w: Math.round(r.width),
        h: Math.round(r.height)
      };
      Store.saveSettings();
    },

    // 主题应用：settings.uiTheme 三选（auto=跟随 CD2 页面 / light / dark），
    // settings.uiOpacity（0.2~1）控制抽屉背景透明度（只调背景色 alpha，文字保持清晰）。
    // 实现：亮/暗两套预设色值直接写进 .c2p-root 的内联 CSS 变量，压过跟随主题的那套
    applyTheme() {
      if (!this.root) return;
      const pageDark = (document.documentElement.getAttribute('data-theme') || '').toLowerCase() === 'dark' ||
        document.documentElement.classList.contains('dark');
      const mode = Store.settings.uiTheme || 'auto';
      const dark = mode === 'dark' || (mode === 'auto' && pageDark);

      // 两套预设（与 STYLE 里 fallback 的亮/暗变量一致）
      const PAL = dark
        ? { bg: '28,28,30', soft: '44,44,46', fg: '248,249,250', sub: '152,152,159', bd: '56,56,58', hl: '77,171,247' }
        : { bg: '248,249,250', soft: '233,236,239', fg: '33,37,41', sub: '89,95,102', bd: '222,226,230', hl: '13,110,253' };

      const a = clamp(parseFloat(Store.settings.uiOpacity != null ? Store.settings.uiOpacity : 1), 0.2, 1);
      const rgba = (rgb, alpha) => 'rgba(' + rgb + ',' + alpha + ')';
      const st = this.root.style;
      st.setProperty('--c2p-bg', rgba(PAL.bg, a));
      st.setProperty('--c2p-soft', rgba(PAL.soft, Math.min(1, a + 0.15)));
      st.setProperty('--c2p-fg', rgba(PAL.fg, 1));
      st.setProperty('--c2p-sub', rgba(PAL.sub, Math.max(0.55, a)));
      st.setProperty('--c2p-bd', rgba(PAL.bd, Math.max(0.35, a)));
      st.setProperty('--c2p-hl', rgba(PAL.hl, 1));

      this.root.classList.toggle('c2p-dark', dark);
      this.root.classList.toggle('c2p-light', !dark);
    },

    setOpen(v) {
      this.open = v;
      if (v) this.applyRect();
      this.root.classList.toggle('c2p-open', v);
      Store.settings.drawerOpen = v;
      Store.saveSettings();
    },
  });
}
