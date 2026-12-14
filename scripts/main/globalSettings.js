import { app, ipcMain } from 'electron';
import path from 'node:path';
import { loadJSONFile } from './fileHandlers.js';
import * as fs from 'node:fs';
import { emptyViewTagsUser, loadViewTagsUserFromDisk } from './prompt/viewTagsUserStore.js';
import { loadOcUserFromDisk } from './prompt/ocUserStore.js';
import { migrateCharacterSlots } from '../renderer/prompt/characterSlots.js';
import { normalizePromptPinnedTags } from '../renderer/prompt/promptPinnedTags.js';

const CAT = '[GlobalSettings]'
const appPath = app.isPackaged ? path.join(path.dirname(app.getPath('exe')), 'resources', 'app') : app.getAppPath();
let SETTINGFILES = [];
let globalSettings;
let preserveWsServiceSettings = null;

function setPreserveWsServiceSettings(fn) {
    preserveWsServiceSettings = typeof fn === 'function' ? fn : null;
}

/** Files below this schema use legacy view_* / 9-slot weights migration on load. */
const SETTINGS_SCHEMA_VERSION = '2.13.0';

function currentAppVersion() {
    return app.getVersion();
}

const defaultSettings = {
    "version": currentAppVersion(),

    "ws_service": false,
    "ws_addr": '0.0.0.0',
    "ws_port": 51028,
    "ws_saac_readonly": true,

    "busy_retry_seconds": 20,
    "busy_retry_counts": 5,

    "setup_wizard": true,
    "language": "en-US",
    "css_style": "dark",
    "rightToleft": true,
    
    "model_path_comfyui": "",
    "model_path_webui": "",
    "image_save_path_comfyui": "%date",
    "image_save_path_webui": "[date]",
    "image_save_embed_character_name": false,

    "webui_auth" : "user:pass",
    "webui_auth_enable" : "OFF",

    "model_filter": false,
    "model_filter_keyword": "waiIllustrious,waiNSFW,waiSHUFFLENOOB",
    "model_filter_keyword_diffusion": "*",  //waiANIMA
    "search_modelinsubfolder": true,
    
    "thumb_select": "waiIllustriousSDXL_v160",
    "thumb_select_list": [`waiIllustriousSDXL_v160`, `waiANIMA_v10Base10`, `waiNSFWIllustrious_v120`],
    "character1": "Random All",
    "character2": "None",
    "character3": "None",
    "tag_assist": true,
    "wildcard_random": false,

    "regional_condition": false,    
    "regional_swap": false,
    "regional_overlap_ratio": 20,
    "regional_image_ratio": 50,
    "regional_str_left": 1,
    "regional_str_right": 1,
    "regional_option_left": "default",
    "regional_option_right": "default",
    "bounding_enable": false,
    "bounding_boxes": [],
    "bounding_grid_snap": false,
    "bounding_grid_size": 64,
    "bounding_plate_opacity": 50,
    "character_left": "None",
    "character_right": "None",
    "character_slots": [],
    "character_slots_regional": { "left": [], "right": [] },
    "character_slots_migrated": false,
    // In-memory mirror of settings/oc/oc_user.json (not stored in profile JSON).
    "oc_user": {},
    
    // Legacy view_* kept for one-shot migration from old settings files.
    "view_angle": "None",
    "view_camera": "None",
    "view_background": "None",
    "view_style": "None",
    "view_tag_items": [],
    "prompt_pinned_tags": {
        "common": { "items": [] },
        "positive": { "items": [] },
        "positive_right": { "items": [] }
    },
    // In-memory mirror of settings/view_tags/view_tags_user.json (not stored in profile JSON).
    "view_tags_user": {
        "angle": [],
        "camera": [],
        "background": [],
        "style": [],
        "_colors": {}
    },
    
    "api_model_sampler" : "euler_ancestral", 
    "api_model_scheduler" : "normal",
    "api_model_file_select" : "Default",    
    "api_model_file_vpred" : "Auto",
    "api_model_type" : "Checkpoint",
    "api_vae_unet_model": "None",
    "api_vae_sdxl_model": "None",
    "api_vae_sdxl_override": false,

    "api_model_file_diffusion_select": "None",
    "api_model_file_diffusion_weight_dtype": "default",
    "api_forge_unet_storage_dtype": "Automatic",
    "api_forge_compute_fp16": false,
    "api_forge_sage_fp16_cast": false,
    "api_forge_override_vae": false,
    "api_forge_override_vae_mode": "auto",
    "api_model_file_text_encoder": "None",
    "api_model_file_text_encoder_type": "stable_diffusion",
    "api_model_file_text_encoder_device": "default",
    "skip_double_layers": "",
    "skip_single_layers": "22",
    "skip_start_percent": 0,
    "skip_end_percent": 1,

    "random_seed": -1,
    "cfg": 7,
    "step": 30,
    "width": 1024,
    "height": 1360,
    "batch": 3,
    "api_image_landscape": false,
    "api_image_aspect_lock": false,
    "api_image_aspect_ratio": "",
    "scroll_to_last": false,
    
    "custom_prompt": "",
    "api_prompt": "masterpiece, best quality, amazing quality",
    "api_prompt_right": ":d, selfie",
    "api_neg_prompt": "bad quality,worst quality,worst detail,sketch,censor",
    "ai_prompt": "",
    "ai_template": "tag-brief",
    "ai_prompt_source": "brief",
    "prompt_ban" : "",
    "ptompt_textbox_autoresize": true,
    "ptompt_textbox_alias_convert": false,
    "ptompt_textbox_fontsize": 14,
    "ptompt_textbox_heights": [3,3,3,2,2,1],
    
    "remote_ai_base_url": "<Base URL here>",
    "remote_ai_model": "<Model ID here>",
    "remote_ai_api_key":"<API Key here>",
    "remote_ai_timeout":10,

    "ai_interface": "None",
    "ai_local_addr": "http://127.0.0.1:8080/chat/completions",
    "ai_local_temp": 0.7,
    "ai_local_n_predict": 768,
    "ai_prompt_role": 1,
    "ai_prompt_preview": true,
    
    "api_interface": "None",
    "api_preview_refresh_time": 1,
    "api_addr": "127.0.0.1:7860",
    
    "api_hf_enable": false,
    "api_hf_scale": 1.5,
    "api_hf_denoise": 0.4,
    "api_hf_upscaler_selected": "RealESRGAN_x4plus_anime_6B.pth",
    "api_hf_colortransfer": "Mean",
    "api_hf_random_seed": false,
    "api_hf_steps": 20,
    "api_hf_imagesr_mode": "classic",
    "api_hf_imagesr_model": String.raw`F:\Kandinsky-ImageSR`,
    "api_hf_imagesr_transformer_weights": "",
    "api_hf_imagesr_dtype_mode": "fp16_cast",
    "api_hf_imagesr_creativity": 4,
    "api_hf_imagesr_pass_mode": "auto",
    "api_hf_imagesr_resize_method": "lanczos",
    "api_hf_imagesr_attention": "native",
    
    "api_refiner_enable": false,
    "api_refiner_add_noise": true,
    "api_refiner_model": "Default",
    "api_refiner_model_vpred": "Auto",
    "api_refiner_ratio": 0.4,

    "api_controlnet_enable": false,
    "api_adetailer_enable": false,

    "lora_slot": [],
    "ad_slot": [],

    "fav_characters" : [],

    "generate_auto_start": true,
    // characters 0-2, regional characters 3-4 (legacy 9-slot files migrate on load)
    "weights4dropdownlist": [1, 1, 1, 1, 1],

    "gallery_preview": true,
    "gallery_grid_size": 200,
}

const VIEW_TAG_CATEGORIES = ['angle', 'camera', 'background', 'style'];
const LEGACY_VIEW_KEYS = ['view_angle', 'view_camera', 'view_background', 'view_style'];

function parseVersionParts(version) {
    return String(version || '0')
        .split(/[^\d]+/)
        .filter(Boolean)
        .slice(0, 3)
        .map((part) => Number.parseInt(part, 10) || 0)
        .concat([0, 0, 0])
        .slice(0, 3);
}

function isVersionBelow(version, target) {
    const left = parseVersionParts(version);
    const right = parseVersionParts(target);
    for (let index = 0; index < 3; index += 1) {
        if (left[index] < right[index]) {
            return true;
        }
        if (left[index] > right[index]) {
            return false;
        }
    }
    return false;
}

function normalizeCharacterWeights(rawWeights, fromLegacyNineSlot) {
    const source = Array.isArray(rawWeights) ? rawWeights : [];
    const characterSource = fromLegacyNineSlot ? source.slice(4, 9) : source;
    return [1, 1, 1, 1, 1].map((fallback, index) => {
        const parsed = Number.parseFloat(characterSource[index]);
        return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
    });
}

// eslint-disable-next-line sonarjs/cognitive-complexity
function migrateViewTagSettings(settings) {
    if (!settings || typeof settings !== 'object') {
        return settings;
    }

    if (!Array.isArray(settings.view_tag_items)) {
        settings.view_tag_items = [];
    }
    settings.prompt_pinned_tags = normalizePromptPinnedTags(settings.prompt_pinned_tags);

    const fromLegacy = isVersionBelow(settings.version, SETTINGS_SCHEMA_VERSION);
    const rawWeights = Array.isArray(settings.weights4dropdownlist) ? settings.weights4dropdownlist : [];
    const legacyNineSlot = fromLegacy && rawWeights.length >= 9;

    if (fromLegacy) {
        const needsViewMigrate = settings.view_tag_items.length === 0 && LEGACY_VIEW_KEYS.some((key) => {
            const value = settings[key];
            return value && String(value).toLowerCase() !== 'none';
        });
        // Legacy weights layout: [view0..view3, char0..char2, regional0..1].
        const viewWeights = legacyNineSlot ? rawWeights.slice(0, 4) : [1, 1, 1, 1];

        if (needsViewMigrate) {
            for (let index = 0; index < VIEW_TAG_CATEGORIES.length; index++) {
                const raw = settings[LEGACY_VIEW_KEYS[index]];
                if (!raw || String(raw).toLowerCase() === 'none') {
                    continue;
                }
                const isRandom = String(raw).toLowerCase() === 'random';
                const weight = Number.parseFloat(viewWeights[index]);
                settings.view_tag_items.push({
                    text: isRandom ? 'random' : String(raw),
                    weight: Number.isFinite(weight) && weight > 0 ? weight : 1,
                    category: VIEW_TAG_CATEGORIES[index],
                    ...(isRandom ? { random: true } : {}),
                });
            }
        }

        settings.weights4dropdownlist = normalizeCharacterWeights(rawWeights, legacyNineSlot);
        settings.version = currentAppVersion();
        console.log(CAT, `Upgraded settings schema from legacy to ${settings.version}`);
    } else {
        settings.weights4dropdownlist = normalizeCharacterWeights(rawWeights, false);
    }

    for (const key of LEGACY_VIEW_KEYS) {
        settings[key] = 'None';
    }

    // Shared catalogs live outside profile JSON.
    settings.view_tags_user = loadViewTagsUserFromDisk() || emptyViewTagsUser();
    settings.oc_user = loadOcUserFromDisk();
    migrateCharacterSlots(settings);

    return settings;
}

function applySettingsFile(mySettings) {
    if (!mySettings) return;
    for (const [key, value] of Object.entries(mySettings)) {
        if (Object.hasOwn(globalSettings, key)) {
            globalSettings[key] = value;
        } else {
            console.warn(CAT, `Key "${key}" not found in globalSettings. Ignoring.`);
        }
    }
    migrateViewTagSettings(globalSettings);
}

function setupGlobalSettings() { 
    globalSettings = structuredClone(defaultSettings);
    const filePath = path.join(appPath, 'settings', 'settings.json');
    const mySettings = loadJSONFile(filePath);
    if (mySettings) {
        applySettingsFile(mySettings);
    } else {
        console.warn(CAT, `File settings.json not found, use default settings.`);
        globalSettings.oc_user = loadOcUserFromDisk();
        migrateCharacterSlots(globalSettings);
    }

    // All setting files
    SETTINGFILES = enumSettings();

    // Setup IPC
    ipcMain.handle('get-global-settings', async () => {
        return getGlobalSettings();
    });
    
    ipcMain.handle('get-all-settings-files', async () => {
        return getSettingFiles();
    });

    ipcMain.handle('update-all-setting-files', async () => {
        return updateSettingFiles();
    });
    
    ipcMain.handle('load-setting-file', async (event, fineName) => {
        return loadSettings(fineName);
    });

    ipcMain.handle('set-saac-readonly', async (event, value) => {
        return setSaacReadonly(value);
    });

    ipcMain.handle('save-setting-file', async (event, fineName, settings) => {
        return saveSettings(fineName, settings);
    });

    ipcMain.handle('delete-setting-file', async (event, fineName) => {
        return deleteSettings(fineName);
    });

    ipcMain.handle('update-all-miraitu-setting-files', async () => {
        return updateMiraITUSettingFiles();
    });

    ipcMain.handle('load-miraitu-setting-file', async (event, fineName) => {
        return loadMiraITUSettings(fineName);
    });

    ipcMain.handle('save-miraitu-setting-file', async (event, fineName, settings) => {
        return saveMiraITUSettings(fineName, settings);
    });
    return globalSettings;
}

function saveSettings(fineName, settings) {   
    if (!fineName || typeof fineName !== 'string' || !fineName.toLowerCase().endsWith('.json')) {
        console.error(CAT, `Invalid filename: "${fineName}". Must be a non-empty string ending with .json`);
        return false;
    }
    if (!settings || typeof settings !== 'object') {
        console.error(CAT, `Invalid settings: must be a non-null object`);
        return false;
    }

    // Persist in the current schema; version follows the running app.
    settings.version = currentAppVersion();
    if (!Array.isArray(settings.view_tag_items)) {
        settings.view_tag_items = [];
    }
    settings.prompt_pinned_tags = normalizePromptPinnedTags(settings.prompt_pinned_tags);
    settings.weights4dropdownlist = normalizeCharacterWeights(settings.weights4dropdownlist, false);
    for (const key of LEGACY_VIEW_KEYS) {
        settings[key] = 'None';
    }
    // Shared catalogs are not embedded in profile files.
    const sharedViewTagsUser = settings.view_tags_user;
    const sharedOcUser = settings.oc_user;
    delete settings.view_tags_user;
    delete settings.oc_user;
    settings.regional_swap = false;

    const settingsDir = path.join(appPath, 'settings', fineName.replaceAll(/[/|\\:*?"<>']/g, " "));
    const settingsParentDir = path.join(appPath, 'settings');

    try {
        if (!fs.existsSync(settingsParentDir)) {
            fs.mkdirSync(settingsParentDir, { recursive: true });
            console.log(CAT, `Created settings directory: ${settingsParentDir}`);
        }

        if (fs.existsSync(settingsDir)) {
            fs.unlinkSync(settingsDir);
            console.log(CAT, `Deleted existing file: ${settingsDir}`);
        }

        const settingsJson = JSON.stringify(settings, null, 2);    
        fs.writeFileSync(settingsDir, settingsJson, 'utf8');
        if (sharedViewTagsUser !== undefined) {
            settings.view_tags_user = sharedViewTagsUser;
        }
        if (sharedOcUser !== undefined) {
            settings.oc_user = sharedOcUser;
        }
        console.log(CAT, `Successfully saved settings to: ${settingsDir}`);
        return true;
    } catch (err) {
        if (sharedViewTagsUser !== undefined) {
            settings.view_tags_user = sharedViewTagsUser;
        }
        if (sharedOcUser !== undefined) {
            settings.oc_user = sharedOcUser;
        }
        console.error(CAT, `Failed to save settings to ${settingsDir}: ${err.message}`);
        return false;
    }
}

function setSaacReadonly(value) {
    if (!globalSettings) {
        return true;
    }
    globalSettings.ws_saac_readonly = value !== false;
    return globalSettings.ws_saac_readonly;
}

function loadSettings(fineName) {
    const previousSaacReadonly = globalSettings?.ws_saac_readonly;
    globalSettings = structuredClone(defaultSettings);
    const settingsDir = path.join(appPath, 'settings', fineName);
    console.log(CAT, `Loading ${settingsDir}`);
    const mySettings = loadJSONFile(settingsDir);
    if (mySettings) {
        applySettingsFile(mySettings);
    } else {
        console.error(CAT, `Failed to load settings directory: ${settingsDir}`);
        console.log(CAT, 'Reset to default');
    }

    if (typeof preserveWsServiceSettings === 'function') {
        preserveWsServiceSettings(globalSettings);
    }
    if (previousSaacReadonly !== undefined) {
        globalSettings.ws_saac_readonly = previousSaacReadonly !== false;
    }
    
    return globalSettings;
}

function deleteSettings(fineName) {
    const settingsDir = path.join(appPath, 'settings', fineName);
    try {
        if (fs.existsSync(settingsDir)) {
            fs.unlinkSync(settingsDir);
            console.log(CAT, `Successfully deleted settings file: ${settingsDir}`);
            return true;
        } else {
            console.error(CAT, `File not found: ${settingsDir}`);
            return false;
        }
    } catch (err) {
        console.error(CAT, `Failed to delete settings file ${settingsDir}: ${err.message}`);
        return false;
    }
}

function enumSettings() {
    const settingsDir = path.join(appPath, 'settings');
    let jsonFiles = [];

    try {
        const files = fs.readdirSync(settingsDir);
        jsonFiles = files.filter(file => file.toLowerCase().endsWith('.json'));

        const settingsIndex = jsonFiles.findIndex(file => file.toLowerCase() === 'settings.json');
        if (settingsIndex !== -1) {
            const [settingsFile] = jsonFiles.splice(settingsIndex, 1);
            jsonFiles.unshift(settingsFile);
        }
    } catch (err) {
        console.error(CAT, `Failed to enumerate settings directory: ${settingsDir}`, err);
    }

    return jsonFiles;
}

function getGlobalSettings() {
    return globalSettings;
}

function getSettingFiles() {
    return SETTINGFILES;
}

function updateSettingFiles() {
    SETTINGFILES = enumSettings();
    return getSettingFiles();
}

function updateMiraITUSettingFiles() {
    const miraSettingsDir = path.join(appPath, 'settings', 'MiraITU');
    let jsonFiles = [];

    try {
        if (!fs.existsSync(miraSettingsDir)) {
            fs.mkdirSync(miraSettingsDir, { recursive: true });
            console.log(CAT, `Created MiraITU settings directory: ${miraSettingsDir}`);
        }
        const files = fs.readdirSync(miraSettingsDir);
        jsonFiles = files.filter(file => file.toLowerCase().endsWith('.json'));
    } catch (err) {
        console.error(CAT, `Failed to enumerate MiraITU settings directory: ${miraSettingsDir}`, err);
    }
    return jsonFiles;
}

function loadMiraITUSettings(fineName) {
    const miraSettingsDir = path.join(appPath, 'settings', 'MiraITU', fineName);
    console.log(CAT, `Loading MiraITU settings from ${miraSettingsDir}`);
    const mySettings = loadJSONFile(miraSettingsDir);
    if (mySettings) {
        return mySettings;
    } 
    
    console.error(CAT, `Failed to load MiraITU settings directory: ${miraSettingsDir}`);
    return null;
}

function saveMiraITUSettings(fineName, settings) {
    if (!fineName || typeof fineName !== 'string' || !fineName.toLowerCase().endsWith('.json')) {
        console.error(CAT, `Invalid filename: "${fineName}". Must be a non-empty string ending with .json`);
        return false;
    }
    if (!settings || typeof settings !== 'object') {
        console.error(CAT, `Invalid settings: must be a non-null object`);
        return false;
    }
    const miraSettingsDir = path.join(appPath, 'settings', 'MiraITU', fineName.replaceAll(/[/|\\:*?"<>]/g, " "));
    const miraSettingsParentDir = path.join(appPath, 'settings', 'MiraITU');    
    try {
        if (!fs.existsSync(miraSettingsParentDir)) {
            fs.mkdirSync(miraSettingsParentDir, { recursive: true });
            console.log(CAT, `Created MiraITU settings directory: ${miraSettingsParentDir}`);
        }
        if (fs.existsSync(miraSettingsDir)) {
            fs.unlinkSync(miraSettingsDir);
            console.log(CAT, `Deleted existing file: ${miraSettingsDir}`);
        }
        const settingsJson = JSON.stringify(settings, null, 2);
        fs.writeFileSync(miraSettingsDir, settingsJson, 'utf8');
        console.log(CAT, `Successfully saved MiraITU settings to: ${miraSettingsDir}`);
        return true;
    } catch (err) {
        console.error(CAT, `Failed to save MiraITU settings to ${miraSettingsDir}: ${err.message}`);
        return false;
    }   
}

export {
    setupGlobalSettings,
    getGlobalSettings,
    setSaacReadonly,
    getSettingFiles,
    updateSettingFiles,
    loadSettings,
    saveSettings,
    updateMiraITUSettingFiles,
    loadMiraITUSettings,
    saveMiraITUSettings,
    deleteSettings,
    setPreserveWsServiceSettings
};