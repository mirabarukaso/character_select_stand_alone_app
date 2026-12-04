import { app, ipcMain, dialog } from 'electron';
import * as fs from 'node:fs';
import path from 'node:path';
import { loadCSVFile, loadJSONFile } from './fileHandlers.js';
import { requestDownloadOldThumbs, requestDownloadAnimaThumbs } from './downloadFiles.js';
import { getGlobalSettings } from './globalSettings.js';
import {
    loadViewTagsUserFromDisk,
    normalizeViewTagsUser,
    saveViewTagsUserToDisk,
} from './prompt/viewTagsUserStore.js';
import { loadOcUserFromDisk, saveOcUserToDisk } from './prompt/ocUserStore.js';
import {
    loadPromptTagStylesFromDisk,
    normalizePromptTagStyles,
    savePromptTagStylesToDisk,
} from './prompt/promptTagStylesStore.js';

const CAT = '[FileCache]';

let cachedCharacterThumb = {}; 
let cachedLanguages = {};
let cachedCharacter = {};
let cachedOCCharacter = {};
let cachedViewTags = {};
let cachedTagAssist = {}
let cachedLoadingWait = {};
let cachedLoadingFailed = {};
let cachedPrivacyBall = {};

const appPath = app.isPackaged ? path.join(path.dirname(app.getPath('exe')), 'resources', 'app') : app.getAppPath();

function syncViewTagsUserToSettings(catalog) {
    const settings = getGlobalSettings();
    if (settings) {
        settings.view_tags_user = structuredClone(catalog);
    }
}

function getViewTagsUser() {
    const settings = getGlobalSettings();
    if (settings?.view_tags_user) {
        return structuredClone(normalizeViewTagsUser(settings.view_tags_user));
    }
    return structuredClone(loadViewTagsUserFromDisk());
}

function saveViewTagsUser(raw) {
    const catalog = saveViewTagsUserToDisk(raw);
    if (!catalog) {
        return false;
    }
    syncViewTagsUserToSettings(catalog);
    return true;
}

function getOcUser() {
    const settings = getGlobalSettings();
    if (settings?.oc_user && typeof settings.oc_user === 'object') {
        return structuredClone(settings.oc_user);
    }
    return structuredClone(loadOcUserFromDisk());
}

function saveOcUser(raw) {
    const builtinNames = Object.keys(cachedOCCharacter || {});
    const result = saveOcUserToDisk(raw, builtinNames);
    if (!result?.ok) {
        return result;
    }
    const settings = getGlobalSettings();
    if (settings) {
        settings.oc_user = structuredClone(result.catalog);
    }
    return result;
}

function hydrateViewTagsUserFromDisk() {
    const catalog = loadViewTagsUserFromDisk();
    syncViewTagsUserToSettings(catalog);
    return catalog;
}

function getPromptTagStyles() {
    return structuredClone(normalizePromptTagStyles(loadPromptTagStylesFromDisk()));
}

function savePromptTagStyles(raw) {
    return savePromptTagStylesToDisk(raw);
}

function sortCharacterCatalog(map) {
    const entries = Object.entries(map || {});
    entries.sort((a, b) => {
        const byTag = String(a[1] || a[0]).localeCompare(String(b[1] || b[0]), 'en', { sensitivity: 'base' });
        if (byTag !== 0) {
            return byTag;
        }
        return String(a[0]).localeCompare(String(b[0]), 'en', { sensitivity: 'base' });
    });
    for (const key of Object.keys(map)) {
        delete map[key];
    }
    for (const [key, value] of entries) {
        map[key] = value;
    }
}

function loadFileEx(saveDir, fileName, dataPointer)
{
    const filePath = path.join(appPath, saveDir, fileName);
    if (fs.existsSync(filePath)) {       
        
        const ext = path.extname(filePath).toLowerCase();
                    
        if (ext === '.csv') {
            const data = loadCSVFile(filePath);      
            Object.assign(dataPointer, data);            
        } else if (ext === '.json') {
            const data = loadJSONFile(filePath);      
            Object.assign(dataPointer, data); 
        } else {
            console.error(`${CAT}: ${fileName} load failed`);
            return false;
        }
        console.log(`${CAT}: ${fileName} loaded into memory`);
    } else {
        console.error(`${CAT}: ${fileName} load failed`);
        dialog.showErrorBox(CAT, `${fileName} load failed`);
        return false;
    }
    return true;
}

function loadImageEx(filePath, fileName, dataPointer) {
    const fileFullPath = path.join(appPath, filePath, fileName);
    if (fs.existsSync(fileFullPath)) {
        try {
            const fileBuffer = fs.readFileSync(fileFullPath);               
            const base64Data = fileBuffer.toString('base64');
            dataPointer.data = base64Data;

            console.log(`${CAT}: ${fileName} loaded into memory, size: ${fileBuffer.length} bytes`);
            return true;
        } catch (error) {
            console.error(`${CAT}: Error loading ${fileName}: ${error.message}`);
            return false;
        }
    } else {
        console.error(`${CAT}: ${fileName} load failed - file does not exist at ${fileFullPath}`);
        return false;
    }
}

function setupCachedFiles(thumbSelect) {   
    const thumb_name = `${thumbSelect}_thumbs.json`;
    const characters_name = `${thumbSelect}_characters.csv`;
    const tag_assist_name = `${thumbSelect}_tag_assist.json`;
    console.log(`${CAT}: Loading cached files for thumbnail selection: ${thumbSelect}`);

    const thumb = loadFileEx('data', thumb_name, cachedCharacterThumb);
    const characters = loadFileEx('data', characters_name, cachedCharacter);
    if (characters) {
        sortCharacterCatalog(cachedCharacter);
    }
    const character_tag_assist = loadFileEx('data', tag_assist_name, cachedTagAssist);

    const language = loadFileEx('data', 'language.json', cachedLanguages);        
    const oc_characters = loadFileEx('data', 'original_character.json', cachedOCCharacter);
    const view_tags = loadFileEx('data', 'view_tags.json', cachedViewTags);
    hydrateViewTagsUserFromDisk();

    let filePath = path.join('data', 'imgs');
    const loadingWait = loadImageEx(filePath, 'loading_wait.png', cachedLoadingWait);
    const loadingFailed = loadImageEx(filePath, 'loading_failed.png', cachedLoadingFailed);
    const privacyBall = loadImageEx(filePath, 'privacy_ball.png', cachedPrivacyBall);
    
    ipcMain.handle('get-cached-files', async () => {
        return {
            characterThumb: cachedCharacterThumb,
            languages: cachedLanguages,
            characters: cachedCharacter,
            ocCharacters: cachedOCCharacter,
            viewTags: cachedViewTags,
            viewTagsUser: getViewTagsUser(),
            ocUser: getOcUser(),
            tagAssist: cachedTagAssist,
            loadingWait: cachedLoadingWait,
            loadingFailed: cachedLoadingFailed,
            privacyBall: cachedPrivacyBall
        };
    });

    ipcMain.handle('get-view-tags-user', async () => getViewTagsUser());
    ipcMain.handle('save-view-tags-user', async (event, payload) => saveViewTagsUser(payload));
    ipcMain.handle('get-oc-user', async () => getOcUser());
    ipcMain.handle('save-oc-user', async (event, payload) => saveOcUser(payload));
    ipcMain.handle('get-prompt-tag-styles', async () => getPromptTagStyles());
    ipcMain.handle('save-prompt-tag-styles', async (event, payload) => savePromptTagStyles(payload));

    ipcMain.handle('update-cached-character-thumb', async (event, thumbSelect) => {
        return await updateCharacterThumb(thumbSelect);
    });

    console.log(`${CAT}: Number of characters loaded: ${Object.entries(cachedCharacter).length}`);

    return thumb && language && characters && oc_characters && view_tags && character_tag_assist && loadingWait && loadingFailed && privacyBall;
}

function getCachedFiles() {
    return {
        characterThumb: cachedCharacterThumb,
        languages: cachedLanguages,
        characters: cachedCharacter,
        ocCharacters: cachedOCCharacter,
        viewTags: cachedViewTags,
        viewTagsUser: getViewTagsUser(),
        ocUser: getOcUser(),
        tagAssist: cachedTagAssist,
        loadingWait: cachedLoadingWait,
        loadingFailed: cachedLoadingFailed,
        privacyBall: cachedPrivacyBall
    };
}   

function getCachedFilesWithoutThumb() {
    return {
        //characterThumb: cachedCharacterThumb,
        languages: cachedLanguages,
        characters: cachedCharacter,
        ocCharacters: cachedOCCharacter,
        viewTags: cachedViewTags,
        viewTagsUser: getViewTagsUser(),
        ocUser: getOcUser(),
        tagAssist: cachedTagAssist,
        loadingWait: cachedLoadingWait,
        loadingFailed: cachedLoadingFailed,
        privacyBall: cachedPrivacyBall
    };
}   

function getCharacterThumb(md5Chara) {
    if (cachedCharacterThumb[md5Chara] === undefined) {
        console.warn(CAT, `Character thumb for ${md5Chara} not found in cache.`);
        return null;
    }
    
    return cachedCharacterThumb[md5Chara];
}

function characterThumbFilesExist(thumbSelect) {
    const names = [
        `${thumbSelect}_thumbs.json`,
        `${thumbSelect}_characters.csv`,
        `${thumbSelect}_tag_assist.json`
    ];
    return names.every((name) => fs.existsSync(path.join(appPath, 'data', name)));
}

async function updateCharacterThumb(thumbSelect, options = {}) {
    console.log(`${CAT}: Updating cached files for thumbnail selection: ${thumbSelect}`);
    const allowDownload = options.allowDownload !== false;
    const needsDownload = thumbSelect === `waiNSFWIllustrious_v120` || thumbSelect === `waiANIMA_v10Base10`;

    if (needsDownload && !characterThumbFilesExist(thumbSelect)) {
        if (!allowDownload) {
            console.warn(`${CAT}: Thumb list ${thumbSelect} is not on disk and download is not allowed`);
            return false;
        }
        if (thumbSelect === `waiNSFWIllustrious_v120`) {
            console.log(`${CAT}: Requesting download of waiNSFWIllustrious_v120 thumbs...`);
            await requestDownloadOldThumbs();
        } else {
            console.log(`${CAT}: Requesting download of waiANIMA_v10Base10 thumbs...`);
            await requestDownloadAnimaThumbs();
        }
    }
    
    const temp_cachedCharacterThumb = {};
    const temp_cachedCharacter = {};
    const temp_cachedTagAssist = {};        

    const thumb_name = `${thumbSelect}_thumbs.json`;
    const characters_name = `${thumbSelect}_characters.csv`;
    const tag_assist_name = `${thumbSelect}_tag_assist.json`;

    const thumb = loadFileEx('data', thumb_name, temp_cachedCharacterThumb);
    const characters = loadFileEx('data', characters_name, temp_cachedCharacter);
    if (characters) {
        sortCharacterCatalog(temp_cachedCharacter);
    }
    const character_tag_assist = loadFileEx('data', tag_assist_name, temp_cachedTagAssist);

    const success = thumb && characters && character_tag_assist;
    if (success) {
        cachedCharacterThumb = temp_cachedCharacterThumb;
        cachedCharacter = temp_cachedCharacter;
        cachedTagAssist = temp_cachedTagAssist;
        console.log(`${CAT}: Number of characters loaded: ${Object.entries(cachedCharacter).length}`);
    } else {
        console.error(`${CAT}: Failed to update cached files for thumbnail selection: ${thumbSelect}`);
    }

    return success;
}

export {
    setupCachedFiles,
    getCachedFiles,
    getCachedFilesWithoutThumb,
    getCharacterThumb,
    updateCharacterThumb,
    getViewTagsUser,
    saveViewTagsUser,
    getOcUser,
    saveOcUser,
    hydrateViewTagsUserFromDisk,
    getPromptTagStyles,
    savePromptTagStyles,
};
