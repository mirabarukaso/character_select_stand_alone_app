import { sendWebSocketMessage } from '../../webserver/front/wsRequest.js';
import { setupCheckbox } from './myCheckbox.js';
import { isDialogOpen, showDialog } from './myDialog.js';
import { setupSlider } from './mySlider.js';
import {
    VIEW_TAG_CATEGORIES,
    addViewTagItem,
    catalogCategoryKeys,
    categoryColor,
    emptyViewTagsCatalog,
    hexToRgba,
    mergeViewTagsCatalog,
    normalizeHexColor,
    normalizeViewTagItems,
    normalizeViewTagWeight,
    normalizeViewTagsCatalog,
    packUserViewTags,
    readCategoryColors,
} from '../prompt/viewTags.js';
import { lookupTagHoverTip } from '../prompt/promptTagMode.js';

const CAT = '[ViewTagBar]';
const aliasCache = new Map();

function lang() {
    return globalThis.cachedFiles?.language?.[globalThis.globalSettings?.language] || {};
}

function categoryLabel(category) {
    const L = lang();
    if (category === 'angle') return L.view_angle || 'Angle';
    if (category === 'camera') return L.view_camera || 'Camera';
    if (category === 'background') return L.view_background || 'Background';
    if (category === 'style') return L.view_style || 'Style';
    return category || L.view_tag_custom || 'Custom';
}

function itemKey(item) {
    if (!item) {
        return '';
    }
    if (item.random) {
        return `random:${item.category}`;
    }
    return `${item.category}:${String(item.text || '').toLowerCase()}`;
}

function categoryClass(category) {
    if (VIEW_TAG_CATEGORIES.includes(category)) {
        return category;
    }
    return 'custom';
}

function currentCategoryColors() {
    return readCategoryColors(
        globalThis.globalSettings?.view_tags_user
        || globalThis.cachedFiles?.viewTagsUser
        || {}
    );
}

function applyCategoryTone(el, category, mode = 'chip') {
    if (!el) {
        return;
    }
    const color = categoryColor(category, currentCategoryColors());
    el.style.setProperty('--view-cat-color', color);
    if (mode === 'chip') {
        el.style.background = hexToRgba(color, 0.28);
        el.style.borderColor = hexToRgba(color, 0.55);
    } else if (mode === 'row') {
        el.style.borderLeftColor = hexToRgba(color, 0.85);
    } else if (mode === 'tab') {
        if (el.classList.contains('is-on')) {
            el.style.background = color;
            el.style.borderColor = color;
            el.style.color = '#fff';
        } else {
            el.style.background = '';
            el.style.borderColor = '';
            el.style.color = '';
        }
    }
}

function chipLabel(item) {
    const base = item.random
        ? `${lang().view_tag_random || 'Random'}: ${categoryLabel(item.category)}`
        : item.text;
    const weight = Number.parseFloat(item.weight);
    if (Number.isFinite(weight) && weight !== 1) {
        return `${base}：${weight}`;
    }
    return base;
}

function isInactiveCharacterName(name) {
    const value = String(name || '').trim().toLowerCase();
    return !value || value === 'none';
}

function formatCharacterChipText(name, weight) {
    const base = String(name || '').trim();
    const parsed = Number.parseFloat(weight);
    if (Number.isFinite(parsed) && parsed !== 1) {
        return `${base}：${parsed}`;
    }
    return base;
}

function isCharacterRandomLabel(name) {
    const value = String(name ?? '').trim().toLowerCase();
    return value === 'random'
        || value === 'random all'
        || value === 'random fav'
        || value === 'random_fav';
}

/**
 * English UI (valueOnly) shows character prompt tags; Chinese UI shows catalog keys.
 * Mirrors generate.js createCharacters naming.
 */
function resolveCharacterChipName(list, index, { isOc = false } = {}) {
    if (!list || typeof list.getKey !== 'function') {
        return '';
    }
    const keys = list.getKey() || [];
    const key = keys[index];
    if (isInactiveCharacterName(key)) {
        return '';
    }
    const useEnglish = typeof list.isValueOnly === 'function'
        ? list.isValueOnly()
        : globalThis.globalSettings?.language === 'en-US';
    if (!useEnglish) {
        return String(key).trim();
    }

    let value;
    if (typeof list.getValue === 'function') {
        const values = list.getValue();
        value = Array.isArray(values) ? values[index] : values;
        if (value != null && typeof value === 'object') {
            value = Array.isArray(value) ? value[0] : value;
        }
    }
    if (isCharacterRandomLabel(key) || isCharacterRandomLabel(value)) {
        return String(value || key).trim();
    }
    const files = globalThis.cachedFiles || {};
    const map = isOc ? files.ocList : files.characterList;
    const fromMap = map?.[key];
    return String(value || fromMap || key).trim();
}

/** Read-only character chips appended after view tags (slot order). */
function collectCharacterChipInfos() {
    const L = lang();
    const regional = Boolean(globalThis.globalSettings?.regional_condition);
    const infos = [];

    const pushSlot = (list, index, role, roleClass, { isOc = false } = {}) => {
        if (!list || typeof list.getKey !== 'function') {
            return;
        }
        const name = resolveCharacterChipName(list, index, { isOc });
        if (!name || isInactiveCharacterName(name)) {
            return;
        }
        const weight = typeof list.getTextValue === 'function' ? list.getTextValue(index) : 1;
        infos.push({
            name,
            weight,
            role,
            roleClass,
            title: role ? `${role}: ${name}` : name,
        });
    };

    if (regional) {
        const list = globalThis.characterListRegional;
        // Match image sides: regional swap exchanges which character lands left/right.
        const swapped = Boolean(
            globalThis.regional?.swap?.getValue?.()
            ?? globalThis.globalSettings?.regional_swap
        );
        const leftIndex = swapped ? 1 : 0;
        const rightIndex = swapped ? 0 : 1;
        const ocLeftIndex = swapped ? 3 : 2;
        const ocRightIndex = swapped ? 2 : 3;
        pushSlot(list, leftIndex, L.regional_character_left || 'Left', 'is-character-left');
        pushSlot(list, rightIndex, L.regional_character_right || 'Right', 'is-character-right');
        pushSlot(list, ocLeftIndex, L.regional_origina_character_left || 'OC Left', 'is-character-left is-character-oc', { isOc: true });
        pushSlot(list, ocRightIndex, L.regional_origina_character_right || 'OC Right', 'is-character-right is-character-oc', { isOc: true });
    } else {
        const list = globalThis.characterList;
        pushSlot(list, 0, L.character1 || 'Character 1', 'is-character-1');
        pushSlot(list, 1, L.character2 || 'Character 2', 'is-character-2');
        pushSlot(list, 2, L.character3 || 'Character 3', 'is-character-3');
        pushSlot(list, 3, L.original_character || 'Original', 'is-character-oc', { isOc: true });
    }

    return infos;
}

function debounce(fn, wait) {
    let timer = null;
    return (...args) => {
        clearTimeout(timer);
        timer = setTimeout(() => fn(...args), wait);
    };
}

function parseSuggestionPrompt(html) {
    const source = String(html || '');
    const boldStart = source.indexOf('<b>');
    const boldEnd = source.indexOf('</b>', boldStart + 3);
    const raw = boldStart !== -1 && boldEnd !== -1
        ? source.slice(boldStart + 3, boldEnd)
        : source.split(':')[0].trim();
    // Stored / displayed tags use spaces; underscores are search-only.
    return toStoredTag(String(raw || '')
        .replaceAll(String.raw`\(`, '(')
        .replaceAll(String.raw`\)`, ')'));
}

/** tagGet / autocomplete query form: spaces → underscores. */
function toSearchToken(text) {
    return String(text || '').trim().replaceAll(' ', '_');
}

/** Persist / display form: underscores → spaces. */
function toStoredTag(text) {
    return String(text || '').trim().replaceAll('_', ' ');
}

function tagKey(text) {
    return toSearchToken(text).toLowerCase();
}

function suggestionPlainText(html) {
    const template = document.createElement('template');
    template.innerHTML = String(html || '');
    return template.content.textContent || '';
}

function ignorePromise(promise) {
    void promise.catch(() => {});
}

async function lookupAlias(text) {
    // Kept for picker alias rows — returns raw catalog alias string.
    const raw = String(text || '').trim();
    if (!raw || raw.includes(',')) {
        return '';
    }
    const key = raw.toLowerCase().replaceAll(' ', '_');
    if (aliasCache.has(key)) {
        return aliasCache.get(key);
    }
    let alias = '';
    try {
        let result = null;
        if (globalThis.inBrowser) {
            result = await sendWebSocketMessage({ type: 'API', method: 'tagLookup', params: [raw] });
        } else if (globalThis.api?.tagLookup) {
            result = await globalThis.api.tagLookup(raw);
        }
        alias = result?.alias ? String(result.alias) : '';
    } catch (error) {
        console.warn(CAT, 'tagLookup failed', error?.message || error);
    }
    aliasCache.set(key, alias);
    return alias;
}

async function fetchTagSuggestions(text) {
    // tagGet expects underscore-separated tokens (same as prompt autocomplete).
    const query = toSearchToken(text);
    if (!query) {
        return [];
    }
    try {
        let suggestions = null;
        if (globalThis.inBrowser) {
            suggestions = await sendWebSocketMessage({ type: 'API', method: 'tagGet', params: [query] });
        } else if (globalThis.api?.tagGet) {
            suggestions = await globalThis.api.tagGet(query);
        }
        if (!Array.isArray(suggestions)) {
            return [];
        }
        return suggestions
            .map((entry) => entry?.[0])
            .filter((html) => typeof html === 'string' && html)
            .slice(0, 12)
            .map((html) => ({
                html,
                prompt: parseSuggestionPrompt(html),
                plain: suggestionPlainText(html),
            }))
            .filter((item) => item.prompt);
    } catch (error) {
        console.warn(CAT, 'tagGet failed', error?.message || error);
        return [];
    }
}

async function persistUserCatalog(catalog, colorOverrides = {}) {
    const packed = packUserViewTags({
        ...normalizeViewTagsCatalog(catalog),
        _colors: readCategoryColors(
            globalThis.globalSettings?.view_tags_user
            || globalThis.cachedFiles?.viewTagsUser
        ),
    }, colorOverrides);
    if (globalThis.globalSettings) {
        globalThis.globalSettings.view_tags_user = packed;
    }
    if (globalThis.cachedFiles) {
        globalThis.cachedFiles.viewTagsUser = packed;
    }
    try {
        // Best-effort host sync; durable write happens with Save Settings.
        if (globalThis.inBrowser) {
            await sendWebSocketMessage({ type: 'API', method: 'saveViewTagsUser', params: [packed] });
        } else if (globalThis.api?.saveViewTagsUser) {
            await globalThis.api.saveViewTagsUser(packed);
        }
    } catch (error) {
        console.warn(CAT, 'Host sync for view_tags_user failed', error?.message || error);
    }
    return true;
}

function closeFloating(el) {
    if (el?._onDoc) {
        document.removeEventListener('pointerdown', el._onDoc, true);
        el._onDoc = null;
    }
    el?.remove();
}

function positionFloating(el, anchorRect, options = {}) {
    const gap = 4;
    const maxHeight = Math.min(options.maxHeight || 320, globalThis.innerHeight * 0.8);
    const width = Math.min(
        Math.max(options.width || anchorRect.width || 280, 200),
        Math.max(200, globalThis.innerWidth - 16)
    );
    let left = anchorRect.left + globalThis.scrollX;
    left = Math.min(left, globalThis.scrollX + globalThis.innerWidth - width - 8);
    left = Math.max(globalThis.scrollX + 8, left);

    el.style.position = 'absolute';
    el.style.zIndex = '10002';
    el.style.width = `${width}px`;
    el.style.maxHeight = `${maxHeight}px`;
    el.style.left = `${left}px`;
    el.style.right = 'auto';
    el.style.bottom = 'auto';

    const measured = Math.min(el.offsetHeight || maxHeight, maxHeight);
    const spaceBelow = globalThis.innerHeight - anchorRect.bottom;
    const spaceAbove = anchorRect.top;
    const showAbove = spaceBelow < measured + gap && spaceAbove > spaceBelow;

    if (showAbove) {
        const top = Math.max(
            globalThis.scrollY + 8,
            anchorRect.top + globalThis.scrollY - measured - gap
        );
        el.style.top = `${top}px`;
        el.classList.add('is-above');
        const availableAbove = anchorRect.top - gap - 8;
        if (availableAbove > 80) {
            el.style.maxHeight = `${Math.min(maxHeight, availableAbove)}px`;
        }
    } else {
        el.style.top = `${anchorRect.bottom + globalThis.scrollY + gap}px`;
        el.classList.remove('is-above');
        const availableBelow = globalThis.innerHeight - anchorRect.bottom - gap - 8;
        if (availableBelow > 80) {
            el.style.maxHeight = `${Math.min(maxHeight, availableBelow)}px`;
        }
    }
}

export function setupViewTagBar(containerClass) {
    const container = document.querySelector(`.${containerClass}`);
    if (!container) {
        console.error(CAT, `Container .${containerClass} not found`);
        return null;
    }

    container.innerHTML = '';
    container.classList.add('prompt-view-tags-host');
    // Hit frame for empty-area layout drag: padding (not margin) + no-empty-drag.
    container.dataset.layoutNoEmptyDrag = 'true';

    const bar = document.createElement('div');
    bar.className = 'prompt-view-tags-bar';

    const addButton = document.createElement('button');
    addButton.type = 'button';
    addButton.className = 'prompt-view-tags-add';
    addButton.textContent = '+';

    const chips = document.createElement('div');
    chips.className = 'prompt-view-tags-chips';

    bar.append(addButton, chips);
    container.appendChild(bar);

    let items = normalizeViewTagItems(globalThis.globalSettings?.view_tag_items);
    let filterCategory = 'all';
    let dragFrom = -1;
    let activePicker = null;
    let activeEditor = null;
    let activeManual = null;
    let editorTargetKey = null;
    /** When set, picker replaces this selection index instead of toggle-adding. */
    let replaceIndex = null;

    function mergedCatalog() {
        return mergeViewTagsCatalog(
            globalThis.cachedFiles?.viewTags,
            globalThis.globalSettings?.view_tags_user
            || globalThis.cachedFiles?.viewTagsUser
            || emptyViewTagsCatalog()
        );
    }

    function userCatalog() {
        return normalizeViewTagsCatalog(
            globalThis.globalSettings?.view_tags_user
            || globalThis.cachedFiles?.viewTagsUser
            || emptyViewTagsCatalog()
        );
    }

    function isUserCatalogTag(category, tag) {
        const list = userCatalog()[category] || [];
        return list.some((entry) => entry.toLowerCase() === String(tag).toLowerCase());
    }

    function closeWeightEditor() {
        closeFloating(activeEditor);
        activeEditor = null;
        editorTargetKey = null;
    }

    function persistSelection(next) {
        items = normalizeViewTagItems(next);
        if (globalThis.globalSettings) {
            globalThis.globalSettings.view_tag_items = items.map((item) => ({ ...item }));
        }
        if (activeEditor && editorTargetKey
            && !items.some((item) => itemKey(item) === editorTargetKey)) {
            closeWeightEditor();
        }
        renderChips();
        // Chips may wrap after add/remove — keep picker under the bar.
        if (activePicker) {
            requestAnimationFrame(() => repositionActivePicker());
        }
        document.dispatchEvent(new CustomEvent('view-tag-items-changed', { detail: { items } }));
    }

    function repositionActivePicker() {
        if (!activePicker?.isConnected) {
            return;
        }
        const width = Math.max(bar.getBoundingClientRect().width, container.getBoundingClientRect().width);
        positionFloating(activePicker, bar.getBoundingClientRect(), {
            width,
            maxHeight: 360,
        });
    }

    function dismissOverlays() {
        closeFloating(activePicker);
        closeWeightEditor();
        if (typeof activeManual?._cleanupSuggest === 'function') {
            activeManual._cleanupSuggest();
        }
        closeFloating(activeManual);
        activePicker = null;
        activeManual = null;
        replaceIndex = null;
    }

    function appendCharacterChips() {
        for (const info of collectCharacterChipInfos()) {
            const chip = document.createElement('span');
            chip.className = `prompt-view-tag-chip is-character ${info.roleClass || ''}`.trim();
            chip.title = info.title;
            chip.setAttribute('aria-label', info.title);

            if (info.roleClass?.includes('is-character-left') || info.roleClass?.includes('is-character-right')) {
                const badge = document.createElement('span');
                badge.className = 'prompt-view-tag-chip-role';
                badge.textContent = info.roleClass.includes('is-character-left') ? 'L' : 'R';
                chip.appendChild(badge);
            }

            const label = document.createElement('span');
            label.className = 'prompt-view-tag-chip-label';
            label.textContent = formatCharacterChipText(info.name, info.weight);
            chip.appendChild(label);
            chips.appendChild(chip);
        }
    }

    function renderChips() {
        chips.replaceChildren();
        const addTitle = lang().view_tag_add || 'Add view tag';
        addButton.title = addTitle;
        addButton.setAttribute('aria-label', addTitle);

        for (const [index, item] of items.entries()) {
            const chip = document.createElement('button');
            chip.type = 'button';
            const disabledClass = item.enabled === false ? ' is-disabled' : '';
            chip.className = `prompt-view-tag-chip cat-${categoryClass(item.category)}${item.random ? ' is-random' : ''}${disabledClass}`;
            chip.draggable = true;
            chip.dataset.index = String(index);
            chip.dataset.category = item.category;
            if (item.enabled === false) {
                chip.title = lang().view_tag_disabled_tip || 'Disabled — not inserted into prompt';
            } else if (item.random) {
                chip.title = `${categoryLabel(item.category)} / random`;
            } else {
                chip.title = '';
            }
            applyCategoryTone(chip, item.category, 'chip');

            const label = document.createElement('span');
            label.className = 'prompt-view-tag-chip-label';
            label.textContent = chipLabel(item);
            chip.appendChild(label);

            const remove = document.createElement('span');
            remove.className = 'prompt-view-tag-chip-x';
            remove.textContent = '×';
            remove.title = lang().view_tag_unselect || 'Remove from selection';
            chip.appendChild(remove);

            remove.addEventListener('click', (event) => {
                event.preventDefault();
                event.stopPropagation();
                persistSelection(items.filter((_, i) => i !== index));
            });

            chip.addEventListener('click', (event) => {
                if (event.target === remove) {
                    return;
                }
                event.preventDefault();
                openWeightEditor(index, chip);
            });

            chip.addEventListener('dragstart', (event) => {
                dragFrom = index;
                chip.classList.add('is-dragging');
                event.dataTransfer?.setData('text/plain', String(index));
                event.dataTransfer.effectAllowed = 'move';
            });
            chip.addEventListener('dragend', () => {
                dragFrom = -1;
                chip.classList.remove('is-dragging');
            });
            chip.addEventListener('dragover', (event) => {
                event.preventDefault();
                event.dataTransfer.dropEffect = 'move';
            });
            chip.addEventListener('drop', (event) => {
                event.preventDefault();
                const from = dragFrom;
                const to = index;
                if (from < 0 || from === to) {
                    return;
                }
                const next = [...items];
                const [moved] = next.splice(from, 1);
                next.splice(to, 0, moved);
                persistSelection(next);
            });

            chips.appendChild(chip);
            if (!item.random && item.enabled !== false) {
                ignorePromise(lookupTagHoverTip(item.text).then((tip) => {
                    if (!chip.isConnected || chip.classList.contains('is-disabled')) {
                        return;
                    }
                    // zh → translation; en → alias or original for alias.
                    chip.title = tip || '';
                }));
            }
        }

        appendCharacterChips();
    }

    function bindCharacterChipWatchers() {
        const hosts = [
            document.querySelector('.dropdown-character'),
            document.querySelector('.dropdown-character-regional'),
        ];
        for (const host of hosts) {
            if (!host || host.dataset.viewTagCharWatch === '1') {
                continue;
            }
            host.dataset.viewTagCharWatch = '1';
            host.addEventListener('blur', (event) => {
                if (event.target?.classList?.contains('mydropdown-number-input')) {
                    renderChips();
                }
            }, true);
        }
    }

    function openWeightEditor(index, anchor) {
        dismissOverlays();
        const item = items[index];
        if (!item) {
            return;
        }

        const targetKey = itemKey(item);
        const editor = document.createElement('div');
        editor.className = `prompt-view-tags-editor cat-${categoryClass(item.category)}`;
        activeEditor = editor;
        editorTargetKey = targetKey;

        const heading = document.createElement('div');
        heading.className = 'prompt-view-tags-editor-heading';
        heading.textContent = lang().view_tag_weight_title || 'Edit tag';

        const categoryName = categoryLabel(item.category);
        let categoryField = null;
        if (categoryName) {
            categoryField = document.createElement('div');
            categoryField.className = 'prompt-view-tags-editor-field is-full';
            const categoryLabelEl = document.createElement('span');
            categoryLabelEl.textContent = lang().tag_edit_category || 'Category';
            const categoryValue = document.createElement('div');
            categoryValue.className = 'prompt-view-tags-editor-category-value';
            categoryValue.textContent = categoryName;
            applyCategoryTone(categoryValue, item.category, 'chip');
            categoryField.append(categoryLabelEl, categoryValue);
        }

        const current = document.createElement('div');
        current.className = 'prompt-view-tags-editor-current';
        current.textContent = item.random
            ? (lang().view_tag_random || 'Random')
            : item.text;

        const enableHost = document.createElement('div');
        enableHost.className = 'view-tag-edit-enable prompt-view-tags-editor-field is-full';

        const weightHost = document.createElement('div');
        weightHost.className = 'view-tag-edit-weight prompt-view-tags-editor-field is-full';

        const actions = document.createElement('div');
        actions.className = 'prompt-view-tags-editor-actions';
        const changeBtn = document.createElement('button');
        changeBtn.type = 'button';
        changeBtn.className = 'is-secondary';
        changeBtn.textContent = lang().view_tag_change || 'Change tag';
        actions.appendChild(changeBtn);

        editor.append(heading);
        if (categoryField) {
            editor.append(categoryField);
        }
        editor.append(current, enableHost, weightHost, actions);
        document.body.appendChild(editor);

        const findIndexByKey = () => items.findIndex((entry) => itemKey(entry) === targetKey);

        const commitItemPatch = (patch, { refreshChips = false } = {}) => {
            const at = findIndexByKey();
            if (at < 0) {
                closeWeightEditor();
                return -1;
            }
            const next = items.map((entry, i) => (
                i === at
                    ? { ...entry, ...patch }
                    : entry
            ));
            items = normalizeViewTagItems(next);
            if (globalThis.globalSettings) {
                globalThis.globalSettings.view_tag_items = items.map((entry) => ({ ...entry }));
            }
            const live = items[at];
            const chip = chips.querySelector(`.prompt-view-tag-chip[data-index="${at}"]`);
            if (chip && live) {
                chip.classList.toggle('is-disabled', live.enabled === false);
                const label = chip.querySelector('.prompt-view-tag-chip-label');
                if (label) {
                    label.textContent = chipLabel(live);
                }
                if (live.enabled === false) {
                    chip.title = lang().view_tag_disabled_tip || 'Disabled — not inserted into prompt';
                }
            }
            if (refreshChips) {
                renderChips();
            }
            document.dispatchEvent(new CustomEvent('view-tag-items-changed', { detail: { items } }));
            return at;
        };

        const enableCtrl = setupCheckbox(
            'view-tag-edit-enable',
            lang().view_tag_enabled || 'Enable',
            item.enabled !== false,
            true,
            (checked) => {
                commitItemPatch({ enabled: checked });
            }
        );

        const weightCtrl = setupSlider(
            'view-tag-edit-weight',
            lang().view_tag_weight || 'Weight',
            {
                min: 0,
                max: 3,
                step: 0.05,
                defaultValue: normalizeViewTagWeight(item.weight ?? 1),
                inline: true,
            },
            (value) => {
                commitItemPatch({ weight: normalizeViewTagWeight(value) });
            }
        );

        positionFloating(editor, anchor.getBoundingClientRect(), {
            width: Math.min(320, Math.max(260, container.getBoundingClientRect().width)),
            maxHeight: 320,
        });

        if (!item.random) {
            ignorePromise(lookupTagHoverTip(item.text).then((tip) => {
                if (tip && current.isConnected) {
                    current.title = tip;
                }
            }));
        }

        changeBtn.addEventListener('click', (event) => {
            event.preventDefault();
            const at = findIndexByKey();
            if (at < 0) {
                dismissOverlays();
                return;
            }
            // Flush current controls before opening replace picker.
            commitItemPatch({
                weight: normalizeViewTagWeight(weightCtrl?.getFloat?.() ?? item.weight),
                enabled: enableCtrl?.getValue?.() !== false,
            });
            closeWeightEditor();
            openPicker({ replaceIndex: at });
        });

        const onDoc = (event) => {
            if (editor.contains(event.target)) {
                return;
            }
            // Chips re-render on enable/weight change; resolve the live chip by index.
            const at = findIndexByKey();
            const liveChip = at >= 0
                ? chips.querySelector(`.prompt-view-tag-chip[data-index="${at}"]`)
                : null;
            if (liveChip?.contains(event.target) || anchor.contains(event.target)) {
                return;
            }
            dismissOverlays();
        };
        document.addEventListener('pointerdown', onDoc, true);
        editor._onDoc = onDoc;
    }

    function applyPickerChoice(payload) {
        const normalized = {
            text: payload.random ? 'random' : payload.text,
            weight: 1,
            category: payload.category,
            random: Boolean(payload.random),
            enabled: true,
        };
        if (replaceIndex != null && replaceIndex >= 0 && replaceIndex < items.length) {
            const at = replaceIndex;
            const prev = items[at];
            const without = items.filter((_, i) => i !== at);
            const merged = addViewTagItem(without, {
                ...normalized,
                weight: prev.weight ?? 1,
                enabled: prev.enabled !== false,
            });
            const created = merged.at(-1);
            const rest = merged.slice(0, -1);
            rest.splice(Math.min(at, rest.length), 0, created);
            replaceIndex = null;
            persistSelection(rest);
            dismissOverlays();
            return;
        }
        if (payload.toggleOff) {
            persistSelection(items.filter((item) => !(
                payload.random
                    ? (item.random && item.category === payload.category)
                    : (!item.random
                        && item.category === payload.category
                        && item.text.toLowerCase() === String(payload.text).toLowerCase())
            )));
            return;
        }
        persistSelection(addViewTagItem(items, normalized));
    }

    async function removeFromUserCatalog(category, tag) {
        const catalog = userCatalog();
        if (!Array.isArray(catalog[category])) {
            return false;
        }
        const before = catalog[category].length;
        catalog[category] = catalog[category].filter((entry) => entry.toLowerCase() !== tag.toLowerCase());
        if (catalog[category].length === before) {
            return false;
        }
        // Empty custom categories stay until removed via removeEmptyCategory.
        const ok = await persistUserCatalog(catalog);
        if (ok) {
            persistSelection(items.filter((item) => !(
                !item.random
                && item.category === category
                && item.text.toLowerCase() === tag.toLowerCase()
            )));
        }
        return ok;
    }

    async function removeEmptyCategory(category) {
        if (VIEW_TAG_CATEGORIES.includes(category)) {
            return false;
        }
        const catalog = userCatalog();
        if (!Object.hasOwn(catalog, category)) {
            return false;
        }
        if ((catalog[category] || []).length > 0) {
            return false;
        }
        delete catalog[category];
        const ok = await persistUserCatalog(catalog);
        if (!ok) {
            return false;
        }
        if (filterCategory === category) {
            filterCategory = 'all';
        }
        persistSelection(items.filter((item) => item.category !== category));
        return true;
    }

    function openPicker(options = {}) {
        const keepReplace = Number.isInteger(options.replaceIndex) ? options.replaceIndex : null;
        dismissOverlays();
        replaceIndex = keepReplace;
        if (replaceIndex != null && (replaceIndex < 0 || replaceIndex >= items.length)) {
            replaceIndex = null;
        }
        const picker = document.createElement('div');
        picker.className = 'prompt-view-tags-picker';
        if (replaceIndex != null) {
            picker.classList.add('is-replace');
        }
        activePicker = picker;

        const search = document.createElement('input');
        search.type = 'search';
        search.className = 'prompt-view-tags-search';
        search.placeholder = lang().view_tag_search || 'Search tags…';

        const tabs = document.createElement('div');
        tabs.className = 'prompt-view-tags-tabs';

        const list = document.createElement('div');
        list.className = 'prompt-view-tags-list';

        const footer = document.createElement('div');
        footer.className = 'prompt-view-tags-footer';
        const manualBtn = document.createElement('button');
        manualBtn.type = 'button';
        manualBtn.className = 'prompt-view-tags-manual-btn';
        manualBtn.textContent = lang().view_tag_manual_add || 'Add custom tag…';
        footer.appendChild(manualBtn);

        function rebuildTabs() {
            tabs.replaceChildren();
            const catalog = mergedCatalog();
            const tabDefs = [
                { id: 'all', label: lang().view_tag_all || 'All' },
                ...catalogCategoryKeys(catalog).map((id) => ({ id, label: categoryLabel(id) })),
            ];
            for (const tab of tabDefs) {
                const button = document.createElement('button');
                button.type = 'button';
                const catClass = tab.id === 'all' ? '' : ` cat-${categoryClass(tab.id)}`;
                button.className = `prompt-view-tags-tab${catClass}${filterCategory === tab.id ? ' is-on' : ''}`;
                button.textContent = tab.label;
                if (tab.id !== 'all') {
                    applyCategoryTone(button, tab.id, 'tab');
                }
                button.addEventListener('click', () => {
                    filterCategory = tab.id;
                    rebuildTabs();
                    renderList();
                });
                tabs.appendChild(button);
            }
        }

        function appendCategoryHeader(category, tagsInCategory) {
            const header = document.createElement('div');
            header.className = 'prompt-view-tags-group';
            const headerLabel = document.createElement('span');
            headerLabel.className = 'prompt-view-tags-group-label';
            headerLabel.textContent = categoryLabel(category);
            header.appendChild(headerLabel);

            const canDeleteEmpty = !VIEW_TAG_CATEGORIES.includes(category)
                && tagsInCategory.length === 0
                && Object.hasOwn(userCatalog(), category);
            if (canDeleteEmpty) {
                const delCatBtn = document.createElement('button');
                delCatBtn.type = 'button';
                delCatBtn.className = 'prompt-view-tags-group-delete';
                delCatBtn.textContent = '×';
                delCatBtn.title = lang().view_tag_category_delete || 'Delete empty category';
                delCatBtn.addEventListener('click', async (event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    const confirmed = await showDialog('confirm', {
                        message: (lang().view_tag_category_delete_confirm || 'Delete empty category "{0}"?')
                            .replace('{0}', categoryLabel(category)),
                        yesText: lang().view_tag_delete || 'Delete',
                        noText: lang().cancel || 'Cancel',
                    });
                    if (!confirmed) {
                        return;
                    }
                    await removeEmptyCategory(category);
                    rebuildTabs();
                    renderList();
                });
                header.appendChild(delCatBtn);
            }
            list.appendChild(header);
        }

        function appendRandomOption(category, query) {
            const randomRow = document.createElement('div');
            randomRow.className = `prompt-view-tags-option-row cat-${categoryClass(category)}`;
            applyCategoryTone(randomRow, category, 'row');
            const randomBtn = document.createElement('button');
            randomBtn.type = 'button';
            randomBtn.className = `prompt-view-tags-option cat-${categoryClass(category)} is-random`;
            randomBtn.textContent = lang().view_tag_random || 'Random';
            const randomSelected = items.some((item) => item.random && item.category === category);
            if (randomSelected) {
                randomBtn.classList.add('is-selected');
            }
            randomBtn.addEventListener('click', () => {
                if (replaceIndex != null) {
                    applyPickerChoice({ category, random: true });
                    return;
                }
                if (randomSelected) {
                    applyPickerChoice({ category, random: true, toggleOff: true });
                } else {
                    applyPickerChoice({ category, random: true });
                }
                renderList();
            });
            randomRow.appendChild(randomBtn);
            if (!query || 'random'.includes(query)) {
                list.appendChild(randomRow);
            }
        }

        function appendTagOption(category, tag, query) {
            const tagMatch = !query || tag.toLowerCase().includes(query);
            const aliasKey = tag.toLowerCase().replaceAll(' ', '_');
            const cachedAlias = aliasCache.get(aliasKey) || '';
            const cachedAliasMatch = Boolean(query && cachedAlias?.toLowerCase().includes(query));
            if (query && !tagMatch && aliasCache.has(aliasKey) && !cachedAliasMatch) {
                return;
            }

            const row = document.createElement('div');
            row.className = `prompt-view-tags-option-row cat-${categoryClass(category)}`;
            row.hidden = Boolean(query && !tagMatch && !cachedAliasMatch);
            applyCategoryTone(row, category, 'row');

            const selectBtn = document.createElement('button');
            selectBtn.type = 'button';
            selectBtn.className = `prompt-view-tags-option cat-${categoryClass(category)}`;
            const main = document.createElement('span');
            main.className = 'prompt-view-tags-option-main';
            main.textContent = tag;
            selectBtn.appendChild(main);
            const aliasEl = document.createElement('span');
            aliasEl.className = 'prompt-view-tags-option-alias';
            if (cachedAlias) {
                aliasEl.textContent = cachedAlias;
            } else {
                aliasEl.hidden = true;
            }
            selectBtn.appendChild(aliasEl);

            const selected = items.some((item) => (
                !item.random
                && item.category === category
                && item.text.toLowerCase() === tag.toLowerCase()
            ));
            if (selected) {
                selectBtn.classList.add('is-selected');
            }
            selectBtn.addEventListener('click', () => {
                if (replaceIndex != null) {
                    applyPickerChoice({ text: tag, category, random: false });
                    return;
                }
                if (selected) {
                    applyPickerChoice({ text: tag, category, random: false, toggleOff: true });
                } else {
                    applyPickerChoice({ text: tag, category, random: false });
                }
                renderList();
            });
            row.appendChild(selectBtn);

            if (isUserCatalogTag(category, tag)) {
                const delBtn = document.createElement('button');
                delBtn.type = 'button';
                delBtn.className = 'prompt-view-tags-option-delete';
                delBtn.textContent = '×';
                delBtn.title = lang().view_tag_catalog_delete || 'Delete from catalog';
                delBtn.addEventListener('click', async (event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    const confirmed = await showDialog('confirm', {
                        message: (lang().view_tag_catalog_delete_confirm || 'Delete "{0}" from the user catalog?')
                            .replace('{0}', tag),
                        yesText: lang().view_tag_delete || 'Delete',
                        noText: lang().cancel || 'Cancel',
                    });
                    if (!confirmed) {
                        return;
                    }
                    await removeFromUserCatalog(category, tag);
                    rebuildTabs();
                    renderList();
                });
                row.appendChild(delBtn);
            }

            list.appendChild(row);
            ignorePromise(lookupAlias(tag).then((alias) => {
                if (!row.isConnected) {
                    return;
                }
                if (alias) {
                    aliasEl.textContent = alias;
                    aliasEl.hidden = false;
                }
                if (query) {
                    const aliasMatch = Boolean(alias?.toLowerCase().includes(query));
                    row.hidden = !(tagMatch || aliasMatch);
                }
            }));
        }

        function renderList() {
            list.replaceChildren();
            const query = (search.value || '').trim().toLowerCase();
            const catalog = mergedCatalog();
            const categories = filterCategory === 'all'
                ? catalogCategoryKeys(catalog)
                : [filterCategory];

            for (const category of categories) {
                const tagsInCategory = catalog[category] || [];
                appendCategoryHeader(category, tagsInCategory);
                appendRandomOption(category, query);
                for (const tag of tagsInCategory) {
                    appendTagOption(category, tag, query);
                }
            }

            if (![...list.children].some((child) => !child.hidden && !child.classList.contains('prompt-view-tags-group'))) {
                const empty = document.createElement('div');
                empty.className = 'prompt-view-tags-list-empty';
                empty.textContent = lang().view_tag_no_match || 'No matching tags';
                list.appendChild(empty);
            }
            requestAnimationFrame(() => repositionActivePicker());
        }

        search.addEventListener('input', () => renderList());
        manualBtn.addEventListener('click', (event) => {
            event.preventDefault();
            openManualAdd();
        });

        picker.append(search, tabs, list, footer);
        document.body.appendChild(picker);
        rebuildTabs();
        renderList();
        repositionActivePicker();
        requestAnimationFrame(() => repositionActivePicker());
        search.focus();

        const onDoc = (event) => {
            if (isDialogOpen()) {
                return;
            }
            if (picker.contains(event.target) || addButton.contains(event.target) || activeManual?.contains(event.target)) {
                return;
            }
            dismissOverlays();
        };
        document.addEventListener('pointerdown', onDoc, true);
        picker._onDoc = onDoc;
    }

    function findExistingCatalogTag(text) {
        const needle = tagKey(text);
        if (!needle) {
            return null;
        }
        const catalog = mergedCatalog();
        for (const category of catalogCategoryKeys(catalog)) {
            const hit = (catalog[category] || []).find((entry) => tagKey(entry) === needle);
            if (hit) {
                return { category, tag: hit };
            }
        }
        return null;
    }

    function openManualAdd() {
        // Avoid stacking on the picker list.
        closeFloating(activePicker);
        activePicker = null;
        if (typeof activeManual?._cleanupSuggest === 'function') {
            activeManual._cleanupSuggest();
        }
        closeFloating(activeManual);
        activeManual = null;

        const panel = document.createElement('div');
        panel.className = 'prompt-view-tags-manual';
        activeManual = panel;

        const heading = document.createElement('div');
        heading.className = 'prompt-view-tags-editor-heading';
        heading.textContent = lang().view_tag_manual_add || 'Add custom tag';

        const inputWrap = document.createElement('div');
        inputWrap.className = 'prompt-view-tags-manual-input-wrap';
        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'prompt-view-tags-manual-input';
        input.placeholder = lang().view_tag_manual_placeholder || 'Type a tag…';
        inputWrap.appendChild(input);
        // Host on body so the list is not clipped by the manual panel scrollbar.
        const suggestBox = document.createElement('div');
        suggestBox.className = 'prompt-view-tags-suggest';
        suggestBox.hidden = true;
        document.body.appendChild(suggestBox);

        const categoryWrap = document.createElement('div');
        categoryWrap.className = 'prompt-view-tags-editor-field is-full';
        const categoryCaption = document.createElement('span');
        categoryCaption.textContent = lang().view_tag_category || 'Category';
        const categoryRow = document.createElement('div');
        categoryRow.className = 'prompt-view-tags-category-row has-color';
        const categorySelect = document.createElement('select');
        categorySelect.className = 'prompt-view-tags-editor-category';
        const catalog = mergedCatalog();
        for (const key of catalogCategoryKeys(catalog)) {
            const option = document.createElement('option');
            option.value = key;
            option.textContent = categoryLabel(key);
            categorySelect.appendChild(option);
        }
        if (filterCategory !== 'all' && [...categorySelect.options].some((opt) => opt.value === filterCategory)) {
            categorySelect.value = filterCategory;
        }
        const newCategoryInput = document.createElement('input');
        newCategoryInput.type = 'text';
        newCategoryInput.className = 'prompt-view-tags-manual-input prompt-view-tags-new-category';
        newCategoryInput.placeholder = lang().view_tag_new_category_placeholder || 'New category…';
        newCategoryInput.title = lang().view_tag_new_category_hint
            || 'Fill this to create a new category. Leave empty to use the dropdown.';
        const colorInput = document.createElement('input');
        colorInput.type = 'color';
        colorInput.className = 'prompt-view-tags-category-color';
        colorInput.value = normalizeHexColor('#e07a5f');
        colorInput.title = lang().view_tag_category_color || 'Category color';
        colorInput.disabled = true;
        const syncColorEnabled = () => {
            const creating = Boolean((newCategoryInput.value || '').trim());
            colorInput.disabled = !creating;
            colorInput.classList.toggle('is-enabled', creating);
        };
        newCategoryInput.addEventListener('input', syncColorEnabled);
        syncColorEnabled();
        categoryRow.append(categorySelect, newCategoryInput, colorInput);
        categoryWrap.append(categoryCaption, categoryRow);

        const actions = document.createElement('div');
        actions.className = 'prompt-view-tags-editor-actions';
        const saveBtn = document.createElement('button');
        saveBtn.type = 'button';
        saveBtn.className = 'is-primary';
        saveBtn.textContent = lang().view_tag_manual_save || 'Save to catalog & select';
        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.textContent = lang().cancel || 'Cancel';
        actions.append(saveBtn, cancelBtn);

        panel.append(heading, inputWrap, categoryWrap, actions);
        document.body.appendChild(panel);
        positionFloating(panel, bar.getBoundingClientRect(), {
            width: Math.min(360, Math.max(280, container.getBoundingClientRect().width)),
            maxHeight: 420,
        });
        panel.style.zIndex = '10003';

        const hideSuggestions = () => {
            suggestBox.hidden = true;
            suggestBox.replaceChildren();
        };

        const positionSuggestBox = () => {
            if (suggestBox.hidden) {
                return;
            }
            const rect = input.getBoundingClientRect();
            const width = Math.max(rect.width, 220);
            positionFloating(suggestBox, rect, {
                width,
                maxHeight: Math.min(240, Math.floor(globalThis.innerHeight * 0.4)),
            });
            suggestBox.style.zIndex = '10004';
        };

        const renderSuggestions = (suggestions) => {
            suggestBox.replaceChildren();
            if (!suggestions.length) {
                hideSuggestions();
                return;
            }
            for (const item of suggestions) {
                const row = document.createElement('button');
                row.type = 'button';
                row.className = 'prompt-view-tags-suggest-item';
                row.innerHTML = item.html;
                row.title = item.plain;
                row.addEventListener('click', (event) => {
                    event.preventDefault();
                    input.value = toStoredTag(item.prompt);
                    hideSuggestions();
                    input.focus();
                });
                suggestBox.appendChild(row);
            }
            suggestBox.hidden = false;
            positionSuggestBox();
            requestAnimationFrame(() => positionSuggestBox());
        };

        const onSuggest = debounce(async () => {
            // Search uses underscores; the input itself keeps spaces.
            const suggestions = await fetchTagSuggestions(input.value);
            if (activeManual !== panel) {
                return;
            }
            renderSuggestions(suggestions);
        }, 80);

        input.addEventListener('input', onSuggest);

        const onSuggestReposition = () => positionSuggestBox();
        globalThis.addEventListener('resize', onSuggestReposition);
        globalThis.addEventListener('scroll', onSuggestReposition, true);

        const cleanupSuggest = () => {
            hideSuggestions();
            suggestBox.remove();
            globalThis.removeEventListener('resize', onSuggestReposition);
            globalThis.removeEventListener('scroll', onSuggestReposition, true);
            panel._cleanupSuggest = null;
        };
        panel._cleanupSuggest = cleanupSuggest;

        const closeManual = () => {
            cleanupSuggest();
            closeFloating(activeManual);
            activeManual = null;
        };

        cancelBtn.addEventListener('click', () => {
            closeManual();
        });

        saveBtn.addEventListener('click', async () => {
            const text = toStoredTag(input.value);
            if (!text) {
                input.focus();
                return;
            }
            const existing = findExistingCatalogTag(text);
            if (existing) {
                await showDialog('info', {
                    message: (lang().view_tag_manual_exists || '"{0}" already exists in {1}.')
                        .replace('{0}', existing.tag)
                        .replace('{1}', categoryLabel(existing.category)),
                });
                return;
            }
            const newCategory = (newCategoryInput.value || '').trim();
            const category = newCategory || categorySelect.value;
            if (!category) {
                newCategoryInput.focus();
                return;
            }
            const catalogKeys = catalogCategoryKeys(mergedCatalog()).map((key) => key.toLowerCase());
            if (newCategory && catalogKeys.includes(newCategory.toLowerCase())) {
                await showDialog('info', {
                    message: (lang().view_tag_category_exists || 'Category "{0}" already exists.')
                        .replace('{0}', newCategory),
                });
                return;
            }
            const catalog = userCatalog();
            if (!Array.isArray(catalog[category])) {
                catalog[category] = [];
            }
            catalog[category].push(text);
            const colorOverrides = newCategory
                ? { [category]: normalizeHexColor(colorInput.value, '#e07a5f') }
                : {};
            await persistUserCatalog(catalog, colorOverrides);
            applyPickerChoice({ text, category, random: false });
            // replace mode already dismisses inside applyPickerChoice
            if (!activePicker && !activeManual) {
                return;
            }
            dismissOverlays();
        });

        const onDoc = (event) => {
            if (isDialogOpen()) {
                return;
            }
            if (
                panel.contains(event.target)
                || suggestBox.contains(event.target)
                || addButton.contains(event.target)
            ) {
                return;
            }
            closeManual();
        };
        document.addEventListener('pointerdown', onDoc, true);
        panel._onDoc = onDoc;
        input.focus();
    }

    addButton.addEventListener('click', (event) => {
        event.preventDefault();
        if (activePicker) {
            dismissOverlays();
            return;
        }
        openPicker();
    });

    bindCharacterChipWatchers();
    renderChips();

    return {
        getItems() {
            return items.map((item) => ({ ...item }));
        },
        setItems(nextItems) {
            persistSelection(nextItems);
        },
        syncFromSettings() {
            const catalog = packUserViewTags(
                globalThis.globalSettings?.view_tags_user || emptyViewTagsCatalog()
            );
            if (globalThis.globalSettings) {
                globalThis.globalSettings.view_tags_user = catalog;
            }
            if (globalThis.cachedFiles) {
                globalThis.cachedFiles.viewTagsUser = catalog;
            }
            items = normalizeViewTagItems(globalThis.globalSettings?.view_tag_items);
            if (activeEditor && editorTargetKey
                && !items.some((item) => itemKey(item) === editorTargetKey)) {
                closeWeightEditor();
            }
            bindCharacterChipWatchers();
            renderChips();
        },
        syncCharacters() {
            bindCharacterChipWatchers();
            renderChips();
        },
        updateLanguage() {
            renderChips();
            if (activePicker || activeEditor || activeManual) {
                dismissOverlays();
            }
        },
        hasActiveTags() {
            return items.length > 0;
        },
    };
}
