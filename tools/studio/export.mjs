// Deterministic glTF 2.0 export. Bind matrices include the full fitted A-pose.
// Animation rotations still come from the same retargeter used by the editor.
import assert from 'node:assert/strict';
import { data,motion,retarget,bone } from './rig.mjs';
import { normWeights } from '../../src/studio/geom.mjs';
import { bake } from './materials.mjs';

const shapes={1:'SCALAR',2:'VEC2',3:'VEC3',4:'VEC4',16:'MAT4'};
const types=new Map([[Uint8Array,5121],[Uint16Array,5123],[Uint32Array,5125],[Float32Array,5126]]);
const linear=t=>(t/=255)<=.04045?t/12.92:((t+.055)/1.055)**2.4;
function bounds(buf,n){
  const min=new Array(n).fill(Infinity),max=new Array(n).fill(-Infinity);
  for(let j=0;j<buf.length;j++){
    const i=j%n;
    min[i]=Math.min(min[i],buf[j]); max[i]=Math.max(max[i],buf[j]);
  }
  assert(min.concat(max).every(Number.isFinite));
  return {min,max};
}
function pack(meta,parts,size) {
  const text=Buffer.from(JSON.stringify(meta));
  const len=(text.length+3)&~3;
  const out=Buffer.alloc(28+len+size);
  out.write('glTF');out.writeUInt32LE(2,4);out.writeUInt32LE(out.length,8);
  out.writeUInt32LE(len,12);out.write('JSON',16);out.fill(32,20,20+len);out.set(text,20);
  out.writeUInt32LE(size,20+len);out.write('BIN',24+len);
  for(const [offset,buf] of parts)out.set(buf,28+len+offset);
  return out;
}
const finishes={
  hair:[.67,.015],leather:[.54,.04],thread:[.81,.01],glass:[.24,.03],metal:[.36,.68],
  skin:[.62,0],cloth:[.87,0],rubber:[.59,0],brass:[.34,.71]
};
export function exportCharacter(ctx,{size=2048,clips=Object.keys(motion.clips)}={}) {
  const {profile:p,rig:r,parts}=ctx,bytes=[];
  const g={asset:{version:'2.0',generator:'Character Creator Lite / Across eras'},
    scene:0,scenes:[{name:p.name,nodes:[0]}],nodes:structuredClone(r.bind),
    buffers:[{byteLength:0}],bufferViews:[],accessors:[],skins:[],meshes:[],materials:[],
    textures:[],images:[],samplers:[{magFilter:9729,minFilter:9987,wrapS:33071,wrapT:33071}],
    extras:{character:p.id,reference:ctx.reference,recipe:ctx.recipe,turnaround:ctx.study?.digest,heightMetres:p.height}};
  const view=(buf,target)=>{
    const offset=g.buffers[0].byteLength;
    const b=Buffer.from(buf.buffer,buf.byteOffset,buf.byteLength);
    bytes.push([offset,b]);g.buffers[0].byteLength+=(b.length+3)&~3;
    return g.bufferViews.push({buffer:0,byteOffset:offset,byteLength:b.length,...(target?{target}:{})})-1;
  };
  function accessor(buf,n,limit=false,target,normalized=false) {
    assert(buf.length&&!(buf.length%n)&&types.has(buf.constructor)&&shapes[n]);
    return g.accessors.push({bufferView:view(buf,target),componentType:types.get(buf.constructor),
      type:shapes[n],count:buf.length/n,...(limit?bounds(buf,n):{}),...(normalized?{normalized:true}:{})})-1;
  }
  const joints=data.bones.map((_,i)=>i);
  g.skins.push({name:p.name+' skeleton',skeleton:0,joints,inverseBindMatrices:accessor(r.ibm,16)});
  for(const part of parts)part.normals();
  const atlas=bake(parts,size);
  for(const [i,map] of atlas.maps.entries()){
    const name=['Base color','Occlusion roughness metallic','Tangent normal'][i];
    g.images.push({name,bufferView:view(map),mimeType:'image/png'});
    g.textures.push({name,source:i,sampler:0});
  }
  const matIndex=new Map();
  function material(finish) {
    if(matIndex.has(finish))return matIndex.get(finish);
    const [roughnessFactor,metallicFactor]=finishes[finish]??[1,1];
    const pbr={roughnessFactor,metallicFactor};
    const mat={name:finish,pbrMetallicRoughness:pbr,doubleSided:true};
    if(finish==='tailored'){
      pbr.baseColorTexture={index:0}; pbr.metallicRoughnessTexture={index:1};
      mat.normalTexture={index:2};
      mat.occlusionTexture={index:1,strength:.92};
    }else assert(finishes[finish],finish);
    const index=g.materials.push(mat)-1;
    matIndex.set(finish,index);
    return index;
  }
  const groups=new Map();
  for(const part of parts){
    if(!part.faces.length)continue;
    const key=part.name+'|'+(part.tile?'tailored':part.finish);
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(part);
  }
  let triangles=0,vertices=0;
  for(const [tag,surfaces] of groups) {
    const [name,finish]=tag.split('|');
    const count=surfaces.reduce((s,m)=>s+m.p.length,0);
    const length=surfaces.reduce((s,m)=>s+m.faces.length,0);
    const P=new Float32Array(count*3),N=new Float32Array(count*3),UV=new Float32Array(count*2);
    const C=new Uint16Array(count*4),J=new Uint8Array(count*4),W=new Uint16Array(count*4);
    const I=count>=65535?new Uint32Array(length):new Uint16Array(length);
    let off=0,ptr=0,tinted=false;
    for(const m of surfaces) {
      for(let i=0;i<m.p.length;i++){
        const v=off+i;
        r.world(m.p[i]).toArray(P,v*3);
        const [x,y,z]=m.n[i];
        N.set([x,-y,z],v*3);
        if(m.tile)UV.set(m.uv[i],v*2);
        for(let c=0;c<3;c++){
          const value=Math.min(65535,Math.round(linear(m.tint[i][c])*65535));
          if(value!==65535)tinted=true;
          C[4*v+c]=value;
        }
        C[4*v+3]=65535;
        let sum=0;
        const weights=normWeights(m.w[i],bone);
        for(let l=0;l<weights.length;l++){
          const [joint,t]=weights[l];
          assert(Number.isInteger(joint)&&joint>=0&&joint<joints.length);
          J[v*4+l]=joint;
          const q=l===weights.length-1?65535-sum:Math.min(65535-sum,Math.round(65535*t));
          W[v*4+l]=q;sum+=q;
        }
      }
      for(const index of m.faces){assert(index>=0&&index<m.p.length);I[ptr++]=index+off}
      off+=m.p.length;
    }
    const attributes={POSITION:accessor(P,3,true,34962),NORMAL:accessor(N,3,false,34962),
      JOINTS_0:accessor(J,4,false,34962),WEIGHTS_0:accessor(W,4,false,34962,true)};
    if(finish==='tailored')attributes.TEXCOORD_0=accessor(UV,2,false,34962);
    if(tinted)attributes.COLOR_0=accessor(C,4,false,34962,true);
    const primitive={attributes,indices:accessor(I,1,false,34963),material:material(finish)};
    g.meshes.push({name,primitives:[primitive]});
    g.scenes[0].nodes.push(g.nodes.length);
    g.nodes.push({name,mesh:g.meshes.length-1,skin:0});
    vertices+=count;triangles+=length/3;
  }
  if(clips.length)g.animations=[];
  for(const name of clips){
    const c=retarget.createClip(name,r.body);
    const a={name,channels:[],samplers:[]},time=accessor(c.times,1,true),fast=accessor(c.subTimes,1,true);
    function channel(node,path,buf,input=time){
      assert(buf.every(Number.isFinite),name+' '+path+' '+node);
      const output=accessor(buf,path==='rotation'?4:3);
      a.channels.push({sampler:a.samplers.length,target:{node,path}});
      a.samplers.push({input,output,interpolation:'LINEAR'});
    }
    channel(c.rootBone,'translation',c.hipsPos);
    c.quats.forEach((q,i)=>{
      if(c.subQuats[i])channel(i,'rotation',c.subQuats[i],fast);
      else if(q)channel(i,'rotation',q);
    });
    g.animations.push(a);
  }
  return {glb:pack(g,bytes,g.buffers[0].byteLength),summary:{id:p.id,vertices,triangles,
    meshes:g.meshes.length,joints:joints.length,clips:clips.length,tileScale:atlas.scale,
    coverage:atlas.filled/(size*size),mapDimensions:[size,size],mapBytes:atlas.maps.map(m=>m.length)}};
}
