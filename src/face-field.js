// All spatial masks live in the editor's current interocular frame.
// Work on the welded surface before expanding to render vertices at UV seams.
import * as T from 'three';
import {eyesOf} from './portrait.js';
import {computeVertexNormals} from './geom/closest.js';
import {controls} from './face-takes.js';

const bell=(x,w)=>Math.exp(-(x*x)/(w*w));
function fade(a,b,x){const t=Math.max(0,Math.min(1,(x-a)/(b-a)));return t*t*(3-2*t);}
function expression(k,x,y,z,eye=0,lash=0){
  const s=k.endsWith('Left')?1:k.endsWith('Right')?-1:0;
  const a=Math.abs(x),q=s?fade(-9,9,s*x):1;
  if(eye){
    if(eye!==s||!k.startsWith('eyeLook'))return;
    const up=k.includes('Up') ? .24 :k.includes('Down')?-.24:0;
    const yaw=k.includes('Out')?s*.28:k.includes('In')?-s*.28:0;
    const h=x-33*eye;
    return [h*(Math.cos(yaw)-1)+z*Math.sin(yaw),y*(Math.cos(up)-1)+z*Math.sin(up),
      z*(Math.cos(yaw+up)-1)-h*Math.sin(yaw)-y*Math.sin(up)];
  }
  if(!q||a>85||y>64||y< -155||z< -50)return;
  const G=(X,Y,w,h)=>bell(a-X,w)*bell(y-Y,h);
  const front=fade(-43,3,z),cheek=G(43,-26,24,21)*front;
  const corner=G(26,-70,19,15)*fade(-3,16,z),lip=G(0,-71,31,12)*fade(10,21,z);
  const lower=fade(-67+.06*a,-72+.06*a,y),upper=1-lower;
  const jaw=fade(-54,-95,y)*fade(-150,-119,y)*fade(-47,10,z)*fade(78,41,a);
  const brow=G(33,21,29,13)*front;
  const lid=bell(a-33,14)*bell(y,10)*fade(1,9,z);
  const w=fade(18,10,Math.abs(a-33))*fade(18,6,Math.abs(y))*fade(1,8,z);
  const top=lash||((y>-.45-.07*(a-33))?1:-1);
  const amount=(dx,dy,dz)=>[dx*q,dy*q,dz*q];
  if(k.startsWith('eyeBlink')){
    const v=lash?fade(17,9,Math.abs(a-33)):w;
    if(!v)return;
    // Move both margins towards a common lid seam, staying outside the globe.
    const seam=-1.65-.05*(a-33),dy=lash?(top>0?-6.6:3.4):seam-y;
    return amount(0,dy*v,v*(lash ? .75 :Math.max(.15,Math.min(2.6,Math.sqrt(Math.max(0,12.55**2-(a-33)**2-seam**2))-z))));
  }
  if(k.startsWith('eyeWide'))return amount(0,top*1.95*lid,-.31*lid);
  if(k.startsWith('eyeSquint'))return amount(0,(top>0?-1.6:2.1)*lid+.86*cheek,.36*lid);
  if(k.startsWith('eyeLook'))return amount(0,(k.includes('Up') ? .65 :k.includes('Down')?-.82:0)*lid,0);
  if(k==='browInnerUp')return amount(0,5.4*G(13,20,17,15)*front,.62*brow);
  if(k.startsWith('browOuterUp'))return amount(.5*s*brow,6*G(42,21,19,16)*front,.52*brow);
  if(k.startsWith('browDown'))return amount(-s*1.7*brow,-3.8*brow,1.45*brow);
  if(k==='cheekPuff')return amount(Math.sign(x)*4.6*G(54,-51,20,27)*front,0,3.5*cheek);
  if(k.startsWith('cheekSquint'))return amount(.66*s*cheek,3.7*cheek,1.85*cheek);
  if(k.startsWith('noseSneer')){const n=G(15,-39,13,17)*front;return amount(.8*s*n,3.5*n,.9*n);}
  if(k==='jawOpen')return amount(0,-8.6*jaw-2.1*lower*lip,-2.9*jaw);
  if(k==='jawForward')return amount(0,.5*jaw,4.4*jaw);
  if(k==='jawLeft'||k==='jawRight')return [s*5*jaw,0,0];
  if(k==='mouthLeft'||k==='mouthRight')return [s*4.6*(lip+.35*corner),0,0];
  if(k==='mouthFunnel')return amount(-x*.12*lip,(upper-lower)*1.65*lip,4.6*lip);
  if(k==='mouthPucker')return amount(-x*.2*(lip+.4*corner),-.3*lip,6*lip);
  if(k==='mouthClose')return amount(0,(lower*2.4-upper)*lip,1.2*lip);
  if(k.startsWith('mouthRoll'))return amount(0,(k.endsWith('Upper')?-upper:lower)*lip,-2.6*(k.endsWith('Upper')?upper:lower)*lip);
  if(k.startsWith('mouthShrug'))return amount(0,2.6*(k.endsWith('Upper')?upper:lower)*lip,1.42*lip);
  if(k.startsWith('mouthSmile'))return amount(3.9*s*corner,6.45*corner+1.9*cheek,-1.95*corner+1.1*cheek);
  if(k.startsWith('mouthFrown'))return amount(1.25*s*corner,-5.45*corner,.9*corner);
  if(k.startsWith('mouthDimple'))return amount(s*corner,1.2*corner,-3.1*corner);
  if(k.startsWith('mouthStretch'))return amount(5.5*s*corner,0,-.85*corner);
  if(k.startsWith('mouthUpperUp'))return amount(.55*s*lip,3.5*upper*lip,1.13*lip);
  if(k.startsWith('mouthLowerDown'))return amount(.6*s*lip,-3.9*lower*lip,-.6*lip);
  if(k.startsWith('mouthPress'))return amount(-1.75*s*corner,(lower-upper)*1.2*lip,-.63*lip);
  // There is no tongue mesh in this base. Keep only the associated jaw motion.
  if(k==='tongueOut')return amount(0,-3.1*jaw,-jaw);
}
function attribute(name,values){const a=new T.BufferAttribute(values,3);a.name=name;return a;}
function scatter(values,map){
  const out=new Float32Array(3*map.length);
  for(let i=0;i<map.length;i++)for(let j=0;j<3;j++)out[i*3+j]=values[map[i]*3+j];
  return out;
}
export function expressionRig(app,extras=[]){
  const d=app.data,P=app.body.positions,E=eyesOf(d,P),entries=[];
  const baseNormals=computeVertexNormals(P,d.logicalTris);
  function prepare(mesh){
    const old=mesh.geometry,work=old.clone();
    const state={mesh,old,work,weights:mesh.morphTargetInfluences,dict:mesh.morphTargetDictionary};
    work.morphTargetsRelative=true;work.morphAttributes={position:[]};entries.push(state);
    return work;
  }
  const body=prepare(app.bodyMesh);body.morphAttributes.normal=[];
  const children=[app.browsMesh,app.lashesMesh,...extras].filter(m=>m?.visible).map(mesh=>({
    mesh,g:prepare(mesh),arr:mesh.geometry.attributes.position.array,anchors:mesh.geometry.userData.guideRoots
  }));
  const local=(A,i)=>[(A[i]-E.x)/E.unit,(A[i+1]-E.y)/E.unit,(A[i+2]-E.z)/E.unit];
  const zone=[];
  for(let i=0;i<P.length;i+=3){
    const p=local(P,i),eye=i/3>=d.bodyVertexCount?Math.sign(p[0]):0;
    if(eye||p[1]>-155&&p[1]<65&&p[2]>-50)zone.push([i,p,eye]);
  }
  for(const name of controls){
    const delta=new Float32Array(P.length),posed=P.slice();
    for(const [i,p,eye]of zone){
      const u=expression(name,...p,eye);if(!u)continue;
      for(let j=0;j<3;j++)posed[i+j]+=delta[i+j]=E.unit*u[j];
    }
    const norm=computeVertexNormals(posed,d.logicalTris);
    for(let i=0;i<norm.length;i++)norm[i]-=baseNormals[i];
    body.morphAttributes.position.push(attribute(name,scatter(delta,d.renderToLogical)));
    body.morphAttributes.normal.push(attribute(name,scatter(norm,d.renderToLogical)));
    for(const {mesh,g,arr,anchors} of children){
      if(!anchors&&!(mesh===app.lashesMesh?/^eye/:/^brow/).test(name))continue;
      const values=new Float32Array(arr.length);
      if(anchors){
        for(const {indices,weights,start,end}of anchors)for(let j=0;j<3;j++){
          const h=indices.reduce((s,k,t)=>s+delta[3*k+j]*weights[t],0);
          for(let v=start;v<end;v++)values[3*v+j]=h;
        }
      }else for(let i=0;i<arr.length;i+=3){
        const p=local(arr,i),uv=g.attributes.uv;
        const lash=mesh===app.lashesMesh?(uv.getY(i/3)<.5?1:-1):0;
        const h=expression(name,...p,0,lash);
        if(h)for(let k=0;k<3;k++)values[i+k]=E.unit*h[k];
      }
      if(values.some(x=>x!==0))g.morphAttributes.position.push(attribute(name,values));
    }
  }
  for(const {mesh,work}of entries){
    if(!work.morphAttributes.position.length)work.morphAttributes={};
    mesh.geometry=work;mesh.updateMorphTargets();
  }
  return {
    set(weights){
      for(const {mesh} of entries)for(const [name,index] of Object.entries(mesh.morphTargetDictionary||{}))
        mesh.morphTargetInfluences[index]=weights[name]||0;
    },
    dispose(){
      for(const {mesh,old,work,weights,dict}of entries){
        if(mesh.geometry===work){mesh.geometry=old;mesh.morphTargetInfluences=weights;mesh.morphTargetDictionary=dict;}
        work.dispose();
      }
    }
  };
}
