// 全局常量：不依赖 DOM，可在单元测试中直接导入。
export const APP = 'cd2pl';

// Vite 构建时由 define 注入；测试环境未注入时使用 dev 占位。
export const VERSION =
  typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.0.0-dev';

export const DB_NAME = 'cd2pl';
export const DB_VER = 1;

// 可播媒体扩展名（目录、图片、压缩包都不算）
export const MEDIA_RE = /\.(mp4|m4v|mkv|avi|ts|m2ts|mov|flv|wmv|webm|mpg|mpeg|vob|iso|rmvb|mp3|flac|m4a|aac|wav|ogg|oga|opus|ape|wv|dsf|dff|mka|ac3|dts)$/i;

export const isMedia = (name) => MEDIA_RE.test(name || '');
