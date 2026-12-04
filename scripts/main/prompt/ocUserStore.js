import { app } from 'electron';
import * as fs from 'node:fs';
import path from 'node:path';
import { normalizeOcUser } from '../../renderer/prompt/ocUser.js';

const CAT = '[OcUserStore]';
const appPath = app.isPackaged ? path.join(path.dirname(app.getPath('exe')), 'resources', 'app') : app.getAppPath();
export const OC_USER_DIR = path.join(appPath, 'settings', 'oc');
export const OC_USER_PATH = path.join(OC_USER_DIR, 'oc_user.json');

function ensureOcUserDir() {
    if (!fs.existsSync(OC_USER_DIR)) {
        fs.mkdirSync(OC_USER_DIR, { recursive: true });
        console.log(CAT, `Created ${OC_USER_DIR}`);
    }
}

export function ensureOcUserFile() {
    const catalog = {};
    try {
        ensureOcUserDir();
        if (!fs.existsSync(OC_USER_PATH)) {
            fs.writeFileSync(OC_USER_PATH, JSON.stringify(catalog, null, 2), 'utf8');
            console.log(CAT, 'Created settings/oc/oc_user.json');
        }
        return catalog;
    } catch (error) {
        console.error(CAT, `Failed to create ${OC_USER_PATH}:`, error?.message || error);
        return catalog;
    }
}

export function loadOcUserFromDisk() {
    try {
        if (!fs.existsSync(OC_USER_PATH)) {
            return ensureOcUserFile();
        }
        const raw = JSON.parse(fs.readFileSync(OC_USER_PATH, 'utf8'));
        return normalizeOcUser(raw);
    } catch (error) {
        console.warn(CAT, `Failed to load ${OC_USER_PATH}`, error?.message || error);
        return {};
    }
}

export function saveOcUserToDisk(raw, builtinNames = []) {
    const catalog = normalizeOcUser(raw);
    const blocked = new Set((builtinNames || []).map(String));
    for (const name of Object.keys(catalog)) {
        if (blocked.has(name)) {
            return { ok: false, reason: 'builtin', name };
        }
    }
    try {
        ensureOcUserDir();
        fs.writeFileSync(OC_USER_PATH, JSON.stringify(catalog, null, 2), 'utf8');
        console.log(CAT, 'Saved settings/oc/oc_user.json');
        return { ok: true, catalog };
    } catch (error) {
        console.error(CAT, `Failed to save ${OC_USER_PATH}:`, error?.message || error);
        return { ok: false, reason: 'io' };
    }
}
