// 领域模型说明（仅 JSDoc，运行时无副作用）。
// 数据结构必须与 IndexedDB `cd2pl` v1 保持兼容，改字段前先看 REFACTOR-PLAN.md 的“数据兼容”。

/**
 * @typedef {object} Bookmark
 * @property {string} id
 * @property {number} t 时间点（秒）
 * @property {string} [label]
 * @property {string} [note]
 * @property {string} [color]
 */

/**
 * @typedef {object} Item
 * @property {string} id
 * @property {string} mount 挂载点，例如 `/115open`
 * @property {string} rel 相对挂载点的路径
 * @property {string} title
 * @property {string} [alias]
 * @property {string} [note]
 * @property {number} [size]
 * @property {number} [duration]
 * @property {number} [progress]
 * @property {Bookmark[]} bookmarks
 * @property {'ok'|'bad'} [checkState]
 * @property {number} [checkedAt]
 */

/**
 * @typedef {object} Playlist
 * @property {string} id
 * @property {string} name
 * @property {Item[]} items
 * @property {number} [createdAt]
 * @property {number} [updatedAt]
 */

/**
 * @typedef {object} Settings
 * @property {string} davBase
 * @property {Record<string, string>} mountMap
 * @property {boolean} pinned
 * @property {string} apiToken
 * @property {string} tokenRoot
 * @property {boolean} useBuiltinPlayer
 * @property {number} barOffset
 * @property {number} volume
 * @property {'full'|'mini'} pvMode
 * @property {{x:number,y:number,w:number,h:number}|null} pvRect
 * @property {number} pvOpacity
 * @property {number} playbackRate
 * @property {'off'|'one'|'all'} loopMode
 * @property {boolean} drawerOpen
 * @property {{x:number,y:number,w:number,h:number}|null} drawerRect
 * @property {{x:number,y:number}|null} fabPos
 * @property {string} tab
 * @property {number} scrollTop
 * @property {boolean} m3uWithBookmarks
 * @property {string} activeListId
 * @property {'auto'|'light'|'dark'} uiTheme
 * @property {number} uiOpacity
 * @property {boolean} cd2WinMode
 * @property {{x:number,y:number,w:number,h:number}|null} cd2WinRect
 * @property {boolean} moviePreview
 * @property {number} moviePreviewDelay
 * @property {number} moviePreviewHideDelay
 * @property {number} moviePreviewCacheDays
 * @property {number} moviePreviewCacheMax
 * @property {string[]} openBm
 * @property {{zhSize:number,enSize:number,bottom:number,opacity:number,outline:boolean,inverted:boolean}} onlineSub 在线字幕样式（自建播放器）
 * @property {number} [v]
 */

export {};
