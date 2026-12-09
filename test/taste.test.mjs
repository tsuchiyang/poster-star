import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import Ajv2020 from 'ajv/dist/2020.js';
import {retrieveTaste,analyzeReferences,makeArtDirection,makeCritique,validateCritique,auditAntiSlop,rankCandidates,negotiate} from '../src/taste.mjs';

// Synthetic contract records only: these fixtures are never experimental visual results.
const visible=(id='v1',artifact='fixture:poster')=>({id,kind:'visible_observation',source:artifact,locator:'headline and supporting line',statement:'Synthetic fixture: headline and supporting line have distinct emphasis.'});
const fact=(id='f1')=>({id,kind:'fact',source:'fixture:approved-request',statement:'Synthetic fixture value verified by the test observer.',verified:true});
const preference=()=>({id:'p1',kind:'preference',source:'fixture:reviewer',statement:'The fixture reviewer prefers less ornament.'});
const report=(id='A',score=3,confidence=0.9)=>({schema_version:'1.0',candidate_id:id,observation:{status:'actually_viewed',artifact_id:'fixture:poster',reviewer:'synthetic contract test',method:'fixture_only',depth:'surface'},issues:[],aesthetic_scores:[{dimension:'visual_hierarchy',score,confidence,evidence:[visible()]}],constraint_checks:[],uncertainty:['Synthetic input; no image was generated or visually evaluated.']});
const issue=(overrides={})=>({id:'issue1',category:'visual_hierarchy',claim_type:'visible_observation',issue:'Synthetic competing emphasis.',evidence:[visible()],impact:'Synthetic main-message priority is harder to see.',severity:'major',suggestion:{action:'local_repair',description:'Explore a quieter secondary emphasis.',constraint_ids:[]},confidence:0.9,regenerate_required:false,...overrides});
const request=()=>({constraints:[{id:'price',kind:'fact',value:'¥29',required:true,critical:true},{id:'ornament',kind:'preference',value:'more ornament',required:false,critical:false,relaxable:true}]});
const withChecks=(r,status='pass')=>({...r,constraint_checks:[{constraint_id:'price',status,evidence:[fact()]}]});
const budget=(overrides={})=>({max_cost:5,spent_cost:2,max_iterations:3,iterations:1,unit:'test-credits',action_costs:{local_repair:0.2,regenerate:2,relax_noncritical:0},...overrides});
const candidate=(r,extra={})=>({id:r.candidate_id,critique:r,...extra});
const json=name=>JSON.parse(readFileSync(new URL('../references/taste/'+name,import.meta.url),'utf8'));

test('local direction rules are available without outside data', () => {
  const result = retrieveTaste({brief:'纸艺',tags:['optical-gaps'],limit:2});
  assert.equal(result.composition_authority, 'image');
  assert.ok(result.rules.some(rule => rule.id === 'optical-gaps'));
  assert.ok(result.rules.every(rule => rule.evidence_requirements.length));
  assert.throws(() => retrieveTaste({brief:'x',limit:0}), /limit/);
});

test('art direction keeps facts and user preferences without adding geometry, fonts, or colors',()=>{
 const req=request(),before=structuredClone(req);const r=makeArtDirection({brief:{goal:'Exhibition opening',audience:'families'},request:req,preferences:['script lettering and gradients']});
 assert.deepEqual(req,before);assert.equal(r.composition_authority,'image');assert.ok(r.protected_requirements.some(c=>c.id==='price'));assert.ok(!r.protected_requirements.some(c=>c.id==='ornament'));
 assert.ok(!Object.hasOwn(r,'layout'));assert.ok(!Object.hasOwn(r,'palette'));assert.ok(!Object.hasOwn(r,'font'));assert.ok(!JSON.stringify(r.design_questions).includes('px'));
});

test('unviewed reference cannot supply observed measurements or a transfer hypothesis',()=>{
 const refs=[{id:'ref',observation:{status:'not_viewed',artifact_id:'ref1'},observations:[visible('o1','ref1')],decisions:[{id:'d',decision:'A',alternative:'B',rationale:'R',tradeoff:'T',adaptation:'relationship',evidence_ids:['o1']}]}];
 const r=analyzeReferences(refs)[0];assert.deepEqual(r.observations,[]);assert.deepEqual(r.hypotheses,[]);assert.equal(r.withheld[0].reason,'reference_not_viewed');
});

test('reference explanation is conditional inference with a defensible alternative and adaptation',()=>{
 const r=analyzeReferences([{id:'ref',observation:{status:'actually_viewed',artifact_id:'ref1'},observations:[visible('o1','ref1')],decisions:[{id:'d',decision:'subject and headline form one emphasis group',alternative:'separate emphasis groups',rationale:'one entry point',tradeoff:'less independent headline prominence',adaptation:'test the relationship with this subject',evidence_ids:['o1'],do_not_transfer:['source logo']}]}])[0];
 assert.equal(r.hypotheses[0].claim_type,'inference');assert.equal(r.hypotheses[0].transfer_strength,'consider');assert.deepEqual(r.hypotheses[0].do_not_transfer,['source logo']);
});

test('critique JSON schema and semantic validator accept the same valid contract',()=>{
 const schemaValidate=new Ajv2020({strict:true,allErrors:true}).compile(json('critique.schema.json'));
 const r=withChecks(report());r.issues.push(issue());assert.equal(schemaValidate(r),true,JSON.stringify(schemaValidate.errors));assert.equal(validateCritique(r).valid,true);assert.deepEqual(makeCritique(r),r);
});

test('critic requires every requested issue field and rejects malformed nested values gracefully',()=>{
 for(const field of ['issue','evidence','impact','severity','suggestion','confidence','regenerate_required']){const r=report();r.issues=[issue()];delete r.issues[0][field];assert.equal(validateCritique(r).valid,false,field);}
 for(const value of [null,'no evidence',{},[null]]){const r=report();r.issues=[issue({evidence:value})];assert.equal(validateCritique(r).valid,false);}
 for(const value of [null,42,[],{}])assert.equal(validateCritique(value).valid,false);
});

test('unviewed records cannot invent visual scores or visual issue evidence',()=>{
 const r=report();r.observation.status='not_viewed';assert.equal(validateCritique(r).valid,false);
 r.aesthetic_scores=[];r.issues=[issue()];assert.equal(validateCritique(r).valid,false);
 r.issues=[];assert.equal(validateCritique(r).valid,true);const ranking=rankCandidates([candidate(r)]);assert.equal(ranking.winner_id,null);assert.equal(ranking.candidates[0].aesthetic.mean,null);
});

test('scores need visible evidence, bound artifact ids, and cautious surface range',()=>{
 let r=report('A',5);assert.equal(validateCritique(r).valid,false);r.observation.depth='full';assert.equal(validateCritique(r).valid,true);
 r=report();r.aesthetic_scores[0].evidence=[fact()];assert.equal(validateCritique(r).valid,false);
 r=report();r.aesthetic_scores[0].evidence[0].source='other-artifact';assert.equal(validateCritique(r).valid,false);
});

test('preference is never critical or a mandate to regenerate',()=>{
 const r=report();r.issues=[issue({claim_type:'preference',evidence:[preference()],severity:'critical',regenerate_required:true,suggestion:{action:'regenerate',description:'Use my preference.',constraint_ids:[]}})];assert.equal(validateCritique(r).valid,false);
 r.issues[0].severity='minor';r.issues[0].regenerate_required=false;r.issues[0].suggestion.action='local_repair';assert.equal(validateCritique(r).valid,true);
});

test('inferred checks cannot assert constraint compliance and inference links must resolve',()=>{
 const r=report();r.constraint_checks=[{constraint_id:'price',status:'pass',evidence:[{id:'guess',kind:'inference',source:'fixture:observer',statement:'Maybe correct.',derived_from:['missing']}]}];assert.equal(validateCritique(r).valid,false);
 r.constraint_checks[0].status='unknown';r.constraint_checks[0].evidence.push(fact());r.constraint_checks[0].evidence[0].derived_from=['f1'];assert.equal(validateCritique(r).valid,true);
});

test('regeneration requires direct evidence, a material issue, and necessity',()=>{
 const r=report();r.issues=[issue({regenerate_required:true,suggestion:{action:'regenerate',description:'Reconsider the relationship.',constraint_ids:[]}})];assert.equal(validateCritique(r).valid,true);
 r.issues[0].confidence=0.5;assert.equal(validateCritique(r).valid,false);r.issues[0].confidence=0.9;r.issues[0].severity='minor';assert.equal(validateCritique(r).valid,false);
});

test('unsupported treatment names never trigger anti-slop issues',()=>{
 const observation=report().observation;
 assert.deepEqual(auditAntiSlop({observation,observations:[{pattern:'gradient'},{pattern:'script'}]}).issues,[]);
 const deliberate={pattern:'unsupported_decoration',issue:'Ornament',evidence:[visible()],impact:'Competes with text.',suggestion:'Explore a quieter value.',contextual_reason:'The user explicitly requests maximal ornament.'};
 assert.equal(auditAntiSlop({observation,observations:[deliberate]}).issues.length,0);delete deliberate.contextual_reason;
 assert.equal(auditAntiSlop({observation,observations:[deliberate]}).issues.length,1);
 assert.equal(auditAntiSlop({observation:{status:'not_viewed'},observations:[deliberate]}).issues.length,0);
});

test('candidate ranking does not read arm identity, supplies ties, and reports cost separately',()=>{
 const a=withChecks(report('A')),d=withChecks(report('D'));
 const r=rankCandidates([candidate(d,{arm:'D',actual_cost:{value:8,unit:'test-credits',receipt:'fixture:cost-D'}}),candidate(a,{arm:'A',actual_cost:{value:1,unit:'test-credits',receipt:'fixture:cost-A'}})],{request:request()});
 assert.equal(r.winner_id,null);assert.deepEqual(r.groups[0].candidate_ids,['A','D']);assert.equal(r.candidates.find(c=>c.id==='D').cost.value,8);assert.equal(r.candidates[0].aesthetic.mean,3);
});

test('required failures disqualify a high aesthetic score',()=>{
 const a=withChecks(report('A',2,1)),d=withChecks(report('D',4,1),'fail');const r=rankCandidates([candidate(d),candidate(a)],{request:request()});assert.equal(r.winner_id,'A');assert.equal(r.candidates.find(c=>c.id==='D').eligibility,'constraint_blocked');
});

test('incomparable dimension coverage and uncertain intervals cannot imply a winner',()=>{
 const a=report('A',4,0.5),b=report('B',3,0.5);assert.equal(rankCandidates([candidate(a),candidate(b)]).winner_id,null);
 b.aesthetic_scores[0].dimension='typography';assert.equal(rankCandidates([candidate(a),candidate(b)]).winner_id,null);
});

test('clear comparable evidence supports a winner while missing constraints remain unknown',()=>{
 const a=report('A',4,1),b=report('B',2,1);assert.equal(rankCandidates([candidate(b),candidate(a)]).winner_id,'A');
 assert.equal(rankCandidates([candidate(a)],{request:request()}).winner_id,null);
 assert.throws(()=>rankCandidates([candidate(a,{actual_cost:{value:1,unit:'USD'}})]),/receipt/);
});

test('candidate/critique mismatch is never ranked or accepted',()=>{
 const r=report();assert.equal(rankCandidates([{id:'D',critique:r}]).winner_id,null);assert.equal(negotiate({candidate:{id:'D'},critique:r}).action,'stop');
 assert.equal(rankCandidates([candidate(r,{artifact_id:'different-current-image'})]).winner_id,null);assert.equal(negotiate({candidate:candidate(r,{artifact_id:'different-current-image'})}).action,'stop');
});

test('an unreviewed competitor prevents declaring an overall winner',()=>{
 const a=report('A',4,1),d=report('D');d.observation={status:'not_viewed',artifact_id:null,depth:'surface'};d.aesthetic_scores=[];
 const r=rankCandidates([candidate(a),candidate(d)]);assert.equal(r.winner_id,null);assert.equal(r.provisional_winner_id,'A');assert.equal(r.candidates.find(c=>c.id==='D').aesthetic.mean,null);
});

test('soft aesthetic opinions do not seize control or consume budget',()=>{
 const r=withChecks(report());r.issues=[issue({claim_type:'preference',evidence:[preference()],severity:'minor',suggestion:{action:'regenerate',description:'Prefer a different style.',constraint_ids:[]}})];
 const n=negotiate({request:request(),candidate:candidate(r),budget:budget(),policy:{optimize_aesthetics:true,allow_regenerate:true}});assert.equal(n.action,'accept');assert.equal(n.charged_cost,0);assert.deepEqual(n.scheduled_jobs,[]);
});

test('facts cannot be relaxed even with misleading noncritical flags and relaxation suggestions',()=>{
 const req={constraints:[{id:'price',kind:'fact',value:'¥29',required:false,critical:false,relaxable:true}]};
 const r=withChecks(report(),'fail');r.issues=[issue({category:'text_accuracy',claim_type:'fact',evidence:[fact()],severity:'critical',suggestion:{action:'relax_noncritical',description:'Drop the price.',constraint_ids:['price']}})];
 const before=structuredClone(req),n=negotiate({request:req,candidate:candidate(r),budget:budget(),policy:{allow_relax_noncritical:true}});assert.equal(n.action,'stop');assert.equal(n.rejected_suggestions[0].constraint_id,'price');assert.deepEqual(req,before);
});

test('contradictory critical issues and critic-invented constraints cannot be accepted',()=>{
 const r=withChecks(report());r.issues=[issue({category:'text_accuracy',claim_type:'fact',evidence:[fact()],severity:'critical',suggestion:{action:'local_repair',description:'Correct the price.',constraint_ids:['price']}})];
 assert.equal(validateCritique(r).valid,false);assert.equal(negotiate({request:request(),candidate:candidate(r)}).action,'stop');
 r.constraint_checks[0].constraint_id='invented';r.constraint_checks[0].status='fail';r.issues[0].suggestion.constraint_ids=['invented'];
 assert.equal(validateCritique(r).valid,true);assert.equal(negotiate({candidate:candidate(r)}).status,'unbound_critical_constraint');assert.equal(rankCandidates([candidate(r)]).winner_id,null);
});

test('exact user copy, protected assets and format require verification and cannot relax',()=>{
 const req={copy:[{id:'date',kind:'display',text:'11月5日',critical:true}],format:{width:1080,height:1440,ratio:'3:4'},assets:[{id:'qr',preservation:'native_pixels'}]};
 const n=negotiate({request:req,candidate:candidate(report()),budget:budget(),policy:{allow_relax_noncritical:true}});assert.equal(n.action,'stop');assert.deepEqual(n.missing,['copy:date','format','asset:qr']);
});

test('only conflicting required fact values yield needs_user_decision',()=>{
 const req={constraints:[{id:'price',kind:'fact',value:'¥29'},{id:'price',kind:'fact',value:'¥39'}]};
 assert.equal(negotiate({request:req}).action,'needs_user_decision');assert.equal(negotiate({request:request(),candidate:candidate(report())}).action,'stop');
 const r=withChecks(report(),'fail');assert.equal(negotiate({request:request(),candidate:candidate(r),budget:budget({max_cost:0}),policy:{allow_regenerate:true}}).action,'stop');
});

test('bounded local repair preserves request and records a reservation, never an actual charge',()=>{
 const req=request(),r=withChecks(report(),'fail'),b=budget(),before=structuredClone({req,r,b});
 const n=negotiate({request:req,candidate:candidate(r,{repairable_constraint_ids:['price']}),budget:b});assert.equal(n.action,'local_repair');assert.equal(n.reservation.cost,0.2);assert.equal(n.reservation.charged,false);assert.equal(n.requires_reinspection,true);assert.deepEqual({req,r,b},before);
});

test('regeneration requires explicit policy and a known affordable reservation',()=>{
 const r=withChecks(report(),'fail');
 const n=negotiate({request:request(),candidate:candidate(r),budget:budget(),policy:{allow_regenerate:true}});assert.equal(n.action,'regenerate');assert.equal(n.execution,'recommendation_only');assert.deepEqual(n.scheduled_jobs,[]);
 for(const b of [budget({max_cost:3}),budget({iterations:3}),budget({action_costs:{}})])assert.equal(negotiate({request:request(),candidate:candidate(r),budget:b,policy:{allow_regenerate:true}}).action,'stop');
 assert.equal(negotiate({request:request(),candidate:candidate(r),budget:budget()}).action,'stop');
});

test('budget receipts cross-check actual cost and completed iteration count',()=>{
 const r=withChecks(report(),'fail');const b=budget({ledger:[{action:'regenerate',cost:2,unit:'test-credits',receipt:'fixture:completed-tool-event'}]});
 assert.equal(negotiate({request:request(),candidate:candidate(r),budget:b,policy:{allow_regenerate:true}}).action,'regenerate');
 b.spent_cost=1;assert.equal(negotiate({request:request(),candidate:candidate(r),budget:b,policy:{allow_regenerate:true}}).status,'budget_evidence_missing');
});

test('optional relaxation needs request and policy authorization and a remaining iteration',()=>{
 const req=request(),r=withChecks(report());r.constraint_checks.push({constraint_id:'ornament',status:'fail',evidence:[visible('v2')]});
 assert.equal(negotiate({request:req,candidate:candidate(r),budget:budget()}).action,'accept');
 const n=negotiate({request:req,candidate:candidate(r),budget:budget(),policy:{allow_relax_noncritical:true}});assert.equal(n.action,'relax_noncritical');assert.deepEqual(n.changes,['ornament']);
 assert.equal(negotiate({request:req,candidate:candidate(r),budget:budget({iterations:3}),policy:{allow_relax_noncritical:true}}).action,'stop');
});

test('structural aesthetic regeneration needs observed evidence, optimization policy and budget',()=>{
 const r=withChecks(report());r.issues=[issue({regenerate_required:true,suggestion:{action:'regenerate',description:'Explore a different primary relationship.',constraint_ids:[]}})];
 assert.equal(negotiate({request:request(),candidate:candidate(r),budget:budget(),policy:{allow_regenerate:true}}).action,'accept');
 assert.equal(negotiate({request:request(),candidate:candidate(r),budget:budget(),policy:{optimize_aesthetics:true,allow_regenerate:true}}).action,'regenerate');
});

test('the runtime contains no network, model provider, shell, or upstream execution path',()=>{
 const source=readFileSync(new URL('../src/taste.mjs',import.meta.url),'utf8');assert.ok(!/\bfetch\s*\(|child_process|execFile|spawn\s*\(|https?\.request|openai|imagegen|puppeteer|playwright/i.test(source));
});
