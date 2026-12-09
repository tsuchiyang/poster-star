import path from 'node:path';
import {ROOT, readJson, fileHash} from './project.mjs';

const modes = ['poster', 'painting', 'photo_redraw'];
const normalize = value => value.normalize('NFKC').trim().toLowerCase();
const array = (value, field) => {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some(item => typeof item !== 'string' || !item.trim())) {
    throw Error(field + ' requires an array of nonempty strings.');
  }
  return value;
};

function validateDirection(style) {
  if (!style || !/^[a-z][a-z0-9_-]*$/.test(style.id) || typeof style.name !== 'string' || !style.name.trim()) {
    throw Error('Each style needs a unique stable id and a name.');
  }
  array(style.aliases, 'aliases');
  if (!array(style.instructions, 'instructions').length) throw Error('Supply at least one instruction for ' + style.id);
  for (const key of ['checks', 'avoid']) array(style[key], key);
  for (const [mode, lines] of Object.entries(style.modes ?? {})) {
    if (!modes.includes(mode)) throw Error('Unknown style mode: ' + mode);
    array(lines, mode);
  }
  if (style.conditional_principles !== undefined && !Array.isArray(style.conditional_principles)) throw Error('conditional_principles must be an array.');
  const methods = new Set();
  for (const method of style.conditional_principles ?? []) {
    if (!method || typeof method.method_id !== 'string' || !method.method_id.trim() || methods.has(method.method_id) ||
        ![method.condition, method.decision].every(value => typeof value === 'string' && value.trim())) throw Error('Invalid conditional method.');
    methods.add(method.method_id);
    if (array(method.modes, 'method modes').some(mode => !modes.includes(mode))) throw Error('Unknown conditional method mode.');
  }
  if (style.variants !== undefined && !Array.isArray(style.variants)) throw Error('variants must be an array.');
  const ids = new Set();
  for (const variant of style.variants ?? []) {
    if (!variant || !/^[a-z][a-z0-9_-]*$/.test(variant.id) || ids.has(variant.id)) throw Error('Invalid or duplicate variant.');
    ids.add(variant.id);
    array(variant.instructions, 'variant instructions');
    array(variant.checks, 'variant checks');
    array(variant.delivery?.postprocessing_required, 'delivery.postprocessing_required');
    for (const key of ['requires_source_image', 'requires_copy']) {
      if (variant.input?.[key] !== undefined && typeof variant.input[key] !== 'boolean') throw Error('Invalid ' + key);
    }
    if (variant.input?.copy_policy && !['allowed', 'forbidden'].includes(variant.input.copy_policy)) throw Error('Invalid copy policy.');
    if (variant.generation?.defer_copy !== undefined && typeof variant.generation.defer_copy !== 'boolean') throw Error('defer_copy must be boolean.');
    if (variant.generation?.defer_copy && !variant.delivery?.postprocessing_required?.length) throw Error('Deferred copy needs an explicit delivery step.');
    array(variant.input?.required_reference_purposes, 'required_reference_purposes');
  }
  return style;
}

export function loadStyles(file) {
  const builtin = path.join(ROOT, 'examples', 'styles.json');
  const sources = [...new Set([builtin, ...(file ? [path.resolve(file)] : [])])];
  const entries = [];
  for (const source of sources) {
    const pack = readJson(source);
    if (pack.schema_version !== 1 || !Array.isArray(pack.styles)) throw Error('Expected a version 1 styles array.');
    const digest = fileHash(source);
    for (const row of pack.styles) {
      const style = validateDirection(row);
      if (entries.some(entry => entry.id === style.id)) throw Error('Duplicate style ID: ' + style.id);
      entries.push({...style, source_sha256: digest});
    }
  }
  return entries;
}

export function findStyle(query, file) {
  const entries = loadStyles(file);
  const needle = normalize(String(query ?? ''));
  const exact = entries.find(entry => entry.id === needle);
  const labels = entry => [entry.name, ...(entry.aliases ?? [])].map(normalize);
  const found = exact ? [exact] : entries.filter(entry => labels(entry).includes(needle));
  if (found.length === 1) return {status:'resolved', style:found[0]};
  const candidates = (found.length ? found : entries.filter(entry =>
    needle && [entry.id, ...labels(entry)].some(name => name.includes(needle)))).map(entry => entry.id);
  return {status:found.length ? 'ambiguous' : 'unknown', query, candidates};
}

export function stylePacket(query, {file, mode = 'poster', variant: variantId} = {}) {
  if (!modes.includes(mode)) throw Error('Unknown style packet mode.');
  const result = findStyle(query, file);
  if (result.status !== 'resolved') return result;
  const style = result.style;
  const variant = variantId && (style.variants ?? []).find(item => item.id === variantId);
  if (variantId && !variant) throw Error('Unknown variant for ' + style.id + ': ' + variantId);
  const positive = [...style.instructions, ...(style.modes?.[mode] ?? []), ...(variant?.instructions ?? [])];
  return {status:'resolved', id:style.id, mode, variant:variant?.id ?? null, positive,
    prompt:positive.join('\n'), negative:style.avoid ?? [], evaluation:[...(style.checks ?? []), ...(variant?.checks ?? [])],
    input_contract:variant?.input ?? {}, generation_contract:variant?.generation ?? {}, delivery_contract:variant?.delivery ?? {},
    conditional_principles:(style.conditional_principles??[]).filter(method=>!method.modes?.length||method.modes.includes(mode)),
    provenance:{style_id:style.id, pack_sha256:style.source_sha256}};
}
