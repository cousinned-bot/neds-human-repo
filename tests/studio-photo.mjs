// Synthetic pigmentation catches a mirrored photograph or an alpha leak
// without keeping any reference face in the source tree.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Body,decodeBodyData} from '../src/body.js';
import {fitPhoto,browTint} from '../src/studio/photo.mjs';
import {adjustPins,portraitParams} from '../src/portrait.js';
import {portraitMaps} from '../src/portrait-maps.js';
import {validateCharacterErrors} from '../src/validate.js';
import {makeCharacter,readCharacter} from '../src/character.js';
const read=name=>readFileSync(new URL('../assets/body/body.'+name,import.meta.url));
const data=decodeBodyData(JSON.parse(read('json')),Uint8Array.from(read('bin')).buffer);
const W=256,H=320,image={width:W,height:H,data:new Uint8ClampedArray(W*H*4)};
for(let i=0;i<W;i++)for(let j=0;j<H;j++){
  const spot=Math.hypot(i-107,j-72)<9||Math.hypot(i-147,j-90)<4;
  image.data.set(spot?[73,44,28,255]:[173,124,101,255],(i+W*j)*4);
}
const marks=[[95,110],[161,110],[128,155],[128,182],[128,221]];
const run=(points=marks)=>fitPhoto(image,points,'map-test');
for(const [a,b] of [[1,0],[4,3],[2,3]]){
  const pts=marks.slice();pts[a]=pts[b];
  assert.throws(()=>run(pts));
}
assert.throws(()=>run(marks.slice(1)));
assert.throws(()=>fitPhoto(image,marks,'../folder'));
const result=run();
assert.deepEqual(result,run());
const dye='#e11688';
assert.equal(browTint(null,result.color,dye),dye);
assert.equal(browTint({...result.portrait,likeness:0},result.color,dye),dye);
const natural=browTint(result.portrait,result.color,dye);
assert.match(natural,/^#[a-f0-9]{6}$/);
assert.equal(natural,browTint(result.portrait,result.color,'#272120'));
assert.notEqual(natural,dye);
let rise=0;
for(const gender of [0,.51,1]){
  const sliders={gender,jawWidth:gender-.5,eyeSpacing:.5-gender};
  const {portrait,color}=run(),r=portrait.reference;
  assert.equal(color,'#a47661');
  assert(!Object.hasOwn(r,'surface'));assert.equal(r.pigment.length,327680);
  assert.throws(()=>portraitParams({reference:{...r,format:'cc-photo/v3'}}));
  const pin=adjustPins(portrait,{mouth:1});
  assert.deepEqual(pin.pins,{mouth:1});
  assert(!Object.keys(pin.pinRest).length);
  assert.throws(()=>portraitParams({reference:{...r,surface:Array(5265).fill(0)}}));
  const c=makeCharacter({sliders,portrait,skin:{color}});
  assert.deepEqual(validateCharacterErrors(c),[]);
  assert.equal(readCharacter(c).portrait.reference.pigment,r.pigment);
  const {color:map}=portraitMaps(portrait);
  const at=x=>map[4*(Math.floor(3.2*(76-38))*512+Math.floor((x+80)*3.2))];
  assert(at(-21)<at(21)-55,'lost the source orientation');
  const b=new Body(data);
  b.update(sliders);const J=b.joints.slice(),P=b.positions.slice();
  b.update(sliders,portrait);assert.deepEqual(b.joints,J);
  for(let j=0;j<P.length;j++){
    assert.equal(P[j],b.positions[j]);
    rise=Math.max(rise,Math.abs(P[j]-b.positions[j]));
  }
}
console.log('photo profile displacement',rise*1000,'mm');
assert.equal(rise,0);
