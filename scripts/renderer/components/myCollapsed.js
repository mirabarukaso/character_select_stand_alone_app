import { setBlur, setNormal, showDialog } from './myDialog.js';
import { sendWebSocketMessage, isSaacReadonlyClient } from '../../webserver/front/wsRequest.js';
import { setADetailerModelList } from '../slots/myADetailerSlot.js';
import { reconcileCharacterSlots } from '../prompt/characterSlots.js';
import { get_prompt_textBox_Heights } from './componentsManager.js';
import { saveLayoutWithSettings, deleteIndependentLayoutFor } from '../uiLayout.js';
const CAT = '[myCollapsed]'
const SAAC_SETTINGS_BASENAME = 'saac_settings';

export function setupCollapsed(containerId, collapsed = false) {
    const mainItem = document.querySelector(`.${containerId}-main`);
    if (!mainItem) {
        console.error(CAT, 'mainItem not found', `.${containerId}-main`);
        return null;
    }

    const container = document.querySelector(`.${containerId}-container`);
    if (!container) {
        console.error(CAT, 'Container not found', `.${containerId}-container`);
        return null;
    }

    const arrowId = `${containerId}-toggle`;
    const toggleArrow = document.getElementById(arrowId);
    if (!toggleArrow) {
        console.error(CAT, 'Element not found', arrowId);
        return null;
    }
    
    toggleArrow.addEventListener('click', () => {
        setCollapsed(!container.classList.contains('collapsed'));
        document.dispatchEvent(new CustomEvent('layout-panel-collapsed'));
    });

    setCollapsed(collapsed);

    function setCollapsed(isCollapsed) {
        if (isCollapsed) {
            mainItem.classList.add('collapsed');
            container.classList.add('collapsed');
            toggleArrow.classList.add('collapsed');
        } else {
            mainItem.classList.remove('collapsed');
            container.classList.remove('collapsed');
            toggleArrow.classList.remove('collapsed');
        }
    }

    function getCollapsed() {
        return container.classList.contains('collapsed');
    }

    return {
        setCollapsed,
        getCollapsed
    };
}

export async function setupSaveSettingsToggle() {
    const saveSettingsButton = document.getElementById('settings-save-toggle');
    if (!saveSettingsButton) {
        console.error(CAT, '[setupSaveSettingsToggle] Save button not found');
        return null;
    }  

    // eslint-disable-next-line sonarjs/cognitive-complexity
    saveSettingsButton.addEventListener('click', async () => {
        const LANG = globalThis.cachedFiles.language[globalThis.globalSettings.language];
        const readonlySaac = isSaacReadonlyClient();
        setBlur();
        let inputResult;
        if (readonlySaac) {
            const confirmed = await showDialog('confirm', {
                message: LANG.saac_settings_save,
                yesText: LANG.setup_yes,
                noText: LANG.setup_no
            });
            inputResult = confirmed ? SAAC_SETTINGS_BASENAME : null;
        } else {
            inputResult = await showDialog('input', {
                message: LANG.save_settings_title,
                placeholder: 'tmp_settings',
                defaultValue: globalThis.globalSettings.lastLoadedSettings
            });
        }
        if(inputResult){
            globalThis.globalSettings.lora_slot = globalThis.lora.getValues();
            globalThis.globalSettings.ad_slot = globalThis.aDetailer.getValues();
            reconcileCharacterSlots(globalThis.globalSettings);

            // save prompt textBox heights
            globalThis.globalSettings.ptompt_textbox_heights = get_prompt_textBox_Heights();
            globalThis.globalSettings.view_tag_items = globalThis.viewTagBar?.getItems?.() || [];
            globalThis.globalSettings.view_tags_user = globalThis.globalSettings.view_tags_user
                || globalThis.cachedFiles?.viewTagsUser
                || { angle: [], camera: [], background: [], style: [], _colors: {} };

            const globalSettings = structuredClone(globalThis.globalSettings);
            delete globalSettings["lastLoadedSettings"];

            globalSettings.view_tag_items = globalThis.globalSettings.view_tag_items;
            globalSettings.view_tags_user = globalThis.globalSettings.view_tags_user;
            globalSettings.view_angle = 'None';
            globalSettings.view_camera = 'None';
            globalSettings.view_background = 'None';
            globalSettings.view_style = 'None';
            globalSettings.weights4dropdownlist = globalThis.globalSettings.weights4dropdownlist;

            let result;
            if (globalThis.inBrowser) {
                result = await sendWebSocketMessage({ type: 'API', method: 'saveSettingFile', params: [`${inputResult}.json`, globalSettings] });
            } else {
                result = await globalThis.api.saveSettingFile(`${inputResult}.json`, globalSettings);
            }

            if(result === true) {
                await showDialog('info', { message: LANG.save_settings_success.replace('{0}', inputResult) });
                if (globalThis.inBrowser) {
                    globalThis.cachedFiles.settingList = await sendWebSocketMessage({ type: 'API', method: 'updateSettingFiles' });
                } else {
                    globalThis.cachedFiles.settingList = await globalThis.api.updateSettingFiles();
                }
                globalThis.dropdownList.settings.setOptions(globalThis.cachedFiles.settingList);
                globalThis.dropdownList.settings.updateDefaults(`${inputResult}.json`);

                const nextName = String(inputResult).replace(/\.json$/i, '').trim();
                if (!readonlySaac && nextName !== '') {
                    await saveLayoutWithSettings(nextName);
                }
            } else {
                await showDialog('info', { message: LANG.save_settings_failed.replace('{0}', inputResult) });
            }
        }

        if (inputResult || !readonlySaac) {
            globalThis.globalSettings.lastLoadedSettings = inputResult;
        }
        setNormal();
    });

    return saveSettingsButton;
}

export async function setupDeleteSettingsToggle() {
    const deleteSettingsButton = document.getElementById('settings-delete-toggle');
    if (!deleteSettingsButton) {
        console.error(CAT, '[setupDeleteSettingsToggle] Delete button not found');
        return null;
    }

    deleteSettingsButton.addEventListener('click', async () => {
        const SETTINGS = globalThis.globalSettings;
        const FILES = globalThis.cachedFiles;
        const LANG = FILES.language[SETTINGS.language];

        if (isSaacReadonlyClient()) {
            await showDialog('info', { message: LANG.saac_readonly_blocked });
            return;
        }
        setBlur();
        const inputResult = await showDialog('confirm', { 
            message: LANG.delete_settings_title.replace('{0}', globalThis.globalSettings.lastLoadedSettings),
            yesText: LANG.setup_yes,
            noText: LANG.setup_no
        });
        if(inputResult) {
            const deletedSettingsName = String(globalThis.globalSettings.lastLoadedSettings || '').replace(/\.json$/i, '').trim();
            let result;
            if (globalThis.inBrowser) {
                result = await sendWebSocketMessage({ type: 'API', method: 'deleteSettingFile', params: [`${globalThis.globalSettings.lastLoadedSettings}.json`, globalSettings] });
            } else {
                result = await globalThis.api.deleteSettingFile(`${globalThis.globalSettings.lastLoadedSettings}.json`, globalSettings);
            }

            if (result === true) {
                await showDialog('info', { message: globalThis.cachedFiles.language[globalThis.globalSettings.language].delete_settings_success.replace('{0}', globalThis.globalSettings.lastLoadedSettings) });
                if (deletedSettingsName) {
                    await deleteIndependentLayoutFor(deletedSettingsName);
                } 

                if (globalThis.inBrowser) {
                    globalThis.cachedFiles.settingList = await sendWebSocketMessage({ type: 'API', method: 'updateSettingFiles' });
                } else {
                    globalThis.cachedFiles.settingList = await globalThis.api.updateSettingFiles();
                }
                globalThis.dropdownList.settings.setOptions(globalThis.cachedFiles.settingList);
                globalThis.dropdownList.settings.updateDefaults(``);
            } else {
                await showDialog('info', { message: globalThis.cachedFiles.language[globalThis.globalSettings.language].delete_settings_failed.replace('{0}', globalThis.globalSettings.lastLoadedSettings) });
            }
        }
        setNormal();
    });
    console.log(CAT, '[setupDeleteSettingsToggle] Delete button setup complete', deleteSettingsButton);
    return deleteSettingsButton;
}

function readDropdownValue(dropdown) {
    if (!dropdown?.getValue) return '';
    const value = dropdown.getValue();
    if (Array.isArray(value)) return value[0] ?? '';
    return value ?? '';
}

function restoreDropdownValue(dropdown, previous) {
    if (!dropdown?.selectOrFirst) return previous ?? '';
    const restored = dropdown.selectOrFirst(previous);
    return Array.isArray(restored) ? (restored[0] ?? '') : (restored ?? '');
}

export async function setupModelReloadToggle() {
    const refreshButton = document.getElementById('model-refresh-toggle');
    if (!refreshButton) {
        console.error(CAT, '[setupModelReloadToggle] Reload button not found');
        return null;
    }

    refreshButton.addEventListener('click', async () => {
        const lists = globalThis.dropdownList;
        const previous = {
            model: readDropdownValue(lists.model),
            vaeUnet: readDropdownValue(lists.vae_unet),
            vaeSdxl: readDropdownValue(lists.vae_sdxl),
            textEncoder: readDropdownValue(lists.textencoder),
        };

        await reloadFiles(true, true);

        const restored = {
            model: restoreDropdownValue(lists.model, previous.model),
            vaeUnet: restoreDropdownValue(lists.vae_unet, previous.vaeUnet),
            vaeSdxl: restoreDropdownValue(lists.vae_sdxl, previous.vaeSdxl),
            textEncoder: restoreDropdownValue(lists.textencoder, previous.textEncoder),
        };
        const settings = globalThis.globalSettings;
        if (settings.api_model_type === 'Checkpoint') {
            settings.api_model_file_select = restored.model;
        } else {
            settings.api_model_file_diffusion_select = restored.model;
        }
        settings.api_vae_unet_model = restored.vaeUnet;
        settings.api_vae_sdxl_model = restored.vaeSdxl;
        settings.api_model_file_text_encoder = restored.textEncoder;

        globalThis.lora.reload();
        globalThis.controlnet.reload();
        globalThis.aDetailer.reload();
    });

    return refreshButton;
}

export async function reloadFiles(unCollapseTab = false, unlockMutex = false){
    const SETTINGS = globalThis.globalSettings;
    const LANG = globalThis.cachedFiles.language[SETTINGS.language];
    const args = [
        globalThis.globalSettings.model_path_comfyui,               // 0
        globalThis.globalSettings.model_path_webui,                 // 1
        globalThis.globalSettings.model_filter_keyword,             // 2
        globalThis.globalSettings.model_filter,                     // 3
        globalThis.globalSettings.search_modelinsubfolder,          // 4
        globalThis.globalSettings.model_filter_keyword_diffusion    // 5   
    ];

    if (globalThis.inBrowser) {
        await sendWebSocketMessage({ type: 'API', method: 'updateModelList', params: [args, unlockMutex] });
        await sendWebSocketMessage({ type: 'API', method: 'updateWildcards'});
        await sendWebSocketMessage({ type: 'API', method: 'tagReload'});

        globalThis.cachedFiles.modelList = await sendWebSocketMessage({ type: 'API', method: 'getModelList', params: [SETTINGS.api_interface] });
        globalThis.cachedFiles.modelListAll = await sendWebSocketMessage({ type: 'API', method: 'getModelListAll', params: [SETTINGS.api_interface] });
        globalThis.cachedFiles.vaeList = await sendWebSocketMessage({ type: 'API', method: 'getVAEList', params: [SETTINGS.api_interface] });
        globalThis.cachedFiles.diffusionList = await sendWebSocketMessage({ type: 'API', method: 'getDiffusionModelList', params: [SETTINGS.api_interface] });
        globalThis.cachedFiles.textEncoderList = await sendWebSocketMessage({ type: 'API', method: 'getTextEncoderList', params: [SETTINGS.api_interface] });
        globalThis.cachedFiles.loraList = await sendWebSocketMessage({ type: 'API', method: 'getLoRAList', params: [SETTINGS.api_interface] });
        globalThis.cachedFiles.controlnetList = await sendWebSocketMessage({ type: 'API', method: 'getControlNetList', params: [SETTINGS.api_interface] });
        globalThis.cachedFiles.upscalerList = await sendWebSocketMessage({ type: 'API', method: 'getUpscalerList', params: [SETTINGS.api_interface] });
        globalThis.cachedFiles.aDetailerList = await sendWebSocketMessage({ type: 'API', method: 'getADetailerList', params: [SETTINGS.api_interface] });
        globalThis.cachedFiles.settingList = await sendWebSocketMessage({ type: 'API', method: 'updateSettingFiles' });
        globalThis.cachedFiles.imageTaggerModels = await sendWebSocketMessage({ type: 'API', method: 'getImageTaggerModels' });
        if (SETTINGS.api_interface === 'WebUI')
            await sendWebSocketMessage({ type: 'API', method: 'resetModelListsWebUI'});
    } else {
        await globalThis.api.updateModelList(args, unlockMutex);
        await globalThis.api.updateWildcards();
        await globalThis.api.tagReload();

        globalThis.cachedFiles.modelList = await globalThis.api.getModelList(SETTINGS.api_interface);
        globalThis.cachedFiles.modelListAll = await globalThis.api.getModelListAll(SETTINGS.api_interface);
        globalThis.cachedFiles.vaeList = await globalThis.api.getVAEList(SETTINGS.api_interface);
        globalThis.cachedFiles.diffusionList = await globalThis.api.getDiffusionModelList(SETTINGS.api_interface);
        globalThis.cachedFiles.textEncoderList = await globalThis.api.getTextEncoderList(SETTINGS.api_interface);
        globalThis.cachedFiles.loraList = await globalThis.api.getLoRAList(SETTINGS.api_interface);
        globalThis.cachedFiles.controlnetList = await globalThis.api.getControlNetList(SETTINGS.api_interface);
        globalThis.cachedFiles.upscalerList = await globalThis.api.getUpscalerList(SETTINGS.api_interface);
        globalThis.cachedFiles.aDetailerList = await globalThis.api.getADetailerList(SETTINGS.api_interface);
        globalThis.cachedFiles.settingList = await globalThis.api.updateSettingFiles();
        globalThis.cachedFiles.imageTaggerModels = await globalThis.api.getImageTaggerModels();
        if (SETTINGS.api_interface === 'WebUI') {
            await globalThis.api.resetModelListsWebUI();
        }
    }
        
    if (SETTINGS.api_interface === 'WebUI') {
        // reset few list for Forge Neo
        globalThis.cachedFiles.controlnetProcessorListWebUI = 'none';
        globalThis.cachedFiles.upscalerListWebUI = 'none';
        setADetailerModelList(globalThis.cachedFiles.aDetailerList, true);
    } else {
        setADetailerModelList(globalThis.cachedFiles.aDetailerList);
    }

    if (globalThis.globalSettings.api_model_type === 'Checkpoint') {
        globalThis.dropdownList.model.setValue(LANG.api_model_file_select, globalThis.cachedFiles.modelList);
        globalThis.dropdownList.model.updateDefaults(SETTINGS.api_model_file_select);
    } else {
        globalThis.dropdownList.model.setValue(LANG.api_model_file_select, globalThis.cachedFiles.diffusionList);
        globalThis.dropdownList.model.updateDefaults(SETTINGS.api_model_file_diffusion_select);
    }
    globalThis.dropdownList.vae_unet.setValue(LANG.api_difussion_vae_model, globalThis.cachedFiles.vaeList);
    globalThis.dropdownList.vae_sdxl.setValue(LANG.api_ckpt_vae_model, globalThis.cachedFiles.vaeList);
    globalThis.dropdownList.textencoder.setValue(LANG.api_text_encoder, globalThis.cachedFiles.textEncoderList);

    globalThis.dropdownList.settings.setValue('', globalThis.cachedFiles.settingList);
    globalThis.refiner.model.setValue(LANG.api_refiner_model, globalThis.cachedFiles.modelListAll);

    if(globalThis.collapsedTabs.modelSettings.getCollapsed() && unCollapseTab) {
        globalThis.collapsedTabs.modelSettings.setCollapsed(false);
    }
}

export function setupFuctionKeys() {
    const refreshButton = document.getElementById('global-refresh-toggle');
    if (!refreshButton) {
        console.error(CAT, '[setupFuctionKeys] Refresh button not found');
        return null;
    }

    // Refresh
    refreshButton.addEventListener('click', () => {
        location.reload(); 
    });

    document.addEventListener('keydown', (event) => {
        // Refresh
        if (event.key === 'F5') {
            event.preventDefault(); 
            location.reload(); 
            return;
        }
    });

    return refreshButton;
}

function getHotkeyLanguage() {
    return globalThis.cachedFiles?.language?.[globalThis.globalSettings?.language] || {};
}

function setLabeledHint(key, text) {
    const el = document.querySelector(`[data-settings-hint="${key}"]`);
    if (el) {
        el.textContent = text ?? '';
    }
}

function refreshSettingsLabeledHints() {
    const LANG = getHotkeyLanguage();
    setLabeledHint('backend_log', LANG.backend_log_hint);
    setLabeledHint('backend_log_copy', LANG.backend_log_copy_hint);
}

export function refreshFavoriteHotkeyButtons() {
    refreshSettingsLabeledHints();
}

export function doSwap(rightToLeft) {
    const left = document.getElementById('left');
    const right = document.getElementById('right');

    document.body.classList.toggle('right-to-left', Boolean(rightToLeft));

    if (rightToLeft) {
        right.before(left);
        left.style.marginLeft = '10px';
        left.style.marginRight = '5px';
        right.style.marginLeft = '5px';
        right.style.marginRight = '10px';
    } else {
        left.before(right);
        left.style.marginLeft = '5px';
        left.style.marginRight = '10px';
        right.style.marginLeft = '10px';
        right.style.marginRight = '5px';
    }

    if (typeof globalThis.mainGallery?.updateMetaButtonsLayout === 'function') {
        globalThis.mainGallery.updateMetaButtonsLayout();
    }
}

export function setupSwapToggle(){
    const swapButton = document.getElementById('global-settings-swap-layout-toggle');
    if (!swapButton) {
        console.error(CAT, '[setupSwapToggle] Swap button not found');
        return null;
    }
    
    swapButton.addEventListener('click', () => {
        globalThis.globalSettings.rightToleft = !globalThis.globalSettings.rightToleft;
        doSwap(globalThis.globalSettings.rightToleft);
    });    

    return swapButton;
}

