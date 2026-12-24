// 抽屉外壳的事件绑定：抽屉拖拽/缩放、pin、悬浮球、主题切换、快捷键、页签
//
// 从 features/drawer/shell.js 拆出来的方法组：方法体逐字节搬运，
// 通过 Object.assign 合并回原对象（this.xxx 互调语义不变）。
import { $, $$ } from '../../core/utils/dom.js';
import { fmtSize } from '../../core/utils/format.js';
import { clamp, debounce } from '../../core/utils/misc.js';

export function createDrawerBindings(ctx) {
  const { Store, CD2, Toast, BmEditor } = ctx;

  return {
    bind() {
      const r = this.root;

      // 悬浮球：可拖动；拖过一段距离就算移动，松手不触发点击
      const fab = $('.c2p-fab', r);
      let fabMoved = false;

      fab.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        fabMoved = false;

        const sx = e.clientX;
        const sy = e.clientY;
        const rect = fab.getBoundingClientRect();
        const x0 = rect.left;
        const y0 = rect.top;

        const move = (ev) => {
          if (!fabMoved && Math.abs(ev.clientX - sx) < 4 && Math.abs(ev.clientY - sy) < 4) return;
          fabMoved = true;
          fab.style.cursor = 'grabbing';

          const nx = clamp(x0 + ev.clientX - sx, 4, innerWidth - rect.width - 4);
          const ny = clamp(y0 + ev.clientY - sy, 4, innerHeight - rect.height - 4);
          fab.style.left = Math.round(nx) + 'px';
          fab.style.top = Math.round(ny) + 'px';
          fab.style.right = 'auto';
          fab.style.bottom = 'auto';
        };

        const up = () => {
          document.removeEventListener('mousemove', move);
          document.removeEventListener('mouseup', up);
          fab.style.cursor = '';
          if (fabMoved) {
            const r2 = fab.getBoundingClientRect();
            Store.settings.fabPos = { x: Math.round(r2.left), y: Math.round(r2.top) };
            Store.saveSettings();
          }
        };

        document.addEventListener('mousemove', move);
        document.addEventListener('mouseup', up);
      });

      fab.addEventListener('click', () => {
        if (fabMoved) { fabMoved = false; return; }
        this.setOpen(!this.open);
      });
      $('.c2p-x', r).addEventListener('click', () => { this.setOpen(false); Store.settings.pinned = false; Store.saveSettings(); });
      $('.c2p-pin', r).addEventListener('click', () => {
        Store.settings.pinned = !Store.settings.pinned;
        r.classList.toggle('c2p-pinned', Store.settings.pinned);
        Store.saveSettings();
        Toast.show(Store.settings.pinned ? '已钉住' : '已取消钉住');
      });

      $$('.c2p-tabs button', r).forEach((b) => {
        b.addEventListener('click', () => {
          this.tab = b.dataset.tab;
          $$('.c2p-tabs button', r).forEach((x) => x.classList.toggle('on', x === b));
          $$('.c2p-pane', r).forEach((p) => p.classList.toggle('on', p.dataset.pane === this.tab));
          Store.settings.tab = this.tab;
          Store.saveSettings();
          this.renderAll();
        });
      });

      // 列表页
      $('.c2p-new', r).addEventListener('click', async () => {
        const name = prompt('列表名称', '新列表');
        if (!name) return;
        const l = Store.newList(name.trim());
        await Store.putList(l);
        Store.settings.activeListId = l.id;
        await Store.saveSettings();
        this.renderAll();
      });

      $('.c2p-sel', r).addEventListener('change', async (e) => {
        Store.settings.activeListId = e.target.value;
        await Store.saveSettings();
        this.renderLists();
        this.renderMarks();
      });

      $('.c2p-rename', r).addEventListener('click', async () => {
        const l = Store.active;
        if (!l) return;
        const name = prompt('重命名列表', l.name);
        if (!name) return;
        l.name = name.trim();
        await Store.putList(l);
        this.renderAll();
      });

      $('.c2p-del-list', r).addEventListener('click', async () => {
        const l = Store.active;
        if (!l) return;
        if (!confirm('删除列表「' + l.name + '」及其 ' + l.items.length + ' 个条目？')) return;
        await Store.deleteList(l.id);
        this.renderAll();
      });

      // 批量替换
      $('.c2p-replace', r).addEventListener('click', () => this.bulkReplace());
      $('.c2p-add-sel', r).addEventListener('click', () => this.addSelected());
      $('.c2p-bulk-del', r).addEventListener('click', async () => {
        const l = Store.active;
        if (!l) return;
        const sel = $$('.c2p-item.sel', r).map((el) => el.dataset.id);
        if (!sel.length) { Toast.show('先选中条目'); return; }
        if (!confirm('删除选中的 ' + sel.length + ' 个条目？')) return;
        l.items = l.items.filter((it) => !sel.includes(it.id));
        await Store.putList(l);
        this.renderLists();
        this.renderMarks();
      });

      // 导出页（令牌已全自动使用网页登录态，不再有手动入口）

      $$('input[name=c2p-tpl]', r).forEach((inp) => {
        inp.addEventListener('change', () => this.renderExport());
      });
      $('.c2p-dav-base', r).addEventListener('input', debounce((e) => {
        Store.settings.davBase = e.target.value.trim();
        Store.saveSettings();
        this.renderExport();
      }, 400));
      $('.c2p-dav-reset', r).addEventListener('click', () => {
        Store.settings.davBase = CRED_ORIGIN + '/dav';
        Store.saveSettings();
        this.renderExport();
        Toast.show('已改为当前页面地址');
      });
      $('.c2p-check', r).addEventListener('click', () => this.runCheck());
      $('.c2p-export-m3u', r).addEventListener('click', () => this.exportM3U());
      $('.c2p-exp-all', r).addEventListener('click', () => this.exportAll());
      $('.c2p-exp-one', r).addEventListener('click', () => this.exportOne());
      $('.c2p-import-json', r).addEventListener('change', (e) => this.importFile(e));
      $('.c2p-check-all', r).addEventListener('click', () => this.checkAll());
      $('.c2p-clean-bad', r).addEventListener('click', () => this.cleanBad());
      $('.c2p-bm-chapter', r).addEventListener('change', (e) => {
        Store.settings.m3uWithBookmarks = e.target.checked;
        Store.saveSettings();
      });

      // 顶部：内置播放器开关（点列表/书签是否用内置播放器）
      $('.c2p-use-pv', r).checked = !!Store.settings.useBuiltinPlayer;
      $('.c2p-use-pv', r).addEventListener('change', (e) => {
        Store.settings.useBuiltinPlayer = e.target.checked;
        Store.saveSettings();
        // 绿色 ▶ 的显隐跟随勾选；重新装饰文件行
        $$('[data-pl-decorated]', document.body).forEach((el) => {
          delete el.dataset.plDecorated;
          el.classList.remove('c2p-row');
          $$('.c2p-play', el).forEach((b) => b.remove());
          $$('.c2p-play2', el).forEach((b) => b.remove());
          $$('.c2p-add', el).forEach((b) => b.remove());
        });
        CD2.decorateRows();
      });

      // 只看有书签的条目
      $('.c2p-only-bm', r).addEventListener('change', () => this.renderLists());

      // 悬停预览影片信息（仅新版界面；旧版冻结，不提供入口）
      const mpOn = $('.c2p-mp-on', r);
      const mpCfgBtn = $('.c2p-mp-cfg', r);
      const mpPanel = $('.c2p-mp-cfgpanel', r);
      const mpRef = ctx.MoviePreview || null;
      const mpSupported = ctx.getNewUi ? ctx.getNewUi() : true;
      if (!mpSupported) {
        // 旧版界面不支持：连配置入口一起藏掉（开关在面板里）
        if (mpCfgBtn) mpCfgBtn.style.display = 'none';
      } else {
        mpOn.checked = Store.settings.moviePreview !== false;
        mpOn.addEventListener('change', (e) => {
          Store.settings.moviePreview = e.target.checked;
          Store.saveSettings();
          if (!e.target.checked && mpRef) mpRef.hide();
          Toast.show(e.target.checked ? '已开启悬停预览影片信息' : '已关闭悬停预览影片信息');
        });

        const bindNum = (sel, key, min, max, def) => {
          const inp = $(sel, r);
          if (!inp) return;
          inp.value = Store.settings[key];
          inp.addEventListener('change', () => {
            let v = parseInt(inp.value, 10);
            if (!Number.isFinite(v)) v = def;
            v = clamp(v, min, max);
            inp.value = v;
            Store.settings[key] = v;
            Store.saveSettings();
            if (mpRef && key === 'moviePreviewCacheMax' && mpRef.trimCache) mpRef.trimCache();
            if (key === 'moviePreviewCacheMax') refreshMpStats();
          });
        };
        const refreshMpStats = async () => {
          const st = $('.c2p-mp-stats', r);
          if (!st) return;
          if (!mpRef || !mpRef.cacheStats) { st.textContent = '缓存：不可用'; return; }
          try {
            const s = await mpRef.cacheStats();
            st.textContent = '缓存：' + s.count + ' 条' + (s.bytes ? ' / ' + fmtSize(s.bytes) : '') +
              '（上限 ' + Store.settings.moviePreviewCacheMax + ' 条）';
          } catch (e) {
            st.textContent = '缓存：读取失败';
          }
        };
        bindNum('.c2p-mp-delay', 'moviePreviewDelay', 0, 5000, 500);
        bindNum('.c2p-mp-hidedelay', 'moviePreviewHideDelay', 0, 5000, 200);
        bindNum('.c2p-mp-ttl', 'moviePreviewCacheDays', 1, 90, 7);
        bindNum('.c2p-mp-max', 'moviePreviewCacheMax', 10, 5000, 999);

        mpCfgBtn.addEventListener('click', () => {
          const on = !mpPanel.classList.contains('on');
          mpPanel.classList.toggle('on', on);
          mpCfgBtn.classList.toggle('on', on);
          if (on) refreshMpStats();
        });
        $('.c2p-mp-clear', r).addEventListener('click', async () => {
          if (mpRef && mpRef.clearCache) await mpRef.clearCache();
          await refreshMpStats();
          Toast.show('已清空预览缓存');
        });
      }

      // 快捷键（存引用，unmount 时能摘掉）
      this._onDocKey = (e) => {
        const tag = (e.target.tagName || '').toLowerCase();
        if (tag === 'input' || tag === 'textarea' || e.target.isContentEditable) return;
        if ((e.ctrlKey || e.metaKey) && (e.key === 'l' || e.key === 'L')) {
          e.preventDefault();
          this.setOpen(!this.open);
        }
        // Esc：先关抽屉，不再往上交给 CD2 播放器（否则播放器会跟着一起关掉）
        if (e.key === 'Escape' && this.open && !BmEditor.el) {
          e.preventDefault();
          e.stopPropagation();
          this.setOpen(false);
        }
      };
      document.addEventListener('keydown', this._onDocKey);

      // 拖动标题栏移动整个抽屉（独立浮窗，不依赖 CD2 的布局）
      const hd = $('.c2p-hd', r);
      hd.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        if (e.target.closest('button, input, select')) return;
        e.preventDefault();

        const rect = this.drawer.getBoundingClientRect();
        const sx = e.clientX;
        const sy = e.clientY;
        const x0 = rect.left;
        const y0 = rect.top;
        r.classList.add('c2p-resizing');

        const move = (ev) => {
          const nx = clamp(x0 + ev.clientX - sx, 80 - rect.width, innerWidth - 80);
          const ny = clamp(y0 + ev.clientY - sy, 0, innerHeight - 50);
          this.drawer.style.left = Math.round(nx) + 'px';
          this.drawer.style.top = Math.round(ny) + 'px';
        };
        const up = () => {
          document.removeEventListener('mousemove', move);
          document.removeEventListener('mouseup', up);
          r.classList.remove('c2p-resizing');
          this.saveRect();
        };
        document.addEventListener('mousemove', move);
        document.addEventListener('mouseup', up);
      });

      // 双击标题栏复位
      hd.addEventListener('dblclick', (e) => {
        if (e.target.closest('button, input, select')) return;
        Store.settings.drawerRect = null;
        Store.saveSettings();
        this.applyRect();
        Toast.show('已复位位置');
      });

      // 右下角拖拽调整尺寸
      $('.c2p-grip', r).addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();

        const rect = this.drawer.getBoundingClientRect();
        const sx = e.clientX;
        const sy = e.clientY;
        const w0 = rect.width;
        const h0 = rect.height;
        r.classList.add('c2p-resizing');

        const move = (ev) => {
          const nw = clamp(w0 + ev.clientX - sx, 280, innerWidth - rect.left - 8);
          const maxH = Math.min(Math.round(innerHeight * 0.66), innerHeight - rect.top - 8);
          const nh = clamp(h0 + ev.clientY - sy, 200, Math.max(200, maxH));
          this.drawer.style.width = Math.round(nw) + 'px';
          this.drawer.style.height = Math.round(nh) + 'px';
        };
        const up = () => {
          document.removeEventListener('mousemove', move);
          document.removeEventListener('mouseup', up);
          r.classList.remove('c2p-resizing');
          this.saveRect();
        };
        document.addEventListener('mousemove', move);
        document.addEventListener('mouseup', up);
      });

      // 窗口变小后把抽屉拉回可视范围
      this._onResize = debounce(() => {
        if (!this.open) return;
        const rect = this.drawer.getBoundingClientRect();
        if (rect.left > innerWidth - 80 || rect.top > innerHeight - 50 || rect.right < 60) {
          this.applyRect();
        }
      }, 200);
      window.addEventListener('resize', this._onResize);

      // 记住滚动位置
      $('.c2p-body', r).addEventListener('scroll', debounce((e) => {
        Store.settings.scrollTop = e.target.scrollTop;
        Store.saveSettings();
      }, 300));
    },
  };
}
