import fs from 'node:fs';
import path from 'node:path';
const read=file=>JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
const local=(value,base)=>typeof value==='string'&&value&&!path.isAbsolute(value)&&!path.win32.isAbsolute(value)?path.resolve(base,value):value;
export function readBriefFile(file){const brief=read(file),base=path.dirname(path.resolve(file));for(const ref of Array.isArray(brief.references)?brief.references:[])if(ref&&typeof ref==='object')ref.path=local(ref.path,base);return brief;}
export function readReviewFile(file){const review=read(file),base=path.dirname(path.resolve(file));for(const key of ['actual_image','editable_source','layout_report'])if(review[key])review[key]=local(review[key],base);if(review.text_review?.actual_image)review.text_review.actual_image=local(review.text_review.actual_image,base);return review;}
export function readRenderPlan(file){const plan=read(file),base=path.dirname(path.resolve(file));if(plan.background?.image)plan.background.image=local(plan.background.image,base);for(const font of plan.fonts||[])if(font.path)font.path=local(font.path,base);for(const layer of plan.layers||[])if(layer.image)layer.image=local(layer.image,base);for(const block of plan.blocks||[])if(block.image_fill)block.image_fill=local(block.image_fill,base);return plan;}
