// 续播提示条：上次看到 mm:ss，「继续」跳过去，「知道了」关掉，9 秒自动消失
//
// 从原脚本同名对象逐字节搬运；外部依赖（Store 等）由装配层注入。
import { $, $$ } from '../../core/utils/dom.js';
import { fmtTime } from '../../core/utils/format.js';

export function createResumeTip() {
  return {
    el: null,
    timer: null,

    show(sec, onGo) {
      this.hide();
      const el = document.createElement('div');
      el.className = 'c2p-resume';
      el.innerHTML = '<span>上次看到 ' + fmtTime(sec) + '</span>' +
        '<button class="c2p-resume-go" type="button">继续</button>' +
        '<button class="c2p-resume-no" type="button">知道了</button>';
      (document.querySelector('.c2p-root') || document.body).appendChild(el);
      this.el = el;
      requestAnimationFrame(() => el.classList.add('on'));

      $('.c2p-resume-go', el).addEventListener('click', () => {
        try { onGo(); } catch (e) { /* 忽略 */ }
        this.hide();
      });
      $('.c2p-resume-no', el).addEventListener('click', () => this.hide());

      this.timer = setTimeout(() => this.hide(), 9000);
    },

    hide() {
      clearTimeout(this.timer);
      if (this.el) { this.el.remove(); this.el = null; }
    }
  };
}
