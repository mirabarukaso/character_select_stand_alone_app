/**
 * Forge Neo extension forge-kandinsky-imagesr-fp16 wiring for /sdapi/v1 and REST API.
 * @see F:\sd-webui-forge-neo\extensions\forge-kandinsky-imagesr-fp16\docs\api.md
 */

export const WEBUI_IMAGESR_SCRIPT_TITLE = 'Kandinsky ImageSR FP16';
export const WEBUI_IMAGESR_UPSCALER_NAME = 'Kandinsky ImageSR';
export const WEBUI_IMAGESR_EXTENSION_ID = 'forge-kandinsky-imagesr-fp16';
export const FORGE_IMAGESR_PLUGIN_URL = 'https://github.com/mirabarukaso/forge-kandinsky-imagesr-fp16';

/** Same rule as forge-turing-fp16 detection via GET /sdapi/v1/extensions. */
export function isWebUIExtensionEnabled(extensions, extensionId) {
  if (!Array.isArray(extensions)) {
    return false;
  }
  const want = String(extensionId || '').toLowerCase();
  return extensions.some((ext) => {
    const name = String(ext?.name || '').toLowerCase();
    return name === want && ext?.enabled !== false;
  });
}

export const WEBUI_MODE_OFF = 'Off';
export const WEBUI_MODE_DIRECT = 'Direct (no 2nd pass)';
export const WEBUI_MODE_AMPLIFIER = 'Upscaler then 2nd pass';

const COMPILE_OFF = false;

export function resolveWebUIImageSRMode(hifix) {
  const mode = scalarField(hifix?.imagesr?.mode, 'classic');
  if (mode === 'imagesr_replace') {
    return WEBUI_MODE_DIRECT;
  }
  if (mode === 'imagesr_i2i') {
    return WEBUI_MODE_AMPLIFIER;
  }
  return WEBUI_MODE_OFF;
}

export function isWebUIImageSRActive(hifix) {
  return Boolean(hifix?.enable) && resolveWebUIImageSRMode(hifix) !== WEBUI_MODE_OFF;
}

function scalarField(value, fallback) {
  let current = value;
  while (Array.isArray(current)) {
    current = current.length ? current[0] : fallback;
  }
  if (current == null || current === '') {
    return fallback;
  }
  return current;
}

function imagesrFields(hifix) {
  const imagesr = hifix?.imagesr || {};
  const creativity = Number(scalarField(imagesr.creativity, 4));
  return {
    model_path: scalarField(imagesr.model, ''),
    dtype_mode: scalarField(imagesr.dtypeMode, 'fp16_cast'),
    attention: scalarField(imagesr.attention, 'native'),
    pass_mode: scalarField(imagesr.passMode, 'auto'),
    creativity: Number.isFinite(creativity) ? creativity : 4,
    resize_method: scalarField(imagesr.resizeMethod, 'lanczos'),
    scale: Number(hifix?.scale ?? 2),
  };
}

/** txt2img always-on script args (has_mode, no scale in script — uses hr_scale on payload). */
export function buildWebUITxt2imgImageSRArgs(hifix) {
  const forgeMode = resolveWebUIImageSRMode(hifix);
  if (forgeMode === WEBUI_MODE_OFF) {
    return null;
  }
  const f = imagesrFields(hifix);
  return [
    forgeMode,
    f.model_path,
    f.dtype_mode,
    f.attention,
    f.pass_mode,
    f.creativity,
    f.resize_method,
    COMPILE_OFF,
    COMPILE_OFF,
    COMPILE_OFF,
  ];
}

/** img2img selectable script args (standalone ImageSR on init image). */
export function buildWebUIImg2imgImageSRScriptArgs(hifix) {
  const f = imagesrFields(hifix);
  return [
    f.model_path,
    f.dtype_mode,
    f.attention,
    f.scale,
    f.pass_mode,
    f.creativity,
    f.resize_method,
    COMPILE_OFF,
    COMPILE_OFF,
    COMPILE_OFF,
  ];
}

export function buildWebUIImageSRUpscaleBody(hifix, imageBase64) {
  const f = imagesrFields(hifix);
  return {
    image: imageBase64,
    scale: f.scale,
    creativity: f.creativity,
    pass_mode: f.pass_mode,
    resize_method: f.resize_method,
    model_path: f.model_path || undefined,
    dtype_mode: f.dtype_mode,
    attention: f.attention,
    compile_vae_decoder: COMPILE_OFF,
    compile_vae_encoder: COMPILE_OFF,
    compile_dit: COMPILE_OFF,
    // API direct only: force disk save (Settings Auto-save ignored for this request).
    save: true,
  };
}

/**
 * Merge always-on Kandinsky ImageSR FP16 into a txt2img payload.
 * @param {object} payload
 * @param {object} hifix
 */
export function applyKandinskyImageSRToWebUIPayload(payload, hifix) {
  if (!hifix?.enable) {
    return payload;
  }
  const args = buildWebUITxt2imgImageSRArgs(hifix);
  if (!args) {
    return payload;
  }
  const next = { ...payload, alwayson_scripts: { ...(payload.alwayson_scripts || {}) } };
  next.alwayson_scripts[WEBUI_IMAGESR_SCRIPT_TITLE] = { args };
  if (resolveWebUIImageSRMode(hifix) === WEBUI_MODE_AMPLIFIER) {
    next.hr_upscaler = WEBUI_IMAGESR_UPSCALER_NAME;
  }
  return next;
}

/** Strip data-URL prefix for WebUI APIs. */
export function webuiBase64FromImageData(imageData) {
  if (typeof imageData !== 'string') {
    return '';
  }
  const comma = imageData.indexOf(',');
  if (comma >= 0) {
    return imageData.slice(comma + 1);
  }
  return imageData;
}