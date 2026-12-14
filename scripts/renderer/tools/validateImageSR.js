import { sendWebSocketMessage } from '../../webserver/front/wsRequest.js';
import { extractAPISecure, extractHostPort } from '../generate.js';
import { getStoredImageSRMode, unwrapUiValue } from './hifixImagesrUi.js';

// Directory check once per path/dtype. Cleared on Settings switch only.
let cachedValidation = { key: '', ok: false, issues: null };

function readValidateField(widget, settingsKey) {
  const settings = globalThis.globalSettings || {};
  const fromWidget = unwrapUiValue(widget?.getValue?.());
  if (fromWidget != null && fromWidget !== '') {
    return fromWidget;
  }
  return unwrapUiValue(settings[settingsKey]);
}

function buildValidateParams(hifix) {
  const imagesr = hifix?.imagesr || {};
  return {
    model: unwrapUiValue(imagesr.model) || readValidateField(globalThis.hifix?.imagesrModel, 'api_hf_imagesr_model'),
    transformerWeights: unwrapUiValue(imagesr.transformerWeights)
      || readValidateField(globalThis.hifix?.imagesrTransformerWeights, 'api_hf_imagesr_transformer_weights'),
    dtypeMode: unwrapUiValue(imagesr.dtypeMode)
      || readValidateField(globalThis.hifix?.imagesrDtype, 'api_hf_imagesr_dtype_mode')
      || 'fp16_cast',
  };
}

function validationCacheKey(params, apiInterface) {
  return JSON.stringify({
    api: apiInterface || '',
    model: String(params.model || '').trim(),
    transformerWeights: String(params.transformerWeights || '').trim(),
    dtypeMode: String(params.dtypeMode || '').trim(),
    webuiAddr: String(params.webuiAddr || '').trim(),
    comfyAddr: String(params.comfyAddr || '').trim(),
  });
}

export function invalidateImageSRValidationCache() {
  cachedValidation = { key: '', ok: false, issues: null };
}

export function formatImageSRValidationIssues(issues, lang) {
  if (!issues?.length) {
    return lang?.imagesr_validate_unknown || 'Kandinsky ImageSR path validation failed.';
  }
  return issues.map((item) => {
    const template = lang?.[item.code] || item.code;
    if (item.detail) {
      return template.replace('{0}', item.detail);
    }
    return template;
  }).join('\n');
}

function reportImageSRValidationFailure(issues) {
  const lang = globalThis.cachedFiles?.language?.[globalThis.globalSettings?.language] || {};
  const message = formatImageSRValidationIssues(issues, lang);
  globalThis.overlay?.custom?.createErrorOverlay?.(message, message);
}

export async function validateImageSRBeforeGenerate(hifix, apiInterface) {
  const mode = hifix?.imagesr?.mode ?? getStoredImageSRMode();
  if (mode === 'classic') {
    return true;
  }
  const params = buildValidateParams(hifix);
  if (apiInterface === 'WebUI') {
    params.webuiAddr = extractHostPort(globalThis.generate.api_address.getValue());
    params.webuiAuth = extractAPISecure('WebUI');
  } else if (apiInterface === 'ComfyUI') {
    params.comfyAddr = extractHostPort(globalThis.generate.api_address.getValue());
  }
  const key = validationCacheKey(params, apiInterface);
  if (cachedValidation.key === key) {
    if (cachedValidation.ok) {
      return true;
    }
    reportImageSRValidationFailure(cachedValidation.issues);
    return false;
  }

  let result;
  if (globalThis.inBrowser) {
    result = await sendWebSocketMessage({ type: 'API', method: 'validateKandinskyImageSR', params: [params] });
  } else {
    result = await globalThis.api.validateKandinskyImageSR(params);
  }
  cachedValidation = {
    key,
    ok: Boolean(result?.ok),
    issues: result?.issues || [{ code: 'imagesr_validate_unknown' }],
  };
  if (cachedValidation.ok) {
    return true;
  }
  reportImageSRValidationFailure(cachedValidation.issues);
  return false;
}