const CAT = '[kandinskyImageSR]';

export const IMAGE_SR_LOAD_ID = '901';
export const IMAGE_SR_UPSCALE_ID = '902';
export const IMAGE_SR_LOAD_CLASS = 'LoadKandinskyImageSR_miraSubPack';
export const IMAGE_SR_UPSCALE_CLASS = 'KandinskyImageSRUpscale_miraSubPack';
export const COMFY_IMAGESR_NODE_CLASSES = [IMAGE_SR_LOAD_CLASS, IMAGE_SR_UPSCALE_CLASS];
export const COMFY_IMAGESR_PLUGIN_URL = 'https://github.com/mirabarukaso/ComfyUI_MiraSubPack';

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

export function resolveImageSRMode(hifix) {
  const mode = scalarField(hifix?.imagesr?.mode, 'classic');
  if (mode !== 'classic' && mode !== 'imagesr_replace' && mode !== 'imagesr_i2i') {
    return 'classic';
  }
  return mode;
}

export function isImageSRActive(hifix) {
  return Boolean(hifix?.enable) && resolveImageSRMode(hifix) !== 'classic';
}

export function shouldFallbackImageSRClassic(hifix) {
  if (!isImageSRActive(hifix)) {
    return false;
  }
  if (String(hifix?.model ?? '').includes('Latent')) {
    console.warn(CAT, 'Latent hires upscaler is incompatible with ImageSR; using classic hires.');
    return true;
  }
  return false;
}

/**
 * @param {object} workflow
 * @param {object} hifix
 */
export function injectImageSRNodes(workflow, hifix) {
  const imagesr = hifix.imagesr || {};
  const creativity = Number(scalarField(imagesr.creativity, 4));
  workflow[IMAGE_SR_LOAD_ID] = {
    inputs: {
      model: scalarField(imagesr.model, ''),
      transformer_weights: scalarField(imagesr.transformerWeights, ''),
      dtype_mode: scalarField(imagesr.dtypeMode, 'fp16_cast'),
      compile_vae_decoder: false,
      compile_vae_encoder: false,
      compile_dit: false,
      attention: scalarField(imagesr.attention, 'native'),
    },
    class_type: IMAGE_SR_LOAD_CLASS,
    _meta: { title: 'Load Kandinsky ImageSR 2.0 (miraSubPack)' },
  };
  workflow[IMAGE_SR_UPSCALE_ID] = {
    inputs: {
      imagesr_model: [IMAGE_SR_LOAD_ID, 0],
      image: ['0', 0],
      scale: Number(hifix.scale) || 1,
      resize_method: scalarField(imagesr.resizeMethod, 'lanczos'),
      pass_mode: scalarField(imagesr.passMode, 'auto'),
      creativity: Number.isFinite(creativity) ? creativity : 4,
    },
    class_type: IMAGE_SR_UPSCALE_CLASS,
    _meta: { title: 'Upscale with Kandinsky ImageSR 2.0 (miraSubPack)' },
  };
}

/**
 * @typedef {{
 *   imageSource: [string, number],
 *   refImage: [string, number],
 *   encodeId?: string,
 *   upscaleIds?: string[],
 *   latentUpscaleId?: string,
 *   samplerId?: string,
 *   decodeId?: string,
 *   colorTransferId?: string,
 *   saveId: string,
 *   skipColorTransfer: boolean,
 * }} ImageSRProfile
 */

/**
 * @param {object} workflow
 * @param {object} hifix
 * @param {ImageSRProfile} profile
 */
// eslint-disable-next-line sonarjs/cognitive-complexity
export function applyImageSRHifix(workflow, hifix, profile) {
  if (!isImageSRActive(hifix) || shouldFallbackImageSRClassic(hifix)) {
    return workflow;
  }
  const mode = resolveImageSRMode(hifix);

  injectImageSRNodes(workflow, hifix);
  workflow[IMAGE_SR_UPSCALE_ID].inputs.image = profile.imageSource;
  workflow[IMAGE_SR_UPSCALE_ID].inputs.scale = Number(hifix.scale) || 1;

  const toPrune = new Set(profile.upscaleIds || []);
  if (profile.latentUpscaleId) {
    toPrune.add(profile.latentUpscaleId);
  }

  if (mode === 'imagesr_i2i') {
    if (profile.encodeId && workflow[profile.encodeId]) {
      workflow[profile.encodeId].inputs.pixels = [IMAGE_SR_UPSCALE_ID, 0];
    }
    for (const id of toPrune) {
      delete workflow[id];
    }
    return workflow;
  }

  if (mode === 'imagesr_replace') {
    if (profile.skipColorTransfer) {
      if (workflow[profile.saveId]) {
        workflow[profile.saveId].inputs.images = [IMAGE_SR_UPSCALE_ID, 0];
      }
    } else if (profile.colorTransferId && workflow[profile.colorTransferId]) {
      workflow[profile.colorTransferId].inputs.src_image = [IMAGE_SR_UPSCALE_ID, 0];
      if (profile.refImage) {
        workflow[profile.colorTransferId].inputs.ref_image = profile.refImage;
      }
    } else if (workflow[profile.saveId]) {
      workflow[profile.saveId].inputs.images = [IMAGE_SR_UPSCALE_ID, 0];
    }

    const replacePrune = [...toPrune];
    if (profile.encodeId) replacePrune.push(profile.encodeId);
    if (profile.samplerId) replacePrune.push(profile.samplerId);
    if (profile.decodeId) replacePrune.push(profile.decodeId);
    for (const id of replacePrune) {
      delete workflow[id];
    }
    // Clear saver prompt links before prune so TextBox 32/33 become unreachable.
    if (workflow[profile.saveId]?.inputs) {
      const save = workflow[profile.saveId].inputs;
      save.modelname = 'imageSR';
      save.sampler_name = 'none';
      save.scheduler = 'none';
      save.positive = '';
      save.negative = '';
    }
    pruneUnreachableNodes(workflow, profile.saveId);
  }

  return workflow;
}

function pruneUnreachableNodes(workflow, saveId) {
  const reachable = new Set();
  const stack = [String(saveId)];
  while (stack.length > 0) {
    const id = stack.pop();
    if (reachable.has(id) || !workflow[id]) {
      continue;
    }
    reachable.add(id);
    const inputs = workflow[id].inputs || {};
    for (const value of Object.values(inputs)) {
      if (Array.isArray(value) && value[0] != null) {
        stack.push(String(value[0]));
      }
    }
  }
  for (const id of Object.keys(workflow)) {
    if (!reachable.has(id)) {
      delete workflow[id];
    }
  }
}

export const CHECKPOINT_HIFIX_IMAGESR_PROFILE = {
  imageSource: ['6', 0],
  refImage: ['6', 0],
  encodeId: '19',
  upscaleIds: ['25', '27'],
  latentUpscaleId: '46',
  samplerId: '20',
  decodeId: '18',
  colorTransferId: '28',
  saveId: '29',
};

export const UNET_HIFIX_IMAGESR_PROFILE = {
  imageSource: ['6', 0],
  refImage: ['6', 0],
  encodeId: '56',
  upscaleIds: ['54', '55'],
  samplerId: '61',
  decodeId: '58',
  colorTransferId: '62',
  saveId: '29',
};

export const HIRES_FROM_IMAGE_IMAGESR_PROFILE = {
  imageSource: ['1', 0],
  refImage: ['1', 0],
  encodeId: '19',
  upscaleIds: ['25', '27'],
  latentUpscaleId: '46',
  samplerId: '20',
  decodeId: '18',
  colorTransferId: '28',
  saveId: '29',
};

export const REGIONAL_HIFIX_IMAGESR_PROFILE = {
  imageSource: ['6', 0],
  refImage: ['6', 0],
  encodeId: '19',
  upscaleIds: ['25', '27'],
  latentUpscaleId: '58',
  samplerId: '20',
  decodeId: '18',
  colorTransferId: '28',
  saveId: '29',
};

export const REGIONAL_UNET_HIFIX_IMAGESR_PROFILE = {
  imageSource: ['6', 0],
  refImage: ['6', 0],
  encodeId: '62',
  upscaleIds: ['25', '27'],
  latentUpscaleId: '58',
  samplerId: '20',
  decodeId: '63',
  colorTransferId: '28',
  saveId: '29',
};