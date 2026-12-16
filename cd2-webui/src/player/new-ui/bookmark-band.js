// 新版播放器的书签带（原 Player）。
//
// 书签刻度压在 CD2 自己的进度条轨道上，控制条自动隐藏时跟着一起隐藏；
// 「＋书签」放在时间显示右侧的空位；鼠标贴近进度条时冒出「+ 时间」快捷打点。
import { $, $$ } from '../../core/utils/dom.js';
import { fmtTime } from '../../core/utils/format.js';
import { clamp, uid } from '../../core/utils/misc.js';
import { joinMount } from '../../core/utils/path.js';
import { addBookmarkAt, editBookmark, findJumpTarget } from '../bookmark-overlay.js';
import { SEL } from '../../cd2/selectors.js';
import { createNewUiBandView } from './band-view.js';
/**
 * @param {object} deps
 * @param {object} deps.np 新版播放器门面（player/new-ui/facade.js）
 * @param {object} deps.store
 * @param {object} deps.cd2 页面适配（cd2/page.js）
 * @param {object} deps.toast
 * @param {object} deps.ui 抽屉 UI（renderMarks / renderLists）
 * @param {object} deps.bmEditor
 * @param {object} deps.resumeTip
 * @param {{ isOpen: boolean }} deps.playerView 自建播放器（开着时不吃快捷键）
 */
export function createNewUiBookmarkBand({ np, store, cd2, toast, ui, bmEditor, resumeTip, playerView }) {
  const ctx = { np, store, cd2, toast, ui, bmEditor, resumeTip, playerView };
  return Object.assign(createNewUiBandView(ctx), {
    ctx() {
      const self = this;
      return {
        get item() { return self.item; },
        get list() { return self.list; },
        store,
        toast,
        ui,
        bmEditor,
        autoRegister: () => this.autoRegister(),
        render: () => this.render()
      };
    },

    // 每 300ms 认一次播放器：开着就接上，换了文件就重新绑定书签，关了就收尾
    watch() {
      const el = np.find();
      if (!el) {
        if (this.el) this.detach();
        return;
      }
      if (el !== this.el) this.attach(el);
      else np.refresh();

      this.syncItem();
      this.position();
      this.renderHead();
      this.trackProgress();
      np.fixPlacesTick(); // 直链换片后接管 CD2 的「记住播放位置」

      // 时长从无到有（或换片变化）时重渲染刻度：刚打开时时长还是 0，
      // 书签位置全部算成 0% 挤在左端，看起来就像没有标记
      const dur = np.duration();
      if (dur > 0 && this._renderedDur !== dur) {
        this._renderedDur = dur;
        this.render();
      }

      if (!this.resumed && np.duration() > 0) {
        this.resumed = true;
        this.maybeResume();
      }
    },

    attach(el) {
      this.detach();
      this.el = el;
      np.bind(el);
      this.build();
      this.bind();
    },

    detach() {
      this.saveProgress();
      np.restorePlaces(); // 恢复被直链换片污染的 CD2「记住播放位置」
      if (this.bar) this.bar.remove();
      if (this.pbtn) this.pbtn.remove();
      if (this.qbtn) this.qbtn.remove();
      if (this.onMove) document.removeEventListener('mousemove', this.onMove);
      if (this.onKey) document.removeEventListener('keydown', this.onKey, true);

      this.bar = this.pbtn = this.qbtn = this.head = null;
      this.onMove = this.onKey = null;
      this.el = this.item = this.list = null;
      this.key = '';
      this.geo = null;
      this.shown = false;
      this.resumed = false;
      this.progTick = 0;
      np.el = np.seekBar = np.chrome = np.dec = np.video = null;
      np._flowAt = 0;
    },

    // 换片后重新找当前视频对应的列表条目
    syncItem() {
      const key = np.path() || ('title:' + np.title());
      if (key === this.key) return;
      this.key = key;
      this.resumed = false;
      this.resolve();
      this.render();
    },

    resolve() {
      const full = np.path();
      const name = (full || np.title()).split('/').pop();
      const all = store.allItems();

      let hit = null;
      // 1) 直链里的路径能对上（最准）
      if (full) hit = all.find((p) => joinMount(p.item.mount, p.item.rel) === full) || null;
      // 2) 退而求其次：按文件名找
      if (!hit && name) {
        hit = all.find((p) => String(p.item.rel || '').split('/').pop() === name) || null;
      }

      this.item = hit ? hit.item : null;
      this.list = hit ? hit.list : null;
    },

    // 记录观看进度，存在 IndexedDB（浏览器本地）
    saveProgress() {
      const d = np.duration();
      if (!this.item || !this.list || !d) return;
      const cur = np.now();
      // 看到最后 60 秒内就算看完，清掉进度
      this.item.progress = cur > d - 60 ? 0 : Math.floor(cur);
      this.item.duration = Math.round(d);
      store.putList(this.list);
    },

    trackProgress() {
      const now = Date.now();
      if (now - this.progTick < 5000) return;
      this.progTick = now;
      this.saveProgress();
    },

    maybeResume() {
      if (!this.item) return;
      const p = this.item.progress || 0;
      if (p > 60 && np.now() < 20) {
        resumeTip.show(p, () => this.seek(p));
      }
    },

    // 光标贴近进度条：冒出「+ 时间」，并把控制条叫醒
    hover(x, y) {
      const q = this.qbtn;
      if (!q) return;
      // 控制条刚从隐藏里出来、还没轮到下一次轮询时，先就地量一次位置
      if (!this.geo) this.position();
      const g = this.geo;
      if (!g) { this.hideQuick(); return; }

      const on = q.classList.contains('on');
      if (on) {
        const qr = q.getBoundingClientRect();
        if (x >= qr.left && x <= qr.right && y >= qr.top && y <= qr.bottom) {
          np.wake(x, y);
          return;
        }
      }
      if (!this.shown || x < g.left - 8 || x > g.right + 8 || y < g.top - 26 || y > g.top + 16) {
        this.hideQuick();
        return;
      }

      const t = this.timeAt(x);
      if (t == null) return;
      np.wake(x, y);
      this.quickT = t;
      q.textContent = '+ ' + fmtTime(t);
      q.style.left = Math.round(clamp(x, g.left + 44, g.right - 44)) + 'px';
      q.style.top = Math.round(g.top - 36) + 'px';
      q.classList.add('on');
    },

    async seek(t) {
      const d = np.duration();
      if (d) t = clamp(t, 0, Math.max(0, d - 1));
      this.renderHead();
      return np.seek(t);
    },

    // 当前视频不在列表里时，按路径（或目录 + 标题）自动登记一条
    autoRegister() {
      const list = store.active;
      if (!list) return false;

      let full = np.path();
      if (!full) {
        const name = np.title();
        const dir = cd2.getPath();
        if (!name || !dir) return false;
        full = dir.replace(/\/+$/, '') + '/' + name;
      }

      const mount = cd2.mountOf(full);
      const rel = cd2.relOf(full, mount);
      const exist = list.items.find((it) => joinMount(it.mount, it.rel) === full);
      if (exist) {
        this.item = exist;
        this.list = list;
        return true;
      }

      const base = rel.split('/').pop();
      const it = {
        id: uid(),
        mount,
        rel,
        title: base.replace(/\.[a-z0-9]{2,5}$/i, ''),
        size: 0,
        duration: Math.round(np.duration() || 0),
        progress: 0,
        bookmarks: []
      };
      list.items.push(it);
      store.putList(list);
      this.item = it;
      this.list = list;
      ui.renderLists();
      return true;
    },

    add() {
      if (!this.el) return;
      this.addAt(Math.floor(np.now()));
    },

    // 在指定时间点加书签；当前视频不在列表里时先自动登记
    addAt(t) {
      addBookmarkAt(this.ctx(), t);
    },

    // 就地编辑书签（委托给通用面板）
    edit(b, anchorEl) {
      editBookmark(this.ctx(), b, anchorEl);
    },

    jump(dir) {
      const marks = this.marks().slice().sort((a, b) => a.t - b.t);
      if (!marks.length) { toast.show('这一集还没有书签'); return; }
      const target = findJumpTarget(marks, np.now(), dir);
      if (target) this.seek(target.t);
      else toast.show(dir > 0 ? '后面没有书签了' : '前面没有书签了');
    }
  });
}