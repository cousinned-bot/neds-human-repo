import {defaultMotion} from '../src/motion.js';
// CPU only. Run from the project with node tests/portrait-pins.mjs.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Body,decodeBodyData} from '../src/body.js';
import {adjustPins,portraitParams,portraitSchema,eyesOf} from '../src/portrait.js';
import {makeCharacter,readCharacter} from '../src/character.js';
import {validateCharacterErrors} from '../src/validate.js';
import {listMotionClips,Retargeter,samplePose} from '../src/retarget.js';
import {computePalette,skinPoints} from '../src/pose.js';

function asset(path){
  const b=readFileSync(new URL('../assets/'+path,import.meta.url));
  return b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength);
}
const data=decodeBodyData(JSON.parse(new TextDecoder().decode(asset('body/body.json'))),asset('body/body.bin'));
const rig=[data.base,data.parents,data.skinIndex,data.skinWeight,data.logicalTris,data.renderToLogical,data.uv];
const saved=rig.map(a=>a.slice());
// Independent logical skin samples on both sides of the actual Studio mesh,
// including the cheekward side of the orbital rim and the lip commissures.
const samples={eyes:[6935,1802,7891,2757],nose:[8014,8015,8068],mouth:[6832,1699,7187,2054],jaw:[7164,2031,7381,2248]};
const keys=Object.keys(samples),all=v=>Object.fromEntries(keys.map(k=>[k,v]));
const preset={brow:.24,hollow:.32,cheek:.26,bridge:.32,chin:.26,taper:.46,age:.76,carve:.84};
const edit={brow:1,hollow:.53,cheek:1,bridge:1,chin:1,taper:1,age:.76,carve:.84};
const hold=(source,changes)=>portraitParams({...source,...adjustPins(source,changes)});
const armed=hold(preset,all(1)),held={...armed,...edit};
assert.deepEqual(hold(held,all(0)),edit);
assert.equal(portraitParams({pins:all(0)}),undefined);
assert.deepEqual(hold(held,{jaw:.25}).pinRest.jaw,preset);
const newJaw=hold(hold(held,{jaw:0}),{jaw:1});
assert.deepEqual(newJaw.pinRest.jaw,edit);
assert.deepEqual(newJaw.pinRest.mouth,preset);
const doc=makeCharacter({portrait:held});
assert.deepEqual(readCharacter(JSON.stringify(doc)).portrait,held);
assert.deepEqual(validateCharacterErrors(doc),[]);
for(const key of keys){
  const spec=portraitSchema.properties.pins.properties[key];
  assert.deepEqual([spec.minimum,spec.maximum],[0,1]);
}
for(const bad of [{pins:null},{pins:[]},{pins:{toString:1}},{pins:{lips:1}},
    ...[true,NaN,Infinity,-.1,1.01,'1'].map(jaw=>({pins:{jaw}})),
    {pinRest:{jaw:{cheek:2}}},{pinRest:{jaw:{surface:[4]}}},{pinRest:{jaw:{pins:{jaw:1}}}},
    {pinRest:{other:{}}},{pinRest:{jaw:null}}]){
  assert.throws(()=>portraitParams(bad));
  assert.ok(validateCharacterErrors({...doc,body:{...doc.body,portrait:bad}}).some(e=>e.field==='body.portrait'));
}

function normal(p,a,b,c){
  const x=p[b]-p[a],y=p[b+1]-p[a+1],z=p[b+2]-p[a+2];
  const u=p[c]-p[a],v=p[c+1]-p[a+1],w=p[c+2]-p[a+2];
  return [y*w-z*v,z*u-x*w,x*v-y*u];
}
let minArea=1,checks=0,maxDrift=0;
function geometry(base,body){
  assert.deepEqual(body.joints,base.joints);
  assert.deepEqual(body.tails,base.tails);
  const p=base.positions,q=body.positions,f=eyesOf(data,p),t=data.bodyTris;
  for(let j=0;j<p.length;j+=3){
    const x=Math.abs(p[j]-f.x)/f.unit,y=(p[j+1]-f.y)/f.unit,z=(p[j+2]-f.z)/f.unit;
    assert.equal(p[j+1],q[j+1]);
    if(j>=3*data.bodyVertexCount||x>=78||y<=-119||y>=67||z<=-33||
        Math.hypot((x-33)/18,y/10)<=.9||Math.hypot(x/25,(y+72)/8)<=.8){
      assert.equal(p[j],q[j]);assert.equal(p[j+2],q[j+2]);
    }
  }
  for(let i=0;i<t.length;i+=3){
    const a=t[i]*3,b=t[i+1]*3,c=t[i+2]*3;
    const [x,y,z]=normal(p,a,b,c),[u,v,w]=normal(q,a,b,c);
    const area=(x*u+y*v+z*w)/(x*x+y*y+z*z);
    assert.ok(area>0,'Inverted or collapsed triangle '+i/3);
    minArea=Math.min(minArea,area);
  }
  checks++;
}
const rms=(p,q,ids)=>1000*Math.sqrt(ids.reduce((sum,id)=>{
  const a=3*id;
  return sum+(p[a]-q[a])**2+(p[a+1]-q[a+1])**2+(p[a+2]-q[a+2])**2;
},0)/ids.length);
const ref=value=>({format:'cc-head/v1',id:'plane',surface:Array(5265).fill(value),pigment:'A'.repeat(327680)});
const high={...edit,hollow:1,carve:1,age:1,reference:ref(1000),likeness:1};
const low={taper:-1,bridge:-1,hollow:-1,cheek:-1,chin:-1,brow:-1,reference:ref(-1000),likeness:1};
const captured=hold(high,all(1));
assert.notEqual(captured.pinRest.jaw.surface,high.reference.surface);
assert.ok(!('pigment' in captured.pinRest.jaw));
assert.deepEqual(readCharacter(JSON.stringify(makeCharacter({portrait:captured}))).portrait,captured);
for(const gender of [0,.5,1])for(const size of [-1,0,1]){
  const sliders={gender,height:size,jawWidth:size,noseLength:size,eyeSpacing:-size};
  const make=o=>new Body(data).update(sliders,o);
  const base=make(),original=make(preset),free=make(edit);
  assert.deepEqual(make(armed).positions,original.positions,'Arming a pin moved the current face');
  assert.deepEqual(make({...edit,pins:all(0)}).positions,free.positions);
  assert.deepEqual(make(hold(held,all(0))).positions,free.positions);
  const steps=[free,...[.25,.5,.75,1].map(w=>make(hold(held,all(w))))];
  for(const body of steps.slice(1))geometry(base,body);
  for(const [key,ids] of Object.entries(samples)){
    const errors=steps.map(body=>rms(body.positions,original.positions,ids));
    assert.ok(errors[0]>.2&&errors.every((v,i)=>i===0||v<errors[i-1]),key+' strength '+errors);
    assert.ok(errors[2]/errors[0]>.4&&errors[2]/errors[0]<.6);
    assert.ok(errors.at(-1)<.001);
    maxDrift=Math.max(maxDrift,errors.at(-1));
    const single=make({...edit,...adjustPins(preset,{[key]:1})});
    assert.ok(rms(single.positions,original.positions,ids)<.001);
    // A local hold must leave the remote edit responsive.
    const other=key==='nose'?samples.jaw:samples.nose;
    assert.ok(rms(single.positions,free.positions,other)<.005);
  }
  assert.ok(steps.at(-1).positions.some((x,i)=>Math.abs(x-original.positions[i])>.0015),'Whole face frozen');
  const neutralHold=make({...edit,pins:all(1)});
  geometry(base,neutralHold);
  assert.equal(rms(base.positions,neutralHold.positions,Object.values(samples).flat()),0);
  // Opposing saturated reference depths exercise the transition between
  // the held patch and the requested profile at full strength.
  for(const [start,end] of [[high,low],[low,high]]){
    geometry(base,make({...end,...adjustPins(start,all(1))}));
    geometry(base,make({...end,...adjustPins(start,{mouth:1})}));
  }
  const opposed=hold(low,all(1));
  const mixed={jaw:captured.pinRest.jaw,eyes:captured.pinRest.eyes,
    mouth:opposed.pinRest.mouth,nose:opposed.pinRest.nose};
  geometry(base,make({...high,pins:all(1),pinRest:mixed}));
  geometry(base,make({...low,pins:all(1),pinRest:mixed}));
}

// Rebuild the real motion tracks for the edited face. Check the same
// landmarks in posed space between keys on every built-in cycle.
const original=new Body(data).update({},preset),updated=new Body(data).update({},held);
const motion=defaultMotion(),ret=new Retargeter(motion,data);
const clips=listMotionClips(motion),n=data.bones.length;
const local=new Float32Array(4*n),root=new Float32Array(3),palette=new Float64Array(12*n);
const posed=body=>skinPoints(body.positions,data.skinIndex,data.skinWeight,palette,new Float64Array(body.positions.length));
const vertices=Object.values(samples).flat();
assert.deepEqual(clips,['idle','run','walk']);
for(const name of clips){
  const a=ret.createClip(name,original),b=ret.createClip(name,updated);
  for(const field of ['times','hipsPos','quats','subTimes','subQuats'])assert.deepEqual(a[field],b[field],name+' '+field);
  for(const t of [.123,.371,.739]){
    samplePose(b,t*b.duration,local,root);
    computePalette(data.parents,updated.joints,local,root,palette);
    const before=posed(original),after=posed(updated);
    assert.ok(rms(before,after,vertices)<.001,name+' lost a landmark');
    assert.ok(rms(updated.positions,after,vertices)>1,name+' did not animate the head');
  }
}
assert.deepEqual(rig,saved);
console.log({checks,minArea,maxDriftMm:maxDrift,clips:clips.length,posedSamples:clips.length*3});
