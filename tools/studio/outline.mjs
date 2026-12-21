// Compare the outline of the finished model with the plates it was drafted
// from, and turn the largest differences into something to act on.
import {at,round,abs,min,max} from '../../src/studio/geom.mjs';
const runs=(f,w)=>{let l=-1,r=-1,n=0;for(let x=0;x<w;x++)if(f(x)){if(l<0)l=x;r=x;n++}return [l,r,n]};
function compare(tag,plateRow,maskRow,p,layers){
  let both=0,any=0;const rows=[];
  for(let y=p.top;y<=p.sole;y+=2){
    const a=plateRow(y),b=maskRow(y);let i=0,u=0;
    for(let x=0;x<a.length;x++){i+=a[x]&b[x];u+=a[x]|b[x]}
    both+=i;any+=u;
    const A=runs(x=>a[x],a.length),B=runs(x=>b[x],b.length);
    if(A[2]&&B[2])rows.push([y,A[0]-B[0],B[1]-A[1]]);
  }
  // Collect neighbouring rows that miss by the same sign on the same edge.
  const hints=[],names=tag==='front'?['left edge','right edge']:['front','back'];
  for(const c of [1,2]){
    let run=[];
    const flush=()=>{
      if(run.length>=9){
        const d=run.reduce((s,r)=>s+r[c],0)/run.length,[a,b]=[run[0][0],run.at(-1)[0]];
        const who=layers.filter(l=>l.knots[0][0]<b&&l.knots.at(-1)[0]>a).map(l=>l.name).join(' / ');
        hints.push([abs(d)*run.length,`${tag==='front'?'Front':'Side'} view, rows ${a}-${b}: the ${names[c-1]} is about ${round(abs(d))} px too ${d>0?'far out':'far in'}${who?' ('+who+')':''}`]);
      }
      run=[];
    };
    for(const r of rows){if(abs(r[c])<9||run.length&&Math.sign(run[0][c])!==Math.sign(r[c]))flush();if(abs(r[c])>=9)run.push(r)}
    flush();
  }
  return {iou:+(both/any).toFixed(3),hints};
}
export function outlineReport({recipe:p,guide,m,reg},front,side){
  const h=p.sole-p.top,z=1024/(1.065*h),W=1024;
  const row=img=>y=>{
    const v=round(512+z*(y-p.top-h/2)),out=new Uint8Array(W);
    for(let x=0;x<W;x++){
      const u=round(img.w/2+z*(x-512));
      if(u>=0&&u<img.w&&v>=0&&v<img.h&&img.data[(v*img.w+u)*img.n+3]>127)out[x]=1;
    }
    return out;
  };
  const paint=(parts,c,k)=>{const out=new Uint8Array(W);
    for(const [l,r] of parts)for(let x=max(0,round(512+(l-c)/k));x<=min(W-1,round(512+(r-c)/k));x++)out[x]=1;
    return out};
  const F=compare('front',y=>paint(m.rows[y],p.center,1),row(front),p,p.layers);
  const res={front:{iou:F.iou},hints:F.hints};
  if(side&&guide){
    // The render is centred on the model, the plate on the hips. Line them up
    // first, and report only what is left.
    const src=y=>{const s=reg.span(y);return paint(s?[s]:[],guide.axis,reg.k)},own=row(side);
    const layers=p.layers.filter(l=>l.shape!=='arm'),slide=d=>y=>{const r=own(y),o=new Uint8Array(W);for(let x=0;x<W;x++)o[x]=r[x+d]??0;return o};
    let S=null;
    for(let d=-48;d<=48;d+=4){const c=compare('side',src,slide(d),p,layers);if(!S||c.iou>S.iou)S={...c,d}}
    res.side={iou:S.iou,shift:S.d};res.hints=res.hints.concat(S.hints);
  }
  res.hints=res.hints.sort((a,b)=>b[0]-a[0]).slice(0,10).map(q=>q[1]);
  return res;
}
