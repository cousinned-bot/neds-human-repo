// Fit the creator's metric skeleton to per-person landmarks. The constants in a profile
// use the plate coordinate system (+x right, +y down, +z toward the camera, in pixels).
import { Vector3, Quaternion, Matrix4 } from '../../vendor/three/build/three.module.js';
import { Body, decodeBodyData } from '../../src/body.js';
import { defaultMotion } from '../../src/motion.js';
import { Retargeter } from '../../src/retarget.js';
import { bin, get } from './files.mjs';
import assert from 'node:assert/strict';

export const data = decodeBodyData(JSON.parse(get('assets/body/body.json')),bin(get('assets/body/body.bin')));
export const motion = defaultMotion();
export const retarget = new Retargeter(motion,data);
const V=(x,y,z)=>new Vector3(x,y,z), Q=()=>new Quaternion();
const sub=(a,b)=>a.clone().sub(b);
const delta=(a,b)=>Q().setFromUnitVectors(a.normalize(),b.normalize());
const vec=(a,i)=>new Vector3().fromArray(a,i*3);
export const side=s=>s>0?'Left':'Right';
export const bone=name=>{
  const i=data.boneIndex['mixamorig'+name];
  assert(i!==undefined,'Unknown bone '+name);
  return i;
};
export const jointNames=data.bones.map(b=>b.name.slice(9));
export const sides=[-1,1];
export function rig(p) {
  const body=new Body(data).update(p.shape,p.sculpt);
  const {height,center,top,sole,j,face}=p;
  const k=height/(sole-top);
  const world=([x,y,z=0])=>V((x-center)*k,(sole-y)*k,z*k);
  const plate=v=>[center+v.x/k,sole-v.y/k,v.z/k];
  const orig=data.bones.map((_,i)=>vec(body.joints,i)), tails=data.bones.map((_,i)=>vec(body.tails,i));
  const goal=[],rot=[],factor=[];
  const set=(b,q)=>{goal[bone(b)]=world(q);};
  const of=b=>goal[bone(b)];
  const hips=j.hip[1]-43;
  set('Hips',[center,hips,0]);
  for(const [b,t,z] of [['Spine',.20,6],['Spine1',.405,-7],['Spine2',.667,-16]]){
    set(b,[center,hips+(j.neck-hips)*t,z]);
  }
  set('Neck',[center,j.neck,1]);
  set('Head',[face[0],face[5]-10,face[7]-15]);
  function point(a,s){
    const [w,y,z=0,shift=0,dy=0]=a;
    return [center+shift+s*w,y+s*dy,z];
  }
  function aim(from,to) {
    const i=bone(from),l=bone(to);
    rot[i]=delta(sub(orig[l],orig[i]),sub(goal[l],goal[i]));
    factor[i]=goal[i].distanceTo(goal[l])/orig[i].distanceTo(orig[l]);
  }
  for(const s of sides) {
    const a=side(s);
    set(a+'Shoulder',[center+s*j.shoulder[0]*.4,j.neck+(j.shoulder[1]-j.neck)*.28,2]);
    for(const [name,key] of [['Arm','shoulder'],['ForeArm','elbow'],['Hand','wrist'],
      ['UpLeg','hip'],['Leg','knee'],['Foot','ankle']])set(a+name,point(j[key],s));
    const [px,py,pz]=point(j.ankle,s);
    set(a+'ToeBase',[px+s*15,sole-23,pz+116]);
    // Clavicles are fitted in place. Limb directions use a rest-relative swing.
    aim(a+'Arm',a+'ForeArm'); aim(a+'ForeArm',a+'Hand');
    aim(a+'UpLeg',a+'Leg'); aim(a+'Leg',a+'Foot');
    const hand=bone(a+'Hand'),mid=bone(a+'HandMiddle3');
    const [dx,dy,dz,twist=0]=j.fingers;
    const target=V(s*dx*k,-dy*k,dz*k);
    const end=sub(tails[mid],orig[hand]);
    const size=target.length()/end.length();
    const turn=delta(end,target);
    turn.premultiply(Q().setFromAxisAngle(target.normalize(),twist*s));
    rot[hand]=turn; factor[hand]=size;
    jointNames.forEach((name,i)=>{
      if(name.startsWith(a+'Hand')&&i!==hand) {
        rot[i]=turn; factor[i]=size;
        goal[i]=sub(orig[i],orig[hand]).multiplyScalar(size).applyQuaternion(turn).add(goal[hand]);
      }
    });
  }
  const rest=[],bind=[],ibm=new Float32Array(goal.length*16);
  const geomScale=height/(body.measurements.heightCm*.01);
  for(const [i,{parent,name}] of data.bones.entries()){
    assert(goal[i]?.toArray().every(Number.isFinite),name);
    const q=rot[i]??=Q(), inv=parent<0?Q():rot[parent].clone().invert();
    const t=parent<0?goal[i].clone():sub(goal[i],goal[parent]).applyQuaternion(inv);
    const r=inv.multiply(q).normalize();
    rest[i]=parent<0?t.clone():t.clone().add(rest[parent]);
    const last=name.endsWith('Foot')?'ToeBase':name.endsWith('UpLeg')?'Leg':name.endsWith('Leg')?'Foot':'';
    factor[i]??=geomScale;
    bind[i]={name,translation:t.toArray(),rotation:r.toArray()};
    if(parent>=0)(bind[parent].children??=[]).push(i);
    new Matrix4().compose(goal[i],q,V(1,1,1)).invert().toArray(ibm,i*16);
    rest[i].toArray(body.joints,i*3);
    const tail=last?sub(of(name.slice(9).replace(/UpLeg$|Leg$|Foot$/,last)),goal[i]).applyQuaternion(q.clone().invert()):
      sub(tails[i],orig[i]).multiplyScalar(factor[i]);
    tail.add(rest[i]).toArray(body.tails,i*3);
  }
  // Keep the base body proxies used by the retargeter's foot and arm clearance routines
  // in the adjusted bind frame. The original topology, weights and bone order are intact.
  const original=body.positions.slice();
  for(let i=0;i<original.length/3;i++){
    const point=vec(original,i),out=V(0,0,0);
    for(let l=i*4;l<i*4+4;l++){
      const b=data.skinIndex[l],w=data.skinWeight[l];
      if(w)out.addScaledVector(sub(point,orig[b]).multiplyScalar(factor[b]).add(rest[b]),w);
    }
    out.toArray(body.positions,i*3);
  }
  function handVertex(v,s) {
    const hand=bone(side(s)+'Hand'),fore=bone(side(s)+'ForeArm');
    const point=sub(vec(original,v),orig[hand]);
    const distance=point.dot(sub(orig[hand],orig[fore]).normalize())*factor[hand]/k;
    const axis=point.clone().applyQuaternion(rot[fore]).multiplyScalar(factor[fore]).add(goal[hand]);
    if(p.glove)point.multiply(V(1.105,1.02,1.04));
    const palm=point.multiplyScalar(factor[hand]).applyQuaternion(rot[hand]).add(goal[hand]);
    const u=Math.max(0,Math.min(1,(distance+34)/54));
    const raw=plate(axis.lerp(palm,u*u*(3-2*u)));
    return raw;
  }
  return {body,k,original,goal,world,plate,handVertex,bind,ibm,rot,rest,factor};
}
