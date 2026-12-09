import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {pathToFileURL} from 'node:url';
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
export function browserPath(explicit){
 const candidates=[explicit,process.env.AIGC_BROWSER];
 if(process.platform==='win32')for(const parent of [process.env.PROGRAMFILES,process.env['PROGRAMFILES(X86)'],process.env.LOCALAPPDATA].filter(Boolean))for(const suffix of ['Microsoft/Edge/Application/msedge.exe','Google/Chrome/Application/chrome.exe'])candidates.push(path.join(parent,suffix));
 else candidates.push('/usr/bin/chromium','/usr/bin/chromium-browser','/usr/bin/google-chrome','/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
 return candidates.find(f=>f&&fs.existsSync(f));
}
export async function browserRender(executable,source,preview,{width,height,expected,interaction}){
 const profile=fs.mkdtempSync(path.join(os.tmpdir(),'aigc-render-')),child=spawn(executable,['--headless','--disable-gpu','--no-first-run','--no-default-browser-check','--disable-background-networking','--hide-scrollbars','--remote-debugging-address=127.0.0.1','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{windowsHide:true,stdio:['ignore','ignore','pipe']});
 let stderr='',ws,sequence=0,session,spawnError;child.stderr.on('data',b=>{stderr=(stderr+b).slice(-2000);});child.on('error',e=>{spawnError=e;});
 const pending=new Map();
 const command=(method,params={},sessionId=session)=>new Promise((resolve,reject)=>{const id=++sequence,timer=setTimeout(()=>{pending.delete(id);reject(Error('Browser command timed out: '+method));},15000);pending.set(id,{resolve,reject,timer});ws.send(JSON.stringify({id,method,params,...sessionId?{sessionId}:{}}));});
 try{
  const portFile=path.join(profile,'DevToolsActivePort');for(let i=0;i<200&&!fs.existsSync(portFile);i++){if(spawnError)throw spawnError;if(child.exitCode!==null)throw Error('Browser exited: '+stderr);await pause(50);}
  if(!fs.existsSync(portFile))throw Error('No browser debugging endpoint.');
  const [port,endpoint]=fs.readFileSync(portFile,'utf8').trim().split(/\r?\n/);if(!/^\d+$/.test(port)||!endpoint.startsWith('/devtools/browser/'))throw Error('Invalid local browser endpoint.');
  ws=new WebSocket('ws://127.0.0.1:'+port+endpoint);
  ws.addEventListener('message',event=>{const msg=JSON.parse(event.data);if(!msg.id)return;const job=pending.get(msg.id);if(!job)return;pending.delete(msg.id);clearTimeout(job.timer);if(msg.error)job.reject(Error(msg.error.message));else job.resolve(msg.result||{});});
  ws.addEventListener('close',()=>{for(const job of pending.values()){clearTimeout(job.timer);job.reject(Error('Browser connection closed.'));}pending.clear();});
  await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Browser connection timed out.')),10000);ws.addEventListener('open',()=>{clearTimeout(timer);resolve();},{once:true});ws.addEventListener('error',()=>{clearTimeout(timer);reject(Error('Local browser connection failed.'));},{once:true});});
  const {targetId}=await command('Target.createTarget',{url:'about:blank'},null);session=(await command('Target.attachToTarget',{targetId,flatten:true},null)).sessionId;
  for(const domain of ['Page','DOM','CSS','Runtime'])await command(domain+'.enable');
  await command('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
  await command('Page.navigate',{url:pathToFileURL(source).href});
  for(let i=0;i<200;i++){const r=await command('Runtime.evaluate',{expression:'document.readyState',returnByValue:true});if(r.result?.value==='complete')break;if(i===199)throw Error('Editable source did not load.');await pause(50);}
  const load=await command('Runtime.evaluate',{expression:'(async()=>{await document.fonts.ready;await Promise.all([...document.images].map(i=>i.decode()));return true})()',awaitPromise:true,returnByValue:true});if(load.exceptionDetails)throw Error('A font/image could not load.');
  let interactionResult;
  if(interaction){const r=await command('Runtime.evaluate',{expression:interaction,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error('Browser interaction failed.');interactionResult=r.result.value;}
  const expression='(()=>{const expected='+JSON.stringify(expected).replaceAll('<','\\u003c')+';return {fonts_ready:true,items:expected.map((c,i)=>{const e=document.querySelector("[data-copy-id="+CSS.escape(JSON.stringify(c.id))+"]"),g=document.getElementById("glyph-"+i),r=e.getBoundingClientRect();let overflow=e.scrollWidth>e.clientWidth+1||e.scrollHeight>e.clientHeight+1;if(g.tagName.toLowerCase()==="textpath"){const p=document.querySelector(g.getAttribute("href"));overflow=g.getComputedTextLength()>p.getTotalLength()+1;}return {id:c.id,actual:e.textContent,expected:c.text,exact:e.textContent===c.text,overflow,box:{x:r.x,y:r.y,width:r.width,height:r.height},font:getComputedStyle(g).font,font_faces:[...document.fonts].map(f=>({family:f.family,status:f.status}))};})};})()';
  // Attribute selectors use a JSON-quoted value; query through the copy list instead.
  const safeExpression=expression.replace('document.querySelector("[data-copy-id="+CSS.escape(JSON.stringify(c.id))+"]")','[...document.querySelectorAll("[data-copy-id]")].find(e=>e.dataset.copyId===c.id)');
  const evaluation=await command('Runtime.evaluate',{expression:safeExpression,returnByValue:true});if(evaluation.exceptionDetails)throw Error('Browser layout evaluation failed: '+JSON.stringify(evaluation.exceptionDetails));
  const measured=evaluation.result.value;if(interaction)measured.interaction=interactionResult;
  const detail=await command('Runtime.evaluate',{expression:`(()=>[...document.querySelectorAll('[data-copy-id]')].map(e=>{const g=e.querySelector('.glyph'),r=g.getBoundingClientRect(),range=document.createRange();range.selectNodeContents(g);const rects=[...range.getClientRects()].filter(r=>r.width>0&&r.height>0).map(r=>({x:r.x,y:r.y,width:r.width,height:r.height}));let covered=0,total=0;for(const r of rects)for(const fx of [.1,.3,.5,.7,.9])for(const fy of [.3,.7]){const x=r.x+r.width*fx,y=r.y+r.height*fy;if(x<0||y<0||x>=innerWidth||y>=innerHeight){covered++;total++;continue;}const top=document.elementFromPoint(x,y);total++;if(!e.contains(top))covered++;}return {id:e.dataset.copyId,scroll_width:e.scrollWidth,scroll_height:e.scrollHeight,client_width:e.clientWidth,client_height:e.clientHeight,glyph_box:{x:r.x,y:r.y,width:r.width,height:r.height},text_rects:rects,covered_sample_ratio:total?covered/total:0};}))()`,returnByValue:true});
  if(detail.exceptionDetails)throw Error('Detailed glyph inspection failed.');for(const item of measured.items)Object.assign(item,detail.result.value.find(x=>x.id===item.id));
  const {root}=await command('DOM.getDocument',{depth:-1,pierce:true});
  for(let i=0;i<measured.items.length;i++){const {nodeId}=await command('DOM.querySelector',{nodeId:root.nodeId,selector:'#glyph-'+i});measured.items[i].used_fonts=(await command('CSS.getPlatformFontsForNode',{nodeId})).fonts;}
  const shot=await command('Page.captureScreenshot',{format:'png',fromSurface:true,captureBeyondViewport:true,clip:{x:0,y:0,width,height,scale:1}});fs.writeFileSync(preview,Buffer.from(shot.data,'base64'));return measured;
 }finally{
  if(ws?.readyState===WebSocket.OPEN){try{await command('Browser.close',{},null);}catch{}ws.close();}
  for(const job of pending.values()){clearTimeout(job.timer);job.reject(Error('Browser render closed.'));}pending.clear();if(child.exitCode===null)child.kill();
  for(let i=0;i<20&&child.exitCode===null;i++)await pause(50);
  const rel=path.relative(path.resolve(os.tmpdir()),path.resolve(profile));
  if(!rel.startsWith('..')&&!path.isAbsolute(rel)&&path.basename(profile).startsWith('aigc-render-'))try{fs.rmSync(profile,{recursive:true,force:true,maxRetries:3,retryDelay:100});}catch{/* Locked OS files are temporary, never a reason to remove a broader directory. */}
 }
}
