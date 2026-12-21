// Pose QA for the studio exports. Run separately from the static comparison.
import { parseArgs } from 'node:util';
import assert from 'node:assert/strict';
import { inStudio, studio, inspect } from './compare-characters.mjs';
import { pick, input, fresh, digest, get, profileInput } from './studio/files.mjs';
import { poseCheck } from './studio/pose-check.mjs';

const {positionals,values}=parseArgs({allowPositionals:true,options:{profiles:{type:'string'},
  ids:{type:'string'},steps:{type:'string'},tile:{type:'string'},angles:{type:'string'},
  clips:{type:'string'},clay:{type:'boolean'},contact:{type:'boolean'}
}});
assert(positionals.length===2,'node tools/actions.mjs model-directory new-report-directory [--steps 9] [--tile 224] [--angles 30,145]');
const [source,dest]=positionals;
const list=pick(values.ids,values.profiles), steps=Number(values.steps??9),tile=Number(values.tile??224);
const angles=(values.angles??'30').split(',').map(Number),selection=values.clips?.split(',');
assert(Number.isInteger(steps)&&steps>1&&steps<=240&&Number.isInteger(tile)&&tile>=112&&tile<=768);
assert(angles.length>0&&angles.length<=3&&angles.every(x=>Number.isFinite(x)&&Math.abs(x)<=360));
const report=[], files=new Map(), write=fresh(dest);
await inStudio(files,async (page,origin)=>{
  if(values.contact)for(const mod of ['contacts','crossings']){
    files.set(origin+mod+'.mjs',{contentType:'text/javascript',body:get('tools/studio/'+mod+'.mjs')});
  }
  for(const {id} of list){
    const model=input(source,id+'.glb'),info=inspect(model,id+'.glb');
    assert(info.animationCount&&info.jointCount===52);
    files.set(origin+'a.glb',{contentType:'model/gltf-binary',body:model});
    if(report.length)await page.reload();
    await page.evaluate(studio,{labels:['A'],reference:false,motion:true});
    const contact=values.contact?JSON.parse(profileInput(values.profiles,id)):null;
    const {jpeg,...audit}=await page.evaluate(poseCheck,{steps,selection,tile,angles,clay:values.clay,contact});
    write(id+'.jpg',Buffer.from(jpeg,'base64'));
    const sum=k=>audit.result.reduce((s,r)=>s+r[k],0);
    const summary={id,sha256:digest(model),clips:audit.result.length,steps,
      ...Object.fromEntries(['high','low','sampled'].map(k=>[k,sum(k)]))};
    write(id+'.json',{...summary,...audit});report.push(summary);
    console.log(id,summary.clips+' clips,',audit.vertices+' vertices,',steps+' poses each,',
      'stretch/compression per 1k',...[summary.high,summary.low].map(v=>(v*1000/summary.sampled).toFixed(3)));
  }
});
write('motion.json',{format:'cc-motion/1',models:report});
