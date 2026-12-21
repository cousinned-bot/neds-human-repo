// Experimental CPU guard for one proposed cloth step, in metres. The caller
// owns detection and supplies disjoint features and a candidate separating axis.
// All displacement is measured from the same detection instant, not the last
// solver iteration. See docs/planar-contact.md for the integration contract.
export function limitContactStep({start,delta,kinematic,pairs,radius,margin=0,relax=.95}){
  const count=start.length/3;
  if(!Number.isInteger(count)||!count||delta.length!==start.length||kinematic.length!==count||
    ![radius,margin,relax].every(Number.isFinite)||margin<0||radius<=margin||relax<=0||relax>=1||
    !start.every(Number.isFinite)||!delta.every(Number.isFinite))throw Error('Invalid step or bounds');
  const factors=new Float64Array(count).fill(1);
  const cap=.5*relax*(radius-margin);
  const fail=(reason,index)=>({ok:false,reason,index});
  for(let i=0;i<count;i++){
    const d=Math.hypot(delta[i*3],delta[i*3+1],delta[i*3+2]);
    if(d<=cap)continue;
    if(kinematic[i])return fail('subdivide motion',i);
    factors[i]=cap/d;
  }
  for(let k=0;k<pairs.length;k++){
    const {a,b,axis}=pairs[k];
    if(!((a.length===1&&b.length===3)||(a.length===3&&b.length===1)||(a.length===2&&b.length===2))||
      new Set([...a,...b]).size!==4||![...a,...b].every(i=>Number.isInteger(i)&&i>=0&&i<count)||
      axis.length!==3||!axis.every(Number.isFinite))throw Error('Invalid feature pair');
    const length=Math.hypot(...axis);
    if(!Number.isFinite(length)||length<1e-12)return fail('uncertified axis',k);
    const dot=(x,i)=>(x[i*3]*axis[0]+x[i*3+1]*axis[1]+x[i*3+2]*axis[2])/length;
    // The supplied axis points from A towards B. Test every vertex.
    const lo=Math.max(...Array.from(a,i=>dot(start,i))),hi=Math.min(...Array.from(b,i=>dot(start,i)));
    const budget=(hi-lo-margin)*relax;
    if(!Number.isFinite(budget)||budget<=1e-10)return fail('no strict clearance',k);
    function side(ids,sign,edge){
      const rows=Array.from(ids,i=>({i,slack:sign*(edge-dot(start,i)),toward:sign*dot(delta,i)}));
      const need=r=>r.toward-r.slack;
      return {rows,want:Math.max(0,...rows.map(need)),fixed:Math.max(0,...rows.filter(r=>kinematic[r.i]).map(need))};
    }
    const left=side(a,1,lo),right=side(b,-1,hi);
    // Preserve the full driven trajectory or reject the whole proposal. Never
    // rescale the wearer to make a clothing proposal pass.
    if(left.fixed+right.fixed>budget)return fail('subdivide motion',k);
    const fraction=left.want/(left.want+right.want||1);
    const share=Math.max(left.fixed,Math.min(budget-right.fixed,budget*Math.max(.05,Math.min(.95,fraction))));
    for(const [s,room] of [[left,share],[right,budget-share]]){
      for(const {i,slack,toward} of s.rows){
        if(kinematic[i]||toward<=0)continue;
        factors[i]=Math.min(factors[i],(slack+Math.max(0,room))/toward);
      }
    }
  }
  const step=Float64Array.from(delta,(v,j)=>v*factors[Math.floor(j/3)]);
  return {ok:true,step,factors};
}
