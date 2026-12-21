// Slice the *refined* portrait at a genuine ring on the neck. Follow the
// boundary edges through the two face UV charts. The first row shares
// positions and skin weights with the cut, even at subpixel intersections.
import assert from 'node:assert/strict';
import {Surface,surface,at,lerp,mix,fade,hypot,gauss,
        min,max,abs,sin,cos,atan2,tau,blend,weights,tone} from '../../src/studio/geom.mjs';
function clip(m,y,edges){
  const F=m.faces,ids=new Map();
  m.faces=[];m.n=null;
  function intersect(i,j){
    if(i>j)return intersect(j,i);
    const key=i+'/'+j;
    if(ids.has(key))return ids.get(key);
    const a=m.p[i],b=m.p[j],t=(y-a[1])/(b[1]-a[1]);
    const q=lerp(a,b,t);q[1]=y;
    const uv=m.uv[i].map((v,k)=>mix(v,m.uv[j][k],t));
    const k=m.vertex(q,blend(m.w[i],m.w[j],t),uv);
    ids.set(key,k);return k;
  }
  for(let i=0;i<F.length;i+=3){
    const a=F[i],b=F[i+1],c=F[i+2];
    if(max(m.p[a][1],m.p[b][1],m.p[c][1])<y){m.tri(a,b,c);continue}
    if(min(m.p[a][1],m.p[b][1],m.p[c][1])>=y)continue;
    const tri=[a,b,c],strip=[],edge=[];
    for(let j=0;j<3;j++){
      const u=tri[j],v=tri[(j+1)%3],inside=m.p[u][1]<y;
      if(inside)strip.push(u);
      if(inside!==(m.p[v][1]<y)){
        const k=intersect(u,v);
        strip.push(k);edge.push({p:m.p[k],w:m.w[k]});
      }
    }
    edges.push(edge);
    for(let j=2;j<strip.length;j++)m.tri(strip[0],strip[j-1],strip[j]);
  }
  // Remove hidden lower vertices too. A vertex outside the draw index
  // still enters glTF bounds and the per-pose diagnostics.
  const old={...m},map=new Map(),weld=new Map();
  for(const k of ['p','uv','w','tint','attr','weld'])m[k]=[];
  m.faces=old.faces.map(i=>{
    if(!map.has(i)){
      const id=old.weld[i];
      const v=m.vertex(old.p[i],old.w[i],old.uv[i],old.tint[i],old.attr[i],weld.get(id));
      map.set(i,v);if(!weld.has(id))weld.set(id,v);
    }
    return map.get(i);
  });
}
function walk(edges,cx){
  const graph=new Map();
  const slot=({p,w})=>{
    const key=p.map(x=>Math.round(x*1e6)).join('/');
    if(!graph.has(key))graph.set(key,{p,w,to:[]});
    return graph.get(key);
  };
  for(const [a,b] of edges){
    const A=slot(a),B=slot(b);
    if(A===B)continue;
    A.to.push(B);B.to.push(A);
  }
  const verts=[...graph.values()];
  assert(verts.length>24&&verts.every(v=>v.to.length===2),'Expected manifold neck loop');
  const start=verts.reduce((a,b)=>a.p[2]<b.p[2]?a:b);
  let ring=[start],now=start,prev=null;
  do{
    const next=now.to.find(x=>x!==prev);
    if(next===start)break;
    assert(ring.length<verts.length,'Neck loop repeats');
    ring.push(next);prev=now;now=next;
  }while(true);
  assert.equal(ring.length,verts.length,'Multiple neck boundaries');
  if(ring[1].p[0]>ring.at(-1).p[0])ring=[start,...ring.slice(1).reverse()];
  // Unwrap the seam by true arclength. Do not turn nearby vertices
  // separated by microns into a wide fan.
  let length=0;const dist=[0];
  for(let i=0;i<ring.length;i++){
    const a=ring[i].p,b=ring[(i+1)%ring.length].p;
    length+=hypot(a[0]-b[0],a[2]-b[2]);
    dist.push(length);
  }
  const angle=atan2(start.p[0]-cx,start.p[2]);
  return {ring,us:dist.map(x=>x/length),angle};
}
// The head and the neck have different row spacing. Smooth their shared
// posterior silhouette in real height units, leaving the jaw, throat,
// weights, texture coordinates and attachment to the torso untouched.
function softenNape(head,throat,[cx,,,,,chin,half]){
  const list=[...head,throat],origin=Math.floor(chin-45),count=108;
  const z=new Float64Array(count).fill(Infinity);
  for(const m of list){
    const f=m.faces;
    for(let i=0;i<f.length;i++){
      const a=m.p[f[i]],b=m.p[f[i%3===2?i-2:i+1]];
      if(a[1]===b[1]||a[2]>0||b[2]>0)continue;
      const lo=max(0,Math.ceil(min(a[1],b[1]))-origin);
      const hi=min(count-1,Math.floor(max(a[1],b[1]))-origin);
      for(let j=lo;j<=hi;j++){
        const u=(j+origin-a[1])/(b[1]-a[1]);
        if(abs(mix(a[0],b[0],u)-cx)>.44*half)continue;
        z[j]=min(z[j],mix(a[2],b[2],u));
      }
    }
  }
  const delta=z.map((v,i)=>{
    let s=0,w=0;
    for(let j=max(0,i-28);j<=min(count-1,i+28);j++){
      const a=gauss((j-i)/20);
      if(Number.isFinite(z[j])){s+=z[j]*a;w+=a}
    }
    const d=origin+i-chin;
    return w&&Number.isFinite(v)?max(-4,min(4,s/w-v))*fade(-37,-11,d)*fade(45,16,d):0;
  });
  const table=Array.from(delta,(u,i)=>[origin+i,u]);
  const shift=y=>{
    let z=0;
    for(let j=-2;j<=2;j++)z+=(3-abs(j))*at(table,y+j*1.47,true)[0];
    return z/9;
  };
  // The first throat row reuses the face point objects by reference.
  const seen=new Set();
  for(const m of list){
    for(const p of m.p){
      if(seen.has(p))continue;
      seen.add(p);
      if(p[2]>=0||p[1]<=origin||p[1]>=origin+count-1)continue;
      p[2]+=fade(-.01*half,-.491*half,p[2])*fade(.824*half,.23*half,abs(p[0]-cx))*shift(p[1]);
    }
    m.n=null;
  }
}

export function neckline(ctx,face){
  const {profile:p,front}=ctx;
  const [cx,,,,,chin,half]=p.face,cut=chin+9.013;
  const edges=[];
  for(const m of face)clip(m,cut,edges);
  const {ring,us,angle}=walk(edges,cx);
  const neck=p.nape??[[16,half*.68,46,44],[31,half*.675,47,46],[49,half*.74,52,54],[77,half*.97,68,61]];
  const end=neck.at(-1)[0];
  const base=face[0].tile.paint;
  const clean=(x,y,z,nx,ny,nz)=>{
    const col=base(x,y,z,nx,ny,nz);
    const {skin}=p;
    const below=fade(cut,chin+38,y),side=fade(.12,.78,nz);
    const d=abs(x-cx),t=y-chin;
    const loc=front.get(x,y);
    const drift=abs((loc[0]-loc[2])-(skin[0]-skin[2]))+abs(loc[1]-skin[1])*.4;
    const sample=fade(69,18,drift)*side*fade(51,17,d)*fade(9,23,t);
    const shade=1-.081*gauss((t-19)/21)+.013*sin(.57*x+sin(.28*y))-.016*ny;
    const pigment=lerp(tone(skin,shade),loc,sample*.57);
    return [...lerp(col,pigment,below),.655,0,.029*sin(x*1.71+y)*sin(2.23*y+z)];
  };
  const N=new Surface(ctx,'Throat','skin',{w:362,h:118,paint:clean});
  const n=ring.length;
  surface(N,n,22,(u,v,i,j)=>{
    const k=j%n,edge=ring[k],uv=[us[j],v];
    if(i===0)return {...edge,uv};
    const d=mix(cut-chin,end,v),y=chin+d;
    const [r,f,b]=at(neck,d);
    const a=angle+tau*us[j],s=sin(a),c=cos(a);
    const side=abs(s);
    const move=fade(8,41,d);
    const fwd=fade(.02,.85,c);
    const tendon=gauss((side-mix(.86,.34,fade(7,68,d)))/.128);
    const voice=gauss(side/.23)*gauss((d-26)/12)*(1.3+p.shape.gender*2.64);
    const bump=fwd*(2.32*tendon+voice-.92*gauss((d-42)/4));
    const z=(f-b)*.5+((f+b)*.5+bump)*c;
    const P=[mix(edge.p[0],mix(cx,p.center,fade(10,end,d))+(r+bump)*s,move),
             y,mix(edge.p[2]-(d-9)*.53*fwd,z,move)];
    const aNeck=weights('Spine2','Neck',fade(p.j.neck+37,p.j.neck-22,y));
    return {p:P,w:blend(edge.w,aNeck,move),uv};
  },{seam:true});
  softenNape(face,N,p.face);
  return N;
}
