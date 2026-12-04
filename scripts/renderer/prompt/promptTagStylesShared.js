export const PROMPT_TAG_COLOR_KEYS = [
    'general',
    'artist',
    'copyright',
    'character',
    'meta',
    'contributor',
    'species',
    'lore',
    'special',
    'manual',
    'char_list',
    'oc_list',
];

/** Five prompt textarea / chip text colors. */
export const PROMPT_TEXT_COLOR_KEYS = [
    'common',
    'positive',
    'positive_right',
    'negative',
    'exclude',
];

/**
 * Dark-theme tag chip shell defaults — clear pastels on dark UI.
 * Edit together with DEFAULT_PROMPT_TAG_COLORS_LIGHT below.
 */
export const DEFAULT_PROMPT_TAG_COLORS_DARK = Object.freeze({
    general: '#7eb0d8',
    artist: '#e0b84a',
    copyright: '#b08ad8',
    character: '#e88878',
    meta: '#8fa892',
    contributor: '#e09ab8',
    species: '#6cbc9e',
    lore: '#c4965e',
    special: '#a0a0a0',
    manual: '#8aa0b8',
    char_list: '#6aaed4',
    oc_list: '#d4a24a',
});

/**
 * Light-theme tag chip shell defaults — mid tones that tint cleanly on light UI.
 * Edit together with DEFAULT_PROMPT_TAG_COLORS_DARK above.
 */
export const DEFAULT_PROMPT_TAG_COLORS_LIGHT = Object.freeze({
    general: '#2f6fad',
    artist: '#9a7410',
    copyright: '#6d3fa8',
    character: '#c24a3a',
    meta: '#3f6b48',
    contributor: '#a8486e',
    species: '#1a7a5c',
    lore: '#8a5a1e',
    special: '#555555',
    manual: '#3e5670',
    char_list: '#1d6a9a',
    oc_list: '#8a5a12',
});

/**
 * Dark-theme prompt textarea / chip label text — bright on dark bg.
 * Edit together with DEFAULT_PROMPT_TEXT_COLORS_LIGHT below.
 */
export const DEFAULT_PROMPT_TEXT_COLORS_DARK = Object.freeze({
    common: '#ffa028',
    positive: '#9dff4a',
    positive_right: '#7ad0ff',
    negative: '#ff5a6e',
    exclude: '#efe08a',
});

/**
 * Light-theme prompt textarea / chip label text — deeper for contrast on light bg.
 * Edit together with DEFAULT_PROMPT_TEXT_COLORS_DARK above.
 */
export const DEFAULT_PROMPT_TEXT_COLORS_LIGHT = Object.freeze({
    common: '#b84e00',
    positive: '#1a6b3c',
    positive_right: '#0f4f8a',
    negative: '#b01028',
    exclude: '#6e6418',
});

/** @deprecated Prefer DEFAULT_PROMPT_TAG_COLORS_DARK — kept as alias for older callers. */
export const DEFAULT_PROMPT_TAG_COLORS = DEFAULT_PROMPT_TAG_COLORS_DARK;

function normalizeHexColor(value, fallback = '#7a7a7a') {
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

function normalizeColorMap(source, fallbackMap, keys) {
    const colors = { ...fallbackMap };
    if (!source || typeof source !== 'object') {
        return colors;
    }
    for (const key of keys) {
        if (source[key] != null) {
            colors[key] = normalizeHexColor(source[key], fallbackMap[key]);
        }
    }
    return colors;
}

export function currentPromptTagTheme() {
    return globalThis.globalSettings?.css_style === 'light' ? 'light' : 'dark';
}

/**
 * Normalize stored styles to version 3 with tag + prompt-text dark/light maps.
 * Legacy v1 `{ colors }` → dark tag set; missing text maps use defaults.
 */
export function normalizePromptTagStyles(raw) {
    if (!raw || typeof raw !== 'object') {
        return emptyPromptTagStyles();
    }

    let legacyFlat = null;
    if (raw.colors && typeof raw.colors === 'object') {
        legacyFlat = raw.colors;
    } else if (!raw.colorsDark && !raw.colorsLight && PROMPT_TAG_COLOR_KEYS.some((k) => raw[k] != null)) {
        legacyFlat = raw;
    }

    const colorsDark = normalizeColorMap(
        raw.colorsDark || legacyFlat,
        DEFAULT_PROMPT_TAG_COLORS_DARK,
        PROMPT_TAG_COLOR_KEYS
    );
    const colorsLight = normalizeColorMap(
        raw.colorsLight,
        DEFAULT_PROMPT_TAG_COLORS_LIGHT,
        PROMPT_TAG_COLOR_KEYS
    );
    const textColorsDark = normalizeColorMap(
        raw.textColorsDark,
        DEFAULT_PROMPT_TEXT_COLORS_DARK,
        PROMPT_TEXT_COLOR_KEYS
    );
    const textColorsLight = normalizeColorMap(
        raw.textColorsLight,
        DEFAULT_PROMPT_TEXT_COLORS_LIGHT,
        PROMPT_TEXT_COLOR_KEYS
    );

    const theme = currentPromptTagTheme();
    return {
        version: 3,
        colorsDark,
        colorsLight,
        textColorsDark,
        textColorsLight,
        colors: theme === 'light' ? colorsLight : colorsDark,
        textColors: theme === 'light' ? textColorsLight : textColorsDark,
    };
}

export function emptyPromptTagStyles() {
    return {
        version: 3,
        colorsDark: { ...DEFAULT_PROMPT_TAG_COLORS_DARK },
        colorsLight: { ...DEFAULT_PROMPT_TAG_COLORS_LIGHT },
        textColorsDark: { ...DEFAULT_PROMPT_TEXT_COLORS_DARK },
        textColorsLight: { ...DEFAULT_PROMPT_TEXT_COLORS_LIGHT },
    };
}

/** Persist shape without ephemeral aliases. */
export function packPromptTagStylesForDisk(styles) {
    const packed = normalizePromptTagStyles(styles);
    return {
        version: 3,
        colorsDark: packed.colorsDark,
        colorsLight: packed.colorsLight,
        textColorsDark: packed.textColorsDark,
        textColorsLight: packed.textColorsLight,
    };
}
