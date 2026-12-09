import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
export const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
export function containedFile(root,relative){
 if(typeof relative!=='string'||!relative||path.isAbsolute(relative)||path.win32.isAbsolute(relative))throw Error('An asset path must be relative.');
 const base=fs.realpathSync(root),file=path.resolve(base,relative),rel=path.relative(base,file);
 if(rel.startsWith('..')||path.isAbsolute(rel)||fs.lstatSync(file).isSymbolicLink())throw Error('Asset leaves the editable delivery folder.');
 const real=fs.realpathSync(file),inside=path.relative(base,real);if(inside.startsWith('..')||path.isAbsolute(inside)||!fs.statSync(real).isFile())throw Error('Asset is not a contained file.');return real;
}
export function verifyEditableAssets(source,report){
 const errors=[];try{
  const root=path.dirname(path.resolve(source)),manifestFile=containedFile(root,report.asset_manifest),bytes=fs.readFileSync(manifestFile);
  if(digest(bytes)!==report.asset_manifest_sha256)throw Error('Editable asset manifest is stale or changed.');
  const manifest=JSON.parse(bytes);if(manifest.schema_version!==1||!Array.isArray(manifest.assets))throw Error('Invalid editable asset manifest.');
  const names=new Set();for(const asset of manifest.assets){if(names.has(asset.path))throw Error('Duplicate asset in manifest.');names.add(asset.path);const b=fs.readFileSync(containedFile(root,asset.path));if(digest(b)!==asset.sha256||b.length!==asset.bytes)errors.push('Changed or stale editable resource: '+asset.path);}
  const html=fs.readFileSync(source,'utf8').replaceAll('&quot;','"'),resources=[...html.matchAll(/\b(?:src|href)="([^"]+)"|url\(\s*["']?([^\s)'";]+)["']?\s*\)/g)].map(m=>m[1]||m[2]).filter(v=>!v.startsWith('#'));
  for(const resource of resources)if(!names.has(resource))errors.push('Unbound editable resource: '+resource);
 }catch(e){errors.push(e.message);}return {passed:errors.length===0,errors};
}
