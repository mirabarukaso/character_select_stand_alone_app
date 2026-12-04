import { sendWebSocketMessage } from '../../webserver/front/wsRequest.js';
import {
    extractTargetText,
    pinSelectionAsTag,
    setupPromptTagModeAll,
    translateAtCaretOrSelection,
} from './promptTagMode.js';
import { boxKeyFromTextarea } from './promptPinnedTags.js';
import { decorateSuggestionCategories, findWeightGroups } from './promptSerialize.js';

export { formatTagForPrompt } from './tagFormat.js';
export { extractTargetText, translateAtCaretOrSelection, pinSelectionAsTag } from './promptTagMode.js';

function debounce(func, wait) {
    let timeout;
    return function (...args) {
        clearTimeout(timeout);
        timeout = setTimeout(() => func.apply(this, args), wait);
    };
}

function extractCurrentWeight(targetText) {
    const groups = findWeightGroups(targetText);
    if (groups.length === 1 && groups[0].start === 0 && groups[0].end === targetText.length) {
        return Number(groups[0].weight) || 1;
    }
    const weightMatch = targetText.match(/^\((.+):(\d*\.?\d+)\)$/); //NOSONAR S8786
    return weightMatch ? Number.parseFloat(weightMatch[2]) : 1;
}

function calculateNewWeight(currentWeight, isIncrease) {
    const step = 0.05;
    const newWeight = isIncrease ? currentWeight + step : currentWeight - step;
    if (newWeight < 0 || newWeight > 3) return null;
    return Number.parseFloat(newWeight.toFixed(2));
}

function formatNewTag(targetText, newWeight) {
    const baseText = targetText.match(/^\((.+):\d*\.?\d+\)$/)?.[1] || targetText;    //NOSONAR S8786
    return newWeight === 1 ? baseText : `(${baseText}:${newWeight})`;
}

function updateTextboxValue(textbox, value, start, end, newTag) {
    textbox.value = value.slice(0, start) + newTag + value.slice(end);
    const newCursorPos = start + newTag.length;
    textbox.setSelectionRange(newCursorPos, newCursorPos);
    textbox.dispatchEvent(new Event('input', { bubbles: true }));
}

function adjustWeight(isIncrease, textbox) {
    const { value, selectionStart: startPos, selectionEnd: endPos } = textbox;

    const { targetText, start, end } = extractTargetText(value, startPos, endPos);
    if (!targetText) return;

    const currentWeight = extractCurrentWeight(targetText);
    const newWeight = calculateNewWeight(currentWeight, isIncrease);
    if (newWeight === null) return;

    const newTag = formatNewTag(targetText, newWeight);
    updateTextboxValue(textbox, value, start, end, newTag);
}

function extractWordToSend(value, cursorPosition) {
    const beforeCursor = value.slice(0, cursorPosition);
    const afterCursor = value.slice(cursorPosition);                
    const lastCommaBefore = beforeCursor.lastIndexOf(',');
    const lastNewlineBefore = beforeCursor.lastIndexOf('\n');
    const start = Math.max(lastCommaBefore, lastNewlineBefore) >= 0 
        ? Math.max(lastCommaBefore, lastNewlineBefore) + 1 
        : 0;        
    const firstCommaAfter = afterCursor.indexOf(',');
    const firstNewlineAfter = afterCursor.indexOf('\n');
    
    let end;
    if (firstNewlineAfter === 0) {
        end = cursorPosition;
    } else if (firstCommaAfter >= 0 || firstNewlineAfter >= 0) {
        end = firstCommaAfter >= 0 && (firstNewlineAfter < 0 || firstCommaAfter < firstNewlineAfter)
            ? cursorPosition + firstCommaAfter
            : (() => {
                if (firstNewlineAfter >= 0) {
                    return cursorPosition + firstNewlineAfter;
                }
                return value.length;
            })();
    } else {
        end = value.length;
    }

    const extracted = value.slice(start, end).trim();
    return extracted.endsWith(',') || extracted === '' ? '' : extracted;
}

const SUGGESTION_CANDIDATE_LIMIT = 50;
const SUGGESTION_VISIBLE_ROWS = 10;

export function setupSuggestionSystem() {
    const textboxes = document.querySelectorAll(
        '.myTextbox-prompt-common-textarea, .myTextbox-prompt-positive-textarea, .myTextbox-prompt-positive-right-textarea, .myTextbox-prompt-negative-textarea, .myTextbox-prompt-exclude-textarea'
        //'.myTextbox-prompt-ai-textarea',
    );

    let lastWordSent = '';
    let skipSuggestion = false;

    for(const textbox of textboxes) {
        if (textbox.dataset.suggestionSetup) continue;

        console.log('Setting up the Suggestion System for ', textbox);

        const suggestionBox = document.createElement('div');
        suggestionBox.className = 'suggestion-box scroll-container';
        suggestionBox.style.display = 'none';
        document.body.appendChild(suggestionBox);

        let selectedIndex = -1;
        let currentSuggestions = [];
        const textboxWidth = textbox.offsetWidth;

        suggestionBox.addEventListener('click', (e) => {
            const item = e.target.closest('.suggestion-item');
            if (item) applySuggestion(item.dataset.value);
        });

        // eslint-disable-next-line sonarjs/cognitive-complexity
        textbox.addEventListener('input', debounce(async () => {
            // skipTagSuggest stays until the next real keydown (see below) so mid-flight
            // tagGet from before extract cannot reopen the box after this synthetic input.
            if (skipSuggestion || textbox.dataset.skipTagSuggest === '1') {
                skipSuggestion = false;
                lastWordSent = '';
                currentSuggestions = [];
                suggestionBox.innerHTML = '';
                suggestionBox.style.display = 'none';
                return;
            }

            updateSuggestionBoxPosition();

            const value = textbox.value;
            const cursorPosition = textbox.selectionStart;
            let wordToSend = extractWordToSend(value, cursorPosition);

            if (!wordToSend || wordToSend === lastWordSent) {
                suggestionBox.style.display = 'none';
                return;
            }
            wordToSend = wordToSend.replaceAll(' ', '_');
            lastWordSent = wordToSend;

            try {            
                let suggestions;
                const showTranslation = globalThis.globalSettings?.language !== 'en-US';
                if (globalThis.inBrowser) {
                    suggestions = await sendWebSocketMessage({ type: 'API', method: 'tagGet', params: [wordToSend, showTranslation] });
                } else {
                    suggestions = await globalThis.api.tagGet(wordToSend, showTranslation);
                }

                if (!suggestions || suggestions.every(s => s.length === 0)) {
                    suggestionBox.style.display = 'none';
                    return;
                }

                // Extract / programmatic edits may have asked to suppress mid-flight.
                if (skipSuggestion || textbox.dataset.skipTagSuggest === '1') {
                    skipSuggestion = false;
                    lastWordSent = '';
                    currentSuggestions = [];
                    suggestionBox.innerHTML = '';
                    suggestionBox.style.display = 'none';
                    return;
                }

                const fragment = document.createDocumentFragment();
                let maxWidth = 0;
                const tempDiv = document.createElement('div');
                tempDiv.style.position = 'absolute';
                tempDiv.style.visibility = 'hidden';
                tempDiv.style.whiteSpace = 'nowrap';
                document.body.appendChild(tempDiv);

                currentSuggestions = [];
                let shown = 0;
                for (const [index, suggestion] of suggestions.entries()) {
                    if (shown >= SUGGESTION_CANDIDATE_LIMIT) {
                        break;
                    }
                    if (!Array.isArray(suggestion) || suggestion.length === 0) {
                        console.warn('Invalid suggestion format at index', index, suggestion);
                        continue;
                    }
                    const element = suggestion[0];
                    if (typeof element !== 'string') {
                        console.error('Unexpected element type at index', index, ':', typeof element, element);
                        continue;
                    }
                    const item = document.createElement('div');
                    item.className = 'suggestion-item';
                    item.innerHTML = element;
                    decorateSuggestionCategories(item);
                    const boldRegex = /<b>(.*?)<\/b>/;
                    const promptMatch = boldRegex.exec(element);
                    item.dataset.value = promptMatch ? promptMatch[1] : element.split(':')[0].trim();
                    tempDiv.textContent = item.textContent;
                    maxWidth = Math.max(maxWidth, tempDiv.offsetWidth);
                    currentSuggestions.push({ prompt: element });
                    fragment.appendChild(item);
                    shown += 1;
                }

                tempDiv.remove();
                suggestionBox.innerHTML = '';
                suggestionBox.appendChild(fragment);
                suggestionBox.style.width = `${Math.min(maxWidth + 28, 460)}px`;
                suggestionBox.style.display = 'block';
                selectedIndex = -1;
                updateSuggestionBoxPosition();

            } catch (error) {
                console.error('Suggestion system error:', error);
                suggestionBox.style.display = 'none';
            }
        }, 50));

        // eslint-disable-next-line sonarjs/cognitive-complexity
        textbox.addEventListener('keydown', (e) => {
            // Shift+Enter: pin on common/positive/positive_right; translate elsewhere.
            if (e.key === 'Enter' && e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
                e.preventDefault();
                suggestionBox.style.display = 'none';
                currentSuggestions = [];
                skipSuggestion = true;
                const action = boxKeyFromTextarea(textbox)
                    ? pinSelectionAsTag(textbox)
                    : translateAtCaretOrSelection(textbox);
                action.catch((error) => {
                    console.error('Prompt tag pin/translate failed:', error);
                });
                return;
            }

            // Clear extract suppress once the user types again.
            if (
                textbox.dataset.skipTagSuggest === '1'
                && e.key !== 'Shift'
                && e.key !== 'Control'
                && e.key !== 'Alt'
                && e.key !== 'Meta'
            ) {
                delete textbox.dataset.skipTagSuggest;
            }

            if (suggestionBox.style.display !== 'none') {

                const items = suggestionBox.querySelectorAll('.suggestion-item');
                if (items.length === 0) return;

                if (e.key === 'Tab' || e.key === 'Enter') {
                    e.preventDefault();
                    if (selectedIndex >= 0 && selectedIndex < currentSuggestions.length) {
                        applySuggestion(currentSuggestions[selectedIndex].prompt);
                    } else if (items.length > 0) {
                        applySuggestion(currentSuggestions[0].prompt);
                    }
                } else if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    selectedIndex = Math.min(selectedIndex + 1, items.length - 1);
                    updateSelection(items);
                } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    selectedIndex = Math.max(selectedIndex - 1, 0);
                    updateSelection(items);
                } else if (e.key === 'Escape') {
                    suggestionBox.style.display = 'none';
                }
            }

            if (e.ctrlKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
                e.preventDefault();
                adjustWeight(e.key === 'ArrowUp', textbox);
            }
        });

        document.addEventListener('click', (e) => {
            if (!suggestionBox.contains(e.target) && e.target !== textbox) {
                suggestionBox.style.display = 'none';
            }
        });

        document.addEventListener('scroll', debounce((event) => {
            if (event.target === suggestionBox) {
                return;
            }
            if (suggestionBox.style.display !== 'none') {
                updateSuggestionBoxPosition();
            }
        }, 100), true);

        function updateSelection(items) {
            for (const [idx, item] of items.entries()) {
                item.classList.toggle('selected', idx === selectedIndex);
            }
            if (selectedIndex >= 0) items[selectedIndex].scrollIntoView({ block: 'nearest' });
            textbox.focus();
        }

        function applySuggestion(promptText) {
            // Insert raw (unescaped) tag text; generate-time serialize handles escapes.
            const bold = /<b>(.*?)<\/b>/.exec(String(promptText || '')); // NOSONAR S8786
            let raw = (bold ? bold[1] : String(promptText || '')).replace(/\s\(\d+\)$/, '').trim();
            if (!raw) {
                return;
            }
            if (!/^__.*__$/.test(raw) && !raw.startsWith(':') && !raw.endsWith(':') && !/^\d+:\d+$/.test(raw)) {
                raw = raw.replaceAll('_', ' ');
            }

            const value = textbox.value;
            const cursorPosition = textbox.selectionStart;
        
            const beforeCursor = value.slice(0, cursorPosition);
            const afterCursor = value.slice(cursorPosition);
            const lastSeparatorBefore = Math.max(beforeCursor.lastIndexOf(','), beforeCursor.lastIndexOf('\n'));
            const firstCommaAfter = afterCursor.indexOf(',');
            const firstNewlineAfter = afterCursor.indexOf('\n');
            const start = lastSeparatorBefore >= 0 ? lastSeparatorBefore + 1 : 0;
            let end = cursorPosition;
            let suffix = ', ';
        
            if (firstNewlineAfter === 0) {
                end = cursorPosition;
                suffix = ',';
            } else if (firstCommaAfter >= 0 || firstNewlineAfter >= 0) {
                end = firstCommaAfter >= 0 && (firstNewlineAfter < 0 || firstCommaAfter < firstNewlineAfter)
                    ? cursorPosition + firstCommaAfter
                    : (() => {
                        if (firstNewlineAfter >= 0) {
                            return cursorPosition + firstNewlineAfter;
                        }
                        return value.length;
                    })();
                if (firstCommaAfter >= 0) {
                    suffix = '';
                } else if (firstNewlineAfter >= 0) {
                    suffix = ',';
                }
            }
        
            const isFirstWordInLine = start === 0 || value[start - 1] === '\n';
            const prefix = isFirstWordInLine ? '' : ' ';
            const newValue = value.slice(0, start) + prefix + raw + suffix + value.slice(end);
            textbox.value = newValue.trim();
        
            const newCursorPosition = start + prefix.length + raw.length + (suffix.startsWith(',') ? 1 : 0);
            textbox.setSelectionRange(newCursorPosition, newCursorPosition);
            currentSuggestions = [];
            suggestionBox.innerHTML = '';
            suggestionBox.style.display = 'none';
        
            const inputEvent = new Event('input', { bubbles: true });
            skipSuggestion = true;
            textbox.dispatchEvent(inputEvent);
            textbox.focus();
        }

        function updateSuggestionBoxPosition() {
            const rect = textbox.getBoundingClientRect();
            const textboxLeft = rect.left + globalThis.scrollX;

            const cursorPosition = Math.min(textbox.selectionStart, textbox.value.length);
            const textBeforeCursor = textbox.value.substring(0, cursorPosition);

            const lineSpan = document.createElement('span');
            lineSpan.style.position = 'absolute';
            lineSpan.style.visibility = 'hidden';
            lineSpan.style.font = globalThis.getComputedStyle(textbox).font;
            lineSpan.style.whiteSpace = 'pre-wrap';
            lineSpan.style.width = `${textboxWidth}px`;
            document.body.appendChild(lineSpan);

            const lines = [];
            let currentLine = '';
            for (const char of textBeforeCursor) {
                lineSpan.textContent = currentLine + char;
                if (lineSpan.scrollWidth > textboxWidth || char === '\n') {
                    lines.push(currentLine);
                    currentLine = char === '\n' ? '' : char;
                } else {
                    currentLine += char;
                }
            }
            if (currentLine) lines.push(currentLine);
            lineSpan.remove();

            const textStyle = globalThis.getComputedStyle(textbox);
            const widthSpan = document.createElement('span');
            widthSpan.style.position = 'absolute';
            widthSpan.style.visibility = 'hidden';
            widthSpan.style.font = textStyle.font;
            widthSpan.style.whiteSpace = 'nowrap';
            widthSpan.textContent = lines.at(-1) || '';
            document.body.appendChild(widthSpan);
            const cursorOffset = widthSpan.offsetWidth;
            widthSpan.remove();

            const fontSize = Number.parseFloat(textStyle.fontSize) || 16;
            const parsedLine = Number.parseFloat(textStyle.lineHeight);
            const lineHeight = Number.isFinite(parsedLine) ? parsedLine : fontSize * 1.4;
            const padTop = Number.parseFloat(textStyle.paddingTop) || 0;
            const borderTop = Number.parseFloat(textStyle.borderTopWidth) || 0;
            const lineIndex = textBeforeCursor.endsWith('\n')
                ? lines.length
                : Math.max(0, lines.length - 1);
            const lineTopView = rect.top + borderTop + padTop + (lineIndex * lineHeight) - textbox.scrollTop;
            const lineBottomView = lineTopView + lineHeight;

            if (!suggestionBox.innerHTML) {
                suggestionBox.style.display = 'none';
                return;
            }

            suggestionBox.style.display = 'block';
            const keptScroll = suggestionBox.scrollTop;
            const fullHeight = suggestionBox.scrollHeight || suggestionBox.offsetHeight || 100;
            const suggestionWidth = suggestionBox.offsetWidth || 200;
            const sample = suggestionBox.querySelector('.suggestion-item');
            const boxStyle = globalThis.getComputedStyle(suggestionBox);
            const chrome = (Number.parseFloat(boxStyle.paddingTop) || 0)
                + (Number.parseFloat(boxStyle.paddingBottom) || 0)
                + (Number.parseFloat(boxStyle.borderTopWidth) || 0)
                + (Number.parseFloat(boxStyle.borderBottomWidth) || 0);
            const rowHeight = sample?.offsetHeight || 36;
            const rowCount = suggestionBox.querySelectorAll('.suggestion-item').length;
            const visibleHeight = Math.ceil(rowHeight * Math.min(SUGGESTION_VISIBLE_ROWS, rowCount) + chrome);

            let newLeft = textboxLeft + cursorOffset;
            const windowWidth = globalThis.innerWidth;
            const paddingX = 24;
            const margin = 8;
            const gap = 4;
            const viewTop = globalThis.scrollY + margin;
            const viewBottom = globalThis.scrollY + globalThis.innerHeight - margin;
            const lineTop = lineTopView + globalThis.scrollY;
            const lineBottom = lineBottomView + globalThis.scrollY;
            const spaceBelow = viewBottom - lineBottom - gap;
            const spaceAbove = lineTop - viewTop - gap;
            const wantedHeight = Math.min(fullHeight, visibleHeight);
            const placeAbove = wantedHeight > spaceBelow && spaceAbove > spaceBelow;
            const available = Math.max(80, placeAbove ? spaceAbove : spaceBelow);
            const nextMax = `${Math.min(wantedHeight, available)}px`;
            if (suggestionBox.style.maxHeight !== nextMax) {
                suggestionBox.style.maxHeight = nextMax;
                if (keptScroll > 0) {
                    suggestionBox.scrollTop = keptScroll;
                }
            }
            const shownHeight = suggestionBox.offsetHeight || Math.min(wantedHeight, available);

            if (newLeft + suggestionWidth > windowWidth - paddingX) {
                newLeft = Math.max(0, windowWidth - suggestionWidth - paddingX);
            }
            if (newLeft < textboxLeft) newLeft = textboxLeft;

            let newTop = placeAbove
                ? lineTop - gap - shownHeight
                : lineBottom + gap;
            if (placeAbove && newTop < viewTop) {
                newTop = viewTop;
            }
            if (!placeAbove && newTop + shownHeight > viewBottom) {
                newTop = Math.max(viewTop, viewBottom - shownHeight);
            }

            suggestionBox.style.left = `${newLeft}px`;
            suggestionBox.style.top = `${newTop}px`;
            suggestionBox.style.zIndex = '10002';
            suggestionBox.style.transform = 'translateZ(0)';
        }

        textbox.dataset.suggestionSetup = 'true';
    }

    setupPromptTagModeAll();
}