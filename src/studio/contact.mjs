// Depth and interpolated bind weights for a feature anchored to an existing
// fitted panel. Only the named layers participate. Nothing is attached to
// a photo plane, proxy body or bounding sphere.
import {min,max,abs,floor,round,blend,normWeights,lerp} from './geom.mjs';

export function project(parts,view=1) {
  const cells=new Map(),step=17;
  const key=(i,j)=>i+j*4096;
  for(const m of parts){
    const {faces:f,p}=m;
    for(let i=0;i<f.length;i+=3){
      const a=f[i],b=f[i+1],c=f[i+2];
      const A=p[a],B=p[b],C=p[c];
      const dx=B[0]-A[0],dy=B[1]-A[1],ex=C[0]-A[0],ey=C[1]-A[1];
      const det=dx*ey-dy*ex;
      if(abs(det)<1e-6)continue;
      const tri={m,a,b,c,x:A[0],y:A[1],z:A[2],u:B[2]-A[2],v:C[2]-A[2],
        s:ey/det,t:-ex/det,h:-dy/det,k:dx/det};
      const x0=floor(min(A[0],B[0],C[0])/step),x1=floor(max(A[0],B[0],C[0])/step);
      const y0=floor(min(A[1],B[1],C[1])/step),y1=floor(max(A[1],B[1],C[1])/step);
      for(let x=x0;x<=x1;x++)for(let y=y0;y<=y1;y++){
        const id=key(x,y);if(!cells.has(id))cells.set(id,[]);
        cells.get(id).push(tri);
      }
    }
  }
  return (x,y)=>{
    const list=cells.get(key(floor(x/step),floor(y/step)));
    if(!list)return;
    let z=-Infinity,hit,b,c;
    for(const q of list){
      const dx=x-q.x,dy=y-q.y;
      const u=q.s*dx+q.t*dy,v=q.h*dx+q.k*dy;
      if(min(u,v,1-u-v)<-1e-6)continue;
      const d=(q.z+q.u*u+q.v*v)*view;
      if(d>z){z=d;hit=q;b=u;c=v}
    }
    if(!hit)return;
    const w=hit.m.w;
    const wt=normWeights(blend(blend(w[hit.a],w[hit.b],c<1?b/(1-c):0),w[hit.c],c));
    return {p:[x,y,view*z],w:wt,m:hit.m};
  };
}
export function panels(ctx,names,view=1){
  const match=ctx.patterns.filter(({layer})=>names.includes(layer.name)).map(({M})=>M);
  if(!match.length)throw Error('Missing attachment surface '+names.join(', '));
  return project(match,view);
}
