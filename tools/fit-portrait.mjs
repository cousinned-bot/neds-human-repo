// Bake one front-facing static sculpt into the topology-independent portrait field.
// Usage in docs/PORTRAIT.md. All input stays on the local machine.
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {Vector3,Matrix4,Quaternion} from '../vendor/three/build/three.module.js';
import {portraitParams} from '../src/portrait.js';

const [src,id,pair,pitch='0']=process.argv.slice(2);
if(!src||!id||!pair||!/^[A-Za-z0-9_-]{1,64}$/.test(id))throw Error('fit-portrait.mjs SOURCE.glb ID x1,y1,z1,x2,y2,z2 [pitch-degrees]');
const p=path.resolve(src),folder=path.resolve('build'),out=path.resolve(folder,id+'.portrait.json');
if(fs.realpathSync.native(p)!==p||!fs.statSync(p).isFile()||fs.statSync(p).nlink!==1)throw Error('Invalid source path');
if(!fs.existsSync(folder))fs.mkdirSync(folder);
if(fs.realpathSync.native(folder)!==folder||path.dirname(out)!==folder||fs.existsSync(out))throw Error('Use a fresh build name');
const xyz=pair.split(',').map(Number);
if(xyz.length!==6||!xyz.every(Number.isFinite)||!Number.isFinite(+pitch))throw Error('Invalid eye landmarks');
const left=new Vector3(...xyz.slice(0,3)),right=new Vector3(...xyz.slice(3));
const X=right.clone().sub(left),mm=66/X.length(),mid=left.clone().lerp(right,.5);
if(!Number.isFinite(mm)||mm<=0||X.x<=0)throw Error('Specify image-left first, with +Y up and +Z forward');
X.normalize();
const Z=X.clone().cross(new Vector3(0,1,0)).normalize().applyAxisAngle(X,-pitch*Math.PI/180);
const Y=Z.clone().cross(X).normalize();
const input=fs.readFileSync(p);
const view=new DataView(input.buffer,input.byteOffset,input.byteLength);
if(view.getUint32(0,true)!==0x46546c67||view.getUint32(4,true)!==2||view.getUint32(8,true)!==input.length)throw Error('Expected a GLB 2.0 file');
const header=JSON.parse(input.subarray(20,20+view.getUint32(12,true)));
const start=28+view.getUint32(12,true);
if(header.buffers.length!==1||header.buffers[0].uri||start+header.buffers[0].byteLength>input.length)throw Error('Embedded buffer required');
function buf(i){
 const v=header.bufferViews[i],x=start+(v.byteOffset||0);
 if(v.buffer!==0||x<start||v.byteLength<1||x+v.byteLength>input.length)throw Error('Buffer range');
 return input.subarray(x,x+v.byteLength);
}
function attr(i,type){
 const a=header.accessors[i],width={VEC3:3,VEC2:2,SCALAR:1}[type],v=header.bufferViews[a.bufferView];
 const C={5121:Uint8Array,5123:Uint16Array,5125:Uint32Array,5126:Float32Array}[a.componentType];
 if(!C||a.sparse||a.normalized||a.type!==type||!Number.isSafeInteger(a.count)||a.count<=0||a.count>8000000)throw Error('Expected plain, uncompressed attributes');
 const bytes=buf(a.bufferView),off=a.byteOffset||0,k=C.BYTES_PER_ELEMENT,step=(v.byteStride||k*width)/k;
 if(!Number.isInteger(step)||step<width||off<0||off+k*((a.count-1)*step+width)>bytes.length)throw Error('Attribute range');
 const raw=new C(bytes.buffer,bytes.byteOffset+off,(a.count-1)*step+width);
 return step===width?raw:C.from({length:a.count*width},(_,j)=>raw[Math.floor(j/width)*step+j%width]);
}
const cache=new Map();
function color(mat){
 const base=header.materials?.[mat]?.pbrMetallicRoughness?.baseColorTexture;
 if(!base||base.texCoord>0||base.extensions)throw Error('Expected an untransformed base color texture on UV0');
 const t=header.textures[base.index];
 if(cache.has(t.source))return cache.get(t.source);
 const im=header.images[t.source];
 if(im.uri||!['image/png','image/jpeg'].includes(im.mimeType))throw Error('Embedded PNG or JPEG required');
 const decode='import io,sys,struct\nfrom PIL import Image\na=Image.open(io.BytesIO(sys.stdin.buffer.read()),formats=["PNG","JPEG"])\nif max(a.size)>8192:raise ValueError("texture too large")\nsys.stdout.buffer.write(struct.pack("<II",*a.size)+a.convert("RGB").tobytes())';
 const r=spawnSync('python',['-I','-B','-c',decode],{input:buf(im.bufferView),maxBuffer:204*1024**2,windowsHide:true});
 if(r.status!==0)throw Error('Image decoding needs Python + Pillow. '+String(r.stderr));
 const w=r.stdout.readUInt32LE(0),h=r.stdout.readUInt32LE(4),pixels=r.stdout.subarray(8);
 if(w*h*3!==pixels.length)throw Error('Texture bounds');
 const sample=(u,v)=>3*(Math.min(h-1,Math.floor((v-Math.floor(v))*h))*w+Math.min(w-1,Math.floor((u-Math.floor(u))*w)));
 const result={pixels,sample};cache.set(t.source,result);return result;
}
const W=512,H=640,S=W/160,depth=new Float32Array(W*H).fill(-Infinity),rgb=Buffer.alloc(W*H*3);
function bake(prim,matrix){
 if((prim.mode??4)!==4||prim.indices==null)throw Error('Indexed triangles required');
 const V=attr(prim.attributes.POSITION,'VEC3'),T=attr(prim.attributes.TEXCOORD_0,'VEC2'),I=attr(prim.indices,'SCALAR');
 if(I.length%3||V.length/3!==T.length/2)throw Error('Geometry layout');
 const point=new Vector3(),P=new Float32Array(V.length);
 for(let i=0;i<V.length;i+=3){
  point.fromArray(V,i).applyMatrix4(matrix).sub(mid).multiplyScalar(mm);
  P[i]=(point.dot(X)+80)*S;P[i+1]=(76-point.dot(Y))*S;P[i+2]=point.dot(Z)+12;
 }
 const {pixels,sample}=color(prim.material);
 for(let i=0;i<I.length;i+=3){
  const a=3*I[i],b=3*I[i+1],c=3*I[i+2];
  if(Math.max(a,b,c)>=P.length)throw Error('Triangle out of range');
  const x=P[a],y=P[a+1],x1=P[b],y1=P[b+1],x2=P[c],y2=P[c+1];
  const xmax=Math.min(W-1,Math.floor(Math.max(x,x1,x2))),ymax=Math.min(H-1,Math.floor(Math.max(y,y1,y2)));
  const xmin=Math.max(0,Math.floor(Math.min(x,x1,x2))),ymin=Math.max(0,Math.floor(Math.min(y,y1,y2)));
  if(ymin>ymax||xmin>xmax)continue;
  const det=(x1-x)*(y2-y)-(x2-x)*(y1-y);
  if(Math.abs(det)<1e-10)continue;
  const A=I[i]*2,B=I[i+1]*2,C=I[i+2]*2;
  for(let j=ymin;j<=ymax;j++)for(let k=xmin;k<=xmax;k++){
   const u=((k+.5-x)*(y2-y)-(j+.5-y)*(x2-x))/det,v=((j+.5-y)*(x1-x)-(k+.5-x)*(y1-y))/det,t=1-u-v;
   if(Math.min(t,u,v)<-1e-5)continue;
   const h=P[a+2]*t+P[b+2]*u+P[c+2]*v,z=j*W+k;
   if(h<depth[z]||h>120||h< -100)continue;
   const off=sample(t*T[A]+u*T[B]+v*T[C],t*T[A+1]+u*T[B+1]+v*T[C+1]);
   depth[z]=h;for(let q=0;q<3;q++)rgb[3*z+q]=pixels[off+q];
  }
 }
}
const seen=new Set();
function visit(i,parent){
 if(seen.has(i))throw Error('Repeated scene node');seen.add(i);
 const n=header.nodes[i],m=n.matrix?new Matrix4().fromArray(n.matrix):new Matrix4().compose(new Vector3(...(n.translation||[0,0,0])),new Quaternion(...(n.rotation||[0,0,0,1])),new Vector3(...(n.scale||[1,1,1])));
 m.premultiply(parent);
 if(n.mesh!=null)for(const prim of header.meshes[n.mesh].primitives)bake(prim,m);
 for(const child of n.children||[])visit(child,m);
}
for(const i of header.scenes[header.scene??0].nodes)visit(i,new Matrix4());
const surface=[],pig=Buffer.alloc(256*320*3);
for(let v=0;v<=80;v++)for(let u=0;u<=64;u++){
 let sum=0,n=0;
 for(let y=v*8-4;y<v*8+4;y++)for(let x=u*8-4;x<u*8+4;x++){
  if(x<0||y<0||x>=W||y>=H)continue;
  const d=depth[y*W+x];if(Number.isFinite(d)){sum+=d;n++;}
 }
 if(!n&&u>15&&u<49&&v>12&&v<60)throw Error('Missing central face. Check landmark alignment');
 surface.push(n?Math.round(sum/n*10):-400);
}
for(let y=0;y<320;y++)for(let x=0;x<256;x++)for(let c=0;c<3;c++){
 const j=(y*2*W+x*2)*3+c;
 pig[3*(y*256+x)+c]=Math.round((rgb[j]+rgb[j+3]+rgb[j+3*W]+rgb[j+3*W+3])/4);
}
const reference={id,format:'cc-head/v1',surface,pigment:pig.toString('base64')};
portraitParams({reference});
fs.writeFileSync(out,JSON.stringify(reference)+'\n',{flag:'wx'});
console.log(out);
