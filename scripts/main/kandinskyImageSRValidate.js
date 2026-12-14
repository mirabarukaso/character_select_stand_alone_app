import fs from 'node:fs';
import path from 'node:path';

const CAT = '[kandinskyImageSRValidate]';

function hasSafetensorsWeight(subDir) {
  const preferred = path.join(subDir, 'diffusion_pytorch_model.safetensors');
  if (fs.existsSync(preferred)) {
    return { ok: true };
  }
  let names = [];
  try {
    names = fs.readdirSync(subDir);
  } catch {
    return { ok: false, code: 'imagesr_validate_read_dir', detail: subDir };
  }
  const safetensors = names.filter((n) => n.endsWith('.safetensors'));
  if (safetensors.length === 0) {
    return { ok: false, code: 'imagesr_validate_missing_weights', detail: subDir };
  }
  return { ok: true };
}

function validateLocalBundle(modelPath) {
  const issues = [];
  if (!fs.existsSync(modelPath)) {
    return { ok: false, issues: [{ code: 'imagesr_validate_model_not_dir', detail: modelPath }] };
  }
  let stat;
  try {
    stat = fs.statSync(modelPath);
  } catch {
    return { ok: false, issues: [{ code: 'imagesr_validate_model_not_dir', detail: modelPath }] };
  }
  if (!stat.isDirectory()) {
    return { ok: false, issues: [{ code: 'imagesr_validate_model_not_dir', detail: modelPath }] };
  }

  const indexPath = path.join(modelPath, 'model_index.json');
  if (!fs.existsSync(indexPath)) {
    issues.push({ code: 'imagesr_validate_missing_model_index', detail: indexPath });
  }

  const transformerDir = path.join(modelPath, 'transformer');
  const vaeDir = path.join(modelPath, 'vae');
  const transformerCfg = path.join(transformerDir, 'config.json');
  const vaeCfg = path.join(vaeDir, 'config.json');

  if (!fs.existsSync(transformerCfg)) {
    issues.push({ code: 'imagesr_validate_missing_transformer_config', detail: transformerCfg });
  } else {
    const tw = hasSafetensorsWeight(transformerDir);
    if (!tw.ok) {
      issues.push({ code: tw.code, detail: tw.detail });
    }
  }

  if (!fs.existsSync(vaeCfg)) {
    issues.push({ code: 'imagesr_validate_missing_vae_config', detail: vaeCfg });
  } else {
    const vw = hasSafetensorsWeight(vaeDir);
    if (!vw.ok) {
      issues.push({ code: vw.code, detail: vw.detail });
    }
  }

  return { ok: issues.length === 0, issues };
}

/**
 * @param {{ model?: string, transformerWeights?: string, dtypeMode?: string }} params
 * @returns {{ ok: boolean, issues: Array<{ code: string, detail?: string }> }}
 */
export function validateKandinskyImageSRPaths(params) {
  const issues = [];
  const model = String(params?.model ?? '').trim();
  const transformerWeights = String(params?.transformerWeights ?? '').trim();
  const dtypeMode = String(params?.dtypeMode ?? 'fp16_cast').trim();

  if (!model) {
    issues.push({ code: 'imagesr_validate_empty_model' });
    return { ok: false, issues };
  }

  if (!fs.existsSync(model)) {
    issues.push({ code: 'imagesr_validate_model_missing', detail: model });
    return { ok: false, issues };
  }

  const bundle = validateLocalBundle(model);
  if (!bundle.ok) {
    issues.push(...bundle.issues);
  }

  if (transformerWeights) {
    if (!fs.existsSync(transformerWeights)) {
      issues.push({ code: 'imagesr_validate_transformer_weights_missing', detail: transformerWeights });
    } else if (dtypeMode !== 'bf16') {
      issues.push({ code: 'imagesr_validate_transformer_weights_bf16_only' });
    }
  }

  if (issues.length > 0) {
    console.warn(CAT, 'Validation failed', issues);
  }
  return { ok: issues.length === 0, issues };
}

export function formatImageSRValidationMessage(issues, lang) {
  if (!issues?.length) {
    return lang?.imagesr_validate_unknown || 'Kandinsky ImageSR path validation failed.';
  }
  const lines = issues.map((item) => {
    const template = lang?.[item.code] || item.code;
    if (item.detail) {
      return template.replace('{0}', item.detail);
    }
    return template;
  });
  return lines.join('\n');
}