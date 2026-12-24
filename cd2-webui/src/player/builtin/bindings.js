// 自建播放器的事件绑定：控制条按钮、进度条拖动、音量/倍速/循环/PiP、快捷键、手势、字幕菜单
//
// 从 player/builtin/player.js 拆出来的方法组：方法体逐字节搬运，
// 通过 Object.assign 合并回原对象（this.xxx 互调语义不变）。
import { esc, fmtTime } from '../../core/utils/format.js';
import { clamp } from '../../core/utils/misc.js';
import { $, $$ } from '../../core/utils/dom.js';

export function createBuiltinBindings(ctx) {
  const { Store, Toast, Sub, OnlineSub } = ctx;

  return {
    bind() {
      const el = this.el;
      const v = this.video;

      // 滚轮调进度：每次滚动立即提示最新目标位置「跳转到 XX:XX」（Toast 自动覆盖，
      // 连滑时就是持续更新的效果，停止 ~0.7 秒后消失；前后交替滑也只显示当前位置）
      const seekBy = (sec) => {
        if (!this.video || !this.video.duration) return;
        const t = clamp(this.video.currentTime + sec, 0, Math.max(0, this.video.duration - 0.5));
        if (t === this.video.currentTime) return;
        this.video.currentTime = t;
        Toast.show('跳转到 ' + fmtTime(this.video.currentTime), 700);
      };
      el.addEventListener('wheel', (e) => {
        const dx = e.deltaX, dy = e.deltaY;
        if (!dx && !dy) return;
        e.preventDefault();
        e.stopPropagation();
        if (Math.abs(dx) > Math.abs(dy)) {
          seekBy(dx > 0 ? 10 : -10);
          return;
        }
        // 上下滚 = 音量（上滚增、下滚减）
        if (!this.video) return;
        const nv = clamp(this.video.volume + (dy < 0 ? 0.05 : -0.05), 0, 1);
        this.video.volume = nv;
        Store.settings.volume = nv;
        Store.saveSettings();
        const vol = $('.c2p-pv-vol', el);
        if (vol) vol.value = nv;
        this.paintVolIcon();
        this.flashVolbar();
        Toast.show('音量 ' + Math.round(nv * 100) + '%', 700);
      }, { passive: false });

      $('.c2p-pv-x', el).addEventListener('click', () => this.close());
      $('.c2p-pv-play', el).addEventListener('click', () => this.toggle());
      $('.c2p-pv-addmark', el).addEventListener('click', () => this.addMark());

      const vol = $('.c2p-pv-vol', el);
      vol.value = Store.settings.volume == null ? 1 : Store.settings.volume;
      v.volume = +vol.value;
      this.paintVolIcon();
      vol.addEventListener('input', () => {
        v.volume = +vol.value;
        Store.settings.volume = +vol.value;
        Store.saveSettings();
        this.paintVolIcon();
        this.flashVolbar();
      });

      // 音量图标点击 = 静音 / 恢复
      $('.c2p-pv-volbtn', el).addEventListener('click', () => {
        if (v.volume > 0) {
          this._lastVol = v.volume;
          v.volume = 0;
        } else {
          v.volume = this._lastVol || 1;
        }
        vol.value = v.volume;
        Store.settings.volume = v.volume;
        Store.saveSettings();
        this.paintVolIcon();
        this.flashVolbar();
        Toast.show(v.volume === 0 ? '已静音' : '音量 ' + Math.round(v.volume * 100) + '%', 700);
      });

      // 倍速
      const rateBtn = $('.c2p-pv-rate', el);
      const rates = [1, 1.25, 1.5, 2, 0.75, 0.5];
      v.playbackRate = Store.settings.playbackRate || 1;
      rateBtn.textContent = v.playbackRate + '×';
      rateBtn.addEventListener('click', () => {
        const i = rates.indexOf(v.playbackRate);
        const next = rates[(i + 1) % rates.length];
        v.playbackRate = next;
        Store.settings.playbackRate = next;
        Store.saveSettings();
        rateBtn.textContent = next + '×';
        Toast.show('倍速 ' + next + '×', 900);
      });

      // 循环：关 / 单集 / 列表
      const loopBtn = $('.c2p-pv-loop', el);
      const loopSeq = ['off', 'one', 'all'];
      const loopText = { off: '⟳', one: '⟳1', all: '⟳∞' };
      const paintLoop = () => {
        const m = Store.settings.loopMode || 'off';
        loopBtn.textContent = loopText[m];
        loopBtn.classList.toggle('on', m !== 'off');
      };
      paintLoop();
      loopBtn.addEventListener('click', () => {
        const cur = Store.settings.loopMode || 'off';
        const next = loopSeq[(loopSeq.indexOf(cur) + 1) % 3];
        Store.settings.loopMode = next;
        Store.saveSettings();
        paintLoop();
        Toast.show(next === 'off' ? '不循环' : next === 'one' ? '单集循环' : '列表循环', 900);
      });

      // 画中画
      $('.c2p-pv-pip', el).addEventListener('click', async () => {
        try {
          if (document.pictureInPictureElement) await document.exitPictureInPicture();
          else await v.requestPictureInPicture();
        } catch (e) {
          Toast.show('画中画不可用');
        }
      });

      // 字幕：点击自动匹配同名字幕，右键选字幕（在线搜索 / 目录里挑 / 本地文件）
      const subBtn = $('.c2p-pv-sub', el);
      if (OnlineSub) OnlineSub.setSubButton(subBtn);

      const pickLocalSub = () => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.srt,.vtt,text/plain';
        input.addEventListener('change', async () => {
          const f = input.files && input.files[0];
          if (!f) return;
          try {
            const buf = await f.arrayBuffer();
            Sub.attach(v, Sub.toVtt(Sub.decode(buf)), f.name);
            if (OnlineSub) OnlineSub.off();
            subBtn.classList.add('on');
            Toast.show('已加载 ' + f.name, 1200);
          } catch (err) {
            Toast.show('字幕读取失败');
          }
        });
        input.click();
      };

      subBtn.addEventListener('click', async () => {
        if (Sub.track || (OnlineSub && OnlineSub.isShowing())) {
          Sub.clear();
          if (OnlineSub) OnlineSub.off();
          subBtn.classList.remove('on');
          Toast.show('字幕已关闭', 900);
          return;
        }
        if (!this.item) return;

        try {
          Toast.show('查找同名字幕…', 800);
          const subs = await Sub.findFor(this.item);
          if (!subs.length) {
            Toast.show('没找到同名字幕，右键可载入本地文件', 2000);
            return;
          }
          const text = await Sub.load(this.item, subs[0]);
          Sub.attach(v, Sub.toVtt(text), subs[0].name);
          if (OnlineSub) OnlineSub.off();
          subBtn.classList.add('on');
          Toast.show('已加载 ' + subs[0].name, 1200);
        } catch (err) {
          Toast.show('字幕加载失败：' + err.message, 2000);
        }
      });

      // 右键：在线搜索字幕 / 列出这个文件夹里所有字幕，随便挑
      const closeSubMenu = () => {
        const m = document.querySelector('.c2p-sub-menu');
        if (m) m.remove();
      };

      const openSubMenu = async () => {
        closeSubMenu();
        if (!this.item) return;

        const menu = document.createElement('div');
        menu.className = 'c2p-sub-menu';
        menu.innerHTML = '<div class="c2p-sub-hd">选择字幕</div>' +
          '<div class="c2p-sub-list"><div class="c2p-sub-tip">读取中…</div></div>' +
          '<button class="c2p-sub-online" type="button">在线搜索字幕…</button>' +
          '<button class="c2p-sub-local" type="button">从本地文件…</button>';
        document.body.appendChild(menu);

        const br = subBtn.getBoundingClientRect();
        menu.style.left = Math.max(8, Math.min(br.left - 40, innerWidth - 268)) + 'px';
        menu.style.bottom = Math.max(8, innerHeight - br.top + 10) + 'px';

        const outside = (ev) => {
          if (!menu.contains(ev.target)) {
            closeSubMenu();
            document.removeEventListener('mousedown', outside, true);
          }
        };
        setTimeout(() => document.addEventListener('mousedown', outside, true), 0);

        $('.c2p-sub-online', menu).addEventListener('click', () => {
          closeSubMenu();
          if (OnlineSub) OnlineSub.openPanel(this.item);
        });

        $('.c2p-sub-local', menu).addEventListener('click', () => {
          closeSubMenu();
          pickLocalSub();
        });

        try {
          const subs = await Sub.listAll(this.item);
          const box = $('.c2p-sub-list', menu);
          if (!box) return;
          box.innerHTML = '';

          if (!subs.length) {
            box.innerHTML = '<div class="c2p-sub-tip">这个文件夹里没有字幕文件</div>';
            return;
          }

          subs.forEach((s) => {
            const b = document.createElement('button');
            b.className = 'c2p-sub-item';
            b.type = 'button';
            b.textContent = s.name;
            b.title = s.name;
            b.addEventListener('click', async () => {
              closeSubMenu();
              try {
                Toast.show('加载 ' + s.name + '…', 800);
                const text = await Sub.load(this.item, s);
                Sub.attach(v, Sub.toVtt(text), s.name);
                if (OnlineSub) OnlineSub.off();
                subBtn.classList.add('on');
                Toast.show('已加载 ' + s.name, 1200);
              } catch (err) {
                Toast.show('字幕加载失败：' + err.message, 2000);
              }
            });
            box.appendChild(b);
          });
        } catch (err) {
          const box = $('.c2p-sub-list', menu);
          if (box) box.innerHTML = '<div class="c2p-sub-tip">读取失败：' + esc(err.message) + '</div>';
        }
      };

      subBtn.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        openSubMenu();
      });

      // 双击标题栏：窗口 / 全屏互换
      $('.c2p-pv-hd', el).addEventListener('dblclick', (e) => {
        if (e.target.closest('button')) return;
        const mode = Store.settings.pvMode || 'full';
        if (mode === 'mini') this.setPvMode('window');
        else this.togglePvWindow();
      });

      // 窗口模式下按住画面也能拖动窗口（移动超过 5px 才算拖）
      v.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        if ((Store.settings.pvMode || 'full') !== 'window') return;

        const rect = el.getBoundingClientRect();
        const sx = e.clientX;
        const sy = e.clientY;
        const x0 = rect.left;
        const y0 = rect.top;
        let moved = false;

        const move = (ev) => {
          if (!moved && Math.abs(ev.clientX - sx) < 5 && Math.abs(ev.clientY - sy) < 5) return;
          moved = true;
          el.style.cursor = 'grabbing';
          const nx = clamp(x0 + ev.clientX - sx, 80 - rect.width, innerWidth - 80);
          const ny = clamp(y0 + ev.clientY - sy, 0, innerHeight - 40);
          el.style.left = Math.round(nx) + 'px';
          el.style.top = Math.round(ny) + 'px';
        };
        const up = () => {
          document.removeEventListener('mousemove', move);
          document.removeEventListener('mouseup', up);
          el.style.cursor = '';
          if (moved) {
            const r2 = el.getBoundingClientRect();
            Store.settings.pvRect = {
              x: Math.round(r2.left), y: Math.round(r2.top),
              w: Math.round(r2.width), h: Math.round(r2.height)
            };
            Store.saveSettings();
          }
        };
        document.addEventListener('mousemove', move);
        document.addEventListener('mouseup', up);
      });

      // 双击画面暂停 / 继续
      v.addEventListener('dblclick', () => this.toggle());
      // 快退/快进按钮：两段式。
      // 0~0.5 秒松手 = ±10 秒（图标 >> 不变）；
      // 按住 0.5 秒 = 图标切 >| 且圆环开始走 1 秒；
      // 圆环走满（累计 1.5 秒）= 自动跳上一集/下一集；
      // 0.5~1.5 秒之间松手 = 取消，恢复 >> 图标（不跳集也不 ±10）
      $$('.c2p-pv-seek', el).forEach((btn) => {
        const dir = +btn.dataset.dir || 1;
        let stage1 = null; // 0.5 秒计时（切图标 + 开圆环）
        let stage2 = null; // 1 秒计时（跳集）
        let holding = false;

        const reset = () => {
          clearTimeout(stage1);
          clearTimeout(stage2);
          stage1 = stage2 = null;
          holding = false;
          btn.classList.remove('holding');
        };

        btn.addEventListener('pointerdown', (e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          reset();
          stage1 = setTimeout(() => {
            holding = true;
            btn.classList.add('holding'); // 图标 >> → >|，圆环开始走 1 秒
            stage2 = setTimeout(() => {
              reset();
              btn.classList.add('done');
              setTimeout(() => btn.classList.remove('done'), 400);
              this.step(dir);
            }, 1000);
          }, 500);
        });

        btn.addEventListener('pointerup', () => {
          const shortPress = !!stage1 && !holding; // 0~0.5 秒
          reset();
          if (shortPress) this.seekBy(dir * 10);
          // holding 中松手：取消，恢复 >>（什么都不做）
        });

        btn.addEventListener('pointerleave', reset);
        btn.addEventListener('pointercancel', reset);
      });
      $('.c2p-pv-fs', el).addEventListener('click', () => this.togglePvWindow());
      $('.c2p-pv-win', el).addEventListener('click', () => this.togglePvWindow());
      $('.c2p-pv-op', el).addEventListener('click', () => this.cyclePvOpacity());
      $('.c2p-pv-min', el).addEventListener('click', () => this.setPvMode('mini'));

      // 最小化状态下点标题栏直接恢复成窗口
      $('.c2p-pv-hd', el).addEventListener('click', (e) => {
        if ((Store.settings.pvMode || 'full') !== 'mini') return;
        if (e.target.closest('button')) return;
        this.setPvMode('window');
      });

      // 窗口模式下拖标题栏移动
      $('.c2p-pv-hd', el).addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        if ((Store.settings.pvMode || 'full') !== 'window') return;
        if (e.target.closest('button')) return;
        e.preventDefault();

        const rect = el.getBoundingClientRect();
        const sx = e.clientX;
        const sy = e.clientY;
        const x0 = rect.left;
        const y0 = rect.top;

        const move = (ev) => {
          const nx = clamp(x0 + ev.clientX - sx, 80 - rect.width, innerWidth - 80);
          const ny = clamp(y0 + ev.clientY - sy, 0, innerHeight - 40);
          el.style.left = Math.round(nx) + 'px';
          el.style.top = Math.round(ny) + 'px';
        };
        const up = () => {
          document.removeEventListener('mousemove', move);
          document.removeEventListener('mouseup', up);
          const r2 = el.getBoundingClientRect();
          Store.settings.pvRect = {
            x: Math.round(r2.left), y: Math.round(r2.top),
            w: Math.round(r2.width), h: Math.round(r2.height)
          };
          Store.saveSettings();
        };
        document.addEventListener('mousemove', move);
        document.addEventListener('mouseup', up);
      });

      // 右下角拖拽调整窗口大小
      $('.c2p-pv-grip', el).addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();

        const rect = el.getBoundingClientRect();
        const sx = e.clientX;
        const sy = e.clientY;
        const w0 = rect.width;
        const h0 = rect.height;

        const move = (ev) => {
          const w = clamp(w0 + ev.clientX - sx, 380, innerWidth - rect.left - 8);
          const h = clamp(h0 + ev.clientY - sy, 260, innerHeight - rect.top - 8);
          el.style.width = Math.round(w) + 'px';
          el.style.height = Math.round(h) + 'px';
        };
        const up = () => {
          document.removeEventListener('mousemove', move);
          document.removeEventListener('mouseup', up);
          const r2 = el.getBoundingClientRect();
          Store.settings.pvRect = {
            x: Math.round(r2.left), y: Math.round(r2.top),
            w: Math.round(r2.width), h: Math.round(r2.height)
          };
          Store.saveSettings();
        };
        document.addEventListener('mousemove', move);
        document.addEventListener('mouseup', up);
      });

      const track = $('.c2p-pv-track', el);
      // 进度条：pointer events（鼠标/触屏/触控笔通吃）。拖动时只预览（填充条+时间跟随
      // 手指，视频不实际跳），松手才 seek——网络流实时 seek 会卡顿跳帧。
      // 书签刻度（c2p-pv-mark）自身有点击行为，不触发拖动
      this._scrubbing = false;
      const previewAt = (clientX) => {
        const r = track.getBoundingClientRect();
        return clamp((clientX - r.left) / (r.width || 1), 0, 1);
      };
      track.addEventListener('pointerdown', (e) => {
        if (e.target.classList.contains('c2p-pv-mark')) return;
        if (!v.duration) return;
        e.preventDefault();
        this._scrubbing = true;
        track.classList.add('scrub');
        this.paintScrub(previewAt(e.clientX));
        try { track.setPointerCapture(e.pointerId); } catch (err) { /* 老浏览器不支持就随它 */ }
        const move = (ev) => this.paintScrub(previewAt(ev.clientX));
        const up = (ev) => {
          this._scrubbing = false;
          track.classList.remove('scrub');
          try { track.releasePointerCapture(e.pointerId); } catch (err) { /* 同上 */ }
          track.removeEventListener('pointermove', move);
          track.removeEventListener('pointerup', up);
          track.removeEventListener('pointercancel', up);
          if (v.duration) v.currentTime = previewAt(ev.clientX) * v.duration;
          this.paintTime();
        };
        track.addEventListener('pointermove', move);
        track.addEventListener('pointerup', up);
        track.addEventListener('pointercancel', up);
      });

      v.addEventListener('timeupdate', () => this.paintTime());
      v.addEventListener('progress', () => this.paintBuf());
      v.addEventListener('durationchange', () => { this.paintTime(); this.paintMarks(); });
      v.addEventListener('ended', () => {
        const m = Store.settings.loopMode || 'off';
        if (m === 'one') {
          v.currentTime = 0;
          v.play().catch(() => {});
          return;
        }
        const total = (this.list && this.list.items.length) || 0;
        const next = this.index + 1;
        if (next >= total) {
          if (m === 'all') { this.load(0); return; }
          Toast.show('已是最后一集', 1000);
          return;
        }
        this.step(1);
      });
      v.addEventListener('play', () => el.classList.add('playing'));
      v.addEventListener('pause', () => el.classList.remove('playing'));

      el.addEventListener('mousemove', () => this.wake());
      el.addEventListener('click', () => this.wake());

      this.onKey = (e) => {
        if (!this.isOpen) return;
        const tag = (e.target.tagName || '').toLowerCase();
        if (tag === 'input' || tag === 'textarea' || e.target.isContentEditable) return;

        if (e.key === ' ') { e.preventDefault(); this.toggle(); }
        else if (e.key === 'Escape') { e.preventDefault(); this.close(); }
        else if (e.key === 'b' || e.key === 'B') { e.preventDefault(); this.addMark(); }
        else if (e.key === 'n' || e.key === 'N') { e.preventDefault(); this.jump(1); }
        else if (e.key === 'p' || e.key === 'P') { e.preventDefault(); this.jump(-1); }
        else if (e.key === 'ArrowRight') { e.preventDefault(); this.seekBy(5); }
        else if (e.key === 'ArrowLeft') { e.preventDefault(); this.seekBy(-5); }
      };
      // keydown 的挂/摘交给 open()/close()：关掉播放器后不该还留着一个全局监听
    },
  };
}
