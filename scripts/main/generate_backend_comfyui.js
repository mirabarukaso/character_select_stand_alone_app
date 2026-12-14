import { ipcMain, BrowserWindow, net } from 'electron';
import { WebSocket } from 'ws';
import * as wsService from '../webserver/back/wsService.js';
import { makeBackendLockKey, tryAcquireBackendBusy, releaseBackendBusy, forceReleaseBackendBusy } from '../../main-common.js';
import { WORKFLOW, WORKFLOW_REGIONAL, WORKFLOW_CONTROLNET,
  WORKFLOW_MIRA_ITU, WORKFLOW_UNET, WORKFLOW_REIONAL_UNET,
  WORKFLOW_MIRA_ITU_UNET, WORKFLOW_MIRA_ITU_UNET_PREBAKE, WORKFLOW_HIRES_I2I, VAE_LOADER} from './comfyui_workflow.js';
import { applySageFp16Switch, applyOverrideVae, diffusionLoaderDtype } from './sageFp16Switch.js';
import { getLoRAList } from './modelList.js';
import {
  applyImageSRHifix,
  isImageSRActive,
  resolveImageSRMode,
  COMFY_IMAGESR_NODE_CLASSES,
  COMFY_IMAGESR_PLUGIN_URL,
  CHECKPOINT_HIFIX_IMAGESR_PROFILE,
  UNET_HIFIX_IMAGESR_PROFILE,
  HIRES_FROM_IMAGE_IMAGESR_PROFILE,
  REGIONAL_HIFIX_IMAGESR_PROFILE,
  REGIONAL_UNET_HIFIX_IMAGESR_PROFILE,
} from './kandinskyImageSR.js';

const CAT = '[ComfyUI]';
const TIMEOUT = 5000; // 5 seconds timeout for backend response

const comfyBackends = new Map();
const comfyByPrompt = new Map();
const COMFY_BUSY = 'Error: ComfyUI is busy, cannot run new generation, please try again later.';
const COMFY_API_BUSY = 'Error: ComfyUI API is busy, cannot run new generation, please try again later.';

let lastComfyBackend = null;

function getComfyBackend(addr) {
  const key = makeBackendLockKey('ComfyUI', addr);
  if (!comfyBackends.has(key)) {
    const inst = new ComfyUI(crypto.randomUUID());
    inst.addr = addr;
    comfyBackends.set(key, inst);
  }
  return comfyBackends.get(key);
}

function rememberComfyPrompt(backend, result) {
  try {
    const parsed = JSON.parse(result);
    if (parsed?.prompt_id) {
      comfyByPrompt.set(String(parsed.prompt_id), backend);
      lastComfyBackend = backend;
    }
  } catch {
    // ignore non-JSON results
  }
}

function resolveComfyBackend(prompt_id) {
  const id = prompt_id == null ? '' : String(prompt_id);
  if (id && comfyByPrompt.has(id)) {
    return comfyByPrompt.get(id);
  }
  if (lastComfyBackend) {
    return lastComfyBackend;
  }
  if (comfyBackends.size === 1) {
    return comfyBackends.values().next().value;
  }
  return null;
}

async function beginComfyJob(generateData) {
  const addr = generateData.addr;
  const uuid = generateData.uuid || 'none';
  const got = await tryAcquireBackendBusy('ComfyUI', addr, uuid);
  if (!got.acquired) {
    console.warn(CAT, COMFY_BUSY);
    return { ok: false, error: COMFY_BUSY };
  }
  const backend = getComfyBackend(addr);
  backend.addr = addr;
  backend.uuid = uuid;
  backend.cancelMark = false;
  lastComfyBackend = backend;
  return { ok: true, backend, uuid, addr };
}

function sendToRendererEx(channel, data) {
    const window = BrowserWindow.getAllWindows();
    if (window[0]) {
        window[0].webContents.send(channel, data);
    } else {
        console.error(CAT, 'No focused window to send IPC message');
    }
}

function sendToRenderer(uuid, functionName, ...args) {
  if (!uuid || uuid === 'none') {
    sendToRendererEx('generate-backend', { functionName, args });
  } else if(uuid !== 'error') {
    const callbackName = `${uuid}-${functionName}`;
    const success = wsService.sendToClient(uuid, 'Callback', { callbackName, args }); 
    if(!success) {
      console.warn('Got error from WS. Set uuid to "error" for current generation');
      if (lastComfyBackend) {
        lastComfyBackend.uuid = 'error';
      }
    }
  }
}

function processImage(imageData) {
    try {
        const buf = toPreviewBuffer(imageData);
        if (buf) {
            return buf.toString('base64');
        }
        console.error(CAT, 'Invalid image data type:', typeof imageData);
        return null;
    } catch (error) {
        console.error(CAT, 'Error converting image data to Base64:', error);
        return null;
    }
}

function toPreviewBuffer(data) {
    if (Buffer.isBuffer(data)) {
        return data;
    }
    if (data instanceof ArrayBuffer) {
        return Buffer.from(data);
    }
    if (ArrayBuffer.isView(data)) {
        return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    }
    if (typeof data === 'string') {
        return Buffer.from(data, 'latin1');
    }
    return null;
}

function pruneWorkflowNodes(workflow, ids) {
  for (const id of ids) {
    delete workflow[String(id)];
  }
}

function imageSRProfileWithSkip(profile, skipColorTransfer, adetailer) {
  return {
    ...profile,
    skipColorTransfer: skipColorTransfer && !hasActiveADetailer(adetailer),
  };
}

function normalizeLoraName(name) {
  return String(name || '').replaceAll('\\', '/');
}

function stripLoraTags(text) {
  return String(text ?? '').replace(/<lora:[^>\n]*>/g, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim(); // NOSONAR S8786
}

function parseLoraTag(tag) {
  const inner = String(tag || '').slice(1, -1);
  if (!inner.startsWith('lora:') || inner === 'lora:') {
    return null;
  }
  const parts = inner.slice(5).split(':');
  const name = parts[0];
  if (!name) {
    return null;
  }
  const values = [1.0, 1.0, 1.0, 1.0];
  try {
    if (parts.length > 1) {
      const floatVals = parts.slice(1).map(Number);
      if (floatVals.some((v) => Number.isNaN(v))) {
        return null;
      }
      const paramCount = floatVals.length;
      if (paramCount === 2) {
        values[0] = floatVals[0];
        values[1] = floatVals[1];
        values[2] = floatVals[0];
        values[3] = floatVals[1];
      } else {
        for (let i = 0; i < Math.min(4, paramCount); i++) {
          values[i] = floatVals[i];
        }
      }
    }
    return { name, s1: values[0], c1: values[1], s2: values[2], c2: values[3] };
  } catch {
    return null;
  }
}

function extractLoraTags(text) {
  const matches = String(text ?? '').match(/<lora:[^>\n]*>/g) || []; // NOSONAR S8786
  const out = [];
  for (const tag of matches) {
    const parsed = parseLoraTag(tag);
    if (parsed) {
      out.push(parsed);
    }
  }
  return out;
}

function slotEntryToLora(slot) {
  if (!Array.isArray(slot) || slot.length < 4) {
    return null;
  }
  const [loraName, modelStrength, clipStrength, enableMode] = slot;
  if (!loraName || enableMode === 'OFF') {
    return null;
  }
  const m = Number(modelStrength);
  const c = Number(clipStrength);
  if (Number.isNaN(m) || Number.isNaN(c)) {
    return null;
  }
  // Model strength 0 → ignore clip and skip this LoRA
  if (m === 0) {
    return null;
  }
  switch (enableMode) {
    case 'ALL':
      return { name: loraName, s1: m, c1: c, s2: m, c2: c };
    case 'Base':
      return { name: loraName, s1: m, c1: c, s2: 0, c2: 0 };
    case 'HiFix':
      return { name: loraName, s1: 0, c1: 0, s2: m, c2: c };
    default:
      return null;
  }
}

function buildLoraAllowSet() {
  const list = getLoRAList('ComfyUI') || [];
  return new Set(list.map((n) => normalizeLoraName(n)).filter((n) => n && n !== 'None'));
}

function sanitizeLoraEntry(entry) {
  if (!entry) {
    return null;
  }
  // Per stage: model 0 → force clip 0; both model stages 0 → drop
  if (entry.s1 === 0) {
    entry.c1 = 0;
  }
  if (entry.s2 === 0) {
    entry.c2 = 0;
  }
  if (entry.s1 === 0 && entry.s2 === 0) {
    return null;
  }
  return entry;
}

// eslint-disable-next-line sonarjs/cognitive-complexity
function resolveAppliedLoras(positiveText, loraSlots) {
  const allow = buildLoraAllowSet();
  const slotLoras = [];
  // Names claimed by any slot row (including OFF) win over prompt tags.
  const slotClaimedNames = new Set();

  if (Array.isArray(loraSlots)) {
    for (const slot of loraSlots) {
      if (!Array.isArray(slot) || slot.length < 4 || !slot[0]) {
        continue;
      }
      const key = normalizeLoraName(slot[0]);
      if (!key) {
        continue;
      }
      slotClaimedNames.add(key);
      const entry = sanitizeLoraEntry(slotEntryToLora(slot));
      if (!entry || !allow.has(key)) {
        continue;
      }
      if (!slotLoras.some((l) => normalizeLoraName(l.name) === key)) {
        slotLoras.push(entry);
      }
    }
  }

  const promptLoras = [];
  const promptNames = new Set();
  for (const raw of extractLoraTags(positiveText)) {
    const entry = sanitizeLoraEntry(raw);
    if (!entry) {
      continue;
    }
    const key = normalizeLoraName(entry.name);
    if (!allow.has(key) || slotClaimedNames.has(key) || promptNames.has(key)) {
      continue;
    }
    promptNames.add(key);
    promptLoras.push(entry);
  }

  return [...slotLoras, ...promptLoras];
}

function formatLoraTag(entry) {
  const name = entry.name;
  if (entry.s1 === entry.s2 && entry.c1 === entry.c2) {
    return `<lora:${name}:${entry.s1}:${entry.c1}>`;
  }
  return `<lora:${name}:${entry.s1}:${entry.c1}:${entry.s2}:${entry.c2}>`;
}

function getMaxNodeId(workflow) {
  let max = 0;
  for (const id of Object.keys(workflow)) {
    const n = Number(id);
    if (Number.isFinite(n) && n > max) {
      max = n;
    }
  }
  return max;
}

function collectLinkConsumers(workflow, nodeId) {
  const consumers = { 0: [], 1: [], 2: [], 3: [], 4: [] };
  const id = String(nodeId);
  for (const [cid, node] of Object.entries(workflow)) {
    const inputs = node?.inputs;
    if (!inputs) {
      continue;
    }
    for (const [key, val] of Object.entries(inputs)) {
      if (Array.isArray(val) && val.length >= 2 && String(val[0]) === id) {
        const slot = Number(val[1]);
        if (consumers[slot]) {
          consumers[slot].push({ id: cid, key });
        }
      }
    }
  }
  return consumers;
}

function retargetConsumers(workflow, consumers, link) {
  for (const { id, key } of consumers) {
    if (workflow[id]?.inputs) {
      workflow[id].inputs[key] = Array.isArray(link) ? [...link] : link;
    }
  }
}

function buildLoraGroupInputs(socketKey, sourceLink, rows) {
  const inputs = {
    [socketKey]: Array.isArray(sourceLink) ? [...sourceLink] : sourceLink
  };
  rows.forEach((row, i) => {
    inputs[`loras.${i}.lora_name`] = row.name;
    inputs[`loras.${i}.strength`] = row.strength;
    inputs[`loras.${i}.enabled`] = true;
  });
  return inputs;
}

function strengthRows(appliedLoras, strengthKey) {
  return appliedLoras
    .map((l) => ({ name: l.name, strength: Number(l[strengthKey]) }))
    .filter((row) => row.strength !== 0);
}

function rowsEqual(a, b) {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i++) {
    if (a[i].name !== b[i].name || a[i].strength !== b[i].strength) {
      return false;
    }
  }
  return true;
}

function allocNodeId(idRef) {
  idRef.current += 1;
  return String(idRef.current);
}

function linkEquals(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length < 2 || b.length < 2) {
    return false;
  }
  return String(a[0]) === String(b[0]) && Number(a[1]) === Number(b[1]);
}

function isHiresSamplerNode(nodeId, node) {
  // Template ids: checkpoint/regional hires = 20, UNET hires = 61
  if (nodeId !== '20' && nodeId !== '61') {
    return false;
  }
  return node?.class_type === 'KSampler' || node?.class_type === 'KSamplerAdvanced';
}

function retargetClipEncodersUsingSource(workflow, clipSource, clipLink) {
  if (!clipSource || !clipLink) {
    return;
  }
  for (const node of Object.values(workflow)) {
    if (node?.inputs?.clip === undefined) {
      continue;
    }
    if (node.class_type !== 'CLIPTextEncode' && node.class_type !== 'CLIPTextEncodeSDXL') {
      continue;
    }
    if (linkEquals(node.inputs.clip, clipSource)) {
      node.inputs.clip = Array.isArray(clipLink) ? [...clipLink] : clipLink;
    }
  }
}

function wireHiresSamplerModels(workflow, loraNodeId, hiresModelLink, baseModelLink, hiresRows, baseRows) {
  let preferred = null;
  if (hiresRows.length > 0) {
    preferred = hiresModelLink;
  } else if (baseRows.length > 0) {
    preferred = baseModelLink;
  }
  if (!preferred || !Array.isArray(preferred)) {
    return;
  }

  for (const id of Object.keys(workflow)) {
    const node = workflow[id];
    if (!isHiresSamplerNode(id, node) || !node.inputs?.model) {
      continue;
    }
    const model = node.inputs.model;
    // Already on this LoRA scaffold (any output), or UNET hires still on the raw loader
    // that never went through LoRAfromText (common for node 61 → 51).
    const fromThisLora = Array.isArray(model) && String(model[0]) === String(loraNodeId);
    const fromRawUnet = id === '61' && Array.isArray(model) && (
      String(model[0]) === '51' || String(model[0]) === '4'
    );
    if (fromThisLora || fromRawUnet) {
      node.inputs.model = [...preferred];
    }
  }
}

function resolveEncodeTextLink(workflow, conditioningLink, fallback) {
  if (Array.isArray(conditioningLink) && conditioningLink.length >= 2) {
    const encodeNode = workflow[String(conditioningLink[0])];
    const text = encodeNode?.inputs?.text;
    if (typeof text === 'string' || Array.isArray(text)) {
      return Array.isArray(text) ? [...text] : text;
    }
  }
  return Array.isArray(fallback) ? [...fallback] : fallback;
}

function wireHiresSamplerClipEncodes(workflow, idRef, clipHiresLink, textFallback) {
  if (!clipHiresLink || !Array.isArray(clipHiresLink)) {
    return;
  }

  let sharedPosId = null;
  let sharedNegId = null;

  for (const id of Object.keys(workflow)) {
    const node = workflow[id];
    if (!isHiresSamplerNode(id, node) || !node.inputs) {
      continue;
    }

    const posText = resolveEncodeTextLink(workflow, node.inputs.positive, textFallback || ['32', 0]);
    const negText = resolveEncodeTextLink(workflow, node.inputs.negative, ['33', 0]);

    if (!sharedPosId) {
      sharedPosId = allocNodeId(idRef);
      workflow[sharedPosId] = {
        inputs: {
          text: posText,
          clip: [...clipHiresLink]
        },
        class_type: 'CLIPTextEncode',
        _meta: { title: 'CLIP Text Encode (Prompt HiFix)' }
      };
    }
    if (!sharedNegId) {
      sharedNegId = allocNodeId(idRef);
      workflow[sharedNegId] = {
        inputs: {
          text: negText,
          clip: [...clipHiresLink]
        },
        class_type: 'CLIPTextEncode',
        _meta: { title: 'CLIP Text Encode (Prompt HiFix)' }
      };
    }

    node.inputs.positive = [sharedPosId, 0];
    node.inputs.negative = [sharedNegId, 0];
  }
}

// eslint-disable-next-line sonarjs/cognitive-complexity
function replaceLoraFromTextNode(workflow, nodeId, appliedLoras, idRef) {
  const node = workflow[nodeId];
  if (node?.class_type !== 'LoRAfromText') {
    return;
  }

  const modelIn = node.inputs?.model;
  const clipIn = node.inputs?.clip;
  const textIn = node.inputs?.text;
  const consumers = collectLinkConsumers(workflow, nodeId);

  retargetConsumers(workflow, consumers[4], textIn);

  const baseRows = strengthRows(appliedLoras, 's1');
  const hiresRows = strengthRows(appliedLoras, 's2');
  const clipRows = strengthRows(appliedLoras, 'c1');
  const clipHiresRows = strengthRows(appliedLoras, 'c2');
  const shareModel = rowsEqual(baseRows, hiresRows);
  const shareClip = rowsEqual(clipRows, clipHiresRows);
  // HiFix-only clip (c1=0, c2!=0) must not rewrite base encodes — dedicated HiFix encodes instead.
  const needsHiresClipEncodes = clipHiresRows.length > 0 && !shareClip;

  let baseModelLink = modelIn;
  let hiresModelLink = modelIn;
  let clipLink = clipIn;
  let clipHiresLink = clipIn;

  if (baseRows.length > 0) {
    const id = allocNodeId(idRef);
    workflow[id] = {
      inputs: buildLoraGroupInputs('model', modelIn, baseRows),
      class_type: 'LoadLoraModel',
      _meta: { title: 'Load LoRA (Model)' }
    };
    baseModelLink = [id, 0];
    if (shareModel) {
      hiresModelLink = baseModelLink;
    }
  }

  if (hiresRows.length > 0 && !shareModel) {
    const id = allocNodeId(idRef);
    workflow[id] = {
      inputs: buildLoraGroupInputs('model', modelIn, hiresRows),
      class_type: 'LoadLoraModel',
      _meta: { title: 'Load LoRA (Model HiFix)' }
    };
    hiresModelLink = [id, 0];
  }

  if (clipRows.length > 0) {
    const id = allocNodeId(idRef);
    workflow[id] = {
      inputs: buildLoraGroupInputs('clip', clipIn, clipRows),
      class_type: 'LoadLoraTextEncoder',
      _meta: { title: 'Load LoRA (Text Encoder)' }
    };
    clipLink = [id, 0];
    if (shareClip) {
      clipHiresLink = clipLink;
    }
  }

  if (clipHiresRows.length > 0 && !shareClip) {
    const id = allocNodeId(idRef);
    workflow[id] = {
      inputs: buildLoraGroupInputs('clip', clipIn, clipHiresRows),
      class_type: 'LoadLoraTextEncoder',
      _meta: { title: 'Load LoRA (Text Encoder HiFix)' }
    };
    clipHiresLink = [id, 0];
  }

  // Slot 0: base samplers stay on base stack; hires KSampler may also sit on slot 0
  // after the no-refiner rewrite (20 → ["34", 0]) and must use the hires stack.
  const baseOnlyConsumers = [];
  const hiresFromSlot0 = [];
  for (const consumer of consumers[0]) {
    if (isHiresSamplerNode(consumer.id, workflow[consumer.id]) && hiresRows.length > 0) {
      hiresFromSlot0.push(consumer);
    } else {
      baseOnlyConsumers.push(consumer);
    }
  }
  retargetConsumers(workflow, baseOnlyConsumers, baseModelLink);
  retargetConsumers(workflow, hiresFromSlot0, hiresModelLink);
  retargetConsumers(workflow, consumers[1], clipLink);
  retargetConsumers(workflow, consumers[2], hiresModelLink);
  retargetConsumers(workflow, consumers[3], clipHiresLink);

  // Base clip only: retarget encoders that used the scaffold clip source / slot 1.
  // Do not apply HiFix-only clip to base encodes.
  if (clipRows.length > 0) {
    retargetClipEncodersUsingSource(workflow, clipIn, clipLink);
  }

  // UNET hires KSampler (61) often points at the raw UNET/Sage loader, not LoRAfromText.
  wireHiresSamplerModels(workflow, nodeId, hiresModelLink, baseModelLink, hiresRows, baseRows);

  // HiFix-only (or distinct hires) clip → dedicated CLIPTextEncode pair on hires KSampler.
  if (needsHiresClipEncodes) {
    wireHiresSamplerClipEncodes(workflow, idRef, clipHiresLink, textIn);
  }

  delete workflow[String(nodeId)];
}

function resolvePositiveForLora(generateData) {
  if (generateData?.positive != null) {
    return String(generateData.positive);
  }
  if (generateData?.positive_left != null || generateData?.positive_right != null) {
    return `${generateData.positive_left || ''}\n${generateData.positive_right || ''}`;
  }
  return '';
}

function applyImageSaverLoraMetadata(workflow, strippedPositive, appliedLoras) {
  const trailer = appliedLoras.map(formatLoraTag).join('\n');
  const positive = trailer ? `${strippedPositive}\n${trailer}`.trim() : strippedPositive;
  for (const node of Object.values(workflow)) {
    if (node?.class_type === 'ImageSaverMira' || node?.class_type === 'ImageSaver') {
      if (node.inputs) {
        node.inputs.positive = positive;
      }
    }
  }
}

function hasOutboundConsumers(workflow, nodeId) {
  const id = String(nodeId);
  for (const node of Object.values(workflow)) {
    const inputs = node?.inputs;
    if (!inputs) {
      continue;
    }
    for (const val of Object.values(inputs)) {
      if (Array.isArray(val) && val.length >= 2 && String(val[0]) === id) {
        return true;
      }
    }
  }
  return false;
}

function isPrunableLoraRelatedNode(node) {
  if (!node?.class_type) {
    return false;
  }
  if (node.class_type === 'LoadLoraModel' || node.class_type === 'LoadLoraTextEncoder') {
    return true;
  }
  if (node.class_type === 'CLIPTextEncode' && node._meta?.title === 'CLIP Text Encode (Prompt HiFix)') {
    return true;
  }
  // Leftover Mira scaffold if anything failed to replace it
  if (node.class_type === 'LoRAfromText') {
    return true;
  }
  return false;
}

function pruneOrphanLoraNodes(workflow) {
  let removed;
  do {
    removed = false;
    for (const id of Object.keys(workflow)) {
      const node = workflow[id];
      if (!isPrunableLoraRelatedNode(node)) {
        continue;
      }
      if (!hasOutboundConsumers(workflow, id)) {
        delete workflow[id];
        removed = true;
      }
    }
  } while (removed);
}

function limitLorasToHifixState(appliedLoras, hifixEnabled) {
  if (hifixEnabled) {
    return appliedLoras;
  }
  // HiFix off: drop hires strengths so HiFix-only stacks are never created.
  return appliedLoras
    .map((entry) => sanitizeLoraEntry({
      name: entry.name,
      s1: entry.s1,
      c1: entry.c1,
      s2: 0,
      c2: 0
    }))
    .filter(Boolean);
}

function applyNativeLoraStacks(workflow, generateData = {}) {
  if (!workflow) {
    return workflow;
  }

  const positive = resolvePositiveForLora(generateData);
  const hifixEnabled = Boolean(generateData.hifix?.enable);
  const applied = limitLorasToHifixState(
    resolveAppliedLoras(positive, generateData.lora),
    hifixEnabled
  );

  for (const node of Object.values(workflow)) {
    if (node?.class_type === 'TextBoxMira' && typeof node.inputs?.text === 'string') {
      node.inputs.text = stripLoraTags(node.inputs.text);
    }
  }

  const idRef = { current: getMaxNodeId(workflow) };
  const loraNodeIds = Object.keys(workflow).filter((id) => workflow[id]?.class_type === 'LoRAfromText');
  for (const id of loraNodeIds) {
    replaceLoraFromTextNode(workflow, id, applied, idRef);
  }

  // ImageSR replace already cleared Image Saver prompt/model metadata — do not re-inject LoRA trailer.
  if (resolveImageSRMode(generateData.hifix) !== 'imagesr_replace') {
    applyImageSaverLoraMetadata(workflow, stripLoraTags(positive), applied);
  }
  // Drop unused HiFix LoRA / encode nodes (e.g. hifix pruned, IPA bypassed hires model).
  pruneOrphanLoraNodes(workflow);
  return workflow;
}

function hasActiveADetailer(adetailers) {
  return Array.isArray(adetailers) && adetailers.some((item) => item?.mask_filter_method !== 'Off');
}

function extractPreviewImage(buf) {
    if (!buf || buf.length < 12) {
        return null;
    }
    const eventType = buf.readUInt32BE(0);
    if (eventType === 1) {
        return buf.subarray(8);
    }
    if (eventType === 4) {
        const metaLen = buf.readUInt32BE(4);
        const start = 8 + metaLen;
        if (start > 8 && start < buf.length) {
            return buf.subarray(start);
        }
        return null;
    }
    if (buf[0] === 0xff && buf[1] === 0xd8) {
        return buf;
    }
    if (buf[0] === 0x89 && buf[1] === 0x50) {
        return buf;
    }
    return buf.length > 256 ? buf.subarray(8) : null;
}

function readComfyProgress(message) {
  if (message?.type === 'progress') {
    const value = Number(message.data?.value);
    const max = Number(message.data?.max);
    if (Number.isFinite(value) && Number.isFinite(max) && max > 0) {
      return { value, max };
    }
    return null;
  }
  if (message?.type !== 'progress_state') {
    return null;
  }
  const nodes = message.data?.nodes;
  if (!nodes || typeof nodes !== 'object') {
    return null;
  }
  let best = null;
  for (const info of Object.values(nodes)) {
    const value = Number(info?.value);
    const max = Number(info?.max);
    if (!Number.isFinite(value) || !Number.isFinite(max) || max <= 0) {
      continue;
    }
    const running = info?.state === 'running' || (value > 0 && value < max);
    if (!best || (running && !best.running) || (running === best.running && max >= best.max && value >= best.value)) {
      best = { value, max, running };
    }
  }
  return best;
}

function emitComfyProgress(backend, message) {
  const progress = readComfyProgress(message);
  if (!progress) {
    return;
  }
  backend.step += 1;
  sendToRenderer(backend.uuid, 'updateProgress', progress.value, progress.max);
}

// eslint-disable-next-line sonarjs/cognitive-complexity
function sendPreviewFrame(backend, data) {
    if (backend.refresh === 0) {
        return;
    }
    if (backend.preview !== 0 && backend.preview % backend.refresh === 0) {
        try {
            const buf = toPreviewBuffer(data);
            const previewData = buf ? extractPreviewImage(buf) : null;
            if (previewData && previewData.byteLength > 256) {
                if (backend.firstValidPreview) {
                    const base64Data = processImage(previewData);
                    if (base64Data) {
                        sendToRenderer(backend.uuid, `updatePreview`, `data:image/png;base64,${base64Data}`);
                    }
                } else {
                    backend.firstValidPreview = true;
                }
            }
        } catch (err) {
            console.error(CAT, 'Error processing preview image:', err);
        }
    }
    backend.preview += 1;
}

// eslint-disable-next-line sonarjs/cognitive-complexity
function applyControlnet(workflow, controlnet, workflowInfo){
  let {startIndex, now_pos, now_neg, refiner, ref_pos, ref_neg, hiresfix} = workflowInfo;
  let index = startIndex;

  if (Array.isArray(controlnet)) {
    let ipaActived = false;
    index = index + 1;
    for( const slot of controlnet) {
      // skip missing
      if(slot.postModel === 'none') {
        console.log(CAT,"[applyControlnet] Skip ", slot);
        continue;
      }

      if(slot.preModel.startsWith('ip-adapter->')) {
        if(ipaActived)
          continue;
        
        // Only accept the first IPA slot
        ipaActived = true;

        workflow[`${index}`] = {
          "inputs": {
            "base64text": slot.image
          },
          "class_type": "GzippedBase64ToImage",
          "_meta": {
            "title": "Gzipped Base64 To Image"
          }
        };

        workflow[`${index + 1}`] = {
          "inputs": {
            "ip_adapter_name": slot.postModel.replace('IPA->', ''),
            "clip_name": slot.preModel.replace('ip-adapter->', ''),
            "weight": slot.postStr,
            "start_at": slot.postStart,
            "end_at": slot.postEnd,
            "weight_type": "standard",
            "enabled": true,
            "model": [
              "44",
              0
            ],
            "image": [
              `${index}`,
              0
            ]
          },
          "class_type": "AV_IPAdapter",
          "_meta": {
            "title": "IP Adapter Apply"
          }
        };

        // Change model to IPA output
        workflow["34"]["inputs"]["model"] = [`${index + 1}`, 0];
        workflow["20"]["inputs"]["model"] = [`${index + 1}`, 0];

        // move to next
        index = index + 2;

        if(refiner){
          workflow[`${index}`] = {
            "inputs": {
              "ip_adapter_name": slot.postModel.replace('IPA->', ''),
              "clip_name": slot.preModel.replace('ip-adapter->', ''),
              "weight": slot.postStr,
              "start_at": slot.postStart,
              "end_at": slot.postEnd,
              "weight_type": "standard",
              "enabled": true,
              "model": [
                "44",
                0
              ],
              "image": [
                `${index - 2}`,
                0
              ]
            },
            "class_type": "AV_IPAdapter",
            "_meta": {
              "title": "IP Adapter Apply"
            }
          };

          // Change model refiner to IPA output
          workflow["39"]["inputs"]["model"] = [`${index}`, 0];
          workflow["20"]["inputs"]["model"] = [`${index}`, 0];
          
          // move to next
          index = index + 1;
        }
        continue;
      }

      if(slot.image) {  // need pre process and post process
        workflow[`${index}`] = {
          "inputs": {
            "base64text": slot.image
          },
          "class_type": "GzippedBase64ToImage",
          "_meta": {
            "title": "Gzipped Base64 To Image"
          }
        };

        workflow[`${index+1}`] = {
          "inputs": {
            "preprocessor": slot.preModel,
            "resolution": slot.preRes,
            "image": [
              `${index}`,
              0
            ]
          },
          "class_type": "AIO_Preprocessor",
          "_meta": {
            "title": "AIO Aux Preprocessor"
          }
        };

        workflow[`${index+2}`] = {
          "inputs": {
            "control_net_name": slot.postModel
          },
          "class_type": "ControlNetLoader",
          "_meta": {
            "title": "Load ControlNet Model"
          }
        };

        workflow[`${index+3}`] = {
          "inputs": {
            "strength": slot.postStr,
            "start_percent": slot.postStart,
            "end_percent": slot.postEnd,
            "positive": [
              `${now_pos}`,
              0
            ],
            "negative": [
              `${now_neg}`,
              0
            ],
            "control_net": [
              `${index+2}`,
              0
            ],
            "image": [
              `${index+1}`,
              0
            ],
            "vae": [
              "45",
              2
            ]
          },
          "class_type": "ControlNetApplyAdvanced",
          "_meta": {
            "title": "Apply ControlNet"
          }
        };

        // update condition point
        now_pos = index+3;
        now_neg = now_pos;

        workflow["36"]["inputs"]["positive"] = [`${now_pos}`, 0];
        workflow["36"]["inputs"]["negative"] = [`${now_neg}`, 1];

        // move to next
        index = index + 4;

        if(refiner) {
          workflow[`${index}`] = {
            "inputs": {
              "strength": slot.postStr,
              "start_percent": slot.postStart,
              "end_percent": slot.postEnd,
              "positive": [
                `${ref_pos}`,
                0
              ],
              "negative": [
                `${ref_neg}`,
                0
              ],
              "control_net": [
                `${index-4+1}`,
                0
              ],
              "image": [
                `${index-4}`,
                0
              ],
              "vae": [
                "43",
                2
              ]
            },
            "class_type": "ControlNetApplyAdvanced",
            "_meta": {
              "title": "Apply ControlNet"
            }
          };

          ref_pos = index;
          ref_neg = ref_pos;
          workflow["37"]["inputs"]["positive"] = [`${ref_pos}`, 0];
          workflow["37"]["inputs"]["negative"] = [`${ref_neg}`, 1];

          // move to next
          index = index + 1;
        }
        
        if(hiresfix && refiner) {
          workflow["20"]["inputs"]["positive"] = [`${ref_pos}`, 0];
          workflow["20"]["inputs"]["negative"] = [`${ref_neg}`, 1];
        } else if(hiresfix) {
          workflow["20"]["inputs"]["positive"] = [`${now_pos}`, 0];
          workflow["20"]["inputs"]["negative"] = [`${now_neg}`, 1];
        }
      } else if(slot.imageAfter) {  // only need post process
        workflow[`${index}`] = {
          "inputs": {
            "base64text": slot.imageAfter
          },
          "class_type": "GzippedBase64ToImage",
          "_meta": {
            "title": "Gzipped Base64 To Image"
          }
        };

        workflow[`${index+1}`] = {
          "inputs": {
            "control_net_name": slot.postModel
          },
          "class_type": "ControlNetLoader",
          "_meta": {
            "title": "Load ControlNet Model"
          }
        };

        workflow[`${index+2}`] = {
          "inputs": {
            "strength": slot.postStr,
            "start_percent": slot.postStart,
            "end_percent": slot.postEnd,
            "positive": [
              `${now_pos}`,
              0
            ],
            "negative": [
              `${now_neg}`,
              0
            ],
            "control_net": [
              `${index+1}`,
              0
            ],
            "image": [
              `${index}`,
              0
            ],
            "vae": [
              "45",
              2
            ]
          },
          "class_type": "ControlNetApplyAdvanced",
          "_meta": {
            "title": "Apply ControlNet"
          }
        };

        // update condition point
        now_pos = index+2;
        now_neg = now_pos;

        workflow["36"]["inputs"]["positive"] = [`${now_pos}`, 0];
        workflow["36"]["inputs"]["negative"] = [`${now_neg}`, 1];

        // move to next
        index = index + 3;

        if(refiner) {
          workflow[`${index}`] = {
            "inputs": {
              "strength": slot.postStr,
              "start_percent": slot.postStart,
              "end_percent": slot.postEnd,
              "positive": [
                `${ref_pos}`,
                0
              ],
              "negative": [
                `${ref_neg}`,
                0
              ],
              "control_net": [
                `${index-3+1}`,
                0
              ],
              "image": [
                `${index-3}`,
                0
              ],
              "vae": [
                "43",
                2
              ]
            },
            "class_type": "ControlNetApplyAdvanced",
            "_meta": {
              "title": "Apply ControlNet"
            }
          };

          ref_pos = index;
          ref_neg = ref_pos;
          workflow["37"]["inputs"]["positive"] = [`${ref_pos}`, 0];
          workflow["37"]["inputs"]["negative"] = [`${ref_neg}`, 1];

          // move to next
          index = index + 1;
        }

        if(hiresfix && refiner) {
          workflow["20"]["inputs"]["positive"] = [`${ref_pos}`, 0];
          workflow["20"]["inputs"]["negative"] = [`${ref_neg}`, 1];
        } else if(hiresfix) {
          workflow["20"]["inputs"]["positive"] = [`${now_pos}`, 0];
          workflow["20"]["inputs"]["negative"] = [`${now_neg}`, 1];
        }
      } else {  // should not here
        continue;
      }
    }
  }

  return {workflowCN:workflow, indexCN:index};
}

function applyADetailer(workflow, adetailers, workflowInfo) {
  const {startIndex, refiner, hiresFix, imageNode, vaeNode} = workflowInfo;
  let index =startIndex + 1;
  const modelUSE = refiner?43:45; // 45: default   43: refiner
  let imageVAED = imageNode ?? (hiresFix?28:6);
  const vaeLink = vaeNode ? [`${vaeNode}`, 0] : [`${modelUSE}`, 2];
  const randomSeed = globalThis.crypto.getRandomValues(new Uint32Array(1))[0]; // 4294967296 = 2^32

  for(const adetailer of adetailers) {
    if(adetailer.mask_filter_method === 'Off')
      continue;    

    workflow[`${index}`] = {
      "inputs": {
        "model_name": adetailer.mask_filter_method,
        "device_mode": "AUTO"
      },
      "class_type": "SAMLoader",
      "_meta": {
        "title": "SAMLoader (Impact)"
      }
    };

    workflow[`${index + 1}`] = {
      "inputs": {
        "model_name": adetailer.model
      },
      "class_type": "UltralyticsDetectorProvider",
      "_meta": {
        "title": "UltralyticsDetectorProvider"
      }
    };

    workflow[`${index + 2}`] = {
      "inputs": {
        "text": adetailer.prompt,
        "clip": [
          `${modelUSE}`,
          1
        ]
      },
      "class_type": "CLIPTextEncode",
      "_meta": {
        "title": "CLIP Text Encode (Prompt)"
      }
    };

    workflow[`${index + 3}`] = {
      "inputs": {
        "text": adetailer.negative_prompt,
        "clip": [
          `${modelUSE}`,
          1
        ]
      },
      "class_type": "CLIPTextEncode",
      "_meta": {
        "title": "CLIP Text Encode (Prompt)"
      }
    };

    workflow[`${index + 4}`] = {
      "inputs": {
        "guide_size": 512,
        "guide_size_for": true,
        "max_size": 1024,
        "seed": randomSeed,
        "steps": 20,
        "cfg": 8,
        "sampler_name": "euler_ancestral",
        "scheduler": "normal",
        "denoise": adetailer.denoise,
        "feather": adetailer.mask_blur,
        "noise_mask": true,
        "force_inpaint": true,
        "bbox_threshold": adetailer.confidence,
        "bbox_dilation": adetailer.dilate_erode,
        "bbox_crop_factor": 3,
        "sam_detection_hint": `${adetailer.mask_merge_invert}`,
        "sam_dilation": 0,
        "sam_threshold": 0.93,
        "sam_bbox_expansion": 0,
        "sam_mask_hint_threshold": 0.7,
        "sam_mask_hint_use_negative": "False",
        "drop_size": 10,
        "wildcard": "",
        "cycle": 1,
        "inpaint_model": false,
        "noise_mask_feather": 20,
        "tiled_encode": false,
        "tiled_decode": false,
        "image": [
          `${imageVAED}`,
          0
        ],
        "model": [
          `${modelUSE}`,
          0
        ],
        "clip": [
          `${modelUSE}`,
          1
        ],
        "vae": vaeLink,
        "positive": [
          `${index + 2}`,
          0
        ],
        "negative": [
          `${index + 3}`,
          0
        ],
        "bbox_detector": [
          `${index + 1}`,
          0
        ],
        "sam_model_opt": [
          `${index}`,
          0
        ]
      },
      "class_type": "FaceDetailer",
      "_meta": {
        "title": "FaceDetailer"
      }
    };

    // set output to imagesaver
    workflow["29"].inputs.images = [`${index + 4}`, 0];

    // move next
    imageVAED = index + 4;
    index = index + 4 + 1;    
  }

  return workflow;
}

function applyADetailerUnet(workflow, adetailers, workflowInfo) {
  const {startIndex, model, clip, vae, hiresFix, colorTransfer=28, normalVae=6, imageNode} = workflowInfo;
  let index = startIndex + 1;
  let imageVAED = imageNode ?? (hiresFix?colorTransfer:normalVae); 
  const randomSeed = globalThis.crypto.getRandomValues(new Uint32Array(1))[0]; // 4294967296 = 2^32

  for(const adetailer of adetailers) {
    if(adetailer.mask_filter_method === 'Off')
      continue;    

    workflow[`${index}`] = {
      "inputs": {
        "model_name": adetailer.mask_filter_method,
        "device_mode": "AUTO"
      },
      "class_type": "SAMLoader",
      "_meta": {
        "title": "SAMLoader (Impact)"
      }
    };

    workflow[`${index + 1}`] = {
      "inputs": {
        "model_name": adetailer.model
      },
      "class_type": "UltralyticsDetectorProvider",
      "_meta": {
        "title": "UltralyticsDetectorProvider"
      }
    };

    workflow[`${index + 2}`] = {
      "inputs": {
        "text": adetailer.prompt,
        "clip": [
          `${clip}`,
          0
        ]
      },
      "class_type": "CLIPTextEncode",
      "_meta": {
        "title": "CLIP Text Encode (Prompt)"
      }
    };

    workflow[`${index + 3}`] = {
      "inputs": {
        "text": adetailer.negative_prompt,
        "clip": [
          `${clip}`,
          0
        ]
      },
      "class_type": "CLIPTextEncode",
      "_meta": {
        "title": "CLIP Text Encode (Prompt)"
      }
    };

    workflow[`${index + 4}`] = {
      "inputs": {
        "guide_size": 512,
        "guide_size_for": true,
        "max_size": 1024,
        "seed": randomSeed,
        "steps": 20,
        "cfg": 8,
        "sampler_name": "euler_ancestral",
        "scheduler": "normal",
        "denoise": adetailer.denoise,
        "feather": adetailer.mask_blur,
        "noise_mask": true,
        "force_inpaint": true,
        "bbox_threshold": adetailer.confidence,
        "bbox_dilation": adetailer.dilate_erode,
        "bbox_crop_factor": 3,
        "sam_detection_hint": `${adetailer.mask_merge_invert}`,
        "sam_dilation": 0,
        "sam_threshold": 0.93,
        "sam_bbox_expansion": 0,
        "sam_mask_hint_threshold": 0.7,
        "sam_mask_hint_use_negative": "False",
        "drop_size": 10,
        "wildcard": "",
        "cycle": 1,
        "inpaint_model": false,
        "noise_mask_feather": 20,
        "tiled_encode": false,
        "tiled_decode": false,
        "image": [
          `${imageVAED}`,
          0
        ],
        "model": [
          `${model}`,
          0
        ],
        "clip": [
          `${clip}`,
          0
        ],
        "vae": [
          `${vae}`,
          0
        ],
        "positive": [
          `${index + 2}`,
          0
        ],
        "negative": [
          `${index + 3}`,
          0
        ],
        "bbox_detector": [
          `${index + 1}`,
          0
        ],
        "sam_model_opt": [
          `${index}`,
          0
        ]
      },
      "class_type": "FaceDetailer",
      "_meta": {
        "title": "FaceDetailer"
      }
    };

    // set output to imagesaver
    workflow["29"].inputs.images = [`${index + 4}`, 0];

    // move next
    imageVAED = index + 4;
    index = index + 4 + 1;    
  }

  return workflow;
}

// HTTP quick health check: return true if HTTP responds
function checkHttpAlive(addr, timeout = TIMEOUT) {
  return new Promise((res) => {
    try {
      const apiUrl = /^https?:\/\//i.test(addr) ? `${addr}/` : `http://${addr}/`;
      const req = net.request({ method: 'GET', url: apiUrl, timeout: Math.min(2000, timeout) });
      let answered = false;

      function onResponse(response) {
        answered = true;
        // treat any HTTP response as alive (200 or non-200); errors will be caught on 'error'
        res(true);
        // consume data to let response finish
        response.on('data', () => {});
        response.on('end', () => {});
      }

      req.on('response', (response) => onResponse(response));
      req.on('error', () => {
        if (!answered) res(false);
      });
      req.on('timeout', () => {
        try { req.destroy(); } catch(err) { console.error(CAT, 'HTTP timeout destroy error:', err); }
        if (!answered) res(false);
      });
      req.end();
    } catch (e) {
      console.error(CAT, 'HTTP health check error:', e.message ?? e);
      res(false);
    }
  });
}

function mossSkipText(value, fallback) {
  if (value == null) return fallback;
  return String(value);
}

function mossSkipPercent(value, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  const clamped = Math.min(1, Math.max(0, number));
  return Math.round(clamped * 100) / 100;
}

function mossSkipLayerInputs(modelNodeId, skipLayer) {
  const source = skipLayer && typeof skipLayer === 'object' ? skipLayer : {};
  return {
    model: [String(modelNodeId), 0],
    double_layers: mossSkipText(source.double_layers, ''),
    single_layers: mossSkipText(source.single_layers, '22'),
    start_percent: mossSkipPercent(source.start_percent, 0),
    end_percent: mossSkipPercent(source.end_percent, 1),
  };
}

function applyMossSkipLayer(workflow, modelNodeId, loraNodeId, skipLayer, skipNodeId = '1') {
  const nodeId = String(skipNodeId);
  workflow[nodeId] = {
    inputs: mossSkipLayerInputs(modelNodeId, skipLayer),
    class_type: 'SkipLayerGuidanceDiTSimple',
    _meta: {
      title: 'SkipLayerGuidanceDiTSimple',
    },
  };
  workflow[loraNodeId].inputs.model = [nodeId, 0];
}

class ComfyUI {
  constructor(clientID) {
    this.clientID = clientID;
    this.prompt_id = clientID;
    this.addr = '127.0.0.1:8188';
    this.webSocket = null;
    this.preview = 0;
    this.refresh = 0;
    this.timeout = TIMEOUT;
    this.urlPrefix = '';
    this.step = 0;
    this.firstValidPreview = false;
    this.uuid = 'none';
    this.pythonRun = false;
    this.cancelMark = false;
  }

  connectWS() {
    const wsUrl = `ws://${this.addr}/ws?clientId=${this.clientID}`;
    if (this.webSocket && this.webSocket.readyState === WebSocket.OPEN) {
      return Promise.resolve();
    }
    if (this.webSocket && this.webSocket.readyState === WebSocket.CONNECTING) {
      return new Promise((resolve, reject) => {
        this.webSocket.once('open', resolve);
        this.webSocket.once('error', reject);
      });
    }
    return new Promise((resolve, reject) => {
      this.webSocket = new WebSocket(wsUrl);
      const onOpen = () => {
        this.webSocket.off('error', onErr);
        resolve();
      };
      const onErr = (err) => {
        this.webSocket.off('open', onOpen);
        reject(err);
      };
      this.webSocket.once('open', onOpen);
      this.webSocket.once('error', onErr);
    });
  }

  cancelGenerate() {
    const apiUrl = `http://${this.addr}/interrupt`;
    let request = net.request({
      method: 'POST',
      url: apiUrl,
      timeout: this.timeout
    });

    request.on('response', (response) => {
      response.on('end', () => {
        if (response.statusCode !== 200) {
          console.error(`${CAT} HTTP error: ${response.statusCode} - ${response.Data}`);
          resolve(`Error: HTTP error: ${response.statusCode}`);
        }                    
      })
    })

    request.on('error', (error) => {
      console.warn(CAT, 'Error on cancel:', error);
    });

    request.end();
  }

  async openWS(prompt_id, skipFirst = true, index='29'){
    const wsUrl = `ws://${this.addr}/ws?clientId=${this.clientID}`;
    const alreadyOpen = this.webSocket && this.webSocket.readyState === WebSocket.OPEN;
    const alreadyConnecting = this.webSocket && this.webSocket.readyState === WebSocket.CONNECTING;
    if (!alreadyOpen && !alreadyConnecting) {
      this.webSocket = new WebSocket(wsUrl);
    } else {
      this.webSocket.removeAllListeners('message');
      this.webSocket.removeAllListeners('open');
      this.webSocket.removeAllListeners('error');
      this.webSocket.removeAllListeners('close');
    }

    return new Promise((resolve) => {
      this.prompt_id = prompt_id;
      this.preview = 0;
      this.step = 0;
      this.firstValidPreview = !skipFirst;

      const jobAddr = this.addr;
      const lockOwner = this.uuid || 'none';

      let settled = false;
      let timeoutTimer = null;
      let sockTimeoutAttached = false;

      function cleanupTimers() {
        if (timeoutTimer) { clearTimeout(timeoutTimer); timeoutTimer = null; }
      }

      function finalize(ret) {
        if (settled) return;            
        settled = true;
        cleanupTimers();
        void releaseBackendBusy('ComfyUI', jobAddr, lockOwner);
        resolve(ret);
      }

      // schedule connection timeout with HTTP check fallback
      const scheduleConnTimeout = () => {
        cleanupTimers();
        timeoutTimer = setTimeout(async () => {
          if (settled) return;
          const alive = await checkHttpAlive(this.addr, this.timeout);
          if (alive) {
            // reschedule next timeout; do not terminate
            if (!settled) scheduleConnTimeout();
          } else {
            console.error(CAT, `WebSocket connection timed out and HTTP unreachable after ${this.timeout}ms`);
            try { this.webSocket?.terminate(); } catch(err) { console.error(CAT, 'WebSocket terminate error:', err);}
            finalize(`Error: WebSocket connection timed out after ${this.timeout}ms and HTTP unreachable`);
          }
        }, this.timeout);
      };

      // start initial timeout watcher
      scheduleConnTimeout();

      const onWsOpen = () => {
        if (settled) return;
        cleanupTimers();
        try {
          const sock = this.webSocket._socket;
          if (sock && typeof sock.setTimeout === 'function' && !sockTimeoutAttached) {
            sockTimeoutAttached = true;
            sock.setTimeout(this.timeout);
            sock.on('timeout', async () => {
              if (settled) return;
              console.warn(CAT, `WebSocket underlying socket timeout after ${this.timeout}ms -> performing HTTP check`);
              const alive = await checkHttpAlive(this.addr, this.timeout);
              if (alive) {
                console.log(CAT, 'HTTP is alive; ignore underlying socket timeout and continue monitoring.');
                // keep socket open and continue monitoring by scheduling next conn timeout
                scheduleConnTimeout();
              } else {
                console.error(CAT, `Underlying socket timeout and HTTP unreachable after ${this.timeout}ms`);
                try { this.webSocket?.terminate(); } catch(err) { console.error(CAT, 'WebSocket terminate error:', err); }
                finalize(`Error: WebSocket underlying socket timed out after ${this.timeout}ms and HTTP unreachable`);
              }
            });
          }
        } catch (e) {
          console.error(CAT, 'WebSocket open error:', e.message ?? e);
          finalize(`Error:${e.message ?? e}`);
        }
      };

      this.webSocket.on('open', onWsOpen);
      if (alreadyOpen) {
        onWsOpen();
      }

      // eslint-disable-next-line sonarjs/cognitive-complexity
      this.webSocket.on('message', async (data, isBinary) => {
        if (settled) return;
        // any incoming message -> reset timeout watcher
        cleanupTimers();
        scheduleConnTimeout();

        const buf = toPreviewBuffer(data);
        const looksBinary = isBinary === true || (buf && buf.length >= 8 && buf[0] === 0);
        if (looksBinary) {
          sendPreviewFrame(this, buf || data);
          return;
        }

        let message;
        try {
          message = JSON.parse((buf || data).toString('utf8'));
        } catch {
          sendPreviewFrame(this, buf || data);
          return;
        }

        try {
          if (message.type === 'executing' || message.type === 'status') {
            const msgData = message.data || {};
            if (msgData.node === null && msgData.prompt_id === this.prompt_id && this.step !== 0) {
              try {
                  const image = await this.getImage(index);
                  if (image && Buffer.isBuffer(image)) {
                      const base64Image = processImage(image);
                      if (base64Image) {
                        finalize(`data:image/png;base64,${base64Image}`);
                        return;
                      } else {
                        finalize('Error: Failed to convert image to base64');
                        return;
                      }
                  }
                  if(this.cancelMark)
                    finalize('Error: Cancelled');
                  else 
                    finalize('Error: Image not found or invalid');
                  return;
              } catch (err) {
                  console.error(CAT, 'Error getting image:', err);
                  finalize(`Error: ${err.message ?? err}`);
                  return;
              }
            } else if(msgData?.status?.exec_info?.queue_remaining === 0 && this.step === 0) {    
              if(this.cancelMark) {
                finalize('Error: Cancelled');                  
              } else {
                // Check if this is a cached result (has sid) or a new result (no sampling but config changed like VAE)
                const hasSid = msgData?.sid !== undefined;                
                
                if (hasSid) {
                  // Results were cached from previous identical run - invalid
                  console.log(CAT, 'No result from backend, running same promot? message =', message);
                  finalize(`Error: No result from backend, running same promot?`);
                } else {
                  // New result without sampling (VAE/config changed) - try to retrieve it
                  console.log(CAT, 'Attempting to retrieve result (no sampling)...');
                  try {
                    const image = await this.getImage(index);
                    if (image && Buffer.isBuffer(image)) {
                      const base64Image = processImage(image);
                      if (base64Image) {
                        finalize(`data:image/png;base64,${base64Image}`);
                        return;
                      } else {
                        finalize('Error: Failed to convert image to base64');
                        return;
                      }
                    } else {
                      finalize('Error: Image not found or invalid');
                      return;
                    }
                  } catch (err) {
                    console.error(CAT, 'Error getting no sampling image:', err);
                    finalize(`Error: ${err.message ?? err}`);
                    return;
                  }
                }
              }
              return;
            }
          } else if (message.type === 'progress' || message.type === 'progress_state') {
            emitComfyProgress(this, message);
          }
        } catch (handleErr) {
          console.error(CAT, 'WebSocket JSON handler error:', handleErr?.message || handleErr);
        }
      });

      this.webSocket.on('error', (error) => {
          if (settled) return;
          cleanupTimers();
          console.error(CAT, 'WebSocket error:', error?.message ?? error);
          finalize(`Error:${error?.message ?? error}`);
      });

      this.webSocket.on('close', (code, reason) => {
        cleanupTimers();
        if (!settled) {
          // if closed before settle, return an error indicating close
          finalize(`Error: WebSocket closed (${code}) ${reason?.toString() ?? ''}`);
        }
      });
    });
  }

  closeWS(){
    try {
      this.webSocket?.close();
    } catch (err) {
      console.error(CAT, 'WebSocket close error:', err);
    }
    this.webSocket = null;
  }

  async getImage(index='29', prompt_id = null) {
    try {
        this.urlPrefix = `history/${prompt_id || this.prompt_id}`;
        const historyResponse = await this.getUrl();            
        if (typeof historyResponse === 'string' && historyResponse.startsWith('Error:')) {
            console.error(CAT, historyResponse);
            return null;
        }
        
        const jsonData = JSON.parse(historyResponse);
        if (!jsonData[prompt_id ||this.prompt_id]?.outputs[index]?.images) {
          if(!this.cancelMark) {
            console.error(CAT, `No images found in history for prompt_id: ${prompt_id || this.prompt_id}, index: ${index}`);
          }
          return null;
        }
        
        const imageInfo = jsonData[prompt_id ||this.prompt_id].outputs[index].images[0];            
        this.urlPrefix = `view?filename=${imageInfo.filename}&subfolder=${imageInfo.subfolder}&type=${imageInfo.type}`;            
        const imageData = await this.getUrl();
        if (typeof imageData === 'string' && imageData.startsWith('Error:')) {
            console.error(CAT, imageData);
            return null;
        }
        console.log(CAT, `Image retrieved: ${imageInfo.filename}`);
        return imageData;
    } catch (error) {
        console.error(CAT, 'Error in getImage:', error.message);
        return null;
    }
  }

  // Invalid addr blocklist
  static addrBlockList = {};
  static blockDuration = 5 * 60 * 1000; // 5min

  // urlPrefix whitelist
  static allowedPrefixes = [
    'history/',
    'view?filename=',
    'interrupt',
    'prompt',
    'ws',
  ];

  async getUrl() {
    // check addr blocklist
    const now = Date.now();
    if (ComfyUI.addrBlockList[this.addr] && ComfyUI.addrBlockList[this.addr] > now) {
      return `Error: This address is temporarily blocked due to previous failures.`;
    }

    // verify urlPrefix whitelist
    const isAllowedPrefix = ComfyUI.allowedPrefixes.some(prefix => this.urlPrefix.startsWith(prefix));
    if (!isAllowedPrefix) {
      return `Error: urlPrefix not allowed.`;
    }

    let apiUrl = '';
    if (/^https?:\/\//i.test(this.addr)) {
      apiUrl = `${this.addr}/${this.urlPrefix}`;
    } else {
      apiUrl = `http://${this.addr}/${this.urlPrefix}`;
    }

    return new Promise((resolve, reject) => {
      let request = net.request({
        url: apiUrl,
        timeout: this.timeout
      });

      const chunks = [];

      request.on('response', (response) => {
        response.on('data', (chunk) => {
          chunks.push(Buffer.from(chunk));
        });

        response.on('end', () => {
          if (response.statusCode !== 200) {
            console.error(`${CAT} HTTP error: ${response.statusCode}`);
            // blocklist for failed access
            ComfyUI.addrBlockList[this.addr] = Date.now() + ComfyUI.blockDuration;
            resolve(`Error: HTTP error ${response.statusCode}`);
            return;
          }

          const buffer = Buffer.concat(chunks);

          if (this.urlPrefix.startsWith('history')) {
            try {
              resolve(buffer.toString('utf8'));
            } catch (e) {
              console.error(`${CAT} Failed to parse JSON:`, e);
              resolve(`Error: Failed to parse response`);
            }
          } else {
            resolve(buffer);
          }
        });
      });

      request.on('error', (error) => {
        let ret = '';
        ComfyUI.addrBlockList[this.addr] = Date.now() + ComfyUI.blockDuration;
        if (error.code === 'ECONNABORTED') {
          console.error(`${CAT} Request timed out after ${this.timeout}ms`);
          ret = `Error: Request timed out after ${this.timeout}ms`;
        } else {
          console.error(CAT, 'Request failed:', error.message);
          ret = `Error: Request failed:, ${error.message}`;
        }
        resolve(ret);
      });

      request.on('timeout', () => {
        request.destroy();
        ComfyUI.addrBlockList[this.addr] = Date.now() + ComfyUI.blockDuration;
        console.error(`${CAT} Request timed out after ${this.timeout}ms`);
        resolve(`Error: Request timed out after ${this.timeout}ms`);
      });

      request.end();
    });
  }

  // eslint-disable-next-line sonarjs/cognitive-complexity
  createWorkflow(generateData) {
    const {addr, auth, uuid, model, vpred, positive, negative, 
      width, height, cfg, step, seed, sampler, scheduler, refresh, 
      hifix, refiner, controlnet, adetailer, vae, img_prefix} = generateData;

    this.addr = addr;
    this.refresh = refresh;
    this.auth = auth;
    this.uuid = uuid;

    let workflow = structuredClone(WORKFLOW);
    let refiner_start_step = 1000;
    const refinerActive = refiner.enable && model !== refiner.model;
    const skipColorTransfer = hifix.enable && hifix.colorTransfer === 'None';

    if (model !== 'Default') {
      // Set model name
      workflow["45"].inputs.ckpt_name = model;            
      workflow["43"].inputs.ckpt_name = model;

      // Set model name to Image Save
      workflow["29"].inputs.modelname = model;
    }

    // vPred
    if((vpred === 0 && (model.includes('vPred') || model.includes('VPR'))) || vpred === 1 || vpred === 2) {            
      workflow["35"].inputs.sampling = "v_prediction";
      workflow["44"].inputs.sampling = "v_prediction";
      if(vpred === 2) {
        workflow["35"].inputs.zsnr = true;
        workflow["44"].inputs.zsnr = true;
      }
    }

    if (refinerActive) {
      // Set refiner model name
      workflow["43"].inputs.ckpt_name = refiner.model;
      if((refiner.vpred === 0 && (refiner.model.includes('vPred') || refiner.model.includes('VPR'))) || refiner.vpred === 1 || refiner.vpred === 2) {
        workflow["44"].inputs.sampling = "v_prediction";
        if(refiner.vpred === 2) {
          workflow["44"].inputs.zsnr = true;
        }
      } else {
        workflow["44"].inputs.sampling = "eps";
      }
      refiner_start_step = Math.floor(step * refiner.ratio);
      //Set refiner seed and steps
      workflow["37"].inputs.noise_seed = seed;
      workflow["37"].inputs.start_at_step = refiner_start_step;
      
      if (refiner.addnoise) {
        // Set refiner add noise
        workflow["36"].inputs.return_with_leftover_noise = "disable";
        workflow["37"].inputs.add_noise = "enable";
      } else {
        workflow["36"].inputs.return_with_leftover_noise = "enable";
        workflow["37"].inputs.add_noise = "disable";
      }
    } else {
      // Reconnect nodes
      // Ksampler and Model Loader to Vae Decode
      workflow["6"].inputs.samples = ["36", 0];
      workflow["6"].inputs.vae = ["45", 2];
      // Model Loader to Hires fix Vae Decode Tiled 
      workflow["18"].inputs.vae = ["45", 2];
      // Model Loader to Hires fix Vae Encode Tiled
      workflow["19"].inputs.vae = ["45", 2];
      if (hifix.enable) {
        // Hires must use base stack once refiner nodes are pruned
        workflow["20"].inputs.model = ["34", 0];
        workflow["20"].inputs.positive = ["2", 0];
        workflow["20"].inputs.negative = ["3", 0];
      }
    }

    // Set Sampler and Scheduler
    workflow["20"].inputs.sampler_name = sampler;
    workflow["29"].inputs.sampler_name = sampler;
    workflow["36"].inputs.sampler_name = sampler;
    workflow["37"].inputs.sampler_name = sampler;
    
    workflow["20"].inputs.scheduler = scheduler;
    workflow["29"].inputs.scheduler = scheduler;
    workflow["36"].inputs.scheduler = scheduler;
    workflow["37"].inputs.scheduler = scheduler;
    
    // Set Image Saver seed
    workflow["29"].inputs.seed_value = seed;        
    workflow["29"].inputs.steps = step;
    workflow["29"].inputs.cfg = cfg;
    workflow["29"].inputs.path = img_prefix;

    // Set Ksampler seed and steps
    workflow["36"].inputs.noise_seed = seed;
    workflow["36"].inputs.end_at_step = refiner_start_step;       
    workflow["36"].inputs.steps = step;
    workflow["36"].inputs.cfg = cfg;
    
    // Set Positive prompt
    workflow["32"].inputs.text = positive;        
    // Set Negative prompt
    workflow["33"].inputs.text = negative;
    
    // Set width and height
    workflow["17"].inputs.Width = width;
    workflow["17"].inputs.Height = height;

    if (hifix.enable) {            
      // Set Hires fix seed and denoise
      workflow["20"].inputs.seed = hifix.seed;
      workflow["20"].inputs.denoise = hifix.denoise;
      workflow["20"].inputs.steps = hifix.steps;

      // Latent or Model hifix
      if (hifix?.model.includes('Latent')) {
        const match = hifix.model.match(/\(([^)]+)\)/); // NOSONAR S8786
        const latentMethod = match ? match[1].trim() : 'nearest-exact'; // Default nearest-exact

        workflow["46"].inputs.upscale_method = latentMethod;
        workflow["46"].inputs.scale_by = hifix.scale;

        // Check if refiner enabled
        if (refinerActive){
          workflow["46"].inputs.samples = ["37", 0];
        }

        // Connect to 2nd KSampler
        workflow["20"].inputs.latent_image = ["46", 0];        
      } else {
        // Set Hires fix parameters
        workflow["17"].inputs.HiResMultiplier = hifix.scale;

        // Set Hires fix model name
        workflow["27"].inputs.model_name = `${hifix.model}`;
      }

      if(skipColorTransfer){
        // Image Save set to 2nd VAE Decode (Tiled)
        workflow["29"].inputs.images = ["18", 0];
      } else {
        // Default to Image Color Transfer
        workflow["28"].inputs.method = hifix.colorTransfer;
      }            
    } else {
      // Image Save set to 1st VAE Decode
      workflow["29"].inputs.images = ["6", 0];
    }

    if (vae.vae_override && vae.vae !== 'None') {
      // Create VAE Loader node
      workflow["47"] = structuredClone(VAE_LOADER);

      // Override VAE settings
      workflow["47"].inputs.vae_name = vae.vae;
      workflow["6"].inputs.vae = ["47", 0];
      if (workflow["18"]) workflow["18"].inputs.vae = ["47", 0];
      if (workflow["19"]) workflow["19"].inputs.vae = ["47", 0];
    }

    // default pos and neg to ksampler
    let workflowInfo = {
      startIndex: (vae.vae_override && vae.vae !== 'None')?47:46,
      now_pos:    2,
      now_neg:    3,
      refiner:    refinerActive,
      ref_pos:    41,
      ref_neg:    40,
      hiresFix:   hifix.enable
    };
    const { workflowCN, indexCN } = applyControlnet(workflow, controlnet, workflowInfo);

    workflowInfo = {
      startIndex: indexCN,
      refiner:    refinerActive,
      hiresFix:   hifix.enable
    };
    workflow = applyADetailer(workflowCN, adetailer, workflowInfo);

    if (!hifix.enable) {
      pruneWorkflowNodes(workflow, [25, 27, 19, 20, 18, 28, 46]);
    } else if (skipColorTransfer && !hasActiveADetailer(adetailer)) {
      pruneWorkflowNodes(workflow, [28]);
    }

    if (!refinerActive) {
      pruneWorkflowNodes(workflow, [37, 39, 40, 41, 43, 44]);
    }

    applyImageSRHifix(
      workflow,
      hifix,
      imageSRProfileWithSkip(CHECKPOINT_HIFIX_IMAGESR_PROFILE, skipColorTransfer, adetailer)
    );

    return applyNativeLoraStacks(workflow, generateData);
  }

  createWorkflowUNet(generateData) {
    const {addr, auth, uuid, refresh, positive, negative, 
      width, height, cfg, step, seed, sampler, scheduler,  
      unet, hifix, adetailer, img_prefix} = generateData;

    this.addr = addr;
    this.refresh = refresh;
    this.auth = auth;
    this.uuid = uuid;

    let workflow = structuredClone(WORKFLOW_UNET);

     // Set UNET different model
    if (unet.model.endsWith('.gguf')) {
      workflow["51"] = {
        "inputs": {
          "gguf_name": unet.model,
        },
        "class_type": "LoaderGGUF",
        "_meta": {
          "title": "GGUF Loader"
        }
      };
    } else {
      workflow["51"].inputs.unet_name = unet.model;
      workflow["51"].inputs.weight_dtype = diffusionLoaderDtype(unet.dtype);
    }
    
    // Set Text Encoder CLIP model
    if (unet.clip_model.endsWith('.gguf')) {
      workflow["50"] = {
        "inputs": {
          "clip_name": unet.clip_model,
          "type": unet.clip_type,
          "device": unet.clip_device
        },
        "class_type": "ClipLoaderGGUF",
        "_meta": {
          "title": "GGUF CLIP Loader"
        }
      };
    } else {
      workflow["50"].inputs.clip_name = unet.clip_model;
      workflow["50"].inputs.type = unet.clip_type;
      workflow["50"].inputs.device = unet.clip_device;
    }

    if (unet.clip_type == 'moss_image') {
      applyMossSkipLayer(workflow, '51', '34', generateData.skip_layer, '1');
    }

    // Set VAE model
    workflow["52"].inputs.vae_name = unet.vae_model;

    // Set model name to Image Save
    workflow["29"].inputs.modelname = unet.model;

    // Set width and height
    workflow["17"].inputs.Width = width;
    workflow["17"].inputs.Height = height;
                
    // Set Image Saver seed
    workflow["29"].inputs.seed_value = seed;
    // Set Ksampler seed and steps
    workflow["36"].inputs.noise_seed = seed;
    
    // Set Sampler and Scheduler
    workflow["29"].inputs.sampler_name = sampler;
    workflow["29"].inputs.scheduler = scheduler;
    workflow["29"].inputs.steps = step;
    workflow["29"].inputs.cfg = cfg;
    workflow["29"].inputs.path = img_prefix;

    // Set Ksampler Sampler and Scheduler
    workflow["36"].inputs.sampler_name = sampler;    
    workflow["36"].inputs.scheduler = scheduler;
    workflow["36"].inputs.steps = step;
    workflow["36"].inputs.cfg = cfg;
    
    // Set Positive prompt
    workflow["32"].inputs.text = positive;        
    // Set Negative prompt
    workflow["33"].inputs.text = negative;    

    if (hifix.enable) {
      // Upscale
      workflow["17"].inputs.HiResMultiplier = hifix.scale;
      workflow["54"].inputs.resize_scale = hifix.scale;

      // Upscale Model
      workflow["55"].inputs.model_name = `${hifix.model}`;

      // Ksampler HiFix
      workflow["61"].inputs.seed = hifix.seed;
      workflow["61"].inputs.denoise = hifix.denoise;
      workflow["61"].inputs.steps = hifix.steps;
      workflow["61"].inputs.sampler_name = sampler;
      workflow["61"].inputs.scheduler = scheduler;

      // Image Save set new width and height
      workflow["29"].inputs.width = ["17", 3];
      workflow["29"].inputs.height = ["17", 4];

      if (hifix.colorTransfer === 'None') {
        workflow["29"].inputs.images = ["58", 0];
        pruneWorkflowNodes(workflow, [62]);
      } else {
        // Color Transfer method
        workflow["62"].inputs.method = hifix.colorTransfer;
      }
    } else {
      // Image Save set to First VAE Decode
      workflow["29"].inputs.images = ["6", 0];

      // Remove Hires fix nodes
      pruneWorkflowNodes(workflow, [54, 55, 56, 58, 61, 62]);
    }

    // default pos and neg to ksampler
    let workflowInfo = {
      startIndex: 62,
      model:      51,
      clip:       50,
      vae:        52,
      colorTransfer: 58,
      hiresfix:   hifix.enable
    };

    workflow = applyADetailerUnet(workflow, adetailer, workflowInfo);
    applySageFp16Switch(workflow, '51', generateData?.forge_dtype);
    const skipCt = hifix.enable && hifix.colorTransfer === 'None';
    applyImageSRHifix(
      workflow,
      hifix,
      imageSRProfileWithSkip(UNET_HIFIX_IMAGESR_PROFILE, skipCt, adetailer)
    );
    return applyNativeLoraStacks(workflow, generateData);
  }

  // eslint-disable-next-line sonarjs/cognitive-complexity
  createWorkflowRegional(generateData) {
    const {addr, auth, uuid, model, vpred, positive_left, positive_right, negative, 
      width, height, cfg, step, seed, sampler, scheduler, refresh, 
      hifix, refiner, regional, controlnet, adetailer, vae, img_prefix} = generateData;

    this.addr = addr;
    this.refresh = refresh;
    this.auth = auth;
    this.uuid = uuid;
    
    let workflow = structuredClone(WORKFLOW_REGIONAL);
    let refiner_start_step = 1000;
    const refinerActive = refiner.enable && model !== refiner.model;
    const skipColorTransfer = hifix.enable && hifix.colorTransfer === 'None';

    if (model !== 'Default') {
        // Set model name
        workflow["45"].inputs.ckpt_name = model;
        workflow["43"].inputs.ckpt_name = model;

        // Set model name to Image Save
        workflow["29"].inputs.modelname = model;
    }

    // vPred
    if((vpred === 0 && (model.includes('vPred') || model.includes('VPR'))) || vpred === 1 || vpred === 2) {
        workflow["35"].inputs.sampling = "v_prediction";
        workflow["44"].inputs.sampling = "v_prediction";
        if(vpred === 2) {
          workflow["35"].inputs.zsnr = true;
          workflow["44"].inputs.zsnr = true;
        }
    }

    if (refinerActive) {
        // Set refiner model name
        workflow["43"].inputs.ckpt_name = refiner.model;
        if((refiner.vpred === 0 && (refiner.model.includes('vPred') || refiner.model.includes('VPR'))) || refiner.vpred === 1 || refiner.vpred === 2) {
          workflow["44"].inputs.sampling = "v_prediction";
          if(refiner.vpred === 2) {
            workflow["44"].inputs.zsnr = true;
          }
        } else {
          workflow["44"].inputs.sampling = "eps";
        }
        refiner_start_step = Math.floor(step * refiner.ratio);
        //Set refiner seed and steps
        workflow["37"].inputs.noise_seed = seed;
        workflow["37"].inputs.start_at_step = refiner_start_step;
        
        if (refiner.addnoise) {
          // Set refiner add noise
          workflow["36"].inputs.return_with_leftover_noise = "disable";
          workflow["37"].inputs.add_noise = "enable";
        } else {
          workflow["36"].inputs.return_with_leftover_noise = "enable";
          workflow["37"].inputs.add_noise = "disable";
        }
    } else {
        // Reconnect nodes
        // Ksampler and Model Loader to Vae Decode
        workflow["6"].inputs.samples = ["36", 0];
        workflow["6"].inputs.vae = ["45", 2];
        // Model Loader to Hires fix Vae Decode Tiled 
        workflow["18"].inputs.vae = ["45", 2];
        // Model Loader to Hires fix Vae Encode Tiled
        workflow["19"].inputs.vae = ["45", 2];
        if (hifix.enable) {
          // Hires must use base regional stack once refiner nodes are pruned
          workflow["20"].inputs.model = ["34", 0];
          workflow["20"].inputs.positive = ["53", 0];
          workflow["20"].inputs.negative = ["3", 0];
        }
    }

    // Set Sampler and Scheduler
    workflow["20"].inputs.sampler_name = sampler;
    workflow["29"].inputs.sampler_name = sampler;
    workflow["36"].inputs.sampler_name = sampler;
    workflow["37"].inputs.sampler_name = sampler;
    
    workflow["20"].inputs.scheduler = scheduler;
    workflow["29"].inputs.scheduler = scheduler;
    workflow["36"].inputs.scheduler = scheduler;
    workflow["37"].inputs.scheduler = scheduler;

    // refiner    
    workflow["37"].inputs.steps = step;
    workflow["37"].inputs.cfg = cfg;
                
    // Set Image Saver seed
    workflow["29"].inputs.seed_value = seed;
    workflow["29"].inputs.steps = step;
    workflow["29"].inputs.cfg = cfg;
    workflow["29"].inputs.path = img_prefix;

    // Set Ksampler seed and steps
    workflow["36"].inputs.noise_seed = seed;
    workflow["36"].inputs.end_at_step = refiner_start_step;
    workflow["36"].inputs.steps = step;
    workflow["36"].inputs.cfg = cfg;
    
    // Set Positive prompt
    workflow["32"].inputs.text = positive_left;
    workflow["46"].inputs.text = positive_right;
    // Combine prompt
    workflow["29"].inputs.positive = `${positive_left}\n${positive_right}`;
    
    // Set Negative prompt
    workflow["33"].inputs.text = negative;
    
    // Set width and height
    workflow["17"].inputs.Width = width;
    workflow["17"].inputs.Height = height;

    // Regional Condition Mask
    // Set Mask Ratio
    workflow["47"].inputs.Layout = regional.ratio;
    // Set Left Mask Strength and Area
    workflow["50"].inputs.strength = regional.str_left;
    workflow["50"].inputs.set_cond_area = regional.option_left;
    if (refinerActive) {
      workflow["55"].inputs.strength = regional.str_left;
      workflow["55"].inputs.set_cond_area = regional.option_left;
    }
    // Set Right Mask Strength and Area
    workflow["52"].inputs.strength = regional.str_right;
    workflow["52"].inputs.set_cond_area = regional.option_right;
    if (refinerActive) {
      workflow["56"].inputs.strength = regional.str_right;
      workflow["56"].inputs.set_cond_area = regional.option_right;
    }

    if (hifix.enable) {
      // Set Hires fix seed and denoise
      workflow["20"].inputs.seed = hifix.seed;
      workflow["20"].inputs.denoise = hifix.denoise;
      workflow["20"].inputs.steps = hifix.steps;

      // Latent or Model hifix
      if (hifix?.model.includes('Latent')) {
          const match = hifix.model.match(/\(([^)]+)\)/); // NOSONAR S8786
          const latentMethod = match ? match[1].trim() : 'nearest-exact'; // Default nearest-exact

          workflow["58"].inputs.upscale_method = latentMethod;
          workflow["58"].inputs.scale_by = hifix.scale;

          // Check if refiner enabled
          if (refinerActive){
            workflow["58"].inputs.samples = ["37", 0];
          }

          // Connect to 2nd KSampler
          workflow["20"].inputs.latent_image = ["58", 0];        
      } else {
        // Set Hires fix parameters
        workflow["17"].inputs.HiResMultiplier = hifix.scale;

        // Set Hires fix model name
        workflow["27"].inputs.model_name = `${hifix.model}`;
      }

      if(skipColorTransfer){
          // Image Save set to 2nd VAE Decode (Tiled)
          workflow["29"].inputs.images = ["18", 0];
      } else {
          // Default to Image Color Transfer
          workflow["28"].inputs.method = hifix.colorTransfer;
      }  
    } else {
      // Image Save set to 1st VAE Decode
      workflow["29"].inputs.images = ["6", 0];
    }

    if (vae.vae_override && vae.vae !== 'None') {
      // Create VAE Loader node
      workflow["59"] = structuredClone(VAE_LOADER);
      
      // Override VAE settings
      workflow["59"].inputs.vae_name = vae.vae;
      workflow["6"].inputs.vae = ["59", 0];
      if (workflow["18"]) workflow["18"].inputs.vae = ["59", 0];
      if (workflow["19"]) workflow["19"].inputs.vae = ["59", 0];
    }

    // default pos and neg to ksampler
    let workflowInfo = {
      startIndex: (vae.vae_override && vae.vae !== 'None')?59:58,
      now_pos:    53,
      now_neg:    3,
      refiner:    refinerActive,
      ref_pos:    57,
      ref_neg:    40,
      hiresFix:   hifix.enable
    };
    const { workflowCN, indexCN } = applyControlnet(workflow, controlnet, workflowInfo);

    workflowInfo = {
      startIndex: indexCN,
      refiner:    refinerActive,
      hiresFix:   hifix.enable
    };
    workflow = applyADetailer(workflowCN, adetailer, workflowInfo);

    if (!hifix.enable) {
      pruneWorkflowNodes(workflow, [25, 27, 19, 20, 18, 28, 58]);
    } else if (skipColorTransfer && !hasActiveADetailer(adetailer)) {
      pruneWorkflowNodes(workflow, [28]);
    }

    if (!refinerActive) {
      pruneWorkflowNodes(workflow, [37, 39, 40, 41, 43, 44, 54, 55, 56, 57]);
    }

    applyImageSRHifix(
      workflow,
      hifix,
      imageSRProfileWithSkip(REGIONAL_HIFIX_IMAGESR_PROFILE, skipColorTransfer, adetailer)
    );

    return applyNativeLoraStacks(workflow, generateData);
  }

  // eslint-disable-next-line sonarjs/cognitive-complexity
  createWorkflowRegionalUnet(generateData) {
    const {addr, auth, uuid, positive_left, positive_right, negative, 
      width, height, cfg, step, seed, sampler, scheduler, refresh, 
      hifix, regional, adetailer, img_prefix, unet} = generateData;

    this.addr = addr;
    this.refresh = refresh;
    this.auth = auth;
    this.uuid = uuid;
    
    let workflow = structuredClone(WORKFLOW_REIONAL_UNET);

    // Set UNET model
    if (unet.model.endsWith('.gguf')) {
      workflow["59"] = {
        "inputs": {
          "gguf_name": unet.model,
        },
        "class_type": "LoaderGGUF",
        "_meta": {
          "title": "GGUF Loader"
        }
      };
    } else {
      workflow["59"].inputs.unet_name = unet.model;
      workflow["59"].inputs.weight_dtype = diffusionLoaderDtype(unet.dtype);
    }

    // Set Text Encoder CLIP model
    if (unet.clip_model.endsWith('.gguf')) {
      workflow["60"] = {
        "inputs": {
          "clip_name": unet.clip_model,
          "type": unet.clip_type,
          "device": unet.clip_device
        },
        "class_type": "ClipLoaderGGUF",
        "_meta": {
          "title": "GGUF CLIP Loader"
        }
      };
    } else {
      workflow["60"].inputs.clip_name = unet.clip_model;
      workflow["60"].inputs.type = unet.clip_type;
      workflow["60"].inputs.device = unet.clip_device;
    }

    if (unet.clip_type == 'moss_image') {
      applyMossSkipLayer(workflow, '59', '39', generateData.skip_layer, '1');
    }

    // Load VAE
    workflow["61"].inputs.vae_name = unet.vae_model;

    // Set model name to Image Save
    workflow["29"].inputs.modelname = unet.model;

    // Set Sampler and Scheduler
    workflow["20"].inputs.sampler_name = sampler;
    workflow["29"].inputs.sampler_name = sampler;
    workflow["36"].inputs.sampler_name = sampler;
    
    workflow["20"].inputs.scheduler = scheduler;
    workflow["29"].inputs.scheduler = scheduler;
    workflow["36"].inputs.scheduler = scheduler;
                
    // Set Image Saver seed
    workflow["29"].inputs.seed_value = seed;
    workflow["29"].inputs.steps = step;
    workflow["29"].inputs.cfg = cfg;
    workflow["29"].inputs.path = img_prefix;
    // Combine prompt
    workflow["29"].inputs.positive = `${positive_left}\n\n${positive_right}`;
    workflow["29"].inputs.negative = negative;

    // Set Ksampler seed and steps
    workflow["36"].inputs.noise_seed = seed;
    workflow["36"].inputs.steps = step;
    workflow["36"].inputs.cfg = cfg;
    
    // Set Positive prompt
    workflow["32"].inputs.text = positive_left;
    workflow["46"].inputs.text = positive_right;    
    
    // Set Negative prompt
    workflow["33"].inputs.text = negative;
    
    // Set width and height
    workflow["17"].inputs.Width = width;
    workflow["17"].inputs.Height = height;

    // Regional Condition Mask
    // Set Mask Ratio
    workflow["47"].inputs.Layout = regional.ratio;
    // Set Left Mask Strength and Area
    workflow["50"].inputs.strength = regional.str_left;
    workflow["50"].inputs.set_cond_area = regional.option_left;

    // Set Right Mask Strength and Area
    workflow["52"].inputs.strength = regional.str_right;
    workflow["52"].inputs.set_cond_area = regional.option_right;

    const skipColorTransfer = hifix.enable && hifix.colorTransfer === 'None';

    if (hifix.enable) {
      // Set Hires fix seed and denoise
      workflow["20"].inputs.seed = hifix.seed;
      workflow["20"].inputs.denoise = hifix.denoise;
      workflow["20"].inputs.steps = hifix.steps;

      // Latent or Model hifix
      if (hifix?.model.includes('Latent')) {
          const match = hifix.model.match(/\(([^)]+)\)/); // NOSONAR S8786
          const latentMethod = match ? match[1].trim() : 'nearest-exact'; // Default nearest-exact

          workflow["58"] = {
            "inputs": {
              "samples": [
                "36",
                0
              ],
              "upscale_method": latentMethod,
              "scale_by": hifix.scale
            },
            "class_type": "LatentUpscaleBy",
            "_meta": {
              "title": "Upscale Latent By"
            }
          };
          // Connect to 2nd KSampler
          workflow["20"].inputs.latent_image = ["58", 0];        
      } else {
        // Set Hires fix parameters
        workflow["17"].inputs.HiResMultiplier = hifix.scale;

        // Set Hires fix model name
        workflow["27"].inputs.model_name = `${hifix.model}`;
      }

      if(skipColorTransfer){
          // Image Save set to hires VAE Decode
          workflow["29"].inputs.images = ["63", 0];
      } else {
          // Default to Image Color Transfer
          workflow["28"].inputs.method = hifix.colorTransfer;
      }  
    } else {
      // Image Save set to 1st VAE Decode
      workflow["29"].inputs.images = ["6", 0];
    }

    // default pos and neg to ksampler
    let workflowInfo = {
      startIndex: 63,
      model:      59,
      clip:       60,
      vae:        61,
      colorTransfer: 28,
      hiresFix:   hifix.enable
    };

    workflow = applyADetailerUnet(workflow, adetailer, workflowInfo);
    applySageFp16Switch(workflow, '59', generateData?.forge_dtype);

    if (!hifix.enable) {
      pruneWorkflowNodes(workflow, [25, 27, 62, 20, 63, 28]);
    } else if (skipColorTransfer && !hasActiveADetailer(adetailer)) {
      pruneWorkflowNodes(workflow, [28]);
    }

    applyImageSRHifix(
      workflow,
      hifix,
      imageSRProfileWithSkip(REGIONAL_UNET_HIFIX_IMAGESR_PROFILE, skipColorTransfer, adetailer)
    );

    return applyNativeLoraStacks(workflow, generateData);
  }

  // eslint-disable-next-line sonarjs/cognitive-complexity
  createWorkflowHiresFromImage(generateData) {
    const {addr, auth, uuid, refresh, positive, negative,
      width, height, cfg, step, seed, sampler, scheduler,
      model, vpred, unet, hifix, vae, img_prefix, imageData} = generateData;

    this.addr = addr;
    this.refresh = refresh;
    this.auth = auth;
    this.uuid = uuid;

    const workflow = structuredClone(WORKFLOW_HIRES_I2I);
    const useUnet = Boolean(unet?.enable);
    const skipColorTransfer = hifix.colorTransfer === 'None';
    const useLatentUpscale = Boolean(hifix?.model?.includes('Latent'));
    const outW = Math.max(1, Math.round(Number(width) * Number(hifix.scale || 1)));
    const outH = Math.max(1, Math.round(Number(height) * Number(hifix.scale || 1)));

    workflow['1'].inputs.base64text = imageData;
    workflow['32'].inputs.text = positive;
    workflow['33'].inputs.text = negative;

    workflow['29'].inputs.seed_value = seed;
    workflow['29'].inputs.steps = step;
    workflow['29'].inputs.cfg = cfg;
    workflow['29'].inputs.sampler_name = sampler;
    workflow['29'].inputs.scheduler = scheduler;
    workflow['29'].inputs.path = img_prefix;
    workflow['29'].inputs.width = outW;
    workflow['29'].inputs.height = outH;
    workflow['29'].inputs.denoise = hifix.denoise;

    workflow['20'].inputs.seed = hifix.seed;
    workflow['20'].inputs.steps = hifix.steps;
    workflow['20'].inputs.cfg = cfg;
    workflow['20'].inputs.sampler_name = sampler;
    workflow['20'].inputs.scheduler = scheduler;
    workflow['20'].inputs.denoise = hifix.denoise;

    if (useUnet) {
      delete workflow['35'];
      delete workflow['45'];

      if (unet.model.endsWith('.gguf')) {
        workflow['51'] = {
          inputs: { gguf_name: unet.model },
          class_type: 'LoaderGGUF',
          _meta: { title: 'GGUF Loader' }
        };
      } else {
        workflow['51'] = {
          inputs: {
            unet_name: unet.model,
            weight_dtype: diffusionLoaderDtype(unet.dtype)
          },
          class_type: 'UNETLoader',
          _meta: { title: 'Load Diffusion Model' }
        };
      }

      if (unet.clip_model.endsWith('.gguf')) {
        workflow['50'] = {
          inputs: {
            clip_name: unet.clip_model,
            type: unet.clip_type,
            device: unet.clip_device
          },
          class_type: 'ClipLoaderGGUF',
          _meta: { title: 'GGUF CLIP Loader' }
        };
      } else {
        workflow['50'] = {
          inputs: {
            clip_name: unet.clip_model,
            type: unet.clip_type,
            device: unet.clip_device
          },
          class_type: 'CLIPLoader',
          _meta: { title: 'Load CLIP' }
        };
      }

      workflow['52'] = {
        inputs: { vae_name: unet.vae_model },
        class_type: 'VAELoader',
        _meta: { title: 'Load VAE' }
      };

      workflow['34'].inputs.model = ['51', 0];
      workflow['34'].inputs.clip = ['50', 0];
      workflow['18'].inputs.vae = ['52', 0];
      workflow['19'].inputs.vae = ['52', 0];
      workflow['29'].inputs.modelname = unet.model;

      if (unet.clip_type == 'moss_image') {
        // Avoid 1 (image in) and 4 (Sage FP16 switch id).
        applyMossSkipLayer(workflow, '51', '34', generateData.skip_layer, '7');
      }
      applySageFp16Switch(workflow, '51', generateData?.forge_dtype);
    } else {
      if (model && model !== 'Default') {
        workflow['45'].inputs.ckpt_name = model;
        workflow['29'].inputs.modelname = model;
      }

      if ((vpred === 0 && (model?.includes('vPred') || model?.includes('VPR'))) || vpred === 1 || vpred === 2) {
        workflow['35'].inputs.sampling = 'v_prediction';
        if (vpred === 2) {
          workflow['35'].inputs.zsnr = true;
        }
      }

      if (vae?.vae_override && vae.vae !== 'None') {
        workflow['47'] = structuredClone(VAE_LOADER);
        workflow['47'].inputs.vae_name = vae.vae;
        workflow['18'].inputs.vae = ['47', 0];
        workflow['19'].inputs.vae = ['47', 0];
      }
      // Same Turing FP16 path as Diffusion: wrap checkpoint MODEL output.
      applySageFp16Switch(workflow, '45', generateData?.forge_dtype);
    }

    if (useLatentUpscale) {
      const match = hifix.model.match(/\(([^)]+)\)/); // NOSONAR S8786
      const latentMethod = match ? match[1].trim() : 'nearest-exact';
      workflow['19'].inputs.pixels = ['1', 0];
      workflow['46'].inputs.upscale_method = latentMethod;
      workflow['46'].inputs.scale_by = hifix.scale;
      workflow['20'].inputs.latent_image = ['46', 0];
      pruneWorkflowNodes(workflow, [25, 27]);
    } else {
      workflow['25'].inputs.resize_scale = hifix.scale;
      workflow['27'].inputs.model_name = `${hifix.model}`;
      pruneWorkflowNodes(workflow, [46]);
    }

    if (skipColorTransfer) {
      workflow['29'].inputs.images = ['18', 0];
      pruneWorkflowNodes(workflow, [28]);
    } else {
      workflow['28'].inputs.method = hifix.colorTransfer;
    }

    applyImageSRHifix(
      workflow,
      hifix,
      imageSRProfileWithSkip(HIRES_FROM_IMAGE_IMAGESR_PROFILE, skipColorTransfer, [])
    );

    return applyNativeLoraStacks(workflow, generateData);
  }

  // eslint-disable-next-line sonarjs/cognitive-complexity
  createWorkflowAdetailerFromImage(generateData) {
    const {addr, auth, uuid, refresh, positive, negative,
      width, height, cfg, step, seed, sampler, scheduler,
      model, unet, adetailer, vae, img_prefix, imageData} = generateData;

    this.addr = addr;
    this.refresh = refresh;
    this.auth = auth;
    this.uuid = uuid;

    const useUnet = Boolean(unet?.enable);
    let modelName = 'model.safetensors';
    if (useUnet) {
      modelName = unet.model;
    } else if (model && model !== 'Default') {
      modelName = model;
    }

    let workflow = {
      '1': {
        inputs: { base64text: imageData },
        class_type: 'GzippedBase64ToImage',
        _meta: { title: 'Gzipped Base64 To Image' }
      },
      '29': {
        inputs: {
          filename: '%time_%seed',
          path: img_prefix || '%date',
          extension: 'png',
          steps: step,
          cfg,
          modelname: modelName,
          sampler_name: sampler,
          scheduler,
          positive: ['32', 0],
          negative: ['33', 0],
          seed_value: seed,
          width,
          height,
          lossless_webp: true,
          quality_jpeg_or_webp: 100,
          optimize_png: false,
          counter: 0,
          denoise: 1,
          clip_skip: -2,
          time_format: '%Y-%m-%d-%H%M%S',
          save_workflow_as_json: false,
          embed_workflow: true,
          additional_hashes: '',
          images: ['1', 0]
        },
        class_type: 'ImageSaverMira',
        _meta: { title: 'Image Saver' }
      },
      '32': {
        inputs: { text: positive || '' },
        class_type: 'TextBoxMira',
        _meta: { title: 'Text Box' }
      },
      '33': {
        inputs: { text: negative || '' },
        class_type: 'TextBoxMira',
        _meta: { title: 'Text Box' }
      }
    };

    if (useUnet) {
      if (unet.model.endsWith('.gguf')) {
        workflow['51'] = {
          inputs: { gguf_name: unet.model },
          class_type: 'LoaderGGUF',
          _meta: { title: 'GGUF Loader' }
        };
      } else {
        workflow['51'] = {
          inputs: {
            unet_name: unet.model,
            weight_dtype: diffusionLoaderDtype(unet.dtype)
          },
          class_type: 'UNETLoader',
          _meta: { title: 'Load Diffusion Model' }
        };
      }

      if (unet.clip_model.endsWith('.gguf')) {
        workflow['50'] = {
          inputs: {
            clip_name: unet.clip_model,
            type: unet.clip_type,
            device: unet.clip_device
          },
          class_type: 'ClipLoaderGGUF',
          _meta: { title: 'GGUF CLIP Loader' }
        };
      } else {
        workflow['50'] = {
          inputs: {
            clip_name: unet.clip_model,
            type: unet.clip_type,
            device: unet.clip_device
          },
          class_type: 'CLIPLoader',
          _meta: { title: 'Load CLIP' }
        };
      }

      workflow['52'] = {
        inputs: { vae_name: unet.vae_model },
        class_type: 'VAELoader',
        _meta: { title: 'Load VAE' }
      };

      // Stub LoRAfromText so moss skip / sage can retarget a model consumer.
      workflow['34'] = {
        inputs: {
          text: ['32', 0],
          model: ['51', 0],
          clip: ['50', 0]
        },
        class_type: 'LoRAfromText',
        _meta: { title: 'LoRA Loader from Text' }
      };

      if (unet.clip_type == 'moss_image') {
        applyMossSkipLayer(workflow, '51', '34', generateData.skip_layer, '7');
      }
      applySageFp16Switch(workflow, '51', generateData?.forge_dtype);

      workflow = applyADetailerUnet(workflow, adetailer, {
        startIndex: 60,
        model: '34',
        clip: 50,
        vae: 52,
        hiresFix: false,
        imageNode: '1'
      });
    } else {
      workflow['45'] = {
        inputs: { ckpt_name: modelName },
        class_type: 'CheckpointLoaderSimple',
        _meta: { title: 'Load Checkpoint' }
      };

      let vaeNode = null;
      if (vae?.vae_override && vae.vae !== 'None') {
        workflow['47'] = structuredClone(VAE_LOADER);
        workflow['47'].inputs.vae_name = vae.vae;
        vaeNode = '47';
      }

      workflow = applyADetailer(workflow, adetailer, {
        startIndex: 60,
        refiner: false,
        hiresFix: false,
        imageNode: '1',
        vaeNode
      });
      applySageFp16Switch(workflow, '45', generateData?.forge_dtype);
    }

    return applyNativeLoraStacks(workflow, generateData);
  }

  createWorkflowControlnet(generateData){
    const {addr, auth, uuid, imageData, controlNet, outputResolution} = generateData;
    this.addr = addr;
    this.auth = auth;
    this.uuid = uuid;

    let workflow = structuredClone(WORKFLOW_CONTROLNET);
    workflow["1"].inputs.base64text = imageData;
    workflow["2"].inputs.preprocessor = controlNet;
    workflow["2"].inputs.resolution = outputResolution;
    return workflow;
  }

  // eslint-disable-next-line sonarjs/cognitive-complexity
  createWorkflowMiraITU_Normal(generateData) {
    const {addr, auth, uuid, model, vpred, seed, exclude, refresh, imageData, taggerOptions} = generateData;
    this.addr = addr;
    this.refresh = refresh;
    this.auth = auth;
    this.uuid = uuid;

    let workflow = structuredClone(WORKFLOW_MIRA_ITU);       
    // image input
    workflow["1"].inputs.base64text = imageData;

    // model upscale
    if(taggerOptions.upscaleModels === 'None') {
      workflow["2"] = {
        "inputs": {
          "upscale_method": "lanczos",
          "scale_by": taggerOptions.upscaleRatio,
          "image": [
            "1",
            0
          ]
        },
        "class_type": "ImageScaleBy",
        "_meta": {
          "title": "Upscale Image By"
        }
      };

      delete workflow["3"];
    } else {
      workflow["2"].inputs.resize_scale = taggerOptions.upscaleRatio;
      workflow["3"].inputs.model_name = taggerOptions.upscaleModels;
    }

    // crop to tile
    workflow["20"].inputs.tile_size = taggerOptions.ituTileSize;
    workflow["20"].inputs.overlap = taggerOptions.ituOverlap;
    workflow["20"].inputs.overlap_feather_rate = taggerOptions.ituFeather;
    workflow["20"].inputs.pixel_alignment = taggerOptions.pixelAlignment;  //SDXL 8, Flux2 16, QwenImage 32

    // tagger model (Default CL Tagger)
    if (taggerOptions.localTaggerMethod === 'SAA' && taggerOptions.localTagsText !== '') {
      console.log(CAT,'Replace Tagger Node to Text Node.');
      console.log(taggerOptions.localTagsText);
      workflow["5"] = {
        "inputs": {
          "text": taggerOptions.localTagsText
        },
        "class_type": "TextBoxMira",
        "_meta": {
          "title": "Text Box"
        }
      };
    } else if (taggerOptions.localTaggerMethod === 'None') {
      delete workflow["5"];
      workflow["15"].inputs.text2 = "";
      workflow["18"].inputs.tagger_text = "";
    } else {
      console.log(CAT, 'Using ', taggerOptions.imageTaggerModels);
      if (taggerOptions.imageTaggerModels.toLowerCase().startsWith('wd')) {
        // WD
        workflow["5"] = {
          "inputs": {
            "model_name": taggerOptions.imageTaggerModels,
            "general_threshold": taggerOptions.imageTaggerGenThreshold,
            "character_threshold": 0.85,
            "general_mcut": false,
            "character_mcut": false,
            "replace_space": true,
            "categories": "general",
            "exclude_tags": exclude,
            "session_method": "GPU",
            "image": [
              "20",
              0
            ]
          },
          "class_type": "wd_tagger_mira",
          "_meta": {
            "title": "WD Tagger"
          }
        };
      } else if (taggerOptions.imageTaggerModels.toLowerCase().startsWith('camie')) {
        // Camie
        workflow["5"] ={
          "inputs": {
            "model_name": taggerOptions.imageTaggerModels,
            "general": taggerOptions.imageTaggerGenThreshold,
            "min_confidence": 0.01,
            "replace_space": true,
            "categories": "general",
            "exclude_tags": exclude,
            "session_method": "GPU",
            "image": [
              "20",
              0
            ]
          },
          "class_type": "camie_tagger_mira",
          "_meta": {
            "title": "Camie Tagger"
          }
        };
      } else {
        // CL
        workflow["5"].inputs.model_name = taggerOptions.imageTaggerModels;
        workflow["5"].inputs.general = taggerOptions.imageTaggerGenThreshold;
        workflow["5"].inputs.exclude_tags = exclude;
      }
    }

    // VPRED
    workflow["6"].inputs.ckpt_name = model;
    if((vpred === 0 && (model.includes('vPred') || model.includes('VPR'))) || vpred === 1 || vpred === 2) {
        workflow["17"].inputs.sampling = "v_prediction";
        if(vpred === 2) {
          workflow["17"].inputs.zsnr = true;
        }
    }

    // Change to tiled VAE if Tiled is set (Slow)
    if (taggerOptions.upscaleVAEmethod === 'Tiled') {
      // Endoce
      workflow["21"] = {
        "inputs": {
          "tile_size": 1024,
          "overlap": 64,
          "temporal_size": 64,
          "temporal_overlap": 8,
          "pixels": [
            "20",
            0
          ],
          "vae": [
            "6",
            2
          ]
        },
        "class_type": "VAEEncodeTiled",
        "_meta": {
          "title": "VAE Encode (Tiled)"
        }
      };

      // Decode
      workflow["22"] = {
        "inputs": {
          "tile_size": 1024,
          "overlap": 64,
          "temporal_size": 64,
          "temporal_overlap": 8,
          "samples": [
            "18",
            0
          ],
          "vae": [
            "6",
            2
          ]
        },
        "class_type": "VAEDecodeTiled",
        "_meta": {
          "title": "VAE Decode (Tiled)"
        }
      };
    }

    // Tiled Sampler
    workflow["18"].inputs.seed = seed;
    workflow["18"].inputs.steps = taggerOptions.steps;
    workflow["18"].inputs.cfg = taggerOptions.cfg;
    workflow["18"].inputs.sampler_name = taggerOptions.samplerSelect;
    workflow["18"].inputs.scheduler = taggerOptions.schedulerSelect;
    workflow["18"].inputs.denoise = taggerOptions.denoise;

    // common positive
    workflow["9"].inputs.text = taggerOptions.positiveText;

    // common negative
    workflow["10"].inputs.text = taggerOptions.negativeText;

    // Color Transfer
    workflow["23"].inputs.color_correction_strength = taggerOptions.colorCorrection;
    workflow["23"].inputs.luminance_correction_strength = taggerOptions.luminanceCorrection;
    workflow["23"].inputs.edge_preserving_smooth = taggerOptions.edgeSmoothing;

    // Image Saver
    const tgtWidth = generateData.taggerOptions.imageWidth*generateData.taggerOptions.upscaleRatio;
    const tgtHeight = generateData.taggerOptions.imageHeight*generateData.taggerOptions.upscaleRatio;
    workflow["14"].inputs.seed_value = seed;
    workflow["14"].inputs.steps = taggerOptions.steps;
    workflow["14"].inputs.cfg = taggerOptions.cfg;
    workflow["14"].inputs.sampler_name = taggerOptions.samplerSelect;
    workflow["14"].inputs.scheduler = taggerOptions.schedulerSelect;
    workflow["14"].inputs.denoise = taggerOptions.denoise;
    workflow["14"].inputs.width = tgtWidth;
    workflow["14"].inputs.height = tgtHeight;

    // VAE override
    if (taggerOptions.sdxlVAE !== 'Auto') {
      // Create VAE Loader node
      workflow["4"] = structuredClone(VAE_LOADER);

      // Override VAE settings
      workflow["4"].inputs.vae_name = taggerOptions.sdxlVAE;
      workflow["21"].inputs.vae = ["4", 0];
      workflow["22"].inputs.vae = ["4", 0];
    }

    return workflow;
  }

  // eslint-disable-next-line sonarjs/cognitive-complexity
  createWorkflowMiraITU_Unet(generateData) {
    const {addr, auth, uuid, seed, exclude, refresh, imageData, taggerOptions} = generateData;
    this.addr = addr;
    this.refresh = refresh;
    this.auth = auth;
    this.uuid = uuid;

    let workflow = structuredClone(WORKFLOW_MIRA_ITU_UNET);

    // Set UNET different model
    workflow["24"].inputs.unet_name = taggerOptions.unetModels;
    workflow["25"].inputs.clip_name = taggerOptions.unetClipModels;
    workflow["25"].inputs.type = taggerOptions.unetClipType;
    workflow["26"].inputs.vae_name = taggerOptions.unetVAE;
    
    // image input
    workflow["1"].inputs.base64text = imageData;

    // model upscale
    if(taggerOptions.upscaleModels !== 'None') {
      workflow["2"] = {
        "inputs": {
          "resize_scale": taggerOptions.upscaleRatio,
          "resize_method": "lanczos",
          "upscale_model": [
            "3",
            0
          ],
          "image": [
            "1",
            0
          ]
        },
        "class_type": "UpscaleImageByModelThenResize",
        "_meta": {
          "title": "Upscale Image By Model Then Resize"
        }
      };

      workflow["3"] ={
        "inputs": {
          "model_name": taggerOptions.upscaleModels
        },
        "class_type": "UpscaleModelLoader",
        "_meta": {
          "title": "Load Upscale Model"
        }
      };
    }

    // crop to tile
    workflow["20"].inputs.tile_size = taggerOptions.ituTileSize;
    workflow["20"].inputs.overlap = taggerOptions.ituOverlap;
    workflow["20"].inputs.overlap_feather_rate = taggerOptions.ituFeather;
    workflow["20"].inputs.pixel_alignment = taggerOptions.pixelAlignment;  //SDXL 8, Flux2 16, QwenImage 32

    // tagger model (Default CL Tagger)
    if (taggerOptions.localTaggerMethod === 'SAA' && taggerOptions.localTagsText !== '') {
      console.log(CAT,'Put tagger text to Ksampler.');
      console.log(taggerOptions.localTagsText);
      workflow["18"].inputs.tagger_text = taggerOptions.localTagsText;

      // Combined text to Image Saver positive
      workflow["14"].inputs.positive = `${taggerOptions.positiveText}\n${taggerOptions.localTagsText}`;
    } else if (taggerOptions.localTaggerMethod !== 'None') {
      console.log(CAT, 'Using ', taggerOptions.imageTaggerModels);
      if (taggerOptions.imageTaggerModels.toLowerCase().startsWith('wd')) {
        // WD
        workflow["5"] = {
          "inputs": {
            "model_name": taggerOptions.imageTaggerModels,
            "general_threshold": taggerOptions.imageTaggerGenThreshold,
            "character_threshold": 0.85,
            "general_mcut": false,
            "character_mcut": false,
            "replace_space": true,
            "categories": "general",
            "exclude_tags": exclude,
            "session_method": "GPU",
            "image": [
              "20",
              0
            ]
          },
          "class_type": "wd_tagger_mira",
          "_meta": {
            "title": "WD Tagger"
          }
        };
      } else if (taggerOptions.imageTaggerModels.toLowerCase().startsWith('camie')) {
        // Camie
        workflow["5"] ={
          "inputs": {
            "model_name": taggerOptions.imageTaggerModels,
            "general": taggerOptions.imageTaggerGenThreshold,
            "min_confidence": 0.01,
            "replace_space": true,
            "categories": "general",
            "exclude_tags": exclude,
            "session_method": "GPU",
            "image": [
              "20",
              0
            ]
          },
          "class_type": "camie_tagger_mira",
          "_meta": {
            "title": "Camie Tagger"
          }
        };
      } else {
        // CL
        workflow["5"] = {
          "inputs": {
            "model_name": taggerOptions.imageTaggerModels,
            "general": taggerOptions.imageTaggerGenThreshold,
            "character": 0.6,
            "replace_space": true,
            "categories": "general",
            "exclude_tags": exclude,
            "session_method": "GPU",
            "image": [
              "20",
              0
            ]
          },
          "class_type": "cl_tagger_mira",
          "_meta": {
            "title": "CL Tagger"
          }
        };
      }

      // Text combine node
      workflow["6"] = {
        "inputs": {
          "text1": [
            "9",
            0
          ],
          "text2": [
            "5",
            0
          ]
        },
        "class_type": "TextCombinerTwo",
        "_meta": {
          "title": "Text Combiner 2"
        }
      };

      // Connect combined text to Image Saver positive
      workflow["14"].inputs.positive = ["6", 0];

      // Connect tagger text to Ksampler
      workflow["18"].inputs.tagger_text =  ["5", 0];
    }

    // Change to tiled VAE if Tiled is set (Slow)
    if (taggerOptions.upscaleVAEmethod === 'Tiled') {
      // Endoce
      workflow["21"] = {
        "inputs": {
          "tile_size": 1024,
          "overlap": 64,
          "temporal_size": 64,
          "temporal_overlap": 8,
          "pixels": [
            "20",
            0
          ],
          "vae": [
            "26",
            0
          ]
        },
        "class_type": "VAEEncodeTiled",
        "_meta": {
          "title": "VAE Encode (Tiled)"
        }
      };

      // Decode
      workflow["22"] = {
        "inputs": {
          "tile_size": 1024,
          "overlap": 64,
          "temporal_size": 64,
          "temporal_overlap": 8,
          "samples": [
            "18",
            0
          ],
          "vae": [
            "26",
            0
          ]
        },
        "class_type": "VAEDecodeTiled",
        "_meta": {
          "title": "VAE Decode (Tiled)"
        }
      };
    }

    // Tiled Sampler
    workflow["18"].inputs.seed = seed;
    workflow["18"].inputs.steps = taggerOptions.steps;
    workflow["18"].inputs.cfg = taggerOptions.cfg;
    workflow["18"].inputs.sampler_name = taggerOptions.samplerSelect;
    workflow["18"].inputs.scheduler = taggerOptions.schedulerSelect;
    workflow["18"].inputs.denoise = taggerOptions.denoise;

    workflow["18"].inputs.mode = taggerOptions.referenceMode;
    workflow["18"].inputs.noise_boost = taggerOptions.noiseBoost;
    workflow["18"].inputs.noise_injection_method = taggerOptions.noiseInjectionMethod;

    // common positive
    workflow["9"].inputs.text = taggerOptions.positiveText;

    // common negative
    workflow["10"].inputs.text = taggerOptions.negativeText;

    // Color Transfer
    workflow["23"].inputs.color_correction_strength = taggerOptions.colorCorrection;
    workflow["23"].inputs.luminance_correction_strength = taggerOptions.luminanceCorrection;
    workflow["23"].inputs.edge_preserving_smooth = taggerOptions.edgeSmoothing;

    // Image Saver
    const tgtWidth = generateData.taggerOptions.imageWidth*generateData.taggerOptions.upscaleRatio;
    const tgtHeight = generateData.taggerOptions.imageHeight*generateData.taggerOptions.upscaleRatio;
    workflow["14"].inputs.modelname = taggerOptions.unetModels;
    workflow["14"].inputs.seed_value = seed;
    workflow["14"].inputs.steps = taggerOptions.steps;
    workflow["14"].inputs.cfg = taggerOptions.cfg;
    workflow["14"].inputs.sampler_name = taggerOptions.samplerSelect;
    workflow["14"].inputs.scheduler = taggerOptions.schedulerSelect;
    workflow["14"].inputs.denoise = taggerOptions.denoise;
    workflow["14"].inputs.width = tgtWidth;
    workflow["14"].inputs.height = tgtHeight;

    // VAE override
    if (taggerOptions.sdxlVAE !== 'Auto') {
      // Create VAE Loader node
      workflow["4"] = structuredClone(VAE_LOADER);

      // Override VAE settings
      workflow["4"].inputs.vae_name = taggerOptions.sdxlVAE;
      workflow["21"].inputs.vae = ["4", 0];
      workflow["22"].inputs.vae = ["4", 0];
    }

    if(taggerOptions.prebakeDenoise !== 0) {
      console.log(CAT, 'Pre-bake enabled with denoise:', taggerOptions.prebakeDenoise, 'and overall denoise:', taggerOptions.denoise);

      // Pre-bake Denoise Node
      const preBakeNode = structuredClone(WORKFLOW_MIRA_ITU_UNET_PREBAKE);
      workflow = {...workflow, ...preBakeNode};

      // Mira Image Upscale Calculator
      workflow["27"].inputs.target_upscale_factor = taggerOptions.upscaleRatio;
      workflow["27"].inputs.limit_megapixels = taggerOptions.prebakeResolutionLimit;
      workflow["27"].inputs.pixel_alignment = taggerOptions.pixelAlignment;

      // Tiled KSampler for pre-bake
      workflow["28"].inputs.common_positive = taggerOptions.positiveText;
      workflow["28"].inputs.common_negative = taggerOptions.negativeText;
      workflow["28"].inputs.tagger_text = "";
      workflow["28"].inputs.seed = seed;
      workflow["28"].inputs.steps = taggerOptions.steps;
      workflow["28"].inputs.cfg = taggerOptions.cfg;
      workflow["28"].inputs.sampler_name = taggerOptions.samplerSelect;
      workflow["28"].inputs.scheduler = taggerOptions.schedulerSelect;
      workflow["28"].inputs.denoise = taggerOptions.prebakeDenoise;
      workflow["28"].inputs.mode = taggerOptions.referenceMode;
      workflow["28"].inputs.noise_boost = taggerOptions.noiseBoost;
      workflow["28"].inputs.noise_injection_method = taggerOptions.noiseInjectionMethod;

      //VAE
      if (taggerOptions.upscaleVAEmethod === 'Tiled') {
        // Endoce
        workflow["29"] = {
          "inputs": {
            "tile_size": 1024,
            "overlap": 64,
            "temporal_size": 64,
            "temporal_overlap": 8,
            "pixels": [
              "27",
              0
            ],
            "vae": [
              "26",
              0
            ]
          },
          "class_type": "VAEEncodeTiled",
          "_meta": {
            "title": "VAE Encode (Tiled)"
          }
        };

        // Decode
        workflow["30"] = {
          "inputs": {
            "tile_size": 1024,
            "overlap": 64,
            "temporal_size": 64,
            "temporal_overlap": 8,
            "samples": [
              "28",
              0
            ],
            "vae": [
              "26",
              0
            ]
          },
          "class_type": "VAEDecodeTiled",
          "_meta": {
            "title": "VAE Decode (Tiled)"
          }
        };
      }

      // Color Correction
      workflow["31"].inputs.color_correction_strength = taggerOptions.colorCorrection;
      workflow["31"].inputs.luminance_correction_strength = taggerOptions.luminanceCorrection;
      workflow["31"].inputs.edge_preserving_smooth = taggerOptions.edgeSmoothing;

      if (taggerOptions.prebakeDryRun === true) {
        console.log(CAT, 'Pre-bake dry run enabled, skip tiled upscale.');
        // Connect pre-bake to Image Save
        workflow["14"].inputs.images = ["31", 0];

        // Reset width and height to original image size for Image Save
        workflow["14"].inputs.width = taggerOptions.imageWidth;
        workflow["14"].inputs.height = taggerOptions.imageHeight;

        // Disconnect upscale and delete unused main ITU path
        pruneWorkflowNodes(workflow, [2, 20, 21, 18, 22, 23, 19]);
      } else {
        // Connect pre-bake to Upscale
        workflow["2"].inputs.image = ["31", 0];
        if(taggerOptions.upscaleModels === 'None') {
          workflow["2"].inputs.scale_by = ["27", 1];
        } else {
          workflow["2"].inputs.resize_scale = ["27", 1];
        }
      }      
    }

    return workflow;
  }

  async run(workflow, pythonRun=false) {
    this.pythonRun = pythonRun;
    try {
      await this.connectWS();
    } catch (error) {
      console.warn(CAT, 'WebSocket preconnect failed, submitting prompt anyway:', error?.message || error);
    }
    return new Promise((resolve, reject) => {
      const requestBody = {
        prompt: workflow,
        client_id: this.clientID
      };
      const body = JSON.stringify(requestBody);
      const apiUrl = `http://${this.addr}/prompt`;

      let request = net.request({
        method: 'POST',
        url: apiUrl,
        headers: {
            'Content-Type': 'application/json'
        },
        timeout: this.timeout,
      });

      request.on('response', (response) => {
        let responseData = ''            
        response.on('data', (chunk) => {
          responseData += chunk
        })
        response.on('end', () => {
          if (response.statusCode !== 200) {
            console.error(`${CAT} HTTP error: ${response.statusCode} - ${responseData}`);
            resolve(`Error HTTP ${response.statusCode} - ${responseData}`);
          }
          resolve(responseData);
        })
      });
      
      request.on('error', (error) => {
        let ret = '';
        if (error.code === 'ECONNABORTED') {
          console.error(`${CAT} Request timed out after ${timeout}ms`);
          ret = `Error: Request timed out after ${timeout}ms`;
        } else {
          console.error(CAT, 'Request failed:', error.message);
          ret = `Error: Request failed:, ${error.message}`;
        }
        void releaseBackendBusy('ComfyUI', this.addr, this.uuid || 'none');
        resolve(ret);
      });

      request.on('timeout', () => {
        req.destroy();
        console.error(`${CAT} Request timed out after ${timeout}ms`);
        void releaseBackendBusy('ComfyUI', this.addr, this.uuid || 'none');
        resolve(`Error: Request timed out after ${timeout}ms`);
      });

      request.write(body);
      request.end();   
    });
  }   
}

async function setupGenerateBackendComfyUI() {
  ipcMain.handle('generate-backend-comfyui-run', async (event, generateData) => {
      return await runComfyUI(generateData);
  });

  ipcMain.handle('generate-backend-comfyui-run-regional', async (event, generateData) => {
      return await runComfyUI_Regional(generateData);
  });

  ipcMain.handle('generate-backend-comfyui-run-controlnet', async (event, generateData) => {
      return await runComfyUI_ControlNet(generateData);
  });

  ipcMain.handle('generate-backend-comfyui-run-mira-itu', async (event, generateData) => {
      return await runComfyUI_MiraITU(generateData);
  });

  ipcMain.handle('generate-backend-comfyui-open-ws', async (event, prompt_id, skipFirst, isIndex) => {
      const backend = resolveComfyBackend(prompt_id) || lastComfyBackend;
      if (!backend) {
        console.warn(CAT, 'No ComfyUI session for prompt', prompt_id);
        return 'Error: ComfyUI is busy, cannot run new generation, please try again later.';
      }
      return await backend.openWS(prompt_id, skipFirst, isIndex);
  });

  ipcMain.handle('generate-backend-comfyui-close-ws', (event, prompt_id) => {
      closeWsComfyUI(prompt_id);
  });

  ipcMain.handle('generate-backend-comfyui-cancel', async (event) => {
      await cancelComfyUI('none');
  });
}

function isComfyRunError(result) {
  return typeof result === 'string' && (result.startsWith('Error') || result.startsWith('Error HTTP'));
}

async function finishComfySubmit(backend, generateData, result) {
  if (isComfyRunError(result)) {
    await releaseBackendBusy('ComfyUI', generateData.addr, generateData.uuid || 'none');
    return result;
  }
  try {
    const parsed = JSON.parse(result);
    if (parsed?.prompt_id) {
      rememberComfyPrompt(backend, result);
      return result;
    }
  } catch {
    // fall through and release
  }
  await releaseBackendBusy('ComfyUI', generateData.addr, generateData.uuid || 'none');
  return result;
}

async function runComfyUI(generateData) {
  const started = await beginComfyJob(generateData);
  if (!started.ok) {
    return started.error;
  }
  const backend = started.backend;

  let workflow;
  if (generateData.adFromImage) {
    workflow = backend.createWorkflowAdetailerFromImage(generateData);
    backend.timeout = generateData.unet?.enable ? 15000 : TIMEOUT;
  } else if (generateData.hiresFromImage) {
    workflow = backend.createWorkflowHiresFromImage(generateData);
    backend.timeout = 15000;
  } else if (generateData.unet?.enable){
    workflow = backend.createWorkflowUNet(generateData);
    backend.timeout = 15000;
  } else {
    workflow = backend.createWorkflow(generateData);
    backend.timeout = TIMEOUT;
  }
  if (isImageSRActive(generateData.hifix)) {
    backend.timeout = 15000;
  }
  workflow = applyOverrideVae(workflow, generateData?.forge_dtype);
  
  if(backend.uuid !== 'none')
    console.log(CAT, 'Running ComfyUI with uuid:', backend.uuid);

  const result = await backend.run(workflow);
  return finishComfySubmit(backend, generateData, result);
}

async function runComfyUI_Regional(generateData) {
  const started = await beginComfyJob(generateData);
  if (!started.ok) {
    console.warn(CAT, COMFY_API_BUSY);
    return COMFY_API_BUSY;
  }
  const backend = started.backend;

  let workflow;
  if (generateData.unet?.enable) {
    workflow = backend.createWorkflowRegionalUnet(generateData);
    backend.timeout = 15000;
  } else {
    workflow = backend.createWorkflowRegional(generateData);
    backend.timeout = TIMEOUT;
  }
  if (isImageSRActive(generateData.hifix)) {
    backend.timeout = 15000;
  }
  workflow = applyOverrideVae(workflow, generateData?.forge_dtype);
  
  if(backend.uuid !== 'none')
    console.log(CAT, 'Running ComfyUI Regional with uuid:', backend.uuid);
  const result = await backend.run(workflow);
  return finishComfySubmit(backend, generateData, result);
}

async function runComfyUI_MiraITU(generateData){
  const started = await beginComfyJob(generateData);
  if (!started.ok) {
    console.warn(CAT, COMFY_API_BUSY);
    return COMFY_API_BUSY;
  }
  const backend = started.backend;

  let workflow;
  if (generateData.taggerOptions.method === 'Checkpoint') {
    console.log(CAT, 'Using MiraITU with Checkpoint method');
    workflow = backend.createWorkflowMiraITU_Normal(generateData);
    backend.timeout = TIMEOUT;
  } else {
    console.log(CAT, 'Using MiraITU with UNet method');
    workflow = backend.createWorkflowMiraITU_Unet(generateData);    
    backend.timeout = 15000;
  }
  workflow = applyOverrideVae(workflow, generateData?.forge_dtype);

  if(backend.uuid !== 'none')
    console.log(CAT, 'Running ComfyUI MiraITU with uuid:', backend.uuid);
  const result = await backend.run(workflow);
  return finishComfySubmit(backend, generateData, result);
}

async function runComfyUI_ControlNet(generateData){
  const started = await beginComfyJob(generateData);
  if (!started.ok) {
    return started.error;
  }
  const backend = started.backend;

  let workflow = backend.createWorkflowControlnet(generateData);
  workflow = applyOverrideVae(workflow, generateData?.forge_dtype);
  backend.timeout = TIMEOUT;
  console.log(CAT, 'Running ComfyUI ControlNet with uuid:', backend.uuid);
  const result = await backend.run(workflow);

  if(isComfyRunError(result)){
    console.log("Error with ControlNet:", result);
    await releaseBackendBusy('ComfyUI', generateData.addr, generateData.uuid || 'none');
    return result;
  }

  const parsedResult = JSON.parse(result);
  if (parsedResult.prompt_id) {
    rememberComfyPrompt(backend, result);
    let newImage;
    try {
      newImage = await openWsComfyUI(parsedResult.prompt_id, false, '3');
    } catch (error){
      console.log("Error with ControlNet:", error);
    } finally {
      closeWsComfyUI(parsedResult.prompt_id);
    }
    return newImage;
  }

  await releaseBackendBusy('ComfyUI', generateData.addr, generateData.uuid || 'none');
  return result;
}

async function python_runComfyUI(generateData, isRegional=false, skeletonKey=false) {
  const uuid = generateData.uuid || 'none';
  if(skeletonKey) {
    console.warn(CAT, 'The Skeleton Key triggerd, Mutex Lock set to false');
    await forceReleaseBackendBusy('ComfyUI', generateData.addr);
    sendToRenderer(uuid, `updateProgress`, 'warn', CAT,  'The Skeleton Key triggerd, Mutex Lock set to false');
  }

  const started = await beginComfyJob(generateData);
  if (!started.ok) {
    return started.error;
  }
  const backend = started.backend;

  const infoMsg = `Running ComfyUI ${isRegional ? 'Regional ' : ''}from Python with uuid: ${backend.uuid}`;
  sendToRenderer(backend.uuid, `updateProgress`, 'log', CAT, infoMsg);
  console.log(CAT, infoMsg);

  if (!generateData.vae) {
    generateData.vae = { vae_override: false, vae: 'None' };
  }

  let workflow = isRegional ? backend.createWorkflowRegional(generateData) : backend.createWorkflow(generateData);
  workflow = applyOverrideVae(workflow, generateData?.forge_dtype);
  backend.timeout = TIMEOUT;
  const result = await backend.run(workflow, true);

  if(isComfyRunError(result)){
    console.log("Error:", result);
    await releaseBackendBusy('ComfyUI', generateData.addr, uuid);
    return result;
  }

  const parsedResult = JSON.parse(result);
  if (parsedResult.prompt_id) {
    rememberComfyPrompt(backend, result);
    let newImage;
    try {
      newImage = await openWsComfyUI(parsedResult.prompt_id, true, '29');
    } catch (error){
      console.log("Error:", error);
    } finally {
      closeWsComfyUI(parsedResult.prompt_id);
    }

    if (newImage.startsWith('Error')) {
      console.log(CAT, 'Failed to retrieve image from ComfyUI Python run:', newImage);
      return newImage;
    }

    console.log(CAT, 'Image retrieved from ComfyUI Python run.');
    sendToRenderer(backend.uuid, `updateProgress`, newImage);
    return "Success";
  }

  await releaseBackendBusy('ComfyUI', generateData.addr, uuid);
  return result;
}

async function openWsComfyUI(prompt_id, skipFirst=true, index='29') {
  const backend = resolveComfyBackend(prompt_id);
  if (!backend) {
    console.warn(CAT, 'No ComfyUI session for prompt', prompt_id);
    return 'Error: ComfyUI is busy, cannot run new generation, please try again later.';
  }
  if (prompt_id) {
    comfyByPrompt.set(prompt_id, backend);
  }
  return await backend.openWS(prompt_id, skipFirst, index);
}

function closeWsComfyUI(prompt_id) {
  const backend = resolveComfyBackend(prompt_id);
  backend?.closeWS();
}

async function cancelComfyUI(owner = 'none') {
  console.log(CAT, 'Processing interrupted for', owner);
  const backends = [...comfyBackends.values()].filter((backend) => backend.uuid === owner);

  for (const backend of backends) {
    backend.cancelMark = true;
  }

  await Promise.all(backends.map((backend) => backend.cancelGenerate()));
}

async function cancelAllComfyUI() {
  console.log(CAT, 'Cancelling all ComfyUI jobs');
  const backends = [...comfyBackends.values()];

  for (const backend of backends) {
    backend.cancelMark = true;
  }

  await Promise.all(backends.map(async (backend) => {
    try {
      await backend.cancelGenerate();
    } catch (error) {
      console.warn(CAT, 'Failed to cancel ComfyUI job:', error);
    }
  }));
}

/**
 * Probe ComfyUI /object_info/{node_class}. Unknown nodes return HTTP 200 + {}.
 * @returns {Promise<'present'|'missing'|'unreachable'>}
 */
function probeComfyObjectInfoNode(addr, nodeClass) {
  return new Promise((resolve) => {
    try {
      const host = String(addr || '').replace(/^https?:\/\//i, '');
      const apiUrl = `http://${host}/object_info/${encodeURIComponent(nodeClass)}`;
      const req = net.request({ method: 'GET', url: apiUrl, timeout: TIMEOUT });
      let body = '';
      let settled = false;
      const finish = (status) => {
        if (settled) return;
        settled = true;
        resolve(status);
      };

      req.on('response', (response) => {
        response.on('data', (chunk) => {
          body += chunk;
        });
        response.on('end', () => {
          if (response.statusCode !== 200) {
            finish('unreachable');
            return;
          }
          try {
            const info = JSON.parse(body);
            finish(info && typeof info === 'object' && nodeClass in info ? 'present' : 'missing');
          } catch {
            finish('unreachable');
          }
        });
      });
      req.on('error', () => finish('unreachable'));
      req.on('timeout', () => {
        try { req.destroy(); } catch { /* ignore */ }
        finish('unreachable');
      });
      req.end();
    } catch {
      resolve('unreachable');
    }
  });
}

/**
 * Ensure miraSubPack ImageSR nodes are registered on the ComfyUI backend.
 * @param {string} addr
 * @returns {Promise<{ ok: boolean, issues: Array<{ code: string, detail?: string }> }>}
 */
export async function validateComfyUIImageSRNodes(addr) {
  if (!addr) {
    return {
      ok: false,
      issues: [{ code: 'imagesr_validate_comfy_object_info_failed', detail: '(empty address)' }],
    };
  }
  const missing = [];
  for (const nodeClass of COMFY_IMAGESR_NODE_CLASSES) {
    const status = await probeComfyObjectInfoNode(addr, nodeClass);
    if (status === 'unreachable') {
      return {
        ok: false,
        issues: [{ code: 'imagesr_validate_comfy_object_info_failed', detail: String(addr) }],
      };
    }
    if (status === 'missing') {
      missing.push(nodeClass);
    }
  }
  if (missing.length > 0) {
    return {
      ok: false,
      issues: [{
        code: 'imagesr_validate_comfy_node_missing',
        detail: `${missing.join(', ')}\n${COMFY_IMAGESR_PLUGIN_URL}`,
      }],
    };
  }
  return { ok: true, issues: [] };
}

export {
  sendToRenderer,
  setupGenerateBackendComfyUI,
  runComfyUI,
  runComfyUI_Regional,
  runComfyUI_ControlNet,
  runComfyUI_MiraITU,
  openWsComfyUI,
  closeWsComfyUI,
  cancelComfyUI,
  cancelAllComfyUI,
  python_runComfyUI
};
