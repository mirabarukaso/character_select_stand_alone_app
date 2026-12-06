import { attachEditorAutocomplete } from './myPromptPinnedTagBar.js';
import { setupSlider } from './mySlider.js';
import { setupCheckbox } from './myCheckbox.js';
import { addFavorites, delFavorites } from './favoriteCharacters.js';
import { decodeThumb } from '../customThumbGallery.js';
import { sendWebSocketMessage } from '../../webserver/front/wsRequest.js';
import { showDialog } from './myDialog.js';
import { applyOcCatalog } from '../prompt/ocUser.js';
import { ocPromptIsCustom, ocSlotRawPrompt } from '../prompt/characterSlots.js';

const CAT = '[CharacterChipBar]';

function lang() {
    const language = globalThis.globalSettings?.language;
    return globalThis.cachedFiles?.language?.[language] || {};
}

function slotEditText(slot) {
    if (slot?.type !== 'character') {
        return slotLabel(slot);
    }
    const tag = globalThis.cachedFiles?.characterList?.[slot.key] || slot.key || '';
    if (!globalThis.globalSettings?.tag_assist) {
        return tag;
    }
    const assist = String(globalThis.cachedFiles?.tagAssist?.[tag] || '').trim().replace(/,\s*$/, '');
    return assist ? `${tag}, ${assist}` : tag;
}

function slotLabel(slot) {
    const L = lang();
    if (!slot) {
        return '';
    }
    if (slot.type === 'random_all') {
        return L.character_random_all || 'Random All';
    }
    if (slot.type === 'random_fav') {
        return L.character_random_fav || 'Random Fav';
    }
    if (slot.type === 'random_oc_all') {
        return L.character_oc_random_all || 'Random OC';
    }
    if (slot.type === 'random_oc_fav') {
        return L.character_oc_random_fav || 'Random Fav OC';
    }
    if (slot.type === 'oc') {
        return slot.key;
    }
    const tag = globalThis.cachedFiles?.characterList?.[slot.key];
    if (globalThis.globalSettings?.language === 'en-US') {
        return tag || slot.key;
    }
    return slot.key;
}

const FAV_HOLD_MS = 3000;

function createHoldFavoriteStar(slot, L) {
    const favored = Boolean(favoriteHit(slot));
    const star = document.createElement('span');
    star.className = `prompt-character-chip-star${favored ? ' is-on' : ''}`;
    star.title = L.character_fav_hold || 'Hold for 3 seconds';
    const ring = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    ring.setAttribute('class', 'prompt-character-chip-star-ring');
    ring.setAttribute('viewBox', '0 0 24 24');
    ring.setAttribute('aria-hidden', 'true');
    const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    circle.setAttribute('cx', '12');
    circle.setAttribute('cy', '12');
    circle.setAttribute('r', '9');
    ring.appendChild(circle);
    const mark = document.createElement('span');
    mark.className = 'prompt-character-chip-star-mark';
    mark.textContent = favored ? '✨' : '☆';
    star.append(ring, mark);

    const radius = 9;
    const circ = 2 * Math.PI * radius;
    circle.style.strokeDasharray = String(circ);
    circle.style.strokeDashoffset = String(circ);

    let timer = 0;
    let raf = 0;
    let start = 0;
    let committed = false;

    const paint = (progress) => {
        circle.style.strokeDashoffset = String(circ * (1 - Math.max(0, Math.min(1, progress))));
    };
    const stopMotion = () => {
        if (timer) {
            clearTimeout(timer);
            timer = 0;
        }
        if (raf) {
            cancelAnimationFrame(raf);
            raf = 0;
        }
        star.classList.remove('is-holding');
        paint(0);
    };
    const commit = () => {
        if (committed) {
            return;
        }
        committed = true;
        const hit = favoriteHit(slot);
        if (hit) {
            delFavorites(hit);
            star.classList.remove('is-on');
            mark.textContent = '☆';
        } else {
            addFavorites(slot.key);
            star.classList.add('is-on');
            mark.textContent = '✨';
        }
        paint(1);
    };
    const tick = (now) => {
        paint((now - start) / FAV_HOLD_MS);
        if (!committed) {
            raf = requestAnimationFrame(tick);
        }
    };
    const swallow = (event) => {
        event.preventDefault();
        event.stopPropagation();
    };

    star.addEventListener('pointerdown', (event) => {
        if (event.button !== 0) {
            return;
        }
        swallow(event);
        stopMotion();
        committed = false;
        star.classList.add('is-holding');
        start = performance.now();
        raf = requestAnimationFrame(tick);
        timer = setTimeout(() => {
            timer = 0;
            commit();
        }, FAV_HOLD_MS);
        try {
            star.setPointerCapture(event.pointerId);
        } catch {
            // Pointer capture is optional; the hold timer still runs.
        }
    });
    star.addEventListener('pointerup', (event) => {
        swallow(event);
        const done = committed;
        if (timer) {
            stopMotion();
        } else {
            star.classList.remove('is-holding');
        }
        if (done) {
            setTimeout(() => globalThis.characterChipBar?.refresh?.(), 0);
        }
    });
    star.addEventListener('pointercancel', () => {
        if (!committed) {
            stopMotion();
        }
    });
    star.addEventListener('click', swallow);
    star.addEventListener('dragstart', swallow);
    return star;
}

function syncOcEditedMark(chip, slot) {
    const existing = chip.querySelector('.prompt-character-chip-edited');
    if (!ocPromptIsCustom(slot)) {
        existing?.remove();
        chip.classList.remove('is-oc-modified');
        return;
    }
    chip.classList.add('is-oc-modified');
    if (existing) {
        return;
    }
    const mark = document.createElement('span');
    mark.className = 'prompt-character-chip-edited';
    mark.textContent = lang().character_oc_modified_mark || '*';
    mark.title = lang().character_oc_modified || 'Prompt modified';
    const remove = chip.querySelector('.prompt-view-tag-chip-x');
    if (remove) {
        remove.before(mark);
    } else {
        chip.appendChild(mark);
    }
}

function chipText(slot) {
    const base = slotLabel(slot);
    const weight = Number.parseFloat(slot?.weight);
    if (Number.isFinite(weight) && weight !== 1) {
        return `${base}：${weight}`;
    }
    return base;
}

function favoriteNames() {
    const list = Array.isArray(globalThis.globalSettings?.fav_characters)
        ? globalThis.globalSettings.fav_characters
        : [];
    return new Set(list.map((item) => String(item ?? '').trim().toLowerCase()).filter(Boolean));
}

function favoriteHit(slot) {
    if (!slot || (slot.type !== 'character' && slot.type !== 'oc')) {
        return '';
    }
    const names = favoriteNames();
    if (names.has(String(slot.key).toLowerCase())) {
        return slot.key;
    }
    if (slot.type === 'character') {
        const tag = String(globalThis.cachedFiles?.characterList?.[slot.key] || '');
        if (tag && names.has(tag.toLowerCase())) {
            return tag;
        }
    }
    return '';
}

function updateFavoriteOption(row, favored) {
    row.classList.toggle('is-favorite', favored);
    const star = row.querySelector('.prompt-character-option-star');
    if (!star) {
        return;
    }
    star.classList.toggle('is-on', favored);
    star.textContent = favored ? '✨' : '☆';
    star.title = favored
        ? (lang().character_fav_remove || 'Remove from favorites')
        : (lang().character_fav_add || 'Add to favorites');
}

function positionFloating(el, anchorRect, { fixed = false, width = 0 } = {}) {
    const gap = 6;
    const panelWidth = width || Math.min(440, Math.max(320, anchorRect.width));
    el.style.width = `${panelWidth}px`;
    const scrollX = fixed ? 0 : globalThis.scrollX;
    const scrollY = fixed ? 0 : globalThis.scrollY;
    let left = anchorRect.left + scrollX;
    if (anchorRect.left + panelWidth > globalThis.innerWidth - 8) {
        left = Math.max(8, globalThis.innerWidth - panelWidth - 8) + scrollX;
    }
    el.style.left = `${left}px`;
    el.style.right = 'auto';
    const below = globalThis.innerHeight - anchorRect.bottom;
    if (below < 220 && anchorRect.top > below) {
        el.style.top = 'auto';
        el.style.bottom = `${globalThis.innerHeight - anchorRect.top + gap}px`;
    } else {
        el.style.bottom = 'auto';
        el.style.top = `${anchorRect.bottom + scrollY + gap}px`;
    }
}

// eslint-disable-next-line sonarjs/cognitive-complexity
function placeHoverPanel(panel, anchorRect, beside) {
    const margin = 8;
    const gap = 8;
    panel.style.width = 'max-content';
    panel.style.maxWidth = `min(384px, ${globalThis.innerWidth - margin * 2}px)`;
    const width = Math.min(panel.offsetWidth || 180, globalThis.innerWidth - margin * 2);
    const picker = beside ? document.querySelector('.prompt-view-tags-picker') : null;
    const avoid = picker?.isConnected ? picker.getBoundingClientRect() : null;
    const topLimit = avoid ? avoid.top + margin : margin;
    const bottomLimit = avoid ? avoid.bottom - margin : globalThis.innerHeight - margin;
    const availableHeight = Math.max(0, bottomLimit - topLimit);
    panel.style.maxHeight = avoid ? `${availableHeight}px` : '';
    const height = Math.min(panel.offsetHeight || 160, availableHeight);
    let left = anchorRect.left;
    let top = beside ? anchorRect.top : anchorRect.bottom + gap;
    if (avoid) {
        const rightOf = avoid.right + gap;
        const leftOf = avoid.left - width - gap;
        const fitsRight = rightOf + width <= globalThis.innerWidth - margin;
        const fitsLeft = leftOf >= margin;
        if (fitsRight && (!fitsLeft || avoid.left < globalThis.innerWidth * 0.45)) {
            left = rightOf;
        } else if (fitsLeft) {
            left = leftOf;
        } else {
            left = Math.max(margin, globalThis.innerWidth - margin - width);
        }
    } else if (beside) {
        left = anchorRect.left - width - gap;
        if (left < margin) {
            left = anchorRect.right + gap;
        }
    }
    if (left < margin) {
        left = margin;
    }
    if (left + width > globalThis.innerWidth - margin) {
        left = Math.max(margin, globalThis.innerWidth - margin - width);
    }
    top = Math.max(topLimit, Math.min(top, bottomLimit - height));
    panel.style.left = `${left}px`;
    panel.style.top = `${top}px`;
    panel.style.right = 'auto';
    panel.style.bottom = 'auto';
}

let selected = null;
let hoverToken = 0;
let hideHoverTimer = 0;

function cancelScheduledHide() {
    if (hideHoverTimer) {
        clearTimeout(hideHoverTimer);
        hideHoverTimer = 0;
    }
}

function scheduleHideHover() {
    cancelScheduledHide();
    hideHoverTimer = setTimeout(() => {
        hideHoverTimer = 0;
        hideHover();
    }, 60);
}

function keepListPreview(node) {
    if (!(node instanceof Element) || node.closest('.prompt-character-option[data-random-option]')) {
        return false;
    }
    return Boolean(node.closest('.prompt-view-tags-list, #prompt-character-hover'));
}

function ensureHover() {
    let panel = document.getElementById('prompt-character-hover');
    if (panel) {
        return panel;
    }
    panel = document.createElement('div');
    panel.id = 'prompt-character-hover';
    panel.className = 'prompt-character-hover';
    panel.hidden = true;
    panel.addEventListener('pointerleave', (event) => {
        if (keepListPreview(event.relatedTarget)) {
            return;
        }
        scheduleHideHover();
    });
    document.body.appendChild(panel);
    return panel;
}

function hideHover() {
    cancelScheduledHide();
    hoverToken += 1;
    const panel = document.getElementById('prompt-character-hover');
    if (panel) {
        panel.hidden = true;
    }
}

function hoverParts(panel) {
    let title = panel.querySelector('.prompt-character-hover-title');
    if (!title) {
        panel.replaceChildren();
        title = document.createElement('div');
        title.className = 'prompt-character-hover-title';
        const img = document.createElement('img');
        img.className = 'prompt-character-hover-thumb';
        img.alt = '';
        img.hidden = true;
        const prompt = document.createElement('div');
        prompt.className = 'prompt-character-hover-prompt';
        const assist = document.createElement('div');
        assist.className = 'prompt-character-hover-assist';
        assist.hidden = true;
        panel.append(title, img, prompt, assist);
    }
    return {
        title,
        img: panel.querySelector('.prompt-character-hover-thumb'),
        prompt: panel.querySelector('.prompt-character-hover-prompt'),
        assist: panel.querySelector('.prompt-character-hover-assist'),
    };
}

function placeChipPreview(panel, anchorRect) {
    const margin = 8;
    const gap = 6;
    panel.style.width = 'max-content';
    panel.style.maxWidth = '230px';
    panel.style.maxHeight = '';
    const width = Math.min(panel.offsetWidth || 120, 230);
    const height = Math.min(panel.offsetHeight || 120, 230);
    let left = anchorRect.left;
    let top = anchorRect.top - height - gap;
    if (top < margin) {
        top = anchorRect.bottom + gap;
    }
    if (left + width > globalThis.innerWidth - margin) {
        left = globalThis.innerWidth - margin - width;
    }
    if (left < margin) {
        left = margin;
    }
    if (top + height > globalThis.innerHeight - margin) {
        top = Math.max(margin, globalThis.innerHeight - margin - height);
    }
    panel.style.left = `${left}px`;
    panel.style.top = `${top}px`;
    panel.style.right = 'auto';
    panel.style.bottom = 'auto';
}

// eslint-disable-next-line sonarjs/cognitive-complexity
async function showHover(anchor, slot, { beside = false, compact = false, side } = {}) {
    if (!slot || slot.type === 'random_all' || slot.type === 'random_fav') {
        hideHover();
        return;
    }
    cancelScheduledHide();
    const token = ++hoverToken;
    const panel = ensureHover();
    panel.hidden = false;
    panel.classList.toggle('is-compact', compact);
    const parts = hoverParts(panel);
    parts.title.hidden = compact;
    parts.prompt.hidden = compact;
    parts.assist.hidden = compact;
    if (!compact) {
        parts.title.textContent = slotLabel(slot);
    }
    const place = () => {
        if (token !== hoverToken) {
            return;
        }
        if (!anchor.isConnected) {
            hideHover();
            return;
        }
        const rect = anchor.getBoundingClientRect();
        if (compact) {
            placeChipPreview(panel, rect);
        } else {
            placeHoverPanel(panel, rect, beside);
        }
    };

    if (slot.type === 'character') {
        const thumb = await decodeThumb(slot.key);
        if (token !== hoverToken) {
            return;
        }
        if (thumb) {
            if (parts.img.getAttribute('src') !== thumb) {
                const preload = new Image();
                preload.onload = () => {
                    if (token !== hoverToken) {
                        return;
                    }
                    parts.img.src = thumb;
                    parts.img.hidden = false;
                    place();
                };
                preload.src = thumb;
            } else {
                parts.img.hidden = false;
            }
        } else if (compact) {
            panel.hidden = true;
            return;
        } else {
            parts.img.hidden = true;
            parts.img.removeAttribute('src');
        }
        if (compact) {
            place();
            return;
        }
        parts.prompt.textContent = globalThis.cachedFiles?.characterList?.[slot.key] || '';
        const tag = globalThis.cachedFiles?.characterList?.[slot.key];
        const assist = tag ? globalThis.cachedFiles?.tagAssist?.[tag] : '';
        if (globalThis.globalSettings?.tag_assist && assist) {
            parts.assist.hidden = false;
            parts.assist.textContent = `${lang().character_tag_assist || 'Tag assist'}: ${assist}`;
        } else {
            parts.assist.hidden = true;
            parts.assist.textContent = '';
        }
        place();
        return;
    }

    if (compact) {
        panel.hidden = true;
        return;
    }
    parts.img.hidden = true;
    parts.img.removeAttribute('src');
    const raw = ocSlotRawPrompt(slot, side);
    const marker = '___NEGATIVE_PROMPT___:';
    const at = raw.toLowerCase().indexOf(marker.toLowerCase());
    const positive = at === -1 ? raw : raw.slice(0, at);
    const negative = at === -1 ? '' : raw.slice(at + marker.length).trim();
    parts.prompt.textContent = positive.trim() || (lang().character_hover_empty || '');
    if (negative) {
        parts.assist.hidden = false;
        parts.assist.textContent = `${lang().character_negative || 'Negative'}: ${negative}`;
    } else {
        parts.assist.hidden = true;
        parts.assist.textContent = '';
    }
    place();
}

async function persistOcUser(next) {
    let result;
    if (globalThis.inBrowser) {
        result = await sendWebSocketMessage({ type: 'API', method: 'saveOcUser', params: [next] });
    } else if (globalThis.api?.saveOcUser) {
        result = await globalThis.api.saveOcUser(next);
    }
    if (result?.ok && result.catalog) {
        applyOcCatalog(globalThis.cachedFiles?.ocListBuiltin, result.catalog);
        globalThis.characterChipBar?.refresh?.();
    }
    return result;
}

function reasonText(reason) {
    const L = lang();
    if (reason === 'oc') {
        return L.character_oc_limit || 'Only one OC is allowed here';
    }
    if (reason === 'full') {
        return L.character_slot_full || 'Character slots are full';
    }
    return '';
}

function alphaKey(text) {
    const ch = String(text || '').trim().charAt(0).toUpperCase();
    if (ch >= 'A' && ch <= 'Z') {
        return ch;
    }
    if (ch >= '0' && ch <= '9') {
        return '#';
    }
    return ch || '#';
}

function bindListPreviewHide(listEl) {
    if (listEl._previewHideBound) {
        return;
    }
    listEl._previewHideBound = true;
    listEl.addEventListener('pointerleave', (event) => {
        if (keepListPreview(event.relatedTarget)) {
            return;
        }
        scheduleHideHover();
    });
}

function readDragPayload(event) {
    const raw = event.dataTransfer?.getData('text/plain') || '';
    if (!raw.startsWith('character-slot:')) {
        return null;
    }
    const [, fromSide, fromIndex] = raw.split(':');
    return { fromSide, fromIndex: Number(fromIndex) };
}

export function setupCharacterChipBar() {
    const viewHost = document.querySelector('.prompt-view-tags-host')
        || document.querySelector('.prompt-view-tags');
    const positive = document.querySelector('.prompt-positive');
    if (!viewHost || !positive) {
        console.error(CAT, 'Prompt hosts missing');
        return null;
    }

    const mirrorAnchor = document.querySelector('.character-mirror-toggle');
    let mirrorPinned = false;
    let mirrorHideTimer = 0;
    const mirrorPanel = document.createElement('div');
    mirrorPanel.id = 'character-mirror-panel';
    mirrorPanel.className = 'character-mirror-panel';
    mirrorPanel.hidden = true;
    mirrorPanel.setAttribute('role', 'region');
    mirrorPanel.setAttribute('aria-label', lang().character_mirror_title || 'Character Mirror');
    mirrorPanel.dataset.layoutNoEmptyDrag = 'true';
    if (mirrorAnchor) {
        document.body.appendChild(mirrorPanel);
    } else {
        console.warn(CAT, 'Character mirror anchor missing');
    }

    const mirrorCheckbox = mirrorAnchor
        ? setupCheckbox(
            'character-mirror-toggle',
            lang().picker_page_character || 'Characters',
            false,
            true,
            (checked) => {
                mirrorPinned = checked;
                if (checked) {
                    openMirrorMenu();
                } else {
                    scheduleMirrorHide();
                }
            }
        )
        : null;
    const mirrorInput = mirrorAnchor?.querySelector('.myCheckbox-character-mirror-toggle-input');
    mirrorInput?.setAttribute('aria-label', lang().picker_page_character || 'Characters');
    mirrorInput?.setAttribute('aria-controls', mirrorPanel.id);
    mirrorInput?.setAttribute('aria-expanded', 'false');
    mirrorAnchor?.setAttribute('data-layout-no-empty-drag', 'true');

    const row = document.createElement('div');
    row.className = 'prompt-character-row';
    row.dataset.layoutNoEmptyDrag = 'true';
    viewHost.after(row);

    const normalHost = document.createElement('div');
    normalHost.className = 'prompt-character-inline';
    normalHost.dataset.side = 'normal';
    normalHost.dataset.layoutNoEmptyDrag = 'true';
    row.appendChild(normalHost);

    const leftHost = document.createElement('div');
    leftHost.className = 'prompt-character-side';
    leftHost.dataset.side = 'left';
    leftHost.dataset.layoutNoEmptyDrag = 'true';

    const rightHost = document.createElement('div');
    rightHost.className = 'prompt-character-side';
    rightHost.dataset.side = 'right';
    rightHost.dataset.layoutNoEmptyDrag = 'true';

    let dragSide = '';
    let ocLetter = '';

    let picker = null;
    let editor = null;

    function dismiss() {
        hideHover();
        if (picker?._onDoc) {
            document.removeEventListener('pointerdown', picker._onDoc, true);
        }
        if (editor?._onDoc) {
            document.removeEventListener('pointerdown', editor._onDoc, true);
        }
        editor?._autocomplete?.dispose?.();
        picker?.remove();
        editor?.remove();
        picker = null;
        editor = null;
    }

    function characterChipCopies(side, index) {
        return document.querySelectorAll(
            `.prompt-view-tag-chip.is-character[data-slot-side="${side}"][data-slot-index="${index}"]`
        );
    }

    function openWeight(side, index, anchor) {
        const slotKey = `${side}:${index}`;
        if (editor?.isConnected && editor._slotKey === slotKey) {
            dismiss();
            return;
        }
        dismiss();
        const slots = globalThis.characterSlots?.slotsFor(side) || [];
        const slot = slots[index];
        if (!slot) {
            return;
        }
        selected = { side, index };
        const panel = document.createElement('div');
        panel.className = 'prompt-view-tags-editor';
        panel._slotKey = slotKey;
        panel._characterMirrorAnchor = Boolean(anchor.closest('.character-mirror-panel'));
        editor = panel;
        const heading = document.createElement('div');
        heading.className = 'prompt-view-tags-editor-heading';
        heading.textContent = lang().character_weight_title || 'Edit character';
        const isOc = slot.type === 'oc';
        const current = document.createElement('div');
        current.className = 'prompt-view-tags-editor-current';
        current.textContent = slotEditText(slot);
        const enableHost = document.createElement('div');
        enableHost.className = 'view-tag-edit-enable character-chip-edit-enable prompt-view-tags-editor-field is-full';
        const weightHost = document.createElement('div');
        weightHost.className = 'character-chip-edit-weight prompt-view-tags-editor-field is-full';
        let ocInput = null;
        if (isOc) {
            ocInput = document.createElement('textarea');
            ocInput.className = 'character-chip-oc-prompt';
            ocInput.rows = 6;
            ocInput.value = ocSlotRawPrompt(slot, side);
            ocInput.placeholder = lang().character_oc_prompt || 'Prompt';
            const hint = document.createElement('div');
            hint.className = 'prompt-view-tags-editor-hint';
            hint.textContent = lang().character_oc_apply_only || 'Applies to this slot only. Not saved to the OC list.';
            panel.append(heading, ocInput, hint, enableHost, weightHost);
        } else {
            panel.append(heading, current, enableHost, weightHost);
        }
        document.body.appendChild(panel);
        if (ocInput) {
            ocInput.addEventListener('input', () => {
                globalThis.characterSlots?.setOcPrompt(side, index, ocInput.value);
                const live = globalThis.characterSlots?.slotsFor(side)?.[index];
                if (live) {
                    for (const chip of characterChipCopies(side, index)) {
                        syncOcEditedMark(chip, live);
                    }
                }
            });
            panel._autocomplete = attachEditorAutocomplete(ocInput, panel);
        }
        setupCheckbox(
            'character-chip-edit-enable',
            lang().view_tag_enabled || 'Enable',
            slot.enabled !== false,
            true,
            (checked) => {
                globalThis.characterSlots?.setEnabled(side, index, checked);
                for (const chip of characterChipCopies(side, index)) {
                    chip.classList.toggle('is-disabled', checked === false);
                }
            }
        );
        setupSlider(
            'character-chip-edit-weight',
            lang().view_tag_weight || 'Weight',
            { min: 0.1, max: 2, step: 0.1, defaultValue: slot.weight ?? 1, inline: true },
            (value) => {
                globalThis.characterSlots?.setWeight(side, index, value);
                const live = globalThis.characterSlots?.slotsFor(side)?.[index];
                if (live) {
                    for (const chip of characterChipCopies(side, index)) {
                        const label = chip.querySelector('.prompt-view-tag-chip-label');
                        if (label) {
                            label.textContent = chipText(live);
                        }
                    }
                }
            }
        );
        positionFloating(panel, anchor.getBoundingClientRect(), {
            width: isOc ? Math.min(460, globalThis.innerWidth - 16) : 0,
        });
        const onDoc = (event) => {
            const target = event.target;
            if (panel.contains(target) || anchor.contains(target)) {
                return;
            }
            if (target instanceof Element && target.closest('.prompt-pinned-tag-suggest, .prompt-view-tags-suggest')) {
                return;
            }
            dismiss();
        };
        document.addEventListener('pointerdown', onDoc, true);
        panel._onDoc = onDoc;
    }

    function addSlot(side, slot, replaceIndex = null) {
        let result;
        if (Number.isInteger(replaceIndex)) {
            const current = globalThis.characterSlots?.slotsFor(side)?.[replaceIndex];
            if (!current) {
                return false;
            }
            const replacement = {
                ...slot,
                weight: current.weight ?? 1,
                enabled: current.enabled !== false,
            };
            if (replacement.type === current.type
                && replacement.key === current.key
                && typeof current.prompt === 'string') {
                replacement.prompt = current.prompt;
            }
            result = globalThis.characterSlots?.replace(side, replaceIndex, replacement);
        } else {
            result = globalThis.characterSlots?.add(side, slot);
        }
        if (!result?.ok) {
            globalThis.viewTagBar?.showCharacterQuotaWarning?.(reasonText(result?.reason));
            return false;
        }
        hideHover();
        globalThis.viewTagBar?.closePicker?.();
        return true;
    }

    function attachAlphaRail(listEl, { filter = false, letters = null, scrollTop = 0 } = {}) {
        const rows = [...listEl.querySelectorAll('.prompt-character-option[data-initial]')];
        const letterSource = letters || rows.map((row) => row.dataset.initial).filter(Boolean);
        if (!letterSource.length && !rows.length) {
            return;
        }
        const body = document.createElement('div');
        body.className = 'prompt-character-list-body';
        while (listEl.firstChild) {
            body.appendChild(listEl.firstChild);
        }
        listEl.appendChild(body);
        body.scrollTop = scrollTop;
        const first = new Map();
        for (const row of rows) {
            const key = row.dataset.initial;
            if (key && !first.has(key)) {
                first.set(key, row);
            }
        }
        const rail = document.createElement('div');
        rail.className = 'prompt-character-alpha';
        const keys = [...new Set(letterSource)].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
        for (const key of keys) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = `prompt-character-alpha-key${filter && ocLetter === key ? ' is-on' : ''}`;
            button.textContent = key;
            button.addEventListener('click', (event) => {
                event.preventDefault();
                event.stopPropagation();
                if (filter) {
                    ocLetter = ocLetter === key ? '' : key;
                    if (lastPickerArgs) {
                        renderPickerList(
                            lastPickerArgs.listEl,
                            lastPickerArgs.side,
                            lastPickerArgs.mode,
                            lastPickerArgs.query,
                            lastPickerArgs.favOnlyFlag,
                            lastPickerArgs.replaceIndex
                        );
                    }
                    return;
                }
                first.get(key)?.scrollIntoView({ block: 'start', inline: 'nearest' });
            });
            rail.appendChild(button);
        }
        listEl.appendChild(rail);
    }

    const CHARACTER_ROW_OVERSCAN = 8;

    function mountVirtualCharacterList( // NOSONAR S107
        listEl,
        side,
        sentinels,
        matched,
        letterIndex,
        replaceIndex,
        favOnly = false,
        scrollTop = 0
    ) {
        const body = document.createElement('div');
        body.className = 'prompt-character-list-body';
        const sentinelHost = document.createElement('div');
        for (const sentinel of sentinels) {
            sentinelHost.appendChild(optionButton(sentinel.label, '', () => (
                addSlot(side, { type: sentinel.type, key: '', weight: 1 }, replaceIndex)
            ), { randomOption: true }));
        }
        const track = document.createElement('div');
        track.className = 'prompt-character-virtual-track';
        const windowEl = document.createElement('div');
        windowEl.className = 'prompt-character-virtual-window';
        track.appendChild(windowEl);
        body.append(sentinelHost, track);

        const rail = document.createElement('div');
        rail.className = 'prompt-character-alpha';
        const letters = [...letterIndex.keys()].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
        let rowHeight = 0;
        let paintedStart = -1;
        let paintedEnd = -1;
        let measurePending = true;

        const rowFor = (item) => {
            let row;
            row = optionButton(item.label, item.sub, () => (
                addSlot(side, { type: 'character', key: item.key, weight: 1 }, replaceIndex)
            ), {
                slot: { type: 'character', key: item.key, weight: 1 },
                alpha: item.alpha,
                fav: item.fav,
                onFav: () => {
                    hideHover();
                    if (item.fav) {
                        delFavorites(favoriteHit({ type: 'character', key: item.key }) || item.key);
                    } else {
                        addFavorites(item.key);
                    }
                    item.fav = Boolean(favoriteHit({ type: 'character', key: item.key }));
                    updateFavoriteOption(row, item.fav);
                    if (favOnly) {
                        renderPickerList(
                            listEl,
                            side,
                            'character',
                            lastPickerArgs?.query || '',
                            lastPickerArgs?.favOnlyFlag,
                            lastPickerArgs?.replaceIndex
                        );
                    }
                },
            });
            return row;
        };

        const applyTrack = (unit) => {
            track.style.height = `${matched.length * unit}px`;
        };

        const paint = () => {
            const viewHeight = body.clientHeight || 640;
            const unit = rowHeight || 32;
            const intoRows = Math.max(0, body.scrollTop - sentinelHost.offsetHeight);
            const start = Math.max(0, Math.floor(intoRows / unit) - CHARACTER_ROW_OVERSCAN);
            const visible = Math.ceil(viewHeight / unit) + CHARACTER_ROW_OVERSCAN * 2;
            const end = Math.min(matched.length, start + visible);
            applyTrack(unit);
            if (start === paintedStart && end === paintedEnd && rowHeight) {
                return;
            }
            paintedStart = start;
            paintedEnd = end;
            windowEl.style.transform = `translateY(${start * unit}px)`;
            const kept = body.scrollTop;
            const fragment = document.createDocumentFragment();
            for (let index = start; index < end; index += 1) {
                fragment.appendChild(rowFor(matched[index]));
            }
            windowEl.replaceChildren(fragment);
            if (body.scrollTop !== kept) {
                body.scrollTop = kept;
            }
            if (measurePending) {
                const sample = windowEl.querySelector('.prompt-character-option');
                const next = sample?.getBoundingClientRect().height || 0;
                if (next > 0 && Math.abs(next - unit) > 0.5) {
                    rowHeight = next;
                    measurePending = false;
                    paintedStart = -1;
                    paint();
                    return;
                }
                if (next > 0) {
                    rowHeight = next;
                    measurePending = false;
                }
            }
        };

        for (const key of letters) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'prompt-character-alpha-key';
            button.textContent = key;
            button.addEventListener('click', (event) => {
                event.preventDefault();
                event.stopPropagation();
                const index = letterIndex.get(key) ?? 0;
                const unit = rowHeight || 32;
                body.scrollTop = sentinelHost.offsetHeight + index * unit;
                paintStable();
            });
            rail.appendChild(button);
        }

        let frame = 0;
        let painting = false;
        const paintStable = () => {
            painting = true;
            paint();
            painting = false;
        };
        body.addEventListener('scroll', () => {
            if (painting) {
                return;
            }
            hideHover();
            if (frame) {
                return;
            }
            frame = requestAnimationFrame(() => {
                frame = 0;
                paintStable();
            });
        });

        listEl.append(body, rail);
        applyTrack(rowHeight || 32);
        body.scrollTop = scrollTop;
        paintStable();
        requestAnimationFrame(paintStable);
    }

    let lastPickerArgs = null;

    // eslint-disable-next-line sonarjs/cognitive-complexity
    function renderPickerList(listEl, side, mode, query, favOnlyFlag = false, replaceIndex = null) {
        hideHover();
        bindListPreviewHide(listEl);
        lastPickerArgs = { listEl, side, mode, query, favOnlyFlag, replaceIndex };
        const scrollContainer = listEl.querySelector('.prompt-character-list-body');
        const scrollTop = scrollContainer?.scrollTop ?? listEl.scrollTop;
        listEl.replaceChildren();
        const L = lang();
        const q = query.trim().toLowerCase();
        const typedFav = q.startsWith('@');
        const favOnly = Boolean(favOnlyFlag) || typedFav;
        const needle = typedFav ? q.slice(1).trim() : q;
        if (mode === 'character') {
            const favs = favoriteNames();
            const sentinels = [
                { type: 'random_all', label: L.character_random_all || 'Random All' },
                { type: 'random_fav', label: L.character_random_fav || 'Random Fav' },
            ].filter((sentinel) => {
                if (favOnly && sentinel.type !== 'random_fav') {
                    return false;
                }
                return !needle || sentinel.label.toLowerCase().includes(needle);
            });
            const entries = Object.entries(globalThis.cachedFiles?.characterList || {});
            const english = globalThis.globalSettings?.language === 'en-US';
            const matched = [];
            const letterIndex = new Map();
            for (const [key, tag] of entries) {
                const tagText = String(tag || '');
                const blob = `${key} ${tagText}`.toLowerCase();
                if (needle && !blob.includes(needle)) {
                    continue;
                }
                const keyLower = key.toLowerCase();
                const tagLower = tagText.toLowerCase();
                if (favOnly && !favs.has(keyLower) && !favs.has(tagLower)) {
                    continue;
                }
                const alpha = alphaKey(tagText || key);
                if (!letterIndex.has(alpha)) {
                    letterIndex.set(alpha, matched.length);
                }
                matched.push({
                    key,
                    tag: tagText,
                    label: english ? (tagText || key) : key,
                    sub: english ? '' : tagText,
                    alpha,
                    fav: favs.has(keyLower) || favs.has(tagLower),
                });
            }
            mountVirtualCharacterList(
                listEl,
                side,
                sentinels,
                matched,
                letterIndex,
                replaceIndex,
                favOnly,
                scrollTop
            );
            if (listEl._count) {
                listEl._count.classList.remove('is-warn');
                listEl._count.textContent = needle || favOnly
                    ? `${matched.length} / ${entries.length}`
                    : String(entries.length);
            }
            return;
        }

        const ocSentinels = [
            { type: 'random_oc_all', label: L.character_oc_random_all || 'Random OC' },
            { type: 'random_oc_fav', label: L.character_oc_random_fav || 'Random Fav OC' },
        ];
        for (const sentinel of ocSentinels) {
            if (favOnly && sentinel.type !== 'random_oc_fav') {
                continue;
            }
            if (needle && !sentinel.label.toLowerCase().includes(needle)) {
                continue;
            }
            listEl.appendChild(optionButton(sentinel.label, '', () => (
                addSlot(side, { type: sentinel.type, key: '', weight: 1 }, replaceIndex)
            ), { randomOption: true }));
        }

        const builtin = globalThis.cachedFiles?.ocListBuiltin || {};
        const user = globalThis.cachedFiles?.ocUser || {};
        let shown = 0;
        const total = Object.keys(builtin).length + Object.keys(user).length;
        const ocLetters = [...Object.keys(builtin), ...Object.keys(user)].map((name) => alphaKey(name));
        const appendGroup = (title, map, editable) => {
            const keys = Object.keys(map).filter((name) => {
                if (needle && !name.toLowerCase().includes(needle)) {
                    return false;
                }
                if (ocLetter && alphaKey(name) !== ocLetter) {
                    return false;
                }
                if (favOnly && !favoriteHit({ type: 'oc', key: name })) {
                    return false;
                }
                return true;
            });
            if (!keys.length) {
                return;
            }
            const heading = document.createElement('div');
            heading.className = 'prompt-character-picker-heading';
            heading.textContent = title;
            listEl.appendChild(heading);
            for (const name of keys) {
                shown += 1;
                listEl.appendChild(optionButton(name, '', () => (
                    addSlot(side, { type: 'oc', key: name, weight: 1 }, replaceIndex)
                ), {
                    slot: { type: 'oc', key: name, weight: 1 },
                    alpha: alphaKey(name),
                    fav: Boolean(favoriteHit({ type: 'oc', key: name })),
                    onFav: (row) => {
                        hideHover();
                        const hit = favoriteHit({ type: 'oc', key: name });
                        if (hit) {
                            delFavorites(hit);
                        } else {
                            addFavorites(name);
                        }
                        const favored = Boolean(favoriteHit({ type: 'oc', key: name }));
                        updateFavoriteOption(row, favored);
                        if (favOnly) {
                            renderPickerList(listEl, side, mode, query, favOnlyFlag, replaceIndex);
                        }
                    },
                    onEdit: editable ? () => {
                        fillOcForm(name, map[name]);
                        ocPromptInput?.focus({ preventScroll: true });
                        const end = ocPromptInput?.value.length ?? 0;
                        ocPromptInput?.setSelectionRange(end, end);
                    } : null,
                    onDelete: editable ? async () => {
                        hideHover();
                        const confirmed = await showDialog('confirm', {
                            message: (L.character_oc_delete_confirm || 'Delete OC "{0}"?').replace('{0}', name),
                            yesText: L.character_oc_delete || 'Delete',
                            noText: L.cancel || 'Cancel',
                        });
                        if (!confirmed) {
                            return;
                        }
                        const next = { ...globalThis.cachedFiles?.ocUser };
                        delete next[name];
                        const result = await persistOcUser(next);
                        if (result?.ok && lastPickerArgs?.listEl?.isConnected) {
                            renderPickerList(
                                lastPickerArgs.listEl,
                                lastPickerArgs.side,
                                lastPickerArgs.mode,
                                lastPickerArgs.query,
                                lastPickerArgs.favOnlyFlag,
                                lastPickerArgs.replaceIndex
                            );
                        }
                    } : null,
                }));
            }
        };
        appendGroup(L.character_oc_custom || 'Custom', user, true);
        appendGroup(L.character_oc_builtin || 'Built-in', builtin, false);
        attachAlphaRail(listEl, { filter: true, letters: ocLetters, scrollTop });
        if (listEl._count) {
            listEl._count.classList.remove('is-warn');
            listEl._count.textContent = needle || favOnly ? `${shown} / ${total}` : String(total);
        }
    }

    let ocNameInput = null;
    let ocPromptInput = null;
    let ocStatus = null;

    function fillOcForm(name, prompt) {
        if (ocNameInput) {
            ocNameInput.value = name;
        }
        if (ocPromptInput) {
            ocPromptInput.value = prompt || '';
        }
    }

    function optionButton(label, sub, onClick, extras = {}) {
        const row = document.createElement('div');
        row.className = `prompt-character-option${extras.fav ? ' is-favorite' : ''}`;
        if (extras.randomOption) {
            row.dataset.randomOption = 'true';
            row.addEventListener('pointerenter', () => hideHover());
        }
        if (extras.alpha) {
            row.dataset.initial = extras.alpha;
        }
        const main = document.createElement('button');
        main.type = 'button';
        main.className = 'prompt-character-option-main';
        const name = document.createElement('span');
        name.textContent = label;
        main.appendChild(name);
        if (sub) {
            const extra = document.createElement('span');
            extra.className = 'prompt-character-option-sub';
            extra.textContent = sub;
            main.appendChild(extra);
        }
        main.addEventListener('click', (event) => {
            event.preventDefault();
            onClick();
        });
        if (extras.onFav) {
            const star = document.createElement('button');
            star.type = 'button';
            star.className = `prompt-character-option-star${extras.fav ? ' is-on' : ''}`;
            star.textContent = extras.fav ? '✨' : '☆';
            star.title = extras.fav
                ? (lang().character_fav_remove || 'Remove from favorites')
                : (lang().character_fav_add || 'Add to favorites');
            star.addEventListener('click', (event) => {
                event.preventDefault();
                event.stopPropagation();
                extras.onFav(row);
            });
            row.appendChild(star);
        }
        row.appendChild(main);
        if (extras.slot) {
            row.addEventListener('pointerenter', () => showHover(row, extras.slot, { beside: true }));
            row.addEventListener('pointerleave', (event) => {
                if (keepListPreview(event.relatedTarget)) {
                    return;
                }
                scheduleHideHover();
            });
        }
        if (extras.onEdit) {
            const edit = document.createElement('button');
            edit.type = 'button';
            edit.className = 'prompt-character-option-mini';
            edit.textContent = lang().view_tag_change || 'Edit';
            edit.addEventListener('click', (event) => {
                event.preventDefault();
                extras.onEdit();
            });
            row.appendChild(edit);
        }
        if (extras.onDelete) {
            const del = document.createElement('button');
            del.type = 'button';
            del.className = 'prompt-character-option-mini';
            del.textContent = '×';
            del.title = lang().character_oc_delete || 'Delete OC';
            del.addEventListener('click', (event) => {
                event.preventDefault();
                extras.onDelete();
            });
            row.appendChild(del);
        }
        return row;
    }

    function mountOcForm(container, rerender) {
        container.replaceChildren();
        const L = lang();
        ocNameInput = document.createElement('input');
        ocNameInput.type = 'text';
        ocNameInput.placeholder = L.character_oc_name || 'Name';
        ocPromptInput = document.createElement('textarea');
        ocPromptInput.rows = 3;
        ocPromptInput.placeholder = L.character_oc_prompt || 'Prompt';
        ocStatus = document.createElement('div');
        ocStatus.className = 'prompt-view-tags-editor-hint';
        const save = document.createElement('button');
        save.type = 'button';
        save.className = 'prompt-character-oc-save';
        save.textContent = L.character_oc_save || 'Save OC';
        const saveLabel = L.character_oc_save || 'Save OC';
        let saving = false;
        save.addEventListener('click', async (event) => {
            event.preventDefault();
            if (saving) {
                return;
            }
            const name = ocNameInput.value.trim();
            if (!name) {
                return;
            }
            if (Object.hasOwn(globalThis.cachedFiles?.ocListBuiltin || {}, name)) {
                ocStatus.textContent = L.character_oc_conflict || 'That name is already a built-in OC';
                return;
            }
            saving = true;
            save.disabled = true;
            save.textContent = L.character_oc_saving || 'Saving…';
            const next = { ...globalThis.cachedFiles?.ocUser };
            next[name] = ocPromptInput.value;
            const result = await persistOcUser(next);
            if (!result?.ok) {
                ocStatus.textContent = result?.reason === 'builtin'
                    ? (L.character_oc_conflict || 'That name is already a built-in OC')
                    : (L.character_oc_conflict || 'Save failed');
                save.textContent = saveLabel;
                save.disabled = false;
                saving = false;
                return;
            }
            ocStatus.textContent = '';
            save.textContent = L.character_oc_saved || 'Saved';
            rerender?.();
            globalThis.setTimeout(() => {
                if (!save.isConnected) {
                    return;
                }
                save.textContent = saveLabel;
                save.disabled = false;
                saving = false;
            }, 900);
        });
        const formTitle = document.createElement('div');
        formTitle.className = 'prompt-character-picker-heading';
        formTitle.textContent = L.character_oc_add || 'Add custom OC';
        container.append(formTitle, ocNameInput, ocPromptInput, save, ocStatus);
        container._autocomplete?.dispose?.();
        container._autocomplete = attachEditorAutocomplete(ocPromptInput, container);
    }

    function placeHosts() {
        const regional = Boolean(globalThis.globalSettings?.regional_condition);
        const positive = document.querySelector('.prompt-positive');
        const positiveRight = document.querySelector('.prompt-positive-right');
        const anchor = document.querySelector('.prompt-view-tags-host') || viewHost;
        if (regional) {
            row.hidden = true;
            if (positive) {
                positive.before(leftHost);
            }
            if (positiveRight) {
                positiveRight.before(rightHost);
            }
            return;
        }
        leftHost.remove();
        rightHost.remove();
        if (anchor && row.previousElementSibling !== anchor) {
            anchor.after(row);
        }
    }

    function renderHost(host, side, { preview = true } = {}) {
        host.replaceChildren();
        const L = lang();
        const regional = Boolean(globalThis.globalSettings?.regional_condition);
        const visible = side === 'normal' ? !regional : regional;
        host.hidden = !visible;
        if (!visible) {
            return;
        }
        const slots = globalThis.characterSlots?.slotsFor(side) || [];
        if (slots.length === 0) {
            host.hidden = true;
            return;
        }

        slots.forEach((slot, index) => {
            const chip = document.createElement('button');
            chip.type = 'button';
            let role = `is-character-${index + 1}`;
            if (side === 'left') {
                role = 'is-character-left';
            } else if (side === 'right') {
                role = 'is-character-right';
            }
            const disabledClass = slot.enabled === false ? ' is-disabled' : '';
            const ocChip = slot.type === 'oc' || slot.type === 'random_oc_all' || slot.type === 'random_oc_fav';
            chip.className = `prompt-view-tag-chip is-character ${role}${ocChip ? ' is-character-oc' : ''}${disabledClass}`;
            chip.dataset.slotSide = side;
            chip.dataset.slotIndex = String(index);
            chip.draggable = true;
            if (selected?.side === side && selected?.index === index) {
                chip.classList.add('is-selected');
            }
            if (side === 'left' || side === 'right') {
                const badge = document.createElement('span');
                badge.className = 'prompt-view-tag-chip-role';
                badge.textContent = side === 'left' ? 'L' : 'R';
                chip.appendChild(badge);
            }
            const label = document.createElement('span');
            label.className = 'prompt-view-tag-chip-label';
            label.textContent = chipText(slot);
            if (slot.type === 'character' || slot.type === 'oc') {
                chip.appendChild(createHoldFavoriteStar(slot, L));
            }
            chip.appendChild(label);
            const remove = document.createElement('span');
            remove.className = 'prompt-view-tag-chip-x';
            remove.textContent = '×';
            remove.title = L.view_tag_unselect || 'Remove';
            remove.addEventListener('click', (event) => {
                event.preventDefault();
                event.stopPropagation();
                hideHover();
                globalThis.characterSlots?.remove(side, index);
            });
            chip.appendChild(remove);
            if (slot.type === 'oc') {
                syncOcEditedMark(chip, slot);
            }
            chip.addEventListener('click', (event) => {
                if (event.target === remove || event.target.closest?.('.prompt-character-chip-star')) {
                    return;
                }
                event.preventDefault();
                selected = { side, index };
                openWeight(side, index, chip);
            });
            chip.addEventListener('contextmenu', (event) => {
                event.preventDefault();
                event.stopPropagation();
                selected = { side, index };
                globalThis.viewTagBar?.openCharacterPicker?.(side, {
                    slotIndex: index,
                    type: slot.type,
                    anchor: mirrorPanel.contains(chip) ? mirrorAnchor : chip,
                });
            });
            if (preview) {
                chip.addEventListener('pointerenter', () => showHover(chip, slot, { compact: true, side }));
                chip.addEventListener('pointerleave', (event) => {
                    const panel = document.getElementById('prompt-character-hover');
                    if (panel && event.relatedTarget instanceof Node && panel.contains(event.relatedTarget)) {
                        return;
                    }
                    hideHover();
                });
            }
            chip.addEventListener('dragstart', (event) => {
                if (chip.querySelector('.prompt-character-chip-star.is-holding')) {
                    event.preventDefault();
                    return;
                }
                dragSide = side;
                chip.classList.add('is-dragging');
                event.dataTransfer?.setData('text/plain', `character-slot:${side}:${index}`);
                event.dataTransfer.effectAllowed = 'move';
            });
            chip.addEventListener('dragend', () => {
                dragSide = '';
                chip.classList.remove('is-dragging');
            });
            chip.addEventListener('dragover', (event) => {
                if (!dragSide || dragSide !== side) {
                    return;
                }
                event.preventDefault();
            });
            chip.addEventListener('drop', (event) => {
                const raw = event.dataTransfer?.getData('text/plain') || '';
                if (!raw.startsWith('character-slot:')) {
                    return;
                }
                const [, fromSide, fromIndex] = raw.split(':');
                if (fromSide !== side) {
                    return;
                }
                event.preventDefault();
                event.stopPropagation();
                globalThis.characterSlots?.move(fromSide, Number(fromIndex), side, index);
            });
            host.appendChild(chip);
        });
    }

    function renderMirrorMenu() {
        if (!mirrorAnchor) {
            return;
        }
        mirrorPanel.replaceChildren();
        const heading = document.createElement('div');
        heading.className = 'character-mirror-heading';
        heading.textContent = lang().character_mirror_title || 'Character Mirror';
        const hint = document.createElement('div');
        hint.className = 'character-mirror-hint';
        hint.textContent = lang().character_mirror_hint
            || 'Click a tag to edit it; right-click a character or tag to replace it.';
        mirrorPanel.append(heading, hint);

        const regional = Boolean(globalThis.globalSettings?.regional_condition);
        const addSection = (side, label) => {
            const section = document.createElement('section');
            section.className = 'character-mirror-section';
            const sectionHeading = document.createElement('div');
            sectionHeading.className = 'character-mirror-section-heading';
            sectionHeading.textContent = label;
            const host = document.createElement('div');
            host.className = side === 'normal' ? 'prompt-character-inline' : 'prompt-character-side';
            host.dataset.side = side;
            host.dataset.layoutNoEmptyDrag = 'true';
            renderHost(host, side, { preview: false });

            const addButton = document.createElement('button');
            addButton.type = 'button';
            addButton.className = 'character-mirror-add';
            addButton.textContent = '+';
            addButton.title = lang().character_add || 'Character';
            addButton.setAttribute('aria-label', addButton.title);
            addButton.addEventListener('click', (event) => {
                event.preventDefault();
                event.stopPropagation();
                globalThis.viewTagBar?.openCharacterPicker?.(side, { anchor: mirrorAnchor });
            });
            if (label) {
                section.appendChild(sectionHeading);
            }
            section.append(host, addButton);
            mirrorPanel.appendChild(section);
        };

        if (regional) {
            const L = lang();
            addSection('left', L.regional_character_left || 'Left');
            addSection('right', L.regional_character_right || 'Right');
        } else {
            addSection('normal', '');
        }

        const tagSection = document.createElement('section');
        tagSection.className = 'character-mirror-section character-mirror-tag-section';
        const tagHeading = document.createElement('div');
        tagHeading.className = 'character-mirror-section-heading';
        tagHeading.textContent = lang().view_tag_mirror_title || 'View Tags';
        const tagHost = document.createElement('div');
        tagHost.className = 'prompt-view-tags-chips character-mirror-tags';
        tagHost.dataset.layoutNoEmptyDrag = 'true';
        globalThis.viewTagBar?.renderMirrorTags?.(tagHost);

        const addTagButton = document.createElement('button');
        addTagButton.type = 'button';
        addTagButton.className = 'character-mirror-add';
        addTagButton.textContent = '+';
        addTagButton.title = lang().view_tag_add || 'Add view tag';
        addTagButton.setAttribute('aria-label', addTagButton.title);
        addTagButton.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            globalThis.viewTagBar?.openMirrorPicker?.(mirrorAnchor);
        });
        tagSection.append(tagHeading, tagHost, addTagButton);
        mirrorPanel.appendChild(tagSection);
    }

    function positionMirrorMenu() {
        if (!mirrorAnchor || mirrorPanel.hidden) {
            return;
        }
        const width = Math.max(160, Math.min(380, globalThis.innerWidth - 16));
        positionFloating(mirrorPanel, mirrorAnchor.getBoundingClientRect(), { fixed: true, width });
    }

    function openMirrorMenu() {
        if (!mirrorAnchor) {
            return;
        }
        if (mirrorHideTimer) {
            clearTimeout(mirrorHideTimer);
            mirrorHideTimer = 0;
        }
        if (mirrorPanel.hidden) {
            renderMirrorMenu();
        }
        mirrorPanel.hidden = false;
        mirrorInput?.setAttribute('aria-expanded', 'true');
        positionMirrorMenu();
    }

    function hideMirrorMenu() {
        if (mirrorPinned) {
            return;
        }
        mirrorPanel.hidden = true;
        mirrorInput?.setAttribute('aria-expanded', 'false');
    }

    function scheduleMirrorHide() {
        if (!mirrorAnchor || mirrorPinned) {
            return;
        }
        if (mirrorHideTimer) {
            clearTimeout(mirrorHideTimer);
        }
        mirrorHideTimer = setTimeout(() => {
            mirrorHideTimer = 0;
            const overAnchor = mirrorAnchor.matches(':hover');
            const overPanel = mirrorPanel.matches(':hover');
            if (!overAnchor && !overPanel) {
                hideMirrorMenu();
            }
        }, 120);
    }

    mirrorAnchor?.addEventListener('pointerenter', openMirrorMenu);
    mirrorAnchor?.addEventListener('pointerleave', scheduleMirrorHide);
    mirrorPanel.addEventListener('pointerenter', () => {
        if (mirrorHideTimer) {
            clearTimeout(mirrorHideTimer);
            mirrorHideTimer = 0;
        }
    });
    mirrorPanel.addEventListener('pointerleave', scheduleMirrorHide);
    mirrorPanel.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape' || !mirrorPinned) {
            return;
        }
        event.preventDefault();
        mirrorPinned = false;
        mirrorCheckbox?.setValue(false);
        hideMirrorMenu();
        mirrorInput?.focus();
    });
    globalThis.addEventListener('resize', positionMirrorMenu);
    document.addEventListener('scroll', positionMirrorMenu, true);

    function refresh() {
        hideHover();
        if (selected) {
            const slots = globalThis.characterSlots?.slotsFor(selected.side) || [];
            if (!slots[selected.index]) {
                selected = null;
            }
        }
        placeHosts();
        renderHost(normalHost, 'normal');
        renderHost(leftHost, 'left');
        renderHost(rightHost, 'right');
        if (!mirrorPanel.hidden) {
            renderMirrorMenu();
            positionMirrorMenu();
        }
        row.hidden = Boolean(globalThis.globalSettings?.regional_condition) || normalHost.hidden;
        globalThis.viewTagBar?.repositionPicker?.();
    }

    // dragover listeners are added once; renderHost currently rebinds them. Bind outside render.
    for (const host of [normalHost, leftHost, rightHost]) {
        host.addEventListener('dragover', (event) => {
            const side = host.dataset.side || 'normal';
            if (!dragSide || dragSide !== side) {
                return;
            }
            event.preventDefault();
        });
        host.addEventListener('drop', (event) => {
            if (event.target !== host) {
                return;
            }
            const payload = readDragPayload(event);
            const side = host.dataset.side || 'normal';
            if (payload?.fromSide !== side) {
                return;
            }
            event.preventDefault();
            const length = globalThis.characterSlots?.slotsFor(side)?.length || 0;
            globalThis.characterSlots?.move(payload.fromSide, payload.fromIndex, side, length);
        });
    }

    const api = {
        refresh,
        updateLanguage() {
            mirrorCheckbox?.setTitle(lang().picker_page_character || 'Characters');
            mirrorInput?.setAttribute('aria-label', lang().picker_page_character || 'Characters');
            mirrorPanel.setAttribute('aria-label', lang().character_mirror_title || 'Character Mirror');
            refresh();
        },
        fillCatalog(listEl, { mode, side, query, favOnly = false, replaceIndex = null }) {
            renderPickerList(listEl, side || 'normal', mode || 'character', query || '', favOnly, replaceIndex);
        },
        mountOcForm,
        hidePreview() {
            hideHover();
        },
        toggleFavoriteHotkey(add) {
            let slot = null;
            if (selected) {
                slot = globalThis.characterSlots?.slotsFor(selected.side)?.[selected.index] || null;
            }
            if (!slot) {
                const regional = Boolean(globalThis.globalSettings?.regional_condition);
                if (regional) {
                    const sides = globalThis.characterSlots?.getRegional?.() || { left: [], right: [] };
                    slot = sides.left[0] || sides.right[0] || null;
                } else {
                    slot = globalThis.characterSlots?.getNormal?.()?.[0] || null;
                }
            }
            if (!slot || (slot.type !== 'character' && slot.type !== 'oc')) {
                return;
            }
            const hit = favoriteHit(slot);
            if (add) {
                if (!hit) {
                    addFavorites(slot.key);
                }
            } else if (hit) {
                delFavorites(hit);
            }
            refresh();
        },
    };
    globalThis.characterChipBar = api;
    refresh();
    return api;
}
