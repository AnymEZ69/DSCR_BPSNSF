(() => {
    const storage = vendetta.plugin.storage;
    if (storage.patch === undefined) storage.patch = true;
    if (storage.spoof === undefined) storage.spoof = true;
    if (storage.guild === undefined) storage.guild = true;

    const unpatchs = { patch: null, spoof: null, guild: null };
    const diag = { patch: 0, guild: 0, spoof: 0, plat: 0, names: [] };
    const originals = new Map();
    const log = (...a) => vendetta.logger.log("[AgeBypass]", ...a);
    const all = (prop) => { try { return (vendetta.metro.findByPropsAll(prop) || []).filter(Boolean); } catch { return []; } };

    function diagLine() {
        return "patch " + diag.patch + " · objets " + diag.guild + " · spoof " + diag.spoof + " · plat " + diag.plat;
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
        return o;
    }

    function relaxAll(map) {
        if (!map) return map;
        for (const k in map) relax(map[k]);
        return map;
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

        diag.guild = list.length;
        
        const MA = vendetta.metro.findByProps("fetchMessages");
        const fd2 = vendetta.metro.common.FluxDispatcher;
        if (MA && fd2 && typeof MA.fetchMessages === "function") {
            list.push(vendetta.patcher.after("dispatch", fd2, (args) => {
                try {
                    const e = args[0];
                    if (!e || e.type !== "CHANNEL_SELECT" || !e.channelId) return;
                    const cid = e.channelId;
                    setTimeout(() => {
                        try { MA.fetchMessages({ channelId: cid }); vendetta.ui.toasts.showToast("fetch ok"); }
                        catch (err) { vendetta.ui.toasts.showToast("fetch ko"); }
                    }, 600);
                } catch {}
            }));
        }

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
    }

    function spoofProps(props) {
        if (!props || typeof props !== "object") return props;
        try { props.os = "Android"; props.os_version = "34"; props.browser = "Discord Android"; } catch {}
        return props;
    }

    function applySpoof() {
        if (unpatchs.spoof) return;
        const list = [];

        const sp = vendetta.metro.findByProps("getSuperProperties");
        if (sp) list.push(vendetta.patcher.after("getSuperProperties", sp, (a, p) => spoofProps(p)));

        const sp64 = vendetta.metro.findByProps("getSuperPropertiesBase64");
        if (sp64) list.push(vendetta.patcher.after("getSuperPropertiesBase64", sp64, (a, b64) => {
            try {
                if (typeof atob !== "function" || typeof btoa !== "function") return b64;
                return btoa(JSON.stringify(spoofProps(JSON.parse(atob(b64)))));
            } catch { return b64; }
        }));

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

        diag.spoof = list.length;
        unpatchs.spoof = () => list.forEach((u) => { try { u && u(); } catch {} });
    }

    function removeSpoof() {
        if (unpatchs.spoof) unpatchs.spoof();
        unpatchs.spoof = null;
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