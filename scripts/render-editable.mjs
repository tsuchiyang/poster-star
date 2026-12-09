import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
import {renderEditable} from './editable-layout.mjs';
import {readBriefFile,readRenderPlan} from './input-paths.mjs';
export {renderEditable};
async function main(){const [briefFile,planFile,out,...args]=process.argv.slice(2);if(!briefFile||!planFile||!out)throw Error('Usage: render-editable.mjs brief.json render-plan.json new-output-dir [--browser executable]');const i=args.indexOf('--browser');const r=await renderEditable(readBriefFile(briefFile),readRenderPlan(planFile),out,{browser:i>=0?args[i+1]:undefined});console.log(JSON.stringify(r,null,2));if(r.passed===false||!r.rendered)process.exitCode=1;}
if(process.argv[1]&&pathToFileURL(fs.realpathSync(process.argv[1])).href===import.meta.url){try{await main();}catch(e){console.error(JSON.stringify({passed:false,error:e.message}));process.exitCode=2;}}
