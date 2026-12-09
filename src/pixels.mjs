import fs from 'node:fs';
import {inflateSync,deflateSync} from 'node:zlib';
import {inspectImage} from '../scripts/image-file.mjs';
export function pixels(file){
 const info=inspectImage(file),b=fs.readFileSync(file);if(info.format!=='PNG')throw Error('Pixel checks require PNG.');
 const w=b.readUInt32BE(16),h=b.readUInt32BE(20),depth=b[24],color=b[25],interlace=b[28];
 if(depth!==8||![2,6].includes(color)||interlace!==0)throw Error('Pixel checker supports non-interlaced 8-bit RGB/RGBA PNG only.');
 const chunks=[];for(let at=8;at<b.length;){const n=b.readUInt32BE(at),type=b.toString('ascii',at+4,at+8);if(type==='IDAT')chunks.push(b.subarray(at+8,at+8+n));at+=n+12;}
 const c=color===6?4:3,rowBytes=w*c,data=inflateSync(Buffer.concat(chunks),{maxOutputLength:(rowBytes+1)*h}),out=Buffer.alloc(w*h*4);let offset=0,prior=Buffer.alloc(rowBytes);
 const paeth=(a,b,c)=>{const p=a+b-c,pa=Math.abs(p-a),pb=Math.abs(p-b),pc=Math.abs(p-c);return pa<=pb&&pa<=pc?a:pb<=pc?b:c;};
 for(let y=0;y<h;y++){const filter=data[offset++],row=Buffer.alloc(rowBytes);for(let x=0;x<rowBytes;x++){const left=x>=c?row[x-c]:0,up=prior[x],corner=x>=c?prior[x-c]:0;row[x]=(data[offset++]+(filter===0?0:filter===1?left:filter===2?up:filter===3?Math.floor((left+up)/2):paeth(left,up,corner)))&255;}for(let x=0;x<w;x++){const to=(y*w+x)*4;out[to]=row[x*c];out[to+1]=row[x*c+1];out[to+2]=row[x*c+2];out[to+3]=c===4?row[x*c+3]:255;}prior=row;}
 return {width:w,height:h,rgba:out,sha256:info.sha256};
}
const table=Array.from({length:256},(_,n)=>{for(let i=0;i<8;i++)n=n&1?0xedb88320^(n>>>1):n>>>1;return n>>>0;});
function chunk(type,data){const t=Buffer.from(type),all=Buffer.concat([t,data]);let crc=0xffffffff;for(const x of all)crc=table[(crc^x)&255]^(crc>>>8);const head=Buffer.alloc(4),tail=Buffer.alloc(4);head.writeUInt32BE(data.length);tail.writeUInt32BE((crc^0xffffffff)>>>0);return Buffer.concat([head,all,tail]);}
export function encodeFixturePNG(width,height,rgba){
 if(rgba.length!==width*height*4)throw Error('Fixture byte size differs.');const header=Buffer.alloc(13);header.writeUInt32BE(width);header.writeUInt32BE(height,4);header[8]=8;header[9]=6;
 const rows=[];for(let y=0;y<height;y++)rows.push(Buffer.from([0]),rgba.subarray(y*width*4,(y+1)*width*4));
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(Buffer.concat(rows))),chunk('IEND',Buffer.alloc(0))]);
}
export function protectedPixelDifference(sourceFile,renderedFile,{x,y,maskRect}={}){
 const s=pixels(sourceFile),r=pixels(renderedFile),rect=maskRect||{x:0,y:0,width:s.width,height:s.height};if(!Number.isInteger(x)||!Number.isInteger(y))throw Error('Native pixel comparison requires integer translation.');
 let compared=0,different=0,maxChannel=0;
 for(let sy=rect.y;sy<rect.y+rect.height;sy++)for(let sx=rect.x;sx<rect.x+rect.width;sx++){
  if(sx<0||sy<0||sx>=s.width||sy>=s.height)throw Error('Protection mask escapes source.');const at=(sy*s.width+sx)*4;if(s.rgba[at+3]!==255)continue;
  const rx=sx+x,ry=sy+y;if(rx<0||ry<0||rx>=r.width||ry>=r.height)throw Error('Protected opaque pixel is cropped.');let delta=0;for(let c=0;c<3;c++)delta=Math.max(delta,Math.abs(s.rgba[at+c]-r.rgba[(ry*r.width+rx)*4+c]));compared++;if(delta)different++;maxChannel=Math.max(maxChannel,delta);
 }
 return {compared,different,max_channel_difference:maxChannel,passed:compared>0&&different===0,scope:'Native integer-translation, fully opaque interior only; not a claim for scaling, alpha edges or unmeasured photos.'};
}
