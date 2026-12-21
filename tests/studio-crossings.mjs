import assert from 'node:assert/strict';
import {crossings,crossingMM,overlap} from '../tools/studio/crossings.mjs';
const near=(a,b)=>assert(Math.abs(a-b)<1e-6,a+' != '+b);
const P=[-1,-1,0, 1,-1,0, 0,1,0],Q=[0,-1,-1, 0,-1,1, 0,1,1];
const tri=[0,1,2];
near(overlap(P,0,3,6,Q,0,3,6),1);
near(overlap(P,0,6,3,Q,0,3,6),1);
const a=crossings(P,tri),b=crossings(Q,tri);
near(crossingMM(a,b),1000);
near(crossingMM(b,a),1000);
near(crossingMM(a,a),0);
near(crossingMM(a,crossings(Q,tri,()=>false)),0);
near(crossingMM(a,b.update(Q.map((x,i)=>x+Number(i%3===0)*4))),0);
near(crossingMM(a,b.update(Q)),1000);
near(crossingMM(a,b.update([0,-1,0, 0,-1,1, 0,1,1])),0);
assert.throws(()=>crossings(Q,[1,2,3]));
assert.throws(()=>b.update([]));

// Many disjoint copies, then put them in a different spatial order without
// modifying connectivity. Compare the BVH and the brute-force narrow phase.
const F=[],R=[],S=[];
for(let i=0;i<65;i++){
  const x=i*4;
  R.push(...P.map((v,k)=>k%3===0?v+x:v));
  S.push(...Q.map((v,k)=>k%3===0?v+x+.7*Math.sin(i*174):v));
  F.push(3*i,3*i+1,3*i+2);
}
const A=crossings(R,F),B=crossings(S,F);
function check(){
  let total=0;
  for(let i=0;i<R.length;i+=9)for(let j=0;j<S.length;j+=9)
    total+=1000*overlap(R,i,i+3,i+6,S,j,j+3,j+6);
  assert(total>1000);
  near(crossingMM(A,B),total);
}
check();
for(let i=0;i<S.length;i+=3)S[i]=64*4-S[i];
B.update(S);check();
console.log('PASS triangle crossings and animated bounds');
