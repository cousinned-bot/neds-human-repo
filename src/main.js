import { fitTools } from './fitTools.js';
import { portraitUI } from './portrait-ui.js';
import { App, SLIDERS } from './app.js';

const $ = (id) => document.getElementById(id);
const app = new App();
window.cc = app;
window.ccReady = (async () => {
  await app.init($('view'));
  buildUI();
  return true;
})().catch((e) => { $('status').textContent = String(e && e.stack || e); $('status').className = 'err'; throw e; });

function download(name, blob) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function buildUI() {
  const readouts = {
    height: (m) => `${m.heightCm.toFixed(1)} cm`,
    shoulders: (m) => `${m.shoulderWidthCm.toFixed(1)} cm`,
    waist: (m) => `${m.waistCm.toFixed(1)} cm`,
    gender: () => `${Math.round(app.state.sliders.gender * 100)} %`,
    jawWidth: (m) => Number.isFinite(m.jawWidthMm) ? `${m.jawWidthMm.toFixed(1)} mm` : '',
    noseLength: (m) => Number.isFinite(m.noseLengthMm) ? `${m.noseLengthMm.toFixed(1)} mm` : '',
    eyeSpacing: (m) => Number.isFinite(m.eyeSpacingMm) ? `${m.eyeSpacingMm.toFixed(1)} mm` : '',
  };
  const inputs = {}, outs = {};
  for (const [key, def] of Object.entries(SLIDERS)) {
    const row = document.createElement('div');
    row.className = 'row';
    row.innerHTML = `<label><span>${def.label}</span><output id="out-${key}"></output></label>` +
      `<input type="range" id="slider-${key}" min="${def.min}" max="${def.max}" step="0.01" value="${app.state.sliders[key]}">`;
    $('sliders').appendChild(row);
    inputs[key] = row.querySelector('input');
    outs[key] = row.querySelector('output');
    inputs[key].addEventListener('input', () => app.setSliders({ [key]: Number(inputs[key].value) }));
  }
  // trousers: the length of the same pattern (shorts to ankle)
  const legRow = document.createElement('div');
  legRow.className = 'row';
  legRow.innerHTML = '<label><span>Trouser length</span><output id="out-trouser-length"></output></label>' +
    `<input type="range" id="slider-trouser-length" min="0.2" max="1" step="0.01" value="${app.state.trousers ? app.state.trousers.length : 0.95}">`;
  $('garments').appendChild(legRow);
  const legInput = legRow.querySelector('input'), legOut = legRow.querySelector('output');
  const showLeg = () => { legOut.textContent = app.state.trousers ? `${Math.round(app.state.trousers.length * 100)} % of the inside leg` : 'none'; };
  legInput.addEventListener('input', () => { app.setTrousers({ length: Number(legInput.value) }); showLeg(); });
  showLeg();
  const sleeveRow = document.createElement('div');
  sleeveRow.className = 'row';
  sleeveRow.innerHTML = '<label>Experimental sleeve fit<input id="sleeve-correction" type="checkbox"></label>' +
    '<label>Live shirt fit · Three.js<input id="live-shirt" type="checkbox"></label>' +
    '<label>Coarse cloth preview<input id="shirt-proxy" type="checkbox"></label>' +
    '<div id="proxy-error" role="alert"></div>' +
    '<div class="sub">Live and coarse fitting run in this viewer. Both enable sleeve corrections, which are saved with the shirt.</div>';
  $('garments').appendChild(sleeveRow);
  const sleeve = sleeveRow.querySelector('input');
  const live = $('live-shirt');
  const proxy = $('shirt-proxy');
  const preview = $('preview-clip');
  for (const name of app.validClipNames()) preview.add(new Option(name, name));
  preview.addEventListener('change', () => {
    if (app.camera.position.distanceTo(app.controls.target) < 1.5) app.setView('threeQuarter');
    app.setClip(preview.value);
  });
  $('motion-file').addEventListener('change', async event => {
    const input=event.target, file=input.files[0], note=$('motion-status');
    if(!file)return;
    note.textContent='Reading local motion…';
    input.disabled=true;
    try {
      const {addLocalMotion}=await import('./local-motion.js');
      const names=await addLocalMotion(app,file);
      for(const name of names)preview.add(new Option(name,name));
      app.setClip(names[0]);
      note.textContent='Loaded '+names.length+' local clip(s). Reimport the same file before reopening a saved JSON.';
    } catch(err) {
      note.textContent='Import failed. '+err.message;
    } finally {
      input.disabled=false;
      input.value='';
    }
  });
  const showSleeve = () => {
    sleeve.disabled = !app.state.shirt;
    sleeve.checked = !!app.state.shirt?.sleeveCorrection;
    live.disabled = !app.state.shirt;
    live.checked = sleeve.checked && app.liveShirt.enabled;
    proxy.disabled = !app.state.shirt;
    proxy.checked = live.checked && app.liveShirt.useProxy;
    preview.value = app.clipData.name;
  };
  sleeve.addEventListener('change', () => {
    const enabled = sleeve.checked;
    if (!enabled) app.setLiveShirt(false);
    app.setShirt({ sleeveCorrection: enabled });
  });
  live.addEventListener('change', () => app.setLiveShirt(live.checked));
  app.onProxyError = err => {
    $('proxy-error').textContent = 'Coarse fit stopped. Using live fit. ' + err.message;
  };
  proxy.addEventListener('change', () => {
    $('proxy-error').textContent = '';
    app.setShirtProxy(proxy.checked);
  });
  const clearFitTools = fitTools(app);
  showSleeve();
  const showMeasurements = (m) => { for (const k of Object.keys(outs)) outs[k].textContent = readouts[k](m); };
  app.onMeasurements = showMeasurements;
  app.onState = (s) => { clearFitTools(); for (const k of Object.keys(inputs)) inputs[k].value = s.sliders[k]; $('name').value = s.name; if (s.trousers) legInput.value = s.trousers.length; showLeg(); showSleeve(); };
  app.onFit = (r, err) => {
    $('status').className = err ? 'err' : '';
    const t = app.fit.garments.trousers;
    const shirtText = r
      ? `Shirt: ${r.stats.vertices} vertices, fitted in ${r.stats.ms.total.toFixed(0)} ms\n` +
        `chest ${(r.pattern.measurements.chestGirth * 100).toFixed(1)} cm, hip ${(r.pattern.measurements.hipGirth * 100).toFixed(1)} cm`
      : 'Shirt: none';
    const trousersText = t
      ? `\nTrousers: ${t.stats.vertices} vertices, fitted in ${t.stats.ms.total.toFixed(0)} ms\n` +
        `waistband ${(t.pattern.measurements.waistbandLength * 100).toFixed(1)} cm, seat ${(t.pattern.measurements.seatGirth * 100).toFixed(1)} cm, inside leg ${(t.pattern.measurements.insideLeg * 100).toFixed(1)} cm`
      : '';
    $('status').textContent = err ? `Garment fit failed:\n${err}` : shirtText + trousersText;
  };
  showMeasurements(app.body.measurements);
  const syncPortrait = portraitUI(app), refresh = app.onState;
  syncPortrait(app.state);
  app.onState = state => { refresh(state); syncPortrait(state); };
  app.onFit(app.fit.last, app.fit.error);
  $('name').addEventListener('input', () => { app.state.name = $('name').value; });
  $('play').addEventListener('click', () => {
    if (!app.playing && app.camera.position.distanceTo(app.controls.target) < 1.5) app.setView('threeQuarter');
    app.setPlaying(!app.playing);
    $('play').textContent = app.playing ? 'Pause' : 'Play';
  });
  $('save').addEventListener('click', () => download(`${app.state.name || 'character'}.json`, new Blob([JSON.stringify(app.toJSON(), null, 2)], { type: 'application/json' })));
  $('load').addEventListener('change', async (ev) => {
    const file = ev.target.files[0];
    if (!file) return;
    try { await app.loadJSON(await file.text()); } catch (e) { $('status').className = 'err'; $('status').textContent = String(e.message || e); }
    ev.target.value = '';
  });
  $('export').addEventListener('click', async () => download(`${app.state.name || 'character'}.glb`, new Blob([await app.exportGLB()], { type: 'model/gltf-binary' })));
}
