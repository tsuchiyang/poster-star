import fs from 'node:fs';
import path from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import {ROOT,readJson,canonical,hash,ownedFile} from './project.mjs';
import {pixels} from './pixels.mjs';
const ajv=new Ajv2020({allErrors:true,strict:true,useDefaults:false,coerceTypes:false});addFormats(ajv);
const schema=readJson(path.join(ROOT,'references/schemas/design-spec.schema.json')),validate=ajv.compile(schema);
export const verbs=new Set(['crop','overlap','mask','interrupt','bleed','anchor','frame','slice','distort','repeat','contrast','align','break-grid','occlude','interlock']);
export function validateSpec(input,{request,owner=ROOT,scope=ROOT,checkAssets=true}={}){
 const spec=structuredClone(input),errors=[];
 // JSON Schema defaults inside oneOf are annotations. Apply the selected layer's
 // defaults explicitly before validating; never coerce supplied values.
 for(const l of Array.isArray(spec?.composition?.layers)?spec.composition.layers:[]){
  if(!l||typeof l!=='object'||Array.isArray(l))continue;
  const defaults={rotation:0,opacity:1,allow_bleed:false,...(l.kind==='text'?{line_height:1.15,letter_spacing:0,align:'left',line_joiner:'',allow_occlusion:false}:{}),...(l.kind==='image'?{fit:'cover',object_position:'50% 50%',canvas_mapped:false}:{})};
  for(const [k,v] of Object.entries(defaults))if(l[k]===undefined)l[k]=v;
 }
 if(!validate(spec))return {passed:false,errors:validate.errors.map(e=>e.instancePath+' '+e.message),spec};
 if(!request)throw Error('An explicit source request is required.');
 if(spec.request_id!==request.id)errors.push('Request identity mismatch.');
 if(canonical(spec.format)!==canonical(request.format))errors.push('The request canvas was changed.');
 const [rw,rh]=spec.format.ratio.split(':').map(Number);if(spec.format.width*rh!==spec.format.height*rw)errors.push('Canvas does not match its declared ratio.');
 if(spec.format.width*spec.format.height>16_000_000)errors.push('Canvas exceeds the render budget.');
 const copies=new Map(),assets=new Map(),ids=new Set(),copyLayers=new Map();
 for(const c of spec.copy){if(copies.has(c.id))errors.push('Duplicate copy ID: '+c.id);copies.set(c.id,c);const source=request.copy.find(x=>x.id===c.id);if(!source||canonical(c)!==canonical(source))errors.push('Approved copy or protection flags changed: '+c.id);}
 for(const c of request.copy.filter(c=>c.required))if(!copies.has(c.id))errors.push('Missing approved copy: '+c.id);
 for(const a of spec.assets){if(assets.has(a.id))errors.push('Duplicate asset ID: '+a.id);assets.set(a.id,a);if(checkAssets)try{const file=ownedFile(scope,owner,a.path);if(path.extname(file).toLowerCase()==='.svg'){if(a.kind!=='code-placeholder')throw Error('Only generated code placeholders may use SVG assets.');const svg=fs.readFileSync(file,'utf8');if(/<(?:script|foreignObject|image|use|iframe)\b|\bon\w+\s*=|(?:href|src)\s*=|url\s*\(/i.test(svg))throw Error('Active/external SVG content is not supported.');}else if(!/\.(?:png|jpe?g|webp)$/i.test(file))throw Error('Expected a raster image.');}catch(e){errors.push(a.id+': '+e.message);}}
 for(const l of spec.composition.layers){
  if(ids.has(l.id))errors.push('Duplicate layer ID: '+l.id);ids.add(l.id);
  const b=l.box,bleed=l.allow_bleed?spec.validation.maximum_bleed:0;if(b.x < -bleed||b.y < -bleed||b.x+b.width>spec.format.width+bleed||b.y+b.height>spec.format.height+bleed)errors.push('Layer leaves permitted bounds: '+l.id);
  if(l.kind==='text'){
   const c=copies.get(l.copy_id);if(!c){errors.push('Unknown copy reference: '+l.id);continue;}
   copyLayers.set(c.id,(copyLayers.get(c.id)||0)+1);
   if(l.lines&&l.lines.join(l.line_joiner)!==c.text)errors.push('Line plan alters exact text: '+c.id);
   if(c.critical&&(l.allow_bleed||l.allow_occlusion||l.rotation!==0||l.opacity!==1||l.image_fill))errors.push('Protected facts cannot be cropped, obscured, transformed or image-filled: '+c.id);
   if(c.critical&&l.font_size<spec.validation.minimum_fact_font)errors.push('Fact type is below the specified minimum: '+c.id);
   const margin=spec.validation.safe_margin;
   if(c.critical&&(b.x<margin||b.y<margin||b.x+b.width>spec.format.width-margin||b.y+b.height>spec.format.height-margin))errors.push('Protected facts must stay inside the safe area: '+c.id);
   if(l.image_fill&&!assets.has(l.image_fill))errors.push('Unknown type-fill asset: '+l.image_fill);
  }
  if(l.kind==='image'&&!assets.has(l.asset_id))errors.push('Unknown image asset: '+l.asset_id);
  if(l.kind==='image'&&l.preserve_source){
   if(l.clip||l.ink_map||l.surface||l.rotation!==0||l.opacity!==1||l.canvas_mapped||l.allow_bleed)errors.push('Protected source cannot receive masking, effects, rotation, bleed or canvas remapping: '+l.id);
   if(!Number.isInteger(b.x)||!Number.isInteger(b.y)||b.x<0||b.y<0||b.x+b.width>spec.format.width||b.y+b.height>spec.format.height)errors.push('Protected source must retain uncropped integer placement: '+l.id);
   if(checkAssets&&assets.has(l.asset_id))try{const a=assets.get(l.asset_id),p=pixels(ownedFile(scope,owner,a.path));if(p.sha256!==l.preserve_source.sha256||b.width!==p.width||b.height!==p.height)errors.push('Protected source no longer matches native dimensions/hash: '+l.id);}catch(e){errors.push('Protected source: '+e.message);}
  }
  if(l.kind==='shape'&&l.shape==='path'&&(!l.path||!/^[MmZzLlHhVvCcSsQqTtAaEe\d+.,\s-]+$/.test(l.path)))errors.push('Invalid path geometry: '+l.id);
 }
 for(const c of spec.copy)if(copyLayers.get(c.id)!==1)errors.push('Each approved copy must appear in exactly one editable text layer: '+c.id);
 for(const a of spec.visual_strategy.actions)for(const id of a.targets)if(!ids.has(id))errors.push('Design action references a missing layer: '+id);
 for(const region of spec.image_generation.hard_regions)if(!ids.has(region.layer_id))errors.push('Image contract references a missing layer: '+region.layer_id);
 return {passed:errors.length===0,errors,spec,request_sha256:hash(canonical(request)),schema_version:schema.properties.schema_version.const};
}
export function assertSpec(spec,options){const r=validateSpec(spec,options);if(!r.passed)throw Error(r.errors.join('\n'));return r;}
