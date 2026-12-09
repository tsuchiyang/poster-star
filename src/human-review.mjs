import {makeReviewPage} from './review-page.mjs';
import crypto from 'node:crypto';

const sha = value => crypto.createHash('sha256').update(value).digest('hex');
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
export const serializePairManifest = manifest => JSON.stringify(canonical(manifest), null, 2) + '\n';
export const pairManifestSha256 = manifest => sha(serializePairManifest(manifest));

/** Administrative labels are consumed here and never included in the public manifest. */
export function buildPairManifest(candidates, blindMap, {seed = 'poster-pairs-v1', rounds = [1, 2, 3], expectedBriefCount = 8, imageBase = 'images'} = {}) {
  if (candidates?.complete !== true || !Array.isArray(candidates.records) || !Array.isArray(candidates.briefs) || !Array.isArray(blindMap?.records)) throw Error('A complete candidate manifest and admin map are required');
  if (candidates.briefs.length !== expectedBriefCount || new Set(candidates.briefs.map(b => b.id)).size !== expectedBriefCount) throw Error('Unexpected or duplicate briefs');
  if (!Array.isArray(rounds) || !rounds.length || new Set(rounds).size !== rounds.length || rounds.some(r => !Number.isInteger(r) || r < 1)) throw Error('Invalid rounds');
  if (typeof seed !== 'string' || !seed || typeof imageBase !== 'string' || /[?#]|^[a-z]+:/i.test(imageBase)) throw Error('Use a seed and a relative local image base');
  const records = new Map(), slots = new Map(), aliases = new Set();
  for (const record of candidates.records) {
    if (!/^P[a-f0-9]+$/.test(record.id || '') || records.has(record.id) || !/^[a-f0-9]{64}$/.test(record.sha256 || '')) throw Error('Invalid or duplicate candidate alias/SHA');
    if (!candidates.briefs.some(b => b.id === record.brief_id) || !Array.isArray(record.dimensions) || record.dimensions.length !== 2 || record.dimensions.some(n => !Number.isInteger(n) || n <= 0)) throw Error('Invalid candidate brief/dimensions');
    records.set(record.id, record);
  }
  const routes = ['A', 'B', 'C', 'D'];
  for (const item of blindMap.records) {
    const record = records.get(item.alias);
    if (!record || aliases.has(item.alias) || record.brief_id !== item.brief_id || record.experiment !== item.experiment || !rounds.includes(item.candidate)) throw Error('Admin map does not match unique candidate aliases');
    if (!['architecture-pilot', 'style-pilot'].includes(item.experiment) || !routes.includes(item.route) || (item.experiment === 'style-pilot' && item.route !== 'A')) throw Error('Unexpected experiment/route');
    const key = [item.experiment, item.brief_id, item.candidate, item.route].join('|');
    if (slots.has(key)) throw Error('Duplicate candidate-round slot');
    aliases.add(item.alias); slots.set(key, record);
  }
  if (records.size !== expectedBriefCount * rounds.length * 5 || aliases.size !== records.size) throw Error('Candidate set is incomplete or contains unmatched extras');
  const briefs = candidates.briefs.map(b => ({id: b.id, category: b.category, task: b.task, description: b.description,
    format: b.format, copy: b.copy.map(c => ({id: c.id, text: c.text, critical: c.critical === true})), must_not_invent: b.must_not_invent || []}));
  const pairs = [], counts = {architecture: 0, style: 0};
  const get = (experiment, brief, round, route) => {
    const result = slots.get([experiment, brief, round, route].join('|'));
    if (!result) throw Error('Missing required candidate-round slot');
    return result;
  };
  const add = (first, second, briefId, round, kind) => {
    const id = 'Q' + sha(['pair-v1', briefId, round, ...[first.id, second.id].sort()].join('|')).slice(0, 18);
    const side = r => ({id: r.id, image: imageBase.replace(/\/$/, '') + '/' + r.id + '.png', sha256: r.sha256, dimensions: r.dimensions});
    const swap = parseInt(sha(seed + '|side|' + id).slice(0, 8), 16) % 2 === 1;
    pairs.push({id, brief_id: briefId, round, left: side(swap ? second : first), right: side(swap ? first : second)});
    counts[kind]++;
  };
  for (const brief of briefs) for (const round of rounds) {
    for (let i = 0; i < routes.length; i++) for (let j = i + 1; j < routes.length; j++) add(get('architecture-pilot', brief.id, round, routes[i]), get('architecture-pilot', brief.id, round, routes[j]), brief.id, round, 'architecture');
    add(get('architecture-pilot', brief.id, round, 'A'), get('style-pilot', brief.id, round, 'A'), brief.id, round, 'style');
  }
  pairs.sort((a, b) => sha(seed + '|order|' + a.id).localeCompare(sha(seed + '|order|' + b.id)));
  return {manifest: {schema_version: 1, kind: 'anonymous-pair-review', study_id: candidates.study_id + '-pairs', ordering_id: sha(seed).slice(0, 16), briefs, pairs}, counts};
}

/** This pure function is also embedded unchanged in the offline page. */
export function validatePairReviewPayload(review, manifest, expectedSha) {
  const errors = [], normalized = [];
  const fail = message => errors.push(message);
  if (!review || typeof review !== 'object' || Array.isArray(review)) return {valid: false, errors: ['Review must be an object']};
  if (review.schema_version !== 1 || review.study_id !== manifest.study_id) fail('Review schema/study does not match');
  if (review.manifest_sha256 !== expectedSha) fail('Manifest SHA does not match');
  const reviewer = review.reviewer;
  if (!reviewer || typeof reviewer.id !== 'string' || !reviewer.id.trim() || reviewer.id !== reviewer.id.trim() || reviewer.id.length > 120 || !['human', 'model', 'unspecified'].includes(reviewer.kind)) fail('Reviewer requires an id and human/model/unspecified kind');
  if (review.synthetic !== undefined && typeof review.synthetic !== 'boolean') fail('synthetic must be boolean');
  if (!Array.isArray(review.records)) fail('Review records must be an array');
  const pairs = new Map(manifest.pairs.map(pair => [pair.id, pair])), seen = new Set();
  for (const item of Array.isArray(review.records) ? review.records : []) {
    if (!item || typeof item !== 'object') {fail('Invalid record'); continue;}
    const pair = pairs.get(item.pair_id);
    if (!pair) {fail('Unknown pair id: ' + item.pair_id); continue;}
    if (seen.has(item.pair_id)) fail('Duplicate pair id: ' + item.pair_id);
    seen.add(item.pair_id);
    if (item.left_id !== pair.left.id || item.right_id !== pair.right.id) fail('Candidate aliases/sides do not match pair: ' + item.pair_id);
    const choice = item.choice === '' || item.choice === undefined ? null : item.choice;
    if (![null, 'left', 'right', 'tie', 'unreadable'].includes(choice)) fail('Invalid vote: ' + item.pair_id);
    if (item.reason !== undefined && (typeof item.reason !== 'string' || item.reason.length > 4000)) fail('Reason must be a short string: ' + item.pair_id);
    normalized.push({pair_id: pair.id, left_id: pair.left.id, right_id: pair.right.id, choice, reason: typeof item.reason === 'string' ? item.reason : ''});
  }
  if (errors.length) return {valid: false, errors};
  const answered = normalized.filter(r => r.choice !== null), unreadable = answered.filter(r => r.choice === 'unreadable').length;
  return {valid: true, errors: [], value: {schema_version: 1, study_id: manifest.study_id, manifest_sha256: expectedSha,
    reviewer: {id: reviewer.id, kind: reviewer.kind}, synthetic: review.synthetic === true, records: normalized},
    completion: {total_pairs: manifest.pairs.length, answered: answered.length, preference_votes: answered.length - unreadable,
      unreadable, missing: manifest.pairs.length - answered.length, complete: answered.length === manifest.pairs.length}};
}
export const validatePairReview = (review, manifest) => validatePairReviewPayload(review, manifest, pairManifestSha256(manifest));
export function importPairReview(review, manifest) {
  const result = validatePairReview(review, manifest);
  if (!result.valid) throw Error(result.errors.join('; '));
  return result;
}

/** A separate attestation is evidence supplied by a caller, never proof generated by software. */
export function validateHumanProfileAttestation(profile) {
  const required = ['reviewer_id', 'attested_by', 'evidence_record'];
  const errors = required.filter(key => typeof profile?.[key] !== 'string' || !profile[key].trim()).map(key => 'Human profile requires ' + key);
  if (profile?.kind !== 'human' || profile?.attests_real_human !== true || profile?.attests_independent_participation !== true) errors.push('Separate real-human and independent-participation attestations are required');
  if (profile?.synthetic === true) errors.push('Synthetic profiles cannot meet release criteria');
  return {valid: errors.length === 0, errors};
}

export function comparePairReviews(reviews, manifest, {human_profiles = []} = {}) {
  if (!Array.isArray(reviews) || !Array.isArray(human_profiles)) throw Error('Reviews and human_profiles must be arrays');
  const imported = reviews.map(review => importPairReview(review, manifest));
  if (new Set(imported.map(r => r.value.reviewer.id)).size !== imported.length) throw Error('Duplicate reviewer id');
  if (new Set(human_profiles.map(p => p.reviewer_id)).size !== human_profiles.length) throw Error('Duplicate human profile id');
  const humans = imported.filter(r => r.value.reviewer.kind === 'human'), comparisons = [];
  for (let i = 0; i < humans.length; i++) for (let j = i + 1; j < humans.length; j++) {
    const first = humans[i], second = humans[j], a = new Map(first.value.records.map(r => [r.pair_id, r.choice])), b = new Map(second.value.records.map(r => [r.pair_id, r.choice]));
    const stats = {reviewers: [first.value.reviewer.id, second.value.reviewer.id], overlap_answered: 0, usable_overlap: 0, agreements: 0, disagreements: [], ties_both: 0, ties_either: 0, unreadable_either: 0, missing_first: 0, missing_second: 0, missing_either: 0};
    for (const pair of manifest.pairs) {
      const left = a.get(pair.id), right = b.get(pair.id), hasA = left !== undefined && left !== null, hasB = right !== undefined && right !== null;
      if (!hasA) stats.missing_first++; if (!hasB) stats.missing_second++;
      if (!hasA || !hasB) {stats.missing_either++; continue;}
      stats.overlap_answered++;
      if (left === 'unreadable' || right === 'unreadable') {stats.unreadable_either++; continue;}
      stats.usable_overlap++;
      if (left === 'tie' || right === 'tie') stats.ties_either++;
      if (left === 'tie' && right === 'tie') stats.ties_both++;
      if (left === right) stats.agreements++; else stats.disagreements.push({pair_id: pair.id, choices: [left, right]});
    }
    stats.disagreement_count = stats.disagreements.length;
    stats.agreement_rate = stats.usable_overlap ? stats.agreements / stats.usable_overlap : null;
    stats.synthetic = first.value.synthetic || second.value.synthetic;
    comparisons.push(stats);
  }
  const eligible = humans.filter(r => !r.value.synthetic && r.completion.complete && human_profiles.some(p => p.reviewer_id === r.value.reviewer.id && validateHumanProfileAttestation(p).valid));
  return {schema_version: 1, manifest_sha256: pairManifestSha256(manifest), imported_reviews: imported.length,
    self_reported_human_reviewers: humans.length, model_reviewers: imported.length - humans.length,
    progress: imported.map(r => ({reviewer: r.value.reviewer, synthetic: r.value.synthetic, ...r.completion})), comparisons,
    agreement_rate: comparisons.length === 1 ? comparisons[0].agreement_rate : null,
    release_criteria: {required_unique_humans: 2, separately_attested_complete_humans: eligible.length, requirements_met: eligible.length >= 2,
      status: eligible.length >= 2 ? 'separately_caller_attested_requirements_met' : 'pending_two_complete_separately_attested_humans',
      human_identity_verified_by_software: false, automatic_release: false,
      note: 'Reviewer kind is self-reported. Model reviews are never converted into human reviews; independent human evidence must be supplied separately.'}};
}

export function makePairReviewHtml(manifest){return makeReviewPage(manifest,{serialize:serializePairManifest,sha:pairManifestSha256,validate:validatePairReviewPayload});}
