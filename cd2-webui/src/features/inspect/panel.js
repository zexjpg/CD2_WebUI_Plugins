// 检测与清理：单条检测、全部检测、清理失效、批量替换
//
// 这是原脚本 UI 对象里的一个方法组，方法体逐字节搬运，只把外部依赖改成从 ctx 解构。
// 方法之间通过 this.xxx 互调，装配时用 Object.assign 合并成一个 UI 对象，语义不变。

import { $, $$ } from '../../core/utils/dom.js';
import { joinMount } from '../../core/utils/path.js';

export function createInspectPanel(ctx) {
  const { Store, CD2, Toast } = ctx;
  return {
    /* ---------- 有效性检测：同源 WebDAV HEAD，不需要 API 令牌 ---------- */
    async checkOne(item) {
      const full = joinMount(item.mount, item.rel);
      const path = full.split('/')
        .map((s) => s.replace(/\s/g, '%20').replace(/#/g, '%23').replace(/\?/g, '%3F'))
        .join('/');

      let auth = '';
      const m = String(Store.settings.davBase || '').match(/^https?:\/\/([^@/]+)@/);
      if (m) {
        const cred = m[1].includes(':') ? m[1] : m[1] + ':';
        // 用户名/密码里有中文时 btoa 会抛错：退化成不带头，让服务端返回 401 走「匿名被拒」提示
        try { auth = 'Basic ' + btoa(cred); } catch (e) { auth = ''; }
      }

      try {
        const headers = auth ? { Authorization: auth } : {};
        const r = await fetch('/dav' + path, { method: 'HEAD', headers, cache: 'no-store' });
        if (r.status === 401 || r.status === 403) return 'auth';
        return r.ok ? 'ok' : 'bad';
      } catch (e) {
        return 'unknown';
      }
    },

    async checkAll() {
      const l = Store.active;
      if (!l || !l.items.length) { Toast.show('列表是空的'); return; }

      const btn = $('.c2p-check-all', this.root);
      const info = $('.c2p-check-info', this.root);
      const total = l.items.length;
      const queue = l.items.slice();
      let done = 0, bad = 0, authFail = 0;

      btn.disabled = true;
      btn.textContent = '检测中…';
      if (info) info.textContent = '0 / ' + total;

      const worker = async () => {
        while (queue.length) {
          const it = queue.shift();
          const st = await this.checkOne(it);
          it.checkState = st;
          it.checkedAt = Date.now();
          if (st === 'bad') bad++;
          if (st === 'auth') authFail++;
          done++;
          if (info) info.textContent = done + ' / ' + total;
        }
      };

      await Promise.all([worker(), worker(), worker(), worker()]);
      await Store.putList(l);

      btn.disabled = false;
      btn.textContent = '检测全部';

      if (authFail) {
        if (info) info.textContent = '匿名访问被拒，检测无效';
        Toast.show('WebDAV 匿名访问被拒，先去 CD2 设置里确认匿名是开着的', 3600);
      } else if (info) {
        info.textContent = '正常 ' + (total - bad) + ' · 失效 ' + bad;
      }

      this.renderLists();
    },

    async cleanBad() {
      const l = Store.active;
      if (!l) return;
      const bad = l.items.filter((it) => it.checkState === 'bad');
      if (!bad.length) { Toast.show('没有失效条目'); return; }
      if (!confirm('删除 ' + bad.length + ' 个检测为失效的条目？')) return;

      l.items = l.items.filter((it) => it.checkState !== 'bad');
      await Store.putList(l);
      this.renderLists();
      this.renderMarks();
      Toast.show('已删除 ' + bad.length + ' 个');
    },

    async bulkReplace() {
      const r = this.root;
      const l = Store.active;
      if (!l) return;
      const from = $('.c2p-find', r).value;
      const to = $('.c2p-repl', r).value;
      if (!from) { Toast.show('填要替换的前缀'); return; }

      const sel = $$('.c2p-item.sel', r).map((el) => el.dataset.id);
      const targets = sel.length ? l.items.filter((it) => sel.includes(it.id)) : l.items;
      let n = 0;

      targets.forEach((it) => {
        const full = it.mount + it.rel;
        if (!full.includes(from)) return;
        const next = full.split(from).join(to);
        const mount = CD2.mountOf(next);
        it.mount = mount;
        it.rel = CD2.relOf(next, mount);
        n++;
      });

      if (!n) { Toast.show('没有条目命中「' + from + '」'); return; }
      await Store.putList(l);
      this.renderLists();
      Toast.show('已替换 ' + n + ' 个条目');
    }
  };
}