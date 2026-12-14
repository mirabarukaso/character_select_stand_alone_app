import { callback_generate_start } from '../callbacks.js';
import {
  createHiFix,
  extractAPISecure,
  extractHostPort,
  fileToBase64,
  formatImageSRDirectLabel,
  generateRandomSeed,
  getImageDataDimensions,
  hashHiresSubmit,
  rememberHiresSubmit,
  restoreGenerateIdleButtons,
} from '../generate.js';
import { from_renderer_generate_updatePreview } from '../generate_backend.js';
import { sendWebSocketMessage } from '../../webserver/front/wsRequest.js';
import { validateImageSRBeforeGenerate } from './validateImageSR.js';

/**
 * Gallery ImageSR via generate queue (ComfyUI hiresFromImage, WebUI img2img script).
 * @param {{ imageData: string, scale: number, seed: number|string }} params
 */
export async function runImageSRDirectFromImage({ imageData, scale, seed }) {
  const apiInterface = globalThis.generate?.api_interface?.getValue?.();
  if (apiInterface !== 'ComfyUI' && apiInterface !== 'WebUI') {
    return;
  }
  if (!imageData) {
    return;
  }
  if (seed === null || seed === undefined || seed === '') {
    return;
  }
  const hash = hashHiresSubmit(`imagesr${scale}:${seed}`);
  if (!rememberHiresSubmit(hash)) {
    return;
  }
  await callback_generate_start('normal', {
    loops: 1,
    runSame: false,
    hiresFromImage: true,
    seedOverride: seed,
    imageData,
    imagesrQuick: { mode: 'imagesr_replace', scale },
  });
}

function resolveImageInfoSeed(seedHint) {
  const fromHint = Number(seedHint);
  if (Number.isFinite(fromHint) && fromHint >= 0) {
    return fromHint;
  }
  const fromUi = Number(globalThis.generate?.seed?.getValue?.());
  if (Number.isFinite(fromUi) && fromUi >= 0) {
    return fromUi;
  }
  return generateRandomSeed();
}

async function scalePreviewDataUrl(imageData, maxWidth = 256, maxHeight = 384) {
  const src = String(imageData || '');
  if (!src) {
    return '';
  }
  const dataUrl = src.startsWith('data:') ? src : `data:image/png;base64,${src}`;
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxWidth / img.naturalWidth, maxHeight / img.naturalHeight);
      const width = Math.max(1, Math.round(img.naturalWidth * scale));
      const height = Math.max(1, Math.round(img.naturalHeight * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(dataUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      resolve(canvas.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => resolve('');
    img.src = dataUrl;
  });
}

function removeImagesrRestQueueSlot() {
  const qm = globalThis.queueManager;
  if (!qm?.getSlots) {
    return;
  }
  const slots = qm.getSlots();
  for (let i = 0; i < slots.length; i++) {
    const data = qm.getSlotValue?.(slots[i]);
    if (data?.queueManager?.genType === 'imagesrRest') {
      qm.removeAt(i);
      return;
    }
  }
}

async function runWebUIImageSRRestFromImage({ imageData, scale, seed }) {
  const SETTINGS = globalThis.globalSettings;
  const LANG = globalThis.cachedFiles?.language?.[SETTINGS.language] || {};
  const brownColor = SETTINGS.css_style === 'dark' ? 'BurlyWood' : 'Brown';
  const hifix = createHiFix(seed, 'WebUI', brownColor, true);
  hifix.enable = true;
  hifix.scale = scale;
  hifix.imagesr = {
    mode: 'imagesr_replace',
  };

  const imageSrOk = await validateImageSRBeforeGenerate(hifix, 'WebUI');
  if (!imageSrOk) {
    restoreGenerateIdleButtons();
    return;
  }

  const imageDims = await getImageDataDimensions(imageData);
  const imagesrLabel = formatImageSRDirectLabel(scale, imageDims, LANG);
  const preview = await scalePreviewDataUrl(imageData);
  globalThis.generate.showCancelButtons?.(true);
  globalThis.mainGallery?.showLoading?.(LANG.overlay_title, LANG.overlay_te, LANG.overlay_sec);
  globalThis.generate.loadingMessage = imagesrLabel;
  if (preview) {
    from_renderer_generate_updatePreview(preview);
  }

  // Show a queue row for ImageInfo REST (not processed by startQueue).
  const lockQueue = !globalThis.inGenerating;
  if (lockQueue) {
    globalThis.inGenerating = true;
    globalThis.queueManager?.attach?.(
      [imagesrLabel, imagesrLabel],
      {
        seed,
        queueManager: {
          genType: 'imagesrRest',
          apiInterface: 'WebUI',
          finalInfo: imagesrLabel,
          loop: 0,
          loops: 1,
          thumb: preview || '',
          id: imagesrLabel,
        },
      }
    );
  }

  const generateData = {
    addr: extractHostPort(globalThis.generate.api_address.getValue()),
    auth: extractAPISecure('WebUI'),
    uuid: globalThis.inBrowser ? globalThis.clientUUID : 'none',
    refresh: globalThis.generate.api_preview_refresh_time?.getValue?.() ?? 1,
    hifix,
    hiresFromImage: true,
    webuiImageData: imageData,
    seed,
  };

  let result;
  try {
    if (globalThis.inBrowser) {
      result = await sendWebSocketMessage({
        type: 'API',
        method: 'runWebUIImageSRUpscale',
        params: [generateData],
      });
    } else {
      result = await globalThis.api.runWebUIImageSRUpscale(generateData);
    }
  } catch (error) {
    result = `Error: ${error?.message || error}`;
  } finally {
    try {
      if (globalThis.inBrowser) {
        await sendWebSocketMessage({ type: 'API', method: 'stopPollingWebUI' });
      } else {
        await globalThis.api.stopPollingWebUI();
      }
    } catch {
      // ignore
    }
    if (lockQueue) {
      removeImagesrRestQueueSlot();
      globalThis.inGenerating = false;
    }
  }

  if (typeof result === 'string' && result.startsWith('Error')) {
    globalThis.overlay?.custom?.createErrorOverlay?.(result, result);
    restoreGenerateIdleButtons();
    return;
  }

  globalThis.mainGallery?.appendImageData?.(
    result,
    `${seed}`,
    imagesrLabel,
    globalThis.globalSettings.scroll_to_last,
    imagesrLabel
  );
  restoreGenerateIdleButtons();
}

/**
 * ImageInfo ImageSR 2× / 4×: ComfyUI uses generate; WebUI uses plugin REST /upscale.
 * @param {{ imageFile: File|Blob|string, scale: number, seed?: number|string }} params
 */
export async function runImageInfoImageSRDirect({ imageFile, scale, seed }) {
  const apiInterface = globalThis.generate?.api_interface?.getValue?.();
  if (apiInterface !== 'ComfyUI' && apiInterface !== 'WebUI') {
    return;
  }
  if (!imageFile) {
    return;
  }
  const imageData = await fileToBase64(imageFile);
  if (!imageData) {
    return;
  }
  const resolvedSeed = resolveImageInfoSeed(seed);

  if (apiInterface === 'ComfyUI') {
    const hifixProbe = createHiFix(resolvedSeed, 'ComfyUI', 'Brown', true);
    hifixProbe.imagesr = { mode: 'imagesr_replace' };
    const imageSrOk = await validateImageSRBeforeGenerate(hifixProbe, 'ComfyUI');
    if (!imageSrOk) {
      restoreGenerateIdleButtons();
      return;
    }
    await runImageSRDirectFromImage({ imageData, scale, seed: resolvedSeed });
    return;
  }

  await runWebUIImageSRRestFromImage({ imageData, scale, seed: resolvedSeed });
}
