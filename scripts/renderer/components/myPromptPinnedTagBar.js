import { setupCheckbox } from './myCheckbox.js';
import { setupSlider } from './mySlider.js';
import {
    appearanceForPinnedItem,
    emptyPromptPinnedTags,
    joinPromptBox,
    movePinnedItem,
    normalizePromptPinnedTags,
    orderPinnedItems,
    PROMPT_PINNED_BOXES,
    serializePinnedBox,
} from '../prompt/promptPinnedTags.js';
import { decorateSuggestionCategories, groupToColorKey, splitTopLevelCommas, WEIGHT_UI_MAX } from '../prompt/promptSerialize.js';
import {
    getPromptTextColor,
    loadAndApplyPromptTagStyles,
    lookupPromptTag,
    lookupTagHoverTip,
    resolveTagHoverTip,
} from '../prompt/promptTagMode.js';
import { sendWebSocketMessage } from '../../webserver/front/wsRequest.js';

const CAT = '[PromptPinnedTagBar]';
const DRAG_THRESHOLD_PX = 6;

function lang() {
    return globalThis.cachedFiles?.language?.[globalThis.globalSettings?.language] || {};
}

function debounce(func, wait) {
    let timeout;
    return function (...args) {
        clearTimeout(timeout);
        timeout = setTimeout(() => func.apply(this, args), wait);
    };
}

/** Match view-tags: flip above when there isn't room below the anchor. */
function positionFloating(el, anchorRect, options = {}) {
    const gap = options.gap ?? 6;
    const maxHeight = Math.min(options.maxHeight || 420, globalThis.innerHeight * 0.85);
    const width = Math.min(
        Math.max(options.width || 300, 200),
        Math.max(200, globalThis.innerWidth - 16)
    );
    let left = anchorRect.left + globalThis.scrollX;
    left = Math.min(left, globalThis.scrollX + globalThis.innerWidth - width - 8);
    left = Math.max(globalThis.scrollX + 8, left);

    el.style.position = 'absolute';
    el.style.zIndex = String(options.zIndex || 10005);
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

function toSearchToken(text) {
    return String(text || '').trim().replaceAll(' ', '_');
}

function toStoredTag(text) {
    return String(text || '').trim().replaceAll('_', ' ');
}

function manualCategoryLabel() {
    return lang().tag_edit_manual || 'Manual';
}

function categoryLabelForGroup(group) {
    if (group == null || group === '') {
        return manualCategoryLabel();
    }
    const key = groupToColorKey(group);
    return lang()[`prompt_tag_color_${key}`] || key || manualCategoryLabel();
}

function colorKeyForGroup(group) {
    if (group == null || group === '') {
        return 'manual';
    }
    const key = groupToColorKey(group);
    return key || 'manual';
}

/**
 * Resolve each comma-separated member to a category pill descriptor.
 * @returns {Promise<Array<{ text: string, group: number|null, label: string, colorKey: string, known: boolean }>>}
 */
async function resolveMemberCategories(rawText) {
    const members = splitTopLevelCommas(rawText);
    if (members.length === 0) {
        return [];
    }
    const results = await Promise.all(members.map(async (member) => {
        const looked = await lookupPromptTag(member);
        const known = Boolean(looked?.known && looked.group != null
            && groupToColorKey(looked.group) !== 'special');
        const group = known ? looked.group : null;
        return {
            text: member,
            group,
            label: categoryLabelForGroup(group),
            colorKey: colorKeyForGroup(group),
            known,
            alias: looked?.alias ? String(looked.alias) : '',
        };
    }));
    return results;
}

function primaryGroupFromMembers(members) {
    const known = members.find((entry) => entry.known && entry.group != null);
    return known ? known.group : null;
}

function renderCategoryPills(host, members) {
    if (!host) {
        return;
    }
    const pills = host.querySelector('.prompt-view-tags-editor-category-pills');
    if (!pills) {
        return;
    }
    pills.replaceChildren();
    if (!members.length) {
        host.hidden = true;
        return;
    }
    host.hidden = false;
    for (const entry of members) {
        const pill = document.createElement('div');
        pill.className = `prompt-view-tags-editor-category-value color-${entry.colorKey || 'special'}`;
        pill.textContent = entry.label;
        if (members.length > 1 && entry.text) {
            pill.title = entry.text;
        }
        pills.appendChild(pill);
    }
}

function parseSuggestionPrompt(html) {
    const source = String(html || '');
    const boldStart = source.indexOf('<b>');
    const boldEnd = source.indexOf('</b>');
    const raw = boldStart >= 0 && boldEnd > boldStart
        ? source.slice(boldStart + 3, boldEnd)
        : source.split(':')[0].trim();
    return toStoredTag(String(raw || '')
        .replaceAll(String.raw`\(`, '(')
        .replaceAll(String.raw`\)`, ')'));
}

async function fetchTagSuggestions(text) {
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
            }))
            .filter((item) => item.prompt);
    } catch (error) {
        console.warn(CAT, 'tagGet failed', error?.message || error);
        return [];
    }
}

/** Last top-level comma segment (for multi-member weight text). */
function lastSegmentRange(value) {
    const text = String(value || '');
    let depth = 0;
    let start = 0;
    for (let i = 0; i < text.length; i += 1) {
        const ch = text[i];
        if (ch === '(') depth += 1;
        else if (ch === ')') depth = Math.max(0, depth - 1);
        else if (ch === ',' && depth === 0) {
            start = i + 1;
        }
    }
    return { start, end: text.length, text: text.slice(start) };
}

export function attachEditorAutocomplete(textInput, editor, options = {}) {
    const onApplied = typeof options.onApplied === 'function' ? options.onApplied : null;
    const suggestBox = document.createElement('div');
    suggestBox.className = 'prompt-view-tags-suggest prompt-pinned-tag-suggest';
    suggestBox.hidden = true;
    document.body.appendChild(suggestBox);

    const hideSuggestions = () => {
        suggestBox.hidden = true;
        suggestBox.replaceChildren();
    };

    const positionSuggestBox = () => {
        if (suggestBox.hidden) {
            return;
        }
        const rect = textInput.getBoundingClientRect();
        const width = Math.max(rect.width, 220);
        let left = rect.left + globalThis.scrollX;
        left = Math.min(left, globalThis.scrollX + globalThis.innerWidth - width - 8);
        left = Math.max(globalThis.scrollX + 8, left);
        const wantHeight = Math.min(240, Math.floor(globalThis.innerHeight * 0.4));
        const spaceBelow = globalThis.innerHeight - rect.bottom;
        const spaceAbove = rect.top;
        const placeAbove = spaceBelow < wantHeight + 16 && spaceAbove > 80;
        const maxHeight = Math.max(80, Math.min(wantHeight, (placeAbove ? spaceAbove : spaceBelow) - 12));
        suggestBox.style.position = 'absolute';
        suggestBox.style.zIndex = '10006';
        suggestBox.style.width = `${width}px`;
        suggestBox.style.maxHeight = `${maxHeight}px`;
        suggestBox.style.left = `${left}px`;
        if (placeAbove) {
            suggestBox.style.top = `${Math.max(globalThis.scrollY + 8, rect.top + globalThis.scrollY - maxHeight - 4)}px`;
        } else {
            suggestBox.style.top = `${rect.bottom + 4 + globalThis.scrollY}px`;
        }
    };

    let selectedIndex = -1;

    const updateSelection = () => {
        const rows = [...suggestBox.querySelectorAll('.prompt-view-tags-suggest-item')];
        rows.forEach((row, index) => {
            row.classList.toggle('is-selected', index === selectedIndex);
        });
        if (selectedIndex >= 0) {
            rows[selectedIndex]?.scrollIntoView({ block: 'nearest' });
        }
    };

    const applySuggestion = (prompt) => {
        const value = textInput.value;
        const segment = lastSegmentRange(value);
        const lead = /^\s*/.exec(segment.text)?.[0] || '';
        textInput.value = `${value.slice(0, segment.start)}${lead}${toStoredTag(prompt)}`;
        hideSuggestions();
        textInput.focus();
        const cursor = textInput.value.length;
        textInput.setSelectionRange(cursor, cursor);
        // value= does not fire input — refresh category pills immediately.
        onApplied?.(textInput.value);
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
            row._prompt = item.prompt;
            decorateSuggestionCategories(row);
            row.addEventListener('pointerdown', (event) => {
                // Keep editor open; prevent document pointerdown from closing first.
                event.preventDefault();
                event.stopPropagation();
            });
            row.addEventListener('click', (event) => {
                event.preventDefault();
                applySuggestion(item.prompt);
            });
            suggestBox.appendChild(row);
        }
        suggestBox.hidden = false;
        selectedIndex = 0;
        updateSelection();
        positionSuggestBox();
    };

    const onSuggest = debounce(async () => {
        const segment = lastSegmentRange(textInput.value).text.trim();
        if (!segment || segment.includes(',')) {
            hideSuggestions();
            return;
        }
        const suggestions = await fetchTagSuggestions(segment);
        if (!textInput.isConnected) {
            return;
        }
        renderSuggestions(suggestions);
    }, 80);

    textInput.addEventListener('input', onSuggest);
    textInput.addEventListener('keydown', (event) => {
        const rows = suggestBox.hidden
            ? []
            : [...suggestBox.querySelectorAll('.prompt-view-tags-suggest-item')];
        if (event.key === 'Escape') {
            if (!suggestBox.hidden) {
                event.preventDefault();
                event.stopPropagation();
            }
            hideSuggestions();
            selectedIndex = -1;
            return;
        }
        if (!rows.length) {
            return;
        }
        if (event.key === 'ArrowDown') {
            event.preventDefault();
            event.stopPropagation();
            selectedIndex = Math.min(rows.length - 1, selectedIndex + 1);
            updateSelection();
        } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            event.stopPropagation();
            selectedIndex = Math.max(0, selectedIndex - 1);
            updateSelection();
        } else if ((event.key === 'Enter' || event.key === 'Tab') && selectedIndex >= 0 && rows[selectedIndex]) {
            event.preventDefault();
            event.stopPropagation();
            applySuggestion(rows[selectedIndex]._prompt);
        }
    }, true);

    const onReposition = () => positionSuggestBox();
    globalThis.addEventListener('resize', onReposition);
    globalThis.addEventListener('scroll', onReposition, true);

    return {
        suggestBox,
        dispose() {
            hideSuggestions();
            suggestBox.remove();
            globalThis.removeEventListener('resize', onReposition);
            globalThis.removeEventListener('scroll', onReposition, true);
        },
    };
}

function readStore() {
    return normalizePromptPinnedTags(
        globalThis.globalSettings?.prompt_pinned_tags || emptyPromptPinnedTags()
    );
}

function writeStore(next) {
    const packed = normalizePromptPinnedTags(next);
    if (globalThis.globalSettings) {
        globalThis.globalSettings.prompt_pinned_tags = packed;
    }
    return packed;
}

async function ensureStyles() {
    try {
        await loadAndApplyPromptTagStyles();
    } catch (error) {
        console.warn(CAT, 'styles load failed', error?.message || error);
    }
}

function chipLabel(item) {
    const weight = Number.parseFloat(item.weight);
    if (Number.isFinite(weight) && weight !== 1) {
        return `${item.text}:${weight}`;
    }
    return item.text;
}

function closeEditors() {
    document.querySelectorAll('.prompt-pinned-tag-editor').forEach((el) => {
        if (typeof el._cleanup === 'function') {
            const cleanup = el._cleanup;
            el._cleanup = null;
            cleanup();
            return;
        }
        if (el._onDoc) {
            document.removeEventListener('pointerdown', el._onDoc, true);
        }
        el.remove();
    });
    document.querySelectorAll('.prompt-pinned-tag-suggest').forEach((el) => el.remove());
}

/**
 * @param {Record<string, HTMLElement>} containers map boxKey -> .prompt-* container
 */
export function setupPromptPinnedTagBars(containers) {
    const bars = {};
    /** @type {null | {
     *   boxKey: string,
     *   fromIndex: number,
     *   pointerId: number,
     *   startX: number,
     *   startY: number,
     *   active: boolean,
     *   ghost: HTMLElement | null,
     *   chip: HTMLElement | null,
     *   onMove: ((e: PointerEvent) => void) | null,
     *   onUp: ((e: PointerEvent) => void) | null,
     *   onCancel: ((e: PointerEvent) => void) | null,
     * }} */
    let dragState = null;

    function persistAndRender(store) {
        writeStore(store);
        for (const key of PROMPT_PINNED_BOXES) {
            bars[key]?.render();
        }
    }

    function dockOfItem(item) {
        return item?.dock === 'bottom' ? 'bottom' : 'top';
    }

    function dockLocalIndex(items, globalIndex) {
        const list = Array.isArray(items) ? items : [];
        if (globalIndex < 0 || globalIndex >= list.length) {
            return 0;
        }
        const want = dockOfItem(list[globalIndex]);
        let local = 0;
        for (let i = 0; i < globalIndex; i += 1) {
            if (dockOfItem(list[i]) === want) {
                local += 1;
            }
        }
        return local;
    }

    function isNoOpMove(items, fromIndex, toDock, toDockIndex) {
        const list = Array.isArray(items) ? items : [];
        if (fromIndex < 0 || fromIndex >= list.length) {
            return true;
        }
        const fromDock = dockOfItem(list[fromIndex]);
        const fromLocal = dockLocalIndex(list, fromIndex);
        if (fromDock !== toDock) {
            return false;
        }
        // Insert before self or before the next sibling → same order.
        return toDockIndex === fromLocal || toDockIndex === fromLocal + 1;
    }

    function openEditor(boxKey, index, anchor) {
        const editKey = `${boxKey}:${index}`;
        const existing = document.querySelector('.prompt-pinned-tag-editor');
        if (existing && existing._editKey === editKey) {
            closeEditors();
            return;
        }
        closeEditors();
        const store = readStore();
        const item = store[boxKey]?.items?.[index];
        if (!item) {
            return;
        }

        const editor = document.createElement('div');
        editor.className = 'prompt-pinned-tag-editor prompt-view-tags-editor';
        editor._editKey = editKey;

        const heading = document.createElement('div');
        heading.className = 'prompt-view-tags-editor-heading';
        heading.textContent = lang().prompt_pinned_edit
            || lang().view_tag_weight_title
            || 'Edit tag';

        const categoryField = document.createElement('div');
        categoryField.className = 'prompt-view-tags-editor-field is-full';
        const categoryLabelEl = document.createElement('span');
        categoryLabelEl.textContent = lang().tag_edit_category || 'Category';
        const categoryPills = document.createElement('div');
        categoryPills.className = 'prompt-view-tags-editor-category-pills';
        categoryField.append(categoryLabelEl, categoryPills);

        const textField = document.createElement('div');
        textField.className = 'prompt-view-tags-editor-field is-full';
        const textLabel = document.createElement('span');
        textLabel.textContent = lang().prompt_pinned_tag_label || 'Tag';
        const textInput = document.createElement('textarea');
        textInput.className = 'prompt-view-tags-editor-text';
        textInput.rows = 2;
        textInput.value = item.text;
        textField.append(textLabel, textInput);

        const enableHost = document.createElement('div');
        enableHost.className = 'view-tag-edit-enable prompt-view-tags-editor-field is-full';

        const weightHost = document.createElement('div');
        weightHost.className = 'prompt-pinned-edit-weight view-tag-edit-weight prompt-view-tags-editor-field is-full';

        const actions = document.createElement('div');
        actions.className = 'prompt-view-tags-editor-actions';
        const saveBtn = document.createElement('button');
        saveBtn.type = 'button';
        saveBtn.className = 'is-primary';
        saveBtn.textContent = lang().setup_ok || 'Apply';
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'is-danger';
        delBtn.textContent = lang().prompt_pinned_remove || 'Remove';
        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'is-secondary';
        cancelBtn.textContent = lang().setup_cancel || 'Cancel';
        actions.append(saveBtn, delBtn, cancelBtn);

        editor.append(heading, categoryField, textField, enableHost, weightHost, actions);
        document.body.appendChild(editor);

        let latestMembers = [];
        let categoryEpoch = 0;
        const placeEditor = () => {
            if (!editor.isConnected || !anchor.isConnected) {
                return;
            }
            positionFloating(editor, anchor.getBoundingClientRect(), {
                width: 300,
                maxHeight: 420,
                gap: 6,
                zIndex: 10005,
            });
        };

        const refreshCategories = async (raw) => {
            const epoch = ++categoryEpoch;
            const members = await resolveMemberCategories(raw);
            if (epoch !== categoryEpoch || !editor.isConnected) {
                return;
            }
            latestMembers = members;
            renderCategoryPills(categoryField, members);
            placeEditor();
        };
        const scheduleCategoryRefresh = debounce((raw) => {
            void refreshCategories(raw);
        }, 180);
        void refreshCategories(item.text);
        textInput.addEventListener('input', () => {
            scheduleCategoryRefresh(textInput.value);
        });

        const enableCtrl = setupCheckbox(
            'view-tag-edit-enable',
            lang().prompt_pinned_enabled || lang().view_tag_enabled || 'Enable',
            item.enabled !== false,
            true,
            (checked) => {
                const next = readStore();
                const target = next[boxKey]?.items?.[index];
                if (!target) {
                    return;
                }
                target.enabled = checked !== false;
                persistAndRender(next);
            }
        );

        const weightCtrl = setupSlider(
            'prompt-pinned-edit-weight',
            lang().prompt_pinned_weight || 'Weight',
            {
                min: 0,
                max: WEIGHT_UI_MAX,
                step: 0.05,
                defaultValue: Math.min(WEIGHT_UI_MAX, Math.max(0, Number(item.weight) || 1)),
                inline: true,
            },
            () => {}
        );

        const autocomplete = attachEditorAutocomplete(textInput, editor, {
            onApplied: (raw) => {
                void refreshCategories(raw);
            },
        });

        placeEditor();
        requestAnimationFrame(placeEditor);
        globalThis.addEventListener('resize', placeEditor);
        globalThis.addEventListener('scroll', placeEditor, true);

        const cleanup = () => {
            editor._cleanup = null;
            document.removeEventListener('pointerdown', onDoc, true);
            globalThis.removeEventListener('resize', placeEditor);
            globalThis.removeEventListener('scroll', placeEditor, true);
            autocomplete.dispose();
            editor.remove();
        };
        editor._cleanup = cleanup;
        const onDoc = (event) => {
            if (
                editor.contains(event.target)
                || autocomplete.suggestBox.contains(event.target)
                || anchor.contains(event.target)
            ) {
                return;
            }
            cleanup();
        };
        editor._onDoc = onDoc;
        document.addEventListener('pointerdown', onDoc, true);

        cancelBtn.addEventListener('click', cleanup);
        delBtn.addEventListener('click', () => {
            const next = readStore();
            next[boxKey].items.splice(index, 1);
            next[boxKey].items = orderPinnedItems(next[boxKey].items);
            persistAndRender(next);
            cleanup();
        });
        saveBtn.addEventListener('click', () => {
            void (async () => {
                const next = readStore();
                const target = next[boxKey].items[index];
                if (!target) {
                    cleanup();
                    return;
                }
                const text = textInput.value.trim();
                if (!text) {
                    next[boxKey].items.splice(index, 1);
                } else {
                    const members = latestMembers.length && splitTopLevelCommas(text).length === latestMembers.length
                        ? latestMembers
                        : await resolveMemberCategories(text);
                    target.text = text;
                    const w = Number.parseFloat(weightCtrl?.getFloat?.() ?? weightCtrl?.getValue?.() ?? 1);
                    target.weight = Number.isFinite(w) && w > 0 ? Number(w.toFixed(2)) : 1;
                    target.enabled = enableCtrl?.getValue?.() !== false;
                    const group = primaryGroupFromMembers(members);
                    if (group == null) {
                        delete target.group;
                    } else {
                        target.group = group;
                    }
                    const alias = members.find((entry) => entry.alias)?.alias || '';
                    if (alias) {
                        target.alias = alias;
                    } else {
                        delete target.alias;
                    }
                }
                next[boxKey].items = orderPinnedItems(next[boxKey].items);
                persistAndRender(next);
                cleanup();
            })();
        });

        textInput.focus();
        textInput.setSelectionRange(textInput.value.length, textInput.value.length);
    }

    function createBar(boxKey, container) {
        if (!container) {
            console.warn(CAT, `Missing container for ${boxKey}`);
            return null;
        }

        const topHost = document.createElement('div');
        topHost.className = 'prompt-pinned-tags dock-top';
        topHost.dataset.box = boxKey;
        topHost.dataset.dock = 'top';
        topHost.setAttribute('data-layout-no-empty-drag', 'true');
        const topChips = document.createElement('div');
        topChips.className = 'prompt-pinned-tags-chips';
        topChips.dataset.layoutNoEmptyDrag = 'true';
        topHost.appendChild(topChips);

        const bottomHost = document.createElement('div');
        bottomHost.className = 'prompt-pinned-tags dock-bottom';
        bottomHost.dataset.box = boxKey;
        bottomHost.dataset.dock = 'bottom';
        bottomHost.setAttribute('data-layout-no-empty-drag', 'true');
        const bottomChips = document.createElement('div');
        bottomChips.className = 'prompt-pinned-tags-chips';
        bottomChips.dataset.layoutNoEmptyDrag = 'true';
        bottomHost.appendChild(bottomChips);

        const wrapper = container.querySelector('.myTextbox-wrapper') || container;
        const relative = wrapper.querySelector('.myTextbox-container-relative');
        const mountParent = relative?.parentElement || wrapper;

        if (relative) {
            mountParent.insertBefore(topHost, relative);
            if (relative.nextSibling) {
                mountParent.insertBefore(bottomHost, relative.nextSibling);
            } else {
                mountParent.appendChild(bottomHost);
            }
        } else {
            mountParent.insertBefore(topHost, mountParent.firstChild);
            mountParent.appendChild(bottomHost);
        }

        function detachDocDragListeners(state) {
            if (!state) {
                return;
            }
            if (state.onMove) {
                document.removeEventListener('pointermove', state.onMove, true);
            }
            if (state.onUp) {
                document.removeEventListener('pointerup', state.onUp, true);
            }
            if (state.onCancel) {
                document.removeEventListener('pointercancel', state.onCancel, true);
            }
            state.onMove = null;
            state.onUp = null;
            state.onCancel = null;
        }

        function markDraggingChip() {
            const state = dragState;
            if (!state?.active || state.ownerBox !== boxKey) {
                return;
            }
            document.querySelectorAll('.prompt-pinned-tag-chip.is-dragging')
                .forEach((el) => el.classList.remove('is-dragging'));
            const hosts = hostsForBox(state.boxKey);
            const chip = hosts?.topHost?.querySelector(`.prompt-pinned-tag-chip[data-index="${state.fromIndex}"]`)
                || hosts?.bottomHost?.querySelector(`.prompt-pinned-tag-chip[data-index="${state.fromIndex}"]`);
            if (chip) {
                chip.classList.add('is-dragging');
                state.chip = chip;
            }
        }

        /** Insert index among dock chips by pointer vs chip midpoints (flex-wrap aware). */
        function insertIndexInDock(chipsEl, clientX, clientY) {
            const chips = [...chipsEl.querySelectorAll(
                '.prompt-pinned-tag-chip:not(.prompt-pinned-tag-chip-ghost)'
            )];
            for (let i = 0; i < chips.length; i += 1) {
                const rect = chips[i].getBoundingClientRect();
                const midX = rect.left + rect.width / 2;
                if (clientY < rect.top) {
                    return i;
                }
                if (clientY <= rect.bottom && clientX < midX) {
                    return i;
                }
            }
            return chips.length;
        }

        function pairedPromptBox(key) {
            if (!globalThis.globalSettings?.regional_condition) {
                return null;
            }
            if (key === 'positive') {
                return 'positive_right';
            }
            if (key === 'positive_right') {
                return 'positive';
            }
            return null;
        }

        function hostsForBox(key) {
            if (key === boxKey) {
                return { topHost, bottomHost, topChips, bottomChips };
            }
            const api = bars[key];
            if (!api) {
                return null;
            }
            const top = api.topHost;
            const bottom = api.bottomHost;
            return {
                topHost: top,
                bottomHost: bottom,
                topChips: top.querySelector('.prompt-pinned-tags-chips'),
                bottomChips: bottom.querySelector('.prompt-pinned-tags-chips'),
            };
        }

        function resolveInsertTarget(clientX, clientY) {
            const ghost = dragState?.ghost;
            const prevVis = ghost?.style.visibility;
            if (ghost) {
                ghost.style.visibility = 'hidden';
            }
            const hit = document.elementFromPoint(clientX, clientY);
            if (ghost) {
                ghost.style.visibility = prevVis || '';
            }

            const currentBox = dragState?.boxKey || boxKey;
            const pair = pairedPromptBox(currentBox);
            let row = hit?.closest?.('.prompt-pinned-tags') || null;
            let hitBox = row?.dataset?.box || '';
            if (!hitBox) {
                const host = hit?.closest?.('.prompt-positive-right, .prompt-positive, .prompt-common');
                if (host?.classList.contains('prompt-positive-right')) {
                    hitBox = 'positive_right';
                } else if (host?.classList.contains('prompt-positive')) {
                    hitBox = 'positive';
                } else if (host?.classList.contains('prompt-common')) {
                    hitBox = 'common';
                }
                if (hitBox === currentBox || hitBox === pair) {
                    const hosts = hostsForBox(hitBox);
                    row = hosts?.topHost || row;
                }
            }
            if (!row || (hitBox && hitBox !== currentBox && hitBox !== pair)) {
                const hosts = hostsForBox(currentBox) || { topHost, bottomHost };
                const topRect = hosts.topHost.getBoundingClientRect();
                const bottomRect = hosts.bottomHost.getBoundingClientRect();
                const mid = (topRect.bottom + bottomRect.top) / 2;
                row = clientY < mid ? hosts.topHost : hosts.bottomHost;
            }
            const destBox = row?.dataset?.box || hitBox || currentBox;
            const toDock = row.dataset.dock === 'bottom' ? 'bottom' : 'top';
            const hosts = hostsForBox(destBox);
            const chipsEl = hosts
                ? (toDock === 'bottom' ? hosts.bottomChips : hosts.topChips)
                : (toDock === 'bottom' ? bottomChips : topChips);
            return {
                boxKey: destBox,
                dock: toDock,
                dockIndex: insertIndexInDock(chipsEl, clientX, clientY),
            };
        }

        function liveReorderTo(clientX, clientY) {
            const state = dragState;
            if (!state?.active || state.ownerBox !== boxKey) {
                return;
            }
            const target = resolveInsertTarget(clientX, clientY);
            const store = readStore();
            const fromBox = state.boxKey;
            if (target.boxKey && target.boxKey !== fromBox && pairedPromptBox(fromBox) === target.boxKey) {
                const fromItems = [...(store[fromBox]?.items || [])];
                const movedRef = fromItems[state.fromIndex];
                if (!movedRef) {
                    return;
                }
                fromItems.splice(state.fromIndex, 1);
                store[fromBox].items = orderPinnedItems(fromItems);
                const destItems = [...(store[target.boxKey]?.items || []), movedRef];
                store[target.boxKey].items = movePinnedItem(
                    destItems,
                    destItems.length - 1,
                    target.dock,
                    target.dockIndex
                );
                writeStore(store);
                state.boxKey = target.boxKey;
                state.fromIndex = store[target.boxKey].items.indexOf(movedRef);
                bars.positive?.render();
                bars.positive_right?.render();
                markDraggingChip();
                return;
            }
            if (target.boxKey && target.boxKey !== fromBox) {
                return;
            }
            const items = store[fromBox]?.items || [];
            if (isNoOpMove(items, state.fromIndex, target.dock, target.dockIndex)) {
                return;
            }
            const list = [...items];
            const movedRef = list[state.fromIndex];
            const nextItems = movePinnedItem(list, state.fromIndex, target.dock, target.dockIndex);
            const newIndex = nextItems.indexOf(movedRef);
            if (newIndex < 0) {
                return;
            }
            store[fromBox].items = nextItems;
            writeStore(store);
            state.fromIndex = newIndex;
            bars[fromBox]?.render();
            markDraggingChip();
        }

        function endPointerDrag() {
            const state = dragState;
            if (!state || state.ownerBox !== boxKey) {
                return;
            }
            detachDocDragListeners(state);
            if (state.ghost) {
                state.ghost.remove();
            }
            dragState = null;
            for (const key of PROMPT_PINNED_BOXES) {
                bars[key]?.render();
            }
        }

        function activateDrag(state, chip, clientX, clientY) {
            if (state.active) {
                return;
            }
            state.active = true;
            state.ownerBox = boxKey;
            closeEditors();
            chip.classList.add('is-dragging');
            topHost.classList.add('is-drag-active');
            bottomHost.classList.add('is-drag-active');
            const pair = pairedPromptBox(boxKey);
            if (pair && bars[pair]) {
                bars[pair].topHost.classList.add('is-drag-active');
                bars[pair].bottomHost.classList.add('is-drag-active');
            }
            const ghost = chip.cloneNode(true);
            ghost.classList.remove('is-dragging');
            ghost.classList.add('prompt-pinned-tag-chip-ghost');
            ghost.style.width = `${chip.offsetWidth}px`;
            ghost.style.pointerEvents = 'none';
            document.body.appendChild(ghost);
            state.ghost = ghost;
            ghost.style.transform = `translate(${clientX + 8}px, ${clientY + 8}px)`;

            try {
                chip.releasePointerCapture(state.pointerId);
            } catch {
                // ignore
            }

            const onMove = (event) => {
                if (!dragState || dragState !== state || event.pointerId !== state.pointerId) {
                    return;
                }
                if (state.ghost) {
                    state.ghost.style.transform = `translate(${event.clientX + 8}px, ${event.clientY + 8}px)`;
                }
                liveReorderTo(event.clientX, event.clientY);
            };
            const onUp = (event) => {
                if (!dragState || dragState !== state || event.pointerId !== state.pointerId) {
                    return;
                }
                liveReorderTo(event.clientX, event.clientY);
                endPointerDrag();
            };
            const onCancel = (event) => {
                if (!dragState || dragState !== state || event.pointerId !== state.pointerId) {
                    return;
                }
                endPointerDrag();
            };
            state.onMove = onMove;
            state.onUp = onUp;
            state.onCancel = onCancel;
            document.addEventListener('pointermove', onMove, true);
            document.addEventListener('pointerup', onUp, true);
            document.addEventListener('pointercancel', onCancel, true);
        }

        function renderChip(item, globalIndex, dockLocalIndex, chipsEl, dock) {
            const appearance = appearanceForPinnedItem(item);
            const disabled = item.enabled === false;
            const chip = document.createElement('div');
            chip.className = [
                'prompt-pinned-tag-chip',
                `shell-${appearance.shell}`,
                `color-${appearance.colorKey}`,
                disabled ? 'is-disabled' : '',
            ].filter(Boolean).join(' ');
            chip.setAttribute('role', 'button');
            chip.tabIndex = 0;
            chip.dataset.box = boxKey;
            chip.dataset.index = String(globalIndex);
            chip.dataset.dock = dock;
            chip.dataset.dockIndex = String(dockLocalIndex);
            const textColor = boxTextColor();
            if (textColor) {
                chip.style.color = textColor;
            }
            if (disabled) {
                chip.title = lang().prompt_pinned_disabled_tip
                    || lang().view_tag_disabled_tip
                    || 'Disabled — not inserted into prompt';
            } else {
                // Immediate tip from stored fields; async refresh prefers translation / EN alias.
                const quickTip = resolveTagHoverTip(item.text, {
                    known: Boolean(item.alias || item.group != null),
                    alias: item.alias || '',
                    aliases: item.alias || '',
                    prompt: item.text || '',
                    matchedAlias: false,
                });
                if (quickTip) {
                    chip.title = quickTip;
                }
                void lookupTagHoverTip(item.text).then((tip) => {
                    if (!chip.isConnected || chip.classList.contains('is-disabled')) {
                        return;
                    }
                    if (tip) {
                        chip.title = tip;
                    }
                });
            }
            if (dragState?.active && dragState.boxKey === boxKey && dragState.fromIndex === globalIndex) {
                chip.classList.add('is-dragging');
                dragState.chip = chip;
            }

            const label = document.createElement('span');
            label.className = 'prompt-pinned-tag-chip-label';
            label.textContent = chipLabel(item);
            const remove = document.createElement('span');
            remove.className = 'prompt-pinned-tag-chip-x';
            remove.textContent = '×';
            remove.addEventListener('pointerdown', (event) => {
                event.stopPropagation();
            });
            remove.addEventListener('click', (event) => {
                event.preventDefault();
                event.stopPropagation();
                const next = readStore();
                next[boxKey].items.splice(globalIndex, 1);
                next[boxKey].items = orderPinnedItems(next[boxKey].items);
                persistAndRender(next);
            });
            chip.append(label, remove);

            chip.addEventListener('pointerdown', (event) => {
                if (event.button !== 0 || event.target.closest('.prompt-pinned-tag-chip-x')) {
                    return;
                }
                if (dragState?.active) {
                    return;
                }
                event.preventDefault();
                chip.setPointerCapture(event.pointerId);
                dragState = {
                    boxKey,
                    fromIndex: globalIndex,
                    pointerId: event.pointerId,
                    startX: event.clientX,
                    startY: event.clientY,
                    active: false,
                    ghost: null,
                    chip,
                    onMove: null,
                    onUp: null,
                    onCancel: null,
                };
            });

            chip.addEventListener('pointermove', (event) => {
                if (!dragState || dragState.pointerId !== event.pointerId || dragState.chip !== chip) {
                    return;
                }
                if (dragState.active) {
                    return;
                }
                const dx = event.clientX - dragState.startX;
                const dy = event.clientY - dragState.startY;
                if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) {
                    return;
                }
                activateDrag(dragState, chip, event.clientX, event.clientY);
                liveReorderTo(event.clientX, event.clientY);
            });

            const finishClick = (event, commit) => {
                if (!dragState || dragState.pointerId !== event.pointerId || dragState.chip !== chip) {
                    return;
                }
                if (dragState.active) {
                    // Document listeners own the active drag.
                    return;
                }
                try {
                    chip.releasePointerCapture(event.pointerId);
                } catch {
                    // ignore
                }
                dragState = null;
                if (commit) {
                    openEditor(boxKey, globalIndex, chip);
                }
            };

            chip.addEventListener('pointerup', (event) => finishClick(event, true));
            chip.addEventListener('pointercancel', (event) => finishClick(event, false));

            chipsEl.appendChild(chip);
        }

        function render() {
            const store = readStore();
            const items = store[boxKey]?.items || [];
            const tops = [];
            const bottoms = [];
            for (const [index, item] of items.entries()) {
                if (item.dock === 'bottom') {
                    bottoms.push({ item, index });
                } else {
                    tops.push({ item, index });
                }
            }

            const dragActive = dragState?.active && (
                dragState.boxKey === boxKey || pairedPromptBox(dragState.boxKey) === boxKey
            );
            topHost.classList.toggle('is-empty', tops.length === 0);
            bottomHost.classList.toggle('is-empty', bottoms.length === 0);
            topHost.classList.toggle('is-drag-active', Boolean(dragActive));
            bottomHost.classList.toggle('is-drag-active', Boolean(dragActive));

            topChips.replaceChildren();
            bottomChips.replaceChildren();
            for (const [dockIndex, entry] of tops.entries()) {
                renderChip(entry.item, entry.index, dockIndex, topChips, 'top');
            }
            for (const [dockIndex, entry] of bottoms.entries()) {
                renderChip(entry.item, entry.index, dockIndex, bottomChips, 'bottom');
            }
        }

        function findTextarea() {
            const map = {
                common: '.myTextbox-prompt-common-textarea',
                positive: '.myTextbox-prompt-positive-textarea',
                positive_right: '.myTextbox-prompt-positive-right-textarea',
            };
            const sel = map[boxKey];
            return sel ? document.querySelector(sel) : null;
        }

        function boxTextColor() {
            const fromStyles = getPromptTextColor(boxKey);
            if (fromStyles) {
                return fromStyles;
            }
            const textarea = findTextarea();
            const inline = textarea?.style?.color?.trim();
            if (inline) {
                return inline;
            }
            if (textarea) {
                const computed = globalThis.getComputedStyle(textarea).color;
                if (computed && computed !== 'rgba(0, 0, 0, 0)') {
                    return computed;
                }
            }
            return '';
        }

        function formatItemForTextarea(item) {
            const text = String(item?.text || '').trim();
            if (!text) {
                return '';
            }
            const weight = Number.parseFloat(item.weight);
            if (Number.isFinite(weight) && weight > 0 && weight !== 1) {
                return `(${text}:${weight})`;
            }
            return text;
        }

        /** Top dock → head of textarea; bottom dock → end. */
        function insertToTextarea(raw, dock = 'bottom') {
            const textarea = findTextarea();
            if (!textarea || !raw) {
                return false;
            }
            const value = textarea.value;
            const atTop = dock !== 'bottom';
            let next;
            let cursor;
            if (!value.trim()) {
                next = raw;
                cursor = raw.length;
            } else if (atTop) {
                const rest = value.replace(/^\s+/, '');
                if (/^[,.!?;:，。！？；：]/.test(rest)) {
                    next = `${raw}${rest.startsWith(',') ? '' : ' '}${rest}`;
                } else {
                    next = `${raw}, ${rest}`;
                }
                cursor = raw.length;
            } else if (/,\s*$/.test(value) || /[,.!?;:，。！？；：]\s*$/.test(value)) {
                next = `${value.replace(/\s*$/, '')} ${raw}`;
                cursor = next.length;
            } else {
                next = `${value.replace(/\s*$/, '')}, ${raw}`;
                cursor = next.length;
            }
            textarea.value = next;
            textarea.setSelectionRange(cursor, cursor);
            textarea.dataset.skipTagSuggest = '1';
            textarea.dispatchEvent(new Event('input', { bubbles: true }));
            return true;
        }

        const api = {
            topHost,
            bottomHost,
            render,
            addItem(item) {
                const next = readStore();
                const entry = {
                    text: String(item.text || '').trim(),
                    weight: Number(item.weight) > 0 ? Number(Number(item.weight).toFixed(2)) : 1,
                    dock: item.dock === 'bottom' ? 'bottom' : 'top',
                    enabled: item.enabled !== false,
                };
                if (item.group != null) {
                    entry.group = item.group;
                }
                if (item.alias) {
                    entry.alias = item.alias;
                }
                if (!entry.text) {
                    return false;
                }
                next[boxKey].items.push(entry);
                next[boxKey].items = orderPinnedItems(next[boxKey].items);
                persistAndRender(next);
                return true;
            },
            restoreToText(index) {
                const next = readStore();
                const at = Number(index);
                if (!Number.isInteger(at) || at < 0 || at >= next[boxKey].items.length) {
                    return false;
                }
                const [item] = next[boxKey].items.splice(at, 1);
                next[boxKey].items = orderPinnedItems(next[boxKey].items);
                const insert = formatItemForTextarea(item);
                const dock = item?.dock === 'bottom' ? 'bottom' : 'top';
                persistAndRender(next);
                return insertToTextarea(insert, dock);
            },
            getBox: () => readStore()[boxKey],
            getSerialized: () => serializePinnedBox(readStore()[boxKey]),
            getJoined: (textareaRaw) => joinPromptBox(readStore()[boxKey], textareaRaw),
        };
        bars[boxKey] = api;
        render();
        return api;
    }

    for (const key of PROMPT_PINNED_BOXES) {
        createBar(key, containers[key]);
    }

    void ensureStyles();

    return {
        bars,
        syncFromSettings() {
            writeStore(readStore());
            for (const key of PROMPT_PINNED_BOXES) {
                bars[key]?.render();
            }
        },
        /** Re-paint chip label colors after theme toggle. */
        refreshThemeColors() {
            for (const key of PROMPT_PINNED_BOXES) {
                bars[key]?.render();
            }
        },
        addPinned(boxKey, item) {
            return bars[boxKey]?.addItem(item) || false;
        },
        restoreToText(boxKey, index) {
            return bars[boxKey]?.restoreToText?.(index) || false;
        },
        getSerialized(boxKey) {
            return bars[boxKey]?.getSerialized?.() || serializePinnedBox(readStore()[boxKey]);
        },
    };
}
