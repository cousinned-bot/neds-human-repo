// Original in-place cycles. Distances are fractions of the current leg length.
// The same typed arrays feed the editor, garment solver and GLB exporter.
import {Quaternion,Vector3,Euler} from '../vendor/three/build/three.module.js';
import {computePalette,skinPointsAt} from './pose.js';

const cycles = {idle:[3.8,96],walk:[1.12,48],run:[.72,40]};
const rad = Math.PI / 180;
const rot = (x=0,y=0,z=0) => new Quaternion().setFromEuler(new Euler(x*rad,y*rad,z*rad,'YXZ'));
const delta = (from,to) => new Quaternion().setFromUnitVectors(from.clone().normalize(),to.clone().normalize());
const relative = (parent,child) => parent.clone().invert().multiply(child);

export function defaultMotion() {
  const clips = Object.create(null);
  for (const [name,[duration,n]] of Object.entries(cycles)) {
    clips[name] = {name,procedural:true,times:Float32Array.from({length:n+1},(_,k)=>duration*k/n)};
  }
  return {clips,index:Object.create(null)};
}

export function createCycle(rig,body,src) {
  const {name,times}=src, n=times.length;
  const clip={name,times,keyCount:n,duration:times[n-1],rootBone:rig.root,
    quats:rig.data.bones.map(()=>new Float32Array(4*n)), hipsPos:new Float32Array(3*n),
    subTimes:times,subQuats:rig.data.bones.map(()=>null),stats:{}};
  updateCycle(rig,clip,body);
  return clip;
}

// Solve a hinged chain in the plane of travel, with the knee facing forward.
function leg(a,b,target) {
  const u=a.length(),v=b.length();
  const d=Math.min(u+v-1e-5,Math.max(Math.abs(u-v)+1e-5,target.length()));
  const along=target.clone().normalize();
  const pole=new Vector3(0,0,1).addScaledVector(along,-along.z).normalize();
  const x=(u*u-v*v+d*d)/(2*d);
  const knee=along.clone().multiplyScalar(x).addScaledVector(pole,Math.sqrt(Math.max(0,u*u-x*x)));
  return [delta(a,knee),delta(b,along.multiplyScalar(d).sub(knee))];
}

export function updateCycle(rig,clip,body) {
  const {data,nb}=rig, {quats,hipsPos,keyCount:n,name}=clip;
  const idle=name==='idle',run=name==='run';
  const index=s=>data.boneIndex['mixamorig'+s];
  const pt=s=>new Vector3().fromArray(body.joints,3*index(s));
  const hips=pt('Hips');
  const limbs=['Left','Right'].map((side,i)=>{
    const hip=pt(side+'UpLeg'),knee=pt(side+'Leg'),ankle=pt(side+'Foot');
    const a=knee.clone().sub(hip),b=ankle.clone().sub(knee);
    const elbow=pt(side+'ForeArm');
    return {s:i?-1:1,side,hip,ankle,a,b,length:a.length()+b.length(),
      upper:elbow.clone().sub(pt(side+'Arm')),lower:pt(side+'Hand').sub(elbow)};
  });
  const soleIds=rig.feet.flatMap(f=>Array.from(f.verts));
  const skin=new Float32Array(body.positions.length), palette=new Float32Array(12*nb);
  const local=new Float32Array(4*nb);
  const legLength=(limbs[0].length+limbs[1].length)*.5;
  for(let k=0;k<n-1;k++){
    const phase=k/(n-1), t=2*Math.PI*phase, beat=Math.cos(t), sway=Math.sin(t);
    const put=(bone,q)=>q.toArray(local,index(bone)*4);
    for(let b=0;b<nb;b++)rot().toArray(local,4*b);
    const pelvicYaw=idle?1.3*sway:-(run?7:5)*beat;
    const pelvis=rot(0,pelvicYaw,(idle ? .55:1.8)*sway);
    put('Hips',pelvis);
    const pitch=idle?-.8*sway:run?11+1.6*Math.sin(2*t):3+.7*Math.sin(2*t);
    put('Spine',rot(pitch*.55,-pelvicYaw*.53,-sway*.9));
    put('Spine1',rot(pitch*.35,-pelvicYaw*.63));
    put('Spine2',rot(pitch*.1,-pelvicYaw*.64));
    put('Neck',rot(-pitch*.42,pelvicYaw*.28));
    put('Head',rot(-pitch*.34+.7*Math.sin(t+.4),pelvicYaw*.46, idle ? .7*beat:0));
    const rootPos=hips.clone();
    rootPos.x+=legLength*(idle ? .011:run ? .022:.036)*sway;
    for(const {s,side,hip,ankle,a,b,length,upper,lower} of limbs) {
      const p=(phase+(s<0 ? .5:0))%1;
      const wave=s*beat, swing=Math.max(0,-s*sway);
      const reach=idle?0:run ? .39:.30;
      // Constant-speed stance with a smooth, faster return during swing.
      const z=idle?0:p<.5?1-4*p:2*(3*(2*p-1)**2-2*(2*p-1)**3)-1;
      const lift=(run ? .225:.083)*swing**2*(1-.52*wave);
      const drop=idle ? .997:.985-(run ? .082:.046)*wave*wave-lift;
      const hipWorld=hip.clone().sub(hips).applyQuaternion(pelvis).add(rootPos);
      const target=new Vector3(hip.x+(idle ? .03:-.026)*s,hip.y-length*drop,
        ankle.z+length*reach*z).sub(hipWorld);
      const [thigh,shin]=leg(a,b,target);
      put(side+'UpLeg',relative(pelvis,thigh));
      put(side+'Leg',relative(thigh,shin));
      const toePitch=idle?0:(run?42:23)*swing**2*(.7-.67*wave)-5*Math.max(0,wave)**5;
      put(side+'Foot',relative(shin,rot(toePitch,-s*2)));
      put(side+'ToeBase',rot(-.34*toePitch));
      // Local upper arm aims down and away from the torso, opposite the stride.
      const armPitch=idle?4+1.2*s*sway:run?17+33*wave:5+18*wave;
      const elbowPitch=armPitch-(idle?16:run?79-6*wave:24-6*wave);
      const aim=(angle,out)=>new Vector3(s*out,-Math.cos(angle*rad),-Math.sin(angle*rad));
      const upperQ=delta(upper,aim(armPitch,.19));
      const lowerQ=delta(lower,aim(elbowPitch,.09));
      put(side+'Shoulder',rot(0,idle?0:2.5*beat,s*(idle ? .7*sway:.35*Math.sin(2*t))));
      put(side+'Arm',upperQ);
      put(side+'ForeArm',relative(upperQ,lowerQ));
      put(side+'Hand',rot(0,0,-3*s));
    }
    for(let b=0;b<nb;b++)quats[b].set(local.subarray(4*b,4*b+4),k*4);
    const pos=rootPos.toArray();
    computePalette(data.parents,body.joints,local,pos,palette);
    skinPointsAt(body.positions,data.skinIndex,data.skinWeight,palette,skin,soleIds);
    let floor=Infinity;
    for(const v of soleIds)floor=Math.min(floor,skin[3*v+1]);
    pos[1]+=(run ? .033*legLength*Math.max(0,Math.cos(2*t))**2:0)-floor;
    hipsPos.set(pos,k*3);
  }
  for(const track of quats)track.set(track.subarray(0,4),(n-1)*4);
  hipsPos.set(hipsPos.subarray(0,3),(n-1)*3);
  rig.relaxHands(clip,body);
  clip.stats={looping:true,travelSpeed:0};
  return clip;
}
