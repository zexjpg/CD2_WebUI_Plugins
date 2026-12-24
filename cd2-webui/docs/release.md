# 发布与回滚

## 版本号（单一来源）

```text
package.json "version"  →  vite define __APP_VERSION__  →  src/core/constants.js VERSION
```

- 不要在代码里写死版本号；`scripts/check-build.mjs` 会校验产物 header 与 `package.json` 一致。
- 版本策略：`3.0.0` 架构重构（功能/数据兼容 2.5.0）；`3.0.x` 修 bug；`3.1.0` 悬停预览影片信息（新功能）；`3.1.1` 开关移入 ⚙ 面板（小改）；`3.2.0` 预览「▶ 播放」与文件清单视频链接（新功能）；`3.2.1` 行内播放按钮三角形统一为 ▶、hover 去掉 filter（修显示不一致）；`3.3.0` 内置播放器在线字幕（迅雷 / SubtitleCat，新功能；`@grant` 改 `GM_xmlhttpRequest + unsafeWindow`，页面 window 访问改走 `pageWin()`，新增 `@connect` 声明与 `check-build` 校验）。
- **用户约定（2026-12-23）**：不新增功能、只是小改或修 bug → 只升最后一位（patch，如 `3.1.0 → 3.1.1`）；加新功能才升中间位（minor）；不兼容变更升首位。

## 发布前检查（缺一不可）

1. `npm run ci` 全绿（`check-imports` → `vite build` → `check-build` → `vitest`）。
2. 真机回归：按 [`PENDING-TESTS.md`](PENDING-TESTS.md) 过一遍（至少 §2.1–§2.6 与 §3 的升级项）。
3. 灰度：先自用一周（自己的 CD2 实例覆盖升级），确认旧数据（列表/书签/进度）都在、播放正常，再公开。
4. 保留基线：`.parity/baseline.user.js`（2.5.0 构建）不要删，回滚要用。

## 构建与发布流程

```bash
# 1. 升版本（三处自动一致：只改 package.json）
#    同时更新 docs/ 里引用的版本说明（如有）
npm version 3.0.0 --no-git-tag-version   # 或手工改 package.json

# 2. 构建 + 测试
npm run ci

# 3. 发布产物
#    dist/CD2_WebUI_Plugins.user.js  → 复制为仓库根目录 CD2_WebUI_Plugins.js 一起提交
#    并创建 GitHub Release（tag vX.Y.Z），上传 dist/CD2_WebUI_Plugins.user.js、.meta.js 资产（资产名不能改）
#    dist/CD2_WebUI_Plugins.meta.js  → 可选，给只取元数据的客户端
```

- `@updateURL` / `@downloadURL` 自 3.2.1 起指向 `https://github.com/zexjpg/CD2_WebUI_Plugins/releases/latest/download/CD2_WebUI_Plugins.user.js`（见 `vite.config.mjs`）：**每次新 Release 必须上传名为 `CD2_WebUI_Plugins.user.js` 的资产**，否则 latest/download 404、自动更新断掉；更早的版本用的是 raw main 的 `CD2_WebUI_Plugins.js`，根文件仍照旧提交不影响。
- 打 tag `vX.Y.Z` 并创建 GitHub Release，附 `CD2_WebUI_Plugins.user.js`、`.meta.js` 和 sha256 校验和。
- 推 tag 后 `.github/workflows/release.yml` 会自动跑测试、构建并创建 Release（草稿需人工确认后发布）。

## 回滚

1. **优先发修复版**（`3.0.1`）：数据 schema 未变，用户直接更新即可。
2. **需要退回 2.5.0**：让用户重装 `.parity/baseline.user.js`（或 Release 里的旧版资产）。IndexedDB `cd2pl` v1 的结构完全兼容，**不会丢数据**；旧脚本会忽略新脚本多写的未知字段。
3. 回滚后确认：列表、书签、进度都在；`.pl-root` 样式还原补丁只在同时装两个版本时生效。

## 数据兼容底线

- IndexedDB：`cd2pl` v1；stores `lists`（keyPath `id`）、`settings`（keyPath `k`）；settings 主键 `{ k: 'main', v: {...} }`。
- 升级不迁移、不删字段；新字段必须可选且有默认值（见 `src/core/settings.js`、`src/core/types.js`）。
- 导出 JSON 兼容三种格式（全量包 / 单列表包 / 老版本 `{list:{}}`）；导入设置走 `sanitizeSettings` 白名单。

## 常见发布事故

| 事故 | 预防 |
|---|---|
| 用户收不到更新 | 新 Release 没上传 `CD2_WebUI_Plugins.user.js` 资产（latest/download 404）；或改了资产名 |
| 装上新版报 `X is not defined` | `check-imports` 已接进 build；发布前必须跑 `npm run ci` |
| 一装就崩（TDZ） | `tests/smoke/load.test.js` |
| 覆盖升级后列表空 | 不兼容的 schema 改动；对照 `docs/architecture.md` 的「数据兼容（不能动）」 |
| 更新后旧版界面白屏 | 旧版已冻结，共享改动后至少跑 DOM 旧版挂载测试 + 真机 smoke |
