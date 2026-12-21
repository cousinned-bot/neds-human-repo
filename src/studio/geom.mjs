// Parametric cloth panels use a clockwise path in plate space and top-to-bottom rows.
// Meshes retain named components, four weights and shared normals across texture seams.
function assert(ok,message='Invalid skin weights'){if(!ok)throw Error(message)}
export const {PI,abs,sin,cos,atan2,sqrt,hypot,exp,min,max,round,floor,pow}=Math;
export const tau=2*PI;
export const clamp=(x,a=0,b=1)=>x<a?a:x>b?b:x;
export const mix=(a,b,u)=>a+(b-a)*u;
export const fade=(a,b,x)=>{const t=clamp((x-a)/(b-a));return t*t*(3-2*t)};
export const gauss=x=>exp(-x*x);
export const signed=(x,n)=>Math.sign(x)*pow(abs(x),n);
export const rgb=h=>Array.isArray(h)?h:[h>>16&255,h>>8&255,h&255];
export const tone=(h,f)=>rgb(h).map(x=>clamp(x*f,0,255));
export function rng(seed){
  let v=seed|0;
  return ()=>{ v=(Math.imul(1664525,v)+1013904223)|0; return (v>>>0)/4294967296; };
}
export const add=(a,b)=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]];
export const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
export const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
export const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
export const scale=(a,t)=>[a[0]*t,a[1]*t,a[2]*t];
export const unit=a=>scale(a,1/(hypot(...a)||1));
export const lerp=(a,b,t)=>[mix(a[0],b[0],t),mix(a[1],b[1],t),mix(a[2],b[2],t)];
export const solid=b=>[[b,1]];
export function blend(a,b,t){
  if(t<=0)return a;
  if(t>=1)return b;
  return [...a.map(([i,w])=>[i,w*(1-t)]),...b.map(([i,w])=>[i,w*t])];
}
export const weights=(a,b,t)=>blend(solid(a),solid(b),t);
export function normWeights(input,resolve=null) {
  const map=new Map();
  for(const [id,w] of input)if(w>0){
    const b=resolve&&typeof id==='string'?resolve(id):id;
    map.set(b,(map.get(b)||0)+w);
  }
  const sorted=[...map].sort((x,y)=>y[1]-x[1]).slice(0,4);
  const tot=sorted.reduce((s,row)=>s+row[1],0);
  assert(tot>0&&Number.isFinite(tot));
  return sorted.map(([b,w])=>[b,w/tot]);
}
// Shape-preserving cubic through non-uniform art-direction knots [distance,...channels].
export function at(rows,x,linear=false){
  let i=1;
  while(i<rows.length-1&&rows[i][0]<x)i++;
  const a=rows[i-1],b=rows[i],u=rows[i-2],v=rows[i+1],d=b[0]-a[0],t=clamp((x-a[0])/d);
  if(linear)return a.slice(1).map((y,j)=>mix(y,b[j+1],t));
  const slope=(x,y)=>x*y<=0?0:2*x*y/(x+y);
  const out=[];
  for(let j=1;j<a.length;j++){
    const r=(b[j]-a[j])/d;
    const l=u?slope(r,(a[j]-u[j])/(a[0]-u[0])):r;
    const h=v?slope(r,(v[j]-b[j])/(v[0]-b[0])):r;
    out.push(mix(a[j],b[j],t)+d*t*(1-t)*((l-r)*(1-t)+(r-h)*t));
  }
  return out;
}
export function spline(points,t){
  const x=clamp(t)*(points.length-1),i=min(floor(x),points.length-2),u=x-i;
  const a=points[max(i-1,0)],b=points[i],c=points[i+1],d=points[min(i+2,points.length-1)];
  return b.map((v,j)=>.5*(2*v+(c[j]-a[j])*u+(2*a[j]-5*v+4*c[j]-d[j])*u*u+(3*(v-c[j])+d[j]-a[j])*u*u*u));
}
export class Surface {
  constructor(ctx,name,finish='cloth',tile=null) {
    this.name=name; this.finish=finish; this.p=[]; this.w=[];this.uv=[];this.attr=[];
    this.faces=[];this.weld=[];this.tint=[];this.tile=tile;
    ctx.parts.push(this);
  }
  vertex(p,w,uv,tint=0xffffff,attr=null,id) {
    assert(p.every(Number.isFinite),'Invalid point on '+this.name);
    const i=this.p.length;
    this.p.push(p); this.w.push(w); this.uv.push(uv); this.tint.push(rgb(tint)); this.attr.push(attr);
    this.weld.push(id??i);
    return i;
  }
  tri(i,j,k,flip=false){if(flip)this.faces.push(i,k,j);else this.faces.push(i,j,k)}
  normals(){
    if(this.n)return this;
    const sums=this.p.map(()=>[0,0,0]),{faces:f,p,weld:w}=this;
    for(let i=0;i<f.length;i+=3){
      const a=f[i],b=f[i+1],c=f[i+2];
      const n=cross(sub(p[c],p[a]),sub(p[b],p[a]));
      for(const k of [w[a],w[b],w[c]]){const v=sums[k];v[0]+=n[0];v[1]+=n[1];v[2]+=n[2]}
    }
    this.n=w.map(i=>{const s=unit(sums[i]);return dot(s,s)<.5?[0,0,1]:s});
    return this;
  }
}
// At a forward-facing point the first tangent is right, the second is down.
// The export transform reflects y, so triangles use dv cross du in GL space.
export function surface(M,n,m,f,{seam=false,flip=false}={}){
  const base=M.p.length;
  for(let i=0;i<=m;i++)for(let j=0;j<=n;j++){
    const u=j/n,v=i/m,{p,w,color,attr,uv}=f(u,v,i,j);
    const k=M.vertex(p,w,uv??[u,v],color,attr,seam&&j===n?base+i*(n+1):undefined);
    if(i&&j){ M.tri(k-n-2,k-1,k,flip);M.tri(k-n-2,k,k-n-1,flip) }
  }
  return M;
}
// Parallel transport keeps tapered locks, seams and straps from flipping at vertical tangents.
export function tube(M,points,r,col,w,n=6,m=points.length-1){
  const path=typeof points==='function'?points:t=>spline(points,t);
  let U,B,p,v0,D,wt;
  return surface(M,n,m,(u,v,i,j)=>{
    if(!j){
      p=path(v);
      const tangent=unit(sub(path(min(1,v+.001)),path(max(0,v-.001))));
      if(!U||abs(dot(tangent,U))>.999)U=abs(tangent[0])>.9?[0,0,1]:[1,0,0];
      B=unit(cross(tangent,U));U=unit(cross(B,tangent));
      v0=typeof r==='function'?r(v,i):r;
      D=typeof col==='function'?col(v,p):col;
      wt=typeof w==='function'?w(v,p):w;
    }
    const a=u*tau;
    const offset=add(scale(U,cos(a)*v0),scale(B,sin(a)*v0));
    return {p:add(p,offset),color:D,w:wt};
  },{seam:true,flip:false});
}
export function ellipsoid(M,center,radii,color,w,n=18,m=12){
  return surface(M,n,m,(u,v)=>{
    const a=tau*(u-.5),t=PI*(.002+v*.996);
    const d=[sin(a)*sin(t),-cos(t),cos(a)*sin(t)];
    const p=center.map((x,i)=>x+radii[i]*d[i]);
    return {p,color:typeof color==='function'?color(p,d):color,w:typeof w==='function'?w(p,d):w};
  },{seam:true});
}
