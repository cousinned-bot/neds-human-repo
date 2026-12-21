// Read data locally. Do not load scenes, resolve URIs, spawn a DCC or run embedded code.
import {statSync,readFileSync} from 'node:fs';
import {chunks,readFaceClips} from '../src/face-takes.js';
import {readGroom,zones,quality} from '../src/groom-data.js';

function inspectGLB(buffer){
  const {d}=chunks(buffer);
  const primitives=(d.meshes??[]).flatMap(m=>m.primitives);
  const flags=new Set();
  const skins=d.skins?.length||0,clips=(d.animations||[]).map(c=>c.name||'(unnamed)');
  if(skins)flags.add('skins');
  if(clips.length)flags.add('animation');
  if(d.cameras?.length||d.extensions?.KHR_lights_punctual)flags.add('cameras or lights');
  if(d.extensionsUsed?.length)flags.add('extensions need review');
  if(!primitives.length)flags.add('no geometry');
  let morphs=0,triangles=0;
  for(const p of primitives){
    const a=p.attributes??{};
    if(a.JOINTS_0!=null||a.WEIGHTS_0!=null)flags.add('skin attributes');
    if(a.TEXCOORD_1!=null)flags.add('extra UV sets');
    if(p.targets?.length)flags.add('morph targets');
    morphs=Math.max(morphs,p.targets?.length||0);
    const count=d.accessors?.[p.indices??a.POSITION]?.count;
    if(!Number.isSafeInteger(count)||count<=0||count%3||(p.mode??4)!==4)flags.add('nonstandard primitive');
    else triangles+=count/3;
  }
  for(const m of d.materials||[]){
    if(m.normalTexture||m.occlusionTexture||m.pbrMetallicRoughness?.metallicRoughnessTexture)flags.add('surface maps');
    if(m.emissiveTexture||m.pbrMetallicRoughness?.baseColorTexture)flags.add('verify embedded textures and UVs');
  }
  const report={type:'GLB',primitives:primitives.length,triangles,skins,clips,maxMorphs:morphs,
    sculta:flags.size?'hold':'static candidate',risks:[...flags]};
  if(morphs&&clips.length){
    try{report.faces=readFaceClips(buffer).map(c=>({name:c.name,channels:c.channels,seconds:c.duration}));}
    catch(e){report.faceNote=e.message;}
  }
  return report;
}
function inspectCurves(doc){
  const profiles={};
  for(const key of Object.keys(quality)){
    const g=readGroom(doc,key);
    profiles[key]={cards:g.curves.length,triangles:g.curves.reduce((n,s)=>n+2*(s.path.length-1),0),
      groups:Object.fromEntries(zones.map((name,i)=>[name,g.counts[i]]))};
  }
  return {type:doc.format,space:doc.coordinateSpace,profiles,sculta:'hold',risks:['curves require binding']};
}
try{
  const args=process.argv.slice(2),strict=args[0]==='--static';
  if(strict)args.shift();
  if(args.length!==1||!/[.](json|glb)$/i.test(args[0]))throw Error('Usage: node tools/inspect-portrait.mjs [--static] file.glb|curves.json');
  const file=args[0],json=/[.]json$/i.test(file),info=statSync(file);
  if(!info.isFile()||info.size>(json?128:256)*1024**2)throw Error('Use a local GLB up to 256 MiB or curves up to 128 MiB.');
  const b=readFileSync(file);
  const report=json?inspectCurves(JSON.parse(b.toString('utf8'))):inspectGLB(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength));
  console.log(JSON.stringify(report));
  if(strict&&report.sculta!=='static candidate')process.exitCode=2;
}catch(e){
  console.error(JSON.stringify({error:e.message}));process.exitCode=1;
}
