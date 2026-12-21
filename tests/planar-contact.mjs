// Controlled contact challenges using actual body triangles and sewn vertices.
// These are prescribed steps, not clips or an all-pairs fit audit.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {decodeBodyData,Body} from '../src/body.js';
import {fitTrousers} from '../src/garment/trousers.js';
import {TriMeshQuery} from '../src/geom/closest.js';
import {limitContactStep} from '../src/garment/planar-contact.js';

const e={start:[-.01,0,0,.01,0,0,0,-.01,.002,0,.01,.002],
  delta:[0,0,.004,0,0,.004,0,0,-.004,0,0,-.004],
  pairs:[{a:[0,1],b:[2,3],axis:[0,0,1]}],kinematic:[0,0,0,0],radius:.02};
const guarded=limitContactStep(e);
assert.ok(guarded.ok&&guarded.step[2]>0&&guarded.step[2]<.001);
assert.ok(guarded.step[2]<.002+guarded.step[8]);
assert.equal(limitContactStep({...e,kinematic:[1,1,0,0]}).reason,'subdivide motion');
assert.equal(limitContactStep({...e,start:e.start.map((v,i)=>i%3===2?0:v)}).reason,'no strict clearance');
assert.equal(limitContactStep({...e,pairs:[],radius:.002}).step[2],.00095);
const typed=limitContactStep({...e,pairs:[{a:Uint32Array.of(0,1),b:Uint32Array.of(2,3),axis:[0,0,1]}]});
assert.deepEqual(typed.step,guarded.step);
const data=fs.readFileSync('assets/body/body.bin');
const d=decodeBodyData(JSON.parse(fs.readFileSync('assets/body/body.json','utf8')),
  data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength));
function challenge(gender){
  const body=new Body(d);body.update({...body.sliders,gender});
  const P=body.positions,original=P.slice();
  const input={positions:P.slice(),bodyTris:d.bodyTris,bodyVertexCount:d.bodyVertexCount,
    skinIndex:d.skinIndex,skinWeight:d.skinWeight,joints:body.joints.slice(),parents:d.parents,
    boneNames:d.bones.map(b=>b.name),waistHeight:body.measurements.waistHeightM,
    stature:body.measurements.heightCm/100,palettes:[]};
  const garment=fitTrousers(input),p=garment.positions,q=new TriMeshQuery(P,d.bodyTris);
  let tested=0,crossings=0,min=Infinity,free=0;
  // Use interior closest points so the unguarded ray really hits the triangle.
  // Prescribe 0.25 mm of body motion and try to put cloth 1 mm behind the old surface.
  for(let j=0;j<p.length;j+=3){
    const cloth=Array.from(p.slice(j,j+3));
    if(!q.closest(...cloth,.01)||q.sd<=0||q.dist<.002||q.dist>.008||Math.min(q.b0,q.b1,q.b2)<.05)continue;
    const anchor=[q.cx,q.cy,q.cz],n=cloth.map((x,i)=>(x-anchor[i])/q.dist);
    const tri=Array.from(d.bodyTris.slice(q.tri*3,q.tri*3+3)).flatMap(i=>Array.from(P.slice(i*3,i*3+3)));
    const advance=n.map(x=>.00025*x),prescribed=[...advance,...advance,...advance];
    const args={start:[...tri,...cloth],delta:[...prescribed,...n.map(x=>-x*(q.dist+.001))],
      pairs:[{a:[0,1,2],b:[3],axis:n}],kinematic:[1,1,1,0],radius:.024,margin:.0005};
    const r=limitContactStep(args);
    assert.ok(r.ok,r.reason);assert.deepEqual(Array.from(r.step.slice(0,9)),prescribed);
    const gap=step=>n.reduce((s,x,i)=>s+x*(cloth[i]+step[9+i]-anchor[i]-advance[i]),0);
    assert.ok(gap(args.delta)<0);
    const safe=gap(r.step);
    min=Math.min(min,safe);if(safe<=.0005)crossings++;
    const lateral=[-n[2]*.003,0,n[0]*.003];
    const slide=limitContactStep({...args,delta:[...prescribed,...lateral]});
    if(slide.ok&&slide.factors[3]===1)free++;
    tested++;
  }
  assert.deepEqual(P,original);
  assert.ok(tested>20);assert.equal(crossings,0);assert.equal(free,tested);
  return {gender,tested,remainingCrossings:crossings,fullSlides:free,minGapMm:min*1000};
}
console.log(JSON.stringify([challenge(0),challenge(1)]));
