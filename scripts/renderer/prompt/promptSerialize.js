import { formatTagForPrompt } from './tagFormat.js';

export const WEIGHT_MAX = 10;
export const WEIGHT_UI_MAX = 3;

const TRAILING_PUNCT_RE = /[,.!?;:，。！？；：]\s*$/;

export const DAN_GROUPS = new Set([0, 1, 3, 4, 5]);
export const E621_GROUPS = new Set([7, 8, 9, 10, 11, 12, 14, 15]);
export const CHARACTER_GROUPS = new Set([4, 11]);
export const WILDCARD_GROUP = 255;

export function groupToShell(group) {
    const g = Number(group);
    if (g === WILDCARD_GROUP) {
        return null;
    }
    if (CHARACTER_GROUPS.has(g)) {
        return 'character';
    }
    if (DAN_GROUPS.has(g)) {
        return 'dan';
    }
    if (E621_GROUPS.has(g)) {
        return 'e621';
    }
    return 'special';
}

export function decorateSuggestionCategories(root) {
    if (!root?.querySelectorAll) {
        return;
    }
    const language = globalThis.globalSettings?.language;
    const L = globalThis.cachedFiles?.language?.[language] || {};
    for (const el of root.querySelectorAll('.tag-suggest-cat')) {
        const group = Number(el.getAttribute('data-group'));
        const colorKey = Number.isFinite(group) ? groupToColorKey(group) : 'special';
        const shell = Number.isFinite(group) ? groupToShell(group) : null;
        const label = group === WILDCARD_GROUP
            ? (L.tag_suggest_wildcard || 'Wildcard')
            : (L[`prompt_tag_color_${colorKey}`] || colorKey);
        el.textContent = label;
        el.classList.add(`color-${colorKey || 'special'}`);
        if (shell) {
            el.classList.add(`shell-${shell}`);
        }
    }
}

export function groupToColorKey(group) {
    switch (Number(group)) {
        case 0:
        case 7:
            return 'general';
        case 1:
        case 8:
            return 'artist';
        case 3:
        case 10:
            return 'copyright';
        case 4:
        case 11:
            return 'character';
        case 5:
        case 14:
            return 'meta';
        case 9:
            return 'contributor';
        case 12:
            return 'species';
        case 15:
            return 'lore';
        default:
            return 'special';
    }
}

export function splitTopLevelCommas(body) {
    const text = String(body || '');
    const parts = [];
    let depth = 0;
    let start = 0;
    for (let i = 0; i < text.length; i += 1) {
        const ch = text[i];
        if (ch === '(') {
            depth += 1;
        } else if (ch === ')') {
            depth = Math.max(0, depth - 1);
        } else if (ch === ',' && depth === 0) {
            parts.push(text.slice(start, i));
            start = i + 1;
        }
    }
    parts.push(text.slice(start));
    return parts.map((part) => part.trim()).filter(Boolean);
}

/**
 * Find weight groups ending in :w) with 0 < w <= WEIGHT_MAX.
 * Nested-paren aware; skips overlaps (keeps earlier/longer spans).
 */
// eslint-disable-next-line sonarjs/cognitive-complexity
export function findWeightGroups(value) {
    const text = String(value || '');
    const candidates = [];
    const re = /:(\d+(?:\.\d+)?)\s*\)/g;
    let match;
    while ((match = re.exec(text)) !== null) {
        const weight = Number.parseFloat(match[1]);
        if (!(weight > 0 && weight <= WEIGHT_MAX)) {
            continue;
        }
        const colonPos = match.index;
        const end = match.index + match[0].length;
        let depth = 0;
        let open = -1;
        for (let i = colonPos - 1; i >= 0; i -= 1) {
            const ch = text[i];
            if (ch === ')') {
                depth += 1;
            } else if (ch === '(') {
                if (depth === 0) {
                    open = i;
                    break;
                }
                depth -= 1;
            }
        }
        if (open < 0) {
            continue;
        }
        const body = text.slice(open + 1, colonPos);
        candidates.push({
            type: 'weightGroup',
            start: open,
            end,
            weight,
            body,
            members: splitTopLevelCommas(body),
            text: text.slice(open, end),
        });
    }
    candidates.sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start));
    const kept = [];
    for (const item of candidates) {
        if (kept.some((prev) => !(item.end <= prev.start || item.start >= prev.end))) {
            continue;
        }
        kept.push(item);
    }
    return kept;
}

function pushTextNode(nodes, value, start, end) {
    if (end <= start) {
        return;
    }
    nodes.push({
        type: 'text',
        start,
        end,
        text: value.slice(start, end),
    });
}

/**
 * Structural parse: weight groups + comma/newline segments.
 * Tag vs text classification is filled later via classifyPromptNodes.
 */
export function parsePromptStructure(value) {
    const text = String(value || '');
    const weights = findWeightGroups(text);
    const nodes = [];
    let cursor = 0;
    for (const group of weights) {
        if (group.start > cursor) {
            splitPlainRegion(text, cursor, group.start, nodes);
        }
        nodes.push(group);
        cursor = group.end;
    }
    if (cursor < text.length) {
        splitPlainRegion(text, cursor, text.length, nodes);
    }
    return nodes;
}

// eslint-disable-next-line sonarjs/cognitive-complexity
function splitPlainRegion(value, from, to, nodes) {
    let i = from;
    while (i < to) {
        if (value[i] === '\n') {
            nodes.push({ type: 'newline', start: i, end: i + 1, text: '\n' });
            i += 1;
            continue;
        }
        if (value[i] === ',') {
            nodes.push({ type: 'comma', start: i, end: i + 1, text: ',' });
            i += 1;
            continue;
        }
        let j = i + 1;
        while (j < to && value[j] !== ',' && value[j] !== '\n') {
            j += 1;
        }
        // Keep leading/trailing spaces inside the segment text for round-trip;
        // trimmed form used for classification.
        const raw = value.slice(i, j);
        const trimmed = raw.trim();
        if (!trimmed) {
            pushTextNode(nodes, value, i, j);
        } else {
            const lead = raw.length - raw.trimStart().length;
            const trail = raw.length - raw.trimEnd().length;
            if (lead) {
                pushTextNode(nodes, value, i, i + lead);
            }
            nodes.push({
                type: 'segment',
                start: i + lead,
                end: j - trail,
                text: value.slice(i + lead, j - trail),
            });
            if (trail) {
                pushTextNode(nodes, value, j - trail, j);
            }
        }
        i = j;
    }
}

export function isWildcardText(text) {
    return /^__.*__$/.test(String(text || '').trim());
}

/**
 * Classify structural nodes using lookup results and manual pins.
 * @param {object[]} nodes
 * @param {{ getLookup: (text: string) => {known, group, alias, prompt} | null, isPinned: (text: string) => boolean }} ctx
 */
export function classifyPromptNodes(nodes, ctx) {
    const getLookup = ctx?.getLookup || (() => null);
    const isPinned = ctx?.isPinned || (() => false);

    return nodes.map((node) => {
        if (node.type === 'weightGroup') {
            const members = node.members.map((member) => {
                const looked = getLookup(member);
                const pinned = isPinned(member);
                return {
                    text: member,
                    known: Boolean(looked?.known) || pinned,
                    pinned,
                    group: looked?.group,
                    alias: looked?.alias || '',
                    prompt: looked?.prompt || '',
                    shell: pinned && !looked?.known
                        ? 'special'
                        : groupToShell(looked?.group),
                    colorKey: pinned && !looked?.known
                        ? 'special'
                        : groupToColorKey(looked?.group),
                };
            });
            const appearance = members.find((m) => m.shell && m.shell !== 'special')
                || members.find((m) => m.shell)
                || { shell: 'special', colorKey: 'special' };
            return {
                ...node,
                members,
                shell: appearance.shell || 'special',
                colorKey: appearance.colorKey || 'special',
            };
        }
        if (node.type !== 'segment') {
            return node;
        }
        const text = node.text;
        if (isWildcardText(text)) {
            return { ...node, type: 'text', chip: false, wildcard: true };
        }
        const looked = getLookup(text);
        const pinned = isPinned(text);
        const known = Boolean(looked?.known);
        if (known && Number(looked.group) === WILDCARD_GROUP && !pinned) {
            return { ...node, type: 'text', chip: false, wildcard: true };
        }
        if (known || pinned) {
            return {
                ...node,
                type: 'tag',
                chip: true,
                known,
                pinned,
                group: looked?.group,
                alias: looked?.alias || '',
                prompt: looked?.prompt || '',
                shell: pinned && !known ? 'special' : groupToShell(looked?.group),
                colorKey: pinned && !known ? 'special' : groupToColorKey(looked?.group),
            };
        }
        return { ...node, type: 'text', chip: false };
    });
}

function endsWithPunctuation(text) {
    return TRAILING_PUNCT_RE.test(String(text || ''));
}

function serializeMember(text) {
    return formatTagForPrompt(String(text || '').trim());
}

function serializeWeightGroup(node) {
    const members = (node.members || [])
        .map((member) => serializeMember(typeof member === 'string' ? member : member.text))
        .filter(Boolean);
    if (members.length === 0) {
        return '';
    }
    const weight = Number(node.weight);
    const body = members.join(', ');
    if (Number.isFinite(weight) && weight !== 1) {
        return `(${body}:${weight})`;
    }
    return body;
}

function needsCommaBeforeChip(out) {
    if (!out || out.endsWith('\n')) {
        return false;
    }
    if (/,\s*$/.test(out)) {
        return false;
    }
    return !endsWithPunctuation(out);
}

function appendChipPiece(out, piece) {
    if (!piece) {
        return out;
    }
    if (needsCommaBeforeChip(out)) {
        return `${out.trimEnd()}, ${piece}`;
    }
    return out + piece;
}

/**
 * Serialize classified AST to final prompt string.
 * Structural commas between tags are dropped and re-inserted as `, `
 * via the text-punctuation heuristic.
 */
// eslint-disable-next-line sonarjs/cognitive-complexity
export function serializePromptNodes(nodes) {
    let out = '';
    for (let index = 0; index < nodes.length; index += 1) {
        const node = nodes[index];
        if (node.type === 'newline') {
            out += '\n';
            continue;
        }
        if (node.type === 'comma') {
            // Chip↔chip commas are rebuilt by appendChipPiece; otherwise keep `,`.
            let left = null;
            let right = null;
            for (let i = index - 1; i >= 0; i -= 1) {
                if (nodes[i].type === 'comma') {
                    continue;
                }
                left = nodes[i];
                break;
            }
            for (let i = index + 1; i < nodes.length; i += 1) {
                if (nodes[i].type === 'comma') {
                    continue;
                }
                right = nodes[i];
                break;
            }
            const leftChip = left && (left.type === 'tag' || left.type === 'weightGroup');
            const rightChip = right && (right.type === 'tag' || right.type === 'weightGroup');
            if (leftChip && rightChip) {
                continue;
            }
            if (!out.endsWith('\n') && !/,\s*$/.test(out)) {
                out += ',';
            }
            continue;
        }
        if (node.type === 'weightGroup') {
            out = appendChipPiece(out, serializeWeightGroup(node));
            continue;
        }
        if (node.type === 'tag') {
            out = appendChipPiece(out, serializeMember(node.text));
            continue;
        }
        const raw = node.text || '';
        if (!raw) {
            continue;
        }
        out += raw;
    }
    return out;
}

/**
 * Sync serialize helper used when lookup map is already ready.
 */
export function serializePromptTextSync(value, ctx) {
    const structure = parsePromptStructure(value);
    const classified = classifyPromptNodes(structure, ctx || {});
    return serializePromptNodes(classified);
}

/**
 * Generate-time serialize without async lookup: every comma/newline segment is
 * treated as a tag token for formatting; free-prose segments without commas
 * still pass through formatTagForPrompt harmlessly.
 */
export function serializePromptTextFast(value) {
    const structure = parsePromptStructure(value);
    const normalized = structure.map((node) => {
        if (node.type === 'segment') {
            return { ...node, type: 'tag', text: node.text };
        }
        if (node.type === 'weightGroup') {
            return {
                ...node,
                members: (node.members || []).map((text) => ({ text })),
            };
        }
        return node;
    });
    return serializePromptNodes(normalized);
}
