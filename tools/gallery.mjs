// Build a local, private Three.js review folder. Payloads sit next to
// the viewer. Only the two models under review are unpacked at a time.
import {parseArgs} from 'node:util';
import {gzipSync} from 'node:zlib';
import assert from 'node:assert/strict';
import {engine,checkModel} from './portrait-viewer.mjs';
import { pick, fresh, get, input, digest, profileInput } from './studio/files.mjs';
import {parseGLB} from '../src/glb.js';

const {values,positionals}=parseArgs({allowPositionals:true,options:{before:{type:'string'},profiles:{type:'string'},ids:{type:'string'},edition:{type:'string'}}});
assert.equal(positionals.length,4,'node tools/gallery.mjs references our-models meshy-glbs new-directory [--before first-build]');
const [ref,studio,meshy,dest]=positionals;
const models=pick(values.ids,values.profiles),write=fresh(dest);
const sources=new Map([['local',studio],['external',meshy]]);
if(values.before)sources.set('first',values.before);
const registry=new Map([...sources].filter(([key])=>key!=='external').map(([tag,path])=>
  [tag,new Map(JSON.parse(input(path,'build.json')).models.map(m=>[m.id,m]))]));
const assets=new Set();
const edition=values.edition??'Studio';
assert(/^[a-zA-Z0-9 .-]{1,42}$/.test(edition));
const manifest=[];
let volume=0;
for(const {name,role,id,era} of models){
  const art=input(ref,id+'.png'),p=JSON.parse(profileInput(values.profiles,id));
  for(const index of registry.values()){
    assert.equal(index.get(id)?.reference,digest(art),'Missing build or different art for '+id);
  }
  const profile={name,role,id,era,cx:p.face[0],top:p.top,extent:p.sole-p.top};
  write(id+'.png',art);
  for(const [tag,dir] of sources){
    const file=id+'.glb',raw=input(dir,file);
    checkModel(raw);
    const hash=digest(raw);
    if(tag!=='external')assert.equal(hash,registry.get(tag).get(id).sha256);
    const {json:g}=parseGLB(raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.byteLength));
    let tris=0;
    for(const m of g.meshes)for(const q of m.primitives){
      assert.equal(q.mode??4,4);
      tris+=g.accessors[q.indices??q.attributes.POSITION].count/3;
    }
    const clips=g.animations?.map(a=>a.name)??[];
    assert(clips.every(n=>/^[a-zA-Z0-9_-]+$/.test(n)));
    if(!assets.has(hash)){
      const packed=gzipSync(raw,{level:2}),filename=hash.slice(0,24)+'.js';
      write(filename,'window.ccModel("'+hash+'","'+packed.toString('base64')+'");\n');
      volume+=packed.length;
      assets.add(hash);
    }
    profile[tag]={hash,bytes:raw.length,tris,clips,joints:g.skins?.[0]?.joints?.length??0};
  }
  manifest.push(profile);
}
const data=JSON.stringify(manifest).replaceAll('<','\\u003c');
const code=get('tools/studio/gallery.js').toString(),style=get('tools/studio/gallery.css').toString();
assert(!/<\/script/i.test(code)&&!/<\/style/i.test(style));
const nonce=digest(Buffer.from(data+code)).slice(0,32);
const tags={ENGINE:engine(),DATA:data,CSS:style,JS:code,NONCE:nonce,EDITION:edition};
const html=get('tools/studio/gallery.html').toString().replace(/%%([A-Z]+)%%/g,(_,k)=>{
  assert(Object.hasOwn(tags,k));return tags[k];
});
write('index.html',html);
write('three-license.txt',get('vendor/three/LICENSE'));
write('files.json',manifest);
write('README.txt','Open index.html from this directory in a desktop browser with WebGL 2. Keep the sibling files together.\r\nOnly the two selected GLBs are unpacked locally. The Meshy originals are static.\r\nIf present, the first-pass option compares the original front-only build. First pass x Revision links both rigs at the same normalized time.\r\nCheck the rights on every input before sharing this folder.\r\n');
console.log(manifest.length,'characters,',assets.size,'models. Compressed model payloads',volume,'bytes');
