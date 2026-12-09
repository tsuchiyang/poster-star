import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {createRequire} from 'node:module';
import {prepareTypographicFinishing} from './typographic-finishing.mjs';
import {checkTypographyPlanSource,TEXT_CORRECTION_PRESERVE,TEXT_CORRECTION_GUIDANCE} from './typography-composition.mjs';
import {isProtectedCopy} from '../scripts/image-type.mjs';
const require=createRequire(import.meta.url),Ajv2020=require('ajv/dist/2020.js'),validateBriefShape=new Ajv2020({allErrors:true,strict:false}).compile(JSON.parse(fs.readFileSync(new URL('../references/architecture/brief.schema.json',import.meta.url),'utf8')));
export const ROUTES=['A','B','C','D'];
export const hashBytes=b=>crypto.createHash('sha256').update(b).digest('hex');
export function checkBrief(b){
 if(!b||typeof b.id!=='string'||!Array.isArray(b.copy)||!b.format||!b.description)throw Error('Brief requires id, description, copy and format');
 const supported=new Set(['id','task','description','style_id','format','copy','assets','facts','pilot','category','typography_challenge','must_not_invent','max_generations','max_repairs','intent','audience','reading_context','image_text','typography','typography_relationship_plan','reading_order','palette','style_goals','design_constraints','constraints','permissions','preservation','art_direction','interpretation_notes','required_facts','critical_facts','transparent_background']);
 for(const key of Object.keys(b))if(!supported.has(key))throw Error('Unknown brief field would be discarded: '+key);
 for(const key of ['max_generations','max_repairs'])if(b[key]!==undefined&&(!Number.isInteger(b[key])||b[key]<0||b[key]>100))throw Error('Invalid explicit generation/repair budget');
 if(!validateBriefShape(b))throw Error('Invalid brief shape: '+JSON.stringify(validateBriefShape.errors));
 if(!['poster','original_art','photo_redraw'].includes(b.task))throw Error('Unknown task');
 const {width:w,height:h,aspect_ratio:r}=b.format;if(!Number.isInteger(w)||!Number.isInteger(h)||w<100||h<100||w>12000||h>12000||!/^\d+:\d+$/.test(r))throw Error('Invalid canvas');
 const [a,z]=r.split(':').map(Number);if(!a||!z||Math.abs(w/h-a/z)>1e-9)throw Error('Canvas and aspect ratio disagree');
 const ids=new Set();for(const c of b.copy){if(!c.id||ids.has(c.id)||typeof c.text!=='string'||!c.text.trim())throw Error('Invalid/duplicate copy');ids.add(c.id);
  const source=c.source_text??c.source;if((c.permission==='locked'||c.locked===true)&&source!==undefined&&(typeof source!=='string'||source!==c.text))throw Error('Locked copy differs from approved source: '+c.id);
  if(c.lines!==undefined&&(!Array.isArray(c.lines)||c.lines.some(x=>typeof x!=='string')||c.lines.join(c.line_joiner??'')!==c.text))throw Error('Line plan changes approved copy: '+c.id);
 }
 if(b.image_text?.enabled===false&&b.copy.length)throw Error('No-text setting conflicts with approved visible copy');
 if(b.image_text?.enabled===true&&!b.copy.length)throw Error('Image text needs an approved visible copy list');
 for(const order of [b.reading_order,b.image_text?.reading_order,b.image_text?.protected_ids].filter(x=>x!==undefined)){if(!Array.isArray(order)||new Set(order).size!==order.length||order.some(x=>!ids.has(x)))throw Error('Reading/protection plan references unknown or duplicate copy IDs');}
 if(Array.isArray(b.image_text?.occlusion)){
  const conflict=b.image_text.occlusion.find(item=>isProtectedCopy(b.image_text,item?.text_id));
  if(conflict)throw Error('Protected copy cannot be occluded: '+conflict.text_id);
 }
 if(b.task==='photo_redraw'&&!(b.assets||[]).some(a=>a.role==='subject'||a.role==='edit_target'))throw Error('Photo redraw requires a real subject image');
 checkTypographyPlanSource(b);
 return b;
}
export function compileArchitecture({brief,route='A',stylePacket,layoutReference,tasteAdvice,candidate=1,knowledge='brief',finishing='native-type-1',artifactContract,typographyStyles=[]}){
 checkBrief(brief);if(!ROUTES.includes(route))throw Error('Unknown architecture');if(!Number.isInteger(candidate)||candidate<1||candidate>20)throw Error('Invalid candidate');
 if(['B','C'].includes(route)&&(!layoutReference?.path||!/^[a-f0-9]{64}$/.test(layoutReference.sha256||'')))throw Error('Code reference must be rendered and SHA-bound');
 if((route==='A'||route==='D')&&layoutReference)throw Error('Native/controller routes do not accept hidden code layouts');
 if(route==='D'&&!tasteAdvice)throw Error('D needs an explicit direction/retrieval packet');
 if(route!=='D'&&tasteAdvice)throw Error('Architecture contamination: taste advice is D-only');
 const hasCoordinates=value=>value&&typeof value==='object'&&Object.entries(value).some(([k,v])=>/^(x|y|left|top|grid_template|fixed_layout|coordinates)$/i.test(k)&&(typeof v==='number'||v&&typeof v==='object')||hasCoordinates(v));
 if(route==='D'&&hasCoordinates(tasteAdvice))throw Error('D cannot hide a coordinate layout in its direction');
 const sections=[`Create one complete ${brief.format.aspect_ratio} ${brief.task==='original_art'?'original artwork':brief.task==='photo_redraw'?'photo redraw':'poster'}.`,brief.description,`Art direction (${knowledge}):\n${JSON.stringify(stylePacket)}`];
 const design=Object.fromEntries(['audience','reading_context','image_text','typography','reading_order','palette','style_goals','design_constraints','constraints','permissions','preservation','art_direction'].filter(k=>brief[k]!==undefined).map(k=>[k,brief[k]]));
 if(Object.keys(design).length)sections.push('Task-specified design requirements; preserve the stated audience, language, font rationale, reading order, palette and protection scope:\n'+JSON.stringify(design));
 if(brief.intent||brief.interpretation_notes||brief.facts)sections.push('Approved intent, facts and interpretation notes:\n'+JSON.stringify({intent:brief.intent,facts:brief.facts,interpretation_notes:brief.interpretation_notes}));
 if(brief.required_facts||brief.critical_facts)sections.push('Approved protected facts, for correctness; the visible copy whitelist still controls what is printed:\n'+JSON.stringify({required_facts:brief.required_facts,critical_facts:brief.critical_facts}));
 const linePlans=brief.copy.filter(c=>c.lines).map(c=>({id:c.id,lines:c.lines,line_joiner:c.line_joiner??''}));if(linePlans.length)sections.push('Approved line-break plan; preserve every character and word-space:\n'+JSON.stringify(linePlans));
 if(brief.copy.length)sections.push('Render exactly these visible text strings, each once. No additional visible words, mock credits, dates, brands, logos, labels or tiny decorative text:\n'+brief.copy.map(c=>JSON.stringify(c.text)).join('\n'));
 else sections.push(brief.task==='photo_redraw'?'Do not add new visible text. Preserve existing source lettering only where explicitly required by the approved source anchors.':'No visible text.');
 sections.push('Do not invent: '+(brief.must_not_invent||[]).join('、')+'.'+(brief.facts?.synthetic===true||brief.facts?.real_event===false?' This is a fictional design study, not a real event announcement.':''));
 if(route==='B')sections.push('The supplied image is a CODE-RENDERED LAYOUT REFERENCE, not subject art or a style exemplar. Respect its main region positions, area proportions, title placement, reading order and fixed alignment. Replace labeled placeholder shapes with a genuinely finished subject/typography scene. Do not reproduce the placeholder labels or wireframe strokes. Generate the entire finished poster within this prescribed layout.');
 if(route==='C')sections.push('The supplied image is a SOFT RELATIONSHIP REFERENCE only. It proposes emphasis, breathing space and a link between subject and title, not coordinates or fixed proportions. You may completely rearrange positions, overlaps, scale and the reading path to make a stronger coherent poster. Do not reproduce its labels or wireframe. Image retains composition authority.');
 if(route==='D')sections.push('Optional art-direction reasoning; retain full composition authority. This is not a fixed layout or automatic font mapping:\n'+JSON.stringify(tasteAdvice));
 if(route==='A')sections.push('Compose the whole image freely from the brief and style knowledge.');
 const typeFinish=prepareTypographicFinishing(brief,{mode:finishing,route,styleIds:typographyStyles});if(typeFinish.prompt)sections.push(typeFinish.prompt);
 sections.push(brief.copy.length?'Keep essential characters legible. Choose typography for this audience and visual language. Make one coherent finished image, not a presentation board, browser screenshot, contact sheet, mockup or explanatory diagram.':brief.task==='photo_redraw'?'Make one coherent source-based redraw. Do not add poster titles, new labels, signatures or credits. Do not erase explicitly protected source lettering because no new poster copy was requested.':'Make one coherent finished artwork. No visible words, letters, numbers, signatures, titles, labels, credits or poster information. Do not add a presentation board, browser screenshot, contact sheet or mockup.');
 return {schema_version:1,id:`${brief.id}-${route}-${candidate}`,route,brief_id:brief.id,candidate,knowledge,finishing:{mode:typeFinish.mode,applicable:typeFinish.applicable,copy_layers:typeFinish.copy_layers,review_required:typeFinish.review_required},...(typeFinish.relationship_plan?{typography_relationship_plan:typeFinish.relationship_plan}:{}),state:'prepared_not_executed',prompt:sections.join('\n\n'),references:layoutReference?[layoutReference]:[],hard_constraints:{format:brief.format,copy:brief.copy,forbidden_facts:brief.must_not_invent||[]},composition_owner:route==='B'?'code_experimental_treatment':'image',exposed_controls:{tool:null,tool_selection:'current_host_at_execution',transparent_background:brief.transparent_background??(brief.task==='photo_redraw'?null:false),model_version:null,seed:null},evidence_note:'Prepared prompt only; not an image-generation receipt.'};
}
export function scoreSummary(records){
 const routes=Object.fromEntries(ROUTES.map(r=>[r,{candidates:0,observed:0,axes:{},constraint_failures:0}]));
 for(const r of records){if(!ROUTES.includes(r.route))throw Error('Unknown route');let out=routes[r.route];out.candidates++;if(!r.observed)continue;out.observed++;for(const [k,v] of Object.entries(r.aesthetic||{})){if(v===null)continue;if(typeof v!=='number'||v<1||v>5)throw Error('Scores must be 1–5 or null');(out.axes[k]??=[]).push(v);}if(Object.values(r.constraints||{}).some(v=>v==='fail'))out.constraint_failures++;}
 for(const out of Object.values(routes))for(const [k,v] of Object.entries(out.axes))out.axes[k]={n:v.length,mean:v.reduce((a,b)=>a+b,0)/v.length};
 return {routes,automatic_winner:null,reason:'Aesthetic, constraint and cost evidence stay separate. Means on ordinal model scores are descriptive, not proof of a human preference advantage.'};
}
export function planCodeRepair({image,issue,region,repair,copy,permissions={}}){
 if(!image?.sha256||!issue?.evidence)throw Error('Repair requires a hash-bound viewed target and observed defect');
 if(!permissions.local_code_repair||!region||!region.empty_or_replaceable||!region.measured)throw Error('No measured, authorized replaceable region for deterministic repair');
 if(!['exact_text','exact_canvas','native_asset'].includes(repair))throw Error('Code cannot certify subjective aesthetic repair');
 if(repair==='exact_text'&&(!copy?.text||!copy.critical))throw Error('Text repair must bind approved critical copy');
 return {state:'prepared_not_executed',target:image,issue,region,repair,copy:copy||null,...(repair==='exact_text'?{preserve:[...TEXT_CORRECTION_PRESERVE],correction_guidance:TEXT_CORRECTION_GUIDANCE}:{}),scope:'Use existing executable DesignSpec/render pipeline; verify pixel/text/overflow evidence after rendering. Keep original. A plan is not a completed repair.'};
}
