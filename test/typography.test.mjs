import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { auditTypography, compareExactCopy, extractFontMetadata, getTypographyTaxonomy, validateTypographyInput, TYPOGRAPHY_DIMENSIONS, TYPOGRAPHY_CATEGORY_IDS } from '../src/typography.mjs';
import { syntheticInput, syntheticFontBytes, syntheticCollectionBytes, SYNTHETIC_PNG, digest } from './fixtures/typography.mjs';

function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'typography-contract-'));
  const resolved = fs.realpathSync(directory), parent = fs.realpathSync(os.tmpdir());
  t.after(() => {
    assert.equal(fs.realpathSync(directory), resolved);
    assert.equal(path.dirname(resolved), parent);
    assert.ok(path.basename(resolved).startsWith('typography-contract-'));
    fs.rmSync(resolved, { recursive: true, force: true });
  });
  const image = path.join(directory, 'synthetic-one-pixel.png'); fs.writeFileSync(image, SYNTHETIC_PNG);
  const input = syntheticInput(image);
  const file = (name, bytes) => { const location = path.join(directory, name); fs.writeFileSync(location, bytes); return { path: location, sha256: digest(bytes) }; };
  return { directory, image, input, file };
}

test('blank audit is valid, entirely unknown and requests manual review', () => {
  const result = auditTypography();
  assert.equal(result.input_validation.passed, true);
  assert.equal(result.decision, 'manual_review');
  assert.equal(result.copy_checks.rendered_copy, 'unknown');
  assert.equal(result.copy_checks.source_copy, 'unknown');
  assert.equal(result.taste.status, 'unknown');
  assert.equal(result.script_check.status, 'unknown');
  assert.equal(result.may_recompose, false);
  assert.equal(result.confidence.level, 'low');
});

test('taxonomy preserves all requested groups and operational caveats', () => {
  const taxonomy = getTypographyTaxonomy(), groups = {};
  for (const c of taxonomy.categories) {
    groups[c.group] = (groups[c.group] || 0) + 1;
    assert.ok(c.observable_cues.length >= 2);
    assert.ok(c.distinguish_from.length > 20);
    assert.ok(c.verify_in_context.length > 0);
  }
  assert.deepEqual(groups, { sans: 6, serif: 5, display: 5, script: 5, mono: 2, chinese: 7 });
  assert.equal(new Set(TYPOGRAPHY_CATEGORY_IDS).size, 30);
  taxonomy.categories[0].label = 'mutated';
  assert.notEqual(getTypographyTaxonomy().categories[0].label, 'mutated');
  assert.match(getTypographyTaxonomy().categories.find(c => c.id === 'mono.editorial').distinguish_from, /roles/);
  assert.match(getTypographyTaxonomy().categories.find(c => c.id === 'chinese.kai').distinguish_from, /not automatically/);
});

test('synthetic complete contract can retain without claiming verified vision or real taste efficacy', t => {
  const { input } = fixture(t), before = structuredClone(input), result = auditTypography(input);
  assert.equal(result.decision, 'retain');
  assert.equal(result.taste.status, 'appropriate');
  assert.equal(result.copy_checks.rendered_copy, 'pass');
  assert.equal(result.image_observation.status, 'caller_attested_byte_bound');
  assert.match(result.image_observation.verification_limit, /does not view/);
  assert.equal(result.confidence.level, 'medium');
  assert.equal(result.method_status, 'original_method_not_human_benchmark_validated');
  assert.deepEqual(input, before);
});

test('all public font categories accept a synthetic, explicitly evidenced sample', t => {
  const {image} = fixture(t);
  for (const category of TYPOGRAPHY_CATEGORY_IDS) {
    const input = syntheticInput(image, {category, text:'Arc 01'});
    const result = auditTypography(input);
    assert.equal(result.input_validation.passed, true, category);
    assert.equal(result.decision, 'retain', category);
    assert.equal(result.taste.layers[0].category_id, category);
    assert.equal(result.script_check.global_ban, false);
  }
});

test('removing the image observation prevents theme labels from producing a typography judgment', t => {
  const { input } = fixture(t);
  input.brief.theme = 'Technology Luxury Brutalism warm feminine art';
  input.observation.state = 'unobserved';
  const result = auditTypography(input);
  assert.equal(result.decision, 'manual_review');
  assert.equal(result.taste.layers[0].category_id, 'unknown');
  assert.ok(result.taste.dimensions.every(d => d.status === 'unknown'));
  assert.equal(result.copy_checks.rendered_copy, 'unknown');
});

test('changing the image bytes invalidates all image-derived claims', t => {
  const { input, image } = fixture(t); fs.appendFileSync(image, 'different bytes');
  const result = auditTypography(input);
  assert.equal(result.image_observation.status, 'unknown');
  assert.match(result.image_observation.reason, /SHA-256/);
  assert.equal(result.taste.layers[0].category_id, 'unknown');
  assert.equal(result.copy_checks.records[0].status, 'unknown');
});

test('generic evidence without the matching aspect cannot support category or copy claims', t => {
  const { input } = fixture(t);
  input.observation.layers[0].category_reason.evidence_ids = ['e-hierarchy'];
  input.transcription[0].evidence_ids = ['e-hierarchy'];
  const result = auditTypography(input);
  assert.equal(result.taste.layers[0].category_id, 'unknown');
  assert.equal(result.copy_checks.rendered_copy, 'unknown');
  assert.equal(result.decision, 'manual_review');
});

test('known classifications need reasons and contextual reasons must reference actual brief fields', t => {
  const { input } = fixture(t); delete input.observation.layers[0].category_reason;
  assert.equal(auditTypography(input).input_validation.passed, false);
  input.observation.layers[0].category_id = 'unknown';
  input.observation.layers[0].design_reason.brief_refs = ['requirements'];
  const result = auditTypography(input);
  assert.equal(result.input_validation.passed, false);
  assert.ok(result.input_validation.errors.some(e => e.includes('missing brief context')));
});

test('schema rejects unknown categories, string booleans, bad references and out-of-image regions', t => {
  const { input } = fixture(t), invalid = [];
  let sample = structuredClone(input); sample.observation.layers[0].category_id = 'sans.invented'; invalid.push(sample);
  sample = structuredClone(input); sample.copy[0].critical = 'true'; invalid.push(sample);
  sample = structuredClone(input); sample.observation.checks[0].evidence_ids = ['nonexistent']; invalid.push(sample);
  sample = structuredClone(input); sample.observation.visual_evidence[0].region = [0.8, 0, 0.5, 1]; invalid.push(sample);
  sample = structuredClone(input); sample.copy.push(structuredClone(sample.copy[0])); invalid.push(sample);
  for (const value of invalid) assert.equal(validateTypographyInput(value).passed, false);
});

test('a missing dimension remains unknown instead of receiving an automatic positive taste score', t => {
  const { input } = fixture(t); input.observation.checks = input.observation.checks.filter(c => c.dimension !== 'tracking');
  const result = auditTypography(input);
  assert.equal(result.taste.dimensions.find(d => d.dimension === 'tracking').status, 'unknown');
  assert.equal(result.decision, 'manual_review');
});

test('every layer needs relevant evidence; checks for one layer do not certify another', t => {
  const { input } = fixture(t); input.observation.layers.push({ id: 'unseen', category_id: 'unknown' });
  const result = auditTypography(input);
  assert.equal(result.taste.layers[1].category_id, 'unknown');
  assert.ok(result.taste.dimensions.every(d => d.status === 'unknown'));
  assert.equal(result.decision, 'manual_review');
});

test('contextual handwriting survives the script gate, but observed illegibility still needs local repair', t => {
  const { image } = fixture(t), input = syntheticInput(image, { category: 'script.handwritten' });
  assert.equal(auditTypography(input).script_check.status, 'supported_in_context');
  const check = input.observation.checks.find(c => c.dimension === 'readability'); check.status = 'concern';
  const result = auditTypography(input);
  assert.equal(result.script_check.status, 'concern');
  assert.equal(result.decision, 'local_repair');
  assert.equal(result.may_recompose, false);
});

test('楷体 alone does not trigger a Latin-script rejection or invented handwriting observation', t => {
  const { image } = fixture(t), input = syntheticInput(image, { category: 'chinese.kai' });
  const result = auditTypography(input);
  assert.equal(result.script_check.status, 'not_applicable');
  assert.equal(result.decision, 'retain');
  input.observation.layers[0].handwriting_features = 'present';
  assert.equal(auditTypography(input).script_check.status, 'supported_in_context');
  input.observation.layers[0].handwriting_features = 'unknown';
  assert.equal(auditTypography(input).script_check.status, 'unknown');
  assert.equal(auditTypography(input).decision, 'manual_review');
});

test('exact comparison separately reports missing characters, extra characters and pure reordering', () => {
  let r = compareExactCopy('土壤生态 2026', '土壤生 2026!');
  assert.deepEqual(r.missing_characters.map(c => c.char), ['态']);
  assert.deepEqual(r.extra_characters.map(c => c.char), ['!']);
  assert.equal(r.character_order, 'not_isolated_from_edits');
  r = compareExactCopy('ABBA', 'BABA');
  assert.equal(r.character_order, 'changed');
  assert.equal(r.missing_characters.length, 0);
  assert.equal(r.extra_characters.length, 0);
});

test('exact copy keeps whitespace, punctuation, canonical Unicode forms and non-BMP characters literal', () => {
  for (const [a, b] of [['A B', 'AB'], ['2026-11-05', '2026–11–05'], ['é', 'e\u0301'], ['𠀀中', '中𠀀'], ['中\uFE00', '中']]) {
    const r = compareExactCopy(a, b); assert.equal(r.exact, 'fail'); assert.equal(r.normalization_applied, false);
  }
  assert.equal(compareExactCopy('𠀀中', '𠀀中').exact, 'pass');
  assert.throws(() => compareExactCopy('a', undefined), TypeError);
});

test('uncertain or partial visual transcription remains unknown instead of inventing omissions', t => {
  const { input } = fixture(t); input.transcription[0].text = 'POST'; input.transcription[0].completeness = 'partial';
  let result = auditTypography(input);
  assert.equal(result.copy_checks.rendered_copy, 'unknown');
  assert.equal(result.copy_checks.records[0].comparison, null);
  assert.equal(result.copy_checks.issues.length, 0);
  input.transcription[0].text = input.copy[0].text; input.transcription[0].completeness = 'complete'; input.transcription[0].uncertain_ranges = [{ start: 0, end: 1, reason: 'SYNTHETIC ambiguous first glyph' }];
  result = auditTypography(input);
  assert.equal(result.copy_checks.rendered_copy, 'unknown');
  assert.equal(result.copy_checks.records[0].uncertainty, 'reported');
});

test('damaged glyph report fails the visual constraint even when manually transcribed characters match', t => {
  const { input } = fixture(t); input.transcription[0].damaged_ranges = [{ start: 1, end: 2, reason: 'SYNTHETIC missing stroke' }];
  const result = auditTypography(input);
  assert.equal(result.copy_checks.rendered_copy, 'fail');
  assert.equal(result.copy_checks.records[0].comparison.exact, 'pass');
  assert.equal(result.copy_checks.records[0].damage, 'reported');
  assert.equal(result.taste.status, 'appropriate');
  assert.equal(result.decision, 'local_repair');
  assert.equal(result.local_recommendations[0].action, 'restore_exact_copy');
});

test('source JSON bytes are verified independently and never certify rendered text, damage or legibility', t => {
  const { input, file } = fixture(t), artifact = file('snapshot.json', JSON.stringify({ title: input.copy[0].text }));
  input.transcription = [{ copy_id: 'title', source: 'dom_bytes', artifact, json_pointer: '/title' }];
  const result = auditTypography(input), record = result.copy_checks.records[0];
  assert.equal(result.copy_checks.source_copy, 'pass');
  assert.equal(result.copy_checks.rendered_copy, 'unknown');
  assert.equal(record.damage, 'unknown');
  assert.equal(record.provenance.dom_capture_origin_verified, false);
  assert.equal(record.provenance.rendered_text_verified, false);
  assert.equal(result.decision, 'manual_review');
});

test('source-byte equality cannot overrule a visually missing character', t => {
  const { input, file } = fixture(t), artifact = file('snapshot.json', JSON.stringify({ title: input.copy[0].text }));
  input.transcription[0].text = input.copy[0].text.slice(1);
  input.transcription.push({ copy_id: 'title', source: 'program_bytes', artifact, json_pointer: '/title' });
  const result = auditTypography(input);
  assert.equal(result.copy_checks.source_copy, 'pass');
  assert.equal(result.copy_checks.rendered_copy, 'fail');
  assert.equal(result.copy_checks.records[0].comparison.missing_characters[0].char, 'P');
});

test('supplied DOM text is not trusted when bytes/hash/pointer disagree', t => {
  const { input, file } = fixture(t), artifact = file('snapshot.json', JSON.stringify({ 'a/b': 'wrong', title: input.copy[0].text }));
  input.transcription = [{ copy_id: 'title', source: 'dom_bytes', artifact, json_pointer: '/a~1b', text: input.copy[0].text }];
  let result = auditTypography(input);
  assert.equal(result.copy_checks.source_copy, 'unknown');
  assert.match(result.copy_checks.records[0].reason, /disagrees/);
  delete input.transcription[0].text; input.transcription[0].artifact.sha256 = '0'.repeat(64);
  result = auditTypography(input);
  assert.equal(result.copy_checks.source_copy, 'unknown');
  assert.match(result.copy_checks.records[0].reason, /SHA-256/);
});

test('verified extra text is a separate exact-copy issue, not an aesthetic microtext score', t => {
  const { input } = fixture(t); input.transcription.push({ copy_id: 'unapproved', source: 'manual_image', text: 'RANDOM TINY TEXT', completeness: 'complete', evidence_ids: ['e-copy'], uncertain_ranges: [], damaged_ranges: [] });
  const result = auditTypography(input);
  assert.equal(result.copy_checks.rendered_copy, 'fail');
  assert.equal(result.taste.status, 'appropriate');
  assert.equal(result.copy_checks.issues[0].code, 'unapproved_copy');
});

test('required absent transcription stays unknown, while fully observed empty text is a known omission', t => {
  const { input } = fixture(t); input.transcription = [];
  assert.equal(auditTypography(input).copy_checks.rendered_copy, 'unknown');
  input.transcription = [{ copy_id: 'title', source: 'manual_image', text: '', completeness: 'complete', evidence_ids: ['e-copy'], uncertain_ranges: [], damaged_ranges: [] }];
  const result = auditTypography(input);
  assert.equal(result.copy_checks.rendered_copy, 'fail');
  assert.ok(result.copy_checks.records[0].comparison.missing_characters.length > 0);
});

test('block order is evaluated only when explicitly approved and directly observed', t => {
  const { input } = fixture(t); input.copy.push({ id: 'date', text: '2026-11-05', required: false, critical: true });
  assert.equal(auditTypography(input).copy_checks.block_order.status, 'unknown');
  input.copy_order = { expected: ['title', 'date'], observed: ['date', 'title'], evidence_ids: ['e-copy'] };
  assert.equal(auditTypography(input).copy_checks.block_order.status, 'unknown');
  assert.equal(auditTypography(input).decision, 'manual_review');
  assert.ok(auditTypography(input).reasons.length > 0);
  input.observation.layers.push({ id: 'date-layer', copy_id: 'date', category_id: 'unknown' });
  input.observation.visual_evidence.find(e => e.id === 'e-copy').layer_ids.push('date-layer');
  const result = auditTypography(input);
  assert.equal(result.copy_checks.block_order.status, 'fail');
  assert.equal(result.decision, 'local_repair');
});

test('local factual repair never modifies input, source files, facts or the composition', t => {
  const { input, file } = fixture(t), artifact = file('facts.json', JSON.stringify({ title: input.copy[0].text }));
  const originalBytes = fs.readFileSync(artifact.path); input.transcription[0].text += '!';
  const before = structuredClone(input), result = auditTypography(input);
  assert.deepEqual(input, before); assert.deepEqual(fs.readFileSync(artifact.path), originalBytes);
  assert.equal(result.protection.approved_copy_modified, false);
  assert.equal(result.protection.factual_copy_must_remain_exact, true);
  assert.equal(result.protection.automatic_font_substitution, false);
  assert.equal(result.may_recompose, false);
  assert.ok(result.local_recommendations.every(r => r.preserve_approved_copy && !r.automatic_execution));
});

test('metadata reads actual SFNT name, OS/2, pitch and nominal cmap 12 mappings, with honest unknowns', t => {
  const { file } = fixture(t), artifact = file('synthetic-metadata.ttf', syntheticFontBytes());
  const result = extractFontMetadata(artifact.path, { text: 'A中𠀀B中' });
  assert.equal(result.status, 'verified_metadata_bytes');
  assert.equal(result.artifact.sha256, artifact.sha256);
  assert.equal(result.names[0].value, 'SYNTHETIC METADATA ONLY');
  assert.equal(result.os2.weight_class, 400); assert.equal(result.os2.width_class, 5);
  assert.equal(result.post.fixed_pitch_declared, true);
  assert.deepEqual(result.coverage.mapped.map(c => c.char), ['A', '中', '𠀀']);
  assert.deepEqual(result.coverage.missing.map(c => c.char), ['B']);
  for (const name of ['fine_category', 'license_status', 'installed_status']) assert.equal(result[name], 'unknown');
  assert.match(result.coverage.limit, /actual-font-use/);
});

test('metadata supports cmap 4 and collection table offsets without assuming face index or named category', t => {
  const { file } = fixture(t), font = file('format4.ttf', syntheticFontBytes({ format: 4 })), collection = file('synthetic.ttc', syntheticCollectionBytes());
  let result = extractFontMetadata(font.path, { text: 'AB𠀀' });
  assert.equal(result.coverage.selected_format, 4); assert.deepEqual(result.coverage.mapped.map(c => c.char), ['A']);
  assert.deepEqual(result.coverage.missing.map(c => c.char), ['B', '𠀀']);
  result = extractFontMetadata(collection.path, { text: '中' });
  assert.equal(result.status, 'verified_metadata_bytes'); assert.equal(result.container, 'collection'); assert.equal(result.face_count, 1);
  assert.equal(extractFontMetadata(collection.path, { faceIndex: 1 }).status, 'unknown');
});

test('metadata does not treat joiners or variation selectors as known absent visible characters', t => {
  const { file } = fixture(t), font = file('variation.ttf', syntheticFontBytes());
  const result = extractFontMetadata(font.path, { text: 'A\uFE0F\u200D\u{E0100}\n' });
  assert.equal(result.coverage.missing.length, 0); assert.equal(result.coverage.unknown.length, 3); assert.equal(result.coverage.layout_controls.length, 1);
});

test('unsupported or broken font evidence stays unknown and never guesses a family from a file name', t => {
  const { file } = fixture(t);
  for (const [name, bytes] of [['LuxuryDidone.ttf', Buffer.from('not a font')], ['font.woff2', Buffer.alloc(24)], ['truncated.ttf', syntheticFontBytes().subarray(0, 30)]]) {
    const result = extractFontMetadata(file(name, bytes).path);
    assert.equal(result.status, 'unknown'); assert.equal(result.fine_category, 'unknown');
  }
  const unsupported = file('unsupported-cmap.ttf', syntheticFontBytes({ format: 13 }));
  const result = extractFontMetadata(unsupported.path, { text: 'A' });
  assert.equal(result.status, 'verified_metadata_bytes'); assert.equal(result.coverage.status, 'unknown');
  assert.equal(result.coverage.missing.length, 0); assert.equal(result.coverage.unknown.length, 1);
});

test('audit can use executable metadata evidence alone while visual taste and text remain unknown', t => {
  const { file } = fixture(t), artifact = file('metadata.ttf', syntheticFontBytes());
  const result = auditTypography({ brief: { theme: 'Technology' }, copy: [{ id: 'title', text: 'A中' }], fonts: [{ id: 'candidate-font', artifact, text: 'A中' }] });
  assert.equal(result.fonts[0].status, 'verified_metadata_bytes');
  assert.equal(result.taste.status, 'unknown'); assert.equal(result.copy_checks.rendered_copy, 'unknown'); assert.equal(result.decision, 'manual_review');
  assert.equal(result.confidence.level, 'medium');
});

test('font hash disagreement is unknown and missing nominal mappings do not claim visible character loss', t => {
  const { input, file } = fixture(t), artifact = file('metadata.ttf', syntheticFontBytes());
  input.fonts = [{ id: 'test-font', layer_id: 'title-layer', artifact, text: 'AB' }];
  let result = auditTypography(input);
  assert.equal(result.copy_checks.rendered_copy, 'pass'); assert.equal(result.decision, 'manual_review');
  assert.equal(result.copy_checks.issues.length, 0); assert.deepEqual(result.fonts[0].coverage.missing.map(c => c.char), ['B']);
  input.fonts[0].artifact.sha256 = '0'.repeat(64); result = auditTypography(input);
  assert.equal(result.fonts[0].status, 'unknown'); assert.equal(result.decision, 'manual_review');
});

test('omitted visual damage or uncertainty checks remain unknown even for a matching string', t => {
  const { input } = fixture(t);
  delete input.transcription[0].damaged_ranges;
  let result = auditTypography(input);
  assert.equal(result.copy_checks.records[0].damage, 'unknown');
  assert.equal(result.copy_checks.records[0].comparison.exact, 'pass');
  assert.equal(result.copy_checks.rendered_copy, 'unknown');
  input.transcription[0].damaged_ranges = [];
  delete input.transcription[0].uncertain_ranges;
  result = auditTypography(input);
  assert.equal(result.copy_checks.records[0].uncertainty, 'unknown');
  assert.equal(result.copy_checks.records[0].comparison, null);
  assert.equal(result.decision, 'manual_review');
});

test('missing audience or style context cannot receive an appropriate fit judgment', t => {
  const { input } = fixture(t);
  input.observation.layers[0].design_reason.brief_refs = ['scenario'];
  delete input.brief.audience; delete input.brief.style_goals;
  const result = auditTypography(input);
  assert.equal(result.input_validation.passed, true);
  for (const dimension of ['audience_fit', 'style_fit']) assert.equal(result.taste.dimensions.find(d => d.dimension === dimension).status, 'unknown');
  assert.equal(result.decision, 'manual_review');
});
