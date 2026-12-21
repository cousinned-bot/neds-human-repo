import assert from 'node:assert/strict';
import {readGroom,quality} from '../src/groom-data.js';
import {sample,controls} from '../src/face-takes.js';

const strand={groom_group_id:0,groom_guide:0,groom_width:.00008,rootColorLinear:[.5,.2,.1]};
const curves=(coordinateSpace,points,unitScaleToMeters=1,exportTransform={})=>({
  format:'mesh2hair.curves.v3',coordinateSpace,unitScaleToMeters,exportTransform,strands:[{...strand,points}]
});
const target=[1,2,3,4,5,6],frame='ue5MetaHumanCentimeters';
for(const doc of [
  curves('threeYUpNormalized',target),
  curves('blenderZUpMeters',[1,-3,2,4,-6,5]),
  curves(frame,[300,-100,200,600,-400,500],.01),
  curves(frame,[100,300,200,400,600,500],.01,{targetImportFrame:'ue5InterchangeXZY'})
])assert.deepEqual(readGroom(doc).curves[0].path.flat(),target);
const a=curves('threeYUpNormalized',target);
a.strands=Array.from({length:1500},(_,j)=>({...a.strands[0],groom_group_id:j%5}));
a.strands.push({...a.strands[0],groom_guide:1});
for(const [name,[n]] of Object.entries(quality)){
  const g=readGroom(a,name);
  assert.equal(g.guides,1);assert.equal(g.curves.length,n);assert.ok(g.counts.every(v=>v>0));
}
assert.equal(new Set(controls).size,52);
const clip={frames:[[0,{}],[1,{jawOpen:.8}]]};
assert.equal(sample(clip,.5).jawOpen,.4);
assert.equal(sample({...clip,step:true},.5).jawOpen,0);
assert.equal(sample({...clip,step:true},1).jawOpen,.8);
console.log('Passed coordinate, group, budget and interpolation checks.');
