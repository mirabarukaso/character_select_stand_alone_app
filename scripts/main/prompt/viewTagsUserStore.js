import { app } from 'electron';
import * as fs from 'node:fs';
import path from 'node:path';

const CAT = '[ViewTagsUserStore]';
const appPath = app.isPackaged ? path.join(path.dirname(app.getPath('exe')), 'resources', 'app') : app.getAppPath();
const VIEW_TAG_CATEGORIES = ['angle', 'camera', 'background', 'style'];
export const VIEW_TAGS_USER_DIR = path.join(appPath, 'settings', 'view_tags');
export const VIEW_TAGS_USER_PATH = path.join(VIEW_TAGS_USER_DIR, 'view_tags_user.json');

export function emptyViewTagsUser() {
    return {
        angle: [],
        camera: [],
        background: [],
        style: [],
        _colors: {},
    };
}

function normalizeHexColor(value, fallback = '#7a7a7a') {
    const raw = String(value || '').trim();
    const short = /^#([0-9a-fA-F]{3})$/.exec(raw);
    if (short) {
        const [r, g, b] = short[1];
        return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
    }
    const full = /^#([0-9a-fA-F]{6})$/.exec(raw);
    if (full) {
        return `#${full[1]}`.toLowerCase();
    }
    return fallback;
}

export function normalizeViewTagsUser(raw) {
    const catalog = emptyViewTagsUser();
    if (!raw || typeof raw !== 'object') {
        return catalog;
    }
    const colors = {};
    const keys = new Set([...VIEW_TAG_CATEGORIES, ...Object.keys(raw)]);
    for (const key of keys) {
        const safeKey = String(key || '').trim().slice(0, 40);
        if (!safeKey || safeKey.toLowerCase() === 'all') {
            continue;
        }
        if (safeKey === '_colors') {
            const source = raw._colors;
            if (source && typeof source === 'object') {
                for (const [cat, value] of Object.entries(source)) {
                    const catKey = String(cat || '').trim().slice(0, 40);
                    if (!catKey || catKey.startsWith('_') || VIEW_TAG_CATEGORIES.includes(catKey)) {
                        continue;
                    }
                    colors[catKey] = normalizeHexColor(value);
                }
            }
            continue;
        }
        if (safeKey.startsWith('_')) {
            continue;
        }
        const list = raw[key];
        catalog[safeKey] = Array.isArray(list)
            ? list.map((item) => String(item || '').trim()).filter(Boolean)
            : (Array.isArray(catalog[safeKey]) ? catalog[safeKey] : []);
    }
    for (const key of Object.keys(colors)) {
        if (!Object.hasOwn(catalog, key)) {
            delete colors[key];
        }
    }
    catalog._colors = colors;
    return catalog;
}

function ensureViewTagsUserDir() {
    if (!fs.existsSync(VIEW_TAGS_USER_DIR)) {
        fs.mkdirSync(VIEW_TAGS_USER_DIR, { recursive: true });
        console.log(CAT, `Created ${VIEW_TAGS_USER_DIR}`);
    }
}

/** Create empty catalog file when missing (dev + packaged). */
export function ensureViewTagsUserFile() {
    const catalog = emptyViewTagsUser();
    try {
        ensureViewTagsUserDir();
        if (!fs.existsSync(VIEW_TAGS_USER_PATH)) {
            fs.writeFileSync(VIEW_TAGS_USER_PATH, JSON.stringify(catalog, null, 2), 'utf8');
            console.log(CAT, 'Created settings/view_tags/view_tags_user.json');
        }
        return catalog;
    } catch (error) {
        console.error(CAT, `Failed to create ${VIEW_TAGS_USER_PATH}:`, error?.message || error);
        return catalog;
    }
}

export function loadViewTagsUserFromDisk() {
    try {
        if (!fs.existsSync(VIEW_TAGS_USER_PATH)) {
            return ensureViewTagsUserFile();
        }
        const raw = JSON.parse(fs.readFileSync(VIEW_TAGS_USER_PATH, 'utf8'));
        return normalizeViewTagsUser(raw);
    } catch (error) {
        console.warn(CAT, `Failed to load ${VIEW_TAGS_USER_PATH}`, error?.message || error);
        return emptyViewTagsUser();
    }
}

export function saveViewTagsUserToDisk(raw) {
    const catalog = normalizeViewTagsUser(raw);
    try {
        ensureViewTagsUserDir();
        fs.writeFileSync(VIEW_TAGS_USER_PATH, JSON.stringify(catalog, null, 2), 'utf8');
        console.log(CAT, 'Saved settings/view_tags/view_tags_user.json');
        return catalog;
    } catch (error) {
        console.error(CAT, `Failed to save ${VIEW_TAGS_USER_PATH}:`, error?.message || error);
        return null;
    }
}
