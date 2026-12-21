import assert from 'node:assert/strict';
import {rootMap} from '../src/studio/curls.mjs';

// The same cap at two scales must yield the same area quantiles. A
// central patch of a disk gets proportionally fewer roots than its rim.
const flat=n=>rootMap((a,v)=>[n*v*Math.sin(a),0,n*v*Math.cos(a)]);
const A=flat(1),B=flat(100);
for(let i=0;i<513;i++){
  const u=(i*.61803398874989)%1,v=i/512;
  const [a,r]=A(u,v),[q,t]=B(u,v);
  assert(Math.abs(a-(u-.5)*2*Math.PI)<1e-9);
  assert(Math.abs(q-a)<1e-9&&Math.abs(t-r)<1e-9);
  assert(r>=0&&r<=1);
  if(i>0)assert(A(u,v-1/512)[1]<r);
}
assert(A(.5,.5)[1]>.63&&A(.5,.5)[1]<.73);
// Double the growth area in the back half, keeping the same v interval.
const swept=rootMap((a,v)=>[Math.sin(a),v*(1.5-.69*Math.cos(a)),Math.cos(a)]);
let lo=0;
for(let i=0;i<3000;i++)if(Math.abs(swept(i/3000,.5)[0])>Math.PI/2)lo++;
assert(lo>1850&&lo<2020,lo);
console.log('PASS root density over the crown and a longer nape, with and without a scale change.');
