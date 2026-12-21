// Inspect the aperture of each eye against the unchanged globe on the
// real editor head. These tests run offline without the portrait plates.
import assert from 'node:assert/strict';
import {Body} from '../src/body.js';
import {data as d} from '../tools/studio/rig.mjs';
import {eyesOf,adjustPins,portraitParams} from '../src/portrait.js';
import {traceEyeLight} from '../src/brows.js';
import {lidLight,eyeShadeStrength} from '../src/studio/lid-light.mjs';
import {project} from '../src/studio/contact.mjs';
import {dot,cross,sub} from '../src/studio/geom.mjs';

assert.equal(lidLight([]),null);
assert.equal(eyeShadeStrength({}),0);
assert.equal(eyeShadeStrength({eyeOpen:0,eyeTilt:0}),0);
assert.equal(eyeShadeStrength({reference:{format:'cc-photo/v1'},likeness:.65}),.65);
const chart=[[0,-2,6],[-2,-4,5],[6,1,4],[-5,-2,3]];
const ref=lidLight(chart);
const shifted=lidLight(chart.map(([x,a,b])=>[9-2*x,17+2*a,17+2*b]));
for(const x of [-3,-1,0,1,5])for(const y of [-3,0,1,4]){
  const {v,shade}=ref(x,y),q=shifted(9-2*x,17+2*y);
  assert.ok(Math.abs(q.shade-shade)<1e-8&&Math.abs(q.v-v)<1e-8);
}
const body=new Body(d);
const t=d.bodyTris;
const eyes=d.meta.materialGroups.filter(g=>g.name==='eye-l'||g.name==='eye-r');
assert.equal(eyes.length,2);
const f=eyes.flatMap(g=>Array.from(d.logicalTris.subarray(g.start,g.start+g.count)));
function capture(sliders,portrait={}){
  body.update(sliders,portrait);
  const P=body.positions.slice(),frame=eyesOf(d,P),p=[];
  for(let i=0;i<P.length;i+=3)p.push([(P[i]-frame.x)/frame.unit,(P[i+1]-frame.y)/frame.unit,(P[i+2]-frame.z)/frame.unit]);
  const w=p.map(()=>[[0,1]]),skin=[];
  for(let i=0;i<t.length;i+=3){
    const [x,y,z]=p[t[i]];
    if(Math.abs(x)<77&&Math.abs(y)<34&&z> -13)skin.push(t[i],t[i+1],t[i+2]);
  }
  const tissue=project([{p,w,faces:skin}]),ball=project([{p,w,faces:f}]);
  const aperture=x=>{
    let top=-99,bottom=99;
    for(let i=-96;i<=96;i++){
      const y=i/8;
      if((ball(x,y)?.p[2]??-999)>(tissue(x,y)?.p[2]??-888)){
        top=Math.max(top,y);bottom=Math.min(bottom,y);
      }
    }
    return {size:top-bottom,y:(top+bottom)/2};
  };
  return {P,p,J:body.joints.slice(),aperture,skin};
}

let least=Infinity,small=Infinity,large=0,changes=0;
function inspect(base,target){
  assert.deepEqual(base.J,target.J);
  assert.ok(target.P.every(Number.isFinite));
  for(let i=0;i<base.p.length;i++){
    const [x,y,z]=base.p[i];
    if(i>=d.bodyVertexCount||Math.abs(x)<8||Math.abs(x)>59||Math.abs(y)>20||z< -8)
      assert.deepEqual(target.p[i],base.p[i]);
    if(base.P[3*i+1]!==target.P[3*i+1])changes++;
  }
  for(let j=0;j<base.skin.length;j+=3){
    const [a,b,c]=base.skin.slice(j,j+3);
    const n=p=>cross(sub(p[b],p[a]),sub(p[c],p[a]));
    const u=n(base.p),v=n(target.p),area=dot(u,u);
    if(area>1e-7)least=Math.min(least,dot(u,v)/area);
  }
}
for(const [gender,eyeSpacing] of [[0,-1],[0,1],[.53,.12],[1,-1],[1,1]]){
  const sliders={gender,eyeSpacing,height:gender-.42};
  const base=capture(sliders);
  if(gender===.53){
    let previous;
    for(const eyeOpen of [-.9,.9]){
      body.update(sliders,{eyeOpen,eyeTilt:.62});
      const light=traceEyeLight(d,body,d.meta.groups.find(g=>g.name==='eye-l'));
      const {x,y,unit}=eyesOf(d,body.positions);
      const a=light(x+33*unit,-y-4*unit),b=light(x+33*unit,-y);
      assert.ok(a.shade<b.shade);
      if(previous)assert.ok(a.v>previous.v);
      previous=a;
    }
  }
  const narrow=capture(sliders,{eyeOpen:-1}),wide=capture(sliders,{eyeOpen:1});
  const up=capture(sliders,{eyeTilt:1}),down=capture(sliders,{eyeTilt:-1});
  for(const m of [narrow,wide,up,down])inspect(base,m);
  for(const side of [-1,1]){
    const sizes=[narrow,base,wide].map(m=>m.aperture(33*side).size);
    assert.ok(sizes[0]>1&&sizes[0]+1<sizes[1]&&sizes[1]+1<sizes[2],String(sizes));
    assert.ok(up.aperture(42*side).y>down.aperture(42*side).y);
    small=Math.min(small,sizes[0]);large=Math.max(large,sizes[2]);
  }
  for(const eyeOpen of [-1,1])for(const eyeTilt of [-1,1]){
    const a={eyeOpen,eyeTilt},hold=adjustPins(a,{eyes:1});
    const set=capture(sliders,a);
    inspect(base,set);
    const b=portraitParams({...a,...hold});
    assert.deepEqual(set.P,capture(sliders,b).P);
    const next=capture(sliders,{...b,eyeTilt:-eyeTilt});
    inspect(base,next);
    const delta=q=>q.p.reduce((n,pt,i)=>n+(Math.abs(pt[0])>40?Math.abs(pt[1]-set.p[i][1]):0),0);
    const free=capture(sliders,{...a,eyeTilt:-eyeTilt});
    assert.ok(delta(next)<.65*delta(free));
  }
}
assert.ok(changes>500&&least>.24,'Signed area retention '+least);
console.log('5 eye and head configurations, aperture',small,large,'normalized mm, lowest signed area',least);
