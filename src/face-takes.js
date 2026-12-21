// Named ARKit-style coefficients. No source scene, code, URLs or skeletons are loaded.
const sides = names => names.flatMap(n => [n+'Left',n+'Right']);
export const controls = Object.freeze([
  'browInnerUp','cheekPuff','jawForward','jawOpen','mouthClose','mouthFunnel','mouthPucker',
  'mouthRollLower','mouthRollUpper','mouthShrugLower','mouthShrugUpper','tongueOut',
  ...sides(['browDown','browOuterUp','cheekSquint','eyeBlink','eyeLookDown','eyeLookIn','eyeLookOut',
    'eyeLookUp','eyeSquint','eyeWide','jaw','mouth','mouthDimple','mouthFrown','mouthLowerDown',
    'mouthPress','mouthSmile','mouthStretch','mouthUpperUp','noseSneer'])
]);
const both = (k,v) => ({[k+'Left']:v,[k+'Right']:v});
const poses = {
  Neutral:{}, Blink:both('eyeBlink',1),
  Smile:{...both('mouthSmile',.94),...both('cheekSquint',.52),...both('eyeSquint',.26),browOuterUpLeft:.22},
  Frown:{...both('mouthFrown',.83),...both('browDown',.76),browInnerUp:.42,mouthPressRight:.38},
  Surprise:{...both('browOuterUp',.79),...both('eyeWide',.69),browInnerUp:.84,jawOpen:.61,mouthFunnel:.38},
  Pucker:{mouthPucker:.93,mouthFunnel:.32,...both('cheekSquint',.13)},
  Skeptical:{browOuterUpLeft:1,browDownRight:.84,eyeSquintRight:.48,mouthLeft:.46,mouthSmileLeft:.41},
  Speech:{jawOpen:.55,mouthFunnel:.19,mouthLowerDownLeft:.24,mouthLowerDownRight:.24}
};
export function examples(){
  return Object.entries(poses).map(([name,peak])=>{
    const duration=name==='Blink'?2:3.2;
    const frames=name==='Speech'?[[0,{}],[.23,peak],[.42,{mouthPucker:.75,jawOpen:.16}],[.64,{mouthClose:.75}],
      [.86,{jawOpen:.7}],[1.15,{...both('mouthStretch',.76),jawOpen:.18}],[1.42,{}],[1.59,both('eyeBlink',1)],
      [1.76,{}],[2,peak],[2.3,{jawOpen:.35,mouthPucker:.62}],[2.5,{}],[2.91,poses.Smile],[duration,{}]]
      :name==='Blink'?[[0,{}],[.64,{}],[.74,peak],[.8,peak],[.96,{}],[duration,{}]]
      :[[0,{}],[.45,{}],[1.14,peak],[1.83,peak],[2.68,{}],[duration,{}]];
    return {name,duration,peak:name==='Blink'?.77:name==='Speech'?.86:1.5,frames};
  });
}
export function sample(clip,t,strength=1){
  const {frames}=clip;
  let l=0,r=frames.length-1;
  while(r-l>1){const m=(l+r)>>1;if(t>=frames[m][0]) l=m;else r=m;}
  const [t0,u]=frames[l],[t1,v]=frames[r];
  const f=clip.step||t0===t1?Number(t>=t1):Math.max(0,Math.min(1,(t-t0)/(t1-t0)));
  const out={};
  for(const k of controls){
    const a=u[k]||0,b=v[k]||0;
    if(a||b)out[k]=Math.max(0,Math.min(1,strength*(a+(b-a)*f)));
  }
  return out;
}
export function chunks(buffer){
  if(!(buffer instanceof ArrayBuffer)||buffer.byteLength<32||buffer.byteLength>268435456)throw Error('Choose a binary GLB up to 256 MiB.');
  const v=new DataView(buffer),u=i=>v.getUint32(i,true);
  if(u(0)!==0x46546c67||u(4)!==2||u(8)!==buffer.byteLength||u(16)!==0x4e4f534a||u(12)>16777216)throw Error('Expected glTF 2 with a JSON header.');
  const d=JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,20,u(12))));
  const j=20+u(12);
  if(j+8>buffer.byteLength||u(j+4)!==0x004e4942||u(j)+j+8>buffer.byteLength||d.buffers?.length!==1||d.buffers[0].uri!=null)throw Error('Use a self-contained GLB with embedded data.');
  return {d,bin:new Uint8Array(buffer,j+8,u(j))};
}
const integer=x=>Number.isSafeInteger(x)&&x>=0;
export function readFaceClips(buffer){
  const {d,bin}=chunks(buffer);
  function values(index){
    const a=d.accessors?.[index],b=d.bufferViews?.[a?.bufferView];
    const base=b?.byteOffset??0,offset=a?.byteOffset??0;
    if(!a||!b||!integer(base)||!integer(offset)||!integer(b.byteLength)||!integer(a.count)||!a.count||
      a.componentType!==5126||a.type!=='SCALAR'||a.sparse||b.buffer!==0||b.byteStride&&b.byteStride!==4||
      base+b.byteLength>bin.length||offset+a.count*4>b.byteLength||(base+offset)%4)throw Error('Unsupported weight or time accessor.');
    return new Float32Array(buffer,bin.byteOffset+base+offset,a.count);
  }
  const result=[];let total=0;
  for(const clip of d.animations||[]){
    let best;
    for(const ch of clip.channels||[]){
      if(ch.target?.path!=='weights')continue;
      const node=d.nodes?.[ch.target.node],mesh=d.meshes?.[node?.mesh],names=mesh?.extras?.targetNames;
      if(!Array.isArray(names)||names.length>512)continue;
      const kept=names.map((n,i)=>[n,i]).filter(([n])=>controls.includes(n));
      if(!kept.length||new Set(kept.map(a=>a[0])).size!==kept.length)continue;
      const score=kept.length+((node.name==='Face'||mesh.name==='Face') ? .5 : 0);
      if(!best||score>best.score)best={score,kept,n:names.length,s:clip.samplers?.[ch.sampler]};
    }
    if(!best)continue;
    const {kept,n,s}=best;
    if(!s||!['LINEAR','STEP'].includes(s.interpolation??'LINEAR'))throw Error('Use baked LINEAR or STEP face animation.');
    const times=values(s.input),raw=values(s.output);
    total+=times.length;
    if(total>30000||times.length*n!==raw.length||times[0]<0||times.at(-1)>3600)throw Error('Invalid or oversized performance.');
    let max=-1,peak=0;
    const frames=Array.from(times,(t,i)=>{
      if(!Number.isFinite(t)||(i&&t<=times[i-1]))throw Error('Invalid face timeline.');
      const f={};let energy=0;
      for(const [k,j] of kept){
        const x=raw[i*n+j];if(!Number.isFinite(x))throw Error('Non-finite face weight.');
        if(x>0){f[k]=Math.min(x,1);energy+=f[k];}
      }
      if(energy>max){peak=t;max=energy;}
      return [t,f];
    });
    result.push({name:String(clip.name||'Take '+(result.length+1)).slice(0,72),duration:Math.max(times.at(-1),.01),
      frames,peak,step:s.interpolation==='STEP',channels:kept.length});
  }
  if(!result.length)throw Error('No named facial animation found. Choose a Thrum face.glb with weight tracks.');
  return result;
}
// Append a separate face take. Existing skeleton and sleeve clips keep their
// exact channels, samples and timing. Companion parts may order targets differently.
export function withFaceTake(buffer,clip,strength){
  const {d,bin}=chunks(buffer);
  const bytes=[],samplers=[],channels=[];let size=(bin.length+3)&~3;
  function add(a,times=false){
    const view=d.bufferViews.push({buffer:0,byteOffset:size,byteLength:a.byteLength})-1;
    bytes.push([size,new Uint8Array(a.buffer)]);size+=a.byteLength;
    return d.accessors.push({bufferView:view,componentType:5126,type:'SCALAR',count:a.length,
      ...(times?{min:[a[0]],max:[a.at(-1)]}:{})})-1;
  }
  const input=add(Float32Array.from(clip.frames,q=>q[0]),true);
  d.nodes.forEach((node,i)=>{
    const mesh=d.meshes?.[node.mesh],names=mesh?.extras?.targetNames;
    if(!names?.some(k=>controls.includes(k)))return;
    const a=new Float32Array(clip.frames.length*names.length);
    clip.frames.forEach(([,f],j)=>names.forEach((k,z)=>{a[j*names.length+z]=Math.min(1,(f[k]||0)*strength);}));
    mesh.weights=names.map(()=>0);
    channels.push({target:{node:i,path:'weights'},sampler:samplers.push({input,output:add(a),interpolation:clip.step?'STEP':'LINEAR'})-1});
  });
  if(!channels.length)throw Error('The model has no exported facial morphs.');
  (d.animations??=[]).push({name:'Face · '+clip.name,channels,samplers});
  d.buffers[0].byteLength=size;
  const json=new TextEncoder().encode(JSON.stringify(d)),padded=(json.length+3)&~3,base=28+padded;
  const out=new Uint8Array(base+size),head=new DataView(out.buffer),u=(i,x)=>head.setUint32(i,x,true);
  u(0,0x46546c67);u(4,2);u(8,out.length);u(12,padded);u(16,0x4e4f534a);
  out.fill(32,20,20+padded);out.set(json,20);u(base-8,size);u(base-4,0x004e4942);out.set(bin,base);
  for(const [p,values] of bytes)out.set(values,base+p);
  return out.buffer;
}
