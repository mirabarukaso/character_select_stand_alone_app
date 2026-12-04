import { formatTagForPrompt, unescapePromptEscapes } from './tagFormat.js';
import { findWeightGroups, groupToColorKey, groupToShell } from './promptSerialize.js';

export { unescapePromptEscapes } from './tagFormat.js';

export const PROMPT_PINNED_BOXES = ['common', 'positive', 'positive_right'];

export function emptyPromptPinnedBox() {
    return { items: [] };
}

export function emptyPromptPinnedTags() {
    return {
        common: emptyPromptPinnedBox(),
        positive: emptyPromptPinnedBox(),
        positive_right: emptyPromptPinnedBox(),
    };
}

function normalizeWeight(value) {
    const n = Number.parseFloat(value);
    if (!Number.isFinite(n) || n <= 0) {
        return 1;
    }
    return Number(n.toFixed(2));
}

function normalizeDock(value, fallback = 'top') {
    if (value === 'bottom') {
        return 'bottom';
    }
    if (fallback === 'bottom') {
        return 'bottom';
    }
    return 'top';
}

function normalizeItem(raw, fallbackDock = 'top') {
    if (!raw || typeof raw !== 'object') {
        return null;
    }
    const text = String(raw.text || '').trim();
    if (!text) {
        return null;
    }
    const item = {
        text,
        weight: normalizeWeight(raw.weight),
        dock: normalizeDock(raw.dock, fallbackDock),
        enabled: raw.enabled !== false,
    };
    if (raw.group != null && Number.isFinite(Number(raw.group))) {
        item.group = Number(raw.group);
    }
    if (raw.alias) {
        item.alias = String(raw.alias);
    }
    return item;
}

/**
 * Keep top items then bottom items so visual/generate order stay aligned.
 */
export function orderPinnedItems(items) {
    const list = Array.isArray(items) ? items : [];
    const tops = list.filter((item) => item.dock !== 'bottom');
    const bottoms = list.filter((item) => item.dock === 'bottom');
    return [...tops, ...bottoms];
}

function normalizeBox(raw) {
    const base = emptyPromptPinnedBox();
    if (!raw || typeof raw !== 'object') {
        return base;
    }
    // Legacy: bare array of items
    if (Array.isArray(raw)) {
        base.items = orderPinnedItems(raw.map((item) => normalizeItem(item, 'top')).filter(Boolean));
        return base;
    }
    // Legacy box-level dock → apply to items missing dock
    const legacyDock = raw.dock === 'bottom' ? 'bottom' : 'top';
    const source = Array.isArray(raw.items) ? raw.items : [];
    base.items = orderPinnedItems(
        source.map((item) => normalizeItem(item, item?.dock != null ? item.dock : legacyDock)).filter(Boolean)
    );
    return base;
}

export function normalizePromptPinnedTags(raw) {
    const out = emptyPromptPinnedTags();
    if (!raw || typeof raw !== 'object') {
        return out;
    }
    for (const key of PROMPT_PINNED_BOXES) {
        out[key] = normalizeBox(raw[key]);
    }
    return out;
}

export function normalizeLookupKey(text) {
    return unescapePromptEscapes(text)
        .trim()
        .toLowerCase()
        .replaceAll(' ', '_');
}

/**
 * Best-effort reverse of formatTagForPrompt using catalog lookup.
 */
// eslint-disable-next-line sonarjs/cognitive-complexity
export function resolvePinnedFromSelection(rawText, lookupResult = null) {
    const original = String(rawText || '').trim();
    if (!original) {
        return null;
    }
    // LoRA / <> tokens belong in the textarea, not as pinned chips.
    if (/<[^<>\r\n]+>/.test(original)) {
        return null;
    }

    const groups = findWeightGroups(original);
    if (groups.length === 1 && groups[0].start === 0 && groups[0].end === original.length) {
        const group = groups[0];
        const looked = lookupResult && typeof lookupResult === 'object' ? lookupResult : null;
        return {
            text: group.members.join(', '),
            weight: normalizeWeight(group.weight),
            dock: 'top',
            group: looked?.group,
            alias: looked?.alias ? String(looked.alias) : '',
        };
    }

    const unescaped = unescapePromptEscapes(original);
    const looked = lookupResult && typeof lookupResult === 'object' ? lookupResult : null;
    if (looked?.prompt) {
        const catalogRaw = String(looked.prompt).replaceAll('_', ' ');
        const formattedCatalog = formatTagForPrompt(looked.prompt);
        const formattedSelection = formatTagForPrompt(unescaped.replaceAll('_', ' '));
        const looseMatch = formattedCatalog.replaceAll('\\', '') === formattedSelection.replaceAll('\\', '')
            || normalizeLookupKey(catalogRaw) === normalizeLookupKey(unescaped)
            || normalizeLookupKey(looked.prompt) === normalizeLookupKey(original);
        if (looseMatch || looked.known) {
            return {
                text: catalogRaw,
                weight: 1,
                dock: 'top',
                group: looked.group,
                alias: looked.alias ? String(looked.alias) : '',
            };
        }
    }

    return {
        text: unescaped,
        weight: 1,
        dock: 'top',
        group: looked?.group,
        alias: looked?.alias ? String(looked.alias) : '',
    };
}

export function serializePinnedItem(item) {
    const text = String(item?.text || '').trim();
    if (!text) {
        return '';
    }
    const parts = [];
    let depth = 0;
    let start = 0;
    for (let i = 0; i < text.length; i += 1) {
        const ch = text[i];
        if (ch === '(') depth += 1;
        else if (ch === ')') depth = Math.max(0, depth - 1);
        else if (ch === ',' && depth === 0) {
            parts.push(text.slice(start, i).trim());
            start = i + 1;
        }
    }
    parts.push(text.slice(start).trim());
    const body = parts.filter(Boolean).map((part) => formatTagForPrompt(part)).filter(Boolean).join(', ');
    if (!body) {
        return '';
    }
    const weight = normalizeWeight(item.weight);
    if (weight !== 1) {
        return `(${body}:${weight})`;
    }
    return body;
}

export function serializePinnedItems(items) {
    return (items || [])
        .filter((item) => item?.enabled !== false)
        .map(serializePinnedItem)
        .filter(Boolean)
        .join(', ');
}

export function serializePinnedBox(box, dock = null) {
    const items = normalizeBox(box).items;
    const filtered = dock
        ? items.filter((item) => (dock === 'bottom' ? item.dock === 'bottom' : item.dock !== 'bottom'))
        : items;
    return serializePinnedItems(filtered);
}

const TRAILING_PUNCT_RE = /[,.!?;:，。！？；：]\s*$/;

function joinTwoParts(leftRaw, rightRaw) {
    const left = String(leftRaw || '').trimEnd();
    const text = String(rightRaw || '');
    if (!left) {
        return text;
    }
    if (!text.trim()) {
        return left;
    }
    if (TRAILING_PUNCT_RE.test(left) || /,\s*$/.test(left)) {
        return `${left} ${text.replace(/^\s+/, '')}`;
    }
    const right = text.replace(/^\s+/, '');
    if (right.startsWith(',') || right.startsWith('\n')) {
        return left + (text.startsWith('\n') ? text : text.replace(/^\s+/, ''));
    }
    return `${left}, ${right}`;
}

/**
 * Generate join: top pinned → textarea → bottom pinned.
 */
export function joinPinnedAndText(boxOrTopSerialized, textareaRaw, bottomSerialized = null) {
    // Back-compat: joinPinnedAndText(topSer, text) or joinPinnedAndText(box, text) via callers using joinPromptBox.
    if (bottomSerialized == null && boxOrTopSerialized && typeof boxOrTopSerialized === 'object' && Array.isArray(boxOrTopSerialized.items)) {
        return joinPromptBox(boxOrTopSerialized, textareaRaw);
    }
    const mid = joinTwoParts(boxOrTopSerialized, textareaRaw);
    return joinTwoParts(mid, bottomSerialized || '');
}

export function joinPromptBox(box, textareaRaw) {
    const normalized = normalizeBox(box);
    const top = serializePinnedBox(normalized, 'top');
    const bottom = serializePinnedBox(normalized, 'bottom');
    return joinTwoParts(joinTwoParts(top, textareaRaw), bottom);
}

export function appearanceForPinnedItem(item) {
    if (item?.group == null) {
        return { shell: 'special', colorKey: 'special' };
    }
    const shell = groupToShell(item.group);
    if (shell == null) {
        return { shell: 'special', colorKey: 'special' };
    }
    return {
        shell,
        colorKey: groupToColorKey(item.group),
    };
}

export function boxKeyFromTextarea(textbox) {
    if (!(textbox instanceof HTMLTextAreaElement)) {
        return null;
    }
    if (textbox.classList.contains('myTextbox-prompt-common-textarea')) {
        return 'common';
    }
    if (textbox.classList.contains('myTextbox-prompt-positive-right-textarea')) {
        return 'positive_right';
    }
    if (textbox.classList.contains('myTextbox-prompt-positive-textarea')) {
        return 'positive';
    }
    return null;
}

/**
 * Move item within a box: set dock and insert at dock-local index
 * (index is measured before removal; dropping on a chip inserts before it).
 */
export function movePinnedItem(items, fromIndex, toDock, toIndexInDock) {
    const list = Array.isArray(items) ? [...items] : [];
    if (fromIndex < 0 || fromIndex >= list.length) {
        return orderPinnedItems(list);
    }
    const fromDock = list[fromIndex].dock === 'bottom' ? 'bottom' : 'top';
    let fromDockLocal = 0;
    for (let i = 0; i < fromIndex; i += 1) {
        const dock = list[i].dock === 'bottom' ? 'bottom' : 'top';
        if (dock === fromDock) {
            fromDockLocal += 1;
        }
    }
    const [moved] = list.splice(fromIndex, 1);
    const destDock = toDock === 'bottom' ? 'bottom' : 'top';
    moved.dock = destDock;
    const tops = list.filter((item) => item.dock !== 'bottom');
    const bottoms = list.filter((item) => item.dock === 'bottom');
    const target = destDock === 'bottom' ? bottoms : tops;
    let at = Number.isInteger(toIndexInDock) ? toIndexInDock : target.length;
    if (fromDock === destDock && fromDockLocal < at) {
        at -= 1;
    }
    at = Math.max(0, Math.min(at, target.length));
    target.splice(at, 0, moved);
    return [...tops, ...bottoms];
}
