// 轻提示（Toast）：右下角一条淡入淡出，1.8 秒自动消失
//
// 从原脚本同名对象逐字节搬运；外部依赖（Store 等）由装配层注入。

export function createToast() {
  return {
    el: null,
    timer: null,
    show(msg, ms = 1800) {
      if (!this.el) {
        this.el = document.createElement('div');
        this.el.className = 'c2p-toast';
        document.body.appendChild(this.el);
      }
      this.el.textContent = msg;
      this.el.classList.add('on');
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.el.classList.remove('on'), ms);
    }
  };
}
