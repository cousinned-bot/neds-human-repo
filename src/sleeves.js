// Garment-only part of n136. Fit synthetic arm poses to unmodified body skinning.
// Swing/twist kernels are shared by fitting and the exported glTF weights channel.
import { computePalette, blendMatrix, skinPointsAt, qmul, qconj, qrot, qFromTo, qnormalize, qslerp } from './pose.js';
import { TriMeshQuery, WindingX, computeVertexNormals } from './geom/closest.js';

export const MORPH_SUBKEYS = 12;

const nrm3 = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
export const SHIRT_SLEEVE_KNOTS = [
  { name: 'up',      u: nrm3([ 0.70,  0.58,  0.40]), tw: -88, sigU: 34, sigT: 48 },
  { name: 'latExt',  u: nrm3([ 0.95, -0.14,  0.06]), tw: -72, sigU: 32, sigT: 48 },
  { name: 'fwdExt',  u: nrm3([ 0.46, -0.45,  0.77]), tw: -38, sigU: 34, sigT: 44 },
  { name: 'fwdInt',  u: nrm3([-0.04, -0.48,  0.87]), tw:  40, sigU: 30, sigT: 36 },
  { name: 'fwdDown', u: nrm3([ 0.22, -0.70,  0.68]), tw:  68, sigU: 28, sigT: 38 },
  { name: 'latBack', u: nrm3([ 0.78, -0.50, -0.38]), tw:  10, sigU: 28, sigT: 42 },
  { name: 'latLow',  u: nrm3([ 0.55, -0.81,  0.04]), tw:  28, sigU: 30, sigT: 44 },
  { name: 'elbow' },
];
export const SHIRT_SLEEVE_TARGET_NAMES = [
  ...SHIRT_SLEEVE_KNOTS.map((k) => `shirtSleeve_L_${k.name}`),
  ...SHIRT_SLEEVE_KNOTS.map((k) => `shirtSleeve_R_${k.name}`),
];

const DEG = 180 / Math.PI;
const RAD = Math.PI / 180;
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const clamp = (x, lo, hi) => (x < lo ? lo : (x > hi ? hi : x));
const smoothstep = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0 || 1), 0, 1); return t * t * (3 - 2 * t); };


export function trunkFrameFromJoints(joints, bi) {
  const jw = (n) => { const i = bi['mixamorig' + n] * 3; return [joints[i], joints[i + 1], joints[i + 2]]; };
  const up = norm(sub(jw('Neck'), jw('Hips')));
  let lat = sub(jw('LeftShoulder'), jw('RightShoulder'));
  lat = norm(sub(lat, up.map((c) => c * dot(lat, up))));
  const fwd = norm(cross(lat, up));
  return { up, lat, fwd, jw };
}

export function buildMorphTimes(clip, subKeys = MORPH_SUBKEYS) {
  const times = clip.times, nk = clip.keyCount;
  if (nk <= 1 || subKeys <= 1) return Float32Array.from(times);
  const ns = (nk - 1) * subKeys + 1;
  const out = new Float32Array(ns);
  for (let k = 0; k < nk - 1; k++) {
    const t0 = times[k], dt = times[k + 1] - t0;
    for (let j = 0; j < subKeys; j++) out[k * subKeys + j] = t0 + dt * j / subKeys;
  }
  out[ns - 1] = times[nk - 1];
  return out;
}

export function sampleSleeveTrack(data, body, clip) {
  const nb = data.bones.length, nt = SHIRT_SLEEVE_TARGET_NAMES.length;
  const tArr = buildMorphTimes(clip), ns = tArr.length;
  const weights = new Float32Array(nt * ns);
  const refs = computeShirtSleeveRefs(body.joints, data.boneIndex);
  const H = clip.hipsPos, J = body.joints;
  const cTimes = clip.times, nk = clip.keyCount;
  const lq = new Float32Array(nb * 4), pal = new Float32Array(nb * 12), rp = [0, 0, 0];
  const fk = { wq: new Float64Array(nb * 4), wp: new Float64Array(nb * 3) };
  for (let i = 0; i < ns; i++) {
    const t = tArr[i];
    let lo = 0, hi = nk - 1;
    if (t >= cTimes[nk - 1]) { lo = hi = nk - 1; }
    else if (t > cTimes[0]) {
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cTimes[m] <= t) lo = m; else hi = m; }
    } else { lo = hi = 0; }
    const f = hi > lo ? clamp((t - cTimes[lo]) / (cTimes[hi] - cTimes[lo]), 0, 1) : 0;
    for (let b = 0; b < nb; b++) {
      const q = clip.quats[b];
      if (!q) { lq[b * 4] = 0; lq[b * 4 + 1] = 0; lq[b * 4 + 2] = 0; lq[b * 4 + 3] = 1; }
      else if (f === 0) { lq[b * 4] = q[lo * 4]; lq[b * 4 + 1] = q[lo * 4 + 1]; lq[b * 4 + 2] = q[lo * 4 + 2]; lq[b * 4 + 3] = q[lo * 4 + 3]; }
      else if (f === 1) { lq[b * 4] = q[hi * 4]; lq[b * 4 + 1] = q[hi * 4 + 1]; lq[b * 4 + 2] = q[hi * 4 + 2]; lq[b * 4 + 3] = q[hi * 4 + 3]; }
      else qslerp(q, lo * 4, q, hi * 4, f, lq, b * 4);
    }
    rp[0] = H[lo * 3] + (H[hi * 3] - H[lo * 3]) * f;
    rp[1] = H[lo * 3 + 1] + (H[hi * 3 + 1] - H[lo * 3 + 1]) * f;
    rp[2] = H[lo * 3 + 2] + (H[hi * 3 + 2] - H[lo * 3 + 2]) * f;
    computePalette(data.parents, J, lq, rp, pal, fk);
    evaluateShirtSleeveDrivers(refs, data.boneIndex, fk.wp, fk.wq, weights, i * nt);
  }
  return { times: tArr, weights };
}

const wrapDeg = (a) => { while (a > 180) a -= 360; while (a < -180) a += 360; return a; };
const qAxis = (ax, ang) => { const s = Math.sin(ang / 2); return [ax[0] * s, ax[1] * s, ax[2] * s, Math.cos(ang / 2)]; };
const qThreeXYZ = (rx, ry, rz) => {
  const qx = [Math.sin(rx / 2), 0, 0, Math.cos(rx / 2)];
  const qy = [0, Math.sin(ry / 2), 0, Math.cos(ry / 2)];
  const qz = [0, 0, Math.sin(rz / 2), Math.cos(rz / 2)];
  const t = [0, 0, 0, 1], o = [0, 0, 0, 1];
  qmul(qx, 0, qy, 0, t, 0); qmul(t, 0, qz, 0, o, 0);
  return o;
};

function inv3x3Damped(m, vx, vy, vz, out, o = 0) {
  const a00 = m[0], a01 = m[1], a02 = m[2];
  const a10 = m[4], a11 = m[5], a12 = m[6];
  const a20 = m[8], a21 = m[9], a22 = m[10];
  const c00 = a11 * a22 - a12 * a21, c01 = a02 * a21 - a01 * a22, c02 = a01 * a12 - a02 * a11;
  const c10 = a12 * a20 - a10 * a22, c11 = a00 * a22 - a02 * a20, c12 = a02 * a10 - a00 * a12;
  const c20 = a10 * a21 - a11 * a20, c21 = a01 * a20 - a00 * a21, c22 = a00 * a11 - a01 * a10;
  const det = a00 * c00 + a01 * c10 + a02 * c20;
  if (Math.abs(det) < 0.25) {
    out[o] = a00 * vx + a10 * vy + a20 * vz;
    out[o + 1] = a01 * vx + a11 * vy + a21 * vz;
    out[o + 2] = a02 * vx + a12 * vy + a22 * vz;
    return false;
  }
  const id = 1 / det;
  out[o] = (c00 * vx + c01 * vy + c02 * vz) * id;
  out[o + 1] = (c10 * vx + c11 * vy + c12 * vz) * id;
  out[o + 2] = (c20 * vx + c21 * vy + c22 * vz) * id;
  return true;
}

// Canonical synthetic pose envelopes per knot (mirrored symmetrically for Left/Right):
// [uMirrored, spine12PitchDeg, clavRollDeg, clavSweepSgDeg, clavElevSgDeg, twistSp2SgDeg, elbowBendDeg]
const SHIRT_SLEEVE_ENVELOPES = [
  // up: overhead externally rotated elevation
  [
    [nrm3([0.74, 0.54, 0.38]), 1, -9, 5, 25, -90, 80],
    [nrm3([0.66, 0.62, 0.42]), 1, -9, 4, 25, -88, 75],
    [nrm3([0.55, 0.72, 0.42]), 1, -9, 4, 25, -85, 70],
    [nrm3([0.84, 0.36, 0.34]), 1, -9, 6, 24, -85, 90],
  ],
  // latExt: horizontal / abducted externally rotated
  [
    [nrm3([0.98,  0.01,  0.21]), 3, -9, 7, 22, -81, 108],
    [nrm3([0.93, -0.34, -0.15]), 3, -8, 3, 13, -57, 100],
    [nrm3([0.90, -0.15,  0.30]), 3, -9, 6, 18, -72,  95],
  ],
  // fwdExt: forward-open supinated flexion (forward-pitched torso)
  [
    [nrm3([0.42, -0.60, 0.68]), 15, -8, -3,  7, -36, 62],
    [nrm3([0.48, -0.31, 0.82]), 15, -8,  0,  0, -44, 48],
    [nrm3([0.43, -0.40, 0.81]), 15, -8, -3,  3, -33, 66],
    [nrm3([0.56, -0.62, 0.54]), 15, -8, -2, 18, -40, 66],
  ],
  // fwdInt: forward cross-body pronated flexion (forward-pitched torso)
  [
    [nrm3([ 0.12, -0.52, 0.85]), 15, -8, 9, 7, 32, 96],
    [nrm3([-0.14, -0.50, 0.85]), 15, -8, 9, 7, 46, 86],
    [nrm3([-0.08, -0.42, 0.90]), 15, -8, 9, 7, 43, 80],
  ],
  // fwdDown: upright straight-elbow forward follow-through
  [
    [nrm3([0.25, -0.68, 0.69]), 6, 2, -12, 0, 70, 26],
    [nrm3([0.08, -0.74, 0.67]), 6, 2, -12, 0, 66, 28],
    [nrm3([0.36, -0.76, 0.54]), 5, 2,  -8, 0, 58, 32],
  ],
  // latBack: posterior-lateral hip reach (forward-pitched torso, deep elbow)
  [
    [nrm3([0.82, -0.47, -0.34]), 14, -8, 4, 3, 13, 120],
    [nrm3([0.74, -0.53, -0.42]), 14, -8, 3, 1,  7, 124],
    [nrm3([0.72, -0.64, -0.22]), 14, -8, 4, 1, 10, 105],
  ],
  // latLow: low lateral / clavicle-depressed stance and hanging counter-arm
  [
    [nrm3([0.55, -0.83, -0.02]), 1, -1, -16, -20, 25, 94],
    [nrm3([0.52, -0.80,  0.28]), 1,  1, -18, -12, 42, 98],
    [nrm3([0.58, -0.76, -0.29]), 1,  2,   1,  10, 21, 40],
  ],
  // elbow: deep elbow flexion across arm orientations
  [
    [nrm3([0.55, -0.80,  0.28]),  1,  1, -18, -12,  42, 102],
    [nrm3([0.96,  0.00,  0.18]),  3, -9,   7,  22, -80, 112],
    [nrm3([0.74, -0.53, -0.41]), 14, -8,   3,   1,   7, 128],
    [nrm3([0.82, -0.47, -0.34]), 14, -8,   4,   3,  13, 124],
  ],
];

const _slQSpC = [0, 0, 0, 1], _slQLoc = [0, 0, 0, 1], _slQSw = [0, 0, 0, 1];
const _slQC = [0, 0, 0, 1], _slQRel = [0, 0, 0, 1], _slU1L = [0, 0, 0];
const _slRaw = new Float64Array(SHIRT_SLEEVE_KNOTS.length - 1);

/** Rest-pose reference directions for the shirt-only sleeve PSD drivers. */
export function computeShirtSleeveRefs(joints, bi) {
  const tf0 = trunkFrameFromJoints(joints, bi);
  const restU = [], restUWorld = [], restCl = [];
  for (let si = 0; si < 2; si++) {
    const S = si ? 'Right' : 'Left', sg = si ? -1 : 1;
    const u = norm(sub(tf0.jw(`${S}ForeArm`), tf0.jw(`${S}Arm`)));
    const c = norm(sub(tf0.jw(`${S}Arm`), tf0.jw(`${S}Shoulder`)));
    restU.push([sg * dot(u, tf0.lat), dot(u, tf0.up), dot(u, tf0.fwd)]);
    restUWorld.push(u);
    restCl.push([sg * dot(c, tf0.lat), dot(c, tf0.up), dot(c, tf0.fwd)]);
  }
  return { restU, restUWorld, restCl };
}

function evalArmTwistDeg(wq, bi, tf, restUWorld, si) {
  const S = si ? 'Right' : 'Left', sg = si ? -1 : 1;
  const ab = bi[`mixamorig${S}Arm`] * 4, spB = bi.mixamorigSpine2 * 4, u0 = restUWorld[si];
  const u1 = norm(sub(tf.jw(`${S}ForeArm`), tf.jw(`${S}Arm`)));
  qconj(wq, spB, _slQSpC, 0);
  qmul(_slQSpC, 0, wq, ab, _slQLoc, 0);
  qrot(_slQSpC, 0, u1[0], u1[1], u1[2], _slU1L, 0);
  qFromTo(u0, norm(_slU1L), _slQSw, 0);
  qconj(_slQSw, 0, _slQC, 0);
  qmul(_slQC, 0, _slQLoc, 0, _slQRel, 0);
  return wrapDeg(sg * 2 * Math.atan2(_slQRel[0] * u0[0] + _slQRel[1] * u0[1] + _slQRel[2] * u0[2], _slQRel[3]) * DEG);
}

/** Evaluate the 16 shirt-only sleeve corrective weights into `outWeights[offset .. offset+15]`. */
export function evaluateShirtSleeveDrivers(refs, bi, wp, wq, outWeights, offset = 0) {
  const np = SHIRT_SLEEVE_KNOTS.length, ns = np - 1;
  if (!refs) { for (let i = 0; i < np * 2; i++) outWeights[offset + i] = 0; return outWeights; }
  const tf = trunkFrameFromJoints(wp, bi);
  for (let si = 0; si < 2; si++) {
    const S = si ? 'Right' : 'Left', sg = si ? -1 : 1, base = offset + si * np;
    const u = norm(sub(tf.jw(`${S}ForeArm`), tf.jw(`${S}Arm`)));
    const fa = norm(sub(tf.jw(`${S}Hand`), tf.jw(`${S}ForeArm`)));
    const c = norm(sub(tf.jw(`${S}Arm`), tf.jw(`${S}Shoulder`)));
    const uL = sg * dot(u, tf.lat), uU = dot(u, tf.up), uF = dot(u, tf.fwd);
    const cM = [sg * dot(c, tf.lat), dot(c, tf.up), dot(c, tf.fwd)];
    const elDeg = Math.acos(clamp(dot(u, fa), -1, 1)) * DEG;
    const clDeg = Math.acos(clamp(dot(cM, refs.restCl[si]), -1, 1)) * DEG;
    const gFwd = smoothstep(0.36, 0.50, uF);
    const gUp = smoothstep(-0.76, -0.48, uU);
    const gLat = smoothstep(0.025, 0.12, uL - refs.restU[si][0]);
    const gCl = smoothstep(15.0, 22.0, clDeg);
    const gate = 1 - (1 - gFwd) * (1 - gUp) * (1 - gLat) * (1 - gCl);
    if (gate <= 1e-6) {
      for (let k = 0; k < ns; k++) outWeights[base + k] = 0;
    } else {
      const tw = wq ? evalArmTwistDeg(wq, bi, tf, refs.restUWorld, si) : 0;
      let sum = 0;
      for (let k = 0; k < ns; k++) {
        const kn = SHIRT_SLEEVE_KNOTS[k], ku = kn.u;
        const aU = Math.acos(clamp(uL * ku[0] + uU * ku[1] + uF * ku[2], -1, 1)) * DEG;
        const aT = wrapDeg(tw - kn.tw);
        const r = Math.exp(-0.5 * ((aU / kn.sigU) * (aU / kn.sigU) + (aT / kn.sigT) * (aT / kn.sigT)));
        _slRaw[k] = r; sum += r;
      }
      for (let k = 0; k < ns; k++) outWeights[base + k] = sum > 1e-6 ? gate * _slRaw[k] / sum : 0;
    }
    outWeights[base + ns] = smoothstep(52.0, 96.0, elDeg);
  }
  return outWeights;
}

export function buildShirtSleeveCorrectives({
  positions: P, bodyTris: T, bodyVertexCount: nBody, skinIndex: siB, skinWeight: swB,
  joints: J, parents, boneNames, stature, scyeHeight,
  shirtPositions, shirtIndex, shirtPart, shirtSeamVertex, shirtSkinIndex, shirtSkinWeight,
}) {
  const nb = boneNames.length;
  const bi = Object.fromEntries(boneNames.map((n, i) => [n, i]));
  const tf0 = trunkFrameFromJoints(J, bi);
  const refs = computeShirtSleeveRefs(J, bi);

  const nvS = shirtPositions.length / 3;
  const scH = stature / 1.66;
  const yCutS = scyeHeight - 0.14 * scH, yCutB = scyeHeight - 0.28 * scH;
  const adj = Array.from({ length: nvS }, () => new Set());
  for (let t = 0; t < shirtIndex.length; t += 3) {
    const a = shirtIndex[t], c = shirtIndex[t + 1], e = shirtIndex[t + 2];
    adj[a].add(c); adj[a].add(e); adj[c].add(a); adj[c].add(e); adj[e].add(a); adj[e].add(c);
  }
  const nbs = adj.map((s) => Int32Array.from(s));
  const isArmB = boneNames.map((n) => /mixamorig(Left|Right)(Shoulder|Arm|ForeArm|Hand)/.test(n));
  const inBand = new Uint8Array(nBody);
  for (let v = 0; v < nBody; v++) {
    if (P[v * 3 + 1] >= yCutB - 0.10) { inBand[v] = 1; continue; }
    for (let k = 0; k < 4; k++) if (swB[v * 4 + k] > 0 && isArmB[siB[v * 4 + k]]) { inBand[v] = 1; break; }
  }
  const bTrisList = [];
  for (let t = 0; t < T.length; t += 3) {
    if (inBand[T[t]] || inBand[T[t + 1]] || inBand[T[t + 2]]) {
      bTrisList.push(T[t], T[t + 1], T[t + 2]);
      inBand[T[t]] = inBand[T[t + 1]] = inBand[T[t + 2]] = 1;
    }
  }
  const bSkinList = [];
  for (let v = 0; v < nBody; v++) if (inBand[v]) bSkinList.push(v);
  const bSkinV = Uint32Array.from(bSkinList);
  const bUpT = Uint32Array.from(bTrisList);

  const lq = new Float32Array(nb * 4), pal = new Float32Array(nb * 12);
  const fk = { wq: new Float64Array(nb * 4), wp: new Float64Array(nb * 3) };
  const np = SHIRT_SLEEVE_KNOTS.length, ns = np - 1;
  const tmpSW = new Float32Array(np * 2);
  const sDef = new Float32Array(nvS * 3), sBuf = new Float32Array(nvS * 3);
  const mm = new Float64Array(12), tmp3 = [0, 0, 0], out3 = [0, 0, 0];
  const sp1 = bi.mixamorigSpine1, sp2 = bi.mixamorigSpine2, r0 = bi.mixamorigHips;
  const rp = [J[r0 * 3], J[r0 * 3 + 1], J[r0 * 3 + 2]];

  const poseFor = (si, uWant, spPitch, cRoll, cSweepSg, cElevSg, twSp2Sg, elbowDeg) => {
    const S = si ? 'Right' : 'Left', sg = si ? -1 : 1;
    const shB = bi[`mixamorig${S}Shoulder`], armB = bi[`mixamorig${S}Arm`], foreB = bi[`mixamorig${S}ForeArm`];
    for (let i = 0; i < nb; i++) { lq[i * 4] = 0; lq[i * 4 + 1] = 0; lq[i * 4 + 2] = 0; lq[i * 4 + 3] = 1; }
    if (Math.abs(spPitch) > 0.01) {
      const qs = qAxis([1, 0, 0], spPitch * RAD);
      lq.set(qs, sp1 * 4); lq.set(qs, sp2 * 4);
    }
    lq.set(qThreeXYZ(cRoll * RAD, sg * cSweepSg * RAD, sg * cElevSg * RAD), shB * 4);
    computePalette(parents, J, lq, rp, pal, fk);
    const tf = trunkFrameFromJoints(fk.wp, bi);
    const uTgt = norm([
      tf.lat[0] * sg * uWant[0] + tf.up[0] * uWant[1] + tf.fwd[0] * uWant[2],
      tf.lat[1] * sg * uWant[0] + tf.up[1] * uWant[1] + tf.fwd[1] * uWant[2],
      tf.lat[2] * sg * uWant[0] + tf.up[2] * uWant[1] + tf.fwd[2] * uWant[2],
    ]);
    const u0 = refs.restUWorld[si];
    const qSpC = [0, 0, 0, 1], u1L = [0, 0, 0], qSw = [0, 0, 0, 1];
    const qTw = qAxis(u0, sg * twSp2Sg * RAD), qLoc = [0, 0, 0, 1], qW = [0, 0, 0, 1], qPC = [0, 0, 0, 1];
    qconj(fk.wq, sp2 * 4, qSpC, 0);
    qrot(qSpC, 0, uTgt[0], uTgt[1], uTgt[2], u1L, 0);
    qFromTo(u0, norm(u1L), qSw, 0);
    qmul(qSw, 0, qTw, 0, qLoc, 0);
    qmul(fk.wq, sp2 * 4, qLoc, 0, qW, 0);
    qconj(fk.wq, shB * 4, qPC, 0);
    qmul(qPC, 0, qW, 0, lq, armB * 4);
    qnormalize(lq, armB * 4);
    if (elbowDeg > 0) {
      const f0 = norm(sub(tf0.jw(`${S}Hand`), tf0.jw(`${S}ForeArm`)));
      const addBend = (elbowDeg - Math.acos(clamp(dot(u0, f0), -1, 1)) * DEG) * RAD;
      if (addBend > 0.01) {
        const hx = u0[1] * f0[2] - u0[2] * f0[1], hy = u0[2] * f0[0] - u0[0] * f0[2], hz = u0[0] * f0[1] - u0[1] * f0[0];
        const hl = Math.hypot(hx, hy, hz);
        lq.set(qAxis(hl > 1e-4 ? [hx / hl, hy / hl, hz / hl] : [0, sg, 0], addBend), foreB * 4);
      }
    }
    computePalette(parents, J, lq, rp, pal, fk);
  };

  const clearOf = (q, wind, x, y, z, need) => wind.count(x, y, z) === 0 && (!q.closest(x, y, z, 0.025) || q.dist >= need * 0.95);
  const r2 = Math.SQRT1_2, clearM = 0.0078, maxD = 0.048, elCap = 0.072;
  const targets = [];

  for (let si = 0; si < 2; si++) {
    const sg = si ? -1 : 1, S = si ? 'Right' : 'Left', slPart = si ? 3 : 2;
    const isSideArm = boneNames.map((n) => new RegExp(`^mixamorig${S}(Shoulder|Arm|ForeArm|Hand)`).test(n));
    const isSideUpper = boneNames.map((n) => new RegExp(`^mixamorig${S}(Arm|ForeArm|Hand)`).test(n));
    const inSideB = new Uint8Array(nBody);
    for (let v = 0; v < nBody; v++) if (inBand[v]) {
      if (sg * P[v * 3] >= -0.08) { inSideB[v] = 1; continue; }
      for (let k = 0; k < 4; k++) if (swB[v * 4 + k] > 0 && isSideArm[siB[v * 4 + k]]) { inSideB[v] = 1; break; }
    }
    const sBT = [];
    for (let t = 0; t < bUpT.length; t += 3) {
      if (inSideB[bUpT[t]] || inSideB[bUpT[t + 1]] || inSideB[bUpT[t + 2]]) sBT.push(bUpT[t], bUpT[t + 1], bUpT[t + 2]);
    }
    const bSideT = Uint32Array.from(sBT);
    const shJ = tf0.jw(`${S}Arm`), elJ = tf0.jw(`${S}ForeArm`), haJ = tf0.jw(`${S}Hand`);
    const ax = sub(elJ, shJ), hl = Math.hypot(ax[0], ax[1], ax[2]) || 0.25, u0 = [ax[0] / hl, ax[1] / hl, ax[2] / hl];
    const f0 = norm(sub(haJ, elJ)), fl = norm(sub(f0, [u0[0] * dot(f0, u0), u0[1] * dot(f0, u0), u0[2] * dot(f0, u0)]));
    const sideDeltas = Array.from({ length: np }, () => new Float32Array(nvS * 3));
    const elDel = sideDeltas[ns];

    const mkPose = (spec, addEl) => {
      poseFor(si, spec[0], spec[1], spec[2], spec[3], spec[4], spec[5], spec[6]);
      evaluateShirtSleeveDrivers(refs, bi, fk.wp, fk.wq, tmpSW, 0);
      const pw = Float32Array.from(tmpSW.subarray(si * np, si * np + np));
      const bf = new Float32Array(nBody * 3); bf.set(P.subarray(0, nBody * 3));
      skinPointsAt(P, siB, swB, pal, bf, bSkinV);
      const sBase = new Float32Array(shirtPositions);
      if (addEl && pw[ns] > 1e-6) {
        for (let i = 0; i < nvS * 3; i++) sBase[i] += pw[ns] * elDel[i];
      }
      return { pal: new Float32Array(pal), wind: new WindingX(bf, bUpT, 0.026), q: new TriMeshQuery(bf, bSideT, 0.025), sBase, pw };
    };

    const wArmS = new Float32Array(nvS);
    for (let v = 0; v < nvS; v++) {
      let wa = 0;
      for (let k = 0; k < 4; k++) if (isSideUpper[shirtSkinIndex[v * 4 + k]]) wa += shirtSkinWeight[v * 4 + k];
      wArmS[v] = wa;
    }

    // 1. Elbow-flexion cuff target (sleeve + welded armscye-seam vertices with wArm >= 0.85, al >= 0.22)
    {
      const sVerts = [];
      for (let v = 0; v < nvS; v++) {
        const isSl = shirtPart[v] === slPart;
        const isSeam = shirtSeamVertex && shirtSeamVertex[v] && shirtPart[v] < 2 && sg * shirtPositions[v * 3] > 0.05 && wArmS[v] >= 0.85;
        if (!isSl && !isSeam) continue;
        const rx = shirtPositions[v * 3] - shJ[0], ry = shirtPositions[v * 3 + 1] - shJ[1], rz = shirtPositions[v * 3 + 2] - shJ[2];
        const al = (rx * u0[0] + ry * u0[1] + rz * u0[2]) / hl;
        if (al < 0.22) continue;
        sVerts.push(v);
        const px = rx - al * hl * u0[0], py = ry - al * hl * u0[1], pz = rz - al * hl * u0[2], rl = Math.hypot(px, py, pz) || 1;
        const ant = smoothstep(-0.6, 0.25, (px * fl[0] + py * fl[1] + pz * fl[2]) / rl);
        const gM = (0.145 * hl) * smoothstep(0.28, 0.72, al) * ant;
        const rad = 0.006 * smoothstep(0.32, 0.72, al);
        elDel[v * 3] = -u0[0] * gM + (px / rl) * rad;
        elDel[v * 3 + 1] = -u0[1] * gM + (py / rl) * rad;
        elDel[v * 3 + 2] = -u0[2] * gM + (pz / rl) * rad;
      }
      const sVArr = Uint32Array.from(sVerts);
      const poses = SHIRT_SLEEVE_ENVELOPES[ns].map((e) => mkPose(e, false));
      const pushElbow = (useNormalOutside, clampEach) => {
        for (const ps of poses) {
          for (let i = 0; i < sVArr.length; i++) {
            const o = sVArr[i] * 3;
            sDef[o] = ps.sBase[o] + elDel[o]; sDef[o + 1] = ps.sBase[o + 1] + elDel[o + 1]; sDef[o + 2] = ps.sBase[o + 2] + elDel[o + 2];
          }
          skinPointsAt(sDef, shirtSkinIndex, shirtSkinWeight, ps.pal, sBuf, sVArr);
          for (let i = 0; i < sVArr.length; i++) {
            const v = sVArr[i], o = v * 3, px = sBuf[o], py = sBuf[o + 1], pz = sBuf[o + 2];
            const ins = ps.wind.count(px, py, pz) >= 1;
            if (!ins && (!ps.q.closest(px, py, pz, clearM) || ps.q.dist >= clearM)) continue;
            const rx = shirtPositions[o] - shJ[0], ry = shirtPositions[o + 1] - shJ[1], rz = shirtPositions[o + 2] - shJ[2];
            const al = (rx * u0[0] + ry * u0[1] + rz * u0[2]) / hl;
            const qx = rx - al * hl * u0[0], qy = ry - al * hl * u0[1], qz = rz - al * hl * u0[2], rl = Math.hypot(qx, qy, qz) || 1;
            const found = ins ? ps.q.closest(px, py, pz, 0.03) : true;
            if (useNormalOutside && !ins && found && ps.q.dist > 1e-5) {
              const l = ps.q.dist, need = clearM - l + 0.0005;
              blendMatrix(ps.pal, shirtSkinIndex, shirtSkinWeight, v, mm);
              inv3x3Damped(mm, (px - ps.q.cx) / l * need, (py - ps.q.cy) / l * need, (pz - ps.q.cz) / l * need, tmp3, 0);
              elDel[o] += tmp3[0]; elDel[o + 1] += tmp3[1]; elDel[o + 2] += tmp3[2];
            } else {
              const need = ins ? ((found ? ps.q.dist : 0.008) + clearM) : (clearM - ps.q.dist + 0.001);
              const step = Math.min(0.012, need);
              elDel[o] += -u0[0] * step * 1.15 + (qx / rl) * step * 0.75;
              elDel[o + 1] += -u0[1] * step * 1.15 + (qy / rl) * step * 0.75;
              elDel[o + 2] += -u0[2] * step * 1.15 + (qz / rl) * step * 0.75;
            }
            if (clampEach) {
              const l = Math.hypot(elDel[o], elDel[o + 1], elDel[o + 2]);
              if (l > elCap) { const s = elCap / l; elDel[o] *= s; elDel[o + 1] *= s; elDel[o + 2] *= s; }
            }
          }
        }
      };
      for (let pass = 0; pass < 4; pass++) pushElbow(true, false);
      for (let p = 0; p < 2; p++) {
        const nxt = new Float32Array(elDel);
        for (let i = 0; i < sVArr.length; i++) {
          const v = sVArr[i], o = v * 3, nbv = nbs[v];
          let sx = 0, sy = 0, sz = 0;
          for (let k = 0; k < nbv.length; k++) { const u = nbv[k] * 3; sx += elDel[u]; sy += elDel[u + 1]; sz += elDel[u + 2]; }
          nxt[o] = 0.65 * elDel[o] + 0.35 * sx / nbv.length;
          nxt[o + 1] = 0.65 * elDel[o + 1] + 0.35 * sy / nbv.length;
          nxt[o + 2] = 0.65 * elDel[o + 2] + 0.35 * sz / nbv.length;
        }
        elDel.set(nxt);
      }
      for (let i = 0; i < sVArr.length; i++) {
        const o = sVArr[i] * 3, l = Math.hypot(elDel[o], elDel[o + 1], elDel[o + 2]);
        if (l > elCap) { const s = elCap / l; elDel[o] *= s; elDel[o + 1] *= s; elDel[o + 2] *= s; }
      }
      for (let fp = 0; fp < 4; fp++) pushElbow(false, true);
    }

    // 2. Seven swing-twist shoulder/armscye targets (upper torso + proximal sleeve up to al <= 0.68)
    const inS = new Uint8Array(nvS), sVerts = [], sTris = [];
    const oppSlPart = si ? 2 : 3;
    for (let v = 0; v < nvS; v++) {
      if (shirtPart[v] === 4) continue;
      const x = shirtPositions[v * 3], y = shirtPositions[v * 3 + 1], z = shirtPositions[v * 3 + 2];
      if (sg * x < -0.005) continue;
      if (shirtPart[v] === slPart) {
        const al = ((x - shJ[0]) * u0[0] + (y - shJ[1]) * u0[1] + (z - shJ[2]) * u0[2]) / hl;
        if (al > 0.68) continue;
      } else if (shirtPart[v] === oppSlPart || y < yCutS) continue;
      inS[v] = 1; sVerts.push(v);
    }
    const sVArr = Uint32Array.from(sVerts);
    for (let t = 0; t < shirtIndex.length; t += 3) {
      if (inS[shirtIndex[t]] && inS[shirtIndex[t + 1]] && inS[shirtIndex[t + 2]]) {
        sTris.push(shirtIndex[t], shirtIndex[t + 1], shirtIndex[t + 2]);
      }
    }
    const escapeDirs = [[0, 0, 1], [0, 0, -1], [0, 1, 0], [0, -1, 0], [sg, 0, 0], [-sg, 0, 0], [0, r2, r2], [0, r2, -r2], [sg * r2, r2, 0], [sg * r2, 0, r2]];
    const escape = (q, wind, x, y, z) => {
      const inside = wind.count(x, y, z) >= 1;
      if (!inside) {
        if (!q.closest(x, y, z, clearM)) return false;
        const l = q.dist; if (l < 1e-5) return false;
        const s = clearM + 0.0005;
        out3[0] = q.cx + (x - q.cx) / l * s; out3[1] = q.cy + (y - q.cy) / l * s; out3[2] = q.cz + (z - q.cz) / l * s;
        return true;
      }
      const found = q.closest(x, y, z, 0.04);
      let nx = 0, ny = 1, nz = 0;
      if (found && q.dist > 1e-5) {
        nx = (q.cx - x) / q.dist; ny = (q.cy - y) / q.dist; nz = (q.cz - z) / q.dist;
        const s = q.dist + clearM + 0.0005;
        if (clearOf(q, wind, x + nx * s, y + ny * s, z + nz * s, clearM)) {
          out3[0] = x + nx * s; out3[1] = y + ny * s; out3[2] = z + nz * s; return true;
        }
      }
      let best = Infinity;
      for (let di = -1; di < escapeDirs.length; di++) {
        const dx = di < 0 ? nx : escapeDirs[di][0], dy = di < 0 ? ny : escapeDirs[di][1], dz = di < 0 ? nz : escapeDirs[di][2];
        for (let s = 0.002; s < Math.min(best, 0.032); s += 0.002) {
          if (clearOf(q, wind, x + dx * s, y + dy * s, z + dz * s, clearM)) {
            best = s; out3[0] = x + dx * s; out3[1] = y + dy * s; out3[2] = z + dz * s; break;
          }
        }
      }
      return best < Infinity;
    };
    const moveDel = (del, ps, v, dx, dy, dz, wScale) => {
      const o = v * 3;
      blendMatrix(ps.pal, shirtSkinIndex, shirtSkinWeight, v, mm);
      inv3x3Damped(mm, dx * wScale, dy * wScale, dz * wScale, tmp3, 0);
      const sl = Math.hypot(tmp3[0], tmp3[1], tmp3[2]);
      if (sl > 0.010) { const sc = 0.010 / sl; tmp3[0] *= sc; tmp3[1] *= sc; tmp3[2] *= sc; }
      let nx = del[o] + tmp3[0], ny = del[o + 1] + tmp3[1], nz = del[o + 2] + tmp3[2];
      const nl = Math.hypot(nx, ny, nz);
      if (nl > maxD) { const sc = maxD / nl; nx *= sc; ny *= sc; nz *= sc; }
      const rdx = (nx - del[o]) / wScale, rdy = (ny - del[o + 1]) / wScale, rdz = (nz - del[o + 2]) / wScale;
      del[o] = nx; del[o + 1] = ny; del[o + 2] = nz;
      sBuf[o] += mm[0] * rdx + mm[1] * rdy + mm[2] * rdz;
      sBuf[o + 1] += mm[4] * rdx + mm[5] * rdy + mm[6] * rdz;
      sBuf[o + 2] += mm[8] * rdx + mm[9] * rdy + mm[10] * rdz;
    };
    const clearPoseInto = (del, ps, invW) => {
      let moved = 0;
      skinPointsAt(sDef, shirtSkinIndex, shirtSkinWeight, ps.pal, sBuf, sVArr);
      for (let i = 0; i < sVArr.length; i++) {
        const v = sVArr[i], o = v * 3;
        if (!escape(ps.q, ps.wind, sBuf[o], sBuf[o + 1], sBuf[o + 2])) continue;
        moveDel(del, ps, v, out3[0] - sBuf[o], out3[1] - sBuf[o + 1], out3[2] - sBuf[o + 2], invW);
        moved++;
      }
      for (let t = 0; t < sTris.length; t += 3) {
        const a = sTris[t], c = sTris[t + 1], e = sTris[t + 2];
        const cx = (sBuf[a * 3] + sBuf[c * 3] + sBuf[e * 3]) / 3;
        const cy = (sBuf[a * 3 + 1] + sBuf[c * 3 + 1] + sBuf[e * 3 + 1]) / 3;
        const cz = (sBuf[a * 3 + 2] + sBuf[c * 3 + 2] + sBuf[e * 3 + 2]) / 3;
        if (!escape(ps.q, ps.wind, cx, cy, cz)) continue;
        const dx = out3[0] - cx, dy = out3[1] - cy, dz = out3[2] - cz;
        moveDel(del, ps, a, dx, dy, dz, invW);
        moveDel(del, ps, c, dx, dy, dz, invW);
        moveDel(del, ps, e, dx, dy, dz, invW);
        moved++;
      }
      return moved;
    };

    const knotPoses = [];
    for (let ki = 0; ki < ns; ki++) {
      const del = sideDeltas[ki];
      const poses = SHIRT_SLEEVE_ENVELOPES[ki].map((e) => mkPose(e, true));
      knotPoses.push(poses);
      for (let outer = 0; outer < 2; outer++) {
        for (let pass = 0; pass < 3; pass++) {
          let moved = 0;
          for (const ps of poses) {
            for (let i = 0; i < sVArr.length; i++) {
              const o = sVArr[i] * 3;
              sDef[o] = ps.sBase[o] + del[o]; sDef[o + 1] = ps.sBase[o + 1] + del[o + 1]; sDef[o + 2] = ps.sBase[o + 2] + del[o + 2];
            }
            moved += clearPoseInto(del, ps, 1);
          }
          if (!moved) break;
        }
        if (outer === 0) {
          for (let p = 0; p < 2; p++) {
            const nxt = new Float32Array(del);
            for (let i = 0; i < sVArr.length; i++) {
              const v = sVArr[i], o = v * 3, nbv = nbs[v];
              let sx = 0, sy = 0, sz = 0;
              for (let k = 0; k < nbv.length; k++) { const u = nbv[k] * 3; sx += del[u]; sy += del[u + 1]; sz += del[u + 2]; }
              nxt[o] = 0.65 * del[o] + 0.35 * sx / nbv.length;
              nxt[o + 1] = 0.65 * del[o + 1] + 0.35 * sy / nbv.length;
              nxt[o + 2] = 0.65 * del[o + 2] + 0.35 * sz / nbv.length;
            }
            del.set(nxt);
          }
        }
      }
    }

    // 3. Joint blended PSD residual refinement against each pose's actual RBF weights
    for (let jpass = 0; jpass < 4; jpass++) {
      let moved = 0;
      for (let ki = 0; ki < ns; ki++) {
        const del = sideDeltas[ki];
        for (const ps of knotPoses[ki]) {
          const wDom = ps.pw[ki];
          if (wDom < 0.35) continue;
          const invW = 1 / Math.max(0.62, wDom);
          for (let i = 0; i < sVArr.length; i++) {
            const o = sVArr[i] * 3;
            sDef[o] = ps.sBase[o]; sDef[o + 1] = ps.sBase[o + 1]; sDef[o + 2] = ps.sBase[o + 2];
          }
          for (let j = 0; j < ns; j++) {
            const wj = ps.pw[j]; if (wj <= 1e-4) continue;
            const dj = sideDeltas[j];
            for (let i = 0; i < sVArr.length; i++) {
              const o = sVArr[i] * 3;
              sDef[o] += wj * dj[o]; sDef[o + 1] += wj * dj[o + 1]; sDef[o + 2] += wj * dj[o + 2];
            }
          }
          moved += clearPoseInto(del, ps, invW);
        }
      }
      if (!moved) break;
    }

    for (let ki = 0; ki < np; ki++) {
      const name = SHIRT_SLEEVE_TARGET_NAMES[si * np + ki];
      targets.push({ name, position: sideDeltas[ki], elbow: ki === ns });
    }
  }
  // The old body corrections opened room in the armpit. Here the wearer
  // stays fixed. Smooth the fitted field across the welded seam, then
  // remove inward motion against the nearby skin on the upper body.
  const normals = computeVertexNormals(P, T);
  const nearby = new Float32Array(shirtPositions.length);
  for (let v = 0; v < nvS; v++) {
    const o = v * 3;
    if (shirtPositions[o + 1] < yCutB) continue;
    let nx = 0, ny = 0, nz = 0;
    for (const id of bSkinV) {
      const k = id * 3;
      const x = P[k] - shirtPositions[o], y = P[k + 1] - shirtPositions[o + 1], z = P[k + 2] - shirtPositions[o + 2];
      const d2 = x * x + y * y + z * z;
      if (d2 > 0.05 ** 2) continue;
      const weight = 1 / (0.00015 + d2) ** 2;
      nx += normals[k] * weight;
      ny += normals[k + 1] * weight;
      nz += normals[k + 2] * weight;
    }
    const len = Math.hypot(nx, ny, nz) || 1;
    nearby[o] = nx / len;
    nearby[o + 1] = ny / len;
    nearby[o + 2] = nz / len;
  }
  const restNormals = computeVertexNormals(shirtPositions, shirtIndex);
  return targets.map(({ name, position, elbow }) => {
    for (let pass = 0; pass < 2; pass++) {
      const prev = position.slice();
      for (let v = 0; v < nvS; v++) {
        if (shirtPart[v] === 4 || !nbs[v].length) continue;
        for (let j = 0; j < 3; j++) {
          let sum = 0;
          for (const u of nbs[v]) sum += prev[3 * u + j];
          const k = v * 3 + j;
          position[k] = 0.45 * prev[k] + 0.55 * sum / nbs[v].length;
        }
      }
    }
    // The elbow field pulls the cuff along the arm, independently of shoulder swing.
    if (!elbow) for (let k = 0; k < position.length; k += 3) {
      const nx = nearby[k], ny = nearby[k + 1], nz = nearby[k + 2];
      const inward = Math.min(0, position[k] * nx + position[k + 1] * ny + position[k + 2] * nz);
      const x = position[k] - inward * nx, y = position[k + 1] - inward * ny, z = position[k + 2] - inward * nz;
      const scale = 0.026 / Math.max(0.026, Math.hypot(x, y, z));
      position[k] = x * scale;
      position[k + 1] = y * scale;
      position[k + 2] = z * scale;
    }
    // A large pull on a bent cuff can drive one ring of vertices through
    // the next. Keep the pull small and limit displacement differences
    // along each edge before computing the final normal deltas.
    if (elbow) {
      for (let i = 0; i < position.length; i++) position[i] *= 0.08;
    }
    for (let pass = 0; pass < 8; pass++) {
      for (let v = 0; v < nvS; v++) {
        const a = 3 * v;
        for (const u of nbs[v]) {
          if (u <= v) continue;
          const b = 3 * u;
          const x = position[a] - position[b], y = position[a + 1] - position[b + 1], z = position[a + 2] - position[b + 2];
          const lenSq = x * x + y * y + z * z;
          if (lenSq < 1e-14) continue;
          const limit = (elbow ? 0.09 : 0.32) * Math.hypot(shirtPositions[a] - shirtPositions[b],
            shirtPositions[a + 1] - shirtPositions[b + 1], shirtPositions[a + 2] - shirtPositions[b + 2]);
          if (lenSq <= limit * limit) continue;
          const mix = 0.5 * (1 - limit / Math.sqrt(lenSq));
          for (let j = 0; j < 3; j++) {
            const shift = mix * (position[a + j] - position[b + j]);
            if (shirtPart[v] !== 4) position[a + j] -= shift;
            if (shirtPart[u] !== 4) position[b + j] += shift;
          }
        }
      }
    }
    const moved = shirtPositions.map((x, i) => x + position[i]);
    const normal = computeVertexNormals(moved, shirtIndex);
    // Linear glTF blending can combine near-opposite normals on thin
    // triangles. Preserve a non-zero component along the rest normal.
    for (let i = 0; i < normal.length; i += 3) {
      const x = normal[i] - restNormals[i], y = normal[i + 1] - restNormals[i + 1], z = normal[i + 2] - restNormals[i + 2];
      const length = Math.hypot(x, y, z);
      const scale = (elbow ? 0.12 : 0.64) / Math.max(elbow ? 0.12 : 0.64, length);
      normal[i] = x * scale;
      normal[i + 1] = y * scale;
      normal[i + 2] = z * scale;
    }
    return { name, position, normal, influence: 0 };
  });
}

export function posedShirt(shirt, weights) {
  if (!shirt.morphTargets || !weights) return shirt.positions;
  const result = shirt.positions.slice();
  for (let i = 0; i < weights.length; i++) {
    if (!weights[i]) continue;
    const delta = shirt.morphTargets[i].position;
    for (let k = 0; k < result.length; k++) result[k] += weights[i] * delta[k];
  }
  return result;
}
