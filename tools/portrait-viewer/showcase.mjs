import * as T from 'three';
import { OrbitControls } from 'orbit';
import { GLTFLoader } from 'loader';
import { RoomEnvironment } from 'room';

const $ = selector => document.querySelector(selector);
const buttons = [...document.querySelectorAll('[data-frame]')];
const status = $('#status'), stage = $('#stage');
const sheetMode = location.hash === '#sheet';
const v = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);

function fail(error) {
  status.hidden = false;
  status.classList.add('error');
  status.textContent = 'Unable to open the 3D model. ' + (error?.message || error);
  console.error(error);
}
window.addEventListener('unhandledrejection', e => fail(e.reason));

// Decode in base64-aligned chunks so phone browsers need no giant binary string.
function embeddedModel() {
  const tag = $('#glb'), text = tag.textContent.trim(), parts = [];
  tag.remove();
  for (let i = 0; i < text.length; i += 131072) {
    const chunk = atob(text.slice(i, i + 131072)), bytes = new Uint8Array(chunk.length);
    for (let j = 0; j < chunk.length; j++) bytes[j] = chunk.charCodeAt(j);
    parts.push(bytes);
  }
  return new Blob(parts, { type: 'model/gltf-binary' });
}

function illuminate(renderer, scene, height) {
  scene.add(new T.HemisphereLight(0xfff0dc, 0xa6b4c7, .65));
  const pmrem = new T.PMREMGenerator(renderer);
  const room = new RoomEnvironment(), env = pmrem.fromScene(room, .045);
  scene.environment = env.texture;
  scene.environmentIntensity = .33;
  room.dispose();
  pmrem.dispose();

  function light(color, intensity, position, shadows = false) {
    const lamp = new T.DirectionalLight(color, intensity);
    lamp.position.copy(position.multiplyScalar(height));
    lamp.target.position.set(0, .56 * height, 0);
    scene.add(lamp, lamp.target);
    if (shadows) {
      lamp.castShadow = true;
      lamp.shadow.mapSize.set(2048, 2048);
      const r = .73 * height;
      Object.assign(lamp.shadow.camera, { left: -r, right: r, top: r, bottom: -r, near: .08, far: 5 * height });
      lamp.shadow.camera.updateProjectionMatrix();
      lamp.shadow.bias = -.00016;
      lamp.shadow.normalBias = .00195;
      lamp.shadow.radius = 3.5;
    }
  }
  light(0xffe4c7, 2.12, v(-1.1, 1.9, 1.32), true);
  light(0xb1d7ff, .78, v(1.4, .98, 1.24));
  light(0xc8e5ff, 3.23, v(.75, 1.49, -1.03));
  light(0xf5d4aa, .9, v(-1.1, .77, -.43));

  const floor = new T.Mesh(new T.PlaneGeometry(height * 12, height * 12),
    new T.ShadowMaterial({ opacity: .184, color: 0x000910 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -.002;
  floor.receiveShadow = true;
  scene.add(floor);

  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
  grad.addColorStop(0, 'rgba(0,6,9,.82)');
  grad.addColorStop(.34, 'rgba(0,7,11,.53)');
  grad.addColorStop(.78, 'rgba(0,7,11,.12)');
  grad.addColorStop(1, 'rgba(0,7,11,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);
  const contact = new T.Mesh(new T.PlaneGeometry(height * .64, height * .36),
    new T.MeshBasicMaterial({ map: new T.CanvasTexture(canvas), transparent: true, depthWrite: false }));
  contact.rotation.x = -Math.PI / 2;
  contact.position.y = -.001;
  scene.add(contact);
}

// Keep sample evidence available to local playback tests without changing the saved GLB.
function sampleClips(group, actor, head, mixer, clips, idle) {
  const motionProof = [], evidence = [];
  if (idle) {
    mixer.clipAction(idle).play();
    for (const fraction of [0, .25, .5, .75]) {
      const t = fraction * idle.duration;
      mixer.setTime(t);
      group.updateMatrixWorld(true);
      const box = new T.Box3().setFromObject(actor, true);
      motionProof.push({ t, lo: box.min.toArray(), hi: box.max.toArray(), head: head?.getWorldPosition(v()).toArray() });
    }
  }
  for (const clip of clips) {
    mixer.stopAllAction();
    mixer.clipAction(clip).reset().play();
    const frames = [];
    for (const f of [0, .125, .25, .375, .5, .625, .75, .875, .99999]) {
      mixer.setTime(clip.duration * f);
      group.updateMatrixWorld(true);
      const frame = [];
      group.traverse(obj => { if (obj.isBone) frame.push(...obj.matrixWorld.elements); });
      if (!frame.every(Number.isFinite)) throw Error('Invalid bone transform');
      frames.push(frame);
    }
    const delta = frame => frame.reduce((m, x, j) => Math.max(m, Math.abs(x - frames[0][j])), 0);
    evidence.push({ name: clip.name, samples: frames.length, maxChange: Math.max(...frames.map(delta)), loopDelta: delta(frames.at(-1)) });
  }
  mixer.stopAllAction();
  return { motionProof, evidence };
}

async function boot() {
  const data = embeddedModel();
  // The download is of the original bytes, independent of the current pose.
  if (!sheetMode) {
    $('#save').href = URL.createObjectURL(data);
    $('#save').hidden = false;
  }
  const scene = new T.Scene(), camera = new T.PerspectiveCamera(31, 1, .015, 45);
  const renderer = new T.WebGLRenderer({
    alpha: true, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: sheetMode,
  });
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = .98;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  renderer.domElement.setAttribute('aria-label', 'Drag to orbit the character. Scroll or pinch to zoom.');
  stage.appendChild(renderer.domElement);
  const controls = new OrbitControls(camera, renderer.domElement);
  Object.assign(controls, {
    enableDamping: true, dampingFactor: .12, zoomSpeed: .9,
    maxPolarAngle: Math.PI * .89, minPolarAngle: .07, autoRotateSpeed: .89,
  });
  const manager = new T.LoadingManager();
  manager.setURLModifier(url => {
    if (!url.startsWith('blob:')) throw Error('Only embedded model resources are supported');
    return url;
  });
  let resourceError = false;
  manager.onError = () => { resourceError = true; };
  const gltf = await new GLTFLoader(manager).parseAsync(await data.arrayBuffer(), '');
  if (resourceError) throw Error('Unable to decode an embedded image');
  const actor = gltf.scene, group = new T.Group();
  scene.add(group);
  group.add(actor);
  actor.updateMatrixWorld(true);
  const bounds = new T.Box3().setFromObject(actor, true);
  const center = bounds.getCenter(v()), dim = bounds.getSize(v()), height = dim.y;
  if (!dim.toArray().every(Number.isFinite) || height <= 0) throw Error('Invalid character bounds');
  group.position.set(-center.x, -bounds.min.y, -center.z);
  const clips = gltf.animations, mixer = new T.AnimationMixer(actor);
  const idle = clips.find(clip => /breath|idle/i.test(clip.name)) || clips[0];
  let playing = !!idle && !matchMedia('(prefers-reduced-motion: reduce)').matches;
  let head;
  const textures = new Set(), materials = new Set();
  const stats = { meshes: 0, skinned: 0, bones: 0, triangles: 0, vertices: 0 };
  actor.traverse(obj => {
    if (obj.isLight) obj.visible = false;
    if (obj.isBone) {
      stats.bones++;
      if (/head$/i.test(obj.name)) head = obj;
    }
    if (!obj.isMesh) return;
    obj.castShadow = obj.receiveShadow = true;
    obj.frustumCulled = false;
    stats.meshes++;
    if (obj.isSkinnedMesh) stats.skinned++;
    const pos = obj.geometry.attributes.position;
    stats.triangles += (obj.geometry.index?.count ?? pos.count) / 3;
    stats.vertices += pos.count;
    for (const m of (Array.isArray(obj.material) ? obj.material : [obj.material])) {
      materials.add(m.uuid);
      if (m.map) {
        m.map.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
        textures.add(m.map.uuid);
      }
    }
  });
  if (!stats.meshes) throw Error('No visible model meshes');
  const samples = sampleClips(group, actor, head, mixer, clips, idle);
  let active = idle ? mixer.clipAction(idle).reset().play() : null;
  mixer.setTime(0);
  group.updateMatrixWorld(true);
  const headZ = head ? T.MathUtils.clamp(head.getWorldPosition(v()).z / height, -.1, .11) : .015;
  illuminate(renderer, scene, height);


  const focus = { full: [.482, 0, 1.24], face: [.902, headZ, .268], detail: [.582, .055, .623], shoulders: [.785, .024, .39] };
  let current = 'full', angle = .205;
  function frame(mode, azimuth, overview = false) {
    current = mode;
    angle = azimuth;
    const small = innerWidth < 710;
    let [y, z, span] = focus[mode];
    if (overview) {
      if (mode === 'full') { y = .485; span = 1.115; }
      if (mode === 'face') { y = .902; span = .237; }
      if (mode === 'detail') { y = .61; span = .432; }
    } else if (mode === 'full') {
      span = small ? 1.34 : 1.238;
      if (!small) { y = .465; span = Math.max(span, 1.06 + 156 / innerHeight); }
      if (small && innerHeight < 630) span = 1.41;
      if (innerHeight < 540) { span = 1.40; y = .445; }
    }
    const width = mode === 'full' ? dim.x / height + .11 : mode === 'face' ? .225 : .405;
    span = Math.max(span, width / camera.aspect);
    const pitch = mode === 'full' ? .049 : mode === 'face' ? .075 : .048;
    camera.fov = mode === 'face' ? 20 : mode === 'detail' ? 25 : 28;
    camera.near = height * .008;
    camera.far = height * 25;
    camera.updateProjectionMatrix();
    const distance = span * height / (2 * Math.tan(camera.fov * Math.PI / 360));
    controls.minDistance = height * .126;
    controls.maxDistance = height * 7;
    controls.target.set(0, height * y, height * z);
    camera.position.set(distance * Math.sin(angle), height * y + distance * pitch, height * z + distance * Math.cos(angle));
    camera.lookAt(controls.target);
    controls.update();
    buttons.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.frame === mode)));
  }
  function render() {
    group.updateMatrixWorld(true);
    renderer.render(scene, camera);
  }

  if (sheetMode) {
    $('#sheet').hidden = false;
    renderer.setPixelRatio(1);
    const views = [
      ['#front', 'full', -.12], ['#head', 'face', -.39],
      ['#gear', 'detail', .325], ['#back', 'full', Math.PI - .53],
    ];
    for (const [selector, mode, azimuth] of views) {
      const pane = $(selector), w = pane.clientWidth, h = pane.clientHeight;
      renderer.setSize(w * 2, h * 2);
      camera.aspect = w / h;
      frame(mode, azimuth, true);
      render();
      const img = document.createElement('img');
      img.alt = pane.id;
      img.src = renderer.domElement.toDataURL('image/png');
      await img.decode();
      pane.prepend(img);
    }
    stage.hidden = true;
    controls.dispose();
    renderer.dispose();
  } else {
    $('#dock').hidden = $('#hint').hidden = false;
    function fit() {
      const w = Math.max(innerWidth, 1), h = Math.max(innerHeight, 1);
      renderer.setPixelRatio(Math.min(devicePixelRatio, 2, 2350 / Math.max(w, h)));
      renderer.setSize(w, h);
      camera.aspect = w / h;
      frame(current, angle);
    }
    fit();
    render();
    window.addEventListener('resize', fit);
    const turn = $('#turn'), motion = $('#motion');
    function rotate(on) {
      controls.autoRotate = on;
      turn.setAttribute('aria-pressed', String(on));
    }
    function setPlay(on) {
      playing = on && !!idle;
      motion.setAttribute('aria-pressed', String(playing));
      motion.querySelector('path').setAttribute('d', playing ? 'M8 5v14m8-14v14' : 'M6 4l12 8-12 8Z');
    }
    motion.hidden = !idle;
    setPlay(playing);
    const picker = $('#clips');
    if (clips.length > 1) {
      picker.hidden = false;
      for (const [i, clip] of clips.entries()) {
        const choice = document.createElement('option');
        choice.textContent = clip.name || ('Motion ' + (i + 1));
        choice.value = i;
        choice.selected = clip === idle;
        picker.append(choice);
      }
      picker.onchange = () => {
        const next = mixer.clipAction(clips[Number(picker.value)]);
        if (next !== active) {
          active.fadeOut(.25);
          next.reset().fadeIn(.25).play();
          active = next;
        }
        setPlay(true);
        picker.blur();
      };
    }
    turn.onclick = () => rotate(!controls.autoRotate);
    motion.onclick = () => setPlay(!playing);
    $('#reset').onclick = () => { rotate(false); frame('full', 0); };
    for (const b of buttons) {
      b.onclick = () => {
        rotate(false);
        const mode = b.dataset.frame;
        frame(mode, mode === 'face' ? -.24 : mode === 'detail' ? .09 : mode === 'shoulders' ? -.54 : 0);
      };
    }
    controls.addEventListener('start', () => rotate(false));
    window.addEventListener('keydown', e => {
      if (e.ctrlKey || e.altKey || e.metaKey || e.target.tagName === 'SELECT') return;
      if (e.code === 'Space' && e.target.tagName !== 'BUTTON') {
        e.preventDefault();
        motion.click();
      }
      if (e.code === 'KeyT') turn.click();
      if (e.code === 'KeyR') $('#reset').click();
      if (/^[1234]$/.test(e.key)) buttons[Number(e.key) - 1].click();
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        rotate(false);
        frame(current, controls.getAzimuthalAngle() + (e.key === 'ArrowLeft' ? -1 : 1) * Math.PI / 4);
      }
    });
    let previous = performance.now();
    renderer.setAnimationLoop(() => {
      const now = performance.now(), dt = Math.min((now - previous) / 1000, .33);
      previous = now;
      if (playing) mixer.update(dt);
      controls.update(dt);
      if (Math.abs(controls.target.y) > height * 2) frame('full', 0);
      angle = controls.getAzimuthalAngle();
      render();
    });
  }
  window.modelStudy = {
    ...stats, height, front: dim.toArray(), materials: materials.size, textures: textures.size,
    clips: clips.map(x => [x.name, x.duration, x.tracks.length]), ...samples,
  };
  status.hidden = true;
  document.documentElement.dataset.loaded = 'true';
}
boot().catch(fail);
