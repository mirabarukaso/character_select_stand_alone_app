export function formatGalleryDragFilename(date, seed = '0000') {
    const parts = [
        date.getFullYear(),
        String(date.getMonth() + 1).padStart(2, '0'),
        String(date.getDate()).padStart(2, '0'),
        String(date.getHours()).padStart(2, '0'),
        String(date.getMinutes()).padStart(2, '0'),
        String(date.getSeconds()).padStart(2, '0')
    ];
    return `${parts.slice(0, 3).join('-')}-${parts.slice(3).join('')}_${seed}.png`;
}

export function extractMetadataSeed(metadata) {
    const seedFromText = (text) => {
        const match = /\bSeed:[ \t]*(-?\d+)/i.exec(String(text));
        return match?.[1] ?? null;
    };
    const parameterSeed = seedFromText(metadata?.parameters);
    if (parameterSeed !== null) return parameterSeed;

    const candidates = [];
    const visited = new WeakSet();
    // eslint-disable-next-line sonarjs/cognitive-complexity
    const visit = (value, depth = 0) => {
        if (depth > 20 || value === null || typeof value !== 'object' || visited.has(value)) return;
        visited.add(value);
        for (const [key, child] of Object.entries(value)) {
            const normalizedKey = key.toLowerCase();
            if (['seed', 'noise_seed', 'seed_value'].includes(normalizedKey)) {
                const seed = typeof child === 'number' ? String(child) : String(child ?? '').trim();
                if (/^-?\d+$/.test(seed)) {
                    candidates.push({ key: normalizedKey, seed });
                }
            }
            if (child && typeof child === 'object') visit(child, depth + 1);
            else if (typeof child === 'string') {
                const textSeed = seedFromText(child);
                if (textSeed !== null) candidates.push({ key: normalizedKey, seed: textSeed });
            }
        }
    };
    visit(metadata);
    const priority = ['seed', 'noise_seed', 'seed_value'];
    candidates.sort((a, b) => priority.indexOf(a.key) - priority.indexOf(b.key));
    return candidates[0]?.seed ?? null;
}
