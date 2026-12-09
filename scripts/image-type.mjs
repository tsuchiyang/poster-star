import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {loadDesignResearch,selectDesignRules} from './design-research.mjs';
import {inspectImage,imageBindingErrors} from './image-file.mjs';
import {checkBrief} from '../src/architecture.mjs';
import {readBriefFile,readReviewFile} from './input-paths.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const nonempty=x=>typeof x==='string'&&x.trim().length>0;
const strings=x=>Array.isArray(x)&&x.length>0&&x.every(nonempty);
const statuses=['pass','fail','uncertain','not-run'];
export const loadTypeTechniques=()=>JSON.parse(fs.readFileSync(path.join(root,'references/type-techniques.json'),'utf8')).techniques;
export const hasDesignedText=b=>b.image_text?.enabled===true;
export const hasImageCopy=b=>(b.task==='poster' || b.mode==='poster' || hasDesignedText(b) || b.copy?.length>0);
export const isProtectedCopy=(imageText,id)=>Array.isArray(imageText?.protected_ids)&&imageText.protected_ids.includes(id);
export function inspectChineseLinePlan(c){
  if(!Array.isArray(c.lines)||!c.lines.every(x=>typeof x==='string')||!/\p{Script=Han}/u.test(c.text||''))return [];
  const warnings=[];
  c.lines.forEach((line,index)=>{
    const chars=Array.from(line),first=chars[0],last=chars.at(-1);
    if(first&&'，。！？；：、）》】」』〕〉”’'.includes(first))warnings.push({id:c.id,line:index+1,kind:'line-start',character:first});
    if(last&&'（《【「『〔〈“‘'.includes(last))warnings.push({id:c.id,line:index+1,kind:'line-end',character:last});
  });
  return warnings;
}
export const selectTypeResearch=b=>hasDesignedText(b)?selectDesignRules({techniques:b.image_text.techniques,needs:b.image_text.design_goals||[],ruleIds:b.image_text.design_rules,limit:3}):undefined;
export function isViewableImage(file){
  try{inspectImage(file);return true;}catch{return false;}
}
export function validateTypeTechniques(){
  const techniques=loadTypeTechniques(),errors=[],ids=new Set();
  for(const t of techniques){
    if(!nonempty(t.id)||ids.has(t.id))errors.push('Technique ID missing or duplicate: '+t.id);
    ids.add(t.id);
    for(const k of ['name','when','apply','check','risk'])if(!nonempty(t[k]))errors.push(t.id+': missing '+k);
  }
  return {passed:!errors.length,techniques:techniques.length,errors,scope:'Registry structure only; techniques are not art movements or tested native tool capabilities.'};
}
export function validateImageText(b){
  const errors=[],warnings=[],t=b.image_text;
  if(t!==undefined&&(!t||typeof t!=='object'||Array.isArray(t)||typeof t.enabled!=='boolean'))errors.push('image_text needs an explicit boolean enabled.');
  if(!hasImageCopy(b)){
    if(b.copy!==undefined)errors.push('Painting copy requires image_text.enabled=true; otherwise the painting stays text-free.');
    return {passed:!errors.length,errors,warnings};
  }
  if(!Array.isArray(b.copy)||!b.copy.length)errors.push(b.mode==='poster'?'poster needs a closed copy list':'Designed image text needs a closed copy list');
  const ids=new Set();
  for(const c of Array.isArray(b.copy)?b.copy:[]){
    if(!c||typeof c!=='object'){errors.push('Invalid copy item.');continue;}
    if(!nonempty(c.id)||ids.has(c.id))errors.push('copy ID missing or duplicate');ids.add(c.id);
    if(!nonempty(c.source)||!nonempty(c.text))errors.push('copy needs source and final text '+c.id);
    if(!['locked','editable'].includes(c.permission))errors.push('invalid copy permission '+c.id);
    if(c.source!==c.text&&(c.permission!=='editable'||!nonempty(c.authorization)))errors.push('unauthorized copy change '+c.id);
    if(!nonempty(c.level))errors.push('copy level missing '+c.id);
    if(c.lines!==undefined){
      if(!strings(c.lines)||c.lines.some(s=>/[\r\n]/.test(s))||typeof c.line_joiner!=='string'||/[\r\n]/.test(c.line_joiner)||c.lines.join(c.line_joiner)!==c.text)errors.push('Line plan must reconstruct exact text, including spaces and punctuation: '+c.id);
      else warnings.push(...inspectChineseLinePlan(c).map(x=>'Review Chinese '+x.kind+' punctuation in '+x.id+', line '+x.line+': '+x.character+'; reflow without deleting or changing the source.'));
    }else if(c.line_joiner!==undefined)errors.push('line_joiner requires lines: '+c.id);
  }
  if(hasDesignedText(b)){
    for(const k of ['font_direction','composition'])if(!nonempty(t[k]))errors.push('Designed text needs '+k);
    if(!strings(t.layer_order)||t.layer_order.length<2||new Set(t.layer_order).size!==t.layer_order.length)errors.push('Designed text needs a distinct back-to-front layer_order.');
    const registry=new Set(loadTypeTechniques().map(x=>x.id));
    if(!strings(t.techniques)||new Set(t.techniques).size!==t.techniques.length||t.techniques.some(x=>!registry.has(x)))errors.push('Select distinct, registered image_text.techniques.');
    if(t.techniques?.length>4)warnings.push('Many techniques selected: establish one dominant relation and remove effects that do not serve it.');
    if(t.design_goals!==undefined&&(!Array.isArray(t.design_goals)||!t.design_goals.every(nonempty)))errors.push('design_goals must be a string array.');
    if(t.design_rules!==undefined){
      const ruleIds=new Set(loadDesignResearch().rules.map(r=>r.id));
      if(!Array.isArray(t.design_rules)||new Set(t.design_rules).size!==t.design_rules.length||t.design_rules.some(id=>!ruleIds.has(id)))errors.push('design_rules must contain distinct known research rule IDs.');
      if(t.design_rules?.length>4)warnings.push('Select only research rules that change this composition; do not paste the full library into its prompt.');
    }
    if(!strings(t.reading_order)||new Set(t.reading_order).size!==t.reading_order.length||t.reading_order.length!==ids.size||t.reading_order.some(x=>!ids.has(x)))errors.push('reading_order must cover each copy ID exactly once.');
    if(t.protected_ids!==undefined&&(!Array.isArray(t.protected_ids)||new Set(t.protected_ids).size!==t.protected_ids.length||t.protected_ids.some(x=>!ids.has(x))))errors.push('Invalid protected_ids.');
    if(t.occlusion!==undefined&&!Array.isArray(t.occlusion))errors.push('occlusion must be an array.');
    const covered=new Set();
    for(const o of Array.isArray(t.occlusion)?t.occlusion:[]){
      if(!o||!ids.has(o.text_id)||covered.has(o.text_id)||!nonempty(o.by)||!nonempty(o.rule))errors.push('Occlusion needs a unique copy ID, occluding subject and a readable-glyph rule.');
      else if(isProtectedCopy(t,o.text_id))errors.push('Protected copy cannot be occluded: '+o.text_id);
      covered.add(o?.text_id);
    }
  }
  return {passed:!errors.length,errors,warnings};
}
export function copyPrompt(b){
  const copy=(b.copy||[]).map(({id,text,level})=>({id,text,level}));
  const lines=['以下JSON是完整且唯一的上屏文字；逐字渲染text值。ID、level、说明、风格名、示例、JSON标点和区块边界不上屏。不补口号、编号、品牌、假字、签名或水印，不改数字、标点、空格和限定词。','COPY_JSON_START',JSON.stringify(copy,null,2),'COPY_JSON_END'];
  const planned=b.copy.filter(c=>c.lines);
  if(planned.length)lines.push('以下仅为断行指令，ID、分隔符和说明不上屏；断行不删字、不加字：',...planned.map(c=>c.id+' → '+JSON.stringify(c.lines)+'；原阅读连接符='+JSON.stringify(c.line_joiner)));
  return lines;
}
// Both native compilers use the same scoped projection of selected type knowledge.
export function typeKnowledgePrompt(techniques, selection){
  const registry=techniques.length?loadTypeTechniques():[];
  const lines=[];
  for(const id of techniques){
    const technique=registry.find(t=>t.id===id);
    if(technique)lines.push('技法 '+technique.name+'：'+technique.apply+' 适用条件与误用边界：'+technique.risk+' 重点核查：'+technique.check);
  }
  for(const rule of selection.rules)lines.push('来源启发的本次决策（遵守简报优先级，不上屏）：'+rule.title+'；'+rule.apply+' 适用条件与误用边界：'+rule.avoid+' 核查：'+rule.check);
  return lines;
}
export function typeDesignPrompt(b){
  if(!hasDesignedText(b))return [];
  const t=b.image_text;
  const lines=['图内文字参与成图：'+t.composition,'字形与中西文字体分工：'+t.font_direction,'阅读顺序（仅ID定位，不上屏）：'+t.reading_order.join(' → '),'画面前后顺序（设计意图，并非宿主真实图层参数）：'+t.layer_order.join(' → ')];
  lines.push(...typeKnowledgePrompt(t.techniques,selectTypeResearch(b)));
  lines.push('默认保护所有文字的完整辨识；只有下列明确条目允许有限遮挡。关键字形、正文、数字和标点不靠上下文猜；材质、半调和破损不得伪造或吞掉笔画。');
  if(t.protected_ids?.length)lines.push('完整保护、不裁切不遮挡的文字ID：'+t.protected_ids.join('、'));
  for(const o of t.occlusion||[])lines.push('有限穿插 '+o.text_id+'：由'+o.by+'遮挡；'+o.rule);
  lines.push('先让字与图的尺度、方向、色块和遮挡形成关系，再添加局部印刷或材质；不用假微字、假数据或无意义标签填密度。参考的手机界面、项目文字与事实不迁入。');
  return lines;
}
// Unicode code-point edit distance. No case folding, NFKC, punctuation or space cleanup.
export function compareText(expected,observed){
  const a=Array.from(expected),b=Array.from(observed),dp=Array.from({length:a.length+1},()=>new Uint32Array(b.length+1));
  for(let i=0;i<=a.length;i++)dp[i][0]=i;
  for(let j=0;j<=b.length;j++)dp[0][j]=j;
  for(let i=1;i<=a.length;i++)for(let j=1;j<=b.length;j++)dp[i][j]=Math.min(dp[i-1][j]+1,dp[i][j-1]+1,dp[i-1][j-1]+(a[i-1]===b[j-1]?0:1));
  const changes=[];let i=a.length,j=b.length;
  while(i||j){
    if(i&&j&&a[i-1]===b[j-1]&&dp[i][j]===dp[i-1][j-1]){i--;j--;continue;}
    if(i&&j&&dp[i][j]===dp[i-1][j-1]+1){changes.push({kind:'wrong',expected:a[i-1],observed:b[j-1],expected_index:i-1,observed_index:j-1});i--;j--;}
    else if(i&&dp[i][j]===dp[i-1][j]+1){changes.push({kind:'missing',expected:a[i-1],observed:'',expected_index:i-1,observed_index:j});i--;}
    else{changes.push({kind:'extra',expected:'',observed:b[j-1],expected_index:i,observed_index:j-1});j--;}
  }
  return {matches:!changes.length,changes:changes.reverse(),indices:'zero-based Unicode code points; alternative alignments can exist'};
}
function logicalText(c,observed){
  // Only the explicitly approved line plan can explain layout line breaks.
  if(Array.isArray(c.lines)&&c.lines.every(x=>typeof x==='string')&&typeof c.line_joiner==='string'&&[c.lines.join('\n'),c.lines.join('\r\n')].includes(observed))return c.lines.join(c.line_joiner);
  return observed;
}
export function auditImageText(b,r){
  if(b.task)checkBrief(b);
  const v=b.task ? {errors:[],warnings:[]} : validateImageText(b),errors=[...v.errors],items=[],expected=new Map((Array.isArray(b.copy)?b.copy:[]).filter(c=>c&&typeof c==='object').map(c=>[c.id,c]));
  if(!hasImageCopy(b))errors.push('No image-copy contract to audit.');
  if(!r||typeof r!=='object')r={};
  const binding=imageBindingErrors(r);
  errors.push(...binding.errors);
  if(r.viewed!==true||!nonempty(r.view_record))errors.push('Actual image viewing evidence is required.');
  if(!['model-visual','human','ocr'].includes(r.method))errors.push('State the actual transcription method.');
  if(r.method==='ocr'&&!nonempty(r.ocr_record))errors.push('OCR method needs an actual tool/output record; this script does not run OCR.');
  if(!Array.isArray(r.items))errors.push('Provide observed items for every copy ID.');
  const seen=new Set();
  for(const o of Array.isArray(r.items)?r.items:[]){
    if(!o||!expected.has(o.id)||seen.has(o.id)){errors.push('Unknown or duplicate observed copy ID: '+o?.id);continue;}
    seen.add(o.id);
    if(!['clear','uncertain','unreadable'].includes(o.legibility)||typeof o.observed_text!=='string'||!nonempty(o.position))errors.push('Observed copy needs literal transcription, position and legibility: '+o.id);
    const c=expected.get(o.id),diff=compareText(typeof c.text==='string'?c.text:'',logicalText(c,typeof o.observed_text==='string'?o.observed_text:''));
    items.push({id:o.id,expected:c.text,observed:o.observed_text,legibility:o.legibility,position:o.position,status:o.legibility!=='clear'?'uncertain':diff.matches?'pass':'fail',...diff});
  }
  for(const id of expected.keys())if(!seen.has(id))errors.push('Missing observed copy ID: '+id+'; record absent text explicitly rather than skipping it.');
  if(!Array.isArray(r.extra_text))errors.push('Explicitly record extra_text, including an empty array if none was found.');
  for(const x of Array.isArray(r.extra_text)?r.extra_text:[])if(!x||!nonempty(x.text)||!nonempty(x.position))errors.push('Extra text needs its actual text and position.');
  const d=r.design_review;
  if(d){
    if(!statuses.includes(d.status))errors.push('Invalid design_review status.');
    if(d.status==='pass')for(const k of ['hierarchy','integration','glyphs','thumbnail','technique_coherence'])if(!nonempty(d[k]))errors.push('Design pass needs an actual observation for '+k);
  }
  const content=errors.length?'invalid':r.extra_text.length||items.some(x=>x.status==='fail')?'fail':items.some(x=>x.status==='uncertain')?'uncertain':'pass';
  const design=d?.status||'not-run';
  const complete=!errors.length&&content==='pass'&&(!hasDesignedText(b)||design==='pass');
  return {declaration_valid:!errors.length,review_record_complete:complete,errors,warnings:v.warnings,artifact:binding.artifact,items,extra_text:r.extra_text||[],content_status:content,design_status:design,ready_to_deliver:complete?null:false,visual_verification:'requires-host-or-human-inspection',scope:'Decodes and binds the current image, then compares supplied transcriptions. A complete record does not certify actual glyphs or aesthetics. ready_to_deliver is intentionally null for a complete record; final visual judgment belongs to the executor and user.'};
}
function main(){
  const [command,...args]=process.argv.slice(2);
  let result;
  if(command==='compile'&&args.length===1)result=copyPrompt(readBriefFile(args[0]));
  else if(command==='validate')result=validateTypeTechniques();
  else if(command==='list')result=loadTypeTechniques();
  else if(command==='check'&&args.length===2){result=auditImageText(readBriefFile(args[0]),readReviewFile(args[1]));if(!result.review_record_complete)process.exitCode=1;}
  else throw Error('Usage: image-type.mjs compile BRIEF.json | validate | list | check BRIEF.json REVIEW.json');
  console.log(JSON.stringify(result,null,2));
  if(result.passed===false)process.exitCode=1;
}
if(process.argv[1]&&pathToFileURL(fs.realpathSync(process.argv[1])).href===import.meta.url){try{main();}catch(e){console.error(e.message);process.exitCode=1;}}
