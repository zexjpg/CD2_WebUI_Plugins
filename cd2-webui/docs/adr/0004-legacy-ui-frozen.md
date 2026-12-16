# ADR 0004：新版界面为主线，旧版界面冻结

## 背景

CloudDrive2 有两代 WebUI：新版（核心 1.2.x，自带 `.mc-player` 播放器与 `CdMedia` 解码器）和
旧版（核心 1.1.x，原生 `<video>` 或 canvas + `role=slider`）。脚本用探针
（`HEAD /public/media/cd-player.js`）区分，两套播放器适配并存。同时维护两套回归成本高，
且旧版环境难以稳定获得。

## 决策

- **新版 UI 是唯一主线**：新功能、修复、自动化回归都针对新版。
- **旧版 UI 冻结**：代码保留（`player/legacy/*`、`playback/controllers/cd2-legacy.js`），
  不删、不新增功能、不做完整回归；共享代码改动后只要求旧版**不白屏、基本播放/书签可用**。
- 共享逻辑冲突时优先新版；数据层（IndexedDB `cd2pl` v1）对两版完全兼容，不因冻结改 schema。
- 2026-12-16 用户真机确认旧版界面可用、新版自建播放器功能正常（见 `docs/PENDING-TESTS.md`）。

## 后果

- 改共享代码（`core/`、`cd2/page.js`、`playback/helpers.js`）后，仍要跑 DOM 旧版挂载测试
  （`tests/dom/mount.test.js` 走的就是旧版分支）和真机 smoke。
- 旧版相关细项留在 `PENDING-TESTS.md` §1 作回归参照，不阻塞新版发布。
