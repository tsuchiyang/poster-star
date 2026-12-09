import fs from 'node:fs';import path from 'node:path';
import {ownedFile, readJson} from './project.mjs';
import {selectReferences} from './references.mjs';
import {stylePacket} from './styles.mjs';
import {compileExecutionContract} from './execution-contract.mjs';
import {compileArchitecture,checkBrief,hashBytes} from './architecture.mjs';
import {inspectImage} from '../scripts/image-file.mjs';
import {pixels} from './pixels.mjs';

const read=readJson;
const sha=p=>hashBytes(fs.readFileSync(p));
function deferredCopyContext(copy){
 // Free-text context can describe a title, but the same word can also describe the scene.
 if(!copy.length)return value=>value;
 const ids=new Map(copy.map(({id,text})=>[text,id]));
 const literals=[...ids.keys()].sort((a,b)=>b.length-a.length).map(text=>text.replace(/[.*+?^$(){}|[\]\\]/g,'\\$&'));
 const role=/(?:\b(?:title|subtitle|lettering|caption|copy|text)\b(?:\s+(?:is|reads|says|should\s+read)\b)?(?=[\s:：="“「『《])|(?:标题|副标|文案|字样|文字)(?:\s*(?:为|是|用|写作))?)/u.source;
 const pattern=new RegExp("("+role+"\\s*[:：=]?\\s*[\"'“‘「『《]?)("+literals.join('|')+")(?![\\p{L}\\p{N}\\p{M}])",'giu');
 const identityKeys=new Set(['id','style_id','path','role','purpose','sha256','kind']);
 function redact(value){
  if(typeof value==='string')return value.replace(pattern,(match,lead,words)=>ids.has(words)?lead+'[deferred copy '+ids.get(words)+']':match);
  if(Array.isArray(value))return value.map(redact);
  if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,identityKeys.has(k)?v:redact(v)]));
  return value;
 }
 return redact;
}
function transparencyOf(file){try{const bytes=fs.readFileSync(file);if(bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))){let trns=false;for(let at=8;at<bytes.length;){const n=bytes.readUInt32BE(at);if(bytes.toString('ascii',at+4,at+8)==='tRNS')trns=true;at+=n+12;}if(trns)return null;if(bytes[25]===2||bytes[25]===0||bytes[25]===3)return false;const {rgba}=pixels(file);for(let i=3;i<rgba.length;i+=4)if(rgba[i]!==255)return true;return false;}return bytes[0]===255&&bytes[1]===216?false:null;}catch{return null;}}
export async function preparePoster(brief, {owner = process.cwd(), out, route = 'A', styles, references, history, layout_reference, finishing = 'native-type-1'} = {}) {
 checkBrief(brief);
 if (!out || fs.existsSync(out)) throw Error('Choose a new output directory.');
 const requestedBrief = brief;
 const mode = brief.task === 'original_art' ? 'painting' : brief.task;
 const packet = stylePacket(brief.style_id ?? 'brief', {file:styles, mode, variant:brief.art_direction?.recipe_variant});
 if (packet.status !== 'resolved') throw Error('Style ' + packet.status + ': ' + JSON.stringify(packet));
 const knowledge = styles ? 'local_style_pack' : 'included_style';
 const input = packet.input_contract, generation = packet.generation_contract, delivery = packet.delivery_contract;
 const recipe = Boolean(packet.variant);
 if (input.requires_source_image && !(brief.assets ?? []).some(a => ['subject','edit_target'].includes(a.role))) throw Error('This variant requires a supplied subject image.');
 if (input.requires_copy && !brief.copy.length) throw Error('This variant requires approved copy.');
 if (input.copy_policy === 'forbidden' && brief.copy.length) throw Error('This variant requires an empty copy list.');
 if ((brief.assets ?? []).length + Number(Boolean(layout_reference)) > 5) throw Error('Select at most five images, including any layout reference.');
 const sourceAssets=[];for(const a of brief.assets||[]){
  if(!['subject','edit_target','reference','supporting_insert'].includes(a.role)||!a.id||!a.path||sourceAssets.some(s=>s.id===a.id))throw Error('Explicit unique source image role/id/path required');
  if(a.purpose!==undefined&&(a.role!=='reference'||typeof a.purpose!=='string'||!/^[a-z][a-z0-9_]*$/.test(a.purpose)))throw Error('Reference purpose must be a stable lowercase identifier on a reference asset');
  const anchors=a.required_anchors??a.anchors??[];if(!Array.isArray(anchors)||anchors.some(v=>typeof v!=='string')||(a.required_anchors&&a.anchors&&JSON.stringify(a.required_anchors)!==JSON.stringify(a.anchors)))throw Error('Invalid or conflicting source anchors');
  const actual=ownedFile(owner,owner,a.path);if(a.observed!==true||!/^[a-f0-9]{64}$/.test(a.sha256||'')||sha(actual)!==a.sha256)throw Error('View current source image and bind its SHA before preparing');
  inspectImage(actual);
  if(a.preservation==='native_pixels')throw Error('Native-pixel preservation requires executable source-protected CreativePlan/DesignSpec; image instructions are not a pixel guarantee');
  sourceAssets.push({...a,required_anchors:anchors,actual});
 }
 sourceAssets.push(...selectReferences(brief,{manifest:references,history,available:5-sourceAssets.length-Number(Boolean(layout_reference)),existing:sourceAssets}));
 for (const purpose of input.required_reference_purposes ?? []) if(!sourceAssets.some(a=>a.role==='reference'&&a.purpose===purpose)) throw Error('Missing reference: '+purpose);
 let reference;if(layout_reference){const actual=path.resolve(owner,layout_reference.path);if(sha(actual)!==layout_reference.sha256)throw Error('Layout reference changed');inspectImage(actual);reference={id:'layout-reference',role:'layout_reference',path:actual,sha256:layout_reference.sha256};if(sourceAssets.some(a=>a.id===reference.id))throw Error('Reserved layout-reference ID.');}
 const imageBrief=structuredClone(brief);
 imageBrief.assets=sourceAssets.map((a,i)=>{const {actual,anchors,...fields}=structuredClone(a);return {...fields,path:'assets/source-'+(i+1)+path.extname(a.actual).toLowerCase(),observed:true,required_anchors:structuredClone(a.required_anchors)};});
 if(generation.defer_copy){
  imageBrief.copy=[];imageBrief.image_text={enabled:false};delete imageBrief.typography;delete imageBrief.reading_order;
  delete imageBrief.typography_relationship_plan;
  const context=deferredCopyContext(brief.copy);
  const copyIds=new Set(brief.copy.map(c=>'copy:'+c.id));
  for(const key of ['constraints','required_facts','critical_facts'])if(Array.isArray(imageBrief[key])){
   imageBrief[key]=imageBrief[key].filter(item=>!copyIds.has(item?.id)&&!['copy_display','copy_fact'].includes(item?.kind));
  }
  for(const key of ['description','audience','reading_context','style_goals','design_constraints','constraints','permissions','preservation','art_direction','interpretation_notes','required_facts','critical_facts','intent','facts'])if(imageBrief[key]!==undefined)imageBrief[key]=context(imageBrief[key]);
  imageBrief.description='Generate only the '+(generation.scope??'background')+' component without new visible text. Final design context, not a lettering instruction: '+imageBrief.description;
 }
 if(generation.component_format)imageBrief.format=structuredClone(generation.component_format);
 const execution=compileExecutionContract(packet,{brief:imageBrief});
 const stylePrompt=execution.prompt;
 let advice,retrieval;if(route==='D'){const {retrieveTaste,makeArtDirection}=await import('./taste.mjs');const refs=imageBrief.art_direction?.references??[];retrieval=retrieveTaste({brief:imageBrief,references:refs,tags:imageBrief.art_direction?.tags??[]});advice=makeArtDirection({brief:imageBrief,request:imageBrief,references:refs,preferences:imageBrief.art_direction?.preferences??[],retrieval,execution});}
 const typographyStyles=[packet.id];
 let result=compileArchitecture({brief:imageBrief,route,stylePacket:stylePrompt,layoutReference:reference,tasteAdvice:advice,knowledge,finishing,artifactContract:generation.artifact_type,typographyStyles});
 if(execution)result.execution_contract=execution;
 if(route==='D')result.controller={route:'D',retrieval,art_direction:advice,critique_state:'requires_actual_output_viewing',negotiation_state:'not_run',model_assessment_is_not_human_acceptance:true};
 if(recipe){
  const postprocessing_required=[...(generation.postprocessing_required??[]),...(delivery.postprocessing_required??[])];
  result.generation_contract={scope:generation.scope??(postprocessing_required.length?'layout_component':'complete_image'),...generation,format:imageBrief.format,copy:imageBrief.copy};
  result.final_artifact_contract={description:brief.description,format:brief.format,copy:brief.copy,recipe_id:packet.id,variant:packet.variant,delivery,postprocessing_required,postprocessing_status:postprocessing_required.length?'not_executed':'not_required_by_recipe',protected_pixels_status:'not_verified'};
 }
 const targets=sourceAssets.filter(a=>a.role==='edit_target'||brief.task==='photo_redraw'&&a.role==='subject').map(a=>({id:a.id,sha256:a.sha256,has_transparency:transparencyOf(a.actual)}));
 const inferred=targets.length&&targets.every(t=>t.has_transparency===targets[0].has_transparency)?targets[0].has_transparency:null;const transparent=brief.transparent_background??(targets.length?inferred:false);result.exposed_controls.transparent_background=transparent;result.transparency_record={requested:brief.transparent_background??null,effective:transparent,source_evidence:targets,scope:'Observed source alpha or explicit request; null requires a decision at actual execution.'};if(transparent===true)result.prompt+='\nPreserve a genuinely transparent background in the output alpha channel.';else if(brief.transparent_background===false)result.prompt+='\nUse an opaque output background as explicitly requested.';
 result.knowledge_record={style_id:packet.id,source:knowledge,pack_sha256:packet.provenance.pack_sha256,variant:packet.variant};
 // Actual subject/reference files are additional inputs, never hidden code layouts.
 fs.mkdirSync(path.dirname(path.resolve(out)),{recursive:true});fs.mkdirSync(out);try {
 const assetsDir=path.join(out,'assets');fs.mkdirSync(assetsDir,{recursive:true});
 const refs=[];for(let i=0;i<sourceAssets.length;i++){const a=sourceAssets[i],name=`source-${i+1}${path.extname(a.actual).toLowerCase()}`;fs.copyFileSync(a.actual,path.join(assetsDir,name));refs.push({id:a.id,path:'assets/'+name,role:a.role,...(a.purpose?{purpose:a.purpose}:{}),sha256:a.sha256,anchors:a.required_anchors||[],...(a.reference_observation?{observation:a.reference_observation}:{})});}
 if(reference){const name='layout-reference'+path.extname(reference.path).toLowerCase();fs.copyFileSync(reference.path,path.join(assetsDir,name));refs.push({...reference,path:'assets/'+name});}
 result.references=refs;if(sourceAssets.length)result.prompt+='\n\nInput image roles and required visible anchors:\n'+JSON.stringify(refs.filter(r=>r.id));
 if(brief.task==='photo_redraw')result.prompt+='\nRedraw the supplied subject within '+'the approved transformation scope'+' and explicit permissions; preserve protected identity, count, pose and composition anchors. New visible text follows the current generation copy whitelist; deferred final copy is not rendered in this component. Do not add unrelated subjects or objects.';
 if(recipe&&result.final_artifact_contract.postprocessing_required.length)result.prompt+='\nThis generated component alone does not satisfy the final delivery contract. Required source restoration, title layering or code composition is still unexecuted.';
 result.prompt_sha256=hashBytes(result.prompt);result.budget={max_generations:brief.max_generations??1,max_repairs:brief.max_repairs??1,spent_generations:0,actual_currency:null};
 const portableBrief=structuredClone(requestedBrief);portableBrief.assets=sourceAssets.map((a,i)=>{const {actual,anchors,...fields}=structuredClone(a);return {...fields,path:refs[i].path,observed:true,required_anchors:structuredClone(a.required_anchors)};});
 fs.writeFileSync(path.join(out,'brief.json'),JSON.stringify(portableBrief,null,2)+'\n');fs.writeFileSync(path.join(out,'image-job.json'),JSON.stringify(result,null,2)+'\n');fs.writeFileSync(path.join(out,'prompt.txt'),result.prompt+'\n');
 if(route==='D'){fs.writeFileSync(path.join(out,'retrieval.json'),JSON.stringify(retrieval,null,2)+'\n');fs.writeFileSync(path.join(out,'art-direction.json'),JSON.stringify(advice,null,2)+'\n');}
 if(execution)fs.writeFileSync(path.join(out,'execution-contract.json'),JSON.stringify(execution,null,2)+'\n');
 fs.writeFileSync(path.join(out,'review-required.json'),JSON.stringify({state:'not_viewed',actual_image:null,aesthetic_acceptance:'unreviewed',copy_acceptance:brief.copy.length?'unreviewed':'not_applicable',human_acceptance:'unreviewed',typographic_finishing:result.finishing.review_required,...(execution?{style_checks:execution.review_checks,execution_contract_sha256:execution.sha256}:{}),...(recipe?{postprocessing_required:result.final_artifact_contract.postprocessing_required,postprocessing_status:result.final_artifact_contract.postprocessing_status}:{}),checks:['subject and spatial relationships','style-specific evidence',...(brief.copy.length?['font design reason','copy by ID: wrong/missing/extra/order/damaged/unknown']:[]),'critical facts and source anchors','background transparency and dimensions','delivery type']},null,2)+'\n');
 return result;
 } catch (error) { fs.rmSync(out,{recursive:true,force:true}); throw error; }
}
export function importPosterImage(jobFile,imageFile,out){
 const job=read(jobFile);if(job.state!=='prepared_not_executed')throw Error('Expected a prepared image job');if(fs.existsSync(out))throw Error('Choose a new import directory');
 inspectImage(imageFile);const image=fs.readFileSync(imageFile);
 fs.mkdirSync(path.dirname(path.resolve(out)),{recursive:true});fs.mkdirSync(out);fs.copyFileSync(imageFile,path.join(out,'image'+path.extname(imageFile).toLowerCase()));
 const record={state:'imported_unreviewed',origin:'user_imported_file',job_id:job.id,image_sha256:hashBytes(image),prompt_sha256:job.prompt_sha256,native_tool_call_claimed:false,copy_acceptance:'unreviewed',human_acceptance:'unreviewed'};fs.writeFileSync(path.join(out,'import.json'),JSON.stringify(record,null,2)+'\n');return record;
}
