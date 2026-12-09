import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {ROOT, readJson, writeJson, fileHash, hash} from '../src/project.mjs';
import {preparePoster, importPosterImage} from '../src/poster-pipeline.mjs';
import {encodeFixturePNG} from '../src/pixels.mjs';
import {handoff, recordUse, referenceNeeds} from '../src/references.mjs';
import {findStyle, stylePacket} from '../src/styles.mjs';
import {createReviewBundle} from '../src/review-bundle.mjs';
import {compileCreativePlan, creativeRegistry} from '../src/creative.mjs';
import {compileGrammar, loadRegistry} from '../src/grammar.mjs';
import {compareText} from '../scripts/image-type.mjs';

const example = name => readJson(path.join(ROOT, 'examples', name + '.json'));

function workspace(t) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'poster-star-test-'));
  t.after(() => fs.rmSync(folder, {recursive:true, force:true}));
  return folder;
}

function image(folder, name, rgba) {
  const file = path.join(folder, name + '.png');
  fs.writeFileSync(file, encodeFixturePNG(1, 1, Buffer.from(rgba)));
  return {id:name, path:path.basename(file), sha256:fileHash(file)};
}

test('all task types work with a brief and locally observed inputs', async t => {
  const folder = workspace(t);
  for (const [name, route] of [['poster','D'],['original-art','A']]) {
    const result = await preparePoster(example(name), {owner:folder, out:path.join(folder, name), route});
    assert.equal(result.state, 'prepared_not_executed');
    assert.equal(result.exposed_controls.model_version, null);
    assert.equal(result.hard_constraints.copy.length, name === 'poster' ? 2 : 0);
    const h = handoff(path.join(folder, name, 'image-job.json'));
    assert.equal(h.prompt_sha256, hash(result.prompt));
    assert.deepEqual(h.referenced_image_paths, []);
    if (route === 'D') assert.ok(readJson(path.join(folder, name, 'retrieval.json')).rules.length);
  }
  const pic = image(folder, 'square', [30,60,180,100]);
  const brief = {...example('original-art'), task:'photo_redraw', assets:[{...pic, role:'edit_target', observed:true, required_anchors:['square extent']}]};
  const out = path.join(folder, 'redraw');
  const redraw = await preparePoster(brief, {owner:folder, out});
  assert.equal(redraw.exposed_controls.transparent_background, true);
  const h = handoff(path.join(out, 'image-job.json'));
  assert.equal(fileHash(h.referenced_image_paths[0]), pic.sha256);
  const replay = await preparePoster(readJson(path.join(out, 'brief.json')), {owner:out, out:path.join(folder, 'replay')});
  assert.equal(redraw.prompt_sha256, replay.prompt_sha256);
  assert.throws(() => importPosterImage(path.join(out, 'image-job.json'), h.referenced_image_paths[0], out), /new import/);
  const imported = importPosterImage(path.join(out, 'image-job.json'), h.referenced_image_paths[0], path.join(folder, 'import'));
  assert.equal(imported.state, 'imported_unreviewed');
});

test('custom names, mode-specific instructions and deferred title layers', async t => {
  const folder = workspace(t), styles = path.join(folder, 'styles.json');
  writeJson(styles, {schema_version:1,styles:[{id:'pencil-pair', name:'Two strokes', aliases:['Two pencils'], instructions:['Pair the strokes.'],
    modes:{painting:['Include a small curved stroke.']}, variants:[{id:'background', instructions:['Paint the ground.'],
      generation:{defer_copy:true,scope:'ground'}, delivery:{postprocessing_required:['set the title in editable type']}}]}]});
  assert.equal(findStyle('Two pencils', styles).style.id, 'pencil-pair');
  assert.ok(stylePacket('pencil-pair',{file:styles,mode:'painting'}).prompt.includes('small curved stroke'));
  assert.equal(findStyle('absent', styles).status, 'unknown');
  const brief = {...example('poster'), style_id:'pencil-pair', art_direction:{recipe_variant:'background'}};
  const result = await preparePoster(brief, {owner:folder,out:path.join(folder,'job'),styles});
  assert.equal(result.final_artifact_contract.copy.length, 2);
  assert.equal(result.generation_contract.copy.length, 0);
  assert.equal(result.final_artifact_contract.postprocessing_status, 'not_executed');
  for (const line of brief.copy) assert.equal(result.prompt.includes(line.text), false);
});

test('ordered reference selection and genuine receipt checks use only named local files', async t => {
  const folder = workspace(t);
  const a = image(folder,'a',[80,160,220,255]), b = image(folder,'b',[130,60,90,255]);
  const pool = path.join(folder,'pool.json'), history = path.join(folder,'history');
  const rows = [a,b].map(row => ({...row,roles:['composition'],tags:['arc'],observation:'Synthetic single-color test field.',allow_model_input:true,observed:true}));
  writeJson(pool,{schema_version:1,references:[{id:'ignored',path:'missing.png',allow_model_input:false},...rows]});
  const brief = {...example('poster'),art_direction:{reference_needs:[{role:'composition',tags:['arc']}]}};
  assert.equal(referenceNeeds(brief)[0].role,'composition');
  const out = path.join(folder,'first');
  await preparePoster(brief,{owner:folder,out,references:pool,history});
  const job = path.join(out,'image-job.json'), h = handoff(job);
  assert.equal(h.references[0].id,'a');
  const receiptFile = path.join(folder,'receipt.json');
  const receipt = {job_id:h.job_id,actual_image_generated:true,completed_at:new Date().toISOString(),output:b.path,sha256:b.sha256,
    calls:[{tool:'synthetic-contract-fixture',mode:'generate',status:'succeeded',handoff_checked_at:h.checked_at,prompt_sha256:h.prompt_sha256,ordered_inputs:h.references}]};
  writeJson(receiptFile,{...receipt,sha256:a.sha256});
  assert.throws(() => recordUse(job,receiptFile,history),/digest/);
  assert.equal(fs.existsSync(history),false);
  writeJson(receiptFile,receipt);
  assert.equal(recordUse(job,receiptFile,history).created,true);
  assert.equal(recordUse(job,receiptFile,history).created,false);
  const next = await preparePoster(brief,{owner:folder,out:path.join(folder,'next'),references:pool,history});
  assert.equal(next.references[0].id,'b');
  fs.appendFileSync(h.prompt_file,'changed');
  assert.throws(() => handoff(job),/changed/);
});

test('layout routes use only a supplied SHA-bound real layout image', async t => {
  const folder = workspace(t), pic = image(folder,'layout',[24,46,11,255]);
  for (const route of ['B','C']) {
    const job = await preparePoster(example('poster'),{owner:folder,out:path.join(folder,route),route,layout_reference:pic});
    assert.equal(job.references[0].role,'layout_reference');
    assert.equal(job.composition_owner,route === 'B' ? 'code_experimental_treatment' : 'image');
  }
  await assert.rejects(preparePoster(example('poster'),{owner:folder,out:path.join(folder,'stale'),route:'B',layout_reference:{...pic,sha256:'0'.repeat(64)}}),/changed/);
  assert.equal(fs.existsSync(path.join(folder,'stale')),false);
});

test('approved geometry, creative planning, anonymous review and exact copy run without a corpus', t => {
  const folder = workspace(t);
  const design = compileGrammar(example('design'),{request:example('design-request'),owner:folder,scope:folder});
  assert.equal(design.trace[0].action,'structures.split_field');
  assert.equal(loadRegistry().actions.length,14);
  assert.equal(creativeRegistry().methods.length,32);
  const plan = compileCreativePlan(example('creative-plan'),{request:example('creative-request'),owner:folder,scope:folder});
  assert.equal(plan.mode,'image-first');
  const [left,right] = [image(folder,'left',[30,40,150,255]),image(folder,'right',[160,50,40,255])];
  const file = path.join(folder,'plan.json');
  writeJson(file,{study_id:'synthetic-pair',briefs:[example('poster')],pairs:[{brief_id:example('poster').id,left,right}]});
  const result = createReviewBundle(file,path.join(folder,'review'));
  assert.equal(result.images,2);
  assert.equal(result.prefilled_votes,0);
  assert.equal(compareText('A 01','A 01').matches,true);
  assert.equal(compareText('A 01','A01').matches,false);
});

test('a user style can require an explicit, verified conditional instruction', async t => {
  const folder=workspace(t), file=path.join(folder,'conditions.json');
  const pack={schema_version:1,styles:[{id:'hand-drawn',name:'Hand drawn',instructions:['Use the brief.'],
    conditional_principles:[{method_id:'rim',condition:'Two arcs are available.',decision:'Align the second arc to the rim.',modes:['poster']}]}]};
  writeJson(file,pack);
  const brief={...example('poster'),style_id:'hand-drawn',art_direction:{method_applications:[{id:'rim',inputs_verified:true,reason:'The brief calls for paired arcs.'}]}};
  const job=await preparePoster(brief,{owner:folder,out:path.join(folder,'conditional'),styles:file});
  assert.ok(job.prompt.includes('Align the second arc to the rim.'));
  const unverified=structuredClone(brief);unverified.art_direction.method_applications[0].inputs_verified=false;
  await assert.rejects(preparePoster(unverified,{owner:folder,out:path.join(folder,'invalid'),styles:file}), /verified inputs/);
});

test('optional creative-plan instructions come from explicit caller-supplied records', () => {
  const plan=example('creative-plan');
  plan.optional_recipes=[{id:'pair-arcs',reason:'Preserve the two visible rims.'}];
  const recipe={id:'pair-arcs',guidance:'Keep the two arcs separated.',limits:'Apply only to the rims.'};
  assert.throws(()=>compileCreativePlan(plan,{request:example('creative-request')}),/Unknown optional recipe/);
  const result=compileCreativePlan(plan,{request:example('creative-request'),recipes:[recipe]});
  assert.ok(result.job.prompt.includes(recipe.guidance));
});
