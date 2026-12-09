import fs from 'node:fs';
import path from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import {ROOT,readJson,hash,canonical,ownedFile,fileHash} from './project.mjs';
import {assertSpec} from './validate.mjs';
import {pixels} from './pixels.mjs';
const overlap=(a,b)=>Math.max(0,Math.min(a.x+a.width,b.x+b.width)-Math.max(a.x,b.x))*Math.max(0,Math.min(a.y+a.height,b.y+b.height)-Math.max(a.y,b.y));
const q=(v,message)=>{if(!v)throw Error(message);};
export function loadRegistry(){return readJson(path.join(ROOT,'references/composition-grammar/registry.json'));}
export function resolveAction(id){const r=loadRegistry(),found=r.actions.find(a=>a.id===id||a.aliases.includes(id));if(!found)throw Error('Unknown Composition Grammar action: '+id);return found;}
export function compileGrammar(document,{request,owner=ROOT,scope=ROOT}={}){
 const ajv=new Ajv2020({strict:true,allErrors:true});ajv.addSchema(readJson(path.join(ROOT,'references/schemas/design-spec.schema.json')));
 const validate=ajv.compile(readJson(path.join(ROOT,'references/design-spec/schema.json')));q(validate(document),'Invalid Grammar DesignSpec: '+JSON.stringify(validate.errors));
 const spec=structuredClone(document.design),logs=[],protectedCopies=new Set(spec.copy.filter(c=>c.critical).map(c=>c.id));
 const layer=id=>{const l=spec.composition.layers.find(l=>l.id===id);q(l,'Missing operation target: '+id);return l;};
 const movable=l=>q(l.kind!=='text'||!protectedCopies.has(l.copy_id),'Protected factual text cannot receive expressive geometry: '+l.id);
 const checkBox=b=>q(b&&['x','y','width','height'].every(k=>typeof b[k]==='number'&&Number.isFinite(b[k]))&&b.width>0&&b.height>0,'Invalid operation box.');
 for(const op of document.operations){
  const card=resolveAction(op.action);q(card.status==='tested'||card.status==='reviewed','Action is not available for execution: '+card.id);
  const p=op.parameters,targets=op.targets.map(layer),t=targets[0];q(targets.length===card.target_count,'Unexpected target count: '+card.id);
  const validator=ajv.compile(card.parameters);q(validator(p),'Invalid '+card.id+' parameters: '+JSON.stringify(validator.errors));
  const before=hash(canonical(spec));
  if(card.id==='subject.crop'){q(t.kind==='image','Crop requires an image.');checkBox(p.box);t.box=p.box;t.fit='cover';t.object_position=p.position;}
  else if(card.id==='subject.enlarge'){movable(t);const b=t.box,w=b.width*p.factor,h=b.height*p.factor;t.box={x:b.x+(b.width-w)*p.anchor_x,y:b.y+(b.height-h)*p.anchor_y,width:w,height:h};t.allow_bleed=p.allow_bleed;if(t.kind==='text'){t.font_size*=p.factor;if(t.letter_spacing!==undefined)t.letter_spacing*=p.factor;if(t.stroke)t.stroke.width*=p.factor;}}
  else if(card.id==='spatial.overlap'){movable(t);checkBox(p.box);t.box=p.box;q(overlap(t.box,targets[1].box)>0,'Declared overlap has no actual intersection.');}
  else if(card.id==='spatial.occlude'){movable(targets[1]);q(overlap(t.box,targets[1].box)>0,'Occlusion requires intersecting boxes.');t.z=Math.max(t.z,targets[1].z+1);q(t.z<=200,'Occlusion exceeds layer budget.');}
  else if(card.id==='spatial.bleed'){movable(t);checkBox(p.box);t.box=p.box;t.allow_bleed=true;const b=t.box;q(b.x<0||b.y<0||b.x+b.width>spec.format.width||b.y+b.height>spec.format.height,'Bleed must actually reach beyond a canvas edge.');}
  else if(card.id==='type.type_as_mass'){q(t.kind==='text','Type mass needs a text layer.');movable(t);t.font_size=p.font_size;t.weight=p.weight;checkBox(p.box);t.box=p.box;}
  else if(card.id==='type.type_behind_subject'){q(t.kind==='text'&&targets[1].kind==='image','Type-behind needs display text plus image.');movable(t);q(overlap(t.box,targets[1].box)>0,'Type and subject must intersect.');t.z=targets[1].z-1;t.allow_occlusion=true;}
  else if(card.id==='image.partial_mask'){q(t.kind==='image','Partial masks need image targets.');t.clip={polygon:p.polygon};}
  else if(card.id==='image.duotone'){q(t.kind==='image','Ink mapping needs an image.');q(!t.preserve_source,'Duotone conflicts with protected original pixels.');t.ink_map={shadow:p.shadow,highlight:p.highlight};}
  else if(card.id==='material.surface_zones'){q(t.kind==='image','Surface zones require an image region.');q(!t.preserve_source,'Surface changes conflict with protected source.');t.surface={kind:'grain',strength:p.strength,seed:p.seed,reason:p.reason};}
  else if(card.id==='structures.controlled_void'){checkBox(p.region);q(p.region.x>=0&&p.region.y>=0&&p.region.x+p.region.width<=spec.format.width&&p.region.y+p.region.height<=spec.format.height,'Quiet region must lie inside the actual canvas.');const a=p.region.width*p.region.height;for(const l of targets)q(overlap(l.box,p.region)/a<=p.maximum_coverage,'A focal layer invades the declared quiet region: '+l.id);}
  else if(card.id==='structures.split_field'){q(targets.every(l=>l.kind==='image'||l.kind==='shape'),'Split field targets must be visual regions.');const W=spec.format.width,H=spec.format.height;if(p.axis==='vertical'){t.box={x:0,y:0,width:W*p.split-p.gutter/2,height:H};targets[1].box={x:W*p.split+p.gutter/2,y:0,width:W*(1-p.split)-p.gutter/2,height:H};}else{t.box={x:0,y:0,width:W,height:H*p.split-p.gutter/2};targets[1].box={x:0,y:H*p.split+p.gutter/2,width:W,height:H*(1-p.split)-p.gutter/2};}}
  else if(card.id==='type.seam_bridge'){q(t.kind==='text','Seam bridge needs text.');movable(t);checkBox(p.box);t.box=p.box;if(p.axis==='vertical')q(t.box.x<p.seam&&t.box.x+t.box.width>p.seam,'Text does not cross the vertical seam.');else q(t.box.y<p.seam&&t.box.y+t.box.height>p.seam,'Text does not cross the horizontal seam.');}
  else if(card.id==='image.protected_source_composite'){q(t.kind==='image','Pixel protection requires an image.');const asset=spec.assets.find(a=>a.id===t.asset_id),file=ownedFile(scope,owner,asset.path),px=pixels(file);q(fileHash(file)===p.source_sha256,'Protected source hash mismatch.');q(t.box.width===px.width&&t.box.height===px.height&&Number.isInteger(t.box.x)&&Number.isInteger(t.box.y),'This implementation supports native integer-translation source protection only.');q(!t.ink_map&&!t.surface&&!t.clip&&!t.rotation&&!t.canvas_mapped&&(t.opacity===undefined||t.opacity===1),'Pixel protection conflicts with image transformations.');t.preserve_source={sha256:p.source_sha256,mode:'native-opaque-interior'};}
  else throw Error('No independently implemented handler: '+card.id);
  logs.push({action:card.id,targets:op.targets,reason:op.reason,changed_spec:before!==hash(canonical(spec)),source_method_ids:card.source_method_ids,status:card.status});
 }
 const checked=assertSpec(spec,{request,owner,scope});return {spec:checked.spec,trace:logs,request_sha256:checked.request_sha256,grammar_version:loadRegistry().version};
}
