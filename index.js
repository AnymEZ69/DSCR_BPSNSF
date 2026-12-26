module.exports = (() => {
    const { metro, patcher, plugin, ui, logger } = vendetta;
    const { FluxDispatcher } = metro.common;
    const React = metro.common.React;
    const RN = metro.common.ReactNative;
    const h = React.createElement;
    const log = (...a) => { try { logger.log("[AgeBypass]", ...a); } catch {} };

    const storage = plugin.storage;
    if (storage.headers === undefined) storage.headers = true;
    if (storage.local === undefined) storage.local = true;
    if (storage.strip === undefined) storage.strip = false;

    const OLD_BUILD = 600000;
    const unpatches = [];
    const diag = { seen: 0, ok: 0, gated: 0, last: 0, props: "-" };

    const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    function b64enc(s) {
        const b = []; for (let i = 0; i < s.length; i++) {
            let c = s.charCodeAt(i);
            if (c < 0x80) b.push(c);
            else if (c < 0x800) b.push(0xc0 | (c >> 6), 0x80 | (c & 63));
            else if (c < 0xd800 || c >= 0xe000) b.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
            else { i++; c = 0x10000 + (((c & 0x3ff) << 10) | (s.charCodeAt(i) & 0x3ff)); b.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63)); }
        }
        let o = "";
        for (let i = 0; i < b.length; i += 3) {
            const n = (b[i] << 16) | ((b[i + 1] || 0) << 8) | (b[i + 2] || 0);
            o += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (i + 1 < b.length ? B64[(n >> 6) & 63] : "=") + (i + 2 < b.length ? B64[n & 63] : "=");
        }
        return o;
    }
    function b64dec(s) {
        const c = String(s).replace(/[^A-Za-z0-9+/]/g, "");
        const by = [];
        for (let i = 0; i < c.length; i += 4) {
            const n = (B64.indexOf(c[i]) << 18) | (B64.indexOf(c[i + 1]) << 12) | ((B64.indexOf(c[i + 2]) & 63) << 6) | (B64.indexOf(c[i + 3]) & 63);
            by.push((n >> 16) & 255);
            if (c[i + 2] !== undefined) by.push((n >> 8) & 255);
            if (c[i + 3] !== undefined) by.push(n & 255);
        }
        let o = "", i = 0;
        while (i < by.length) {
            const x = by[i++];
            if (x < 0x80) o += String.fromCharCode(x);
            else if (x < 0xe0) o += String.fromCharCode(((x & 31) << 6) | (by[i++] & 63));
            else if (x < 0xf0) o += String.fromCharCode(((x & 15) << 12) | ((by[i++] & 63) << 6) | (by[i++] & 63));
            else { const cp = ((x & 7) << 18) | ((by[i++] & 63) << 12) | ((by[i++] & 63) << 6) | (by[i++] & 63); o += String.fromCodePoint(cp); }
        }
        return o;
    }

    // ---------- en-tête ----------
    function patchSuperProps() {
        const mods = metro.findByPropsAll("extendSuperProperties") || [];
        let done = false;
        let guard = false;
        mods.forEach((m) => {
            if (typeof m.extendSuperProperties !== "function") return;
            done = true;
            const reapply = () => {
                if (guard) return;
                guard = true;
                try { m.extendSuperProperties({ client_build_number: OLD_BUILD }); } catch {}
                guard = false;
            };
            reapply();
            unpatches.push(patcher.after("extendSuperProperties", m, reapply));
        });
        if (!done) log("module extendSuperProperties introuvable");
        return done;
    }

    let origFetch = null;
    function patchFetch() {
        origFetch = global.fetch;
        if (!origFetch || origFetch.__abp) return;
        const wrapped = (input, init) => {
            const url = typeof input === "string" ? input : (input && input.url) || "";
            const isMsg = url.indexOf("/messages") !== -1;
            try {
                if (init && init.headers) {
                    const H = init.headers;
                    const has = typeof H.get === "function";
                    const key = has ? "X-Super-Properties" : Object.keys(H).find((k) => k.toLowerCase() === "x-super-properties");
                    const cur = has ? H.get(key) : H[key];
                    if (cur) { try { diag.props = b64dec(cur); } catch {} }
                    if (storage.strip) {
                        if (has) H.delete("X-Super-Properties"); else if (key) delete H[key];
                    } else {
                        let j = {};
                        try { j = JSON.parse(b64dec(cur)); } catch {}
                        j.client_build_number = OLD_BUILD;
                        const v = b64enc(JSON.stringify(j));
                        if (has) H.set("X-Super-Properties", v); else H[key || "X-Super-Properties"] = v;
                    }
                }
            } catch (e) { log("fetch: " + e); }
            if (isMsg) diag.seen++;
            const p = origFetch(input, init);
            if (isMsg && p && p.then) p.then((r) => {
                diag.last = r.status;
                if (r.status === 403) diag.gated++; else if (r.ok) diag.ok++;
            }).catch(() => {});
            return p;
        };
        wrapped.__abp = true;
        global.fetch = wrapped;
    }
    function unpatchFetch() { if (global.fetch && global.fetch.__abp && origFetch) global.fetch = origFetch; }

    // ---------- local ----------
    function patchLocal() {
        const US = metro.findByStoreName("UserStore");
        if (US) {
            const force = (a, u) => { if (u) { u.nsfwAllowed = true; u.ageVerificationStatus = 3; } return u; };
            unpatches.push(patcher.after("getCurrentUser", US, force));
            if (US.getUser) unpatches.push(patcher.after("getUser", US, force));
        }
        const relax = (o) => { if (o) { o.nsfw = false; o.nsfw_ = false; } return o; };
        ["ChannelStore", "GuildChannelStore"].forEach((n) => {
            const s = metro.findByStoreName(n);
            if (!s) return;
            ["getChannel", "getBasicChannel"].forEach((fn) => {
                if (s[fn]) unpatches.push(patcher.after(fn, s, (a, c) => relax(c)));
            });
        });
        const GS = metro.findByStoreName("GuildStore");
        if (GS && GS.getGuild) unpatches.push(patcher.after("getGuild", GS, (a, g) => relax(g)));
    }

    function patchReselect() {
        unpatches.push(patcher.after("dispatch", FluxDispatcher, (args) => {
            const e = args[0];
            if (!e || e.type !== "CHANNEL_SELECT" || !e.channelId) return;
            setTimeout(() => {
                try {
                    const CS = metro.findByStoreName("ChannelStore");
                    const MS = metro.findByStoreName("MessageStore");
                    const MA = metro.findByProps("fetchMessages");
                    const ch = CS && CS.getChannel(e.channelId);
                    if (!ch || !MA || !MA.fetchMessages) return;
                    const cur = MS && MS.getMessages && MS.getMessages(ch.id);
                    if (cur && cur.length) return;
                    MA.fetchMessages({ channelId: ch.id });
                } catch {}
            }, 600);
        }));
    }

    // ---------- UI ----------
    function row(label, value, onChange) {
        return h(RN.View, { style: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingVertical: 12 } },
            h(RN.Text, { style: { color: "white", flex: 1, fontSize: 15 } }, label),
            h(RN.Switch, { value: !!value, onValueChange: onChange }));
    }

    const Settings = () => {
        const s = vendetta.storage.useProxy(storage);
        const stats = "vues " + diag.seen + " · 200 " + diag.ok + " · 403 " + diag.gated + " · dernier " + diag.last;
        return h(RN.ScrollView, { style: { flex: 1, padding: 16 } },
            h(RN.Text, { style: { color: "white", fontSize: 20, fontWeight: "700" } }, "Age Bypass"),
            h(RN.Text, { style: { color: "#4ade80", fontSize: 12, marginTop: 10 } }, stats),
            h(RN.Text, { style: { color: "#aaa", fontSize: 10, marginTop: 8 } }, diag.props.slice(0, 400) || "-"),
            row("En-tête (extendSuperProperties)", s.headers, (v) => { s.headers = v; }),
            row("Supprimer l'en-tête", s.strip, (v) => { s.strip = v; }),
            row("Patchs locaux", s.local, (v) => { s.local = v; v ? patchLocal() : null; }),
            h(RN.TouchableOpacity, { onPress: () => { diag.seen = diag.ok = diag.gated = diag.last = 0; }, style: { marginTop: 16 } },
                h(RN.Text, { style: { color: "#60a5fa", fontSize: 13 } }, "Réinitialiser le diagnostic")));
    };

    return {
        onLoad() {
            try { if (storage.headers) patchSuperProps(); } catch (e) { log("props: " + e); }
            try { if (storage.headers) patchFetch(); } catch (e) { log("fetch: " + e); }
            try { if (storage.local) patchLocal(); } catch (e) { log("local: " + e); }
            try { patchReselect(); } catch {}
            ui.toasts.showToast("AgeBypass chargé");
        },
        onUnload() {
            unpatchFetch();
            unpatches.forEach((u) => { try { u && u(); } catch {} });
            unpatches.length = 0;
        },
        settings: Settings
    };
})();