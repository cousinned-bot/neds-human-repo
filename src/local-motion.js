// Session-only motion. No URL fetches, no writes to storage.
import { LoadingManager, Vector3, Quaternion } from 'three';
import { loadMotion, Retargeter } from './retarget.js';

function check(ok,message) { if (!ok) throw new Error(message); }
const clean = name => name.replace(/[:.]/g,'');
async function parseFBX(bytes) {
  const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js');
  // Ignore all material images, even if the FBX references an external file.
  const manager=new LoadingManager();
  manager.setURLModifier(()=> 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==');
  const scene=new FBXLoader(manager).parse(bytes,'');
  scene.updateMatrixWorld(true);
  const nodes=[], index=Object.create(null), bind=new Map();
  scene.traverse(n=>{
    if(n.isSkinnedMesh) n.skeleton.bones.forEach((b,i)=>bind.set(b,n.skeleton.boneInverses[i].clone().invert()));
    if(!n.isBone) return;
    index[clean(n.name)]=nodes.length;
    nodes.push(n);
  });
  const count=nodes.length;
  check(count>0 && count<=512,'Use a Mixamo FBX with a humanoid skeleton.');
  const order=nodes.map((_,i)=>i),parent=Int32Array.from(nodes,n=>nodes.indexOf(n.parent));
  const restQ=new Float32Array(count*4),restT=new Float32Array(count*3);
  const bindQ=new Float32Array(count*4),bindP=new Float32Array(count*3);
  for(const [i,n] of nodes.entries()){
    const p=new Vector3(),q=new Quaternion();
    (bind.get(n)||n.matrixWorld).decompose(p,q,new Vector3());
    p.toArray(bindP,i*3);q.normalize().toArray(bindQ,i*4);
    n.position.toArray(restT,i*3);n.quaternion.toArray(restQ,i*4);
  }
  const clips=Object.create(null);
  for(const [i,anim] of scene.animations.entries()){
    const channels=[];
    for(const tr of anim.tracks){
      const dot=tr.name.lastIndexOf('.'),node=index[clean(tr.name.slice(0,dot))];
      const path={position:'translation',quaternion:'rotation'}[tr.name.slice(dot+1)];
      if(node!==undefined && path) channels.push({node,path,times:tr.times,values:tr.values,interpolation:'LINEAR'});
    }
    if(!channels.length)continue;
    const times=channels.reduce((a,c)=>a.length>=c.times.length?a:c.times,[]);
    clips[i]={name:anim.name,channels,times};
  }
  return {nodeCount:count,names:nodes.map(n=>n.name),parent,order,index,restQ,restT,bindQ,bindP,clips};
}

export async function addLocalMotion(app,file) {
  check(file.size>0 && file.size<=64*1024*1024,'Select a local FBX or GLB up to 64 MB.');
  const bytes=await file.arrayBuffer();
  const source=/\.fbx$/i.test(file.name)?await parseFBX(bytes):loadMotion(bytes);
  const required=['Hips','Spine','Head'];
  for(const side of ['Left','Right'])for(const part of ['UpLeg','Leg','Foot','ToeBase','Arm','ForeArm','Hand'])required.push(side+part);
  check(required.every(s=>Number.isInteger(source.index['mixamorig'+s])),'Use the standard Mixamo skeleton with both hands and feet.');
  const clips=Object.values(source.clips);
  check(clips.length>0 && clips.length<=64,'Choose an animated file with 1 to 64 clips.');
  const prefix=file.name.replace(/\.[^.]*$/,'').replace(/[^a-z0-9_-]+/gi,'-').slice(0,44);
  source.clips=Object.create(null);
  const entries=[];
  for(const [i,clip] of clips.entries()){
    check(clip.times.length>1 && clip.times.length<=3600 && clip.times.at(-1)>0 &&
      clip.times.at(-1)<=120 && clip.times.every((v,i,a)=>Number.isFinite(v)&&(!i||v>a[i-1])) &&
      clip.channels.every(c=>c.values.every(Number.isFinite)&&['LINEAR','STEP'].includes(c.interpolation)),
      'Use linear or stepped motion, up to 120 seconds and 3,600 keys.');
    const suffix=clips.length>1?'-'+(clip.name||i).replace(/[^a-z0-9_-]+/gi,'-').slice(0,42):'';
    const base='local-'+prefix+suffix;
    let name=base,j=2;
    while(app.motion.clips[name] || source.clips[name])name=base+'-'+j++;
    clip.name=name;
    source.clips[name]=clip;
    entries.push(name);
  }
  const rig=new Retargeter(source,app.data);
  // Keep the built-in clip cache and previous uploads intact.
  const probe=rig.createClip(entries[0],app.body);
  check(probe.hipsPos.every(Number.isFinite)&&probe.quats.every(q=>!q||q.every(Number.isFinite)),
    'The motion could not be fitted to this rig.');
  for(const name of entries){
    app.motion.clips[name]=source.clips[name];
    app.localRigs.set(name,rig);
  }
  return entries;
}
