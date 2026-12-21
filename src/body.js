// The editable body: Blender Studio realistic base mesh (female / male blend)
// + morph targets transferred from MakeHuman/MPFB + joints that are recomputed
// from the morphed mesh (each joint is a fixed weighted mean of skin vertices).
// Pure JS (no three.js).
import { sculptPortrait } from './portrait.js';
import { planeSection, convexHull, perimeter } from './geom/section.js';

export const SLIDERS = {
  gender:     { min: 0,  max: 1, default: 0.5, label: 'Gender (female - male)' },
  height:     { min: -1, max: 1, default: 0,   label: 'Height' },
  shoulders:  { min: -1, max: 1, default: 0,   label: 'Shoulder width' },
  waist:      { min: -1, max: 1, default: 0,   label: 'Waist' },
  jawWidth:   { min: -1, max: 1, default: 0,   label: 'Jaw width' },
  noseLength: { min: -1, max: 1, default: 0,   label: 'Nose length' },
  eyeSpacing: { min: -1, max: 1, default: 0,   label: 'Eye spacing' },
};
// MakeHuman's height targets (transferred to this body) run from about 1.2 m to
// 2.3 m.  The slider uses the adult part of that range.
const HEIGHT_MIN_WEIGHT = 0.45;
const HEIGHT_MAX_WEIGHT = 0.30;

const TYPES = { float32: Float32Array, uint32: Uint32Array, uint8: Uint8Array };

/** meta = parsed body.json, bin = ArrayBuffer of body.bin */
export function decodeBodyData(meta, bin) {
  const view = (name) => {
    const v = meta.views[name];
    const T = TYPES[v.type];
    return new T(bin, v.offset, v.count);
  };
  const data = {
    meta,
    base: view('positions'),
    skinIndex: view('skinIndex'),
    skinWeight: view('skinWeight'),
    renderToLogical: view('renderToLogical'),
    uv: view('uv'),
    indices: view('indices'),
    logicalTris: view('logicalTris'),
    jointIndex: view('jointIndex'),
    jointWeight: view('jointWeight'),
    targets: {},
    bones: meta.bones,
    parents: Int32Array.from(meta.bones.map((b) => b.parent)),
    boneIndex: Object.fromEntries(meta.bones.map((b, i) => [b.name, i])),
  };
  for (const t of meta.targets) {
    data.targets[t.name] = { index: view(`target:${t.name}:index`), delta: view(`target:${t.name}:delta`) };
  }
  const body = meta.materialGroups.find((g) => g.name === 'body');
  data.bodyTris = data.logicalTris.subarray(body.start, body.start + body.count);
  data.bodyVertexCount = meta.groups.find((g) => g.name === 'body').count;
  // triangles of the trunk, legs and head (no arm or hand): used for tape measurements
  const arm = new Uint8Array(data.bodyVertexCount);
  const isArm = meta.bones.map((b) => /mixamorig(Left|Right)(Arm|ForeArm|Hand)/.test(b.name));
  for (let v = 0; v < data.bodyVertexCount; v++) {
    let w = 0;
    for (let k = 0; k < 4; k++) if (isArm[data.skinIndex[v * 4 + k]]) w += data.skinWeight[v * 4 + k];
    arm[v] = w >= 0.35 ? 1 : 0;
  }
  const trunk = [];
  for (let t = 0; t < data.bodyTris.length; t += 3) {
    const a = data.bodyTris[t], b = data.bodyTris[t + 1], c = data.bodyTris[t + 2];
    if (!arm[a] && !arm[b] && !arm[c]) trunk.push(a, b, c);
  }
  data.trunkTris = Uint32Array.from(trunk);
  return data;
}

export function clampSliders(s = {}) {
  const out = {};
  for (const [k, d] of Object.entries(SLIDERS)) {
    const v = Number.isFinite(s[k]) ? s[k] : d.default;
    out[k] = Math.min(d.max, Math.max(d.min, v));
  }
  return out;
}

export function targetWeights(s) {
  const g = s.gender, h = s.height;
  return {
    'gender-female': 1 - g,
    'gender-male': g,
    'face-gender-female': Math.max(0, 1 - 2 * g),
    'face-gender-male': Math.max(0, 2 * g - 1),
    'height-female-minheight': (1 - g) * Math.max(0, -h) * HEIGHT_MIN_WEIGHT,
    'height-male-minheight': g * Math.max(0, -h) * HEIGHT_MIN_WEIGHT,
    'height-female-maxheight': (1 - g) * Math.max(0, h) * HEIGHT_MAX_WEIGHT,
    'height-male-maxheight': g * Math.max(0, h) * HEIGHT_MAX_WEIGHT,
    'shoulders-decr': Math.max(0, -s.shoulders),
    'shoulders-incr': Math.max(0, s.shoulders),
    'waist-decr': Math.max(0, -s.waist),
    'waist-incr': Math.max(0, s.waist),
    'jaw-width-decr': Math.max(0, -s.jawWidth),
    'jaw-width-incr': Math.max(0, s.jawWidth),
    'nose-length-decr': Math.max(0, -s.noseLength),
    'nose-length-incr': Math.max(0, s.noseLength),
    'eye-spacing-decr': Math.max(0, -s.eyeSpacing),
    'eye-spacing-incr': Math.max(0, s.eyeSpacing),
  };
}

export class Body {
  constructor(data) {
    this.data = data;
    const nb = data.bones.length;
    this.positions = new Float32Array(data.base.length);   // morphed rest pose, feet on y = 0
    this.joints = new Float32Array(nb * 3);                // bone heads
    this.tails = new Float32Array(nb * 3);
    this.sliders = clampSliders();
    this.measurements = {};
    this.update(this.sliders);
  }

  update(sliders, portrait = undefined) {
    const d = this.data;
    const s = this.sliders = clampSliders(sliders);
    const P = this.positions;
    P.set(d.base);
    const w = targetWeights(s);
    for (const t of d.meta.targets) {
      const wt = w[t.name];
      if (!wt) continue;
      const { index, delta } = d.targets[t.name];
      for (let i = 0; i < index.length; i++) {
        const v = index[i] * 3;
        P[v] += wt * delta[i * 3]; P[v + 1] += wt * delta[i * 3 + 1]; P[v + 2] += wt * delta[i * 3 + 2];
      }
    }
    // stand on the ground
    let minY = Infinity;
    const nBody = d.bodyVertexCount;
    for (let v = 0; v < nBody; v++) if (P[v * 3 + 1] < minY) minY = P[v * 3 + 1];
    for (let v = 1; v < P.length; v += 3) P[v] -= minY;
    // joints from the morphed mesh: weighted mean of their reference skin vertices ([first, count] into jointIndex / jointWeight;
    // the weights of a joint sum to one)
    const JI = d.jointIndex, JW = d.jointWeight;
    const mean = (span, out, o) => {
      let x = 0, y = 0, z = 0;
      for (let k = span[0], e = span[0] + span[1]; k < e; k++) { const v = JI[k] * 3, w = JW[k]; x += w * P[v]; y += w * P[v + 1]; z += w * P[v + 2]; }
      out[o] = x; out[o + 1] = y; out[o + 2] = z;
    };
    d.bones.forEach((b, i) => { mean(b.head, this.joints, i * 3); mean(b.tail, this.tails, i * 3); });
    this.portrait = portrait;
    sculptPortrait(d, P, portrait);
    this.measure();
    return this;
  }

  measure() {
    const d = this.data, P = this.positions;
    let maxY = -Infinity;
    for (let v = 0; v < d.bodyVertexCount; v++) if (P[v * 3 + 1] > maxY) maxY = P[v * 3 + 1];
    // shoulder width: distance between the two shoulder joints (upper-arm bone heads)
    const al = d.boneIndex.mixamorigLeftArm, ar = d.boneIndex.mixamorigRightArm, Jn = this.joints;
    const shoulder = Math.hypot(Jn[al * 3] - Jn[ar * 3], Jn[al * 3 + 1] - Jn[ar * 3 + 1], Jn[al * 3 + 2] - Jn[ar * 3 + 2]);
    let wy = 0;
    for (const v of d.meta.measure.waistRef) wy += P[v * 3 + 1];
    wy /= d.meta.measure.waistRef.length;
    const pts = planeSection(P, d.trunkTris, [0, wy, 0], [0, 1, 0], [1, 0, 0], [0, 0, 1]);
    const waist = perimeter(convexHull(pts));
    const meanPt = (ids) => {
      let x = 0, y = 0, z = 0;
      for (const v of ids) { x += P[v * 3]; y += P[v * 3 + 1]; z += P[v * 3 + 2]; }
      return [x / ids.length, y / ids.length, z / ids.length];
    };
    const distMm = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * 1000;
    const boxMid = (g) => {
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (let i = g.start; i < g.start + g.count; i++) {
        const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
        if (z < z0) z0 = z; if (z > z1) z1 = z;
      }
      return [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2];
    };
    const m = d.meta.measure;
    const gL = d.meta.groups.find((g) => g.name === 'eye-l'), gR = d.meta.groups.find((g) => g.name === 'eye-r');
    const jawWidthMm = m.jawLeftRef && m.jawRightRef ? distMm(meanPt(m.jawLeftRef), meanPt(m.jawRightRef)) : undefined;
    const noseLengthMm = m.nasionRef && m.noseTipRef ? distMm(meanPt(m.nasionRef), meanPt(m.noseTipRef)) : undefined;
    const eyeSpacingMm = gL && gR ? distMm(boxMid(gL), boxMid(gR)) : undefined;
    this.measurements = {
      heightCm: maxY * 100,
      shoulderWidthCm: shoulder * 100,
      waistCm: waist * 100,
      waistHeightM: wy,
      ...(jawWidthMm !== undefined ? { jawWidthMm } : {}),
      ...(noseLengthMm !== undefined ? { noseLengthMm } : {}),
      ...(eyeSpacingMm !== undefined ? { eyeSpacingMm } : {}),
    };
    return this.measurements;
  }

  joint(name, out = [0, 0, 0]) {
    const i = this.data.boneIndex[name] * 3;
    out[0] = this.joints[i]; out[1] = this.joints[i + 1]; out[2] = this.joints[i + 2];
    return out;
  }
}
