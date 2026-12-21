// Verify the actual shared boundary across both facial texture charts
// and the neckline. At identical normalized weights a seam follows every
// linear skinning transform, including instants between animation samples.
import assert from 'node:assert/strict';
import {anatomy} from '../tools/studio/anatomy.mjs';
import {contactShade} from '../tools/studio/cavity.mjs';
import {bone,rig} from '../tools/studio/rig.mjs';
import {pick,get} from '../tools/studio/files.mjs';
import {normWeights} from '../src/studio/geom.mjs';

const key=v=>v.map(x=>Math.round(1e5*x)).join('/');
const weights=v=>normWeights(v,bone).map(([i,f])=>[i,Math.round(65535*f)]).sort((a,b)=>a[0]-b[0]);
let total=0;
for(const {id} of pick()){
  const profile=JSON.parse(get('examples/ten/'+id+'.json'));
  const [cx,eye,span,nose,mouth]=profile.face;
  // A narrow offset lash, nostril and mouth crease force the registration
  // to execute even on a clean checkout without any source photographs.
  const front={get:(x,y)=>{
    const dx=Math.abs(x-cx);
    const bump=(u,r)=>Math.exp(-((u/r)**2));
    const a=bump(dx-span/2,9)*bump(y-eye+6,1.8);
    const b=bump(dx-9,3.7)*bump(y-nose+3,2.1);
    const c=bump(dx,13)*bump(y-mouth-2,1.5);
    return profile.skin.map(q=>q*(1-.96*Math.max(a,b,c)));
  },mean:()=>128};
  if(profile.hair.style==='bald'){
    const [x,eye,,,,,half]=profile.face;
    const start=profile.cranium;
    front.inside=(u,v)=>v>=start&&((u-x)/half)**2+((v-eye)/(eye-start))**2<=1;
  }
  const ctx={profile,rig:rig(profile),front,parts:[],patterns:[]};
  anatomy(ctx);
  if(profile.hair.style==='bald'){
    const [a,b]=ctx.crownRange;
    assert(a>=.869&&a<.985&&b<=1.074);
    contactShade(ctx);
  }else assert.equal(ctx.crownRange,undefined);
  assert(ctx.registration.eyeOffsets.every(v=>v<-.62),id+' eyelid shift');
  assert(ctx.fitted.lowest>.33&&ctx.fitted.amount>0);
  assert(ctx.head.every(m=>m.p.length===m.access.length&&m.access.every(v=>v>=0&&v<=1)));
  assert(ctx.nasal&&Number.isFinite(ctx.nasal.dv),id+' nostril fit');
  const N=ctx.parts.find(m=>m.name==='Throat'),points=new Map();
  assert(N?.faces.length);
  if(profile.hair.style==='bald'){
    const seen=new Map();
    for(const part of [...ctx.head,N])part.p.forEach((p,i)=>{
      const k=key(p);
      if(seen.has(k))assert(Math.abs(part.access[i]-seen.get(k))<1e-4);
      seen.set(k,part.access[i]);
    });
  }
  for(const M of ctx.head)M.p.forEach((p,i)=>{
    const k=key(p);
    if(points.has(k))assert.deepEqual(points.get(k),weights(M.w[i]),id+' facial seam');
    points.set(k,weights(M.w[i]));
  });
  const cut=N.p[0][1];
  let joined=0;
  for(let j=0;j<N.p.length;j++){
    if(N.p[j][1]!==cut)continue;
    assert.deepEqual(points.get(key(N.p[j])),weights(N.w[j]),id+' neckline');
    joined++;
  }
  assert(joined>100);
  assert(ctx.head.every(m=>m.p.every(q=>q[1]<=cut)));
  total+=joined-1;
}
console.log('PASS',total,'shared head and neck weights over',pick().length,'identities');
