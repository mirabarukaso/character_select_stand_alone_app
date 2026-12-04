import { composePositiveForAi, readFixedSlotTag } from './generate.js';
import { composeRegionalForAi } from './generate_regional.js';

const SOURCE_IDS = ['brief', 'common', 'positive', 'positive_right', 'negative', 'character', 'full'];

function regionalOn() {
    return Boolean(globalThis.globalSettings?.regional_condition);
}

function activeCharacterSlots() {
    const store = globalThis.characterSlots;
    if (!store) {
        return [];
    }
    if (regionalOn()) {
        const regional = store.getRegional();
        return [...regional.left, ...regional.right];
    }
    return store.getNormal();
}

export function collectAiSource(source, brief, characterSlot) {
    const id = SOURCE_IDS.includes(source) ? source : 'brief';
    if (id === 'brief') {
        return { ok: Boolean(String(brief || '').trim()), text: String(brief || '').trim(), error: 'empty' };
    }
    if (id === 'common') {
        const text = String(globalThis.prompt?.common?.getValue?.() || '').trim();
        return { ok: Boolean(text), text, error: 'empty' };
    }
    if (id === 'positive') {
        const text = String(globalThis.prompt?.positive?.getValue?.() || '').trim();
        return { ok: Boolean(text), text, error: 'empty' };
    }
    if (id === 'positive_right') {
        const text = String(globalThis.prompt?.positive_right?.getValue?.() || '').trim();
        return { ok: Boolean(text), text, error: 'empty' };
    }
    if (id === 'negative') {
        const text = String(globalThis.prompt?.negative?.getValue?.() || '').trim();
        return { ok: Boolean(text), text, error: 'empty' };
    }
    if (id === 'character') {
        const slots = activeCharacterSlots();
        const index = Number.isInteger(characterSlot) ? characterSlot : 0;
        let side = 'normal';
        if (regionalOn()) {
            const leftLen = globalThis.characterSlots?.getRegional?.()?.left?.length || 0;
            side = index < leftLen ? 'left' : 'right';
        }
        const tag = readFixedSlotTag(slots[index], side);
        if (tag === null) return { ok: false, text: '', error: 'random' };
        const text = String(tag || '').trim();
        return { ok: Boolean(text), text, error: 'empty' };
    }

    if (regionalOn()) {
        const { left, right } = composeRegionalForAi();
        const text = `LEFT:\n${left || ''}\n\nRIGHT:\n${right || ''}`.trim();
        return { ok: Boolean(left || right), text, error: 'empty' };
    }
    const text = String(composePositiveForAi() || '').trim();
    return { ok: Boolean(text), text, error: 'empty' };
}
