/** Pure OC-user catalog helpers. Safe for both the main process and the renderer. */

export function normalizeOcUser(raw) {
    const out = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return out;
    }
    for (const [name, prompt] of Object.entries(raw)) {
        const key = String(name || '').trim().slice(0, 80);
        if (!key || key.startsWith('_')) {
            continue;
        }
        out[key] = String(prompt ?? '');
    }
    return out;
}

/** Builtin names win. User entries that collide are dropped. */
export function mergeOcCatalog(builtin, user) {
    const base = builtin && typeof builtin === 'object' ? builtin : {};
    const custom = normalizeOcUser(user);
    const kept = {};
    const merged = { ...base };
    for (const [name, prompt] of Object.entries(custom)) {
        if (Object.hasOwn(base, name)) {
            continue;
        }
        kept[name] = prompt;
        merged[name] = prompt;
    }
    return { builtin: { ...base }, user: kept, merged };
}

export function applyOcCatalog(builtin, user) {
    const files = globalThis.cachedFiles;
    if (!files) {
        return mergeOcCatalog(builtin, user);
    }
    const next = mergeOcCatalog(builtin ?? files.ocListBuiltin, user ?? files.ocUser);
    files.ocListBuiltin = next.builtin;
    files.ocUser = next.user;
    files.ocList = next.merged;
    files.ocListArray = Object.entries(next.merged);
    if (globalThis.globalSettings) {
        globalThis.globalSettings.oc_user = next.user;
    }
    return next;
}
