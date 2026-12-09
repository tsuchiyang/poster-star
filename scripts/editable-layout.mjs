import fs from 'node:fs';
import path from 'node:path';
import {validateImageText} from './image-type.mjs';
import {inspectImage} from './image-file.mjs';
import {browserPath,browserRender} from './browser-render.mjs';
import {digest} from './editable-assets.mjs';
const escape=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const finite=(v,min,max,label)=>{if(!Number.isFinite(v)||v<min||v>max)throw Error('Invalid '+label);return v;};
const color=v=>{if(!/^#(?:[\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/i.test(v))throw Error('Use hexadecimal colors.');return v;};
const family=v=>{v=String(v);if(/[<>{};:\n\r\\]/.test(v))throw Error('Invalid font family.');return v;};
const svgPath=v=>{if(typeof v!=='string'||!v.trim()||!/^[MmZzLlHhVvCcSsQqTtAaEe\d+.,\s-]+$/.test(v))throw Error('Use explicit SVG path geometry.');return v;};
const blend=v=>{if(!['normal','multiply','screen','overlay','darken','lighten','difference','color-burn','color-dodge'].includes(v))throw Error('Unsupported blend mode.');return v;};
function geometry(b,plan){for(const k of ['x','y','width','height'])if(!Number.isFinite(b[k]))throw Error('Explicit layer geometry is required.');if(b.width<=0||b.height<=0||b.x<0||b.y<0||b.x+b.width>plan.width||b.y+b.height>plan.height)throw Error('Layer geometry leaves the canvas.');return 'position:absolute;left:'+b.x+'px;top:'+b.y+'px;width:'+b.width+'px;height:'+b.height+'px;z-index:'+finite(b.z??2,-1000,1000,'z')+';opacity:'+finite(b.opacity??1,0,1,'opacity')+';transform:rotate('+finite(b.rotation??0,-360,360,'rotation')+'deg);mix-blend-mode:'+blend(b.blend_mode||'normal')+';';}
const canonicalFont=v=>String(v).normalize('NFKC').toLowerCase().replace(/[\s\-_"']/g,'');
export async function renderEditable(brief,plan,out,{browser}={}){
 const valid=validateImageText(brief);if(!valid.passed)throw Error(valid.errors.join('; '));
 if(brief.mode!=='poster'||brief.delivery!=='editable-html')throw Error('Use an editable-html poster brief.');
 if(!Number.isInteger(plan.width)||!Number.isInteger(plan.height)||Math.min(plan.width,plan.height)<128||plan.width*plan.height>20_000_000)throw Error('Choose explicit canvas dimensions.');
 if(!Array.isArray(plan.blocks)||plan.blocks.length!==brief.copy.length)throw Error('Provide one text box per approved copy ID.');
 const target=path.resolve(out);if(fs.existsSync(target))throw Error('Choose a new output directory.');fs.mkdirSync(target,{recursive:true});
 const assets=[],techniques=new Set(),portable=structuredClone(plan),copied=new Map();
 function asset(file,kind,name){
  const key=path.resolve(file)+'|'+kind;if(copied.has(key))return copied.get(key);
  if(kind==='image')inspectImage(file);else if(!fs.statSync(file).isFile()||fs.statSync(file).size>32*1024*1024)throw Error('Invalid local font.');
  const ext=path.extname(file).toLowerCase();if(kind==='font'&&!['.woff2','.woff','.ttf','.otf'].includes(ext))throw Error('Use a local WOFF/TTF/OTF font.');
  const relative=name||'assets/'+kind+'-'+assets.length+ext,destination=path.join(target,relative);fs.mkdirSync(path.dirname(destination),{recursive:true});fs.copyFileSync(file,destination);const bytes=fs.readFileSync(destination);assets.push({path:relative,kind,bytes:bytes.length,sha256:digest(bytes)});copied.set(key,relative);return relative;
 }
 let css='',body='';
 for(const [i,f]of (plan.fonts||[]).entries()){const name=family(f.family);if(!name||name.includes(','))throw Error('A local font needs one family name.');const file=asset(f.path,'font');portable.fonts[i].path=file;css+='@font-face{font-family:"'+name.replaceAll('"','')+'";src:url("'+file+'");font-weight:'+finite(f.weight??400,1,1000,'font weight')+';font-style:normal;font-display:block}';}
 const background=plan.background||{};if(background.image){const name=asset(background.image,'image','background'+path.extname(background.image).toLowerCase());portable.background.image=name;body+='<img alt="" class="background" src="'+name+'" style="object-fit:'+(background.fit==='contain'?'contain':'cover')+'">';}
 const layerIds=new Set();
 for(const [i,layer]of (plan.layers||[]).entries()){
  if(typeof layer.id!=='string'||!layer.id||layerIds.has(layer.id))throw Error('Layer IDs must be unique.');layerIds.add(layer.id);let style=geometry(layer,plan);
  if(layer.opacity!==undefined&&layer.opacity<1||layer.blend_mode&&layer.blend_mode!=='normal')techniques.add('transparent-overprint');
  if(layer.mask?.polygon){const points=layer.mask.polygon;if(!Array.isArray(points)||points.length<3)throw Error('Mask polygon needs three points.');style+='clip-path:polygon('+points.map(p=>finite(p[0],0,100,'mask x')+'% '+finite(p[1],0,100,'mask y')+'%').join(',')+');';techniques.add('masked-images');}
  if(layer.mask?.path){style+='clip-path:path("'+svgPath(layer.mask.path)+'");';techniques.add('masked-images');}
  if(layer.type==='image'){const image=asset(layer.image,'image');portable.layers[i].image=image;body+='<img alt="" data-layer-id="'+escape(layer.id)+'" src="'+image+'" style="'+escape(style)+'object-fit:'+(layer.fit==='contain'?'contain':'cover')+'">';techniques.add('layered-images');}
  else if(layer.type==='shape'){
   if(layer.path)body+='<svg aria-hidden="true" style="'+escape(style)+'" viewBox="0 0 '+layer.width+' '+layer.height+'"><path d="'+svgPath(layer.path)+'" fill="'+color(layer.color||'#111111')+'"/></svg>';
   else body+='<div aria-hidden="true" style="'+escape(style)+'background:'+color(layer.color||'#111111')+';border-radius:'+(layer.shape==='circle'?'50%':'0')+'"></div>';
  }else throw Error('Supported layer types are image and shape.');
 }
 const copyIds=new Set(),fontPolicies=[];
 for(const [i,b]of plan.blocks.entries()){
  const c=brief.copy.find(c=>c.id===b.id);if(!c||copyIds.has(b.id))throw Error('Unknown/duplicate text box.');copyIds.add(b.id);
  const font=family(b.font_family||plan.font_family||'sans-serif'),fontSize=finite(b.font_size,16,2000,'font size');
  let style=geometry(b,plan)+'font-size:'+fontSize+'px;font-family:'+font+';font-weight:'+finite(b.weight??400,1,1000,'weight')+';line-height:'+finite(b.line_height??1.15,0.5,5,'line height')+';letter-spacing:'+finite(b.letter_spacing??0,-fontSize,100,'letter spacing')+'px;color:'+color(b.color||'#111111')+';text-align:'+(['left','center','right'].includes(b.align)?b.align:'left')+';';
  if(b.writing_mode){if(!['horizontal-tb','vertical-rl','vertical-lr'].includes(b.writing_mode))throw Error('Invalid writing mode.');style+='writing-mode:'+b.writing_mode+';';}
  if(b.image_fill){const image=asset(b.image_fill,'image');portable.blocks[i].image_fill=image;style+='background-image:url("'+image+'");background-size:cover;background-position:center;background-clip:text;-webkit-background-clip:text;color:transparent;';techniques.add('image-filled-type');}
  if(b.stroke){style+='-webkit-text-stroke:'+finite(b.stroke.width,0,20,'text stroke')+'px '+color(b.stroke.color)+';';techniques.add('outline-type');}
  if(b.rotation)techniques.add('rotated-type');
  if(b.opacity!==undefined&&b.opacity<1||b.blend_mode&&b.blend_mode!=='normal')techniques.add('transparent-overprint');
  fontPolicies.push({id:c.id,requested:font,allow_fallback:b.allow_font_fallback===true||plan.allow_font_fallback===true});
  if(b.path){
   if(c.lines)throw Error('Path text takes a single approved string; separate copy IDs for separate paths.');const d=svgPath(b.path);body+='<svg class="copy" data-copy-id="'+escape(c.id)+'" style="'+escape(style)+'" viewBox="0 0 '+b.width+' '+b.height+'"><defs><path id="type-path-'+i+'" d="'+d+'"/></defs><text fill="'+(b.image_fill?'currentColor':color(b.color||'#111111'))+'"><textPath id="glyph-'+i+'" href="#type-path-'+i+'">'+escape(c.text)+'</textPath></text></svg>';techniques.add('path-type');
  }else{
   const text=Array.isArray(c.lines)?c.lines.map((s,j)=>'<span class="line">'+escape(s)+(j<c.lines.length-1?escape(c.line_joiner):'')+'</span>').join(''):escape(c.text);
   body+='<div class="copy" data-copy-id="'+escape(c.id)+'" style="'+escape(style)+'"><span class="glyph" id="glyph-'+i+'">'+text+'</span></div>';
  }
 }
 const html='<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>Editable poster</title><style>*{box-sizing:border-box}html,body{margin:0;width:'+plan.width+'px;height:'+plan.height+'px;overflow:hidden}body{position:relative;isolation:isolate;background:'+color(background.color||'#f2eadc')+'}.background{position:absolute;inset:0;width:100%;height:100%;z-index:0}.copy{position:absolute;white-space:pre-wrap;overflow:visible;overflow-wrap:normal}.line{display:block}'+css+'</style>'+body+'</html>';
 const source=path.join(target,'poster.html'),preview=path.join(target,'preview.png');fs.writeFileSync(source,html);fs.writeFileSync(path.join(target,'copy.json'),JSON.stringify(brief.copy,null,2)+'\n');fs.writeFileSync(path.join(target,'plan.json'),JSON.stringify(portable,null,2)+'\n');
 const manifestBytes=Buffer.from(JSON.stringify({schema_version:1,assets},null,2)+'\n');fs.writeFileSync(path.join(target,'asset-manifest.json'),manifestBytes);
 const executable=browserPath(browser);if(!executable)return {rendered:false,editableSource:source,reason:'No local Chromium/Edge browser found; preview and measurements were not executed.'};
 const measured=await browserRender(executable,source,preview,{width:plan.width,height:plan.height,expected:brief.copy.map(({id,text})=>({id,text}))});
 const generic=new Set(['serif','sansserif','monospace','cursive','fantasy','systemui','uisansserif','uiserif','uimonospace']);
 for(const item of measured.items){const policy=fontPolicies.find(p=>p.id===item.id),primary=policy.requested.split(',')[0].trim().replace(/^["']|["']$/g,''),name=canonicalFont(primary),fonts=item.used_fonts||[],isGeneric=generic.has(name),loadedCustom=item.font_faces.some(f=>canonicalFont(f.family)===name&&f.status==='loaded'),exact=fonts.length>0&&(isGeneric||fonts.every(f=>canonicalFont(f.familyName)===name||loadedCustom&&f.isCustomFont));item.requested_font=primary;item.fallback_used=!isGeneric&&!exact;item.font_policy=policy.allow_fallback?'explicit-fallback-allowed':isGeneric?'generic':'exact-primary';item.font_loaded=fonts.length>0&&(exact||policy.allow_fallback);item.font_status=item.font_loaded?item.fallback_used?'fallback-explicitly-allowed':'resolved':'requested-font-unavailable-or-incomplete';}
 const artifact=inspectImage(preview);if(artifact.width!==plan.width||artifact.height!==plan.height)throw Error('Actual preview dimensions differ from the canvas.');
 const report={schema_version:2,rendered:true,editableSource:'poster.html',preview:'preview.png',artifact,source_sha256:digest(Buffer.from(html)),asset_manifest:'asset-manifest.json',asset_manifest_sha256:digest(manifestBytes),fonts_ready:measured.fonts_ready,items:measured.items,executed_techniques:[...techniques],passed:measured.items.every(i=>i.exact&&!i.overflow&&i.font_loaded),scope:'Actual browser rendering, platform font usage, copy/overflow checks and bound local resources. Fallback needs explicit permission. Glyph meaning, occlusion and aesthetics still require actual viewing.'};
 fs.writeFileSync(path.join(target,'layout-review.json'),JSON.stringify(report,null,2)+'\n');return report;
}
