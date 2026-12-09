import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import Ajv2020 from 'ajv/dist/2020.js';
import {TEXT_CORRECTION_PRESERVE,TEXT_CORRECTION_GUIDANCE} from './typography-composition.mjs';

const readJson = url => JSON.parse(fs.readFileSync(url, 'utf8'));
const taxonomyData = readJson(new URL('../references/typography/taxonomy.json', import.meta.url));
const schema = readJson(new URL('../references/typography/input.schema.json', import.meta.url));
// Conditional required fields are declared in their enclosing object schema.
const validateSchema = new Ajv2020({ allErrors: true, strict: true, strictRequired: false, coerceTypes: false, useDefaults: false }).compile(schema);
export const TYPOGRAPHY_DIMENSIONS = Object.freeze([
  'theme_fit', 'audience_fit', 'style_fit', 'hierarchy', 'readability', 'character_personality',
  'layout_integration', 'language_compatibility', 'tracking', 'line_breaks', 'line_height', 'tiny_text_purpose'
]);
export const TYPOGRAPHY_CATEGORY_IDS = Object.freeze(taxonomyData.categories.map(c => c.id));
export function getTypographyTaxonomy() { return structuredClone(taxonomyData); }
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const unique = values => [...new Set(values)];
const hasContent = value => typeof value === 'string' ? !!value.trim() : Array.isArray(value) && value.length > 0;

export function validateTypographyInput(input) {
  if (!validateSchema(input)) return { passed: false, errors: validateSchema.errors.map(e => `${e.instancePath || '/'} ${e.message}`) };
  const errors = [], copies = new Map(), layers = new Map(), evidence = new Map();
  const add = (map, value, label) => {
    if (map.has(value.id)) errors.push(`Duplicate ${label}: ${value.id}`);
    map.set(value.id, value);
  };
  for (const copy of input.copy || []) add(copies, copy, 'copy ID');
  for (const layer of input.observation?.layers || []) add(layers, layer, 'layer ID');
  for (const e of input.observation?.visual_evidence || []) {
    add(evidence, e, 'evidence ID');
    const [x, y, w, h] = e.region;
    if (x + w > 1 + 1e-9 || y + h > 1 + 1e-9) errors.push(`Evidence region leaves the image: ${e.id}`);
    for (const id of e.layer_ids) if (!layers.has(id)) errors.push(`Unknown evidence layer: ${id}`);
  }
  const checkRefs = (refs, label) => { for (const id of refs || []) if (!evidence.has(id)) errors.push(`Unknown ${label} evidence: ${id}`); };
  for (const layer of layers.values()) {
    if (layer.copy_id && !copies.has(layer.copy_id)) errors.push(`Unknown layer copy: ${layer.copy_id}`);
    if (layer.category_id && layer.category_id !== 'unknown' && !layer.category_reason) errors.push(`Known category requires a category_reason: ${layer.id}`);
    checkRefs(layer.category_reason?.evidence_ids, 'category');
    checkRefs(layer.design_reason?.evidence_ids, 'design reason');
    if (layer.design_reason?.kind === 'contextual') {
      const r = layer.design_reason;
      if (!r.rationale || !r.brief_refs?.length || !r.evidence_ids?.length || !r.alternative_directions?.length) errors.push(`Contextual reason needs rationale, brief_refs, evidence_ids and an alternative comparison: ${layer.id}`);
      for (const ref of r.brief_refs || []) if (!hasContent(input.brief?.[ref])) errors.push(`Design reason refers to missing brief context: ${ref}`);
    }
  }
  for (const check of input.observation?.checks || []) {
    for (const id of check.layer_ids) if (!layers.has(id)) errors.push(`Unknown check layer: ${id}`);
    checkRefs(check.evidence_ids, 'check');
  }
  const fontIds = new Set();
  for (const font of input.fonts || []) {
    if (fontIds.has(font.id)) errors.push(`Duplicate font ID: ${font.id}`);
    fontIds.add(font.id);
    if (font.layer_id && !layers.has(font.layer_id)) errors.push(`Unknown font layer: ${font.layer_id}`);
  }
  for (const t of input.transcription || []) {
    checkRefs(t.evidence_ids, 'transcription');
    for (const r of [...(t.uncertain_ranges || []), ...(t.damaged_ranges || [])]) {
      if (r.end <= r.start || r.end > Array.from(t.text || '').length) errors.push(`Invalid code-point range for transcription: ${t.copy_id}`);
    }
  }
  if (input.copy_order) {
    for (const id of [...input.copy_order.expected, ...input.copy_order.observed]) if (!copies.has(id)) errors.push(`Unknown copy-order ID: ${id}`);
    checkRefs(input.copy_order.evidence_ids, 'copy order');
  }
  return { passed: !errors.length, errors };
}

function boundArtifact(artifact, baseDir, limit = 64 * 1024 * 1024) {
  const file = path.resolve(baseDir, artifact.path);
  const stat = fs.statSync(file);
  if (!stat.isFile() || stat.size > limit) throw new Error('Artifact must be a file within the byte budget.');
  const bytes = fs.readFileSync(file);
  const actual = sha256(bytes);
  if (actual !== artifact.sha256) throw new Error('Artifact SHA-256 does not match the supplied observation.');
  return { path: file, sha256: actual, bytes };
}

function imageObservation(observation, baseDir) {
  if (observation?.state !== 'observed') return { status: 'unknown', visual_evidence: [], reason: 'No direct image observation was supplied.' };
  try {
    const artifact = boundArtifact(observation.artifact, baseDir);
    const b = artifact.bytes;
    const png = b.length >= 24 && b.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'));
    const jpeg = b.length >= 3 && b[0] === 255 && b[1] === 216 && b[2] === 255;
    const webp = b.length >= 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP';
    const gif = b.length >= 10 && ['GIF87a', 'GIF89a'].includes(b.toString('ascii', 0, 6));
    if (!png && !jpeg && !webp && !gif) throw new Error('Observation must identify a supported raster artifact (PNG, JPEG, WebP or GIF).');
    return {
      status: 'caller_attested_byte_bound', artifact: { path: artifact.path, sha256: artifact.sha256 },
      viewer: structuredClone(observation.viewer), visual_evidence: structuredClone(observation.visual_evidence),
      verification_limit: 'Hash and raster signature checked; the module does not view/decode images, verify the viewer identity, or perform OCR. Direct viewing is a caller attestation.'
    };
  } catch (error) { return { status: 'unknown', visual_evidence: [], reason: error.message }; }
}

// Read only documented SFNT table data. This is a bounded metadata reader, not a
// font validator, shaping engine, renderer, installer, license checker or OCR tool.
function parseFont(bytes, faceIndex, text) {
  const range = (start, size, label, total = bytes.length) => {
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(size) || start < 0 || size < 0 || start + size > total) throw new Error(`Truncated or invalid ${label}.`);
  };
  range(0, 12, 'SFNT header');
  let offset = 0, faceCount = 1;
  const collection = bytes.toString('ascii', 0, 4) === 'ttcf';
  if (collection) {
    const version = bytes.readUInt32BE(4);
    if (![0x00010000, 0x00020000].includes(version)) throw new Error('Unsupported collection version.');
    faceCount = bytes.readUInt32BE(8);
    if (!faceCount || faceCount > 4096) throw new Error('Invalid collection count.');
    range(12, faceCount * 4, 'collection offsets');
    if (faceIndex >= faceCount) throw new Error('Font collection face_index is out of range.');
    offset = bytes.readUInt32BE(12 + faceIndex * 4);
  } else if (faceIndex !== 0) throw new Error('A single font has only face_index 0.');
  range(offset, 12, 'font directory');
  const version = bytes.readUInt32BE(offset);
  if (![0x00010000, 0x4f54544f].includes(version)) throw new Error('Unsupported font container. Supply an uncompressed OpenType/TrueType font or collection; WOFF/WOFF2 are not parsed.');
  const tableCount = bytes.readUInt16BE(offset + 4);
  if (!tableCount || tableCount > 4096) throw new Error('Invalid font table count.');
  range(offset + 12, tableCount * 16, 'table records');
  const tables = new Map();
  for (let i = 0; i < tableCount; i++) {
    const p = offset + 12 + i * 16, tag = bytes.toString('ascii', p, p + 4), start = bytes.readUInt32BE(p + 8), size = bytes.readUInt32BE(p + 12);
    range(start, size, `table ${tag}`);
    if (tables.has(tag)) throw new Error(`Duplicate font table ${tag}.`);
    tables.set(tag, bytes.subarray(start, start + size));
  }
  const names = [], name = tables.get('name');
  if (name) {
    if (name.length < 6) throw new Error('Truncated name header.');
    const nv = name.readUInt16BE(0), count = name.readUInt16BE(2), storage = name.readUInt16BE(4);
    if (![0, 1].includes(nv)) throw new Error('Unsupported naming-table version.');
    range(6, count * 12, 'name records', name.length);
    for (let i = 0; i < count; i++) {
      const p = 6 + i * 12, platform = name.readUInt16BE(p), encoding = name.readUInt16BE(p + 2), language = name.readUInt16BE(p + 4), id = name.readUInt16BE(p + 6), length = name.readUInt16BE(p + 8), start = storage + name.readUInt16BE(p + 10);
      range(start, length, 'name string', name.length);
      if (![1, 2, 4, 6, 16, 17].includes(id) || !(platform === 0 || (platform === 3 && [0, 1, 10].includes(encoding)))) continue;
      if (length % 2) throw new Error('Odd-length UTF-16 font name.');
      const str = Buffer.from(name.subarray(start, start + length)).swap16().toString('utf16le');
      names.push({ name_id: id, platform_id: platform, encoding_id: encoding, language_id: language, value: str });
    }
  }
  const os2 = tables.get('OS/2'), post = tables.get('post');
  let os2Facts = null, postFacts = null;
  if (os2) {
    if (os2.length < 42) throw new Error('Truncated OS/2 metadata.');
    const osVersion = os2.readUInt16BE(0);
    if (osVersion <= 5) os2Facts = { version: osVersion, weight_class: os2.readUInt16BE(4), width_class: os2.readUInt16BE(6), family_class_raw: os2.readInt16BE(30), panose_raw: [...os2.subarray(32, 42)] };
  }
  if (post) {
    if (post.length < 32) throw new Error('Truncated post metadata.');
    if ([0x00010000, 0x00020000, 0x00025000, 0x00030000].includes(post.readUInt32BE(0))) postFacts = { fixed_pitch_declared: post.readUInt32BE(12) !== 0, italic_angle: post.readInt32BE(4) / 65536 };
  }
  const characters = unique(Array.from(text)), cmap = tables.get('cmap');
  let selected = null, unsupported = [];
  if (cmap) {
    if (cmap.length < 4 || cmap.readUInt16BE(0) !== 0) throw new Error('Invalid cmap header.');
    const count = cmap.readUInt16BE(2), candidates = [];
    range(4, count * 8, 'cmap records', cmap.length);
    for (let i = 0; i < count; i++) {
      const p = 4 + i * 8, platform = cmap.readUInt16BE(p), encoding = cmap.readUInt16BE(p + 2), start = cmap.readUInt32BE(p + 4);
      if (!(platform === 0 || (platform === 3 && [1, 10].includes(encoding)))) continue;
      range(start, 2, 'cmap subtable format', cmap.length);
      const format = cmap.readUInt16BE(start);
      if (![4, 12].includes(format)) { unsupported.push(format); continue; }
      range(start, format === 12 ? 16 : 8, 'cmap subtable header', cmap.length);
      const size = format === 12 ? cmap.readUInt32BE(start + 4) : cmap.readUInt16BE(start + 2);
      range(start, size, 'cmap subtable', cmap.length);
      candidates.push({ format, platform, encoding, table: cmap.subarray(start, start + size) });
    }
    candidates.sort((a, b) => (b.format === 12 ? 100 : 0) + (b.platform === 0 ? 1 : 0) - (a.format === 12 ? 100 : 0) - (a.platform === 0 ? 1 : 0));
    selected = candidates[0] || null;
  }
  let mapGlyph = () => null;
  if (selected?.format === 12) {
    const c = selected.table;
    if (c.length < 16) throw new Error('Truncated cmap format 12.');
    const count = c.readUInt32BE(12);
    range(16, count * 12, 'cmap 12 groups', c.length);
    const groups = [];
    for (let i = 0; i < count; i++) {
      const p = 16 + i * 12, start = c.readUInt32BE(p), end = c.readUInt32BE(p + 4), glyph = c.readUInt32BE(p + 8);
      if (start > end || end > 0x10ffff || (i && start <= groups[i - 1].end)) throw new Error('Invalid ordered cmap 12 groups.');
      groups.push({ start, end, glyph });
    }
    mapGlyph = cp => {
      let lo = 0, hi = groups.length - 1;
      while (lo <= hi) { const mid = (lo + hi) >> 1, g = groups[mid]; if (cp < g.start) hi = mid - 1; else if (cp > g.end) lo = mid + 1; else return g.glyph + cp - g.start; }
      return 0;
    };
  } else if (selected?.format === 4) {
    const c = selected.table, count = c.readUInt16BE(6) / 2;
    if (!Number.isInteger(count) || !count) throw new Error('Invalid cmap 4 segment count.');
    range(0, 16 + count * 8, 'cmap 4 arrays', c.length);
    const segments = [];
    for (let i = 0; i < count; i++) {
      const end = c.readUInt16BE(14 + i * 2), start = c.readUInt16BE(16 + count * 2 + i * 2), delta = c.readInt16BE(16 + count * 4 + i * 2), ro = 16 + count * 6 + i * 2;
      if (start > end || (i && start <= segments[i - 1].end)) throw new Error('Invalid ordered cmap 4 segments.');
      segments.push({ start, end, delta, ro, rangeOffset: c.readUInt16BE(ro) });
    }
    mapGlyph = cp => {
      if (cp > 0xffff) return unsupported.some(f => [8, 10, 13].includes(f)) ? null : 0;
      let lo = 0, hi = segments.length - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1, s = segments[mid];
        if (cp < s.start) hi = mid - 1; else if (cp > s.end) lo = mid + 1; else {
          if (!s.rangeOffset) return (cp + s.delta) & 0xffff;
          const p = s.ro + s.rangeOffset + (cp - s.start) * 2;
          range(p, 2, 'cmap 4 glyph index', c.length);
          const glyph = c.readUInt16BE(p);
          return glyph ? (glyph + s.delta) & 0xffff : 0;
        }
      }
      return 0;
    };
  }
  const coverage = { status: selected ? 'nominal_mapping_checked' : 'unknown', selected_format: selected?.format ?? null, unsupported_unicode_formats: unique(unsupported), mapped: [], missing: [], unknown: [], layout_controls: [] };
  for (const char of characters) {
    const cp = char.codePointAt(0), item = { char, code_point: `U+${cp.toString(16).toUpperCase().padStart(4, '0')}` };
    if ([9, 10, 13].includes(cp)) { coverage.layout_controls.push(item); continue; }
    // Variation sequences and joiners need shaping/format 14 evidence; never
    // report their lack of a standalone nominal glyph as a missing visible char.
    if (cp === 0x200d || (cp >= 0xfe00 && cp <= 0xfe0f) || (cp >= 0xe0100 && cp <= 0xe01ef)) { coverage.unknown.push(item); continue; }
    const glyph = mapGlyph(cp);
    if (glyph === null) coverage.unknown.push(item);
    else if (glyph === 0) coverage.missing.push(item);
    else coverage.mapped.push({ ...item, glyph_id: glyph });
  }
  coverage.limit = 'Nominal cmap mappings only. No glyph-outline validation, shaping, variation-sequence, regional-form, actual-font-use, fallback or rendered-legibility claim.';
  return { face_index: faceIndex, face_count: faceCount, container: collection ? 'collection' : 'sfnt', table_tags: [...tables.keys()], names, os2: os2Facts, post: postFacts, coverage };
}

export function extractFontMetadata(file, { faceIndex = 0, text = '' } = {}) {
  try {
    if (!Number.isInteger(faceIndex) || faceIndex < 0 || typeof text !== 'string' || text.length > 20000) throw new Error('Invalid faceIndex or text metadata request.');
    const resolved = path.resolve(file), stat = fs.statSync(resolved);
    if (!stat.isFile() || stat.size > 64 * 1024 * 1024) throw new Error('Font must be a file no larger than 64 MiB.');
    const bytes = fs.readFileSync(resolved);
    return { status: 'verified_metadata_bytes', artifact: { path: resolved, sha256: sha256(bytes) }, ...parseFont(bytes, faceIndex, text), fine_category: 'unknown', license_status: 'unknown', installed_status: 'unknown' };
  } catch (error) { return { status: 'unknown', reason: error.message, fine_category: 'unknown', license_status: 'unknown', installed_status: 'unknown' }; }
}

function charCounts(text) {
  const counts = new Map();
  for (const char of text) counts.set(char, (counts.get(char) || 0) + 1);
  return counts;
}
function countDifference(a, b) {
  return [...a].filter(([char, count]) => count > (b.get(char) || 0)).map(([char, count]) => ({ char, count: count - (b.get(char) || 0), code_point: `U+${char.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}` }));
}
export function compareExactCopy(expected, observed) {
  if (typeof expected !== 'string' || typeof observed !== 'string') throw new TypeError('Exact-copy comparison requires two strings.');
  const e = charCounts(expected), o = charCounts(observed), missing = countDifference(e, o), extra = countDifference(o, e), equal = expected === observed;
  return {
    exact: equal ? 'pass' : 'fail', missing_characters: missing, extra_characters: extra,
    character_order: equal ? 'same' : !missing.length && !extra.length ? 'changed' : 'not_isolated_from_edits',
    normalization_applied: false, comparison_unit: 'Unicode code points; literal whitespace, punctuation and variation selectors preserved',
    limit: 'Count differences do not infer deletion positions or distinguish all possible edit histories.'
  };
}

function jsonPointer(value, pointer) {
  if (!pointer) return value;
  if (!pointer.startsWith('/') || /~(?![01])/u.test(pointer)) throw new Error('Invalid JSON pointer.');
  for (const raw of pointer.slice(1).split('/')) {
    const key = raw.replace(/~1/g, '/').replace(/~0/g, '~');
    if (value === null || typeof value !== 'object' || !Object.hasOwn(value, key)) throw new Error('JSON pointer does not identify an existing own value.');
    value = value[key];
  }
  if (typeof value !== 'string') throw new Error('Source-byte JSON pointer must identify a string.');
  return value;
}

const aggregate = values => values.includes('fail') ? 'fail' : values.length && values.every(v => v === 'pass') ? 'pass' : 'unknown';
function copyAudit(input, image, evidenceFor, baseDir) {
  const copies = input.copy || [], records = [], issues = [];
  for (const [index, t] of (input.transcription || []).entries()) {
    const expected = copies.find(c => c.id === t.copy_id);
    let observed = null, provenance = { status: 'unknown' }, error = null;
    try {
      if (t.source === 'manual_image') {
        const relevantLayers = (input.observation?.layers || []).filter(l => l.copy_id === t.copy_id).map(l => l.id);
        if (image.status !== 'caller_attested_byte_bound' || !evidenceFor(t.evidence_ids, relevantLayers, 'copy', !expected).length) throw new Error('Manual transcription lacks valid, byte-bound copy-region observation.');
        observed = t.text;
        provenance = { status: 'manual_image_caller_attested', evidence_ids: t.evidence_ids, viewer: image.viewer, ocr_performed: false };
      } else {
        const bound = boundArtifact(t.artifact, baseDir, 8 * 1024 * 1024);
        const source = JSON.parse(bound.bytes.toString('utf8'));
        observed = jsonPointer(source, t.json_pointer);
        if (typeof observed !== 'string') throw new Error('Source-byte pointer must resolve to a string.');
        if (t.text !== undefined && t.text !== observed) throw new Error('Supplied transcription disagrees with verified source bytes.');
        provenance = { status: 'verified_structured_source_bytes', artifact: { path: bound.path, sha256: bound.sha256 }, json_pointer: t.json_pointer, source_claim: t.source, dom_capture_origin_verified: false, rendered_text_verified: false };
      }
    } catch (e) { error = e.message; observed = null; }
    const manual = t.source === 'manual_image';
    const damageAssessed = manual && Object.hasOwn(t, 'damaged_ranges');
    const uncertaintyAssessed = manual && Object.hasOwn(t, 'uncertain_ranges');
    const incomplete = manual && t.completeness !== 'complete';
    const uncertain = t.source === 'manual_image' && !!t.uncertain_ranges?.length;
    const damaged = t.source === 'manual_image' && !!t.damaged_ranges?.length;
    const comparable = observed !== null && !incomplete && !uncertain && (!manual || uncertaintyAssessed);
    const comparison = comparable && expected ? compareExactCopy(expected.text, observed) : null;
    const status = damaged && observed !== null || comparison?.exact === 'fail' ? 'fail' : comparison?.exact === 'pass' && (!manual || damageAssessed) ? 'pass' : comparable && !expected && observed.length ? 'fail' : 'unknown';
    records.push({ index, copy_id: t.copy_id, critical: expected?.critical === true, source: t.source, expected_text: expected?.text ?? null, observed_text: observed, status, provenance, comparison, damage: manual && observed !== null ? damaged ? 'reported' : damageAssessed ? 'none_reported' : 'unknown' : 'unknown', uncertainty: manual && observed !== null ? uncertain || incomplete ? 'reported' : uncertaintyAssessed ? 'none_reported' : 'unknown' : 'unknown', uncertain_ranges: structuredClone(t.uncertain_ranges || []), damaged_ranges: structuredClone(t.damaged_ranges || []), ...(error ? { reason: error } : {}) });
    if (status === 'fail') issues.push({ code: !expected ? 'unapproved_copy' : damaged ? 'damaged_characters' : 'exact_copy_mismatch', copy_id: t.copy_id, source: t.source, severity: expected?.critical ? 'critical' : 'major', reason: !expected ? 'Observed text has no approved copy ID; review and remove only if unapproved.' : damaged ? 'The observer reports damaged glyphs; exact source bytes cannot certify their rendered integrity.' : 'Literal copy differs from the approved text; restore exact characters without rewriting facts.', action: !expected ? 'review_unapproved_text' : 'restore_exact_copy' });
  }
  const required = copies.filter(c => c.required !== false);
  const perCopy = required.map(copy => {
    const r = records.filter(x => x.copy_id === copy.id);
    return { copy_id: copy.id, critical: copy.critical === true, rendered_copy: aggregate(r.filter(x => x.source === 'manual_image').map(x => x.status)), source_copy: aggregate(r.filter(x => x.source !== 'manual_image').map(x => x.status)) };
  });
  const extraVisual = records.filter(r => r.source === 'manual_image' && !copies.some(c => c.id === r.copy_id)).map(r => r.status);
  const extraSource = records.filter(r => r.source !== 'manual_image' && !copies.some(c => c.id === r.copy_id)).map(r => r.status);
  let blockOrder = { status: 'unknown', reason: 'No separately approved and observed block reading order was supplied; copy array order is not an implicit layout constraint.' };
  const orderIds = input.copy_order ? unique([...input.copy_order.expected, ...input.copy_order.observed]) : [];
  const orderLayers = (input.observation?.layers || []).filter(l => orderIds.includes(l.copy_id));
  const orderCovered = orderIds.length && orderIds.every(id => orderLayers.some(l => l.copy_id === id)) && orderLayers.every(l => evidenceFor(input.copy_order.evidence_ids, [l.id], 'copy').length);
  if (input.copy_order && !orderCovered) blockOrder.reason = 'The explicit block order lacks copy-region evidence for one or more of its text blocks.';
  if (input.copy_order && image.status === 'caller_attested_byte_bound' && orderCovered) {
    const equal = JSON.stringify(input.copy_order.expected) === JSON.stringify(input.copy_order.observed);
    blockOrder = { status: equal ? 'pass' : 'fail', expected: [...input.copy_order.expected], observed: [...input.copy_order.observed], evidence_ids: [...input.copy_order.evidence_ids] };
    if (!equal) issues.push({ code: 'copy_block_order', severity: 'major', reason: 'The directly reported reading order differs from the explicitly approved reading order.', action: 'repair_local_reading_order' });
  }
  return {
    rendered_copy: aggregate([...perCopy.map(c => c.rendered_copy), ...extraVisual]), source_copy: aggregate([...perCopy.map(c => c.source_copy), ...extraSource]),
    by_required_copy: perCopy, records, block_order: blockOrder, issues,
    coverage_limit: 'Only supplied regions/transcriptions are checked. Absence of an unapproved-text record does not certify that the whole image contains no extra text. No OCR is performed.'
  };
}

function emptyResult(errors = []) {
  return {
    schema_version: 1, kind: 'typography-taste-gate', method_status: 'original_method_not_human_benchmark_validated',
    input_validation: { passed: !errors.length, errors }, decision: 'manual_review', needs_manual_review: true,
    confidence: { level: 'low', basis: ['No verified observation supports a typography acceptance claim.'] },
    image_observation: { status: 'unknown', visual_evidence: [] }, fonts: [],
    copy_checks: { rendered_copy: 'unknown', source_copy: 'unknown', by_required_copy: [], records: [], block_order: { status: 'unknown' }, issues: [] },
    taste: { status: 'unknown', layers: [], dimensions: TYPOGRAPHY_DIMENSIONS.map(dimension => ({ dimension, status: 'unknown' })), issues: [] },
    script_check: { status: 'unknown', layers: [], global_ban: false },
    reasons: errors.length ? ['The input contract is invalid; correct the listed fields before relying on an audit.'] : ['Supply a direct image observation or a local font file to replace unknown evidence.'],
    local_recommendations: [], may_recompose: false,
    protection: { approved_copy_modified: false, factual_copy_must_remain_exact: true, automatic_font_substitution: false, forbidden_factual_repairs: ['rewrite', 'distort_glyphs', 'crop', 'mask', 'obscure', 'remove_required_copy'] }
  };
}

/**
 * Pure advisory audit except for bounded, read-only artifact reads.
 * Input: references/typography/input.schema.json. baseDir resolves local
 * artifact paths. No renderer, OCR, network, font installation or mutation.
 */
export function auditTypography(input = {}, { baseDir = process.cwd() } = {}) {
  const validated = validateTypographyInput(input);
  if (!validated.passed) return emptyResult(validated.errors);
  const result = emptyResult(), observation = input.observation || {};
  const image = imageObservation(observation, baseDir), observed = image.status === 'caller_attested_byte_bound';
  result.image_observation = image;
  const evidence = new Map(image.visual_evidence.map(e => [e.id, e]));
  // Evidence must cover the stated layer and aspect. A generic mood statement
  // or unrelated region cannot support classification or exact-copy claims.
  const evidenceFor = (ids = [], layerIds = [], aspect, allowAnyLayer = false) => ids.map(id => evidence.get(id)).filter(e => e && e.aspect === aspect && (allowAnyLayer || layerIds.length && layerIds.every(id => e.layer_ids.includes(id))));
  result.fonts = (input.fonts || []).map(font => {
    const layer = observation.layers?.find(l => l.id === font.layer_id);
    const copy = input.copy?.find(c => c.id === layer?.copy_id);
    const metadata = extractFontMetadata(path.resolve(baseDir, font.artifact.path), { faceIndex: font.face_index || 0, text: font.text ?? copy?.text ?? '' });
    if (metadata.status !== 'unknown' && metadata.artifact.sha256 !== font.artifact.sha256) return { id: font.id, layer_id: font.layer_id ?? null, status: 'unknown', reason: 'Font SHA-256 differs from the requested evidence.' };
    return { id: font.id, layer_id: font.layer_id ?? null, ...metadata };
  });
  result.copy_checks = copyAudit(input, image, evidenceFor, baseDir);
  const issues = [], layerResults = [], scripts = [];
  for (const layer of observation.layers || []) {
    const categoryEvidence = evidenceFor(layer.category_reason?.evidence_ids, [layer.id], 'font_shape');
    const category = observed && categoryEvidence.length && layer.category_id && layer.category_id !== 'unknown' ? layer.category_id : 'unknown';
    const reason = layer.design_reason;
    const reasonEvidence = reason?.evidence_ids?.map(id => evidence.get(id)).filter(e => e && e.layer_ids.includes(layer.id) && e.aspect !== 'copy') || [];
    let reasonStatus = 'unknown';
    if (observed && reasonEvidence.length && reason?.kind === 'contextual') reasonStatus = 'contextual_comparison_supplied';
    else if (observed && (categoryEvidence.length || reasonEvidence.length) && ['absent', 'generic_mood'].includes(reason?.kind)) reasonStatus = 'insufficient';
    if (reasonStatus === 'insufficient') issues.push({ code: 'typeface_reason_insufficient', layer_id: layer.id, severity: 'minor', reason: reason.kind === 'generic_mood' ? 'A generic mood is not a context-specific typeface reason; compare the actual audience, role and visual system.' : 'No design reason is supplied for this observed choice.', action: 'compare_local_type_direction' });
    layerResults.push({ id: layer.id, copy_id: layer.copy_id ?? null, category_id: category, category_status: category === 'unknown' ? 'unknown' : 'observer_interpretation', category_reason: category !== 'unknown' ? structuredClone(layer.category_reason) : null, declared_category_id: layer.category_id || 'unknown', design_reason_status: reasonStatus, design_reason: reason ? structuredClone(reason) : null });
    const isScript = category.startsWith('script.') || (observed && categoryEvidence.length && layer.handwriting_features === 'present');
    if (isScript) {
      const readability = (observation.checks || []).filter(c => c.dimension === 'readability' && c.layer_ids.includes(layer.id) && evidenceFor(c.evidence_ids, [layer.id], 'readability').length);
      const readable = readability.some(c => c.status === 'concern') ? 'concern' : readability.some(c => c.status === 'appropriate') ? 'appropriate' : 'unknown';
      const status = reasonStatus === 'insufficient' || readable === 'concern' ? 'concern' : reasonStatus === 'contextual_comparison_supplied' && readable === 'appropriate' ? 'supported_in_context' : 'unknown';
      scripts.push({ layer_id: layer.id, status, rationale: status === 'supported_in_context' ? 'The observed script has a specific brief-linked role and an observed readability check; no blanket rejection applies.' : status === 'concern' ? 'Review this local use because its reason or observed readability is insufficient, not because script is prohibited.' : 'Evidence does not settle the reason and readability of this writing-like use.', category_id: category, reason_status: reasonStatus, readability: readable });
    } else if (category !== 'unknown') scripts.push({ layer_id: layer.id, status: layer.handwriting_features === 'unknown' ? 'unknown' : 'not_applicable', category_id: category, rationale: 'No script category or observed writing-like feature was asserted; Chinese 楷体 alone does not trigger a Latin-script judgment.' });
    else scripts.push({ layer_id: layer.id, status: 'unknown', category_id: 'unknown', rationale: 'Insufficient image evidence to determine writing-like features.' });
  }
  const dimensions = TYPOGRAPHY_DIMENSIONS.map(dimension => {
    const checks = (observation.checks || []).filter(c => c.dimension === dimension).map(check => {
      const contextKey = { theme_fit: 'theme', audience_fit: 'audience', style_fit: 'style_goals' }[dimension];
      const valid = observed && (!contextKey || hasContent(input.brief?.[contextKey])) && check.layer_ids.every(id => evidenceFor(check.evidence_ids, [id], dimension).length);
      const status = valid ? check.status : 'unknown';
      if (status === 'concern') issues.push({ code: `typography_${dimension}`, layer_ids: [...check.layer_ids], severity: check.severity || 'minor', reason: check.rationale, action: 'local_adjustment', suggestion: check.suggestion || 'Compare a local adjustment to the affected text; preserve exact copy and the overall composition.' });
      return { ...structuredClone(check), status, evidence_status: valid ? 'caller_attested_byte_bound' : 'unknown' };
    });
    const allCovered = layerResults.length && layerResults.every(l => checks.some(c => c.status === 'appropriate' && c.layer_ids.includes(l.id)));
    const status = checks.some(c => c.status === 'concern') ? 'concern' : allCovered && !checks.some(c => c.status === 'unknown') ? 'appropriate' : 'unknown';
    return { dimension, status, checks };
  });
  const tasteStatus = issues.length ? 'concern' : layerResults.length && layerResults.every(l => l.category_id !== 'unknown' && l.design_reason_status === 'contextual_comparison_supplied') && dimensions.every(d => d.status === 'appropriate') ? 'appropriate' : 'unknown';
  result.taste = { status: tasteStatus, layers: layerResults, dimensions, issues, interpretation_limit: 'Fit and personality are attributed reviewer judgments, not computed aesthetic truth. No theme-to-category mapping or numerical taste score is applied.' };
  result.script_check = { status: !scripts.length ? 'unknown' : scripts.some(s => s.status === 'concern') ? 'concern' : scripts.some(s => s.status === 'unknown') ? 'unknown' : scripts.every(s => s.status === 'not_applicable') ? 'not_applicable' : 'supported_in_context', layers: scripts, global_ban: false };
  const fontUnknown = result.fonts.some(f => f.status === 'unknown' || f.coverage?.unknown.length || f.coverage?.missing.length);
  const hasRepair = result.copy_checks.issues.length || issues.length;
  const fullyChecked = observed && tasteStatus === 'appropriate' && result.script_check.status !== 'unknown' && result.copy_checks.rendered_copy === 'pass' && (!input.copy_order || result.copy_checks.block_order.status === 'pass') && !fontUnknown;
  result.decision = hasRepair ? 'local_repair' : fullyChecked ? 'retain' : 'manual_review';
  result.needs_manual_review = !fullyChecked;
  result.reasons = [];
  if (hasRepair) result.reasons.push('Concrete supplied evidence identifies local copy or typography concerns; review bounded repairs without recomposing the poster.');
  if (!observed) result.reasons.push('Rendered typography is unknown: no usable byte-bound direct-image observation is available.');
  if (tasteStatus === 'unknown') result.reasons.push('One or more type classifications, design reasons or fit/readability dimensions remain unknown.');
  if (result.script_check.status === 'unknown') result.reasons.push('Writing-like features or the contextual script check remain unknown.');
  if (input.copy_order && result.copy_checks.block_order.status === 'unknown') result.reasons.push('The explicitly requested block-order check lacks sufficient region evidence for every involved text block.');
  if (result.copy_checks.rendered_copy !== 'pass') result.reasons.push('Exact rendered copy is not accepted; source-byte equality cannot replace a visual transcription, damage or uncertainty check.');
  if (fontUnknown) result.reasons.push('Local font evidence contains unknown or absent nominal mappings; inspect actual rendering/fallback before judging character loss.');
  if (fullyChecked && !hasRepair) result.reasons.push('The supplied, attributed observations support retaining the current typography within the reviewed regions.');
  const localScope = {scope: 'affected_text_only', preserve_approved_copy: true, automatic_execution: false};
  result.local_recommendations = [
    ...result.copy_checks.issues.map(issue => ({
      ...issue, ...localScope, preserve: [...TEXT_CORRECTION_PRESERVE], correction_guidance: TEXT_CORRECTION_GUIDANCE
    })),
    ...issues.map(issue => ({ ...issue, ...localScope }))
  ];
  result.confidence = {
    level: !observed && !result.fonts.some(f => f.status === 'verified_metadata_bytes') && !result.copy_checks.records.some(r => r.provenance.status === 'verified_structured_source_bytes') ? 'low' : 'medium',
    basis: [
      observed ? 'Visual statements are caller-attested and bound to exact local image bytes; independent visual review is not performed by this module.' : 'Visual appearance is unknown.',
      ...(result.fonts.some(f => f.status === 'verified_metadata_bytes') ? ['Available font table bytes were parsed locally; actual rendering, installation and licensing remain unknown.'] : []),
      'Confidence describes evidence support, not aesthetic quality or benchmark improvement.'
    ]
  };
  return result;
}
