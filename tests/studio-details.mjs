// Run with no plates, GPU or external DCC. Exercise the same named supports that
// the textured exporter uses and move the host mesh under every shared seam.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {project} from '../src/studio/contact.mjs';
import {detailGarments} from '../src/studio/details.mjs';
import {Surface,surface,weights} from '../src/studio/geom.mjs';
import {wardrobe} from '../tools/studio/tailoring.mjs';

const front={get:()=>[75,130,115],mean:()=>114,inside:()=>true,cloth:()=>0};
function dummy(){
  const ctx={parts:[],patterns:[],front,profile:{details:[]}};
  const M=new Surface(ctx,'Host');
  surface(M,2,2,(u,v)=>({p:[u*100,v*100,10+30*v],w:weights('Chest','Waist',v)}));
  ctx.patterns.push({layer:{name:'Host'},M});
  return ctx;
}
const ctx=dummy();
const panel=[[21,10,77,10],[21,90,77,90]];
const sample=project(ctx.parts);
assert.equal(sample(-2,-1),undefined);
assert.deepEqual(sample(50,50).p,[50,50,25]);
ctx.profile.details.push(
 {on:'Host',name:'Pocket',features:[{panel,lift:6,corner:5,step:4,returnDepth:3}]},
 {on:'Pocket',name:'Fastening',features:[
   {line:[[33,31],[46,38],[62,31]],radius:1.22,lift:2},
   {studs:[[40,38,3],[62,38,3]],anchor:[50,25],rim:true}
 ]}
);
const base=structuredClone(ctx.parts[0].p),initial=structuredClone(ctx.parts[0].w);
detailGarments(ctx);
const [support,pocket,wall,stitches,clasps]=ctx.parts;
assert.deepEqual(support.p,base);
assert.deepEqual(support.w,initial);
const move=(p,w)=>p.map((x,c)=>x+w.reduce((s,[b,q])=>s+q*(b==='Chest'?c*13:7-c*15),0));
for(const [i,p] of pocket.p.entries()){
  const w=pocket.w[i].find(([k])=>k==='Waist')[1];
  assert(Math.abs(w-p[1]*.01)<1e-8);
  assert(p[2]>10+.30*p[1]);
}
const count=wall.p.length/4;
for(let i=0;i<count;i++){
  const p=wall.p[i],j=pocket.p.findIndex(q=>p.every((x,k)=>x===q[k]));
  assert(j>=0);
  assert.deepEqual(move(p,wall.w[i]),move(pocket.p[j],pocket.w[j]));
  assert.deepEqual(wall.w[i+3*count],pocket.w[j]);
  assert(wall.p[i+3*count][2]<10+.30*p[1]);
}
assert(wall.normals().n[7][1]<-.98);
assert(stitches.w.some(w=>JSON.stringify(w)!==JSON.stringify(stitches.w[0])));
for(const w of clasps.w)assert.deepEqual(w,clasps.w[0]);
for(const [on,feature,why] of [
 ['Invalid',{panel},/Missing support/],
 ['Host',{panel:panel.slice(0,1)},/Missing section/],
 ['Host',{line:[[7,1],[7,1]]},/Duplicate point/],
 ['Host',{panel,anchor:[422,333]},/Cannot place/],
 ['Host',{studs:[[2,4,-2]]},/Bad fastener/],
 ['Host',{panel,material:'mystery'},/Unknown finish/],
]){
  const m=dummy();m.profile.details=[{on,name:'Test',features:[feature]}];
  assert.throws(()=>detailGarments(m),why);
}
const sampleShoulder=dummy();
sampleShoulder.profile.details=[{on:'Host',name:'Upper pocket',features:[{
  panel:[[5,-10,95,-10],[5,60,95,60]],lift:4,returnDepth:3
}]}];
detailGarments(sampleShoulder);
const shoulderWall=sampleShoulder.parts.at(-1);
const edge=shoulderWall.p.length/4;
assert(shoulderWall.p.some(q=>q[1]<0));
for(let i=3*edge;i<4*edge;i++){
  const [x,y,z]=shoulderWall.p[i];
  assert(x>=0&&x<=100&&y>=0&&y<=100);
  assert(Math.abs(z-(7+.30*y))<.0001);
}

const read=name=>JSON.parse(readFileSync(new URL('../examples/ten/'+name+'.json',import.meta.url)));
let total=0;
for(const {id} of read('cast')){
  const profile=read(id),state={front,profile,patterns:[],parts:[]};
  const initial=structuredClone(profile);
  wardrobe(state);
  assert.deepEqual(profile,initial);
  for(const {n,M,layer} of state.patterns){
    if(!layer.binding?.fold)continue;
    const folded=state.parts.find(q=>q.name===layer.name+' fold');
    const first=Math.round(n*(.5+layer.binding.fold.start/360));
    for(let j=0;j<=(n-first)*2;j++){
      const k=(first+j)%n;
      assert.deepEqual(folded.p[j],M.p[k]);
      assert.deepEqual(folded.w[j],M.w[k]);
    }
    for(const p of folded.p)assert(p.every(Number.isFinite));
  }
  const names=new Set(profile.details.map(group=>group.name));
  for(const part of state.parts){
    if(!names.has(part.name))continue;
    assert(part.faces.length>0);
    for(const w of part.w){
      assert(w.length>0&&w.length<=4);
      assert(Math.abs(w.reduce((a,b)=>a+b[1],0)-1)<1e-6);
    }
    total+=part.faces.length/3;
  }
  for(const name of names)assert(state.parts.some(t=>t.name===name),id+' / '+name);
}
assert(total>0);
console.log('Pose-matched panel seams, rigid hardware, missing supports, all ten dry patterns',total);
