import {defaultMotion} from '../src/motion.js';
// Independent samples of the default walk. This measures rejected or damped
// proposals under actual skinning, not an accumulated simulation.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {decodeBodyData,Body} from '../src/body.js';
import {Retargeter,samplePose} from '../src/retarget.js';
import {computePalette,skinPoints} from '../src/pose.js';
import {fitTrousers} from '../src/garment/trousers.js';
import {TriMeshQuery} from '../src/geom/closest.js';
import {limitContactStep} from '../src/garment/planar-contact.js';

const bytes=name=>new Uint8Array(readFileSync('assets/'+name)).buffer;
const d=decodeBodyData(JSON.parse(readFileSync('assets/body/body.json','utf8')),bytes('body/body.bin'));
const retarget=new Retargeter(defaultMotion(),d);
function check(gender){
  const body=new Body(d);body.update({...body.sliders,gender});
  const walk=retarget.createClip('walk',body),nb=d.bones.length;
  const palette=t=>{
    const q=new Float32Array(4*nb),root=[0,0,0];
    samplePose(walk,t,q,root);
    return computePalette(d.parents,body.joints,q,root,new Float32Array(nb*12));
  };
  const phases=Array.from({length:24},(_,i)=>i*walk.duration/24);
  const garment=fitTrousers({positions:body.positions.slice(),bodyTris:d.bodyTris,bodyVertexCount:d.bodyVertexCount,
    skinIndex:d.skinIndex,skinWeight:d.skinWeight,joints:body.joints.slice(),parents:d.parents,
    boneNames:d.bones.map(b=>b.name),waistHeight:body.measurements.waistHeightM,
    stature:body.measurements.heightCm/100,palettes:phases.map(palette)});
  function pose(t){
    const pal=palette(t);
    return [skinPoints(body.positions,d.skinIndex,d.skinWeight,pal,new Float32Array(3*d.bodyVertexCount),d.bodyVertexCount),
      skinPoints(garment.positions,garment.skinIndex,garment.skinWeight,pal,new Float32Array(garment.positions.length))];
  }
  const margin=.0005,radius=.024;
  const rates=[60,240,480].map(hz=>({hz,sampled:0,alreadyNearOrInside:0,subdivide:0,limited:0,untouched:0}));
  // Compare equal time windows. Detect afresh at every subdivision.
  // A limited or rejected step invalidates the unmodified proposal, so we
  // report it rather than carrying an invented correction into the next one.
  for(const base of phases)for(let substep=0;substep<8;substep++){
    const t=base+substep/480,active=rates.filter(r=>substep%(480/r.hz)===0);
    const [skin,cloth]=pose(t),query=new TriMeshQuery(skin,d.bodyTris);
    const after=active.map(r=>pose(t+1/r.hz));
    for(let i=0;i<cloth.length;i+=3){
      const point=Array.from(cloth.slice(i,i+3));
      if(!query.closest(...point,radius))continue;
      if(query.sd<=margin){active.forEach(r=>r.alreadyNearOrInside++);continue;}
      const indices=Array.from(d.bodyTris.slice(query.tri*3,query.tri*3+3));
      const axis=point.map((x,j)=>(x-[query.cx,query.cy,query.cz][j])/query.dist);
      const pack=(s,c)=>[...indices.flatMap(v=>Array.from(s.slice(3*v,3*v+3))),...c.slice(i,i+3)];
      const start=pack(skin,cloth);
      for(let k=0;k<active.length;k++){
        const stats=active[k],end=pack(...after[k]),delta=end.map((x,j)=>x-start[j]);
        const result=limitContactStep({start,delta,kinematic:[1,1,1,0],pairs:[{a:[0,1,2],b:[3],axis}],radius,margin});
        stats.sampled++;
        if(!result.ok){
          assert.equal(result.reason,'subdivide motion');stats.subdivide++;
          if(stats.hz===480&&!stats.first){
            stats.first={t,vertex:i/3,triangle:query.tri,gapMm:query.dist*1000};
            // Re-detect this vertex twice over the very same window.
            stats.first.halves=[0,1].map(h=>{
              const time=t+h/960,[s,c]=pose(time),near=new TriMeshQuery(s,d.bodyTris);
              const pt=Array.from(c.slice(i,i+3));
              if(!near.closest(...pt,radius)||near.sd<=margin)return 'outside test';
              const ids=Array.from(d.bodyTris.slice(near.tri*3,near.tri*3+3));
              const normal=pt.map((x,j)=>(x-[near.cx,near.cy,near.cz][j])/near.dist);
              const get=([skinP,clothP])=>[...ids.flatMap(v=>Array.from(skinP.slice(v*3,v*3+3))),...clothP.slice(i,i+3)];
              const p=get([s,c]),step=get(pose(time+1/960)).map((x,j)=>x-p[j]);
              const half=limitContactStep({start:p,delta:step,kinematic:[1,1,1,0],pairs:[{a:[0,1,2],b:[3],axis:normal}],radius,margin});
              return half.ok?half.factors[3]:half.reason;
            });
          }
          continue;
        }
        if(result.factors[3]<1)stats.limited++;else stats.untouched++;
        for(let j=0;j<9;j++)assert.equal(result.step[j],delta[j]);
        // With linear motion this projection is affine. The initial supports
        // were separated. Verify all three endpoint inequalities independently.
        for(const b of [0,3,6]){
          const gap=axis.reduce((a,n,l)=>a+n*(point[l]+result.step[9+l]-end[b+l]),0);
          assert.ok(gap>=margin-1e-9);
        }
      }
    }
  }
  for(const r of rates)assert.ok(r.sampled>0&&r.sampled===r.untouched+r.limited+r.subdivide);
  return {gender,phases:phases.length,rates};
}
console.log(JSON.stringify([check(0),check(1)]));
