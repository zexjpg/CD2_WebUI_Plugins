// 在线字幕面板与状态机：搜索 → 候选 → 试播 → 双语浮层 → 时间偏移 / 校时下载。
// 功能与「115字幕助手 2.0（JAV 播放器版）」对齐；面板与浮层挂在自建播放器根节点内，
// 入口是播放器控制条的 💬 字幕按钮（右键菜单「在线搜索字幕…」）。
// 只适配自建播放器；CD2 原生播放器（wasm/canvas）不涉及。

import { debounce, clamp } from '../../core/utils/misc.js';
import { download } from '../../core/utils/dom.js';
import { MIN_MATCH, similarity, keywordFor, stripExt } from '../../core/subtitle-online/match.js';
import {
  decodeSubtitle, parseSubtitle, shiftedSRT, shiftedASS, formatLines, cueAt, clock
} from '../../core/subtitle-online/parse.js';
import { searchAll } from './sources.js';
import { createSubtitleOverlay } from './overlay.js';

const SUB_DEFAULTS = { zhSize: 30, enSize: 23, bottom: 9, opacity: 0, outline: true, inverted: false };

export function createOnlineSubtitles(ctx) {
  const { Store, Toast, Sub } = ctx;
  const getVideo = ctx.getVideo;
  const getHost = ctx.getHost;

  const st = {
    panel: null,
    keywordEl: null, searchBtn: null, statusEl: null, resultsEl: null,
    enabledCb: null, dragCb: null, offsetEl: null, adjustedCb: null,
    offsetVals: {},
    items: [], active: null, cues: [], raw: null, offset: 0,
    enabled: true, editing: false,
    searchToken: 0, subToken: 0,
    itemId: '', autoKeyword: '', lastAutoKeyword: '',
    message: '打开视频后搜索外部字幕',
    raf: 0, running: false, lastText: null,
    closed: false, subBtn: null
  };

  // Store.init() 会整体替换 Store.settings，所以设置对象要延迟取，不能在构造时缓存引用
  function settings() {
    const s = Store.settings.onlineSub = (Store.settings.onlineSub && typeof Store.settings.onlineSub === 'object')
      ? Store.settings.onlineSub : {};
    for (const k of Object.keys(SUB_DEFAULTS)) if (s[k] === undefined) s[k] = SUB_DEFAULTS[k];
    return s;
  }

  const saveSettings = debounce(() => {
    try { Store.saveSettings(); } catch (e) { /* 存储失败不影响播放 */ }
  }, 250);

  const overlay = createSubtitleOverlay({
    getVideo,
    getHost,
    getSettings: settings,
    save: () => saveSettings()
  });

  // ---------- 状态与按钮联动 ----------

  function isShowing() {
    return !!(st.cues.length && st.enabled && getVideo && getVideo());
  }

  function syncSubBtn() {
    if (st.subBtn) st.subBtn.classList.toggle('on', isShowing());
  }

  function paintStatus() {
    if (st.statusEl) {
      st.statusEl.textContent = st.message;
      st.statusEl.classList.toggle('err', !!st.error);
    }
  }

  function status(msg, error = false) {
    st.message = msg;
    st.error = error;
    paintStatus();
  }

  function setBusy(on) {
    if (st.searchBtn) st.searchBtn.disabled = !!on;
  }

  function forceRepaint() {
    st.lastText = null;
  }

  // ---------- 浮层逐帧刷新 ----------

  function tick() {
    const video = getVideo && getVideo();
    if (!video || !st.cues.length || !st.enabled) {
      overlay.setVisible(false);
      st.lastText = null;
      return false;
    }
    overlay.ensure();
    overlay.place();
    overlay.setVisible(true);
    const value = cueAt(st.cues, (video.currentTime - st.offset) * 1000);
    if (value !== st.lastText) {
      st.lastText = value;
      const [zh, en] = formatLines(value);
      const s = settings();
      overlay.paint(s.inverted ? en : zh, s.inverted ? zh : en);
    }
    return true;
  }

  function startLoop() {
    if (st.running) return;
    st.running = true;
    const step = () => {
      st.raf = 0;
      if (!st.running) return;
      if (!tick()) { st.running = false; syncSubBtn(); return; }
      st.raf = requestAnimationFrame(step);
    };
    st.raf = requestAnimationFrame(step);
  }

  function stopLoop() {
    st.running = false;
    if (st.raf) {
      try { cancelAnimationFrame(st.raf); } catch (e) { /* 忽略 */ }
    }
    st.raf = 0;
  }

  function hideOverlay() {
    stopLoop();
    overlay.setVisible(false);
    st.lastText = null;
    syncSubBtn();
  }

  // 关闭在线字幕显示（本地字幕挂载 / 用户取消勾选时调用；保留已加载的字幕，可再打开）
  function off() {
    st.enabled = false;
    if (st.enabledCb) st.enabledCb.checked = false;
    hideOverlay();
  }

  // ---------- 面板 ----------

  function ensurePanel() {
    const host = getHost && getHost();
    if (!host) return null;
    if (st.panel && st.panel.parentNode === host) return st.panel;
    if (st.panel) st.panel.remove();

    const panel = document.createElement('aside');
    panel.className = 'c2p-os-panel';
    panel.innerHTML =
      '<header class="c2p-os-hd"><strong>在线字幕</strong>' +
      '<button class="c2p-os-close" type="button" title="收起面板（字幕继续显示）">×</button></header>' +
      '<div class="c2p-os-body">' +
      '<div class="c2p-os-lbl">影片名 / 搜索词（识别不准可手动修改）</div>' +
      '<div class="c2p-os-row c2p-os-searchrow">' +
      '<input class="c2p-os-keyword" spellcheck="false" placeholder="输入电影名、剧名或番号">' +
      '<button class="c2p-os-search" type="button">搜索</button></div>' +
      '<div class="c2p-os-status"></div>' +
      '<div class="c2p-os-results"></div>' +
      '<section class="c2p-os-ctrl">' +
      '<div class="c2p-os-row c2p-os-between">' +
      '<label><input type="checkbox" class="c2p-os-enabled" checked>显示外挂字幕</label>' +
      '<label><input type="checkbox" class="c2p-os-dragmode">拖动字幕</label></div>' +
      '<label class="c2p-os-lbl">中文字号 <output class="c2p-os-zhout"></output></label>' +
      '<input type="range" class="c2p-os-zh" min="16" max="64" step="1">' +
      '<label class="c2p-os-lbl">英文字号 <output class="c2p-os-enout"></output></label>' +
      '<input type="range" class="c2p-os-en" min="14" max="52" step="1">' +
      '<label class="c2p-os-lbl">距离画面底部 <output class="c2p-os-bottomout"></output></label>' +
      '<input type="range" class="c2p-os-bottom" min="0" max="65" step="1">' +
      '<label class="c2p-os-lbl">字幕底色透明度 <output class="c2p-os-opout"></output></label>' +
      '<input type="range" class="c2p-os-op" min="0" max="80" step="5">' +
      '<div class="c2p-os-row c2p-os-between">' +
      '<label><input type="checkbox" class="c2p-os-outline">描边阴影</label>' +
      '<label><input type="checkbox" class="c2p-os-inverted">交换中英位置</label></div>' +
      '<div class="c2p-os-row c2p-os-between"><span>字幕时间偏移（秒）</span>' +
      '<input type="number" class="c2p-os-offset" step="0.5" value="0.0"></div>' +
      '<div class="c2p-os-row c2p-os-between">' +
      '<button class="c2p-os-earlier" type="button">提前0.5秒</button>' +
      '<button class="c2p-os-later" type="button">延后0.5秒</button>' +
      '<button class="c2p-os-reset" type="button">重置样式</button></div>' +
      '<label class="c2p-os-lbl"><input type="checkbox" class="c2p-os-adjusted">下载校时版本（保留原字幕格式）</label>' +
      '<button class="c2p-os-dl" type="button">下载当前预览字幕</button>' +
      '</section>' +
      '<small class="c2p-os-disc">试播仅读取字幕到内存；名称相似度不代表字幕一定正确。字幕拖动时不响应视频点击。ASS特效仅做文本预览。</small>' +
      '</div>';
    host.appendChild(panel);
    st.panel = panel;

    const q = (sel) => panel.querySelector(sel);
    st.keywordEl = q('.c2p-os-keyword');
    st.searchBtn = q('.c2p-os-search');
    st.statusEl = q('.c2p-os-status');
    st.resultsEl = q('.c2p-os-results');
    st.enabledCb = q('.c2p-os-enabled');
    st.dragCb = q('.c2p-os-dragmode');
    st.offsetEl = q('.c2p-os-offset');
    st.adjustedCb = q('.c2p-os-adjusted');
    st.offsetVals = {
      zhSize: [q('.c2p-os-zh'), q('.c2p-os-zhout'), 'px'],
      enSize: [q('.c2p-os-en'), q('.c2p-os-enout'), 'px'],
      bottom: [q('.c2p-os-bottom'), q('.c2p-os-bottomout'), '%'],
      opacity: [q('.c2p-os-op'), q('.c2p-os-opout'), '%']
    };
    const s = settings();
    for (const k of Object.keys(st.offsetVals)) {
      const [input, out, suffix] = st.offsetVals[k];
      input.value = s[k];
      out.textContent = `${s[k]}${suffix}`;
    }
    q('.c2p-os-outline').checked = !!s.outline;
    q('.c2p-os-inverted').checked = !!s.inverted;

    st.keywordEl.placeholder = '输入电影名、剧名或番号';
    if (!st.keywordEl.value.trim() && st.autoKeyword) {
      st.keywordEl.value = st.autoKeyword;
      st.lastAutoKeyword = st.autoKeyword;
    }
    st.enabledCb.checked = st.enabled;
    st.dragCb.checked = st.editing;

    st.searchBtn.addEventListener('click', search);
    st.keywordEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') search(); });
    q('.c2p-os-close').addEventListener('click', () => closePanel());

    st.enabledCb.addEventListener('change', (e) => {
      st.enabled = e.target.checked;
      if (st.enabled) startLoop(); else hideOverlay();
      syncSubBtn();
    });
    st.dragCb.addEventListener('change', (e) => {
      st.editing = e.target.checked;
      overlay.ensure();
      overlay.setEditing(st.editing);
    });
    for (const k of Object.keys(st.offsetVals)) {
      const [input, out, suffix] = st.offsetVals[k];
      input.addEventListener('input', (e) => {
        s[k] = Number(e.target.value);
        out.textContent = `${s[k]}${suffix}`;
        saveSettings();
        overlay.place();
        forceRepaint();
      });
    }
    q('.c2p-os-outline').addEventListener('change', (e) => {
      s.outline = e.target.checked;
      saveSettings();
      overlay.place();
    });
    q('.c2p-os-inverted').addEventListener('change', (e) => {
      s.inverted = e.target.checked;
      saveSettings();
      forceRepaint();
    });
    st.offsetEl.addEventListener('input', (e) => {
      st.offset = clamp(Number(e.target.value) || 0, -3600, 3600);
    });
    q('.c2p-os-earlier').addEventListener('click', () => adjustOffset(-0.5));
    q('.c2p-os-later').addEventListener('click', () => adjustOffset(0.5));
    q('.c2p-os-reset').addEventListener('click', () => {
      Object.assign(s, SUB_DEFAULTS);
      saveSettings();
      for (const k of Object.keys(st.offsetVals)) {
        const [input, out, suffix] = st.offsetVals[k];
        input.value = s[k];
        out.textContent = `${s[k]}${suffix}`;
      }
      q('.c2p-os-outline').checked = s.outline;
      q('.c2p-os-inverted').checked = s.inverted;
      overlay.place();
      forceRepaint();
    });
    q('.c2p-os-dl').addEventListener('click', doDownload);

    paintStatus();
    renderResults();
    return panel;
  }

  function openPanel() {
    const panel = ensurePanel();
    if (!panel) return;
    st.closed = false;
    panel.hidden = false;
  }

  function closePanel() {
    if (st.panel) st.panel.hidden = true;
  }

  function adjustOffset(delta) {
    st.offset = Math.round((st.offset + delta) * 10) / 10;
    if (st.offsetEl) st.offsetEl.value = st.offset.toFixed(1);
  }

  // ---------- 搜索 / 试播 / 下载 ----------

  async function search() {
    if (!st.keywordEl) return;
    const keyword = st.keywordEl.value.trim();
    if (!keyword) return status('请输入影片名称或番号', true);
    const token = ++st.searchToken;
    setBusy(true);
    st.resultsEl.replaceChildren();
    status('正在搜索迅雷与SubtitleCat……');
    const { entries, failed } = await searchAll(keyword);
    if (token !== st.searchToken) return;
    setBusy(false);
    const list = entries
      .map((r) => ({ ...r, match: similarity(r.title, keyword) }))
      .filter((r) => r.match >= MIN_MATCH)
      .sort((a, b) => b.match - a.match || b.score - a.score);
    const known = new Set();
    st.items = list.filter((r) => {
      const key = `${r.source}:${r.title.toLowerCase()}`;
      if (known.has(key)) return false;
      known.add(key);
      return true;
    });
    renderResults();
    if (failed) status(`找到 ${st.items.length} 条；${failed} 个来源请求失败（可能是接口变化或网络限制）`, true);
    else status(`找到 ${st.items.length} 条候选字幕，点击“试播”校对`);
  }

  function renderResults() {
    if (!st.resultsEl) return;
    const root = st.resultsEl;
    root.replaceChildren();
    if (!st.items.length) {
      root.textContent = '没有符合当前匹配阈值的候选字幕';
      return;
    }
    st.items.forEach((item) => {
      const row = document.createElement('div');
      row.className = 'c2p-os-result';
      const info = document.createElement('div');
      info.className = 'c2p-os-result-text';
      const title = document.createElement('div');
      title.textContent = item.title;
      title.title = item.title;
      const note = document.createElement('small');
      note.textContent = `${item.source} · 名称相似度 ${Math.round(item.match * 100)}%${item === st.active ? ' · 正在预览' : ''}`;
      info.append(title, note);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'c2p-os-try';
      btn.textContent = item === st.active ? '已试播' : '试播';
      btn.addEventListener('click', () => preview(item));
      row.append(info, btn);
      root.append(row);
    });
  }

  async function preview(item) {
    const token = ++st.subToken;
    status(`正在获取并解析：${item.title}`);
    try {
      const buffer = await item.fetch();
      if (token !== st.subToken) return;
      const text = decodeSubtitle(buffer);
      const parsed = parseSubtitle(text, item.format);
      if (!parsed.cues.length) throw new Error('未解析到有效字幕；可能是压缩包或不支持的格式');
      st.active = item;
      st.raw = { text, kind: parsed.kind };
      st.cues = parsed.cues;
      st.offset = 0;
      st.enabled = true;
      if (st.offsetEl) st.offsetEl.value = '0.0';
      if (st.enabledCb) st.enabledCb.checked = true;
      if (Sub && typeof Sub.clear === 'function') Sub.clear(); // 与本地 <track> 字幕互斥
      renderResults();
      forceRepaint();
      startLoop();
      syncSubBtn();
      status(`试播中：${parsed.cues.length} 条字幕；末条结束 ${clock(parsed.cues[parsed.cues.length - 1].end)}`);
    } catch (e) {
      if (token === st.subToken) status(`预览失败：${e.message}`, true);
    }
  }

  function doDownload() {
    if (!st.raw || !st.active) return status('请先试播一条字幕', true);
    const adjusted = !!(st.adjustedCb && st.adjustedCb.checked);
    const kind = st.raw.kind;
    const extension = adjusted ? (kind === 'ass' ? 'ass' : 'srt') : kind;
    const suffix = adjusted ? `.adjusted.${extension}` : `.${extension}`;
    const base = stripExt(st.active.title).replace(/\.(srt|ass|ssa)$/i, '');
    const name = `${base}${suffix}`.replace(/[\\/:*?"<>|]/g, '_');
    const output = adjusted
      ? (kind === 'ass' ? shiftedASS(st.raw.text, st.offset) : shiftedSRT(st.cues, st.offset))
      : st.raw.text;
    download(name, '\uFEFF' + output, 'text/plain;charset=utf-8');
    status(`已发起下载：${name}${adjusted ? '（已调整时间轴）' : ''}`);
  }

  // ---------- 播放器生命周期 ----------

  // 换片 / 打开新视频：清掉上一部字幕并按片名自动填搜索词；同一个视频重开保留已试播字幕
  function onItemChange(item) {
    if (!item) return;
    const id = item.id || item.rel || '';
    if (id === st.itemId) {
      if (!st.closed && st.cues.length && st.enabled) startLoop();
      return;
    }
    const hadItem = !!st.itemId;
    st.itemId = id;
    st.active = null;
    st.cues = [];
    st.raw = null;
    st.items = [];
    st.offset = 0;
    st.subToken++;
    st.lastText = null;
    if (st.offsetEl) st.offsetEl.value = '0.0';
    hideOverlay();
    if (hadItem) {
      status('检测到视频变化，已清除上一视频字幕');
    }
    renderResults();
    st.autoKeyword = keywordFor(item.alias || item.title || ((item.rel || '').split('/').pop() || ''));
    // 切到新视频后搜索框无条件换成新片名关键词（之前手工改过的旧关键词也不保留，
    // 否则搜索框会一直停在上一部片名上）
    if (st.keywordEl) st.keywordEl.value = st.autoKeyword;
    st.lastAutoKeyword = st.autoKeyword;
  }

  // 播放器关闭（Esc / ×）：收起面板、停掉逐帧刷新；已加载的字幕保留在内存里
  function onClose() {
    stopLoop();
    overlay.setVisible(false);
    st.lastText = null;
    st.closed = true;
    if (st.panel) st.panel.hidden = true;
  }

  function setSubButton(btn) {
    st.subBtn = btn || null;
    syncSubBtn();
  }

  function destroy() {
    stopLoop();
    overlay.destroy();
    if (st.panel) st.panel.remove();
    st.panel = null;
  }

  return {
    openPanel,
    closePanel,
    onItemChange,
    onClose,
    off,
    disable: off,
    isShowing,
    setSubButton,
    destroy,
    // 供测试/调试
    _state: st,
    _search: search,
    _preview: preview,
    _download: doDownload,
    search
  };
}
