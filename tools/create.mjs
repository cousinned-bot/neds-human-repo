// One command from pictures to a rigged character.
//   node tools/create.mjs brief.json new-directory [--plan] [--size 2048] [--clips idle,walk,run]
// The brief lists the images and the garments. Look at review/*.jpg, correct
// the brief and run again into another new directory. See AGENTS.md.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {parseArgs} from 'node:util';
import {fresh,digest,read,verify,localPath,root,selectProfiles} from './studio/files.mjs';
import {decodeAll,frontPlate,sheetPlate} from './studio/intake.mjs';
import {plate} from './studio/materials.mjs';
import {decodePNG} from './studio/png.mjs';
import {draft} from './studio/draft.mjs';
import {drawSheets,planSheets,board} from './studio/review.mjs';
import {checkBrief} from './studio/brief.mjs';
import {outlineReport} from './studio/outline.mjs';

const usage='node tools/create.mjs brief.json new-directory [--plan] [--size 2048] [--clips idle,walk,run]';
const {values,positionals}=parseArgs({allowPositionals:true,options:{plan:{type:'boolean'},size:{type:'string'},clips:{type:'string'}}});
assert(positionals.length===2,usage);
const [source,dest]=positionals,file=verify(localPath(source)),home=path.dirname(file);
const brief=checkBrief(JSON.parse(read(file).toString()));
const {id,name,era,role}=brief,[meta]=selectProfiles([{id,name,era,role}]);
const load=n=>{const p=verify(path.resolve(home,n));assert(fs.statSync(p).size<48e6,'Image too large: '+n);return read(p)};

const keys=['front','turnaround','back','side'].filter(k=>brief.images[k]);
const decoded=await decodeAll(keys.map(k=>load(brief.images[k])));
const img=Object.fromEntries(keys.map((k,i)=>[k,decoded[i]]));
const front=frontPlate(img.front,brief.background);
const sheet=keys.length>1?sheetPlate(img,brief.background):null;
const write=fresh(dest),out=localPath(dest),dir=n=>fresh(path.join(out,n)),at=(...n)=>path.join(out,...n);
dir('reference')(id+'.png',front.buffer);
if(sheet)dir('turnaround')(id+'.png',sheet.buffer);
const plan=draft(brief,plate(front.buffer),sheet&&plate(sheet.buffer,true));
const profiles=dir('profiles');
profiles('cast.json',[meta]);profiles(id+'.json',plan.recipe);
if(plan.guide)profiles('turnarounds.json',{[id]:plan.guide});
const review=dir('review'),plates=new Map([['front',front.buffer],...(sheet?[['sheet',sheet.buffer]]:[])]);
for(const [n,b] of await drawSheets(plates,planSheets(plan)))review(n,b);
const report={format:'cc-create/1',id,brief:digest(read(file)),plate:front.map,measured:plan.measure,notes:plan.notes};
for(const n of plan.notes)console.log('Note:',n);
if(values.plan||!brief.layers.length){
  write('report.json',report);
  console.log('Planned '+id+'. Look at '+at('review')+', then add or correct entries in the brief.');
}else{
  const run=(script,...args)=>new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,[path.join(root,'tools',script),...args],{cwd:root,windowsHide:true});
    let log='';for(const s of [child.stdout,child.stderr])s.on('data',d=>{log+=d});
    child.on('error',reject);
    child.on('close',code=>code?reject(Error(script+' failed\n'+log)):(console.log(log.trim()),resolve()));
  });
  await run('ten.mjs',at('reference'),at('model'),'--profiles',at('profiles'),...(sheet?['--turnarounds',at('turnaround')]:[]),
    ...(values.size?['--size',values.size]:[]),...(values.clips?['--clips',values.clips]:[]));
  await run('proof.mjs',at('model'),at('proof'),'--profiles',at('profiles'),
    '--angles','front,quarter,profile,back,face,bust,clay,turn,boots,side,mask,mask-side');
  await run('likeness.mjs',at('reference'),at('proof'),at('likeness'),'--profiles',at('profiles'));
  const shot=n=>read(at('proof',id+'-'+n+'.png'));
  report.outline=outlineReport(plan,decodePNG(shot('mask')),sheet&&decodePNG(shot('mask-side')));
  const {trial}=JSON.parse(read(at('likeness','likeness.json')).toString()).results[0];
  report.face={correlation:trial.face.corr,eyes:trial.eyes.corr,brightness:trial.face.brightness,offset:[trial.dx,trial.dy]};
  report.model=JSON.parse(read(at('model','build.json')).toString()).models[0];
  for(const n of ['front','back','profile','face','quarter','bust','turn','side'])plates.set(n+'-render',shot(n));
  for(const [n,b] of await drawSheets(plates,[board(plan)]))review(n,b);
  write('report.json',report);
  console.log(`Outline match: front ${report.outline.front.iou}${report.outline.side?', side '+report.outline.side.iou:''}. Face match: ${report.face.correlation}.`);
  for(const h of report.outline.hints)console.log(' -',h);
  console.log('Model: '+at('model',id+'.glb')+'\nCompare: '+at('review','board.jpg'));
}
