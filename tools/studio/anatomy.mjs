// Face, eyes and individual hands come from the editor's continuous logical mesh.
// Each UV island keeps its original connectivity, including the split face seam.
import { data,side, bone, sides } from './rig.mjs';
import { Surface,ellipsoid,at,add,sub,dot,unit,scale,lerp,clamp,mix,gauss,sin,cos,atan2,
  hypot,abs,min,max,floor,fade,solid,weights,blend,tone,PI,rgb } from '../../src/studio/geom.mjs';
import { eyes } from './eyes.mjs';
import { matchCrown,shadeHead,alignFeatures } from './cavity.mjs';
import { visibility } from '../../src/studio/visibility.mjs';
import { earBounds,earFold } from '../../src/studio/ear.mjs';
import { neckline } from './neck.mjs';
import { shapeBeard } from '../../src/studio/beard.mjs';
import { luma } from './materials.mjs';
import { sculpt,refine,complexion } from './portrait.mjs';

const triPoint=(P,i)=>Array.from(P.subarray(i*3,i*3+3));
function frame(ctx){
  const {profile:p,rig:r}=ctx,P=r.original;
  const h=r.body.measurements.heightCm*10,g=p.shape.gender;
  const eyes=data.meta.groups.slice(1).map(({start,count})=>{
    const out=[0,0,0];
    for(let i=start;i<start+count;i++)for(let a=0;a<3;a++)out[a]+=P[i*3+a]*1000/count;
    return out;
  });
  const [cx,eye,span,nose,mouth,chin,half,cz]=p.face;
  const sourceEye=h-.5*(eyes[0][1]+eyes[1][1]),eyeScale=span/abs(eyes[0][0]-eyes[1][0]);
  const full=half/(77+g*3);
  const start=p.cranium??max(p.top+1,eye-1.71*span);
  const rows=[
    [0,start],[sourceEye*.56,mix(start,eye,.55)],[sourceEye,eye],
    [sourceEye+47+g*1.5,nose],[sourceEye+68+g*4,mouth],
    [sourceEye+115+g*5,chin],[sourceEye+200,chin+78]
  ];
  return v=>{
    const [xx,yy,zz]=scale(triPoint(P,v),1000);
    const d=h-yy;
    const attention=fade(62,34,abs(xx))*gauss((d-sourceEye)/34)*fade(70,115,zz);
    const k=mix(full,eyeScale,attention);
    const y=at(rows,d)[0];
    const z=cz+(zz-44)*full* (p.depth??1)-fade(chin-5,chin+60,y)*.06*cz;
    return sculpt(p,cx+xx*k,y,z);
  };
}
function islands(ctx,type,s,key,point,material,weight,include) {
  const M=new Surface(ctx,type,'skin',material);
  const index=new Map(),weld=new Map(),F=data.indices,uv=data.uv;
  for(let t=0;t<data.bodyTris.length;t+=3){
    const base=F[t];
    if(floor(uv[base*2])!==key||floor(uv[base*2+1])!==(s>0?2:0))continue;
    const I=[];
    for(let j=t;j<t+3;j++){
      const v=F[j],logical=data.renderToLogical[v];
      if(!index.has(v)){
        const p=point(logical);
        const tex=[uv[v*2]-key,uv[v*2+1]-(s>0?2:0)];
        const i=M.vertex(p,weight(p,logical),tex,0xffffff,null,weld.get(logical));
        index.set(v,i);weld.set(logical,i);
      }
      I.push(index.get(v));
    }
    if(I.every(i=>include(M.p[i])))M.tri(...I);
  }
  return M;
}
function unify(both){
  // Joining geometrically identical boundary points for smooth normals does not join UV islands.
  const groups=new Map();
  for(const m of both){
    m.normals();
    m.p.forEach((p,i)=>{
      const key=p.map(x=>Math.round(500*x)).join('/');
      if(!groups.has(key))groups.set(key,[]);
      groups.get(key).push([m,i]);
    });
  }
  for(const list of groups.values())if(list.length>1){
    const sum=unit(list.reduce((n,[m,i])=>add(n,m.n[i]),[0,0,0]));
    for(const [m,i] of list)if(hypot(...sum)>.9)m.n[i]=sum;
  }
}
function hand(ctx,s) {
  const {profile:p,front,rig:r}=ctx,j=p.j;
  const glove=p.glove;
  const skin=p.handColor??p.skin;
  const base=glove?rgb(glove):skin;
  const bare=p.layers.find(m=>m.skin);
  const end=p.layers.filter(m=>m.shape==='arm'&&!m.skin)
    .sort((a,b)=>b.knots.at(-1)[0]-a.knots.at(-1)[0])[0];
  const last=end.knots.at(-1);
  const [cy,dx,radius,f,b]=last;
  const c=[p.center+s*dx,cy,(f-b)*.5];
  const T=unit([s*(j.wrist[0]-j.elbow[0]),j.wrist[1]-j.elbow[1],0]);
  const U=[T[1],-T[0],0];
  const dist=q=>dot(sub(q,c),T);
  const convert=v=>{
    let raw=r.handVertex(v,s);
    if(bare){
      const E=r.plate(r.goal[bone(side(s)+'ForeArm')]);
      const W=r.plate(r.goal[bone(side(s)+'Hand')]);
      const line=unit(sub(W,E)),length=dot(sub(raw,W),line);
      if(length<0){
        const ax=add(W,scale(line,length));
        const radial=sub(raw,ax),outer=at(bare.knots,ax[1])[1];
        const gain=mix(1,outer/(25+17*fade(0,-153,length)),fade(0,-60,length));
        raw=add(ax,scale(radial,clamp(gain,.89,1.32)));
      }
    }
    // The joint remains articulated, while proximal rings are embedded in the cuff
    // instead of letting an open forearm terminate on its outside.
    const d=dist(raw),q=fade(14,-4,d);
    if(q<=0)return raw;
    const y=cy+T[1]*min(0,d);
    const [x0,width,F,B]=at(end.knots,y);
    const axis=[p.center+x0*s+T[0]*max(0,d),cy+d*T[1],(F-B)*.5];
    const x=dot(sub(raw,axis),U),z=raw[2]-axis[2];
    const limit=hypot(x/width,z/(.5*(F+B)));
    const factor=min(.89,.70/max(.001,limit));
    const pos=add(axis,scale(U,factor*x));
    pos[2]+=factor*z;
    return lerp(raw,pos,q);
  };
  const paint=(x,y,z,nx,ny,nz)=>{
    const photo=front.get(x,y),l=luma(base);
    const ratio=luma(photo)/(l+1);
    const plausible=fade(.25,.59,ratio)*fade(1.8,1.28,ratio);
    const exposed=fade(-.2,.74,nz)*fade(cy-2,cy+23,y);
    const col=lerp(tone(base,.91+.075*nz-.045*ny),photo,.79*plausible*exposed);
    const bump=clamp((luma(photo)-front.mean(x,y,4))/147,-.26,.26);
    return [...col,glove?.68:.59,0,bump*.7*plausible];
  };
  const wt=(q,v)=>{
    const w=[];
    for(let k=0;k<4;k++){
      const i=v*4+k;
      w.push([data.skinIndex[i],data.skinWeight[i]]);
    }
    return bare?w:blend(solid(side(s)+'ForeArm'),w,fade(-9,17,dist(q)));
  };
  const parts=[islands(ctx,'Hands',s,2,convert,{w:246,h:255,paint},wt,q=>dist(q)>-44)];
  if(bare){
    parts.push(islands(ctx,'Hands',s,3,convert,{w:223,h:286,paint},wt,q=>dist(q)>-54));
    unify(parts);
  }
}
export function anatomy(ctx) {
  const {profile:p}=ctx;
  const head=frame(ctx),chin=p.face[5],face=[],mouth=[];
  const keep=q=>q[1]<p.j.neck+42;
  const weight=([,y,z])=>{
    const f=fade(chin+5,chin-27,y);
    const lift=fade(35,75,z)*fade(chin+19,chin+4,y);
    return blend(weights('Spine2','Neck',fade(p.j.neck+29,p.j.neck-23,y)),solid('Head'),max(lift,f));
  };
  for(const s of sides) {
    const tile={w:434,h:564,paint:complexion(ctx)};
    face.push(islands(ctx,'Face',s,0,head,tile,weight,keep));
    const inside=islands(ctx,'Mouth',s,1,head,null,weight,keep);
    inside.tint.fill(tone(p.skin,.27));
    mouth.push(inside);
    hand(ctx,s);
  }
  unify(face);
  shapeBeard(p,face);
  if(p.beard)unify(face);
  for(const m of face)refine(m);
  earFold(face,p.face);
  matchCrown(ctx,face);
  const throat=neckline(ctx,face);
  unify([...face,throat]);
  ctx.head=face;
  ctx.earBounds=earBounds(face,p.face);
  shadeHead(ctx);
  eyes(ctx,head);
  alignFeatures(ctx);
  unify([...face,throat]);
  const light=visibility(face);
  for(const [i,m] of face.entries())m.access=light[i];
}
