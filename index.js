(() => {
    const storage = vendetta.plugin.storage;
    if (storage.patch === undefined) storage.patch = true;
    if (storage.spoof === undefined) storage.spoof = true;
    if (storage.guild === undefined) storage.guild = true;

    const unpatchs = { patch: null, spoof: null, guild: null };
    const diag = { patch: 0, guild: 0, spoof: 0, plat: 0, hdr: 0, names: [] };
    const originals = new Map();
    const copies = new Map();
    const readyCopies = new WeakMap();
    const log = (...a) => vendetta.logger.log("[AgeBypass]", ...a);
    const all = (prop) => { try { return (vendetta.metro.findByPropsAll(prop) || []).filter(Boolean); } catch { return []; } };

    const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    function utf8Bytes(s) {
        const o = [];
        for (let i = 0; i < s.length; i++) {
            let c = s.charCodeAt(i);
            if (c < 0x80) o.push(c);
            else if (c < 0x800) o.push(0xc0 | (c >> 6), 0x80 | (c & 63));
            else if (c < 0xd800 || c >= 0xe000) o.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
            else { i++; c = 0x10000 + (((c & 0x3ff) << 10) | (s.charCodeAt(i) & 0x3ff)); o.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63)); }
        }
        return o;
    }
    function b64enc(s) {
        const b = utf8Bytes(s);
        let out = "";
        for (let i = 0; i < b.length; i += 3) {
            const n = (b[i] << 16) | ((b[i + 1] || 0) << 8) | (b[i + 2] || 0);
            out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (i + 1 < b.length ? B64[(n >> 6) & 63] : "=") + (i + 2 < b.length ? B64[n & 63] : "=");
        }
        return out;
    }
    function b64dec(s) {
        const clean = s.replace(/[^A-Za-z0-9+/]/g, "");
        const bytes = [];
        for (let i = 0; i < clean.length; i += 4) {
            const n = (B64.indexOf(clean[i]) << 18) | (B64.indexOf(clean[i + 1]) << 12) | ((B64.indexOf(clean[i + 2]) & 63) << 6) | (B64.indexOf(clean[i + 3]) & 63);
            bytes.push((n >> 16) & 255);
            if (clean[i + 2] !== undefined) bytes.push((n >> 8) & 255);
            if (clean[i + 3] !== undefined) bytes.push(n & 255);
        }
        let out = "", i = 0;
        while (i < bytes.length) {
            const c = bytes[i++];
            if (c < 0x80) out += String.fromCharCode(c);
            else if (c < 0xe0) out += String.fromCharCode(((c & 31) << 6) | (bytes[i++] & 63));
            else if (c < 0xf0) out += String.fromCharCode(((c & 15) << 12) | ((bytes[i++] & 63) << 6) | (bytes[i++] & 63));
            else { const cp = ((c & 7) << 18) | ((bytes[i++] & 63) << 12) | ((bytes[i++] & 63) << 6) | (bytes[i++] & 63); out += String.fromCodePoint(cp); }
        }
        return out;
    }

    function diagLine() {
        return "patch " + diag.patch + " · objets " + diag.guild + " · spoof " + diag.spoof + " · plat " + diag.plat + " · hdr " + diag.hdr;
    }

    function setProp(o, k, v) {
        try { o[k] = v; } catch {}
        if (o[k] !== v) {
            try { Object.defineProperty(o, k, { value: v, writable: true, configurable: true, enumerable: true }); } catch {}
        }
    }

    function relax(o) {
        if (!o || typeof o !== "object" || !o.id) return o;
        const hasN = "nsfw" in o;
        const hasL = "nsfwLevel" in o;
        if (!hasN && !hasL) return o;
        if (o.nsfw === false && (!hasL || o.nsfwLevel === 0)) return o;
        if (!originals.has(o)) originals.set(o, { nsfw: o.nsfw, nsfwLevel: o.nsfwLevel, hasN: hasN, hasL: hasL });
        if (hasN) setProp(o, "nsfw", false);
        if (hasL) setProp(o, "nsfwLevel", 0);
        if (o.nsfw === false || !hasN) return o;

        let c = copies.get(o.id);
        if (!c) {
            try { c = Object.create(Object.getPrototypeOf(o) || Object.prototype); } catch { c = {}; }
            copies.set(o.id, c);
        }
        try { Object.assign(c, o); } catch {}
        if (hasN) c.nsfw = false;
        if (hasL) c.nsfwLevel = 0;
        return c;
    }

    function relaxAll(map) {
        if (!map) return map;
        for (const k in map) relax(map[k]);
        return map;
    }

    function forceReady(res) {
        if (!res || typeof res !== "object") return res;
        try { res.ready = true; res.loading = false; } catch {}
        if (res.ready === true) return res;
        let c = readyCopies.get(res);
        if (!c) {
            try { c = Object.assign({}, res, { ready: true, loading: false }); } catch { c = res; }
            readyCopies.set(res, c);
        }
        return c;
    }

    function spoofProps(props) {
        if (!props || typeof props !== "object") return props;
        try { props.os = "Android"; props.os_version = "34"; props.browser = "Discord Android"; } catch {}
        return props;
    }

    function patchB64(b64) {
        try { return b64enc(JSON.stringify(spoofProps(JSON.parse(b64dec(b64))))); } catch { return b64; }
    }

    function fixUa(ua) {
        return typeof ua === "string" ? ua.replace(/iOS/g, "Android").replace(/iPhone|iPad/g, "Pixel") : ua;
    }

    function apiBase() {
        try { const m = vendetta.metro.findByProps("getAPIBaseURL"); return m && m.getAPIBaseURL ? m.getAPIBaseURL() : null; } catch { return null; }
    }
    function getToken() {
        try { const m = vendetta.metro.findByProps("getToken"); return m && m.getToken ? m.getToken() : null; } catch { return null; }
    }
    function spHeader() {
        try {
            const m = vendetta.metro.findByProps("getSuperPropertiesBase64");
            const b = m && m.getSuperPropertiesBase64 ? m.getSuperPropertiesBase64() : null;
            return b ? patchB64(b) : null;
        } catch { return null; }
    }

    function cmpId(a, b) {
        const x = String(a.id), y = String(b.id);
        return x.length - y.length || (x < y ? -1 : x > y ? 1 : 0);
    }

    function oldestId(MS2, cid) {
        try {
            const rec = MS2 && MS2.getMessages(cid);
            const arr = rec && rec.messages;
            const list = arr && (typeof arr.toArray === "function" ? arr.toArray() : (Array.isArray(arr) ? arr : []));
            if (list && list.length) return list[0].id;
        } catch {}
        return null;
    }

    async function loadHistory(cid, rounds) {
        const MS2 = vendetta.metro.findByStoreName("MessageStore");
        const fd = vendetta.metro.common.FluxDispatcher;
        for (let n = 0; n < rounds; n++) {
            await new Promise((r) => setTimeout(r, n === 0 ? 900 : 1100));
            const before = oldestId(MS2, cid);
            let got = 0;
            let why = "";
            try {
                const base = apiBase();
                const token = getToken();
                if (!base) throw new Error("no-base");
                if (!token) throw new Error("no-token");
                const url = base + "/channels/" + cid + "/messages?limit=50" + (before ? "&before=" + before : "");
                const res = await fetch(url, {
                    headers: {
                        Authorization: token,
                        "X-Super-Properties": spHeader() || "",
                        "User-Agent": "Discord-Android/300000 (Pixel 8; Android 14)",
                        Accept: "*/*"
                    }
                });
                if (!res.ok) throw new Error("http" + res.status);
                const data = await res.json();
                if (Array.isArray(data)) {
                    got = data.length;
                    if (got && fd) {
                        data.sort(cmpId);
                        fd.dispatch({
                            type: "LOAD_MESSAGES_SUCCESS",
                            channelId: cid,
                            messages: data,
                            isBefore: true,
                            isAfter: false,
                            hasMoreBefore: got >= 50,
                            hasMoreAfter: false,
                            limit: 50,
                            jump: null
                        });
                    }
                } else why = "notarray";
            } catch (e) {
                why = String((e && e.message) || e);
                log("raw: " + why);
                const MA = vendetta.metro.findByProps("fetchMessages");
                try { if (MA && MA.fetchMessages) MA.fetchMessages({ channelId: cid, ...(before ? { before: before } : {}) }); } catch {}
            }
            try { vendetta.ui.toasts.showToast("hist " + n + " " + got + " " + why); } catch {}
            if (got > 0 && got < 50) break;
        }
    }
                    });
                    if (!res.ok) throw new Error("http " + res.status);
                    const data = await res.json();
                    if (Array.isArray(data)) {
                        got = data.length;
                        if (got && fd) {
                            data.sort(cmpId);
                            fd.dispatch({
                                type: "LOAD_MESSAGES_SUCCESS",
                                channelId: cid,
                                messages: data,
                                isBefore: true,
                                isAfter: false,
                                hasMoreBefore: got >= 50,
                                hasMoreAfter: false,
                                limit: 50,
                                jump: null
                            });
                        }
                    }
                } else throw new Error("api/token manquant");
            } catch (e) {
                log("raw: " + e);
                const MA = vendetta.metro.findByProps("fetchMessages");
                try { if (MA && MA.fetchMessages) MA.fetchMessages({ channelId: cid, ...(before ? { before: before } : {}) }); } catch {}
            }
            try { vendetta.ui.toasts.showToast("hist " + n + " → " + got); } catch {}
            if (got > 0 && got < 50) break;
        }
    }

    function forceFlag(args, user) {
        if (!user) return user;
        try { user.nsfwAllowed = true; } catch {}
        if (user.nsfwAllowed !== true) return Object.assign({}, user, { nsfwAllowed: true });
        return user;
    }

    function applyPatch() {
        if (unpatchs.patch) return;
        const list = [];
        const UserStore = vendetta.metro.findByStoreName("UserStore");
        if (!UserStore) { log("UserStore introuvable"); return; }

        list.push(vendetta.patcher.after("getCurrentUser", UserStore, forceFlag));
        if (typeof UserStore.getUser === "function")
            list.push(vendetta.patcher.after("getUser", UserStore, forceFlag));

        const fd = vendetta.metro.common.FluxDispatcher;
        if (fd) {
            list.push(vendetta.patcher.instead("dispatch", fd, (args, orig) => {
                const res = orig.apply(null, args);
                try {
                    const t = args[0] && args[0].type;
                    if (t === "READY" || t === "CURRENT_USER_UPDATE" || t === "USER_UPDATE") {
                        const u = UserStore.getCurrentUser();
                        if (u) u.nsfwAllowed = true;
                    }
                } catch {}
                return res;
            }));
        }
        diag.patch = list.length;
        unpatchs.patch = () => list.forEach((u) => { try { u && u(); } catch {} });
    }

    function removePatch() {
        if (unpatchs.patch) unpatchs.patch();
        unpatchs.patch = null;
    }

    function applyGuild() {
        if (unpatchs.guild) return;
        const list = [];

        const GuildStore = vendetta.metro.findByStoreName("GuildStore");
        if (GuildStore) {
            if (typeof GuildStore.getGuild === "function")
                list.push(vendetta.patcher.after("getGuild", GuildStore, (a, g) => relax(g)));
            if (typeof GuildStore.getGuilds === "function")
                list.push(vendetta.patcher.after("getGuilds", GuildStore, (a, gs) => relaxAll(gs)));
        }

        ["ChannelStore", "GuildChannelStore"].forEach((name) => {
            const store = vendetta.metro.findByStoreName(name);
            if (!store) return;
            ["getChannel", "getBasicChannel"].forEach((fn) => {
                if (typeof store[fn] === "function")
                    list.push(vendetta.patcher.after(fn, store, (a, c) => relax(c)));
            });
            ["getChannels", "getChannelsAndCategories"].forEach((fn) => {
                if (typeof store[fn] === "function")
                    list.push(vendetta.patcher.after(fn, store, (a, cs) => {
                        if (Array.isArray(cs)) cs.forEach((x) => { if (x && x.channel) relax(x.channel); else relax(x); });
                        else relaxAll(cs);
                        return cs;
                    }));
            });
        });

        const MS = vendetta.metro.findByStoreName("MessageStore");
        if (MS && typeof MS.getMessages === "function")
            list.push(vendetta.patcher.after("getMessages", MS, (a, res) => forceReady(res)));

        const fd2 = vendetta.metro.common.FluxDispatcher;
        if (fd2) {
            list.push(vendetta.patcher.after("dispatch", fd2, (args) => {
                try {
                    const e = args[0];
                    if (!e || e.type !== "CHANNEL_SELECT" || !e.channelId) return;
                    loadHistory(e.channelId, 8);
                } catch {}
            }));
        }

        diag.guild = list.length;

        try {
            vendetta.metro.findAll((exp) => {
                const c = exp && (exp.default !== undefined ? exp.default : exp);
                const n = c && (c.displayName || c.name);
                if (typeof n === "string" && /age|nsfw|restrict/i.test(n) && diag.names.indexOf(n) === -1)
                    diag.names.push(n);
                return false;
            });
        } catch (e) { log("scan: " + e); }

        unpatchs.guild = () => list.forEach((u) => { try { u && u(); } catch {} });
    }

    function removeGuild() {
        if (unpatchs.guild) unpatchs.guild();
        unpatchs.guild = null;
        originals.forEach((v, o) => {
            try {
                if (v.hasN) setProp(o, "nsfw", v.nsfw);
                if (v.hasL) setProp(o, "nsfwLevel", v.nsfwLevel);
            } catch {}
        });
        originals.clear();
        copies.clear();
    }

    let origFetch = null;
    let origSetHeader = null;

    function installNet() {
        try {
            if (!origFetch && typeof global.fetch === "function") {
                origFetch = global.fetch;
                global.fetch = function (input, init) {
                    try {
                        if (init && init.headers) {
                            const hd = init.headers;
                            const isH = typeof hd.get === "function";
                            const get = (k) => (isH ? hd.get(k) : hd[k]);
                            const set = (k, v) => { if (isH) hd.set(k, v); else hd[k] = v; };
                            const sp = get("X-Super-Properties");
                            if (sp) { set("X-Super-Properties", patchB64(sp)); diag.hdr++; }
                            const ua = get("User-Agent");
                            if (ua) set("User-Agent", fixUa(ua));
                        }
                    } catch {}
                    return origFetch.apply(this, arguments);
                };
            }
        } catch {}

        try {
            if (!origSetHeader && typeof XMLHttpRequest !== "undefined" && XMLHttpRequest.prototype.setRequestHeader) {
                origSetHeader = XMLHttpRequest.prototype.setRequestHeader;
                XMLHttpRequest.prototype.setRequestHeader = function (k, v) {
                    try {
                        const kk = String(k).toLowerCase();
                        if (kk === "x-super-properties") { v = patchB64(v); diag.hdr++; }
                        if (kk === "user-agent") v = fixUa(v);
                    } catch {}
                    return origSetHeader.call(this, k, v);
                };
            }
        } catch {}
    }

    function uninstallNet() {
        try { if (origFetch) { global.fetch = origFetch; origFetch = null; } } catch {}
        try { if (origSetHeader) { XMLHttpRequest.prototype.setRequestHeader = origSetHeader; origSetHeader = null; } } catch {}
    }

    function applySpoof() {
        if (unpatchs.spoof) return;
        const list = [];

        const sp = vendetta.metro.findByProps("getSuperProperties");
        if (sp) list.push(vendetta.patcher.after("getSuperProperties", sp, (a, p) => spoofProps(p)));

        const sp64 = vendetta.metro.findByProps("getSuperPropertiesBase64");
        if (sp64) list.push(vendetta.patcher.after("getSuperPropertiesBase64", sp64, (a, b64) => patchB64(b64)));

        all("IS_IOS").forEach((m) => {
            if (typeof m.IS_IOS !== "boolean") return;
            diag.plat++;
            const prev = { IS_IOS: m.IS_IOS, IS_ANDROID: m.IS_ANDROID };
            try { m.IS_IOS = false; m.IS_ANDROID = true; } catch {}
            list.push(() => { try { Object.assign(m, prev); } catch {} });
        });

        const Platform = vendetta.metro.common.ReactNative.Platform;
        if (Platform) {
            const prevOS = Platform.OS;
            try { Platform.OS = "android"; diag.plat++; } catch {}
            const prevSelect = Platform.select;
            try {
                Platform.select = (o) => {
                    if (!o) return o;
                    if (o.android !== undefined) return o.android;
                    if (o.native !== undefined) return o.native;
                    if (o.default !== undefined) return o.default;
                    return o.ios;
                };
            } catch {}
            list.push(() => { try { Platform.OS = prevOS; Platform.select = prevSelect; } catch {} });
        }

        ["getPlatform", "getDevicePlatform", "getPlatformName"].forEach((fn) => {
            all(fn).forEach((m) => {
                if (typeof m[fn] === "function") list.push(vendetta.patcher.after(fn, m, () => "android"));
            });
        });

        installNet();

        diag.spoof = list.length;
        unpatchs.spoof = () => list.forEach((u) => { try { u && u(); } catch {} });
    }

    function removeSpoof() {
        if (unpatchs.spoof) unpatchs.spoof();
        unpatchs.spoof = null;
        uninstallNet();
    }

    const React = vendetta.metro.common.React;
    const RN = vendetta.metro.common.ReactNative;
    const h = React.createElement;

    function row(label, value, onChange) {
        return h(RN.View, { style: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingVertical: 12 } },
            h(RN.Text, { style: { color: "white", flex: 1, fontSize: 15 } }, label),
            h(RN.Switch, { value: !!value, onValueChange: onChange })
        );
    }

    const Settings = () => {
        const s = vendetta.storage.useProxy(storage);
        return h(RN.ScrollView, { style: { flex: 1, padding: 16 } },
            h(RN.Text, { style: { color: "white", fontSize: 20, fontWeight: "700", marginBottom: 4 } }, "Age Bypass"),
            h(RN.Text, { style: { color: "#4ade80", fontSize: 12, marginBottom: 10 } }, diagLine()),
            h(RN.Text, { style: { color: "#aaa", fontSize: 11, marginBottom: 16 } }, diag.names.join(" · ") || "aucun nom trouvé"),
            row("Forcer nsfwAllowed", s.patch, (v) => { s.patch = v; v ? applyPatch() : removePatch(); }),
            row("Spoof plateforme Android", s.spoof, (v) => { s.spoof = v; v ? applySpoof() : removeSpoof(); }),
            row("Déguiser serveurs + salons", s.guild, (v) => { s.guild = v; v ? applyGuild() : removeGuild(); })
        );
    };

    return {
        onLoad() {
            try { if (storage.patch) applyPatch(); } catch (e) { log("patch: " + e); }
            try { if (storage.spoof) applySpoof(); } catch (e) { log("spoof: " + e); }
            try { if (storage.guild) applyGuild(); } catch (e) { log("guild: " + e); }
            try { vendetta.ui.toasts.showToast("AgeBypass " + diagLine()); } catch {}
        },
        onUnload() { removePatch(); removeSpoof(); removeGuild(); },
        settings: Settings
    };
})()