import { app } from 'electron';
import * as fs from 'node:fs';
import path from 'node:path';

const CAT = '[PromptTagStylesStore]';
const appPath = app.isPackaged
    ? path.join(path.dirname(app.getPath('exe')), 'resources', 'app')
    : app.getAppPath();
const VIEW_TAGS_DIR = path.join(appPath, 'settings', 'view_tags');
export const PROMPT_TAG_STYLES_PATH = path.join(VIEW_TAGS_DIR, 'prompt_tag_styles.json');

export {
    DEFAULT_PROMPT_TAG_COLORS,
    DEFAULT_PROMPT_TAG_COLORS_DARK,
    DEFAULT_PROMPT_TAG_COLORS_LIGHT,
    DEFAULT_PROMPT_TEXT_COLORS_DARK,
    DEFAULT_PROMPT_TEXT_COLORS_LIGHT,
    PROMPT_TAG_COLOR_KEYS,
    PROMPT_TEXT_COLOR_KEYS,
    emptyPromptTagStyles,
    normalizePromptTagStyles,
    packPromptTagStylesForDisk,
} from '../../renderer/prompt/promptTagStylesShared.js';

import {
    emptyPromptTagStyles,
    normalizePromptTagStyles,
    packPromptTagStylesForDisk,
} from '../../renderer/prompt/promptTagStylesShared.js';

function ensureDir() {
    if (!fs.existsSync(VIEW_TAGS_DIR)) {
        fs.mkdirSync(VIEW_TAGS_DIR, { recursive: true });
        console.log(CAT, `Created ${VIEW_TAGS_DIR}`);
    }
}

export function loadPromptTagStylesFromDisk() {
    ensureDir();
    try {
        if (!fs.existsSync(PROMPT_TAG_STYLES_PATH)) {
            const fresh = emptyPromptTagStyles();
            fs.writeFileSync(PROMPT_TAG_STYLES_PATH, `${JSON.stringify(packPromptTagStylesForDisk(fresh), null, 2)}\n`, 'utf8');
            return fresh;
        }
        const raw = JSON.parse(fs.readFileSync(PROMPT_TAG_STYLES_PATH, 'utf8'));
        return normalizePromptTagStyles(raw);
    } catch (error) {
        console.warn(CAT, 'load failed, using defaults', error?.message || error);
        return emptyPromptTagStyles();
    }
}

export function savePromptTagStylesToDisk(raw) {
    ensureDir();
    const packed = packPromptTagStylesForDisk(raw);
    fs.writeFileSync(PROMPT_TAG_STYLES_PATH, `${JSON.stringify(packed, null, 2)}\n`, 'utf8');
    return normalizePromptTagStyles(packed);
}
