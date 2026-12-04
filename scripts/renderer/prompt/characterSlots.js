/** Character slot model. Profile stores these; generation and chips read the store. */

export const MAX_NORMAL_SLOTS = 4;
export const MAX_SIDE_SLOTS = 2;
const SLOT_TYPES = new Set(['character', 'oc', 'random_all', 'random_fav', 'random_oc_all', 'random_oc_fav']);

export function isOcSlotType(type) {
    return type === 'oc' || type === 'random_oc_all' || type === 'random_oc_fav';
}

export function clampCharacterWeight(value) {
    const parsed = Number.parseFloat(value);
    if (!Number.isFinite(parsed)) {
        return 1;
    }
    const clamped = Math.min(2, Math.max(0.1, parsed));
    return Math.round(clamped * 10) / 10;
}

export function normalizeCharacterSlot(raw) {
    if (!raw || typeof raw !== 'object') {
        return null;
    }
    const type = String(raw.type || '').trim();
    if (!SLOT_TYPES.has(type)) {
        return null;
    }
    const key = type === 'random_all' || type === 'random_fav' || type === 'random_oc_all' || type === 'random_oc_fav'
        ? ''
        : String(raw.key || '').trim();
    if ((type === 'character' || type === 'oc') && !key) {
        return null;
    }
    const slot = { type, key, weight: clampCharacterWeight(raw.weight), enabled: raw.enabled !== false };
    if (type === 'oc' && typeof raw.prompt === 'string') {
        const list = globalThis.cachedFiles?.ocList;
        if (!catalogReady(list) || raw.prompt !== String(list[key] || '')) {
            slot.prompt = raw.prompt;
        }
    }
    return slot;
}

function catalogOcPrompt(key) {
    return String(globalThis.cachedFiles?.ocList?.[key] || '');
}

function catalogReady(list) {
    return Boolean(list && typeof list === 'object');
}

function slotIsListed(slot) {
    if (!slot) {
        return false;
    }
    if (slot.type === 'character') {
        const list = globalThis.cachedFiles?.characterList;
        if (!catalogReady(list)) {
            return true;
        }
        return Object.hasOwn(list, slot.key);
    }
    if (slot.type === 'oc') {
        const list = globalThis.cachedFiles?.ocList;
        if (!catalogReady(list)) {
            return true;
        }
        return Object.hasOwn(list, slot.key);
    }
    return true;
}

export function ocSlotRawPrompt(slot) {
    if (slot?.type !== 'oc') {
        return '';
    }
    if (typeof slot.prompt === 'string') {
        return slot.prompt;
    }
    return catalogOcPrompt(slot.key);
}

export function ocPromptIsCustom(slot) {
    return Boolean(slot?.type === 'oc' && typeof slot.prompt === 'string' && slot.prompt !== catalogOcPrompt(slot.key));
}

export function normalizeCharacterSlotList(raw, { regional = false } = {}) {
    const max = regional ? MAX_SIDE_SLOTS : MAX_NORMAL_SLOTS;
    const out = [];
    let ocCount = 0;
    for (const item of Array.isArray(raw) ? raw : []) {
        const slot = normalizeCharacterSlot(item);
        if (!slot || out.length >= max) {
            continue;
        }
        if (!slotIsListed(slot)) {
            continue;
        }
        if (isOcSlotType(slot.type)) {
            if (ocCount >= 1) {
                continue;
            }
            ocCount += 1;
        }
        out.push(slot);
    }
    return out;
}

export function normalizeRegionalSlots(raw) {
    return {
        left: normalizeCharacterSlotList(raw?.left, { regional: true }),
        right: normalizeCharacterSlotList(raw?.right, { regional: true }),
    };
}

export function canAddCharacterSlot(slots, type, { regional = false } = {}) {
    const list = normalizeCharacterSlotList(slots, { regional });
    const max = regional ? MAX_SIDE_SLOTS : MAX_NORMAL_SLOTS;
    if (!SLOT_TYPES.has(type)) {
        return { ok: false, reason: 'type' };
    }
    if (list.length >= max) {
        return { ok: false, reason: 'full' };
    }
    if (isOcSlotType(type) && list.some((slot) => isOcSlotType(slot.type))) {
        return { ok: false, reason: 'oc' };
    }
    return { ok: true };
}

function listsStayValid(slots, regional) {
    const normalized = normalizeCharacterSlotList(slots, { regional });
    return normalized.length === slots.length;
}

function legacyTokenToSlot(name, weight) {
    const raw = String(name ?? '').trim();
    const lower = raw.toLowerCase();
    if (!raw || lower === 'none') {
        return null;
    }
    if (lower === 'random all' || lower === 'random') {
        return { type: 'random_all', key: '', weight: clampCharacterWeight(weight) };
    }
    if (lower === 'random fav' || lower === 'random_fav') {
        return { type: 'random_fav', key: '', weight: clampCharacterWeight(weight) };
    }
    return { type: 'character', key: raw, weight: clampCharacterWeight(weight) };
}

function slotToLegacyName(slot) {
    if (!slot || isOcSlotType(slot.type)) {
        return 'None';
    }
    if (slot.type === 'random_all') {
        return 'Random All';
    }
    if (slot.type === 'random_fav') {
        return 'Random Fav';
    }
    return slot.key || 'None';
}

export function reconcileCharacterSlots(settings) {
    if (!settings || typeof settings !== 'object') {
        return settings;
    }
    settings.character_slots = normalizeCharacterSlotList(settings.character_slots);
    settings.character_slots_regional = normalizeRegionalSlots(settings.character_slots_regional);
    return syncLegacyCharacterMirrors(settings);
}

export function syncLegacyCharacterMirrors(settings) {
    if (!settings || typeof settings !== 'object') {
        return settings;
    }
    const slots = normalizeCharacterSlotList(settings.character_slots);
    const regional = normalizeRegionalSlots(settings.character_slots_regional);
    const names = [0, 1, 2].map((index) => slotToLegacyName(slots[index]));
    settings.character1 = names[0];
    settings.character2 = names[1];
    settings.character3 = names[2];
    const leftCatalog = regional.left.find((slot) => !isOcSlotType(slot.type)) || null;
    const rightCatalog = regional.right.find((slot) => !isOcSlotType(slot.type)) || null;
    settings.character_left = slotToLegacyName(leftCatalog);
    settings.character_right = slotToLegacyName(rightCatalog);
    settings.weights4dropdownlist = [
        slots[0]?.weight ?? 1,
        slots[1]?.weight ?? 1,
        slots[2]?.weight ?? 1,
        regional.left[0]?.weight ?? 1,
        regional.right[0]?.weight ?? 1,
    ];
    settings.regional_swap = false;
    return settings;
}

export function migrateCharacterSlots(settings) {
    if (!settings || typeof settings !== 'object') {
        return settings;
    }
    settings.regional_swap = false;
    if (settings.character_slots_migrated === true && Array.isArray(settings.character_slots)) {
        settings.character_slots = normalizeCharacterSlotList(settings.character_slots);
        settings.character_slots_regional = normalizeRegionalSlots(settings.character_slots_regional);
        return syncLegacyCharacterMirrors(settings);
    }
    const weights = Array.isArray(settings.weights4dropdownlist) ? settings.weights4dropdownlist : [1, 1, 1, 1, 1];
    const normal = [settings.character1, settings.character2, settings.character3]
        .map((name, index) => legacyTokenToSlot(name, weights[index]))
        .filter(Boolean);
    settings.character_slots = normalizeCharacterSlotList(normal);
    const left = legacyTokenToSlot(settings.character_left, weights[3]);
    const right = legacyTokenToSlot(settings.character_right, weights[4]);
    settings.character_slots_regional = normalizeRegionalSlots({
        left: left ? [left] : [],
        right: right ? [right] : [],
    });
    settings.character_slots_migrated = true;
    return syncLegacyCharacterMirrors(settings);
}

function settingsBag() {
    return globalThis.globalSettings;
}

function commitSlots(options = {}) {
    syncLegacyCharacterMirrors(settingsBag());
    if (!options.skipThumb) {
        void globalThis.refreshCharacterThumbs?.();
    }
    if (!options.skipChips) {
        globalThis.characterChipBar?.refresh?.();
    }
}

export function installCharacterSlotStore() {
    const bag = settingsBag();
    if (bag) {
        migrateCharacterSlots(bag);
    }

    function getNormal() {
        return normalizeCharacterSlotList(settingsBag()?.character_slots);
    }

    function setNormal(slots, options) {
        const current = settingsBag();
        current.character_slots = normalizeCharacterSlotList(slots);
        current.character_slots_migrated = true;
        commitSlots(options);
    }

    function getRegional() {
        return normalizeRegionalSlots(settingsBag()?.character_slots_regional);
    }

    function setRegional(next, options) {
        const current = settingsBag();
        current.character_slots_regional = normalizeRegionalSlots(next);
        current.character_slots_migrated = true;
        commitSlots(options);
    }

    function regionalOn() {
        return Boolean(settingsBag()?.regional_condition);
    }

    function context(side) {
        if (regionalOn() && (side === 'left' || side === 'right')) {
            return { regional: true, side, slots: getRegional()[side].slice() };
        }
        return { regional: false, side: 'normal', slots: getNormal() };
    }

    function write(ctx, slots, options) {
        if (ctx.regional) {
            const regional = getRegional();
            regional[ctx.side] = slots;
            setRegional(regional, options);
            return;
        }
        setNormal(slots, options);
    }

    const store = {
        getNormal,
        setNormal,
        getRegional,
        setRegional,
        regionalOn,
        slotsFor(side) {
            return context(side).slots;
        },
        canAdd(side, type) {
            const ctx = context(side);
            return canAddCharacterSlot(ctx.slots, type, { regional: ctx.regional });
        },
        add(side, slot) {
            const ctx = context(side);
            const normalized = normalizeCharacterSlot(slot);
            if (!normalized) {
                return { ok: false, reason: 'type' };
            }
            const check = canAddCharacterSlot(ctx.slots, normalized.type, { regional: ctx.regional });
            if (!check.ok) {
                return check;
            }
            write(ctx, [...ctx.slots, normalized]);
            return { ok: true };
        },
        replace(side, index, slot) {
            const ctx = context(side);
            if (!ctx.slots[index]) {
                return { ok: false, reason: 'index' };
            }
            const normalized = normalizeCharacterSlot(slot);
            if (!normalized) {
                return { ok: false, reason: 'type' };
            }
            const remaining = ctx.slots.filter((_, slotIndex) => slotIndex !== index);
            const check = canAddCharacterSlot(remaining, normalized.type, { regional: ctx.regional });
            if (!check.ok) {
                return check;
            }
            const next = ctx.slots.slice();
            next[index] = normalized;
            write(ctx, next);
            return { ok: true };
        },
        remove(side, index) {
            const ctx = context(side);
            if (index < 0 || index >= ctx.slots.length) {
                return { ok: false, reason: 'index' };
            }
            const next = ctx.slots.slice();
            next.splice(index, 1);
            write(ctx, next);
            return { ok: true };
        },
        setWeight(side, index, weight) {
            const ctx = context(side);
            if (!ctx.slots[index]) {
                return { ok: false, reason: 'index' };
            }
            const next = ctx.slots.slice();
            next[index] = { ...next[index], weight: clampCharacterWeight(weight) };
            write(ctx, next, { skipChips: true, skipThumb: true });
            return { ok: true };
        },
        setEnabled(side, index, enabled) {
            const ctx = context(side);
            if (!ctx.slots[index]) {
                return { ok: false, reason: 'index' };
            }
            const next = ctx.slots.slice();
            next[index] = { ...next[index], enabled: enabled !== false };
            write(ctx, next, { skipChips: true, skipThumb: true });
            return { ok: true };
        },
        setOcPrompt(side, index, prompt) {
            const ctx = context(side);
            const slot = ctx.slots[index];
            if (slot?.type !== 'oc') {
                return { ok: false, reason: 'index' };
            }
            const text = String(prompt ?? '');
            const next = ctx.slots.slice();
            const updated = {
                type: slot.type,
                key: slot.key,
                weight: slot.weight,
                enabled: slot.enabled !== false,
            };
            if (text !== catalogOcPrompt(slot.key)) {
                updated.prompt = text;
            }
            next[index] = updated;
            write(ctx, next, { skipChips: true, skipThumb: true });
            return { ok: true };
        },
        move(fromSide, fromIndex, toSide, toIndex) {
            const fromCtx = context(fromSide);
            const item = fromCtx.slots[fromIndex];
            if (!item) {
                return { ok: false, reason: 'index' };
            }
            if (fromCtx.regional && fromSide !== toSide) {
                return { ok: false, reason: 'side' };
            }
            const sameSide = !fromCtx.regional || fromSide === toSide;
            if (!fromCtx.regional || sameSide) {
                const next = fromCtx.slots.slice();
                next.splice(fromIndex, 1);
                let dest = toIndex;
                if (dest > fromIndex) {
                    dest -= 1;
                }
                dest = Math.max(0, Math.min(dest, next.length));
                next.splice(dest, 0, item);
                write(fromCtx, next);
                return { ok: true };
            }
            const toCtx = context(toSide);
            const check = canAddCharacterSlot(toCtx.slots, item.type, { regional: true });
            if (check.ok) {
                const regional = getRegional();
                const fromList = regional[fromSide].slice();
                const toList = regional[toSide].slice();
                fromList.splice(fromIndex, 1);
                const dest = Math.max(0, Math.min(toIndex, toList.length));
                toList.splice(dest, 0, item);
                regional[fromSide] = fromList;
                regional[toSide] = toList;
                setRegional(regional);
                return { ok: true };
            }
            const swapIndex = Math.min(Math.max(toIndex, 0), toCtx.slots.length - 1);
            const other = toCtx.slots[swapIndex];
            if (!other) {
                return check;
            }
            const nextFrom = fromCtx.slots.slice();
            const nextTo = toCtx.slots.slice();
            nextFrom.splice(fromIndex, 1, other);
            nextTo.splice(swapIndex, 1, item);
            if (!listsStayValid(nextFrom, true) || !listsStayValid(nextTo, true)) {
                return { ok: false, reason: 'oc' };
            }
            const regional = getRegional();
            regional[fromSide] = nextFrom;
            regional[toSide] = nextTo;
            setRegional(regional);
            return { ok: true };
        },
        activeSlots() {
            if (regionalOn()) {
                const regional = getRegional();
                return [...regional.left, ...regional.right];
            }
            return getNormal();
        },
        catalogSlotsInOrder() {
            return store.activeSlots().filter((slot) => slot.type === 'character' && slot.enabled !== false);
        },
    };

    globalThis.characterSlots = store;
    return store;
}
