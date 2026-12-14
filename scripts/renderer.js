import { updateLanguage, updateSettings, applyWsServiceSettings, applyWsServiceLock, applySaacReadonlyUi, syncSkipDoubleLayerInput } from './renderer/language.js';
import { setupGallery, GRID_SIZE_MIN, GRID_SIZE_MAX, GRID_SIZE_STEP, GRID_SIZE_DEFAULT } from './renderer/customGallery.js';
import { setupThumbOverlay, setupThumb } from './renderer/customThumbGallery.js';
import { setupSuggestionSystem } from './renderer/prompt/tagAutoComplete.js';
import { setupPromptTagStylesSettings } from './renderer/prompt/promptTagMode.js';
import {
    DEFAULT_PROMPT_TEXT_COLORS_DARK,
    DEFAULT_PROMPT_TEXT_COLORS_LIGHT,
} from './renderer/prompt/promptTagStylesShared.js';
import { setupPromptPinnedTagBars } from './renderer/components/myPromptPinnedTagBar.js';
import { normalizePromptPinnedTags } from './renderer/prompt/promptPinnedTags.js';
import { setupButtonOverlay, customCommonOverlay } from './renderer/customOverlay.js';
import { myCharacterList, myRegionalCharacterList, myLanguageList, mySimpleList } from './renderer/components/myDropdown.js';
import { setupViewTagBar } from './renderer/components/myViewTagBar.js';
import { setupCharacterChipBar } from './renderer/components/characterChipBar.js';
import { installCharacterSlotStore } from './renderer/prompt/characterSlots.js';
import { applyOcCatalog } from './renderer/prompt/ocUser.js';
import { callback_mySettingList, callback_api_model_select, callback_api_model_type, callback_api_interface, callback_forge_fp16_switch, notifySageFp16Cast, 
    callback_generate_start, callback_generate_skip, callback_generate_skip_current, callback_generate_cancel,
    callback_regional_condition, callback_controlnet, callback_adetailer, callback_queue_autostart, refreshCharacterThumbs,
    callback_thumb_select, callback_ptompt_textbox_autoresize, callback_ptompt_textbox_alias_convert, callback_ptompt_textbox_fontsize
 } from './renderer/callbacks.js';
import { setupSlider } from './renderer/components/mySlider.js';
import { setupCheckbox } from './renderer/components/myCheckbox.js';
import { setupButtons, setupSplitButton, createSplitMenuApi, toggleButtons, showCancelButtons } from './renderer/components/myButtons.js';
import { setupCollapsed, setupSaveSettingsToggle, setupDeleteSettingsToggle, setupModelReloadToggle, 
    setupFuctionKeys, setupSwapToggle, reloadFiles, doSwap } from './renderer/components/myCollapsed.js';
import { setupTextbox, setupInfoBox } from './renderer/components/myTextbox.js';
import { setupFullPromptPreview } from './renderer/prompt/fullPromptPreview.js';
import { setupAspectRatioLock } from './renderer/aspectRatioLock.js';
import { from_main_updateGallery, from_main_updatePreview, from_main_customOverlayProgress } from './renderer/generate_backend.js';
import { setupLoRA } from './renderer/slots/myLoRASlot.js';
import { setupControlNet } from './renderer/slots/myControlNetSlot.js';
import { setupJsonSlot } from './renderer/slots/myJsonSlot.js';
import { setupADetailer } from './renderer/slots/myADetailerSlot.js';
import { setupQueue } from './renderer/slots/myQueueSlot.js';
import { setBlur, setNormal, showDialog } from './renderer/components/myDialog.js';
import { sendWebSocketMessage } from './webserver/front/wsRequest.js';
import { setupImageUploadOverlay } from './renderer/imageInfo.js';
import { setupThemeToggle } from './renderer/theme.js';
import { setupRightClickMenu, addSpellCheckSuggestions } from './renderer/components/myRightClickMenu.js';
import { extractHostPort, hashHiresSubmit, rememberHiresSubmit, hasActiveAdSlots } from './renderer/generate.js';
import {
    getStoredImageSRMode,
    unwrapUiValue,
    imagesrModeLabels,
    imagesrModeKeyFromLabel,
    imagesrModeLabelFromKey,
    syncHifixImagesrUi,
} from './renderer/tools/hifixImagesrUi.js';
import { runImageSRDirectFromImage } from './renderer/tools/imagesrDirect.js';
import { CLIP_TYPE, CLIP_DEVICE, DIFFUSION_DTYPE, FORGE_UNET_STORAGE_AUTOMATIC, SAMPLER_COMFYUI, SCHEDULER_COMFYUI, SAMPLER_WEBUI, SCHEDULER_WEBUI } from './types.js';
import { normalizeDiffusionDtype, normalizeForgeStorageDtype, normalizeOverrideVaeMode, OVERRIDE_VAE_MODES } from './main/sageFp16Switch.js';
import { flushSlots } from './renderer/slots/slotsManager.js';
import { hiresCalculate } from './renderer/tools/hiresCalculation.js';
import { set_prompt_textBox_Heights } from './renderer/components/componentsManager.js';
import { resetAutoRetry } from './renderer/tools/autoRetry.js';
import { setupUiLayout } from './renderer/uiLayout.js';
import { setupBounding } from './renderer/bounding.js';
import { flushAiPromptNotice, setupAiPromptPanel, setAllAiTemplateModels } from './renderer/aiPromptPanel.js';

function afterDOMinit() {
    (async () => {
        const version = await globalThis.api.getAppVersion();
        document.title = `Character Select SAA ${version}`;

        console.log("Script loaded, attempting initial setup");

        setBlur();
        await init();
        globalThis.okm.setup_mainGallery_appendImageData(from_main_updateGallery);
        globalThis.okm.setup_customOverlay_updatePreview(from_main_updatePreview);
        globalThis.okm.setup_customOverlay_progressBar(from_main_customOverlayProgress);
        globalThis.okm.setup_rightClickMenu_spellCheck(addSpellCheckSuggestions);
        globalThis.okm.setup_confirmQuitSaac?.(confirmQuitSaacClients);
        if (globalThis.initialized) {
            setNormal();

            if(version.includes('zoom')) {
                const SETTINGS = globalThis.globalSettings;
                const FILES = globalThis.cachedFiles;
                const LANG = FILES.language[SETTINGS.language];
                globalThis.overlay.custom.createErrorOverlay(LANG.system_zoom_mode, LANG.system_zoom_mode);
            }
        }
    })().catch((e) => {
        console.log('SAAC may load this script and get error with undefined api\nDo nothing here:');
        console.log(e);
    });
}

export async function setupHeader(SETTINGS, FILES, LANG){
    globalThis.dropdownList = {
        languageList: myLanguageList(FILES.language),            
        model: mySimpleList('model-select', LANG.api_model_file_select, FILES.modelList, 
            callback_api_model_select, 50),
        model_type: mySimpleList('model-type', LANG.api_model_type, ['Checkpoint', 'Diffusion'],
            callback_api_model_type, 5, false, false),

        vae_unet: mySimpleList('vae-unet', LANG.api_difussion_vae_model, FILES.vaeList,
            (index, value) => { globalThis.globalSettings.api_vae_unet_model = value; }, 20, true, true),
        vae_sdxl: mySimpleList('vae-sdxl', LANG.api_ckpt_vae_model, FILES.vaeList,
            (index, value) => { globalThis.globalSettings.api_vae_sdxl_model = value; }, 20, true, true),
        vae_sdxl_override: setupCheckbox('vae-override', LANG.api_vae_sdxl_override, SETTINGS.api_vae_sdxl_override, true,
            (value) => { globalThis.globalSettings.api_vae_sdxl_override = value; }),

        diffusion_model_weight_dtype: mySimpleList('diffusion-model-weight-dtype', LANG.api_diffusion_model_weight_dtype,
            DIFFUSION_DTYPE,
            (index, value) => {
                const settings = globalThis.globalSettings;
                if (settings.api_interface === 'WebUI') {
                    const locked = settings.api_forge_compute_fp16 || settings.api_forge_sage_fp16_cast;
                    const picked = normalizeForgeStorageDtype(value);
                    settings.api_forge_unet_storage_dtype = locked ? FORGE_UNET_STORAGE_AUTOMATIC : picked;
                    if (locked && picked !== FORGE_UNET_STORAGE_AUTOMATIC) {
                        globalThis.dropdownList.diffusion_model_weight_dtype.updateDefaults(FORGE_UNET_STORAGE_AUTOMATIC);
                    }
                    return;
                }
                const dtype = normalizeDiffusionDtype(value);
                settings.api_model_file_diffusion_weight_dtype = dtype;
                notifySageFp16Cast(dtype);
            }, 8, false, true),
        forge_compute_fp16: setupCheckbox('forge-compute-fp16', LANG.api_forge_compute_fp16, SETTINGS.api_forge_compute_fp16 === true, true,
            (value) => { callback_forge_fp16_switch('compute', value); }),
        forge_sage_fp16_cast: setupCheckbox('forge-sage-fp16-cast', LANG.api_forge_sage_fp16_cast, SETTINGS.api_forge_sage_fp16_cast === true, true,
            (value) => { callback_forge_fp16_switch('sage', value); }),
        forge_override_vae: setupCheckbox('forge-override-vae', LANG.api_forge_override_vae, SETTINGS.api_forge_override_vae === true, true,
            (value) => { callback_forge_fp16_switch('override_vae', value); }),
        forge_override_vae_mode: mySimpleList('forge-override-vae-mode', LANG.api_forge_override_vae_mode || 'VAE Mode',
            OVERRIDE_VAE_MODES.slice(),
            (index, value) => {
                globalThis.globalSettings.api_forge_override_vae_mode = normalizeOverrideVaeMode(value);
            }, 5, false, true),

        textencoder: mySimpleList('text-encoder', LANG.api_text_encoder, FILES.textEncoderList,
            (index, value) => { globalThis.globalSettings.api_model_file_text_encoder = value; }, 20, true, true),
        textencoder_type: mySimpleList('text-encoder-type', LANG.api_text_encoder_type,
            CLIP_TYPE,
            (index, value) => { globalThis.globalSettings.api_model_file_text_encoder_type = value; }, 10, false, true),
        textencoder_device: mySimpleList('text-encoder-device', LANG.api_text_encoder_device,
            CLIP_DEVICE,
            (index, value) => { globalThis.globalSettings.api_model_file_text_encoder_device = value; }, 5, false, true),

        vpred:  mySimpleList('model-vpred', LANG.vpred, [LANG.vpred_auto, LANG.vpred_on, LANG.vpred_on_zsnr, LANG.vpred_off], 
            (index, value) => { globalThis.globalSettings.api_model_file_vpred = value; }, 5, false, true),
        settings: mySimpleList('settings-select', LANG.title_settings_load, FILES.settingList, callback_mySettingList),

        thumb_select: mySimpleList('thumb-select', LANG.thumb_select, SETTINGS.thumb_select_list,
            callback_thumb_select, 5, false, true)
    }
    globalThis.dropdownList.languageList.updateDefaults(LANG.language);
    globalThis.dropdownList.vpred.updateDefaults(SETTINGS.api_model_file_vpred);
    const overrideVaeMode = normalizeOverrideVaeMode(SETTINGS.api_forge_override_vae_mode);
    SETTINGS.api_forge_override_vae_mode = overrideVaeMode;
    globalThis.dropdownList.forge_override_vae_mode.updateDefaults(overrideVaeMode);
    const overrideVaeModeHost = document.querySelector('.forge-override-vae-mode');
    if (overrideVaeModeHost) overrideVaeModeHost.hidden = SETTINGS.api_forge_override_vae !== true;

    globalThis.skipLayer = {
        double_layers: setupTextbox('skip-double-layers', LANG.skip_double_layers, {
            value: SETTINGS.skip_double_layers ?? '',
            maxLines: 1,
        }, true, (value) => { globalThis.globalSettings.skip_double_layers = value; }),
        single_layers: setupTextbox('skip-single-layers', LANG.skip_single_layers, {
            value: SETTINGS.skip_single_layers ?? '22',
            maxLines: 1,
        }, true, (value) => { globalThis.globalSettings.skip_single_layers = value; }),
        start_percent: setupSlider('skip-start-percent', LANG.skip_start_percent,
            { min: 0, max: 1, step: 0.01, defaultValue: SETTINGS.skip_start_percent ?? 0 },
            (value) => { globalThis.globalSettings.skip_start_percent = value; }),
        end_percent: setupSlider('skip-end-percent', LANG.skip_end_percent,
            { min: 0, max: 1, step: 0.01, defaultValue: SETTINGS.skip_end_percent ?? 1 },
            (value) => { globalThis.globalSettings.skip_end_percent = value; }),
    };
    syncSkipDoubleLayerInput();

    // Setup Header button
    globalThis.headerIcon = {
        save: await setupSaveSettingsToggle(),
        delete: await setupDeleteSettingsToggle(),
        reload: await setupModelReloadToggle(),
        refresh: setupFuctionKeys(),
        swap: setupSwapToggle(),
        theme: setupThemeToggle()
    }        

    // Character and OC List
    globalThis.characterList = myCharacterList('dropdown-character', FILES.characterList, FILES.ocList);
    globalThis.characterListRegional = myRegionalCharacterList('dropdown-character-regional', FILES.characterList, FILES.ocList);    
    console.log('Thumbnail files loaded successfully.', FILES.characterListArray.length, 'characters available.');
}

export async function setupLeftRight(SETTINGS, FILES, LANG) {
    // Init Left
    setupGallery('gallery-main-main');        
    globalThis.infoBox = {
        image: setupInfoBox('image-infobox-main', LANG.output_info, '', true, 320),            
    }

    // Init Right
    setupThumb('gallery-thumb-main');
    setupThumbOverlay();
    globalThis.imageInfo = setupImageUploadOverlay();

    globalThis.collapsedTabs = {
        infoBox: setupCollapsed('image-infobox', false),
        gallery: setupCollapsed('gallery-main', false),
        thumb: setupCollapsed('gallery-thumb', true),
        hires: setupCollapsed('highres-fix', true),
        refiner: setupCollapsed('refiner', true),
        controlnet: setupCollapsed('controlnet', true),
        modelSettings: setupCollapsed('model-settings', true),
        lora: setupCollapsed('add-lora', true),
        settings: setupCollapsed('system-settings', true),
        regional: setupCollapsed('regional-condition', true),
        bounding: setupCollapsed('bounding', true),
        jsonlist: setupCollapsed('jsonlist', true),
        aDetailer: setupCollapsed('adetailer', true),
        queueManager: setupCollapsed('queue', false),
        aiPrompt: setupCollapsed('ai-prompt', false),
    }
    globalThis.bounding = setupBounding();

    await setupUiLayout();
}

async function runGalleryImageSRDirect(scale) {
    const seed = globalThis.mainGallery?.getHiresTargetSeed?.();
    if (seed === null || seed === undefined) return;
    const imageData = globalThis.mainGallery?.getDisplayedImage?.();
    if (!imageData) return;
    await runImageSRDirectFromImage({ imageData, scale, seed });
}

export async function createGenerate(SETTINGS, FILES, LANG) {
    console.log('Creating globalThis.generate');
    globalThis.generate = {
        skipClicked: false,
        skipCurrentClicked: false,
        cancelClicked: false,
        lastHiresHash: null,
        nowAPI: 'none',
        lastPos: 'solo, masterpiece, best quality, amazing quality',
        lastPosColored: 'solo, masterpiece, best quality, amazing quality',
        lastNeg: 'bad quality,worst quality,worst detail,sketch',
        loadingMessage: null,

        regionalCondition: setupCheckbox('regional-condition-trigger', LANG.regional_condition, SETTINGS.regional_condition, true, (value) => { callback_regional_condition(value); }),
        scrollToLatest: setupCheckbox('gallery-main-latest', LANG.scroll_to_last, SETTINGS.scroll_to_last, true, (value) => { globalThis.globalSettings.scroll_to_last = value; }),
        gridSize: setupSlider('gallery-grid-size', LANG.gallery_grid_size_hint,
            {min: GRID_SIZE_MIN, max: GRID_SIZE_MAX, step: GRID_SIZE_STEP, defaultValue: SETTINGS.gallery_grid_size ?? GRID_SIZE_DEFAULT, tooltipValue: true},
            (value) => { globalThis.mainGallery.applyGridSize?.(value); }, true),

        seed: setupSlider('generate-random-seed', LANG.random_seed, {min:-1, max:4294967295, step:1, defaultValue:SETTINGS.random_seed, fullGradient: true}, (value) =>{globalThis.globalSettings.random_seed = value;}),
        cfg: setupSlider('generate-cfg', LANG.cfg, {min:0, max:20, step:0.01, defaultValue:SETTINGS.cfg}, (value) =>{globalThis.globalSettings.cfg = value;}),
        step: setupSlider('generate-step', LANG.step, {min:1, max:100, step:1, defaultValue:SETTINGS.step}, (value) =>{globalThis.globalSettings.step = value;}),
        aspectLock: setupAspectRatioLock('generate-aspect-lock', LANG.api_image_aspect_lock),
        width: setupSlider('generate-width', LANG.width, {min:512, max:4096, step:8, defaultValue:SETTINGS.width}, (value) =>{ globalThis.generate.aspectLock.onWidthChange(value); }),
        height: setupSlider('generate-height', LANG.height, {min:512, max:4096, step:8, defaultValue:SETTINGS.height}, (value) =>{ globalThis.generate.aspectLock.onHeightChange(value); }),
        batch: setupSlider('generate-batch', LANG.batch, {min:1, max:2038, step:1, defaultValue:SETTINGS.batch}, (value) =>{globalThis.globalSettings.batch = value;}),
        hifix: setupCheckbox('generate-hires-fix', LANG.api_hf_enable, SETTINGS.api_hf_enable, true, (value) => { globalThis.globalSettings.api_hf_enable = value; globalThis.generate.hifix_dummy.setValue(value);}),
        hifix_dummy: setupCheckbox('generate-hires-fix-dummy', LANG.api_hf_enable, SETTINGS.api_hf_enable, true, (value) => { globalThis.globalSettings.api_hf_enable = value; globalThis.generate.hifix.setValue(value);}),
        refiner: setupCheckbox('generate-refiner', LANG.api_refiner_enable, SETTINGS.api_refiner_enable, true, (value) => { globalThis.globalSettings.api_refiner_enable = value; globalThis.generate.refiner_dummy.setValue(value);}),
        refiner_dummy: setupCheckbox('generate-refiner-dummy', LANG.api_refiner_enable, SETTINGS.api_refiner_enable, true, (value) => { globalThis.globalSettings.api_refiner_enable = value; globalThis.generate.refiner.setValue(value);}),
        controlnet: setupCheckbox('generate-controlnet', LANG.api_controlnet_enable, SETTINGS.api_controlnet_enable, true, callback_controlnet),
        adetailer: setupCheckbox('generate-adetailer', LANG.api_adetailer_enable, SETTINGS.api_adetailer_enable, true, callback_adetailer),
        boundingEnable: setupCheckbox('bounding-enable', LANG.bounding_enable, SETTINGS.bounding_enable, true, (value) => {
            globalThis.globalSettings.bounding_enable = value;
            globalThis.bounding?.invalidatePreview?.();
        }),

        landscape: setupCheckbox('generate-landscape', LANG.api_image_landscape, SETTINGS.api_image_landscape, true, (value) =>{globalThis.globalSettings.api_image_landscape = value; globalThis.generate.aspectLock?.onLandscapeChange?.(); hiresCalculate(); globalThis.bounding?.syncCanvas(); globalThis.bounding?.invalidatePreview?.(); }),
        tag_assist: setupCheckbox('generate-tag-assist', LANG.tag_assist, SETTINGS.tag_assist, true, (value) =>{ globalThis.globalSettings.tag_assist = value; }),
        wildcard_random: setupCheckbox('generate-wildcard-random', LANG.wildcard_random, SETTINGS.wildcard_random, true, (value) =>{ globalThis.globalSettings.wildcard_random = value; }),
        sampler: mySimpleList('generate-sampler', LANG.api_model_sampler, ['Auto'], (index, value) =>{ globalThis.globalSettings.api_model_sampler = value; }, 20, false, false),
        scheduler: mySimpleList('generate-scheduler', LANG.api_model_scheduler, ['Auto'], (index, value) =>{ globalThis.globalSettings.api_model_scheduler = value; }, 20, false, false),

        generate_single: setupButtons('generate-button-single', LANG.run_button, {
                defaultColor: 'rgb(234,88,12)',
                hoverColor: 'rgb(194,65,12)',
                disabledColor: 'rgb(136, 121, 115)',
                width: '100%',
                height: '100%',
                hidden: false,
                clickable: true              
            }, async () =>{
                await callback_generate_start('normal', {loops:1, runSame:false});
            }),
        generate_batch: setupSplitButton('generate-button-batch', LANG.run_batch_button, {
                defaultColor: 'rgb(185,28,28)',
                hoverColor: 'rgb(153,27,27)',
                disabledColor: 'rgb(134, 103, 103)',
                height: '100%',
                hidden: false,
                clickable: true,
                title: LANG.run_random_button
            }, async () =>{
                await callback_generate_start('normal', {loops:globalThis.generate.batch.getValue(), runSame:false});
            }, [{
                text: LANG.run_same_button,
                callback: async () => {
                    await callback_generate_start('normal', {loops:globalThis.generate.batch.getValue(), runSame:true});
                }
            }]),
        generate_hires: setupSplitButton('generate-button-hires', LANG.run_hires_button, {
                defaultColor: 'rgb(52, 112, 186)',
                hoverColor: 'rgb(37, 90, 155)',
                disabledColor: 'rgb(120, 138, 168)',
                width: '100%',
                height: '100%',
                hidden: false,
                clickable: false,
                title: LANG.run_hires_button_empty,
                onBeforeOpenMenu: () => {
                    globalThis.generate.generate_hires?.syncFromGallery?.();
                }
            }, async () =>{
                const seed = globalThis.mainGallery?.getHiresTargetSeed?.();
                if (seed === null || seed === undefined) return;
                const hash = hashHiresSubmit(seed);
                if (!rememberHiresSubmit(hash)) return;
                const apiInterface = globalThis.generate?.api_interface?.getValue?.();
                const imageData = globalThis.mainGallery?.getDisplayedImage?.();
                const imagesrDirect = getStoredImageSRMode() === 'imagesr_replace';
                if (apiInterface === 'ComfyUI' || (apiInterface === 'WebUI' && imagesrDirect)) {
                    if (!imageData) return;
                    await callback_generate_start('normal', {
                        loops: 1,
                        runSame: false,
                        hiresFromImage: true,
                        seedOverride: seed,
                        imageData,
                    });
                    return;
                }
                await callback_generate_start('normal', {loops:1, runSame:false, hiresOneShot:true, seedOverride: seed});
            }, [{
                text: LANG.run_hires_imagesr_2x_button || 'ImageSR 2×',
                title: LANG.run_hires_imagesr_2x_button_tip || '',
                clickable: false,
                callback: async () => {
                    await runGalleryImageSRDirect(2);
                }
            }, {
                text: LANG.run_hires_imagesr_4x_button || 'ImageSR 4×',
                title: LANG.run_hires_imagesr_4x_button_tip || '',
                clickable: false,
                callback: async () => {
                    await runGalleryImageSRDirect(4);
                }
            }, {
                text: LANG.run_adetailer_button || 'ADetailer',
                title: LANG.run_adetailer_button_tip || '',
                clickable: false,
                callback: async () => {
                    const seed = globalThis.mainGallery?.getHiresTargetSeed?.();
                    if (seed === null || seed === undefined) return;
                    const apiInterface = globalThis.generate?.api_interface?.getValue?.();
                    if (apiInterface !== 'ComfyUI') return;
                    if (!hasActiveAdSlots()) return;
                    const imageData = globalThis.mainGallery?.getDisplayedImage?.();
                    if (!imageData) return;
                    const hash = hashHiresSubmit(`ad:${seed}`);
                    if (!rememberHiresSubmit(hash)) return;
                    await callback_generate_start('normal', {
                        loops: 1,
                        runSame: false,
                        adFromImage: true,
                        seedOverride: seed,
                        imageData,
                    });
                }
            }]),
        generate_skip_current: setupSplitButton('generate-button-skip-current', LANG.run_skip_current_button, {
                defaultColor: 'rgb(82,82,91)',
                hoverColor: 'rgb(63,63,70)',
                disabledColor: 'rgb(175, 175, 182)',
                height: '100%',
                hidden: false,
                clickable: true,
                title: LANG.run_skip_current_button
            }, async () =>{
                await callback_generate_skip_current();
            }, [{
                text: LANG.run_cancel_button,
                destructive: true,
                callback: async () => {
                    await callback_generate_cancel();
                }
            }, {
                text: LANG.run_skip_button,
                callback: async () => {
                    await callback_generate_skip();
                }
            }]),
        api_interface: mySimpleList('system-settings-api-interface', LANG.api_interface, ['None', 'ComfyUI', 'WebUI'], callback_api_interface, 5, false, true),
        api_address: setupTextbox('system-settings-api-address', LANG.api_addr, {
            value: SETTINGS.api_addr,
            maxLines: 1
            }, true, (value) => { globalThis.globalSettings.api_addr = value; }),
        api_preview_refresh_time: setupSlider('system-settings-api-refresh-rate', 
            LANG.api_preview_refresh_time, {min:0, max:5, step:1, defaultValue:SETTINGS.api_preview_refresh_time}, 
            (value) => { globalThis.globalSettings.api_preview_refresh_time = value; }),
        
        model_filter:setupCheckbox('system-settings-api-fliter', LANG.model_filter, SETTINGS.model_filter,
            false, (value) => {
            globalThis.globalSettings.model_filter = value;
        }),
        model_filter_keyword:setupTextbox('system-settings-api-fliter-list', LANG.model_filter_keyword, {
            value: SETTINGS.model_filter_keyword,
            maxLines: 1
            }, true, (value) => {
            globalThis.globalSettings.model_filter_keyword = value;
        }),
        model_filter_keyword_diffusion:setupTextbox('system-settings-api-fliter-diffusion-list', LANG.model_filter_keyword_diffusion, {
            value: SETTINGS.model_filter_keyword_diffusion,
            maxLines: 1
            }, true, (value) => {
            globalThis.globalSettings.model_filter_keyword_diffusion = value;
        }),
        search_modelinsubfolder:setupCheckbox('system-settings-api-subfolder', LANG.search_modelinsubfolder, SETTINGS.search_modelinsubfolder,
            false, (value) => {
            globalThis.globalSettings.search_modelinsubfolder = value;
        }),

        model_path_comfyui:setupTextbox('system-settings-api-comfyui', LANG.model_path_comfyui, {
            value: SETTINGS.model_path_comfyui,
            maxLines: 1
            }, true, (value) => { globalThis.globalSettings.model_path_comfyui = value; }),
        model_path_webui:setupTextbox('system-settings-api-webui', LANG.model_path_webui, {
            value: SETTINGS.model_path_webui,
            maxLines: 1
            }, true, (value) => { globalThis.globalSettings.model_path_webui = value; }),
        image_save_path_comfyui:setupTextbox('system-settings-api-comfyui-image-save-path', LANG.image_save_path_comfyui, {
            value: SETTINGS.image_save_path_comfyui,
            defaultTextColor: 'MediumSeaGreen',
            maxLines: 1
            }, true, (value) => { globalThis.globalSettings.image_save_path_comfyui = value; }),
        image_save_path_webui:setupTextbox('system-settings-api-webui-image-save-path', LANG.image_save_path_webui, {
            value: SETTINGS.image_save_path_webui,
            defaultTextColor: 'MediumSeaGreen',
            maxLines: 1
            }, true, (value) => { globalThis.globalSettings.image_save_path_webui = value;}),
        image_save_embed_character_name:setupCheckbox('system-settings-api-embed_character_name', LANG.image_save_embed_character_name, 
            SETTINGS.image_save_embed_character_name, false, (value) => {
                globalThis.globalSettings.image_save_embed_character_name = value;
        }),

        webui_auth: setupTextbox('system-settings-api-webui-auth', 'API Key', {
            value: SETTINGS.remote_ai_webui_auth,
            defaultTextColor: 'MediumAquaMarine',
            maxLines: 1
            }, true, (value) => { globalThis.globalSettings.remote_ai_webui_auth = value;}, true),  
        webui_auth_enable: mySimpleList('system-settings-api-webui-auth-enable', LANG.remote_ai_webui_auth_enable, ['OFF', 'ON'], 
            (value) => {globalThis.globalSettings.remote_ai_webui_auth_enable = value; }, 5, false, true),

        busy_retry_seconds: setupSlider('system-settings-busy-retry-seconds', LANG.busy_retry_seconds, {min:5, max:120, step:5, defaultValue:SETTINGS.busy_retry_seconds},
            (value) => { globalThis.globalSettings.busy_retry_seconds = value; resetAutoRetry(value, globalThis.globalSettings.busy_retry_counts); }),
        busy_retry_counts: setupSlider('system-settings-busy-retry-counts', LANG.busy_retry_counts, {min:0, max:10, step:1, defaultValue:SETTINGS.busy_retry_counts},
            (value) => { globalThis.globalSettings.busy_retry_counts = value; resetAutoRetry(globalThis.globalSettings.busy_retry_seconds, value); }),

        ws_service: setupCheckbox('system-settings-saac-enable', LANG.saac_enable, SETTINGS.ws_service, true, callback_ws_service),
        ws_addr: setupTextbox('system-settings-saac-addr', LANG.saac_addr, {
            value: SETTINGS.ws_addr,
            maxLines: 1
            }, true, (value) => {
                if (globalThis.wsServiceRuntime?.running) return;
                globalThis.globalSettings.ws_addr = value;
            }),
        ws_port: setupTextbox('system-settings-saac-port', LANG.saac_port, {
            value: String(SETTINGS.ws_port),
            maxLines: 1
            }, true, (value) => {
                if (globalThis.wsServiceRuntime?.running) return;
                const port = Number(value);
                globalThis.globalSettings.ws_port = Number.isInteger(port) ? port : value;
            }, false, true),
        ws_saac_readonly: setupCheckbox('system-settings-saac-readonly', LANG.saac_readonly, SETTINGS.ws_saac_readonly !== false, true, (value) => {
            if (globalThis.inBrowser) {
                return;
            }
            globalThis.globalSettings.ws_saac_readonly = value;
            void globalThis.api?.setSaacReadonly?.(value);
        }),
        backend_log: setupButtons('system-settings-backend-log', LANG.backend_log, {
            defaultColor: 'rgb(71, 85, 105)',
            hoverColor: 'rgb(51, 65, 85)',
            disabledColor: 'rgb(136, 121, 115)',
            width: '100%',
            height: '32px',
            hidden: false,
            clickable: true
        }, async () => {
            await showBackendLogOverlay();
        }),
        backend_log_copy: setupButtons('system-settings-backend-log-copy', LANG.backend_log_copy, {
            defaultColor: 'rgb(47, 111, 93)',
            hoverColor: 'rgb(32, 84, 70)',
            disabledColor: 'rgb(136, 121, 115)',
            width: '100%',
            height: '32px',
            hidden: false,
            clickable: true
        }, async () => {
            await copyBackendLog();
        }),
        queueAutostart:setupCheckbox('queue-autostart-generate', LANG.generate_auto_start, SETTINGS.generate_auto_start,
            true, async (value) => {
                await callback_queue_autostart(value, false);
        }),
        queueAutostart_dummy:setupCheckbox('queue-autostart-generate-dummy', LANG.generate_auto_start, SETTINGS.generate_auto_start,
            true, async (value) => {
                await callback_queue_autostart(value, true);
        }),
    };

    globalThis.generate.generate_same = createSplitMenuApi(globalThis.generate.generate_batch, 0);
    globalThis.generate.generate_cancel = createSplitMenuApi(globalThis.generate.generate_skip_current, 0);
    globalThis.generate.generate_skip = createSplitMenuApi(globalThis.generate.generate_skip_current, 1);
    globalThis.generate.generate_hires_imagesr_2x = createSplitMenuApi(globalThis.generate.generate_hires, 0);
    globalThis.generate.generate_hires_imagesr_4x = createSplitMenuApi(globalThis.generate.generate_hires, 1);
    globalThis.generate.generate_adetailer = createSplitMenuApi(globalThis.generate.generate_hires, 2);

    globalThis.generate.generate_hires.syncFromGallery = function () {
        const seed = globalThis.mainGallery?.getHiresTargetSeed?.();
        const hasImage = seed !== null && seed !== undefined;
        const files = globalThis.cachedFiles;
        const lang = files?.language?.[globalThis.globalSettings.language] || LANG;
        const apiInterface = globalThis.generate?.api_interface?.getValue?.() || globalThis.globalSettings.api_interface;
        const adReady = apiInterface === 'ComfyUI' && hasActiveAdSlots();
        const imagesrApi = apiInterface === 'ComfyUI' || apiInterface === 'WebUI';
        const imagesrReady = imagesrApi && hasImage;
        const showChevron = hasImage && (adReady || imagesrApi);
        globalThis.generate.generate_hires.setClickable(hasImage);
        globalThis.generate.generate_hires.setTooltip(hasImage ? lang.run_hires_button_tip : lang.run_hires_button_empty);
        globalThis.generate.generate_hires.setChevronVisibility?.(showChevron);
        globalThis.generate.generate_adetailer?.setTitle?.(lang.run_adetailer_button || 'ADetailer');
        globalThis.generate.generate_adetailer?.setClickable?.(adReady && hasImage);
        let adTooltip = lang.run_adetailer_button_empty;
        if (!adReady) {
            adTooltip = lang.run_adetailer_button_unavailable || '';
        } else if (hasImage) {
            adTooltip = lang.run_adetailer_button_tip;
        }
        globalThis.generate.generate_adetailer?.setTooltip?.(adTooltip);
        globalThis.generate.generate_hires_imagesr_2x?.setTitle?.(lang.run_hires_imagesr_2x_button || 'ImageSR 2×');
        globalThis.generate.generate_hires_imagesr_4x?.setTitle?.(lang.run_hires_imagesr_4x_button || 'ImageSR 4×');
        globalThis.generate.generate_hires_imagesr_2x?.setClickable?.(imagesrReady);
        globalThis.generate.generate_hires_imagesr_4x?.setClickable?.(imagesrReady);
        const sr2Tip = imagesrReady
            ? (lang.run_hires_imagesr_2x_button_tip || '')
            : (lang.run_hires_imagesr_quick_unavailable || '');
        const sr4Tip = imagesrReady
            ? (lang.run_hires_imagesr_4x_button_tip || '')
            : (lang.run_hires_imagesr_quick_unavailable || '');
        globalThis.generate.generate_hires_imagesr_2x?.setTooltip?.(sr2Tip);
        globalThis.generate.generate_hires_imagesr_4x?.setTooltip?.(sr4Tip);
    };
    globalThis.generate.generate_hires.syncFromGallery();

    const saacRow = document.querySelector('.system-settings-main-saac');
    if (globalThis.inBrowser) {
        if (saacRow) {
            saacRow.style.display = 'none';
        }
        globalThis.wsServiceRuntime = { running: false };
        applySaacReadonlyUi();
    } else {
        globalThis.wsServiceRuntime = await globalThis.api.getWsServiceStatus();
        applyWsServiceSettings();
        applySaacReadonlyUi();
    }

    globalThis.generate.aspectLock?.restoreFromSettings?.(SETTINGS);
    setupPromptTagStylesSettings();
}

export async function createPrompt(SETTINGS, FILES, LANG) {
    console.log('Creating globalThis.prompt');
    const textColors = SETTINGS.css_style === 'light'
        ? DEFAULT_PROMPT_TEXT_COLORS_LIGHT
        : DEFAULT_PROMPT_TEXT_COLORS_DARK;
    globalThis.prompt = {
        common: setupTextbox('prompt-common', LANG.custom_prompt, {
            value: SETTINGS.custom_prompt,
            defaultTextColor: textColors.common,
            minLines: 3,
            maxLines: 50,
            shrinkToContent: true
            }, false, (value) => { globalThis.globalSettings.custom_prompt = value; }),
        positive: setupTextbox('prompt-positive', LANG.api_prompt, {
            value: SETTINGS.api_prompt,
            defaultTextColor: textColors.positive,
            minLines: 3,
            maxLines: 50,
            shrinkToContent: true
            }, false, (value) => { globalThis.globalSettings.api_prompt = value; }),
        positive_right: setupTextbox('prompt-positive-right', LANG.api_prompt, {    //Regional Condition
            value: SETTINGS.api_prompt_right,
            defaultTextColor: textColors.positive_right,
            minLines: 3,
            maxLines: 50,
            shrinkToContent: true
            }, false, (value) => { globalThis.globalSettings.api_prompt_right = value; }),
        negative: setupTextbox('prompt-negative', LANG.api_neg_prompt, {
            value: SETTINGS.api_neg_prompt,
            defaultTextColor: textColors.negative,
            minLines: 2,
            maxLines: 10,
            shrinkToContent: true
            }, false, (value) => { globalThis.globalSettings.api_neg_prompt = value; }),
        exclude: setupTextbox('prompt-exclude', LANG.prompt_ban, {
            value: SETTINGS.prompt_ban,
            defaultTextColor: textColors.exclude,
            minLines: 1,
            maxLines: 10,
            shrinkToContent: true
            }, false, (value) => { globalThis.globalSettings.prompt_ban = value; }),
        autoResize: setupCheckbox('prompt-textbox-autoresize', LANG.ptompt_textbox_autoresize,
            true, true, callback_ptompt_textbox_autoresize
        ),
        aliasConvert: setupCheckbox('prompt-textbox-alias-convert', LANG.ptompt_textbox_alias_convert,
            false, true, callback_ptompt_textbox_alias_convert
        ),
        fullPreview: setupFullPromptPreview('prompt-textbox-full-preview', LANG.ptompt_textbox_full_preview),
        fontSize: setupSlider('prompt-textbox-fontsize', LANG.ptompt_textbox_fontsize,
            {min:6, max:22, step:1, defaultValue:14, tooltipValue: true}, callback_ptompt_textbox_fontsize, true
        )
    }
    globalThis.viewTagBar = setupViewTagBar('prompt-view-tags');
    globalThis.viewTagBar?.syncFromSettings?.();
    globalThis.characterChipBar = setupCharacterChipBar();
    void refreshCharacterThumbs();
    globalThis.globalSettings.prompt_pinned_tags = normalizePromptPinnedTags(
        SETTINGS.prompt_pinned_tags || globalThis.globalSettings.prompt_pinned_tags
    );
    globalThis.promptPinnedBars = setupPromptPinnedTagBars({
        common: document.querySelector('.prompt-common'),
        positive: document.querySelector('.prompt-positive'),
        positive_right: document.querySelector('.prompt-positive-right'),
    });
    globalThis.promptPinnedBars?.syncFromSettings?.();
    console.log('Creating setupSuggestionSystem');
    setupSuggestionSystem();
}

export async function createHifixRefiner(SETTINGS, FILES, LANG) {
    console.log('Creating globalThis.hifix');
    const modeLabels = imagesrModeLabels(LANG);
    globalThis.hifix = {
        scale: setupSlider('hires-fix-scale', LANG.api_hf_scale, {min:1, max:2, step:0.1, defaultValue:SETTINGS.api_hf_scale},
            (value) => { globalThis.globalSettings.api_hf_scale = value; hiresCalculate(); }),
        imagesrCreativity: setupSlider('hires-fix-imagesr-creativity', LANG.api_hf_imagesr_creativity,
            {min:0, max:8, step:1, defaultValue:SETTINGS.api_hf_imagesr_creativity},
            (value) => { globalThis.globalSettings.api_hf_imagesr_creativity = value; }),
        imagesrMode: mySimpleList('hires-fix-imagesr-mode', LANG.api_hf_imagesr_mode, modeLabels,
            (index, value) => {
                const lang = globalThis.cachedFiles?.language?.[globalThis.globalSettings?.language] || LANG;
                const label = Array.isArray(value) ? value[0] : value;
                globalThis.globalSettings.api_hf_imagesr_mode = imagesrModeKeyFromLabel(lang, label);
                syncHifixImagesrUi();
            }, 5, false, true),
        imagesrModel: setupTextbox('hires-fix-imagesr-model', LANG.api_hf_imagesr_model_path, {
            value: SETTINGS.api_hf_imagesr_model,
            maxLines: 1,
        }, true, (value) => { globalThis.globalSettings.api_hf_imagesr_model = value; }),
        imagesrTransformerWeights: setupTextbox('hires-fix-imagesr-transformer-weights', LANG.api_hf_imagesr_transformer_weights, {
            value: SETTINGS.api_hf_imagesr_transformer_weights,
            maxLines: 1,
        }, true, (value) => { globalThis.globalSettings.api_hf_imagesr_transformer_weights = value; }),
        imagesrDtype: mySimpleList('hires-fix-imagesr-dtype', LANG.api_hf_imagesr_dtype_mode,
            ['bf16', 'fp32', 'fp16_cast'], (index, value) => {
                globalThis.globalSettings.api_hf_imagesr_dtype_mode = unwrapUiValue(value);
            }, 5, false, true),
        imagesrPassMode: mySimpleList('hires-fix-imagesr-pass-mode', LANG.api_hf_imagesr_pass_mode,
            ['auto', 'single', 'cascade'], (index, value) => {
                globalThis.globalSettings.api_hf_imagesr_pass_mode = unwrapUiValue(value);
            }, 5, false, true),
        imagesrResizeMethod: mySimpleList('hires-fix-imagesr-resize-method', LANG.api_hf_imagesr_resize_method,
            ['lanczos', 'bicubic', 'bilinear', 'area', 'nearest-exact'], (index, value) => {
                globalThis.globalSettings.api_hf_imagesr_resize_method = unwrapUiValue(value);
            }, 5, false, true),
        imagesrAttention: mySimpleList('hires-fix-imagesr-attention', LANG.api_hf_imagesr_attention,
            ['auto', 'flash', 'flash3', 'native'], (index, value) => {
                globalThis.globalSettings.api_hf_imagesr_attention = unwrapUiValue(value);
            }, 5, false, true),
        model: mySimpleList('hires-fix-model', LANG.api_hf_upscaler_selected, globalThis.cachedFiles.upscalerList,
            (vindex, value) => { globalThis.globalSettings.api_hf_upscaler_selected = unwrapUiValue(value); }, 10, true, true),
        colorTransfer: mySimpleList('hires-fix-color-transfer', LANG.api_hf_colortransfer, ['None', 'Mean', 'Lab']
            , (index, value) => { globalThis.globalSettings.api_hf_colortransfer = unwrapUiValue(value); }, 3, false, true),
        randomSeed: setupCheckbox('hires-fix-random-seed',LANG.api_hf_random_seed, SETTINGS.api_hf_random_seed, true,
            (value) => { globalThis.globalSettings.api_hf_random_seed = value; }),
        denoise: setupSlider('hires-fix-denoise', LANG.api_hf_denoise, {min:0.1, max:1, step:0.01, defaultValue:SETTINGS.api_hf_denoise},
            (value) => { globalThis.globalSettings.api_hf_denoise = value; }),
        steps: setupSlider('hires-fix-steps', LANG.api_hf_steps, {min:1, max:100, step:1, defaultValue:SETTINGS.api_hf_steps},
            (value) => { globalThis.globalSettings.api_hf_steps = value; })
    };
    globalThis.hifix.imagesrMode.updateDefaults(imagesrModeLabelFromKey(LANG, SETTINGS.api_hf_imagesr_mode));
    globalThis.hifix.imagesrDtype.updateDefaults(unwrapUiValue(SETTINGS.api_hf_imagesr_dtype_mode));
    globalThis.hifix.imagesrPassMode.updateDefaults(unwrapUiValue(SETTINGS.api_hf_imagesr_pass_mode));
    globalThis.hifix.imagesrResizeMethod.updateDefaults(unwrapUiValue(SETTINGS.api_hf_imagesr_resize_method));
    globalThis.hifix.imagesrAttention.updateDefaults(unwrapUiValue(SETTINGS.api_hf_imagesr_attention));
    syncHifixImagesrUi();

    console.log('Creating globalThis.refiner');
    globalThis.refiner = {
        model: mySimpleList('refiner-model', LANG.api_refiner_model, FILES.modelListAll, 
            (index, value) => { globalThis.globalSettings.api_refiner_model = value; }, 15, true, true),
        vpred: mySimpleList('refiner-vpred', LANG.vpred, [LANG.vpred_auto, LANG.vpred_on, LANG.vpred_on_zsnr, LANG.vpred_off], 
            (index, value) => { globalThis.globalSettings.api_refiner_model_vpred = value; }, 5, false, false),
        addnoise: setupCheckbox('refiner-addnoise', LANG.api_refiner_add_noise, SETTINGS.api_refiner_add_noise, true,
            (value) => { globalThis.globalSettings.api_refiner_add_noise = value; }),
        ratio: setupSlider('refiner-ratio', LANG.api_refiner_ratio, {min:0.1, max:1, step:0.1, defaultValue:SETTINGS.api_refiner_ratio},
            (value) => { globalThis.globalSettings.api_refiner_ratio = value; })
    }
}

export async function createRegional(SETTINGS, FILES, LANG) {
    console.log('Creating globalThis.regional');
    globalThis.regional = {
        overlap_ratio: setupSlider('regional-condition-overlap-ratio', LANG.regional_overlap_ratio, {min:0, max:200, step:10, defaultValue:SETTINGS.regional_overlap_ratio},
            (value) => { globalThis.globalSettings.regional_overlap_ratio = value; }),
        image_ratio: setupSlider('regional-condition-image-ratio', LANG.regional_image_ratio, {min:10, max:90, step:5, defaultValue:SETTINGS.regional_image_ratio},
            (value) => { globalThis.globalSettings.regional_image_ratio = value; }),
        str_left: setupSlider('regional-condition-strength-left', LANG.regional_str_left, {min:0, max:10, step:0.1, defaultValue:SETTINGS.regional_str_left},
            (value) => { globalThis.globalSettings.regional_str_left = value; }),
        str_right: setupSlider('regional-condition-strength-right', LANG.regional_str_right, {min:0, max:10, step:0.1, defaultValue:SETTINGS.regional_str_right},
            (value) => { globalThis.globalSettings.regional_str_right = value; }),
        option_left: mySimpleList('regional-condition-option-left', LANG.regional_option_left, ['default', 'mask bounds'],
            (index, value) => { globalThis.globalSettings.regional_option_left = value; }, 5, false, true),
        option_right: mySimpleList('regional-condition-option-right', LANG.regional_option_right, ['default', 'mask bounds'],
            (index, value) => { globalThis.globalSettings.regional_option_right = value; }, 5, false, true)
    }
}

export async function createAI() {
    console.log('Creating AI prompt panel');
    await setupAiPromptPanel();
}

export function showCharacterPickerHint() {
    const LANG = globalThis.cachedFiles?.language?.[globalThis.globalSettings?.language] || {};
    const message = LANG.message_imagesr_startup
        || 'HiRes ImageSR needs ComfyUI_MiraSubPack (ComfyUI) or forge-kandinsky-imagesr-fp16 (Forge Neo).';
    const link = LANG.message_imagesr_startup_link
        || 'https://github.com/mirabarukaso/ComfyUI_MiraSubPack\nhttps://github.com/mirabarukaso/forge-kandinsky-imagesr-fp16';
    globalThis.overlay?.custom?.createErrorOverlay?.(message, link);
}

async function init(){
    globalThis.initialized = false;
    globalThis.inBrowser = false; // Set to false for Electron environment
    globalThis.custom_message = {
        controlnet: false,
        adetailer: false,
        regional_forge_neo: false,
        sage_fp16: false,
        sage_fp16_webui: false,
        override_vae: false
    };    

    try {
        // Init Global Settings
        globalThis.globalSettings = await globalThis.api.getGlobalSettings();        

        // Setup main func
        globalThis.mainGallery = {};
        globalThis.thumbGallery = {};        

        // Loading files
        const cachedFiles = await globalThis.api.getCachedFiles();
        globalThis.cachedFiles = {
            language: cachedFiles.languages,
            
            characterThumb: cachedFiles.characterThumb,
            characterList: cachedFiles.characters,
            tagAssist: cachedFiles.tagAssist,

            ocList: cachedFiles.ocCharacters,
            ocListBuiltin: cachedFiles.ocCharacters,
            ocUser: globalThis.globalSettings?.oc_user || cachedFiles.ocUser || {},
            viewTags: cachedFiles.viewTags,
            viewTagsUser: globalThis.globalSettings?.view_tags_user
                || cachedFiles.viewTagsUser
                || { angle: [], camera: [], background: [], style: [], _colors: {} },
            settingList: await globalThis.api.getSettingFiles(),
            loadingWait:`data:image/webp;base64,${cachedFiles.loadingWait.data}`,
            loadingFailed:`data:image/webp;base64,${cachedFiles.loadingFailed.data}`,
            privacyBall:`data:image/webp;base64,${cachedFiles.privacyBall.data}`
        };       
        
        const SETTINGS = globalThis.globalSettings;
        const FILES = globalThis.cachedFiles;
        const LANG = FILES.language[SETTINGS.language];

        globalThis.cachedFiles.modelList = await globalThis.api.getModelList(SETTINGS.api_interface);
        globalThis.cachedFiles.modelListAll = await globalThis.api.getModelListAll(SETTINGS.api_interface);
        globalThis.cachedFiles.vaeList = await globalThis.api.getVAEList(SETTINGS.api_interface);
        globalThis.cachedFiles.diffusionList = await globalThis.api.getDiffusionModelList(SETTINGS.api_interface);
        globalThis.cachedFiles.textEncoderList = await globalThis.api.getTextEncoderList(SETTINGS.api_interface);

        globalThis.cachedFiles.loraList = await globalThis.api.getLoRAList(SETTINGS.api_interface);
        globalThis.cachedFiles.controlnetList = await globalThis.api.getControlNetList(SETTINGS.api_interface);
        globalThis.cachedFiles.controlnetProcessorListWebUI = await globalThis.api.getControlNetProcessorListWebUI();
        globalThis.cachedFiles.upscalerList = await globalThis.api.getUpscalerList(SETTINGS.api_interface);
        globalThis.cachedFiles.aDetailerList = await globalThis.api.getADetailerList(SETTINGS.api_interface);
        globalThis.cachedFiles.ONNXList = await globalThis.api.getONNXList(SETTINGS.api_interface);

        applyOcCatalog(cachedFiles.ocCharacters, globalThis.globalSettings?.oc_user || cachedFiles.ocUser);
        installCharacterSlotStore();
        globalThis.cachedFiles.characterListArray = Object.entries(FILES.characterList);
        globalThis.cachedFiles.ocListArray = Object.entries(FILES.ocList);
        globalThis.cachedFiles.imageTaggerModels = await globalThis.api.getImageTaggerModels();

        globalThis.cachedFiles.miraITUSettings = await globalThis.api.updateMiraITUSettingFiles();

        // Init Header
        await setupHeader(SETTINGS, FILES, LANG);

        // Init Left & Right
        await setupLeftRight(SETTINGS, FILES, LANG);
        
        // Functons
        await createGenerate(SETTINGS, FILES, LANG);
        await createPrompt(SETTINGS, FILES, LANG);
        await createHifixRefiner(SETTINGS, FILES, LANG);
        await createRegional(SETTINGS, FILES, LANG);
        await createAI();
        
        // LoRA
        globalThis.lora = setupLoRA('add-lora-main');
        
        // Control Net
        globalThis.controlnet = setupControlNet('controlnet-main');

        // Custom JSON
        globalThis.jsonlist = setupJsonSlot('jsonlist-main');

        // aDetailer
        globalThis.aDetailer = setupADetailer('adetailer-main');

        // Queue management
        globalThis.queueManager = setupQueue('queue-main');

        // Setup Overlay
        globalThis.overlay = {
            buttons: setupButtonOverlay(),
            custom: customCommonOverlay()
        }
        flushAiPromptNotice();

        globalThis.generate.toggleButtons = toggleButtons;
        globalThis.generate.showCancelButtons = showCancelButtons;
        globalThis.generate.queueColor1st = false;
        globalThis.generate.lastPos = '';
        globalThis.generate.lastPosColored = '';
        globalThis.generate.lastPosR = '';
        globalThis.generate.lastPosRColored = '';
        globalThis.generate.lastNeg = '';
        globalThis.generate.lastCharacter = '';
        globalThis.generate.lastThumb = [];

        // Right Click Menu
        // globalThis.rightClick
        setupRightClickMenu();

        // Done
        globalThis.initialized = true;
        
        if(SETTINGS.setup_wizard) {
            globalThis.globalSettings.setup_wizard = false;
            await setupWizard();
            await setupModelReloadToggle();

            await callback_mySettingList(0, `settings.json`);  // Reload default settings
        } else {
            doSwap(globalThis.globalSettings.rightToleft);   //default is right to left

            // Update language and settings
            updateLanguage(true, globalThis.inBrowser); 
            globalThis.generate.sampler.setValue(LANG.api_model_sampler, globalThis.globalSettings.api_interface==='ComfyUI'?SAMPLER_COMFYUI:SAMPLER_WEBUI);
            globalThis.generate.scheduler.setValue(LANG.api_model_scheduler, globalThis.globalSettings.api_interface==='ComfyUI'?SCHEDULER_COMFYUI:SCHEDULER_WEBUI);
            updateSettings();
            
            // reLoad slots stuff: LoRA, aDetailer
            flushSlots();

            // set prompt textBox heights
            set_prompt_textBox_Heights();

            globalThis.globalSettings.lastLoadedSettings = `settings`;
        }
        showCharacterPickerHint();
    } catch (error) {
        console.error('Error:', error);
    }
}

async function setupWizard(){
    const languageSelect = await showDialog('radio', { 
        message: 'Select your language\n请选择界面语言',
        items: 'en-US,zh-CN',
        itemsTitle:'English (US),中文（简体）',
        buttonText: 'OK'
    });
    console.log(languageSelect);
    globalThis.globalSettings.language = ['en-US','zh-CN'][languageSelect];

    const SETTINGS = globalThis.globalSettings;
    const FILES = globalThis.cachedFiles;
    const LANG = FILES.language[SETTINGS.language];

    await showDialog('info', { message: LANG.setup_greet_message, buttonText:SETTINGS.setup_ok});
    const interfaceSelectIndex = await showDialog('radio', { 
        message: LANG.setup_webui_comfyui_select,
        items: 'ComfyUI,WebUI,None',
        itemsTitle:'ComfyUI,WebUI,None',
        buttonText: SETTINGS.setup_ok
    });
    const interfaceSelect= ['ComfyUI', 'WebUI', 'None'];
    globalThis.globalSettings.api_interface = interfaceSelect[interfaceSelectIndex];

    console.log('globalThis.globalSettings.api_interface', globalThis.globalSettings.api_interface);

    if(globalThis.globalSettings.api_interface === 'None'){               
        const skipWizard = await await showDialog('confirm', { 
            message: LANG.setup_skip_wizard,
            yesText: LANG.setup_yes,
            noText: LANG.setup_no
        });

        if(skipWizard)
            return;
    } else {
        if(globalThis.globalSettings.api_interface === 'ComfyUI'){
            globalThis.globalSettings.model_path_comfyui = await showDialog('input', { 
                message: LANG.setup_model_folder,
                placeholder: SETTINGS.model_path_comfyui, 
                defaultValue: SETTINGS.model_path_comfyui,
                showCancel: false,
                buttonText: LANG.setup_ok
            });                
        } else {
            globalThis.globalSettings.model_path_webui = await showDialog('input', { 
                message: LANG.setup_model_folder,
                placeholder: SETTINGS.model_path_webui, 
                defaultValue: SETTINGS.model_path_webui,
                showCancel: false,
                buttonText: LANG.setup_ok
            });    
        }

        const api_addr = await showDialog('input', { 
            message: LANG.setup_webui_comfyui_api_addr.replace('{0}', globalThis.globalSettings.api_interface),
            placeholder: SETTINGS.api_addr, 
            defaultValue: SETTINGS.api_addr,
            showCancel: false,
            buttonText: LANG.setup_ok
        });
        globalThis.globalSettings.api_addr = extractHostPort(api_addr);

        globalThis.globalSettings.model_filter = await showDialog('confirm', { 
            message: LANG.setup_model_filter,
            yesText: LANG.setup_yes,
            noText: LANG.setup_no
        });

        if (globalThis.globalSettings.model_filter) {
            globalThis.globalSettings.model_filter_keyword = await showDialog('input', { 
                message: LANG.setup_model_filter_keyword,
                placeholder: SETTINGS.model_filter_keyword, 
                defaultValue: SETTINGS.model_filter_keyword,
                showCancel: false,
                buttonText: LANG.setup_ok
            });

            globalThis.globalSettings.model_filter_keyword_diffusion = await showDialog('input', { 
                message: LANG.setup_model_filter_keyword_diffusion,
                placeholder: SETTINGS.model_filter_keyword_diffusion, 
                defaultValue: SETTINGS.model_filter_keyword_diffusion,
                showCancel: false,
                buttonText: LANG.setup_ok
            });
        }


        globalThis.globalSettings.search_modelinsubfolder = await showDialog('confirm', { 
            message: LANG.setup_search_modelinsubfolder,
            yesText: LANG.setup_yes,
            noText: LANG.setup_no
        });
    }

    const aiInterfaceSelectIndex = await showDialog('radio', { 
        message: LANG.setup_remote_ai_interface,
        items: 'None,Remote,Local',
        itemsTitle:'None,Remote,Local',
        buttonText: LANG.setup_ok
    });
    const aiInterfaceSelect= ['None', 'Remote', 'Local'];
    globalThis.globalSettings.ai_interface = aiInterfaceSelect[aiInterfaceSelectIndex];

    if(globalThis.globalSettings.ai_interface === 'Remote') {
        globalThis.globalSettings.remote_ai_base_url = await showDialog('input', { 
            message: LANG.setup_remote_ai_addr,
            placeholder: SETTINGS.remote_ai_base_url, 
            defaultValue: SETTINGS.remote_ai_base_url,
            showCancel: false,
            buttonText: SETTINGS.setup_ok
        });

        globalThis.globalSettings.remote_ai_model = await showDialog('input', { 
            message: LANG.setup_remote_ai_model,
            placeholder: SETTINGS.remote_ai_model, 
            defaultValue: SETTINGS.remote_ai_model,
            showCancel: false,
            buttonText: LANG.setup_ok
        });
        setAllAiTemplateModels(globalThis.globalSettings.remote_ai_model);

        globalThis.globalSettings.remote_ai_api_key = await showDialog('input', { 
            message: LANG.setup_remote_ai_api_key,
            placeholder: SETTINGS.remote_ai_api_key, 
            defaultValue: '',
            showCancel: false,
            buttonText: LANG.setup_ok
        });
    } else if(globalThis.globalSettings.ai_interface === 'Local') {
        globalThis.globalSettings.ai_local_addr = await showDialog('input', { 
            message: LANG.setup_local_ai_addr,
            placeholder: SETTINGS.ai_local_addr, 
            defaultValue: SETTINGS.ai_local_addr,
            showCancel: false,
            buttonText: LANG.setup_ok
        });
    }

    // SAAC
    globalThis.globalSettings.ws_service = await await showDialog('confirm', { 
        message: LANG.setup_enable_saac,
        yesText: LANG.setup_yes,
        noText: LANG.setup_no
    });
    if(globalThis.globalSettings.ws_service) {
        globalThis.globalSettings.ws_addr = await showDialog('input', { 
            message: LANG.setup_saac_addr,
            placeholder: SETTINGS.ws_addr, 
            defaultValue: SETTINGS.ws_addr, 
            showCancel: false,
            buttonText: LANG.setup_ok
        });
        globalThis.globalSettings.ws_addr = normalizeWsAddr(globalThis.globalSettings.ws_addr);

        globalThis.globalSettings.ws_port = await showDialog('input', { 
            message: LANG.setup_saac_port,
            placeholder: SETTINGS.ws_port, 
            defaultValue: SETTINGS.ws_port, 
            showCancel: false,
            buttonText: LANG.setup_ok
        });
        globalThis.globalSettings.ws_port = normalizeWsPort(globalThis.globalSettings.ws_port);

        const startResult = await globalThis.api.startWsService(
            globalThis.globalSettings.ws_addr,
            globalThis.globalSettings.ws_port
        );
        globalThis.wsServiceRuntime = startResult;
        applyWsServiceSettings();
        if (startResult?.success) {
            await showDialog('info', {
                message: LANG.setup_saac_start.replace('{0}', startResult.addr).replace('{1}', startResult.port),
                buttonText: LANG.setup_ok
            });
            const version = await globalThis.api.getAppVersion();
            document.title = `Character Select SAA ${version}`;
        } else {
            globalThis.globalSettings.ws_service = false;
            globalThis.wsServiceRuntime = { running: false };
            applyWsServiceSettings();
            await showDialog('info', {
                message: LANG.saac_start_failed.replace('{0}', startResult?.error || ''),
                buttonText: LANG.setup_ok
            });
        }
    }

    await globalThis.api.saveSettingFile('settings.json', globalThis.globalSettings);
    globalThis.cachedFiles.settingList = await globalThis.api.updateSettingFiles();
    globalThis.dropdownList.settings.setOptions(globalThis.cachedFiles.settingList);
    globalThis.dropdownList.settings.updateDefaults(`settings.json`);
    await reloadFiles();
    await showDialog('info', { message: LANG.setup_done, buttonText:SETTINGS.setup_ok});
}

async function confirmQuitSaacClients(count) {
    const LANG = globalThis.cachedFiles.language[globalThis.globalSettings.language];
    return await showDialog('confirm', {
        message: LANG.quit_saac_connected.replace('{0}', String(count)),
        yesText: LANG.setup_yes,
        noText: LANG.setup_no,
        beep: true
    });
}

async function fetchBackendLogs() {
    if (globalThis.inBrowser) {
        return await sendWebSocketMessage({ type: 'API', method: 'getBackendLogs' });
    }
    return await globalThis.api.getBackendLogs();
}

function backendLogLanguage() {
    return globalThis.cachedFiles?.language?.[globalThis.globalSettings?.language] || {};
}

async function copyBackendLog() {
    const button = globalThis.generate?.backend_log_copy;
    let text = '';
    try {
        const raw = await fetchBackendLogs();
        const LANG = backendLogLanguage();
        text = (typeof raw === 'string' && raw.trim()) ? raw : (LANG.backend_log_empty || 'No log entries yet.');
    } catch (error) {
        console.warn('Failed to read backend log:', error);
        return;
    }
    try {
        await navigator.clipboard.writeText(text);
    } catch (error) {
        console.warn('Failed to copy backend log:', error);
        const LANG = backendLogLanguage();
        globalThis.overlay?.custom?.createCustomOverlay?.(
            'none',
            (LANG.saac_macos_clipboard || '{0}').replace('{0}', text),
            384,
            'center',
            'left',
            null,
            'Clipboard'
        );
        return;
    }
    if (!button?.setTitle) {
        return;
    }
    button.setTitle(backendLogLanguage().backend_log_copied || 'Copied');
    setTimeout(() => {
        button.setTitle(backendLogLanguage().backend_log_copy || 'Copy log');
    }, 1500);
}

function formatBackendLogText(raw) {
    const LANG = globalThis.cachedFiles?.language?.[globalThis.globalSettings?.language] || {};
    const header = LANG.backend_log_header || 'Backend log (auto-refresh)\n';
    const body = (typeof raw === 'string' && raw.trim()) ? raw : (LANG.backend_log_empty || 'No log entries yet.');
    return `${header}\n${body}`;
}

async function showBackendLogOverlay() {
    const overlayApi = globalThis.overlay?.custom;
    if (!overlayApi?.createCustomOverlay) {
        return;
    }

    overlayApi.closeCustomOverlaysByGroup?.('backend-log');
    const firstText = formatBackendLogText(await fetchBackendLogs());
    const logView = overlayApi.createCustomOverlay(
        'none',
        firstText,
        384,
        'left',
        'left',
        'backend-log-host',
        'backend-log'
    );
    if (!logView?.overlay || typeof logView.setText !== 'function') {
        return;
    }

    const textbox = logView.overlay.querySelector('.cg-custom-textbox');
    if (textbox) {
        textbox.scrollTop = textbox.scrollHeight;
    }

    const timerId = setInterval(async () => {
        if (!document.body.contains(logView.overlay)) {
            clearInterval(timerId);
            return;
        }
        try {
            const nearBottom = textbox
                ? (textbox.scrollHeight - textbox.scrollTop - textbox.clientHeight) < 48
                : true;
            logView.setText(formatBackendLogText(await fetchBackendLogs()));
            if (textbox && nearBottom) {
                textbox.scrollTop = textbox.scrollHeight;
            }
        } catch (error) {
            console.warn('Failed to refresh backend log overlay:', error);
        }
    }, 1000);
    logView.overlay.dataset.timerInterval = String(timerId);
}

async function callback_ws_service(value) {
    if (globalThis.inBrowser) {
        return;
    }

    const LANG = globalThis.cachedFiles.language[globalThis.globalSettings.language];
    globalThis.generate.ws_service.setEnable(false);
    try {
        if (value) {
            const addr = normalizeWsAddr(globalThis.generate.ws_addr.getValue());
            const port = normalizeWsPort(globalThis.generate.ws_port.getValue());
            globalThis.generate.ws_addr.setValue(addr);
            globalThis.generate.ws_port.setValue(String(port));
            const result = await globalThis.api.startWsService(addr, port);
            if (!result?.success) {
                globalThis.globalSettings.ws_service = false;
                globalThis.wsServiceRuntime = { running: false, addr, port, https: false, error: result?.error || '' };
                applyWsServiceSettings();
                await showDialog('info', {
                    message: LANG.saac_start_failed.replace('{0}', result?.error || ''),
                    buttonText: LANG.setup_ok
                });
                return;
            }
            globalThis.globalSettings.ws_service = true;
            globalThis.globalSettings.ws_addr = result.addr;
            globalThis.globalSettings.ws_port = result.port;
            globalThis.wsServiceRuntime = result;
            applyWsServiceLock(true);
        } else {
            const result = await globalThis.api.stopWsService();
            if (result?.running) {
                globalThis.wsServiceRuntime = result;
                applyWsServiceSettings();
                await showDialog('info', {
                    message: LANG.saac_stop_failed.replace('{0}', result?.error || ''),
                    buttonText: LANG.setup_ok
                });
                return;
            }
            globalThis.globalSettings.ws_service = false;
            globalThis.wsServiceRuntime = result || { running: false };
            applyWsServiceLock(false);
        }
        const version = await globalThis.api.getAppVersion();
        document.title = `Character Select SAA ${version}`;
    } finally {
        globalThis.generate.ws_service.setEnable(true);
    }
}

function normalizeWsAddr(wsAddr) {
    if (typeof wsAddr !== 'string') {
        return '0.0.0.0';
    }

    const candidate = wsAddr.trim();
    const ipv4Regex = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
    return ipv4Regex.test(candidate) ? candidate : '0.0.0.0';
}

function normalizeWsPort(wsPort) {
    const port = Number(wsPort);
    if (!Number.isInteger(port) || port <= 10000 || port > 65535) {
        return 51028;
    }
    return port;
}

// Run the init function when the DOM is fully loaded
document.addEventListener('DOMContentLoaded', () => {    
    afterDOMinit();        
});
