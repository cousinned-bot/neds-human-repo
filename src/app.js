// Character Creator editor: viewer, sliders, walk playback, garment refit (trousers, shirt),
// save / load, GLB export.  Exposes window.cc for the headless tests.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { decodeBodyData, Body, SLIDERS, clampSliders } from './body.js';
import { defaultMotion } from './motion.js';
import { Retargeter, samplePose } from './retarget.js';
import { computePalette, skinPoints } from './pose.js';
import { computeVertexNormals } from './geom/closest.js';
import { sampleSleeveTrack, posedShirt } from './sleeves.js';
import { LiveShirt } from './liveShirt.js';
import { shirtParams } from './garment/shirt.js';
import { trousersParams } from './garment/trousers.js';
import { FABRIC_PRESETS, GARMENT_MATERIAL_DEFAULTS, hasGarmentMaterial, materialParams } from './garment/material.js';
import { expandWeldedAttribute, expandWeldedMorphTargets } from './garment/cloth.js';
import { createGarmentMaterial, applyFabricToMaterial, disposeGarmentMaterial } from './garment/fabric_maps.js';
import { canonicalizeGLB } from './glb.js';
import { fitOutfit } from './garment/outfit.js';
import { makeCharacter, readCharacter, normalizeClips } from './character.js';
import { portraitParams } from './portrait.js';
import { eyeShadeStrength } from './studio/lid-light.mjs';
import { browTint } from './studio/photo.mjs';
import { applyPortraitSkin } from './portrait-skin.js';
import { createSkinMaterial, applySkinAppearance, buildSkinTopology, updateSkinColors } from './skin.js';
import { skinParams, eyeParams, EYE_DEFAULTS, hexToRgb } from './appearance.js';
import { beardMap } from './beard-material.js';
import { beardParams, generateBeard } from './beard.js';
import { hairParams, generateHair, hairNeedsShirtClearance, HAIR_DEFAULTS } from './hair.js';
import { createHairMaterials, syncHairColors } from './hair_material.js';
import { eyebrowParams, eyelashParams, generateBrows, generateLashes } from './brows.js';
import { createBrowMaterial, createLashMaterial, syncFacialHairColors } from './brows_material.js';

const FIT_PHASES = 24;      // clip poses the garments are checked against (phase k / 24)
const query = new URLSearchParams(location.search);

export class App {
  async init(container) {
    const [meta, bin] = await Promise.all([
      fetch('assets/body/body.json').then((r) => r.json()),
      fetch('assets/body/body.bin').then((r) => r.arrayBuffer()),
    ]);
    this.data = decodeBodyData(meta, bin);
    this.body = new Body(this.data);
    this.motion = defaultMotion();
    this.localRigs = new Map();
    this.retargeter = new Retargeter(this.motion, this.data);
    this.state = { name: 'Unnamed', seed: 0, sliders: clampSliders(), skin: skinParams(), eyes: eyeParams(), hair: hairParams(), beard: null, eyebrows: eyebrowParams(), eyelashes: eyelashParams(), shirt: shirtParams(), trousers: trousersParams(), clip: 'walk', clips: null };
    this._lastHairColor = this.state.hair ? this.state.hair.color : HAIR_DEFAULTS.color;
    this.bodyVersion = 0;
    this.clipMap = new Map();
    this.clipData = this.retargeter.createClip(this.state.clip, this.body);
    this.playing = true;
    this.frameLog = null;
    // fit.last is the shirt's fit result, fit.garments every garment's ({ shirt, trousers }; null when not worn)
    this.fit = { requested: 0, applied: 0, running: false, waiters: [], last: null, garments: { shirt: null, trousers: null }, error: null };
    this.buildScene(container);
    this.buildCharacter();
    this.liveShirt = new LiveShirt(this);
    this.buildAnimation();
    this.setupWorker();
    this.applyBody();
    this.requestFit();
    this.clock = new THREE.Clock();
    this.renderer.setAnimationLoop(() => this.frame());
    await this.whenIdle();
    return this;
  }

  // ---------------------------------------------------------------- scene
  buildScene(container) {
    const renderer = this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.setSize(container.clientWidth, container.clientHeight);
    container.appendChild(renderer.domElement);
    const scene = this.scene = new THREE.Scene();
    scene.background = new THREE.Color(0x384650);
    const camera = this.camera = new THREE.PerspectiveCamera(32, container.clientWidth / container.clientHeight, 0.05, 50);
    this.controls = new OrbitControls(camera, renderer.domElement);
    this.controls.target.set(0, 0.92, 0);
    this.controls.minDistance = 0.3;
    this.controls.maxDistance = 12;
    this.setView('threeQuarter');
    scene.add(new THREE.HemisphereLight(0xffffff, 0x59616b, 1.5));
    const key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.position.set(1.5, 3, 2.5);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0xffffff, 1.0);
    rim.position.set(-2, 2.5, -2.5);
    scene.add(rim);
    const ground = new THREE.Mesh(new THREE.CircleGeometry(3, 64), new THREE.MeshStandardMaterial({ color: 0x33414a, roughness: 1 }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.0005;
    scene.add(ground);
    const grid = new THREE.GridHelper(6, 24, 0x46565e, 0x384650);
    grid.position.y = 0.0002;
    scene.add(grid);
    this.helpers = [ground, grid];
    window.addEventListener('resize', () => {
      renderer.setSize(container.clientWidth, container.clientHeight);
      camera.aspect = container.clientWidth / container.clientHeight;
      camera.updateProjectionMatrix();
    });
  }

  setView(name, distance = 4.3, targetY = 0.92) {
    const t = this.controls.target;
    t.set(0, targetY, 0);
    const dir = { front: [0, 0, 1], back: [0, 0, -1], side: [1, 0, 0], left: [1, 0, 0], right: [-1, 0, 0], threeQuarter: [0.6, 0.12, 1] }[name] || [0, 0, 1];
    const v = new THREE.Vector3(...dir).normalize().multiplyScalar(distance);
    this.camera.position.set(t.x + v.x, t.y + v.y, t.z + v.z);
    this.camera.lookAt(t);
    this.controls.update();
  }

  // ------------------------------------------------------------ character
  buildCharacter() {
    const d = this.data, nb = d.bones.length;
    this.character = new THREE.Group();
    this.character.name = 'Character';
    this.bones = d.bones.map((b) => { const bone = new THREE.Bone(); bone.name = b.name; return bone; });
    d.bones.forEach((b, i) => { if (b.parent >= 0) this.bones[b.parent].add(this.bones[i]); });
    this.rootBone = this.bones[d.bones.findIndex((b) => b.parent < 0)];
    this.character.add(this.rootBone);
    this.skeleton = new THREE.Skeleton(this.bones, d.bones.map(() => new THREE.Matrix4()));

    // body
    const nr = d.renderToLogical.length;
    const g = this.bodyGeometry = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(nr * 3), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nr * 3), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(nr * 3), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(d.uv), 2));
    const sk = new Uint16Array(nr * 4), wt = new Float32Array(nr * 4);
    for (let i = 0; i < nr; i++) {
      const l = d.renderToLogical[i];
      for (let k = 0; k < 4; k++) { sk[i * 4 + k] = d.skinIndex[l * 4 + k]; wt[i * 4 + k] = d.skinWeight[l * 4 + k]; }
    }
    g.setAttribute('skinIndex', new THREE.BufferAttribute(sk, 4));
    g.setAttribute('skinWeight', new THREE.BufferAttribute(wt, 4));
    g.setIndex(new THREE.BufferAttribute(new Uint32Array(d.indices), 1));
    this._eyeTextures = new Map();
    const defaultEyeTex = eyeTexture(this.state.eyes.color);
    this._eyeTextures.set(this.state.eyes.color, defaultEyeTex);
    const materials = {
      skin: createSkinMaterial(),
      tongue: new THREE.MeshStandardMaterial({ name: 'tongue', color: 0xb5606a, roughness: 0.5 }),
      eye: new THREE.MeshStandardMaterial({ name: 'eye', map: defaultEyeTex, roughness: 0.14 }),
      teeth: new THREE.MeshStandardMaterial({ name: 'teeth', color: 0xe8e2d4, roughness: 0.4 }),
    };
    this.skinMaterial = materials.skin;
    this.eyeMaterial = materials.eye;
    const order = Object.keys(materials);
    for (const mg of d.meta.materialGroups) g.addGroup(mg.start, mg.count, order.indexOf(mg.material));
    this.bodyMesh = new THREE.SkinnedMesh(g, order.map((k) => materials[k]));
    this.bodyMesh.name = 'Body';
    this.bodyMesh.frustumCulled = false;
    this.bodyMesh.bind(this.skeleton, new THREE.Matrix4());
    this.character.add(this.bodyMesh);
    this.logicalNormals = new Float32Array(d.base.length);
    this.skinTopo = buildSkinTopology(d);

    // shirt (geometry is filled by applyFit; keep legacy material immutable when `material` is omitted)
    this.shirtLegacyMaterial = new THREE.MeshStandardMaterial({ name: 'shirt', color: 0x2f6f9f, roughness: 0.85, side: THREE.DoubleSide });
    this.shirtOptInMaterial = createGarmentMaterial('shirt', GARMENT_MATERIAL_DEFAULTS.tee);
    this.shirtMaterial = this.shirtLegacyMaterial;
    this.shirtMesh = new THREE.SkinnedMesh(new THREE.BufferGeometry(), this.shirtMaterial);
    this.shirtMesh.name = 'Shirt';
    this.shirtMesh.frustumCulled = false;
    this.shirtMesh.visible = false;
    this.shirtMesh.bind(this.skeleton, new THREE.Matrix4());
    this.character.add(this.shirtMesh);
    // trousers (worn under the shirt; geometry is filled by applyFit)
    this.trousersLegacyMaterial = new THREE.MeshStandardMaterial({ name: 'trousers', color: 0x6a6253, roughness: 0.9, side: THREE.DoubleSide });
    this.trousersOptInMaterial = createGarmentMaterial('trousers', GARMENT_MATERIAL_DEFAULTS.trousers);
    this.trousersMaterial = this.trousersLegacyMaterial;
    this.trousersMesh = new THREE.SkinnedMesh(new THREE.BufferGeometry(), this.trousersMaterial);
    this.trousersMesh.name = 'Trousers';
    this.trousersMesh.frustumCulled = false;
    this.trousersMesh.visible = false;
    this.trousersMesh.bind(this.skeleton, new THREE.Matrix4());
    this.character.add(this.trousersMesh);
    // hair (generated procedurally from the morphed head surface; paired alpha-masked cap + strand cards)
    this.hair = null;
    this.hairMaterials = createHairMaterials(this.state.hair ? this.state.hair.color : '#3a271c');
    this.hairMaterial = this.hairMaterials.cap;
    this.hairMesh = new THREE.SkinnedMesh(new THREE.BufferGeometry(), this.hairMaterials.list);
    this.hairMesh.name = 'Hair';
    this.hairMesh.frustumCulled = false;
    this.hairMesh.visible = false;
    this.hairMesh.bind(this.skeleton, new THREE.Matrix4());
    this.character.add(this.hairMesh);
    this.beard = null;
    const beardMaterial = new THREE.MeshStandardMaterial({side:THREE.DoubleSide, roughness:.8, vertexColors:true, alphaTest:.295});
    beardMaterial.name = 'hair-beard';
    this.beardMesh = new THREE.SkinnedMesh(new THREE.BufferGeometry(), beardMaterial);
    this.beardMesh.name = 'Beard';
    this.beardMesh.frustumCulled = false;
    this.beardMesh.visible = false;
    this.beardMesh.bind(this.skeleton, new THREE.Matrix4());
    this.character.add(this.beardMesh);
    // eyebrows & eyelashes (layered alpha-tested strand cards skinned to mixamorigHead; colour from hair.color)
    this.brows = null;
    this.browsMaterial = createBrowMaterial(this._lastHairColor);
    this.browsMesh = new THREE.SkinnedMesh(new THREE.BufferGeometry(), this.browsMaterial);
    this.browsMesh.name = 'HairEyebrows';
    this.browsMesh.frustumCulled = false;
    this.browsMesh.visible = false;
    this.browsMesh.bind(this.skeleton, new THREE.Matrix4());
    this.character.add(this.browsMesh);
    this.lashes = null;
    this.lashesMaterial = createLashMaterial(this._lastHairColor);
    this.lashesMesh = new THREE.SkinnedMesh(new THREE.BufferGeometry(), this.lashesMaterial);
    this.lashesMesh.name = 'HairEyelashes';
    this.lashesMesh.frustumCulled = false;
    this.lashesMesh.visible = false;
    this.lashesMesh.bind(this.skeleton, new THREE.Matrix4());
    this.character.add(this.lashesMesh);
    this.scene.add(this.character);
    this.applyGarmentMaterials();

    this.scratch = {
      localQ: new Float32Array(nb * 4), palette: new Float32Array(nb * 12), rootPos: [0, 0, 0],
      fk: { wq: new Float64Array(nb * 4), wp: new Float64Array(nb * 3) },
    };
  }

  validClipNames() { return Object.keys(this.motion.clips).sort(); }

  /** Clip names to retarget and export (the listed `animation.clips`, or `[animation.clip]`). */
  activeClipNames() { return (this.state.clips && this.state.clips.length) ? this.state.clips : [this.state.clip]; }

  makeThreeClip(c) {
    const d = this.data, tracks = [];
    d.bones.forEach((b, i) => {
      if (!c.quats[i]) return;
      const sub = c.subQuats && c.subQuats[i];      // foot bones: denser track (Retargeter.denseFeet)
      tracks.push(new THREE.QuaternionKeyframeTrack(`${b.name}.quaternion`, sub ? c.subTimes : c.times, sub || c.quats[i]));
    });
    tracks.push(new THREE.VectorKeyframeTrack(`${d.bones[c.rootBone].name}.position`, c.times, c.hipsPos));
    // the tracks keep references to the retargeter's arrays: rewriting them
    // re-times nothing, the mixer simply reads the new values on its next update
    return new THREE.AnimationClip(c.name, c.duration, tracks);
  }

  ensureClip(name) {
    let entry = this.clipMap.get(name);
    if (!entry) {
      const data = (this.localRigs.get(name) || this.retargeter).createClip(name, this.body);
      const three = this.makeThreeClip(data);
      const action = this.mixer.clipAction(three);
      entry = { data, three, action, bodyVersion: this.bodyVersion };
      this.clipMap.set(name, entry);
    } else if (entry.bodyVersion !== this.bodyVersion) {
      (this.localRigs.get(name) || this.retargeter).update(entry.data, this.body);
      entry.bodyVersion = this.bodyVersion;
    }
    return entry;
  }

  // Preview switches never change the saved clip list or the original fit.
  previewAnimation(name, duration = 0.367, startTime = 0) {
    if (!this.playing || this.atRest || duration <= 0) return this.switchPreviewClip(name);
    if (this.clipData.name === name) return false;
    this.finishPreviewFade();
    const from = this.ensureClip(this.clipData.name);
    const to = this.ensureClip(name);
    this.clipData = to.data;
    this.threeClip = to.three;
    this.action = to.action.reset().play();
    this.action.time = startTime;
    this.action.crossFadeFrom(from.action, duration, false);
    this.fadingFrom = from;
    this.mixer.update(0);
    this.syncSleeves();
    this.character.updateMatrixWorld(true);
    return true;
  }

  finishPreviewFade() {
    if (!this.fadingFrom) return;
    this.fadingFrom.action.stop();
    this.fadingFrom = null;
    this.action.stopFading().setEffectiveWeight(1);
  }

  switchPreviewClip(name) {
    this.finishPreviewFade();
    const entry = this.ensureClip(name);
    if (this.clipData === entry.data) return false;
    if (this.action) this.action.stop();
    this.bones.forEach((b) => b.quaternion.identity());
    const J = this.body.joints, r = entry.data.rootBone;
    this.rootBone.position.set(J[r * 3], J[r * 3 + 1], J[r * 3 + 2]);
    this.clipData = entry.data;
    this.threeClip = entry.three;
    this.action = entry.action;
    this.action.reset().play();
    this.atRest = false;
    this.syncSleeves();
    if (!this.playing) this.mixer.update(0);
    this.character.updateMatrixWorld(true);
    return true;
  }

  buildAnimation() {
    this.mixer = new THREE.AnimationMixer(this.character);
    const three = this.makeThreeClip(this.clipData);
    const action = this.mixer.clipAction(three);
    this.clipMap.set(this.clipData.name, { data: this.clipData, three, action, bodyVersion: this.bodyVersion });
    this.threeClip = three;
    this.action = action;
    this.action.play();
  }

  /** Push the current body (morph, joints, bind matrices, retargeted clip) to three.js. */
  applyBody() {
    const d = this.data, body = this.body, P = body.positions, J = body.joints;
    const pos = this.bodyGeometry.attributes.position.array, nor = this.bodyGeometry.attributes.normal.array;
    computeVertexNormals(P, d.logicalTris, this.logicalNormals);
    const r2l = d.renderToLogical, LN = this.logicalNormals;
    for (let i = 0; i < r2l.length; i++) {
      const l = r2l[i] * 3;
      pos[i * 3] = P[l]; pos[i * 3 + 1] = P[l + 1]; pos[i * 3 + 2] = P[l + 2];
      nor[i * 3] = LN[l]; nor[i * 3 + 1] = LN[l + 1]; nor[i * 3 + 2] = LN[l + 2];
    }
    this.bodyGeometry.attributes.position.needsUpdate = true;
    this.bodyGeometry.attributes.normal.needsUpdate = true;
    updateSkinColors(d, body, LN, this.skinTopo, this.bodyGeometry.attributes.color.array, this.state.skin);
    this.bodyGeometry.attributes.color.needsUpdate = true;
    const tintEye=eyeShadeStrength(body.portrait)>0;
    if(this.eyeMaterial.vertexColors!==tintEye){
      this.eyeMaterial.vertexColors=tintEye;this.eyeMaterial.needsUpdate=true;
    }
    applyPortraitSkin(this.bodyGeometry, this.skinMaterial, d, body);
    this.applyHair(true);
    this.applyBrows();
    this.applyBeard();
    d.bones.forEach((b, i) => {
      const p = b.parent;
      if (p >= 0) this.bones[i].position.set(J[i * 3] - J[p * 3], J[i * 3 + 1] - J[p * 3 + 1], J[i * 3 + 2] - J[p * 3 + 2]);
      else this.bones[i].position.set(J[i * 3], J[i * 3 + 1], J[i * 3 + 2]);
      this.skeleton.boneInverses[i].makeTranslation(-J[i * 3], -J[i * 3 + 1], -J[i * 3 + 2]);
    });
    this.bodyVersion++;
    const needed = new Set(this.activeClipNames());
    needed.add(this.state.clip);
    needed.add(this.clipData.name);
    if (this.fadingFrom) needed.add(this.fadingFrom.data.name);
    for (const name of needed) this.ensureClip(name);
    if (this.atRest) this.setRestPose();
    else if (!this.playing) this.mixer.update(0);
    this.onMeasurements && this.onMeasurements(body.measurements);
  }

  // ---------------------------------------------------------------- state
  setPortrait(partial) {
    const profile = portraitParams(partial === null ? undefined : { ...this.state.portrait, ...partial });
    this.state.portrait = profile;
    this.body.update(this.state.sliders, profile);
    this.applyBody();
    this.requestFit();
    this.onState?.(this.state);
  }

  setSliders(partial) {
    this.state.sliders = clampSliders({ ...this.state.sliders, ...partial });
    this.body.update(this.state.sliders, this.state.portrait);
    this.applyBody();
    this.requestFit();
    this.onState && this.onState(this.state);
  }

  setClips(clips, preview = undefined) {
    const anim = {};
    if (clips !== undefined && clips !== null) anim.clips = clips;
    if (preview !== undefined && preview !== null) anim.clip = preview;
    const norm = normalizeClips(anim, this.validClipNames());
    const needed = new Set(norm.clips || [norm.clip]);
    needed.add(norm.clip);
    for (const name of needed) this.ensureClip(name);
    this.state.clip = norm.clip;
    this.state.clips = norm.clips;
    if (this.switchPreviewClip(norm.clip)) this.requestFit();
    this.onState && this.onState(this.state);
  }

  setClip(name) { this.setClips(null, name); }

  applyGarmentMaterial(slotKey, garmentState, fit = null) {
    const isShirt = slotKey === 'shirt';
    const mesh = isShirt ? this.shirtMesh : this.trousersMesh;
    const legacy = isShirt ? this.shirtLegacyMaterial : this.trousersLegacyMaterial;
    const optIn = isShirt ? this.shirtOptInMaterial : this.trousersOptInMaterial;
    if (!mesh || !legacy || !optIn) return;
    if (!hasGarmentMaterial(garmentState)) {
      if (optIn.map || optIn.normalMap || optIn.roughnessMap || optIn.metalnessMap || optIn.sheen > 0) disposeGarmentMaterial(optIn);
      if (mesh.material !== legacy) mesh.material = legacy;
      if (isShirt) this.shirtMaterial = legacy; else this.trousersMaterial = legacy;
      return;
    }
    const uvScale = (fit && fit.uvScale > 0) ? fit.uvScale : 1;
    applyFabricToMaterial(optIn, garmentState.material, uvScale, fit, slotKey);
    if (mesh.material !== optIn) mesh.material = optIn;
    if (isShirt) this.shirtMaterial = optIn; else this.trousersMaterial = optIn;
  }

  applyGarmentMaterials() {
    this.applyGarmentMaterial('shirt', this.state.shirt, this.fit && this.fit.garments.shirt);
    this.applyGarmentMaterial('trousers', this.state.trousers, this.fit && this.fit.garments.trousers);
  }

  setShirt(partial) {
    const prev = this.state.shirt;
    const prevOpt = hasGarmentMaterial(prev);
    const merged = mergeGarmentUpdate(prev, partial, GARMENT_MATERIAL_DEFAULTS.tee);
    this.state.shirt = shirtParams(merged);
    const nextOpt = hasGarmentMaterial(this.state.shirt);
    const needFit = !prev || !sameFitParams(prev, this.state.shirt);
    if (!needFit && prevOpt !== nextOpt && this.fit && this.fit.garments.shirt) {
      this.applyGarment(this.shirtMesh, this.fit.garments.shirt, nextOpt);
      this.syncSleeves();
    }
    this.applyGarmentMaterials();
    if (needFit) this.requestFit();
    this.onState && this.onState(this.state);
  }

  applyBrowTint() {
    const color=browTint(this.state.portrait,this.state.skin.color,this._lastHairColor);
    syncFacialHairColors(this.browsMaterial,this.lashesMaterial,color);
  }

  /** Skin appearance parameters ({ color, roughness }; see SKIN_DEFAULTS). */
  setSkin(partial) {
    this.state.skin = skinParams({ ...this.state.skin, ...(partial || {}) });
    this.applyBrowTint();
    applySkinAppearance(this.skinMaterial, this.state.skin);
    updateSkinColors(this.data, this.body, this.logicalNormals, this.skinTopo, this.bodyGeometry.attributes.color.array, this.state.skin);
    this.bodyGeometry.attributes.color.needsUpdate = true;
    this.onState && this.onState(this.state);
  }

  /** Eye appearance parameters ({ color }; see EYE_DEFAULTS). */
  setEyes(partial) {
    this.state.eyes = eyeParams({ ...this.state.eyes, ...(partial || {}) });
    const hex = this.state.eyes.color;
    let tex = this._eyeTextures.get(hex);
    if (!tex) { tex = eyeTexture(hex); this._eyeTextures.set(hex, tex); }
    if (this.eyeMaterial.map !== tex) {
      this.eyeMaterial.map = tex;
      this.eyeMaterial.needsUpdate = true;
    }
    this.onState && this.onState(this.state);
  }

  /** Hair parameters (see HAIR_DEFAULTS), or null for bald. */
  setHair(partial) {
    this.state.hair = partial === null ? null : hairParams({ ...(this.state.hair || {}), ...partial });
    if (this.state.hair && this.state.hair.color) this._lastHairColor = this.state.hair.color;
    this.applyBrowTint();
    this.applyHair(false);
    this.onState && this.onState(this.state);
  }

  setBeard(partial) {
    this.state.beard = partial === null ? null : beardParams({ ...this.state.beard, ...partial });
    this.applyBeard();
    this.onState?.(this.state);
  }

  applyBeard() {
    this.beard = generateBeard(this.data, this.body, this.state.beard);
    const mat = this.beardMesh.material;
    if (this.beard && !mat.map) { mat.map = beardMap(); mat.needsUpdate = true; }
    this._uploadHeadCard(this.beardMesh, this.beard);
  }

  /** Eyebrow parameters ({ thickness }; see EYEBROW_DEFAULTS), or null for none. */
  setEyebrows(partial) {
    this.state.eyebrows = partial === null ? null : eyebrowParams({ ...(this.state.eyebrows || {}), ...partial });
    this.applyBrows();
    this.onState && this.onState(this.state);
  }

  /** Eyelash parameters ({ thickness }; see EYELASH_DEFAULTS), or null for none. */
  setEyelashes(partial) {
    this.state.eyelashes = partial === null ? null : eyelashParams({ ...(this.state.eyelashes || {}), ...partial });
    this.applyBrows();
    this.onState && this.onState(this.state);
  }

  _hairWalkPalettes(count = 12) {
    const key = `${this.fit.applied}|${this.state.sliders.gender}|${this.state.sliders.height}|${this.state.sliders.shoulders}|${this.state.sliders.waist}`;
    if (this._hairPalCache && this._hairPalCache.key === key && this._hairPalCache.count === count) return this._hairPalCache.palettes;
    const d = this.data, body = this.body, nb = d.bones.length, c = this.clipData;
    const palettes = [], lq = new Float32Array(nb * 4), rp = [0, 0, 0];
    for (let k = 0; k < count; k++) {
      samplePose(c, c.duration * k / count, lq, rp);
      palettes.push(computePalette(d.parents, body.joints, lq, rp, new Float32Array(nb * 12)));
    }
    this._hairPalCache = { key, count, palettes };
    return palettes;
  }

  applyHair(deferShirtClear = false) {
    const p = this.state.hair;
    if (!p) { this.hair = null; this._hairCache = null; this.hairMesh.visible = false; return; }
    syncHairColors(this.hairMaterials, p.color, p.style);
    const d = this.data, P = this.body.positions, hb = d.boneIndex.mixamorigHead;
    const needsShirt = hairNeedsShirtClearance(p);
    const fitReady = !deferShirtClear && this.fit.applied === this.fit.requested;
    const sl = this.state.sliders;
    const shapeKey = `${p.style}|${p.length}|${p.volume}`;
    const pKey = needsShirt
      ? `${shapeKey}|${sl.gender}|${sl.height}|${sl.shoulders}|${sl.waist}|${sl.jawWidth}|${sl.noseLength}|${sl.eyeSpacing}|fit:${fitReady ? this.fit.applied : 'pending'}`
      : shapeKey;
    // Sample 32 pure-head vertices (w_head >= 0.999) relative to their own centroid:
    // if the skull shape did not deform (< 0.05 mm) and hair params are unchanged (and the style is
    // 100% head-skinned), translate rigidly with the skull (0.0000 mm error) instead of rebuilding.
    if (!this._hairSampleVerts) {
      const hv = [];
      for (let v = 0; v < d.bodyVertexCount; v++) {
        let w = 0;
        for (let k = 0; k < 4; k++) if (d.skinIndex[v * 4 + k] === hb) w += d.skinWeight[v * 4 + k];
        if (w >= 0.999) hv.push(v);
      }
      const step = Math.max(1, Math.floor(hv.length / 32)), pick = [];
      for (let i = 0; i < hv.length && pick.length < 32; i += step) pick.push(hv[i]);
      this._hairSampleVerts = pick;
    }
    const sv = this._hairSampleVerts;
    const gL = d.meta.groups.find((g) => g.name === 'eye-l'), gR = d.meta.groups.find((g) => g.name === 'eye-r');
    const eyeMid = (g) => {
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (let i = g.start; i < g.start + g.count; i++) {
        const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
        if (z < z0) z0 = z; if (z > z1) z1 = z;
      }
      return [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2];
    };
    let cx = 0, cy = 0, cz = 0;
    for (let i = 0; i < sv.length; i++) {
      const v = sv[i] * 3;
      cx += P[v]; cy += P[v + 1]; cz += P[v + 2];
    }
    cx /= sv.length; cy /= sv.length; cz /= sv.length;
    const sig = new Float32Array((sv.length + 2) * 3);
    for (let i = 0; i < sv.length; i++) {
      const v = sv[i] * 3;
      sig[i * 3] = P[v] - cx; sig[i * 3 + 1] = P[v + 1] - cy; sig[i * 3 + 2] = P[v + 2] - cz;
    }
    const cL = eyeMid(gL), cR = eyeMid(gR);
    sig[sv.length * 3] = cL[0] - cx; sig[sv.length * 3 + 1] = cL[1] - cy; sig[sv.length * 3 + 2] = cL[2] - cz;
    sig[(sv.length + 1) * 3] = cR[0] - cx; sig[(sv.length + 1) * 3 + 1] = cR[1] - cy; sig[(sv.length + 1) * 3 + 2] = cR[2] - cz;
    let h = null, rigidHit = false;
    const c = this._hairCache;
    if (c && c.pKey === pKey && this.hair) {
      let maxD = 0;
      for (let i = 0; i < sig.length; i++) maxD = Math.max(maxD, Math.abs(sig[i] - c.sig[i]));
      if (maxD < 5e-5 && (!needsShirt || (Math.abs(cx - c.cx) < 1e-6 && Math.abs(cy - c.cy) < 1e-6 && Math.abs(cz - c.cz) < 1e-6))) {
        const dx = cx - c.cx, dy = cy - c.cy, dz = cz - c.cz;
        if (dx || dy || dz) {
          const hp = this.hair.positions;
          for (let i = 0; i < hp.length; i += 3) { hp[i] += dx; hp[i + 1] += dy; hp[i + 2] += dz; }
          c.cx = cx; c.cy = cy; c.cz = cz;
        }
        h = this.hair;
        rigidHit = true;
      }
    }
    if (!h) {
      const obstacles = (needsShirt && fitReady)
        ? { shirt: this.state.shirt ? this.fit.last : null, palettes: this._hairWalkPalettes(16) }
        : null;
      h = this.hair = generateHair(d, this.body, p, this.logicalNormals, obstacles);
      this._hairCache = h ? { pKey, sig, cx, cy, cz } : null;
    }
    if (!h) { this.hairMesh.visible = false; return; }
    let g = this.hairMesh.geometry;
    const sameTopo = g.attributes.position && g.attributes.position.count === h.positions.length / 3 && g.index && g.index.count === h.index.length;
    if (rigidHit && sameTopo) {
      g.attributes.position.array.set(h.positions);
      g.attributes.position.needsUpdate = true;
      this.hairMesh.visible = true;
      return;
    }
    if (!sameTopo) {
      g.dispose();
      g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(h.positions.length), 3));
      g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(h.normals.length), 3));
      g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(h.colors.length), 3));
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(h.uv.length), 2));
      g.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint16Array(h.skinIndex.length), 4));
      g.setAttribute('skinWeight', new THREE.BufferAttribute(new Float32Array(h.skinWeight.length), 4));
      g.setIndex(new THREE.BufferAttribute(new Uint32Array(h.index), 1));
      this.hairMesh.geometry = g;
    } else {
      g.index.array.set(h.index);
      g.index.needsUpdate = true;
    }
    g.clearGroups();
    if (h.groups && h.groups.length) {
      for (const gr of h.groups) g.addGroup(gr.start, gr.count, gr.materialIndex);
    } else {
      g.addGroup(0, h.index.length, 0);
    }
    g.attributes.position.array.set(h.positions);
    g.attributes.normal.array.set(h.normals);
    g.attributes.color.array.set(h.colors);
    g.attributes.uv.array.set(h.uv);
    g.attributes.skinIndex.array.set(h.skinIndex);
    g.attributes.skinWeight.array.set(h.skinWeight);
    for (const k of ['position', 'normal', 'color', 'uv', 'skinIndex', 'skinWeight']) g.attributes[k].needsUpdate = true;
    this.hairMesh.visible = true;
  }

  _uploadHeadCard(mesh, data) {
    if (!data) { mesh.visible = false; return; }
    let g = mesh.geometry;
    const sameTopo = g.attributes.position && g.attributes.position.count === data.positions.length / 3 && g.index && g.index.count === data.index.length;
    if (!sameTopo) {
      g.dispose();
      g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(data.positions.length), 3));
      g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(data.normals.length), 3));
      g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(data.colors.length), data.colors.length / (data.positions.length/3)));
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(data.uv.length), 2));
      g.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint16Array(data.skinIndex.length), 4));
      g.setAttribute('skinWeight', new THREE.BufferAttribute(new Float32Array(data.skinWeight.length), 4));
      g.setIndex(new THREE.BufferAttribute(new Uint32Array(data.index), 1));
      mesh.geometry = g;
    } else {
      // Regenerating the same number of strands can change their connectivity.
      g.index.array.set(data.index);
      g.index.needsUpdate = true;
    }
    g.attributes.position.array.set(data.positions);
    g.attributes.normal.array.set(data.normals);
    g.attributes.color.array.set(data.colors);
    g.attributes.uv.array.set(data.uv);
    g.attributes.skinIndex.array.set(data.skinIndex);
    g.attributes.skinWeight.array.set(data.skinWeight);
    for (const k of ['position', 'normal', 'color', 'uv', 'skinIndex', 'skinWeight']) g.attributes[k].needsUpdate = true;
    mesh.visible = true;
  }

  applyBrows() {
    const bp = this.state.eyebrows, lp = this.state.eyelashes;
    this.applyBrowTint();
    const d = this.data, P = this.body.positions, hb = d.boneIndex.mixamorigHead;
    if (!bp && !lp) {
      this.brows = null; this.lashes = null; this._browsCache = null;
      this.browsMesh.visible = false; this.lashesMesh.visible = false;
      return;
    }
    if (!this._hairSampleVerts) {
      const hv = [];
      for (let v = 0; v < d.bodyVertexCount; v++) {
        let w = 0;
        for (let k = 0; k < 4; k++) if (d.skinIndex[v * 4 + k] === hb) w += d.skinWeight[v * 4 + k];
        if (w >= 0.999) hv.push(v);
      }
      const step = Math.max(1, Math.floor(hv.length / 32)), pick = [];
      for (let i = 0; i < hv.length && pick.length < 32; i += step) pick.push(hv[i]);
      this._hairSampleVerts = pick;
    }
    const sv = this._hairSampleVerts;
    const gL = d.meta.groups.find((g) => g.name === 'eye-l'), gR = d.meta.groups.find((g) => g.name === 'eye-r');
    const eyeMid = (g) => {
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (let i = g.start; i < g.start + g.count; i++) {
        const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
      }
      return [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2];
    };
    let cx = 0, cy = 0, cz = 0;
    for (let i = 0; i < sv.length; i++) { const v = sv[i] * 3; cx += P[v]; cy += P[v + 1]; cz += P[v + 2]; }
    cx /= sv.length; cy /= sv.length; cz /= sv.length;
    const sig = new Float32Array((sv.length + 2) * 3);
    for (let i = 0; i < sv.length; i++) { const v = sv[i] * 3; sig[i * 3] = P[v] - cx; sig[i * 3 + 1] = P[v + 1] - cy; sig[i * 3 + 2] = P[v + 2] - cz; }
    const cL = eyeMid(gL), cR = eyeMid(gR);
    sig[sv.length * 3] = cL[0] - cx; sig[sv.length * 3 + 1] = cL[1] - cy; sig[sv.length * 3 + 2] = cL[2] - cz;
    sig[(sv.length + 1) * 3] = cR[0] - cx; sig[(sv.length + 1) * 3 + 1] = cR[1] - cy; sig[(sv.length + 1) * 3 + 2] = cR[2] - cz;
    const gKey = `${this.body.sliders.gender}|${this.body.sliders.jawWidth}|${this.body.sliders.noseLength}|${this.body.sliders.eyeSpacing}`;
    const pKey = `${gKey}|b:${bp ? bp.thickness : 'null'}|l:${lp ? lp.thickness : 'null'}`;
    const c = this._browsCache;
    if (c && c.pKey === pKey) {
      let maxD = 0;
      for (let i = 0; i < sig.length; i++) maxD = Math.max(maxD, Math.abs(sig[i] - c.sig[i]));
      if (maxD < 5e-5) {
        const dx = cx - c.cx, dy = cy - c.cy, dz = cz - c.cz;
        if (dx || dy || dz) {
          for (const [obj, mesh] of [[this.brows, this.browsMesh], [this.lashes, this.lashesMesh]]) {
            if (!obj) continue;
            const op = obj.positions;
            for (let i = 0; i < op.length; i += 3) { op[i] += dx; op[i + 1] += dy; op[i + 2] += dz; }
            if (mesh.geometry.attributes.position) {
              mesh.geometry.attributes.position.array.set(op);
              mesh.geometry.attributes.position.needsUpdate = true;
            }
          }
          c.cx = cx; c.cy = cy; c.cz = cz;
        }
        return;
      }
    }
    this.brows = bp ? generateBrows(d, this.body, bp, this.logicalNormals) : null;
    this.lashes = lp ? generateLashes(d, this.body, lp, this.logicalNormals) : null;
    this._browsCache = { pKey, sig, cx, cy, cz };
    this._uploadHeadCard(this.browsMesh, this.brows);
    this._uploadHeadCard(this.lashesMesh, this.lashes);
  }

  /** Trouser parameters (see TROUSERS_DEFAULTS), or null to take the trousers off. */
  setTrousers(partial) {
    if (partial === null) {
      this.state.trousers = null;
      this.applyGarmentMaterials();
      this.requestFit();
      this.onState && this.onState(this.state);
      return;
    }
    const prev = this.state.trousers;
    const prevOpt = hasGarmentMaterial(prev);
    const merged = mergeGarmentUpdate(prev, partial, GARMENT_MATERIAL_DEFAULTS.trousers);
    this.state.trousers = trousersParams(merged);
    const nextOpt = hasGarmentMaterial(this.state.trousers);
    const needFit = !prev || !sameFitParams(prev, this.state.trousers);
    if (!needFit && prevOpt !== nextOpt && this.fit && this.fit.garments.trousers) {
      this.applyGarment(this.trousersMesh, this.fit.garments.trousers, nextOpt);
    }
    this.applyGarmentMaterials();
    if (needFit) this.requestFit();
    this.onState && this.onState(this.state);
  }

  // ----------------------------------------------------------- garment fit
  setupWorker() {
    this.worker = null;
    if (query.get('worker') === '0' || typeof Worker === 'undefined') return;
    try {
      this.worker = new Worker(new URL('./garment/worker.js', import.meta.url), { type: 'module' });
      this.worker.onmessage = (ev) => this.onFitDone(ev.data);
      this.worker.onerror = (ev) => { console.warn('garment worker failed, fitting on the main thread', ev.message); this.worker = null; this.fit.running = false; this.pumpFit(); };
    } catch (e) { this.worker = null; }
  }

  fitInput() {
    const d = this.data, body = this.body, nb = d.bones.length, c = this.ensureClip(this.state.clip).data;
    const palettes = [];
    const lq = new Float32Array(nb * 4), rp = [0, 0, 0];
    for (let k = 0; k < FIT_PHASES; k++) {
      samplePose(c, c.duration * k / FIT_PHASES, lq, rp);
      palettes.push(computePalette(d.parents, body.joints, lq, rp, new Float32Array(nb * 12)));
    }
    return {
      positions: body.positions.slice(), bodyTris: d.bodyTris, bodyVertexCount: d.bodyVertexCount,
      skinIndex: d.skinIndex, skinWeight: d.skinWeight, joints: body.joints.slice(),
      parents: d.parents, boneNames: d.bones.map((b) => b.name), waistHeight: body.measurements.waistHeightM,
      stature: body.measurements.heightCm / 100, palettes, params: this.state.shirt,
      garments: { shirt: this.state.shirt, trousers: this.state.trousers },
    };
  }

  requestFit() { this.liveShirt.reset(); this.fit.requested++; this.pumpFit(); }

  pumpFit() {
    const f = this.fit;
    if (f.running || f.applied === f.requested) return;
    f.running = true;
    const id = f.requested;
    const input = this.fitInput();
    if (this.worker) this.worker.postMessage({ id, input });
    else setTimeout(() => { try { this.onFitDone({ id, ok: true, result: fitOutfit(input) }); } catch (e) { this.onFitDone({ id, ok: false, error: String(e && e.stack || e) }); } }, 0);
  }

  onFitDone(msg) {
    const f = this.fit;
    f.running = false;
    if (!msg.ok) { f.error = msg.error; console.error('garment fit failed:', msg.error); f.applied = msg.id; } else if (msg.id === f.requested) {
      f.error = null; f.applied = msg.id; this.applyFit(msg.result);
    }
    if (f.applied !== f.requested) { this.pumpFit(); return; }
    const w = f.waiters; f.waiters = [];
    w.forEach((r) => r());
    this.onFit && this.onFit(f.last, f.error);
  }

  applyFit(out) {
    this.fit.garments = out;
    this.fit.last = out.shirt;
    this.applyGarment(this.shirtMesh, out.shirt, hasGarmentMaterial(this.state.shirt));
    this.syncSleeves();
    this.applyGarment(this.trousersMesh, out.trousers, hasGarmentMaterial(this.state.trousers));
    this.applyGarmentMaterials();
    if (hairNeedsShirtClearance(this.state.hair)) this.applyHair();
  }

  /**
   * Upload garment geometry. When `useTextured` is true (explicit opt-in `material`), expand
   * seam-split panel UVs via `renderToWelded`, keeping welded positions, normals, skinning and
   * any morph deltas identical across split seams. When false, keep the exact legacy welded layout.
   */
  applyGarment(mesh, r, useTextured = false) {
    if (!r) { mesh.visible = false; return; }
    const r2w = (useTextured && r.renderToWelded) ? r.renderToWelded : null;
    const nr = r2w ? r2w.length : r.positions.length / 3;
    const idx = (r2w && r.renderIndex) ? r.renderIndex : r.index;
    const uvSrc = (r2w && r.renderUV) ? r.renderUV : r.uv;
    let g = mesh.geometry;
    if (g.morphAttributes.position || !g.attributes.position || g.attributes.position.count !== nr || !g.index || g.index.count !== idx.length) {
      g.dispose();
      g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(nr * 3), 3));
      g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nr * 3), 3));
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(nr * 2), 2));
      g.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint16Array(nr * 4), 4));
      g.setAttribute('skinWeight', new THREE.BufferAttribute(new Float32Array(nr * 4), 4));
      g.setIndex(new THREE.BufferAttribute(new Uint32Array(idx.length), 1));
      mesh.geometry = g;
    }
    if (r2w) {
      const wn = computeVertexNormals(r.positions, r.index);
      expandWeldedAttribute(r.positions, r2w, 3, g.attributes.position.array);
      expandWeldedAttribute(wn, r2w, 3, g.attributes.normal.array);
      expandWeldedAttribute(r.skinIndex, r2w, 4, g.attributes.skinIndex.array);
      expandWeldedAttribute(r.skinWeight, r2w, 4, g.attributes.skinWeight.array);
      g.userData.renderToWelded = Uint32Array.from(r2w);
    } else {
      g.attributes.position.array.set(r.positions);
      computeVertexNormals(r.positions, r.index, g.attributes.normal.array);
      g.attributes.skinIndex.array.set(r.skinIndex);
      g.attributes.skinWeight.array.set(r.skinWeight);
      delete g.userData.renderToWelded;
    }
    g.attributes.uv.array.set(uvSrc);
    g.index.array.set(idx);
    g.index.needsUpdate = true;
    for (const k of ['position', 'normal', 'uv', 'skinIndex', 'skinWeight']) g.attributes[k].needsUpdate = true;
    applyGarmentMorphTargets(mesh, r2w, r.morphTargets || null);
    mesh.visible = true;
  }

  /** Resolves when the garments on screen match the current sliders. */
  whenIdle() {
    const f = this.fit;
    if (!f.running && f.applied === f.requested) return Promise.resolve();
    return new Promise((r) => f.waiters.push(r));
  }

  // ------------------------------------------------------------- playback
  // Keep the skeleton mixer independent of the shirt. Refitting may change
  // the geometry or remove it while the same animation continues playing.
  sleeveTrack(entry) {
    if (entry.sleeves?.version !== this.bodyVersion) {
      const { times, weights } = sampleSleeveTrack(this.data, this.body, entry.data);
      const track = new THREE.NumberKeyframeTrack('Shirt.morphTargetInfluences', times, weights);
      entry.sleeves = { version: this.bodyVersion, track, sampler: track.createInterpolant() };
    }
    return entry.sleeves;
  }

  syncSleeves() {
    if (this.fadingFrom && this.fadingFrom.action.getEffectiveWeight() === 0) this.finishPreviewFade();
    if (!this.shirtMesh.visible || !this.fit.last?.morphTargets) return;
    const w = this.shirtMesh.morphTargetInfluences;
    if (this.atRest) { w.fill(0); return; }
    const values = this.sleeveTrack(this.ensureClip(this.clipData.name)).sampler.evaluate(this.action.time);
    const from = this.fadingFrom;
    if (from) {
      const previous = this.sleeveTrack(from).sampler.evaluate(from.action.time);
      const a = from.action.getEffectiveWeight(), b = this.action.getEffectiveWeight();
      for (let i = 0; i < w.length; i++) w[i] = previous[i] * a + values[i] * b;
    } else {
      for (let i = 0; i < w.length; i++) w[i] = values[i];
    }
  }

  setShirtProxy(enabled) {
    this.liveShirt.useProxy = !!enabled;
    this.setLiveShirt(enabled || this.liveShirt.enabled);
  }

  setLiveShirt(enabled) {
    if (!enabled) this.liveShirt.useProxy = false;
    this.liveShirt.enabled = !!enabled;
    this.liveShirt.reset();
    if (enabled && this.state.shirt && !this.state.shirt.sleeveCorrection) {
      this.setShirt({ sleeveCorrection: true });
    } else {
      this.onState?.(this.state);
    }
  }

  frame() {
    const dt = this.clock.getDelta();
    // The exporter temporarily poses the live skeleton at rest. Preserve the last displayed frame.
    if (this.activeGLBExport) return;
    if (this.playing) { this.mixer.update(dt); this.atRest = false; this.syncSleeves(); }
    if (this.frameLog) this.frameLog.push({ dt, mixerTime: this.mixer.time, actionTime: this.action.time, playing: this.playing, sliders: { ...this.state.sliders } });
    if (this.liveShirt.enabled) this.liveShirt.prepare();
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  setPlaying(p) { this.playing = !!p; if (this.playing) this.clock.getDelta(); }

  /** Pause and show the clip at time t (seconds). */
  setTime(t) {
    this.finishPreviewFade();
    this.playing = false;
    this.action.time = ((t % this.clipData.duration) + this.clipData.duration) % this.clipData.duration;
    this.mixer.update(0);
    this.atRest = false;
    this.syncSleeves();
    this.character.updateMatrixWorld(true);
  }

  /** Pause and show the bind (rest) pose. */
  setRestPose() {
    this.finishPreviewFade();
    this.liveShirt.reset();
    this.atRest = true;
    this.syncSleeves();
    this.playing = false;
    // Force a fresh comparison against the displayed bind pose on the next seek.
    // Otherwise a seek to the previous time can leave unchanged tracks at rest.
    const { time, paused, enabled } = this.action;
    this.action.stop();
    const J = this.body.joints, r = this.clipData.rootBone;
    this.bones.forEach((b) => b.quaternion.identity());
    this.rootBone.position.set(J[r * 3], J[r * 3 + 1], J[r * 3 + 2]);
    this.action.time = time;
    this.action.paused = paused;
    this.action.enabled = enabled;
    this.action.play();
    this.character.updateMatrixWorld(true);
  }

  renderNow() {
    if (this.liveShirt.enabled) this.liveShirt.prepare();
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  // ---------------------------------------------------- measurement access
  /** CPU-skinned body, shirt and trousers vertices for the pose currently on the skeleton. */
  capture() {
    const cap = this.captureRaw();
    if (this.liveShirt.enabled) cap.shirt = this.liveShirt.prepare(cap);
    return cap;
  }

  captureRaw(garmentsOnly = false, pose = null) {
    const d = this.data, s = pose?.scratch || this.scratch, nb = d.bones.length;
    const { bones, rootBone, influences } = pose || {
      bones: this.bones, rootBone: this.rootBone, influences: this.shirtMesh.morphTargetInfluences,
    };
    for (let b = 0; b < nb; b++) {
      const q = bones[b].quaternion;
      s.localQ[b * 4] = q.x; s.localQ[b * 4 + 1] = q.y; s.localQ[b * 4 + 2] = q.z; s.localQ[b * 4 + 3] = q.w;
    }
    const rp = rootBone.position;
    computePalette(d.parents, this.body.joints, s.localQ, [rp.x, rp.y, rp.z], s.palette, s.fk);
    const nBody = d.bodyVertexCount;
    const bodyOut = skinPoints(this.body.positions, d.skinIndex, d.skinWeight, s.palette, new Float32Array(nBody * 3), nBody);
    const r = this.fit.last;
    const shirtOut = r ? skinPoints(posedShirt(r, influences), r.skinIndex, r.skinWeight, s.palette, new Float32Array(r.positions.length)) : new Float32Array(0);
    const t = this.fit.garments.trousers;
    const trousersOut = t ? skinPoints(t.positions, t.skinIndex, t.skinWeight, s.palette, new Float32Array(t.positions.length)) : new Float32Array(0);
    if (garmentsOnly) return { body: bodyOut, shirt: shirtOut, trousers: trousersOut, palette: s.palette };
    const h = this.hair;
    const hairOut = h ? skinPoints(h.positions, h.skinIndex, h.skinWeight, s.palette, new Float32Array(h.positions.length)) : new Float32Array(0);
    const bh = this.beard;
    const beardOut = bh ? skinPoints(bh.positions, bh.skinIndex, bh.skinWeight, s.palette, new Float32Array(bh.positions.length)) : new Float32Array(0);
    const br = this.brows;
    const browsOut = br ? skinPoints(br.positions, br.skinIndex, br.skinWeight, s.palette, new Float32Array(br.positions.length)) : new Float32Array(0);
    const la = this.lashes;
    const lashesOut = la ? skinPoints(la.positions, la.skinIndex, la.skinWeight, s.palette, new Float32Array(la.positions.length)) : new Float32Array(0);
    return { body: bodyOut, shirt: shirtOut, trousers: trousersOut, hair: hairOut, beard: beardOut, brows: browsOut, lashes: lashesOut, palette: s.palette.slice() };
  }

  // ------------------------------------------------------------ save/load
  toJSON() {
    return makeCharacter({
      name: this.state.name, seed: this.state.seed, sliders: this.state.sliders, portrait: this.state.portrait, skin: this.state.skin, eyes: this.state.eyes, hair: this.state.hair, beard: this.state.beard, eyebrows: this.state.eyebrows, eyelashes: this.state.eyelashes, shirt: this.state.shirt, trousers: this.state.trousers, clip: this.state.clip, clips: this.state.clips,
      measurements: roundAll(this.body.measurements), pattern: this.fit.last ? this.fit.last.pattern : null, trousersPattern: this.fit.garments.trousers ? this.fit.garments.trousers.pattern : null,
    });
  }

  async loadJSON(doc) {
    const c = readCharacter(doc, { validClips: this.validClipNames() });
    this.state.name = c.name;
    this.state.seed = c.seed;
    this.state.portrait = c.portrait;
    this.state.skin = c.skin;
    this.state.eyes = c.eyes;
    applySkinAppearance(this.skinMaterial, c.skin);
    const eHex = c.eyes.color;
    let eTex = this._eyeTextures.get(eHex);
    if (!eTex) { eTex = eyeTexture(eHex); this._eyeTextures.set(eHex, eTex); }
    if (this.eyeMaterial.map !== eTex) { this.eyeMaterial.map = eTex; this.eyeMaterial.needsUpdate = true; }
    this.state.hair = c.hair;
    if (c.hair && c.hair.color) this._lastHairColor = c.hair.color;
    else this._lastHairColor = HAIR_DEFAULTS.color;
    this.state.beard = c.beard;
    this.state.eyebrows = c.eyebrows;
    this.state.eyelashes = c.eyelashes;
    this.state.shirt = c.shirt;
    this.state.trousers = c.trousers;
    if (!hasGarmentMaterial(this.state.shirt)) this.applyGarmentMaterial('shirt', this.state.shirt, null);
    if (!hasGarmentMaterial(this.state.trousers)) this.applyGarmentMaterial('trousers', this.state.trousers, null);
    this.state.clip = c.clip;
    this.state.clips = c.clips;
    this.state.sliders = clampSliders({ ...this.state.sliders, ...c.sliders });
    this.body.update(this.state.sliders, this.state.portrait);
    this.applyBody();
    this.switchPreviewClip(c.clip);
    this.requestFit();
    this.onState && this.onState(this.state);
    await this.whenIdle();
    return this.state;
  }

  // --------------------------------------------------------------- export
  async exportGLB() {
    // Only one caller can borrow the live skeleton. A failed export must not block the next one.
    while (this.activeGLBExport) await this.activeGLBExport.catch(() => {});
    this.activeGLBExport = this.buildRestPoseGLB();
    try {
      return await this.activeGLBExport;
    } finally {
      this.activeGLBExport = null;
      this.clock.getDelta();
    }
  }

  async buildRestPoseGLB() {
    await this.whenIdle();
    const d = this.data, J = this.body.joints;
    // Pause playback and export from the rest pose so frame() cannot advance the mixer
    // while GLTFExporter awaits async texture encoding, keeping node transforms and IBMs aligned.
    const savedPlaying = this.playing;
    this.playing = false;
    const saved = this.bones.map((b) => b.quaternion.clone());
    const savedRoot = this.rootBone.position.clone();
    const w = this.shirtMesh.visible && this.fit.last?.morphTargets ? this.shirtMesh.morphTargetInfluences : null;
    const savedWeights = w?.slice();
    w?.fill(0);
    this.bones.forEach((b) => b.quaternion.identity());
    const r = this.clipData.rootBone;
    this.rootBone.position.set(J[r * 3], J[r * 3 + 1], J[r * 3 + 2]);
    this.character.updateMatrixWorld(true);
    try {
      const animations = this.activeClipNames().map((name) => {
        const entry = this.ensureClip(name), clip = entry.three;
        if (!w) return clip;
        return new THREE.AnimationClip(clip.name, clip.duration, [...clip.tracks, this.sleeveTrack(entry).track]);
      });
      const exporter = new GLTFExporter();
      const raw = await exporter.parseAsync(this.character, { binary: true, animations, onlyVisible: true });
      const opted = { skin: this.skinMaterial };
      if (hasGarmentMaterial(this.state.shirt)) opted.shirt = this.shirtOptInMaterial;
      if (hasGarmentMaterial(this.state.trousers)) opted.trousers = this.trousersOptInMaterial;
      return canonicalizeGLB(ensureMaterialFactors(raw, opted));
    } finally {
      this.bones.forEach((b, i) => b.quaternion.copy(saved[i]));
      this.rootBone.position.copy(savedRoot);
      if (w) savedWeights.forEach((value, i) => { w[i] = value; });
      this.character.updateMatrixWorld(true);
      this.playing = savedPlaying;
      if (savedPlaying) this.clock.getDelta();
      void d;
    }
  }
}

/**
 * Attach (or clear) welded morph target relative deltas on a garment `SkinnedMesh`, mapping every
 * position and normal delta through `renderToWelded` so split UV seam vertices move identically.
 */
export function applyGarmentMorphTargets(mesh, renderToWelded, morphTargets) {
  const g = mesh && mesh.geometry;
  if (!g) return;
  const expanded = expandWeldedMorphTargets(morphTargets, renderToWelded);
  if (!expanded.length) {
    if (mesh.morphTargetInfluences || g.morphAttributes?.position || g.morphAttributes?.normal) {
      g.morphAttributes = {};
      g.morphTargetsRelative = false;
      mesh.morphTargetDictionary = undefined;
      mesh.morphTargetInfluences = undefined;
    }
    return;
  }
  const posAttrs = [], norAttrs = [];
  let hasNorm = false;
  for (const mt of expanded) {
    const pa = new THREE.BufferAttribute(mt.position, 3);
    pa.name = mt.name;
    posAttrs.push(pa);
    if (mt.normal) {
      hasNorm = true;
      const na = new THREE.BufferAttribute(mt.normal, 3);
      na.name = mt.name;
      norAttrs.push(na);
    }
  }
  g.morphTargetsRelative = true;
  g.morphAttributes = { position: posAttrs, ...(hasNorm && norAttrs.length === posAttrs.length ? { normal: norAttrs } : {}) };
  mesh.updateMorphTargets();
  for (let i = 0; i < expanded.length; i++) mesh.morphTargetInfluences[i] = expanded[i].influence;
}

/**
 * Ensure the skin and opted-in garments explicitly write baseColorFactor, metallicFactor and
 * roughnessFactor, fold Three.js scalar `material.sheen` into `KHR_materials_sheen.sheenColorFactor`
 * (GLTFExporter 0.187 omits scalar intensity), and strip internal `_*` keys from `extras`.
 * Restrict the correction to these materials. The other slots pass through unchanged.
 */
function ensureMaterialFactors(arrayBuffer, materials) {
  const dv = new DataView(arrayBuffer);
  if (arrayBuffer.byteLength < 20 || dv.getUint32(0, true) !== 0x46546c67) return arrayBuffer;
  const jsonLen = dv.getUint32(12, true);
  if (dv.getUint32(16, true) !== 0x4e4f534a) return arrayBuffer;
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(arrayBuffer, 20, jsonLen)));
  let changed = false;
  for (const m of (json.materials || [])) {
    if (!Object.prototype.hasOwnProperty.call(materials, m.name)) continue;
    const src = materials[m.name];
    if (!src) continue;
    if (!m.pbrMetallicRoughness) { m.pbrMetallicRoughness = {}; changed = true; }
    const pbr = m.pbrMetallicRoughness;
    if (pbr.baseColorFactor === undefined) { pbr.baseColorFactor = [1, 1, 1, 1]; changed = true; }
    if (pbr.metallicFactor === undefined) { pbr.metallicFactor = 0; changed = true; }
    if (pbr.roughnessFactor === undefined) { pbr.roughnessFactor = 1; changed = true; }
    const sheen = m.extensions && m.extensions.KHR_materials_sheen;
    if (sheen && Array.isArray(sheen.sheenColorFactor) && Number.isFinite(src.sheen) && src.sheen !== 1) {
      sheen.sheenColorFactor = sheen.sheenColorFactor.map((c) => c * src.sheen);
      changed = true;
    }
    if (m.extras && typeof m.extras === 'object') {
      for (const k of Object.keys(m.extras)) {
        if (k.startsWith('_')) { delete m.extras[k]; changed = true; }
      }
      if (Object.keys(m.extras).length === 0) { delete m.extras; changed = true; }
    }
  }
  if (!changed) return arrayBuffer;
  const enc = new TextEncoder().encode(JSON.stringify(json));
  const padLen = (enc.byteLength + 3) & ~3;
  const rest = new Uint8Array(arrayBuffer, 20 + jsonLen);
  const out = new ArrayBuffer(20 + padLen + rest.byteLength);
  const odv = new DataView(out);
  odv.setUint32(0, 0x46546c67, true);
  odv.setUint32(4, dv.getUint32(4, true), true);
  odv.setUint32(8, out.byteLength, true);
  odv.setUint32(12, padLen, true);
  odv.setUint32(16, 0x4e4f534a, true);
  const u8 = new Uint8Array(out);
  u8.set(enc, 20);
  for (let i = enc.byteLength; i < padLen; i++) u8[20 + i] = 0x20;
  u8.set(rest, 20 + padLen);
  return out;
}

function mergeGarmentUpdate(prev, partial, matFallback) {
  const next = { ...(prev || {}), ...(partial || {}) };
  if (partial && Object.prototype.hasOwnProperty.call(partial, 'material')) {
    if (partial.material === null) {
      delete next.material;
    } else if (typeof partial.material === 'object' && !Array.isArray(partial.material)) {
      const pm = hasGarmentMaterial(prev) ? prev.material : matFallback;
      const upd = { ...pm, ...partial.material };
      if (partial.material.pattern !== undefined && typeof partial.material.pattern === 'object' && partial.material.pattern !== null && !Array.isArray(partial.material.pattern)) {
        upd.pattern = { ...(pm.pattern || matFallback.pattern || {}), ...partial.material.pattern };
      }
      // Switching fabric without specifying roughness adopts the new fabric's preset roughness
      // only when the previous garment was still on its own fabric preset (or newly opting in).
      if (partial.material.fabric !== undefined && partial.material.roughness === undefined && partial.material.fabric !== pm.fabric) {
        const prevPreset = FABRIC_PRESETS[pm.fabric];
        if (prevPreset && Math.abs(pm.roughness - prevPreset.roughness) < 1e-9) delete upd.roughness;
      }
      next.material = materialParams(upd, matFallback);
    } else if (partial.material === undefined) {
      if (hasGarmentMaterial(prev)) next.material = prev.material;
      else delete next.material;
    }
  }
  return next;
}

function sameFitParams(a, b) {
  const strip = (o) => { const { material: _m, ...rest } = o; return rest; };
  return JSON.stringify(strip(a)) === JSON.stringify(strip(b));
}

function roundAll(o) { return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Math.round(v * 1000) / 1000])); }

/**
 * Deterministic pure-JS eye texture (512x512 RGBA DataTexture, no 2D canvas
 * gradients or strokes, which vary by 1 LSB across Chrome processes).
 */
function eyeTexture(hex = EYE_DEFAULTS.color) {
  const S = 512, cx = S / 2, cy = S / 2, irisR = 0.24 * S, pupilR = irisR * 0.36;
  const clamp = (v, lo, hi) => (v < lo ? lo : (v > hi ? hi : v));
  const u8 = (v) => clamp(Math.round(v * 255), 0, 255);
  const isDefault = hex.toLowerCase() === EYE_DEFAULTS.color;
  const [br, bg, bb] = hexToRgb(hex);
  const mix = (k, lift = 0, a = 1) => [u8(br * k + lift), u8(bg * k + lift), u8(bb * k + lift), a];
  // Interpolate colour separately from alpha as in the original eye. Premultiplying
  // early darkens the feathered transition into the sclera.
  const prepStops = (stops) => stops.map(([t, r, g, b, a = 1]) => [t, r, g, b, a]);
  const sampleStops = (stops, t, out) => {
    if (t <= stops[0][0]) { const s = stops[0]; out[0] = s[1]; out[1] = s[2]; out[2] = s[3]; out[3] = s[4]; return; }
    const last = stops.length - 1;
    if (t >= stops[last][0]) { const s = stops[last]; out[0] = s[1]; out[1] = s[2]; out[2] = s[3]; out[3] = s[4]; return; }
    for (let i = 0; i < last; i++) {
      const a = stops[i], b = stops[i + 1];
      if (t <= b[0]) {
        const f = (t - a[0]) / (b[0] - a[0]);
        out[0] = a[1] + (b[1] - a[1]) * f;
        out[1] = a[2] + (b[2] - a[2]) * f;
        out[2] = a[3] + (b[3] - a[3]) * f;
        out[3] = a[4] + (b[4] - a[4]) * f;
        return;
      }
    }
  };

  const scleraStops = prepStops([
    [0, 0xf2, 0xee, 0xe8, 1],
    [0.28, 0xed, 0xe7, 0xdf, 1],
    [0.65, 0xe2, 0xd4, 0xcc, 1],
    [1, 0xd3, 0xba, 0xb2, 1],
  ]);
  const featherStops = prepStops([
    [0, ...(isDefault ? [34, 24, 17, 0.92] : mix(0.24, 0, 0.92))],
    [0.55, ...(isDefault ? [56, 42, 32, 0.45] : mix(0.42, 0, 0.45))],
    [1, 235, 228, 220, 0],
  ]);
  const irisStops = prepStops(isDefault ? [
    [0, 0x5a, 0x3d, 0x24, 1],
    [0.22, 0x8b, 0x61, 0x38, 1],
    [0.45, 0x78, 0x52, 0x31, 1],
    [0.76, 0x5c, 0x3f, 0x26, 1],
    [0.90, 0x2e, 0x20, 0x16, 1],
    [1, 0x1e, 0x15, 0x0f, 1],
  ] : [
    [0, ...mix(0.70)],
    [0.22, ...mix(1.12, 0.04)],
    [0.45, ...mix(1.00)],
    [0.76, ...mix(0.74)],
    [0.90, ...mix(0.36)],
    [1, ...mix(0.22)],
  ]);
  const collStops = prepStops([
    [0, ...(isDefault ? [176, 128, 74, 0.26] : [u8(br * 1.18 + 0.10), u8(bg * 1.16 + 0.09), u8(bb * 1.12 + 0.06), 0.24])],
    [0.45, ...(isDefault ? [150, 104, 58, 0.14] : mix(1.08, 0.05, 0.14))],
    [1, 0, 0, 0, 0],
  ]);
  const pupStops = prepStops([
    [0, 0x07, 0x06, 0x07, 1],
    [0.82, 0x0a, 0x08, 0x08, 1],
    [1, 20, 14, 10, 0],
  ]);

  const buf = new Float64Array(S * S * 3);
  const tmp = [0, 0, 0, 0];
  const sc0 = irisR * 0.95, scSpan = S * 0.5 - sc0;
  const fe0 = irisR * 0.92, fe1 = irisR * 1.07, feSpan = fe1 - fe0;
  const ir0 = pupilR * 0.9, irSpan = irisR - ir0;

  // 1. Sclera + outer limbus feather + iris base
  for (let y = 0; y < S; y++) {
    const dy = (y + 0.5) - cy;
    for (let x = 0; x < S; x++) {
      const dx = (x + 0.5) - cx;
      const dist = Math.hypot(dx, dy);
      sampleStops(scleraStops, (dist - sc0) / scSpan, tmp);
      let r = tmp[0], g = tmp[1], b = tmp[2];
      if (dist < fe1 + 0.5) {
        const cov = clamp(fe1 + 0.5 - dist, 0, 1);
        sampleStops(featherStops, (dist - fe0) / feSpan, tmp);
        const a = tmp[3] * cov;
        if (a > 0) { const ia = 1 - a; r = r * ia + tmp[0] * a; g = g * ia + tmp[1] * a; b = b * ia + tmp[2] * a; }
      }
      if (dist < irisR + 0.5) {
        const cov = clamp(irisR + 0.5 - dist, 0, 1);
        sampleStops(irisStops, (dist - ir0) / irSpan, tmp);
        const ia = 1 - cov;
        r = r * ia + tmp[0] * cov; g = g * ia + tmp[1] * cov; b = b * ia + tmp[2] * cov;
      }
      const o = (y * S + x) * 3;
      buf[o] = r; buf[o + 1] = g; buf[o + 2] = b;
    }
  }

  // 2. Deterministic radial stroma fibres (exact same mulberry32 sequence as before)
  let seed = 31415926;
  const rand = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const clipR = irisR * 0.96;
  for (let i = 0; i < 220; i++) {
    const a0 = (i / 220) * Math.PI * 2 + (rand() - 0.5) * 0.04;
    const r0 = pupilR * (0.95 + rand() * 0.25), r1 = irisR * (0.72 + rand() * 0.24);
    const bright = rand();
    let col;
    if (isDefault) {
      col = bright > 0.55 ? [182, 134, 80, 0.14 + rand() * 0.22]
        : (bright > 0.25 ? [130, 88, 48, 0.16 + rand() * 0.20] : [38, 24, 14, 0.18 + rand() * 0.24]);
    } else {
      col = bright > 0.55 ? mix(1.30, 0.12, +(0.16 + rand() * 0.22).toFixed(3))
        : (bright > 0.25 ? mix(1.06, 0.03, +(0.16 + rand() * 0.20).toFixed(3)) : mix(0.38, 0, +(0.18 + rand() * 0.24).toFixed(3)));
    }
    const halfW = (0.8 + rand() * 1.8) * 0.5;
    const x0 = cx + Math.cos(a0) * r0, y0 = cy + Math.sin(a0) * r0;
    // The original painter jitters x and y independently. Consuming one draw here
    // instead of two shifts the seeded pattern of every subsequent iris fibre.
    const x1 = cx + Math.cos(a0 + (rand() - 0.5) * 0.03) * r1;
    const y1 = cy + Math.sin(a0 + (rand() - 0.5) * 0.03) * r1;
    const sx = x1 - x0, sy = y1 - y0, segLen = Math.hypot(sx, sy);
    if (segLen < 1e-6) continue;
    const ux = sx / segLen, uy = sy / segLen;
    const pad = halfW + 1.5;
    const minX = Math.max(0, Math.floor(Math.min(x0, x1) - pad));
    const maxX = Math.min(S - 1, Math.ceil(Math.max(x0, x1) + pad));
    const minY = Math.max(0, Math.floor(Math.min(y0, y1) - pad));
    const maxY = Math.min(S - 1, Math.ceil(Math.max(y0, y1) + pad));
    for (let y = minY; y <= maxY; y++) {
      const py = y + 0.5, cdy = py - cy;
      for (let x = minX; x <= maxX; x++) {
        const px = x + 0.5, cdx = px - cx;
        const cdist = Math.hypot(cdx, cdy);
        if (cdist >= clipR + 0.5) continue;
        const rx = px - x0, ry = py - y0;
        const along = rx * ux + ry * uy;
        const perp = Math.abs(rx * uy - ry * ux);
        const covPerp = clamp(halfW - perp + 0.5, 0, 1);
        if (covPerp <= 0) continue;
        const covAlong = clamp(Math.min(along, segLen - along) + 0.5, 0, 1);
        if (covAlong <= 0) continue;
        const a = col[3] * covPerp * covAlong * clamp(clipR + 0.5 - cdist, 0, 1);
        if (a <= 0) continue;
        const o = (y * S + x) * 3, ia = 1 - a;
        buf[o] = buf[o] * ia + col[0] * a;
        buf[o + 1] = buf[o + 1] * ia + col[1] * a;
        buf[o + 2] = buf[o + 2] * ia + col[2] * a;
      }
    }
  }

  // 3. Collarette ring + deep black pupil + quantise to RGBA Uint8Array
  const co0 = pupilR * 1.15, co1 = irisR * 0.62, coSpan = co1 - co0;
  const pu0 = pupilR * 0.88, pu1 = pupilR * 1.05, puSpan = pu1 - pu0;
  const data = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) {
    const dy = (y + 0.5) - cy;
    for (let x = 0; x < S; x++) {
      const dx = (x + 0.5) - cx;
      const dist = Math.hypot(dx, dy);
      const o3 = (y * S + x) * 3;
      let r = buf[o3], g = buf[o3 + 1], b = buf[o3 + 2];
      if (dist < co1 + 0.5) {
        const cov = clamp(co1 + 0.5 - dist, 0, 1);
        sampleStops(collStops, (dist - co0) / coSpan, tmp);
        const a = tmp[3] * cov;
        if (a > 0) { const ia = 1 - a; r = r * ia + tmp[0] * a; g = g * ia + tmp[1] * a; b = b * ia + tmp[2] * a; }
      }
      if (dist < pu1 + 0.5) {
        const cov = clamp(pu1 + 0.5 - dist, 0, 1);
        sampleStops(pupStops, (dist - pu0) / puSpan, tmp);
        const a = tmp[3] * cov;
        if (a > 0) { const ia = 1 - a; r = r * ia + tmp[0] * a; g = g * ia + tmp[1] * a; b = b * ia + tmp[2] * a; }
      }
      const o4 = (y * S + x) * 4;
      data[o4] = clamp(Math.round(r), 0, 255);
      data[o4 + 1] = clamp(Math.round(g), 0, 255);
      data[o4 + 2] = clamp(Math.round(b), 0, 255);
      data[o4 + 3] = 255;
    }
  }
  // curved upper-eyelid ambient occlusion cast shadow (top of eyeball is y < cy; flipY=false matches glTF 2.0)
  // plus subtle lower-eyelid crease AO so eyes read as relaxed & dimensional in both Three.js and Blender Eevee
  const ed = data;
  const ss = (a, b, x) => { const u = Math.max(0, Math.min(1, (x - a) / (b - a))); return u * u * (3 - 2 * u); };
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const nx = (x - cx) / (S * 0.44);
      const archPx = 20.0 * Math.min(1.4, nx * nx);
      const yEff = y - archPx;
      const upSh = (1.0 - ss(136, 244, yEff)) * 0.40;
      const loSh = ss(376, 434, y + archPx * 0.35) * 0.14;
      const sh = Math.min(0.55, upSh + loSh);
      if (sh > 0.001) {
        const o = (y * S + x) * 4;
        ed[o] = Math.round(ed[o] * (1.0 - sh * 0.90));
        ed[o + 1] = Math.round(ed[o + 1] * (1.0 - sh * 0.96));
        ed[o + 2] = Math.round(ed[o + 2] * (1.0 - sh * 1.00));
      }
    }
  }
  const t = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
  t.colorSpace = THREE.SRGBColorSpace;
  t.flipY = false;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

export { SLIDERS };
