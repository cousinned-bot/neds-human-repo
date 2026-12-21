// Facial hair is an optional attachment. It may change neither the rest
// body nor its joints. Keep the old, clean-shaven document byte compatible.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Body,decodeBodyData} from '../src/body.js';
import {makeCharacter,readCharacter} from '../src/character.js';
import {validateCharacterErrors} from '../src/validate.js';
import {BEARD_STYLES,beardParams,generateBeard} from '../src/beard.js';
import {eyesOf} from '../src/portrait.js';
import {expectedGlbMeshes} from '../src/export-layout.js';

const file=ext=>readFileSync('assets/body/body.'+ext);
const d=decodeBodyData(JSON.parse(file('json')),Uint8Array.from(file('bin')).buffer);
const body=new Body(d);
const old=makeCharacter();
assert(!('beard' in old));
assert.equal(readCharacter(old).beard,null);
assert(!expectedGlbMeshes(old).includes('Beard'));
assert.equal(beardParams({style:'none'}),null);
assert.equal(generateBeard(d,body,null),null);
const bad={style:'cape',length:-1,gray:5,color:'#ff'};
assert.deepEqual(validateCharacterErrors({...old,beard:bad}).map(x=>x.field),Object.keys(bad).map(k=>'beard.'+k));
const heads=[{gender:0,height:-.6,jawWidth:-.72},{gender:.61,height:.54,jawWidth:.89,weight:.71},
  {gender:1,height:0,jawWidth:.05,eyeSpacing:-.32}];
let count=0,vertices=0;
for(const [i,sliders] of heads.entries()){
  body.update(sliders,{jawAngle:.46,chin:i===0?-.48:.33,lipSpan:i===1?.5:-.45});
  const p=body.positions.slice(),j=body.joints.slice(),{x,y,z}=eyesOf(d,p);
  for(const style of BEARD_STYLES){
    const beard={style,color:'#472d25',length:i/2,gray:1-i/2};
    const doc=makeCharacter({sliders,hair:null,beard});
    assert.deepEqual(validateCharacterErrors(doc),[]);
    const parsed=readCharacter(JSON.stringify(doc));
    assert.deepEqual(parsed.beard,beard);
    assert(expectedGlbMeshes(doc).includes('Beard'));
    const m=generateBeard(d,body,parsed.beard);
    const n=m.positions.length/3;
    assert(n>64&&n<120000);
    assert(m.index.length%3===0&&m.index.every(v=>v<n));
    for(const values of [m.positions,m.normals,m.colors,m.skinWeight])assert(values.every(Number.isFinite));
    assert(m.colors.every(c=>c>=0&&c<=1));
    const bones=new Set();
    for(let k=0;k<n;k++){
      const first=k*3;
      assert(Math.abs(m.positions[first]-x)<.116);
      assert(m.positions[first+1]>y-.321&&m.positions[first+1]<y+.02);
      assert(Math.abs(m.positions[first+2]-z)<.144);
      let total=0;
      for(let a=4*k;a<4*k+4;a++){
        const joint=m.skinIndex[a],w=m.skinWeight[a];
        assert(joint>=0&&joint<d.bones.length&&w>=0);
        if(w>0)bones.add(d.bones[joint].name);
        total+=w;
      }
      assert(Math.abs(total-1)<1e-6);
    }
    assert(bones.has('mixamorigHead'));
    if(['full','long'].includes(style))assert(bones.has('mixamorigNeck'));
    assert.deepEqual(body.positions,p);assert.deepEqual(body.joints,j);
    if(i===1)assert.deepEqual(generateBeard(d,body,beard),m);
    count++;vertices+=n;
  }
}
console.log('PASS',count,'facial hair builds,',vertices,'weighted vertices, unmodified bodies and joints.');
