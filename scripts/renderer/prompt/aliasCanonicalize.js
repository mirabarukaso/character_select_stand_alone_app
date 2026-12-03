import { parsePromptStructure } from './promptSerialize.js';
import { formatTagForPrompt } from './tagFormat.js';
import { lookupPromptTag } from './promptTagMode.js';

function normKey(text) {
    return String(text || '').trim().toLowerCase().replaceAll(/\s+/g, '_');
}

function shouldSkipToken(text) {
    const s = String(text || '').trim();
    if (!s) {
        return true;
    }
    if (/^<[^<>\r\n]+>$/.test(s)) {
        return true;
    }
    if (/^__.*__$/.test(s)) {
        return true;
    }
    if (/^\d+:\d+$/.test(s)) {
        return true;
    }
    if (s.startsWith(':') || s.endsWith(':')) {
        return true;
    }
    return false;
}

/**
 * Convert one leaf tag when it is an alias of a Danbooru / E621 prompt.
 * @returns {Promise<{ text: string, conversion: { from: string, to: string } | null }>}
 */
async function convertLeaf(rawLeaf) {
    const leaf = String(rawLeaf || '');
    const trimmed = leaf.trim();
    if (shouldSkipToken(trimmed)) {
        return { text: leaf, conversion: null };
    }

    const looked = await lookupPromptTag(trimmed);
    if (!looked?.prompt) {
        return { text: leaf, conversion: null };
    }

    const formatted = formatTagForPrompt(looked.prompt);
    if (!formatted) {
        return { text: leaf, conversion: null };
    }

    const sameCanonical = normKey(trimmed) === normKey(looked.prompt)
        || normKey(trimmed) === normKey(formatted);
    // Only rewrite when lookup says alias-match, or display differs from catalog prompt.
    if (!looked.matchedAlias && sameCanonical) {
        return { text: leaf, conversion: null };
    }
    if (trimmed === formatted) {
        return { text: leaf, conversion: null };
    }

    const start = leaf.indexOf(trimmed);
    const lead = start >= 0 ? leaf.slice(0, start) : '';
    const trail = start >= 0 ? leaf.slice(start + trimmed.length) : '';
    return {
        text: `${lead}${formatted}${trail}`,
        conversion: { from: trimmed, to: formatted },
    };
}

function dedupeConversions(list) {
    const seen = new Set();
    const out = [];
    for (const item of list) {
        if (!item?.from || !item?.to) {
            continue;
        }
        const key = `${normKey(item.from)}=>${normKey(item.to)}`;
        if (seen.has(key)) {
            continue;
        }
        seen.add(key);
        out.push(item);
    }
    return out;
}

/**
 * Walk prompt structure and rewrite alias leaves to catalog prompts.
 * No-op when setting `ptompt_textbox_alias_convert` is off.
 */
// eslint-disable-next-line sonarjs/cognitive-complexity
export async function canonicalizeAliasesInPrompt(text) {
    const enabled = Boolean(globalThis.globalSettings?.ptompt_textbox_alias_convert);
    const value = String(text || '');
    if (!enabled || !value.trim()) {
        return { text: value, conversions: [] };
    }

    const structure = parsePromptStructure(value);
    const conversions = [];
    let out = '';

    for (const node of structure) {
        if (node.type === 'weightGroup') {
            const members = [];
            for (const member of node.members || []) {
                const converted = await convertLeaf(member); // NOSONAR S9382 sequential leaf order
                members.push(converted.text);
                if (converted.conversion) {
                    conversions.push(converted.conversion);
                }
            }
            out += `(${members.join(', ')}:${node.weight})`;
            continue;
        }
        if (node.type === 'segment') {
            const converted = await convertLeaf(node.text); // NOSONAR S9382 sequential leaf order
            out += converted.text;
            if (converted.conversion) {
                conversions.push(converted.conversion);
            }
            continue;
        }
        out += node.text || '';
    }

    return { text: out, conversions: dedupeConversions(conversions) };
}

/** Apply the same from→to replacements inside a colored prompt string. */
export function applyAliasConversionsToColored(coloredText, conversions) {
    let out = String(coloredText || '');
    if (!conversions?.length || !out) {
        return out;
    }
    const sorted = [...conversions].sort((a, b) => String(b.from).length - String(a.from).length);
    for (const { from, to } of sorted) {
        if (!from || from === to) {
            continue;
        }
        out = out.split(from).join(to);
    }
    return out;
}

/** finalInfo block listing alias → original conversions. */
export function formatAliasConvertFinalInfo(conversions) {
    const list = dedupeConversions(conversions || []);
    if (!list.length) {
        return '';
    }
    const dark = globalThis.globalSettings?.css_style === 'dark';
    const color = dark ? 'Khaki' : 'DarkGoldenrod';
    let block = '\nAlias Convert:\n';
    for (const { from, to } of list) {
        block += `[color=${color}]${from}[/color] → ${to}\n`;
    }
    return `${block}\n`;
}

/**
 * Convert plain + colored prompts together; returns merged conversion list.
 */
export async function canonicalizePromptPair(plain, colored) {
    const result = await canonicalizeAliasesInPrompt(plain);
    return {
        plain: result.text,
        colored: applyAliasConversionsToColored(colored, result.conversions),
        conversions: result.conversions,
    };
}
