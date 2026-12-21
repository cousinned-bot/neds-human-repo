// Trace the exposed boundary of each globe on this fitted face. A tilted
// narrow aperture should cast a correspondingly tilted shadow. The iris
// remains circular when the eyelids narrow.
import {data} from './rig.mjs';
import {Surface,hypot,clamp,fade,gauss,scale,sub,add,lerp,cos,sin,
  atan2,tone,solid,rng,tube,spline,PI} from '../../src/studio/geom.mjs';
import {project} from '../../src/studio/contact.mjs';
import {lidLight} from '../../src/studio/lid-light.mjs';
import {featureOffsets} from '../../src/studio/register.mjs';
import {refine} from './portrait.mjs';

const head=solid('Head');

function cornea(ctx,center,side){
  const {profile,front}=ctx;
  const [cx,eye,span]=profile.face;
  const r=span*(profile.features?.irisSize??.096);
  const [dx,dy]=profile.features?.gaze??[0,-.063];
  const iris=profile.iris;
  const angle=profile.features?.tilt??0;
  const lid=profile.features?.lid??1;
  return (x,y,z)=>{
    const lift=(ctx.fitted?.amount??0)*(ctx.registration?.at(center[0],eye)??0);
    const X=x-center[0]-dx+side*.29,Y=y-eye-dy-lift;
    const u=X/r,v=Y/r;
    const d=hypot(u,v);
    const a=atan2(Y,X);
    const slope=(x-cx-side*span*.5)*angle*.116*side;
    const h=(y-eye-lift-slope)/lid;
    const lightAt=ctx.irisLight[side];
    const f=ctx.fitted?.amount??0;
    const q=lightAt?.(x,y-f*(ctx.registration?.at(x,y)??0));
    const shadow=q?.shade??(.49+.45*fade(-3.62,1.56,h)-.10*fade(1.9,4.8,h));
    const edge=fade(1.08,2.19,Math.abs(u));
    // Brown fibres and a darker limbal ring. Only the light rig supplies
    // catchlights. Microrelief is confined to the white of the eye.
    const rays=sin(a*39+.62*sin(11*d))+cos(79*a-3*d)*.65+sin(a*118+7*d)*.45;
    const fleck=gauss((d-.558)/.142);
    const radial=1.21+.158*rays+.439*fleck+.19*v;
    const tint=tone(iris,radial);
    const outer=tone(lerp(tint,[39,31,30],.5),.78);
    const irisCol=lerp(tint,outer,fade(.825,.996,d));
    const pupil=lerp([12,10,11],irisCol,fade(.362,.424,d+.009*rays));
    const pink=fade(1.24,2.5,d)*gauss(v/.53);
    const sclera=lerp([170,158,149],profile.skin,.16);
    const white=tone(lerp(sclera,[133,90,76],pink*.58),1-.285*edge);
    const line=fade(.84,1.166,d);
    // Carry some of the local eyelid occlusion and tear-duct warmth
    // from the plate. Keep iris position and specular response geometric.
    const zone=front.get(x,y);
    const light=clamp((.28*zone[0]+.55*zone[1]+.17*zone[2]-98)/120,-.52,.45);
    const col=tone(lerp(pupil,white,line),shadow*(1+light*.325*line));
    const diffuse=lerp(col,zone,line*.23);
    return [...diffuse,.139+.188*line,.002,.009*line*sin(2*y+x*3)];
  };
}
function rims(ctx,E,skin,center,sign,K,lashes){
  const globe=project([E]),{profile:p}=ctx;
  const [,eye,span]=p.face,rand=rng(2074+sign),rows=[];
  // The lid edges are the zero set of signed depth between actual
  // surfaces, not a fixed-width ellipse or a dark decal on the face.
  for(let col=0;col<=54;col++){
    const x=center[0]+sign*(col/54-.5)*span*.52;
    const visible=y=>{
      const ball=globe(x,y);
      return ball&&ball.p[2]>(skin(x,y)?.p[2]??-Infinity);
    };
    let a=null,b;
    for(let d=-10;d<=10;d+=.45){
      if(!visible(eye+d))continue;
      if(a===null)a=eye+d;
      b=eye+d;
    }
    if(a===null)continue;
    function refineY(initial,delta){
      let y=initial,out=y+delta;
      for(let i=0;i<6;i++){
        const m=(y+out)*.5;
        if(visible(m))y=m;else out=m;
      }
      return globe(x,y).p;
    }
    rows.push([refineY(a,-.47),refineY(b,.47)]);
  }
  if(rows.length<10)throw Error('Cannot locate both lids on '+p.id);
  ctx.irisLight[sign]=lidLight(rows.map(([a,b])=>[a[0],a[1],b[1]]));
  const opening=rows.slice(Math.floor(.32*rows.length),Math.ceil(.68*rows.length));
  ctx.lidY[sign>0?1:0]=opening.reduce((v,row)=>v+row[0][1]/opening.length,0);
  const root=lerp([38,25,20],p.iris,.29);
  for(const i of [0,1]){
    const upper=i===0,polarity=upper?-1:1;
    const edge=rows.map(row=>row[i]);
    const band=upper?root:tone(p.skin,.83);
    const point=t=>add(spline(edge,t),[0,polarity*(upper?.18:.085),.084]);
    const radius=t=>(upper?.495:.221)*(.36+.67*sin(PI*t)**.45);
    tube(K,point,radius,band,head,7,40);
    if(!upper)continue;
    const volume=p.shape.gender?.72:1.12;
    for(let j=0;j<44;j++){
      const t=.046+.927*(j+rand()*.81)/44;
      const length=(1.12+1.81*rand())*volume*fade(.02,.57,t);
      const base=point(t),bend=rand()-.46;
      const path=v=>add(base,scale([sign*(t*.64+.35*bend),-.24-.55*v+.22*bend,.86-.26*v],v*length));
      tube(lashes,path,v=>.133*(1-.952*v),tone(root,.64+.49*rand()),head,4,4);
    }
  }
}
export function eyes(ctx,headPoint){
  const {profile:p}=ctx,skin=project(ctx.head);
  ctx.lidY=[];ctx.irisLight={};
  const K=new Surface(ctx,'Eyelids','skin'),lashes=new Surface(ctx,'Lashes','hair');
  for(const group of data.meta.groups.slice(1)){
    const verts=Array.from({length:group.count},(_,i)=>headPoint(group.start+i));
    const center=scale(verts.reduce(add,[0,0,0]),1/group.count);
    const s=Math.sign(center[0]-p.face[0]);
    const M=new Surface(ctx,'Eyes','glass',{w:108,h:108,paint:cornea(ctx,center,s)});
    for(const v of verts){
      const d=sub(v,center);
      M.vertex(v,head,[.5+d[0]/32,.5+d[1]/32]);
    }
    const {start,count}=data.meta.materialGroups.find(m=>m.name===group.name);
    for(let i=start;i<start+count;i+=3){
      const f=Array.from(data.logicalTris.subarray(i,i+3),v=>v-group.start);
      M.tri(...f);
    }
    refine(M);
    rims(ctx,M,skin,center,s,K,lashes);
  }
  const [cx,eye,span,,mouth]=p.face;
  const lip=mouth-(p.shape.gender?1.57:.75);
  ctx.registration=featureOffsets(ctx.front.get,cx,eye,span,mouth,ctx.lidY,lip);
}
