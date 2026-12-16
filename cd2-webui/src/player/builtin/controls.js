// 自建播放器（控制条绘制）：播放/暂停、音量、进度条、时间、书签刻度、快捷键、±10s 长按
//
// 原脚本 PlayerView 对象的一个方法组，方法体逐字节搬运；装配时与另一组
// Object.assign 合并成 PlayerView，方法间 this.xxx 互调语义不变。
import { fmtTime } from '../../core/utils/format.js';
import { clamp, uid } from '../../core/utils/misc.js';
import { $ } from '../../core/utils/dom.js';
import { joinMount } from '../../core/utils/path.js';

export function createBuiltinControls(ctx) {
  const { Store, Toast, UI, BmEditor, joinMount } = ctx;
  return {
    // 音量图标档位：0=静音（斜线），1/2/3=波纹一条/两条半/两条全显
    paintVolIcon() {
      const box = this.el && $('.c2p-pv-volbox', this.el);
      if (!box || !this.video) return;
      const v0 = this.video.volume;
      box.dataset.v = v0 === 0 ? '0' : v0 < 0.33 ? '1' : v0 < 0.66 ? '2' : '3';
    },

    // 音量柱状图闪现 1.2 秒（滚轮/滑条调音量时的反馈；hover 也会常显）
    flashVolbar() {
      const box = this.el && $('.c2p-pv-volbox', this.el);
      if (!box) return;
      box.classList.add('flash');
      clearTimeout(this._volFlash);
      this._volFlash = setTimeout(() => box.classList.remove('flash'), 1200);
    },

    // 拖动预览：填充条指到比例 p，时间显示目标值（橙色高亮），视频不实际跳
    paintScrub(p) {
      if (!this.video) return;
      $('.c2p-pv-prog', this.el).style.width = (p * 100) + '%';
      const track = $('.c2p-pv-track', this.el);
      if (track) track.style.setProperty('--c2p-scrub-x', (p * 100) + '%');
      const d = this.video.duration || 0;
      const t = $('.c2p-pv-time', this.el);
      t.textContent = fmtTime(p * d) + ' / ' + fmtTime(d);
      t.classList.add('scrubbing');
    },

    paintTime() {
      if (this._scrubbing) return; // 拖动预览中，不被 timeupdate 覆盖
      const v = this.video;
      const d = v.duration || 0;
      const t = $('.c2p-pv-time', this.el);
      t.textContent = fmtTime(v.currentTime) + ' / ' + fmtTime(d);
      t.classList.remove('scrubbing');
      $('.c2p-pv-prog', this.el).style.width = (d ? clamp(v.currentTime / d, 0, 1) * 100 : 0) + '%';
      const track = $('.c2p-pv-track', this.el);
      if (track) track.style.setProperty('--c2p-scrub-x', (d ? clamp(v.currentTime / d, 0, 1) * 100 : 0) + '%');

      const now = Date.now();
      if (this.item && now - this.saveTick > 5000) {
        this.saveTick = now;
        this.item.progress = Math.floor(v.currentTime || 0);
        this.item.duration = Math.round(d || 0);
        if (this.list) Store.putList(this.list);
      }
    },

    paintBuf() {
      const v = this.video;
      const d = v.duration || 0;
      if (!d || !v.buffered.length) return;
      const end = v.buffered.end(v.buffered.length - 1);
      $('.c2p-pv-buf', this.el).style.width = clamp(end / d, 0, 1) * 100 + '%';
    },

    paintMarks() {
      const box = $('.c2p-pv-marks', this.el);
      if (!box) return;
      box.innerHTML = '';
      if (!this.item) return;

      const dur = this.video.duration || this.item.duration || 0;
      (this.item.bookmarks || []).forEach((b) => {
        const el = document.createElement('i');
        el.className = 'c2p-pv-mark';
        el.style.left = (dur ? clamp(b.t / dur, 0, 1) * 100 : 0) + '%';
        el.title = fmtTime(b.t) + (b.label ? '  ' + b.label : '') + (b.note ? '  · ' + b.note : '');
        el.addEventListener('mousedown', (e) => e.stopPropagation());
        el.addEventListener('click', (e) => {
          e.stopPropagation();
          this.video.currentTime = b.t;
        });
        // 右键直接改这条书签
        el.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          e.stopPropagation();
          BmEditor.show({
            b,
            item: this.item,
            list: this.list,
            anchorEl: el,
            onDone: () => { this.paintMarks(); UI.renderMarks(); UI.renderLists(); }
          });
        });
        box.appendChild(el);
      });
    },

    toggle() {
      if (this.video.paused) this.video.play().catch(() => {});
      else this.video.pause();
    },

    seekBy(s) {
      if (!this.video.duration) return;
      this.video.currentTime = clamp(this.video.currentTime + s, 0, this.video.duration);
      Toast.show((s > 0 ? '快进 ' : '快退 ') + Math.abs(s) + ' 秒', 900);
    },

    step(dir) {
      const next = this.index + dir;
      if (!this.list || next < 0 || next >= this.list.items.length) {
        Toast.show(dir > 0 ? '已经是最后一个' : '已经是第一个');
        return;
      }
      this.saveProgress();
      this.load(next);
    },

    jump(dir) {
      const marks = (this.item && this.item.bookmarks ? this.item.bookmarks.slice() : [])
        .sort((a, b) => a.t - b.t);
      if (!marks.length) { Toast.show('这一集还没有书签'); return; }

      const cur = this.video.currentTime;
      const t = dir > 0
        ? marks.find((b) => b.t > cur + 1)
        : marks.slice().reverse().find((b) => b.t < cur - 1);
      if (t) this.video.currentTime = t.t;
    },

    addMark() {
      if (!this.item) { Toast.show('当前没有可加书签的视频'); return; }

      // 单文件临时播放时：先把条目并入当前选中的列表，再往那上面打书签
      if (this.list && this.list.id === '__single') {
        const target = Store.active;
        if (!target) {
          Toast.show('请先在「列表」页选一个列表');
          return;
        }

        const full = joinMount(this.item.mount, this.item.rel);
        let hit = target.items.find((x) => joinMount(x.mount, x.rel) === full);

        if (!hit) {
          hit = {
            id: uid(),
            mount: this.item.mount,
            rel: this.item.rel,
            title: this.item.title,
            size: this.item.size || 0,
            duration: this.video.duration || 0,
            progress: Math.floor(this.video.currentTime || 0),
            bookmarks: (this.item.bookmarks || []).slice()
          };
          target.items.push(hit);
          Toast.show('已加入「' + target.name + '」', 1400);
        } else {
          // 列表里已经有了：把临时书签并过去，按秒去重
          hit.bookmarks = hit.bookmarks || [];
          const have = new Set(hit.bookmarks.map((x) => Math.round(x.t)));
          (this.item.bookmarks || []).forEach((x) => {
            if (!have.has(Math.round(x.t))) hit.bookmarks.push(x);
          });
        }

        Store.putList(target);
        this.list = target;
        this.item = hit;
        this.index = Math.max(0, target.items.indexOf(hit));
        UI.renderLists();
      }

      const t = Math.floor(this.video.currentTime || 0);
      const b = { id: uid(), t, label: fmtTime(t), note: '', color: '' };
      this.item.bookmarks = this.item.bookmarks || [];
      this.item.bookmarks.push(b);
      if (this.list) Store.putList(this.list);
      this.paintMarks();
      UI.renderMarks();
      Toast.show('已加书签 ' + fmtTime(t));
    },

    wake() {
      if (!this.el) return;
      this.el.classList.remove('c2p-pv-idle');
      clearTimeout(this.hideTimer);
      this.hideTimer = setTimeout(() => {
        if (this.isOpen && !this.video.paused) this.el.classList.add('c2p-pv-idle');
      }, 3000);
    }
  };
}