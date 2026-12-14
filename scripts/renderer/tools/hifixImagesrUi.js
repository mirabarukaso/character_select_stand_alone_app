import { hiresCalculate } from './hiresCalculation.js';

export const IMAGESR_MODE_KEYS = ['classic', 'imagesr_replace', 'imagesr_i2i'];

export function imagesrModeLabels(lang) {
  return [
    lang?.api_hf_imagesr_mode_classic || 'Classic (upscaler)',
    lang?.api_hf_imagesr_mode_replace || 'Output only',
    lang?.api_hf_imagesr_mode_i2i || 'Upscale + HiFix pass',
  ];
}

export function unwrapUiValue(value) {
  let current = value;
  while (Array.isArray(current)) {
    current = current.length ? current[0] : '';
  }
  return current;
}

export function imagesrModeKeyFromLabel(lang, label) {
  const raw = unwrapUiValue(label);
  const labels = imagesrModeLabels(lang);
  const index = labels.indexOf(raw);
  if (index >= 0) {
    return IMAGESR_MODE_KEYS[index];
  }
  if (IMAGESR_MODE_KEYS.includes(raw)) {
    return raw;
  }
  return 'classic';
}

export function imagesrModeLabelFromKey(lang, key) {
  const index = IMAGESR_MODE_KEYS.indexOf(key);
  if (index < 0) {
    return imagesrModeLabels(lang)[0];
  }
  return imagesrModeLabels(lang)[index];
}

export function getStoredImageSRMode() {
  const raw = unwrapUiValue(globalThis.globalSettings?.api_hf_imagesr_mode);
  if (IMAGESR_MODE_KEYS.includes(raw)) {
    return raw;
  }
  const lang = globalThis.cachedFiles?.language?.[globalThis.globalSettings?.language];
  return imagesrModeKeyFromLabel(lang, raw);
}

function apiInterface() {
  return globalThis.generate?.api_interface?.getValue?.() || globalThis.globalSettings?.api_interface;
}

function isImageSRApi() {
  const api = apiInterface();
  return api === 'ComfyUI' || api === 'WebUI';
}

function setSliderRange(slider, { min, max, step }) {
  if (!slider?.setRange) return;
  slider.setRange({ min, max, step });
}

function setBlockDisplay(selector, show) {
  const el = document.querySelector(selector);
  if (el) {
    el.style.display = show ? '' : 'none';
  }
}

function setRowClass(selector, className, on) {
  const el = document.querySelector(selector);
  if (el) {
    el.classList.toggle(className, on);
  }
}

export function syncHifixImagesrUi() {
  const imagesrApi = isImageSRApi();
  const mode = getStoredImageSRMode();
  const isClassic = mode === 'classic';
  const isI2i = mode === 'imagesr_i2i';
  const isReplace = mode === 'imagesr_replace';
  const isComfy = apiInterface() === 'ComfyUI';

  const showModePicker = imagesrApi;
  const showImagesrFields = imagesrApi && !isClassic;
  const showClassicHifix = !imagesrApi || isClassic || isI2i;
  // ImageSR (+ HiFix) upscales via ImageSR; classic upscaler dropdown is only for classic mode.
  const showClassicUpscaler = !imagesrApi || isClassic;
  // ComfyUI ImageSR still runs Color Transfer after upscale; WebUI has no equivalent.
  const showColorTransfer = isComfy && (showClassicHifix || isReplace);

  setBlockDisplay('.highres-fix-imagesr-settings', showModePicker);
  setBlockDisplay('.highres-fix-imagesr-detail-fields', showImagesrFields);
  setBlockDisplay('.hires-fix-imagesr-creativity', showImagesrFields);
  setBlockDisplay('.highres-fix-row-classic-upscaler', showClassicUpscaler);
  setBlockDisplay('.highres-fix-row-classic-extra', showClassicHifix || showColorTransfer);
  setBlockDisplay('.hires-fix-color-transfer', showColorTransfer);
  setBlockDisplay('.hires-fix-denoise', showClassicHifix);
  setBlockDisplay('.hires-fix-random-seed', showClassicHifix);
  setBlockDisplay('.hires-fix-steps', showClassicHifix);
  setRowClass('.highres-fix-row-scale', 'has-imagesr-creativity', showImagesrFields);

  globalThis.hifix?.imagesrCreativity?.setEnable?.(showImagesrFields);

  if (globalThis.hifix?.scale) {
    if (showImagesrFields) {
      setSliderRange(globalThis.hifix.scale, { min: 1, max: 8, step: 0.1 });
    } else {
      setSliderRange(globalThis.hifix.scale, { min: 1, max: 2, step: 0.1 });
    }
  }

  globalThis.hifix?.denoise?.setEnable?.(showClassicHifix);
  globalThis.hifix?.steps?.setEnable?.(showClassicHifix);
  globalThis.hifix?.imagesrModel?.setEnable?.(showImagesrFields);
  globalThis.hifix?.imagesrTransformerWeights?.setEnable?.(showImagesrFields);

  hiresCalculate();
}