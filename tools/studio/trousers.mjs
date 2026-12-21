// A pair of legs branches from a shared trouser seat at the inseam. Above
// that row join each front/back centre seam to its mirror. Below it each
// ring closes on itself. The skinning and normals have the same topology.
import { abs,PI,sin,cos,at,min,max,clamp,fade,mix,signed,add,unit,round,blend } from '../../src/studio/geom.mjs';
export function draft(profile,layer,s,rows){
  if(layer.shape!=='leg'||rows[0].y>profile.j.hip[1]||layer.fork===false)return;
  const start=rows[0].y,end=rows.at(-1).y;
  const h=layer.fork??(profile.j.hip[1]+82);
  const split=clamp(round((h-start)/(end-start)*(rows.length-1)),1,rows.length-1);
  const y0=rows[split].y;
  for(const row of rows){
    const {y}=row;
    const [dx,,,,bias=0]=at(layer.knots,y);
    const inside=max(0,y-y0);
    const ease=fade(y0-145,y0,y);
    // Rise of the medial edge at the crotch. Keep the front fuller than
    // a linear interpolation to avoid a heart-shaped dip at the fly.
    const f=max(0,1-(1-ease)**.35);
    row.cut={cx:profile.center+bias,dx,f,free:fade(0,67,inside)};
  }
  return split;
}
export function legShape(row,u,power,s){
  const {cx,dx,f,free}=row.cut;
  const t=s===1?u:1-u,phi=PI*t,a=phi*2-PI/2;
  const sx=sin(a),cz=cos(a);
  const w=row.widths[s>0?1:0],medial=row.widths[s>0?0:1];
  const X0=signed(sin(phi),power)*(w+dx);
  const X1=dx+signed(sx,power)*(sx<0?mix(dx,medial,free):w);
  const span=s*mix(X0,X1,f);
  const dist=mix(signed(cos(phi),power),signed(cz,power),f);
  const c=mix(0,1,fade(0,1,f));
  return {a:s*a,sx:s*mix(sin(phi),sx,c),cz:mix(cos(phi),cz,c),X:cx+span,dist};
}
export function seamJoin(pair){
  const [{M:A,n,m,split},{M:B}]=pair;
  if(!split)return;
  for(const M of [A,B]){
    for(let i=split;i<=m;i++){
      const l=i*(n+1),r=l+n;
      M.p[r]=M.p[l];M.w[r]=M.w[l];M.weld[r]=l;
    }
  }
  for(let i=0;i<=split;i++){
    const l=i*(n+1);
    for(const j of [0,n]){
      if(i===split&&j)continue;
      const a=l+j,b=l+(i===split?0:n-j);
      const p=A.p[a].map((x,k)=>(x+B.p[b][k])*.5);
      const w=blend(A.w[a],B.w[b],.5);
      A.p[a]=B.p[b]=p; A.w[a]=B.w[b]=w;
      if(i===split){
        A.p[l+n]=B.p[l+n]=p; A.w[l+n]=B.w[l+n]=w;
      }
    }
  }
  A.normals();B.normals();
  for(let i=0;i<=split;i++){
    const l=i*(n+1);
    for(const j of [0,n]){
      const a=l+j,b=l+n-j;
      A.n[a]=B.n[b]=unit(add(A.n[a],B.n[b]));
    }
  }
}
