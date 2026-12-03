/**
 * Strip one level of prompt escapes: \( → ( , \) → ) , \\ → \ .
 */
export function unescapePromptEscapes(text) {
    const source = String(text || '');
    let out = '';
    for (let i = 0; i < source.length; i += 1) {
        const ch = source[i];
        if (ch === '\\' && i + 1 < source.length) {
            out += source[i + 1];
            i += 1;
            continue;
        }
        out += ch;
    }
    return out;
}

/** Peel escapes until stable (fixes stacked \\\( from prior double-escaping). */
export function fullyUnescapePromptEscapes(text) {
    let prev = String(text || '');
    for (let n = 0; n < 32; n += 1) {
        const next = unescapePromptEscapes(prev);
        if (next === prev) {
            return next;
        }
        prev = next;
    }
    return prev;
}

/** Escape `\ ( )` for final prompt output (exactly one level). */
export function escapePromptSpecials(text) {
    return String(text || '').replaceAll(/[\\()]/g, String.raw`\$&`);
}

/**
 * Normalize to a single escape level: fully unescape, then escape once.
 * Idempotent: \( stays \(, ( becomes \(, \\\( collapses to \(.
 */
export function normalizePromptEscapes(text) {
    return escapePromptSpecials(fullyUnescapePromptEscapes(text));
}

function formatSuggestion(suggestion) {
    const withoutHeat = suggestion.replace(/\s\(\d+\)$/, '');

    // AS IS: wildcards like __my_special_tag__
    if (/^__.*__$/.test(withoutHeat)) {
        return withoutHeat;
    }

    // otherwise, format the suggestion
    if (withoutHeat.startsWith(':') || withoutHeat.endsWith(':')) {
        return withoutHeat;
    }

    let formatted = withoutHeat.replaceAll('_', ' ');
    // Users may already type \( \); never stack into \\\(
    formatted = normalizePromptEscapes(formatted);

    return formatted;
}

/**
 * Same adjustment autocomplete applies when inserting a tag into a prompt:
 * strip heat suffixes, keep wildcards / :N / N: / W:H ratios, colon→space,
 * underscore→space, escape `\ ( )` exactly once.
 */
export function formatTagForPrompt(promptText) {
    const raw = String(promptText || '').trim();
    if (!raw) {
        return '';
    }

    const promptMatch = /<b>(.*?)<\/b>/.exec(raw); // NOSONAR S8786
    if (promptMatch) {
        return formatSuggestion(promptMatch[1]);
    }
    // :3 or 3:
    if (raw.startsWith(':') || raw.endsWith(':')) {
        return raw;
    }
    // 1:1, 4:3, 16:9 ....
    if (/^\d+:\d+$/.test(raw)) {
        return raw;
    }
    // Other cases — first colon becomes a space, then escape specials.
    return formatSuggestion(raw.replace(':', ' '));
}
