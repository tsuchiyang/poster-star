import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import vm from 'node:vm';
import {buildPairManifest, serializePairManifest, pairManifestSha256, validatePairReview, importPairReview, comparePairReviews, validateHumanProfileAttestation, makePairReviewHtml} from '../src/human-review.mjs';

// All votes and identities in this file are synthetic contract fixtures, never human evidence.
function fixture() {
  const briefs = [{id: 'synthetic-brief', category: '合成契约测试', task: 'poster', description: 'Synthetic test fixture only', format: {width: 300, height: 400, aspect_ratio: '3:4'}, copy: [{id: 'title', text: '合成测试', critical: true}], must_not_invent: ['日期']}];
  const records = [], admin = [];
  for (const [index, route] of ['A', 'B', 'C', 'D', 'A'].entries()) {
    const id = 'P' + (index + 1).toString(16).padStart(12, '0'), experiment = index === 4 ? 'style-pilot' : 'architecture-pilot';
    records.push({id, brief_id: briefs[0].id, experiment, image: 'images/' + id + '.png', sha256: crypto.createHash('sha256').update(id).digest('hex'), dimensions: [300, 400]});
    admin.push({alias: id, brief_id: briefs[0].id, experiment, route, candidate: 1, job_id: 'administrative-synthetic-' + index});
  }
  const candidates = {complete: true, study_id: 'synthetic-only', briefs, records};
  const build = (c = candidates, a = {records: admin}, options = {}) => buildPairManifest(c, a, {expectedBriefCount: 1, rounds: [1], ...options});
  return {candidates, admin, build, manifest: build().manifest};
}
function review(manifest, id = 'synthetic-human-1', kind = 'human') {
  return {schema_version: 1, study_id: manifest.study_id, manifest_sha256: pairManifestSha256(manifest), reviewer: {id, kind}, synthetic: true, records: []};
}
function vote(manifest, index, choice, reason = 'Synthetic fixture: visible relationship under test') {
  const pair = manifest.pairs[index];
  return {pair_id: pair.id, left_id: pair.left.id, right_id: pair.right.id, choice, reason};
}

test('builder makes all six same-round route pairs plus old/new A, deterministically and anonymously', () => {
  const {build, manifest} = fixture();
  assert.deepEqual(build().counts, {architecture: 6, style: 1});
  assert.equal(manifest.pairs.length, 7);
  assert.equal(new Set(manifest.pairs.map(p => p.id)).size, 7);
  assert.equal(new Set(manifest.pairs.map(p => [p.left.id, p.right.id].sort().join('|'))).size, 7);
  assert.deepEqual(build().manifest, manifest);
  assert.notEqual(pairManifestSha256(build(undefined, undefined, {seed: 'other-seed'}).manifest), pairManifestSha256(manifest));
  assert.ok(manifest.pairs.every(p => p.left.image.startsWith('images/P') && p.left.id !== p.right.id));
  const text = JSON.stringify(manifest);
  for (const forbidden of ['architecture-pilot', 'style-pilot', 'route', 'job_id', 'administrative-synthetic']) assert.ok(!text.includes(forbidden));
  assert.equal(pairManifestSha256(manifest), crypto.createHash('sha256').update(serializePairManifest(manifest)).digest('hex'));
});
test('builder refuses incomplete, unmatched, or duplicate administrative/candidate slots', () => {
  const {build, candidates, admin} = fixture();
  assert.throws(() => build({...candidates, complete: false}), /complete/);
  assert.throws(() => build({...candidates, records: candidates.records.slice(1)}), /map|incomplete/);
  assert.throws(() => build(candidates, {records: [...admin, admin[0]]}), /unique|Duplicate/);
});
test('empty and partial reviews stay incomplete; no score or preference is invented', () => {
  const {manifest} = fixture(), empty = review(manifest), before = structuredClone(empty);
  const result = importPairReview(empty, manifest);
  assert.deepEqual(empty, before);
  assert.equal(result.completion.answered, 0);
  assert.equal(result.completion.missing, 7);
  assert.equal(result.completion.complete, false);
  empty.records.push(vote(manifest, 0, 'left'));
  empty.complete = true;
  const partial = importPairReview(empty, manifest);
  assert.equal(partial.completion.complete, false);
  assert.equal(partial.completion.missing, 6);
});
test('import binds manifest SHA, opaque pair IDs, exact sides, reviewer type and valid choices', () => {
  const {manifest} = fixture(), good = review(manifest);
  good.records.push(vote(manifest, 0, 'tie'));
  assert.equal(validatePairReview(good, manifest).valid, true);
  const mutations = [
    r => r.manifest_sha256 = '0'.repeat(64),
    r => r.records[0].pair_id = 'Qunknown',
    r => [r.records[0].left_id, r.records[0].right_id] = [r.records[0].right_id, r.records[0].left_id],
    r => r.records.push(structuredClone(r.records[0])),
    r => r.records[0].choice = 'A',
    r => r.records[0].reason = 'x'.repeat(4001),
    r => r.reviewer.kind = '',
    r => r.reviewer.id = ''
  ];
  for (const mutate of mutations) {const bad = structuredClone(good);mutate(bad);assert.equal(validatePairReview(bad, manifest).valid, false);assert.throws(() => importPairReview(bad, manifest));}
});
test('agreement reports ties, disagreements, unreadable and missing separately', () => {
  const {manifest} = fixture(), first = review(manifest), second = review(manifest, 'synthetic-human-2');
  first.records = ['left', 'tie', 'right', 'unreadable'].map((choice, i) => vote(manifest, i, choice));
  second.records = ['left', 'tie', 'left', 'left', 'right'].map((choice, i) => vote(manifest, i, choice));
  const result = comparePairReviews([first, second], manifest), stats = result.comparisons[0];
  assert.equal(stats.overlap_answered, 4);assert.equal(stats.usable_overlap, 3);assert.equal(stats.agreements, 2);
  assert.equal(stats.disagreement_count, 1);assert.equal(stats.ties_both, 1);assert.equal(stats.ties_either, 1);assert.equal(stats.unreadable_either, 1);
  assert.equal(stats.missing_first, 3);assert.equal(stats.missing_second, 2);assert.equal(stats.missing_either, 3);
  assert.equal(stats.agreement_rate, 2 / 3);assert.equal(stats.synthetic, true);assert.equal(result.release_criteria.requirements_met, false);
});
test('no human inputs means no fabricated agreement; model records never become humans', () => {
  const {manifest} = fixture(), empty = comparePairReviews([], manifest), model = review(manifest, 'synthetic-model', 'model');
  assert.equal(empty.self_reported_human_reviewers, 0);assert.equal(empty.agreement_rate, null);assert.deepEqual(empty.comparisons, []);
  const result = comparePairReviews([model], manifest, {human_profiles: [{reviewer_id: 'synthetic-model', kind: 'human', attested_by: 'synthetic-test-only', evidence_record: 'synthetic-only', attests_real_human: true, attests_independent_participation: true}]});
  assert.equal(result.model_reviewers, 1);assert.equal(result.self_reported_human_reviewers, 0);assert.equal(result.release_criteria.separately_attested_complete_humans, 0);
  assert.equal(validateHumanProfileAttestation({reviewer_id: 'synthetic'}).valid, false);
  assert.equal(validateHumanProfileAttestation({reviewer_id: 'synthetic', kind: 'human', attested_by: 'synthetic', evidence_record: 'synthetic', attests_real_human: true, attests_independent_participation: true, synthetic: true}).valid, false);
});
test('duplicate reviewer/profile IDs reject and complete synthetic humans cannot meet release criteria', () => {
  const {manifest} = fixture(), first = review(manifest), second = review(manifest, 'synthetic-human-2');
  assert.throws(() => comparePairReviews([first, first], manifest), /Duplicate reviewer/);
  assert.throws(() => comparePairReviews([], manifest, {human_profiles: [{reviewer_id: 'same'}, {reviewer_id: 'same'}]}), /Duplicate human/);
  first.records = manifest.pairs.map((_, i) => vote(manifest, i, 'tie'));
  second.records = manifest.pairs.map((_, i) => vote(manifest, i, 'tie'));
  const profiles = [first, second].map(r => ({reviewer_id: r.reviewer.id, kind: 'human', attested_by: 'synthetic-test-only', evidence_record: 'synthetic-fixture-not-human', attests_real_human: true, attests_independent_participation: true}));
  const result = comparePairReviews([first, second], manifest, {human_profiles: profiles});
  assert.equal(result.progress[0].complete, true);assert.equal(result.release_criteria.requirements_met, false);assert.equal(result.release_criteria.automatic_release, false);
});
test('offline HTML contains anonymous images, SHA binding and no default checked choice or external resources', () => {
  const {manifest} = fixture(), html = makePairReviewHtml(manifest);
  assert.ok(html.includes(pairManifestSha256(manifest)));
  assert.ok(!/\schecked(?:\s|=|>)/.test(html));
  assert.ok(!/https?:\/\//.test(html));
  assert.ok(html.includes("connect-src 'none'"));
  assert.ok(!html.includes('administrative-synthetic'));
  const script = html.match(/<script>([\s\S]*)<\/script>/)[1];
  assert.doesNotThrow(() => new vm.Script(script));
});
