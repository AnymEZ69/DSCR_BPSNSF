(() => {
    const storage = vendetta.plugin.storage;
    if (storage.patch === undefined) storage.patch = true;
    if (storage.spoof === undefined) storage.spoof = true;

    const unpatchs = { patch: null, spoof: null };
    const log = (...a) => vendetta.logger.log("[AgeBypass]", ...a);
    const all = (prop) => { try { return (vendetta.metro.findByPropsAll(prop) || []).filter(Boolean); } catch { return []; } };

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

        const proto = vendetta.metro.findByStoreName("UserSettingsProtoStore");
        if (proto) {
            ["getNsfwAllowed", "computeNsfwAllowed"].forEach((k) => {
                if (typeof proto[k] === "function")
                    list.push(vendetta.patcher.after(k, proto, () => true));
            });
        }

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
        log("patch: " + list.length + " cible(s)");
        unpatchs.patch = () => list.forEach((u) => { try { u && u(); } catch {} });
    }

    function removePatch() {
        if (unpatchs.patch) unpatchs.patch();
        unpatchs.patch = null;
    }

    function spoofProps(props) {
        if (!props || typeof props !== "object") return props;
        try { props.os = "Android"; props.os_version = "34"; props.browser = "Discord Android"; } catch {}
        return props;
    }

    function applySpoof() {
        if (unpatchs.spoof) return;
        const list = [];

        // en-têtes serveur
        const sp = vendetta.metro.findByProps("getSuperProperties");
        if (sp) list.push(vendetta.patcher.after("getSuperProperties", sp, (a, p) => spoofProps(p)));

        const sp64 = vendetta.metro.findByProps("getSuperPropertiesBase64");
        if (sp64) list.push(vendetta.patcher.after("getSuperPropertiesBase64", sp64, (a, b64) => {
            try {
                if (typeof atob !== "function" || typeof btoa !== "function") return b64;
                return btoa(JSON.stringify(spoofProps(JSON.parse(atob(b64)))));
            } catch { return b64; }
        }));

        // constantes de plateforme
        let n = 0;
        all("IS_IOS").forEach((m) => {
            if (typeof m.IS_IOS !== "boolean") return;
            n++;
            const prev = { IS_IOS: m.IS_IOS, IS_ANDROID: m.IS_ANDROID };
            try { m.IS_IOS = false; m.IS_ANDROID = true; } catch {}
            list.push(() => { try { Object.assign(m, prev); } catch {} });
        });

        // React Native Platform
        const Platform = vendetta.metro.common.ReactNative.Platform;
        if (Platform) {
            const prevOS = Platform.OS;
            try { Platform.OS = "android"; n++; } catch {}
            const prevSelect = Platform.select;
            try {
                Platform.select = (o) => (o && (o.android !== undefined ? o.android : o.default));
            } catch {}
            list.push(() => { try { Platform.OS = prevOS; Platform.select = prevSelect; } catch {} });
        }

        // fonctions plateforme
        ["getPlatform", "getDevicePlatform", "getPlatformName"].forEach((fn) => {
            all(fn).forEach((m) => {
                if (typeof m[fn] === "function") list.push(vendetta.patcher.after(fn, m, () => "android"));
            });
        });

        log("spoof: " + list.length + " cible(s), " + n + " plateforme(s)");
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
            row("Forcer nsfwAllowed", s.patch, (v) => { s.patch = v; v ? applyPatch() : removePatch(); }),
            row("Spoof plateforme Android", s.spoof, (v) => { s.spoof = v; v ? applySpoof() : removeSpoof(); })
        );
    };

    return {
        onLoad() {
            try { if (storage.patch) applyPatch(); } catch (e) { log("patch: " + e); }
            try { if (storage.spoof) applySpoof(); } catch (e) { log("spoof: " + e); }
            try { vendetta.ui.toasts.showToast("Age Bypass actif"); } catch {}
        },
        onUnload() { removePatch(); removeSpoof(); },
        settings: Settings
    };
})()