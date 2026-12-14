import { callback_api_model_type, callback_regional_condition, updateQueuePausedBorder } from './callbacks.js';
import { hiresCalculate } from './tools/hiresCalculation.js';
import { imagesrModeLabels, imagesrModeLabelFromKey, syncHifixImagesrUi, unwrapUiValue } from './tools/hifixImagesrUi.js';
import { invalidateImageSRValidationCache } from './tools/validateImageSR.js';
import { SAMPLER_COMFYUI, SAMPLER_WEBUI, SCHEDULER_COMFYUI, SCHEDULER_WEBUI } from '../types.js';
import { updateUiLayoutLanguage } from './uiLayout.js';
import { GRID_SIZE_DEFAULT } from './customGallery.js';
import { refreshFavoriteHotkeyButtons } from './components/myCollapsed.js';
import { characterDropdownWeights } from './prompt/viewTags.js';

const CAT = '[Language]'

function safeCheck(){
    if (!globalThis.cachedFiles.language || !globalThis.globalSettings.language) {
        console.error(CAT, 'Language data or globalSettings.language is not available.');
        return false;
    }

    const currentLanguage = globalThis.cachedFiles.language[globalThis.globalSettings.language];
    if (!currentLanguage) {
        console.error(CAT, `Language "${LANG}" not found in globalThis.cachedFiles.language.`);
        return false;
    }

    return true;
}

export function syncSkipDoubleLayerInput() {
    const box = globalThis.skipLayer?.double_layers;
    if (!box?.setEnable) return;
    const settings = globalThis.globalSettings || {};
    const lang = globalThis.cachedFiles?.language?.[settings.language] || {};
    const webui = settings.api_interface === 'WebUI';
    box.setEnable(!webui);
    box.setTitle(webui ? lang.skip_double_layers_webui : lang.skip_double_layers);
}

export function setDropdownLanguage(containerID, labelPrefixList){
  const labels = document.querySelectorAll(`.${containerID} .mydropdown-input-container`);
  for (const [index, label] of labels.entries()) {
    if (labelPrefixList[index]) {
      label.title = labelPrefixList[index];
    }
  }
}

// incase of array input
function checkElement(input, targetArray) {
  const inputArray = Array.isArray(input) ? input : [input];
  return inputArray.some(element => targetArray.includes(element));
}

// eslint-disable-next-line sonarjs/cognitive-complexity
export function updateLanguage(skipLoRA = false, skipRightClick = false) {
    if(!safeCheck)
        return;    

    const LANG = globalThis.cachedFiles.language[globalThis.globalSettings.language];

    // Header 
    if (globalThis.globalSettings.api_model_type === 'Stable Diffusion') {
        globalThis.dropdownList.model.setTitle(LANG.api_model_file_select);
    } else {
        globalThis.dropdownList.model.setTitle(LANG.api_diffusion_model);
    }
    globalThis.dropdownList.model_type.setTitle(LANG.api_model_type);
    
    globalThis.dropdownList.vae_unet.setTitle(LANG.api_difussion_vae_model);
    globalThis.dropdownList.vae_sdxl.setTitle(LANG.api_ckpt_vae_model);
    globalThis.dropdownList.vae_sdxl_override.setTitle(LANG.api_vae_sdxl_override);

    globalThis.dropdownList.diffusion_model_weight_dtype.setTitle(
        globalThis.globalSettings.api_interface === 'WebUI'
            ? (LANG.api_forge_unet_storage_dtype || 'UNet Storage')
            : LANG.api_diffusion_model_weight_dtype
    );
    globalThis.dropdownList.forge_compute_fp16?.setTitle(LANG.api_forge_compute_fp16 || 'FP16 Compute (Turing 20)');
    globalThis.dropdownList.forge_sage_fp16_cast?.setTitle(LANG.api_forge_sage_fp16_cast || 'Sage Attention (Turing 20)');
    globalThis.dropdownList.forge_override_vae?.setTitle(LANG.api_forge_override_vae || 'Override VAE (ComfyUI Flux2 / Turing·Pascal)');
    globalThis.dropdownList.forge_override_vae_mode?.setTitle(LANG.api_forge_override_vae_mode || 'VAE Mode');
    globalThis.dropdownList.textencoder.setTitle(LANG.api_text_encoder);
    globalThis.dropdownList.textencoder_type.setTitle(LANG.api_text_encoder_type);
    globalThis.dropdownList.textencoder_device.setTitle(LANG.api_text_encoder_device);
    globalThis.skipLayer?.single_layers?.setTitle(LANG.skip_single_layers);
    globalThis.skipLayer?.start_percent?.setTitle(LANG.skip_start_percent);
    globalThis.skipLayer?.end_percent?.setTitle(LANG.skip_end_percent);
    syncSkipDoubleLayerInput();

    globalThis.dropdownList.vpred.setTitle(LANG.vpred);
    globalThis.dropdownList.vpred.setValue(LANG.vpred, [LANG.vpred_auto, LANG.vpred_on, LANG.vpred_on_zsnr,LANG.vpred_off]);
    globalThis.dropdownList.settings.setTitle(LANG.title_settings_load);
    globalThis.headerIcon.save.title = LANG.title_settings_save;
    globalThis.headerIcon.delete.title = LANG.title_settings_delete;
    globalThis.headerIcon.reload.title = LANG.title_model_reload;
    globalThis.headerIcon.refresh.title = LANG.title_global_refresh;
    globalThis.headerIcon.swap.title = LANG.title_swap_layout;
    globalThis.headerIcon.theme.title = LANG.title_theme;

    globalThis.dropdownList.thumb_select.setTitle(LANG.thumb_select);

    // Language List
    setDropdownLanguage('global-settings-language', [LANG.language_select]);

    // Character List
    setDropdownLanguage('dropdown-character', [LANG.character1, LANG.character2, LANG.character3, LANG.original_character]);
    globalThis.characterList.setValueOnly(globalThis.globalSettings.language === 'en-US');

    // Regional Condition
    setDropdownLanguage('dropdown-character-regional', [LANG.regional_character_left, LANG.regional_character_right, LANG.regional_origina_character_left, LANG.regional_origina_character_right]);
    globalThis.characterListRegional.setValueOnly(globalThis.globalSettings.language === 'en-US');

    globalThis.viewTagBar?.updateLanguage?.();
    globalThis.characterChipBar?.updateLanguage?.();

    // Gallery Thumb
    let labels = document.querySelector('#gallery-thumb-span');
    labels.textContent = LANG.gallery_thumb_span;

    globalThis.generate.regionalCondition.setTitle(LANG.regional_condition);
    globalThis.regional.swap?.setTitle?.(LANG.regional_swap);
    globalThis.regional.overlap_ratio.setTitle(LANG.regional_overlap_ratio);
    globalThis.regional.image_ratio.setTitle(LANG.regional_image_ratio);
    globalThis.regional.str_left.setTitle(LANG.regional_str_left);
    globalThis.regional.str_right.setTitle(LANG.regional_str_right);
    globalThis.regional.option_left.setTitle(LANG.regional_option_left);
    globalThis.regional.option_right.setTitle(LANG.regional_option_right);

    globalThis.generate.seed.setTitle(LANG.random_seed);
    globalThis.generate.cfg.setTitle(LANG.cfg);
    globalThis.generate.step.setTitle(LANG.step);
    globalThis.generate.width.setTitle(LANG.width);
    globalThis.generate.height.setTitle(LANG.height);
    globalThis.generate.aspectLock?.setTitle?.(LANG.api_image_aspect_lock);
    globalThis.generate.batch.setTitle(LANG.batch);

    globalThis.generate.hifix.setTitle(LANG.api_hf_enable);
    globalThis.generate.hifix_dummy.setTitle(LANG.api_hf_enable);
    globalThis.generate.refiner.setTitle(LANG.api_refiner_enable);
    globalThis.generate.refiner_dummy.setTitle(LANG.api_refiner_enable);
    globalThis.generate.controlnet.setTitle(LANG.api_controlnet_enable);
    globalThis.generate.adetailer.setTitle(LANG.api_adetailer_enable);
    globalThis.generate.boundingEnable?.setTitle(LANG.bounding_enable);
    globalThis.bounding?.setLanguage();

    globalThis.generate.landscape.setTitle(LANG.api_image_landscape);
    globalThis.generate.tag_assist.setTitle(LANG.tag_assist);
    globalThis.generate.wildcard_random.setTitle(LANG.wildcard_random);
    
    globalThis.generate.sampler.setTitle(LANG.api_model_sampler);
    globalThis.generate.scheduler.setTitle(LANG.api_model_scheduler);

    globalThis.generate.generate_single.setTitle(globalThis.globalSettings.generate_auto_start?LANG.run_button:LANG.run_button_paused);
    globalThis.generate.generate_batch.setTitle(LANG.run_batch_button);
    globalThis.generate.generate_batch.setTooltip?.(LANG.run_random_button);
    globalThis.generate.generate_same.setTitle(LANG.run_same_button);
    globalThis.generate.generate_hires.setTitle(LANG.run_hires_button);
    globalThis.generate.generate_adetailer?.setTitle?.(LANG.run_adetailer_button);
    globalThis.generate.generate_hires.syncFromGallery?.();
    globalThis.generate.generate_cancel.setTitle(LANG.run_cancel_button);
    globalThis.generate.generate_skip.setTitle(LANG.run_skip_button);
    globalThis.generate.generate_skip_current.setTitle(LANG.run_skip_current_button);
    globalThis.generate.generate_skip_current.setTooltip?.(LANG.run_skip_current_button);

    globalThis.generate.api_interface.setTitle(LANG.api_interface);
    globalThis.generate.api_address.setTitle(LANG.api_addr);
    globalThis.generate.api_preview_refresh_time.setTitle(LANG.api_preview_refresh_time);    
    
    globalThis.generate.model_filter.setTitle(LANG.model_filter);    
    globalThis.generate.model_filter_keyword.setTitle(LANG.model_filter_keyword);
    globalThis.generate.model_filter_keyword_diffusion.setTitle(LANG.model_filter_keyword_diffusion);
    globalThis.generate.search_modelinsubfolder.setTitle(LANG.search_modelinsubfolder);    
    globalThis.generate.model_path_comfyui.setTitle(LANG.model_path_comfyui);
    globalThis.generate.model_path_webui.setTitle(LANG.model_path_webui);
    globalThis.generate.image_save_path_comfyui.setTitle(LANG.image_save_path_comfyui);
    globalThis.generate.image_save_path_webui.setTitle(LANG.image_save_path_webui);
    globalThis.generate.image_save_embed_character_name.setTitle(LANG.image_save_embed_character_name);
    globalThis.generate.webui_auth.setTitle(LANG.webui_auth);
    globalThis.generate.webui_auth_enable.setTitle(LANG.webui_auth_enable);
    globalThis.generate.busy_retry_seconds.setTitle(LANG.busy_retry_seconds);
    globalThis.generate.busy_retry_counts.setTitle(LANG.busy_retry_counts);
    const promptTagStylesHost = document.querySelector('.system-settings-prompt-tag-styles');
    if (promptTagStylesHost) {
        const titleEl = promptTagStylesHost.querySelector('.system-settings-prompt-tag-styles-title');
        const hintEl = promptTagStylesHost.querySelector('.system-settings-prompt-tag-styles-hint');
        const resetEl = promptTagStylesHost.querySelector('.system-settings-prompt-tag-styles-actions button');
        if (titleEl) titleEl.textContent = LANG.prompt_tag_styles_title || titleEl.textContent;
        if (hintEl) hintEl.textContent = LANG.prompt_tag_styles_hint || hintEl.textContent;
        if (resetEl) resetEl.textContent = LANG.prompt_tag_styles_reset || resetEl.textContent;
        for (const themeLabel of promptTagStylesHost.querySelectorAll('[data-theme-label]')) {
            const theme = themeLabel.dataset.themeLabel;
            if (theme === 'dark') {
                themeLabel.textContent = LANG.prompt_tag_styles_dark || themeLabel.textContent;
            } else if (theme === 'light') {
                themeLabel.textContent = LANG.prompt_tag_styles_light || themeLabel.textContent;
            }
        }
        for (const section of promptTagStylesHost.querySelectorAll('.system-settings-prompt-tag-styles-section')) {
            if (section.dataset.section === 'tag') {
                section.textContent = LANG.prompt_tag_styles_section_tag || section.textContent;
            } else if (section.dataset.section === 'text') {
                section.textContent = LANG.prompt_tag_styles_section_text || section.textContent;
            }
        }
        for (const name of promptTagStylesHost.querySelectorAll('.system-settings-prompt-tag-color-name[data-color-key]')) {
            const key = name.dataset.colorKey;
            const group = name.dataset.group;
            if (!key) {
                continue;
            }
            if (group === 'text') {
                name.textContent = LANG[`prompt_text_color_${key}`] || key;
            } else {
                name.textContent = LANG[`prompt_tag_color_${key}`] || key;
            }
        }
        for (const input of promptTagStylesHost.querySelectorAll('input[data-color-key][data-theme="dark"]')) {
            input.title = LANG.prompt_tag_styles_dark || input.title;
        }
        for (const input of promptTagStylesHost.querySelectorAll('input[data-color-key][data-theme="light"]')) {
            input.title = LANG.prompt_tag_styles_light || input.title;
        }
    }
    globalThis.generate.ws_service?.setTitle(LANG.saac_enable);
    globalThis.generate.ws_addr?.setTitle(LANG.saac_addr);
    globalThis.generate.ws_port?.setTitle(LANG.saac_port);
    globalThis.generate.ws_saac_readonly?.setTitle(LANG.saac_readonly);
    applySaacReadonlyUi();
    globalThis.generate.backend_log?.setTitle(LANG.backend_log);
    globalThis.generate.backend_log_copy?.setTitle(LANG.backend_log_copy);
    refreshFavoriteHotkeyButtons();
    globalThis.generate.queueAutostart.setTitle(LANG.generate_auto_start);
    globalThis.generate.queueAutostart_dummy.setTitle(LANG.generate_auto_start);

    globalThis.generate.scrollToLatest.setTitle(LANG.scroll_to_last);
    globalThis.generate.gridSize.setTitle(LANG.gallery_grid_size_hint);
    globalThis.infoBox.image.setTitle(LANG.output_info);

    globalThis.prompt.common.setTitle(LANG.custom_prompt);
    globalThis.prompt.positive.setTitle(LANG.api_prompt);
    globalThis.prompt.positive_right.setTitle(LANG.regional_api_prompt_right);
    globalThis.prompt.negative.setTitle(LANG.api_neg_prompt);
    globalThis.prompt.exclude.setTitle(LANG.prompt_ban);
    globalThis.prompt.autoResize.setTitle(LANG.ptompt_textbox_autoresize);
    globalThis.prompt.aliasConvert?.setTitle?.(LANG.ptompt_textbox_alias_convert);
    globalThis.prompt.fontSize.setTitle(LANG.ptompt_textbox_fontsize);
    globalThis.prompt.fullPreview?.setTitle?.(LANG.ptompt_textbox_full_preview);

    globalThis.hifix.model.setTitle(LANG.api_hf_upscaler_selected);
    globalThis.hifix.colorTransfer.setTitle(LANG.api_hf_colortransfer);
    globalThis.hifix.randomSeed.setTitle(LANG.api_hf_random_seed);
    globalThis.hifix.scale.setTitle(LANG.api_hf_scale);
    globalThis.hifix.denoise.setTitle(LANG.api_hf_denoise);
    globalThis.hifix.steps.setTitle(LANG.api_hf_steps);
    globalThis.hifix.imagesrCreativity?.setTitle(LANG.api_hf_imagesr_creativity);
    globalThis.hifix.imagesrMode?.setTitle(LANG.api_hf_imagesr_mode);
    globalThis.hifix.imagesrModel?.setTitle(LANG.api_hf_imagesr_model_path);
    globalThis.hifix.imagesrTransformerWeights?.setTitle(LANG.api_hf_imagesr_transformer_weights);
    globalThis.hifix.imagesrDtype?.setTitle(LANG.api_hf_imagesr_dtype_mode);
    globalThis.hifix.imagesrPassMode?.setTitle(LANG.api_hf_imagesr_pass_mode);
    globalThis.hifix.imagesrResizeMethod?.setTitle(LANG.api_hf_imagesr_resize_method);
    globalThis.hifix.imagesrAttention?.setTitle(LANG.api_hf_imagesr_attention);
    if (globalThis.hifix.imagesrMode) {
        globalThis.hifix.imagesrMode.setValue(LANG.api_hf_imagesr_mode, imagesrModeLabels(LANG));
        globalThis.hifix.imagesrMode.updateDefaults(imagesrModeLabelFromKey(LANG, globalThis.globalSettings.api_hf_imagesr_mode));
    }
    globalThis.generate.generate_hires_imagesr_2x?.setTitle?.(LANG.run_hires_imagesr_2x_button);
    globalThis.generate.generate_hires_imagesr_4x?.setTitle?.(LANG.run_hires_imagesr_4x_button);
    syncHifixImagesrUi();

    globalThis.refiner.model.setTitle(LANG.api_refiner_model);
    globalThis.refiner.addnoise.setTitle(LANG.api_refiner_add_noise);
    globalThis.refiner.ratio.setTitle(LANG.api_refiner_ratio);
    globalThis.refiner.vpred.setTitle(LANG.vpred);
    globalThis.refiner.vpred.setValue(LANG.vpred, [LANG.vpred_auto, LANG.vpred_on, LANG.vpred_on_zsnr, LANG.vpred_off]);

    globalThis.aiPrompt?.refreshLanguage?.();

    globalThis.overlay.buttons.reload();

    if(!skipLoRA) {
        globalThis.lora.reload();
        globalThis.controlnet.reload();
        globalThis.jsonlist.reload();
        globalThis.aDetailer.reload();
    }

    if(!skipRightClick) {
        globalThis.rightClick.updateLanguage();
    }

    globalThis.mainGallery?.updateCompareLanguage?.();

    globalThis.imageInfo.updateHintText(LANG.image_info_drag_hint_top, LANG.image_info_drag_hint_bottom);

    hiresCalculate();
    updateUiLayoutLanguage();
}

// eslint-disable-next-line sonarjs/cognitive-complexity
export function updateSettings() {
    if(!safeCheck)
        return;    

    invalidateImageSRValidationCache();
    const SETTINGS = globalThis.globalSettings;
    const LANG = globalThis.cachedFiles.language[SETTINGS.language];

    globalThis.dropdownList.languageList.updateDefaults(LANG.language);

    globalThis.aiPrompt?.syncFromSettings?.();

    globalThis.generate.regionalCondition.setValue(SETTINGS.regional_condition);
    globalThis.regional.swap?.setValue?.(SETTINGS.regional_swap);
    globalThis.regional.overlap_ratio.setValue(SETTINGS.regional_overlap_ratio);
    globalThis.regional.image_ratio.setValue(SETTINGS.regional_image_ratio);
    globalThis.regional.str_left.setValue(SETTINGS.regional_str_left);
    globalThis.regional.str_right.setValue(SETTINGS.regional_str_right);
    globalThis.regional.option_left.updateDefaults(SETTINGS.regional_option_left);
    globalThis.regional.option_right.updateDefaults(SETTINGS.regional_option_right);

    globalThis.generate.model_filter.setValue(SETTINGS.model_filter);
    globalThis.generate.model_filter_keyword.setValue(SETTINGS.model_filter_keyword);
    globalThis.generate.model_filter_keyword_diffusion.setValue(SETTINGS.model_filter_keyword_diffusion);
    globalThis.generate.search_modelinsubfolder.setValue(SETTINGS.search_modelinsubfolder);    
    globalThis.generate.model_path_comfyui.setValue(SETTINGS.model_path_comfyui);
    globalThis.generate.model_path_webui.setValue(SETTINGS.model_path_webui);
    globalThis.generate.image_save_path_comfyui.setValue(SETTINGS.image_save_path_comfyui);
    globalThis.generate.image_save_path_webui.setValue(SETTINGS.image_save_path_webui);
    globalThis.generate.image_save_embed_character_name.setValue(SETTINGS.image_save_embed_character_name);
    globalThis.generate.webui_auth.setValue(SETTINGS.webui_auth);
    globalThis.generate.webui_auth_enable.updateDefaults(SETTINGS.webui_auth_enable);
    globalThis.generate.busy_retry_seconds.setValue(SETTINGS.busy_retry_seconds);
    globalThis.generate.busy_retry_counts.setValue(SETTINGS.busy_retry_counts);
    applyWsServiceSettings();
    applySaacReadonlyUi();
    refreshFavoriteHotkeyButtons();
    globalThis.generate.queueAutostart.setValue(SETTINGS.generate_auto_start);
    globalThis.generate.queueAutostart_dummy.setValue(SETTINGS.generate_auto_start);
    updateQueuePausedBorder();

    globalThis.characterList.updateDefaults(SETTINGS.character1, SETTINGS.character2, SETTINGS.character3, 'None');
    {
        const weights = characterDropdownWeights(SETTINGS.weights4dropdownlist);
        globalThis.characterList.setTextValue(0, weights[0]);
        globalThis.characterList.setTextValue(1, weights[1]);
        globalThis.characterList.setTextValue(2, weights[2]);
        globalThis.characterListRegional.updateDefaults(SETTINGS.character_left, SETTINGS.character_right, 'None', 'None');
        globalThis.characterListRegional.setTextValue(0, weights[3]);
        globalThis.characterListRegional.setTextValue(1, weights[4]);
    }
    globalThis.characterChipBar?.refresh?.();
    void globalThis.refreshCharacterThumbs?.();
    
    globalThis.generate.tag_assist.setValue(SETTINGS.tag_assist);
    globalThis.generate.wildcard_random.setValue(SETTINGS.wildcard_random);

    {
        const catalog = SETTINGS.view_tags_user || { angle: [], camera: [], background: [], style: [], _colors: {} };
        SETTINGS.view_tags_user = catalog;
        if (globalThis.cachedFiles) {
            globalThis.cachedFiles.viewTagsUser = catalog;
        }
        if (typeof globalThis.viewTagBar?.syncFromSettings === 'function') {
            globalThis.viewTagBar.syncFromSettings();
        } else {
            globalThis.viewTagBar?.setItems?.(SETTINGS.view_tag_items || []);
        }
        if (SETTINGS.prompt_pinned_tags && globalThis.globalSettings) {
            globalThis.globalSettings.prompt_pinned_tags = SETTINGS.prompt_pinned_tags;
        }
        globalThis.promptPinnedBars?.syncFromSettings?.();
    }

    // need more careful for sampler and scheduler due to different list
    if (SETTINGS.api_interface==='ComfyUI') {
        if(checkElement(SETTINGS.api_model_sampler, SAMPLER_COMFYUI)) {
            globalThis.generate.sampler.updateDefaults(SETTINGS.api_model_sampler);
        } else {
            console.warn(CAT, `Sampler ${SETTINGS.api_model_sampler} not found in ComfyUI list, setting to default.`);
            globalThis.generate.sampler.updateDefaults(SAMPLER_COMFYUI[0]);
        }
        if(checkElement(SETTINGS.api_model_scheduler, SCHEDULER_COMFYUI)) {
            globalThis.generate.scheduler.updateDefaults(SETTINGS.api_model_scheduler);
        } else {
            console.warn(CAT, `Scheduler ${SETTINGS.api_model_scheduler} not found in ComfyUI list, setting to default.`);
            globalThis.generate.scheduler.updateDefaults(SCHEDULER_COMFYUI[0]);
        }   
    } else {
        if(checkElement(SETTINGS.api_model_sampler, SAMPLER_WEBUI)) {
            globalThis.generate.sampler.updateDefaults(SETTINGS.api_model_sampler);
        } else {
            console.warn(CAT, `Sampler ${SETTINGS.api_model_sampler} not found in WebUI list, setting to default.`);
            globalThis.generate.sampler.updateDefaults(SAMPLER_WEBUI[0]);
        }
        if(checkElement(SETTINGS.api_model_scheduler, SCHEDULER_WEBUI)) {
            globalThis.generate.scheduler.updateDefaults(SETTINGS.api_model_scheduler);
        } else {    
            console.warn(CAT, `Scheduler ${SETTINGS.api_model_scheduler} not found in WebUI list, setting to default.`);
            globalThis.generate.scheduler.updateDefaults(SCHEDULER_WEBUI[0]);
        }
    }

    if (globalThis.globalSettings.api_model_type === 'Stable Diffusion') {
        globalThis.dropdownList.model.updateDefaults(SETTINGS.api_model_file_select);
    } else {
        globalThis.dropdownList.model.updateDefaults(SETTINGS.api_model_file_diffusion_select);
    }
    globalThis.dropdownList.model_type.updateDefaults(SETTINGS.api_model_type);
    globalThis.dropdownList.vae_unet.updateDefaults(SETTINGS.api_vae_unet_model);
    globalThis.dropdownList.vae_sdxl.updateDefaults(SETTINGS.api_vae_sdxl_model);
    globalThis.dropdownList.vae_sdxl_override.setValue(SETTINGS.api_vae_sdxl_override);
    globalThis.dropdownList.forge_override_vae?.setValue(SETTINGS.api_forge_override_vae === true);
    globalThis.dropdownList.forge_compute_fp16?.setValue(SETTINGS.api_forge_compute_fp16 === true);
    globalThis.dropdownList.forge_sage_fp16_cast?.setValue(SETTINGS.api_forge_sage_fp16_cast === true);
    {
        const mode = ['auto', 'direct', 'tiled'].includes(SETTINGS.api_forge_override_vae_mode)
            ? SETTINGS.api_forge_override_vae_mode
            : 'auto';
        SETTINGS.api_forge_override_vae_mode = mode;
        globalThis.dropdownList.forge_override_vae_mode?.updateDefaults(mode);
        const modeHost = document.querySelector('.forge-override-vae-mode');
        if (modeHost) modeHost.hidden = SETTINGS.api_forge_override_vae !== true;
    }
    globalThis.dropdownList.diffusion_model_weight_dtype.updateDefaults(SETTINGS.api_model_file_diffusion_weight_dtype);
    globalThis.dropdownList.textencoder.updateDefaults(SETTINGS.api_model_file_text_encoder);
    globalThis.dropdownList.textencoder_type.updateDefaults(SETTINGS.api_model_file_text_encoder_type);
    globalThis.dropdownList.textencoder_device.updateDefaults(SETTINGS.api_model_file_text_encoder_device);
    globalThis.skipLayer?.double_layers?.setValue(SETTINGS.skip_double_layers ?? '');
    globalThis.skipLayer?.single_layers?.setValue(SETTINGS.skip_single_layers ?? '22');
    globalThis.skipLayer?.start_percent?.setValue(SETTINGS.skip_start_percent ?? 0);
    globalThis.skipLayer?.end_percent?.setValue(SETTINGS.skip_end_percent ?? 1);    

    globalThis.dropdownList.vpred.updateDefaults(SETTINGS.api_model_file_vpred);
    globalThis.dropdownList.thumb_select.updateDefaults(SETTINGS.thumb_select);
    globalThis.generate.seed.setValue(SETTINGS.random_seed);
    globalThis.generate.cfg.setValue(SETTINGS.cfg);
    globalThis.generate.step.setValue(SETTINGS.step);
    globalThis.generate.aspectLock?.unlock?.({ persistState: false, refreshLayer: false });
    globalThis.generate.width.setValue(SETTINGS.width);
    globalThis.generate.height.setValue(SETTINGS.height);
    globalThis.generate.aspectLock?.restoreFromSettings?.(SETTINGS);
    globalThis.generate.batch.setValue(SETTINGS.batch);    
    globalThis.generate.landscape.setValue(SETTINGS.api_image_landscape);
    hiresCalculate();
    globalThis.generate.boundingEnable?.setValue(Boolean(SETTINGS.bounding_enable));
    globalThis.bounding?.setBoxes(SETTINGS.bounding_boxes);
    globalThis.bounding?.applyToolSettings?.();
    globalThis.bounding?.syncCanvas();
    globalThis.generate.scrollToLatest.setValue(SETTINGS.scroll_to_last);
    globalThis.generate.gridSize.setValue(SETTINGS.gallery_grid_size ?? GRID_SIZE_DEFAULT);

    globalThis.prompt.common.setValue(SETTINGS.custom_prompt);
    globalThis.prompt.positive.setValue(SETTINGS.api_prompt);
    globalThis.prompt.positive_right.setValue(SETTINGS.regional_api_prompt_right);
    globalThis.prompt.negative.setValue(SETTINGS.api_neg_prompt);
    globalThis.prompt.exclude.setValue(SETTINGS.prompt_ban);
    globalThis.prompt.autoResize.setValue(SETTINGS.ptompt_textbox_autoresize);
    globalThis.prompt.aliasConvert?.setValue?.(Boolean(SETTINGS.ptompt_textbox_alias_convert));
    globalThis.prompt.fontSize.setValue(SETTINGS.ptompt_textbox_fontsize);
    // Session-only pin; never persisted — always reset when settings load/switch.
    globalThis.prompt.fullPreview?.setValue?.(false);
    globalThis.aiPrompt?.syncFromSettings?.();

    globalThis.generate.api_interface.updateDefaults(SETTINGS.api_interface);
    globalThis.generate.api_preview_refresh_time.setValue(SETTINGS.api_preview_refresh_time);
    globalThis.generate.api_address.setValue(SETTINGS.api_addr);

    globalThis.generate.hifix.setValue(SETTINGS.api_hf_enable);
    globalThis.generate.hifix_dummy.setValue(SETTINGS.api_hf_enable);
    globalThis.hifix.scale.setValue(SETTINGS.api_hf_scale);
    globalThis.hifix.denoise.setValue(SETTINGS.api_hf_denoise);
    globalThis.hifix.model.updateDefaults(SETTINGS.api_hf_upscaler_selected);

    globalThis.hifix.colorTransfer.updateDefaults(SETTINGS.api_hf_colortransfer);
    globalThis.hifix.randomSeed.setValue(SETTINGS.api_hf_random_seed);
    globalThis.hifix.steps.setValue(SETTINGS.api_hf_steps);
    globalThis.hifix.imagesrCreativity?.setValue(SETTINGS.api_hf_imagesr_creativity);
    globalThis.hifix.imagesrModel?.setValue(SETTINGS.api_hf_imagesr_model);
    globalThis.hifix.imagesrTransformerWeights?.setValue(SETTINGS.api_hf_imagesr_transformer_weights);
    globalThis.hifix.imagesrDtype?.updateDefaults(unwrapUiValue(SETTINGS.api_hf_imagesr_dtype_mode));
    globalThis.hifix.imagesrPassMode?.updateDefaults(unwrapUiValue(SETTINGS.api_hf_imagesr_pass_mode));
    globalThis.hifix.imagesrResizeMethod?.updateDefaults(unwrapUiValue(SETTINGS.api_hf_imagesr_resize_method));
    globalThis.hifix.imagesrAttention?.updateDefaults(unwrapUiValue(SETTINGS.api_hf_imagesr_attention));
    globalThis.hifix.imagesrMode?.updateDefaults(imagesrModeLabelFromKey(LANG, SETTINGS.api_hf_imagesr_mode));
    globalThis.hifix.model.setOptions(globalThis.cachedFiles.upscalerList, null, LANG.api_hf_upscaler_selected, SETTINGS.api_hf_upscaler_selected);
    syncHifixImagesrUi();

    globalThis.generate.controlnet?.setValue(SETTINGS.api_controlnet_enable === true);
    globalThis.generate.adetailer?.setValue(SETTINGS.api_adetailer_enable === true);
    globalThis.generate.generate_hires?.syncFromGallery?.();

    globalThis.generate.refiner.setValue(SETTINGS.api_refiner_enable);
    globalThis.generate.refiner_dummy.setValue(SETTINGS.api_refiner_enable);
    globalThis.refiner.addnoise.setValue(SETTINGS.api_refiner_add_noise);    
    globalThis.refiner.model.updateDefaults(SETTINGS.api_refiner_model);
    globalThis.refiner.vpred.updateDefaults(SETTINGS.api_refiner_model_vpred);
    globalThis.refiner.ratio.setValue(SETTINGS.api_refiner_ratio);

    void callback_api_model_type(0, [globalThis.dropdownList.model_type.getValue()]); //Model Type
    callback_regional_condition(globalThis.generate.regionalCondition.getValue()); //Regional Condition
    
    globalThis.generate.galleryPreviewToggle?.setValue(globalThis.globalSettings.gallery_preview);  // Update the gallery preview toggle checkbox to reflect the current setting
}

export function applySaacReadonlyUi() {
    const readonlyBox = globalThis.generate?.ws_saac_readonly;
    if (!readonlyBox) {
        return;
    }

    const readonly = globalThis.globalSettings?.ws_saac_readonly !== false;
    readonlyBox.setValue(readonly);

    if (globalThis.inBrowser) {
        readonlyBox.setEnable(false);
        return;
    }

    readonlyBox.setEnable(true);
}

export function applyWsServiceLock(running) {
    if (!globalThis.generate?.ws_addr || !globalThis.generate?.ws_port) {
        return;
    }
    globalThis.generate.ws_addr.setEnable(!running);
    globalThis.generate.ws_port.setEnable(!running);
}

export function applyWsServiceSettings() {
    if (globalThis.inBrowser || !globalThis.generate?.ws_service) {
        return;
    }

    const SETTINGS = globalThis.globalSettings;
    const runtime = globalThis.wsServiceRuntime;
    if (runtime?.running) {
        SETTINGS.ws_service = true;
        SETTINGS.ws_addr = runtime.addr;
        SETTINGS.ws_port = runtime.port;
        globalThis.generate.ws_service.setValue(true);
        globalThis.generate.ws_addr.setValue(runtime.addr);
        globalThis.generate.ws_port.setValue(String(runtime.port));
        applyWsServiceLock(true);
    } else {
        SETTINGS.ws_service = false;
        globalThis.generate.ws_service.setValue(false);
        globalThis.generate.ws_addr.setValue(SETTINGS.ws_addr);
        globalThis.generate.ws_port.setValue(String(SETTINGS.ws_port));
        applyWsServiceLock(false);
    }
}