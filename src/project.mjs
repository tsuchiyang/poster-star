import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';import {createHash} from 'node:crypto';
export const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
export const SKILL=ROOT;
export const readJson=file=>JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
export const hash=bytes=>createHash('sha256').update(bytes).digest('hex');export const fileHash=file=>hash(fs.readFileSync(file));
export function canonical(value){if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';if(value&&typeof value==='object')return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}';return JSON.stringify(value);}
export const writeJson=(file,data)=>{fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,JSON.stringify(data,null,2)+'\n');};
export function ownedFile(scope,owner,relative){if(typeof relative!=='string'||!relative||path.isAbsolute(relative)||path.win32.isAbsolute(relative)||/^[a-z][a-z0-9+.-]*:/i.test(relative))throw Error('Use an explicitly imported local asset with a relative path.');const realRoot=fs.realpathSync(scope),candidate=path.resolve(owner,relative),real=fs.realpathSync(candidate),rel=path.relative(realRoot,real);if(rel==='..'||rel.startsWith('..'+path.sep)||path.isAbsolute(rel)||!fs.statSync(real).isFile())throw Error('Asset escapes the permitted project or delivery folder.');return real;}
