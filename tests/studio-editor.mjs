// Independent morph combinations. No art plates, fitted ten or Meshy files.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {Body,decodeBodyData} from '../src/body.js';
import {adjustPins,portraitParams} from '../src/portrait.js';
import {makeCharacter,readCharacter} from '../src/character.js';
import {validateCharacterErrors} from '../src/validate.js';
import {generateHair} from '../src/hair.js';
import {STUDIO_STYLES} from '../src/studio/editor.mjs';

const read=name=>fs.readFileSync(new URL('../assets/body/body.'+name,import.meta.url));
const data=decodeBodyData(JSON.parse(read('json')),Uint8Array.from(read('bin')).buffer);
const body=new Body(data);
const features=['noseTip','noseFlare','lipSpan','jawAngle'];
const deltas=new Map(features.map(k=>[k,Infinity]));
let trials=0,peak=0;
for(const [gender,height,eyeSpacing,jawWidth,volume,length] of [
  [0,.56,.75,-.93,.1,.9],[1,-.41,-.72,.95,.92,.1],[.38,-.52,.15,-.2,.4,.55]
]){
  const sliders={gender,height,eyeSpacing,jawWidth};
  body.update(sliders);
  const P=body.positions.slice(),J=body.joints.slice();
  for(const key of features){
    assert.throws(()=>portraitParams({[key]:1.1}));
    body.update(sliders,{[key]:1});
    let d=0;
    for(let i=0;i<body.positions.length;i+=3){
      const u=body.positions[i]-P[i],v=body.positions[i+2]-P[i+2];
      d=Math.max(d,1e3*Math.hypot(u,v));
      assert.equal(body.positions[i+1],P[i+1]);
      if(i>=data.bodyVertexCount*3||P[i+1]<J[3*data.boneIndex.mixamorigNeck+1]-.06)
        assert.equal(Math.abs(u)+Math.abs(v),0);
    }
    assert.ok(d>.55&&d<7.5,key+' peak displacement '+d+' mm');
    deltas.set(key,Math.min(deltas.get(key),d));
  }
  const base={noseTip:.47,noseFlare:-.78,lipSpan:.47,jawAngle:.59,carve:.37};
  const portrait={...base,...adjustPins(base,{jaw:.65,nose:.67}),jawAngle:-.93,noseTip:-.33};
  body.update(sliders,portrait);
  const settled=body.positions.slice();
  for(const style of STUDIO_STYLES){
    const hair={style,volume,length,color:'#63402a'};
    const doc=makeCharacter({sliders,portrait,hair});
    assert.deepEqual(validateCharacterErrors(doc),[]);
    const read=readCharacter(JSON.parse(JSON.stringify(doc)));
    assert.deepEqual(read.portrait,portrait);
    assert.deepEqual(read.hair,hair);
    const h=generateHair(data,body,read.hair);
    assert.equal(h.params.style,style);
    const n=h.positions.length/3;
    for(const a of [h.positions,h.normals,h.uv,h.colors])assert(a.every(Number.isFinite));
    assert(h.index.length>1000&&h.index.every(i=>i<n));
    assert(h.uv.every(v=>v>=0&&v<=1));
    assert.equal(h.groups.reduce((s,g)=>s+g.count,0),h.index.length);
    for(let i=0;i<n;i++){
      assert.equal(h.skinIndex[4*i],data.boneIndex.mixamorigHead);
      assert.equal(h.skinWeight[4*i],1);
      const len=Math.hypot(...h.normals.subarray(3*i,3*i+3));
      assert(Math.abs(len-1)<1e-5);
      assert(Math.abs(h.positions[3*i]-h._meta.mx)<.19);
      assert(h.positions[3*i+1]>h._meta.my-.16);
    }
    if(style==='crown-bun'||style==='side-wave'){
      // Exclude the cap. Closed fibres contribute opposing normals,
      // while each broad combed sheet should predominantly face out.
      const {mx,my,mz,headDepth}=h._meta;
      let orientation=0;
      for(let i=h._capVertCount*3;i<h.positions.length;i+=3){
        const x=h.positions[i]-mx,y=h.positions[i+1]-my,z=h.positions[i+2]-mz+headDepth*.431;
        orientation+=(x*h.normals[i]+y*h.normals[i+1]+z*h.normals[i+2])/Math.max(.001,Math.hypot(x,y,z));
      }
      assert.ok(orientation>0,style+' inward-facing sheets');
    }
    assert.deepEqual(body.positions,settled);
    if(gender===.38){
      assert.deepEqual(h.positions,generateHair(data,body,hair).positions);
      for(const key of ['volume','length']){
        const q=generateHair(data,body,{...hair,[key]:.94});
        assert.notDeepEqual(q.positions,h.positions,key+' ignored by '+style);
      }
    }
    peak=Math.max(peak,h.stats.triangles);
    trials++;
  }
}
console.log('PASS',trials,'editor builds, max groom triangles',peak,'minimum peak movements (mm)',Object.fromEntries(deltas));
