import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {Body,decodeBodyData} from '../src/body.js';
import {defaultMotion} from '../src/motion.js';
import {Retargeter} from '../src/retarget.js';

const bytes=f=>readFileSync(new URL('../assets/body/body.'+f,import.meta.url));
const data=decodeBodyData(JSON.parse(bytes('json')),Uint8Array.from(bytes('bin')).buffer);
const motion=defaultMotion(),rig=new Retargeter(motion,data);
assert.deepEqual(Object.keys(motion.clips),['idle','walk','run']);
for(const name of Object.keys(motion.clips)){
  const body=new Body(data).update({});
  const clip=rig.createClip(name,body);
  const initial=clip.hipsPos.slice();
  const buffers=[clip.hipsPos,...clip.quats];
  for(const gender of [0,.5,1]) for(const size of [-1,0,1]){
    body.update({gender,waist:size,shoulders:-size,height:size});
    rig.update(clip,body);
    assert.equal(clip.quats.length,52);
    assert.equal(clip.times.at(-1),clip.duration);
    for(const [i,track] of [clip.hipsPos,...clip.quats].entries()){
      assert.equal(track,buffers[i]);
      assert(track.every(Number.isFinite));
      const width=i?4:3;
      assert.deepEqual(track.slice(0,width),track.slice(-width));
      if(i)for(let j=0;j<track.length;j+=4)assert(Math.abs(Math.hypot(...track.subarray(j,j+4))-1)<1e-5);
    }
    assert(Math.max(...clip.hipsPos.filter((_,i)=>i%3===0))-Math.min(...clip.hipsPos.filter((_,i)=>i%3===0))>.001);
  }
  assert.notDeepEqual(clip.hipsPos,initial);
}
console.log('PASS 27 procedural cycle checks across nine bodies');
