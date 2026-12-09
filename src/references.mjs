import fs from 'node:fs';
import path from 'node:path';
import {readJson, ownedFile, fileHash, hash, canonical} from './project.mjs';
import {inspectImage} from '../scripts/image-file.mjs';

const ageLimit = 14 * 24 * 60 * 60 * 1000;
const roles = new Set(['composition', 'typography', 'style', 'treatment', 'detail']);
const token = value => typeof value === 'string' && /^[a-z][a-z0-9_-]*$/.test(value);
const strings = value => Array.isArray(value) && value.every(x => typeof x === 'string' && x.trim());
const validDigest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

function recentUsage(folder) {
  if (!folder || !fs.existsSync(folder)) return new Map();
  const now = Date.now();
  const records = fs.readdirSync(folder).filter(file => /^[a-f0-9]{64}\.json$/.test(file)).map(file => readJson(path.join(folder, file)));
  const counts = new Map();
  for (const record of records.filter(record => {
    const t = Date.parse(record.completed_at);
    return Number.isFinite(t) && t <= now && now - t < ageLimit;
  }).sort((a, b) => Date.parse(b.completed_at) - Date.parse(a.completed_at)).slice(0, 24)) {
    for (const digest of new Set(record.inputs ?? [])) counts.set(digest, (counts.get(digest) ?? 0) + 1);
  }
  return counts;
}

export function referenceNeeds(brief) {
  const defaults = [...roles].filter(role => role !== 'typography' || brief.copy.length).map(role => ({role, tags:[]}));
  const needs = brief.art_direction?.reference_needs ?? defaults;
  if (!Array.isArray(needs) || needs.some(need => !roles.has(need?.role) || !strings(need.tags ?? [])) ||
      new Set(needs.map(need => need.role)).size !== needs.length) throw Error('Use distinct reference roles and string tags.');
  return needs;
}

export function selectReferences(brief, {manifest, history, available, existing = []} = {}) {
  if (!manifest) return [];
  const parent = path.dirname(path.resolve(manifest));
  const data = readJson(manifest);
  if (data.schema_version !== 1 || !Array.isArray(data.references)) throw Error('Expected a version 1 references list.');
  const ids = new Set(existing.map(a => a.id));
  const digests = new Set(existing.map(a => a.sha256));
  const eligible = data.references.filter(row => row?.allow_model_input === true && row.observed === true);
  for (const row of eligible) {
    if (!token(row.id) || !validDigest(row.sha256) || !strings(row.roles) || !row.roles.length ||
        row.roles.some(role => !roles.has(role)) || !strings(row.tags ?? []) ||
        typeof row.observation !== 'string' || !row.observation.trim()) throw Error('Invalid reference record.');
  }
  if (new Set(eligible.map(row => row.id)).size !== eligible.length) throw Error('Duplicate reference IDs.');
  const usage = recentUsage(history);
  const selected = [];
  for (const {role, tags = []} of referenceNeeds(brief)) {
    if (selected.length >= available) break;
    if (existing.some(row => row.role === 'reference' && row.purpose === role)) continue;
    const matches = eligible.filter(row => row.roles.includes(role) && !ids.has(row.id) && !digests.has(row.sha256) &&
      tags.every(tag => (row.tags ?? []).includes(tag)));
    matches.sort((left, right) => (usage.get(left.sha256) ?? 0) - (usage.get(right.sha256) ?? 0) || left.id.localeCompare(right.id));
    if (!matches.length) continue;
    const chosen = matches[0];
    const actual = ownedFile(parent, parent, chosen.path);
    const image = inspectImage(actual);
    if (image.sha256 !== chosen.sha256) throw Error('Reference bytes changed: ' + chosen.id);
    selected.push({id:chosen.id, role:'reference', purpose:role, observed:true, sha256:image.sha256,
      required_anchors:[], path:chosen.path, actual, reference_observation:chosen.observation});
    ids.add(chosen.id);
    digests.add(chosen.sha256);
  }
  return selected;
}

export function handoff(jobFile) {
  const owner = path.dirname(path.resolve(jobFile));
  const job = readJson(jobFile);
  const promptFile = ownedFile(owner, owner, 'prompt.txt');
  if (job.state !== 'prepared_not_executed' || typeof job.prompt !== 'string' || hash(job.prompt) !== job.prompt_sha256 ||
      fs.readFileSync(promptFile, 'utf8') !== job.prompt + '\n') throw Error('Prepared prompt or job digest changed.');
  if (!Array.isArray(job.references) || job.references.length > 5) throw Error('Invalid reference count.');
  const references = job.references.map(ref => {
    const file = ownedFile(owner, owner, ref.path);
    if (fileHash(file) !== ref.sha256) throw Error('Prepared attachment changed: ' + ref.id);
    return {id:ref.id, role:ref.role, path:ref.path, sha256:ref.sha256};
  });
  return {job_id:job.id, checked_at:new Date().toISOString(), prompt_file:promptFile, prompt_sha256:job.prompt_sha256,
    references, referenced_image_paths:references.map(ref => path.resolve(owner, ref.path))};
}

export function recordUse(jobFile, receiptFile, folder) {
  const job = handoff(jobFile);
  const receipt = readJson(receiptFile);
  if (receipt.job_id !== job.job_id || receipt.actual_image_generated !== true || !Array.isArray(receipt.calls)) throw Error('Receipt does not identify a successful generation for this job.');
  const done = Date.parse(receipt.completed_at);
  if (!Number.isFinite(done) || done > Date.now() + 60000) throw Error('Invalid completion time.');
  const call = receipt.calls.find(call => {
    const checked = Date.parse(call?.handoff_checked_at);
    return call?.status === 'succeeded' && typeof call.tool === 'string' && call.tool.trim() &&
      ['edit','generate'].includes(call.mode) && Number.isFinite(checked) && checked <= done &&
      call.prompt_sha256 === job.prompt_sha256 && Array.isArray(call.ordered_inputs) &&
      canonical(call.ordered_inputs) === canonical(job.references);
  });
  if (!call) throw Error('Receipt must bind the tool, successful call, handoff time, prompt and ordered inputs.');
  const owner = path.dirname(path.resolve(receiptFile));
  const output = inspectImage(ownedFile(owner, owner, receipt.output));
  if (output.sha256 !== receipt.sha256) throw Error('Output digest differs from the actual image.');
  const key = hash(canonical([job.job_id, job.prompt_sha256, output.sha256]));
  const record = {completed_at:new Date(done).toISOString(), inputs:job.references.filter(r => r.role === 'reference').map(r => r.sha256)};
  fs.mkdirSync(folder, {recursive:true});
  const file = path.join(folder, key + '.json');
  const temporary = fs.mkdtempSync(path.join(folder, '.pending-'));
  const staged = path.join(temporary, 'record');
  let created = false;
  try {
    fs.writeFileSync(staged, JSON.stringify(record) + '\n');
    try {
      fs.linkSync(staged, file);
      created = true;
    } catch (error) {
      if (error.code !== 'EEXIST' || canonical(readJson(file)) !== canonical(record)) throw Error('A different record already exists or could not be stored.');
    }
  } finally {
    if (fs.existsSync(staged)) fs.unlinkSync(staged);
    fs.rmdirSync(temporary);
  }
  return {recorded:true, created, references:record.inputs.length};
}
