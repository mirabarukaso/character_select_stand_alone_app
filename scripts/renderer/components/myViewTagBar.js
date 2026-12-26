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
import { lookupPromptTag, lookupTagHoverTip } from '../prompt/promptTagMode.js';
import { groupToColorKey, groupToShell } from '../prompt/promptSerialize.js';
import { isOcSlotType } from '../prompt/characterSlots.js';
import { attachEditorAutocomplete } from './myPromptPinnedTagBar.js';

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

function searchClearIcon() {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'M4.2 4.2l7.6 7.6M11.8 4.2l-7.6 7.6');
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '1.6');
    path.setAttribute('stroke-linecap', 'round');
    svg.appendChild(path);
    return svg;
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

function isCjkText(text) {
    const value = String(text || '');
    const cjk = value.match(/[\u3400-\u9fff\uf900-\ufaff]/g);
    if (!cjk) {
        return false;
    }
    const letters = value.replaceAll(/\s+/g, '');
    return cjk.join('').length >= Math.max(1, Math.ceil(letters.length * 0.35));
}

function uiIsZh() {
    return String(globalThis.globalSettings?.language || '').toLowerCase().startsWith('zh');
}

function listAliasText(looked, tag) {
    const parts = String(looked?.aliases || looked?.alias || '')
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean);
    const displayKey = String(tag || '').trim().toLowerCase().replaceAll(' ', '_');
    if (uiIsZh()) {
        return parts.find((item) => isCjkText(item)) || '';
    }
    return parts.find((item) => (
        !isCjkText(item)
        && item.toLowerCase().replaceAll(' ', '_') !== displayKey
    )) || '';
}

function applyCategoryPill(el, group) {
    const hasGroup = group != null && group !== '';
    const colorKey = hasGroup ? (groupToColorKey(group) || 'manual') : 'manual';
    const shell = hasGroup ? groupToShell(group) : null;
    const label = hasGroup
        ? (lang()[`prompt_tag_color_${colorKey}`] || colorKey)
        : (lang().tag_edit_manual || 'Manual');
    const shellClass = shell ? ` shell-${shell}` : '';
    el.className = `tag-suggest-cat color-${colorKey}${shellClass}`;
    el.textContent = label;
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
        const showTranslation = globalThis.globalSettings?.language !== 'en-US';
        if (globalThis.inBrowser) {
            suggestions = await sendWebSocketMessage({ type: 'API', method: 'tagGet', params: [query, showTranslation] });
        } else if (globalThis.api?.tagGet) {
            suggestions = await globalThis.api.tagGet(query, showTranslation);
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

    const settingsRow = document.getElementById('prompt-textbox-settings');
    if (settingsRow) {
        let addGrid = settingsRow.querySelector('.prompt-add-grid');
        if (!addGrid) {
            addGrid = document.createElement('div');
            addGrid.className = 'prompt-add-grid';
            addGrid.dataset.layoutNoEmptyDrag = 'true';
            settingsRow.insertBefore(addGrid, settingsRow.firstChild);
        }
        addGrid.appendChild(addButton);
    } else {
        bar.appendChild(addButton);
    }

    const chips = document.createElement('div');
    chips.className = 'prompt-view-tags-chips';
    chips.dataset.layoutNoEmptyDrag = 'true';
    bar.dataset.layoutNoEmptyDrag = 'true';

    bar.appendChild(chips);
    container.appendChild(bar);

    let items = normalizeViewTagItems(globalThis.globalSettings?.view_tag_items);
    const mirrorTagHosts = new Set();
    let pickerPage = 'character';
    let favFilter = false;
    let filterCategory = 'all';
    let pickerSearchQuery = '';
    let dragFrom = -1;
    let activePicker = null;
    let activePickerAnchor = addButton;
    let activeEditor = null;
    let activeManual = null;
    let editorTargetKey = null;
    /** When set, picker replaces this selection index instead of toggle-adding. */
    let replaceIndex = null;
    let replaceCharacter = null;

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
        renderAllChips();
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
        const promptBox = container.closest('#prompt-text-container') || container;
        const width = Math.max(promptBox.getBoundingClientRect().width - 8, 280);
        const anchor = activePickerAnchor?.isConnected ? activePickerAnchor : addButton;
        positionFloating(activePicker, anchor.getBoundingClientRect(), {
            width,
            maxHeight: 720,
        });
    }

    function dismissOverlays() {
        const liveSearch = activePicker?.querySelector('.prompt-view-tags-search');
        if (liveSearch) {
            pickerSearchQuery = liveSearch.value;
        }
        document.querySelectorAll('.prompt-character-oc-form').forEach((el) => {
            el._autocomplete?.dispose?.();
            el._autocomplete = null;
        });
        globalThis.characterChipBar?.hidePreview?.();
        closeFloating(activePicker);
        closeWeightEditor();
        if (typeof activeManual?._cleanupSuggest === 'function') {
            activeManual._cleanupSuggest();
        }
        closeFloating(activeManual);
        activePicker = null;
        activePickerAnchor = addButton;
        activeManual = null;
        replaceIndex = null;
        replaceCharacter = null;
    }

    function renderChips(target = chips) {
        target.replaceChildren();
        const addTitle = lang().view_tag_add || 'Add view tag';
        addButton.textContent = lang().prompt_add_label || '+ Tag';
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

            chip.addEventListener('contextmenu', (event) => {
                event.preventDefault();
                event.stopPropagation();
                pickerPage = 'tags';
                filterCategory = item.category;
                openPicker({
                    replaceIndex: index,
                    anchor: chip.closest('.character-mirror-panel')
                        ? document.querySelector('.character-mirror-toggle')
                        : undefined,
                });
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

            target.appendChild(chip);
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
        if (target === chips) {
            container.hidden = items.length === 0;
        }
    }

    function renderAllChips() {
        renderChips();
        for (const host of mirrorTagHosts) {
            if (!host.isConnected) {
                mirrorTagHosts.delete(host);
                continue;
            }
            renderChips(host);
        }
    }

    function renderMirrorTags(host) {
        if (!(host instanceof Element)) {
            return;
        }
        for (const oldHost of mirrorTagHosts) {
            if (!oldHost.isConnected) {
                mirrorTagHosts.delete(oldHost);
            }
        }
        mirrorTagHosts.add(host);
        renderChips(host);
    }

    function updateCharacterQuota() {
        const el = document.querySelector('.prompt-view-tags-picker .prompt-character-quota');
        if (!el) {
            return;
        }
        const L = lang();
        const regional = Boolean(globalThis.globalSettings?.regional_condition);
        if (regional) {
            const sides = globalThis.characterSlots?.getRegional?.() || { left: [], right: [] };
            el.classList.remove('is-warn');
            el.textContent = (L.character_quota_regional || 'L {0}/{1} · R {2}/{3}')
                .replace('{0}', String(sides.left.length))
                .replace('{1}', '2')
                .replace('{2}', String(sides.right.length))
                .replace('{3}', '2');
            return;
        }
        const count = globalThis.characterSlots?.getNormal?.()?.length || 0;
        el.classList.remove('is-warn');
        el.textContent = (L.character_quota_normal || '{0} / {1}')
            .replace('{0}', String(count))
            .replace('{1}', '4');
    }

    function openWeightEditor(index, anchor) {
        const item = items[index];
        if (!item) {
            dismissOverlays();
            return;
        }
        const targetKey = itemKey(item);
        if (activeEditor?.isConnected && editorTargetKey === targetKey) {
            closeWeightEditor();
            return;
        }
        dismissOverlays();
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
            const tagChips = document.querySelectorAll(
                `.prompt-view-tags-chips .prompt-view-tag-chip[data-index="${at}"]`
            );
            for (const chip of tagChips) {
                chip.classList.toggle('is-disabled', live.enabled === false);
                const label = chip.querySelector('.prompt-view-tag-chip-label');
                if (label) {
                    label.textContent = chipLabel(live);
                }
                if (live.enabled === false) {
                    chip.title = lang().view_tag_disabled_tip || 'Disabled — not inserted into prompt';
                } else if (live.random) {
                    chip.title = `${categoryLabel(live.category)} / random`;
                } else if (Object.hasOwn(patch, 'enabled')) {
                    chip.title = '';
                    ignorePromise(lookupTagHoverTip(live.text).then((tip) => {
                        if (chip.isConnected && !chip.classList.contains('is-disabled')) {
                            chip.title = tip || '';
                        }
                    }));
                }
            }
            if (refreshChips) {
                renderAllChips();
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
            openPicker({
                replaceIndex: at,
                anchor: anchor.closest('.character-mirror-panel')
                    ? document.querySelector('.character-mirror-toggle')
                    : undefined,
            });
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
        const lockedSide = options.side === 'left' || options.side === 'right' ? options.side : '';
        const pickerAnchor = options.anchor instanceof Element ? options.anchor : addButton;
        const keepReplace = Number.isInteger(options.replaceIndex) ? options.replaceIndex : null;
        const keepCharacterReplace = Number.isInteger(options.characterReplaceIndex)
            ? { side: options.characterReplaceSide, index: options.characterReplaceIndex }
            : null;
        dismissOverlays();
        activePickerAnchor = pickerAnchor;
        replaceIndex = keepReplace;
        replaceCharacter = keepCharacterReplace;
        if (replaceIndex != null && (replaceIndex < 0 || replaceIndex >= items.length)) {
            replaceIndex = null;
        }
        const picker = document.createElement('div');
        picker.className = 'prompt-view-tags-picker';
        if (replaceIndex != null) {
            picker.classList.add('is-replace');
        }
        activePicker = picker;

        if (pickerPage === 'character' && filterCategory !== '__character' && filterCategory !== '__oc') {
            filterCategory = '__character';
        }
        if (pickerPage === 'tags' && (filterCategory === '__character' || filterCategory === '__oc')) {
            filterCategory = 'all';
        }

        const searchWrap = document.createElement('div');
        searchWrap.className = 'prompt-view-tags-search-wrap';
        const search = document.createElement('input');
        search.type = 'search';
        search.className = 'prompt-view-tags-search';
        search.placeholder = lang().view_tag_search || 'Search tags…';
        search.value = pickerSearchQuery;
        search.autocomplete = 'off';
        const searchClear = document.createElement('button');
        searchClear.type = 'button';
        searchClear.className = 'prompt-view-tags-search-clear';
        searchClear.title = lang().view_tag_search_clear || 'Clear search';
        searchClear.setAttribute('aria-label', searchClear.title);
        searchClear.appendChild(searchClearIcon());
        searchWrap.append(search, searchClear);

        function syncSearchClear() {
            searchClear.hidden = !search.value;
        }
        syncSearchClear();

        const pages = document.createElement('div');
        pages.className = 'prompt-picker-pages';
        const characterPageBtn = document.createElement('button');
        characterPageBtn.type = 'button';
        characterPageBtn.className = 'prompt-picker-page';
        characterPageBtn.textContent = lang().picker_page_character || 'Characters';
        const tagsPageBtn = document.createElement('button');
        tagsPageBtn.type = 'button';
        tagsPageBtn.className = 'prompt-picker-page';
        tagsPageBtn.textContent = lang().picker_page_tags || 'Tags';
        pages.append(characterPageBtn, tagsPageBtn);

        const tabs = document.createElement('div');
        tabs.className = 'prompt-view-tags-tabs';

        let pickerSide = lockedSide || 'left';
        const sideRow = document.createElement('div');
        sideRow.className = 'prompt-view-tags-tabs prompt-character-side-tabs';
        sideRow.hidden = true;
        const count = document.createElement('div');
        count.className = 'prompt-character-picker-count';
        count.hidden = true;
        const favSwitch = document.createElement('button');
        favSwitch.type = 'button';
        favSwitch.className = 'prompt-fav-switch';
        const favTrack = document.createElement('span');
        favTrack.className = 'prompt-fav-switch-track';
        const favKnob = document.createElement('span');
        favKnob.className = 'prompt-fav-switch-knob';
        favTrack.appendChild(favKnob);
        const favLabel = document.createElement('span');
        favLabel.textContent = lang().character_fav_only || 'Favorites';
        favSwitch.append(favTrack, favLabel);
        const quota = document.createElement('div');
        quota.className = 'prompt-character-quota';
        const tabline = document.createElement('div');
        tabline.className = 'prompt-picker-tabline';
        tabline.append(tabs, favSwitch, quota);

        const list = document.createElement('div');
        list.className = 'prompt-view-tags-list';
        list._count = count;

        const ocForm = document.createElement('div');
        ocForm.className = 'prompt-character-oc-form';
        ocForm.hidden = true;
        globalThis.characterChipBar?.mountOcForm?.(ocForm, () => renderList());

        const footer = document.createElement('div');
        footer.className = 'prompt-view-tags-footer';
        const manualBtn = document.createElement('button');
        manualBtn.type = 'button';
        manualBtn.className = 'prompt-view-tags-manual-btn';
        manualBtn.textContent = lang().view_tag_manual_add || 'Add custom tag…';
        footer.appendChild(manualBtn);

        function setPickerPage(page) {
            globalThis.characterChipBar?.hidePreview?.();
            pickerPage = page === 'tags' ? 'tags' : 'character';
            if (pickerPage === 'character') {
                if (filterCategory !== '__character' && filterCategory !== '__oc') {
                    filterCategory = '__character';
                }
            } else if (filterCategory === '__character' || filterCategory === '__oc') {
                filterCategory = 'all';
            }
            rebuildTabs();
            renderList();
        }

        function rebuildTabs() {
            tabs.replaceChildren();
            characterPageBtn.classList.toggle('is-on', pickerPage === 'character');
            tagsPageBtn.classList.toggle('is-on', pickerPage === 'tags');
            const catalog = mergedCatalog();
            const tabDefs = pickerPage === 'character'
                ? [
                    { id: '__character', label: lang().character_add || 'Character' },
                    { id: '__oc', label: lang().character_add_oc || 'OC' },
                ]
                : [
                    { id: 'all', label: lang().view_tag_all || 'All' },
                    ...catalogCategoryKeys(catalog).map((id) => ({ id, label: categoryLabel(id) })),
                ];
            for (const tab of tabDefs) {
                const button = document.createElement('button');
                button.type = 'button';
                const catalogTab = tab.id !== 'all' && tab.id !== '__character' && tab.id !== '__oc';
                const catClass = catalogTab ? ` cat-${categoryClass(tab.id)}` : '';
                button.className = `prompt-view-tags-tab${catClass}${filterCategory === tab.id ? ' is-on' : ''}`;
                button.textContent = tab.label;
                if (catalogTab) {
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
            const rawCached = aliasCache.get(aliasKey) || '';
            const cachedAlias = rawCached && (uiIsZh() || !isCjkText(rawCached)) ? rawCached : '';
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
            const categoryPill = document.createElement('span');
            applyCategoryPill(categoryPill, null);
            selectBtn.appendChild(categoryPill);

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
            ignorePromise(lookupPromptTag(tag).then((looked) => {
                if (!row.isConnected) {
                    return;
                }
                applyCategoryPill(categoryPill, looked?.known ? looked.group : null);
                const alias = listAliasText(looked, tag);
                aliasCache.set(aliasKey, alias);
                if (alias) {
                    aliasEl.textContent = alias;
                    aliasEl.hidden = false;
                } else {
                    aliasEl.textContent = '';
                    aliasEl.hidden = true;
                }
                if (query) {
                    const aliasMatch = Boolean(alias?.toLowerCase().includes(query));
                    row.hidden = !(tagMatch || aliasMatch);
                }
            }));
        }

        function renderSideSwitch() {
            sideRow.replaceChildren();
            const regional = Boolean(globalThis.globalSettings?.regional_condition);
            const characterPage = filterCategory === '__character' || filterCategory === '__oc';
            sideRow.hidden = Boolean(lockedSide) || !(regional && characterPage);
            if (sideRow.hidden) {
                return;
            }
            const L = lang();
            for (const side of ['left', 'right']) {
                const button = document.createElement('button');
                button.type = 'button';
                button.className = `prompt-view-tags-tab${pickerSide === side ? ' is-on' : ''}`;
                button.textContent = side === 'left'
                    ? (L.regional_character_left || 'Left')
                    : (L.regional_character_right || 'Right');
                button.addEventListener('click', () => {
                    pickerSide = side;
                    renderList();
                });
                sideRow.appendChild(button);
            }
        }

        // eslint-disable-next-line sonarjs/cognitive-complexity
        function renderList() {
            globalThis.characterChipBar?.hidePreview?.();
            list.replaceChildren();
            const query = (search.value || '').trim().toLowerCase();
            const characterPage = filterCategory === '__character' || filterCategory === '__oc';
            list.classList.toggle('is-character-page', characterPage);
            footer.hidden = characterPage;
            favSwitch.hidden = !characterPage;
            quota.hidden = !characterPage;
            favSwitch.classList.toggle('is-on', favFilter);
            favSwitch.setAttribute('aria-pressed', favFilter ? 'true' : 'false');
            favLabel.textContent = lang().character_fav_only || 'Favorites';
            updateCharacterQuota();
            ocForm.hidden = filterCategory !== '__oc';
            if (!characterPage) {
                search.placeholder = lang().view_tag_search || 'Search tags…';
            } else if (filterCategory === '__oc') {
                search.placeholder = lang().character_oc_name || 'Name';
            } else {
                search.placeholder = lang().character_search || 'Search characters…';
            }
            renderSideSwitch();
            if (characterPage) {
                const side = globalThis.globalSettings?.regional_condition ? pickerSide : 'normal';
                globalThis.characterChipBar?.fillCatalog?.(list, {
                    mode: filterCategory === '__oc' ? 'oc' : 'character',
                    side,
                    query: search.value,
                    favOnly: favFilter,
                    replaceIndex: replaceCharacter?.side === side ? replaceCharacter.index : null,
                });
                requestAnimationFrame(() => repositionActivePicker());
                return;
            }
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

        favSwitch.addEventListener('click', (event) => {
            event.preventDefault();
            favFilter = !favFilter;
            renderList();
        });
        characterPageBtn.addEventListener('click', (event) => {
            event.preventDefault();
            setPickerPage('character');
        });
        tagsPageBtn.addEventListener('click', (event) => {
            event.preventDefault();
            setPickerPage('tags');
        });
        search.addEventListener('input', () => {
            pickerSearchQuery = search.value;
            syncSearchClear();
            renderList();
        });
        searchClear.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            search.value = '';
            pickerSearchQuery = '';
            syncSearchClear();
            renderList();
            search.focus({ preventScroll: true });
        });
        manualBtn.addEventListener('click', (event) => {
            event.preventDefault();
            openManualAdd(manualBtn);
        });

        picker.append(pages, searchWrap, tabline, sideRow, list, ocForm, footer);
        document.body.appendChild(picker);
        rebuildTabs();
        renderList();
        repositionActivePicker();
        requestAnimationFrame(() => repositionActivePicker());

        const onDoc = (event) => {
            if (isDialogOpen()) {
                return;
            }
            const hoverPanel = document.getElementById('prompt-character-hover');
            const suggest = event.target instanceof Element
                && event.target.closest('.prompt-view-tags-suggest, .prompt-pinned-tag-suggest');
            if (suggest || picker.contains(event.target) || addButton.contains(event.target)
                || activeManual?.contains(event.target)
                || hoverPanel?.contains(event.target)) {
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

    function openManualAdd(anchorBtn) {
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
        const placeManualPanel = () => {
            if (!anchorBtn?.isConnected) {
                return;
            }
            const pickerRect = activePicker?.isConnected ? activePicker.getBoundingClientRect() : null;
            const btnRect = anchorBtn.getBoundingClientRect();
            const gap = 8;
            const left = (pickerRect?.left ?? btnRect.left) + 8;
            const width = Math.max(240, (pickerRect?.width ?? btnRect.width) - 16);
            const spaceAbove = btnRect.top - (pickerRect?.top ?? 8) - gap;
            const maxHeight = Math.max(160, spaceAbove - 8);
            panel.style.position = 'fixed';
            panel.style.margin = '0';
            panel.style.right = 'auto';
            panel.style.bottom = 'auto';
            panel.style.left = `${left}px`;
            panel.style.width = `${width}px`;
            panel.style.zIndex = '10005';
            panel.style.pointerEvents = 'auto';
            panel.style.maxHeight = `${maxHeight}px`;
            panel.style.overflow = 'auto';
            const height = Math.min(panel.offsetHeight || maxHeight, maxHeight);
            const top = Math.max((pickerRect?.top ?? 8) + 8, btnRect.top - gap - height);
            panel.style.top = `${top}px`;
        };
        placeManualPanel();
        requestAnimationFrame(placeManualPanel);

        const autocomplete = attachEditorAutocomplete(input, panel);
        const cleanupSuggest = () => {
            autocomplete.dispose();
            panel._cleanupSuggest = null;
        };
        panel._cleanupSuggest = cleanupSuggest;

        const closeManual = () => {
            cleanupSuggest();
            closeFloating(activeManual);
            activeManual = null;
        };

        cancelBtn.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            closeManual();
        });

        saveBtn.addEventListener('click', async (event) => {
            event.preventDefault();
            event.stopPropagation();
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
            const target = event.target;
            if (
                panel.contains(target)
                || addButton.contains(target)
                || activePicker?.contains(target)
                || (target instanceof Element && target.closest('.prompt-view-tags-suggest, .prompt-pinned-tag-suggest'))
            ) {
                return;
            }
            closeManual();
        };
        document.addEventListener('pointerdown', onDoc, true);
        panel._onDoc = onDoc;
        input.focus({ preventScroll: true });
    }

    addButton.addEventListener('click', (event) => {
        event.preventDefault();
        if (activePicker) {
            dismissOverlays();
            return;
        }
        openPicker();
    });

    renderChips();

    return {
        getItems() {
            return items.map((item) => ({ ...item }));
        },
        renderMirrorTags,
        openMirrorPicker(anchor) {
            pickerPage = 'tags';
            filterCategory = 'all';
            openPicker({ anchor });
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
            renderAllChips();
        },
        syncCharacters() {
            globalThis.characterChipBar?.refresh?.();
        },
        closePicker() {
            dismissOverlays();
        },
        updateCharacterQuota,
        showCharacterQuotaWarning(text) {
            const el = document.querySelector('.prompt-view-tags-picker .prompt-character-quota');
            if (!el) {
                return;
            }
            el.hidden = false;
            el.textContent = text || '';
            el.classList.add('is-warn');
        },
        openCharacterPicker(side, { slotIndex, type, anchor } = {}) {
            if (!['normal', 'left', 'right'].includes(side)) {
                return;
            }
            pickerPage = 'character';
            filterCategory = isOcSlotType(type) ? '__oc' : '__character';
            openPicker({
                side,
                anchor,
                characterReplaceSide: side,
                characterReplaceIndex: Number.isInteger(slotIndex) ? slotIndex : null,
            });
        },
        repositionPicker() {
            repositionActivePicker();
        },
        updateLanguage() {
            renderAllChips();
            if (activePicker || activeEditor || activeManual) {
                dismissOverlays();
            }
        },
        hasActiveTags() {
            return items.length > 0;
        },
    };
}
