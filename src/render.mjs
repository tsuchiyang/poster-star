import fs from 'node:fs';
import path from 'node:path';
import {ROOT,SKILL,readJson,writeJson,fileHash,hash,canonical,ownedFile} from './project.mjs';
import {assertSpec} from './validate.mjs';
import {browserRender,browserPath} from './browser.mjs';
import {protectedPixelDifference} from './pixels.mjs';
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
const genericFamilies=new Set(['serif','sans-serif','monospace','cursive','fantasy','system-ui']);
const cssString=s=>genericFamilies.has(s)?s:'"'+s.replaceAll('\\','\\\\').replaceAll('"','\\"').replace(/[\r\n]/g,' ')+'"';
const n=v=>Number(v.toFixed(4));
function imageFilter(l){
 if(!l.ink_map&&!l.surface)return '';
 let body='';
 if(l.ink_map){const rgb=c=>[1,3,5].map(i=>parseInt(c.slice(i,i+2),16)/255),a=rgb(l.ink_map.shadow),b=rgb(l.ink_map.highlight);body+='<feColorMatrix type="matrix" values=".2126 .7152 .0722 0 0 .2126 .7152 .0722 0 0 .2126 .7152 .0722 0 0 0 0 0 1 0"/><feComponentTransfer result="mapped">'+['R','G','B'].map((c,i)=>`<feFunc${c} type="table" tableValues="${a[i]} ${b[i]}"/>`).join('')+'</feComponentTransfer>';}
 if(l.surface){const input=l.ink_map?'mapped':'SourceGraphic';body+=`<feTurbulence type="fractalNoise" baseFrequency=".72" numOctaves="1" seed="${l.surface.seed}" result="noise"/><feColorMatrix in="noise" type="matrix" values=".333 .333 .333 0 0 .333 .333 .333 0 0 .333 .333 .333 0 0 0 0 0 ${l.surface.strength} 0" result="softnoise"/><feComposite in="softnoise" in2="SourceAlpha" operator="in" result="maskednoise"/><feBlend in="${input}" in2="maskednoise" mode="multiply"/>`;}
 return `<filter id="fx-${l.id}" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">${body}</filter>`;
}
export function emitHTML(spec,assetPaths,{stage='prototype'}={}){
 const {width:W,height:H}=spec.format,copies=new Map(spec.copy.map(c=>[c.id,c])),layers=[...spec.composition.layers].sort((a,b)=>a.z-b.z),expected=[];
 const body=layers.map(l=>{
  const b=l.box,base=`left:${n(b.x)}px;top:${n(b.y)}px;width:${n(b.width)}px;height:${n(b.height)}px;z-index:${l.z};opacity:${l.opacity};transform:rotate(${l.rotation}deg);`;
  if(l.kind==='text'){
   const copy=copies.get(l.copy_id),i=expected.length;expected.push({id:copy.id,text:copy.text});
   if(stage==='guide')return `<div class="layer reservation" data-layer-id="${esc(l.id)}" style="${base}border:2px dashed #6c8d9c;background:rgba(238,233,219,.15)"></div>`;
   const lines=l.lines||[copy.text],text=lines.map(esc).join(l.lines?`<span class="joiner">${esc(l.line_joiner)}</span><br>`:'');
   const family=spec.typography_rendering.fonts[l.font_role];
   const fill=l.image_fill?`background-image:url('${assetPaths[l.image_fill]}');background-size:cover;background-position:center;color:transparent;background-clip:text;-webkit-background-clip:text;`:'';
   const stroke=l.stroke?`-webkit-text-stroke:${l.stroke.width}px ${l.stroke.color};paint-order:stroke fill;`:'';
   return `<div class="layer text" data-layer-id="${esc(l.id)}" data-copy-id="${esc(copy.id)}" style="${base}color:${l.color};font-family:${esc(cssString(family))};font-size:${l.font_size}px;font-weight:${l.weight};line-height:${l.line_height};letter-spacing:${l.letter_spacing}px;text-align:${l.align};${fill}${stroke}"><span id="glyph-${i}" class="glyph">${text}</span></div>`;
  }
  if(l.kind==='image'){
   const clip=l.clip?`clip-path:polygon(${l.clip.polygon.map(([x,y])=>`${x}% ${y}%`).join(',')});`:'';
   const fx=l.ink_map||l.surface?`filter:url('#fx-${l.id}');`:'';
   const mapped=(l.canvas_mapped?`position:absolute;left:${-b.x}px;top:${-b.y}px;width:${W}px;height:${H}px;object-fit:cover;`:`width:100%;height:100%;object-fit:${l.fit};object-position:${l.object_position};`)+fx;
   return `<div class="layer image" data-layer-id="${esc(l.id)}" style="${base}${clip}overflow:hidden"><img alt="" src="${assetPaths[l.asset_id]}" style="${mapped}"></div>`;
  }
  const stroke=l.stroke?`stroke="${l.stroke.color}" stroke-width="${l.stroke.width}"`:'';
  const shape=l.shape==='ellipse'?`<ellipse cx="50" cy="50" rx="50" ry="50" fill="${l.fill}" ${stroke}/>`:l.shape==='path'?`<path d="${esc(l.path)}" fill="${l.fill}" ${stroke}/>`:`<rect width="100" height="100" fill="${l.fill}" ${stroke}/>`;
  return `<svg class="layer" data-layer-id="${esc(l.id)}" aria-hidden="true" style="${base}" viewBox="0 0 100 100" preserveAspectRatio="none">${shape}</svg>`;
 }).join('\n');
 const filters=layers.filter(l=>l.kind==='image').map(imageFilter).join('');
 const html=`<!doctype html>\n<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; font-src 'self'; script-src 'none'; connect-src 'none'"><title>${esc(spec.id)}</title><style>*{box-sizing:border-box}html,body{margin:0;width:${W}px;height:${H}px;overflow:hidden}#poster{position:relative;width:${W}px;height:${H}px;overflow:hidden;background:${spec.composition.background};isolation:isolate}.layer{position:absolute;transform-origin:center}.text{white-space:nowrap}.glyph{display:block}.joiner{font-size:0}img{display:block}</style></head><body><main id="poster" aria-label="${esc(spec.visual_strategy.concept)}">\n${body}\n</main></body></html>\n`;
 const finalHTML=filters?html.replace('<main id="poster"',`<svg aria-hidden="true" width="0" height="0" style="position:absolute"><defs>${filters}</defs></svg><main id="poster"`):html;
 return {html:finalHTML,expected:stage==='guide'?[]:expected};
}
function overlap(a,b){return Math.min(a.x+a.width,b.x+b.width)>Math.max(a.x,b.x)+1&&Math.min(a.y+a.height,b.y+b.height)>Math.max(a.y,b.y)+1;}
function fontMatches(used,wanted){const normalize=s=>s.toLowerCase().replace(/[\s-]/g,'');return used.length>0&&(genericFamilies.has(wanted)||used.every(f=>normalize(f.familyName).startsWith(normalize(wanted))||normalize(f.postScriptName||'').startsWith(normalize(wanted))));}
export async function renderBundle(input,{request,owner=ROOT,scope=ROOT,out,stage='prototype',browser}={}){
 if(!['prototype','guide','final'].includes(stage))throw Error('Unknown render stage.');
 const checked=assertSpec(input,{request,owner,scope}),spec=checked.spec;
 if(fs.existsSync(out))throw Error('Render destination already exists; choose a new revision: '+out);
 fs.mkdirSync(path.join(out,'assets'),{recursive:true});
 const assetPaths={},assets=[];
 for(const a of spec.assets){const src=ownedFile(scope,owner,a.path),digest=fileHash(src),rel='assets/'+a.id+'-'+digest.slice(0,12)+path.extname(src).toLowerCase(),dest=path.resolve(out,rel);if(path.dirname(dest)!==path.resolve(out,'assets'))throw Error('Asset destination escapes its delivery assets folder.');fs.copyFileSync(src,dest);assetPaths[a.id]=rel;assets.push({id:a.id,path:rel,sha256:digest,bytes:fs.statSync(src).size,kind:a.kind,provenance:a.provenance});}
 const localSpec=structuredClone(spec);for(const a of localSpec.assets)a.path=assetPaths[a.id];
 const emitted=emitHTML(spec,assetPaths,{stage}),source=path.join(out,'poster.html'),preview=path.join(out,'preview.png');
 fs.writeFileSync(source,emitted.html);writeJson(path.join(out,'spec.json'),localSpec);writeJson(path.join(out,'request.json'),request);writeJson(path.join(out,'assets.manifest.json'),{schema_version:1,assets});
 const executable=browserPath(browser);if(!executable)throw Error('Edge/Chrome is required for actual rendering. Set AIGC_BROWSER.');
 const measured=await browserRender(executable,source,preview,{...spec.format,expected:emitted.expected});
 const issues=[],pixelChecks=[],textLayers=spec.composition.layers.filter(l=>l.kind==='text'),copyById=new Map(spec.copy.map(c=>[c.id,c]));
 for(const l of spec.composition.layers.filter(l=>l.kind==='image'&&l.preserve_source))try{const a=spec.assets.find(a=>a.id===l.asset_id),result=protectedPixelDifference(ownedFile(scope,owner,a.path),preview,{x:l.box.x,y:l.box.y});pixelChecks.push({layer_id:l.id,...result});if(!result.passed)issues.push('Protected source output pixels differ: '+l.id+' ('+result.different+'/'+result.compared+')');}catch(e){pixelChecks.push({layer_id:l.id,passed:false,error:e.message});issues.push('Protected source output check failed: '+l.id+': '+e.message);}
 const textChecks=measured.items.map(item=>{const l=textLayers.find(t=>t.copy_id===item.id),copy=copyById.get(item.id),font=spec.typography_rendering.fonts[l.font_role],font_ok=fontMatches(item.used_fonts,font);if(!item.exact)issues.push('Text differs: '+item.id);if(item.overflow)issues.push('Text overflows its box: '+item.id);if(!font_ok)issues.push('Font substitution or absent glyphs: '+item.id+' -> '+item.used_fonts.map(x=>x.familyName).join(','));
  if(copy.critical){if(item.covered_sample_ratio>0)issues.push('Protected fact is covered or cropped in the browser: '+item.id);for(const other of spec.composition.layers)if(other.id!==l.id&&other.z>=l.z&&other.opacity>0&&overlap(l.box,other.box))issues.push('Protected fact overlaps a peer/foreground layer: '+item.id+' / '+other.id);}
  return {...item,requested_font:font,font_ok,critical:copy.critical};});
 const bindings={source_sha256:fileHash(source),preview_sha256:fileHash(preview),spec_sha256:fileHash(path.join(out,'spec.json')),request_sha256:fileHash(path.join(out,'request.json')),assets_manifest_sha256:fileHash(path.join(out,'assets.manifest.json')),renderer_sha256:fileHash(path.join(ROOT,'src/render.mjs')),validator_sha256:fileHash(path.join(ROOT,'src/validate.mjs')),schema_sha256:fileHash(path.join(ROOT,'references/schemas/design-spec.schema.json'))};
 const report={schema_version:1,spec_id:spec.id,stage,passed:issues.length===0,issues,actual_browser_render:true,viewport:spec.format,text_check:stage==='guide'?'not-run-guide-only':'exact-dom-and-real-fonts',text_checks:textChecks,protected_source_checks:pixelChecks,bindings,font_authorization:'Uses locally installed system fonts without redistribution. Confirm deployment/use rights for your platform; no font license is implied by a rendered glyph.',visual_acceptance:'unreviewed',human_acceptance:'unreviewed'};
 writeJson(path.join(out,'render.report.json'),report);return report;
}
export function verifyBundle(folder,{scope=folder}={}){
 const report=readJson(path.join(folder,'render.report.json')),issues=[];
 const files={source_sha256:'poster.html',preview_sha256:'preview.png',spec_sha256:'spec.json',request_sha256:'request.json',assets_manifest_sha256:'assets.manifest.json'};
 for(const [key,file]of Object.entries(files))try{if(fileHash(ownedFile(scope,folder,file))!==report.bindings[key])issues.push('Changed bound file: '+file);}catch(e){issues.push(file+': '+e.message);}
 try{for(const a of readJson(path.join(folder,'assets.manifest.json')).assets){const file=ownedFile(scope,folder,a.path);if(fileHash(file)!==a.sha256||fs.statSync(file).size!==a.bytes)issues.push('Changed asset: '+a.path);}}catch(e){issues.push('Asset verification: '+e.message);}
 const request=readJson(path.join(folder,'request.json')),spec=readJson(path.join(folder,'spec.json'));if(report.stage==='direct-control'){if(spec.route!=='A-direct'||spec.editable!==false)issues.push('Flat control metadata differs.');}else try{assertSpec(spec,{request,owner:folder,scope});for(const l of spec.composition.layers.filter(l=>l.kind==='image'&&l.preserve_source)){const a=spec.assets.find(a=>a.id===l.asset_id),result=protectedPixelDifference(ownedFile(scope,folder,a.path),ownedFile(scope,folder,'preview.png'),{x:l.box.x,y:l.box.y});if(!result.passed)issues.push('Protected source pixel verification failed: '+l.id+' ('+result.different+'/'+result.compared+')');}}catch(e){issues.push(e.message);}
 return {passed:issues.length===0&&report.passed,issues,render_passed:report.passed,stage:report.stage,visual_acceptance:report.visual_acceptance,human_acceptance:report.human_acceptance};
}
