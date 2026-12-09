import fs from 'node:fs';
import path from 'node:path';
import {ROOT,readJson,writeJson} from '../../src/project.mjs';
import {loadRegistry,resolveAction,compileGrammar} from '../../src/grammar.mjs';
import {renderBundle,verifyBundle} from '../../src/render.mjs';
const [cmd,...args]=process.argv.slice(2);
try{
 if(cmd==='list')console.log(JSON.stringify(loadRegistry().actions.map(({id,name,category,status})=>({id,name,category,status})),null,2));
 else if(cmd==='show')console.log(JSON.stringify(resolveAction(args[0]),null,2));
 else if(cmd==='find'){
  const query=args.join(' ').toLowerCase(),r=loadRegistry(),map=[[/遮挡|前后|穿插|behind|occlu/,['spatial.occlude','type.type_behind_subject','spatial.overlap']],[/大字|文字成像|字块|mass/,['type.type_as_mass','type.seam_bridge']],[/蒙版|mask|剪影/,['image.partial_mask','image.protected_source_composite']],[/留白|空白|void/,['structures.controlled_void']],[/景深|远近|尺度|scale/,['subject.enlarge','spatial.occlude','spatial.bleed']],[/双色|双[色墨]|duotone/,['image.duotone']],[/材质|纹理|grain/,['material.surface_zones']]];
  let ids=[...new Set(map.filter(([re])=>re.test(query)).flatMap(([,ids])=>ids))];if(!ids.length)ids=r.actions.filter(a=>(a.id+' '+a.name+' '+a.purpose+' '+a.aliases.join(' ')).toLowerCase().includes(query)).map(a=>a.id);
  console.log(JSON.stringify({query,actions:ids.slice(0,4).map(id=>resolveAction(id)),limits:query.includes('景深')?'These are 2D spatial primitives; camera/atmospheric depth still requires actual image generation and visual review.':null},null,2));
 }else if(cmd==='compile'||cmd==='render'){
  const [documentFile,requestFile,out]=args;if(!out)throw Error(cmd+' DOCUMENT.json REQUEST.json OUT');const file=path.resolve(documentFile),request=readJson(path.resolve(requestFile)),result=compileGrammar(readJson(file),{request,owner:path.dirname(file),scope:path.dirname(file)});
  if(cmd==='compile'){if(fs.existsSync(out))throw Error('Do not overwrite an existing compiled design.');writeJson(path.resolve(out),result);console.log('Compiled '+result.trace.length+' canonical operations.');}
  else {const report=await renderBundle(result.spec,{request,owner:path.dirname(file),scope:path.dirname(file),out:path.resolve(out),stage:'final'}); console.log(JSON.stringify(report,null,2)); if(!report.passed)process.exitCode=2;}
 }else if(cmd==='verify'){const result=verifyBundle(path.resolve(args[0]));console.log(JSON.stringify(result,null,2));if(!result.passed)process.exitCode=1;}
 else{console.log('Composition Grammar RC\nlist\nfind NEED\nshow CANONICAL_OR_ALIAS\ncompile DOCUMENT REQUEST OUT.json\nrender DOCUMENT REQUEST NEW_FOLDER\nverify FOLDER');if(cmd&&cmd!=='--help')process.exitCode=1;}
}catch(e){console.error(e.stack||e.message);process.exitCode=1;}
