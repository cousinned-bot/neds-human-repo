// Node 24+. Check the portable skin atlas and rig material without WebGL.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {registerHooks} from 'node:module';
import * as T from '../vendor/three/build/three.module.js';
import {Body,decodeBodyData} from '../src/body.js';
import {eyesOf} from '../src/portrait.js';
import {portraitMaps,faceUV,WIDTH,HEIGHT} from '../src/portrait-maps.js';

const offset=(x,y)=>4*(Math.floor((x+80)*3.2)+WIDTH*Math.floor((76-y)*3.2));
const neutral=portraitMaps({});
const plain=portraitMaps({carve:1});
const aged=portraitMaps({carve:1,age:1});
const beard=portraitMaps({carve:1,age:1},1,1);
assert.deepEqual(aged,portraitMaps({carve:1,age:1}));
assert.notDeepEqual(aged.normal,plain.normal);
assert.deepEqual(aged.color.slice(offset(-6,33),offset(6,33)),beard.color.slice(offset(-6,33),offset(6,33)));
assert.notDeepEqual(aged.color,beard.color);
assert(aged.color[offset(42,-23)]>aged.color[offset(42,-23)+1]);
assert(plain.color[offset(33,0)]<plain.color[offset(42,-23)]);
assert(plain.color[offset(47,-49)]<plain.color[offset(13,32)]);
assert(plain.rough[offset(0,-35)+1]<plain.rough[offset(43,-23)+1]);
// At the editor preset the centre forehead groove lies between two lit
// banks. Green decreases into this valley and increases on the far side.
const preset=portraitMaps({age:.76,carve:.84});
assert(preset.color[offset(0,35.375)]+15<preset.color[offset(0,38.5)]);
assert(preset.normal[offset(0,36)+1]<112);
assert(preset.normal[offset(0,34.75)+1]>143);
assert(preset.color[offset(47,-49)+1]>230,'excess cheek pigment');
let maxStep=0,steep=0,plainStep=0;
for(let k=0;k<WIDTH*HEIGHT;k++){
  const o=k*4,x=k%WIDTH,y=Math.floor(k/WIDTH);
  assert.equal(neutral.color[o],255);
  assert.equal(neutral.rough[o+1],255);
  assert.equal(aged.rough[o],255);
  assert.equal(aged.rough[o+2],0);
  assert.equal(aged.color[o+3],255);
  assert(plain.normal[o+2]>=245);
  assert(aged.normal[o+2]>=236,'extreme slope on full-strength furrow');
  assert(aged.rough[o+1]>=168);
  if(x&&y){
    const step=Math.max(Math.abs(aged.color[o]-aged.color[o-4]),Math.abs(aged.color[o]-aged.color[o-4*WIDTH]));
    if(step>8)steep++;
    maxStep=Math.max(maxStep,step);
    plainStep=Math.max(plainStep,Math.abs(plain.color[o]-plain.color[o-4]),Math.abs(plain.color[o]-plain.color[o-4*WIDTH]));
  }
  if(!x||x===WIDTH-1||!y||y===HEIGHT-1){
    for(const map of ['color','normal','rough']){
      assert.deepEqual(aged[map].slice(o,o+4),neutral[map].slice(o,o+4));
    }
  }
}
assert(plainStep<=8,'abrupt pigment on the unweathered face');
assert(maxStep<=22&&steep<WIDTH*HEIGHT*.01,'excess weathering contrast');
const reference={pigment:Buffer.alloc(256*320*3,70).toString('base64')};
const withRef=portraitMaps({carve:1,likeness:1,reference}).color;
assert(withRef[offset(34,-23)]<plain.color[offset(34,-23)]);
assert.equal(withRef[offset(33,0)],plain.color[offset(33,0)]);
assert.equal(withRef[offset(25,15)],plain.color[offset(25,15)]);
assert.equal(withRef[offset(0,-70)],plain.color[offset(0,-70)]);
assert.deepEqual(portraitMaps({carve:1,likeness:0,reference}),plain);
assert.deepEqual(faceUV(0,0,0),[.5,.38]);

// Use the vendored Three.js and a minimal in-memory canvas for CanvasTexture.
const hooks=registerHooks({
  resolve(id,context,next){
    return id==='three'?{url:new URL('../vendor/three/build/three.module.js',import.meta.url).href,shortCircuit:true}:next(id,context);
  }
});
const {applyPortraitSkin}=await import('../src/portrait-skin.js');
hooks.deregister();
globalThis.ImageData=class{constructor(data,width,height){Object.assign(this,{data,width,height});}};
globalThis.document={createElement(tag){
  assert.equal(tag,'canvas');
  const canvas={getContext(){return {putImageData(p){canvas.pixels=p.data;}};}};
  return canvas;
}};
const meta=JSON.parse(fs.readFileSync(new URL('../assets/body/body.json',import.meta.url)));
const raw=fs.readFileSync(new URL('../assets/body/body.bin',import.meta.url));
const data=decodeBodyData(meta,raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.byteLength));
const body=new Body(data),material=new T.MeshPhysicalMaterial(),geometry=new T.BufferGeometry();
const initial=material.map=new T.Texture();
material.normalScale.set(.36,.36);
const config={carve:1};
function update(gender,scale,settings=config){
  body.update({gender,eyeSpacing:scale,height:-scale,jawWidth:scale},settings);
  const positions=body.positions.slice(),joints=body.joints.slice();
  applyPortraitSkin(geometry,material,data,body);
  assert.deepEqual(body.positions,positions);assert.deepEqual(body.joints,joints);
}
for(const gender of [0,.5,1])for(const k of [-1,0,1]){
  update(gender,k);
  const uv=geometry.attributes.uv1;
  assert.equal(uv.count,data.renderToLogical.length);
  assert(uv.array.every(x=>x>=0&&x<=1));
  const frame=eyesOf(data,body.positions);
  for(let i=0;i<uv.count;i++){
    const n=3*data.renderToLogical[i];
    if(body.positions[n+1]<frame.y-126*frame.unit||body.positions[n+2]<frame.z-60*frame.unit)assert.equal(uv.getY(i),1);
  }
  assert.equal(material.roughnessMap,material.metalnessMap);
  assert.equal(material.normalScale.x,-material.normalScale.y);
  assert.equal(material.normalMap.channel,1);
  assert.equal(material.normalMap.flipY,false);
}
const previous=material.map;
update(1,0,{...config,chin:.2});
assert.equal(material.map,previous);
config.age=1;
update(1,0);
assert.notEqual(material.map,previous);
assert.deepEqual(new Uint8Array(material.map.image.pixels.buffer),beard.color);
update(0,0);
assert.deepEqual(new Uint8Array(material.map.image.pixels.buffer),aged.color);
update(0,0,{});
assert.equal(material.map,initial);
assert.equal(material.normalMap,null);
assert.equal(material.normalScale.y,.36);
assert.equal(geometry.attributes.uv1,undefined);
console.log('Skin maps, transfer guards and 9 rig shapes passed. Max adjacent red change:',maxStep);
