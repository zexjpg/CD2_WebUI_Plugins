// 抽屉 UI 的 HTML 模板（原脚本 TEMPLATE，纯字符串，无插值）。
// 保持与基线逐字符一致：DOM 结构是样式和事件绑定的契约，改动前先跑真机回归。

export const DRAWER_TEMPLATE = `
<button class="c2p-fab" type="button" title="播放列表与书签（Ctrl+L）｜可拖动">📕 书签</button>
<aside class="c2p-drawer">
  <div class="c2p-grip" title="拖动调整大小"></div>
  <header class="c2p-hd">
    <span class="c2p-title">播放列表</span>
    <button class="c2p-pin" type="button" title="钉住">钉</button>
    <button class="c2p-x" type="button" title="关闭">×</button>
  </header>
  <label class="c2p-topbar" title="勾选：点列表/书签用内置播放器（脚本自带的简易播放器，直接拉起、不刷新页面，跨目录也一样；浏览器放不了的格式不支持）。
不勾：交给 CD2 自带播放器（支持全部格式和字幕/音轨），换目录时地址栏会跟着走，方便看文件在哪个目录；新版界面播放器开着时还能跨目录直接换片不刷新。

令牌全自动使用网页登录状态，无需配置任何东西。文件行上绿色 ▶ = 内置播放器，蓝色 ⏵ = CD2 播放器，两者书签通用。">
    <input type="checkbox" class="c2p-use-pv"> 点击列表/书签用<b>内置播放器</b>
  </label>
  <div class="c2p-tabs">
    <button data-tab="lists" class="on" type="button">列表</button>
    <button data-tab="export" type="button">导出</button>
  </div>
  <div class="c2p-body">

    <section class="c2p-pane on" data-pane="lists">
      <div class="c2p-listpick">
        <select class="c2p-sel"></select>
        <button class="c2p-new" type="button" title="新建列表">＋</button>
        <button class="c2p-rename" type="button" title="重命名">改</button>
        <button class="c2p-del-list" type="button" title="删除列表">删</button>
      </div>
      <label class="c2p-only-bm-row" title="只显示带书签的条目">
        <input type="checkbox" class="c2p-only-bm"> 只看有书签的
      </label>
      <div class="c2p-items"></div>
      <div class="c2p-bulk">
        <div class="c2p-bulk-row">
          <input class="c2p-find" placeholder="原前缀，如 /115网盘">
          <input class="c2p-repl" placeholder="替换为">
          <button class="c2p-replace" type="button">替换</button>
        </div>
        <div class="c2p-bulk-row">
          <button class="c2p-add-sel" type="button">加入勾选的文件</button>
          <button class="c2p-bulk-del" type="button">删除选中</button>
        </div>
        <div class="c2p-bulk-row">
          <button class="c2p-check-all" type="button">检测全部</button>
          <button class="c2p-clean-bad" type="button">清理失效</button>
          <span class="c2p-check-info"></span>
        </div>
        <div class="c2p-bulk-row">
          <span class="c2p-hint">勾选条目可批量操作；未勾选时替换作用于全部</span>
        </div>
      </div>
    </section>

    <section class="c2p-pane" data-pane="export">
      <div class="c2p-field">
        <label class="c2p-lbl">界面外观</label>
        <div class="c2p-btnrow" style="margin-bottom:6px">
          <label class="c2p-tpl"><input type="radio" name="c2p-ui-theme" value="auto" checked> 跟随 CD2</label>
          <label class="c2p-tpl"><input type="radio" name="c2p-ui-theme" value="light"> 亮色</label>
          <label class="c2p-tpl"><input type="radio" name="c2p-ui-theme" value="dark"> 暗色</label>
        </div>
        <div class="c2p-bulk-row" style="margin-bottom:0">
          <span style="white-space:nowrap;font-size:12px;color:var(--c2p-sub)">透明度</span>
          <input type="range" class="c2p-ui-opacity" min="0.2" max="1" step="0.05" style="flex:1">
          <span class="c2p-ui-opacity-val" style="font-size:11px;color:var(--c2p-sub);width:34px;text-align:right">100%</span>
        </div>
        <div class="c2p-tip">改的是本抽屉的外观（背景/文字/边框），立即生效；文字不跟着变透明，始终可读。</div>
      </div>
      <div class="c2p-field">
        <label class="c2p-tpl"><input type="radio" name="c2p-tpl" value="dav" checked> 局域网 WebDAV（MX / VLC / PotPlayer）</label>
        <label class="c2p-tpl"><input type="radio" name="c2p-tpl" value="local"> 本机挂载路径</label>
      </div>
      <div class="c2p-field c2p-dav-row">
        <label class="c2p-lbl">WebDAV 根地址</label>
        <input class="c2p-dav-base" spellcheck="false">
        <div class="c2p-btnrow" style="margin-top:6px">
          <button class="c2p-dav-reset" type="button">用当前页面地址</button>
        </div>
        <div class="c2p-tip">手机播放要把 localhost 换成局域网 IP，端口与本页一致。</div>
      </div>
      <div class="c2p-field c2p-local-row"></div>
      <div class="c2p-field">
        <label class="c2p-lbl">首条预览</label>
        <div class="c2p-preview"></div>
      </div>
      <div class="c2p-field">
        <button class="c2p-check" type="button">检测首个链接</button>
        <div class="c2p-check-result"></div>
      </div>
      <div class="c2p-field c2p-bm-chapter-row">
        <label class="c2p-cb"><input type="checkbox" class="c2p-bm-chapter"> 把书签导出成 VLC 章节（#EXTVLCOPT:start-time）</label>
      </div>
      <div class="c2p-field">
        <label class="c2p-cb"><input type="checkbox" class="c2p-exp-valid"> 导出 m3u 时只包含检测有效的条目</label>
      </div>
      <div class="c2p-field">
        <label class="c2p-lbl">播放列表文件</label>
        <button class="c2p-export-m3u" type="button">导出 m3u</button>
      </div>
      <div class="c2p-field">
        <label class="c2p-lbl">数据备份 · 可跨机器迁移</label>
        <button class="c2p-exp-all" type="button">导出全部</button>
        <button class="c2p-exp-one" type="button">导出此列表</button>
        <label class="c2p-import"><input type="file" class="c2p-import-json" accept=".json" hidden>导入…</label>
        <div class="c2p-tip">同名列表自动合并，书签按时间点去重，进度不同步，界面设置会一起带过去。令牌不导出。</div>
      </div>
    </section>

  </div>
  <footer class="c2p-ft">
    <span class="c2p-status">读取中…</span>
    <span class="c2p-keys">Ctrl+L · B · [ / ]</span>
  </footer>
</aside>
`;
