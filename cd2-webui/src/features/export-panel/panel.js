// 导出页：模板选择、WebDAV、预览、检测、导入导出
//
// 这是原脚本 UI 对象里的一个方法组，方法体逐字节搬运，只把外部依赖改成从 ctx 解构。
// 方法之间通过 this.xxx 互调，装配时用 Object.assign 合并成一个 UI 对象，语义不变。

import { $, $$, download } from '../../core/utils/dom.js';
import { fmtTime, safeFile } from '../../core/utils/format.js';
import { uid, clamp, debounce, dateStamp } from '../../core/utils/misc.js';
import { sanitizeSettings } from '../../core/export/json.js';

// 导入文件不可信：书签字段会被渲染进 HTML，统一收成有长度上限的字符串
function normBookmark(b) {
  return {
    id: uid(),
    t: b.t,
    label: String(b.label || fmtTime(b.t)).slice(0, 200),
    note: typeof b.note === 'string' ? b.note.slice(0, 2000) : '',
    color: typeof b.color === 'string' ? b.color.slice(0, 32) : ''
  };
}

// 书签数组只留「对象 + t 为有限数字」的项
function safeBookmarks(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.filter((b) => b && typeof b === 'object' && typeof b.t === 'number' && Number.isFinite(b.t));
}

export function createExportPanel(ctx) {
  const { Store, CD2, Toast, Exporter } = ctx;
  return {
    renderExport() {
      const r = this.root;
      const l = Store.active;
      const tpl = ($('input[name=c2p-tpl]:checked', r) || {}).value || 'dav';

      $('.c2p-dav-base', r).value = Store.settings.davBase;

      // 界面外观
      const theme = Store.settings.uiTheme || 'auto';
      $$('input[name=c2p-ui-theme]', r).forEach((inp) => {
        inp.checked = inp.value === theme;
        inp.addEventListener('change', () => {
          Store.settings.uiTheme = inp.value;
          Store.saveSettings();
          this.applyTheme();
        });
      });
      const op = $('.c2p-ui-opacity', r);
      op.value = clamp(parseFloat(Store.settings.uiOpacity != null ? Store.settings.uiOpacity : 1), 0.2, 1);
      $('.c2p-ui-opacity-val', r).textContent = Math.round(op.value * 100) + '%';
      op.addEventListener('input', debounce(() => {
        Store.settings.uiOpacity = parseFloat(op.value);
        $('.c2p-ui-opacity-val', r).textContent = Math.round(op.value * 100) + '%';
        Store.saveSettings();
        this.applyTheme();
      }, 120));

      // CD2 播放器窗口化：开关已内嵌到播放器右上角（⧉/⛶ 按钮），这里只同步勾选状态显示
      const cd2win = $('.c2p-cd2win', r);
      if (cd2win) cd2win.parentElement.style.display = 'none';
      $('.c2p-dav-row', r).style.display = tpl === 'dav' ? '' : 'none';
      $('.c2p-local-row', r).style.display = tpl === 'local' ? '' : 'none';
      $('.c2p-local-row', r).textContent = Object.entries(Store.settings.mountMap || {})
        .map(([m, p]) => m + '  →  ' + p).join('\n');

      const first = l && l.items[0] ? Exporter.url(l.items[0], tpl, Store.settings) : '';
      $('.c2p-preview', r).textContent = first || '（先在列表里加一个条目）';

      $('.c2p-bm-chapter', r).checked = !!Store.settings.m3uWithBookmarks;
      $('.c2p-bm-chapter-row', r).style.display = tpl === 'dav' || tpl === 'local' ? '' : 'none';

      const info = this.lastCheck;
      $('.c2p-check-result', r).textContent = info ? (info.ok ? '✓ ' : '✗ ') + info.msg : '';
      $('.c2p-check-result', r).className = 'c2p-check-result ' + (info ? (info.ok ? 'ok' : 'bad') : '');
    },

    async runCheck() {
      const r = this.root;
      const tpl = ($('input[name=c2p-tpl]:checked', r) || {}).value || 'dav';
      const l = Store.active;
      if (!l || !l.items.length) { Toast.show('列表是空的'); return; }

      $('.c2p-check', r).disabled = true;
      $('.c2p-check', r).textContent = '检测中…';
      const url = Exporter.url(l.items[0], tpl, Store.settings);
      const res = await Exporter.check(url);
      this.lastCheck = res;
      $('.c2p-check', r).disabled = false;
      $('.c2p-check', r).textContent = '检测首个链接';
      this.renderExport();
    },

    exportM3U() {
      const r = this.root;
      const l = Store.active;
      if (!l || !l.items.length) { Toast.show('列表是空的'); return; }
      const tpl = ($('input[name=c2p-tpl]:checked', r) || {}).value || 'dav';
      const withMarks = $('.c2p-bm-chapter', r).checked;
      const onlyValid = $('.c2p-exp-valid', r).checked;
      const text = Exporter.m3u(l, tpl, Store.settings, withMarks, onlyValid);
      const missing = l.items.filter((it) => !Exporter.url(it, tpl, Store.settings)).length;
      if (missing) Toast.show(missing + ' 个条目无法用当前模板生成地址（已跳过）', 2600);
      if (onlyValid) {
        const bad = l.items.filter((it) => it.checkState === 'bad').length;
        if (bad) Toast.show('已排除 ' + bad + ' 个失效条目', 2600);
      }
      download((l.name || 'playlist') + '-' + tpl + '.m3u', text, 'audio/x-mpegurl;charset=utf-8');
    },

    exportAll() {
      download('cd2pl-全部-' + dateStamp() + '.json', Exporter.pack(Store.lists, true), 'application/json;charset=utf-8');
    },

    exportOne() {
      const l = Store.active;
      if (!l) return;
      download('cd2pl-' + safeFile(l.name) + '-' + dateStamp() + '.json',
        Exporter.pack([l], false), 'application/json;charset=utf-8');
    },

    importFile(e) {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      if (file.size > 5 * 1024 * 1024) {
        Toast.show('导入失败：文件过大（最大 5 MB）', 3000);
        e.target.value = '';
        return;
      }
      const fr = new FileReader();
      fr.onload = () => {
        try {
          const data = Exporter.parse(fr.result);
          this.mergeImport(data.lists, data.settings);
        } catch (err) {
          Toast.show('导入失败：' + (err && err.message ? err.message : '文件无法解析'), 3000);
        }
        e.target.value = '';
      };
      fr.onerror = () => {
        Toast.show('导入失败：读取文件出错', 3000);
        e.target.value = '';
      };
      fr.readAsText(file);
    },

    // 按「挂载点 + 相对路径」合并：同名列表合并、书签按时间点去重、进度不动
    async mergeImport(incoming, settings) {
      let newLists = 0, added = 0, merged = 0;

      for (const src of incoming) {
        if (!src || typeof src !== 'object') continue;
        const name = String(src.name || '导入的列表').trim().slice(0, 200) || '导入的列表';
        let target = Store.lists.find((x) => x.name === name);

        if (!target) {
          target = Store.newList(name);
          Store.lists.push(target);
          newLists++;
        }

        for (const it of src.items) {
          if (!it || typeof it !== 'object' || !it.rel) continue;
          const rel = String(it.rel);
          const mount = typeof it.mount === 'string' && it.mount ? it.mount : '/';
          const exist = target.items.find((x) => x.mount === mount && x.rel === rel);

          if (exist) {
            exist.bookmarks = exist.bookmarks || [];
            const have = new Set(exist.bookmarks.map((b) => b.t));
            for (const b of safeBookmarks(it.bookmarks)) {
              if (have.has(b.t)) continue;
              exist.bookmarks.push(normBookmark(b));
              have.add(b.t);
            }
            if (!exist.title && it.title) exist.title = String(it.title).slice(0, 300);
            merged++;
          } else {
            target.items.push({
              id: uid(),
              mount,
              rel,
              title: it.title ? String(it.title).slice(0, 300) : rel.split('/').pop(),
              size: 0,
              duration: Number.isFinite(it.duration) ? Math.round(it.duration) : 0,
              progress: 0,
              bookmarks: safeBookmarks(it.bookmarks).map(normBookmark)
            });
            added++;
          }
        }
      }

      if (settings) {
        const safe = sanitizeSettings(settings, Store.settings);
        for (const k of Object.keys(safe)) Store.settings[k] = safe[k];
      }

      for (const l of Store.lists) await Store.putList(l);
      await Store.saveSettings();
      this.renderAll();
      Toast.show('导入完成：新增 ' + added + ' 条 · 合并 ' + merged + ' 条 · 新列表 ' + newLists, 3600);
    },
  };
}