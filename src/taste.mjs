import {readFileSync} from 'node:fs';

// Original poster decision layer. Upstream files are research evidence, never executable input.
const dataFile=name=>JSON.parse(readFileSync(new URL('../references/taste/'+name,import.meta.url),'utf8'));
const clone=value=>structuredClone(value);
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const text=value=>typeof value==='string'&&value.trim().length>0;
const finite=value=>typeof value==='number'&&Number.isFinite(value);
const check=(condition,message)=>{if(!condition)throw new TypeError(message);};
const unique=values=>[...new Set(values)];
const kinds=['visible_observation','fact','preference','inference'];
const actions=['accept','local_repair','regenerate','relax_noncritical'];
export const AESTHETIC_DIMENSIONS=Object.freeze(['composition','visual_hierarchy','spatial_rhythm','visual_tension','typography','color_harmony','originality','style_coherence','overall_taste']);
export const CONSTRAINT_DIMENSIONS=Object.freeze(['text_accuracy','information_completeness','asset_preservation','aspect_ratio','brief_adherence','readability']);
export const ANTI_SLOP_PATTERNS=Object.freeze(['unmotivated_repetition','unsupported_decoration','visual_cliche_without_context','incoherent_material_logic','generic_language','reference_surface_copy','unearned_claim']);

function briefText(brief){
 check(text(brief)||object(brief),'brief must be nonempty text or a brief object.');
 return typeof brief==='string'?brief:JSON.stringify(brief);
}

/** Local rule retrieval, not a model call, web scrape, or aesthetic evaluation. */
export function retrieveTaste({brief,references=[],tags=[],limit=8}={}){
 const query=briefText(brief).toLocaleLowerCase();
 check(Array.isArray(tags)&&tags.every(text),'tags must be strings.');
 check(Number.isInteger(limit)&&limit>=1&&limit<=32,'limit must be between 1 and 32.');
 const registry=dataFile('rules.json');
 const ranked=registry.rules.map(rule=>({rule,relevance:rule.tags.reduce((sum,tag)=>sum+(tags.includes(tag)?3:query.includes(tag.toLocaleLowerCase())?1:0),0)}))
  .sort((a,b)=>Number(b.rule.core)-Number(a.rule.core)||b.relevance-a.relevance||a.rule.id.localeCompare(b.rule.id));
 const coreCount=ranked.filter(entry=>entry.rule.core).length;
 const selected=ranked.slice(0,Math.max(limit,coreCount));
 return {schema_version:'1.0',mode:'advisory',composition_authority:'image',retrieval_method:'local_explicit_tags_and_terms',
  rules:selected.map(({rule,relevance})=>({...clone(rule),retrieval_relevance:relevance})),
  references:analyzeReferences(references),uncertainty:['Retrieval relevance is not a visual quality score.','Source methodology has not demonstrated a D-arm advantage.']};
}

/** Extract relationships only from caller-attested viewing; author intent remains an inference. */
export function analyzeReferences(references=[]){
 check(Array.isArray(references),'references must be an array.');
 const ids=new Set();
 return references.map(reference=>{
  check(object(reference)&&text(reference.id)&&!ids.has(reference.id),'Reference IDs must be unique nonempty strings.');ids.add(reference.id);
  const viewed=reference.observation?.status==='actually_viewed'&&text(reference.observation?.artifact_id);
  const observations=Array.isArray(reference.observations)?reference.observations:[];
  const usable=observations.filter(e=>viewed&&e.kind==='visible_observation'&&e.source===reference.observation.artifact_id&&text(e.statement)&&text(e.locator));
  const supported=new Set(usable.map(e=>e.id).filter(text));
  const decisions=Array.isArray(reference.decisions)?reference.decisions:[];
  const accepted=[],withheld=[];
  for(const decision of decisions){
   const links=Array.isArray(decision.evidence_ids)?decision.evidence_ids:[];
   const complete=['decision','alternative','rationale','tradeoff','adaptation'].every(key=>text(decision[key]));
   if(!viewed||!complete||links.length===0||links.some(id=>!supported.has(id))){
    withheld.push({id:decision.id??null,reason:!viewed?'reference_not_viewed':!complete?'missing_reason_alternative_or_adaptation':'missing_or_unresolved_visible_evidence'});continue;
   }
   accepted.push({id:decision.id??null,claim_type:'inference',decision:decision.decision,alternative:decision.alternative,
    rationale:decision.rationale,tradeoff:decision.tradeoff,adaptation:decision.adaptation,evidence_ids:clone(links),
    transfer_strength:'consider',do_not_transfer:clone(decision.do_not_transfer??[]),
    uncertainty:'The visible relationship supports a hypothesis; it does not establish the original designer\'s intent.'});
  }
  return {id:reference.id,observation_status:viewed?'actually_viewed':'not_viewed',observations:clone(usable),
   hypotheses:accepted,withheld,portability:'Transfer a supported relationship in context; re-decide typography, color, crop, and composition for this brief.'};
 });
}

function constraintsOf(request={}){
 check(object(request),'request must be an object.');
 const constraints=[];
 const add=c=>{
  check(object(c)&&text(c.id),'Each constraint needs an id.');
  check(['fact','factual','copy_fact','legal','copy_display','asset','format','preference','aesthetic','other'].includes(c.kind),'Unknown constraint kind.');
  check(Object.hasOwn(c,'value'),'Each constraint needs an explicit value.');
  const fact=['fact','factual','copy_fact','legal'].includes(c.kind);
  const soft=['preference','aesthetic'].includes(c.kind);
  const required=c.required??!soft;
  check(typeof required==='boolean'&&(c.critical===undefined||typeof c.critical==='boolean'),'Constraint required/critical flags must be boolean.');
  const immutable=fact||c.critical===true||required;
  constraints.push({...clone(c),fact,required,critical:c.critical===true||fact,immutable,relaxable:!immutable&&c.relaxable===true});
 };
 if(request.constraints!==undefined)check(Array.isArray(request.constraints),'request.constraints must be an array.');
 for(const c of request.constraints??[])add(c);
 for(const c of request.copy??[]){
  check(object(c)&&text(c.id)&&text(c.text),'Copy needs id and exact text.');
  add({id:'copy:'+c.id,kind:c.kind==='display'&&!c.critical?'copy_display':'fact',value:c.text,required:true,critical:c.critical===true,relaxable:false});
 }
 for(const c of [...(request.required_facts??[]),...(request.critical_facts??[])]){
  check(object(c)&&text(c.id)&&Object.hasOwn(c,'value'),'Facts need id and value.');add({...c,kind:'fact',required:true,critical:true});
 }
 if(request.format!==undefined)add({id:'format',kind:'format',value:request.format,required:true,critical:true});
 for(const asset of request.assets??[]){check(object(asset)&&text(asset.id),'Assets need an id.');if(asset.required!==false||asset.preservation&&asset.preservation!=='none')add({id:'asset:'+asset.id,kind:'asset',value:{id:asset.id,preservation:asset.preservation??'appearance'},required:true,critical:true});}
 const deduplicated=new Map(),conflicts=[];
 for(const c of constraints){
  const existing=deduplicated.get(c.id);
  if(existing){
   if(JSON.stringify(existing.value)!==JSON.stringify(c.value)){
    if(existing.fact&&c.fact&&existing.required&&c.required)conflicts.push({constraint_id:c.id,values:[clone(existing.value),clone(c.value)],reason:'Conflicting required fact values in the request.'});
    else throw new TypeError('Conflicting constraint definitions: '+c.id);
   }
   // A weaker duplicate cannot downgrade a protected requirement.
   deduplicated.set(c.id,{...existing,immutable:existing.immutable||c.immutable,critical:existing.critical||c.critical,required:existing.required||c.required,relaxable:existing.relaxable&&c.relaxable});
  }else deduplicated.set(c.id,c);
 }
 return {constraints:[...deduplicated.values()],conflicts};
}

/** An art-direction brief of goals and conditional hypotheses; no generated geometry or defaults. */
export function makeArtDirection({brief,request={},references=[],preferences=[],retrieval,execution}={}){
 briefText(brief);check(Array.isArray(preferences),'preferences must be an array.');
 const normalized=constraintsOf(request);
 const retrieved=retrieval??retrieveTaste({brief,references});
 const sourceReasoning=references.length?analyzeReferences(references):clone(retrieved.references??[]);
 return {schema_version:'1.0',mode:'advisory',composition_authority:'image',intent:clone(brief),
  protected_requirements:clone(normalized.constraints.filter(c=>c.immutable)),required_fact_conflicts:normalized.conflicts,
  user_preferences:preferences.map(preference=>({claim_type:'preference',source:'user',value:clone(preference),strength:'advisory_unless_explicitly_required'})),
  design_questions:[
   {dimension:'visual_hierarchy',question:'Does the first attention cue support the brief\'s main message at the intended viewing size?'},
   {dimension:'spatial_rhythm',question:'Do grouping, pause, and density support the intended reading order?'},
   {dimension:'typography',question:'Does the type express the requested tone while keeping required information legible?'},
   {dimension:'originality',question:'Which visual decision belongs specifically to this subject or audience, and what evidence supports it?'}],
  reference_hypotheses:sourceReasoning.flatMap(r=>r.hypotheses.map(h=>({...h,reference_id:r.id}))),
  rule_ids:retrieved.rules.map(r=>r.id),
  rules:clone(retrieved.rules),retrieval_method:retrieved.retrieval_method,
  ...(execution?{execution_decisions:clone(execution.decisions),style_requirements:clone(execution.generation_rules)}:{}),
  review_contract:{evidence_kinds:clone(kinds),aesthetic_and_constraints_separate:true,preferences_are_not_failures:true,regeneration_requires_evidence_and_budget:true,...(execution?{style_checks:clone(execution.review_checks)}:{})},
  uncertainty:unique([...sourceReasoning.flatMap(r=>r.withheld.map(w=>r.id+': '+w.reason)),'No poster has been evaluated by this art-direction function.'])};
}

/** Shape + semantic validation. This checks viewing attestations, not the honesty of a caller. */
export function validateCritique(report){
 const errors=[],warnings=[];
 const error=(path,message)=>errors.push({path,message});
 const allowed=(obj,names,path)=>{if(object(obj))for(const key of Object.keys(obj))if(!names.includes(key))error(path+'.'+key,'Unknown field.');};
 const number=(value,min,max,path)=>{if(!finite(value)||value<min||value>max)error(path,'Expected finite number from '+min+' to '+max+'.');};
 const string=(value,path)=>{if(!text(value))error(path,'Expected nonempty string.');};
 if(!object(report))return {valid:false,errors:[{path:'$',message:'Expected critique object.'}],warnings};
 allowed(report,['schema_version','candidate_id','observation','issues','aesthetic_scores','constraint_checks','uncertainty'],'$');
 if(report.schema_version!=='1.0')error('schema_version','Expected 1.0.');string(report.candidate_id,'candidate_id');
 const observation=report.observation;
 if(!object(observation))error('observation','Expected explicit viewing record.');
 else {
  allowed(observation,['status','artifact_id','reviewer','method','depth'],'observation');
  if(!['actually_viewed','not_viewed'].includes(observation.status))error('observation.status','Unknown viewing status.');
  if(!['surface','full'].includes(observation.depth))error('observation.depth','Specify surface or full evidence depth.');
  if(observation.status==='actually_viewed'){string(observation.artifact_id,'observation.artifact_id');string(observation.reviewer,'observation.reviewer');string(observation.method,'observation.method');}
  else if(observation.artifact_id!==null&&!text(observation.artifact_id))error('observation.artifact_id','Use an artifact id or null.');
 }
 const viewed=observation?.status==='actually_viewed',evidenceIds=new Map(),inferenceLinks=[];
 const hasEvidence=(list,predicate)=>Array.isArray(list)&&list.some(e=>object(e)&&predicate(e));
 function evidenceList(list,path){
  if(!Array.isArray(list)||!list.length){error(path,'At least one specific evidence record is required.');return;}
  list.forEach((e,index)=>{
   const p=path+'['+index+']';if(!object(e)){error(p,'Expected evidence object.');return;}
   allowed(e,['id','kind','source','statement','locator','verified','derived_from'],p);
   string(e.id,p+'.id');
   if(text(e.id)){
    const signature=JSON.stringify(e);
    if(evidenceIds.has(e.id)&&evidenceIds.get(e.id)!==signature)error(p+'.id','An evidence id cannot identify contradictory records.');
    evidenceIds.set(e.id,signature);
   }
   if(!kinds.includes(e.kind))error(p+'.kind','Separate visible_observation, fact, preference, and inference.');
   for(const key of ['source','statement'])string(e[key],p+'.'+key);
   if(e.kind==='visible_observation'){
    string(e.locator,p+'.locator');if(!viewed)error(p,'A visual observation requires actual viewing.');
    if(e.source!==observation?.artifact_id)error(p+'.source','Visual evidence must identify the viewed artifact.');
   }
   if(e.kind==='fact'&&e.verified!==true)error(p+'.verified','Facts require explicit verification.');
   if(e.kind==='inference'&&(!Array.isArray(e.derived_from)||!e.derived_from.length||!e.derived_from.every(text)))error(p+'.derived_from','Inference must identify its underlying evidence.');
   else if(e.kind==='inference')for(const id of e.derived_from)inferenceLinks.push({id,path:p+'.derived_from'});
   if(e.verified!==undefined&&typeof e.verified!=='boolean')error(p+'.verified','Expected boolean.');
  });
 }
 const issueIds=new Set();
 if(!Array.isArray(report.issues))error('issues','Expected array, including empty.');
 else report.issues.forEach((issue,index)=>{
  const p='issues['+index+']';if(!object(issue)){error(p,'Expected issue object.');return;}
  allowed(issue,['id','category','claim_type','issue','evidence','impact','severity','suggestion','confidence','regenerate_required'],p);
  for(const key of ['id','issue','impact'])string(issue[key],p+'.'+key);
  if(issueIds.has(issue.id))error(p+'.id','Duplicate issue id.');issueIds.add(issue.id);
  if(![...AESTHETIC_DIMENSIONS,...CONSTRAINT_DIMENSIONS,'anti_slop'].includes(issue.category))error(p+'.category','Unknown critic category.');
  if(!kinds.includes(issue.claim_type))error(p+'.claim_type','Unknown claim type.');
  evidenceList(issue.evidence,p+'.evidence');
  if(['visible_observation','fact','preference'].includes(issue.claim_type)&&!hasEvidence(issue.evidence,e=>e.kind===issue.claim_type))error(p+'.claim_type','Claim type must match its evidence.');
  if(!['minor','major','critical'].includes(issue.severity))error(p+'.severity','Unknown severity.');
  number(issue.confidence,0,1,p+'.confidence');
  if(typeof issue.regenerate_required!=='boolean')error(p+'.regenerate_required','Expected boolean.');
  if(!object(issue.suggestion))error(p+'.suggestion','Expected actionable suggestion object.');
  else {
   allowed(issue.suggestion,['action','description','constraint_ids'],p+'.suggestion');
   if(!actions.includes(issue.suggestion.action))error(p+'.suggestion.action','Unknown suggested action.');
   string(issue.suggestion.description,p+'.suggestion.description');
   if(!Array.isArray(issue.suggestion.constraint_ids)||!issue.suggestion.constraint_ids.every(text)||new Set(issue.suggestion.constraint_ids).size!==issue.suggestion.constraint_ids.length)error(p+'.suggestion.constraint_ids','Expected unique constraint ids, including empty.');
  }
  if(issue.claim_type==='preference'&&(issue.severity==='critical'||issue.regenerate_required))error(p,'A preference cannot mandate regeneration or be critical.');
  const direct=hasEvidence(issue.evidence,e=>e.kind==='visible_observation'||e.kind==='fact'&&e.verified===true);
  if(issue.severity==='critical'&&(!direct||!CONSTRAINT_DIMENSIONS.includes(issue.category)))error(p,'Critical severity requires a directly evidenced task constraint, not aesthetic taste.');
  if(issue.regenerate_required&&(issue.suggestion?.action!=='regenerate'||issue.severity==='minor'||!direct||issue.confidence<0.7))error(p,'Regeneration requires a major/critical evidenced issue, explicit regenerate action, and confidence >= 0.7.');
  if(issue.suggestion?.action==='regenerate'&&!issue.regenerate_required)warnings.push({path:p,message:'A regeneration suggestion is optional unless its necessity is supported.'});
 });
 const dimensions=new Set();
 if(!Array.isArray(report.aesthetic_scores))error('aesthetic_scores','Expected array, empty when unviewed.');
 else report.aesthetic_scores.forEach((score,index)=>{
  const p='aesthetic_scores['+index+']';if(!object(score)){error(p,'Expected dimension assessment.');return;}
  allowed(score,['dimension','score','confidence','evidence'],p);
  if(!AESTHETIC_DIMENSIONS.includes(score.dimension)||dimensions.has(score.dimension))error(p+'.dimension','Expected unique aesthetic dimension.');dimensions.add(score.dimension);
  number(score.score,1,5,p+'.score');number(score.confidence,0,1,p+'.confidence');evidenceList(score.evidence,p+'.evidence');
  if(!viewed)error(p,'Unviewed artifacts cannot acquire visual scores.');
  if(!hasEvidence(score.evidence,e=>e.kind==='visible_observation'))error(p+'.evidence','Aesthetic scores require visible evidence.');
  if(observation?.depth!=='full'&&(score.score<2||score.score>4))error(p+'.score','Surface evidence supports only scores 2–4.');
 });
 const checks=new Set();
 if(!Array.isArray(report.constraint_checks))error('constraint_checks','Expected array, including empty.');
 else report.constraint_checks.forEach((entry,index)=>{
  const p='constraint_checks['+index+']';if(!object(entry)){error(p,'Expected constraint check.');return;}
  allowed(entry,['constraint_id','status','evidence'],p);string(entry.constraint_id,p+'.constraint_id');
  if(checks.has(entry.constraint_id))error(p+'.constraint_id','Duplicate constraint check.');checks.add(entry.constraint_id);
  if(!['pass','fail','unknown'].includes(entry.status))error(p+'.status','Expected pass, fail, or unknown.');
  evidenceList(entry.evidence,p+'.evidence');
  if(entry.status!=='unknown'&&!hasEvidence(entry.evidence,e=>e.kind==='visible_observation'||e.kind==='fact'&&e.verified===true))error(p+'.evidence','Constraint verification cannot be based only on preference or inference.');
 });
 if(Array.isArray(report.issues)&&Array.isArray(report.constraint_checks))for(const [index,issue]of report.issues.entries())if(object(issue)&&issue.severity==='critical'){
  const targets=issue.suggestion?.constraint_ids;
  if(!Array.isArray(targets)||!targets.length||targets.some(id=>!report.constraint_checks.some(entry=>object(entry)&&entry.constraint_id===id&&entry.status==='fail')))error('issues['+index+']','Critical issues must resolve to failed constraint checks; contradictory pass/fail claims cannot be accepted.');
 }
 if(!Array.isArray(report.uncertainty)||!report.uncertainty.every(text))error('uncertainty','Expected explicit uncertainty list, including empty.');
 for(const link of inferenceLinks)if(!evidenceIds.has(link.id))error(link.path,'Inference refers to missing evidence: '+link.id);
 if(!viewed)warnings.push({path:'observation',message:'Visual review is unavailable; no aesthetic acceptance is possible.'});
 return {valid:errors.length===0,errors,warnings};
}

/** Package an actual observer's findings. This does not claim to see an image. */
export function makeCritique(report){
 const validation=validateCritique(report);check(validation.valid,'Invalid critique: '+JSON.stringify(validation.errors));return clone(report);
}

/** Evidence-driven anti-slop review. A treatment's name alone can never trigger a flag. */
export function auditAntiSlop({observation,observations=[]}={}){
 check(Array.isArray(observations),'observations must be an array.');
 const issues=[],withheld=[];
 observations.forEach((item,index)=>{
  if(!ANTI_SLOP_PATTERNS.includes(item.pattern))return;
  const visible=item.evidence?.some(e=>e.kind==='visible_observation'&&e.source===observation?.artifact_id&&text(e.statement)&&text(e.locator));
  if(observation?.status!=='actually_viewed'||!visible||!text(item.impact)||!text(item.suggestion)){
   withheld.push({id:item.id??String(index),reason:'missing_actual_viewing_or_specific_evidence_impact_action'});return;
  }
  if(text(item.contextual_reason)){
   withheld.push({id:item.id??String(index),reason:'intentional_treatment_requires_contextual_comparison',contextual_reason:item.contextual_reason});return;
  }
  issues.push({id:item.id??'anti-slop-'+index,category:'anti_slop',claim_type:'inference',issue:item.issue??item.pattern,
   evidence:clone(item.evidence),impact:item.impact,severity:'minor',
   suggestion:{action:'local_repair',description:item.suggestion,constraint_ids:[]},confidence:Math.min(0.75,finite(item.confidence)?Math.max(0,item.confidence):0.5),regenerate_required:false});
 });
 return {issues,withheld,policy:'Script, gradients, asymmetry, dense layouts, and familiar fonts are tools; require a demonstrated context-specific failure before criticism.'};
}

function constraintSummary(report,request){
 const {constraints,conflicts}=constraintsOf(request),checks=new Map((report.constraint_checks??[]).map(c=>[c.constraint_id,c]));
 const required_failed=[],required_unknown=[],noncritical_failed=[],passed=[];
 for(const constraint of constraints){
  const status=checks.get(constraint.id)?.status??'unknown';
  if(status==='pass')passed.push(constraint.id);
  else if(constraint.immutable)(status==='fail'?required_failed:required_unknown).push(constraint.id);
  else if(status==='fail')noncritical_failed.push(constraint.id);
 }
 const known=new Set(constraints.map(c=>c.id));
 const unbound_critical_ids=unique(report.issues.filter(i=>i.severity==='critical').flatMap(i=>i.suggestion.constraint_ids.filter(id=>!known.has(id))));
 return {required_failed,required_unknown,noncritical_failed,passed,unbound_critical_ids,required_fact_conflicts:conflicts,
  coverage:constraints.length?passed.length/constraints.length:null,constraints};
}

/** Constraint feasibility and aesthetic intervals are separate; no arm name is read. */
export function rankCandidates(candidates,{request={},weights={},tie_margin=0.15}={}){
 check(Array.isArray(candidates),'candidates must be an array.');
 check(object(weights)&&Object.keys(weights).every(key=>AESTHETIC_DIMENSIONS.includes(key)&&finite(weights[key])&&weights[key]>=0),'Invalid dimension weights.');
 check(finite(tie_margin)&&tie_margin>=0&&tie_margin<=4,'Invalid tie_margin.');
 const ids=new Set(),rows=[],unranked=[];
 for(const candidate of candidates){
  check(object(candidate)&&text(candidate.id)&&!ids.has(candidate.id),'Candidate ids must be unique.');ids.add(candidate.id);
  const validation=validateCritique(candidate.critique);
  if(!validation.valid||candidate.critique?.candidate_id!==candidate.id||candidate.artifact_id!==undefined&&candidate.artifact_id!==candidate.critique?.observation?.artifact_id){unranked.push({id:candidate.id,reason:'invalid_or_mismatched_critique',errors:validation.errors});continue;}
  const constraints=constraintSummary(candidate.critique,request);
  const scores=candidate.critique.aesthetic_scores.filter(s=>(weights[s.dimension]??1)>0);
  const weight=scores.reduce((sum,s)=>sum+(weights[s.dimension]??1),0);
  const mean=weight?scores.reduce((sum,s)=>sum+s.score*(weights[s.dimension]??1),0)/weight:null;
  const spread=weight?scores.reduce((sum,s)=>sum+(1-s.confidence)*2*(weights[s.dimension]??1),0)/weight:null;
  const aesthetic={mean,interval:mean===null?null:[Math.max(1,mean-spread),Math.min(5,mean+spread)],coverage:scores.length/AESTHETIC_DIMENSIONS.length,dimensions:clone(scores)};
  const cost=candidate.actual_cost;
  check(cost===undefined||(object(cost)&&finite(cost.value)&&cost.value>=0&&text(cost.unit)&&text(cost.receipt)),'actual_cost needs a nonnegative value, unit, and actual receipt reference.');
  const feasible=!constraints.required_failed.length&&!constraints.required_unknown.length&&!constraints.required_fact_conflicts.length&&!constraints.unbound_critical_ids.length;
  rows.push({id:candidate.id,eligibility:feasible&&mean!==null?'eligible':!feasible?'constraint_blocked':'visual_evidence_missing',
   aesthetic,constraints:{...constraints,constraints:undefined},cost:cost?clone(cost):{value:null,unit:null},uncertainty:clone(candidate.critique.uncertainty)});
 }
 const eligible=rows.filter(row=>row.eligibility==='eligible');
 // Partial order: a dominates b only if their scored dimension sets match and intervals separate.
 const dimensions=row=>row.aesthetic.dimensions.map(s=>s.dimension).sort().join('|');
 const dominates=(a,b)=>dimensions(a)===dimensions(b)&&a.aesthetic.interval[0]>b.aesthetic.interval[1]+tie_margin;
 let remaining=[...eligible],rank=1;const groups=[];
 while(remaining.length){
  const front=remaining.filter(row=>!remaining.some(other=>other.id!==row.id&&dominates(other,row)));
  groups.push({rank:rank++,candidate_ids:front.map(row=>row.id).sort(),relation:front.length>1?'tie_or_unresolved_tradeoff':'evidence_supported_position'});
  const members=new Set(front.map(row=>row.id));remaining=remaining.filter(row=>!members.has(row.id));
 }
 const provisional=groups[0]?.candidate_ids.length===1?groups[0].candidate_ids[0]:null;
 const unresolved=rows.some(row=>row.eligibility==='visual_evidence_missing'||row.constraints.required_unknown.length||row.constraints.unbound_critical_ids.length||row.constraints.required_fact_conflicts.length)||unranked.length>0;
 const winner=unresolved?null:provisional;
 return {schema_version:'1.0',winner_id:winner,provisional_winner_id:provisional,groups,candidates:rows,unranked,
  comparison_policy:'Required constraints gate eligibility; comparable aesthetic evidence establishes a partial order; cost is reported separately. Group labels A/B/C/D have no effect.',
  uncertainty:unique([...(winner?[]:['No unique winner is supported.']),...(unresolved?['Unreviewed or unresolved candidates prevent an overall winner; a provisional position compares only eligible reviewed candidates.']:[]),...rows.flatMap(row=>row.uncertainty),
   ...(rows.some(row=>row.aesthetic.coverage<1)?['Some aesthetic dimensions are unscored; coverage is reported, not filled with defaults.']:[]),
   ...(eligible.some((a,i)=>eligible.some((b,j)=>i<j&&dimensions(a)!==dimensions(b)))?['Different dimension coverage makes candidates incomparable.']:[])])};
}

function budgetState(budget){
 check(object(budget),'budget must contain actual usage and explicit limits.');
 for(const key of ['max_cost','spent_cost','max_iterations','iterations'])check(finite(budget[key])&&budget[key]>=0,'Missing or invalid budget.'+key);
 check(Number.isInteger(budget.max_iterations)&&Number.isInteger(budget.iterations),'Iteration counts must be integers.');check(text(budget.unit),'budget.unit is required.');
 if(budget.ledger!==undefined){
  check(Array.isArray(budget.ledger),'ledger must be an array.');
  let cost=0;for(const entry of budget.ledger){check(object(entry)&&actions.includes(entry.action)&&entry.action!=='accept'&&finite(entry.cost)&&entry.cost>=0&&entry.unit===budget.unit&&text(entry.receipt),'Completed ledger entries require action, actual cost, unit, and receipt.');cost+=entry.cost;}
  check(Math.abs(cost-budget.spent_cost)<1e-8&&budget.ledger.length===budget.iterations,'Actual budget usage differs from completed ledger.');
 }
 const actionCosts=budget.action_costs??{};
 for(const [action,cost]of Object.entries(actionCosts))check(actions.includes(action)&&action!=='accept'&&finite(cost)&&cost>=0,'Action cost reservations must be explicit finite nonnegative values.');
 return {unit:budget.unit,actual_spent:budget.spent_cost,actual_iterations:budget.iterations,remaining_cost:Math.max(0,budget.max_cost-budget.spent_cost),remaining_iterations:Math.max(0,budget.max_iterations-budget.iterations),
  affordable:action=>Object.hasOwn(actionCosts,action)&&budget.spent_cost+actionCosts[action]<=budget.max_cost&&budget.iterations+1<=budget.max_iterations,
  action_costs:actionCosts};
}

/** Recommendation only. Caller performs approved actions and records actual receipts afterwards. */
export function negotiate({request={},candidate,critique=candidate?.critique,budget,policy={}}={}){
 const requestState=constraintsOf(request),base={schema_version:'1.0',candidate_id:candidate?.id??critique?.candidate_id??null,execution:'recommendation_only',scheduled_jobs:[],charged_cost:0,composition_authority:'image'};
 if(requestState.conflicts.length)return {...base,action:'needs_user_decision',status:'required_fact_conflict',conflicts:requestState.conflicts,reason:'Choose the authoritative value of a required fact; no fact was relaxed.'};
 const validation=validateCritique(critique);
 if(!validation.valid||candidate?.id&&critique?.candidate_id!==candidate.id||candidate?.artifact_id!==undefined&&candidate.artifact_id!==critique?.observation?.artifact_id)return {...base,action:'stop',status:'invalid_evidence',validation,reason:'A valid critique bound to this candidate and its current artifact is required.'};
 const summary=constraintSummary(critique,request),byId=new Map(requestState.constraints.map(c=>[c.id,c]));
 const rejected=critique.issues.filter(i=>i.suggestion.action==='relax_noncritical').flatMap(i=>i.suggestion.constraint_ids.filter(id=>!byId.get(id)?.relaxable).map(id=>({issue_id:i.id,constraint_id:id,reason:'Only explicitly optional and relaxable non-factual constraints may be relaxed.'})));
 const result={...base,constraints:{...summary,constraints:undefined},rejected_suggestions:rejected,required_followup_checks:requestState.constraints.filter(c=>c.immutable).map(c=>c.id)};
 if(summary.unbound_critical_ids.length)return {...result,action:'stop',status:'unbound_critical_constraint',reason:'The critic cannot invent protected requirements outside the request.'};
 if(summary.required_unknown.length)return {...result,action:'stop',status:'evidence_missing',reason:'Verify every required constraint before deciding.',missing:summary.required_unknown};
 const viewed=critique.observation.status==='actually_viewed';
 const failed=summary.required_failed;
 if(!viewed&&!failed.length)return {...result,action:'stop',status:'visual_evidence_missing',reason:'Inspect the candidate; metadata and preference are insufficient for aesthetic acceptance.'};
 const actionable=critique.issues.filter(issue=>issue.claim_type!=='preference'&&issue.confidence>=0.7&&issue.severity!=='minor'&&issue.evidence.some(e=>e.kind==='visible_observation'||e.kind==='fact'&&e.verified===true));
 const aestheticActionable=policy.optimize_aesthetics===true?actionable.filter(i=>!CONSTRAINT_DIMENSIONS.includes(i.category)):[];
 const optional=summary.noncritical_failed.filter(id=>byId.get(id)?.relaxable);
 if(!failed.length&&viewed&&!aestheticActionable.length&&!(optional.length&&policy.allow_relax_noncritical===true))return {...result,action:'accept',status:'accepted_with_evidence',reason:'Required constraints are verified; advisory taste preferences remain optional.',advisory_issues:critique.issues.map(i=>i.id)};
 let state;
 try{state=budgetState(budget);}catch(error){return {...result,action:'stop',status:'budget_evidence_missing',reason:error.message};}
 const costSummary={unit:state.unit,actual_spent:state.actual_spent,actual_iterations:state.actual_iterations,remaining_cost:state.remaining_cost,remaining_iterations:state.remaining_iterations};
 const choose=(action,reason,changes)=>({...result,action,status:'proposed',reason,changes,budget:costSummary,reservation:{cost:state.action_costs[action],iterations:1,charged:false},requires_reinspection:true});
 if(failed.length){
  const repairable=Array.isArray(candidate?.repairable_constraint_ids)?candidate.repairable_constraint_ids:[];
  const needsRegeneration=actionable.some(i=>i.regenerate_required&&i.suggestion.constraint_ids.some(id=>failed.includes(id)));
  if(!needsRegeneration&&failed.every(id=>repairable.includes(id))&&state.affordable('local_repair'))return choose('local_repair','Use a bounded repair for verified required-constraint failures.',failed);
  if(policy.allow_regenerate===true&&state.affordable('regenerate'))return choose('regenerate','Required constraints fail and a viable bounded local repair is unavailable.',failed);
  return {...result,action:'stop',status:'constraint_failure_unresolved',budget:costSummary,reason:'Required facts stay protected. No permitted affordable repair or regeneration is available.'};
 }
 if(!viewed)return {...result,action:'stop',status:'visual_evidence_missing',budget:costSummary,reason:'Inspect the candidate; metadata and preference are insufficient for aesthetic acceptance.'};
 if(optional.length&&policy.allow_relax_noncritical===true&&state.affordable('relax_noncritical'))return choose('relax_noncritical','Relax only request-declared optional, non-factual constraints.',optional);
 if(aestheticActionable.length){
  const local=aestheticActionable.filter(i=>i.suggestion.action==='local_repair');
  if(local.length===aestheticActionable.length&&policy.allow_aesthetic_local_repair===true&&state.affordable('local_repair'))return choose('local_repair','Explore an evidenced aesthetic repair while preserving protected requirements.',local.map(i=>i.id));
  if(aestheticActionable.some(i=>i.regenerate_required)&&policy.allow_regenerate===true&&state.affordable('regenerate'))return choose('regenerate','Explore a new candidate for a supported structural issue within the reserved budget.',aestheticActionable.map(i=>i.id));
 }
 return {...result,action:'stop',status:'budget_or_action_limit',budget:costSummary,reason:'No evidenced, permitted action fits the remaining actual cost and iteration limits.'};
}
