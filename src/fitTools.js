// The pose check uses the displayed skin and garment. The clip check has
// its own mixer, so playback, an active crossfade and the export rig never
// get scrubbed or reset while a report is being made.
import * as THREE from 'three';
import { ShirtContact } from './liveShirt.js';
import { ShirtProxy } from './garment/clothProxy.js';
import { auditShirtFit, auditShirtMotion } from './garment/fitAudit.js';

function ready(app) {
  if (app.fit.error) throw Error('Resolve the current fit error first.');
  if (app.fit.running || app.fit.applied !== app.fit.requested) throw Error('Wait for the shirt to finish fitting.');
  if (!app.fit.last || !app.shirtMesh.visible) throw Error('Add a shirt to the character first.');
  if (app.activeGLBExport) throw Error('Wait for the export to finish.');
}

function mode(app) {
  if (!app.fit.last?.morphTargets) return 'Skinned';
  if (!app.liveShirt.enabled) return 'Sleeve correction';
  return app.liveShirt.useProxy ? 'Coarse' : 'Live';
}

export function clipSampler(app) {
  ready(app);
  const fit = app.fit.last, shirtMode = mode(app);
  const entry = app.ensureClip(app.clipData.name);
  const group = new THREE.Group();
  const bones = app.data.bones.map(({name}) => {
    const b = new THREE.Bone();
    b.name = name;
    group.add(b);
    return b;
  });
  const n = bones.length, pose = { bones, rootBone:bones[entry.data.rootBone],
    scratch:{localQ:new Float32Array(n*4), palette:new Float32Array(n*12),
      fk:{wq:new Float64Array(n*4), wp:new Float64Array(n*3)}} };
  const mixer = new THREE.AnimationMixer(group);
  const action = mixer.clipAction(entry.three).play();
  const sleeves = fit.morphTargets && app.sleeveTrack(entry).track.createInterpolant();
  const contact = sleeves && app.liveShirt.enabled ? new ShirtContact(fit,app.fit.garments.trousers) : null;
  const proxy = contact && app.liveShirt.useProxy ? new ShirtProxy(fit,{...app.data,positions:app.body.positions}) : null;
  const {duration,name} = entry.data;
  const valid = () => app.fit.last === fit && !app.fit.running && !app.fit.error &&
    app.clipData === entry.data && mode(app) === shirtMode;
  function sample(time) {
    if (!valid()) throw Error('Settings changed. Scan again for the new fit.');
    if (!Number.isFinite(time) || time < 0 || time > duration + 1e-6) throw RangeError('Time outside selected clip');
    // Stop just before the loop. The end-to-start jump is not clip motion.
    action.time = Math.min(time,duration-1e-7);
    mixer.update(0);
    if (sleeves) pose.influences = sleeves.evaluate(action.time);
    const cap = app.captureRaw(true,pose);
    if (!contact) return cap.shirt;
    const stats = {changed:0,supported:0,maxMm:0,passes:0,remaining:0};
    return contact.solve(cap,app.data.bodyTris,stats,proxy);
  }
  return { sample, valid, name, duration, fit, mode:shirtMode };
}

export async function scanShirtClip(app, { signal, progress } = {}) {
  const sampler = clipSampler(app);
  const {sample,fit,name,duration,mode} = sampler;
  const report = {name,duration,mode,samples:1,intervals:0,folds:[],collapses:[],flips:[],undefinedAngles:0};
  let last = sample(0);
  const full = Math.floor(duration*30+1e-5);
  const pause = () => new Promise(resolve => setTimeout(resolve,0));
  let updated = performance.now();
  // Bound memory by analysing at most a quarter second at once. Share the
  // boundary sample and count every edge/interval only once.
  for (let offset = 0; offset < full || duration-offset/30 > 1e-6;) {
    const regular = offset < full, count = regular ? Math.min(7,full-offset) : 1;
    const startTime = offset/30, checkHz = regular ? 30 : 1/(duration-startTime);
    const sampleHz = 4*checkHz, frames = [last];
    for (let j = 1; j <= count*4; j++) {
      if (signal?.aborted) throw Error('Scan cancelled.');
      const t = startTime+j/sampleHz;
      frames.push(sample(t));
      if (performance.now()-updated > 65) {
        progress?.(t/duration);
        await pause();
        updated = performance.now();
      }
    }
    const batch = auditShirtMotion(fit,frames,{startTime,sampleHz,checkHz});
    report.samples += frames.length-1;
    report.intervals += batch.intervals;
    report.undefinedAngles += batch.undefinedAngles;
    for (const field of ['folds','collapses','flips']) report[field].push(...batch[field]);
    last = frames.at(-1);
    offset += count;
  }
  if (!sampler.valid()) throw Error('Settings changed. Scan again for the new fit.');
  if (signal?.aborted) throw Error('Scan cancelled.');
  return report;
}

function element(tag, text, style) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (style) node.className = style;
  return node;
}

function focusShirt(app,point,posed) {
  const centre = new THREE.Box3().setFromArray(posed).getCenter(new THREE.Vector3());
  const axis = point.clone().sub(centre);
  axis.y = Math.max(0.05,axis.y);
  axis.normalize();
  app.character.updateMatrixWorld(true);
  app.controls.target.copy(point).applyMatrix4(app.character.matrixWorld);
  app.camera.position.copy(app.controls.target).addScaledVector(axis,0.95);
  app.controls.update();
}

function showClearance(app,out) {
  ready(app);
  const cap = app.capture(), result = auditShirtFit(app.fit.last,app.data.bodyTris,cap);
  const label = app.atRest ? 'Rest' : app.clipData.name+' · '+app.action.time.toFixed(3)+' s · '+mode(app);
  const table = element('table','');
  const row = table.insertRow();
  for (const h of ['Region','Min','Median','P95','Inside']) row.append(element('th',h));
  for (const region of result.regions) {
    const item = table.insertRow();
    item.append(element('th',region.label));
    for (const v of [region.minMm,region.medianMm,region.p95Mm]) {
      item.append(element('td',v == null ? '–' : v.toFixed(1),v < 0 ? 'inside' : ''));
    }
    item.append(element('td',region.inside,region.inside ? 'inside' : ''));
  }
  const p = app.liveShirt.stats.proxy;
  out.replaceChildren(element('p',label),table,element('p',
    'Clearance in mm. Negative values are inside skin. P95 shows the looser end. Inside counts sampled points.','sub'));
  if (p) out.append(element('p',p.faces+' proxy faces · '+p.fineFaces+' detailed · '+p.supported+' points adjusted','sub'));
}

// An inspection overlay sits outside the character/export root. The bright
// points identify the exact welded edge or face even through an occluder.
function issueMarker(app) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.BufferAttribute(new Float32Array(9),3));
  const overlay = new THREE.Group();
  for (const [color,size] of [[0x13252d,10],[0x71ffdd,6]]) {
    const dots = new THREE.Points(geometry,new THREE.PointsMaterial({
      color,size,sizeAttenuation:false,depthTest:false,depthWrite:false,transparent:true,toneMapped:false,
    }));
    dots.frustumCulled = false;
    dots.renderOrder = 200-size;
    overlay.add(dots);
  }
  overlay.visible = false;
  app.scene.add(overlay);
  function hide() { overlay.visible = false; }
  for (const id of ['play','focus-all','focus-head','check-motion']) {
    document.getElementById(id).addEventListener('click',hide);
  }
  function mark(posed,indices) {
    const attribute = geometry.attributes.position;
    for (let j = 0; j < indices.length; j++) {
      const pt = new THREE.Vector3().fromArray(posed,3*indices[j]).applyMatrix4(app.character.matrixWorld);
      attribute.setXYZ(j,pt.x,pt.y,pt.z);
    }
    geometry.setDrawRange(0,indices.length);
    attribute.needsUpdate = true;
    overlay.visible = true;
  }
  return {mark,hide};
}

function showMotion(app,out,r,marker) {
  out.replaceChildren(element('p',r.name+' · '+r.mode+' · '+r.samples+' poses'),
    element('p','Missed at 30 Hz · Folds '+r.folds.length+' · Collapses '+r.collapses.length+' · Reversals '+r.flips.length),
    element('p','This checks the clip alone. A fold can span multiple edges.','sub'));
  if (r.undefinedAngles) out.append(element('p',r.undefinedAngles+' angles could not be evaluated.','inside'));
  const findings = [...r.folds,...r.collapses,...r.flips].sort((a,b)=>a.times[1]-b.times[1]);
  const extra = document.createElement('details');
  if (findings.length) out.append(element('p','Select a time to pause and mark the points in mint, even through fabric.','sub'));
  if (findings.length > 12) extra.append(element('summary','Show '+(findings.length-12)+' more'));
  for (const [order,f] of findings.entries()) {
    const label = f.edge ? 'Edge '+f.edge.join('–')+' · '+f.angles[1].toFixed(1)+'°' :
      'Face '+f.face+' · '+(f.turnDeg != null ? 'turn' : 'collapse');
    const button = element('button',f.times[1].toFixed(3)+' s · '+label);
    button.onclick = () => {
      app.setTime(f.times[1]);
      const posed = app.capture().shirt;
      const indices = f.edge || app.fit.last.index.slice(3*f.face,3*f.face+3);
      const point = new THREE.Vector3();
      for (const i of indices) point.add(new THREE.Vector3().fromArray(posed,3*i));
      focusShirt(app,point.divideScalar(indices.length),posed);
      marker.mark(posed,indices);
      for (const b of out.querySelectorAll('button')) b.setAttribute('aria-pressed',String(b===button));
      app.renderNow();
      document.getElementById('play').textContent = 'Play';
      document.getElementById('check-fit').click();
    };
    (order < 12 ? out : extra).append(button);
  }
  if (findings.length > 12) out.append(extra);
}

export function fitTools(app) {
  const $ = id => document.getElementById(id);
  const pose = $('fit-clearance'), motion = $('fit-motion'), scan = $('check-motion');
  const marker = issueMarker(app);
  let current;
  $('check-fit').onclick = () => {
    try { showClearance(app,pose); } catch (e) { pose.textContent = e.message; }
  };
  scan.onclick = async () => {
    if (current) { current.abort(); return; }
    current = new AbortController();
    scan.textContent = 'Cancel scan';
    motion.textContent = 'Scanning '+app.clipData.name+'…';
    try {
      const report = await scanShirtClip(app,{signal:current.signal,
        progress:f=>{motion.textContent = 'Scanning '+app.clipData.name+' · '+Math.round(100*f)+'%';}});
      showMotion(app,motion,report,marker);
    } catch (e) { motion.textContent = e.message; }
    finally { current = null; scan.textContent = 'Scan clip'; }
  };
  function clear() {
    marker.hide();
    current?.abort();
    pose.replaceChildren();
    motion.replaceChildren();
  }
  $('fit-panel').addEventListener('toggle',()=>{ if (!$('fit-panel').open) marker.hide(); });
  $('preview-clip').addEventListener('change',clear);
  return clear;
}
