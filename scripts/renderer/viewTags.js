import { formatTagForPrompt } from './tagAutoComplete.js';

export const VIEW_TAG_CATEGORIES = ['angle', 'camera', 'background', 'style'];
export const VIEW_TAG_COLORS_KEY = '_colors';

export const VIEW_TAG_BUILTIN_COLORS = Object.freeze({
    angle: '#468cdc',
    camera: '#d2963c',
    background: '#3caa8c',
    style: '#966ed2',
});

const EMPTY_CATALOG = Object.freeze({
    angle: Object.freeze([]),
    camera: Object.freeze([]),
    background: Object.freeze([]),
    style: Object.freeze([]),
});

export function emptyViewTagsCatalog() {
    return {
        angle: [],
        camera: [],
        background: [],
        style: [],
    };
}

export function isCatalogMetaKey(key) {
    return String(key || '').startsWith('_');
}

function sanitizeCategoryKey(key) {
    const value = String(key || '').trim();
    if (!value || value.toLowerCase() === 'all' || isCatalogMetaKey(value)) {
        return '';
    }
    return value.slice(0, 40);
}

export function normalizeHexColor(value, fallback = '#7a7a7a') {
    const raw = String(value || '').trim();
    const short = /^#([0-9a-fA-F]{3})$/.exec(raw);
    if (short) {
        const [r, g, b] = short[1];
        return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
    }
    const full = /^#([0-9a-fA-F]{6})$/.exec(raw);
    if (full) {
        return `#${full[1]}`.toLowerCase();
    }
    return fallback;
}

export function readCategoryColors(raw) {
    const source = raw?.[VIEW_TAG_COLORS_KEY];
    const colors = {};
    if (!source || typeof source !== 'object') {
        return colors;
    }
    for (const [key, value] of Object.entries(source)) {
        const safeKey = sanitizeCategoryKey(key);
        if (!safeKey || VIEW_TAG_CATEGORIES.includes(safeKey)) {
            continue;
        }
        colors[safeKey] = normalizeHexColor(value);
    }
    return colors;
}

export function categoryColor(category, colors = {}) {
    if (VIEW_TAG_CATEGORIES.includes(category)) {
        return VIEW_TAG_BUILTIN_COLORS[category];
    }
    const custom = colors?.[category];
    if (custom) {
        return normalizeHexColor(custom);
    }
    return '#8c8c8c';
}

export function hexToRgba(hex, alpha = 1) {
    const normalized = normalizeHexColor(hex, '#8c8c8c').slice(1);
    const r = Number.parseInt(normalized.slice(0, 2), 16);
    const g = Number.parseInt(normalized.slice(2, 4), 16);
    const b = Number.parseInt(normalized.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function normalizeViewTagsCatalog(raw) {
    const catalog = emptyViewTagsCatalog();
    if (!raw || typeof raw !== 'object') {
        return catalog;
    }
    const keys = new Set([...VIEW_TAG_CATEGORIES, ...Object.keys(raw)]);
    for (const key of keys) {
        if (isCatalogMetaKey(key)) {
            continue;
        }
        const safeKey = VIEW_TAG_CATEGORIES.includes(key) ? key : sanitizeCategoryKey(key);
        if (!safeKey) {
            continue;
        }
        const list = raw[key];
        catalog[safeKey] = Array.isArray(list)
            ? list.map((item) => String(item || '').trim()).filter(Boolean)
            : (catalog[safeKey] || []);
    }
    return catalog;
}

/** Pack tag lists + optional custom category colors for settings.view_tags_user. */
export function packUserViewTags(rawCatalog, colorOverrides = {}) {
    const catalog = normalizeViewTagsCatalog(rawCatalog);
    const packedColors = {
        ...readCategoryColors(rawCatalog),
    };
    if (colorOverrides && typeof colorOverrides === 'object') {
        for (const [key, value] of Object.entries(colorOverrides)) {
            const safeKey = sanitizeCategoryKey(key);
            if (!safeKey || VIEW_TAG_CATEGORIES.includes(safeKey)) {
                continue;
            }
            packedColors[safeKey] = normalizeHexColor(value);
            if (!Array.isArray(catalog[safeKey])) {
                catalog[safeKey] = [];
            }
        }
    }
    const keptColors = {};
    for (const [key, value] of Object.entries(packedColors)) {
        if (Object.hasOwn(catalog, key) && !VIEW_TAG_CATEGORIES.includes(key)) {
            keptColors[key] = normalizeHexColor(value);
        }
    }
    return {
        ...catalog,
        [VIEW_TAG_COLORS_KEY]: keptColors,
    };
}

export function catalogCategoryKeys(catalog) {
    const keys = Object.keys(catalog || {});
    const extras = keys
        .filter((key) => !VIEW_TAG_CATEGORIES.includes(key) && !isCatalogMetaKey(key))
        .sort((a, b) => a.localeCompare(b));
    return [...VIEW_TAG_CATEGORIES, ...extras];
}

export function mergeViewTagsCatalog(builtIn, user) {
    const base = normalizeViewTagsCatalog(builtIn || EMPTY_CATALOG);
    const custom = normalizeViewTagsCatalog(user);
    const merged = emptyViewTagsCatalog();
    for (const key of catalogCategoryKeys({ ...base, ...custom })) {
        const seen = new Set();
        merged[key] = [];
        for (const tag of [...(base[key] || []), ...(custom[key] || [])]) {
            const normalized = tag.toLowerCase();
            if (seen.has(normalized)) {
                continue;
            }
            seen.add(normalized);
            merged[key].push(tag);
        }
    }
    return merged;
}

/** Spinner step is 0.05; manual entry allows at most 2 decimal places. */
export function normalizeViewTagWeight(value, fallback = 1) {
    const parsed = Number.parseFloat(value);
    if (!Number.isFinite(parsed) || parsed <= 0) {
        return fallback;
    }
    const clamped = Math.min(3, parsed);
    return Math.round(clamped * 100) / 100;
}

export function normalizeViewTagItem(item) {
    if (!item || typeof item !== 'object') {
        return null;
    }
    const rawCategory = String(item.category || 'custom').trim() || 'custom';
    const category = VIEW_TAG_CATEGORIES.includes(rawCategory)
        ? rawCategory
        : (sanitizeCategoryKey(rawCategory) || 'custom');
    const random = Boolean(item.random) || String(item.text || '').toLowerCase() === 'random';
    // Persist with spaces; underscores are only for autocomplete search queries.
    const text = random ? 'random' : String(item.text || '').trim().replaceAll('_', ' ');
    if (!text) {
        return null;
    }
    return {
        text,
        weight: normalizeViewTagWeight(item.weight),
        category,
        // Default on; false keeps the chip but skips prompt insertion.
        enabled: item.enabled !== false,
        ...(random ? { random: true } : {}),
    };
}

export function normalizeViewTagItems(items) {
    if (!Array.isArray(items)) {
        return [];
    }
    return items.map((item) => normalizeViewTagItem(item)).filter(Boolean);
}

/** Same-category random vs concrete tags are mutually exclusive. */
export function addViewTagItem(items, nextItem) {
    const normalized = normalizeViewTagItem(nextItem);
    if (!normalized) {
        return normalizeViewTagItems(items);
    }
    const current = normalizeViewTagItems(items);
    const category = normalized.category;
    let filtered = current;

    if (normalized.random) {
        filtered = current.filter((item) => item.category !== category);
    } else {
        filtered = current.filter((item) => !(item.category === category && item.random));
        filtered = filtered.filter((item) => !(
            item.category === category
            && !item.random
            && item.text.toLowerCase() === normalized.text.toLowerCase()
        ));
    }

    return [...filtered, normalized];
}

export function characterDropdownWeights(weights) {
    const fallback = [1, 1, 1, 1, 1];
    if (!Array.isArray(weights)) {
        return fallback;
    }
    if (weights.length >= 9) {
        return weights.slice(4, 9).map((value, index) => {
            const parsed = Number.parseFloat(value);
            return Number.isFinite(parsed) ? parsed : fallback[index];
        });
    }
    return fallback.map((value, index) => {
        const parsed = Number.parseFloat(weights[index]);
        return Number.isFinite(parsed) ? parsed : value;
    });
}

export function formatViewTagOutput(text, weight) {
    const raw = String(text || '').trim();
    if (!raw) {
        return '';
    }
    // Same rules as prompt autocomplete insert (parens escape, colon adjust, etc.).
    // Keep historic view-tag lowercasing before that pass.
    const out = formatTagForPrompt(raw.toLowerCase());
    if (!out) {
        return '';
    }
    const parsedWeight = Number.parseFloat(weight);
    if (Number.isFinite(parsedWeight) && parsedWeight !== 1) {
        return `(${out}:${parsedWeight})`;
    }
    return out;
}

export function resolveRandomViewTag(category, seed, catalog) {
    const tags = catalog?.[category];
    if (!Array.isArray(tags) || tags.length === 0) {
        return '';
    }
    const index = Math.abs(Number(seed) || 0) % tags.length;
    const selectedIndex = (index === 0 || index === 1) ? Math.min(2, tags.length - 1) : index;
    return String(tags[selectedIndex] || '');
}
