import { parseArgs } from 'node:util';
import { at } from '../src/studio/geom.mjs';
import assert from 'node:assert/strict';
import { pick, input, fresh, digest, profileInput } from './studio/files.mjs';
import { plate,expose } from './studio/materials.mjs';
import { rig,motion } from './studio/rig.mjs';
import { register } from './studio/views.mjs';
import { anatomy } from './studio/anatomy.mjs';
import { contactShade } from './studio/cavity.mjs';
import { wardrobe } from './studio/tailoring.mjs';
import { groom } from '../src/studio/groom.mjs';
import { exportCharacter } from './studio/export.mjs';

const {positionals,values}=parseArgs({allowPositionals:true,options:{profiles:{type:'string'},
  ids:{type:'string'},size:{type:'string'},clips:{type:'string'},turnarounds:{type:'string'}
}});
assert(positionals.length===2,'node tools/ten.mjs reference-directory new-directory [--ids 01-mira] [--profiles directory] [--size 2048] [--clips idle,walk]');
const [source,dest]=positionals;
const list=pick(values.ids,values.profiles),size=Number(values.size??2048);
assert([1024,2048,3072,4096].includes(size));
const clips=values.clips==='none'?[]:values.clips?.split(',')??Object.keys(motion.clips);
assert(clips.every(c=>Object.hasOwn(motion.clips,c))&&new Set(clips).size===clips.length,'Unknown or duplicate clip');
const write=fresh(dest);
function make(meta){
  const {id}=meta;
  const recipe=profileInput(values.profiles,id),data=JSON.parse(recipe);
  assert(data.id===undefined||data.id===id,'Conflicting recipe id');
  const profile={...data,...meta};
  const buf=input(source,id+'.png',20e6);
  const ctx={profile,rig:rig(profile),parts:[],patterns:[],front:expose(plate(buf),profile.exposure,profile.face[5]),
    recipe:digest(recipe),reference:digest(buf)};
  if(values.turnarounds){
    const study=input(values.turnarounds,id+'.png',20e6);
    const guide=JSON.parse(profileInput(values.profiles,'turnarounds'))[id];
    assert(guide,'Missing registration data for '+id);
    register(ctx,expose(plate(study,true),profile.exposure,at(guide.vertical,profile.face[5],true)[1]),guide);
    ctx.study.digest=digest(study);
  }
  anatomy(ctx);
  wardrobe(ctx);
  groom(ctx);
  contactShade(ctx);
  const {glb,summary}=exportCharacter(ctx,{size,clips});
  write(id+'.glb',glb);
  console.log(id,summary.triangles,'triangles,',summary.joints,'joints,',summary.clips,
    'clips,',glb.length,'bytes, atlas',Math.round(summary.coverage*100)+'%');
  return {...summary,bytes:glb.length,sha256:digest(glb),reference:ctx.reference,recipe:ctx.recipe,turnaround:ctx.study?.digest};
}
write('build.json',{format:'cc-studio/1',models:list.map(make)});
