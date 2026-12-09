import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {inflateSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';

const scriptRoot=path.dirname(fileURLToPath(import.meta.url));
const table=Array.from({length:256},(_,n)=>{for(let i=0;i<8;i++)n=n&1?0xedb88320^(n>>>1):n>>>1;return n>>>0;});
const crc=b=>{let c=0xffffffff;for(const x of b)c=table[(c^x)&255]^(c>>>8);return (c^0xffffffff)>>>0;};
function decodePng(b){
 let offset=8,header,data=[],end=false,paletteEntries=0;const chunks=[];
 while(offset<b.length){if(offset+12>b.length)throw Error('Truncated PNG chunk');const length=b.readUInt32BE(offset),type=b.toString('ascii',offset+4,offset+8);if(length>128*1024*1024||offset+12+length>b.length)throw Error('Invalid PNG chunk length');const payload=b.subarray(offset+8,offset+8+length);if(crc(b.subarray(offset+4,offset+8+length))!==b.readUInt32BE(offset+8+length))throw Error('PNG CRC mismatch');
  if(!/^[A-Za-z]{2}[A-Z][A-Za-z]$/.test(type))throw Error('Invalid PNG chunk name');
  if(type[0]===type[0].toUpperCase()&&!['IHDR','PLTE','IDAT','IEND'].includes(type))throw Error('Unknown critical PNG chunk');
  if(!chunks.length&&type!=='IHDR')throw Error('PNG must start with IHDR');chunks.push(type);
  if(type==='IHDR'){if(header||length!==13)throw Error('Invalid PNG header');header={width:payload.readUInt32BE(0),height:payload.readUInt32BE(4),depth:payload[8],color:payload[9],compression:payload[10],filter:payload[11],interlace:payload[12]};}
  if(type==='PLTE'){if(length<3||length>768||length%3)throw Error('Invalid PNG palette');paletteEntries=length/3;}
  if(type==='IDAT')data.push(payload);if(type==='IEND'){if(length!==0)throw Error('Invalid PNG end');end=true;offset+=12;break;}offset+=length+12;
 }
 if(!header||!end||offset!==b.length||!data.length)throw Error('Incomplete PNG');
 const {width,height,depth,color,compression,filter,interlace}=header;
 if(!width||!height||width*height>80_000_000||compression!==0||filter!==0||![0,1].includes(interlace))throw Error('Unsupported/unsafe PNG geometry or compression');
 const channels={0:1,2:3,3:1,4:2,6:4}[color];if(!channels||!({0:[1,2,4,8,16],2:[8,16],3:[1,2,4,8],4:[8,16],6:[8,16]})[color].includes(depth))throw Error('Invalid PNG color format');
 if(color===3&&!chunks.includes('PLTE'))throw Error('Indexed PNG has no palette');
 const passes=interlace?[[0,0,8,8],[4,0,8,8],[0,4,4,8],[2,0,4,4],[0,2,2,4],[1,0,2,2],[0,1,1,2]]:[[0,0,1,1]];
 const rows=passes.map(([x,y,dx,dy])=>({width:Math.max(0,Math.ceil((width-x)/dx)),height:Math.max(0,Math.ceil((height-y)/dy))})).filter(p=>p.width&&p.height).map(p=>({...p,rowBytes:Math.ceil(p.width*depth*channels/8)}));
 const expected=rows.reduce((sum,p)=>sum+(p.rowBytes+1)*p.height,0);if(expected>512*1024*1024)throw Error('PNG decoded data is too large');
 const inflated=inflateSync(Buffer.concat(data),{maxOutputLength:expected+1});if(inflated.length!==expected)throw Error('PNG decoded scanline length mismatch');
 const bpp=Math.max(1,Math.ceil(channels*depth/8));let at=0;
 const paeth=(a,b,c)=>{const p=a+b-c,pa=Math.abs(p-a),pb=Math.abs(p-b),pc=Math.abs(p-c);return pa<=pb&&pa<=pc?a:pb<=pc?b:c;};
 for(const p of rows){let prior=Buffer.alloc(p.rowBytes);for(let y=0;y<p.height;y++){const filter=inflated[at++];if(filter>4)throw Error('Invalid PNG row filter');const row=Buffer.alloc(p.rowBytes);
  for(let x=0;x<p.rowBytes;x++){const left=x>=bpp?row[x-bpp]:0,up=prior[x],corner=x>=bpp?prior[x-bpp]:0,predict=filter===0?0:filter===1?left:filter===2?up:filter===3?Math.floor((left+up)/2):paeth(left,up,corner);row[x]=(inflated[at++]+predict)&255;}
  if(color===3)for(let x=0;x<p.width;x++){const bit=x*depth,index=(row[Math.floor(bit/8)]>>>(8-depth-bit%8))&((1<<depth)-1);if(index>=paletteEntries)throw Error('PNG pixel uses a missing palette entry');}
  prior=row;
 }}
 return {width,height,format:'PNG',decoder:'native-png-crc-inflate-and-unfilter',decoded:true};
}
function externalDecode(file){
 let r;
 if(process.platform==='win32')r=spawnSync(path.join(process.env.SystemRoot||'C:/Windows','System32/WindowsPowerShell/v1.0/powershell.exe'),['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.join(scriptRoot,'decode-image.ps1'),'-ImagePath',file],{encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:1024*1024});
 else for(const command of ['python3','python']){r=spawnSync(command,[path.join(scriptRoot,'decode-image.py'),file],{encoding:'utf8',timeout:30000,maxBuffer:1024*1024});if(!r.error&&r.status===0)break;}
 if(r?.error||r?.status!==0)throw Error('A full image decoder could not read this image. PNG needs no extra dependency; other formats use Windows imaging or installed Pillow. '+(r?.stderr||'').trim().slice(-250));
 const result=JSON.parse(r.stdout.trim().replace(/^\uFEFF/,''));if(!result.decoded||!Number.isInteger(result.width)||!Number.isInteger(result.height)||result.width<1||result.height<1)throw Error('Decoder returned invalid dimensions');return result;
}
export function inspectImage(file,{minDimension=1}={}){
 if(typeof file!=='string'||!fs.existsSync(file)||!fs.statSync(file).isFile())throw Error('Actual image file does not exist');
 const bytes=fs.readFileSync(file);if(bytes.length>128*1024*1024)throw Error('Image file is too large');
 const signature=Buffer.from([137,80,78,71,13,10,26,10]);const image=bytes.subarray(0,8).equals(signature)?decodePng(bytes):externalDecode(path.resolve(file));
 if(Math.min(image.width,image.height)<minDimension)throw Error('Output is too small for a reviewable artwork: '+image.width+'x'+image.height);
 return {...image,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
}
export function imageBindingErrors(review,{minimum=64}={}){
 const errors=[];let artifact;
 try{artifact=inspectImage(review?.actual_image,{minDimension:minimum});}catch(e){errors.push(e.message);}
 if(artifact&&review?.artifact_sha256!==artifact.sha256)errors.push('Review must bind artifact_sha256 to the current decoded image; stale or missing bindings cannot pass.');
 if(!review?.view_record||review.viewed!==true)errors.push('An actual host/human viewing record is required.');
 return {errors,artifact,scope:'Decoding and byte binding only. Viewing claims, glyph meaning and aesthetics are not independently verified.'};
}
function main(){const [command,file]=process.argv.slice(2);if(command!=='inspect'||!file)throw Error('Usage: image-file.mjs inspect image.png');console.log(JSON.stringify(inspectImage(file),null,2));}
if(process.argv[1]&&pathToFileURL(fs.realpathSync(process.argv[1])).href===import.meta.url){try{main();}catch(e){console.error(JSON.stringify({passed:false,error:e.message}));process.exitCode=2;}}
