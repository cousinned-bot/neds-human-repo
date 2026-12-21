import assert from 'node:assert/strict';
import {Surface,surface,solid} from '../src/studio/geom.mjs';
import {visibility} from '../src/studio/visibility.mjs';
import {featureOffsets} from '../src/studio/register.mjs';
import {bake} from '../tools/studio/materials.mjs';
import {decodePNG} from '../tools/studio/png.mjs';

const ctx={parts:[]};
function sheet(name,z){
  const M=new Surface(ctx,name,'skin',{w:96,h:96,paint:()=>[122,143,108,.6,.15,0]});
  return surface(M,16,16,(u,v)=>({p:[u*46,v*46,z],w:solid('Head')})).normals();
}
const near=sheet('lower',0),far=sheet('upper',3.5);
const opts={size:112,directions:74,reach:35};
const [a,b]=visibility(ctx.parts,opts);
assert.deepEqual(visibility(ctx.parts,opts),[a,b]);
const middle=8*17+8;
assert(a[middle]<.2&&b[middle]>.97);
assert(a[0]>a[middle]+.41);
assert(Math.min(...visibility([near],opts)[0])>.988);
assert(visibility(ctx.parts,{...opts,reach:2})[0][middle]>.98);
const copy=structuredClone(near.p);
near.access=a;
const {maps}=bake(ctx.parts,256);
const {data,n,w}=decodePNG(maps[1]);
const [u,v]=near.uv[middle];
const at=(Math.floor(v*w)*w+Math.floor(u*w))*n;
assert(data[at]<56);
assert.equal(data[at+1],153);
assert.equal(data[at+2],38);
assert.deepEqual(near.p,copy);

// Both sides measured independently and attenuated before the next feature.
// No invented landmarks on an unmarked surface, or a transparent source.
const center=x=>x<0?-6:-1;
const sample=(x,y)=>[0,1,2].map(()=>Math.abs(x)>16?
  125-105*Math.exp(-((y-center(x))**2)/4):
  130-80*Math.exp(-((y-74)**2)/3));
const trace=f=>featureOffsets(f,0,0,66,72,[-3,-3],71);
const fitted=trace(sample);
assert(fitted.at(-33,-3)<-2.4&&fitted.at(33,-3)>.5);
assert.equal(fitted.at(0,0),0);
assert.equal(fitted.at(-33,45),0);
assert(fitted.at(0,71)>1);
for(const x of [-43,-33,-23,0,23,33,43]){
  let prev=-100;
  for(let j=-31;j<99;j+=.1){
    const row=j+fitted.at(x,j);
    assert(row>prev);prev=row;
  }
}
for(const plain of [()=>[85,81,73],()=>null]){
  const q=trace(plain);
  assert.deepEqual(q.eyeOffsets,[0,0]);
  assert.equal(q.lipOffset,0);
}
console.log('PASS visibility, material packing and continuous photo registration');
