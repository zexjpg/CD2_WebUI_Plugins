// ==UserScript==
// @name         CloudDrive2 书签列表管理器
// @namespace    https://github.com/zexjpg/CD2_WebUI_Plugins
// @version      3.3.0
// @author       zexjpg
// @description  给 CloudDrive2 网页端加一套播放列表收藏夹：文件收藏、视频书签（进度条刻度+跳转）、内置播放器（免配置令牌、滚轮/快捷键控制、在线找字幕）、导出 WebDAV/m3u/本地路径。一个脚本同时适配新版（核心 1.2.x，书签刻度+跨目录不刷新换片）与旧版（核心 1.1.x，原版书签带）界面
// @license      MIT
// @downloadURL  https://github.com/zexjpg/CD2_WebUI_Plugins/releases/latest/download/CD2_WebUI_Plugins.user.js
// @updateURL    https://github.com/zexjpg/CD2_WebUI_Plugins/releases/latest/download/CD2_WebUI_Plugins.user.js
// @include      /^https?:\/\/.*:(19798|19799|29798|29799)(\/|$)/
// @connect      api-shoulei-ssl.xunlei.com
// @connect      subtitlecat.com
// @connect      *.subtitlecat.com
// @connect      *
// @grant        GM_xmlhttpRequest
// @grant        unsafeWindow
// @run-at       document-start
// ==/UserScript==

(function() {
	"use strict";
	var SEL = {
		fileListScope: ".file-list, .file-grid, .files-page",
		fileRow: ".file-row",
		fileRowAlt: ".file-grid-item",
		fileRowAria: "[role=\"button\"][aria-label^=\"Open \"]",
		fileRowAriaLoose: "[aria-label^=\"Open \"]",
		fileName: ".file-name-text",
		fileNameAlt: ".file-name",
		fileNameGrid: ".file-grid-name",
		fileSize: ".file-size",
		fileIcon: ".file-icon i, .file-icon",
		folderIcon: ".fa-folder",
		rowCheckbox: "input[type=checkbox]",
		rowCheckboxBox: ".file-checkbox",
		breadcrumbBar: ".files-breadcrumb-bar",
		breadcrumbItem: ".breadcrumb > *",
		breadcrumbItemAlt: ".files-breadcrumb-bar .breadcrumb-item",
		mcPlayer: ".mc-player",
		apRoot: ".ap-root",
		apSeek: ".ap-root .pl-seek[role=\"slider\"]",
		seekBar: ".pl-seek[role=\"slider\"]",
		seekPlain: ".pl-seek",
		plRoot: ".pl-root",
		plTap: ".pl-tap",
		plTitle: ".pl-title",
		apTitle: ".ap-title",
		plTitleBig: ".pl-title-big",
		plTitles: ".pl-titles",
		plTime: ".pl-time",
		apTime: ".ap-time",
		plTransport: ".pl-transport",
		plToolsFirstBtn: ".pl-tools > button",
		mcDecLabel: ".mc-dec[aria-label]",
		mcVideoLabel: "[aria-label].mc-video",
		playerVideo: "video.avplayer-video, video.mc-video",
		mcCloseBtn: ".mc-player .pl-top button[aria-label=\"关闭\"]",
		mcCloseBtnAlt: ".mc-player .pl-chrome button[aria-label=\"关闭\"]",
		viewerDialog: "[role=\"dialog\"][aria-label=\"媒体查看器\"]",
		viewerDialogClose: "[role=\"dialog\"][aria-label=\"媒体查看器\"] button[aria-label=\"关闭\"]",
		viewerDialogCloseAlt: "[role=\"dialog\"][aria-label=\"媒体查看器\"] [aria-label=\"关闭\"]",
		viewerOverlay: ".viewer-overlay",
		viewerVideo: ".viewer-media video",
		viewerTitle: ".viewer-title",
		legacySlider: "[role=\"slider\"][aria-label=\"播放位置\"]",
		cdPlayerScript: "script[src*=\"cd-player.js\"]"
	};
	function pageWin() {
		try {
			if (typeof unsafeWindow !== "undefined" && unsafeWindow) return unsafeWindow;
		} catch (e) {}
		return window;
	}
	var Hook = { decoders: new Set() };
	function wrapDecoders(lib) {
		if (!lib || typeof lib.Decoder !== "function" || lib.Decoder.__cd2pWrapped) return;
		try {
			const proxy = new Proxy(lib.Decoder, { construct(target, args) {
				const inst = Reflect.construct(target, args, target);
				Hook.decoders.add(inst);
				return inst;
			} });
			Object.defineProperty(proxy, "__cd2pWrapped", { value: true });
			lib.Decoder = proxy;
		} catch (e) {}
	}
	var cdMediaLib;
	var installed = false;
	function installCdMediaTrap() {
		if (installed) return;
		installed = true;
		try {
			const w = pageWin();
			const prev = Object.getOwnPropertyDescriptor(w, "CdMedia");
			if (prev && prev.get && prev.get.__cd2p) return;
			const current = w.CdMedia;
			if (current) {
				cdMediaLib = current;
				wrapDecoders(current);
			}
			const get = () => cdMediaLib;
			get.__cd2p = true;
			Object.defineProperty(w, "CdMedia", {
				configurable: true,
				enumerable: true,
				get,
				set: (v) => {
					cdMediaLib = v;
					wrapDecoders(v);
				}
			});
		} catch (e) {}
	}
	installCdMediaTrap();
	function hookPlayerScript() {
		wrapDecoders(pageWin().CdMedia);
		const seen = new WeakSet();
		const watch = (node) => {
			if (node.nodeType !== 1 || node.tagName !== "SCRIPT" || seen.has(node)) return false;
			if (!/cd-player\.js/.test(node.src || "")) return false;
			seen.add(node);
			node.addEventListener("load", () => wrapDecoders(pageWin().CdMedia));
			return true;
		};
		if ([...document.querySelectorAll(SEL.cdPlayerScript)].some(watch)) return;
		const mo = new MutationObserver((mutations) => {
			for (const m of mutations) for (const n of m.addedNodes) if (watch(n)) {
				mo.disconnect();
				return;
			}
		});
		mo.observe(document.documentElement, {
			childList: true,
			subtree: true
		});
		const timer = setTimeout(() => mo.disconnect(), 6e4);
		if (timer && typeof timer.unref === "function") timer.unref();
	}
	var APP = "cd2pl";
	var VERSION = "3.3.0";
	var DB_NAME = "cd2pl";
	var MEDIA_RE = /\.(mp4|m4v|mkv|avi|ts|m2ts|mov|flv|wmv|webm|mpg|mpeg|vob|iso|rmvb|mp3|flac|m4a|aac|wav|ogg|oga|opus|ape|wv|dsf|dff|mka|ac3|dts)$/i;
	var isMedia = (name) => MEDIA_RE.test(name || "");
	var joinMount = (mount, rel) => {
		const m = String(mount || "").replace(/\/+$/, "");
		let r = String(rel || "");
		if (m && (r === m || r.indexOf(m + "/") === 0)) r = r.slice(m.length);
		if (r && r.charAt(0) !== "/") r = "/" + r;
		return m + r;
	};
	var encodePath = (p) => {
		return String(p).split("/").map((s) => s.replace(/\s/g, "%20").replace(/#/g, "%23").replace(/\?/g, "%3F")).join("/");
	};
	function buildExportUrl(item, tpl, cfg) {
		const mount = item.mount || "/";
		const rel = item.rel || "";
		if (tpl === "dav") return (cfg.davBase || "").replace(/\/+$/, "") + encodePath(mount + rel);
		if (tpl === "local") {
			const localRoot = (cfg.mountMap || {})[mount];
			if (!localRoot) return "";
			const p = (mount + rel).replace(/^\/+/, "");
			const seg = mount.replace(/^\/+/, "");
			const rest = p.startsWith(seg) ? p.slice(seg.length).replace(/^\/+/, "") : p;
			return (localRoot.replace(/[\\/]+$/, "") + "/" + rest).replace(/\//g, "\\");
		}
		return "";
	}
	function buildM3U(list, tpl, cfg, withMarks, onlyValid) {
		const lines = ["#EXTM3U"];
		(onlyValid ? list.items.filter((it) => it.checkState !== "bad") : list.items).forEach((it) => {
			const u = buildExportUrl(it, tpl, cfg);
			if (!u) return;
			lines.push("#EXTINF:-1," + (it.title || it.rel));
			lines.push(u);
			if (withMarks && it.bookmarks && it.bookmarks.length) [...it.bookmarks].sort((a, b) => a.t - b.t).forEach((b) => {
				lines.push("#EXTINF:-1," + ((it.title || "") + " · " + b.label).replace(/^ · /, ""));
				lines.push("#EXTVLCOPT:start-time=" + b.t);
				lines.push(u);
			});
		});
		return lines.join("\n") + "\n";
	}
	function packLists(lists, withSettings, { settings, app, version } = {}) {
		const out = {
			app,
			kind: lists.length > 1 ? "full" : "list",
			version,
			exportedAt: new Date().toISOString(),
			lists: lists.map((l) => ({
				name: l.name,
				items: l.items.map((it) => ({
					mount: it.mount || "",
					rel: it.rel || "",
					title: it.title || "",
					duration: Math.round(it.duration || 0),
					bookmarks: (it.bookmarks || []).map((b) => ({
						t: b.t,
						label: b.label || "",
						note: b.note || "",
						color: b.color || ""
					}))
				}))
			}))
		};
		if (withSettings) {
			const s = Object.assign({}, settings);
			delete s.apiToken;
			delete s.tokenRoot;
			delete s.activeListId;
			out.settings = s;
		}
		return JSON.stringify(out, null, 2);
	}
	var BLOCKED_SETTINGS = new Set([
		"__proto__",
		"constructor",
		"prototype",
		"apiToken",
		"tokenRoot",
		"activeListId"
	]);
	function isPlainObject(v) {
		return !!v && typeof v === "object" && !Array.isArray(v);
	}
	function sanitizeSettings(incoming, current) {
		const out = {};
		if (!isPlainObject(incoming) || !isPlainObject(current)) return out;
		for (const k of Object.keys(incoming)) {
			if (BLOCKED_SETTINGS.has(k)) continue;
			if (!Object.prototype.hasOwnProperty.call(current, k)) continue;
			const v = incoming[k];
			const base = current[k];
			if (v === void 0) continue;
			if (base === null) {
				if (v === null || isPlainObject(v)) out[k] = v;
				continue;
			}
			if (Array.isArray(base)) {
				if (Array.isArray(v)) out[k] = v.filter((x) => typeof x === "string").slice(0, 5e3);
				continue;
			}
			if (isPlainObject(base)) {
				if (!isPlainObject(v)) continue;
				if (k === "mountMap") {
					const map = {};
					for (const [mk, mv] of Object.entries(v)) if (typeof mv === "string" && mk.length <= 1024) map[mk] = mv.slice(0, 1024);
					out[k] = map;
				} else out[k] = v;
				continue;
			}
			if (typeof v !== typeof base) continue;
			if (typeof v === "number" && !Number.isFinite(v)) continue;
			if (typeof v === "string" && v.length > 2048) continue;
			out[k] = v;
		}
		return out;
	}
	function parseImport(text) {
		let data;
		try {
			data = JSON.parse(text);
		} catch (e) {
			throw new Error("文件不是有效的 JSON");
		}
		if (!isPlainObject(data)) throw new Error("文件内容不是列表数据");
		let lists = [];
		if (Array.isArray(data.lists)) lists = data.lists;
		else if (data.list) lists = [data.list];
		else if (Array.isArray(data.items)) lists = [{
			name: "导入的列表",
			items: data.items
		}];
		lists = lists.filter((l) => l && Array.isArray(l.items));
		if (!lists.length) throw new Error("文件里没有可导入的列表");
		return {
			lists,
			settings: isPlainObject(data.settings) ? data.settings : null
		};
	}
	function createExporter({ store, app, version }) {
		return {
			url: buildExportUrl,
			m3u: buildM3U,
			pack(lists, withSettings) {
				return packLists(lists, withSettings, {
					settings: store.settings,
					app,
					version
				});
			},
			parse: parseImport,
			async check(url) {
				if (!url) return {
					ok: false,
					msg: "模板无法生成地址"
				};
				try {
					const ctrl = new AbortController();
					const timer = setTimeout(() => ctrl.abort(), 8e3);
					await fetch(url, {
						method: "HEAD",
						mode: "no-cors",
						signal: ctrl.signal
					});
					clearTimeout(timer);
					return {
						ok: true,
						msg: "已连通（浏览器不返回具体状态码）"
					};
				} catch (e) {
					return {
						ok: false,
						msg: "请求失败：" + (e && e.name === "AbortError" ? "超时" : e.message)
					};
				}
			}
		};
	}
	function vi(n) {
		const o = [];
		while (true) {
			const b = n & 127;
			n >>>= 7;
			if (n) o.push(b | 128);
			else {
				o.push(b);
				break;
			}
		}
		return new Uint8Array(o);
	}
	function cat(...arrs) {
		const total = arrs.reduce((s, a) => s + a.length, 0);
		const out = new Uint8Array(total);
		let p = 0;
		for (const a of arrs) {
			out.set(a, p);
			p += a.length;
		}
		return out;
	}
	function str(field, s) {
		const b = new TextEncoder().encode(s);
		return cat(vi(field << 3 | 2), vi(b.length), b);
	}
	function frame(msg) {
		const out = new Uint8Array(5 + msg.length);
		out[0] = 0;
		out[1] = msg.length >>> 24 & 255;
		out[2] = msg.length >>> 16 & 255;
		out[3] = msg.length >>> 8 & 255;
		out[4] = msg.length & 255;
		out.set(msg, 5);
		return out;
	}
	function body(buf) {
		if (buf.length < 5) return new Uint8Array(0);
		const len = buf[1] << 24 | buf[2] << 16 | buf[3] << 8 | buf[4];
		return buf.slice(5, 5 + Math.min(len < 0 ? 0 : len, buf.length - 5));
	}
	function readVarint(b, i) {
		let r = 0, s = 0;
		while (i < b.length) {
			const x = b[i++];
			r |= (x & 127) << s;
			if (!(x & 128)) return [r >>> 0, i];
			s += 7;
			if (s > 35) return [r >>> 0, i];
		}
		return [r >>> 0, i];
	}
	function fields(b) {
		const out = [];
		let i = 0;
		while (i < b.length) {
			const r1 = readVarint(b, i);
			const fn = r1[0] >>> 3;
			const wt = r1[0] & 7;
			i = r1[1];
			if (wt === 0) {
				const r2 = readVarint(b, i);
				out.push([
					fn,
					"i",
					r2[0]
				]);
				i = r2[1];
			} else if (wt === 2) {
				const r3 = readVarint(b, i);
				out.push([
					fn,
					"b",
					b.slice(r3[1], r3[1] + r3[0])
				]);
				i = r3[1] + r3[0];
			} else if (wt === 5) i += 4;
			else if (wt === 1) i += 8;
			else break;
		}
		return out;
	}
	function buildDirectUrl(tpl, loc) {
		return tpl.replace("{SCHEME}", loc.protocol.replace(":", "")).replace("{HOST}", loc.host);
	}
	function rewriteProxyTemplate(tpl, loc) {
		const m = tpl.match(/^\/static\/[^/]+\/[^/]+\/([Ff]alse)(\/.+?)(\?.*)?$/);
		if (!m) return null;
		const scheme = loc.protocol.replace(":", "") === "https" ? "https" : "http";
		return scheme + "://" + loc.host + "/static/" + scheme + "/" + loc.host + "/" + m[1] + m[2] + (m[3] || "");
	}
	function createGrpcClient({ store, loc = location, ls = localStorage }) {
		return {
			base: "/clouddrive.CloudDriveFileSrv/",
			cloudCache: {},
			token() {
				return this.autoToken();
			},
			autoToken() {
				try {
					const direct = ls.getItem("cd_token:" + loc.origin) || ls.getItem("cd_token");
					if (direct) return direct;
					for (let i = 0; i < ls.length; i++) {
						const k = ls.key(i);
						if (k && k.indexOf("cd_token") === 0) {
							const v = ls.getItem(k) || "";
							if (v.length >= 16) return v;
						}
					}
				} catch (e) {}
				return "";
			},
			has() {
				return !!this.token();
			},
			vi,
			cat,
			str,
			frame,
			body,
			readVarint,
			fields,
			async call(method, msg, timeout = 12e3) {
				const ctrl = new AbortController();
				const timer = setTimeout(() => ctrl.abort(), timeout);
				try {
					const r = await fetch(this.base + method, {
						method: "POST",
						headers: {
							"Content-Type": "application/grpc-web+proto",
							"X-Grpc-Web": "1",
							"Authorization": "Bearer " + this.token()
						},
						body: this.frame(msg),
						signal: ctrl.signal
					});
					const st = r.headers.get("grpc-status");
					const gm = r.headers.get("grpc-message") || "";
					const buf = new Uint8Array(await r.arrayBuffer());
					if (st && st !== "0") throw new Error(decodeURIComponent(gm) || "grpc-status " + st);
					return this.body(buf);
				} finally {
					clearTimeout(timer);
				}
			},
			async getSubFiles(path) {
				const body = await this.call("GetSubFiles", this.str(1, path || "/"));
				const dec = new TextDecoder();
				const out = [];
				for (const [fn, t, v] of this.fields(body)) {
					if (fn !== 1 || t !== "b") continue;
					const f = {};
					for (const [f2, t2, v2] of this.fields(v)) if (f2 === 2 && t2 === "b") f.name = dec.decode(v2);
					else if (f2 === 3 && t2 === "b") f.path = dec.decode(v2);
					else if (f2 === 4) f.size = v2;
					else if (f2 === 9 && t2 === "b") {
						const c = {};
						for (const [f3, t3, v3] of this.fields(v2)) if (f3 === 1 && t3 === "b") c.type = dec.decode(v3);
						else if (f3 === 2 && t3 === "b") c.host = dec.decode(v3);
						f.cloud = c;
					} else if (f2 === 10 && t2 === "b") f.thumb = dec.decode(v2);
					else if (f2 === 11 && t2 === "b") f.thumbBig = dec.decode(v2);
					if (f.name) out.push(f);
				}
				return out;
			},
			async templateUrl(path) {
				const body = await this.call("GetDownloadUrlPath", this.str(1, path));
				const dec = new TextDecoder();
				for (const [fn, t, v] of this.fields(body)) if (fn === 1 && t === "b") return dec.decode(v);
				return "";
			},
			async readBytes(path, { maxBytes = 262144, signal } = {}) {
				const rel = this.abs(path);
				const tpl = await this.templateUrl(rel);
				if (!tpl) throw new Error("拿不到直链模板");
				let url = tpl;
				if (tpl.indexOf("{SCHEME}") >= 0 && tpl.indexOf("{HOST}") >= 0) url = this.buildDirect(tpl);
				else url = rewriteProxyTemplate(tpl, loc) || tpl;
				const r = await fetch(url, {
					headers: { Range: "bytes=0-" + (Math.max(1, maxBytes) - 1) },
					signal
				});
				if (!r || !r.ok) throw new Error("读取文件失败" + (r && r.status ? "（HTTP " + r.status + "）" : ""));
				return new Uint8Array(await r.arrayBuffer());
			},
			toRoot(full) {
				const root = (store.settings.tokenRoot || "").replace(/\/+$/, "");
				if (root && full.startsWith(root)) {
					const r = full.slice(root.length);
					return r.startsWith("/") ? r : "/" + r;
				}
				return full;
			},
			abs(full) {
				return full;
			},
			async directUrl(item) {
				if (!this.has()) throw new Error("拿不到登录令牌（网页未登录？）");
				const full = joinMount(item.mount, item.rel);
				const rel = this.abs(full);
				const tpl = await this.templateUrl(rel);
				if (!tpl) throw new Error("拿不到直链模板");
				if (tpl.indexOf("{SCHEME}") >= 0 && tpl.indexOf("{HOST}") >= 0) return this.buildDirect(tpl);
				const proxied = rewriteProxyTemplate(tpl, loc);
				if (proxied) return proxied;
				return tpl;
			},
			buildDirect(tpl) {
				return buildDirectUrl(tpl, loc);
			},
			async cloudOf(item, relPath) {
				const key = item.mount || "/";
				if (this.cloudCache[key]) return this.cloudCache[key];
				const dir = relPath.slice(0, relPath.lastIndexOf("/")) || "/";
				try {
					const list = await this.getSubFiles(dir);
					for (const f of list) if (f.cloud && f.cloud.type) {
						this.cloudCache[key] = {
							scheme: f.cloud.type,
							host: f.cloud.host
						};
						return this.cloudCache[key];
					}
				} catch (e) {}
				return null;
			}
		};
	}
	function createDefaultSettings(credOrigin) {
		return {
			davBase: `${credOrigin}/dav`,
			mountMap: {},
			pinned: false,
			apiToken: "",
			tokenRoot: "",
			useBuiltinPlayer: true,
			barOffset: 92,
			volume: 1,
			pvMode: "full",
			pvRect: null,
			pvOpacity: 1,
			playbackRate: 1,
			loopMode: "off",
			drawerOpen: false,
			drawerRect: null,
			fabPos: null,
			tab: "lists",
			scrollTop: 0,
			m3uWithBookmarks: false,
			activeListId: "",
			uiTheme: "auto",
			uiOpacity: 1,
			cd2WinMode: false,
			cd2WinRect: null,
			moviePreview: true,
			moviePreviewDelay: 500,
			moviePreviewHideDelay: 200,
			moviePreviewCacheDays: 7,
			moviePreviewCacheMax: 999,
			openBm: [],
			onlineSub: {
				zhSize: 30,
				enSize: 23,
				bottom: 9,
				opacity: 0,
				outline: true,
				inverted: false
			}
		};
	}
	var uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
	var clamp = (n, a, b) => Math.min(b, Math.max(a, n));
	var debounce = (fn, ms) => {
		let t = null;
		return (...a) => {
			clearTimeout(t);
			t = setTimeout(() => fn(...a), ms);
		};
	};
	var sleep = (ms) => new Promise((r) => setTimeout(r, ms));
	var dateStamp = () => {
		const d = new Date();
		const p = (n) => String(n).padStart(2, "0");
		return "" + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + "-" + p(d.getHours()) + p(d.getMinutes());
	};
	function createStore(defaults) {
		return {
			db: null,
			lists: [],
			settings: Object.assign({}, defaults),
			async init() {
				this.db = await new Promise((res, rej) => {
					const rq = indexedDB.open(DB_NAME, 1);
					rq.onupgradeneeded = () => {
						const db = rq.result;
						if (!db.objectStoreNames.contains("lists")) db.createObjectStore("lists", { keyPath: "id" });
						if (!db.objectStoreNames.contains("settings")) db.createObjectStore("settings", { keyPath: "k" });
					};
					rq.onsuccess = () => res(rq.result);
					rq.onerror = () => rej(rq.error);
				});
				this.lists = await this._all("lists") || [];
				const stale = this.lists.filter((l) => l.id === "__single");
				if (stale.length) {
					this.lists = this.lists.filter((l) => l.id !== "__single");
					for (const l of stale) await new Promise((res) => {
						const r = this._tx("lists", "readwrite").delete("__single");
						r.onsuccess = () => res();
						r.onerror = () => res();
					});
				}
				const s = await this._get("settings", "main");
				if (s && s.v) this.settings = Object.assign({}, defaults, s.v);
				if (!this.settings.mountMap) this.settings.mountMap = Object.assign({}, defaults.mountMap);
				if (!this.lists.length) {
					const l = this.newList("默认列表");
					await this.putList(l);
					this.settings.activeListId = l.id;
					await this.saveSettings();
				}
				if (!this.settings.activeListId || !this.getList(this.settings.activeListId)) this.settings.activeListId = this.lists[0].id;
			},
			_tx(store, mode) {
				return this.db.transaction(store, mode).objectStore(store);
			},
			_all(store) {
				return new Promise((res, rej) => {
					const r = this._tx(store, "readonly").getAll();
					r.onsuccess = () => res(r.result);
					r.onerror = () => rej(r.error);
				});
			},
			_get(store, key) {
				return new Promise((res, rej) => {
					const r = this._tx(store, "readonly").get(key);
					r.onsuccess = () => res(r.result);
					r.onerror = () => rej(r.error);
				});
			},
			newList(name) {
				return {
					id: uid(),
					name: name || "新列表",
					items: [],
					createdAt: Date.now(),
					updatedAt: Date.now()
				};
			},
			getList(id) {
				return this.lists.find((l) => l.id === id) || null;
			},
			get active() {
				return this.getList(this.settings.activeListId) || this.lists[0];
			},
			async putList(list) {
				if (!list || list.id === "__single") return;
				list.updatedAt = Date.now();
				const i = this.lists.findIndex((l) => l.id === list.id);
				if (i >= 0) this.lists[i] = list;
				else this.lists.push(list);
				return new Promise((res, rej) => {
					const r = this._tx("lists", "readwrite").put(list);
					r.onsuccess = () => res();
					r.onerror = () => rej(r.error);
				});
			},
			async deleteList(id) {
				this.lists = this.lists.filter((l) => l.id !== id);
				await new Promise((res, rej) => {
					const r = this._tx("lists", "readwrite").delete(id);
					r.onsuccess = () => res();
					r.onerror = () => rej(r.error);
				});
				if (!this.lists.length) {
					const l = {
						id: uid(),
						name: "默认列表",
						items: []
					};
					this.lists.push(l);
					await this.putList(l);
				}
				if (this.settings.activeListId === id || !this.getList(this.settings.activeListId)) {
					this.settings.activeListId = this.lists[0].id;
					await this.saveSettings();
				}
			},
			async saveSettings() {
				this.settings.v = 1;
				return new Promise((res, rej) => {
					const r = this._tx("settings", "readwrite").put({
						k: "main",
						v: this.settings
					});
					r.onsuccess = () => res();
					r.onerror = () => rej(r.error);
				});
			},
			allItems() {
				const out = [];
				for (const l of this.lists) for (const it of l.items) out.push({
					list: l,
					item: it
				});
				return out;
			}
		};
	}
	var esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({
		"&": "&amp;",
		"<": "&lt;",
		">": "&gt;",
		"\"": "&quot;",
		"'": "&#39;"
	})[c]);
	var fmtSize = (bytes) => {
		if (!bytes || bytes < 1) return "";
		const u = [
			"B",
			"KB",
			"MB",
			"GB",
			"TB"
		];
		let i = 0, v = bytes;
		while (v >= 1024 && i < u.length - 1) {
			v /= 1024;
			i++;
		}
		return (v >= 100 ? v.toFixed(0) : v.toFixed(1)) + " " + u[i];
	};
	var parseSize = (txt) => {
		if (!txt) return 0;
		const m = String(txt).match(/([\d.]+)\s*([KMGT]?)B?/i);
		if (!m) return 0;
		return Math.round(parseFloat(m[1]) * ({
			"": 1,
			K: 1024,
			M: 1024 ** 2,
			G: 1024 ** 3,
			T: 1024 ** 4
		}[(m[2] || "").toUpperCase()] || 1));
	};
	var fmtTime = (sec) => {
		sec = Math.max(0, Math.floor(sec || 0));
		const h = Math.floor(sec / 3600);
		const m = Math.floor(sec % 3600 / 60);
		const s = sec % 60;
		const p = (n) => String(n).padStart(2, "0");
		return h > 0 ? `${h}:${p(m)}:${p(s)}` : `${m}:${p(s)}`;
	};
	var parseTime = (txt) => {
		if (txt == null) return 0;
		const t = String(txt).trim();
		if (!t) return 0;
		if (/^\d+(\.\d+)?$/.test(t)) return parseFloat(t);
		const parts = t.split(":").map(Number);
		if (parts.some(isNaN)) return 0;
		return parts.reduce((acc, n) => acc * 60 + n, 0);
	};
	var safeFile = (s) => String(s || "list").replace(/[\\/:*?"<>|\s]+/g, "_").slice(0, 40);
	var newUi = false;
	var mode = {
		get newUi() {
			return newUi;
		},
		set newUi(v) {
			newUi = !!v;
		}
	};
	function createBoot({ Store, CD2, UI, Player, PlayerOld, Cd2Win, LegacyViewer, PlayerView, Exporter, BmEditor, ItemEditor, Toast, MoviePreview, OnlineSub, STYLE, hookPlayerScript, debounce }) {
		let intervals = [];
		let observers = [];
		let stopped = false;
		function stop() {
			stopped = true;
			for (const id of intervals) clearInterval(id);
			intervals = [];
			for (const mo of observers) try {
				mo.disconnect();
			} catch (e) {}
			observers = [];
			if (MoviePreview) try {
				MoviePreview.destroy();
			} catch (e) {}
			if (OnlineSub) try {
				OnlineSub.destroy();
			} catch (e) {}
		}
		function hasWebPlayer() {
			return new Promise((res) => {
				const ctrl = new AbortController();
				const timer = setTimeout(() => ctrl.abort(), 5e3);
				fetch("/public/media/cd-player.js", {
					method: "HEAD",
					cache: "force-cache",
					signal: ctrl.signal
				}).then((r) => res(r.ok), () => res(false)).finally(() => clearTimeout(timer));
			});
		}
		async function boot() {
			try {
				if (!window.indexedDB) {
					console.warn("[CD2PL·M] 需要 IndexedDB");
					try {
						Toast.show("浏览器不支持 IndexedDB，书签列表无法保存", 5e3);
					} catch (e) {}
					return;
				}
				mode.newUi = await hasWebPlayer();
				console.log("[CD2PL·M] v" + VERSION + " 界面模式：" + (mode.newUi ? "新版（书签刻度 + 直链换片，跨目录不刷新）" : "旧版（原版书签带 + CD2 播放器流程）"));
				const style = document.createElement("style");
				style.textContent = STYLE;
				document.head.appendChild(style);
				if (pageWin().__CD2PL_LOADED__) {
					const fix = document.createElement("style");
					fix.textContent = ".mc-player .pl-root,.ap-root .pl-root{position:absolute!important;inset:0!important;width:auto!important;height:auto!important;margin:0!important;padding:0!important;border:0!important;overflow:hidden!important;pointer-events:auto!important;background:none!important;font:inherit!important;color:inherit!important;}";
					document.head.appendChild(fix);
				}
				await Store.init();
				if (Store.settings.apiToken || Store.settings.tokenRoot) {
					Store.settings.apiToken = "";
					Store.settings.tokenRoot = "";
					Store.saveSettings();
				}
				UI.mount();
				UI.resumePending();
				const redecorate = debounce(() => {
					CD2.decorateRows();
					UI.updateStatus();
				}, 120);
				const mo = new MutationObserver(redecorate);
				mo.observe(document.body, {
					childList: true,
					subtree: true
				});
				observers.push(mo);
				CD2.decorateRows();
				if (stopped) return;
				if (mode.newUi) {
					if (MoviePreview) try {
						MoviePreview.mount();
					} catch (e) {
						console.warn("[CD2PL·M] 影片预览浮层挂载失败", e);
					}
					hookPlayerScript();
					let warned = false;
					intervals.push(setInterval(() => {
						try {
							Player.watch();
							Cd2Win.watch();
						} catch (e) {
							if (!warned) {
								warned = true;
								console.warn("[CD2PL·M] 播放器适配出错（只提示一次）", e);
							}
						}
					}, 300));
				} else intervals.push(setInterval(() => {
					try {
						const found = LegacyViewer.findVideo();
						if (found) PlayerOld.attach(found.video, found.overlay, found.mode);
						else if (PlayerOld.video) PlayerOld.detach();
					} catch (e) {
						console.warn("[CD2PL·M] 旧版播放器适配出错", e);
					}
				}, 600));
				if (pageWin().__CD2PL_LOADED__ || pageWin().__CD2PL2__) setTimeout(() => Toast.show("检测到旧版/新版单版脚本也在运行，建议停用它们（本脚本已覆盖两版界面）", 5e3), 800);
				console.log("[CD2PL·M] v" + VERSION + " 已加载");
				pageWin().__CD2PL_DBG = {
					VERSION,
					CD2,
					Store,
					UI,
					Exporter,
					PlayerView,
					BmEditor,
					ItemEditor,
					Toast,
					Cd2Win,
					MoviePreview,
					OnlineSub,
					stop,
					NEW_UI: () => mode.newUi
				};
			} catch (e) {
				console.error("[CD2PL·M] 启动失败", e);
				try {
					Toast.show("脚本启动失败：" + (e && e.message || "未知错误") + "（详见控制台）", 6e3);
				} catch (e2) {}
			}
		}
		boot.stop = stop;
		return boot;
	}
	var $ = (sel, root = document) => root.querySelector(sel);
	var $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
	var isVisible = (el) => {
		if (!el || !document.contains(el)) return false;
		const st = getComputedStyle(el);
		if (st.display === "none" || st.visibility === "hidden" || st.opacity === "0") return false;
		const r = el.getBoundingClientRect();
		return r.width > 0 && r.height > 0;
	};
	var download = (filename, content, mime) => {
		const blob = new Blob([content], { type: mime || "text/plain;charset=utf-8" });
		const url = URL.createObjectURL(blob);
		const a = document.createElement("a");
		a.href = url;
		a.download = filename;
		document.body.appendChild(a);
		a.click();
		setTimeout(() => {
			URL.revokeObjectURL(url);
			a.remove();
		}, 1e3);
	};
	function createCd2Page({ store, grpc, getUi }) {
		return {
			getPath() {
				try {
					const raw = new URLSearchParams(location.search).get("path");
					if (raw) return raw.startsWith("/") ? raw : "/" + raw;
				} catch (e) {}
				const bar = $(SEL.breadcrumbBar);
				if (!bar) {
					try {
						if (new URLSearchParams(location.search).get("page") === "files") return "/";
					} catch (e) {}
					return null;
				}
				let parts = $$(SEL.breadcrumbItem, bar).map((n) => (n.textContent || "").replace(/\s+/g, " ").trim()).filter((t) => t && !/^[/›>»]+$/.test(t));
				if (!parts.length) parts = (bar.textContent || "").replace(/\s+/g, "").split(/[/›>»]/).map((t) => t.trim()).filter(Boolean);
				parts = parts.filter((p) => !/^(root|根目录|主页|home|clouddrive)$/i.test(p));
				return parts.length ? "/" + parts.join("/") : "/";
			},
			mountOf(path) {
				const seg = String(path || "").split("/").filter(Boolean)[0];
				return seg ? "/" + seg : "/";
			},
			relOf(path, mount) {
				const p = String(path || "");
				const m = String(mount || "");
				if (m && m !== "/" && p.startsWith(m)) {
					const r = p.slice(m.length);
					return r.startsWith("/") ? r : "/" + r;
				}
				return p;
			},
			rows() {
				const scope = $(SEL.fileListScope) || document;
				let els = $$(SEL.fileRow, scope);
				if (!els.length) els = $$(SEL.fileRowAlt, scope);
				if (!els.length) els = $$(SEL.fileRowAria, scope);
				if (!els.length) els = $$(SEL.fileRowAria);
				const seen = new Set();
				const out = [];
				els.forEach((el) => {
					if (seen.has(el)) return;
					seen.add(el);
					const nameEl = $(SEL.fileName, el) || $(SEL.fileNameAlt, el) || $(SEL.fileNameGrid, el);
					let name = (nameEl ? nameEl.textContent : "").replace(/\s+/g, " ").trim();
					if (!name) name = (el.getAttribute("title") || "").replace(/\s+/g, " ").trim();
					if (!name) name = (el.getAttribute("aria-label") || "").replace(/^Open\s+/i, "").trim();
					if (!name || /^(添加云盘|添加云存储|Add Cloud)$/i.test(name)) return;
					const sizeTxt = (($(SEL.fileSize, el) || {}).textContent || "").trim();
					const iconEl = $(SEL.fileIcon, el);
					const iconCls = iconEl ? String(iconEl.className) : "";
					const isDir = !!$(SEL.folderIcon, el) || /folder/i.test(iconCls) || !/\.[a-z0-9]{2,5}$/i.test(name);
					out.push({
						el,
						name,
						sizeTxt,
						isDir
					});
				});
				return out;
			},
			isSelected(row) {
				const cb = $(SEL.rowCheckbox, row.el);
				if (cb && cb.checked) return true;
				const box = $(SEL.rowCheckboxBox, row.el);
				if (box && (box.getAttribute("aria-checked") === "true" || box.classList.contains("checked"))) return true;
				return row.el.classList.contains("selected") || row.el.classList.contains("active");
			},
			selectedRows() {
				return this.rows().filter((r) => this.isSelected(r) && !r.isDir);
			},
			decorateRows() {
				const canPlay = store.settings.useBuiltinPlayer && grpc.has();
				this.rows().forEach((row) => {
					if (row.isDir) {
						row.el.dataset.c2pDir = "1";
						if (row.el.dataset.c2pName !== row.name) row.el.dataset.c2pName = row.name;
						return;
					}
					if (row.el.dataset.plDecorated) return;
					if (!isMedia(row.name)) return;
					row.el.dataset.plDecorated = "1";
					row.el.classList.add("c2p-row");
					if (canPlay) {
						const pb = document.createElement("button");
						pb.className = "c2p-play";
						pb.type = "button";
						pb.title = "用内置播放器播放（列表/书签联动，浏览器放不了的格式不支持）";
						pb.textContent = "▶";
						const stop = (e) => {
							e.stopPropagation();
						};
						pb.addEventListener("mousedown", stop);
						pb.addEventListener("pointerdown", stop);
						pb.addEventListener("click", (e) => {
							e.preventDefault();
							e.stopPropagation();
							getUi().playRow(row);
						});
						row.el.appendChild(pb);
					}
					const cb = document.createElement("button");
					cb.className = "c2p-play2";
					cb.type = "button";
					cb.title = "用 CD2 播放器播放（支持全部格式，书签同样可用）";
					cb.textContent = "▶";
					const stop2 = (e) => {
						e.stopPropagation();
					};
					cb.addEventListener("mousedown", stop2);
					cb.addEventListener("pointerdown", stop2);
					cb.addEventListener("click", async (e) => {
						e.preventDefault();
						e.stopPropagation();
						await getUi().playRow(row, true);
					});
					row.el.appendChild(cb);
					const btn = document.createElement("button");
					btn.className = "c2p-add";
					btn.type = "button";
					btn.title = "加入播放列表";
					btn.textContent = "+";
					const stop = (e) => {
						e.stopPropagation();
					};
					btn.addEventListener("mousedown", stop);
					btn.addEventListener("pointerdown", stop);
					btn.addEventListener("click", (e) => {
						e.preventDefault();
						e.stopPropagation();
						getUi().addRow(row);
					});
					row.el.appendChild(btn);
				});
			}
		};
	}
	function createLegacyViewer({ isNewUi }) {
		return {
			findVideo() {
				const ov = $(SEL.viewerDialog) || $(SEL.viewerOverlay);
				if (ov && isVisible(ov)) {
					const v = $("video", ov) || $(SEL.viewerVideo, ov);
					if (v) return {
						overlay: ov,
						video: v,
						mode: "video"
					};
				}
				const sl = $(SEL.legacySlider);
				if (sl && isVisible(sl) && !isNewUi()) return {
					overlay: ov || document.body,
					video: this.sliderShim(sl),
					mode: "slider",
					slider: sl
				};
				const vids = $$("video").filter((v) => {
					if (v.closest(".c2p-pv")) return false;
					const r = v.getBoundingClientRect();
					return r.width > 240 && r.height > 135;
				});
				if (vids.length) {
					vids.sort((a, b) => {
						const ra = a.getBoundingClientRect();
						const rb = b.getBoundingClientRect();
						return rb.width * rb.height - ra.width * ra.height;
					});
					return {
						overlay: ov || vids[0].parentElement,
						video: vids[0],
						mode: "video"
					};
				}
				return null;
			},
			sliderShim(sl) {
				this._shims = this._shims || new WeakMap();
				if (this._shims.has(sl)) return this._shims.get(sl);
				const self = this;
				const shim = {
					paused: false,
					currentSrc: "",
					src: "",
					addEventListener() {},
					removeEventListener() {},
					getBoundingClientRect: () => sl.getBoundingClientRect()
				};
				Object.defineProperty(shim, "currentTime", {
					configurable: true,
					get: () => parseFloat(sl.getAttribute("aria-valuenow")) || 0,
					set: (v) => self.seekBySlider(sl, v)
				});
				Object.defineProperty(shim, "duration", {
					configurable: true,
					get: () => parseFloat(sl.getAttribute("aria-valuemax")) || 0
				});
				this._shims.set(sl, shim);
				return shim;
			},
			seekBySlider(sl, sec) {
				const r = sl.getBoundingClientRect();
				const max = parseFloat(sl.getAttribute("aria-valuemax")) || 0;
				if (!r.width || !max) return;
				const x = r.left + Math.min(Math.max(sec, 0), max) / max * r.width;
				const y = r.top + r.height / 2;
				const base = {
					bubbles: true,
					cancelable: true,
					view: window,
					clientX: x,
					clientY: y,
					button: 0,
					pointerId: 1,
					isPrimary: true,
					pointerType: "mouse"
				};
				const target = sl.parentElement || sl;
				target.dispatchEvent(new PointerEvent("pointerdown", Object.assign({ buttons: 1 }, base)));
				target.dispatchEvent(new PointerEvent("pointerup", Object.assign({ buttons: 0 }, base)));
			}
		};
	}
	function createNewPlayerPlaces(ctx) {
		return {
			placesKey() {
				return "clouddrive.filePlaces:" + location.origin;
			},
			readPlaces() {
				try {
					return JSON.parse(localStorage.getItem(this.placesKey()) || "{}");
				} catch (e) {
					return {};
				}
			},
			writePlaces(places) {
				try {
					localStorage.setItem(this.placesKey(), JSON.stringify(places));
				} catch (e) {}
			},
			stashPlaces(path) {
				const places = this.readPlaces();
				const old = places[path] || {};
				const rec = {
					at: Date.now(),
					length: old.length || 0,
					ms: Math.round(Math.max(0, this.now()) * 1e3)
				};
				places[path] = rec;
				this.writePlaces(places);
				return rec;
			},
			fixPlacesTick() {
				if (!this.swapCtx) return;
				const now = Date.now();
				if (now - (this._placesAt || 0) < 5e3) return;
				this._placesAt = now;
				const to = this.path();
				if (!to) return;
				const d = this.duration();
				const cur = this.now();
				if (!d || !Number.isFinite(cur)) return;
				const places = this.readPlaces();
				places[to] = {
					at: now,
					length: (places[to] || {}).length || 0,
					ms: Math.round(cur * 1e3)
				};
				this.writePlaces(places);
			},
			restorePlaces() {
				const ctx = this.swapCtx;
				if (!ctx) return;
				this.swapCtx = null;
				const last = this.path();
				const lastRec = last ? this.stashPlaces(last) : null;
				setTimeout(() => {
					if (!ctx.from || !ctx.fromPlaces) {
						if (last && lastRec) this._overwrite(last, lastRec);
						return;
					}
					try {
						const places = this.readPlaces();
						places[ctx.from] = ctx.fromPlaces;
						if (last && lastRec) places[last] = lastRec;
						this.writePlaces(places);
					} catch (e) {}
				}, 1200);
			},
			_overwrite(path, rec) {
				try {
					const places = this.readPlaces();
					places[path] = rec;
					this.writePlaces(places);
				} catch (e) {}
			}
		};
	}
	function createNewPlayerFacade({ grpc, onSwap }) {
		return Object.assign(createNewPlayerPlaces({}), {
			find() {
				const on = (e) => {
					if (!document.contains(e)) return false;
					const r = e.getBoundingClientRect();
					return r.width > 160 && r.height > 60;
				};
				const player = $$(SEL.mcPlayer).find(on);
				if (player) return player;
				const seek = $$(SEL.apSeek).find(on);
				return seek ? seek.closest(SEL.apRoot) || seek : null;
			},
			bind(el) {
				this.el = el;
				this.seekBar = $(SEL.seekBar, el);
				this.chrome = $(SEL.plRoot, el) || el;
				this.dec = this.video = null;
				this.refresh();
				this.calibrate();
			},
			refresh() {
				if (!this.el) return;
				wrapDecoders(pageWin().CdMedia);
				this.dec = null;
				for (const d of Hook.decoders) {
					if (d.destroyed) {
						Hook.decoders.delete(d);
						continue;
					}
					if (d.container && this.el.contains(d.container)) {
						this.dec = d;
						break;
					}
				}
				this.video = $(SEL.playerVideo, this.el);
			},
			aria(name) {
				return this.seekBar ? parseFloat(this.seekBar.getAttribute(name)) || 0 : 0;
			},
			calibrate() {
				this.scale = 1;
				const max = this.aria("aria-valuemax");
				const tEl = $(SEL.plTime, this.el) || $(SEL.apTime, this.el);
				if (!max || !tEl) return;
				const parts = (tEl.textContent || "").match(/−?\s*\d{1,2}:\d{2}(?::\d{2})?/g) || [];
				let total = 0;
				if (parts.length >= 2) {
					const rest = parts[1].indexOf("−") >= 0;
					total = parseTime(parts[1].replace("−", "")) + (rest ? parseTime(parts[0]) : 0);
				}
				if (!total) total = this.dec && this.dec.duration || 0;
				if (!total) return;
				const ratio = max / total;
				if (ratio > 500) this.scale = .001;
				else if (ratio > 50) this.scale = .01;
			},
			now() {
				const d = this.dec;
				if (d && !d.destroyed) {
					const t = d.now();
					if (Number.isFinite(t)) return t;
				}
				if (this.video) return this.video.currentTime || 0;
				return this.aria("aria-valuenow") * this.scale;
			},
			duration() {
				const d = this.dec;
				const v = this.video;
				if (d && !d.destroyed && d.duration) return d.duration;
				if (v && isFinite(v.duration) && v.duration > 0) return v.duration;
				return this.aria("aria-valuemax") * this.scale;
			},
			title() {
				const el = this.el;
				if (!el) return "";
				const t = $(SEL.plTitle, el) || $(SEL.apTitle, el) || $(SEL.plTitleBig, el) || $(SEL.mcDecLabel, el) || $(SEL.mcVideoLabel, el);
				return t ? (t.getAttribute("aria-label") || t.textContent || "").trim() : "";
			},
			path() {
				const d = this.dec;
				const v = this.video;
				let u = d && !d.destroyed && d.url || v && (v.currentSrc || v.src) || "";
				if (!u || u.startsWith("blob:")) return "";
				try {
					u = decodeURIComponent(String(u).split("?")[0]);
				} catch (e) {}
				const m = u.match(/\/static\/(?:https?:\/\/|https?\/)[^/]+\/(?:true|false)(\/.+)$/);
				return m ? m[1] : "";
			},
			flowing() {
				const t = this.now();
				const at = Date.now();
				const v = this.video;
				const ok = !(v && v.seeking || this.dec && this.dec.seeking) && this._flowAt && at - this._flowAt < 1500 && t > this._flowT + .15;
				if (!ok || at - this._flowAt > 600) {
					this._flowT = t;
					this._flowAt = at;
				}
				return !!ok;
			},
			chromeShown() {
				return !!this.el && (!this.chrome || !this.chrome.classList.contains("pl-hidden"));
			},
			async seek(t) {
				const d = this.dec;
				if (d && !d.destroyed) try {
					await d.seek(t);
					return true;
				} catch (e) {}
				const v = this.video;
				if (v && v.classList.contains("mc-video")) try {
					v.currentTime = t;
					return true;
				} catch (e) {}
				return this.seekByPointer(t);
			},
			seekByPointer(t) {
				const sl = this.seekBar;
				if (!sl) return false;
				const max = this.aria("aria-valuemax") * this.scale;
				const r = sl.getBoundingClientRect();
				if (!max || !r.width) return false;
				const x = r.left + clamp(t, 0, max) / max * r.width;
				const y = r.top + r.height / 2;
				const fire = (type, buttons) => sl.dispatchEvent(new PointerEvent(type, {
					bubbles: true,
					cancelable: true,
					composed: true,
					view: window,
					clientX: x,
					clientY: y,
					screenX: x,
					screenY: y,
					button: 0,
					buttons,
					pointerId: 1,
					pointerType: "mouse",
					isPrimary: true,
					detail: 1
				}));
				fire("pointerdown", 1);
				fire("pointermove", 1);
				fire("pointerup", 0);
				return true;
			},
			wake(x, y) {
				const now = Date.now();
				if (now - this._wakeAt < 1e3) return;
				this._wakeAt = now;
				const target = $(SEL.plTap, this.el) || this.el;
				const r = target.getBoundingClientRect();
				target.dispatchEvent(new PointerEvent("pointermove", {
					bubbles: true,
					pointerId: 1,
					pointerType: "mouse",
					isPrimary: true,
					clientX: x == null ? r.left + r.width / 2 : x,
					clientY: y == null ? r.top + r.height / 2 : y
				}));
			},
			swapCtx: null,
			async swapTo(fullPath, seek) {
				this.refresh();
				let dec = this.dec;
				if (!dec || dec.destroyed || !dec.player) {
					for (const d of Hook.decoders) if (!d.destroyed && d.player && this.el && this.el.contains(d.container)) {
						dec = d;
						this.dec = d;
						break;
					}
				}
				if (!dec || dec.destroyed || !dec.player) return false;
				let tpl = "";
				try {
					tpl = await grpc.templateUrl(grpc.abs(fullPath));
				} catch (e) {
					console.warn("[CD2PL·M] 换片拿直链失败", e);
					return false;
				}
				if (!tpl) return false;
				const url = grpc.buildDirect(tpl);
				const from = this.path();
				let fromPlaces = null;
				if (from && !this.swapCtx) fromPlaces = this.stashPlaces(from);
				else if (from) this.stashPlaces(from);
				const cleanup = async () => {
					const old = dec.player;
					if (old) {
						try {
							await old.stop(true);
						} catch (e) {}
						try {
							await old.destroy();
						} catch (e) {}
					}
					dec.player = null;
				};
				for (let tries = 0; tries < 3; tries++) {
					try {
						await cleanup();
						dec.opts.start = Math.max(0, seek || 0);
						await dec.open(url);
					} catch (e) {
						console.warn("[CD2PL·M] 换片 open 失败（第 " + (tries + 1) + " 次）", e);
						if (tries === 2) return false;
						await sleep(800);
						continue;
					}
					const t0 = Date.now();
					while (Date.now() - t0 < 12e3 && !(dec.duration > 0)) await sleep(250);
					if (dec.duration > 0) break;
					console.warn("[CD2PL·M] 换片后流未就绪（第 " + (tries + 1) + " 次），重试");
					if (tries === 2) return false;
					await sleep(800);
				}
				if (seek > 0) {
					const t0 = Date.now();
					while (Date.now() - t0 < 8e3 && !(dec.duration > 0)) await sleep(150);
					if (dec.duration > 0 && dec.seek) try {
						await dec.seek(Math.min(seek, dec.duration - 2));
					} catch (e) {}
				}
				const name = fullPath.split("/").pop();
				const tEl = $(SEL.plTitles, this.el) || $(SEL.plTitle, this.el);
				if (tEl) tEl.textContent = name;
				this.swapCtx = this.swapCtx || {
					from,
					fromPlaces
				};
				onSwap();
				return true;
			}
		});
	}
	function createCd2WindowMode({ store, toast }) {
		return {
			rz: null,
			tg: null,
			dragBound: null,
			watch() {
				const mc = $(SEL.mcPlayer);
				if (!mc) {
					if (this.rz) {
						this.rz = this.tg = null;
						this.dragBound = null;
					}
					return;
				}
				this.ensureToggle(mc);
				if (store.settings.cd2WinMode) {
					const seek = mc.querySelector(SEL.seekPlain);
					if ((seek ? parseFloat(seek.getAttribute("aria-valuemax") || "0") : 0) > 0) this.apply(mc);
					else if (mc.classList.contains("c2p-win")) this.restore(mc);
				} else this.restore(mc);
			},
			apply(mc) {
				if (!mc.classList.contains("c2p-win")) {
					mc.classList.add("c2p-win");
					if (!store.settings.cd2WinRect) {
						const w = 560, h = 316;
						store.settings.cd2WinRect = {
							x: Math.max(8, innerWidth - w - 24),
							y: Math.max(8, innerHeight - h - 24),
							w,
							h
						};
						store.saveSettings();
					}
					this.paintRect(mc);
				}
				this.ensureHandles(mc);
			},
			restore(mc) {
				mc.classList.remove("c2p-win");
				mc.classList.remove("c2p-win-drag");
				mc.style.removeProperty("--c2p-win-x");
				mc.style.removeProperty("--c2p-win-y");
				mc.style.removeProperty("--c2p-win-w");
				mc.style.removeProperty("--c2p-win-h");
				if (this.rz) {
					this.rz.remove();
					this.rz = null;
				}
				this.paintToggle();
			},
			ensureToggle(mc) {
				if (!this.tg || !mc.contains(this.tg)) {
					if (this.tg) this.tg.remove();
					const tg = document.createElement("button");
					tg.type = "button";
					tg.className = "c2p-win-tg";
					tg.addEventListener("pointerdown", (e) => e.stopPropagation());
					mc.appendChild(tg);
					this.tg = tg;
				}
				if (!this.tgDocBound) {
					this.tgDocBound = true;
					document.addEventListener("click", (e) => {
						const tg = e.target && e.target.closest && e.target.closest(".c2p-win-tg");
						if (!tg || !this.tg || tg !== this.tg) return;
						e.preventDefault();
						e.stopPropagation();
						store.settings.cd2WinMode = !store.settings.cd2WinMode;
						store.saveSettings();
						this.watch();
						toast.show(store.settings.cd2WinMode ? "已切换为窗口播放（位置和开关都会记住）" : "已恢复全屏播放", 1500);
					}, true);
				}
				this.paintToggle();
			},
			paintToggle() {
				if (!this.tg) return;
				const win = !!store.settings.cd2WinMode;
				this.tg.textContent = win ? "⛶" : "⧉";
				this.tg.title = win ? "恢复全屏播放" : "窗口化播放（右下浮窗，按住画面拖动移动，位置和状态会记住）";
			},
			paintRect(mc) {
				const r = store.settings.cd2WinRect;
				if (!r) return;
				mc.style.setProperty("--c2p-win-x", r.x + "px");
				mc.style.setProperty("--c2p-win-y", r.y + "px");
				mc.style.setProperty("--c2p-win-w", r.w + "px");
				mc.style.setProperty("--c2p-win-h", r.h + "px");
			},
			saveRect(mc) {
				const x = parseFloat(mc.style.getPropertyValue("--c2p-win-x")) || 0;
				const y = parseFloat(mc.style.getPropertyValue("--c2p-win-y")) || 0;
				const w = parseFloat(mc.style.getPropertyValue("--c2p-win-w")) || 560;
				const h = parseFloat(mc.style.getPropertyValue("--c2p-win-h")) || 316;
				store.settings.cd2WinRect = {
					x: Math.round(x),
					y: Math.round(y),
					w: Math.round(w),
					h: Math.round(h)
				};
				store.saveSettings();
			},
			ensureHandles(mc) {
				if (!this.dragBound) {
					this.dragBound = true;
					let sx = 0, sy = 0, ox = 0, oy = 0, dragging = false, pid = null;
					mc.addEventListener("pointerdown", (e) => {
						if (e.button !== 0) return;
						if (e.target.closest("button, .pl-seek, [role=\"slider\"], .pl-top, .c2p-win-tg, .c2p-win-rz")) return;
						sx = e.clientX;
						sy = e.clientY;
						ox = parseFloat(mc.style.getPropertyValue("--c2p-win-x")) || 0;
						oy = parseFloat(mc.style.getPropertyValue("--c2p-win-y")) || 0;
						dragging = false;
						pid = e.pointerId;
						const move = (ev) => {
							if (ev.pointerId !== pid) return;
							const dx = ev.clientX - sx, dy = ev.clientY - sy;
							if (!dragging && Math.abs(dx) + Math.abs(dy) < 6) return;
							if (!dragging) {
								dragging = true;
								try {
									mc.setPointerCapture(ev.pointerId);
								} catch (err) {}
								mc.classList.add("c2p-win-drag");
							}
							const nx = clamp(ox + dx, 4, Math.max(4, innerWidth - 120));
							const ny = clamp(oy + dy, 4, Math.max(4, innerHeight - 80));
							mc.style.setProperty("--c2p-win-x", nx + "px");
							mc.style.setProperty("--c2p-win-y", ny + "px");
						};
						const up = (ev) => {
							mc.removeEventListener("pointermove", move, true);
							mc.removeEventListener("pointerup", up, true);
							mc.removeEventListener("pointercancel", up, true);
							if (dragging) {
								mc.classList.remove("c2p-win-drag");
								this.saveRect(mc);
								const eat = (ce) => {
									ce.stopPropagation();
									ce.preventDefault();
								};
								mc.addEventListener("click", eat, {
									capture: true,
									once: true
								});
								setTimeout(() => mc.removeEventListener("click", eat, true), 300);
							}
							dragging = false;
						};
						mc.addEventListener("pointermove", move, true);
						mc.addEventListener("pointerup", up, true);
						mc.addEventListener("pointercancel", up, true);
					}, true);
				}
				if (!this.rz || !mc.contains(this.rz)) {
					if (this.rz) this.rz.remove();
					const rz = document.createElement("div");
					rz.className = "c2p-win-rz";
					rz.title = "拖动调整大小";
					mc.appendChild(rz);
					this.rz = rz;
					let sx = 0, sy = 0, ow = 0, oh = 0;
					rz.addEventListener("pointerdown", (e) => {
						if (e.button !== 0) return;
						e.preventDefault();
						e.stopPropagation();
						try {
							rz.setPointerCapture(e.pointerId);
						} catch (err) {}
						sx = e.clientX;
						sy = e.clientY;
						const cs = mc.style;
						ow = parseFloat(cs.getPropertyValue("--c2p-win-w")) || 560;
						oh = parseFloat(cs.getPropertyValue("--c2p-win-h")) || 316;
						const move = (ev) => {
							const nw = clamp(ow + ev.clientX - sx, 320, innerWidth - 40);
							const nh = clamp(oh + ev.clientY - sy, 200, innerHeight - 40);
							mc.style.setProperty("--c2p-win-w", nw + "px");
							mc.style.setProperty("--c2p-win-h", nh + "px");
						};
						const up = () => {
							rz.removeEventListener("pointermove", move);
							rz.removeEventListener("pointerup", up);
							rz.removeEventListener("pointercancel", up);
							this.saveRect(mc);
						};
						rz.addEventListener("pointermove", move);
						rz.addEventListener("pointerup", up);
						rz.addEventListener("pointercancel", up);
					});
				}
			}
		};
	}
	function addBookmarkAt(ctx, t) {
		let auto = false;
		if (!ctx.item) {
			if (!ctx.autoRegister()) {
				ctx.toast.show("认不出当前视频，请先在文件列表里用 ＋ 加入");
				return;
			}
			auto = true;
		}
		t = Math.max(0, Math.floor(t || 0));
		const b = {
			id: uid(),
			t,
			label: fmtTime(t),
			note: "",
			color: ""
		};
		ctx.item.bookmarks = ctx.item.bookmarks || [];
		ctx.item.bookmarks.push(b);
		if (ctx.list) ctx.store.putList(ctx.list);
		ctx.render();
		ctx.ui.renderMarks();
		ctx.toast.show("已加书签 " + fmtTime(t) + (auto ? "（已自动加入列表）" : "") + "　·　右键可改标题");
	}
	function editBookmark(ctx, b, anchorEl) {
		ctx.bmEditor.show({
			b,
			item: ctx.item,
			list: ctx.list,
			anchorEl,
			onDone: () => {
				ctx.render();
				ctx.ui.renderMarks();
				ctx.ui.renderLists();
			}
		});
	}
	function findJumpTarget(marks, cur, dir) {
		const sorted = marks.slice().sort((a, b) => a.t - b.t);
		if (!sorted.length) return null;
		return dir > 0 ? sorted.find((b) => b.t > cur + 1) || null : sorted.slice().reverse().find((b) => b.t < cur - 1) || null;
	}
	function createNewUiBandView(ctx) {
		const { np, store, ui, playerView } = ctx;
		return {
			position() {
				const sl = np.seekBar;
				const shown = !!sl && np.chromeShown();
				this.shown = shown;
				if (!shown || !this.bar) {
					this.hideChrome();
					return;
				}
				const r = sl.getBoundingClientRect();
				if (r.width < 60 || r.height < 4) {
					this.hideChrome();
					return;
				}
				const railTop = r.top + (r.height - 4) / 2;
				this.geo = {
					left: r.left,
					right: r.right,
					top: railTop
				};
				const b = this.bar.style;
				b.display = "block";
				b.left = Math.round(r.left) + "px";
				b.width = Math.round(r.width) + "px";
				b.top = Math.round(railTop - 9) + "px";
				const pb = this.pbtn;
				if (!pb) return;
				const anchor = $(SEL.plTime, np.el) || $(SEL.apTime, np.el) || $(SEL.plTransport, np.el);
				const firstBtn = $(SEL.plToolsFirstBtn, np.el);
				const lim = firstBtn ? firstBtn.getBoundingClientRect().left : innerWidth;
				let x = r.left;
				let y = r.top - 36;
				if (anchor) {
					const a = anchor.getBoundingClientRect();
					if (a.right + 96 < lim) {
						x = a.right + 14;
						y = a.top + a.height / 2 - 13;
					}
				}
				pb.style.display = "inline-block";
				pb.style.left = Math.round(x) + "px";
				pb.style.top = Math.round(y) + "px";
			},
			timeAt(clientX) {
				const g = this.geo;
				const d = np.duration();
				if (!g || !d) return null;
				return clamp((clientX - g.left) / (g.right - g.left || 1), 0, 1) * d;
			},
			build() {
				const bar = document.createElement("div");
				bar.className = "c2p-bm-bar";
				bar.innerHTML = "<div class=\"c2p-bm-head\"></div>";
				document.body.appendChild(bar);
				this.bar = bar;
				this.head = $(".c2p-bm-head", bar);
				const pbtn = document.createElement("button");
				pbtn.className = "c2p-pbtn";
				pbtn.type = "button";
				pbtn.textContent = "＋ 书签";
				pbtn.title = "在当前时间打一个书签（快捷键 B）";
				const stop = (e) => e.stopPropagation();
				pbtn.addEventListener("mousedown", stop);
				pbtn.addEventListener("pointerdown", stop);
				pbtn.addEventListener("pointermove", (e) => np.wake(e.clientX, e.clientY));
				pbtn.addEventListener("click", (e) => {
					e.preventDefault();
					e.stopPropagation();
					this.add();
				});
				document.body.appendChild(pbtn);
				this.pbtn = pbtn;
				const qbtn = document.createElement("button");
				qbtn.className = "c2p-bm-quick";
				qbtn.type = "button";
				qbtn.title = "在这个时间点加书签";
				qbtn.addEventListener("mousedown", stop);
				qbtn.addEventListener("pointermove", (e) => np.wake(e.clientX, e.clientY));
				qbtn.addEventListener("click", (e) => {
					e.preventDefault();
					e.stopPropagation();
					if (this.quickT != null) this.addAt(this.quickT);
					this.hideQuick();
				});
				document.body.appendChild(qbtn);
				this.qbtn = qbtn;
				this.onMove = (e) => this.hover(e.clientX, e.clientY);
				document.addEventListener("mousemove", this.onMove);
			},
			bind() {
				this.onKey = (e) => {
					if (e.ctrlKey || e.metaKey || e.altKey) return;
					const tag = (e.target.tagName || "").toLowerCase();
					if (tag === "input" || tag === "textarea" || e.target.isContentEditable) return;
					if (!this.el || playerView.isOpen) return;
					const k = e.key;
					if (k === "b" || k === "B") {
						e.preventDefault();
						this.add();
					} else if (k === "[") {
						e.preventDefault();
						this.jump(-1);
					} else if (k === "]") {
						e.preventDefault();
						this.jump(1);
					}
				};
				document.addEventListener("keydown", this.onKey, true);
			},
			hideChrome() {
				this.geo = null;
				if (this.bar) this.bar.style.display = "none";
				if (this.pbtn) this.pbtn.style.display = "none";
				this.hideQuick();
			},
			hideQuick() {
				this.quickT = null;
				if (this.qbtn) this.qbtn.classList.remove("on");
			},
			marks() {
				return this.item && this.item.bookmarks ? this.item.bookmarks : [];
			},
			render() {
				if (!this.bar) return;
				$$(".c2p-bm-mark", this.bar).forEach((m) => m.remove());
				const dur = np.duration();
				this.marks().forEach((b) => {
					const el = document.createElement("div");
					el.className = "c2p-bm-mark";
					el.style.left = (dur ? clamp(b.t / dur, 0, 1) * 100 : 0) + "%";
					el.title = fmtTime(b.t) + "  " + (b.label && b.label !== fmtTime(b.t) ? b.label : "") + (b.note ? " · " + b.note : "");
					el.addEventListener("pointermove", (e) => np.wake(e.clientX, e.clientY));
					el.addEventListener("click", (e) => {
						e.stopPropagation();
						this.seek(b.t);
					});
					el.addEventListener("dblclick", (e) => {
						e.stopPropagation();
						this.edit(b, el);
					});
					el.addEventListener("contextmenu", (e) => {
						e.preventDefault();
						e.stopPropagation();
						this.edit(b, el);
					});
					this.bindDrag(el, b);
					this.bar.appendChild(el);
				});
				this.renderHead();
			},
			renderHead() {
				if (!this.head) return;
				const d = np.duration();
				this.head.style.left = d ? clamp(np.now() / d, 0, 1) * 100 + "%" : "0%";
			},
			bindDrag(el, b) {
				el.addEventListener("mousedown", (e) => {
					if (e.button !== 0) return;
					e.preventDefault();
					e.stopPropagation();
					const move = (ev) => {
						const t = this.timeAt(ev.clientX);
						if (t == null) return;
						b.t = Math.floor(t);
						const d = np.duration() || 1;
						el.style.left = clamp(b.t / d, 0, 1) * 100 + "%";
						el.title = fmtTime(b.t);
						np.wake(ev.clientX, ev.clientY);
					};
					const up = async () => {
						document.removeEventListener("mousemove", move);
						document.removeEventListener("mouseup", up);
						if (this.list) await store.putList(this.list);
						this.render();
						ui.renderMarks();
						ui.renderLists();
					};
					document.addEventListener("mousemove", move);
					document.addEventListener("mouseup", up);
				});
			}
		};
	}
	function createNewUiBookmarkBand({ np, store, cd2, toast, ui, bmEditor, resumeTip, playerView }) {
		return Object.assign(createNewUiBandView({
			np,
			store,
			cd2,
			toast,
			ui,
			bmEditor,
			resumeTip,
			playerView
		}), {
			ctx() {
				const self = this;
				return {
					get item() {
						return self.item;
					},
					get list() {
						return self.list;
					},
					store,
					toast,
					ui,
					bmEditor,
					autoRegister: () => this.autoRegister(),
					render: () => this.render()
				};
			},
			watch() {
				const el = np.find();
				if (!el) {
					if (this.el) this.detach();
					return;
				}
				if (el !== this.el) this.attach(el);
				else np.refresh();
				this.syncItem();
				this.position();
				this.renderHead();
				this.trackProgress();
				np.fixPlacesTick();
				const dur = np.duration();
				if (dur > 0 && this._renderedDur !== dur) {
					this._renderedDur = dur;
					this.render();
				}
				if (!this.resumed && np.duration() > 0) {
					this.resumed = true;
					this.maybeResume();
				}
			},
			attach(el) {
				this.detach();
				this.el = el;
				np.bind(el);
				this.build();
				this.bind();
			},
			detach() {
				this.saveProgress();
				np.restorePlaces();
				if (this.bar) this.bar.remove();
				if (this.pbtn) this.pbtn.remove();
				if (this.qbtn) this.qbtn.remove();
				if (this.onMove) document.removeEventListener("mousemove", this.onMove);
				if (this.onKey) document.removeEventListener("keydown", this.onKey, true);
				this.bar = this.pbtn = this.qbtn = this.head = null;
				this.onMove = this.onKey = null;
				this.el = this.item = this.list = null;
				this.key = "";
				this.geo = null;
				this.shown = false;
				this.resumed = false;
				this.progTick = 0;
				np.el = np.seekBar = np.chrome = np.dec = np.video = null;
				np._flowAt = 0;
			},
			syncItem() {
				const key = np.path() || "title:" + np.title();
				if (key === this.key) return;
				this.key = key;
				this.resumed = false;
				this.resolve();
				this.render();
			},
			resolve() {
				const full = np.path();
				const name = (full || np.title()).split("/").pop();
				const all = store.allItems();
				let hit = null;
				if (full) hit = all.find((p) => joinMount(p.item.mount, p.item.rel) === full) || null;
				if (!hit && name) hit = all.find((p) => String(p.item.rel || "").split("/").pop() === name) || null;
				this.item = hit ? hit.item : null;
				this.list = hit ? hit.list : null;
			},
			saveProgress() {
				const d = np.duration();
				if (!this.item || !this.list || !d) return;
				const cur = np.now();
				this.item.progress = cur > d - 60 ? 0 : Math.floor(cur);
				this.item.duration = Math.round(d);
				store.putList(this.list);
			},
			trackProgress() {
				const now = Date.now();
				if (now - this.progTick < 5e3) return;
				this.progTick = now;
				this.saveProgress();
			},
			maybeResume() {
				if (!this.item) return;
				const p = this.item.progress || 0;
				if (p > 60 && np.now() < 20) resumeTip.show(p, () => this.seek(p));
			},
			hover(x, y) {
				const q = this.qbtn;
				if (!q) return;
				if (!this.geo) this.position();
				const g = this.geo;
				if (!g) {
					this.hideQuick();
					return;
				}
				if (q.classList.contains("on")) {
					const qr = q.getBoundingClientRect();
					if (x >= qr.left && x <= qr.right && y >= qr.top && y <= qr.bottom) {
						np.wake(x, y);
						return;
					}
				}
				if (!this.shown || x < g.left - 8 || x > g.right + 8 || y < g.top - 26 || y > g.top + 16) {
					this.hideQuick();
					return;
				}
				const t = this.timeAt(x);
				if (t == null) return;
				np.wake(x, y);
				this.quickT = t;
				q.textContent = "+ " + fmtTime(t);
				q.style.left = Math.round(clamp(x, g.left + 44, g.right - 44)) + "px";
				q.style.top = Math.round(g.top - 36) + "px";
				q.classList.add("on");
			},
			async seek(t) {
				const d = np.duration();
				if (d) t = clamp(t, 0, Math.max(0, d - 1));
				this.renderHead();
				return np.seek(t);
			},
			autoRegister() {
				const list = store.active;
				if (!list) return false;
				let full = np.path();
				if (!full) {
					const name = np.title();
					const dir = cd2.getPath();
					if (!name || !dir) return false;
					full = dir.replace(/\/+$/, "") + "/" + name;
				}
				const mount = cd2.mountOf(full);
				const rel = cd2.relOf(full, mount);
				const exist = list.items.find((it) => joinMount(it.mount, it.rel) === full);
				if (exist) {
					this.item = exist;
					this.list = list;
					return true;
				}
				const base = rel.split("/").pop();
				const it = {
					id: uid(),
					mount,
					rel,
					title: base.replace(/\.[a-z0-9]{2,5}$/i, ""),
					size: 0,
					duration: Math.round(np.duration() || 0),
					progress: 0,
					bookmarks: []
				};
				list.items.push(it);
				store.putList(list);
				this.item = it;
				this.list = list;
				ui.renderLists();
				return true;
			},
			add() {
				if (!this.el) return;
				this.addAt(Math.floor(np.now()));
			},
			addAt(t) {
				addBookmarkAt(this.ctx(), t);
			},
			edit(b, anchorEl) {
				editBookmark(this.ctx(), b, anchorEl);
			},
			jump(dir) {
				const marks = this.marks().slice().sort((a, b) => a.t - b.t);
				if (!marks.length) {
					toast.show("这一集还没有书签");
					return;
				}
				const target = findJumpTarget(marks, np.now(), dir);
				if (target) this.seek(target.t);
				else toast.show(dir > 0 ? "后面没有书签了" : "前面没有书签了");
			}
		});
	}
	function createLegacyBandView(ctx) {
		const { store, ui, playerView } = ctx;
		return {
			position() {
				if (!this.bar || !this.video) return;
				const r = this.video.getBoundingClientRect();
				const isSlider = this.mode === "slider";
				if (!r.width || (isSlider ? r.height < 8 : r.width < 120 || r.height < 80)) {
					this.hideChrome();
					return;
				}
				if (!isSlider) {
					if (!isVisible(this.video)) {
						this.detach();
						return;
					}
					const curSrc = this.video.currentSrc || this.video.src || "";
					if (curSrc && curSrc !== this.lastSrc) this.syncVideo();
				}
				const off = store.settings.barOffset;
				const barTop = isSlider ? r.top + (r.height - 16) / 2 : r.bottom - off;
				this.bar.style.display = "block";
				this.bar.style.left = Math.round(r.left) + "px";
				this.bar.style.width = Math.round(r.width) + "px";
				this.bar.style.top = Math.round(barTop) + "px";
				this.bar.style.pointerEvents = isSlider ? "none" : "";
				if (this.pbtn) {
					this.pbtn.style.display = "inline-block";
					this.pbtn.style.left = Math.round(r.left + 12) + "px";
					this.pbtn.style.top = Math.round(barTop - 30) + "px";
				}
				if (this.hot) {
					this.hot.style.display = "block";
					this.hot.style.left = Math.round(r.left) + "px";
					this.hot.style.width = Math.round(r.width) + "px";
					this.hot.style.top = Math.round(barTop - 46) + "px";
				}
			},
			timeAt(clientX) {
				if (!this.track || !this.video || !this.video.duration) return null;
				const r = this.track.getBoundingClientRect();
				return clamp((clientX - r.left) / (r.width || 1), 0, 1) * this.video.duration;
			},
			build() {
				const bar = document.createElement("div");
				bar.className = "c2p-obm-bar";
				bar.innerHTML = "<div class=\"c2p-obm-track\"><div class=\"c2p-obm-head\"></div></div>";
				document.body.appendChild(bar);
				this.bar = bar;
				this.track = $(".c2p-obm-track", bar);
				this.head = $(".c2p-obm-head", bar);
				bar.addEventListener("click", (e) => {
					if (e.target.classList.contains("c2p-obm-mark")) return;
					const t = this.timeAt(e.clientX);
					if (t != null && this.video) this.video.currentTime = t;
				});
				const pbtn = document.createElement("button");
				pbtn.className = "c2p-opbtn";
				pbtn.type = "button";
				pbtn.textContent = "+ 书签";
				pbtn.title = "在当前时间打一个书签（快捷键 B）";
				pbtn.addEventListener("mousedown", (e) => e.stopPropagation());
				pbtn.addEventListener("click", (e) => {
					e.preventDefault();
					e.stopPropagation();
					this.add();
				});
				document.body.appendChild(pbtn);
				this.pbtn = pbtn;
				const hot = document.createElement("div");
				hot.className = "c2p-obm-hot";
				document.body.appendChild(hot);
				this.hot = hot;
				const qbtn = document.createElement("button");
				qbtn.className = "c2p-obm-quick";
				qbtn.type = "button";
				document.body.appendChild(qbtn);
				this.qbtn = qbtn;
				this.onMove = (e) => {
					if (!this.hot || !this.qbtn || !this.bar || !this.video) return;
					const h = this.hot.getBoundingClientRect();
					const q = this.qbtn.getBoundingClientRect();
					const inHot = e.clientX >= h.left && e.clientX <= h.right && e.clientY >= h.top && e.clientY <= h.bottom;
					const inBtn = e.clientX >= q.left && e.clientX <= q.right && e.clientY >= q.top && e.clientY <= q.bottom;
					if (inHot || inBtn) {
						const t = this.timeAt(e.clientX);
						if (t == null) return;
						this.quickT = t;
						this.qbtn.textContent = "+ " + fmtTime(t);
						this.qbtn.style.left = Math.round(e.clientX) + "px";
						this.qbtn.style.top = Math.round(h.top - 18) + "px";
						this.qbtn.classList.add("on");
					} else if (this.qbtn.classList.contains("on")) {
						this.qbtn.classList.remove("on");
						this.quickT = null;
					}
				};
				document.addEventListener("mousemove", this.onMove);
				this.qbtn.addEventListener("mousedown", (e) => e.stopPropagation());
				this.qbtn.addEventListener("click", (e) => {
					e.preventDefault();
					e.stopPropagation();
					if (this.quickT != null) this.addAt(this.quickT);
					this.qbtn.classList.remove("on");
					this.quickT = null;
				});
				this.position();
			},
			hideChrome() {
				if (this.bar) this.bar.style.display = "none";
				if (this.pbtn) this.pbtn.style.display = "none";
				if (this.hot) this.hot.style.display = "none";
				if (this.qbtn) this.qbtn.classList.remove("on");
			},
			marks() {
				return this.item && this.item.bookmarks ? this.item.bookmarks : [];
			},
			render() {
				if (!this.track) return;
				$$(".c2p-obm-mark", this.track).forEach((m) => m.remove());
				const dur = this.video && this.video.duration ? this.video.duration : 0;
				this.marks().forEach((b) => {
					const el = document.createElement("div");
					el.className = "c2p-obm-mark" + (b.color ? " c2p-obm-" + b.color : "");
					el.style.left = (dur ? clamp(b.t / dur, 0, 1) * 100 : 0) + "%";
					el.dataset.id = b.id;
					el.title = fmtTime(b.t) + (b.label && b.label !== fmtTime(b.t) ? "  " + b.label : "") + (b.note ? " · " + b.note : "");
					el.addEventListener("click", (e) => {
						e.stopPropagation();
						if (this.video) this.video.currentTime = b.t;
					});
					el.addEventListener("dblclick", (e) => {
						e.stopPropagation();
						this.edit(b, el);
					});
					el.addEventListener("contextmenu", (e) => {
						e.preventDefault();
						e.stopPropagation();
						this.edit(b, el);
					});
					this.bindDrag(el, b);
					this.track.appendChild(el);
				});
				this.renderHead();
			},
			renderHead() {
				if (!this.head || !this.video) return;
				const d = this.video.duration || 0;
				this.head.style.left = d ? clamp(this.video.currentTime / d, 0, 1) * 100 + "%" : "0%";
			},
			bindDrag(el, b) {
				el.addEventListener("mousedown", (e) => {
					if (e.button !== 0) return;
					e.preventDefault();
					e.stopPropagation();
					const move = (ev) => {
						const t = this.timeAt(ev.clientX);
						if (t == null) return;
						b.t = Math.floor(t);
						const d = this.video.duration || 1;
						el.style.left = clamp(b.t / d, 0, 1) * 100 + "%";
						el.title = fmtTime(b.t);
					};
					const up = async () => {
						document.removeEventListener("mousemove", move);
						document.removeEventListener("mouseup", up);
						if (this.list) await store.putList(this.list);
						el.title = fmtTime(b.t) + (b.label && b.label !== fmtTime(b.t) ? "  " + b.label : "") + (b.note ? " · " + b.note : "");
						ui.renderMarks();
					};
					document.addEventListener("mousemove", move);
					document.addEventListener("mouseup", up);
				});
			},
			bind() {
				if (this.onKey) return;
				this.onKey = (e) => {
					const tag = (e.target.tagName || "").toLowerCase();
					if (tag === "input" || tag === "textarea" || e.target.isContentEditable) return;
					if (playerView.isOpen) return;
					if (!this.video || !isVisible(this.overlay)) return;
					if (e.key === "b" || e.key === "B") {
						e.preventDefault();
						this.add();
					} else if (e.key === "n" || e.key === "N") {
						e.preventDefault();
						this.jump(1);
					} else if (e.key === "p" || e.key === "P") {
						e.preventDefault();
						this.jump(-1);
					}
				};
				document.addEventListener("keydown", this.onKey);
			},
			unbind() {
				if (this.onKey) document.removeEventListener("keydown", this.onKey);
				this.onKey = null;
			}
		};
	}
	function createLegacyBookmarkBand({ store, cd2, toast, ui, bmEditor, resumeTip, playerView }) {
		return Object.assign(createLegacyBandView({
			store,
			cd2,
			toast,
			ui,
			bmEditor,
			resumeTip,
			playerView
		}), {
			ctx() {
				const self = this;
				return {
					get item() {
						return self.item;
					},
					get list() {
						return self.list;
					},
					store,
					toast,
					ui,
					bmEditor,
					autoRegister: () => this.autoRegister(),
					render: () => this.render()
				};
			},
			attach(video, overlay, mode) {
				if (this.video === video) return;
				this.detach();
				this.video = video;
				this.overlay = overlay;
				this.mode = mode || "video";
				this.build();
				this.syncVideo();
				this.bind();
				if (this.mode === "video") {
					this._onMeta = () => {
						this.syncVideo();
						setTimeout(() => this.maybeResume(), 350);
					};
					this._onDur = () => this.syncVideo();
					this._onTime = () => {
						this.renderHead();
						this.trackProgress();
					};
					video.addEventListener("loadedmetadata", this._onMeta);
					video.addEventListener("durationchange", this._onDur);
					video.addEventListener("timeupdate", this._onTime);
				}
				this.tick = setInterval(() => {
					this.position();
					if (this.mode === "slider") {
						this.renderHead();
						this.trackProgress();
					}
				}, 250);
				if (this.mode === "slider") setTimeout(() => this.maybeResume(), 900);
			},
			syncVideo() {
				if (!this.video) return;
				this.lastSrc = this.video.currentSrc || this.video.src || "";
				this.resolve();
				this.render();
			},
			trackProgress() {
				if (!this.item || !this.video || !this.list) return;
				const now = Date.now();
				if (now - (this.progTick || 0) < 5e3) return;
				this.progTick = now;
				const d = this.video.duration || 0;
				if (!d) return;
				const cur = this.video.currentTime || 0;
				this.item.progress = cur > d - 60 ? 0 : Math.floor(cur);
				this.item.duration = Math.round(d);
				store.putList(this.list);
			},
			maybeResume() {
				if (!this.item || !this.video) return;
				const p = this.item.progress || 0;
				if (p > 60 && (this.video.currentTime || 0) < 10) resumeTip.show(p, () => {
					this.video.currentTime = p;
				});
			},
			detach() {
				if (this.item && this.list && this.video) {
					const d = this.video.duration || 0;
					if (d) {
						const cur = this.video.currentTime || 0;
						this.item.progress = cur > d - 60 ? 0 : Math.floor(cur);
						store.putList(this.list);
					}
				}
				clearInterval(this.tick);
				this.tick = null;
				if (this.video && this._onMeta) {
					this.video.removeEventListener("loadedmetadata", this._onMeta);
					this.video.removeEventListener("durationchange", this._onDur);
					this.video.removeEventListener("timeupdate", this._onTime);
				}
				this._onMeta = this._onDur = this._onTime = null;
				if (this.bar) this.bar.remove();
				if (this.pbtn) this.pbtn.remove();
				if (this.hot) this.hot.remove();
				if (this.qbtn) this.qbtn.remove();
				if (this.onMove) document.removeEventListener("mousemove", this.onMove);
				this.bar = this.track = this.head = this.pbtn = null;
				this.hot = this.qbtn = null;
				this.onMove = null;
				this.mode = "video";
				this.video = this.overlay = this.item = this.list = null;
				this.lastSrc = "";
				this.unbind();
			},
			resolve() {
				const src = this.video ? this.video.currentSrc || this.video.src || "" : "";
				let hit = null;
				if (src && !src.startsWith("blob:")) {
					let clean = src.split("?")[0];
					try {
						clean = decodeURIComponent(clean);
					} catch (e) {}
					for (const pair of store.allItems()) {
						const base = String(pair.item.rel || "").split("/").pop();
						if (!base) continue;
						if (clean.endsWith(base) || clean.includes(pair.item.rel)) {
							hit = pair;
							break;
						}
					}
				}
				if (!hit) {
					const parts = [];
					if (this.overlay) parts.push(this.overlay.textContent || "");
					const tEl = $(SEL.viewerTitle);
					if (tEl) parts.push(tEl.textContent || "");
					const hay = parts.join(" ").replace(/\s+/g, " ");
					if (hay) for (const pair of store.allItems()) {
						const base = String(pair.item.rel || "").split("/").pop();
						if (base && hay.includes(base)) {
							hit = pair;
							break;
						}
						if (pair.item.title && hay.includes(pair.item.title)) {
							hit = pair;
							break;
						}
					}
				}
				this.item = hit ? hit.item : null;
				this.list = hit ? hit.list : null;
			},
			videoName() {
				const src = this.video ? this.video.currentSrc || this.video.src || "" : "";
				if (src && !src.startsWith("blob:")) try {
					const m = decodeURIComponent(src.split("?")[0]).match(/\/([^/]+\.(?:mp4|mkv|m4v|mov|webm|ts|avi|flv|wmv))$/i);
					if (m) return m[1];
				} catch (e) {}
				const tEl = $(SEL.viewerTitle, this.overlay || document) || $(SEL.viewerTitle);
				if (tEl) {
					const t = (tEl.textContent || "").replace(/\s+/g, " ").trim();
					if (/\.(mp4|mkv|m4v|mov|webm|ts|avi|flv|wmv)$/i.test(t)) return t;
				}
				if (this.overlay) {
					const m = (this.overlay.textContent || "").replace(/\s+/g, " ").trim().match(/([^/\\]*?\.(?:mp4|mkv|m4v|mov|webm|ts|avi|flv|wmv))\b/i);
					if (m) return m[1].replace(/^[\s\d/]+/, "").trim();
				}
				return "";
			},
			autoRegister() {
				const list = store.active;
				if (!list) return false;
				const name = this.videoName();
				const dir = cd2.getPath();
				if (!name || !dir) return false;
				const mount = cd2.mountOf(dir);
				const rel = cd2.relOf(dir, mount) + "/" + name;
				const exist = list.items.find((it) => it.mount === mount && it.rel === rel);
				if (exist) {
					this.item = exist;
					this.list = list;
					return true;
				}
				const it = {
					id: uid(),
					mount,
					rel,
					title: name.replace(/\.[a-z0-9]{2,5}$/i, ""),
					size: 0,
					duration: Math.round(this.video.duration || 0),
					progress: 0,
					bookmarks: []
				};
				list.items.push(it);
				store.putList(list);
				this.item = it;
				this.list = list;
				ui.renderLists();
				return true;
			},
			add() {
				if (!this.video) return;
				this.addAt(Math.floor(this.video.currentTime || 0));
			},
			addAt(t) {
				addBookmarkAt(this.ctx(), t);
			},
			edit(b, anchorEl) {
				editBookmark(this.ctx(), b, anchorEl);
			},
			jump(dir) {
				const marks = this.marks().slice().sort((a, b) => a.t - b.t);
				if (!marks.length || !this.video) return;
				const target = findJumpTarget(marks, this.video.currentTime, dir);
				if (target) this.video.currentTime = target.t;
			},
			onKey: null
		});
	}
	var DRAWER_TEMPLATE = `
<button class="c2p-fab" type="button" title="播放列表与书签（Ctrl+L）｜可拖动">📕 书签</button>
<aside class="c2p-drawer">
  <div class="c2p-grip" title="拖动调整大小"></div>
  <header class="c2p-hd">
    <span class="c2p-title">播放列表</span>
    <button class="c2p-mp-cfg" type="button" title="影片预览设置">⚙</button>
    <button class="c2p-pin" type="button" title="钉住">钉</button>
    <button class="c2p-x" type="button" title="关闭">×</button>
  </header>
  <div class="c2p-mp-cfgpanel">
    <div class="c2p-mp-cfgrow c2p-mp-cfgrow-on"><label class="c2p-mp-cfgon" title="鼠标停在文件夹行上预览影片信息（读取同目录 .nfo 与本地海报；没有 .nfo 时显示文件清单）。有缓存立即显示，无缓存停留触发延时后读取。仅新版界面（核心 1.2.x）有效。"><input type="checkbox" class="c2p-mp-on"> 启用悬停预览影片信息</label></div>
    <div class="c2p-mp-cfgrow"><span class="c2p-mp-cfgk">触发延时</span><input type="number" class="c2p-mp-delay" min="0" max="5000" step="50" title="无缓存时鼠标停留多久才开始读取"><span class="c2p-mp-cfgu">ms</span></div>
    <div class="c2p-mp-cfgrow"><span class="c2p-mp-cfgk">隐藏延时</span><input type="number" class="c2p-mp-hidedelay" min="0" max="5000" step="50" title="鼠标离开行/浮层后多久隐藏"><span class="c2p-mp-cfgu">ms</span></div>
    <div class="c2p-mp-cfgrow"><span class="c2p-mp-cfgk">缓存有效期</span><input type="number" class="c2p-mp-ttl" min="1" max="90" step="1" title="超过后视为无缓存，重新读取"><span class="c2p-mp-cfgu">天</span></div>
    <div class="c2p-mp-cfgrow"><span class="c2p-mp-cfgk">缓存上限</span><input type="number" class="c2p-mp-max" min="10" max="5000" step="10" title="超过后自动淘汰最旧的缓存"><span class="c2p-mp-cfgu">条</span></div>
    <div class="c2p-mp-cfgrow c2p-mp-cfgstat"><span class="c2p-mp-stats">缓存：读取中…</span><button class="c2p-mp-clear" type="button">清空缓存</button></div>
    <div class="c2p-tip">有缓存立即显示；无缓存才等触发延时后读取。缓存存在浏览器本地（IndexedDB：cd2pl_mip）；点浮层里的「↻ 刷新」可强制重读当前文件夹。</div>
  </div>
  <label class="c2p-topbar" title="勾选：点列表/书签用内置播放器（脚本自带的简易播放器，直接拉起、不刷新页面，跨目录也一样；浏览器放不了的格式不支持）。
不勾：交给 CD2 自带播放器（支持全部格式和字幕/音轨），换目录时地址栏会跟着走，方便看文件在哪个目录；新版界面播放器开着时还能跨目录直接换片不刷新。

令牌全自动使用网页登录状态，无需配置任何东西。文件行上绿色 ▶ = 内置播放器，蓝色 ▶ = CD2 播放器，两者书签通用。">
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
	function createDrawerBindings(ctx) {
		const { Store, CD2, Toast, BmEditor } = ctx;
		return { bind() {
			const r = this.root;
			const fab = $(".c2p-fab", r);
			let fabMoved = false;
			fab.addEventListener("mousedown", (e) => {
				if (e.button !== 0) return;
				e.preventDefault();
				fabMoved = false;
				const sx = e.clientX;
				const sy = e.clientY;
				const rect = fab.getBoundingClientRect();
				const x0 = rect.left;
				const y0 = rect.top;
				const move = (ev) => {
					if (!fabMoved && Math.abs(ev.clientX - sx) < 4 && Math.abs(ev.clientY - sy) < 4) return;
					fabMoved = true;
					fab.style.cursor = "grabbing";
					const nx = clamp(x0 + ev.clientX - sx, 4, innerWidth - rect.width - 4);
					const ny = clamp(y0 + ev.clientY - sy, 4, innerHeight - rect.height - 4);
					fab.style.left = Math.round(nx) + "px";
					fab.style.top = Math.round(ny) + "px";
					fab.style.right = "auto";
					fab.style.bottom = "auto";
				};
				const up = () => {
					document.removeEventListener("mousemove", move);
					document.removeEventListener("mouseup", up);
					fab.style.cursor = "";
					if (fabMoved) {
						const r2 = fab.getBoundingClientRect();
						Store.settings.fabPos = {
							x: Math.round(r2.left),
							y: Math.round(r2.top)
						};
						Store.saveSettings();
					}
				};
				document.addEventListener("mousemove", move);
				document.addEventListener("mouseup", up);
			});
			fab.addEventListener("click", () => {
				if (fabMoved) {
					fabMoved = false;
					return;
				}
				this.setOpen(!this.open);
			});
			$(".c2p-x", r).addEventListener("click", () => {
				this.setOpen(false);
				Store.settings.pinned = false;
				Store.saveSettings();
			});
			$(".c2p-pin", r).addEventListener("click", () => {
				Store.settings.pinned = !Store.settings.pinned;
				r.classList.toggle("c2p-pinned", Store.settings.pinned);
				Store.saveSettings();
				Toast.show(Store.settings.pinned ? "已钉住" : "已取消钉住");
			});
			$$(".c2p-tabs button", r).forEach((b) => {
				b.addEventListener("click", () => {
					this.tab = b.dataset.tab;
					$$(".c2p-tabs button", r).forEach((x) => x.classList.toggle("on", x === b));
					$$(".c2p-pane", r).forEach((p) => p.classList.toggle("on", p.dataset.pane === this.tab));
					Store.settings.tab = this.tab;
					Store.saveSettings();
					this.renderAll();
				});
			});
			$(".c2p-new", r).addEventListener("click", async () => {
				const name = prompt("列表名称", "新列表");
				if (!name) return;
				const l = Store.newList(name.trim());
				await Store.putList(l);
				Store.settings.activeListId = l.id;
				await Store.saveSettings();
				this.renderAll();
			});
			$(".c2p-sel", r).addEventListener("change", async (e) => {
				Store.settings.activeListId = e.target.value;
				await Store.saveSettings();
				this.renderLists();
				this.renderMarks();
			});
			$(".c2p-rename", r).addEventListener("click", async () => {
				const l = Store.active;
				if (!l) return;
				const name = prompt("重命名列表", l.name);
				if (!name) return;
				l.name = name.trim();
				await Store.putList(l);
				this.renderAll();
			});
			$(".c2p-del-list", r).addEventListener("click", async () => {
				const l = Store.active;
				if (!l) return;
				if (!confirm("删除列表「" + l.name + "」及其 " + l.items.length + " 个条目？")) return;
				await Store.deleteList(l.id);
				this.renderAll();
			});
			$(".c2p-replace", r).addEventListener("click", () => this.bulkReplace());
			$(".c2p-add-sel", r).addEventListener("click", () => this.addSelected());
			$(".c2p-bulk-del", r).addEventListener("click", async () => {
				const l = Store.active;
				if (!l) return;
				const sel = $$(".c2p-item.sel", r).map((el) => el.dataset.id);
				if (!sel.length) {
					Toast.show("先选中条目");
					return;
				}
				if (!confirm("删除选中的 " + sel.length + " 个条目？")) return;
				l.items = l.items.filter((it) => !sel.includes(it.id));
				await Store.putList(l);
				this.renderLists();
				this.renderMarks();
			});
			$$("input[name=c2p-tpl]", r).forEach((inp) => {
				inp.addEventListener("change", () => this.renderExport());
			});
			$(".c2p-dav-base", r).addEventListener("input", debounce((e) => {
				Store.settings.davBase = e.target.value.trim();
				Store.saveSettings();
				this.renderExport();
			}, 400));
			$(".c2p-dav-reset", r).addEventListener("click", () => {
				Store.settings.davBase = CRED_ORIGIN + "/dav";
				Store.saveSettings();
				this.renderExport();
				Toast.show("已改为当前页面地址");
			});
			$(".c2p-check", r).addEventListener("click", () => this.runCheck());
			$(".c2p-export-m3u", r).addEventListener("click", () => this.exportM3U());
			$(".c2p-exp-all", r).addEventListener("click", () => this.exportAll());
			$(".c2p-exp-one", r).addEventListener("click", () => this.exportOne());
			$(".c2p-import-json", r).addEventListener("change", (e) => this.importFile(e));
			$(".c2p-check-all", r).addEventListener("click", () => this.checkAll());
			$(".c2p-clean-bad", r).addEventListener("click", () => this.cleanBad());
			$(".c2p-bm-chapter", r).addEventListener("change", (e) => {
				Store.settings.m3uWithBookmarks = e.target.checked;
				Store.saveSettings();
			});
			$(".c2p-use-pv", r).checked = !!Store.settings.useBuiltinPlayer;
			$(".c2p-use-pv", r).addEventListener("change", (e) => {
				Store.settings.useBuiltinPlayer = e.target.checked;
				Store.saveSettings();
				$$("[data-pl-decorated]", document.body).forEach((el) => {
					delete el.dataset.plDecorated;
					el.classList.remove("c2p-row");
					$$(".c2p-play", el).forEach((b) => b.remove());
					$$(".c2p-play2", el).forEach((b) => b.remove());
					$$(".c2p-add", el).forEach((b) => b.remove());
				});
				CD2.decorateRows();
			});
			$(".c2p-only-bm", r).addEventListener("change", () => this.renderLists());
			const mpOn = $(".c2p-mp-on", r);
			const mpCfgBtn = $(".c2p-mp-cfg", r);
			const mpPanel = $(".c2p-mp-cfgpanel", r);
			const mpRef = ctx.MoviePreview || null;
			if (!(ctx.getNewUi ? ctx.getNewUi() : true)) {
				if (mpCfgBtn) mpCfgBtn.style.display = "none";
			} else {
				mpOn.checked = Store.settings.moviePreview !== false;
				mpOn.addEventListener("change", (e) => {
					Store.settings.moviePreview = e.target.checked;
					Store.saveSettings();
					if (!e.target.checked && mpRef) mpRef.hide();
					Toast.show(e.target.checked ? "已开启悬停预览影片信息" : "已关闭悬停预览影片信息");
				});
				const bindNum = (sel, key, min, max, def) => {
					const inp = $(sel, r);
					if (!inp) return;
					inp.value = Store.settings[key];
					inp.addEventListener("change", () => {
						let v = parseInt(inp.value, 10);
						if (!Number.isFinite(v)) v = def;
						v = clamp(v, min, max);
						inp.value = v;
						Store.settings[key] = v;
						Store.saveSettings();
						if (mpRef && key === "moviePreviewCacheMax" && mpRef.trimCache) mpRef.trimCache();
						if (key === "moviePreviewCacheMax") refreshMpStats();
					});
				};
				const refreshMpStats = async () => {
					const st = $(".c2p-mp-stats", r);
					if (!st) return;
					if (!mpRef || !mpRef.cacheStats) {
						st.textContent = "缓存：不可用";
						return;
					}
					try {
						const s = await mpRef.cacheStats();
						st.textContent = "缓存：" + s.count + " 条" + (s.bytes ? " / " + fmtSize(s.bytes) : "") + "（上限 " + Store.settings.moviePreviewCacheMax + " 条）";
					} catch (e) {
						st.textContent = "缓存：读取失败";
					}
				};
				bindNum(".c2p-mp-delay", "moviePreviewDelay", 0, 5e3, 500);
				bindNum(".c2p-mp-hidedelay", "moviePreviewHideDelay", 0, 5e3, 200);
				bindNum(".c2p-mp-ttl", "moviePreviewCacheDays", 1, 90, 7);
				bindNum(".c2p-mp-max", "moviePreviewCacheMax", 10, 5e3, 999);
				mpCfgBtn.addEventListener("click", () => {
					const on = !mpPanel.classList.contains("on");
					mpPanel.classList.toggle("on", on);
					mpCfgBtn.classList.toggle("on", on);
					if (on) refreshMpStats();
				});
				$(".c2p-mp-clear", r).addEventListener("click", async () => {
					if (mpRef && mpRef.clearCache) await mpRef.clearCache();
					await refreshMpStats();
					Toast.show("已清空预览缓存");
				});
			}
			this._onDocKey = (e) => {
				const tag = (e.target.tagName || "").toLowerCase();
				if (tag === "input" || tag === "textarea" || e.target.isContentEditable) return;
				if ((e.ctrlKey || e.metaKey) && (e.key === "l" || e.key === "L")) {
					e.preventDefault();
					this.setOpen(!this.open);
				}
				if (e.key === "Escape" && this.open && !BmEditor.el) {
					e.preventDefault();
					e.stopPropagation();
					this.setOpen(false);
				}
			};
			document.addEventListener("keydown", this._onDocKey);
			const hd = $(".c2p-hd", r);
			hd.addEventListener("mousedown", (e) => {
				if (e.button !== 0) return;
				if (e.target.closest("button, input, select")) return;
				e.preventDefault();
				const rect = this.drawer.getBoundingClientRect();
				const sx = e.clientX;
				const sy = e.clientY;
				const x0 = rect.left;
				const y0 = rect.top;
				r.classList.add("c2p-resizing");
				const move = (ev) => {
					const nx = clamp(x0 + ev.clientX - sx, 80 - rect.width, innerWidth - 80);
					const ny = clamp(y0 + ev.clientY - sy, 0, innerHeight - 50);
					this.drawer.style.left = Math.round(nx) + "px";
					this.drawer.style.top = Math.round(ny) + "px";
				};
				const up = () => {
					document.removeEventListener("mousemove", move);
					document.removeEventListener("mouseup", up);
					r.classList.remove("c2p-resizing");
					this.saveRect();
				};
				document.addEventListener("mousemove", move);
				document.addEventListener("mouseup", up);
			});
			hd.addEventListener("dblclick", (e) => {
				if (e.target.closest("button, input, select")) return;
				Store.settings.drawerRect = null;
				Store.saveSettings();
				this.applyRect();
				Toast.show("已复位位置");
			});
			$(".c2p-grip", r).addEventListener("mousedown", (e) => {
				if (e.button !== 0) return;
				e.preventDefault();
				const rect = this.drawer.getBoundingClientRect();
				const sx = e.clientX;
				const sy = e.clientY;
				const w0 = rect.width;
				const h0 = rect.height;
				r.classList.add("c2p-resizing");
				const move = (ev) => {
					const nw = clamp(w0 + ev.clientX - sx, 280, innerWidth - rect.left - 8);
					const maxH = Math.min(Math.round(innerHeight * .66), innerHeight - rect.top - 8);
					const nh = clamp(h0 + ev.clientY - sy, 200, Math.max(200, maxH));
					this.drawer.style.width = Math.round(nw) + "px";
					this.drawer.style.height = Math.round(nh) + "px";
				};
				const up = () => {
					document.removeEventListener("mousemove", move);
					document.removeEventListener("mouseup", up);
					r.classList.remove("c2p-resizing");
					this.saveRect();
				};
				document.addEventListener("mousemove", move);
				document.addEventListener("mouseup", up);
			});
			this._onResize = debounce(() => {
				if (!this.open) return;
				const rect = this.drawer.getBoundingClientRect();
				if (rect.left > innerWidth - 80 || rect.top > innerHeight - 50 || rect.right < 60) this.applyRect();
			}, 200);
			window.addEventListener("resize", this._onResize);
			$(".c2p-body", r).addEventListener("scroll", debounce((e) => {
				Store.settings.scrollTop = e.target.scrollTop;
				Store.saveSettings();
			}, 300));
		} };
	}
	function createDrawerShell(ctx) {
		const { Store, CD2, TEMPLATE } = ctx;
		return Object.assign(createDrawerBindings(ctx), {
			mount() {
				const root = document.createElement("div");
				root.className = "c2p-root";
				root.innerHTML = TEMPLATE;
				document.body.appendChild(root);
				this.root = root;
				this.drawer = $(".c2p-drawer", root);
				this.applyTheme();
				this.themeMo = new MutationObserver(() => this.applyTheme());
				this.themeMo.observe(document.documentElement, {
					attributes: true,
					attributeFilter: ["data-theme", "class"]
				});
				this.bind();
				this.renderAll();
				this.restoreState();
			},
			unmount() {
				if (this.themeMo) {
					this.themeMo.disconnect();
					this.themeMo = null;
				}
				if (this._onDocKey) {
					document.removeEventListener("keydown", this._onDocKey);
					this._onDocKey = null;
				}
				if (this._onResize) {
					window.removeEventListener("resize", this._onResize);
					this._onResize = null;
				}
				if (this.root) {
					this.root.remove();
					this.root = null;
				}
				this.drawer = null;
				this.open = false;
			},
			applyFabPos() {
				const fab = $(".c2p-fab", this.root);
				if (!fab) return;
				const p = Store.settings.fabPos;
				if (!p || typeof p.x !== "number") return;
				const rect = fab.getBoundingClientRect();
				const w = rect.width || 88;
				const h = rect.height || 34;
				fab.style.left = Math.round(clamp(p.x, 4, Math.max(4, innerWidth - w - 4))) + "px";
				fab.style.top = Math.round(clamp(p.y, 4, Math.max(4, innerHeight - h - 4))) + "px";
				fab.style.right = "auto";
				fab.style.bottom = "auto";
			},
			restoreState() {
				const s = Store.settings;
				this.applyRect();
				this.applyFabPos();
				if (s.tab && s.tab !== this.tab && s.tab !== "marks") {
					this.tab = s.tab;
					$$(".c2p-tabs button", this.root).forEach((b) => b.classList.toggle("on", b.dataset.tab === this.tab));
					$$(".c2p-pane", this.root).forEach((p) => p.classList.toggle("on", p.dataset.pane === this.tab));
				}
				if (s.pinned) this.root.classList.add("c2p-pinned");
				if (s.drawerOpen || s.pinned) this.setOpen(true);
				const body = $(".c2p-body", this.root);
				if (body && s.scrollTop > 0) requestAnimationFrame(() => {
					body.scrollTop = s.scrollTop;
				});
			},
			applyRect() {
				const saved = Store.settings.drawerRect;
				const vw = innerWidth;
				const vh = innerHeight;
				const maxH = Math.max(240, Math.round(vh * .66));
				let w = vw < 720 ? Math.min(vw - 16, 420) : 360;
				let h = Math.min(vh, maxH);
				let x = vw - w;
				let y = 0;
				if (saved && saved.w && saved.h) {
					w = clamp(saved.w, 260, vw - 20);
					h = clamp(saved.h, 200, maxH);
					x = clamp(saved.x, 0, Math.max(0, vw - 80));
					y = clamp(saved.y, 0, Math.max(0, vh - 50));
				}
				this.drawer.style.width = w + "px";
				this.drawer.style.height = h + "px";
				this.drawer.style.left = x + "px";
				this.drawer.style.top = y + "px";
			},
			saveRect() {
				const r = this.drawer.getBoundingClientRect();
				Store.settings.drawerRect = {
					x: Math.round(r.left),
					y: Math.round(r.top),
					w: Math.round(r.width),
					h: Math.round(r.height)
				};
				Store.saveSettings();
			},
			applyTheme() {
				if (!this.root) return;
				const pageDark = (document.documentElement.getAttribute("data-theme") || "").toLowerCase() === "dark" || document.documentElement.classList.contains("dark");
				const mode = Store.settings.uiTheme || "auto";
				const dark = mode === "dark" || mode === "auto" && pageDark;
				const PAL = dark ? {
					bg: "28,28,30",
					soft: "44,44,46",
					fg: "248,249,250",
					sub: "152,152,159",
					bd: "56,56,58",
					hl: "77,171,247"
				} : {
					bg: "248,249,250",
					soft: "233,236,239",
					fg: "33,37,41",
					sub: "89,95,102",
					bd: "222,226,230",
					hl: "13,110,253"
				};
				const a = clamp(parseFloat(Store.settings.uiOpacity != null ? Store.settings.uiOpacity : 1), .2, 1);
				const rgba = (rgb, alpha) => "rgba(" + rgb + "," + alpha + ")";
				const st = this.root.style;
				st.setProperty("--c2p-bg", rgba(PAL.bg, a));
				st.setProperty("--c2p-soft", rgba(PAL.soft, Math.min(1, a + .15)));
				st.setProperty("--c2p-fg", rgba(PAL.fg, 1));
				st.setProperty("--c2p-sub", rgba(PAL.sub, Math.max(.55, a)));
				st.setProperty("--c2p-bd", rgba(PAL.bd, Math.max(.35, a)));
				st.setProperty("--c2p-hl", rgba(PAL.hl, 1));
				this.root.classList.toggle("c2p-dark", dark);
				this.root.classList.toggle("c2p-light", !dark);
			},
			setOpen(v) {
				this.open = v;
				if (v) this.applyRect();
				this.root.classList.toggle("c2p-open", v);
				Store.settings.drawerOpen = v;
				Store.saveSettings();
			}
		});
	}
	function createPlaylistPanel(ctx) {
		const { Store, CD2, Toast, Player, PlayerView, BmEditor, ItemEditor } = ctx;
		return {
			async addBatch() {},
			renderAll() {
				this.renderLists();
				this.renderMarks();
				this.renderExport();
			},
			updateStatus() {
				const st = $(".c2p-status", this.root);
				if (!st) return;
				const p = CD2.getPath();
				const l = Store.active;
				st.textContent = (p || "路径未识别") + " · " + CD2.rows().length + " 行 · " + (l ? l.items.length : 0) + " 条目";
			},
			renderLists() {
				const r = this.root;
				const sel = $(".c2p-sel", r);
				const l = Store.active;
				this.updateStatus();
				sel.innerHTML = Store.lists.filter((x) => x.id !== "__single").map((x) => "<option value=\"" + esc(x.id) + "\"" + (x.id === (l && l.id) ? " selected" : "") + ">" + esc(x.name) + " (" + x.items.length + ")</option>").join("");
				const box = $(".c2p-items", r);
				if (!l) {
					box.innerHTML = "<div class=\"c2p-empty\">还没有列表</div>";
					return;
				}
				if (!l.items.length) {
					box.innerHTML = "<div class=\"c2p-empty\">在文件列表里悬停文件，点右侧的 <b>+</b> 加入</div>";
					return;
				}
				if (!this._openBm) this._openBm = new Set(Array.isArray(Store.settings.openBm) ? Store.settings.openBm : []);
				const items = $(".c2p-only-bm", r).checked ? l.items.filter((it) => (it.bookmarks || []).length) : l.items;
				if (!items.length) {
					box.innerHTML = "<div class=\"c2p-empty\">没有带书签的条目</div>";
					return;
				}
				box.innerHTML = items.map((it) => {
					const n = (it.bookmarks || []).length;
					const cs = it.checkState || "";
					const open = this._openBm && this._openBm.has(it.id);
					const cls = "c2p-item" + (cs === "bad" ? " is-bad" : "") + (open ? " bm-open" : "");
					const dot = cs ? "<span class=\"c2p-dot c2p-dot-" + cs + "\" title=\"" + (cs === "ok" ? "文件存在" : cs === "bad" ? "文件已失效" : "未确认") + "\"></span>" : "";
					const name = it.alias || it.title || (it.rel || "").split("/").pop();
					const hover = it.mount + it.rel + (it.note ? "\n备注：" + it.note : "");
					const bmBtn = n ? "<button class=\"c2p-item-btn c2p-item-bm" + (open ? " on" : "") + "\" title=\"展开/收起书签\" type=\"button\">" + n + " 签 ▾</button>" : "<span class=\"c2p-item-badge\">" + dot + "</span>";
					let html = "<div class=\"" + cls + "\" draggable=\"true\" data-id=\"" + esc(it.id) + "\" title=\"" + esc(hover) + "\"><input type=\"checkbox\" class=\"c2p-item-cb\" title=\"勾选后可批量操作\"><span class=\"c2p-item-drag\">≡</span><div class=\"c2p-item-main\"><div class=\"c2p-item-title\">" + esc(name) + (it.note ? " <span class=\"c2p-item-note\">" + esc(it.note) + "</span>" : "") + "</div></div>" + bmBtn + "<button class=\"c2p-item-btn c2p-item-edit\" title=\"改显示名 / 备注 / 地址（地址默认锁定）\" type=\"button\">✎</button><button class=\"c2p-item-btn c2p-item-del\" title=\"移除\" type=\"button\">×</button></div>";
					if (open && n) html += "<div class=\"c2p-bms\" data-for=\"" + esc(it.id) + "\">" + [...it.bookmarks].sort((a, b) => a.t - b.t).map((b) => "<div class=\"c2p-bms-row\" title=\"点击跳播 · 右键编辑\" data-bm=\"" + esc(b.id) + "\"><span class=\"c2p-bms-t\">" + esc(fmtTime(b.t)) + "</span><span class=\"c2p-bms-l\">" + esc(b.label || "") + "</span><span class=\"c2p-bms-n\">" + esc(b.note || "") + "</span><button class=\"c2p-bms-x\" type=\"button\" title=\"删书签\">×</button></div>").join("") + "</div>";
					return html;
				}).join("");
				$$(".c2p-item", box).forEach((el) => {
					const id = el.dataset.id;
					const find = () => l.items.find((x) => x.id === id);
					const cb = $(".c2p-item-cb", el);
					if (cb) cb.addEventListener("change", () => el.classList.toggle("sel", cb.checked));
					el.addEventListener("click", async (e) => {
						if (e.target.closest(".c2p-item-btn") || e.target === cb) return;
						const it = find();
						if (it) await this.playItem(it);
					});
					const bmBtn = $(".c2p-item-bm", el);
					if (bmBtn) bmBtn.addEventListener("click", () => {
						this._openBm = this._openBm || new Set();
						if (this._openBm.has(id)) this._openBm.delete(id);
						else this._openBm.add(id);
						Store.settings.openBm = [...this._openBm];
						Store.saveSettings();
						this.renderLists();
					});
					$(".c2p-item-edit", el).addEventListener("click", (e) => {
						e.stopPropagation();
						const it = find();
						if (it) ItemEditor.show({
							item: it,
							list: l,
							anchorEl: el,
							onDone: () => this.renderLists()
						});
					});
					$(".c2p-item-del", el).addEventListener("click", async (e) => {
						e.stopPropagation();
						l.items = l.items.filter((x) => x.id !== id);
						if (this._openBm) this._openBm.delete(id);
						Store.settings.openBm = this._openBm ? [...this._openBm] : [];
						await Store.putList(l);
						Store.saveSettings();
						this.renderLists();
						this.renderExport();
					});
					el.addEventListener("dragstart", (e) => {
						e.dataTransfer.effectAllowed = "move";
						e.dataTransfer.setData("text/plain", id);
						el.classList.add("dragging");
					});
					el.addEventListener("dragend", () => el.classList.remove("dragging"));
					el.addEventListener("dragover", (e) => {
						e.preventDefault();
						const after = e.offsetY > el.offsetHeight / 2;
						el.classList.toggle("drop-after", after);
						el.classList.toggle("drop-before", !after);
					});
					el.addEventListener("dragleave", () => {
						el.classList.remove("drop-after", "drop-before");
					});
					el.addEventListener("drop", async (e) => {
						e.preventDefault();
						const srcId = e.dataTransfer.getData("text/plain");
						el.classList.remove("drop-after", "drop-before");
						if (!srcId || srcId === id) return;
						const after = e.offsetY > el.offsetHeight / 2;
						const from = l.items.findIndex((x) => x.id === srcId);
						if (from < 0) return;
						const [moved] = l.items.splice(from, 1);
						let to = l.items.findIndex((x) => x.id === id);
						if (to < 0) to = l.items.length;
						l.items.splice(after ? to + 1 : to, 0, moved);
						await Store.putList(l);
						this.renderLists();
					});
				});
				$$(".c2p-bms", box).forEach((sub) => {
					const it = l.items.find((x) => x.id === sub.dataset.for);
					if (!it) return;
					$$(".c2p-bms-row", sub).forEach((el) => {
						const b = (it.bookmarks || []).find((x) => x.id === el.dataset.bm);
						if (!b) return;
						el.addEventListener("click", async (e) => {
							if (e.target.classList.contains("c2p-bms-x")) return;
							if (Player.item === it && Player.el) {
								Player.seek(b.t);
								Toast.show("跳到 " + fmtTime(b.t));
							} else {
								await this.playItem(it, b.t);
								Toast.show("切到「" + (it.alias || it.title || it.rel) + "」" + fmtTime(b.t));
							}
						});
						el.addEventListener("contextmenu", (e) => {
							e.preventDefault();
							BmEditor.show({
								b,
								item: it,
								list: l,
								anchorEl: el,
								onDone: () => {
									this.renderLists();
									if (Player.item === it) Player.render();
								}
							});
						});
						$(".c2p-bms-x", el).addEventListener("click", async (e) => {
							e.stopPropagation();
							it.bookmarks = (it.bookmarks || []).filter((x) => x.id !== b.id);
							await Store.putList(l);
							this.renderLists();
							if (Player.item === it) Player.render();
							if (PlayerView.isOpen && PlayerView.item === it) PlayerView.paintMarks();
						});
					});
				});
			},
			renderMarks() {
				this.renderLists();
			}
		};
	}
	function normBookmark(b) {
		return {
			id: uid(),
			t: b.t,
			label: String(b.label || fmtTime(b.t)).slice(0, 200),
			note: typeof b.note === "string" ? b.note.slice(0, 2e3) : "",
			color: typeof b.color === "string" ? b.color.slice(0, 32) : ""
		};
	}
	function safeBookmarks(raw) {
		if (!Array.isArray(raw)) return [];
		return raw.filter((b) => b && typeof b === "object" && typeof b.t === "number" && Number.isFinite(b.t));
	}
	function createExportPanel(ctx) {
		const { Store, CD2, Toast, Exporter } = ctx;
		return {
			renderExport() {
				const r = this.root;
				const l = Store.active;
				const tpl = ($("input[name=c2p-tpl]:checked", r) || {}).value || "dav";
				$(".c2p-dav-base", r).value = Store.settings.davBase;
				const theme = Store.settings.uiTheme || "auto";
				$$("input[name=c2p-ui-theme]", r).forEach((inp) => {
					inp.checked = inp.value === theme;
					inp.addEventListener("change", () => {
						Store.settings.uiTheme = inp.value;
						Store.saveSettings();
						this.applyTheme();
					});
				});
				const op = $(".c2p-ui-opacity", r);
				op.value = clamp(parseFloat(Store.settings.uiOpacity != null ? Store.settings.uiOpacity : 1), .2, 1);
				$(".c2p-ui-opacity-val", r).textContent = Math.round(op.value * 100) + "%";
				op.addEventListener("input", debounce(() => {
					Store.settings.uiOpacity = parseFloat(op.value);
					$(".c2p-ui-opacity-val", r).textContent = Math.round(op.value * 100) + "%";
					Store.saveSettings();
					this.applyTheme();
				}, 120));
				const cd2win = $(".c2p-cd2win", r);
				if (cd2win) cd2win.parentElement.style.display = "none";
				$(".c2p-dav-row", r).style.display = tpl === "dav" ? "" : "none";
				$(".c2p-local-row", r).style.display = tpl === "local" ? "" : "none";
				$(".c2p-local-row", r).textContent = Object.entries(Store.settings.mountMap || {}).map(([m, p]) => m + "  →  " + p).join("\n");
				const first = l && l.items[0] ? Exporter.url(l.items[0], tpl, Store.settings) : "";
				$(".c2p-preview", r).textContent = first || "（先在列表里加一个条目）";
				$(".c2p-bm-chapter", r).checked = !!Store.settings.m3uWithBookmarks;
				$(".c2p-bm-chapter-row", r).style.display = tpl === "dav" || tpl === "local" ? "" : "none";
				const info = this.lastCheck;
				$(".c2p-check-result", r).textContent = info ? (info.ok ? "✓ " : "✗ ") + info.msg : "";
				$(".c2p-check-result", r).className = "c2p-check-result " + (info ? info.ok ? "ok" : "bad" : "");
			},
			async runCheck() {
				const r = this.root;
				const tpl = ($("input[name=c2p-tpl]:checked", r) || {}).value || "dav";
				const l = Store.active;
				if (!l || !l.items.length) {
					Toast.show("列表是空的");
					return;
				}
				$(".c2p-check", r).disabled = true;
				$(".c2p-check", r).textContent = "检测中…";
				const url = Exporter.url(l.items[0], tpl, Store.settings);
				const res = await Exporter.check(url);
				this.lastCheck = res;
				$(".c2p-check", r).disabled = false;
				$(".c2p-check", r).textContent = "检测首个链接";
				this.renderExport();
			},
			exportM3U() {
				const r = this.root;
				const l = Store.active;
				if (!l || !l.items.length) {
					Toast.show("列表是空的");
					return;
				}
				const tpl = ($("input[name=c2p-tpl]:checked", r) || {}).value || "dav";
				const withMarks = $(".c2p-bm-chapter", r).checked;
				const onlyValid = $(".c2p-exp-valid", r).checked;
				const text = Exporter.m3u(l, tpl, Store.settings, withMarks, onlyValid);
				const missing = l.items.filter((it) => !Exporter.url(it, tpl, Store.settings)).length;
				if (missing) Toast.show(missing + " 个条目无法用当前模板生成地址（已跳过）", 2600);
				if (onlyValid) {
					const bad = l.items.filter((it) => it.checkState === "bad").length;
					if (bad) Toast.show("已排除 " + bad + " 个失效条目", 2600);
				}
				download((l.name || "playlist") + "-" + tpl + ".m3u", text, "audio/x-mpegurl;charset=utf-8");
			},
			exportAll() {
				download("cd2pl-全部-" + dateStamp() + ".json", Exporter.pack(Store.lists, true), "application/json;charset=utf-8");
			},
			exportOne() {
				const l = Store.active;
				if (!l) return;
				download("cd2pl-" + safeFile(l.name) + "-" + dateStamp() + ".json", Exporter.pack([l], false), "application/json;charset=utf-8");
			},
			importFile(e) {
				const file = e.target.files && e.target.files[0];
				if (!file) return;
				if (file.size > 5242880) {
					Toast.show("导入失败：文件过大（最大 5 MB）", 3e3);
					e.target.value = "";
					return;
				}
				const fr = new FileReader();
				fr.onload = () => {
					try {
						const data = Exporter.parse(fr.result);
						this.mergeImport(data.lists, data.settings);
					} catch (err) {
						Toast.show("导入失败：" + (err && err.message ? err.message : "文件无法解析"), 3e3);
					}
					e.target.value = "";
				};
				fr.onerror = () => {
					Toast.show("导入失败：读取文件出错", 3e3);
					e.target.value = "";
				};
				fr.readAsText(file);
			},
			async mergeImport(incoming, settings) {
				let newLists = 0, added = 0, merged = 0;
				for (const src of incoming) {
					if (!src || typeof src !== "object") continue;
					const name = String(src.name || "导入的列表").trim().slice(0, 200) || "导入的列表";
					let target = Store.lists.find((x) => x.name === name);
					if (!target) {
						target = Store.newList(name);
						Store.lists.push(target);
						newLists++;
					}
					for (const it of src.items) {
						if (!it || typeof it !== "object" || !it.rel) continue;
						const rel = String(it.rel);
						const mount = typeof it.mount === "string" && it.mount ? it.mount : "/";
						const exist = target.items.find((x) => x.mount === mount && x.rel === rel);
						if (exist) {
							exist.bookmarks = exist.bookmarks || [];
							const have = new Set(exist.bookmarks.map((b) => b.t));
							for (const b of safeBookmarks(it.bookmarks)) {
								if (have.has(b.t)) continue;
								exist.bookmarks.push(normBookmark(b));
								have.add(b.t);
							}
							if (!exist.title && it.title) exist.title = String(it.title).slice(0, 300);
							merged++;
						} else {
							target.items.push({
								id: uid(),
								mount,
								rel,
								title: it.title ? String(it.title).slice(0, 300) : rel.split("/").pop(),
								size: 0,
								duration: Number.isFinite(it.duration) ? Math.round(it.duration) : 0,
								progress: 0,
								bookmarks: safeBookmarks(it.bookmarks).map(normBookmark)
							});
							added++;
						}
					}
				}
				if (settings) {
					const safe = sanitizeSettings(settings, Store.settings);
					for (const k of Object.keys(safe)) Store.settings[k] = safe[k];
				}
				for (const l of Store.lists) await Store.putList(l);
				await Store.saveSettings();
				this.renderAll();
				Toast.show("导入完成：新增 " + added + " 条 · 合并 " + merged + " 条 · 新列表 " + newLists, 3600);
			}
		};
	}
	function createInspectPanel(ctx) {
		const { Store, CD2, Toast } = ctx;
		return {
			async checkOne(item) {
				const path = joinMount(item.mount, item.rel).split("/").map((s) => s.replace(/\s/g, "%20").replace(/#/g, "%23").replace(/\?/g, "%3F")).join("/");
				let auth = "";
				const m = String(Store.settings.davBase || "").match(/^https?:\/\/([^@/]+)@/);
				if (m) {
					const cred = m[1].includes(":") ? m[1] : m[1] + ":";
					try {
						auth = "Basic " + btoa(cred);
					} catch (e) {
						auth = "";
					}
				}
				try {
					const headers = auth ? { Authorization: auth } : {};
					const r = await fetch("/dav" + path, {
						method: "HEAD",
						headers,
						cache: "no-store"
					});
					if (r.status === 401 || r.status === 403) return "auth";
					return r.ok ? "ok" : "bad";
				} catch (e) {
					return "unknown";
				}
			},
			async checkAll() {
				const l = Store.active;
				if (!l || !l.items.length) {
					Toast.show("列表是空的");
					return;
				}
				const btn = $(".c2p-check-all", this.root);
				const info = $(".c2p-check-info", this.root);
				const total = l.items.length;
				const queue = l.items.slice();
				let done = 0, bad = 0, authFail = 0;
				btn.disabled = true;
				btn.textContent = "检测中…";
				if (info) info.textContent = "0 / " + total;
				const worker = async () => {
					while (queue.length) {
						const it = queue.shift();
						const st = await this.checkOne(it);
						it.checkState = st;
						it.checkedAt = Date.now();
						if (st === "bad") bad++;
						if (st === "auth") authFail++;
						done++;
						if (info) info.textContent = done + " / " + total;
					}
				};
				await Promise.all([
					worker(),
					worker(),
					worker(),
					worker()
				]);
				await Store.putList(l);
				btn.disabled = false;
				btn.textContent = "检测全部";
				if (authFail) {
					if (info) info.textContent = "匿名访问被拒，检测无效";
					Toast.show("WebDAV 匿名访问被拒，先去 CD2 设置里确认匿名是开着的", 3600);
				} else if (info) info.textContent = "正常 " + (total - bad) + " · 失效 " + bad;
				this.renderLists();
			},
			async cleanBad() {
				const l = Store.active;
				if (!l) return;
				const bad = l.items.filter((it) => it.checkState === "bad");
				if (!bad.length) {
					Toast.show("没有失效条目");
					return;
				}
				if (!confirm("删除 " + bad.length + " 个检测为失效的条目？")) return;
				l.items = l.items.filter((it) => it.checkState !== "bad");
				await Store.putList(l);
				this.renderLists();
				this.renderMarks();
				Toast.show("已删除 " + bad.length + " 个");
			},
			async bulkReplace() {
				const r = this.root;
				const l = Store.active;
				if (!l) return;
				const from = $(".c2p-find", r).value;
				const to = $(".c2p-repl", r).value;
				if (!from) {
					Toast.show("填要替换的前缀");
					return;
				}
				const sel = $$(".c2p-item.sel", r).map((el) => el.dataset.id);
				const targets = sel.length ? l.items.filter((it) => sel.includes(it.id)) : l.items;
				let n = 0;
				targets.forEach((it) => {
					const full = it.mount + it.rel;
					if (!full.includes(from)) return;
					const next = full.split(from).join(to);
					const mount = CD2.mountOf(next);
					it.mount = mount;
					it.rel = CD2.relOf(next, mount);
					n++;
				});
				if (!n) {
					Toast.show("没有条目命中「" + from + "」");
					return;
				}
				await Store.putList(l);
				this.renderLists();
				Toast.show("已替换 " + n + " 个条目");
			}
		};
	}
	function createPlaybackHelpers({ CD2, NP, Player, PlayerOld, Toast }) {
		return {
			closePlayer() {
				const btn = $(SEL.mcCloseBtn) || $(SEL.mcCloseBtnAlt);
				if (btn) btn.click();
				return !!btn;
			},
			async bootstrapPlayer() {
				const row = CD2.rows().find((r) => !r.isDir && isMedia(r.name));
				if (!row) return false;
				if (!await this.clickFile(row.name)) return false;
				const t0 = Date.now();
				while (Date.now() - t0 < 15e3) {
					NP.refresh();
					if (NP.dec && !NP.dec.destroyed && NP.dec.player && NP.duration() > 0) {
						await sleep(1200);
						return true;
					}
					await sleep(250);
				}
				return false;
			},
			async waitSeekOld(sec, timeout = 12e3) {
				const t0 = Date.now();
				while (Date.now() - t0 < timeout) {
					const v = PlayerOld.video;
					if (v && v.readyState >= 1 && v.duration) {
						if (sec < v.duration - 2) v.currentTime = sec;
						return true;
					}
					await sleep(200);
				}
				Toast.show("等播放器就绪超时，没跳成");
				return false;
			},
			async waitSeek(sec, name, timeout = 2e4) {
				const t0 = Date.now();
				const want = String(name || "").split("/").pop();
				while (Date.now() - t0 < timeout) {
					const cur = (NP.path() || NP.title()).split("/").pop();
					if (Player.el && NP.duration() > 0 && (!want || cur === want) && NP.flowing()) {
						await this.seekInPlayer(sec);
						return true;
					}
					await sleep(150);
				}
				if (Player.el && NP.duration() > 0) await this.seekInPlayer(sec);
				return false;
			},
			async seekInPlayer(sec) {
				if (sec < NP.duration() - 2) await Player.seek(sec);
			},
			async gotoDir(dir, stepTimeout = 1e4) {
				const cur = CD2.getPath();
				if (!cur || cur === dir) return cur === dir;
				const to = dir.split("/");
				const from = cur.split("/");
				let i = 1;
				while (i < to.length && i < from.length && to[i] === from[i]) i++;
				if (i < from.length) {
					const items = $$(SEL.breadcrumbItemAlt);
					const btn = i === 1 ? items.find((b) => b.classList.contains("breadcrumb-root")) : items.find((b) => b.textContent.trim() === to[i - 1]);
					if (!btn) return false;
					btn.click();
					if (!await this.waitPath(from.slice(0, i).join("/"), stepTimeout)) return false;
				}
				for (let k = i; k < to.length; k++) {
					const row = await this.rowByName(to[k], stepTimeout);
					if (!row) return false;
					row.dispatchEvent(new MouseEvent("click", {
						bubbles: true,
						cancelable: true,
						view: window,
						detail: 1
					}));
					if (!await this.waitPath(to.slice(0, k + 1).join("/"), stepTimeout)) return false;
				}
				return true;
			},
			async waitPath(expected, timeout) {
				const t0 = Date.now();
				while (Date.now() - t0 < timeout) {
					if (CD2.getPath() === expected) return true;
					await sleep(150);
				}
				return false;
			},
			async rowByName(name, timeout = 6e3) {
				const t0 = Date.now();
				while (Date.now() - t0 < timeout) {
					const hit = $$(SEL.fileRowAriaLoose).find((e) => {
						if ((e.getAttribute("title") || "").trim() === name) return true;
						return (e.getAttribute("aria-label") || "").replace(/^Open\s+/i, "").trim() === name;
					});
					if (hit) return hit;
					await sleep(200);
				}
				return null;
			},
			async clickFile(name) {
				const el = await this.rowByName(name);
				if (!el) return false;
				el.dispatchEvent(new MouseEvent("click", {
					bubbles: true,
					cancelable: true,
					view: window,
					detail: 1
				}));
				if (await this.waitPlayer(2500)) return true;
				el.dispatchEvent(new MouseEvent("dblclick", {
					bubbles: true,
					cancelable: true,
					view: window,
					detail: 2
				}));
				return this.waitPlayer(3e3);
			},
			async waitPlayer(ms) {
				const t0 = Date.now();
				while (Date.now() - t0 < ms) {
					if (NP.find()) return true;
					await sleep(100);
				}
				return false;
			}
		};
	}
	function createBuiltinPlayback({ PlayerView }) {
		return { async play(list, item, seek) {
			const i = Math.max(0, list.items.findIndex((x) => x.id === item.id));
			if (PlayerView.isOpen) {
				PlayerView.list = list;
				await PlayerView.load(i, seek);
			} else await PlayerView.open(list, i, seek);
		} };
	}
	function createNewCd2Playback({ helpers, NP, Player, Toast, GRPC }) {
		return { async play({ item, seek, full, dir, name, cur }) {
			if (GRPC.has() && NP.find() && NP.dec && !NP.dec.destroyed) {
				if (Player.item === item) {
					if (seek) await Player.seek(seek);
					return;
				}
				Toast.show("正在换到「" + name + "」…", 1500);
				if (await NP.swapTo(full, seek)) return;
			}
			if (cur === dir) {
				const ok = await helpers.clickFile(name);
				sessionStorage.removeItem("cd2pl.pending");
				if (!ok) {
					Toast.show("没找到「" + name + "」，可能不在当前视图");
					return;
				}
				if (seek) await helpers.waitSeek(seek, name);
				return;
			}
			if (GRPC.has() && await helpers.bootstrapPlayer()) {
				Toast.show("正在换到「" + name + "」…", 2e3);
				if (await NP.swapTo(full, seek)) {
					sessionStorage.removeItem("cd2pl.pending");
					return;
				}
			}
			helpers.closePlayer();
			await sleep(350);
			Toast.show("正在切到「" + dir.split("/").pop() + "」…", 2500);
			if (!await helpers.gotoDir(dir)) {
				sessionStorage.setItem("cd2pl.pending", JSON.stringify({
					mount: item.mount,
					rel: item.rel,
					seek: seek || 0,
					t: Date.now()
				}));
				location.href = location.pathname + "?page=files&path=" + encodeURIComponent(dir);
				return;
			}
			const ok = await helpers.clickFile(name);
			sessionStorage.removeItem("cd2pl.pending");
			if (!ok) {
				Toast.show("没找到「" + name + "」，可能不在当前视图");
				return;
			}
			if (seek) await helpers.waitSeek(seek, name);
		} };
	}
	function createLegacyCd2Playback({ helpers, PlayerOld, Toast }) {
		return { async play({ item, seek, dir, name, cur }) {
			if (PlayerOld.item === item && PlayerOld.video && PlayerOld.overlay && isVisible(PlayerOld.overlay)) {
				if (seek != null) PlayerOld.video.currentTime = seek;
				return;
			}
			sessionStorage.setItem("cd2pl.pending", JSON.stringify({
				mount: item.mount,
				rel: item.rel,
				seek: seek || 0,
				t: Date.now()
			}));
			const closeBtn = $(SEL.viewerDialogClose) || $(SEL.viewerDialogCloseAlt);
			if (closeBtn) {
				closeBtn.click();
				await sleep(260);
			}
			if (cur !== dir) {
				location.href = location.pathname + "?page=files&path=" + encodeURIComponent(dir);
				return;
			}
			const ok = await helpers.clickFile(name);
			sessionStorage.removeItem("cd2pl.pending");
			if (!ok) {
				Toast.show("没找到「" + name + "」，可能不在当前视图");
				return;
			}
			if (seek) await helpers.waitSeekOld(seek);
		} };
	}
	function createPlaybackRouter(ctx) {
		const { Store, CD2, GRPC, getNewUi, Toast, NP, Player, PlayerOld, PlayerView } = ctx;
		const helpers = createPlaybackHelpers({
			CD2,
			NP,
			Player,
			PlayerOld,
			Toast
		});
		const builtin = createBuiltinPlayback({ PlayerView });
		const newCd2 = createNewCd2Playback({
			helpers,
			NP,
			Player,
			Toast,
			GRPC
		});
		const legacyCd2 = createLegacyCd2Playback({
			helpers,
			PlayerOld,
			Toast
		});
		return {
			helpers,
			async play(item, seek) {
				if (!item) return;
				const list = Store.active;
				if (Store.settings.useBuiltinPlayer && GRPC.has() && list) return builtin.play(list, item, seek);
				return this.playWithCd2(item, seek);
			},
			async playWithCd2(item, seek) {
				if (!item) return;
				const full = joinMount(item.mount, item.rel);
				const idx = full.lastIndexOf("/");
				const target = {
					item,
					seek,
					full,
					dir: idx > 0 ? full.slice(0, idx) : "/",
					name: (item.rel || "").split("/").pop(),
					cur: CD2.getPath()
				};
				if (!getNewUi()) return legacyCd2.play(target);
				return newCd2.play(target);
			}
		};
	}
	function createPlaybackPanel(ctx) {
		const { Store, CD2, Toast, PlayerView } = ctx;
		const router = createPlaybackRouter(ctx);
		return {
			async playRow(row, useCd2) {
				const path = CD2.getPath();
				if (!path) {
					Toast.show("读取目录路径失败");
					return;
				}
				const mount = CD2.mountOf(path);
				const rel = CD2.relOf(path, mount) + "/" + row.name;
				const list = Store.active;
				const hit = list && list.items.find((x) => x.mount === mount && x.rel === rel);
				if (hit) {
					if (useCd2) await this.playWithCd2(hit);
					else await this.playItem(hit);
					return;
				}
				const tmp = {
					id: "__single",
					name: "单文件播放",
					items: [{
						id: uid(),
						mount,
						rel,
						title: row.name.replace(/\.[a-z0-9]{2,5}$/i, ""),
						size: 0,
						duration: 0,
						progress: 0,
						bookmarks: []
					}]
				};
				if (useCd2) await this.playWithCd2(tmp.items[0]);
				else await PlayerView.open(tmp, 0);
			},
			async addRow(row) {
				const list = Store.active;
				if (!list) return;
				const path = CD2.getPath();
				if (!path) {
					Toast.show("读取目录路径失败");
					return;
				}
				const mount = CD2.mountOf(path);
				const rel = CD2.relOf(path, mount) + "/" + row.name;
				if (list.items.some((it) => it.mount === mount && it.rel === rel)) {
					Toast.show("已在「" + list.name + "」中");
					return;
				}
				list.items.push({
					id: uid(),
					mount,
					rel,
					title: row.name.replace(/\.[a-z0-9]{2,5}$/i, ""),
					size: parseSize(row.sizeTxt),
					duration: 0,
					progress: 0,
					bookmarks: []
				});
				await Store.putList(list);
				Toast.show("已加入「" + list.name + "」");
				this.renderLists();
				this.renderMarks();
			},
			async addFolder(row) {
				Toast.show("进入「" + row.name + "」后勾选文件，再点「加入勾选」", 2600);
			},
			async addSelected() {
				const rows = CD2.selectedRows();
				if (!rows.length) {
					Toast.show("没有选中的文件");
					return;
				}
				const list = Store.active;
				const path = CD2.getPath();
				if (!list || !path) return;
				const mount = CD2.mountOf(path);
				let n = 0;
				for (const row of rows) {
					const rel = CD2.relOf(path, mount) + "/" + row.name;
					if (list.items.some((it) => it.mount === mount && it.rel === rel)) continue;
					list.items.push({
						id: uid(),
						mount,
						rel,
						title: row.name.replace(/\.[a-z0-9]{2,5}$/i, ""),
						size: parseSize(row.sizeTxt),
						duration: 0,
						progress: 0,
						bookmarks: []
					});
					n++;
				}
				await Store.putList(list);
				Toast.show("已加入 " + n + " 项");
				this.renderLists();
				this.renderMarks();
			},
			async resumePending() {
				const raw = sessionStorage.getItem("cd2pl.pending");
				if (!raw) return;
				let p = null;
				try {
					p = JSON.parse(raw);
				} catch (e) {}
				if (!p || !p.rel || Date.now() - (p.t || 0) > 2e4) {
					sessionStorage.removeItem("cd2pl.pending");
					return;
				}
				const full = joinMount(p.mount, p.rel);
				const dir = full.slice(0, full.lastIndexOf("/"));
				const name = p.rel.split("/").pop();
				const t0 = Date.now();
				while (Date.now() - t0 < 15e3) {
					if (CD2.getPath() === dir) {
						if (await this.clickFile(name)) {
							sessionStorage.removeItem("cd2pl.pending");
							if (p.seek > 0) await this.waitSeek(p.seek, name);
						}
						return;
					}
					await sleep(400);
				}
				sessionStorage.removeItem("cd2pl.pending");
			},
			playItem(item, seek) {
				return router.play(item, seek);
			},
			playWithCd2(item, seek) {
				return router.playWithCd2(item, seek);
			},
			closePlayer() {
				return router.helpers.closePlayer();
			},
			bootstrapPlayer() {
				return router.helpers.bootstrapPlayer();
			},
			waitSeekOld(sec, timeout) {
				return router.helpers.waitSeekOld(sec, timeout);
			},
			waitSeek(sec, name, timeout) {
				return router.helpers.waitSeek(sec, name, timeout);
			},
			seekInPlayer(sec) {
				return router.helpers.seekInPlayer(sec);
			},
			gotoDir(dir, stepTimeout) {
				return router.helpers.gotoDir(dir, stepTimeout);
			},
			waitPath(expected, timeout) {
				return router.helpers.waitPath(expected, timeout);
			},
			rowByName(name, timeout) {
				return router.helpers.rowByName(name, timeout);
			},
			clickFile(name) {
				return router.helpers.clickFile(name);
			},
			waitPlayer(ms) {
				return router.helpers.waitPlayer(ms);
			}
		};
	}
	function createToast() {
		return {
			el: null,
			timer: null,
			show(msg, ms = 1800) {
				if (!this.el) {
					this.el = document.createElement("div");
					this.el.className = "c2p-toast";
					document.body.appendChild(this.el);
				}
				this.el.textContent = msg;
				this.el.classList.add("on");
				clearTimeout(this.timer);
				this.timer = setTimeout(() => this.el.classList.remove("on"), ms);
			}
		};
	}
	function createResumeTip() {
		return {
			el: null,
			timer: null,
			show(sec, onGo) {
				this.hide();
				const el = document.createElement("div");
				el.className = "c2p-resume";
				el.innerHTML = "<span>上次看到 " + fmtTime(sec) + "</span><button class=\"c2p-resume-go\" type=\"button\">继续</button><button class=\"c2p-resume-no\" type=\"button\">知道了</button>";
				(document.querySelector(".c2p-root") || document.body).appendChild(el);
				this.el = el;
				requestAnimationFrame(() => el.classList.add("on"));
				$(".c2p-resume-go", el).addEventListener("click", () => {
					try {
						onGo();
					} catch (e) {}
					this.hide();
				});
				$(".c2p-resume-no", el).addEventListener("click", () => this.hide());
				this.timer = setTimeout(() => this.hide(), 9e3);
			},
			hide() {
				clearTimeout(this.timer);
				if (this.el) {
					this.el.remove();
					this.el = null;
				}
			}
		};
	}
	var DEFAULT_DB = "cd2pl_mip";
	var DEFAULT_STORE = "info";
	function createMovieCache({ dbName = DEFAULT_DB, storeName = DEFAULT_STORE, now = () => Date.now(), maxEntries = 999, ttlDays = 7 } = {}) {
		const mem = new Map();
		let dbp = null;
		function open() {
			if (dbp) return dbp;
			dbp = new Promise((res, rej) => {
				try {
					const rq = indexedDB.open(dbName, 1);
					rq.onupgradeneeded = () => {
						const db = rq.result;
						if (!db.objectStoreNames.contains(storeName)) db.createObjectStore(storeName, { keyPath: "path" }).createIndex("ts", "ts", { unique: false });
					};
					rq.onsuccess = () => res(rq.result);
					rq.onerror = () => rej(rq.error || new Error("IndexedDB open failed"));
				} catch (e) {
					rej(e);
				}
			}).catch((e) => {
				dbp = null;
				throw e;
			});
			return dbp;
		}
		const ttlMs = (days) => Math.max(1, Number(days) || ttlDays) * 24 * 3600 * 1e3;
		function isFresh(rec, days) {
			return !!rec && typeof rec.ts === "number" && now() - rec.ts <= ttlMs(days);
		}
		function tx(mode) {
			return open().then((db) => db.transaction(storeName, mode).objectStore(storeName));
		}
		function reqP(rq) {
			return new Promise((res, rej) => {
				rq.onsuccess = () => res(rq.result);
				rq.onerror = () => rej(rq.error);
			});
		}
		const api = {
			isFresh,
			peek(path, days) {
				const rec = mem.get(path);
				return isFresh(rec, days) ? rec : null;
			},
			async get(path, days) {
				const hot = api.peek(path, days);
				if (hot) return hot;
				try {
					const rec = await reqP((await tx("readonly")).get(path));
					if (isFresh(rec, days)) {
						mem.set(path, rec);
						return rec;
					}
					if (rec) {
						try {
							(await tx("readwrite")).delete(path);
						} catch (e) {}
						mem.delete(path);
					}
				} catch (e) {}
				return null;
			},
			async put(rec, opts = {}) {
				if (!rec || !rec.path) return;
				mem.set(rec.path, rec);
				const max = Math.max(1, Number(opts.maxEntries) || maxEntries);
				try {
					await reqP((await tx("readwrite")).put(rec));
					await api.trim(max);
				} catch (e) {}
			},
			async del(path) {
				mem.delete(path);
				try {
					await reqP((await tx("readwrite")).delete(path));
				} catch (e) {}
			},
			async clear() {
				mem.clear();
				try {
					await reqP((await tx("readwrite")).clear());
				} catch (e) {}
			},
			async trim(max) {
				const limit = Math.max(1, Number(max) || maxEntries);
				try {
					const db = await open();
					let over = await new Promise((res, rej) => {
						const rq = db.transaction(storeName, "readonly").objectStore(storeName).count();
						rq.onsuccess = () => res(rq.result);
						rq.onerror = () => rej(rq.error);
					}) - limit;
					if (over <= 0) return;
					await new Promise((res) => {
						const rq = db.transaction(storeName, "readwrite").objectStore(storeName).index("ts").openCursor();
						rq.onsuccess = () => {
							const cur = rq.result;
							if (!cur || over <= 0) {
								res();
								return;
							}
							mem.delete(cur.value.path);
							cur.delete();
							over--;
							cur.continue();
						};
						rq.onerror = () => res();
					});
				} catch (e) {}
			},
			async stats() {
				try {
					const all = await reqP((await tx("readonly")).getAll());
					let bytes = 0;
					for (const r of all) try {
						bytes += JSON.stringify(r).length;
					} catch (e) {}
					return {
						count: all.length,
						bytes
					};
				} catch (e) {
					return {
						count: 0,
						bytes: 0
					};
				}
			}
		};
		return api;
	}
	var NAMED = {
		amp: "&",
		lt: "<",
		gt: ">",
		quot: "\"",
		apos: "'",
		nbsp: " "
	};
	function decodeEntities(s) {
		return String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
			const k = String(e).toLowerCase();
			if (k[0] === "#") {
				const code = k[1] === "x" ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10);
				if (Number.isFinite(code) && code > 0 && code <= 1114111) try {
					return String.fromCodePoint(code);
				} catch (err) {
					return m;
				}
				return m;
			}
			return Object.prototype.hasOwnProperty.call(NAMED, k) ? NAMED[k] : m;
		});
	}
	function stripCdata(s) {
		return String(s || "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
	}
	function blocks(xml, tag) {
		const out = [];
		const re = new RegExp("<" + tag + "(?:\\s[^>]*)?>([\\s\\S]*?)<\\/" + tag + ">", "gi");
		let m;
		while (m = re.exec(xml)) out.push(m[1]);
		return out;
	}
	function textOf(raw, keepLines) {
		let s = stripCdata(raw);
		s = s.replace(/<[^>]*>/g, " ");
		s = decodeEntities(s).replace(/\r\n?/g, "\n");
		if (keepLines) return s.split("\n").map((l) => l.replace(/[ \t\f\v\u00a0]+/g, " ").trim()).filter(Boolean).join("\n");
		return s.replace(/\s+/g, " ").trim();
	}
	function first(xml, tags, keepLines) {
		for (const t of tags) for (const b of blocks(xml, t)) {
			const s = textOf(b, keepLines);
			if (s) return s;
		}
		return "";
	}
	function list(xml, tags) {
		const out = [];
		for (const t of tags) for (const b of blocks(xml, t)) {
			const s = textOf(b);
			if (s) out.push(s);
		}
		return out;
	}
	function decodeNfoBytes(bytes) {
		const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
		if (u8.length >= 3 && u8[0] === 239 && u8[1] === 187 && u8[2] === 191) return new TextDecoder("utf-8").decode(u8.subarray(3));
		if (u8.length >= 2 && u8[0] === 255 && u8[1] === 254) try {
			return new TextDecoder("utf-16le").decode(u8.subarray(2));
		} catch (e) {}
		let head = "";
		const n = Math.min(u8.length, 200);
		for (let i = 0; i < n; i++) head += String.fromCharCode(u8[i]);
		const m = head.match(/encoding\s*=\s*["']([\w.-]+)["']/i);
		const enc = m ? m[1].toLowerCase() : "";
		if (enc && !/^utf-?8$/.test(enc)) try {
			return new TextDecoder(enc).decode(u8);
		} catch (e) {}
		try {
			return new TextDecoder("utf-8", { fatal: true }).decode(u8);
		} catch (e) {
			try {
				return new TextDecoder("gbk").decode(u8);
			} catch (e2) {
				return new TextDecoder("utf-8").decode(u8);
			}
		}
	}
	function parseNfo(xmlText) {
		const xml = String(xmlText || "");
		if (!xml.trim()) return null;
		const title = first(xml, ["title"]);
		const num = first(xml, ["num"]);
		const premiered = first(xml, [
			"premiered",
			"releasedate",
			"release",
			"aired"
		]);
		let year = parseInt(first(xml, ["year"]), 10);
		if (!Number.isFinite(year) && /^\d{4}/.test(premiered)) year = parseInt(premiered.slice(0, 4), 10);
		const runtime = parseInt(first(xml, ["runtime"]), 10);
		const rating = parseFloat(first(xml, ["rating"]));
		let genres = list(xml, ["genre"]);
		if (!genres.length) genres = list(xml, ["tag"]);
		genres = Array.from(new Set(genres));
		const actors = blocks(xml, "actor").map((b) => ({
			name: textOf(first(b, ["name"])),
			role: textOf(first(b, ["role"]))
		})).filter((a) => a.name);
		const data = {
			title: title || num || "",
			num,
			originaltitle: first(xml, ["originaltitle"]),
			year: Number.isFinite(year) ? year : 0,
			runtime: Number.isFinite(runtime) ? runtime : 0,
			rating: Number.isFinite(rating) ? rating : 0,
			mpaa: first(xml, ["mpaa", "customrating"]),
			tagline: first(xml, ["tagline"]),
			premiered,
			plot: first(xml, ["plot", "outline"], true),
			genres,
			studio: first(xml, [
				"studio",
				"maker",
				"publisher",
				"label"
			]),
			country: first(xml, ["countrycode", "country"]),
			actors,
			directors: list(xml, ["director"]),
			credits: list(xml, ["credits", "writer"]),
			poster: first(xml, ["poster", "thumb"]),
			cover: first(xml, ["cover"])
		};
		return !!(data.title || data.num || data.year || data.genres.length || data.plot || data.actors.length || data.studio || data.premiered) ? data : null;
	}
	function fmtRuntime(min) {
		const n = parseInt(min, 10);
		if (!Number.isFinite(n) || n <= 0) return "";
		const h = Math.floor(n / 60);
		const m = n % 60;
		if (h <= 0) return m + "m";
		return m > 0 ? h + "h " + m + "m" : h + "h";
	}
	var MAX_NFO_BYTES = 262144;
	var BUILTIN_VIDEO_RE = /\.(mp4|m4v|webm|mkv|mov)$/i;
	function isBuiltinPlayable(name) {
		return BUILTIN_VIDEO_RE.test(String(name || ""));
	}
	var IMG_RE = /\.(jpe?g|png|webp|gif|bmp|avif)$/i;
	function pickVideo(files, nfoName) {
		const vids = (Array.isArray(files) ? files : []).filter((f) => f && f.name && BUILTIN_VIDEO_RE.test(f.name));
		if (!vids.length) return null;
		if (nfoName) {
			const base = String(nfoName).replace(/\.nfo$/i, "").toLowerCase();
			const hit = vids.find((v) => v.name.replace(/\.[^.]+$/, "").toLowerCase() === base);
			if (hit) return hit;
		}
		return vids[0];
	}
	function pickNfo(files) {
		const list = Array.isArray(files) ? files : [];
		const nfos = list.filter((f) => f && /\.nfo$/i.test(f.name || ""));
		if (!nfos.length) return null;
		const videos = list.filter((f) => f && f.name && !/\.nfo$/i.test(f.name) && isMedia(f.name));
		for (const v of videos) {
			const base = v.name.replace(/\.[^.]+$/, "").toLowerCase();
			const hit = nfos.find((n) => n.name.replace(/\.nfo$/i, "").toLowerCase() === base);
			if (hit) return hit;
		}
		return nfos[0];
	}
	function pickPoster(files) {
		const imgs = (Array.isArray(files) ? files : []).filter((f) => f && IMG_RE.test(f.name || ""));
		if (!imgs.length) return null;
		const clean = (n) => !/\[[^\]]*\]/.test(n);
		const base = (n) => String(n).replace(/\.[^.]+$/, "").toLowerCase();
		const score = (f) => {
			const n = String(f.name || "").toLowerCase();
			const b = base(f.name);
			if (!clean(f.name)) return 100;
			if (/(^|[-_. ])poster$/.test(b)) return 1;
			if (b === "folder" || b === "cover") return 2;
			if (/fanart|backdrop/.test(n)) return 3;
			if (/thumb/.test(n)) return 4;
			return 5;
		};
		return imgs.slice().sort((a, b) => score(a) - score(b) || String(a.name).length - String(b.name).length || String(a.name).localeCompare(String(b.name)))[0];
	}
	function posterUrlOf(file) {
		return file && (file.thumbBig || file.thumb) || "";
	}
	function baseName(path) {
		const parts = String(path || "").split("/").filter(Boolean);
		return parts.length ? parts[parts.length - 1] : "/";
	}
	function createMovieResolver({ grpc, cache, now = () => Date.now() }) {
		const inflight = new Map();
		return {
			inflight,
			resolve(path, opts = {}) {
				const key = String(path || "");
				if (!key) return Promise.reject(new Error("目录路径为空"));
				if (opts.force) inflight.delete(key);
				if (inflight.has(key)) return inflight.get(key);
				const p = (async () => {
					const files = await grpc.getSubFiles(key) || [];
					const nfo = pickNfo(files);
					let rec;
					if (nfo) {
						const nfoPath = nfo.path || key.replace(/\/+$/, "") + "/" + nfo.name;
						const data = parseNfo(decodeNfoBytes(await grpc.readBytes(nfoPath, { maxBytes: MAX_NFO_BYTES })));
						if (!data) throw new Error("NFO 内容无法解析");
						const poster = pickPoster(files);
						const video = pickVideo(files, nfo.name);
						rec = {
							v: 2,
							path: key,
							name: baseName(key),
							ts: now(),
							status: "ok",
							nfo: {
								name: nfo.name,
								size: nfo.size || 0
							},
							data,
							poster: poster ? {
								file: poster.path || key.replace(/\/+$/, "") + "/" + poster.name,
								url: posterUrlOf(poster)
							} : null,
							video: video ? {
								name: video.name,
								path: video.path || key.replace(/\/+$/, "") + "/" + video.name,
								size: video.size || 0
							} : null,
							total: files.length,
							files: []
						};
					} else rec = {
						v: 2,
						path: key,
						name: baseName(key),
						ts: now(),
						status: "files",
						nfo: null,
						data: null,
						poster: null,
						video: null,
						total: files.length,
						files: files.slice(0, 24).map((f) => String(f.name || "")).filter(Boolean)
					};
					if (cache) await cache.put(rec, { maxEntries: opts.maxEntries });
					return rec;
				})();
				inflight.set(key, p);
				p.then(() => {
					if (inflight.get(key) === p) inflight.delete(key);
				}, () => {
					if (inflight.get(key) === p) inflight.delete(key);
				});
				return p;
			}
		};
	}
	function infoCard(rec) {
		const d = rec.data || {};
		const title = d.title || d.num || "未命名";
		const meta = [];
		if (d.year) meta.push("<span>" + esc(String(d.year)) + "</span>");
		const rt = fmtRuntime(d.runtime);
		if (rt) meta.push("<span>" + esc(rt) + "</span>");
		if (d.rating > 0) meta.push("<span class=\"c2p-mip-rating\">★ " + esc(String(d.rating)) + "</span>");
		if (d.mpaa) meta.push("<span class=\"c2p-mip-mpaa\">" + esc(d.mpaa) + "</span>");
		const tagline = d.tagline || (d.premiered ? "发行日期 " + d.premiered : "");
		const chips = [];
		const inline = [];
		for (const g of d.genres || []) if (/[:：]/.test(g)) inline.push(g);
		else chips.push(g);
		const url = rec.poster && rec.poster.url;
		let html = "<div class=\"c2p-mip-main\">" + (url ? "<img class=\"c2p-mip-poster\" src=\"" + esc(url) + "\" alt=\"\" referrerpolicy=\"no-referrer\" loading=\"eager\" decoding=\"async\">" : "") + "<div class=\"c2p-mip-info\"><div class=\"c2p-mip-title\" title=\"" + esc(title) + "\">" + esc(title) + "</div>" + (meta.length ? "<div class=\"c2p-mip-meta\">" + meta.join("") + "</div>" : "") + (tagline ? "<p class=\"c2p-mip-tagline\">" + esc(tagline) + "</p>" : "") + "</div></div>";
		if (chips.length || inline.length) {
			html += "<div class=\"c2p-mip-sec\">";
			if (chips.length) html += "<div class=\"c2p-mip-chips\"><span class=\"c2p-mip-k\">类型</span>" + chips.map((g) => "<span class=\"c2p-mip-chip\">" + esc(g) + "</span>").join("") + "</div>";
			if (inline.length) html += "<div class=\"c2p-mip-inline\">" + inline.map((g) => "<span>" + esc(g) + "</span>").join("") + "</div>";
			html += "</div>";
		}
		const row = (k, v) => v ? "<div class=\"c2p-mip-row\"><span class=\"c2p-mip-k\">" + k + "</span><span class=\"c2p-mip-v\">" + esc(v) + "</span></div>" : "";
		if (d.studio) html += row("制片公司", d.studio);
		if (d.country) html += row("国家", d.country);
		if (d.directors && d.directors.length) html += row("导演", d.directors.slice(0, 6).join(" / "));
		if (d.credits && d.credits.length) html += row("编剧", d.credits.slice(0, 6).join(" / "));
		if (d.actors && d.actors.length) {
			const names = d.actors.slice(0, 8).map((a) => a.name).filter(Boolean);
			if (names.length) html += row("演员", names.join(" / ") + (d.actors.length > 8 ? " …" : ""));
		}
		if (d.plot) html += "<div class=\"c2p-mip-plot\">" + esc(d.plot) + "</div>";
		return html;
	}
	function filesCard(rec) {
		const total = Number(rec.total) || (rec.files ? rec.files.length : 0);
		const names = (rec.files || []).slice(0, 10);
		let html = "<div class=\"c2p-mip-main c2p-mip-nonfo\"><div class=\"c2p-mip-info\"><div class=\"c2p-mip-title\">" + esc(rec.name || "文件夹") + "</div><div class=\"c2p-mip-meta\"><span>未找到 NFO 文件</span><span>共 " + total + " 项</span></div></div></div>";
		html += "<ul class=\"c2p-mip-files\">";
		if (!names.length) html += "<li class=\"c2p-mip-more\">（空文件夹）</li>";
		for (const n of names) if (isBuiltinPlayable(n)) html += "<li class=\"c2p-mip-file-li\"><button type=\"button\" class=\"c2p-mip-fileplay\" data-file=\"" + esc(n) + "\" title=\"用内置播放器临时播放这个视频\">▶ " + esc(n) + "</button></li>";
		else html += "<li title=\"" + esc(n) + "\">" + esc(n) + "</li>";
		const rest = total - names.length;
		if (rest > 0) html += "<li class=\"c2p-mip-more\">… 还有 " + rest + " 项</li>";
		html += "</ul>";
		return html;
	}
	function movieCardHtml(rec) {
		if (!rec) return "";
		if (rec.status === "files") return filesCard(rec);
		return infoCard(rec);
	}
	function movieSourceText(rec) {
		if (!rec) return "";
		if (rec.status === "ok") return "NFO · " + (rec.nfo && rec.nfo.name || "");
		return "无 NFO · 共 " + (Number(rec.total) || 0) + " 项";
	}
	var LAYER_CLASS = "c2p-mip";
	function joinPath(dir, name) {
		const d = String(dir || "/").replace(/\/+$/, "");
		const n = String(name || "").replace(/^\/+/, "");
		return d + "/" + n;
	}
	function intSetting(v, def, min, max) {
		const n = Number(v);
		return Number.isFinite(n) ? clamp(Math.round(n), min, max) : def;
	}
	function createMoviePreview({ Store, GRPC, CD2, Toast, isNewUi, cache, resolver, now, PlayerView }) {
		const mc = cache || createMovieCache();
		const rv = resolver || createMovieResolver({
			grpc: GRPC,
			cache: mc,
			now
		});
		const usable = (r) => r && r.v === 2 ? r : null;
		return {
			el: null,
			bodyEl: null,
			srcEl: null,
			playEl: null,
			playerView: PlayerView || null,
			cur: null,
			token: 0,
			hoverTimer: null,
			hideTimer: null,
			loading: false,
			cache: mc,
			resolver: rv,
			enabled() {
				if (typeof isNewUi === "function" && !isNewUi()) return false;
				return Store.settings.moviePreview !== false;
			},
			ttlDays() {
				return intSetting(Store.settings.moviePreviewCacheDays, 7, 1, 90);
			},
			maxEntries() {
				return intSetting(Store.settings.moviePreviewCacheMax, 999, 10, 5e3);
			},
			delayMs() {
				return intSetting(Store.settings.moviePreviewDelay, 500, 0, 5e3);
			},
			hideMs() {
				return intSetting(Store.settings.moviePreviewHideDelay, 200, 0, 5e3);
			},
			mount() {
				if (this.el) return;
				const host = $(".c2p-root") || document.body;
				const el = document.createElement("div");
				el.className = LAYER_CLASS;
				el.setAttribute("role", "dialog");
				el.setAttribute("aria-label", "影片信息预览");
				el.setAttribute("aria-hidden", "true");
				el.innerHTML = "<div class=\"c2p-mip-body\"></div><div class=\"c2p-mip-foot\"><span class=\"c2p-mip-src\"></span><span class=\"c2p-mip-act\"><button type=\"button\" class=\"c2p-mip-play\" title=\"用内置播放器临时播放这个视频（不加入列表）\" style=\"display:none\">▶ 播放</button><button type=\"button\" class=\"c2p-mip-refresh\" title=\"清除这个文件夹的预览缓存并重新读取\">↻ 刷新</button></span></div>";
				host.appendChild(el);
				this.el = el;
				this.bodyEl = $(".c2p-mip-body", el);
				this.srcEl = $(".c2p-mip-src", el);
				this.playEl = $(".c2p-mip-play", el);
				this._onOver = (e) => this._handleOver(e);
				this._onKey = (e) => {
					if (e.key === "Escape" && this._visible()) {
						e.stopPropagation();
						this.hide();
					}
				};
				this._onScroll = (e) => {
					if (!this._visible()) return;
					if (this.el && e.target && this.el.contains(e.target)) return;
					this.hide();
				};
				this._onResize = () => {
					if (this._visible()) this.hide();
				};
				this._onClick = (e) => {
					if (!this._visible()) return;
					if (this.el && e.target && this.el.contains(e.target)) return;
					this.hide();
				};
				document.addEventListener("mouseover", this._onOver);
				document.addEventListener("keydown", this._onKey, true);
				document.addEventListener("click", this._onClick, true);
				window.addEventListener("scroll", this._onScroll, true);
				window.addEventListener("resize", this._onResize);
				el.addEventListener("mouseover", () => this._cancelHide());
				el.addEventListener("mouseleave", () => {
					if (this.cur) this._scheduleHide();
				});
				el.addEventListener("click", (e) => {
					const t = e.target;
					const playBtn = t && t.closest ? t.closest(".c2p-mip-play, .c2p-mip-fileplay") : null;
					if (playBtn) {
						e.preventDefault();
						e.stopPropagation();
						const f = playBtn.getAttribute("data-file");
						if (f) this._playFile(this.cur && this.cur.path, f);
						return;
					}
					if (t && t.closest ? t.closest(".c2p-mip-refresh") : null) {
						e.preventDefault();
						e.stopPropagation();
						this.refresh();
					}
				});
				el.addEventListener("error", (e) => {
					const t = e.target;
					if (t && t.tagName === "IMG" && t.classList && t.classList.contains("c2p-mip-poster")) {
						if (!t.dataset.retried) {
							t.dataset.retried = "1";
							this._retryPoster(t);
						} else t.style.display = "none";
					}
				}, true);
			},
			destroy() {
				this.hide();
				if (this._onOver) document.removeEventListener("mouseover", this._onOver);
				if (this._onKey) document.removeEventListener("keydown", this._onKey, true);
				if (this._onClick) document.removeEventListener("click", this._onClick, true);
				if (this._onScroll) window.removeEventListener("scroll", this._onScroll, true);
				if (this._onResize) window.removeEventListener("resize", this._onResize);
				this._onOver = this._onKey = this._onClick = this._onScroll = this._onResize = null;
				if (this.el && this.el.parentNode) this.el.parentNode.removeChild(this.el);
				this.el = null;
				this.bodyEl = null;
				this.srcEl = null;
				this.playEl = null;
			},
			_visible() {
				return !!(this.el && this.el.classList && this.el.classList.contains("on"));
			},
			_open() {
				if (!this.el) return;
				this.el.classList.add("on");
				this.el.setAttribute("aria-hidden", "false");
			},
			_closeVisual() {
				if (!this.el) return;
				this.el.classList.remove("on");
				this.el.setAttribute("aria-hidden", "true");
				this._render("");
				this._setSrc("");
				this._setPlay("");
			},
			hide() {
				this._clearTimers();
				this.token++;
				this.cur = null;
				this.loading = false;
				if (this.el) {
					this.el.classList.remove("on");
					this.el.setAttribute("aria-hidden", "true");
				}
			},
			_clearTimers() {
				if (this.hoverTimer) {
					clearTimeout(this.hoverTimer);
					this.hoverTimer = null;
				}
				if (this.hideTimer) {
					clearTimeout(this.hideTimer);
					this.hideTimer = null;
				}
			},
			_cancelHide() {
				if (this.hideTimer) {
					clearTimeout(this.hideTimer);
					this.hideTimer = null;
				}
			},
			_handleOver(e) {
				if (!this.el) return;
				const t = e.target;
				if (this.el.contains(t)) {
					this._cancelHide();
					return;
				}
				const row = t && t.closest ? t.closest("[data-c2p-dir]") : null;
				if (row) {
					if (this.cur && this.cur.rowEl === row) {
						this._cancelHide();
						if (!this._visible() && !this.hoverTimer && !this.loading) this._enter(row);
						return;
					}
					this._enter(row);
					return;
				}
				if (this.cur) this._scheduleHide();
			},
			_scheduleHide() {
				if (!this.cur) return;
				if (this.hoverTimer) {
					clearTimeout(this.hoverTimer);
					this.hoverTimer = null;
				}
				if (this.hideTimer) return;
				const ms = this.hideMs();
				this.hideTimer = setTimeout(() => {
					this.hideTimer = null;
					this.hide();
				}, ms);
			},
			_enter(row) {
				if (!this.enabled()) return;
				if (GRPC && typeof GRPC.has === "function" && !GRPC.has()) return;
				const dir = CD2 && CD2.getPath ? CD2.getPath() : null;
				if (!dir) return;
				const name = row.dataset ? row.dataset.c2pName || "" : "";
				if (!name) return;
				const path = joinPath(dir, name);
				this._clearTimers();
				this.loading = false;
				this._closeVisual();
				const token = ++this.token;
				this.cur = {
					path,
					rowEl: row
				};
				const ttl = this.ttlDays();
				const hot = usable(mc.peek ? mc.peek(path, ttl) : null);
				if (hot) {
					this._showRecord(hot, row);
					return;
				}
				Promise.resolve(mc.get(path, ttl)).then((rec) => {
					if (token !== this.token) return;
					if (this.hideTimer) return;
					const hit = usable(rec);
					if (hit) {
						this._showRecord(hit, row);
						return;
					}
					this.hoverTimer = setTimeout(() => {
						this.hoverTimer = null;
						if (token !== this.token) return;
						this._load(path, row, token);
					}, this.delayMs());
				});
			},
			async _load(path, row, token) {
				this.loading = true;
				this._showLoading(row);
				try {
					const rec = await rv.resolve(path, { maxEntries: this.maxEntries() });
					if (token !== this.token) return;
					this.loading = false;
					this._showRecord(rec, row);
				} catch (e) {
					if (token !== this.token) return;
					this.loading = false;
					this._showError(row, e);
				}
			},
			_render(html) {
				if (!this.bodyEl) return;
				this.bodyEl.innerHTML = html;
			},
			_setSrc(txt) {
				if (this.srcEl) this.srcEl.textContent = txt || "";
			},
			_setPlay(fileName) {
				const b = this.playEl;
				if (!b) return;
				if (fileName) {
					b.style.display = "";
					b.setAttribute("data-file", fileName);
				} else {
					b.style.display = "none";
					b.removeAttribute("data-file");
				}
			},
			_showLoading(row) {
				this._render("<div class=\"c2p-mip-loading\">读取影片信息…</div>");
				this._setSrc("读取中…");
				this._setPlay("");
				this._place(row);
				this._open();
			},
			_showRecord(rec, row) {
				this._render(movieCardHtml(rec));
				this._setSrc(movieSourceText(rec));
				this._setPlay(rec.status === "ok" && rec.video && rec.video.name ? rec.video.name : "");
				this._place(row);
				this._open();
			},
			_showError(row, e) {
				this._render("<div class=\"c2p-mip-err\">读取失败：" + esc(e && e.message || "未知错误") + "</div>");
				this._setSrc("读取失败");
				this._setPlay("");
				this._place(row);
				this._open();
			},
			_playFile(dirPath, fileName) {
				if (!dirPath || !fileName) return;
				const PV = this.playerView;
				if (!PV || typeof PV.open !== "function") {
					if (Toast && Toast.show) Toast.show("内置播放器不可用");
					return;
				}
				const tmp = {
					id: "__single",
					name: "单文件播放",
					items: [this._makeItem(dirPath, fileName)]
				};
				this.hide();
				try {
					const p = PV.open(tmp, 0);
					if (p && typeof p.then === "function") p.catch(() => {});
				} catch (e) {
					if (Toast && Toast.show) Toast.show("打开内置播放器失败");
				}
			},
			_makeItem(dirPath, fileName) {
				const dir = String(dirPath || "/");
				let mount;
				let rel;
				if (CD2 && typeof CD2.mountOf === "function" && typeof CD2.relOf === "function") {
					mount = CD2.mountOf(dir);
					rel = CD2.relOf(dir, mount);
				} else {
					const parts = dir.split("/").filter(Boolean);
					mount = "/" + (parts[0] || "");
					rel = "/" + parts.slice(1).join("/");
				}
				rel = String(rel || "/").replace(/\/+$/, "") + "/" + fileName;
				return {
					id: uid(),
					mount,
					rel,
					title: String(fileName).replace(/\.[a-z0-9]{2,5}$/i, ""),
					size: 0,
					duration: 0,
					progress: 0,
					bookmarks: []
				};
			},
			_place(rowEl) {
				const el = this.el;
				if (!el) return;
				let r = {
					left: 0,
					right: 0,
					top: 0,
					bottom: 0
				};
				try {
					if (rowEl && rowEl.getBoundingClientRect) r = rowEl.getBoundingClientRect();
				} catch (e) {}
				const vw = typeof innerWidth === "number" ? innerWidth : 1280;
				const vh = typeof innerHeight === "number" ? innerHeight : 800;
				const lw = el.offsetWidth || 340;
				const lh = el.offsetHeight || 220;
				let left = r.right + 10;
				let side = true;
				if (left + lw > vw - 8) {
					const leftTry = r.left - lw - 10;
					if (leftTry >= 8) left = leftTry;
					else {
						side = false;
						left = Math.max(8, Math.min(vw - lw - 8, r.left));
					}
				}
				let top = r.top;
				if (!side) {
					const below = (r.bottom || r.top) + 6;
					if (below + lh <= vh - 8) top = below;
					else if (r.top - lh - 6 >= 8) top = r.top - lh - 6;
				}
				if (top + lh > vh - 8) top = vh - lh - 8;
				if (top < 8) top = 8;
				el.style.left = Math.round(left) + "px";
				el.style.top = Math.round(top) + "px";
			},
			async refresh() {
				if (!this.cur) return;
				const { path, rowEl } = this.cur;
				const token = ++this.token;
				this._clearTimers();
				this.loading = true;
				try {
					await mc.del(path);
				} catch (e) {}
				this._showLoading(rowEl);
				try {
					const rec = await rv.resolve(path, {
						maxEntries: this.maxEntries(),
						force: true
					});
					if (token !== this.token) return;
					this.loading = false;
					this._showRecord(rec, rowEl);
					if (Toast && Toast.show) Toast.show("已刷新预览缓存");
				} catch (e) {
					if (token !== this.token) return;
					this.loading = false;
					this._showError(rowEl, e);
				}
			},
			async _retryPoster(img) {
				if (!this.cur) return;
				const path = this.cur.path;
				try {
					const p = pickPoster(await GRPC.getSubFiles(path) || []);
					const url = p ? p.thumbBig || p.thumb || "" : "";
					if (url && url !== img.getAttribute("src") && this.cur && this.cur.path === path) {
						img.src = url;
						return;
					}
				} catch (e) {}
				img.style.display = "none";
			},
			async clearCache() {
				this.hide();
				await mc.clear();
			},
			async trimCache() {
				await mc.trim(this.maxEntries());
			},
			async cacheStats() {
				return mc.stats();
			}
		};
	}
	function createBookmarkEditor({ Store }) {
		return {
			el: null,
			outside: null,
			onKey: null,
			bindTimer: null,
			show(opts) {
				const b = opts.b;
				const item = opts.item;
				const list = opts.list;
				this.close();
				const pop = document.createElement("div");
				pop.className = "c2p-bm-editor";
				pop.innerHTML = "<div class=\"c2p-bm-erow\"><span class=\"c2p-bm-etime\">" + esc(fmtTime(b.t)) + "</span><input class=\"c2p-bm-elabel\" placeholder=\"标题，如 片头结束\" value=\"" + esc(b.label) + "\"><button class=\"c2p-bm-ebtn c2p-bm-save\" type=\"button\">存</button><button class=\"c2p-bm-ebtn c2p-bm-del\" type=\"button\">删</button></div><input class=\"c2p-bm-enote\" placeholder=\"备注（可留空）\" value=\"" + esc(b.note) + "\">";
				(document.querySelector(".c2p-root") || document.body).appendChild(pop);
				this.el = pop;
				const rect = opts.anchorEl && opts.anchorEl.getBoundingClientRect ? opts.anchorEl.getBoundingClientRect() : {
					left: innerWidth / 2,
					top: 140
				};
				pop.style.left = clamp(rect.left - 40, 8, Math.max(8, innerWidth - 300)) + "px";
				pop.style.top = Math.max(12, rect.top - 92) + "px";
				this.outside = (e) => {
					if (e.button !== 0) return;
					if (this.el && !this.el.contains(e.target)) this.close();
				};
				this.onKey = (e) => {
					if (e.key === "Escape") {
						e.stopPropagation();
						this.close();
					}
				};
				this.bindTimer = setTimeout(() => {
					document.addEventListener("mousedown", this.outside, true);
					document.addEventListener("keydown", this.onKey, true);
				}, 0);
				const label = $(".c2p-bm-elabel", pop);
				const note = $(".c2p-bm-enote", pop);
				label.focus();
				label.select();
				const finish = () => {
					this.close();
					if (opts.onDone) opts.onDone();
				};
				const commit = async () => {
					b.label = label.value.trim() || fmtTime(b.t);
					b.note = note.value.trim();
					if (list) await Store.putList(list);
					finish();
				};
				$(".c2p-bm-save", pop).addEventListener("click", commit);
				label.addEventListener("keydown", (e) => {
					if (e.key === "Enter") commit();
				});
				note.addEventListener("keydown", (e) => {
					if (e.key === "Enter") commit();
				});
				$(".c2p-bm-del", pop).addEventListener("click", async () => {
					if (item) {
						item.bookmarks = (item.bookmarks || []).filter((x) => x.id !== b.id);
						if (list) await Store.putList(list);
					}
					finish();
				});
			},
			close() {
				clearTimeout(this.bindTimer);
				if (this.outside) {
					document.removeEventListener("mousedown", this.outside, true);
					this.outside = null;
				}
				if (this.onKey) {
					document.removeEventListener("keydown", this.onKey, true);
					this.onKey = null;
				}
				if (this.el) {
					this.el.remove();
					this.el = null;
				}
			}
		};
	}
	function createItemEditor({ Store }) {
		return {
			el: null,
			outside: null,
			onKey: null,
			bindTimer: null,
			show(opts) {
				const it = opts.item;
				const list = opts.list;
				this.close();
				const fileName = (it.rel || "").split("/").pop();
				const pop = document.createElement("div");
				pop.className = "c2p-bm-editor c2p-ie";
				pop.innerHTML = "<div class=\"c2p-bm-erow\"><span class=\"c2p-bm-etime\">显示名</span><input class=\"c2p-ie-alias\" placeholder=\"留空 = 用文件名「" + esc(fileName) + "」\" value=\"" + esc(it.alias || "") + "\"></div><input class=\"c2p-bm-enote c2p-ie-note\" placeholder=\"备注（可留空）\" value=\"" + esc(it.note || "") + "\"><div class=\"c2p-ie-addr-row\"><label class=\"c2p-ie-lock\"><input type=\"checkbox\" class=\"c2p-ie-unlock\"> 解锁修改地址</label></div><input class=\"c2p-bm-enote c2p-ie-addr\" spellcheck=\"false\" readonly value=\"" + esc(it.mount + it.rel) + "\"><div class=\"c2p-ie-btnrow\"><button class=\"c2p-bm-ebtn c2p-bm-save\" type=\"button\">保存</button><button class=\"c2p-bm-ebtn c2p-bm-del\" type=\"button\">还原</button></div>";
				(document.querySelector(".c2p-root") || document.body).appendChild(pop);
				this.el = pop;
				const rect = opts.anchorEl && opts.anchorEl.getBoundingClientRect ? opts.anchorEl.getBoundingClientRect() : {
					left: innerWidth / 2,
					top: 140
				};
				pop.style.left = clamp(rect.left - 60, 8, Math.max(8, innerWidth - 320)) + "px";
				pop.style.top = Math.max(12, rect.top - 150) + "px";
				this.outside = (e) => {
					if (e.button !== 0) return;
					if (this.el && !this.el.contains(e.target)) this.close();
				};
				this.onKey = (e) => {
					if (e.key === "Escape") {
						e.stopPropagation();
						this.close();
					}
				};
				this.bindTimer = setTimeout(() => {
					document.addEventListener("mousedown", this.outside, true);
					document.addEventListener("keydown", this.onKey, true);
				}, 0);
				const alias = $(".c2p-ie-alias", pop);
				const note = $(".c2p-ie-note", pop);
				const addr = $(".c2p-ie-addr", pop);
				const unlock = $(".c2p-ie-unlock", pop);
				const origFull = it.mount + it.rel;
				alias.focus();
				alias.select();
				unlock.addEventListener("change", () => {
					addr.readOnly = !unlock.checked;
					addr.classList.toggle("c2p-ie-addr-open", unlock.checked);
					if (unlock.checked) addr.focus();
				});
				const finish = () => {
					this.close();
					if (opts.onDone) opts.onDone();
				};
				const commit = async () => {
					it.alias = alias.value.trim();
					it.note = note.value.trim();
					if (unlock.checked) {
						const full = addr.value.trim().replace(/\/+$/, "");
						if (full && full.startsWith("/") && full !== origFull) {
							full.lastIndexOf("/");
							const newMount = "/" + full.slice(1).split("/")[0];
							it.mount = newMount || "/";
							it.rel = full.slice(it.mount.length) || "/";
							it.checkState = "";
						}
					}
					if (list) await Store.putList(list);
					finish();
				};
				$(".c2p-bm-save", pop).addEventListener("click", commit);
				alias.addEventListener("keydown", (e) => {
					if (e.key === "Enter") commit();
				});
				note.addEventListener("keydown", (e) => {
					if (e.key === "Enter") commit();
				});
				$(".c2p-bm-del", pop).addEventListener("click", async () => {
					it.alias = "";
					it.note = "";
					if (list) await Store.putList(list);
					finish();
				});
			},
			close() {
				clearTimeout(this.bindTimer);
				if (this.outside) {
					document.removeEventListener("mousedown", this.outside, true);
					this.outside = null;
				}
				if (this.onKey) {
					document.removeEventListener("keydown", this.onKey, true);
					this.onKey = null;
				}
				if (this.el) {
					this.el.remove();
					this.el = null;
				}
			}
		};
	}
	function createSubtitles({ GRPC }) {
		return {
			track: null,
			url: null,
			name: "",
			clear() {
				if (this.track) {
					this.track.remove();
					this.track = null;
				}
				if (this.url) {
					URL.revokeObjectURL(this.url);
					this.url = null;
				}
				this.name = "";
			},
			toVtt(text) {
				const t = text.replace(/\r+/g, "").replace(/^\uFEFF/, "");
				if (/^\s*WEBVTT/.test(t)) return t;
				return "WEBVTT\n\n" + t.split(/\n{2,}/).map((blk) => {
					const lines = blk.split("\n").filter((l) => l.trim() !== "");
					if (!lines.length) return "";
					if (/^\d+$/.test(lines[0].trim())) lines.shift();
					if (!lines.length) return "";
					lines[0] = lines[0].replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, "$1.$2");
					if (!/line:/.test(lines[0])) lines[0] += " line:86%";
					return lines.join("\n");
				}).filter(Boolean).join("\n\n");
			},
			decode(buf) {
				let t = new TextDecoder("utf-8").decode(buf);
				if (t.indexOf("�") >= 0) try {
					t = new TextDecoder("gb18030").decode(buf);
				} catch (e) {}
				return t;
			},
			attach(video, vtt, label) {
				this.clear();
				const url = URL.createObjectURL(new Blob([vtt], { type: "text/vtt" }));
				const tr = document.createElement("track");
				tr.kind = "subtitles";
				tr.label = label || "字幕";
				tr.srclang = "zh";
				tr.src = url;
				video.appendChild(tr);
				requestAnimationFrame(() => {
					if (tr.track) tr.track.mode = "showing";
				});
				this.track = tr;
				this.url = url;
				this.name = label || "";
			},
			async findFor(item) {
				const full = joinMount(item.mount, item.rel);
				const idx = full.lastIndexOf("/");
				const dir = idx > 0 ? full.slice(0, idx) : "/";
				const base = (item.rel || "").split("/").pop().replace(/\.[a-z0-9]{2,5}$/i, "").toLowerCase();
				let list = [];
				try {
					list = await GRPC.getSubFiles(dir);
				} catch (e) {
					list = [];
				}
				if (!list.length) try {
					list = await GRPC.getSubFiles(GRPC.abs(dir));
				} catch (e) {
					list = [];
				}
				return list.filter((f) => /\.(srt|vtt)$/i.test(f.name)).filter((f) => f.name.toLowerCase().indexOf(base) === 0).map((f) => ({
					name: f.name,
					mount: item.mount,
					rel: dir + "/" + f.name
				})).sort((a, b) => {
					const an = a.name.toLowerCase();
					const bn = b.name.toLowerCase();
					const aExact = an === base + ".srt" || an === base + ".vtt" ? 0 : 1;
					const bExact = bn === base + ".srt" || bn === base + ".vtt" ? 0 : 1;
					if (aExact !== bExact) return aExact - bExact;
					const aZh = /\.(zh|chs|cht|sc|tc|cn)\b/.test(an) ? 0 : 1;
					const bZh = /\.(zh|chs|cht|sc|tc|cn)\b/.test(bn) ? 0 : 1;
					if (aZh !== bZh) return aZh - bZh;
					return an.length - bn.length;
				});
			},
			async listAll(item) {
				const full = joinMount(item.mount, item.rel);
				const idx = full.lastIndexOf("/");
				const dir = idx > 0 ? full.slice(0, idx) : "/";
				let list = [];
				try {
					list = await GRPC.getSubFiles(dir);
				} catch (e) {
					list = [];
				}
				if (!list.length) try {
					list = await GRPC.getSubFiles(GRPC.abs(dir));
				} catch (e) {
					list = [];
				}
				return list.filter((f) => /\.(srt|vtt)$/i.test(f.name)).map((f) => ({
					name: f.name,
					mount: item.mount,
					rel: dir + "/" + f.name
				}));
			},
			async load(item, sub) {
				const url = await GRPC.directUrl(sub);
				const res = await fetch(url);
				if (!res.ok) throw new Error("HTTP " + res.status);
				const buf = await res.arrayBuffer();
				return this.decode(buf);
			}
		};
	}
	function createBuiltinBindings(ctx) {
		const { Store, Toast, Sub, OnlineSub } = ctx;
		return { bind() {
			const el = this.el;
			const v = this.video;
			const seekBy = (sec) => {
				if (!this.video || !this.video.duration) return;
				const t = clamp(this.video.currentTime + sec, 0, Math.max(0, this.video.duration - .5));
				if (t === this.video.currentTime) return;
				this.video.currentTime = t;
				Toast.show("跳转到 " + fmtTime(this.video.currentTime), 700);
			};
			el.addEventListener("wheel", (e) => {
				const dx = e.deltaX, dy = e.deltaY;
				if (!dx && !dy) return;
				e.preventDefault();
				e.stopPropagation();
				if (Math.abs(dx) > Math.abs(dy)) {
					seekBy(dx > 0 ? 10 : -10);
					return;
				}
				if (!this.video) return;
				const nv = clamp(this.video.volume + (dy < 0 ? .05 : -.05), 0, 1);
				this.video.volume = nv;
				Store.settings.volume = nv;
				Store.saveSettings();
				const vol = $(".c2p-pv-vol", el);
				if (vol) vol.value = nv;
				this.paintVolIcon();
				this.flashVolbar();
				Toast.show("音量 " + Math.round(nv * 100) + "%", 700);
			}, { passive: false });
			$(".c2p-pv-x", el).addEventListener("click", () => this.close());
			$(".c2p-pv-play", el).addEventListener("click", () => this.toggle());
			$(".c2p-pv-addmark", el).addEventListener("click", () => this.addMark());
			const vol = $(".c2p-pv-vol", el);
			vol.value = Store.settings.volume == null ? 1 : Store.settings.volume;
			v.volume = +vol.value;
			this.paintVolIcon();
			vol.addEventListener("input", () => {
				v.volume = +vol.value;
				Store.settings.volume = +vol.value;
				Store.saveSettings();
				this.paintVolIcon();
				this.flashVolbar();
			});
			$(".c2p-pv-volbtn", el).addEventListener("click", () => {
				if (v.volume > 0) {
					this._lastVol = v.volume;
					v.volume = 0;
				} else v.volume = this._lastVol || 1;
				vol.value = v.volume;
				Store.settings.volume = v.volume;
				Store.saveSettings();
				this.paintVolIcon();
				this.flashVolbar();
				Toast.show(v.volume === 0 ? "已静音" : "音量 " + Math.round(v.volume * 100) + "%", 700);
			});
			const rateBtn = $(".c2p-pv-rate", el);
			const rates = [
				1,
				1.25,
				1.5,
				2,
				.75,
				.5
			];
			v.playbackRate = Store.settings.playbackRate || 1;
			rateBtn.textContent = v.playbackRate + "×";
			rateBtn.addEventListener("click", () => {
				const i = rates.indexOf(v.playbackRate);
				const next = rates[(i + 1) % rates.length];
				v.playbackRate = next;
				Store.settings.playbackRate = next;
				Store.saveSettings();
				rateBtn.textContent = next + "×";
				Toast.show("倍速 " + next + "×", 900);
			});
			const loopBtn = $(".c2p-pv-loop", el);
			const loopSeq = [
				"off",
				"one",
				"all"
			];
			const loopText = {
				off: "⟳",
				one: "⟳1",
				all: "⟳∞"
			};
			const paintLoop = () => {
				const m = Store.settings.loopMode || "off";
				loopBtn.textContent = loopText[m];
				loopBtn.classList.toggle("on", m !== "off");
			};
			paintLoop();
			loopBtn.addEventListener("click", () => {
				const cur = Store.settings.loopMode || "off";
				const next = loopSeq[(loopSeq.indexOf(cur) + 1) % 3];
				Store.settings.loopMode = next;
				Store.saveSettings();
				paintLoop();
				Toast.show(next === "off" ? "不循环" : next === "one" ? "单集循环" : "列表循环", 900);
			});
			$(".c2p-pv-pip", el).addEventListener("click", async () => {
				try {
					if (document.pictureInPictureElement) await document.exitPictureInPicture();
					else await v.requestPictureInPicture();
				} catch (e) {
					Toast.show("画中画不可用");
				}
			});
			const subBtn = $(".c2p-pv-sub", el);
			if (OnlineSub) OnlineSub.setSubButton(subBtn);
			const pickLocalSub = () => {
				const input = document.createElement("input");
				input.type = "file";
				input.accept = ".srt,.vtt,text/plain";
				input.addEventListener("change", async () => {
					const f = input.files && input.files[0];
					if (!f) return;
					try {
						const buf = await f.arrayBuffer();
						Sub.attach(v, Sub.toVtt(Sub.decode(buf)), f.name);
						if (OnlineSub) OnlineSub.off();
						subBtn.classList.add("on");
						Toast.show("已加载 " + f.name, 1200);
					} catch (err) {
						Toast.show("字幕读取失败");
					}
				});
				input.click();
			};
			subBtn.addEventListener("click", async () => {
				if (Sub.track || OnlineSub && OnlineSub.isShowing()) {
					Sub.clear();
					if (OnlineSub) OnlineSub.off();
					subBtn.classList.remove("on");
					Toast.show("字幕已关闭", 900);
					return;
				}
				if (!this.item) return;
				try {
					Toast.show("查找同名字幕…", 800);
					const subs = await Sub.findFor(this.item);
					if (!subs.length) {
						Toast.show("没找到同名字幕，右键可载入本地文件", 2e3);
						return;
					}
					const text = await Sub.load(this.item, subs[0]);
					Sub.attach(v, Sub.toVtt(text), subs[0].name);
					if (OnlineSub) OnlineSub.off();
					subBtn.classList.add("on");
					Toast.show("已加载 " + subs[0].name, 1200);
				} catch (err) {
					Toast.show("字幕加载失败：" + err.message, 2e3);
				}
			});
			const closeSubMenu = () => {
				const m = document.querySelector(".c2p-sub-menu");
				if (m) m.remove();
			};
			const openSubMenu = async () => {
				closeSubMenu();
				if (!this.item) return;
				const menu = document.createElement("div");
				menu.className = "c2p-sub-menu";
				menu.innerHTML = "<div class=\"c2p-sub-hd\">选择字幕</div><div class=\"c2p-sub-list\"><div class=\"c2p-sub-tip\">读取中…</div></div><button class=\"c2p-sub-online\" type=\"button\">在线搜索字幕…</button><button class=\"c2p-sub-local\" type=\"button\">从本地文件…</button>";
				document.body.appendChild(menu);
				const br = subBtn.getBoundingClientRect();
				menu.style.left = Math.max(8, Math.min(br.left - 40, innerWidth - 268)) + "px";
				menu.style.bottom = Math.max(8, innerHeight - br.top + 10) + "px";
				const outside = (ev) => {
					if (!menu.contains(ev.target)) {
						closeSubMenu();
						document.removeEventListener("mousedown", outside, true);
					}
				};
				setTimeout(() => document.addEventListener("mousedown", outside, true), 0);
				$(".c2p-sub-online", menu).addEventListener("click", () => {
					closeSubMenu();
					if (OnlineSub) OnlineSub.openPanel(this.item);
				});
				$(".c2p-sub-local", menu).addEventListener("click", () => {
					closeSubMenu();
					pickLocalSub();
				});
				try {
					const subs = await Sub.listAll(this.item);
					const box = $(".c2p-sub-list", menu);
					if (!box) return;
					box.innerHTML = "";
					if (!subs.length) {
						box.innerHTML = "<div class=\"c2p-sub-tip\">这个文件夹里没有字幕文件</div>";
						return;
					}
					subs.forEach((s) => {
						const b = document.createElement("button");
						b.className = "c2p-sub-item";
						b.type = "button";
						b.textContent = s.name;
						b.title = s.name;
						b.addEventListener("click", async () => {
							closeSubMenu();
							try {
								Toast.show("加载 " + s.name + "…", 800);
								const text = await Sub.load(this.item, s);
								Sub.attach(v, Sub.toVtt(text), s.name);
								if (OnlineSub) OnlineSub.off();
								subBtn.classList.add("on");
								Toast.show("已加载 " + s.name, 1200);
							} catch (err) {
								Toast.show("字幕加载失败：" + err.message, 2e3);
							}
						});
						box.appendChild(b);
					});
				} catch (err) {
					const box = $(".c2p-sub-list", menu);
					if (box) box.innerHTML = "<div class=\"c2p-sub-tip\">读取失败：" + esc(err.message) + "</div>";
				}
			};
			subBtn.addEventListener("contextmenu", (e) => {
				e.preventDefault();
				openSubMenu();
			});
			$(".c2p-pv-hd", el).addEventListener("dblclick", (e) => {
				if (e.target.closest("button")) return;
				if ((Store.settings.pvMode || "full") === "mini") this.setPvMode("window");
				else this.togglePvWindow();
			});
			v.addEventListener("mousedown", (e) => {
				if (e.button !== 0) return;
				if ((Store.settings.pvMode || "full") !== "window") return;
				const rect = el.getBoundingClientRect();
				const sx = e.clientX;
				const sy = e.clientY;
				const x0 = rect.left;
				const y0 = rect.top;
				let moved = false;
				const move = (ev) => {
					if (!moved && Math.abs(ev.clientX - sx) < 5 && Math.abs(ev.clientY - sy) < 5) return;
					moved = true;
					el.style.cursor = "grabbing";
					const nx = clamp(x0 + ev.clientX - sx, 80 - rect.width, innerWidth - 80);
					const ny = clamp(y0 + ev.clientY - sy, 0, innerHeight - 40);
					el.style.left = Math.round(nx) + "px";
					el.style.top = Math.round(ny) + "px";
				};
				const up = () => {
					document.removeEventListener("mousemove", move);
					document.removeEventListener("mouseup", up);
					el.style.cursor = "";
					if (moved) {
						const r2 = el.getBoundingClientRect();
						Store.settings.pvRect = {
							x: Math.round(r2.left),
							y: Math.round(r2.top),
							w: Math.round(r2.width),
							h: Math.round(r2.height)
						};
						Store.saveSettings();
					}
				};
				document.addEventListener("mousemove", move);
				document.addEventListener("mouseup", up);
			});
			v.addEventListener("dblclick", () => this.toggle());
			$$(".c2p-pv-seek", el).forEach((btn) => {
				const dir = +btn.dataset.dir || 1;
				let stage1 = null;
				let stage2 = null;
				let holding = false;
				const reset = () => {
					clearTimeout(stage1);
					clearTimeout(stage2);
					stage1 = stage2 = null;
					holding = false;
					btn.classList.remove("holding");
				};
				btn.addEventListener("pointerdown", (e) => {
					if (e.button !== 0) return;
					e.preventDefault();
					reset();
					stage1 = setTimeout(() => {
						holding = true;
						btn.classList.add("holding");
						stage2 = setTimeout(() => {
							reset();
							btn.classList.add("done");
							setTimeout(() => btn.classList.remove("done"), 400);
							this.step(dir);
						}, 1e3);
					}, 500);
				});
				btn.addEventListener("pointerup", () => {
					const shortPress = !!stage1 && !holding;
					reset();
					if (shortPress) this.seekBy(dir * 10);
				});
				btn.addEventListener("pointerleave", reset);
				btn.addEventListener("pointercancel", reset);
			});
			$(".c2p-pv-fs", el).addEventListener("click", () => this.togglePvWindow());
			$(".c2p-pv-win", el).addEventListener("click", () => this.togglePvWindow());
			$(".c2p-pv-op", el).addEventListener("click", () => this.cyclePvOpacity());
			$(".c2p-pv-min", el).addEventListener("click", () => this.setPvMode("mini"));
			$(".c2p-pv-hd", el).addEventListener("click", (e) => {
				if ((Store.settings.pvMode || "full") !== "mini") return;
				if (e.target.closest("button")) return;
				this.setPvMode("window");
			});
			$(".c2p-pv-hd", el).addEventListener("mousedown", (e) => {
				if (e.button !== 0) return;
				if ((Store.settings.pvMode || "full") !== "window") return;
				if (e.target.closest("button")) return;
				e.preventDefault();
				const rect = el.getBoundingClientRect();
				const sx = e.clientX;
				const sy = e.clientY;
				const x0 = rect.left;
				const y0 = rect.top;
				const move = (ev) => {
					const nx = clamp(x0 + ev.clientX - sx, 80 - rect.width, innerWidth - 80);
					const ny = clamp(y0 + ev.clientY - sy, 0, innerHeight - 40);
					el.style.left = Math.round(nx) + "px";
					el.style.top = Math.round(ny) + "px";
				};
				const up = () => {
					document.removeEventListener("mousemove", move);
					document.removeEventListener("mouseup", up);
					const r2 = el.getBoundingClientRect();
					Store.settings.pvRect = {
						x: Math.round(r2.left),
						y: Math.round(r2.top),
						w: Math.round(r2.width),
						h: Math.round(r2.height)
					};
					Store.saveSettings();
				};
				document.addEventListener("mousemove", move);
				document.addEventListener("mouseup", up);
			});
			$(".c2p-pv-grip", el).addEventListener("mousedown", (e) => {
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
					el.style.width = Math.round(w) + "px";
					el.style.height = Math.round(h) + "px";
				};
				const up = () => {
					document.removeEventListener("mousemove", move);
					document.removeEventListener("mouseup", up);
					const r2 = el.getBoundingClientRect();
					Store.settings.pvRect = {
						x: Math.round(r2.left),
						y: Math.round(r2.top),
						w: Math.round(r2.width),
						h: Math.round(r2.height)
					};
					Store.saveSettings();
				};
				document.addEventListener("mousemove", move);
				document.addEventListener("mouseup", up);
			});
			const track = $(".c2p-pv-track", el);
			this._scrubbing = false;
			const previewAt = (clientX) => {
				const r = track.getBoundingClientRect();
				return clamp((clientX - r.left) / (r.width || 1), 0, 1);
			};
			track.addEventListener("pointerdown", (e) => {
				if (e.target.classList.contains("c2p-pv-mark")) return;
				if (!v.duration) return;
				e.preventDefault();
				this._scrubbing = true;
				track.classList.add("scrub");
				this.paintScrub(previewAt(e.clientX));
				try {
					track.setPointerCapture(e.pointerId);
				} catch (err) {}
				const move = (ev) => this.paintScrub(previewAt(ev.clientX));
				const up = (ev) => {
					this._scrubbing = false;
					track.classList.remove("scrub");
					try {
						track.releasePointerCapture(e.pointerId);
					} catch (err) {}
					track.removeEventListener("pointermove", move);
					track.removeEventListener("pointerup", up);
					track.removeEventListener("pointercancel", up);
					if (v.duration) v.currentTime = previewAt(ev.clientX) * v.duration;
					this.paintTime();
				};
				track.addEventListener("pointermove", move);
				track.addEventListener("pointerup", up);
				track.addEventListener("pointercancel", up);
			});
			v.addEventListener("timeupdate", () => this.paintTime());
			v.addEventListener("progress", () => this.paintBuf());
			v.addEventListener("durationchange", () => {
				this.paintTime();
				this.paintMarks();
			});
			v.addEventListener("ended", () => {
				const m = Store.settings.loopMode || "off";
				if (m === "one") {
					v.currentTime = 0;
					v.play().catch(() => {});
					return;
				}
				const total = this.list && this.list.items.length || 0;
				if (this.index + 1 >= total) {
					if (m === "all") {
						this.load(0);
						return;
					}
					Toast.show("已是最后一集", 1e3);
					return;
				}
				this.step(1);
			});
			v.addEventListener("play", () => el.classList.add("playing"));
			v.addEventListener("pause", () => el.classList.remove("playing"));
			el.addEventListener("mousemove", () => this.wake());
			el.addEventListener("click", () => this.wake());
			this.onKey = (e) => {
				if (!this.isOpen) return;
				const tag = (e.target.tagName || "").toLowerCase();
				if (tag === "input" || tag === "textarea" || e.target.isContentEditable) return;
				if (e.key === " ") {
					e.preventDefault();
					this.toggle();
				} else if (e.key === "Escape") {
					e.preventDefault();
					this.close();
				} else if (e.key === "b" || e.key === "B") {
					e.preventDefault();
					this.addMark();
				} else if (e.key === "n" || e.key === "N") {
					e.preventDefault();
					this.jump(1);
				} else if (e.key === "p" || e.key === "P") {
					e.preventDefault();
					this.jump(-1);
				} else if (e.key === "ArrowRight") {
					e.preventDefault();
					this.seekBy(5);
				} else if (e.key === "ArrowLeft") {
					e.preventDefault();
					this.seekBy(-5);
				}
			};
		} };
	}
	function createBuiltinPlayer(ctx) {
		const { Store, Toast, CD2, GRPC, Sub, ResumeTip, OnlineSub } = ctx;
		return Object.assign(createBuiltinBindings(ctx), {
			build() {
				if (this.el) return;
				const el = document.createElement("div");
				el.className = "c2p-pv";
				el.innerHTML = "<video class=\"c2p-pv-v\" playsinline preload=\"metadata\"></video><div class=\"c2p-pv-hd\"><div class=\"c2p-pv-tt\"></div><button class=\"c2p-pv-op\" type=\"button\" title=\"透明度\">◐</button><button class=\"c2p-pv-min\" type=\"button\" title=\"最小化\">—</button><button class=\"c2p-pv-win\" type=\"button\" title=\"窗口 / 全屏\">⤢</button><button class=\"c2p-pv-x\" type=\"button\" title=\"关闭 (Esc)\">×</button></div><div class=\"c2p-pv-ft\"><button class=\"c2p-pv-seek\" data-dir=\"-1\" type=\"button\" title=\"后退 10 秒（短按）｜按住 0.5 秒开始转圆环，转满 1 秒跳上一集\"><svg class=\"c2p-pv-ico c2p-pv-i-fast\" viewBox=\"0 0 24 24\"><path d=\"M4.6 5l7 7-7 7z\"/><path d=\"M13 5l7 7-7 7z\"/></svg><svg class=\"c2p-pv-ico c2p-pv-i-skip\" viewBox=\"0 0 24 24\"><path d=\"M6.5 5h2.4v14H6.5z\"/><path d=\"M19 5l-8 7 8 7z\"/></svg><svg class=\"c2p-pv-ring\" viewBox=\"0 0 24 24\"><circle cx=\"12\" cy=\"12\" r=\"10\"/></svg></button><button class=\"c2p-pv-play\" type=\"button\" title=\"播放 / 暂停（空格）\"><svg class=\"c2p-pv-ico c2p-pv-i-play\" viewBox=\"0 0 24 24\"><path d=\"M8 5l11 7-11 7z\"/></svg><svg class=\"c2p-pv-ico c2p-pv-i-pause\" viewBox=\"0 0 24 24\"><path d=\"M7 5h3.4v14H7zM13.6 5H17v14h-3.4z\"/></svg></button><button class=\"c2p-pv-seek\" data-dir=\"1\" type=\"button\" title=\"前进 10 秒（短按）｜按住 0.5 秒开始转圆环，转满 1 秒跳下一集\"><svg class=\"c2p-pv-ico c2p-pv-i-fast\" viewBox=\"0 0 24 24\"><path d=\"M4.6 5l7 7-7 7z\"/><path d=\"M13 5l7 7-7 7z\"/></svg><svg class=\"c2p-pv-ico c2p-pv-i-skip\" viewBox=\"0 0 24 24\"><path d=\"M6.5 5h2.4v14H6.5z\"/><path d=\"M19 5l-8 7 8 7z\"/></svg><svg class=\"c2p-pv-ring\" viewBox=\"0 0 24 24\"><circle cx=\"12\" cy=\"12\" r=\"10\"/></svg></button><span class=\"c2p-pv-time\">0:00 / 0:00</span><div class=\"c2p-pv-track\"><div class=\"c2p-pv-buf\"></div><div class=\"c2p-pv-prog\"></div><div class=\"c2p-pv-marks\"></div></div><button class=\"c2p-pv-addmark\" type=\"button\" title=\"在当前时间加书签（B）\">＋签</button><button class=\"c2p-pv-rate\" type=\"button\" title=\"播放速度\">1×</button><button class=\"c2p-pv-loop\" type=\"button\" title=\"循环：关 / 单集 / 列表\">⟳</button><button class=\"c2p-pv-pip\" type=\"button\" title=\"画中画\">⧉</button><button class=\"c2p-pv-sub\" type=\"button\" title=\"字幕：点一下自动匹配，右键选本地文件\">💬</button><div class=\"c2p-pv-volbox\" data-v=\"3\"><div class=\"c2p-pv-volbar\"><input class=\"c2p-pv-vol\" type=\"range\" min=\"0\" max=\"1\" step=\"0.05\" title=\"音量\"></div><button class=\"c2p-pv-volbtn\" type=\"button\" title=\"静音 / 恢复（滚轮上下也能调音量）\"><svg viewBox=\"0 0 24 24\"><path class=\"vv-body\" d=\"M4 9v6h4l5 4.4V4.6L8 9H4z\"/><path class=\"vv-w1\" d=\"M16.2 8.8a4.6 4.6 0 0 1 0 6.4\"/><path class=\"vv-w2\" d=\"M18.6 6.6a8 8 0 0 1 0 10.8\"/><line class=\"vv-mute\" x1=\"16.4\" y1=\"9\" x2=\"21.4\" y2=\"15\"/></svg></button></div><button class=\"c2p-pv-fs\" type=\"button\" title=\"全屏\">⛶</button></div><div class=\"c2p-pv-tip\"></div><div class=\"c2p-pv-grip\" title=\"拖动调整大小\"></div>";
				(document.querySelector(".c2p-root") || document.body).appendChild(el);
				this.el = el;
				this.video = $(".c2p-pv-v", el);
				this.bind();
			},
			async open(list, index, seek) {
				this.build();
				if (this.onKey) document.addEventListener("keydown", this.onKey);
				this.list = list;
				this.isOpen = true;
				this.el.classList.add("on");
				this.applyPvRect();
				this.wake();
				await this.load(index || 0, seek);
			},
			close() {
				this.isOpen = false;
				if (this.onKey) document.removeEventListener("keydown", this.onKey);
				clearTimeout(this.hideTimer);
				this.hideTimer = null;
				this.el.classList.remove("on");
				this.video.pause();
				this.video.removeAttribute("src");
				this.video.load();
				this.saveProgress();
				if (OnlineSub) OnlineSub.onClose();
			},
			async load(i, seek) {
				const list = this.list;
				if (!list || !list.items.length) return;
				if (this.item && this.video && this.video.duration) {
					const d = this.video.duration;
					const cur = this.video.currentTime || 0;
					this.item.progress = cur > d - 60 ? 0 : Math.floor(cur);
					Store.putList(list);
				}
				this.index = clamp(i, 0, list.items.length - 1);
				const item = list.items[this.index];
				this.item = item;
				$(".c2p-pv-tt", this.el).textContent = (item.title || item.rel) + "  ·  " + (this.index + 1) + " / " + list.items.length;
				$(".c2p-pv-marks", this.el).innerHTML = "";
				$(".c2p-pv-prog", this.el).style.width = "0%";
				$(".c2p-pv-buf", this.el).style.width = "0%";
				let cached = this.urlCache[item.id];
				if (cached && Date.now() - cached.t > 3e5) cached = null;
				let url = cached ? cached.url : "";
				if (!url) try {
					$(".c2p-pv-tip", this.el).textContent = "解析直链…";
					url = await GRPC.directUrl(item);
					this.urlCache[item.id] = {
						url,
						t: Date.now()
					};
					$(".c2p-pv-tip", this.el).textContent = "";
				} catch (e) {
					$(".c2p-pv-tip", this.el).textContent = "播不了：" + e.message;
					return;
				}
				const resume = item.progress || 0;
				this.video.playbackRate = Store.settings.playbackRate || 1;
				Sub.clear();
				const sb = $(".c2p-pv-sub", this.el);
				if (sb) sb.classList.remove("on");
				if (OnlineSub) OnlineSub.onItemChange(item);
				this.video.addEventListener("loadedmetadata", () => {
					this.paintMarks();
					if (seek) {
						if (seek < (this.video.duration || 0) - 2) this.video.currentTime = seek;
					} else if (resume > 60) ResumeTip.show(resume, () => {
						this.video.currentTime = resume;
					});
				}, { once: true });
				this.video.addEventListener("error", () => {
					const cur = this.video.src || "";
					const flipped = /\/false\//i.test(cur) ? cur.replace(/\/false\//i, (s) => s === "/false/" ? "/False/" : "/false/") : "";
					if (!flipped || flipped === cur || this._flipTried) return;
					this._flipTried = true;
					console.warn("[CD2PL·M] 直链加载失败，尝试互换 false/False 大小写重试");
					this.video.src = flipped;
					try {
						this.video.play();
					} catch (e) {}
				}, { once: true });
				this._flipTried = false;
				this.video.src = url;
				try {
					await this.video.play();
				} catch (e) {}
			},
			defaultPvRect() {
				const w = Math.min(900, Math.max(420, Math.round(innerWidth * .6)));
				const h = Math.min(innerHeight - 80, Math.round(w * 9 / 16) + 96);
				return {
					x: Math.round((innerWidth - w) / 2),
					y: Math.round((innerHeight - h) / 2),
					w,
					h
				};
			},
			applyPvRect() {
				const el = this.el;
				if (!el) return;
				const mode = Store.settings.pvMode || "full";
				el.classList.toggle("c2p-pv-small", mode === "window");
				el.classList.toggle("c2p-pv-mini", mode === "mini");
				if (mode === "mini") {
					el.style.left = "auto";
					el.style.top = "auto";
					el.style.right = "16px";
					el.style.bottom = "66px";
					el.style.width = "300px";
					el.style.height = "44px";
					return;
				}
				if (mode === "window") {
					const r = Store.settings.pvRect || this.defaultPvRect();
					el.style.left = Math.round(r.x) + "px";
					el.style.top = Math.round(r.y) + "px";
					el.style.width = Math.round(r.w) + "px";
					el.style.height = Math.round(r.h) + "px";
					el.style.right = "auto";
					el.style.bottom = "auto";
					el.style.opacity = Store.settings.pvOpacity == null ? 1 : Store.settings.pvOpacity;
					return;
				}
				el.style.left = "0";
				el.style.top = "0";
				el.style.right = "0";
				el.style.bottom = "0";
				el.style.width = "";
				el.style.height = "";
				el.style.opacity = "1";
			},
			setPvMode(mode) {
				Store.settings.pvMode = mode;
				if (mode === "window" && !Store.settings.pvRect) Store.settings.pvRect = this.defaultPvRect();
				Store.saveSettings();
				this.applyPvRect();
			},
			togglePvWindow() {
				const mode = Store.settings.pvMode || "full";
				this.setPvMode(mode === "full" ? "window" : "full");
			},
			cyclePvOpacity() {
				if ((Store.settings.pvMode || "full") !== "window") {
					Toast.show("透明度只在窗口模式下可调");
					return;
				}
				const seq = [
					1,
					.88,
					.75,
					.6
				];
				const cur = Store.settings.pvOpacity == null ? 1 : Store.settings.pvOpacity;
				const next = seq[(seq.findIndex((v) => Math.abs(v - cur) < .02) + 1) % seq.length];
				Store.settings.pvOpacity = next;
				Store.saveSettings();
				this.el.style.opacity = next;
				Toast.show("不透明度 " + Math.round(next * 100) + "%", 900);
			},
			saveProgress() {
				if (this.item) {
					this.item.progress = Math.floor(this.video.currentTime || 0);
					if (this.list) Store.putList(this.list);
				}
			}
		});
	}
	var MIN_MATCH = .33;
	var stripExt = (s) => String(s || "").replace(/\.(mp4|mkv|avi|mov|webm|wmv|flv|ts|m2ts|rmvb?|srt|ass|ssa|vtt)$/i, "");
	var normalize = (s) => stripExt(s).toLowerCase().replace(/[\[【(（][^\]】)）]{0,60}[\]】)）]/g, " ").replace(/\b(2160p|1080p|720p|480p|4k|uhd|bluray|blu-ray|bdrip|webrip|web-dl|hdtv|remux|x26[45]|h\.?26[45]|hevc|aac|dts|hdr|10bit)\b/gi, " ").replace(/[._\-]+/g, " ").replace(/\s+/g, " ").trim();
	function codeOf(s) {
		const m = String(s).toUpperCase().replace(/[_\s]+/g, "-").match(/(?:^|[^A-Z0-9])((?:[A-Z]{2,10}\d{0,2}-){0,2}[A-Z]{2,10}\d{0,2})-(\d{2,8})(?=$|[^A-Z0-9])/);
		return m ? `${m[1]}-${m[2]}` : "";
	}
	function episodeOf(s) {
		let m = String(s).match(/\bS(\d{1,2})[ ._-]*E(\d{1,3})\b/i);
		if (m) return [Number(m[1]), Number(m[2])];
		m = String(s).match(/第\s*(\d{1,3})\s*[集话]/);
		return m ? [null, Number(m[1])] : null;
	}
	function similarity(a, b) {
		const x = normalize(a), y = normalize(b);
		if (!x || !y) return 0;
		const cx = codeOf(a), cy = codeOf(b);
		if (cx && cy) {
			if (cx === cy) return .99;
			const nx = cx.split("-").pop();
			if (nx === cy.split("-").pop() && nx.length >= 4) return .9;
			return 0;
		}
		const ex = episodeOf(a), ey = episodeOf(b);
		if (ex && ey && (ex[1] !== ey[1] || ex[0] !== null && ey[0] !== null && ex[0] !== ey[0])) return 0;
		if (x === y) return 1;
		const grams = (text) => {
			const v = text.replace(/\s/g, "");
			const out = new Set();
			for (let i = 0; i < v.length - 1; i++) out.add(v.slice(i, i + 2));
			return out;
		};
		const g1 = grams(x), g2 = grams(y);
		let common = 0;
		g1.forEach((g) => {
			if (g2.has(g)) common++;
		});
		const dice = g1.size + g2.size ? 2 * common / (g1.size + g2.size) : 0;
		const tx = new Set(x.split(" ")), ty = new Set(y.split(" "));
		const tokens = 2 * [...tx].filter((t) => ty.has(t)).length / (tx.size + ty.size);
		const score = Math.max(dice * .78 + tokens * .22, x.includes(y) || y.includes(x) ? .79 : 0) + (ex && ey ? .05 : 0);
		return Math.max(0, Math.min(1, score));
	}
	function cleanFileName(s) {
		return String(s || "").replace(/^\s*(?:https?:\/\/)?(?:www\.)?[a-z0-9-]+(?:\.[a-z]{2,}){1,2}\s*[@＠]\s*/i, "").replace(/[@＠][a-z0-9-]+(?:\.[a-z]{2,}){1,2}\s*/gi, " ").replace(/[\u00a0\u3000]+/g, " ").trim();
	}
	function keywordFor(raw) {
		const name = cleanFileName(stripExt(raw));
		if (!name) return "";
		return codeOf(name) || normalize(name);
	}
	var MAX_BYTES = 3e7;
	function decodeSubtitle(buffer) {
		const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
		if (bytes.length > MAX_BYTES) throw new Error("字幕文件过大");
		if (bytes[0] === 255 && bytes[1] === 254) return new TextDecoder("utf-16le").decode(bytes);
		if (bytes[0] === 254 && bytes[1] === 255) return new TextDecoder("utf-16be").decode(bytes);
		try {
			return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
		} catch {
			return new TextDecoder("gb18030").decode(bytes);
		}
	}
	function parseClock(s) {
		const m = String(s).trim().match(/^(\d{1,3}):(\d\d):(\d\d)[,.](\d{1,3})$/);
		if (!m) return NaN;
		return ((Number(m[1]) * 60 + Number(m[2])) * 60 + Number(m[3])) * 1e3 + Number(m[4].padEnd(3, "0"));
	}
	function cleanTags(text) {
		return text.replace(/<[^>]*>/g, "").replace(/\{\\[^}]*\}/g, "").replace(/\\N|\\n/g, "\n").trim();
	}
	function parseSRT(text) {
		return text.replace(/^\uFEFF/, "").replace(/\r/g, "").split(/\n\s*\n/).flatMap((block) => {
			const lines = block.trim().split("\n");
			const i = lines.findIndex((line) => /-->/.test(line));
			if (i < 0) return [];
			const m = lines[i].match(/(\d{1,3}:\d\d:\d\d[,.]\d{1,3})\s*-->\s*(\d{1,3}:\d\d:\d\d[,.]\d{1,3})/);
			if (!m) return [];
			const start = parseClock(m[1]), end = parseClock(m[2]);
			if (!(end > start)) return [];
			const body = cleanTags(lines.slice(i + 1).join("\n"));
			return body ? [{
				start,
				end,
				text: body
			}] : [];
		});
	}
	function parseASS(text) {
		const lines = text.replace(/\r/g, "").split("\n");
		let inEvents = false, format = null;
		const cues = [];
		for (const line of lines) {
			if (/^\s*\[Events\]/i.test(line)) {
				inEvents = true;
				continue;
			}
			if (/^\s*\[.+\]/.test(line)) {
				inEvents = false;
				continue;
			}
			if (!inEvents) continue;
			if (/^\s*Format\s*:/i.test(line)) format = line.replace(/^\s*Format\s*:/i, "").split(",").map((x) => x.trim().toLowerCase());
			if (!/^\s*Dialogue\s*:/i.test(line)) continue;
			const body = line.replace(/^\s*Dialogue\s*:/i, "");
			const cols = format || [
				"layer",
				"start",
				"end",
				"style",
				"name",
				"marginl",
				"marginr",
				"marginv",
				"effect",
				"text"
			];
			const parts = body.split(",");
			if (parts.length < cols.length) continue;
			const fixed = parts.slice(0, cols.length - 1).concat([parts.slice(cols.length - 1).join(",")]);
			const start = parseClock(fixed[cols.indexOf("start")]);
			const end = parseClock(fixed[cols.indexOf("end")]);
			const raw = fixed[cols.indexOf("text")];
			if (!(end > start) || !raw) continue;
			const value = cleanTags(raw);
			if (value) cues.push({
				start,
				end,
				text: value
			});
		}
		return cues;
	}
	function parseSubtitle(text, format) {
		let kind = /^ass|ssa$/i.test(format || "") || /^\s*\[Script Info\]/im.test(text) ? "ass" : "srt";
		let cues = kind === "ass" ? parseASS(text) : parseSRT(text);
		if (!cues.length) {
			kind = kind === "ass" ? "srt" : "ass";
			cues = kind === "ass" ? parseASS(text) : parseSRT(text);
		}
		return {
			kind,
			cues: cues.sort((a, b) => a.start - b.start)
		};
	}
	function clock(ms) {
		const v = Math.max(0, Math.round(ms));
		const hours = Math.floor(v / 36e5), minutes = Math.floor(v / 6e4) % 60;
		const seconds = Math.floor(v / 1e3) % 60, centis = Math.floor(v % 1e3 / 10);
		return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}.${String(centis).padStart(2, "0")}`;
	}
	function srtStamp(ms) {
		const n = Math.max(0, Math.round(ms));
		const h = Math.floor(n / 36e5), m = Math.floor(n / 6e4) % 60, s = Math.floor(n / 1e3) % 60, milli = n % 1e3;
		return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(milli).padStart(3, "0")}`;
	}
	function shiftedSRT(cues, offsetSec) {
		const delta = (Number(offsetSec) || 0) * 1e3;
		return cues.map((cue, i) => {
			const start = cue.start + delta;
			const end = cue.end + delta;
			if (end <= 0) return null;
			return `${i + 1}\n${srtStamp(Math.max(0, start))} --> ${srtStamp(Math.max(0, end))}\n${cue.text}`;
		}).filter(Boolean).join("\n\n") + "\n";
	}
	function assStamp(ms) {
		const n = Math.max(0, Math.round(ms / 10));
		const h = Math.floor(n / 36e4), m = Math.floor(n / 6e3) % 60;
		const sec = Math.floor(n / 100) % 60, cs = n % 100;
		return `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
	}
	function shiftedASS(rawText, offsetSec) {
		const delta = (Number(offsetSec) || 0) * 1e3;
		let inEvents = false, cols = null;
		return String(rawText || "").split(/(\r?\n)/).map((segment) => {
			if (/^\r?\n$/.test(segment)) return segment;
			if (/^\s*\[Events\]\s*$/i.test(segment)) {
				inEvents = true;
				cols = null;
				return segment;
			}
			if (/^\s*\[[^\]]+\]\s*$/i.test(segment)) {
				inEvents = false;
				return segment;
			}
			if (!inEvents) return segment;
			const fmt = segment.match(/^\s*Format\s*:(.*)$/i);
			if (fmt) {
				cols = fmt[1].split(",").map((x) => x.trim().toLowerCase());
				return segment;
			}
			const dlg = segment.match(/^(\s*Dialogue\s*:)(.*)$/i);
			if (!dlg) return segment;
			const columns = cols || [
				"layer",
				"start",
				"end",
				"style",
				"name",
				"marginl",
				"marginr",
				"marginv",
				"effect",
				"text"
			];
			const startIdx = columns.indexOf("start"), endIdx = columns.indexOf("end");
			if (startIdx < 0 || endIdx < 0) return segment;
			const parts = dlg[2].split(",");
			if (parts.length < columns.length) return segment;
			const start = parseClock(parts[startIdx]), end = parseClock(parts[endIdx]);
			if (!Number.isFinite(start) || !Number.isFinite(end)) return segment;
			parts[startIdx] = assStamp(start + delta);
			parts[endIdx] = assStamp(Math.max(0, end + delta));
			return dlg[1] + parts.join(",");
		}).join("");
	}
	function formatLines(text) {
		const lines = String(text || "").split("\n").map((x) => x.trim()).filter(Boolean);
		const zh = [], en = [];
		for (const line of lines) if (/[\u3400-\u9fff]/.test(line)) zh.push(line);
		else en.push(line);
		return [zh.join("\n"), en.join("\n")];
	}
	function cueAt(cues, ms) {
		if (!cues || !cues.length) return "";
		let lo = 0, hi = cues.length;
		while (lo < hi) {
			const mid = lo + hi >> 1;
			if (cues[mid].start <= ms) lo = mid + 1;
			else hi = mid;
		}
		const hits = [];
		for (let i = lo - 1; i >= 0 && i >= lo - 16; i--) {
			if (cues[i].end >= ms) hits.unshift(cues[i].text);
			if (hits.length >= 3) break;
		}
		return hits.join("\n");
	}
	var HTTPS_RE = /^https:\/\//i;
	function request(url, responseType = "text") {
		if (!HTTPS_RE.test(url)) return Promise.reject(new Error("只允许 HTTPS 字幕地址"));
		return new Promise((resolve, reject) => {
			if (typeof GM_xmlhttpRequest === "function") {
				GM_xmlhttpRequest({
					method: "GET",
					url,
					responseType,
					timeout: 3e4,
					onload: (r) => {
						if (r.status >= 200 && r.status < 400) resolve(r.response);
						else reject(new Error(`请求失败 HTTP ${r.status}`));
					},
					ontimeout: () => reject(new Error("请求超时")),
					onerror: () => reject(new Error("网络请求失败"))
				});
				return;
			}
			fetch(url).then(async (r) => {
				if (!r.ok) throw new Error(`请求失败 HTTP ${r.status}`);
				resolve(responseType === "arraybuffer" ? r.arrayBuffer() : r.text());
			}).catch((e) => reject(e && e.message ? e : new Error("网络请求失败")));
		});
	}
	async function thunder(keyword) {
		const json = JSON.parse(await request(`https://api-shoulei-ssl.xunlei.com/oracle/subtitle?name=${encodeURIComponent(keyword)}`));
		if (json.code !== 0 || json.result !== "ok" || !Array.isArray(json.data)) return [];
		return json.data.filter((x) => x.url && HTTPS_RE.test(x.url)).map((x) => ({
			title: x.name || x.extra_name || "迅雷字幕",
			source: "迅雷",
			format: x.ext || "",
			score: Number(x.score) || 0,
			fetch: () => request(x.url, "arraybuffer")
		}));
	}
	async function subtitleCat(keyword) {
		const html = await request(`https://subtitlecat.com/index.php?search=${encodeURIComponent(keyword)}`);
		return [...new DOMParser().parseFromString(html, "text/html").querySelectorAll(".sub-table tbody tr")].slice(0, 12).flatMap((row, index) => {
			const link = row.querySelector("td:first-child a");
			const href = link && link.getAttribute("href"), title = link && link.textContent && link.textContent.trim();
			if (!href || !title) return [];
			const detailUrl = new URL(href, "https://subtitlecat.com/");
			if (!/^https?:$/.test(detailUrl.protocol) || !/(^|\.)subtitlecat\.com$/i.test(detailUrl.hostname)) return [];
			return [{
				title,
				source: "SubtitleCat",
				format: "srt",
				score: 0,
				index,
				fetch: async () => {
					const page = new DOMParser().parseFromString(await request(detailUrl.href), "text/html");
					const selected = [
						"#download_zh-CN",
						"#download_zh",
						"#download_zh-TW"
					].map((sel) => page.querySelector(sel) && page.querySelector(sel).getAttribute("href")).find(Boolean);
					if (!selected) throw new Error("SubtitleCat该条目没有可用的中文字幕下载链接");
					const download = new URL(selected, detailUrl);
					if (download.protocol !== "https:") throw new Error("字幕下载地址不是HTTPS");
					return request(download.href, "arraybuffer");
				}
			}];
		});
	}
	async function searchAll(keyword) {
		const settled = await Promise.allSettled([thunder(keyword), subtitleCat(keyword)]);
		return {
			entries: settled.filter((r) => r.status === "fulfilled").flatMap((r) => r.value),
			failed: settled.filter((r) => r.status === "rejected").length
		};
	}
	function createSubtitleOverlay({ getVideo, getHost, getSettings, save }) {
		return {
			el: null,
			zh: null,
			en: null,
			editing: false,
			_rect: "",
			ensure() {
				const host = getHost && getHost();
				if (!host) return null;
				if (this.el && this.el.isConnected && this.el.parentNode === host) return this.el;
				this.destroy();
				const el = document.createElement("div");
				el.className = "c2p-os-ov";
				el.innerHTML = "<div class=\"c2p-os-zh\"></div><div class=\"c2p-os-en\"></div><div class=\"c2p-os-drag\">拖动调整字幕位置</div>";
				host.appendChild(el);
				this.el = el;
				this.zh = el.querySelector(".c2p-os-zh");
				this.en = el.querySelector(".c2p-os-en");
				el.addEventListener("pointerdown", (ev) => {
					if (!this.editing || !getVideo || !getVideo()) return;
					ev.preventDefault();
					ev.stopPropagation();
					const s = getSettings();
					const startY = ev.clientY, startBottom = s.bottom;
					try {
						el.setPointerCapture(ev.pointerId);
					} catch (e) {}
					const move = (e) => {
						const video = getVideo();
						if (!video) return;
						const r = video.getBoundingClientRect();
						s.bottom = clamp(startBottom + (startY - e.clientY) * 100 / Math.max(1, r.height), 0, 65);
						if (save) save();
						this.place();
					};
					const end = () => {
						el.removeEventListener("pointermove", move);
						el.removeEventListener("pointerup", end);
						el.removeEventListener("pointercancel", end);
					};
					el.addEventListener("pointermove", move);
					el.addEventListener("pointerup", end);
					el.addEventListener("pointercancel", end);
				});
				return el;
			},
			place() {
				const el = this.el, video = getVideo && getVideo();
				if (!el || !video || !el.isConnected) return;
				const host = getHost && getHost();
				if (!host) return;
				const s = getSettings();
				const vr = video.getBoundingClientRect();
				const hr = host.getBoundingClientRect();
				const key = [
					Math.round(vr.left - hr.left),
					Math.round(vr.top - hr.top),
					Math.round(vr.width),
					Math.round(vr.height),
					s.bottom,
					s.zhSize,
					s.enSize,
					s.opacity,
					s.outline ? 1 : 0
				].join(",");
				if (key === this._rect) return;
				this._rect = key;
				el.style.left = `${vr.left - hr.left}px`;
				el.style.top = `${vr.top - hr.top}px`;
				el.style.width = `${vr.width}px`;
				el.style.height = `${vr.height}px`;
				el.style.paddingBottom = `${Math.round(vr.height * s.bottom / 100)}px`;
				el.style.setProperty("--c2p-os-zh", `${s.zhSize}px`);
				el.style.setProperty("--c2p-os-en", `${s.enSize}px`);
				el.style.setProperty("--c2p-os-bg", String((Number(s.opacity) || 0) / 100));
				el.style.setProperty("--c2p-os-shadow", s.outline ? "0 2px 4px #000, 0 0 8px #000" : "none");
			},
			paint(zh, en) {
				if (!this.el) return;
				this.zh.textContent = zh || "";
				this.en.textContent = en || "";
			},
			setEditing(on) {
				this.editing = !!on;
				if (this.el) this.el.classList.toggle("editing", this.editing);
			},
			setVisible(on) {
				if (this.el) this.el.classList.toggle("on", !!on);
			},
			destroy() {
				if (this.el) this.el.remove();
				this.el = this.zh = this.en = null;
				this._rect = "";
				this.editing = false;
			}
		};
	}
	var SUB_DEFAULTS = {
		zhSize: 30,
		enSize: 23,
		bottom: 9,
		opacity: 0,
		outline: true,
		inverted: false
	};
	function createOnlineSubtitles(ctx) {
		const { Store, Toast, Sub } = ctx;
		const getVideo = ctx.getVideo;
		const getHost = ctx.getHost;
		const st = {
			panel: null,
			keywordEl: null,
			searchBtn: null,
			statusEl: null,
			resultsEl: null,
			enabledCb: null,
			dragCb: null,
			offsetEl: null,
			adjustedCb: null,
			offsetVals: {},
			items: [],
			active: null,
			cues: [],
			raw: null,
			offset: 0,
			enabled: true,
			editing: false,
			searchToken: 0,
			subToken: 0,
			itemId: "",
			autoKeyword: "",
			lastAutoKeyword: "",
			message: "打开视频后搜索外部字幕",
			raf: 0,
			running: false,
			lastText: null,
			closed: false,
			subBtn: null
		};
		function settings() {
			const s = Store.settings.onlineSub = Store.settings.onlineSub && typeof Store.settings.onlineSub === "object" ? Store.settings.onlineSub : {};
			for (const k of Object.keys(SUB_DEFAULTS)) if (s[k] === void 0) s[k] = SUB_DEFAULTS[k];
			return s;
		}
		const saveSettings = debounce(() => {
			try {
				Store.saveSettings();
			} catch (e) {}
		}, 250);
		const overlay = createSubtitleOverlay({
			getVideo,
			getHost,
			getSettings: settings,
			save: () => saveSettings()
		});
		function isShowing() {
			return !!(st.cues.length && st.enabled && getVideo && getVideo());
		}
		function syncSubBtn() {
			if (st.subBtn) st.subBtn.classList.toggle("on", isShowing());
		}
		function paintStatus() {
			if (st.statusEl) {
				st.statusEl.textContent = st.message;
				st.statusEl.classList.toggle("err", !!st.error);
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
			const value = cueAt(st.cues, (video.currentTime - st.offset) * 1e3);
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
				if (!tick()) {
					st.running = false;
					syncSubBtn();
					return;
				}
				st.raf = requestAnimationFrame(step);
			};
			st.raf = requestAnimationFrame(step);
		}
		function stopLoop() {
			st.running = false;
			if (st.raf) try {
				cancelAnimationFrame(st.raf);
			} catch (e) {}
			st.raf = 0;
		}
		function hideOverlay() {
			stopLoop();
			overlay.setVisible(false);
			st.lastText = null;
			syncSubBtn();
		}
		function off() {
			st.enabled = false;
			if (st.enabledCb) st.enabledCb.checked = false;
			hideOverlay();
		}
		function ensurePanel() {
			const host = getHost && getHost();
			if (!host) return null;
			if (st.panel && st.panel.parentNode === host) return st.panel;
			if (st.panel) st.panel.remove();
			const panel = document.createElement("aside");
			panel.className = "c2p-os-panel";
			panel.innerHTML = "<header class=\"c2p-os-hd\"><strong>在线字幕</strong><button class=\"c2p-os-close\" type=\"button\" title=\"收起面板（字幕继续显示）\">×</button></header><div class=\"c2p-os-body\"><div class=\"c2p-os-lbl\">影片名 / 搜索词（识别不准可手动修改）</div><div class=\"c2p-os-row c2p-os-searchrow\"><input class=\"c2p-os-keyword\" spellcheck=\"false\" placeholder=\"输入电影名、剧名或番号\"><button class=\"c2p-os-search\" type=\"button\">搜索</button></div><div class=\"c2p-os-status\"></div><div class=\"c2p-os-results\"></div><section class=\"c2p-os-ctrl\"><div class=\"c2p-os-row c2p-os-between\"><label><input type=\"checkbox\" class=\"c2p-os-enabled\" checked>显示外挂字幕</label><label><input type=\"checkbox\" class=\"c2p-os-dragmode\">拖动字幕</label></div><label class=\"c2p-os-lbl\">中文字号 <output class=\"c2p-os-zhout\"></output></label><input type=\"range\" class=\"c2p-os-zh\" min=\"16\" max=\"64\" step=\"1\"><label class=\"c2p-os-lbl\">英文字号 <output class=\"c2p-os-enout\"></output></label><input type=\"range\" class=\"c2p-os-en\" min=\"14\" max=\"52\" step=\"1\"><label class=\"c2p-os-lbl\">距离画面底部 <output class=\"c2p-os-bottomout\"></output></label><input type=\"range\" class=\"c2p-os-bottom\" min=\"0\" max=\"65\" step=\"1\"><label class=\"c2p-os-lbl\">字幕底色透明度 <output class=\"c2p-os-opout\"></output></label><input type=\"range\" class=\"c2p-os-op\" min=\"0\" max=\"80\" step=\"5\"><div class=\"c2p-os-row c2p-os-between\"><label><input type=\"checkbox\" class=\"c2p-os-outline\">描边阴影</label><label><input type=\"checkbox\" class=\"c2p-os-inverted\">交换中英位置</label></div><div class=\"c2p-os-row c2p-os-between\"><span>字幕时间偏移（秒）</span><input type=\"number\" class=\"c2p-os-offset\" step=\"0.5\" value=\"0.0\"></div><div class=\"c2p-os-row c2p-os-between\"><button class=\"c2p-os-earlier\" type=\"button\">提前0.5秒</button><button class=\"c2p-os-later\" type=\"button\">延后0.5秒</button><button class=\"c2p-os-reset\" type=\"button\">重置样式</button></div><label class=\"c2p-os-lbl\"><input type=\"checkbox\" class=\"c2p-os-adjusted\">下载校时版本（保留原字幕格式）</label><button class=\"c2p-os-dl\" type=\"button\">下载当前预览字幕</button></section><small class=\"c2p-os-disc\">试播仅读取字幕到内存；名称相似度不代表字幕一定正确。字幕拖动时不响应视频点击。ASS特效仅做文本预览。</small></div>";
			host.appendChild(panel);
			st.panel = panel;
			const q = (sel) => panel.querySelector(sel);
			st.keywordEl = q(".c2p-os-keyword");
			st.searchBtn = q(".c2p-os-search");
			st.statusEl = q(".c2p-os-status");
			st.resultsEl = q(".c2p-os-results");
			st.enabledCb = q(".c2p-os-enabled");
			st.dragCb = q(".c2p-os-dragmode");
			st.offsetEl = q(".c2p-os-offset");
			st.adjustedCb = q(".c2p-os-adjusted");
			st.offsetVals = {
				zhSize: [
					q(".c2p-os-zh"),
					q(".c2p-os-zhout"),
					"px"
				],
				enSize: [
					q(".c2p-os-en"),
					q(".c2p-os-enout"),
					"px"
				],
				bottom: [
					q(".c2p-os-bottom"),
					q(".c2p-os-bottomout"),
					"%"
				],
				opacity: [
					q(".c2p-os-op"),
					q(".c2p-os-opout"),
					"%"
				]
			};
			const s = settings();
			for (const k of Object.keys(st.offsetVals)) {
				const [input, out, suffix] = st.offsetVals[k];
				input.value = s[k];
				out.textContent = `${s[k]}${suffix}`;
			}
			q(".c2p-os-outline").checked = !!s.outline;
			q(".c2p-os-inverted").checked = !!s.inverted;
			st.keywordEl.placeholder = "输入电影名、剧名或番号";
			if (!st.keywordEl.value.trim() && st.autoKeyword) {
				st.keywordEl.value = st.autoKeyword;
				st.lastAutoKeyword = st.autoKeyword;
			}
			st.enabledCb.checked = st.enabled;
			st.dragCb.checked = st.editing;
			st.searchBtn.addEventListener("click", search);
			st.keywordEl.addEventListener("keydown", (e) => {
				if (e.key === "Enter") search();
			});
			q(".c2p-os-close").addEventListener("click", () => closePanel());
			st.enabledCb.addEventListener("change", (e) => {
				st.enabled = e.target.checked;
				if (st.enabled) startLoop();
				else hideOverlay();
				syncSubBtn();
			});
			st.dragCb.addEventListener("change", (e) => {
				st.editing = e.target.checked;
				overlay.ensure();
				overlay.setEditing(st.editing);
			});
			for (const k of Object.keys(st.offsetVals)) {
				const [input, out, suffix] = st.offsetVals[k];
				input.addEventListener("input", (e) => {
					s[k] = Number(e.target.value);
					out.textContent = `${s[k]}${suffix}`;
					saveSettings();
					overlay.place();
					forceRepaint();
				});
			}
			q(".c2p-os-outline").addEventListener("change", (e) => {
				s.outline = e.target.checked;
				saveSettings();
				overlay.place();
			});
			q(".c2p-os-inverted").addEventListener("change", (e) => {
				s.inverted = e.target.checked;
				saveSettings();
				forceRepaint();
			});
			st.offsetEl.addEventListener("input", (e) => {
				st.offset = clamp(Number(e.target.value) || 0, -3600, 3600);
			});
			q(".c2p-os-earlier").addEventListener("click", () => adjustOffset(-.5));
			q(".c2p-os-later").addEventListener("click", () => adjustOffset(.5));
			q(".c2p-os-reset").addEventListener("click", () => {
				Object.assign(s, SUB_DEFAULTS);
				saveSettings();
				for (const k of Object.keys(st.offsetVals)) {
					const [input, out, suffix] = st.offsetVals[k];
					input.value = s[k];
					out.textContent = `${s[k]}${suffix}`;
				}
				q(".c2p-os-outline").checked = s.outline;
				q(".c2p-os-inverted").checked = s.inverted;
				overlay.place();
				forceRepaint();
			});
			q(".c2p-os-dl").addEventListener("click", doDownload);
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
		async function search() {
			if (!st.keywordEl) return;
			const keyword = st.keywordEl.value.trim();
			if (!keyword) return status("请输入影片名称或番号", true);
			const token = ++st.searchToken;
			setBusy(true);
			st.resultsEl.replaceChildren();
			status("正在搜索迅雷与SubtitleCat……");
			const { entries, failed } = await searchAll(keyword);
			if (token !== st.searchToken) return;
			setBusy(false);
			const list = entries.map((r) => ({
				...r,
				match: similarity(r.title, keyword)
			})).filter((r) => r.match >= MIN_MATCH).sort((a, b) => b.match - a.match || b.score - a.score);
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
				root.textContent = "没有符合当前匹配阈值的候选字幕";
				return;
			}
			st.items.forEach((item) => {
				const row = document.createElement("div");
				row.className = "c2p-os-result";
				const info = document.createElement("div");
				info.className = "c2p-os-result-text";
				const title = document.createElement("div");
				title.textContent = item.title;
				title.title = item.title;
				const note = document.createElement("small");
				note.textContent = `${item.source} · 名称相似度 ${Math.round(item.match * 100)}%${item === st.active ? " · 正在预览" : ""}`;
				info.append(title, note);
				const btn = document.createElement("button");
				btn.type = "button";
				btn.className = "c2p-os-try";
				btn.textContent = item === st.active ? "已试播" : "试播";
				btn.addEventListener("click", () => preview(item));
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
				if (!parsed.cues.length) throw new Error("未解析到有效字幕；可能是压缩包或不支持的格式");
				st.active = item;
				st.raw = {
					text,
					kind: parsed.kind
				};
				st.cues = parsed.cues;
				st.offset = 0;
				st.enabled = true;
				if (st.offsetEl) st.offsetEl.value = "0.0";
				if (st.enabledCb) st.enabledCb.checked = true;
				if (Sub && typeof Sub.clear === "function") Sub.clear();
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
			if (!st.raw || !st.active) return status("请先试播一条字幕", true);
			const adjusted = !!(st.adjustedCb && st.adjustedCb.checked);
			const kind = st.raw.kind;
			const extension = adjusted ? kind === "ass" ? "ass" : "srt" : kind;
			const suffix = adjusted ? `.adjusted.${extension}` : `.${extension}`;
			const name = `${stripExt(st.active.title).replace(/\.(srt|ass|ssa)$/i, "")}${suffix}`.replace(/[\\/:*?"<>|]/g, "_");
			download(name, "﻿" + (adjusted ? kind === "ass" ? shiftedASS(st.raw.text, st.offset) : shiftedSRT(st.cues, st.offset) : st.raw.text), "text/plain;charset=utf-8");
			status(`已发起下载：${name}${adjusted ? "（已调整时间轴）" : ""}`);
		}
		function onItemChange(item) {
			if (!item) return;
			const id = item.id || item.rel || "";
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
			if (st.offsetEl) st.offsetEl.value = "0.0";
			hideOverlay();
			if (hadItem) status("检测到视频变化，已清除上一视频字幕");
			renderResults();
			st.autoKeyword = keywordFor(item.alias || item.title || (item.rel || "").split("/").pop() || "");
			if (st.keywordEl) st.keywordEl.value = st.autoKeyword;
			st.lastAutoKeyword = st.autoKeyword;
		}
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
			_state: st,
			_search: search,
			_preview: preview,
			_download: doDownload,
			search
		};
	}
	function createBuiltinControls(ctx) {
		const { Store, Toast, UI, BmEditor, joinMount } = ctx;
		return {
			paintVolIcon() {
				const box = this.el && $(".c2p-pv-volbox", this.el);
				if (!box || !this.video) return;
				const v0 = this.video.volume;
				box.dataset.v = v0 === 0 ? "0" : v0 < .33 ? "1" : v0 < .66 ? "2" : "3";
			},
			flashVolbar() {
				const box = this.el && $(".c2p-pv-volbox", this.el);
				if (!box) return;
				box.classList.add("flash");
				clearTimeout(this._volFlash);
				this._volFlash = setTimeout(() => box.classList.remove("flash"), 1200);
			},
			paintScrub(p) {
				if (!this.video) return;
				$(".c2p-pv-prog", this.el).style.width = p * 100 + "%";
				const track = $(".c2p-pv-track", this.el);
				if (track) track.style.setProperty("--c2p-scrub-x", p * 100 + "%");
				const d = this.video.duration || 0;
				const t = $(".c2p-pv-time", this.el);
				t.textContent = fmtTime(p * d) + " / " + fmtTime(d);
				t.classList.add("scrubbing");
			},
			paintTime() {
				if (this._scrubbing) return;
				const v = this.video;
				const d = v.duration || 0;
				const t = $(".c2p-pv-time", this.el);
				t.textContent = fmtTime(v.currentTime) + " / " + fmtTime(d);
				t.classList.remove("scrubbing");
				$(".c2p-pv-prog", this.el).style.width = (d ? clamp(v.currentTime / d, 0, 1) * 100 : 0) + "%";
				const track = $(".c2p-pv-track", this.el);
				if (track) track.style.setProperty("--c2p-scrub-x", (d ? clamp(v.currentTime / d, 0, 1) * 100 : 0) + "%");
				const now = Date.now();
				if (this.item && now - this.saveTick > 5e3) {
					this.saveTick = now;
					this.item.progress = Math.floor(v.currentTime || 0);
					this.item.duration = Math.round(d || 0);
					if (this.list) Store.putList(this.list);
				}
			},
			paintBuf() {
				const v = this.video;
				const d = v.duration || 0;
				if (!d || !v.buffered.length) return;
				const end = v.buffered.end(v.buffered.length - 1);
				$(".c2p-pv-buf", this.el).style.width = clamp(end / d, 0, 1) * 100 + "%";
			},
			paintMarks() {
				const box = $(".c2p-pv-marks", this.el);
				if (!box) return;
				box.innerHTML = "";
				if (!this.item) return;
				const dur = this.video.duration || this.item.duration || 0;
				(this.item.bookmarks || []).forEach((b) => {
					const el = document.createElement("i");
					el.className = "c2p-pv-mark";
					el.style.left = (dur ? clamp(b.t / dur, 0, 1) * 100 : 0) + "%";
					el.title = fmtTime(b.t) + (b.label ? "  " + b.label : "") + (b.note ? "  · " + b.note : "");
					el.addEventListener("mousedown", (e) => e.stopPropagation());
					el.addEventListener("click", (e) => {
						e.stopPropagation();
						this.video.currentTime = b.t;
					});
					el.addEventListener("contextmenu", (e) => {
						e.preventDefault();
						e.stopPropagation();
						BmEditor.show({
							b,
							item: this.item,
							list: this.list,
							anchorEl: el,
							onDone: () => {
								this.paintMarks();
								UI.renderMarks();
								UI.renderLists();
							}
						});
					});
					box.appendChild(el);
				});
			},
			toggle() {
				if (this.video.paused) this.video.play().catch(() => {});
				else this.video.pause();
			},
			seekBy(s) {
				if (!this.video.duration) return;
				this.video.currentTime = clamp(this.video.currentTime + s, 0, this.video.duration);
				Toast.show((s > 0 ? "快进 " : "快退 ") + Math.abs(s) + " 秒", 900);
			},
			step(dir) {
				const next = this.index + dir;
				if (!this.list || next < 0 || next >= this.list.items.length) {
					Toast.show(dir > 0 ? "已经是最后一个" : "已经是第一个");
					return;
				}
				this.saveProgress();
				this.load(next);
			},
			jump(dir) {
				const marks = (this.item && this.item.bookmarks ? this.item.bookmarks.slice() : []).sort((a, b) => a.t - b.t);
				if (!marks.length) {
					Toast.show("这一集还没有书签");
					return;
				}
				const cur = this.video.currentTime;
				const t = dir > 0 ? marks.find((b) => b.t > cur + 1) : marks.slice().reverse().find((b) => b.t < cur - 1);
				if (t) this.video.currentTime = t.t;
			},
			addMark() {
				if (!this.item) {
					Toast.show("当前没有可加书签的视频");
					return;
				}
				if (this.list && this.list.id === "__single") {
					const target = Store.active;
					if (!target) {
						Toast.show("请先在「列表」页选一个列表");
						return;
					}
					const full = joinMount(this.item.mount, this.item.rel);
					let hit = target.items.find((x) => joinMount(x.mount, x.rel) === full);
					if (!hit) {
						hit = {
							id: uid(),
							mount: this.item.mount,
							rel: this.item.rel,
							title: this.item.title,
							size: this.item.size || 0,
							duration: this.video.duration || 0,
							progress: Math.floor(this.video.currentTime || 0),
							bookmarks: (this.item.bookmarks || []).slice()
						};
						target.items.push(hit);
						Toast.show("已加入「" + target.name + "」", 1400);
					} else {
						hit.bookmarks = hit.bookmarks || [];
						const have = new Set(hit.bookmarks.map((x) => Math.round(x.t)));
						(this.item.bookmarks || []).forEach((x) => {
							if (!have.has(Math.round(x.t))) hit.bookmarks.push(x);
						});
					}
					Store.putList(target);
					this.list = target;
					this.item = hit;
					this.index = Math.max(0, target.items.indexOf(hit));
					UI.renderLists();
				}
				const t = Math.floor(this.video.currentTime || 0);
				const b = {
					id: uid(),
					t,
					label: fmtTime(t),
					note: "",
					color: ""
				};
				this.item.bookmarks = this.item.bookmarks || [];
				this.item.bookmarks.push(b);
				if (this.list) Store.putList(this.list);
				this.paintMarks();
				UI.renderMarks();
				Toast.show("已加书签 " + fmtTime(t));
			},
			wake() {
				if (!this.el) return;
				this.el.classList.remove("c2p-pv-idle");
				clearTimeout(this.hideTimer);
				this.hideTimer = setTimeout(() => {
					if (this.isOpen && !this.video.paused) this.el.classList.add("c2p-pv-idle");
				}, 3e3);
			}
		};
	}
	var styles_default = ".c2p-root{--c2p-bg:var(--bg-secondary,#f8f9fa);--c2p-fg:var(--text-primary,#212529);--c2p-sub:var(--text-secondary,#595f66);--c2p-bd:var(--border,#dee2e6);--c2p-hl:var(--primary,#0d6efd);--c2p-soft:var(--bg-tertiary,#e9ecef);pointer-events:none!important;background:0 0!important;border:0!important;width:0!important;height:0!important;margin:0!important;padding:0!important;position:static!important;overflow:visible!important}.c2p-root>*{pointer-events:auto}[role=button][aria-label^=Open\\ ]{color:var(--text-primary,#212529)!important}.c2p-root.c2p-dark{--c2p-bg:var(--bg-secondary,#1c1c1e);--c2p-fg:var(--text-primary,#f8f9fa);--c2p-sub:var(--text-secondary,#98989f);--c2p-bd:var(--border,#38383a);--c2p-hl:var(--primary,#4dabf7);--c2p-soft:var(--bg-tertiary,#2c2c2e)}.c2p-root *{box-sizing:border-box}.c2p-root{color:var(--c2p-fg);font:13px/1.5 -apple-system,Segoe UI,PingFang SC,Microsoft YaHei,sans-serif}.c2p-fab{z-index:2147482940;cursor:grab;border:.5px solid var(--c2p-bd);background:var(--c2p-bg);height:34px;color:var(--c2p-fg);cursor:pointer;opacity:.55;border-radius:17px;padding:0 13px;font-size:13px;transition:opacity .15s;position:fixed;bottom:66px;right:16px}.c2p-fab:hover{opacity:1}.c2p-drawer{z-index:2147482950;background:var(--c2p-bg);border:.5px solid var(--c2p-bd);opacity:0;visibility:hidden;border-radius:10px;flex-direction:column;min-width:280px;transition:opacity .16s;display:flex;position:fixed;overflow:hidden;box-shadow:0 10px 34px #00000042}.c2p-open .c2p-drawer{opacity:1;visibility:visible}.c2p-hd{cursor:move}.c2p-topbar{border-bottom:.5px solid var(--c2p-bd);color:var(--c2p-fg);cursor:pointer;-webkit-user-select:none;user-select:none;align-items:center;gap:6px;padding:7px 12px 6px;font-size:12px;display:flex!important}.c2p-topbar input{accent-color:var(--c2p-hl);flex:none;margin:0}.c2p-topbar b{font-weight:600}.c2p-grip{cursor:nwse-resize;z-index:4;width:16px;height:16px;position:absolute;bottom:0;right:0}.c2p-grip:after{content:\"\";border-right:2px solid var(--c2p-sub);border-bottom:2px solid var(--c2p-sub);opacity:.55;width:7px;height:7px;position:absolute;bottom:3px;right:3px}.c2p-resizing{-webkit-user-select:none;user-select:none;cursor:nwse-resize}.c2p-resizing .c2p-drawer{transition:none}.c2p-hd{border-bottom:.5px solid var(--c2p-bd);align-items:center;gap:6px;padding:12px 14px;display:flex}.c2p-title{flex:1;font-size:14px;font-weight:500}.c2p-hd button{border:.5px solid var(--c2p-bd);min-width:24px;height:24px;color:var(--c2p-sub);cursor:pointer;background:0 0;border-radius:6px;padding:0 8px;font-size:12px}.c2p-hd button:hover{color:var(--c2p-fg)}.c2p-tabs{box-sizing:border-box;border-bottom:.5px solid var(--c2p-bd);gap:0;padding:0 8px;overflow:hidden;grid-auto-columns:1fr!important;grid-auto-flow:column!important;align-self:stretch!important;width:100%!important;display:grid!important}.c2p-tabs button{white-space:nowrap;cursor:pointer;background:0 0;border:0;border-bottom:2px solid #0000;border-radius:0;min-width:0;height:34px;font-family:inherit;font-size:13px;position:relative;width:100%!important;color:var(--c2p-sub)!important;display:block!important}.c2p-tabs button.on{border-bottom-color:var(--c2p-hl);font-weight:500;color:var(--c2p-fg)!important}.c2p-body{overscroll-behavior:contain;flex:1;min-height:0;overflow:auto}.c2p-pane{padding:12px 14px 20px;display:none}.c2p-pane.on{display:block}.c2p-listpick{gap:6px;margin-bottom:10px;display:flex}.c2p-sel{border:.5px solid var(--c2p-bd);background:var(--c2p-bg);height:28px;color:var(--c2p-fg);border-radius:6px;flex:1;padding:0 6px;font-size:12px}.c2p-listpick button{border:.5px solid var(--c2p-bd);height:28px;color:var(--c2p-sub);cursor:pointer;background:0 0;border-radius:6px;padding:0 8px;font-size:12px}.c2p-listpick button:hover{color:var(--c2p-fg);border-color:var(--c2p-hl)}.c2p-items{flex-direction:column;gap:2px;display:flex}.c2p-item{cursor:pointer;border:.5px solid #0000;border-radius:7px;align-items:center;gap:8px;padding:7px 8px;display:flex}.c2p-item:hover{background:var(--c2p-soft)}.c2p-item.sel{background:var(--c2p-soft);border-color:var(--c2p-hl)}.c2p-item.dragging{opacity:.4}.c2p-item.drop-before{border-top-color:var(--c2p-hl)}.c2p-item.drop-after{border-bottom-color:var(--c2p-hl)}.c2p-item-drag{color:var(--c2p-sub);cursor:grab;-webkit-user-select:none;user-select:none;font-size:12px}.c2p-item-cb{cursor:pointer;width:13px;height:13px;accent-color:var(--c2p-hl);flex:none;margin:0}.c2p-item-main{flex:1;min-width:0}.c2p-item-title{white-space:nowrap;text-overflow:ellipsis;font-size:12.5px;overflow:hidden}.c2p-item-sub{color:var(--c2p-sub);white-space:nowrap;text-overflow:ellipsis;font-size:11px;overflow:hidden}.c2p-item-badge{color:var(--c2p-sub);white-space:nowrap;font-size:11px}.c2p-dot{vertical-align:middle;border-radius:50%;width:6px;height:6px;margin-right:5px;display:inline-block;position:relative;top:-1px}.c2p-dot-ok{background:#22c55e}.c2p-dot-bad{background:#ef4444}.c2p-dot-auth,.c2p-dot-unknown{background:#9ca3af}.c2p-item.is-bad .c2p-item-title{opacity:.55;text-decoration:line-through}.c2p-check-info{color:var(--c2p-sub);font-size:11px}.c2p-item-btn{width:20px;height:20px;color:var(--c2p-sub);cursor:pointer;background:0 0;border:0;border-radius:4px;flex:none;font-size:14px;line-height:1}.c2p-item-btn:hover{background:var(--c2p-soft);color:var(--c2p-fg)}.c2p-item-bm{border:.5px solid var(--c2p-bd);width:auto;height:20px;color:var(--c2p-sub);cursor:pointer;white-space:nowrap;background:0 0;border-radius:10px;flex:none;padding:0 7px;font-size:11px}.c2p-item-bm:hover{color:var(--c2p-fg);border-color:var(--c2p-hl)}.c2p-item-bm.on{color:var(--c2p-hl);border-color:var(--c2p-hl)}.c2p-item.bm-open{background:var(--c2p-soft)}.c2p-item-note{color:var(--c2p-sub);margin-left:5px;font-size:11px}.c2p-bms{border-left:2px solid var(--c2p-hl);background:var(--c2p-soft);border-radius:0 6px 6px 0;flex-direction:column;gap:1px;margin:-2px 0 4px 30px;padding:3px 6px;display:flex}.c2p-bms-row{cursor:pointer;border-radius:5px;align-items:center;gap:7px;padding:4px 5px;font-size:12px;display:flex}.c2p-bms-row:hover{background:var(--c2p-bg)}.c2p-bms-t{color:var(--c2p-hl);font-variant-numeric:tabular-nums;white-space:nowrap;font-size:11.5px}.c2p-bms-l{text-overflow:ellipsis;white-space:nowrap;flex:0 auto;max-width:100px;overflow:hidden}.c2p-bms-n{color:var(--c2p-sub);text-overflow:ellipsis;white-space:nowrap;flex:1;font-size:11px;overflow:hidden}.c2p-bms-x{width:18px;height:18px;color:var(--c2p-sub);cursor:pointer;background:0 0;border:0;flex:none;font-size:13px}.c2p-bms-x:hover{color:#d33}.c2p-only-bm-row{color:var(--c2p-sub);cursor:pointer;-webkit-user-select:none;user-select:none;align-items:center;gap:6px;padding:2px 4px 8px;font-size:11.5px;display:flex}.c2p-only-bm-row input{accent-color:var(--c2p-hl);width:12px;height:12px;margin:0}.c2p-ie{width:320px}.c2p-ie .c2p-bm-etime{flex:none;width:42px}.c2p-ie-alias{border:.5px solid var(--c2p-bd);background:var(--c2p-bg);min-width:0;height:24px;color:var(--c2p-fg);border-radius:5px;flex:1;padding:0 6px;font-size:12px}.c2p-ie-addr-row{align-items:center;gap:6px;margin:6px 0 4px;display:flex}.c2p-ie-lock{color:var(--c2p-sub);cursor:pointer;-webkit-user-select:none;user-select:none;align-items:center;gap:5px;font-size:11.5px;display:flex}.c2p-ie-lock input{accent-color:var(--c2p-hl);width:12px;height:12px;margin:0}.c2p-ie-addr{color:var(--c2p-sub);background:var(--c2p-soft)!important}.c2p-ie-addr-open{color:var(--c2p-fg);background:var(--c2p-bg)!important;border-color:var(--c2p-hl)!important}.c2p-ie-btnrow{justify-content:flex-end;gap:6px;margin-top:6px;display:flex}.c2p-empty{text-align:center;color:var(--c2p-sub);padding:24px 8px;font-size:12px;line-height:1.8}.c2p-empty b{color:var(--c2p-hl)}.c2p-bulk{border-top:.5px solid var(--c2p-bd);margin-top:14px;padding-top:12px}.c2p-bulk-row{align-items:center;gap:6px;margin-bottom:8px;display:flex}.c2p-bulk-row input{border:.5px solid var(--c2p-bd);background:var(--c2p-bg);min-width:0;height:26px;color:var(--c2p-fg);border-radius:6px;flex:1;padding:0 7px;font-size:12px}.c2p-bulk-row button{border:.5px solid var(--c2p-bd);height:26px;color:var(--c2p-sub);cursor:pointer;white-space:nowrap;background:0 0;border-radius:6px;padding:0 9px;font-size:12px}.c2p-bulk-row button:hover{color:var(--c2p-fg);border-color:var(--c2p-hl)}.c2p-hint{color:var(--c2p-sub);font-size:11px}.c2p-mk-group{margin-bottom:14px}.c2p-mk-file{border-bottom:.5px solid var(--c2p-bd);white-space:nowrap;text-overflow:ellipsis;margin-bottom:4px;padding-bottom:4px;font-size:12px;font-weight:500;overflow:hidden}.c2p-mk{cursor:pointer;border-radius:6px;align-items:center;gap:8px;padding:5px 6px;font-size:12px;display:flex}.c2p-mk:hover{background:var(--c2p-soft)}.c2p-mk-t{color:var(--c2p-hl);font-variant-numeric:tabular-nums;white-space:nowrap}.c2p-mk-l{text-overflow:ellipsis;white-space:nowrap;flex:none;max-width:88px;overflow:hidden}.c2p-mk-n{color:var(--c2p-sub);text-overflow:ellipsis;white-space:nowrap;flex:1;font-size:11px;overflow:hidden}.c2p-mk-x{width:18px;height:18px;color:var(--c2p-sub);cursor:pointer;background:0 0;border:0;font-size:13px}.c2p-field{margin-bottom:14px}.c2p-lbl{color:var(--c2p-sub);margin-bottom:4px;font-size:11px;display:block}.c2p-tip{color:var(--c2p-sub);opacity:.85;margin-top:5px;font-size:11px;line-height:1.5}.c2p-tpl{cursor:pointer;align-items:center;gap:6px;padding:5px 0;font-size:12px;display:flex}.c2p-cb{cursor:pointer;align-items:center;gap:6px;font-size:12px;display:flex}.c2p-dav-base{border:.5px solid var(--c2p-bd);background:var(--c2p-bg);width:100%;height:28px;color:var(--c2p-fg);border-radius:6px;padding:0 8px;font-family:ui-monospace,monospace;font-size:12px}.c2p-local-row{color:var(--c2p-sub);white-space:pre-wrap;font-family:ui-monospace,monospace;font-size:11px;line-height:1.7}.c2p-preview{color:var(--c2p-sub);word-break:break-all;background:var(--c2p-soft);border-radius:6px;min-height:30px;padding:8px;font-family:ui-monospace,monospace;font-size:11px;line-height:1.6}.c2p-check-result{margin-top:6px;font-size:11px}.c2p-check-result.ok{color:#1a9e57}.c2p-check-result.bad{color:#d33}.c2p-field button{border:.5px solid var(--c2p-bd);height:27px;color:var(--c2p-fg);cursor:pointer;background:0 0;border-radius:6px;margin-right:6px;padding:0 10px;font-size:12px}.c2p-field button:hover{border-color:var(--c2p-hl)}.c2p-import{border:.5px solid var(--c2p-bd);cursor:pointer;border-radius:6px;height:27px;padding:0 10px;font-size:12px;line-height:25px;display:inline-block}.c2p-ft{border-top:.5px solid var(--c2p-bd);color:var(--c2p-sub);align-items:center;gap:10px;padding:8px 14px;font-size:11px;display:flex}.c2p-status{text-overflow:ellipsis;white-space:nowrap;flex:1;min-width:0;overflow:hidden}.c2p-keys{opacity:.7;flex:none}.c2p-row{position:relative}.c2p-add{background:var(--c2p-hl,#0d6efd);color:#fff;cursor:pointer;opacity:0;z-index:5;border:0;border-radius:50%;justify-content:center;align-items:center;width:20px;height:20px;padding:0;font-size:14px;line-height:1;transition:opacity .12s;display:flex;top:50%;right:6px;transform:translateY(-50%);box-shadow:0 1px 4px #0000004d;position:absolute!important}.c2p-row:hover .c2p-add{opacity:1}.c2p-add:hover{background-image:linear-gradient(#ffffff26,#ffffff26);box-shadow:0 2px 8px #0006}.c2p-play{color:#fff;cursor:pointer;opacity:0;z-index:5;background:#10a34a;border:0;border-radius:50%;justify-content:center;align-items:center;width:20px;height:20px;padding:0;font-size:9px;line-height:1;transition:opacity .12s;display:flex;top:50%;right:56px;transform:translateY(-50%);box-shadow:0 1px 4px #0000004d;position:absolute!important}.c2p-row:hover .c2p-play{opacity:1}.c2p-play:hover{background-image:linear-gradient(#ffffff26,#ffffff26);box-shadow:0 2px 8px #0006}.c2p-play2{color:#fff;cursor:pointer;opacity:0;z-index:5;background:#2b7cf0;border:0;border-radius:50%;justify-content:center;align-items:center;width:20px;height:20px;padding:0;font-size:9px;line-height:1;transition:opacity .12s;display:flex;top:50%;right:32px;transform:translateY(-50%);box-shadow:0 1px 4px #0000004d;position:absolute!important}.c2p-row:hover .c2p-play2{opacity:1}.c2p-play2:hover{background-image:linear-gradient(#ffffff26,#ffffff26);box-shadow:0 2px 8px #0006}.c2p-bm-bar{z-index:2147482200;pointer-events:none;height:18px;display:none;position:fixed}.c2p-bm-head{pointer-events:none;background:#ffffffeb;border-radius:1px;width:2px;height:12px;margin-left:-1px;position:absolute;bottom:2px;box-shadow:0 0 3px #000000bf}.c2p-bm-mark{cursor:pointer;pointer-events:auto;background:#f5a623;border-radius:2px;width:5px;height:14px;margin-left:-2.5px;transition:transform .1s;position:absolute;bottom:1px;box-shadow:0 0 0 1px #0009,0 1px 3px #00000080}.c2p-bm-mark:hover{background:#ffc043;transform:scaleY(1.35)}.c2p-pbtn{z-index:2147482210;color:#fff;cursor:pointer;box-sizing:border-box;background:#121216b8;border:.5px solid #ffffff4d;border-radius:13px;height:26px;padding:0 11px;font-family:-apple-system,Segoe UI,PingFang SC,sans-serif;font-size:12px;line-height:24px;display:none;position:fixed}.c2p-pbtn:hover{background:#0a6cf5eb;border-color:#0a6cf5eb}.c2p-bm-quick{z-index:2147482215;color:#fff;cursor:pointer;white-space:nowrap;box-sizing:border-box;background:#121216db;border:.5px solid #ffffff5c;border-radius:11px;height:22px;padding:0 9px;font-family:-apple-system,Segoe UI,PingFang SC,sans-serif;font-size:12px;line-height:20px;display:none;position:fixed;transform:translate(-50%)}.c2p-bm-quick.on{display:inline-block}.c2p-bm-quick:hover{background:#0a6cf5f2;border-color:#0a6cf5f2}.c2p-bm-editor{z-index:2147482990;background:var(--c2p-bg);border:.5px solid var(--c2p-bd);width:288px;color:var(--c2p-fg);border-radius:8px;padding:8px;font:13px/1.4 -apple-system,Segoe UI,PingFang SC,sans-serif;position:fixed;box-shadow:0 6px 20px #0000002e}.c2p-bm-erow{align-items:center;gap:5px;margin-bottom:6px;display:flex}.c2p-bm-etime{color:var(--c2p-sub);font-variant-numeric:tabular-nums;font-size:11px}.c2p-bm-elabel{border:.5px solid var(--c2p-bd);background:var(--c2p-bg);min-width:0;height:24px;color:var(--c2p-fg);border-radius:5px;flex:1;padding:0 6px;font-size:12px}.c2p-bm-enote{border:.5px solid var(--c2p-bd);background:var(--c2p-bg);width:100%;height:24px;color:var(--c2p-fg);border-radius:5px;padding:0 6px;font-size:12px}.c2p-bm-ebtn{border:.5px solid var(--c2p-bd);height:24px;color:var(--c2p-fg);cursor:pointer;background:0 0;border-radius:5px;padding:0 8px;font-size:12px}.c2p-bm-save{color:var(--c2p-hl);border-color:var(--c2p-hl)}.c2p-bm-del{color:#d33}.c2p-obm-bar{z-index:2147482200;cursor:pointer;height:16px;display:none;position:fixed}.c2p-obm-track{width:100%;height:100%;position:relative}.c2p-obm-track:before{content:\"\";background:#ffffff4d;height:1px;position:absolute;bottom:2px;left:0;right:0}.c2p-obm-mark{pointer-events:auto;cursor:pointer;background:#3b82f6;border-radius:50%;width:9px;height:9px;margin-left:-4.5px;transition:transform .1s;position:absolute;bottom:0;box-shadow:0 0 0 1px #fff9,0 0 4px #00000080}.c2p-obm-mark:hover{transform:scale(1.5)}.c2p-obm-mark.c2p-obm-amber{background:#f59e0b}.c2p-obm-mark.c2p-obm-red{background:#ef4444}.c2p-obm-mark.c2p-obm-green{background:#22c55e}.c2p-obm-head{pointer-events:none;background:#ffffffa6;width:1px;height:16px;margin-left:-.5px;position:absolute;bottom:0}.c2p-opbtn{z-index:2147482210;color:#fff;cursor:pointer;background:#121216b8;border:.5px solid #ffffff4d;border-radius:11px;height:22px;padding:0 10px;font-family:-apple-system,Segoe UI,PingFang SC,sans-serif;font-size:12px;line-height:20px;display:none;position:fixed}.c2p-opbtn:hover{background:#0a6cf5eb;border-color:#0a6cf5eb}.c2p-obm-hot{z-index:2147482190;pointer-events:none;height:46px;display:none;position:fixed}.c2p-obm-quick{z-index:2147482215;color:#fff;cursor:pointer;white-space:nowrap;background:#121216db;border:.5px solid #ffffff5c;border-radius:11px;height:22px;padding:0 9px;font-family:-apple-system,Segoe UI,PingFang SC,sans-serif;font-size:12px;line-height:20px;display:none;position:fixed;transform:translate(-50%)}.c2p-obm-quick.on{display:inline-block}.c2p-obm-quick:hover{background:#0a6cf5f2;border-color:#0a6cf5f2}.c2p-token,.c2p-token-root{border:.5px solid var(--c2p-bd);background:var(--c2p-bg);width:100%;height:28px;color:var(--c2p-fg);border-radius:6px;padding:0 8px;font-family:ui-monospace,monospace;font-size:12px}.c2p-pv-opts{display:none}.c2p-pv-opts.on{display:block}.c2p-resume{z-index:2147482600;color:#fff;opacity:0;pointer-events:none;background:#18181ce6;border-radius:10px;align-items:center;gap:12px;padding:9px 14px;font-family:-apple-system,Segoe UI,PingFang SC,sans-serif;font-size:12.5px;transition:opacity .18s;display:flex;position:fixed;bottom:120px;left:50%;transform:translate(-50%)}.c2p-resume.on{opacity:1;pointer-events:auto}.c2p-resume button{color:#fff;cursor:pointer;background:0 0;border:.5px solid #ffffff52;border-radius:6px;height:24px;padding:0 10px;font-size:12px}.c2p-resume .c2p-resume-go{background:#0d6efd;border-color:#0d6efd}.c2p-pv{z-index:2147482900;background:#000;font-family:-apple-system,Segoe UI,PingFang SC,sans-serif;display:none;position:fixed;top:0;bottom:0;left:0;right:0}.c2p-pv.on{display:block}.c2p-pv.c2p-pv-small{border-radius:10px;overflow:hidden;box-shadow:0 18px 50px #0000008c}.c2p-pv.c2p-pv-small .c2p-pv-hd{cursor:move}.c2p-pv.c2p-pv-mini{height:44px!important}.c2p-pv.c2p-pv-mini .c2p-pv-v,.c2p-pv.c2p-pv-mini .c2p-pv-ft,.c2p-pv.c2p-pv-mini .c2p-pv-grip{display:none}.c2p-pv.c2p-pv-mini .c2p-pv-hd{cursor:default;background:#141416;height:44px;position:static;opacity:1!important;pointer-events:auto!important}.c2p-pv-grip{cursor:nwse-resize;z-index:5;width:16px;height:16px;display:none;position:absolute;bottom:0;right:0}.c2p-pv-small .c2p-pv-grip{display:block}.c2p-pv-grip:after{content:\"\";border-bottom:2px solid #ffffff80;border-right:2px solid #ffffff80;width:7px;height:7px;position:absolute;bottom:3px;right:3px}.c2p-pv-v{object-fit:contain;background:#000;width:100%;height:100%;display:block}.c2p-pv-hd{color:#fff;background:linear-gradient(#0009,#0000);align-items:center;gap:10px;height:54px;padding:0 18px;transition:opacity .2s;display:flex;position:absolute;top:0;left:0;right:0}.c2p-pv-tt{white-space:nowrap;text-overflow:ellipsis;flex:1;min-width:0;font-size:13px;overflow:hidden}.c2p-pv-op,.c2p-pv-min,.c2p-pv-win,.c2p-pv-x{color:#fff;cursor:pointer;background:#ffffff26;border:0;border-radius:50%;flex:none;justify-content:center;align-items:center;width:30px;height:30px;font-size:14px;line-height:1;display:flex}.c2p-pv-op:hover,.c2p-pv-min:hover,.c2p-pv-win:hover{background:#ffffff4d}.c2p-pv-x{font-size:18px}.c2p-pv-x:hover{background:#e5484de6}.c2p-pv-ft{color:#fff;background:linear-gradient(#0000,#000000b8);align-items:center;gap:12px;height:58px;padding:0 18px;transition:opacity .2s;display:flex;position:absolute;bottom:0;left:0;right:0}.c2p-pv-idle{cursor:none}.c2p-pv-idle .c2p-pv-hd,.c2p-pv-idle .c2p-pv-ft{opacity:0;pointer-events:none}.c2p-pv-play,.c2p-pv-fs{color:#fff;cursor:pointer;opacity:.9;background:0 0;border:0;border-radius:50%;flex:none;justify-content:center;align-items:center;width:34px;height:34px;font-size:16px;line-height:1;display:flex}.c2p-pv-play:hover,.c2p-pv-fs:hover{opacity:1;background:#ffffff24}.c2p-pv-play{background:#0a6cf5eb}.c2p-pv-play:hover{background:#0a6cf5}.c2p-pv-ico{fill:#fff;width:17px;height:17px;display:block}.c2p-pv-i-pause,.c2p-pv.playing .c2p-pv-i-play{display:none}.c2p-pv.playing .c2p-pv-i-pause{display:block}.c2p-pv-seek{color:#fff;cursor:pointer;opacity:.95;background:#ffffff1a;border:0;border-radius:50%;flex:none;justify-content:center;align-items:center;width:38px;height:38px;padding:0;display:flex;position:relative}.c2p-pv-seek:hover{opacity:1;background:#fff3}.c2p-pv-seek .c2p-pv-ico{width:16px;height:16px}.c2p-pv-seek[data-dir=\"-1\"] .c2p-pv-i-fast,.c2p-pv-seek[data-dir=\"1\"] .c2p-pv-i-skip{transform:scaleX(-1)}.c2p-pv-i-skip,.c2p-pv-seek.holding .c2p-pv-i-fast{display:none}.c2p-pv-seek.holding .c2p-pv-i-skip{display:block}.c2p-pv-ring{opacity:0;pointer-events:none;width:100%;height:100%;position:absolute;top:0;bottom:0;left:0;right:0;transform:rotate(-90deg)}.c2p-pv-ring circle{fill:none;stroke:#4dabf7;stroke-width:2px;stroke-dasharray:63;stroke-dashoffset:63px}.c2p-pv-seek.holding .c2p-pv-ring{opacity:1}.c2p-pv-seek.holding .c2p-pv-ring circle{stroke-dashoffset:0;transition:stroke-dashoffset 1s linear}.c2p-pv-seek.done{background:#4dabf78c}.c2p-pv-mark{cursor:pointer;background:#ffffffeb;border-radius:1px;width:2px;height:11px;transition:height .12s,background .12s;position:absolute;top:50%;transform:translate(-50%,-50%)}.c2p-pv-mark:after{content:\"\";position:absolute;top:-6px;bottom:-6px;left:-4px;right:-4px}.c2p-pv-mark:hover{background:#4dabf7;height:16px}.c2p-pv-addmark{color:#fff;cursor:pointer;background:#ffffff1a;border:.5px solid #ffffff57;border-radius:14px;flex:none;height:28px;padding:0 10px;font-family:inherit;font-size:12px;line-height:1}.c2p-pv-addmark:hover{background:#0a6cf5e6;border-color:#0a6cf5e6}.c2p-pv-volbox{flex:none;justify-content:center;align-items:center;width:22px;height:22px;display:flex;position:relative}.c2p-pv-volbtn{all:unset;cursor:pointer;border-radius:4px;justify-content:center;align-items:center;width:22px;height:22px;display:flex}.c2p-pv-volbtn:hover{background:#ffffff1f}.c2p-pv-volbtn svg{width:20px;height:20px;overflow:visible}.c2p-pv-volbtn .vv-body{fill:#ffffffd9}.c2p-pv-volbtn .vv-w1,.c2p-pv-volbtn .vv-w2,.c2p-pv-volbtn .vv-mute{fill:none;stroke:#ffffffd9;stroke-width:1.8px;stroke-linecap:round;opacity:0}.c2p-pv-volbox[data-v=\"0\"] .vv-mute,.c2p-pv-volbox[data-v=\"1\"] .vv-w1,.c2p-pv-volbox[data-v=\"2\"] .vv-w1{opacity:1}.c2p-pv-volbox[data-v=\"2\"] .vv-w2{opacity:.5}.c2p-pv-volbox[data-v=\"3\"] .vv-w1,.c2p-pv-volbox[data-v=\"3\"] .vv-w2{opacity:1}.c2p-pv-volbar{z-index:6;background:#121216eb;border-radius:7px;justify-content:center;align-items:center;width:38px;height:116px;padding:10px 0;display:none;position:absolute;bottom:26px;left:-8px;box-shadow:0 4px 14px #00000059}.c2p-pv-volbox:hover .c2p-pv-volbar,.c2p-pv-volbox.flash .c2p-pv-volbar{display:flex}.c2p-pv-vol{writing-mode:vertical-lr;accent-color:#3b82f6;cursor:pointer;direction:rtl;background:0 0;border:0;width:16px;height:88px;margin:0}.c2p-pv-vol::-webkit-slider-runnable-track{background:#ffffff40;border-radius:3px;width:5px}.c2p-pv-vol::-webkit-slider-thumb{-webkit-appearance:none;background:#3b82f6;border-radius:50%;width:12px;height:12px;margin-left:-3.5px}body:has(.mc-player.c2p-win){overflow:auto!important}body:has(.mc-player.c2p-win) .c2p-bm-bar{z-index:2147483012!important}body:has(.mc-player.c2p-win) .c2p-bm-quick{z-index:2147483012!important}body:has(.mc-player.c2p-win) .c2p-pbtn{z-index:2147483012!important}.mc-player.c2p-win{left:var(--c2p-win-x,auto);top:var(--c2p-win-y,auto);width:var(--c2p-win-w,560px)!important;height:var(--c2p-win-h,316px)!important;border:.5px solid var(--c2p-bd,#38383a)!important;border-radius:10px!important;position:fixed!important;bottom:auto!important;right:auto!important;overflow:hidden!important;box-shadow:0 10px 34px #00000073!important}.mc-player.c2p-win video,.mc-player.c2p-win canvas{object-fit:contain!important}.mc-player.c2p-win-drag{cursor:grabbing!important}.mc-player.c2p-win:not(.c2p-win-drag){cursor:default}.c2p-win-tg{z-index:2147483010;color:#fff;cursor:pointer;-webkit-user-select:none;user-select:none;background:#ffffff1a;border:.666667px solid #ffffff1f;border-radius:50%;justify-content:center;align-items:center;width:40px;height:40px;padding:0;font-family:-apple-system,Segoe UI,PingFang SC,sans-serif;font-size:15px;transition:opacity .25s,background .15s;display:flex;position:absolute;top:60px;left:22px}.c2p-win-tg:hover{background:#fff3}.mc-player:has(.pl-root.pl-hidden) .c2p-win-tg{opacity:0}.mc-player:has(.pl-root.pl-hidden) .c2p-win-tg:hover{opacity:1;background:#fff3}.c2p-win-rz{z-index:2147483010;cursor:nwse-resize;opacity:.5;width:18px;height:18px;transition:opacity .15s;position:absolute;bottom:0;right:0}.c2p-win-rz:hover{opacity:1}.mc-player:has(.pl-root.pl-hidden) .c2p-win-rz{opacity:0}.mc-player:has(.pl-root.pl-hidden) .c2p-win-rz:hover{opacity:1}.c2p-win-rz:after{content:\"\";filter:drop-shadow(0 1px 2px #0009);border-bottom:2px solid #fff;border-right:2px solid #fff;border-radius:1px;width:9px;height:9px;position:absolute;bottom:3px;right:3px}.c2p-pv-rate,.c2p-pv-loop,.c2p-pv-pip{color:#fff;cursor:pointer;background:#ffffff1a;border:0;border-radius:13px;flex:none;min-width:32px;height:26px;padding:0 7px;font-family:inherit;font-size:11.5px;line-height:1}.c2p-pv-rate:hover,.c2p-pv-loop:hover,.c2p-pv-pip:hover{background:#ffffff38}.c2p-pv-loop.on{background:#0a6cf5d9}.c2p-pv-sub{color:#fff;cursor:pointer;background:#ffffff1a;border:0;border-radius:13px;flex:none;min-width:32px;height:26px;padding:0 7px;font-family:inherit;font-size:12px;line-height:1}.c2p-pv-sub:hover{background:#ffffff38}.c2p-pv-sub.on{background:#0a6cf5d9}.c2p-pv-v::cue{color:#fff;text-shadow:0 1px 3px #000000e6;background:#0000009e;font-size:20px;line-height:1.35}.c2p-sub-menu{z-index:2147482995;color:#fff;background:#1c1c1e;border:.5px solid #ffffff2e;border-radius:10px;flex-direction:column;width:260px;max-height:340px;padding:6px;font-family:-apple-system,Segoe UI,PingFang SC,sans-serif;font-size:12.5px;display:flex;position:fixed;box-shadow:0 12px 32px #0000008c}.c2p-sub-hd{color:#ffffff80;padding:6px 8px;font-size:11.5px}.c2p-sub-list{flex-direction:column;min-height:0;max-height:250px;display:flex;overflow:auto}.c2p-sub-item{text-align:left;color:#fff;cursor:pointer;white-space:nowrap;text-overflow:ellipsis;background:0 0;border:0;border-radius:6px;flex:none;padding:7px 9px;font-family:inherit;font-size:12.5px;overflow:hidden}.c2p-sub-item:hover{background:#ffffff1f}.c2p-sub-tip{color:#ffffff6b;padding:8px 9px}.c2p-sub-local{color:#4dabf7;cursor:pointer;text-align:left;background:0 0;border:0;border-top:.5px solid #ffffff24;margin-top:4px;padding:8px 9px;font-family:inherit;font-size:12.5px}.c2p-sub-local:hover{background:#4dabf724}.c2p-pv.c2p-pv-small .c2p-pv-v{cursor:grab}.c2p-pv-time{font-variant-numeric:tabular-nums;color:#ffffffd9;min-width:92px;font-size:12px}.c2p-pv-time.scrubbing{color:#fbbf24;font-weight:500}.c2p-pv-track{cursor:pointer;touch-action:none;flex:1;height:18px;position:relative}.c2p-pv-track:before{content:\"\";background:#ffffff38;border-radius:2px;height:3px;position:absolute;top:8px;left:0;right:0}.c2p-pv-buf{background:#fff6;border-radius:2px;width:0;height:3px;position:absolute;top:8px;left:0}.c2p-pv-prog{background:#3b82f6;border-radius:2px;width:0;height:3px;position:absolute;top:8px;left:0}.c2p-pv-track:after{content:\"\";top:5px;left:var(--c2p-scrub-x,0%);opacity:0;pointer-events:none;background:#3b82f6;border-radius:50%;width:9px;height:9px;margin-left:-4.5px;transition:opacity .15s,width .1s,height .1s;position:absolute;box-shadow:0 1px 4px #00000080}.c2p-pv-track:hover:after,.c2p-pv-track.scrub:after{opacity:1;width:11px;height:11px;margin-left:-5.5px;top:4px}.c2p-pv-track:hover .c2p-pv-prog,.c2p-pv-track.scrub .c2p-pv-prog{height:5px;top:7px}.c2p-pv-marks{height:18px;position:absolute;top:0;left:0;right:0}.c2p-pv-mark{cursor:pointer;background:#f59e0b;border-radius:50%;width:9px;height:9px;margin-left:-4.5px;position:absolute;top:2px;box-shadow:0 0 0 1px #0000008c}.c2p-pv-mark:hover{transform:scale(1.45)}.c2p-pv-tip{color:#fff;text-align:center;background:#0000009e;border-radius:8px;max-width:70%;padding:8px 14px;font-size:13px;display:none;position:absolute;top:50%;left:50%;transform:translate(-50%,-50%)}.c2p-pv-tip:not(:empty){display:block}.c2p-toast{z-index:2147483000;color:#fff;opacity:0;pointer-events:none;background:#1e1e22eb;border-radius:18px;padding:8px 16px;font-family:-apple-system,Segoe UI,PingFang SC,sans-serif;font-size:12.5px;transition:opacity .18s,transform .18s;position:fixed;bottom:80px;left:50%;transform:translate(-50%,10px)}.c2p-toast.on{opacity:1;transform:translate(-50%)}.c2p-mp-cfgpanel{border-bottom:.5px solid var(--c2p-bd);background:var(--c2p-soft);padding:8px 12px;font-size:12px;display:none}.c2p-mp-cfgpanel.on{display:block}.c2p-mp-cfgrow{color:var(--c2p-fg);align-items:center;gap:6px;margin:4px 0;display:flex}.c2p-mp-cfgk{width:64px;color:var(--c2p-sub);flex:none}.c2p-mp-cfgrow input[type=number]{border:.5px solid var(--c2p-bd);background:var(--c2p-bg);width:64px;height:22px;color:var(--c2p-fg);font:inherit;border-radius:4px;padding:0 4px}.c2p-mp-cfgu{color:var(--c2p-sub)}.c2p-mp-cfgstat{justify-content:space-between}.c2p-mp-stats{color:var(--c2p-sub);font-size:11px}.c2p-mp-clear{border:.5px solid var(--c2p-bd);height:22px;color:var(--c2p-fg);cursor:pointer;background:0 0;border-radius:4px;padding:0 8px;font-family:inherit;font-size:11px}.c2p-mp-clear:hover{border-color:var(--c2p-hl);color:var(--c2p-hl)}.c2p-mp-cfg.on{color:var(--c2p-hl);border-color:var(--c2p-hl)}.c2p-mp-cfgrow-on{border-bottom:.5px dashed var(--c2p-bd);padding-bottom:5px}.c2p-mp-cfgon{cursor:pointer;-webkit-user-select:none;user-select:none;color:var(--c2p-fg);align-items:center;gap:6px;font-weight:600;display:flex}.c2p-mp-cfgon input{accent-color:var(--c2p-hl);flex:none;margin:0}.c2p-mip{z-index:2147482960;background:var(--c2p-bg);width:340px;max-width:calc(100vw - 16px);max-height:min(70vh,560px);color:var(--c2p-fg);border:.5px solid var(--c2p-bd);cursor:default;-webkit-user-select:text;user-select:text;border-radius:10px;flex-direction:column;font:13px/1.5 -apple-system,Segoe UI,PingFang SC,Microsoft YaHei,sans-serif;display:none;position:fixed;overflow:hidden;box-shadow:0 12px 36px #0000004d}.c2p-mip.on{display:flex}.c2p-mip-body{overscroll-behavior:contain;flex:1;min-height:0;padding:10px 12px;overflow:auto}.c2p-mip-foot{border-top:.5px solid var(--c2p-bd);background:var(--c2p-soft);color:var(--c2p-sub);justify-content:space-between;align-items:center;gap:8px;padding:6px 10px;font-size:11px;display:flex}.c2p-mip-src{text-overflow:ellipsis;white-space:nowrap;min-width:0;overflow:hidden}.c2p-mip-act{flex:none;align-items:center;gap:6px;display:flex}.c2p-mip-play{border:.5px solid var(--c2p-hl);background:var(--c2p-hl);color:#fff;cursor:pointer;border-radius:5px;flex:none;height:22px;padding:0 9px;font-family:inherit;font-size:11px;font-weight:600}.c2p-mip-play:hover{background-image:linear-gradient(#ffffff26,#ffffff26)}.c2p-mip-fileplay{width:100%;color:var(--c2p-hl);font:inherit;text-align:left;cursor:pointer;white-space:nowrap;text-overflow:ellipsis;background:0 0;border:0;padding:0;font-family:inherit;font-size:12px;display:block;overflow:hidden}.c2p-mip-fileplay:hover{text-decoration:underline}.c2p-mip-refresh{border:.5px solid var(--c2p-bd);background:var(--c2p-bg);height:22px;color:var(--c2p-fg);cursor:pointer;border-radius:5px;flex:none;padding:0 8px;font-family:inherit;font-size:11px}.c2p-mip-refresh:hover{color:var(--c2p-hl);border-color:var(--c2p-hl)}.c2p-mip-main{gap:10px;display:flex}.c2p-mip-poster{object-fit:cover;background:var(--c2p-soft);border:.5px solid var(--c2p-bd);border-radius:6px;flex:none;width:92px;height:130px}.c2p-mip-info{flex:1;min-width:0}.c2p-mip-title{word-break:break-word;-webkit-line-clamp:4;-webkit-box-orient:vertical;font-size:14px;font-weight:600;line-height:1.35;display:-webkit-box;overflow:hidden}.c2p-mip-meta{color:var(--c2p-sub);flex-wrap:wrap;gap:2px 8px;margin-top:4px;font-size:12px;display:flex}.c2p-mip-rating{color:#f5a623}.c2p-mip-mpaa{border:.5px solid var(--c2p-bd);color:var(--c2p-fg);border-radius:3px;padding:0 5px;font-size:11px}.c2p-mip-tagline{color:var(--c2p-sub);margin:4px 0 0;font-size:12px}.c2p-mip-sec{margin-top:8px}.c2p-mip-chips{flex-wrap:wrap;align-items:center;gap:4px;display:flex}.c2p-mip-chip{background:var(--c2p-soft);border:.5px solid var(--c2p-bd);color:var(--c2p-fg);border-radius:3px;padding:1px 6px;font-size:11px}.c2p-mip-inline{color:var(--c2p-sub);flex-wrap:wrap;gap:2px 10px;margin-top:4px;font-size:12px;display:flex}.c2p-mip-row{gap:6px;margin-top:6px;font-size:12px;line-height:1.45;display:flex}.c2p-mip-k{color:var(--c2p-sub);flex:none}.c2p-mip-v{word-break:break-word;min-width:0}.c2p-mip-plot{white-space:pre-wrap;word-break:break-word;max-height:96px;margin-top:8px;font-size:12px;line-height:1.5;overflow:auto}.c2p-mip-files{margin:8px 0 0;padding:0;list-style:none}.c2p-mip-files li{border-bottom:.5px dashed var(--c2p-bd);text-overflow:ellipsis;white-space:nowrap;padding:2px 0;font-size:12px;overflow:hidden}.c2p-mip-files li:last-child{border-bottom:0}.c2p-mip-more{color:var(--c2p-sub);font-style:italic}.c2p-mip-loading,.c2p-mip-err{color:var(--c2p-sub);padding:6px 2px;font-size:12px}.c2p-mip-err{color:var(--c2p-fg)}.c2p-sub-online{color:#4dabf7;cursor:pointer;text-align:left;background:0 0;border:0;border-top:.5px solid #ffffff24;margin-top:4px;padding:8px 9px;font-family:inherit;font-size:12.5px}.c2p-sub-online:hover{background:#4dabf724}.c2p-sub-online+.c2p-sub-local{border-top:0;margin-top:0}.c2p-os-panel{z-index:8;box-sizing:border-box;color:#f2f4f8;text-align:left;background:#171b22;border:.5px solid #ffffff38;border-radius:10px;width:min(360px,100% - 28px);max-height:calc(100% - 132px);font:12px/1.5 -apple-system,Segoe UI,PingFang SC,Microsoft YaHei,sans-serif;position:absolute;top:62px;right:14px;overflow:hidden auto;box-shadow:0 12px 40px #000000a8}.c2p-os-panel[hidden]{display:none!important}.c2p-os-panel *{box-sizing:border-box}.c2p-os-hd{z-index:2;-webkit-user-select:none;user-select:none;background:#252a34;border-radius:10px 10px 0 0;justify-content:space-between;align-items:center;padding:8px 12px;display:flex;position:sticky;top:0}.c2p-os-hd strong{font-size:12.5px;font-weight:600}.c2p-os-panel button{color:#fff;cursor:pointer;background:#365fac;border:0;border-radius:6px;padding:6px 9px;font-family:inherit;font-size:12px}.c2p-os-panel button:hover{filter:brightness(1.12)}.c2p-os-panel button:disabled{opacity:.4;cursor:default}.c2p-os-close{min-width:24px;background:#3a4150!important;padding:2px 7px!important}.c2p-os-body{padding:12px}.c2p-os-panel input:not([type=checkbox]):not([type=range]){color:#fff;background:#101419;border:.5px solid #ffffff47;border-radius:6px;min-width:0;padding:6px;font-family:inherit;font-size:12px}.c2p-os-panel input[type=range]{accent-color:#619dff;width:100%;margin:0}.c2p-os-panel input[type=checkbox]{accent-color:#619dff;vertical-align:middle;margin:0 4px 0 0}.c2p-os-row{flex-wrap:wrap;align-items:center;gap:7px;display:flex}.c2p-os-between{justify-content:space-between}.c2p-os-searchrow{flex-wrap:nowrap}.c2p-os-keyword{flex:1}.c2p-os-lbl{color:#c8d1de;margin:7px 0 3px;font-size:11.5px;display:block}.c2p-os-lbl output{float:right}.c2p-os-status{color:#abc0df;word-break:break-word;min-height:18px;margin:8px 0}.c2p-os-status.err{color:#ff9898}.c2p-os-results:empty{display:none}.c2p-os-results{color:#9cacbf;border-top:.5px solid #ffffff21;border-bottom:.5px solid #ffffff21;max-height:180px;padding:2px 0;overflow:auto}.c2p-os-result{border-bottom:.5px solid #ffffff17;align-items:center;gap:6px;padding:7px 0;display:flex}.c2p-os-result:last-child{border-bottom:0}.c2p-os-result-text{color:#fff;flex:1;min-width:0}.c2p-os-result-text>div{white-space:nowrap;text-overflow:ellipsis;overflow:hidden}.c2p-os-result-text small{color:#9cacbf;font-size:11px}.c2p-os-try{flex:none;padding:4px 9px!important}.c2p-os-ctrl{padding-top:6px}.c2p-os-ctrl .c2p-os-row{margin:8px 0}.c2p-os-ctrl .c2p-os-row button{flex:1}.c2p-os-offset{width:76px}.c2p-os-dl{width:100%;margin-top:6px;background:#267451!important}.c2p-os-disc{color:#9aa7b8;margin-top:10px;font-size:11px;line-height:1.5;display:block}.c2p-os-ov{z-index:4;pointer-events:none;box-sizing:border-box;text-align:center;color:#fff;text-shadow:var(--c2p-os-shadow,0 2px 4px #000,0 0 8px #000);white-space:pre-line;flex-direction:column;justify-content:flex-end;align-items:center;padding-left:3%;padding-right:3%;font-family:Arial,Microsoft YaHei,sans-serif;display:none;position:absolute;overflow:hidden}.c2p-os-ov.on{display:flex}.c2p-os-zh,.c2p-os-en{overflow-wrap:anywhere;background:rgba(0,0,0,var(--c2p-os-bg,0));border-radius:4px;max-width:95%;padding:0 4px;line-height:1.36}.c2p-os-zh{font-size:var(--c2p-os-zh,30px)}.c2p-os-en{font-size:var(--c2p-os-en,23px)}.c2p-os-drag{text-shadow:none;background:#365facb8;border-radius:5px;padding:3px 7px;font-size:12px;display:none}.c2p-os-ov.editing{pointer-events:auto;cursor:grab;touch-action:none;outline:2px dashed #62aaffa8}.c2p-os-ov.editing .c2p-os-drag{display:block}.c2p-os-ov.editing:active{cursor:grabbing}";
	function start() {
		(function() {
			"use strict";
			if (pageWin().__CD2PL_M__) return;
			pageWin().__CD2PL_M__ = true;
			const Store = createStore(createDefaultSettings(location.protocol + "//anonymous:@" + location.host));
			const GRPC = createGrpcClient({ store: Store });
			const TEMPLATE = DRAWER_TEMPLATE;
			const CD2 = createCd2Page({
				store: Store,
				grpc: GRPC,
				getUi: () => UI
			});
			const LegacyViewer = createLegacyViewer({ isNewUi: () => mode.newUi });
			const NP = createNewPlayerFacade({
				grpc: GRPC,
				onSwap: () => {
					Player.resumed = false;
				}
			});
			const Toast = createToast();
			const ResumeTip = createResumeTip({ fmtTime });
			const BmEditor = createBookmarkEditor({
				Store,
				fmtTime,
				parseTime,
				esc,
				clamp
			});
			const ItemEditor = createItemEditor({
				Store,
				esc,
				clamp
			});
			const uiRef = {
				renderMarks: (...a) => UI.renderMarks(...a),
				renderLists: (...a) => UI.renderLists(...a)
			};
			const playerViewRef = {
				get isOpen() {
					return PlayerView.isOpen;
				},
				get item() {
					return PlayerView.item;
				},
				get list() {
					return PlayerView.list;
				},
				set list(v) {
					PlayerView.list = v;
				},
				open: (...a) => PlayerView.open(...a),
				load: (...a) => PlayerView.load(...a),
				paintMarks: (...a) => PlayerView.paintMarks(...a)
			};
			const Player = createNewUiBookmarkBand({
				np: NP,
				store: Store,
				cd2: CD2,
				toast: Toast,
				ui: uiRef,
				bmEditor: BmEditor,
				resumeTip: ResumeTip,
				playerView: playerViewRef
			});
			const Cd2Win = createCd2WindowMode({
				store: Store,
				toast: Toast
			});
			const PlayerOld = createLegacyBookmarkBand({
				store: Store,
				cd2: CD2,
				toast: Toast,
				ui: uiRef,
				bmEditor: BmEditor,
				resumeTip: ResumeTip,
				playerView: playerViewRef
			});
			const Exporter = createExporter({
				store: Store,
				app: APP,
				version: VERSION
			});
			const uiCtx = {
				Store,
				CD2,
				Toast,
				NP,
				Player,
				PlayerOld,
				Exporter,
				GRPC,
				BmEditor,
				ItemEditor,
				TEMPLATE,
				MoviePreview: null,
				PlayerView: playerViewRef,
				getNewUi: () => mode.newUi
			};
			const UI = Object.assign({
				root: null,
				drawer: null,
				open: false,
				tab: "lists",
				lastCheck: null
			}, createDrawerShell(uiCtx), createPlaybackPanel(uiCtx), createPlaylistPanel(uiCtx), createExportPanel(uiCtx), createInspectPanel(uiCtx));
			const Sub = createSubtitles({ GRPC });
			const OnlineSub = createOnlineSubtitles({
				Store,
				Toast,
				Sub,
				getVideo: () => PlayerView.video,
				getHost: () => PlayerView.el
			});
			const pvCtx = {
				Store,
				Toast,
				UI,
				CD2,
				GRPC,
				BmEditor,
				Sub,
				ResumeTip,
				joinMount,
				OnlineSub
			};
			const PlayerView = Object.assign({
				el: null,
				video: null,
				list: null,
				item: null,
				index: 0,
				urlCache: {},
				hideTimer: null,
				onKey: null,
				isOpen: false,
				saveTick: 0
			}, createBuiltinPlayer(pvCtx), createBuiltinControls(pvCtx));
			const MoviePreview = createMoviePreview({
				Store,
				GRPC,
				CD2,
				Toast,
				PlayerView,
				isNewUi: () => mode.newUi
			});
			uiCtx.MoviePreview = MoviePreview;
			const boot = createBoot({
				Store,
				CD2,
				UI,
				Player,
				PlayerOld,
				Cd2Win,
				LegacyViewer,
				PlayerView,
				Exporter,
				BmEditor,
				ItemEditor,
				Toast,
				MoviePreview,
				OnlineSub,
				STYLE: styles_default,
				hookPlayerScript,
				debounce
			});
			if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot, { once: true });
			else boot();
		})();
	}
	start();
})();
