import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import monkey from 'vite-plugin-monkey';

const pkg = JSON.parse(
  readFileSync(new URL('./package.json', import.meta.url), 'utf8')
);

// 更新地址：GitHub Release 最新版的资产（3.2.1 起改到这里；每次发版必须给新 Release 上传同名资产
// CD2_WebUI_Plugins.user.js，否则 latest/download 取不到文件、自动更新断掉）
const UPDATE_URL =
  'https://github.com/zexjpg/CD2_WebUI_Plugins/releases/latest/download/CD2_WebUI_Plugins.user.js';

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [
    monkey({
      entry: 'src/main.js',
      userscript: {
        name: 'CloudDrive2 书签列表管理器',
        namespace: 'https://github.com/zexjpg/CD2_WebUI_Plugins',
        version: pkg.version,
        description:
          '给 CloudDrive2 网页端加一套播放列表收藏夹：文件收藏、视频书签（进度条刻度+跳转）、内置播放器（免配置令牌、滚轮/快捷键控制、在线找字幕）、导出 WebDAV/m3u/本地路径。一个脚本同时适配新版（核心 1.2.x，书签刻度+跨目录不刷新换片）与旧版（核心 1.1.x，原版书签带）界面',
        author: 'zexjpg',
        license: 'MIT',
        // 注意：@match 不支持正则语法，必须用 @include
        include: [/^https?:\/\/.*:(19798|19799|29798|29799)(\/|$)/],
        // 在线字幕需要跨域请求迅雷字幕库 / SubtitleCat（3.3.0 起不再是 @grant none；
        // 页面级 window 访问改走 pageWin() → unsafeWindow，防止油猴沙箱隔离 CdMedia 钩子）
        grant: ['GM_xmlhttpRequest', 'unsafeWindow'],
        connect: ['api-shoulei-ssl.xunlei.com', 'subtitlecat.com', '*.subtitlecat.com', '*'],
        'run-at': 'document-start',
        updateURL: UPDATE_URL,
        downloadURL: UPDATE_URL
      },
      build: {
        fileName: 'CD2_WebUI_Plugins.user.js',
        metaFileName: true,
        autoGrant: false
      }
    })
  ],
  build: {
    target: 'es2020',
    // Phase 1 先保留原始注释和代码形态，便于与基线对照；稳定后再决定是否压缩。
    minify: false,
    sourcemap: false
  },
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version)
  }
});
