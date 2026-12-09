import fs from 'node:fs';
import path from 'node:path';
import {readJson,writeJson,ownedFile,fileHash} from '../../src/project.mjs';
import {creativeRegistry,resolveMethod,compileCreativePlan} from '../../src/creative.mjs';
import {renderBundle} from '../../src/render.mjs';
const [command,...args]=process.argv.slice(2);
try{
 if(command==='list')console.log(JSON.stringify(creativeRegistry().methods.map(({id,name,source,phase,state})=>({id,name,source,phase,state})),null,2));
 else if(command==='show')console.log(JSON.stringify(resolveMethod(args[0]),null,2));
 else if(command==='find'){const query=args.join(' ').toLowerCase();console.log(JSON.stringify(creativeRegistry().methods.filter(m=>(m.id+' '+m.name+' '+m.phase+' '+m.aliases.join(' ')).toLowerCase().includes(query)),null,2));}
 else if(command==='compile'||command==='prototype'){
  const [planFile,requestFile,outArg,...extra]=args;if(!outArg||(extra.length&&(extra.length!==2||extra[0]!=='--recipes')))throw Error(command+' PLAN.json APPROVED_REQUEST.json NEW_FOLDER [--recipes FILE]');
  const custom=extra.length?readJson(path.resolve(extra[1])).recipes:[];
  if(!Array.isArray(custom)||new Set(custom.map(r=>r.id)).size!==custom.length||custom.some(r=>!r.id||!r.guidance||!r.limits))throw Error('Use distinct local recipe IDs with guidance and limits.');
  const file=path.resolve(planFile),owner=path.dirname(file),request=readJson(path.resolve(requestFile)),result=compileCreativePlan(readJson(file),{request,owner,scope:owner,recipes:custom}),out=path.resolve(outArg);
  if(fs.existsSync(out))throw Error('Preserve the existing revision: '+out);
  if(command==='prototype'){
   if(!result.code_design)throw Error('Image-first plans require actual native image generation, not HTML placeholders. Use compile to prepare the host image job.');
   const report=await renderBundle(result.code_design.spec,{request,owner:path.resolve(path.dirname(file),result.code_design.owner),scope:path.dirname(file),out,stage:'prototype'});if(!report.passed)throw Error('Actual code prototype failed: '+report.issues.join('; '));
  }else fs.mkdirSync(out,{recursive:true});
  const localAssets = new Map();
  function bindAsset(file) {
    if (localAssets.has(file)) return localAssets.get(file);
    const digest=fileHash(file);
    const relative='inputs/'+digest+path.extname(file).toLowerCase();
    const destination=path.join(out,relative);
    fs.mkdirSync(path.dirname(destination),{recursive:true});
    if (!fs.existsSync(destination)) fs.copyFileSync(file,destination);
    localAssets.set(file,relative);
    return relative;
  }
  for (const asset of result.assets) asset.path=bindAsset(ownedFile(owner,owner,asset.path));
  for (const ref of result.job.references) ref.path=bindAsset(ownedFile(owner,owner,ref.path));
  if (result.code_design) {
    const sourceOwner=path.resolve(owner,result.code_design.owner);
    for (const asset of result.code_design.spec.assets) asset.path=bindAsset(ownedFile(owner,sourceOwner,asset.path));
    result.code_design.owner='.';
  }
  writeJson(path.join(out,'creative-plan.compiled.json'),result);writeJson(path.join(out,'image-job.json'),result.job);writeJson(path.join(out,'output-review-checks.json'),result.checks);
  console.log(JSON.stringify({out,mode:result.mode,methods:result.trace.length,image_job_state:result.job.state,actual_image_generated:false},null,2));
 }else{console.log('list\nfind 中文关键词\nshow METHOD_ID\ncompile PLAN.json APPROVED_REQUEST.json NEW_FOLDER\nprototype PLAN.json APPROVED_REQUEST.json NEW_FOLDER (only executable code-owned plans)');if(command&&command!=='--help')process.exitCode=1;}
}catch(error){console.error(error.stack||error.message);process.exitCode=1;}
