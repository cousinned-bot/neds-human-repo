// Consume Mesh2Hair v3 data only. Keep the original head and its skin weights.
import * as T from 'three';
import {eyesOf} from './portrait.js';
import {TriMeshQuery} from './geom/closest.js';
import {finite,clamp,zones} from './groom-data.js';
export {readGroom,quality,zones} from './groom-data.js';
const V=(...a)=>new T.Vector3(...a);

// Recover the centre-lines and intermediate fibres of the editor's existing
// lock ribbons to exercise the exact same v3 path without a third-party asset.
export function localGroom(app){
  const h=app.hair;
  if(!h?._strandBind)throw Error('Choose a hairstyle with strand cards.');
  const strands=[],p=h.positions,uv=h.uv,color=new T.Color(app.state.hair.color);
  for(let a=h._strandBind.startV;a<p.length/3;){
    let columns=1;
    while(a+columns<p.length/3&&uv[(a+columns)*2+1]===uv[a*2+1])columns++;
    if(columns<2)throw Error('Unrecognised guide layout.');
    let b=a+columns;
    while(b<p.length/3&&uv[b*2+1]>uv[(b-columns)*2+1])b+=columns;
    if(b>p.length/3||b-a<2*columns)throw Error('Incomplete guide layout.');
    for(let j=0;j<32;j++){
      const points=[];
      for(let i=a;i<b;i+=columns){
        const t=(j+.5)/32*(columns-1),x=Math.floor(t);
        for(let k=0;k<3;k++)points.push(p[3*(i+x)+k]*(1-t+x)+p[3*(i+x+1)+k]*(t-x));
      }
      strands.push({groom_group_id:0,groom_guide:0,points,groom_width:.00009,rootColorLinear:color.toArray().map(x=>x*(.8+.55*(j%5)/4))});
    }
    a=b;
  }
  return {format:'mesh2hair.curves.v3',coordinateSpace:'threeYUpNormalized',unitScaleToMeters:1,strands};
}

function anchorSpace(curves,frame,settings){
  const roots=curves.filter(s=>!s.k).map(s=>s.path[0]);
  const center=V(frame.x,frame.y,frame.z),eyeUnit=frame.unit*1000;
  let origin=center.clone(),scale=1;
  if(settings.align==='Crown'){
    if(roots.length<6)throw Error('For a small or facial groom use Aligned or Eye anchors.');
    const percentile=(k,q)=>roots.map(r=>r[k]).sort((a,b)=>a-b)[Math.floor((roots.length-1)*q)];
    const span=percentile(0,.98)-percentile(0,.02);
    if(span<.005)throw Error('The crown needs a wider spread of roots.');
    scale=.151*eyeUnit/span;
    origin=V((percentile(0,.98)+percentile(0,.02))/2,percentile(1,.99)-.104*eyeUnit/scale,
      (percentile(2,.96)+percentile(2,.04))/2+.066*eyeUnit/scale);
  }else if(settings.align==='Eye anchors'){
    const e=settings.eyes;
    if(!Array.isArray(e)||e.length!==6||!e.every(finite)||e[3]-e[0]<.003)throw Error('Enter left-to-right eye centers as six Y-up metre values.');
    origin=V(...e.slice(0,3)).lerp(V(...e.slice(3)),.5);
    scale=.066*eyeUnit/(e[3]-e[0]);
  }else if(settings.align!=='Aligned')throw Error('Choose a placement mode.');
  if(![settings.y,settings.z,settings.scale,settings.width].every(finite)||settings.scale<.4||settings.scale>2||
    Math.max(Math.abs(settings.y),Math.abs(settings.z))>100||settings.width<.1||settings.width>4)throw Error('Invalid groom adjustment.');
  center.y+=settings.y*.001;center.z+=settings.z*.001;
  return p=>V(...p).sub(origin).multiplyScalar(scale*settings.scale).add(center);
}
function atlas(){
  const c=document.createElement('canvas');c.width=128;c.height=256;
  const ctx=c.getContext('2d');
  for(let i=0;i<42;i++){
    const x=3+(i*47%122),offset=7*Math.sin(i*3.2),tone=166+(i*31)%90;
    ctx.beginPath();ctx.moveTo(x,256);ctx.bezierCurveTo(x+offset,170,x-offset,60,x*.88+8,i*13%39);
    ctx.strokeStyle='rgb('+tone+','+tone+','+tone+')';ctx.lineWidth=1.7+i%4*.6;ctx.stroke();
  }
  const map=new T.CanvasTexture(c);map.colorSpace=T.SRGBColorSpace;return map;
}
export function fitGroom(app,parsed,settings){
  const d=app.data,P=app.body.positions,frame=eyesOf(d,P);
  const transform=anchorSpace(parsed.curves,frame,settings);
  const tri=[],all=d.bodyTris;
  for(let i=0;i<all.length;i+=3){
    if(P[3*all[i]+1]<frame.y-.15*frame.unit*1000)continue;
    tri.push(all[i],all[i+1],all[i+2]);
  }
  const query=new TriMeshQuery(P,new Uint32Array(tri),.009,app.logicalNormals);
  const vertices=[],indices=[],colors=[],uv=[],bone=[],weight=[],roots=[];
  let skipped=0,worst=0;
  for(const {k,path,rgb,width}of parsed.curves){
    const points=path.map(transform),o=points[0];
    if(!query.closest(o.x,o.y,o.z,.044)){skipped++;continue;}
    const normal=V(query.nxr,query.nyr,query.nzr),foot=V(query.cx,query.cy,query.cz);
    const offset=foot.clone().sub(o),start=vertices.length/3;
    if(points.some(p=>p.distanceTo(o)>.85)||points.at(-1).distanceTo(o)<.0002){skipped++;continue;}
    worst=Math.max(worst,query.dist);
    const root=tri.slice(query.tri*3,query.tri*3+3);
    const bary=[query.b0,query.b1,query.b2];
    const half=clamp(width* (k?6:23),k ? .0003 : .0012,k ? .0011 : .0037)*settings.width;
    let side=null;
    const steps=points.length-1;
    for(let j=0;j<=steps;j++){
      const t=j/steps;
      const v=points[j].clone().addScaledVector(offset,(1-t)**3);
      if(j===0)v.addScaledVector(normal,.00032);
      else if(query.closest(v.x,v.y,v.z,.016)&&query.sd<.00055){
        v.set(query.cx,query.cy,query.cz).addScaledVector(V(query.nxr,query.nyr,query.nzr),.00055);
      }
      const dir=points[Math.min(steps,j+1)].clone().sub(points[Math.max(0,j-1)]).normalize();
      const b=side?side.clone().addScaledVector(dir,-side.dot(dir)):normal.clone().cross(dir);
      if(b.lengthSq()<.0001)b.set(1,0,0).addScaledVector(dir,-dir.x);
      if(b.lengthSq()<.0001)b.set(0,1,0);
      side=b.normalize();
      const w=half*(.75+.25*Math.min(t*4,1))*(1-.94*t*t);
      for(const f of [-1,1]){
        vertices.push(...v.clone().addScaledVector(side,w*f).toArray());
        colors.push(...rgb.map(x=>clamp(x*(.68+.52*t),.001,1)));
        uv.push((f+1)*.5,t);
        bone.push(d.boneIndex.mixamorigHead,0,0,0);weight.push(1,0,0,0);
      }
      if(j){
        const h=start+2*j;
        indices.push(h-2,h,h-1,h-1,h,h+1);
      }
    }
    roots.push({indices:root,weights:bary,start,end:vertices.length/3,group:k});
  }
  if(!roots.length||skipped>parsed.curves.length*.35)throw Error('Too many distant roots. Adjust placement or use eye anchors.');
  const g=new T.BufferGeometry();
  for(const [name,a,n]of [['position',vertices,3],['color',colors,3],['uv',uv,2],['skinWeight',weight,4]])
    g.setAttribute(name,new T.Float32BufferAttribute(a,n));
  g.setAttribute('skinIndex',new T.Uint16BufferAttribute(bone,4));g.setIndex(indices);g.computeVertexNormals();
  // Non-enumerable metadata stays local. The exported cards carry ordinary skinning.
  Object.defineProperty(g.userData,'guideRoots',{value:roots});
  const material=new T.MeshStandardMaterial({map:atlas(),vertexColors:true,alphaTest:.32,side:T.DoubleSide,roughness:.68});
  const mesh=new T.SkinnedMesh(g,material);mesh.bind(app.skeleton,new T.Matrix4());
  mesh.name='GroomCards';mesh.frustumCulled=false;
  return {mesh,stats:{cards:roots.length,triangles:indices.length/3,skipped,rootSnapMm:worst*1000,groups:zones.filter((_,k)=>roots.some(q=>q.group===k))},
    dispose(){mesh.removeFromParent();g.dispose();material.map.dispose();material.dispose();}};
}
