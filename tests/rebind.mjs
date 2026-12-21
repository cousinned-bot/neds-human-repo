// Re-seeking the same time after bind pose must reapply unchanged tracks.
import assert from 'node:assert/strict';
import {openEditor} from './harness.mjs';

const {page, close, errors} = await openEditor();
try {
  const rows=await page.evaluate(async()=>{
    const c=window.cc;
    c.renderer.setAnimationLoop(null);
    c.setPlaying(false);
    await c.whenIdle();
    const sample=()=>c.bones.flatMap(b=>[...b.position,...b.quaternion]);
    const delta=(a,b)=>Math.max(...a.map((x,i)=>Math.abs(x-b[i])));
    const result=[];
    for (const name of c.validClipNames()) {
      c.previewAnimation(name,0);
      const t=c.clipData.duration*.417;
      c.setTime(t);
      const pose=sample();
      c.setRestPose();
      const rest=sample();
      c.setRestPose();
      const repeated=sample();
      c.setTime(t);
      const back=sample();
      c.setTime(t+c.clipData.duration*.173);
      result.push({name,bones:c.bones.length,change:delta(rest,pose),
        rest:delta(rest,repeated),error:delta(pose,back),motion:delta(back,sample())});
    }
    return result;
  });
  assert.deepEqual(errors,[]);
  assert.deepEqual(rows.map(r=>r.name), ['idle','run','walk']);
  for (const row of rows) {
    assert.ok(row.bones===52 && row.change>1e-5 && row.motion>1e-6 &&
      row.rest<=1e-7 && row.error<=1e-6, JSON.stringify(row));
  }
  console.log('PASS bind pose and replay',rows.length,'clips, max error',Math.max(...rows.map(r=>r.error)));
} finally { await close(); }
