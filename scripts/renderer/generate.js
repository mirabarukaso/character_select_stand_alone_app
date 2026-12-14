import { decodeThumb } from './customThumbGallery.js';
import { from_renderer_generate_updatePreview } from './generate_backend.js';
import { seartGenerateRegional, composeRegionalFullPromptPreview } from './generate_regional.js';
import { startGenerateMiraITU } from './generate_miraITU.js';
import { sendWebSocketMessage } from '../webserver/front/wsRequest.js';
import { setADetailerModelList } from './slots/myADetailerSlot.js';
import { processRandomString } from './tools/nestedBraceParsing.js';
import { convertToMultipleOfNFloor, checkNumberInRange } from './tools/numbers.js';
import { setQueueAutoStart } from './callbacks.js';
import { filterPrompts } from './prompt/promptFilter.js';
import {
    canonicalizeAliasesInPrompt,
    canonicalizePromptPair,
    formatAliasConvertFinalInfo,
} from './prompt/aliasCanonicalize.js';
import { isAutoRetryRunning, startAutoRetry } from './tools/autoRetry.js';
import { formatBoundingPreview, finalizePositivePrompt } from './bounding.js';
import { readForgeDtypeSettings } from '../main/sageFp16Switch.js';
import { getStoredImageSRMode, unwrapUiValue } from './tools/hifixImagesrUi.js';
import { validateImageSRBeforeGenerate } from './tools/validateImageSR.js';
import {
    formatViewTagOutput,
    mergeViewTagsCatalog,
    normalizeViewTagItems,
    resolveRandomViewTag,
} from './prompt/viewTags.js';
import { serializePromptTextFast } from './prompt/promptSerialize.js';
import { ocSlotRawPrompt } from './prompt/characterSlots.js';
import { getPromptTextColor } from './prompt/promptTagMode.js';
import {
    joinPromptBox,
    normalizePromptPinnedTags,
} from './prompt/promptPinnedTags.js';

function readPromptSerialized(component, boxKey = null) {
    const raw = typeof component?.getValue === 'function' ? component.getValue() : '';
    let text = raw;
    try {
        text = serializePromptTextFast(raw);
    } catch (error) {
        console.warn('[Generate] prompt serialize failed, using raw', error?.message || error);
        text = raw;
    }
    if (!boxKey) {
        return text;
    }
    try {
        const store = normalizePromptPinnedTags(globalThis.globalSettings?.prompt_pinned_tags);
        return joinPromptBox(store[boxKey], text);
    } catch (error) {
        console.warn('[Generate] pinned join failed, using text only', error?.message || error);
        return text;
    }
}


export const REPLACE_AI_MARK = '_|REPLACE_AI_PROMPT|_';

export function restoreGenerateIdleButtons() {
    globalThis.inGenerating = false;
    globalThis.generate?.showCancelButtons?.(false);
    globalThis.generate?.generate_single?.setClickable(true);
    globalThis.generate?.generate_batch?.setClickable(true);
    globalThis.generate?.generate_same?.setClickable(true);
    globalThis.generate?.generate_skip?.setClickable(false);
    globalThis.generate?.generate_skip_current?.setClickable(false);
    globalThis.generate?.generate_cancel?.setClickable(false);
    globalThis.generate?.generate_hires?.syncFromGallery?.();
    globalThis.mainGallery?.hideLoading?.('success', '');
    globalThis.mainGallery?.syncGalleryStatus?.();
}

/** Idle → prefer GPU; generating / gallery loading → prefer CPU. */
export function taggerPreferGpu() {
    return !(globalThis.inGenerating || globalThis.mainGallery?.isLoading);
}

/** Release DirectML tagger VRAM (CPU cache if rebuild allows). Safe to call often. */
export async function requestTaggerOffload() {
    try {
        if (globalThis.inBrowser) {
            await sendWebSocketMessage({ type: 'API', method: 'taggerOffload', params: [] });
        } else if (globalThis.api?.taggerOffload) {
            await globalThis.api.taggerOffload();
        }
    } catch (err) {
        console.warn('[taggerOffload]', err?.message || err);
    }
}

export function toggleQueueColor() {
    globalThis.generate.queueColor1st = !globalThis.generate.queueColor1st;
}

export function fileToBase64(file) {
    return new Promise((resolve, reject) => {
        if (typeof file === 'string') {
            resolve(file);
            return;
        }
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(file);
    });
}

export function extractHostPort(input) {
    input = input.trim();

    try {
        const urlInput = input.match(/^[a-zA-Z]+:\/\//) ? input : `http://${input}`;
        const url = new URL(urlInput);
        return url.host;
    } catch (e) {
        const hostPortRegex = /^(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}):(\d{1,5})$/;
        if (hostPortRegex.test(input)) {
            return input;
        }
        const ret = `Invalid input: Expected a URL or host:port format (e.g., 'http://127.0.0.1:58189/' or '127.0.0.1:58188')\n${e}`;
        console.error();        
        globalThis.generate.cancelClicked = true;
        globalThis.mainGallery.hideLoading(ret, ret);
    }

    return '127.0.0.1:58188';   // fail safe
}

export function extractAPISecure(apiInterface) {
    if(apiInterface === 'WebUI') {
        const webui_auth = globalThis.generate.webui_auth.getValue();
        const webui_auth_enable = globalThis.generate.webui_auth_enable.getValue();

        if (webui_auth_enable === 'ON' && webui_auth.includes(':')) {
            return webui_auth.trim();
        }
    }

    return '';
}

export function generateRandomSeed() {
    const array = new Uint32Array(1);
    globalThis.crypto.getRandomValues(array);
    return array[0];
}

export function resolveGenerateSeed(seedOverride = null) {
    if (seedOverride !== null && seedOverride !== undefined && seedOverride !== '') {
        const parsed = Number(seedOverride);
        if (Number.isFinite(parsed) && parsed >= 0) {
            return Math.floor(parsed);
        }
    }
    const current = globalThis.generate.seed.getValue();
    if (current === -1) {
        return generateRandomSeed();
    }
    return current;
}

function readComponentValue(component, fallback = '') {
    try {
        if (!component) return fallback;
        if (typeof component.getValue === 'function') return component.getValue();
        if (typeof component.getFloat === 'function') return component.getFloat();
    } catch {
        return fallback;
    }
    return fallback;
}

function readSlotValues(manager, ...args) {
    try {
        if (!manager || typeof manager.getValues !== 'function') return [];
        return manager.getValues(...args);
    } catch {
        return [];
    }
}

function fnv1aHash(text) {
    let hash = 2166136261;
    for (let i = 0; i < text.length; i++) {
        const codePoint = text.codePointAt(i);
        hash ^= codePoint;
        hash = Math.imul(hash, 16777619);
        if (codePoint > 0xffff) i++;
    }
    return (hash >>> 0).toString(16);
}

export function hashHiresSubmit(seed) {
    const regional = Boolean(globalThis.globalSettings?.regional_condition);
    const snapshot = {
        seed,
        regional,
        api: readComponentValue(globalThis.generate?.api_interface),
        model: readComponentValue(globalThis.dropdownList?.model),
        modelType: globalThis.globalSettings?.api_model_type || '',
        width: readComponentValue(globalThis.generate?.width),
        height: readComponentValue(globalThis.generate?.height),
        landscape: readComponentValue(globalThis.generate?.landscape),
        cfg: readComponentValue(globalThis.generate?.cfg),
        step: readComponentValue(globalThis.generate?.step),
        sampler: readComponentValue(globalThis.generate?.sampler),
        scheduler: readComponentValue(globalThis.generate?.scheduler),
        common: readComponentValue(globalThis.prompt?.common),
        positive: readComponentValue(globalThis.prompt?.positive),
        positiveRight: readComponentValue(globalThis.prompt?.positive_right),
        negative: readComponentValue(globalThis.prompt?.negative),
        characters: globalThis.characterSlots?.activeSlots?.() || [],
        characterWeights: (globalThis.characterSlots?.activeSlots?.() || []).map((slot) => slot.weight),
        views: typeof globalThis.viewTagBar?.getItems === 'function'
            ? globalThis.viewTagBar.getItems()
            : (globalThis.globalSettings?.view_tag_items || []),
        hf: {
            model: readComponentValue(globalThis.hifix?.model),
            scale: readComponentValue(globalThis.hifix?.scale),
            denoise: readComponentValue(globalThis.hifix?.denoise),
            steps: readComponentValue(globalThis.hifix?.steps),
            randomSeed: readComponentValue(globalThis.hifix?.randomSeed),
            colorTransfer: readComponentValue(globalThis.hifix?.colorTransfer),
            imagesrMode: getStoredImageSRMode(),
            imagesrModel: readComponentValue(globalThis.hifix?.imagesrModel),
            imagesrTransformerWeights: readComponentValue(globalThis.hifix?.imagesrTransformerWeights),
            imagesrDtype: readComponentValue(globalThis.hifix?.imagesrDtype),
            imagesrCreativity: readComponentValue(globalThis.hifix?.imagesrCreativity),
            imagesrPassMode: readComponentValue(globalThis.hifix?.imagesrPassMode),
            imagesrResizeMethod: readComponentValue(globalThis.hifix?.imagesrResizeMethod),
            imagesrAttention: readComponentValue(globalThis.hifix?.imagesrAttention),
        },
        refiner: {
            enable: readComponentValue(globalThis.generate?.refiner),
            model: readComponentValue(globalThis.refiner?.model),
            ratio: readComponentValue(globalThis.refiner?.ratio)
        },
        lora: readSlotValues(globalThis.lora),
        json: readSlotValues(globalThis.jsonlist),
        adetailer: readSlotValues(globalThis.aDetailer),
        controlnet: readSlotValues(globalThis.controlnet, false)
    };
    return fnv1aHash(JSON.stringify(snapshot));
}

export function rememberHiresSubmit(hash) {
    if (!hash) return true;
    if (globalThis.generate.lastHiresHash === hash) return false;
    globalThis.generate.lastHiresHash = hash;
    return true;
}

export function clearHiresSubmitHash() {
    if (globalThis.generate) {
        globalThis.generate.lastHiresHash = null;
    }
}

export function getViewTags(seed) {
    const items = normalizeViewTagItems(
        globalThis.viewTagBar?.getItems?.()
        ?? globalThis.globalSettings?.view_tag_items
    );
    if (items.length === 0) {
        return '';
    }

    const catalog = mergeViewTagsCatalog(
        globalThis.cachedFiles?.viewTags,
        globalThis.globalSettings?.view_tags_user
        || globalThis.cachedFiles?.viewTagsUser
    );
    const parts = [];
    for (const item of items) {
        if (item.enabled === false) {
            continue;
        }
        let text = item.text;
        if (item.random) {
            text = resolveRandomViewTag(item.category, seed, catalog);
        }
        const formatted = formatViewTagOutput(text, item.weight);
        if (formatted) {
            parts.push(formatted);
        }
    }
    return parts.length ? `${parts.join(', ')}, ` : '';
}

function emptyCharacterResult(weight = 1) {
    return { tag: '', tag_assist: '', thumb: null, info: '', weight, characterName: '', neg_tags: '', isOc: false };
}

// eslint-disable-next-line sonarjs/cognitive-complexity
export async function resolveCharacterSlot(slot, index, seed, side) {
    const FILES = globalThis.cachedFiles || {};
    const isValueOnly = globalThis.globalSettings?.language === 'en-US';
    if (!slot?.type || slot.enabled === false) {
        return emptyCharacterResult();
    }
    const weight = Number.isFinite(Number(slot.weight)) ? Number(slot.weight) : 1;
    const isOc = slot.type === 'oc' || slot.type === 'random_oc_all' || slot.type === 'random_oc_fav';
    let tag = '';
    let thumb = null;
    let info = '';
    let name = '';

    if (slot.type === 'random_all' || slot.type === 'random_fav') {
        const mode = slot.type === 'random_fav' ? 'fav' : 'all';
        const picked = pickRandomCharacterEntry(FILES.characterListArray, seed, mode);
        if (!picked) {
            console.warn('[resolveCharacterSlot] No characters to randomize');
            return emptyCharacterResult(weight);
        }
        tag = picked[1];
        thumb = await decodeThumb(picked[0]);
        info = formatCharacterInfo(index, isValueOnly, { key: picked[0], value: picked[1] });
        name = isValueOnly ? picked[1] : picked[0];
    } else if (slot.type === 'random_oc_all' || slot.type === 'random_oc_fav') {
        const mode = slot.type === 'random_oc_fav' ? 'fav' : 'all';
        const picked = pickRandomOcEntry(seed, mode);
        if (!picked) {
            console.warn('[resolveCharacterSlot] No OC to randomize');
            return emptyCharacterResult(weight);
        }
        tag = picked[1];
        info = formatOriginalCharacterInfo({ key: picked[0], value: tag }, isValueOnly);
        name = picked[0];
    } else if (isOc) {
        tag = ocSlotRawPrompt(slot, side);
        info = formatOriginalCharacterInfo({ key: slot.key, value: tag }, isValueOnly);
        name = slot.key;
    } else {
        tag = FILES.characterList?.[slot.key] || '';
        thumb = await decodeThumb(slot.key);
        info = formatCharacterInfo(index, isValueOnly, { key: slot.key, value: tag });
        name = isValueOnly ? (tag || slot.key) : slot.key;
    }

    const { tag: parsedTag, neg_tags } = splitTagNegativePrompt(String(tag || ''));
    const tagAssist = isOc
        ? { tas: '', info }
        : getTagAssist(parsedTag, globalThis.generate?.tag_assist?.getValue?.(), FILES, index, info);
    const tas = tagAssist.tas ? `${tagAssist.tas}, ` : '';
    const finalTag = isOc
        ? parsedTag
        : parsedTag.replaceAll('\\', '\\\\').replaceAll('(', String.raw`\(`).replaceAll(')', String.raw`\)`);
    return {
        tag: finalTag,
        tag_assist: isOc ? '' : tas,
        thumb,
        info: tagAssist.info,
        weight,
        characterName: name,
        neg_tags,
        isOc,
    };
}

export function getRandomIndex(seed, listLength) {
    const idx = seed % listLength;
    return idx;
}

export function characterRandomMode(character) {
    const name = String(character ?? '').trim().toLowerCase();
    if (name === 'random fav' || name === 'random_fav') {
        return 'fav';
    }
    if (name === 'random' || name === 'random all') {
        return 'all';
    }
    return '';
}

function favoriteNameSet() {
    const list = Array.isArray(globalThis.globalSettings?.fav_characters)
        ? globalThis.globalSettings.fav_characters
        : [];
    const names = new Set();
    for (const item of list) {
        const name = String(item ?? '').trim().toLowerCase();
        if (name) {
            names.add(name);
        }
    }
    return names;
}

export function pickRandomOcEntry(seed, mode) {
    const entries = Object.entries(globalThis.cachedFiles?.ocList || {});
    let pool = entries;
    if (mode === 'fav') {
        const favorites = favoriteNameSet();
        pool = entries.filter(([name]) => favorites.has(String(name ?? '').trim().toLowerCase()));
    }
    if (pool.length === 0) {
        return null;
    }
    return pool[getRandomIndex(seed, pool.length)];
}

export function pickRandomCharacterEntry(entries, seed, mode) {
    let pool = Array.isArray(entries) ? entries : [];
    if (mode === 'fav') {
        const favorites = favoriteNameSet();
        if (favorites.size > 0) {
            pool = pool.filter((entry) => {
                const key = String(entry?.[0] ?? '').trim().toLowerCase();
                const value = String(entry?.[1] ?? '').trim().toLowerCase();
                return favorites.has(key) || favorites.has(value);
            });
        }
    }
    if (pool.length === 0) {
        return null;
    }
    return pool[getRandomIndex(seed, pool.length)];
}

export function formatCharacterInfo(index, isValueOnly, { key, value }) {
    const brownColor = (globalThis.globalSettings.css_style==='dark')?'BurlyWood':'Brown';
    const blueColor = (globalThis.globalSettings.css_style==='dark')?'DeepSkyBlue':'MidnightBlue';

    const comboCharacterInfo = isValueOnly
        ? `[color=${blueColor}]${value}[/color]`
        : `[color=${brownColor}]${key}[/color] [[color=${blueColor}]${value}[/color]]`;
    return `Character ${index + 1}: ${comboCharacterInfo}\n`;
}

export function formatOriginalCharacterInfo({ key, value }, isValueOnly = false) {
    const brownColor = (globalThis.globalSettings.css_style==='dark')?'BurlyWood':'Brown';
    const blueColor = (globalThis.globalSettings.css_style==='dark')?'DeepSkyBlue':'MidnightBlue';

    const comboCharacterInfo = isValueOnly
        ? `[color=${blueColor}]${value}[/color]`
        : `[color=${brownColor}]${key}[/color] [[color=${blueColor}]${value}[/color]]`;
    return `Original Character: ${comboCharacterInfo}\n`;
}

export function getTagAssist(tag, useTAS, FILES, index, characterInfo) {
    const tomatoColor = (globalThis.globalSettings.css_style==='dark')?'Tomato':'Maroon';

    let tas = '';
    let info = characterInfo;
    if (useTAS && tag in FILES.tagAssist) {
        tas = FILES.tagAssist[tag];
        info += `Tag Assist ${index + 1}: [[color=${tomatoColor}]${tas}[/color]]\n`;
    }
    return { tas, info };
}

function splitTagNegativePrompt(tag = '') {
    const marker = '___NEGATIVE_PROMPT___:';
    const lowerTag = tag.toLowerCase();
    const markerIndex = lowerTag.indexOf(marker.toLowerCase());

    if (markerIndex === -1) {
        return { tag, neg_tags: '' };
    }

    const positiveTag = tag.slice(0, markerIndex);
    const neg_tags = tag.slice(markerIndex + marker.length).trim();
    return { tag: positiveTag, neg_tags };
}

function getCustomJSON(loop = -1, seed = null) {
    let BeforeOfPrompts = '';
    let BeforeOfCharacter = '';
    let EndOfCharacter = '';
    let EndOfPrompts = '';

    const jsonSlots = globalThis.jsonlist.getValues(loop, seed);

    for (const [prompt, strength, , method] of jsonSlots) {
        if (method === 'Off') continue;

        const trimmedPrompt = prompt.replaceAll('\\', '\\\\').replaceAll('(', String.raw`\(`).replaceAll(')', String.raw`\)`).replaceAll(':', ' ');
        let finalPrompt = Number.parseFloat(strength) === 1 ? `${trimmedPrompt}, ` : `(${trimmedPrompt}:${strength}), `;

        if (method === 'BOP') BeforeOfPrompts += finalPrompt;
        else if (method === 'BOC') BeforeOfCharacter += finalPrompt;
        else if (method === 'EOC') EndOfCharacter += finalPrompt;
        else if (method === 'EOP') EndOfPrompts += finalPrompt;
    }

    return {
        BOP: BeforeOfPrompts,
        BOC: BeforeOfCharacter,
        EOC: EndOfCharacter,
        EOP: EndOfPrompts
    };
}

function packWeight(character, tag, weight, seperate = ', ') {
    let new_character = character;
    if(weight === 1) {
        new_character += (tag === '')?'':`${tag}${seperate}`;
    } else {
        new_character += (tag === '')?'':`(${tag}:${weight})${seperate}`;
    }

    return new_character;
}

// eslint-disable-next-line sonarjs/cognitive-complexity
async function getCharacters(seedOverride = null) {
    const brownColor = (globalThis.globalSettings.css_style==='dark')?'BurlyWood':'Brown';
    const random_seed = resolveGenerateSeed(seedOverride);
    const seeds = [random_seed, Math.floor(random_seed /3), Math.floor(random_seed /7), 4294967296 - random_seed];

    let character = '';
    let information = '';
    let thumbImages = [];
    let characters = '';
    let negativeTags = '';
    let character_name_for_image_prefix = '';

    const selected = globalThis.characterSlots?.getNormal?.() || [];
    const characterSlots = await Promise.all(selected.map((slot, index) => resolveCharacterSlot(slot, index, seeds[index] ?? seeds[0], 'normal')));
    for (const slot of characterSlots) {
        let {tag, tag_assist, thumb, info, weight, characterName, neg_tags, isOc} = slot;
        let seperate = ', ';
        // Should not happen
        if(tag.startsWith('✨')) {            
            tag = tag.replace('✨', '');
            console.log('remove fav mark ✨ for', tag);
        }

        if (isOc) {            
            if(tag.endsWith('.')) {
                seperate = ' ';
            } else if (tag.endsWith('\n')) {
                seperate = '';
            }
            character = packWeight(character, tag, weight, seperate);
        } else {
            if(tag.endsWith(',')) {
                seperate = ' ';
            }
            character = packWeight(character, tag, weight, seperate);
            character += tag_assist;
        }        

        if (neg_tags) {
            negativeTags = (negativeTags === '') ? neg_tags : `${negativeTags}, ${neg_tags}`;
        }

        if (thumb) {            
            thumbImages.push(thumb);
        }
        information += `${info}`;
        if(characterName) {
            characters += (characters.length>0)?`\n${characterName}`:`${characterName}`;
            character_name_for_image_prefix += `${characterName} `;
        }
    }

    information += `Seed: [[color=${brownColor}]${seeds[0]}[/color]]\n`;
    return{
        thumb: thumbImages,
        characters_tag:character,
        information: information,
        seed:random_seed,
        characters:characters,
        negative_tags: negativeTags,
        image_prefix: character_name_for_image_prefix.trim()
    }
}

function appendPromptGroups(groups) {
    let prompt = '';
    let promptColored = '';
    for (const group of groups) {
        const text = group.text == null ? '' : String(group.text);
        if (!text) continue;
        prompt += text;
        promptColored += group.color ? `[color=${group.color}]${text}[/color]` : text;
    }
    return { prompt, promptColored };
}

// eslint-disable-next-line sonarjs/cognitive-complexity
function appendPrompts(characters, views, ai, BOP, BOC, EOC, EOP) {
    const commonColor = getPromptTextColor('common')
        || ((globalThis.globalSettings.css_style==='dark')?'darkorange':'Sienna');
    const viewColor = (globalThis.globalSettings.css_style==='dark')?'BurlyWood':'Brown';
    const aiColor = (globalThis.globalSettings.css_style==='dark')?'hotpink':'Purple';
    const characterColor = (globalThis.globalSettings.css_style==='dark')?'DeepSkyBlue':'MidnightBlue';
    const positiveColor = getPromptTextColor('positive')
        || ((globalThis.globalSettings.css_style==='dark')?'LawnGreen':'SeaGreen');

    let common = readPromptSerialized(globalThis.prompt.common, 'common');
    let positive = readPromptSerialized(globalThis.prompt.positive, 'positive');
    let aiPrompt = ai;

    aiPrompt = aiPrompt.trim();
    if(aiPrompt !== '' && !aiPrompt.endsWith(','))
        aiPrompt += ', ';

    if (common) {
        const trimmedCommon = common.trim();
        if (trimmedCommon === '') {
            common = '';
        } else if (globalThis.globalSettings.api_model_type === 'Diffusion') {
            if (trimmedCommon.endsWith('.')) {
                common = `${trimmedCommon} `;
            } else if (trimmedCommon.endsWith('|')) {
                common = trimmedCommon.slice(0, -1);
            } else if (!trimmedCommon.endsWith(',') && !trimmedCommon.endsWith('\n')) {
                common = `${trimmedCommon}, `;
            } else {
                common = trimmedCommon;
            }
        } else {
            common = trimmedCommon.endsWith(',') ? trimmedCommon : `${trimmedCommon}, `;
        }
    }

    const built = appendPromptGroups([
        { text: BOP },
        { text: common, color: commonColor },
        { text: views, color: viewColor },
        { text: aiPrompt, color: aiColor },
        { text: BOC },
        { text: characters, color: characterColor },
        { text: EOC },
        { text: positive, color: positiveColor },
        { text: EOP },
    ]);
    return { tmpPositivePrompt: built.prompt, tmpPositivePromptColored: built.promptColored };
}

function getPrompts(characters, views, ai='', apiInterface = 'None', loop=-1, seed=null) {       
    const {BOP, BOC, EOC, EOP} = getCustomJSON(loop, seed);
    const {tmpPositivePrompt, tmpPositivePromptColored} = appendPrompts(characters, views, ai, BOP, BOC, EOC, EOP); 

    const exclude = readPromptSerialized(globalThis.prompt.exclude);
    const {positivePrompt, positivePromptColored} = filterPrompts(tmpPositivePrompt, tmpPositivePromptColored, exclude);
    const loraPromot = getLoRAs(apiInterface);
    return {pos:positivePrompt, posc:positivePromptColored, lora:loraPromot}
}

// eslint-disable-next-line sonarjs/cognitive-complexity
function previewSlots(slots, side) {
    const files = globalThis.cachedFiles;
    if (!files?.characterList) return '';
    const useAssist = Boolean(globalThis.generate?.tag_assist?.getValue?.());
    let character = '';
    for (const [index, slot] of (slots || []).entries()) {
        if (!slot || slot.enabled === false || slot.type === 'random_all' || slot.type === 'random_fav' || slot.type === 'random_oc_all' || slot.type === 'random_oc_fav') continue;
        const weight = slot.weight ?? 1;
        if (slot.type === 'oc') {
            const raw = ocSlotRawPrompt(slot, side);
            const { tag } = splitTagNegativePrompt(raw);
            let seperate = ', ';
            if (tag.endsWith('.')) seperate = ' ';
            else if (tag.endsWith('\n')) seperate = '';
            character = packWeight(character, tag, weight, seperate);
        } else {
            const raw = String(files.characterList?.[slot.key] || '');
            const { tag: parsed } = splitTagNegativePrompt(raw);
            const tag = parsed.replaceAll('\\', '\\\\').replaceAll('(', String.raw`\(`).replaceAll(')', String.raw`\)`);
            let seperate = ', ';
            if (tag.endsWith(',')) seperate = ' ';
            character = packWeight(character, tag, weight, seperate);
            const assist = getTagAssist(parsed, useAssist, files, index, '');
            if (assist.tas) character += `${assist.tas}, `;
        }
    }
    return character;
}

function previewCharacterTags() {
    return previewSlots(globalThis.characterSlots?.getNormal?.() || [], 'normal');
}

export function previewRegionalCharacters() {
    const regional = globalThis.characterSlots?.getRegional?.() || { left: [], right: [] };
    return {
        left: previewSlots(regional.left, 'left'),
        right: previewSlots(regional.right, 'right'),
    };
}

// null means the slot is a random entry and was not rolled.
export function readFixedSlotTag(slot, side) {
    if (!slot || slot.enabled === false) return '';
    if (slot.type === 'random_all' || slot.type === 'random_fav' || slot.type === 'random_oc_all' || slot.type === 'random_oc_fav') return null;
    const files = globalThis.cachedFiles;
    const raw = slot.type === 'oc'
        ? ocSlotRawPrompt(slot, side)
        : String(files?.characterList?.[slot.key] || '');
    return splitTagNegativePrompt(raw).tag;
}

// Wildcards, random braces, and the AI reply stay unresolved here.
// Generation replaces them, then setPreview shows the string that was sent.
export function composePositivePreview() {
    try {
        if (!globalThis.prompt?.common?.getValue || !globalThis.prompt?.positive?.getValue) {
            return globalThis.generate?.lastPos || '';
        }
        const seedValue = Number(globalThis.generate?.seed?.getValue?.());
        const seed = Number.isFinite(seedValue) && seedValue >= 0 ? seedValue : 0;
        const views = getViewTags(seed);
        const api = globalThis.generate?.api_interface?.getValue?.() || 'None';
        const { pos, lora } = getPrompts(previewCharacterTags(), views, '', api, -1, seed);
        return lora ? `${pos}\n${lora}` : pos;
    } catch (error) {
        console.error('[bounding] preview failed', error);
        return globalThis.generate?.lastPos || '';
    }
}

globalThis.composePositivePreview = composePositivePreview;

export function composePositiveForAi() {
    try {
        const seedValue = Number(globalThis.generate?.seed?.getValue?.());
        const seed = Number.isFinite(seedValue) && seedValue >= 0 ? seedValue : 0;
        const views = getViewTags(seed);
        const api = globalThis.generate?.api_interface?.getValue?.() || 'None';
        return getPrompts(previewCharacterTags(), views, '', api, -1, seed).pos || '';
    } catch (error) {
        console.error('[ai-prompt] positive preview failed', error);
        return '';
    }
}

export function getPreviewSeed() {
    const seedValue = Number(globalThis.generate?.seed?.getValue?.());
    return Number.isFinite(seedValue) && seedValue >= 0 ? seedValue : 0;
}

export function getPreviewThemeColors() {
    const dark = globalThis.globalSettings?.css_style === 'dark';
    return {
        negativeColor: getPromptTextColor('negative') || (dark ? 'red' : 'Crimson'),
        brownColor: dark ? 'BurlyWood' : 'Brown',
        loraColor: dark ? 'AliceBlue' : 'DarkBlue',
    };
}

export function appendPreviewMetaInfo(brownColor, seed, { includeRefiner = true, extraInfo = '' } = {}) {
    const landscape = Boolean(globalThis.generate?.landscape?.getValue?.());
    const width = landscape
        ? globalThis.generate.height.getValue()
        : globalThis.generate.width.getValue();
    const height = landscape
        ? globalThis.generate.width.getValue()
        : globalThis.generate.height.getValue();
    const apiInterface = globalThis.generate?.api_interface?.getValue?.() || 'None';
    const hifix = createHiFix(seed, apiInterface, brownColor);
    const refiner = createRefiner();

    let info = '';
    info += `Layout: [[color=${brownColor}]${width} x ${height}[/color]]\t`;
    info += `CFG: [[color=${brownColor}]${globalThis.generate.cfg.getFloat()}[/color]]\t`;
    info += `Setp: [[color=${brownColor}]${globalThis.generate.step.getValue()}[/color]]\n`;
    info += `Sampler: [[color=${brownColor}]${globalThis.generate.sampler.getValue()}[/color]]\n`;
    info += `Scheduler: [[color=${brownColor}]${globalThis.generate.scheduler.getValue()}[/color]]\n`;
    info += hifix.info;
    if (includeRefiner) {
        info += refiner.info;
    }
    info += extraInfo;
    info += `\n`;
    return info;
}

function appendBoundingPreviewSection(plainPositive) {
    if (!globalThis.globalSettings?.bounding_enable || globalThis.globalSettings?.regional_condition) {
        return '';
    }
    const landscape = Boolean(globalThis.generate?.landscape?.getValue?.());
    const width = landscape
        ? globalThis.generate.height.getValue()
        : globalThis.generate.width.getValue();
    const height = landscape
        ? globalThis.generate.width.getValue()
        : globalThis.generate.height.getValue();
    return formatBoundingPreview(plainPositive, width, height);
}

// Dry-run of generate finalInfo colors. Random slots / wildcards / AI stay unresolved.
// Applies alias→tag conversion when enabled (same as final generate join).
export async function composeFullPromptPreview() {
    try {
        if (globalThis.globalSettings?.regional_condition) {
            return await composeRegionalFullPromptPreview(); // NOSONAR S4123 async import; keep await for try/catch
        }

        const seed = getPreviewSeed();
        const views = getViewTags(seed);
        const api = globalThis.generate?.api_interface?.getValue?.() || 'None';
        let { pos, posc, lora } = getPrompts(previewCharacterTags(), views, '', api, -1, seed);
        const { negativeColor, brownColor, loraColor } = getPreviewThemeColors();
        let negative = readPromptSerialized(globalThis.prompt?.negative);

        const posConverted = await canonicalizePromptPair(pos, posc);
        pos = posConverted.plain;
        posc = posConverted.colored;
        const negConverted = await canonicalizeAliasesInPrompt(negative);
        negative = negConverted.text;

        const plainPositive = lora ? `${pos || ''}\n${lora}` : (pos || '');

        let finalInfo = '';
        finalInfo += formatAliasConvertFinalInfo([
            ...posConverted.conversions,
            ...negConverted.conversions,
        ]);
        if (lora) {
            finalInfo += `LoRA:\n[color=${loraColor}]${lora}[/color]\n\n`;
        }
        finalInfo += `Positive:\n${posc || ''}\n`;
        finalInfo += `Negative:\n[color=${negativeColor}]${negative}[/color]\n\n`;
        finalInfo += appendPreviewMetaInfo(brownColor, seed);
        finalInfo += appendBoundingPreviewSection(plainPositive);
        return finalInfo;
    } catch (error) {
        console.error('[full-prompt-preview] failed', error);
        return '';
    }
}

// eslint-disable-next-line sonarjs/cognitive-complexity
export function getLoRAs(apiInterface) {
    const loraData = globalThis.lora.getValues();
    if (!Array.isArray(loraData) || loraData.length === 0 || apiInterface === 'None') {
        return '';
    }
    
    const formattedStrings = [];
    
    for (const slot of loraData) {
        if (!Array.isArray(slot) || slot.length < 4) continue;
        
        const [loraName, modelStrength, clipStrength, enableMode] = slot;
        
        // Skip if mode is "OFF"
        if (enableMode === 'OFF') {
            continue;
        }

        // Model strength 0 → ignore clip and skip (same as OFF)
        if (Number(modelStrength) === 0 || Number.isNaN(Number(modelStrength))) {
            continue;
        }
        
        if(apiInterface === 'ComfyUI') {
            // Format based on enable mode
            // Feel free to pass 0:0:0:0 to ComfyUI_Mira, I'll take care of it
            switch (enableMode) {
                case "ALL":
                    formattedStrings.push(`<lora:${loraName}:${modelStrength}:${clipStrength}>`);
                    break;
                case "Base":
                    formattedStrings.push(`<lora:${loraName}:${modelStrength}:${clipStrength}:0:0>`);
                    break;
                case "HiFix":
                    formattedStrings.push(`<lora:${loraName}:0:0:${modelStrength}:${clipStrength}>`);
                    break;
                default:
                    continue;
            }
        } else {
            const pattern = /([^/\\]+?)(?=\.safetensors$)/i;    //NOSONAR S8786
            const match = loraName.match(pattern);
            if (match) {
                formattedStrings.push(`<lora:${match[1]}:${modelStrength}>`);
            }
            
        }
    }
    
    return formattedStrings.join('\n');
}


export async function replaceWildcardsAsync(pos, seed) {
    const wildcardRegex = /__([a-zA-Z0-9_-]+)__/g;
    const wildcardRandom = !!globalThis.generate?.wildcard_random?.getValue?.();

    // collect all wildcards in the prompt
    const matches = [];
    let match;
    while ((match = wildcardRegex.exec(pos)) !== null) {
        matches.push(match[1]);
    }
    // Seeds stay in match order. Derived from the shared base seed so pos/posc stay in sync.
    const replacements = await Promise.all(matches.map((wildcardName, index) => {
        const seedUsed = wildcardRandom
            ? Math.floor(Number(seed) / (index + 1)) + index * 9973
            : seed;
        if (globalThis.inBrowser) {
            return sendWebSocketMessage({ type: 'API', method: 'loadWildcard', params: [wildcardName, seedUsed] });
        }
        return globalThis.api.loadWildcard(wildcardName, seedUsed);
    }));
    for (let index = 0; index < matches.length; index++) {
        pos = pos.replaceAll(new RegExp(`__${matches[index]}__`, 'g'), `${replacements[index]}`);
    }
    return pos;
}

function resolveWildcardExpandSeed(baseSeed) {
    if (globalThis.generate?.wildcard_random?.getValue?.()) {
        return generateRandomSeed();
    }
    return baseSeed;
}

async function createPrompt(runSame, aiPromot, apiInterface, loop=-1, seedOverride = null, hiresOneShot = false){
    let finalInfo = ''
    let randomSeed = -1;
    let positivePrompt = '';
    let positivePromptColored = '';
    let negativePrompt = '';
    let thumbImage = null;
    let charactersName = '';
    let img_prefix = '';

    if(runSame) {
        let seed = globalThis.generate.seed.getValue();
        if (seed === -1){
            randomSeed = generateRandomSeed();
        }
        positivePrompt = globalThis.generate.lastPos;
        positivePromptColored = globalThis.generate.lastPosColored;
        negativePrompt = globalThis.generate.lastNeg;
        charactersName = globalThis.generate.lastCharacter;
        img_prefix = globalThis.generate.lastImagePrefix;
    } else {            
        const {thumb, characters_tag, information, seed, characters, negative_tags, image_prefix} = await getCharacters(seedOverride);
        if (!hiresOneShot) {
            randomSeed = seed;
        } else {
            randomSeed = seedOverride;
        }
        finalInfo = information;

        const views = getViewTags(seed);
        let {pos, posc, lora} = getPrompts(characters_tag, views, aiPromot, apiInterface, loop, randomSeed);

        // One expand seed for both plain and colored prompts so gallery info matches the API payload
        const expandSeed = resolveWildcardExpandSeed(randomSeed);
        pos = await replaceWildcardsAsync(pos, expandSeed);
        posc = await replaceWildcardsAsync(posc, expandSeed);

        pos = processRandomString(pos, expandSeed);
        posc = processRandomString(posc, expandSeed);

        const aliasConverted = await canonicalizePromptPair(pos, posc);
        pos = aliasConverted.plain;
        posc = aliasConverted.colored;

        if(lora === ''){
            positivePrompt = pos;
        }
        else{
            const loraColor = (globalThis.globalSettings.css_style==='dark')?'AliceBlue':'DarkBlue';
            positivePrompt = `${pos}\n${lora}`;
            finalInfo += `LoRA: [color=${loraColor}]${lora}[/color]\n`;
        }
        positivePromptColored = posc;
        const mergedNegativePrompt = [readPromptSerialized(globalThis.prompt.negative), negative_tags].filter(Boolean).join(', ').trim();
        const negConverted = await canonicalizeAliasesInPrompt(mergedNegativePrompt);
        negativePrompt = negConverted.text;
        finalInfo += formatAliasConvertFinalInfo([
            ...aliasConverted.conversions,
            ...negConverted.conversions,
        ]);
        thumbImage = thumb;
        charactersName = characters;
        img_prefix = image_prefix;
    }

    return {finalInfo, randomSeed, positivePrompt, positivePromptColored, negativePrompt, thumbImage, charactersName, img_prefix}
}

function appendBoundingInfo(text) {
    if (!globalThis.infoBox?.image?.appendValue) return;
    const safe = String(text)
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('[', '&#91;');
    globalThis.infoBox.image.appendValue(`Bounding:\n${safe}`);
}

// Colored box lines go to Info + gallery finalInfo; packed JSON stays Info-only.
function appendBoundingOutputs(generateData, plainPositive) {
    const colored = formatBoundingPreview(
        plainPositive,
        generateData.width,
        generateData.height
    );
    if (colored) {
        globalThis.infoBox?.image?.appendValue?.(colored);
        if (generateData.queueManager) {
            generateData.queueManager.finalInfo = `${generateData.queueManager.finalInfo || ''}${colored}`;
        }
    }
    appendBoundingInfo(`${generateData.positive}\n`);
}

export function formatQueueJobSeed(seed, hifixEnabled, lang, adEnabled = false, imagesrMode = 'classic') {
    let label = `${seed}`;
    if (hifixEnabled) {
        label = `${label} ${lang?.generate_hires_mark || 'Hires'}`;

        if (imagesrMode && imagesrMode !== 'classic') {
            label = `${label} ${lang?.generate_imagesr_mark || 'ImageSR'}`;
        }
    }
    if (adEnabled) {
        label = `${label} ${lang?.generate_adetailer_mark || 'AD'}`;
    }
    return label;
}

export function hasActiveAdSlots() {
    if (!globalThis.globalSettings?.api_adetailer_enable) return false;
    if (!globalThis.aDetailer?.getValues) return false;
    const list = globalThis.aDetailer.getValues() || [];
    for (const row of list) {
        if (!Array.isArray(row) || row.length < 4) continue;
        const ad_model = row[0];
        const slot_enable = row[3];
        if (slot_enable === 'Off' || String(ad_model || '').toLowerCase() === 'none') continue;
        return true;
    }
    return false;
}

function readHifixText(widget, settingsKey, fallback = '') {
    const settings = globalThis.globalSettings || {};
    const fromWidget = unwrapUiValue(widget?.getValue?.());
    if (fromWidget != null && fromWidget !== '') {
        return fromWidget;
    }
    const fromSettings = unwrapUiValue(settings[settingsKey]);
    if (fromSettings != null && fromSettings !== '') {
        return fromSettings;
    }
    return fallback;
}

function readHifixNumber(widget, settingsKey, fallback) {
    const settings = globalThis.globalSettings || {};
    const widgetRaw = widget?.getFloat?.() ?? widget?.getValue?.();
    const fromWidget = Number(unwrapUiValue(widgetRaw));
    if (Number.isFinite(fromWidget)) {
        return fromWidget;
    }
    const fromSettings = Number(unwrapUiValue(settings[settingsKey]));
    return Number.isFinite(fromSettings) ? fromSettings : fallback;
}

function buildHiFixImageSRPayload() {
    return {
        mode: getStoredImageSRMode(),
        model: readHifixText(globalThis.hifix?.imagesrModel, 'api_hf_imagesr_model', ''),
        transformerWeights: readHifixText(globalThis.hifix?.imagesrTransformerWeights, 'api_hf_imagesr_transformer_weights', ''),
        dtypeMode: readHifixText(globalThis.hifix?.imagesrDtype, 'api_hf_imagesr_dtype_mode', 'fp16_cast'),
        creativity: readHifixNumber(globalThis.hifix?.imagesrCreativity, 'api_hf_imagesr_creativity', 4),
        passMode: readHifixText(globalThis.hifix?.imagesrPassMode, 'api_hf_imagesr_pass_mode', 'auto'),
        resizeMethod: readHifixText(globalThis.hifix?.imagesrResizeMethod, 'api_hf_imagesr_resize_method', 'lanczos'),
        attention: readHifixText(globalThis.hifix?.imagesrAttention, 'api_hf_imagesr_attention', 'native'),
    };
}

function applyImagesrQuickOverride(hifix, imagesrQuick, brownColor) {
    if (!hifix || !imagesrQuick) {
        return;
    }
    const scale = Number(imagesrQuick.scale);
    if (!Number.isFinite(scale) || scale < 1) {
        return;
    }
    hifix.enable = true;
    hifix.scale = scale;
    hifix.imagesr = {
        ...buildHiFixImageSRPayload(),
        mode: imagesrQuick.mode || 'imagesr_replace',
    };
    hifix.info = `Hires Fix: [[color=${brownColor}]${hifix.enable}[/color]]\n`;
    hifix.info += `\tImageSR: [[color=${brownColor}]${hifix.imagesr.mode}[/color]] scale [[color=${brownColor}]${hifix.scale}[/color]] creativity [[color=${brownColor}]${hifix.imagesr.creativity}[/color]]\n`;
}

export function createHiFix(randomSeed, apiInterface, brownColor, forceEnable = false){
    const hfSeed = generateRandomSeed();
    const imagesr = buildHiFixImageSRPayload();
    let hifix = {
        enable: forceEnable || globalThis.generate.hifix.getValue(),
        model: readHifixText(globalThis.hifix.model, 'api_hf_upscaler_selected', ''),
        colorTransfer: readHifixText(globalThis.hifix.colorTransfer, 'api_hf_colortransfer', 'None'),
        randomSeed: globalThis.hifix.randomSeed.getValue(),
        seed: globalThis.hifix.randomSeed.getValue()?hfSeed:randomSeed,
        scale: readHifixNumber(globalThis.hifix.scale, 'api_hf_scale', 1.5),
        denoise: readHifixNumber(globalThis.hifix.denoise, 'api_hf_denoise', 0.4),
        steps: readHifixNumber(globalThis.hifix.steps, 'api_hf_steps', 20),
        imagesr,
        info: ''
    }
    if(hifix.enable) {        
        hifix.info += `Hires Fix: [[color=${brownColor}]${hifix.enable}[/color]]\n`;
        hifix.info += `\tSteps: [[color=${brownColor}]${hifix.steps}[/color]]\n`;

        if(hifix.randomSeed) {
            hifix.info += `\tHires Fix Seed: [[color=${brownColor}]${hfSeed}[/color]]\n`;            
            hifix.seed = hfSeed;
        }
        if ((apiInterface === 'ComfyUI' || apiInterface === 'WebUI') && imagesr.mode !== 'classic') {
            hifix.info += `\tImageSR: [[color=${brownColor}]${imagesr.mode}[/color]] scale [[color=${brownColor}]${hifix.scale}[/color]] creativity [[color=${brownColor}]${imagesr.creativity}[/color]]\n`;
        }
    }

    return hifix;
}

export function createRefiner(){
    const refinerVpred = globalThis.refiner.vpred.getValue();        
    let vPred = 0;
    if(refinerVpred == globalThis.cachedFiles.language[globalThis.globalSettings.language].vpred_on)
        vPred = 1;
    else if(refinerVpred == globalThis.cachedFiles.language[globalThis.globalSettings.language].vpred_off)
        vPred = 2;   

    const refiner = {
        enable: globalThis.generate.refiner.getValue(),
        model: globalThis.refiner.model.getValue(),
        vpred: vPred,
        addnoise: globalThis.refiner.addnoise.getValue(),
        ratio: globalThis.refiner.ratio.getFloat(),
        info: ''
    }
    if(refiner.enable && refiner.model !== globalThis.dropdownList.model.getValue())
    {
        const brownColor = (globalThis.globalSettings.css_style==='dark')?'BurlyWood':'Brown';
        refiner.info = `Refiner Model: [[color=${brownColor}]${refiner.model}[/color]]\n`;
    }
     return refiner;
}

export function checkVpred(){
    let vPred = 0;
    const modelVpred = globalThis.dropdownList.vpred.getValue();
    if(modelVpred === globalThis.cachedFiles.language[globalThis.globalSettings.language].vpred_on)
        vPred = 1;
    if(modelVpred === globalThis.cachedFiles.language[globalThis.globalSettings.language].vpred_on_zsnr)
        vPred = 2;
    else if(modelVpred === globalThis.cachedFiles.language[globalThis.globalSettings.language].vpred_off)
        vPred = 3;

    return vPred;
}

export function convertBase64ImageToUint8Array(image) {
    if (!image?.startsWith('data:image/png;base64,')) 
        return null;

    try {
        const base64Data = image.replace('data:image/png;base64,', '');            
        const binaryString = atob(base64Data);
        const bytes = new Uint8Array(binaryString.length);
        
        for (let i = 0; i < binaryString.length; i++) {
            bytes[i] = binaryString.codePointAt(i);
        }
        
        /*
        In case of any other types...

        const blob = new Blob([bytes], { type: 'image/png' });
        const file = new File([blob], `${name}.png`, { type: 'image/png' });
        */
        return bytes;
        
    } catch (error) {
        console.error('Error converting base64 to image object:', error);
        return null;
    }
}

export function dataUrlToUint8Array(image) {
    if (typeof image !== 'string' || !image.startsWith('data:image/')) {
        return null;
    }
    const comma = image.indexOf(',');
    if (comma < 0) return null;
    try {
        const binaryString = atob(image.slice(comma + 1));
        const bytes = new Uint8Array(binaryString.length);
        for (let i = 0; i < binaryString.length; i++) {
            bytes[i] = binaryString.codePointAt(i);
        }
        return bytes;
    } catch (error) {
        console.error('Error converting data URL to bytes:', error);
        return null;
    }
}

function asImageDataUrl(imageData) {
    const src = String(imageData || '').trim();
    if (!src) {
        return '';
    }
    return src.startsWith('data:') ? src : `data:image/png;base64,${src}`;
}

/** Natural pixel size of a data-URL / raw base64 image. */
export function getImageDataDimensions(imageData) {
    const src = asImageDataUrl(imageData);
    if (!src) {
        return Promise.resolve(null);
    }
    return new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
            const width = Number(img.naturalWidth) || 0;
            const height = Number(img.naturalHeight) || 0;
            resolve(width > 0 && height > 0 ? { width, height } : null);
        };
        img.onerror = () => resolve(null);
        img.src = src;
    });
}

/**
 * Queue / overlay label for ImageSR: "ImageSR 2× Direct | 1024×1536 → 2048×3072".
 * @param {number|string} scale
 * @param {{ width?: number, height?: number }|null} dims
 * @param {object} [lang]
 */
export function formatImageSRDirectLabel(scale, dims, lang = {}) {
    const scaleLabel = Number(scale);
    const safeScale = Number.isFinite(scaleLabel) && scaleLabel >= 1 ? scaleLabel : 1;
    const base = (lang.generate_imagesr_direct_prompt || 'ImageSR {0}× Direct')
        .replace('{0}', `${safeScale}`);
    const width = Number(dims?.width) || 0;
    const height = Number(dims?.height) || 0;
    if (width <= 0 || height <= 0) {
        return base;
    }
    const outW = Math.max(1, Math.round(width * safeScale));
    const outH = Math.max(1, Math.round(height * safeScale));
    return `${base} | ${width}×${height} → ${outW}×${outH}`;
}

function scaleImageDataUrlForPreview(imageData, maxWidth = 256, maxHeight = 384) {
    const src = asImageDataUrl(imageData);
    if (!src) {
        return Promise.resolve('');
    }
    return new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
            const scale = Math.min(1, maxWidth / img.naturalWidth, maxHeight / img.naturalHeight);
            const width = Math.max(1, Math.round(img.naturalWidth * scale));
            const height = Math.max(1, Math.round(img.naturalHeight * scale));
            const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext('2d');
            if (!ctx) {
                resolve(src);
                return;
            }
            ctx.drawImage(img, 0, 0, width, height);
            resolve(canvas.toDataURL('image/jpeg', 0.85));
        };
        img.onerror = () => resolve('');
        img.src = src;
    });
}

async function compressImageDataUrlForComfy(imageDataUrl) {
    const bytes = dataUrlToUint8Array(imageDataUrl);
    if (!bytes) {
        throw new Error('Invalid gallery image data for hires');
    }
    if (globalThis.inBrowser) {
        return sendWebSocketMessage({ type: 'API', method: 'compressGzip', params: [Array.from(bytes)] });
    }
    return globalThis.api.compressGzip(bytes);
}

// eslint-disable-next-line sonarjs/cognitive-complexity
export function createControlNet() {
    if (!globalThis.globalSettings.api_controlnet_enable)
        return [];

    let controlnetToBackend = [];
    let controlNetList = globalThis.controlnet.getValues(true);

    for (const [preProcessModel, preProcessResolution, slot_enable, postProcessModel, 
                postProcessStrength, postProcessStart, postProcessEnd, pre_image, pre_image_after] 
                of controlNetList) {
        if (slot_enable === 'Off')
            continue;

        const realPostProcessStart = checkNumberInRange(postProcessStart, 0, 1, 0);
        const realPostProcessEnd = checkNumberInRange(postProcessEnd, 0, 1, 1);

        if (postProcessStart >= postProcessEnd || postProcessModel.toLowerCase() === 'none') {
            console.warn("Skip controlNet", postProcessModel, postProcessStart, postProcessEnd);
            continue;
        }
        
        // A1111 if none and On
        let slotTrigger = slot_enable;
        if(preProcessModel === 'none' && slotTrigger === 'On'){
            slotTrigger = 'Post';   // Set to Post
        }

        let cnData = {
            preModel: preProcessModel,
            preRes: preProcessResolution,
            postModel: postProcessModel,
            postStr: postProcessStrength,
            postStart: realPostProcessStart,
            postEnd: realPostProcessEnd,
            image: (slotTrigger === 'On') ? pre_image : null,
            imageAfter: (slotTrigger === 'Post') ? pre_image_after : null
        };

        if (preProcessModel.startsWith('ip-adapter')) {
            cnData.image = pre_image; // square image
        }

        controlnetToBackend.push(cnData);
    }

    return controlnetToBackend;
}

export function createADetailer(apiInterface) {   
    if (!globalThis.globalSettings.api_adetailer_enable)
        return [];

    let aDetailerToBackend = [];
    const aDetailerList = globalThis.aDetailer.getValues(true);    
    for (const [
        ad_model, ad_confidence, ad_mask_k, slot_enable,
        ad_prompt, ad_dilate_erode, ad_mask_merge_invert,
        ad_negative_prompt, ad_mask_blur, ad_denoise
    ] of aDetailerList) {
        if (slot_enable === 'Off' || ad_model.toLowerCase() === 'none')
            continue;
        
        const mask_filter = slot_enable;
        let adData = {};
        if(apiInterface === 'WebUI') {
            adData ={
                model: ad_model,
                prompt: ad_prompt,
                negative_prompt: ad_negative_prompt,
                // Detection
                confidence: checkNumberInRange(ad_confidence, 0, 1, 0.3, false),
                mask_k: checkNumberInRange(ad_mask_k, 0, 10, true),
                mask_filter_method: mask_filter,
                // Mask Preprocessing
                dilate_erode: convertToMultipleOfNFloor(ad_dilate_erode, 4),
                mask_merge_invert: ad_mask_merge_invert,
                // Inpainting
                mask_blur:checkNumberInRange(ad_mask_blur, 0, 64, 4, true),
                denoise: checkNumberInRange(ad_denoise, 0, 1, 0.4, false),
            };
        } else {
            adData ={
                model: `bbox/${ad_model}`,
                prompt: ad_prompt,
                negative_prompt: ad_negative_prompt,
                // bbox_threshold
                confidence: checkNumberInRange(ad_confidence, 0, 1, 0.3, false),
                // sam_dilation
                mask_k: checkNumberInRange(ad_mask_k, -512, 512, 0, true),
                // sam_modelname/Off
                mask_filter_method: mask_filter,
                // bbox_dilation
                dilate_erode: checkNumberInRange(ad_dilate_erode, -512, 512, 4, true),
                // sam_detection_hint
                mask_merge_invert: ad_mask_merge_invert, 
                // feather
                mask_blur:checkNumberInRange(ad_dilate_erode, 0, 100, 4, true),
                // denoise
                denoise: checkNumberInRange(ad_denoise, 0, 1, 0.4, false),
            };
        }
        aDetailerToBackend.push(adData);
    }

    return aDetailerToBackend;
}
// eslint-disable-next-line sonarjs/cognitive-complexity
export async function generateControlnetImage(imageData, controlNetSelect, controlNetResolution, skipGzip=false){
    await requestTaggerOffload();

    let ret = 'success';
    let retCopy = '';
    const SETTINGS = globalThis.globalSettings;
    const FILES = globalThis.cachedFiles;
    const LANG = FILES.language[SETTINGS.language];
    globalThis.mainGallery.showLoading(LANG.overlay_title, LANG.overlay_te, LANG.overlay_sec);

    let res = Number(controlNetResolution) || 512;
    res = Math.round(res / 64) * 64;
    if (res < 512) res = 512;
    if (res > 2048) res = 2048;
    controlNetResolution = res;

    let imageGzipped = imageData;
    if(!skipGzip) {
        const buffer = await imageData.arrayBuffer();
        const uint8Array = new Uint8Array(buffer);

        if (globalThis.inBrowser) {
            imageGzipped = await sendWebSocketMessage({ type: 'API', method: 'compressGzip', params: [Array.from(uint8Array)] });
        } else {
            imageGzipped = await globalThis.api.compressGzip(uint8Array);
        }
    }

    let browserUUID = 'none';
    if(globalThis.inBrowser) {
        browserUUID = globalThis.clientUUID;
    }
    const apiInterface = globalThis.generate.api_interface.getValue();
    const generateData = {
        addr: extractHostPort(globalThis.generate.api_address.getValue()),
        auth: extractAPISecure(apiInterface),
        uuid: browserUUID,
        imageData: (apiInterface === 'ComfyUI' && !skipGzip)?imageGzipped:(await fileToBase64(imageGzipped)).replace('data:image/png;base64,', ''),
        controlNet: controlNetSelect,
        outputResolution: controlNetResolution
    };
    
    // ControlNet Start
    globalThis.generate.loadingMessage = `${LANG.generate_controlnet_process}${controlNetSelect}\n`;
    let newImage;
    if(apiInterface === 'None') {
        console.warn('apiInterface', apiInterface);
    } else if(apiInterface === 'ComfyUI') {        
        if (globalThis.inBrowser) {
            newImage = await sendWebSocketMessage({ type: 'API', method: 'runComfyUI_ControlNet', params: [generateData] });
        } else {
            newImage = await globalThis.api.runComfyUI_ControlNet(generateData);
        }     

        if(!newImage) {
            ret = 'No Image return from ComfyUI Backend';
        } else if(newImage.startsWith('Error')) {
            ret = newImage;
            newImage = ret;
        } 
        retCopy = ret;
    } else if(apiInterface === 'WebUI') {
        if (globalThis.inBrowser) {
            newImage = await sendWebSocketMessage({ type: 'API', method: 'runWebUI_ControlNet', params: [generateData] });
        } else {
            newImage = await globalThis.api.runWebUI_ControlNet(generateData);
        }     

        if(!newImage) {
            ret = 'No Image return from WebUI Backend';
        } else if(newImage.startsWith('Error')) {
            ret = newImage;
            newImage = ret;
        } else {
            // got image
        }
        retCopy = ret;
    }

    let preImageAftGzipped;
    if(apiInterface === 'ComfyUI') {
        const preImageAft = convertBase64ImageToUint8Array(newImage);
        if (globalThis.inBrowser) {            
            preImageAftGzipped = await sendWebSocketMessage({ type: 'API', method: 'compressGzip', params: [Array.from(preImageAft)] });
        } else {
            preImageAftGzipped = await globalThis.api.compressGzip(preImageAft);
        }        
    } 
    globalThis.mainGallery.hideLoading(ret, retCopy);

    if (apiInterface === 'WebUI') {
        return {
            preImage: await fileToBase64(imageGzipped), 
            preImageAfter: newImage,
            preImageAfterBase64: (newImage.startsWith('Error'))? newImage : 'data:image/png;base64,' + newImage
        };
    } 

    return {
        preImage: imageGzipped, 
        preImageAfter: preImageAftGzipped,
        preImageAfterBase64: newImage
    };
}

function check_character(character){
    const name = String(character ?? '').trim().toLowerCase();
    if (name !== 'none' && !characterRandomMode(character)) {
        return character;
    }
    return '';
}

export function readSkipLayer() {
    const skip = globalThis.skipLayer;
    return {
        double_layers: skip?.double_layers?.getValue?.() ?? '',
        single_layers: skip?.single_layers?.getValue?.() ?? '22',
        start_percent: skip?.start_percent?.getFloat?.() ?? 0,
        end_percent: skip?.end_percent?.getFloat?.() ?? 1,
    };
}

export function getImageSavePrefix(apiInterface, character_prefix) {
    let embed_character = character_prefix;
    if(!globalThis.globalSettings.image_save_embed_character_name) {
        embed_character = '';

        if (apiInterface === 'ComfyUI') {
            return `%date`;
        } else if (apiInterface === 'WebUI') {
            return `[date]`;
        }
    }

    if (apiInterface === 'ComfyUI') {
        return `${embed_character}${globalThis.globalSettings.image_save_path_comfyui}`;
    } else if (apiInterface === 'WebUI') {
        return `${embed_character}${globalThis.globalSettings.image_save_path_webui}`;
    }

    return `${embed_character}`;
}

// eslint-disable-next-line sonarjs/cognitive-complexity
export async function generateImage(dataPack){
    await requestTaggerOffload();

    let {
        loops,
        runSame,
        hiresOneShot = false,
        seedOverride = null,
        hiresFromImage = false,
        adFromImage = false,
        imageData: galleryImageData = null,
        imagesrQuick = null,
    } = dataPack;
    const forceHires = hiresOneShot || hiresFromImage;
    const SETTINGS = globalThis.globalSettings;
    const FILES = globalThis.cachedFiles;
    const LANG = FILES.language[SETTINGS.language];

    const apiInterface = globalThis.generate.api_interface.getValue();
    const apiAddress = extractHostPort(globalThis.generate.api_address.getValue());
    const apiAuth = extractAPISecure(apiInterface);
    const browserUUID = (globalThis.inBrowser)?globalThis.clientUUID:'none';

    let comfyGalleryImageData = null;
    if ((hiresFromImage || adFromImage) && apiInterface === 'ComfyUI') {
        if (!galleryImageData) {
            console.error('[generateImage] gallery image missing for one-shot pipeline');
            return;
        }
        if (adFromImage && !hasActiveAdSlots()) {
            console.error('[generateImage] adFromImage requires active ADetailer slots');
            return;
        }
        try {
            comfyGalleryImageData = await compressImageDataUrlForComfy(galleryImageData);
        } catch (err) {
            console.error('[generateImage] Failed to prepare gallery image:', err);
            return;
        }
    }
    if (hiresFromImage && apiInterface === 'WebUI' && !galleryImageData) {
        console.error('[generateImage] gallery image missing for WebUI ImageSR hires');
        return;
    }
    let galleryPreviewImage = '';
    const imagesrPreviewMode = imagesrQuick?.mode || getStoredImageSRMode();
    if (hiresFromImage && galleryImageData
        && (imagesrPreviewMode === 'imagesr_replace' || imagesrPreviewMode === 'imagesr_i2i')) {
        galleryPreviewImage = await scaleImageDataUrlForPreview(galleryImageData);
    }
    const imagesrQuickDims = (imagesrQuick && galleryImageData)
        ? await getImageDataDimensions(galleryImageData)
        : null;
            
    const negativeColor = (globalThis.globalSettings.css_style==='dark')?'red':'Crimson';
    const brownColor = (globalThis.globalSettings.css_style==='dark')?'BurlyWood':'Brown';    
    
    toggleQueueColor();

    if(!globalThis.mainGallery.isLoading && !globalThis.globalSettings.generate_auto_start && !globalThis.inGenerating) {
        globalThis.generate.showCancelButtons(true);
        globalThis.mainGallery.showLoading(LANG.overlay_title, LANG.overlay_te, LANG.overlay_sec);
        globalThis.thumbGallery.clear();
        globalThis.infoBox.image.clear();
        if (galleryPreviewImage) {
            from_renderer_generate_updatePreview(galleryPreviewImage);
        }
    }

    for(let loop = 0; loop < loops; loop++){        
        if(globalThis.generate.cancelClicked){
            globalThis.queueManager.removeAll();
            break;
        }                                

        if(globalThis.generate.skipClicked){
            break;
        } 

        if(!globalThis.inGenerating)
            globalThis.generate.loadingMessage = LANG.generate_warmup.replace('{0}', `${loop+1}`).replace('{1}', loops);

        // One job at a time: each pass reads the live UI, and cancel/skip must be able to stop the batch.
        // eslint-disable-next-line no-await-in-loop
        const createPromptResult = await createPrompt(runSame, '', apiInterface, (loops > 1)?loop:-1, seedOverride, forceHires); // NOSONAR
        const landscape = globalThis.generate.landscape.getValue();
        const width = landscape?globalThis.generate.height.getValue():globalThis.generate.width.getValue();
        const height = landscape?globalThis.generate.width.getValue():globalThis.generate.height.getValue();
        
        const hifix = createHiFix(createPromptResult.randomSeed, apiInterface,brownColor, forceHires);
        if (adFromImage) {
            hifix.enable = false;
            hifix.info = '';
        }
        applyImagesrQuickOverride(hifix, imagesrQuick, brownColor);
        if ((apiInterface === 'ComfyUI' || apiInterface === 'WebUI') && hifix.enable && hifix.imagesr?.mode !== 'classic') {
            // eslint-disable-next-line no-await-in-loop
            const imageSrOk = await validateImageSRBeforeGenerate(hifix, apiInterface);
            if (!imageSrOk) {
                restoreGenerateIdleButtons();
                return;
            }
        }
        const refiner = createRefiner();

        const vae = globalThis.dropdownList.vae_sdxl.getValue();
        let vae_override = globalThis.dropdownList.vae_sdxl_override.getValue();
        if(vae_override && vae !== 'None'){
            console.log('Override VAE to', vae);
        } else {
            vae_override = false;
        }
        
        globalThis.generate.lastPos = createPromptResult.positivePrompt;
        globalThis.generate.lastPosColored = createPromptResult.positivePromptColored;
        globalThis.generate.lastNeg = createPromptResult.negativePrompt;
        globalThis.generate.lastCharacter = createPromptResult.charactersName;
        globalThis.generate.lastImagePrefix = createPromptResult.img_prefix;
        if(createPromptResult.thumbImage)
            globalThis.generate.lastThumb = createPromptResult.thumbImage;

        const generateData = {
            addr: apiAddress,
            auth: apiAuth,
            uuid: browserUUID,
            refresh:globalThis.generate.api_preview_refresh_time.getValue(),

            queueManager : {
                genType:'normal',
                isRegional:false,
                apiInterface:apiInterface,
                finalInfo: '',
                loop: loop,
                loops: loops,
                thumb:createPromptResult.thumbImage || globalThis.generate.lastThumb,
                id:createPromptResult.charactersName,
            },
            
            positive: createPromptResult.positivePrompt,
            negative: createPromptResult.negativePrompt,
            width: width,
            height: height,
            cfg: globalThis.generate.cfg.getFloat(),
            step: globalThis.generate.step.getValue(),
            seed: createPromptResult.randomSeed,
            sampler: globalThis.generate.sampler.getValue(),
            scheduler: globalThis.generate.scheduler.getValue(),
            hifix: hifix,
            adetailer: (hiresFromImage && !adFromImage) ? [] : createADetailer(apiInterface),
            vae: {vae_override: vae_override, vae: vae},
            skip_layer: readSkipLayer(),
            forge_dtype: readForgeDtypeSettings(SETTINGS),
            ...(apiInterface === 'ComfyUI' ? { lora: globalThis.lora?.getValues?.() || [] } : {}),
            ...(SETTINGS.api_model_type === 'Checkpoint' ? {
                model: globalThis.dropdownList.model.getValue(),
                vpred: checkVpred(),                
                refiner: adFromImage ? { enable: false, info: '' } : refiner,
                // Gallery one-shot pipelines skip CN overlays; normal generate keeps them.
                controlnet: (hiresFromImage || adFromImage) ? [] : createControlNet(),                                
            } : {
                unet: {
                    enable: true,
                    model: globalThis.dropdownList.model.getValue(),
                    dtype: SETTINGS.api_interface === 'WebUI'
                        ? SETTINGS.api_model_file_diffusion_weight_dtype
                        : globalThis.dropdownList.diffusion_model_weight_dtype.getValue(),
                    vae_model: globalThis.dropdownList.vae_unet.getValue(),
                    clip_model: globalThis.dropdownList.textencoder.getValue(),
                    clip_type: globalThis.dropdownList.textencoder_type.getValue(),
                    clip_device: globalThis.dropdownList.textencoder_device.getValue(),
                },
            }),

            img_prefix: getImageSavePrefix(apiInterface, createPromptResult.img_prefix),
            ...(hiresFromImage && apiInterface === 'ComfyUI' ? {
                hiresFromImage: true,
                imageData: comfyGalleryImageData,
            } : {}),
            ...(hiresFromImage && apiInterface === 'WebUI' ? {
                hiresFromImage: true,
                webuiImageData: galleryImageData,
            } : {}),
            ...(galleryPreviewImage ? { previewImage: galleryPreviewImage } : {}),
            ...(adFromImage && apiInterface === 'ComfyUI' ? {
                adFromImage: true,
                imageData: comfyGalleryImageData,
            } : {}),
        };        

        let finalInfo = `${createPromptResult.finalInfo}\n`;
        if (imagesrQuick) {
            const scaleLabel = Number(imagesrQuick.scale) || hifix.scale;
            const imagesrPrompt = formatImageSRDirectLabel(scaleLabel, imagesrQuickDims, LANG);
            finalInfo += `${imagesrPrompt}\n`;
            finalInfo += hifix.info;
            finalInfo += `\n`;
            generateData.queueManager.finalInfo = finalInfo;
            const seedLabel = formatQueueJobSeed(
                createPromptResult.randomSeed,
                hifix.enable,
                LANG,
                false,
                hifix.imagesr?.mode
            );
            globalThis.queueManager.attach(
                [
                    LANG.generate_normal.replace('{0}', `${seedLabel} | ${imagesrPrompt}`),
                    imagesrPrompt,
                ],
                generateData
            );
        } else {
            finalInfo += `Positive:\n${createPromptResult.positivePromptColored}\n`;
            finalInfo += `Negative:\n[color=${negativeColor}]${generateData.negative}[/color]\n\n`;
            finalInfo += `Layout: [[color=${brownColor}]${generateData.width} x ${generateData.height}[/color]]\t`;
            finalInfo += `CFG: [[color=${brownColor}]${generateData.cfg}[/color]]\t`;
            finalInfo += `Setp: [[color=${brownColor}]${generateData.step}[/color]]\n`;
            finalInfo += `Sampler: [[color=${brownColor}]${generateData.sampler}[/color]]\n`;
            finalInfo += `Scheduler: [[color=${brownColor}]${generateData.scheduler}[/color]]\n`;
            finalInfo += hifix.info;
            finalInfo += refiner.info;        
            finalInfo +=`\n`;

            generateData.queueManager.finalInfo = finalInfo;
            
            const nameList = generateData.queueManager.id.replaceAll('\n', ' | ');
            const seedLabel = formatQueueJobSeed(
                createPromptResult.randomSeed,
                hifix.enable,
                LANG,
                adFromImage,
                hifix.imagesr?.mode
            );
            globalThis.queueManager.attach(
                [   (nameList === '') ? LANG.generate_normal.replace('{0}', `${seedLabel} | ${createPromptResult.positivePrompt}`) : 
                    LANG.generate_normal.replace('{0}', `${seedLabel} | ${nameList}`), 
                    createPromptResult.positivePrompt
                ], 
                generateData
            );
        }
    }

    globalThis.generate.generate_single.setClickable(true);
    globalThis.generate.generate_batch.setClickable(true);
    globalThis.generate.generate_same.setClickable(true);
    globalThis.generate.generate_hires?.syncFromGallery?.();
    
    if(globalThis.globalSettings.generate_auto_start) {
        await startQueue();
    } else {
        globalThis.mainGallery.hideLoading('success', '');
    }
}

// eslint-disable-next-line sonarjs/cognitive-complexity
export async function startQueue(){
    if(globalThis.inGenerating)
        return;    
    globalThis.inGenerating = true;

    let ret = 'success';
    let retCopy = '';

    const SETTINGS = globalThis.globalSettings;
    const FILES = globalThis.cachedFiles;
    const LANG = FILES.language[SETTINGS.language];

    if(!globalThis.mainGallery.isLoading) {
        globalThis.generate.showCancelButtons(true);
        globalThis.mainGallery.showLoading(LANG.overlay_title, LANG.overlay_te, LANG.overlay_sec);
        globalThis.thumbGallery.clear();
        globalThis.infoBox.image.clear();
    }

    let generateData = globalThis.queueManager.getFirstSlot();
    if (generateData?.previewImage) {
        from_renderer_generate_updatePreview(generateData.previewImage);
    }
    while (generateData) {
        if(globalThis.generate.cancelClicked){
            globalThis.queueManager.removeAll();
            break;
        }                                
        if(globalThis.generate.skipClicked) {
            break;
        }

        // start generate        
        const queueManager = generateData.queueManager;
        let result = '';
        if(queueManager.genType === 'normal') {
            globalThis.thumbGallery.append(queueManager.thumb);

            const finalInfo = String(queueManager.finalInfo).replaceAll(REPLACE_AI_MARK, '');
            globalThis.infoBox.image.appendValue(finalInfo);            
            globalThis.generate.loadingMessage = LANG.generate_start.replace('{0}', `${queueManager.id}`).replace('{1}', `[${queueManager.loop + 1}/${queueManager.loops}]`);
            if (generateData.previewImage) {
                from_renderer_generate_updatePreview(generateData.previewImage);
            }

            if(queueManager.isRegional) {
                generateData.positive_left = String(generateData.positive_left).replaceAll(REPLACE_AI_MARK, '');
                generateData.positive_right = String(generateData.positive_right).replaceAll(REPLACE_AI_MARK, '');
                result = await seartGenerateRegional(queueManager.apiInterface, generateData);
            } else {
                generateData.positive = String(generateData.positive).replaceAll(REPLACE_AI_MARK, '');
                const beforePack = generateData.positive;
                if (!generateData.boundingApplied) {
                    finalizePositivePrompt(generateData);
                    if (generateData.positive !== beforePack) {
                        appendBoundingOutputs(generateData, beforePack);
                    }
                }
                globalThis.bounding?.setPreview?.(generateData.positive);
                result = await seartGenerate(queueManager.apiInterface, generateData);
            }
        } else if(queueManager.genType === 'miraITU') {
            from_renderer_generate_updatePreview(`data:image/png;base64,${generateData.preview}`);
            const ogResolution = `${generateData.taggerOptions.imageWidth}x${generateData.taggerOptions.imageHeight}`;
            const tgtResolution = `${generateData.taggerOptions.imageWidth*generateData.taggerOptions.upscaleRatio}x${generateData.taggerOptions.imageHeight*generateData.taggerOptions.upscaleRatio}`;
            if(generateData.taggerOptions.prebakeDryRun) {
                globalThis.generate.loadingMessage = `MiraITU: ${generateData.seed}\n(Dry Run)\n`;
            } else {
                globalThis.generate.loadingMessage = `MiraITU: ${generateData.seed}\n${ogResolution} -> ${tgtResolution}\n`;
            }
            result = await startGenerateMiraITU(queueManager.apiInterface, generateData);
        } else {
            // Unknown / display-only slots (e.g. ImageInfo REST) — skip execution.
            generateData = globalThis.queueManager.pop();
            continue;
        }

        // result
        ret = result.ret;
        retCopy = result.retCopy;
        
        if(result.breakNow) {
            if(globalThis.generate.cancelClicked) {
                globalThis.queueManager.removeAll();
            }

            if(ret !== 'success') {
                // Disable auto start, the error may solved in future
                await setQueueAutoStart(false);
                
                if( retCopy.includes('is busy, cannot run new generation, please try again later.') && !isAutoRetryRunning()) {
                    startAutoRetry(() => setQueueAutoStart(true));
                }
            }
            break;
        }

        if (globalThis.generate.skipCurrentClicked) {
            globalThis.generate.skipCurrentClicked = false;
            generateData = globalThis.queueManager.getFirstSlot();
        } else {
            generateData = globalThis.queueManager.pop();
        }

        if(!globalThis.globalSettings.generate_auto_start)
            break;
    }

    const deferBusyError = isAutoRetryRunning() && retCopy.includes('is busy, cannot run new generation, please try again later.');
    if (!deferBusyError) {
        globalThis.mainGallery.hideLoading(ret, retCopy);
    } else {
        const generateData = globalThis.queueManager.getFirstSlot();
        const queueManager = generateData.queueManager;
        const message = LANG.busy_retry_info.replace('{0}', queueManager.apiInterface);
        globalThis.mainGallery.hideLoading(message, message);
    }
    if(globalThis.queueManager.getSlotsCount() === 0)
        globalThis.generate.showCancelButtons(false);
    globalThis.inGenerating = false;
    globalThis.mainGallery.syncGalleryStatus?.();

    return { ret, retCopy };
}

async function seartGenerate(apiInterface, generateData){
    let ret = 'success';
    let retCopy = '';
    let breakNow = false;

    if(apiInterface === 'ComfyUI') {
        const result = await runComfyUI(apiInterface, generateData);
        ret = result.ret;
        retCopy = result.retCopy;
        breakNow = result.breakNow
    } else if(apiInterface === 'WebUI') {
        const result = await runWebUI(apiInterface, generateData);
        ret = result.ret;
        retCopy = result.retCopy;
        breakNow = result.breakNow
    } else if(apiInterface === 'None') {
        console.warn('apiInterface', apiInterface);
    }

    return {ret, retCopy, breakNow}
}

// eslint-disable-next-line sonarjs/cognitive-complexity
async function runComfyUI(apiInterface, generateData){
    function sendToGallery(image, generateData){
        if(!image)  // same prompts from backend will return null
            return;

        globalThis.mainGallery.appendImageData(image, `${generateData.seed}`, generateData.positive, globalThis.globalSettings.scroll_to_last, generateData.queueManager?.finalInfo);
    }

    const SETTINGS = globalThis.globalSettings;
    const FILES = globalThis.cachedFiles;
    const LANG = FILES.language[SETTINGS.language];

    globalThis.generate.nowAPI = apiInterface;
    let ret = 'success';
    let retCopy = '';
    let breakNow = false;

    try {
        let result;
        if (globalThis.inBrowser) {
            result = await sendWebSocketMessage({ type: 'API', method: 'runComfyUI', params: [generateData] });
        } else {
            result = await globalThis.api.runComfyUI(generateData);
        }

        if(result.startsWith('Error')){
            ret = LANG.gr_error_creating_image.replace('{0}',result).replace('{1}', apiInterface);
            retCopy = result;
            breakNow = true;
        } else {
            const parsedResult = JSON.parse(result);            
            if (parsedResult.prompt_id) {
                try {
                    if (generateData.previewImage) {
                        from_renderer_generate_updatePreview(generateData.previewImage);
                    }
                    // ImageSR has no KSampler previews; keep the first node preview if any.
                    const skipFirstPreview = !generateData.hiresFromImage;
                    let image;
                    if (globalThis.inBrowser) {
                        image = await sendWebSocketMessage({ type: 'API', method: 'openWsComfyUI', params: [parsedResult.prompt_id, skipFirstPreview, '29'] });
                    } else {
                        image = await globalThis.api.openWsComfyUI(parsedResult.prompt_id, skipFirstPreview, '29');
                    }

                    if (globalThis.generate.cancelClicked) {
                        breakNow = true;
                    } else if(image.startsWith('Error')) {
                        if(image.endsWith('Cancelled')) {
                            console.log('Generate cancelled from queue manager');
                        } else {
                            ret = LANG.gr_error_creating_image.replace('{0}',image).replace('{1}', apiInterface);
                            retCopy = image;
                            breakNow = true;
                        }
                    } else {
                        sendToGallery(image, generateData);
                    }
                } catch (error){
                    ret = LANG.gr_error_creating_image.replace('{0}',error.message).replace('{1}', apiInterface);
                    retCopy = error.message;
                    breakNow = true;
                } finally {
                    try {
                        if (globalThis.inBrowser) {
                            await sendWebSocketMessage({ type: 'API', method: 'closeWsComfyUI', params: [parsedResult.prompt_id] });
                        } else {
                            await globalThis.api.closeWsComfyUI(parsedResult.prompt_id);
                        }
                    } catch (error) {
                        console.warn('Failed to close ComfyUI websocket:', error);
                    }
                }                
            } else {
                ret = parsedResult;
                retCopy = result;
                breakNow = true;
            }
        }
    } catch (error) {
        ret = LANG.gr_error_creating_image.replace('{0}',error.message).replace('{1}', apiInterface)
        retCopy = error.message;
        breakNow = true;
    }

    return {ret, retCopy, breakNow }
}

// eslint-disable-next-line sonarjs/cognitive-complexity
async function runWebUI(apiInterface, generateData) {
    const SETTINGS = globalThis.globalSettings;
    const FILES = globalThis.cachedFiles;
    const LANG = FILES.language[SETTINGS.language];

    globalThis.generate.nowAPI = apiInterface;
    let ret = 'success';
    let retCopy = '';
    let breakNow = false;

    try {
        let result;
        if (generateData.previewImage) {
            from_renderer_generate_updatePreview(generateData.previewImage);
        }
        if (globalThis.inBrowser) {
            result = await sendWebSocketMessage({ type: 'API', method: 'runWebUI', params: [generateData] });
        } else {
            result = await globalThis.api.runWebUI(generateData);
        }        
        
        if(globalThis.generate.cancelClicked) {
            breakNow = true;
        } else {
            const typeResult = typeof result;
            if(typeResult === 'string'){
                if(result.startsWith('Error')){
                    if(result.endsWith('Cancelled')) {
                        console.log('Generate cancelled from queue manager');
                    } else {
                        ret = LANG.gr_error_creating_image.replace('{0}',result).replace('{1}', apiInterface)
                        retCopy = result;
                        breakNow = true;
                    }
                } else {
                    globalThis.mainGallery.appendImageData(result, `${generateData.seed}`, generateData.positive, globalThis.globalSettings.scroll_to_last, generateData.queueManager?.finalInfo);
                }
            }
        }
    } catch (error) {
        ret = LANG.gr_error_creating_image.replace('{0}',error.message).replace('{1}', apiInterface)
        retCopy = error.message;
        breakNow = true;
    }

    if(ret.includes('cannot run new generation,')) {
        // not stop polling due to WebUI is busy
    } else {
        try {
            if (globalThis.inBrowser) {
                await sendWebSocketMessage({ type: 'API', method: 'stopPollingWebUI'});
            } else {
                await globalThis.api.stopPollingWebUI();
            }
        } catch (error) {
            console.warn('Failed to stop WebUI polling:', error);
        }
    }

    if (globalThis.cachedFiles.controlnetProcessorListWebUI === 'none') {   // aDetailer might not installed 
        await updateADetailerModelList();
    }
    
    return {ret, retCopy, breakNow }
}

export async function updateADetailerModelList() {    
    const SETTINGS = globalThis.globalSettings;
    const FILES = globalThis.cachedFiles;
    const LANG = FILES.language[SETTINGS.language];

    if (globalThis.inBrowser) {
        globalThis.cachedFiles.controlnetProcessorListWebUI = await sendWebSocketMessage({ type: 'API', method: 'getControlNetProcessorListWebUI'});
        globalThis.cachedFiles.aDetailerList = await sendWebSocketMessage({ type: 'API', method: 'getADetailerModelListWebUI'});
        globalThis.cachedFiles.upscalerListWebUI = await sendWebSocketMessage({ type: 'API', method: 'getUpscalersModelListWebUI'});            
    } else {
        globalThis.cachedFiles.controlnetProcessorListWebUI = await globalThis.api.getControlNetProcessorListWebUI();
        globalThis.cachedFiles.aDetailerList = await globalThis.api.getADetailerModelListWebUI();
        globalThis.cachedFiles.upscalerListWebUI = await globalThis.api.getUpscalersModelListWebUI();            
    } 

    console.log("WebUI: Processor, Upscaler and aDetailer List updated!");
    console.log(globalThis.cachedFiles.controlnetProcessorListWebUI);
    console.log(globalThis.cachedFiles.aDetailerList);
    console.log(globalThis.cachedFiles.upscalerListWebUI);

    setADetailerModelList(globalThis.cachedFiles.aDetailerList);
    
    const currentModelSelect = globalThis.hifix.model.getValue();        
    globalThis.cachedFiles.upscalerList = [...globalThis.cachedFiles.upscalerListWebUI];
    globalThis.hifix.model.setValue(LANG.api_hf_upscaler_selected, globalThis.cachedFiles.upscalerList);
    globalThis.hifix.model.updateDefaults(currentModelSelect);
}
