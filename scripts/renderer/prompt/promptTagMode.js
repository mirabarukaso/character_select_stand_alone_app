import { sendWebSocketMessage } from '../../webserver/front/wsRequest.js';
import { setupSlider } from '../components/mySlider.js';
import {
    classifyPromptNodes,
    parsePromptStructure,
    serializePromptNodes,
    WEIGHT_UI_MAX,
} from './promptSerialize.js';
import {
    boxKeyFromTextarea,
    resolvePinnedFromSelection,
} from './promptPinnedTags.js';
import {
    DEFAULT_PROMPT_TAG_COLORS_DARK,
    DEFAULT_PROMPT_TAG_COLORS_LIGHT,
    DEFAULT_PROMPT_TEXT_COLORS_DARK,
    DEFAULT_PROMPT_TEXT_COLORS_LIGHT,
    PROMPT_TAG_COLOR_KEYS,
    PROMPT_TEXT_COLOR_KEYS,
    currentPromptTagTheme,
    emptyPromptTagStyles,
    normalizePromptTagStyles,
    packPromptTagStylesForDisk,
} from './promptTagStylesShared.js';

const CAT = '[PromptTagMode]';
const lookupCache = new Map();
const pinStore = new WeakMap();

const PROMPT_TEXTAREA_SELECTOR = [
    '.myTextbox-prompt-common-textarea',
    '.myTextbox-prompt-positive-textarea',
    '.myTextbox-prompt-positive-right-textarea',
    '.myTextbox-prompt-negative-textarea',
    '.myTextbox-prompt-exclude-textarea',
].join(', ');

function debounce(func, wait) {
    let timeout;
    return function (...args) {
        clearTimeout(timeout);
        timeout = setTimeout(() => func.apply(this, args), wait);
    };
}

function ignorePromise(promise) {
    if (promise && typeof promise.then === 'function') {
        promise.catch(() => {});
    }
}

function escapeHtml(text) {
    return String(text)
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#039;');
}

function pinKey(text) {
    return String(text || '').trim().toLowerCase();
}

function getPinState(textbox) {
    if (!pinStore.has(textbox)) {
        pinStore.set(textbox, { keys: new Set(), ranges: [] });
    }
    return pinStore.get(textbox);
}

function getPins(textbox) {
    return getPinState(textbox).keys;
}

function addPinRange(textbox, from, to, text) {
    const state = getPinState(textbox);
    const key = pinKey(text);
    if (!key) {
        return;
    }
    state.keys.add(key);
    state.ranges = state.ranges.filter((item) => !(item.start === from && item.end === to));
    state.ranges.push({ start: from, end: to, text, key });
}

function removePinRange(textbox, from, to, text) {
    const state = getPinState(textbox);
    const key = pinKey(text);
    state.ranges = state.ranges.filter((item) => {
        if (from != null && to != null) {
            return !(item.start === from && item.end === to);
        }
        return item.key !== key;
    });
    if (key) {
        const still = state.ranges.some((item) => item.key === key);
        if (!still) {
            state.keys.delete(key);
        }
    }
}

// eslint-disable-next-line sonarjs/cognitive-complexity
function rehydratePinRanges(textbox, value) {
    const state = getPinState(textbox);
    if (!state.ranges.length && state.keys.size === 0) {
        return [];
    }
    const next = [];
    const used = new Set();
    for (const pin of state.ranges) {
        const needle = pin.text;
        if (!needle) {
            continue;
        }
        let from = 0;
        while (from <= value.length) {
            const idx = value.indexOf(needle, from);
            if (idx < 0) {
                break;
            }
            const end = idx + needle.length;
            const stamp = `${idx}:${end}`;
            if (!used.has(stamp)) {
                used.add(stamp);
                next.push({ start: idx, end, text: needle, key: pinKey(needle) });
                break;
            }
            from = idx + 1;
        }
    }
    // Keep key-only pins that still appear as whole segments.
    for (const key of state.keys) {
        if (next.some((item) => item.key === key)) {
            continue;
        }
        for (const node of parsePromptStructure(value)) {
            if (node.type === 'segment' && pinKey(node.text) === key) {
                next.push({
                    start: node.start,
                    end: node.end,
                    text: node.text,
                    key,
                });
                break;
            }
        }
    }
    state.ranges = next;
    state.keys = new Set(next.map((item) => item.key));
    return next;
}

/**
 * Apply manual pin ranges by splitting structural nodes into tag/text spans.
 */
// eslint-disable-next-line sonarjs/cognitive-complexity
function applyPinRangesToStructure(structure, ranges) {
    if (!ranges?.length) {
        return structure;
    }
    const sorted = [...ranges].sort((a, b) => a.start - b.start || b.end - a.start - (a.end - a.start));
    const out = [];
    for (const node of structure) {
        if (node.type !== 'segment' && node.type !== 'text') {
            out.push(node);
            continue;
        }
        const overlaps = sorted.filter((pin) => pin.start < node.end && pin.end > node.start);
        if (overlaps.length === 0) {
            out.push(node);
            continue;
        }
        let cursor = node.start;
        for (const pin of overlaps) {
            const from = Math.max(node.start, pin.start);
            const to = Math.min(node.end, pin.end);
            if (from > cursor) {
                out.push({
                    type: node.type === 'segment' ? 'segment' : 'text',
                    start: cursor,
                    end: from,
                    text: node.text.slice(cursor - node.start, from - node.start),
                });
            }
            if (to > from) {
                out.push({
                    type: 'segment',
                    start: from,
                    end: to,
                    text: node.text.slice(from - node.start, to - node.start),
                    forcePinned: true,
                });
            }
            cursor = Math.max(cursor, to);
        }
        if (cursor < node.end) {
            out.push({
                type: node.type === 'segment' ? 'segment' : 'text',
                start: cursor,
                end: node.end,
                text: node.text.slice(cursor - node.start),
            });
        }
    }
    return out.filter((node) => {
        if (node.type === 'segment' || node.type === 'text') {
            return Boolean(node.text);
        }
        return true;
    }).map((node) => {
        if (node.type !== 'segment') {
            return node;
        }
        // Whitespace-only leftovers stay plain text.
        if (!String(node.text || '').trim()) {
            return { ...node, type: 'text', chip: false };
        }
        return node;
    });
}

function nearestSeparatorAfter(text) {
    const comma = text.indexOf(',');
    const nl = text.indexOf('\n');
    if (comma >= 0 && nl >= 0) {
        return Math.min(comma, nl);
    }
    if (comma >= 0) {
        return comma;
    }
    return nl;
}

/**
 * Tokenize by comma / newline. Caret or a word selection inside a segment
 * (common with right-click) expands to the whole segment — e.g. click on
 * "lineart" in "no lineart" → extract "no lineart".
 * Multi-segment selections (contain , or \\n) are kept as-is.
 */
export function extractTargetText(value, startPos, endPos) {
    const hasSelection = startPos !== endPos;
    const structure = parsePromptStructure(value);
    const anchor = hasSelection ? Math.floor((startPos + endPos) / 2) : startPos;
    for (const node of structure) {
        if (node.type === 'weightGroup' && node.start <= anchor && anchor <= node.end) {
            if (!hasSelection || (startPos >= node.start && endPos <= node.end)) {
                return { targetText: node.text, start: node.start, end: node.end };
            }
        }
    }

    if (hasSelection && /[,\n]/.test(value.slice(startPos, endPos))) {
        return { targetText: value.slice(startPos, endPos), start: startPos, end: endPos };
    }

    // Expand to enclosing comma/newline segment.
    const startAnchor = startPos;
    const endAnchor = hasSelection ? Math.max(startPos, endPos - 1) : startPos;
    const before = value.slice(0, startAnchor);
    const lastSeparatorBefore = Math.max(before.lastIndexOf(','), before.lastIndexOf('\n'));
    const start = lastSeparatorBefore >= 0 ? lastSeparatorBefore + 1 : 0;
    const rel = nearestSeparatorAfter(value.slice(endAnchor));
    const end = rel >= 0 ? endAnchor + rel : value.length;
    return { targetText: value.slice(start, end).trim(), start, end };
}

function updateTextboxValue(textbox, value, start, end, newTag) {
    textbox.value = value.slice(0, start) + newTag + value.slice(end);
    const newCursorPos = start + newTag.length;
    textbox.setSelectionRange(newCursorPos, newCursorPos);
    textbox.dispatchEvent(new Event('input', { bubbles: true }));
}

function trimRange(value, start, end) {
    const slice = value.slice(start, end);
    const lead = slice.length - slice.trimStart().length;
    const trail = slice.length - slice.trimEnd().length;
    const from = start + lead;
    const to = Math.max(from, end - trail);
    return { from, to, text: value.slice(from, to) };
}

/** LoRA / angle-bracket tokens stay in the textarea — never pin as chips. */
function containsAngleBracketPromptToken(text) {
    return /<[^<>\r\n]+>/.test(String(text || ''));
}

async function tagLookupRaw(text) {
    const raw = String(text || '').trim();
    if (!raw) {
        return null;
    }
    try {
        if (globalThis.inBrowser) {
            return await sendWebSocketMessage({ type: 'API', method: 'tagLookup', params: [raw] });
        }
        if (globalThis.api?.tagLookup) {
            return await globalThis.api.tagLookup(raw);
        }
    } catch (error) {
        console.warn(CAT, 'tagLookup failed', error?.message || error);
    }
    return null;
}

export async function lookupPromptTag(text) {
    const key = String(text || '').trim().toLowerCase().replaceAll(' ', '_');
    if (!key) {
        return {
            known: false,
            alias: '',
            aliases: '',
            prompt: '',
            group: undefined,
            matchedAlias: false,
        };
    }
    if (lookupCache.has(key)) {
        return lookupCache.get(key);
    }
    const result = await tagLookupRaw(key);
    const entry = {
        known: Boolean(result?.prompt),
        alias: result?.alias ? String(result.alias) : '',
        aliases: result?.aliases ? String(result.aliases) : '',
        prompt: result?.prompt ? String(result.prompt) : '',
        group: result?.group,
        matchedAlias: Boolean(result?.matchedAlias),
    };
    lookupCache.set(key, entry);
    return entry;
}

function isCjkHeavyText(text) {
    const s = String(text || '');
    if (!s) {
        return false;
    }
    const cjk = s.match(/[\u3400-\u9fff\uf900-\ufaff]/g);
    if (!cjk) {
        return false;
    }
    const letters = s.replaceAll(/\s+/g, '');
    return cjk.join('').length >= Math.max(1, Math.ceil(letters.length * 0.35));
}

function normalizeTipKey(text) {
    return String(text || '').trim().toLowerCase().replaceAll(' ', '_');
}

function splitAliasList(looked) {
    const raw = looked?.aliases || looked?.alias || '';
    return String(raw)
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean);
}

/**
 * Chip / view-tag hover tip by UI language:
 * - zh: prefer Chinese translation
 * - en: prefer non-CJK alias, else original prompt when display is an alias
 */
export function resolveTagHoverTip(displayText, looked) {
    if (!looked?.known && !looked?.prompt && !looked?.alias && !looked?.aliases) {
        return '';
    }
    const isZh = String(globalThis.globalSettings?.language || '').toLowerCase().startsWith('zh');
    const prompt = String(looked?.prompt || '').replaceAll('_', ' ').trim();
    const display = String(displayText || '').replaceAll('_', ' ').trim();
    const aliases = splitAliasList(looked);
    const displayKey = normalizeTipKey(display);
    const promptKey = normalizeTipKey(prompt);

    if (isZh) {
        const zh = aliases.find((item) => isCjkHeavyText(item));
        if (zh) {
            return zh;
        }
        if (looked?.alias && isCjkHeavyText(looked.alias)) {
            return String(looked.alias);
        }
        // Fallback: any alias different from the visible English tag.
        const other = aliases.find((item) => normalizeTipKey(item) !== displayKey);
        return other || '';
    }

    // English: prefer Latin/alias names; never lead with Chinese translation.
    const enAlias = aliases.find((item) => (
        !isCjkHeavyText(item)
        && normalizeTipKey(item) !== promptKey
        && normalizeTipKey(item) !== displayKey
    ));
    if (enAlias) {
        return enAlias.replaceAll('_', ' ');
    }
    // Display is an alias (or matched via alias) → show canonical original.
    if (prompt && (looked?.matchedAlias || (displayKey && displayKey !== promptKey))) {
        return prompt;
    }
    return '';
}

/** Lookup + language-aware hover tip for chips / view tags. */
export async function lookupTagHoverTip(displayText) {
    const looked = await lookupPromptTag(displayText);
    return resolveTagHoverTip(displayText, looked);
}

export async function buildLookupMap(texts) {
    const map = new Map();
    const unique = [...new Set(texts.map((item) => String(item || '').trim()).filter(Boolean))];
    await Promise.all(unique.map(async (text) => {
        map.set(text, await lookupPromptTag(text));
    }));
    return map;
}

export async function classifyPromptValue(value, textbox) {
    let structure = parsePromptStructure(value);
    const pinRanges = textbox ? rehydratePinRanges(textbox, value) : [];
    structure = applyPinRangesToStructure(structure, pinRanges);
    const candidates = [];
    for (const node of structure) {
        if (node.type === 'segment') {
            candidates.push(node.text);
        } else if (node.type === 'weightGroup') {
            candidates.push(...node.members);
        }
    }
    const lookups = await buildLookupMap(candidates);
    const pins = textbox ? getPins(textbox) : new Set();
    const forced = new Set(
        structure.filter((node) => node.forcePinned).map((node) => pinKey(node.text))
    );
    return classifyPromptNodes(structure, {
        getLookup: (text) => lookups.get(text) || null,
        isPinned: (text) => pins.has(pinKey(text)) || forced.has(pinKey(text)),
    });
}

export async function serializePromptRaw(value, textbox = null) {
    const nodes = await classifyPromptValue(value, textbox);
    return serializePromptNodes(nodes);
}

export function pinPromptTagText(textbox, text) {
    const key = pinKey(text);
    if (!textbox || !key) {
        return false;
    }
    getPins(textbox).add(key);
    return true;
}

export function markSpecialTag(textbox, range) {
    if (!textbox || !range) {
        return false;
    }
    const { from, to, text } = trimRange(textbox.value, range.start, range.end);
    if (!text) {
        return false;
    }
    addPinRange(textbox, from, to, text);
    textbox.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
}

export function unmarkSpecialTag(textbox, range) {
    if (!textbox || !range) {
        return false;
    }
    const { from, to, text } = trimRange(textbox.value, range.start, range.end);
    if (!text) {
        return false;
    }
    const state = getPinState(textbox);
    const before = state.ranges.length + state.keys.size;
    removePinRange(textbox, from, to, text);
    // Also drop key-only pins matching the selection text.
    state.keys.delete(pinKey(text));
    state.ranges = state.ranges.filter((item) => item.key !== pinKey(text));
    const after = state.ranges.length + state.keys.size;
    if (after !== before) {
        textbox.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
    }
    return false;
}

// eslint-disable-next-line sonarjs/cognitive-complexity
export async function translateAtCaretOrSelection(textbox) {
    if (!textbox) {
        return false;
    }
    const value = textbox.value;
    const startPos = textbox.selectionStart;
    const endPos = textbox.selectionEnd;
    const pins = getPins(textbox);

    const pinRange = async (start, end) => {
        const trimmed = trimRange(value, start, end);
        if (!trimmed.text || /^__.*__$/.test(trimmed.text)) {
            return false;
        }
        const looked = await lookupPromptTag(trimmed.text);
        if (looked.prompt) {
            const canonical = looked.prompt.replaceAll('_', ' ');
            if (canonical !== trimmed.text) {
                updateTextboxValue(textbox, textbox.value, trimmed.from, trimmed.to, canonical);
                getPins(textbox).add(pinKey(canonical));
                return true;
            }
        }
        pins.add(pinKey(trimmed.text));
        return true;
    };

    if (startPos !== endPos) {
        const segments = [];
        let i = startPos;
        while (i < endPos) {
            if (value[i] === ',' || value[i] === '\n') {
                i += 1;
                continue;
            }
            let j = i;
            while (j < endPos && value[j] !== ',' && value[j] !== '\n') {
                j += 1;
            }
            segments.push([i, j]);
            i = j;
        }
        let changed = false;
        for (let index = segments.length - 1; index >= 0; index -= 1) {
            const [a, b] = segments[index];
            // Right-to-left so earlier edits do not shift later ranges.
            changed = (await pinRange(a, b)) || changed; // NOSONAR S9382
        }
        if (changed) {
            textbox.dispatchEvent(new Event('input', { bubbles: true }));
        }
        return changed;
    }

    const extracted = extractTargetText(value, startPos, endPos);
    if (!extracted?.targetText) {
        return false;
    }
    const did = await pinRange(extracted.start, extracted.end);
    if (did) {
        textbox.dispatchEvent(new Event('input', { bubbles: true }));
    }
    return did;
}

export async function lookupAliasAtCaret(textbox) {
    if (!textbox) {
        return '';
    }
    const extracted = extractTargetText(
        textbox.value,
        textbox.selectionStart,
        textbox.selectionEnd
    );
    const text = String(extracted?.targetText || '').trim();
    if (!text) {
        return '';
    }
    const looked = await lookupPromptTag(text);
    return looked.alias || '';
}

function copyTextareaMetrics(textarea, target) {
    const style = globalThis.getComputedStyle(textarea);
    const props = [
        'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
        'fontStyle', 'fontVariant', 'fontWeight', 'fontStretch', 'fontSize',
        'fontSizeAdjust', 'lineHeight', 'fontFamily', 'textAlign', 'textTransform',
        'textIndent', 'textDecoration', 'letterSpacing', 'wordSpacing',
        'tabSize', 'MozTabSize', 'whiteSpace', 'wordWrap', 'wordBreak', 'overflowWrap',
    ];
    for (const prop of props) {
        target.style[prop] = style[prop];
    }
    const borderLeft = Number.parseFloat(style.borderLeftWidth) || 0;
    const borderTop = Number.parseFloat(style.borderTopWidth) || 0;
    // clientWidth/Height exclude scrollbar + borders; match that padding box exactly.
    // Skip borders on the measure node and offset into the textarea padding edge.
    target.style.boxSizing = 'border-box';
    target.style.border = '0';
    target.style.width = `${textarea.clientWidth}px`;
    target.style.height = `${textarea.clientHeight}px`;
    target.style.position = 'absolute';
    target.style.visibility = 'hidden';
    target.style.pointerEvents = 'none';
    target.style.whiteSpace = 'pre-wrap';
    target.style.wordWrap = 'break-word';
    target.style.overflow = 'hidden';
    target.style.left = `${textarea.offsetLeft + borderLeft}px`;
    target.style.top = `${textarea.offsetTop + borderTop}px`;
    target.style.margin = '0';
}

function measureSpanRects(textarea, start, end) {
    const host = textarea.closest('.myTextbox-container-relative') || textarea.parentElement;
    if (!host) {
        return [];
    }
    let mirror = host.querySelector(':scope > .prompt-tag-measure');
    if (!mirror) {
        mirror = document.createElement('div');
        mirror.className = 'prompt-tag-measure';
        textarea.before(mirror);
    }
    copyTextareaMetrics(textarea, mirror);
    const value = textarea.value;
    const before = escapeHtml(value.slice(0, start));
    const mid = escapeHtml(value.slice(start, end));
    const after = escapeHtml(value.slice(end));
    mirror.innerHTML = `${before}<span class="prompt-tag-measure-mark">${mid || ' '}</span>${after}`;
    mirror.scrollTop = textarea.scrollTop;
    mirror.scrollLeft = textarea.scrollLeft;
    const mark = mirror.querySelector('.prompt-tag-measure-mark');
    if (!mark) {
        return [];
    }
    const hostRect = host.getBoundingClientRect();
    return [...mark.getClientRects()].map((rect) => ({
        left: rect.left - hostRect.left + host.scrollLeft,
        top: rect.top - hostRect.top + host.scrollTop,
        width: rect.width,
        height: rect.height,
    }));
}

/**
 * Remove [start,end) and only the following `,` (+ spaces) if present.
 * Keep any leading comma so neighboring tags stay separated.
 */
// eslint-disable-next-line sonarjs/cognitive-complexity
function tidyCommaAfter(value, start, end) {
    let to = end;
    if (to < value.length && value[to] === ',') {
        to += 1;
        while (to < value.length && value[to] === ' ') {
            to += 1;
        }
    } else if (to < value.length && /\s/.test(value[to])) {
        // Allow a single run of spaces then optional comma.
        let probe = to;
        while (probe < value.length && value[probe] === ' ') {
            probe += 1;
        }
        if (probe < value.length && value[probe] === ',') {
            to = probe + 1;
            while (to < value.length && value[to] === ' ') {
                to += 1;
            }
        }
    }
    let next = value.slice(0, start) + value.slice(to);
    next = next.replaceAll(/,\s*,/g, ', ');
    return next;
}

function closeFloatingEditor() {
    document.querySelectorAll('.prompt-tag-chip-editor').forEach((el) => el.remove());
}

function openChipEditor(textbox, node, onCommit) {
    closeFloatingEditor();
    const editor = document.createElement('div');
    editor.className = 'prompt-tag-chip-editor';
    const heading = document.createElement('div');
    heading.className = 'prompt-view-tags-editor-heading';
    heading.textContent = 'Edit tag';

    const textField = document.createElement('div');
    textField.className = 'prompt-view-tags-editor-field is-full';
    const textLabel = document.createElement('span');
    textLabel.textContent = 'Tag';
    const textInput = document.createElement('textarea');
    textInput.className = 'prompt-view-tags-editor-text';
    textInput.rows = node.type === 'weightGroup' ? 3 : 2;
    if (node.type === 'weightGroup') {
        textInput.value = (node.members || []).map((m) => m.text || m).join(', ');
    } else {
        textInput.value = node.text || '';
    }
    textField.append(textLabel, textInput);

    const weightHost = document.createElement('div');
    weightHost.className = 'prompt-tag-chip-edit-weight view-tag-edit-weight prompt-view-tags-editor-field is-full';

    const actions = document.createElement('div');
    actions.className = 'prompt-view-tags-editor-actions';
    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'is-primary';
    saveBtn.textContent = 'Apply';
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'is-secondary';
    cancelBtn.textContent = 'Cancel';
    actions.append(saveBtn, cancelBtn);

    editor.append(heading, textField, weightHost, actions);
    document.body.appendChild(editor);

    const initialWeight = node.type === 'weightGroup'
        ? Number(node.weight) || 1
        : 1;
    const weightCtrl = setupSlider(
        'prompt-tag-chip-edit-weight',
        'Weight',
        {
            min: 0,
            max: WEIGHT_UI_MAX,
            step: 0.05,
            defaultValue: Math.min(WEIGHT_UI_MAX, Math.max(0, initialWeight)),
            inline: true,
        },
        () => {}
    );

    const place = () => {
        const rect = textbox.getBoundingClientRect();
        editor.style.position = 'absolute';
        editor.style.zIndex = '10005';
        editor.style.left = `${Math.min(rect.left, globalThis.innerWidth - 320)}px`;
        editor.style.top = `${rect.bottom + 6 + globalThis.scrollY}px`;
        editor.style.width = '300px';
    };
    place();

    const cleanup = () => {
        document.removeEventListener('pointerdown', onDoc, true);
        editor.remove();
    };
    const onDoc = (event) => {
        if (editor.contains(event.target)) {
            return;
        }
        cleanup();
    };
    document.addEventListener('pointerdown', onDoc, true);
    cancelBtn.addEventListener('click', cleanup);
    saveBtn.addEventListener('click', () => {
        const rawText = textInput.value.trim();
        const weight = Number.parseFloat(weightCtrl?.getFloat?.() ?? weightCtrl?.getValue?.() ?? 1);
        cleanup();
        onCommit({ rawText, weight: Number.isFinite(weight) ? weight : 1 });
    });
}

let cachedPromptTagStyles = emptyPromptTagStyles();

const PROMPT_TEXT_SELECTORS = Object.freeze({
    common: '.myTextbox-prompt-common-textarea',
    positive: '.myTextbox-prompt-positive-textarea',
    positive_right: '.myTextbox-prompt-positive-right-textarea',
    negative: '.myTextbox-prompt-negative-textarea',
    exclude: '.myTextbox-prompt-exclude-textarea',
});

function applyPromptTextColorsToDom(textColors) {
    const root = document.documentElement;
    for (const key of PROMPT_TEXT_COLOR_KEYS) {
        const value = textColors?.[key];
        if (!value) {
            continue;
        }
        root.style.setProperty(`--prompt-text-${key.replaceAll('_', '-')}`, value);
        const el = document.querySelector(PROMPT_TEXT_SELECTORS[key]);
        if (el) {
            el.style.color = value;
        }
    }
    globalThis.promptPinnedBars?.refreshThemeColors?.();
}

function applyStylesToDocument(styles) {
    const packed = normalizePromptTagStyles(styles);
    cachedPromptTagStyles = packPromptTagStylesForDisk(packed);
    const theme = currentPromptTagTheme();
    const colors = theme === 'light' ? packed.colorsLight : packed.colorsDark;
    const textColors = theme === 'light' ? packed.textColorsLight : packed.textColorsDark;
    const root = document.documentElement;
    for (const [key, value] of Object.entries(colors)) {
        root.style.setProperty(`--prompt-tag-${key}`, value);
    }
    applyPromptTextColorsToDom(textColors);
}

/** Active prompt-box text color for chips / generate preview. */
export function getPromptTextColor(boxKey) {
    const packed = normalizePromptTagStyles(cachedPromptTagStyles);
    const map = currentPromptTagTheme() === 'light'
        ? packed.textColorsLight
        : packed.textColorsDark;
    return map?.[boxKey] || '';
}

/** Re-apply cached dark/light maps for the active theme (e.g. after theme toggle). */
export function applyPromptTagStylesForCurrentTheme() {
    applyStylesToDocument(cachedPromptTagStyles);
}

export async function loadAndApplyPromptTagStyles() {
    try {
        let styles;
        if (globalThis.inBrowser) {
            styles = await sendWebSocketMessage({ type: 'API', method: 'getPromptTagStyles', params: [] });
        } else if (globalThis.api?.getPromptTagStyles) {
            styles = await globalThis.api.getPromptTagStyles();
        }
        applyStylesToDocument(styles || emptyPromptTagStyles());
        return normalizePromptTagStyles(styles);
    } catch (error) {
        console.warn(CAT, 'styles load failed', error?.message || error);
        applyStylesToDocument(emptyPromptTagStyles());
        return emptyPromptTagStyles();
    }
}

export async function savePromptTagStyles(styles) {
    const toSave = packPromptTagStylesForDisk(styles);
    applyStylesToDocument(toSave);
    try {
        if (globalThis.inBrowser) {
            await sendWebSocketMessage({ type: 'API', method: 'savePromptTagStyles', params: [toSave] });
        } else if (globalThis.api?.savePromptTagStyles) {
            await globalThis.api.savePromptTagStyles(toSave);
        }
    } catch (error) {
        console.warn(CAT, 'styles save failed', error?.message || error);
    }
    return normalizePromptTagStyles(toSave);
}

function colorLabel(key) {
    const lang = globalThis.cachedFiles?.language?.[globalThis.globalSettings?.language] || {};
    return lang[`prompt_tag_color_${key}`] || key;
}

function textColorLabel(key) {
    const lang = globalThis.cachedFiles?.language?.[globalThis.globalSettings?.language] || {};
    return lang[`prompt_text_color_${key}`] || key;
}

function chunkKeys(keys, size) {
    const rows = [];
    for (let i = 0; i < keys.length; i += size) {
        rows.push(keys.slice(i, i + size));
    }
    return rows;
}

/**
 * Build a compact HTML table: equal-width labels + Dark/Light swatches per key.
 * @returns {{ table: HTMLTableElement, darkInputs: Map, lightInputs: Map }}
 */
function buildColorTable(keys, defaultsDark, defaultsLight, labelFn, columnsPerRow, group) {
    const lang = globalThis.cachedFiles?.language?.[globalThis.globalSettings?.language] || {};
    const table = document.createElement('table');
    table.className = 'system-settings-prompt-tag-styles-table';
    table.dataset.group = group;

    const tbody = document.createElement('tbody');
    const darkInputs = new Map();
    const lightInputs = new Map();

    for (const rowKeys of chunkKeys(keys, columnsPerRow)) {
        const tr = document.createElement('tr');
        for (let i = 0; i < columnsPerRow; i += 1) {
            const key = rowKeys[i];
            if (!key) {
                const emptyLabel = document.createElement('td');
                emptyLabel.className = 'is-label';
                const emptyDark = document.createElement('td');
                emptyDark.className = 'is-swatch';
                const emptyLight = document.createElement('td');
                emptyLight.className = 'is-swatch';
                tr.append(emptyLabel, emptyDark, emptyLight);
                continue;
            }

            const tdLabel = document.createElement('td');
            tdLabel.className = 'is-label';
            const name = document.createElement('span');
            name.className = 'system-settings-prompt-tag-color-name';
            name.dataset.colorKey = key;
            name.dataset.group = group;
            name.textContent = labelFn(key);
            tdLabel.appendChild(name);

            const tdDark = document.createElement('td');
            tdDark.className = 'is-swatch';
            const darkInput = document.createElement('input');
            darkInput.type = 'color';
            darkInput.value = defaultsDark[key];
            darkInput.dataset.colorKey = key;
            darkInput.dataset.theme = 'dark';
            darkInput.dataset.group = group;
            darkInput.title = lang.prompt_tag_styles_dark || 'Dark';
            darkInputs.set(key, darkInput);
            tdDark.appendChild(darkInput);

            const tdLight = document.createElement('td');
            tdLight.className = 'is-swatch';
            const lightInput = document.createElement('input');
            lightInput.type = 'color';
            lightInput.value = defaultsLight[key];
            lightInput.dataset.colorKey = key;
            lightInput.dataset.theme = 'light';
            lightInput.dataset.group = group;
            lightInput.title = lang.prompt_tag_styles_light || 'Light';
            lightInputs.set(key, lightInput);
            tdLight.appendChild(lightInput);

            tr.append(tdLabel, tdDark, tdLight);
        }
        tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    return { table, darkInputs, lightInputs };
}

/**
 * Tag chip + prompt text color controls (shared across settings profiles).
 */
export function setupPromptTagStylesSettings(containerSelector = '.system-settings-prompt-tag-styles') {
    const host = document.querySelector(containerSelector);
    if (!host || host.dataset.ready === '1') {
        return;
    }
    host.dataset.ready = '1';
    const lang = globalThis.cachedFiles?.language?.[globalThis.globalSettings?.language] || {};

    const title = document.createElement('div');
    title.className = 'system-settings-prompt-tag-styles-title';
    title.textContent = lang.prompt_tag_styles_title || 'Prompt Tag Colors';

    const hint = document.createElement('div');
    hint.className = 'system-settings-prompt-tag-styles-hint';
    hint.textContent = lang.prompt_tag_styles_hint
        || 'Independent dark / light palettes for chips and prompt text (all settings profiles).';

    const legend = document.createElement('div');
    legend.className = 'system-settings-prompt-tag-styles-legend';
    const legendDark = document.createElement('span');
    legendDark.dataset.themeLabel = 'dark';
    legendDark.textContent = lang.prompt_tag_styles_dark || 'Dark';
    const legendLight = document.createElement('span');
    legendLight.dataset.themeLabel = 'light';
    legendLight.textContent = lang.prompt_tag_styles_light || 'Light';
    legend.append(legendDark, legendLight);

    const tagHeading = document.createElement('div');
    tagHeading.className = 'system-settings-prompt-tag-styles-section';
    tagHeading.dataset.section = 'tag';
    tagHeading.textContent = lang.prompt_tag_styles_section_tag || 'Tag chip colors';

    const tagBuilt = buildColorTable(
        PROMPT_TAG_COLOR_KEYS,
        DEFAULT_PROMPT_TAG_COLORS_DARK,
        DEFAULT_PROMPT_TAG_COLORS_LIGHT,
        colorLabel,
        4,
        'tag'
    );

    const textHeading = document.createElement('div');
    textHeading.className = 'system-settings-prompt-tag-styles-section';
    textHeading.dataset.section = 'text';
    textHeading.textContent = lang.prompt_tag_styles_section_text || 'Prompt text colors';

    const textBuilt = buildColorTable(
        PROMPT_TEXT_COLOR_KEYS,
        DEFAULT_PROMPT_TEXT_COLORS_DARK,
        DEFAULT_PROMPT_TEXT_COLORS_LIGHT,
        textColorLabel,
        5,
        'text'
    );

    const actions = document.createElement('div');
    actions.className = 'system-settings-prompt-tag-styles-actions';
    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.textContent = lang.prompt_tag_styles_reset || 'Reset Colors';
    actions.appendChild(resetBtn);

    host.replaceChildren(
        title,
        hint,
        legend,
        tagHeading,
        tagBuilt.table,
        textHeading,
        textBuilt.table,
        actions
    );

    const applyToInputs = (styles) => {
        const packed = normalizePromptTagStyles(styles);
        for (const [key, input] of tagBuilt.darkInputs) {
            input.value = packed.colorsDark[key] || DEFAULT_PROMPT_TAG_COLORS_DARK[key];
        }
        for (const [key, input] of tagBuilt.lightInputs) {
            input.value = packed.colorsLight[key] || DEFAULT_PROMPT_TAG_COLORS_LIGHT[key];
        }
        for (const [key, input] of textBuilt.darkInputs) {
            input.value = packed.textColorsDark[key] || DEFAULT_PROMPT_TEXT_COLORS_DARK[key];
        }
        for (const [key, input] of textBuilt.lightInputs) {
            input.value = packed.textColorsLight[key] || DEFAULT_PROMPT_TEXT_COLORS_LIGHT[key];
        }
    };

    const persistFromInputs = () => {
        const colorsDark = {};
        const colorsLight = {};
        const textColorsDark = {};
        const textColorsLight = {};
        for (const [key, input] of tagBuilt.darkInputs) {
            colorsDark[key] = input.value;
        }
        for (const [key, input] of tagBuilt.lightInputs) {
            colorsLight[key] = input.value;
        }
        for (const [key, input] of textBuilt.darkInputs) {
            textColorsDark[key] = input.value;
        }
        for (const [key, input] of textBuilt.lightInputs) {
            textColorsLight[key] = input.value;
        }
        ignorePromise(savePromptTagStyles({
            colorsDark,
            colorsLight,
            textColorsDark,
            textColorsLight,
        }));
    };

    const allInputs = [
        ...tagBuilt.darkInputs.values(),
        ...tagBuilt.lightInputs.values(),
        ...textBuilt.darkInputs.values(),
        ...textBuilt.lightInputs.values(),
    ];
    for (const input of allInputs) {
        input.addEventListener('input', persistFromInputs);
        input.addEventListener('change', persistFromInputs);
    }
    resetBtn.addEventListener('click', () => {
        const fresh = emptyPromptTagStyles();
        applyToInputs(fresh);
        ignorePromise(savePromptTagStyles(fresh));
    });

    ignorePromise(loadAndApplyPromptTagStyles().then(applyToInputs));
}

/**
 * Promote current selection/token into the pinned chip bar for common/positive/positive_right.
 */
// eslint-disable-next-line sonarjs/cognitive-complexity
export async function pinSelectionAsTag(textbox) {
    const boxKey = boxKeyFromTextarea(textbox);
    if (!boxKey || !textbox) {
        return false;
    }
    const value = textbox.value;
    const extracted = extractTargetText(value, textbox.selectionStart, textbox.selectionEnd);
    const raw = String(extracted?.targetText || '').trim();
    if (!raw) {
        return false;
    }
    const { from, to, text } = trimRange(value, extracted.start, extracted.end);
    if (!text) {
        return false;
    }
    // <lora:...> and other <> prompt tokens are not extractable as tags.
    if (containsAngleBracketPromptToken(text)) {
        return false;
    }
    const looked = await lookupPromptTag(text);
    const resolved = resolvePinnedFromSelection(text, looked);
    if (!resolved?.text) {
        return false;
    }
    // Weight groups / unmatched wrappers often miss group — color from first member.
    if (resolved.group == null) {
        const first = String(resolved.text).split(',')[0].trim();
        if (first) {
            const memberLooked = first === text ? looked : await lookupPromptTag(first);
            if (memberLooked?.group != null) {
                resolved.group = memberLooked.group;
            }
            if (!resolved.alias && memberLooked?.alias) {
                resolved.alias = String(memberLooked.alias);
            }
        }
    }
    const next = tidyCommaAfter(textbox.value, from, to);
    textbox.value = next;
    const cursor = Math.min(from, next.length);
    textbox.setSelectionRange(cursor, cursor);
    const ok = globalThis.promptPinnedBars?.addPinned?.(boxKey, resolved);
    // Extract changes the caret neighbor token; do not open autocomplete for it.
    textbox.dataset.skipTagSuggest = '1';
    document.querySelectorAll('.suggestion-box').forEach((box) => {
        box.style.display = 'none';
        box.innerHTML = '';
    });
    textbox.dispatchEvent(new Event('input', { bubbles: true }));
    return Boolean(ok);
}

/**
 * Plain-text prompt boxes — no in-textarea chip / underlay recognition.
 * Tear down any leftover overlay DOM from earlier sessions.
 */
export function setupPromptTagMode(textbox) {
    if (!textbox) {
        return;
    }
    textbox.classList.remove('prompt-tag-mode-v2');
    delete textbox.dataset.promptTagMode;
    const host = textbox.closest('.myTextbox-container-relative') || textbox.parentElement;
    if (host) {
        host.classList.remove('prompt-tag-host');
        host.querySelectorAll(':scope > .prompt-tag-underlay, :scope > .prompt-tag-overlay, :scope > .prompt-tag-measure')
            .forEach((el) => el.remove());
    }
}

export function setupPromptTagModeAll(root = document) {
    const boxes = root.querySelectorAll?.(PROMPT_TEXTAREA_SELECTOR) || [];
    for (const textbox of boxes) {
        setupPromptTagMode(textbox);
    }
}

export async function readSerializedPrompt(component) {
    if (!component) {
        return '';
    }
    const raw = typeof component.getValue === 'function' ? component.getValue() : '';
    // Prefer the owning textarea when value matches; else component/live fallback.
    let textbox = component?.textarea || null;
    if (!textbox) {
        for (const node of document.querySelectorAll(PROMPT_TEXTAREA_SELECTOR)) {
            if (node.value === raw) {
                textbox = node;
                break;
            }
        }
    }
    return serializePromptRaw(raw, textbox || document.querySelector(PROMPT_TEXTAREA_SELECTOR));
}

export { PROMPT_TEXTAREA_SELECTOR };
