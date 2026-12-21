// Retargets clips of a Mixamo-style GLB (mixamorig:* bones, T-pose bind) onto
// the character skeleton (identity rest rotations, A-pose rest, proportions
// that change with the sliders).  Pure JS (no three.js).
//
// Method
//   D_b(t)  = srcWorld_b(t) * inverse(srcBindWorld_b)        world-space delta
//   tgtWorld_b(t) = D_b(t) * A_b
//   A_b aligns the target's rest limb direction with the source's bind limb
//   direction (arms: A-pose -> T-pose; legs: stance width), so limb directions
//   in the world match the source at every frame.  Spine, neck, head, clavicles
//   and feet keep A = identity (feet stay flat when the source foot is flat).
//   Hips translation is scaled by the leg-length ratio; forward root motion is
//   removed (in-place loop); then the hips height is corrected per key so the
//   lowest skinned sole vertex keeps the (scaled) clearance of the source foot.
// Everything depends only on the current body, so update() can be called on
// every slider change; it rewrites the key arrays in place (the mixer's
// interpolants keep reading them, playback time is untouched).
import { createCycle, updateCycle } from './motion.js';
import { parseGLB } from './glb.js';
import { WindingX } from './geom/closest.js';
import { qmul, qconj, qrot, qFromTo, qslerp, qnormalize, computePalette } from './pose.js';

const GROUND_DEADBAND = 0.02; // source foot clearance below this counts as "on the ground"

function sampleChannel(times, values, size, interpolation, t, out, oo) {
  const n = times.length;
  let i = 0;
  if (t >= times[n - 1]) i = n - 1;
  else if (t > times[0]) { let lo = 0, hi = n - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (times[m] <= t) lo = m; else hi = m; } i = lo; }
  const j = Math.min(n - 1, i + 1);
  const span = times[j] - times[i];
  const f = (interpolation === 'STEP' || span <= 0) ? 0 : Math.min(1, Math.max(0, (t - times[i]) / span));
  if (size === 4) qslerp(values, i * 4, values, j * 4, f, out, oo);
  else for (let c = 0; c < size; c++) out[oo + c] = values[i * size + c] + (values[j * size + c] - values[i * size + c]) * f;
}

/** Parse the motion GLB into plain arrays. */
const CONTACT_NEAR = 0.010, CONTACT_FAR = 0.040;   // source sole clearance: standing / clearly lifted
// Ball of the foot (iteration 11): the sole vertices of a foot within BALL_RADIUS (horizontally) of the toe joint and at
// most BALL_SOLE above the ground in the standing pose; the ball is down while their lowest point is at most BALL_DOWN
// above the ground.  A foot is pinned while its ball is down, not only while the source foot is flat (the toes stay on
// the ground through toe-off).  tests/metrics.js walkFeet measures the slide with the same rule on the result.
const BALL_RADIUS = 0.03, BALL_SOLE = 0.015, BALL_DOWN = 0.005;
const MAX_SINK = 0.003;
const MAX_TOE_BEND = 1.0;         // radians
const FOOT_SUBKEYS = 4;           // foot-bone track: samples per key interval (see denseFeet)
const MAX_FOOT_LIFT = 0.25;       // radians: largest extra forefoot lift at a foot sub-key
const ARM_MARGIN = 0.014;         // room kept between arm and trunk skin (two layers of cloth fit in it)
const MAX_ARM_ABDUCTION = 0.7;    // radians
// Natural relaxed hand posture applied when the source motion carries no finger tracks (iteration 28, refined 78):
// each finger chain is aligned into one gently arched flexion plane in the body's orthonormal hand frame (hx, rad, palmN)
// with a progressive curl cascade, and the thumb is aligned directly to resting directions alongside the index finger.
const RELAXED_HAND = {
  fingers: [
    { name: 'Index',  splayDeg: 0.0, mcpDeg: 22, pipDeg: 28, dipDeg: 14, archDeg: -1 },
    { name: 'Middle', splayDeg: 0.0, mcpDeg: 26, pipDeg: 33, dipDeg: 16, archDeg:  0 },
    { name: 'Ring',   splayDeg: 0.0, mcpDeg: 30, pipDeg: 37, dipDeg: 17, archDeg:  3 },
    { name: 'Pinky',  splayDeg: 0.5, mcpDeg: 34, pipDeg: 39, dipDeg: 17, archDeg:  6 },
  ],
  thumb: { d1: [0.66, 0.40, 0.63], d2: [0.86, 0.06, 0.50], d3: [0.86, -0.12, 0.50] },
};

// Posture of locomotion clips.  The source "walk" is a stalking walk: trunk
// pitched 12-18 degrees forward, hips at 87-97 % of standing height, knees
// never straighter than 16 degrees.  For the clips listed here the retarget
// keeps the motion (timing, foot placement, swing of every bone about its own
// mean) and replaces the stance: each trunk bone's mean forward pitch becomes
// the value below, and the hips ride as high as the legs can reach.
// stanceWidth (iteration 16): at 1.1 the thighs meet at the front of the crotch and T8 fails (1.37 mm, -1,-1,-1 gender 1;
// renders/iter/016/stance/); 1.15, 1.2, 1.25 pass T8.  1.2 keeps one scan step above the narrowest passing value and 0.1 under
// the T6 limit 1.3 (iteration 11 used 1.29, 0.01 under it).  Master's MakeHuman walk stood 1.55-1.62 wide.
export const POSTURE = {
  walk: { trunkPitchDeg: 4.5, headPitchDeg: 0, legExtension: 0.998, hipsAccel: 6,   // extension = hip-to-ankle distance / leg length (0.998: knee bent about 7 degrees); hipsAccel = limit on the hips' vertical acceleration, m/s2
    // feet (step 1b): stanceWidth = widest sideways ankle distance / hip-joint distance; pelvisYawDeg = pelvis rotation
    // each way at the widest forward spread of the feet; hipsDip = the hips' vertical travel the stride is sized for
    // (a relaxed walk moves the pelvis up and down by about 4-5 cm); strideMin = shortest stride, as a share of the clip's
    // swingKneeDeg = most the swing knee bends (a relaxed walk: about 60-65 degrees), met by lowering the swing foot,
    // but its sole keeps swingClearance (m) off the ground
    stanceWidth: 1.2, pelvisYawDeg: 4, hipsDip: 0.04, strideMin: 0.7, swingKneeDeg: 65, swingClearance: 0.02 },
  // Standing turn / look-around (iteration 63): keeps both feet genuinely planted (mean rotation & grounded ankle,
  // stance scaled to 1.2 x hip width), smoothly caps pelvis yaw while preserving upper-body world yaw, and centres
  // trunk pitch in each key's own hips-forward frame so it meets T3 and T6 walk limits without changing `walk`.
  ready: { standingTurn: true, trunkPitchDeg: 3.0, trunkPitchScale: 0.72, headPitchDeg: 0, legExtension: 0.998, hipsAccel: 6, stanceWidth: 1.2, pelvisYawMaxDeg: 28 },
};
const SMOOTH_SWEEPS = 4000;
const TRUNK_BONES = ['Hips', 'Spine', 'Spine1', 'Spine2'];

export function loadMotion(arrayBuffer) {
  const g = parseGLB(arrayBuffer);
  const nodes = g.json.nodes;
  const nn = nodes.length;
  const parent = new Int32Array(nn).fill(-1);
  nodes.forEach((n, i) => (n.children || []).forEach((c) => { parent[c] = i; }));
  const order = [];
  const visit = (i) => { order.push(i); (nodes[i].children || []).forEach(visit); };
  for (let i = 0; i < nn; i++) if (parent[i] < 0) visit(i);
  const restQ = new Float32Array(nn * 4), restT = new Float32Array(nn * 3);
  nodes.forEach((n, i) => {
    restQ.set(n.rotation || [0, 0, 0, 1], i * 4);
    restT.set(n.translation || [0, 0, 0], i * 3);
  });
  // bind pose from the skin's inverse bind matrices
  const bindQ = new Float32Array(nn * 4), bindP = new Float32Array(nn * 3);
  for (let i = 0; i < nn; i++) bindQ[i * 4 + 3] = 1;
  const skin = g.json.skins[0];
  const ibm = g.accessor(skin.inverseBindMatrices);
  skin.joints.forEach((node, k) => {
    const m = ibm.subarray(k * 16, k * 16 + 16); // column-major, world -> bone
    // world rotation = transpose of the (orthonormalised) 3x3 part
    const c0 = [m[0], m[1], m[2]], c1 = [m[4], m[5], m[6]], c2 = [m[8], m[9], m[10]];
    const R = [c0, c1, c2].map((c) => { const l = Math.hypot(...c); return c.map((v) => v / l); });
    // ibm rotation matrix Ri has columns c0,c1,c2; world rotation Rw = Ri^T, rows of Rw = columns of Ri
    const r = [[R[0][0], R[0][1], R[0][2]], [R[1][0], R[1][1], R[1][2]], [R[2][0], R[2][1], R[2][2]]];
    const q = matToQuat(r);
    bindQ.set(q, node * 4);
    // world position p = -Ri^T * t
    const t = [m[12], m[13], m[14]];
    bindP[node * 3] = -(r[0][0] * t[0] + r[0][1] * t[1] + r[0][2] * t[2]);
    bindP[node * 3 + 1] = -(r[1][0] * t[0] + r[1][1] * t[1] + r[1][2] * t[2]);
    bindP[node * 3 + 2] = -(r[2][0] * t[0] + r[2][1] * t[1] + r[2][2] * t[2]);
  });
  const clips = Object.create(null);
  for (const a of g.json.animations) {
    const chans = a.channels.map((c) => {
      const s = a.samplers[c.sampler];
      return { node: c.target.node, path: c.target.path, times: g.accessor(s.input), values: g.accessor(s.output), interpolation: s.interpolation || 'LINEAR' };
    }).filter((c) => c.path === 'rotation' || c.path === 'translation');
    let times = chans[0].times;
    for (const c of chans) if (c.times.length > times.length) times = c.times;
    clips[a.name] = { name: a.name, times: Float32Array.from(times), channels: chans };
  }
  const index = {};
  nodes.forEach((n, i) => { index[(n.name || '').replace(/[:.]/g, '')] = i; });
  return { nodeCount: nn, parent, order, restQ, restT, bindQ, bindP, clips, index, names: nodes.map((n) => n.name) };
}

function matToQuat(r) {
  const tr = r[0][0] + r[1][1] + r[2][2];
  let x, y, z, w;
  if (tr > 0) { const s = Math.sqrt(tr + 1) * 2; w = s / 4; x = (r[2][1] - r[1][2]) / s; y = (r[0][2] - r[2][0]) / s; z = (r[1][0] - r[0][1]) / s; }
  else if (r[0][0] > r[1][1] && r[0][0] > r[2][2]) { const s = Math.sqrt(1 + r[0][0] - r[1][1] - r[2][2]) * 2; w = (r[2][1] - r[1][2]) / s; x = s / 4; y = (r[0][1] + r[1][0]) / s; z = (r[0][2] + r[2][0]) / s; }
  else if (r[1][1] > r[2][2]) { const s = Math.sqrt(1 + r[1][1] - r[0][0] - r[2][2]) * 2; w = (r[0][2] - r[2][0]) / s; x = (r[0][1] + r[1][0]) / s; y = s / 4; z = (r[1][2] + r[2][1]) / s; }
  else { const s = Math.sqrt(1 + r[2][2] - r[0][0] - r[1][1]) * 2; w = (r[1][0] - r[0][1]) / s; x = (r[0][2] + r[2][0]) / s; y = (r[1][2] + r[2][1]) / s; z = s / 4; }
  const q = [x, y, z, w];
  qnormalize(q, 0);
  return q;
}

/** World rotations / positions of every source node at every key of a clip. */
function sourceWorld(motion, clip) {
  const { nodeCount: nn, parent, order, restQ, restT } = motion;
  const nk = clip.times.length;
  const wq = new Float32Array(nk * nn * 4), wp = new Float32Array(nk * nn * 3);
  const rotCh = new Array(nn).fill(null), trCh = new Array(nn).fill(null);
  for (const c of clip.channels) (c.path === 'rotation' ? rotCh : trCh)[c.node] = c;
  const lq = new Float32Array(4), lt = new Float32Array(3), tmp = [0, 0, 0];
  for (let k = 0; k < nk; k++) {
    const t = clip.times[k];
    for (const i of order) {
      if (rotCh[i]) sampleChannel(rotCh[i].times, rotCh[i].values, 4, rotCh[i].interpolation, t, lq, 0);
      else { lq[0] = restQ[i * 4]; lq[1] = restQ[i * 4 + 1]; lq[2] = restQ[i * 4 + 2]; lq[3] = restQ[i * 4 + 3]; }
      if (trCh[i]) sampleChannel(trCh[i].times, trCh[i].values, 3, trCh[i].interpolation, t, lt, 0);
      else { lt[0] = restT[i * 3]; lt[1] = restT[i * 3 + 1]; lt[2] = restT[i * 3 + 2]; }
      const o = (k * nn + i), p = parent[i];
      if (p < 0) { wq.set(lq, o * 4); wp.set(lt, o * 3); } else {
        const po = k * nn + p;
        qmul(wq, po * 4, lq, 0, wq, o * 4);
        qrot(wq, po * 4, lt[0], lt[1], lt[2], tmp);
        wp[o * 3] = wp[po * 3] + tmp[0]; wp[o * 3 + 1] = wp[po * 3 + 1] + tmp[1]; wp[o * 3 + 2] = wp[po * 3 + 2] + tmp[2];
      }
    }
  }
  return { wq, wp };
}

// limb chains: [bone, child used for its direction, bone whose alignment it starts from]
const CHAINS = [];
for (const S of ['Left', 'Right']) {
  CHAINS.push([`${S}Arm`, `${S}ForeArm`, null], [`${S}ForeArm`, `${S}Hand`, `${S}Arm`], [`${S}Hand`, null, `${S}ForeArm`],
    [`${S}UpLeg`, `${S}Leg`, null], [`${S}Leg`, `${S}Foot`, `${S}UpLeg`]);
}

export class Retargeter {
  constructor(motion, bodyData) {
    this.motion = motion;
    this.data = bodyData;
    const nb = bodyData.bones.length;
    this.nb = nb;
    this.srcNode = new Int32Array(nb).fill(-1);
    bodyData.bones.forEach((b, i) => { const s = motion.index[b.name]; if (s !== undefined) this.srcNode[i] = s; });
    this.root = bodyData.bones.findIndex((b) => b.parent < 0);
    // sole vertices per foot
    const bi = bodyData.boneIndex;
    this.feet = ['Left', 'Right'].map((S) => {
      const foot = bi[`mixamorig${S}Foot`], toe = bi[`mixamorig${S}ToeBase`];
      const verts = [];
      for (let v = 0; v < bodyData.bodyVertexCount; v++) {
        let w = 0;
        for (let i = 0; i < 4; i++) { const b = bodyData.skinIndex[v * 4 + i]; if (b === foot || b === toe) w += bodyData.skinWeight[v * 4 + i]; }
        if (w >= 0.5) verts.push(v);
      }
      const toeW = new Float32Array(verts.length);
      verts.forEach((v, n) => { for (let i = 0; i < 4; i++) if (bodyData.skinIndex[v * 4 + i] === toe) toeW[n] += bodyData.skinWeight[v * 4 + i]; });
      return { side: S, verts: Uint32Array.from(verts), toeW, toeBone: toe, upBone: bi[`mixamorig${S}UpLeg`], legBone: bi[`mixamorig${S}Leg`], footBone: foot, srcAnkle: motion.index[`mixamorig${S}Foot`], srcToe: motion.index[`mixamorig${S}ToeBase`] };
    });
    this.handBoneSet = new Uint8Array(nb);
    this.handChains = ['Left', 'Right'].map((S) => {
      const hand = bi[`mixamorig${S}Hand`];
      const fingers = RELAXED_HAND.fingers.map((spec) => {
        const bones = [1, 2, 3].map((k) => bi[`mixamorig${S}Hand${spec.name}${k}`]);
        const active = bones.every((b) => b !== undefined && this.srcNode[b] < 0);
        if (active) for (const b of bones) this.handBoneSet[b] = 1;
        return { spec, bones, active };
      });
      const thumbBones = [1, 2, 3].map((k) => bi[`mixamorig${S}HandThumb${k}`]);
      const thumbActive = thumbBones.every((b) => b !== undefined && this.srcNode[b] < 0);
      if (thumbActive) for (const b of thumbBones) this.handBoneSet[b] = 1;
      return { side: S, sign: S === 'Left' ? 1 : -1, hand, fingers, thumb: { bones: thumbBones, active: thumbActive } };
    }).filter((h) => h.hand !== undefined && (h.fingers.some((f) => f.active) || h.thumb.active));
    this.cache = new Map();
  }

  /** Create a clip for the given body.  Arrays are reused by update(). */
  createClip(name, body) {
    const src = this.motion.clips[name];
    if (!src) throw unknownClipError(name, this.motion);
    if (src.procedural) return createCycle(this, body, src);
    const nk = src.times.length;
    const world = sourceWorld(this.motion, src);
    const quats = [];
    for (let b = 0; b < this.nb; b++) quats.push((this.srcNode[b] >= 0 || this.handBoneSet[b]) ? new Float32Array(nk * 4) : null);
    const clip = {
      name, times: src.times, duration: src.times[nk - 1], keyCount: nk,
      quats, hipsPos: new Float32Array(nk * 3), rootBone: this.root,
      world, stats: {},
    };
    // the foot bones get their own, denser key track (denseFeet); its key times are fixed per clip
    const D = FOOT_SUBKEYS, ns = (nk - 1) * D + 1;
    clip.subTimes = new Float32Array(ns);
    for (let k = 0; k < nk - 1; k++) for (let j = 0; j < D; j++) clip.subTimes[k * D + j] = src.times[k] + (src.times[k + 1] - src.times[k]) * j / D;
    clip.subTimes[ns - 1] = src.times[nk - 1];
    clip.subQuats = quats.map(() => null);
    for (const f of this.feet) if (quats[f.footBone]) clip.subQuats[f.footBone] = new Float32Array(ns * 4);
    this.update(clip, body);
    return clip;
  }

  /** Per-key clearance of each source foot above its bind height (metres, source scale). */
  /**
   * flat = false: the lower of ankle and toe joint (how close the foot is to the floor).
   * flat = true:  the higher of the two (small only while the whole foot is planted).
   */
  sourceFootClearance(clip, flat = false) {
    const { nodeCount: nn, bindP } = this.motion;
    const nk = clip.keyCount, wp = clip.world.wp;
    return this.feet.map((f) => {
      const out = new Float32Array(nk);
      for (let k = 0; k < nk; k++) {
        const a = wp[(k * nn + f.srcAnkle) * 3 + 1] - bindP[f.srcAnkle * 3 + 1];
        const t = wp[(k * nn + f.srcToe) * 3 + 1] - bindP[f.srcToe * 3 + 1];
        out[k] = flat ? Math.max(a, t) : Math.min(a, t);
      }
      return out;
    });
  }

  update(clip, body) {
    if (this.motion.clips[clip.name]?.procedural) return updateCycle(this, clip, body);
    const { motion, data, nb } = this;
    const nn = motion.nodeCount, nk = clip.keyCount;
    const J = body.joints, T = body.tails, bi = data.boneIndex, parents = data.parents;
    const { wq, wp } = clip.world;
    const bq = motion.bindQ, bp = motion.bindP;
    const dirT = (a, b) => { const v = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]; const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };
    const jt = (i) => [J[i * 3], J[i * 3 + 1], J[i * 3 + 2]];
    const sp = (n) => [bp[n * 3], bp[n * 3 + 1], bp[n * 3 + 2]];
    // --- alignment quaternions
    const A = new Float32Array(nb * 4);
    for (let b = 0; b < nb; b++) A[b * 4 + 3] = 1;
    const tmpV = [0, 0, 0], sw = [0, 0, 0, 1];
    for (const [bn, cn, from] of CHAINS) {
      const b = bi['mixamorig' + bn];
      const sb = this.srcNode[b];
      if (b === undefined || sb < 0) continue;
      const base = [0, 0, 0, 1];
      if (from) { const f = bi['mixamorig' + from]; base[0] = A[f * 4]; base[1] = A[f * 4 + 1]; base[2] = A[f * 4 + 2]; base[3] = A[f * 4 + 3]; }
      let dT, dS;
      if (cn) {
        const c = bi['mixamorig' + cn];
        dT = dirT(jt(b), jt(c));
        dS = dirT(sp(sb), sp(this.srcNode[c]));
      } else { // hand: its own head->tail against the source forearm direction
        dT = dirT(jt(b), [T[b * 3], T[b * 3 + 1], T[b * 3 + 2]]);
        dS = dirT(sp(motion.parent[sb]), sp(sb));
      }
      qrot(base, 0, dT[0], dT[1], dT[2], tmpV);
      qFromTo(tmpV, dS, sw, 0);
      qmul(sw, 0, base, 0, A, b * 4);
    }
    // --- world rotations of the target, then locals
    const tw = new Float32Array(nb * 4), d = [0, 0, 0, 1], inv = [0, 0, 0, 1];
    for (let k = 0; k < nk; k++) {
      for (let b = 0; b < nb; b++) {
        const s = this.srcNode[b], p = parents[b];
        if (s >= 0) {
          qconj(bq, s * 4, inv, 0);
          qmul(wq, (k * nn + s) * 4, inv, 0, d, 0);
          qmul(d, 0, A, b * 4, tw, b * 4);
        } else { tw[b * 4] = tw[p * 4]; tw[b * 4 + 1] = tw[p * 4 + 1]; tw[b * 4 + 2] = tw[p * 4 + 2]; tw[b * 4 + 3] = tw[p * 4 + 3]; }
        if (clip.quats[b]) {
          const q = clip.quats[b];
          if (p < 0) { q[k * 4] = tw[b * 4]; q[k * 4 + 1] = tw[b * 4 + 1]; q[k * 4 + 2] = tw[b * 4 + 2]; q[k * 4 + 3] = tw[b * 4 + 3]; } else {
            qconj(tw, p * 4, inv, 0);
            qmul(inv, 0, tw, b * 4, q, k * 4);
          }
          qnormalize(q, k * 4);
          // keep neighbouring keys in the same hemisphere (shortest-path interpolation)
          if (k > 0 && q[k * 4] * q[k * 4 - 4] + q[k * 4 + 1] * q[k * 4 - 3] + q[k * 4 + 2] * q[k * 4 - 2] + q[k * 4 + 3] * q[k * 4 - 1] < 0) {
            q[k * 4] = -q[k * 4]; q[k * 4 + 1] = -q[k * 4 + 1]; q[k * 4 + 2] = -q[k * 4 + 2]; q[k * 4 + 3] = -q[k * 4 + 3];
          }
        }
      }
    }
    // --- hips translation: scale by leg length, remove root motion, ground
    const legLen = (S, pos, map) => {
      const a = pos(map(`mixamorig${S}UpLeg`)), b = pos(map(`mixamorig${S}Leg`)), c = pos(map(`mixamorig${S}Foot`));
      return Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) + Math.hypot(c[0] - b[0], c[1] - b[1], c[2] - b[2]);
    };
    const scale = (legLen('Left', jt, (n) => bi[n]) + legLen('Right', jt, (n) => bi[n])) /
      (legLen('Left', sp, (n) => motion.index[n]) + legLen('Right', sp, (n) => motion.index[n]));
    const hs = this.srcNode[this.root];
    const first = [wp[hs * 3], wp[hs * 3 + 1], wp[hs * 3 + 2]];
    const lo = ((nk - 1) * nn + hs) * 3;
    const drift = [wp[lo] - first[0], 0, wp[lo + 2] - first[2]];
    const looping = Math.hypot(drift[0], drift[2]) > 0.25; // travelling loop: play it in place
    const H = clip.hipsPos;
    let mx = 0, mz = 0;
    for (let k = 0; k < nk; k++) {
      const o = (k * nn + hs) * 3, f = looping ? clip.times[k] / clip.duration : 0;
      H[k * 3] = wp[o] - drift[0] * f; H[k * 3 + 1] = wp[o + 1]; H[k * 3 + 2] = wp[o + 2] - drift[2] * f;
      mx += H[k * 3]; mz += H[k * 3 + 2];
    }
    mx /= nk; mz /= nk;
    const r = this.root;
    for (let k = 0; k < nk; k++) {
      H[k * 3] = J[r * 3] + scale * (H[k * 3] - (looping ? mx : bp[hs * 3]));
      H[k * 3 + 1] = J[r * 3 + 1] + scale * (H[k * 3 + 1] - bp[hs * 3 + 1]);
      H[k * 3 + 2] = J[r * 3 + 2] + scale * (H[k * 3 + 2] - (looping ? mz : bp[hs * 3 + 2]));
    }
    // grounding
    const srcClear = this.sourceFootClearance(clip), srcFlat = this.sourceFootClearance(clip, true);
    const localQ = new Float32Array(nb * 4), palette = new Float32Array(nb * 12), rootPos = [0, 0, 0];
    const scratch = { wq: new Float64Array(nb * 4), wp: new Float64Array(nb * 3) };
    const P = body.positions, si = data.skinIndex, swt = data.skinWeight;
    // Per key: lift the hips so that the foot that stands in the source stands
    // here too.  Each foot votes with a weight that is 1 while the source foot
    // is on the ground and falls to 0 once it is clearly in the air.
    let maxFix = 0;
    const fixes = new Float64Array(nk), lows = new Float64Array(nk), wants = new Float64Array(2 * nk), weights = new Float64Array(2 * nk);
    for (let k = 0; k < nk; k++) {
      samplePoseAtKey(clip, k, localQ, rootPos);
      computePalette(parents, J, localQ, rootPos, palette, scratch);
      let sumW = 0, sumFix = 0, lowest = Infinity, lowestWant = 0, minFix = Infinity, minW = 1;
      this.feet.forEach((f, fi) => {
        const vs = f.verts;
        let low = Infinity;
        for (let n = 0; n < vs.length; n++) {
          const v = vs[n], x = P[v * 3], y = P[v * 3 + 1], z = P[v * 3 + 2];
          let oy = 0;
          for (let i = 0; i < 4; i++) {
            const w = swt[v * 4 + i];
            if (w === 0) continue;
            const o = si[v * 4 + i] * 12;
            oy += w * (palette[o + 4] * x + palette[o + 5] * y + palette[o + 6] * z + palette[o + 7]);
          }
          if (oy < low) low = oy;
        }
        const c = srcClear[fi][k];
        const want = scale * Math.max(0, c - GROUND_DEADBAND);
        const w = Math.min(1, Math.max(0, (CONTACT_FAR - srcFlat[fi][k]) / (CONTACT_FAR - CONTACT_NEAR)));
        sumW += w; sumFix += w * (want - low);
        wants[fi * nk + k] = want; weights[fi * nk + k] = w;
        if (w > 0 && want - low < minFix) minFix = want - low;
        if (w < minW) minW = w;
        if (low < lowest) { lowest = low; lowestWant = want; }
      });
      fixes[k] = sumW > 1e-6 ? sumFix / sumW : lowestWant - lowest;
      // both feet planted: take the lower hips so that both legs can reach the floor
      if (sumW > 1e-6 && minFix < Infinity) fixes[k] += (minFix - fixes[k]) * minW;
      lows[k] = lowest;
    }
    let maxToeBend = 0;
    const tq = [0, 0, 0, 1], nq = [0, 0, 0, 1], iq = [0, 0, 0, 1];
    for (let k = 0; k < nk; k++) {
      // light smoothing over neighbouring keys (the clip loops: key 0 == key nk-1)
      const a = fixes[k === 0 ? nk - 2 : k - 1], b = fixes[k === nk - 1 ? 1 : k + 1];
      const fix = 0.25 * a + 0.5 * fixes[k] + 0.25 * b;
      H[k * 3 + 1] += fix;
      if (Math.abs(fix) > maxFix) maxFix = Math.abs(fix);
      // Toes that would dip into the floor (push-off) bend at the ball of the foot instead.
      samplePoseAtKey(clip, k, localQ, rootPos);
      computePalette(parents, J, localQ, rootPos, palette, scratch);
      // Planted feet: move the ankle up or down (two-bone leg IK, foot orientation
      // kept) so the sole is where the source has it.
      let ikDone = false;
      this.feet.forEach((f, fi) => {
        const w = weights[fi * nk + k];
        let low = Infinity, lowFoot = Infinity;        // whole sole / sole without the toes
        for (let i = 0; i < f.verts.length; i++) {
          const v = f.verts[i], x = P[v * 3], y = P[v * 3 + 1], z = P[v * 3 + 2];
          let oy = 0;
          for (let c = 0; c < 4; c++) {
            const ww = swt[v * 4 + c];
            if (ww === 0) continue;
            const m = si[v * 4 + c] * 12;
            oy += ww * (palette[m + 4] * x + palette[m + 5] * y + palette[m + 6] * z + palette[m + 7]);
          }
          if (oy < low) low = oy;
          if (f.toeW[i] < 0.5 && oy < lowFoot) lowFoot = oy;
        }
        let dy = w * (wants[fi * nk + k] - low);
        // a landing heel must not go through the floor either (the toes are handled below)
        if (lowFoot + dy < 0) dy = -lowFoot;
        if (Math.abs(dy) < 1e-5) return;
        const wp = scratch.wp, wq = scratch.wq, ub = f.upBone, lb = f.legBone, fb = f.footBone;
        const h = [wp[ub * 3], wp[ub * 3 + 1], wp[ub * 3 + 2]], kn = [wp[lb * 3], wp[lb * 3 + 1], wp[lb * 3 + 2]], an = [wp[fb * 3], wp[fb * 3 + 1], wp[fb * 3 + 2]];
        const l1 = Math.hypot(kn[0] - h[0], kn[1] - h[1], kn[2] - h[2]), l2 = Math.hypot(an[0] - kn[0], an[1] - kn[1], an[2] - kn[2]);
        const t = [an[0] - h[0], an[1] + dy - h[1], an[2] - h[2]];
        let d = Math.hypot(t[0], t[1], t[2]);
        const dMax = (l1 + l2) * 0.9995;
        if (d > dMax) { for (let c = 0; c < 3; c++) t[c] *= dMax / d; d = dMax; }
        const u = [t[0] / d, t[1] / d, t[2] / d];
        // knee stays on the side it is on now
        const kr = [kn[0] - h[0], kn[1] - h[1], kn[2] - h[2]];
        const ku = kr[0] * u[0] + kr[1] * u[1] + kr[2] * u[2];
        let v = [kr[0] - u[0] * ku, kr[1] - u[1] * ku, kr[2] - u[2] * ku];
        let vl = Math.hypot(v[0], v[1], v[2]);
        if (vl < 1e-6) { v = [0, 0, 1]; const vu = u[2]; v = [-u[0] * vu, -u[1] * vu, 1 - u[2] * vu]; vl = Math.hypot(v[0], v[1], v[2]); }
        const ca = Math.min(1, Math.max(-1, (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d))), sa = Math.sqrt(1 - ca * ca);
        const k2 = [l1 * (ca * u[0] + sa * v[0] / vl), l1 * (ca * u[1] + sa * v[1] / vl), l1 * (ca * u[2] + sa * v[2] / vl)];   // new knee, relative to the hip
        const r1 = [0, 0, 0, 1], r2 = [0, 0, 0, 1], q1 = [0, 0, 0, 1], q2 = [0, 0, 0, 1], tmp = [0, 0, 0, 1], sh = [0, 0, 0];
        qFromTo([kr[0] / l1, kr[1] / l1, kr[2] / l1], [k2[0] / l1, k2[1] / l1, k2[2] / l1], r1);
        qmul(r1, 0, wq, ub * 4, q1, 0);                                   // new thigh world rotation
        qrot(r1, 0, (an[0] - kn[0]) / l2, (an[1] - kn[1]) / l2, (an[2] - kn[2]) / l2, sh);
        const s2 = [t[0] - k2[0], t[1] - k2[1], t[2] - k2[2]], s2l = Math.hypot(s2[0], s2[1], s2[2]);
        qFromTo(sh, [s2[0] / s2l, s2[1] / s2l, s2[2] / s2l], r2);
        qmul(r1, 0, wq, lb * 4, tmp, 0);
        qmul(r2, 0, tmp, 0, q2, 0);                                       // new shin world rotation
        qnormalize(q1, 0); qnormalize(q2, 0);
        const put = (b, parentQ, po, worldQ, wo) => {
          const q = clip.quats[b];
          qconj(parentQ, po, iq, 0);
          qmul(iq, 0, worldQ, wo, q, k * 4);
          qnormalize(q, k * 4);
          if (k > 0 && q[k * 4] * q[k * 4 - 4] + q[k * 4 + 1] * q[k * 4 - 3] + q[k * 4 + 2] * q[k * 4 - 2] + q[k * 4 + 3] * q[k * 4 - 1] < 0) {
            q[k * 4] = -q[k * 4]; q[k * 4 + 1] = -q[k * 4 + 1]; q[k * 4 + 2] = -q[k * 4 + 2]; q[k * 4 + 3] = -q[k * 4 + 3];
          }
        };
        const footWorld = [wq[fb * 4], wq[fb * 4 + 1], wq[fb * 4 + 2], wq[fb * 4 + 3]];
        put(ub, wq, parents[ub] * 4, q1, 0);
        put(lb, q1, 0, q2, 0);
        put(fb, q2, 0, footWorld, 0);
        ikDone = true;
      });
      if (ikDone) { samplePoseAtKey(clip, k, localQ, rootPos); computePalette(parents, J, localQ, rootPos, palette, scratch); }
      let lowest = Infinity;
      for (const f of this.feet) {
        const vs = f.verts, n = vs.length, tb = f.toeBone, o = tb * 12;
        const jx = scratch.wp[tb * 3], jy = scratch.wp[tb * 3 + 1], jz = scratch.wp[tb * 3 + 2];
        const ys = new Float64Array(n), rel = new Float64Array(n * 3);
        let low = Infinity, fx = 0, fz = 0;
        for (let i = 0; i < n; i++) {
          const v = vs[i], x = P[v * 3], y = P[v * 3 + 1], z = P[v * 3 + 2];
          let oy = 0;
          for (let c = 0; c < 4; c++) {
            const w = swt[v * 4 + c];
            if (w === 0) continue;
            const m = si[v * 4 + c] * 12;
            oy += w * (palette[m + 4] * x + palette[m + 5] * y + palette[m + 6] * z + palette[m + 7]);
          }
          ys[i] = oy;
          if (oy < low) low = oy;
          rel[i * 3] = palette[o] * x + palette[o + 1] * y + palette[o + 2] * z + palette[o + 3] - jx;
          rel[i * 3 + 1] = palette[o + 4] * x + palette[o + 5] * y + palette[o + 6] * z + palette[o + 7] - jy;
          rel[i * 3 + 2] = palette[o + 8] * x + palette[o + 9] * y + palette[o + 10] * z + palette[o + 11] - jz;
          fx += f.toeW[i] * rel[i * 3]; fz += f.toeW[i] * rel[i * 3 + 2];
        }
        const fl = Math.hypot(fx, fz);
        if (low < -MAX_SINK && fl > 1e-9 && clip.quats[tb]) {
          // rotation axis: horizontal, across the foot, so that a positive angle lifts the toes
          const ax = -fz / fl, az = fx / fl;
          const lowAt = (th) => {
            const c = Math.cos(th), sn = Math.sin(th);
            let l = Infinity;
            for (let i = 0; i < n; i++) {
              const rx = rel[i * 3], ry = rel[i * 3 + 1], rz = rel[i * 3 + 2];
              // y of r rotated about (ax, 0, az):  ry*c + (az*rx - ax*rz)*sn
              const y = ys[i] + f.toeW[i] * (ry * c + (az * rx - ax * rz) * sn - ry);
              if (y < l) l = y;
            }
            return l;
          };
          let lo = 0, hi = MAX_TOE_BEND;
          if (lowAt(hi) >= -MAX_SINK) { for (let it = 0; it < 14; it++) { const mid = (lo + hi) / 2; if (lowAt(mid) >= -MAX_SINK) hi = mid; else lo = mid; } }
          const th = hi;
          if (lowAt(th) > low) {
            const sh = Math.sin(th / 2);
            tq[0] = ax * sh; tq[1] = 0; tq[2] = az * sh; tq[3] = Math.cos(th / 2);
            qmul(tq, 0, scratch.wq, tb * 4, nq, 0);
            qconj(scratch.wq, parents[tb] * 4, iq, 0);
            const q = clip.quats[tb];
            qmul(iq, 0, nq, 0, q, k * 4);
            qnormalize(q, k * 4);
            if (k > 0 && q[k * 4] * q[k * 4 - 4] + q[k * 4 + 1] * q[k * 4 - 3] + q[k * 4 + 2] * q[k * 4 - 2] + q[k * 4 + 3] * q[k * 4 - 1] < 0) {
              q[k * 4] = -q[k * 4]; q[k * 4 + 1] = -q[k * 4 + 1]; q[k * 4 + 2] = -q[k * 4 + 2]; q[k * 4 + 3] = -q[k * 4 + 3];
            }
            low = lowAt(th);
            if (th > maxToeBend) maxToeBend = th;
          }
        }
        if (low < lowest) lowest = low;
      }
      // whatever is left: never push a foot through the floor
      if (lowest < -MAX_SINK) { H[k * 3 + 1] += -MAX_SINK - lowest; }
    }
    const fwdL = Math.hypot(drift[0], drift[2]);
    const forward = looping ? [drift[0] / fwdL, 0, drift[2] / fwdL] : [0, 0, 1];
    const speed = looping ? scale * fwdL / clip.duration : 0;           // travel speed of the in-place loop at the clip's own stride, m/s
    const posture = POSTURE[clip.name] && !clip.keepSourcePosture ? this.normalisePosture(clip, body, POSTURE[clip.name], forward, speed) : null;
    this.relaxHands(clip, body);
    const armAbduction = this.clearArms(clip, body);
    const footSubKeys = this.denseFeet(clip, body);
    clip.stats = { scale, looping, maxGroundFixM: maxFix, maxToeBendDeg: maxToeBend * 180 / Math.PI, armAbductionDeg: armAbduction, posture, travelSpeed: posture ? posture.travelSpeed : speed, footSubKeys };
    return clip;
  }

  /**
   * The toe-bend floor rule above runs at the keys only.  During toe-off the bend it needs changes by up to 57 degrees
   * within one key interval, and the slerp between two keys does not follow it: skin weighted half foot, half toe went
   * 6.5 mm under the ground between two keys at -3 mm (iteration 17, step 0).  Bending the toes further between the keys
   * folds them (iterations 17 and 18), so the toes are left exactly as they play and the FOOT bones get their own track
   * with FOOT_SUBKEYS samples per key interval (clip.subTimes / clip.subQuats).  On the keys it holds the key values; a
   * sub-key starts as the slerp of its two keys (what the mixer showed before) and, only where the lowest sole vertex of
   * that foot (toes included) is below -MAX_SINK on the pose the mixer shows at that time (other bones slerped, hips
   * lerped), gets the smallest extra pitch about the horizontal across-the-foot axis through the ankle joint that lifts the
   * forefoot (and the toes riding on it) back to -MAX_SINK, at most MAX_FOOT_LIFT.
   */
  denseFeet(clip, body) {
    const sq = clip.subQuats;
    if (!sq) return null;
    const data = this.data, parents = data.parents, nb = this.nb, nk = clip.keyCount, n = nk - 1, D = FOOT_SUBKEYS;
    const J = body.joints, P = body.positions, si = data.skinIndex, swt = data.skinWeight, H = clip.hipsPos;
    const localQ = new Float32Array(nb * 4), palette = new Float32Array(nb * 12), rootPos = [0, 0, 0];
    const scratch = { wq: new Float64Array(nb * 4), wp: new Float64Array(nb * 3) };
    const tq = [0, 0, 0, 1], nq = [0, 0, 0, 1], iq = [0, 0, 0, 1], lq = [0, 0, 0, 1];
    // bones that ride on each foot (the foot bone and its descendants)
    const under = this.feet.map((f) => {
      const u = new Uint8Array(nb);
      for (let b = 0; b < nb; b++) { let a = b; while (a >= 0 && a !== f.footBone) a = parents[a]; if (a === f.footBone) u[b] = 1; }
      return u;
    });
    let lifted = 0, maxLift = 0, worstBefore = Infinity, worstAfter = Infinity;
    for (const f of this.feet) {
      const q = clip.quats[f.footBone], s = sq[f.footBone];
      if (!q || !s) continue;
      for (let k = 0; k < nk; k++) for (let c = 0; c < 4; c++) s[k * D * 4 + c] = q[k * 4 + c];
    }
    for (let k = 0; k < n; k++) for (let j = 1; j < D; j++) {
      const fr = j / D, i = k * D + j;
      for (let b = 0; b < nb; b++) {
        const q = clip.quats[b];
        if (q) qslerp(q, k * 4, q, (k + 1) * 4, fr, localQ, b * 4);
        else { localQ[b * 4] = 0; localQ[b * 4 + 1] = 0; localQ[b * 4 + 2] = 0; localQ[b * 4 + 3] = 1; }
      }
      for (let c = 0; c < 3; c++) rootPos[c] = H[k * 3 + c] + (H[(k + 1) * 3 + c] - H[k * 3 + c]) * fr;
      computePalette(parents, J, localQ, rootPos, palette, scratch);
      this.feet.forEach((f, fi) => {
        const fb = f.footBone, s = sq[fb];
        if (!clip.quats[fb] || !s) return;
        for (let c = 0; c < 4; c++) s[i * 4 + c] = localQ[fb * 4 + c];
        const vs = f.verts, nv = vs.length, u = under[fi];
        const px = scratch.wp[fb * 3], py = scratch.wp[fb * 3 + 1], pz = scratch.wp[fb * 3 + 2];
        const ys = new Float64Array(nv), rel = new Float64Array(nv * 3);
        let low = Infinity;
        for (let m = 0; m < nv; m++) {
          const v = vs[m], x = P[v * 3], y = P[v * 3 + 1], z = P[v * 3 + 2];
          let oy = 0, rx = 0, ry = 0, rz = 0, W = 0;
          for (let c = 0; c < 4; c++) {
            const w = swt[v * 4 + c];
            if (w === 0) continue;
            const b = si[v * 4 + c], mm = b * 12;
            const wy = palette[mm + 4] * x + palette[mm + 5] * y + palette[mm + 6] * z + palette[mm + 7];
            oy += w * wy;
            if (u[b]) {          // the part of the vertex carried by the foot: turns about the ankle
              rx += w * (palette[mm] * x + palette[mm + 1] * y + palette[mm + 2] * z + palette[mm + 3]);
              ry += w * wy;
              rz += w * (palette[mm + 8] * x + palette[mm + 9] * y + palette[mm + 10] * z + palette[mm + 11]);
              W += w;
            }
          }
          ys[m] = oy;
          if (oy < low) low = oy;
          rel[m * 3] = rx - W * px; rel[m * 3 + 1] = ry - W * py; rel[m * 3 + 2] = rz - W * pz;
        }
        if (low < worstBefore) worstBefore = low;
        // across-the-foot axis: horizontal, perpendicular to ankle -> toe joint, so that a positive angle lifts the forefoot
        const fx = scratch.wp[f.toeBone * 3] - px, fz = scratch.wp[f.toeBone * 3 + 2] - pz, fl = Math.hypot(fx, fz);
        if (low < -MAX_SINK && fl > 1e-9) {
          const ax = -fz / fl, az = fx / fl;
          const lowAt = (th) => {
            const c = Math.cos(th), sn = Math.sin(th);
            let l = Infinity;
            for (let m = 0; m < nv; m++) {
              const rx = rel[m * 3], ry = rel[m * 3 + 1], rz = rel[m * 3 + 2];
              const y = ys[m] + ry * c + (az * rx - ax * rz) * sn - ry;
              if (y < l) l = y;
            }
            return l;
          };
          let th = 0;
          if (lowAt(MAX_FOOT_LIFT) >= -MAX_SINK) {
            let lo = 0, hi = MAX_FOOT_LIFT;
            for (let it = 0; it < 16; it++) { const mid = (lo + hi) / 2; if (lowAt(mid) >= -MAX_SINK) hi = mid; else lo = mid; }
            th = hi;
          } else {                // cannot reach the floor line: the lift that leaves the sole highest
            let best = low;
            for (let g = 1; g <= 32; g++) { const a = MAX_FOOT_LIFT * g / 32, l = lowAt(a); if (l > best + 1e-7) { best = l; th = a; } }
          }
          const l2 = th > 0 ? lowAt(th) : low;
          if (th > 0 && l2 > low) {
            const sh = Math.sin(th / 2);
            tq[0] = ax * sh; tq[1] = 0; tq[2] = az * sh; tq[3] = Math.cos(th / 2);
            qmul(tq, 0, scratch.wq, fb * 4, nq, 0);
            qconj(scratch.wq, parents[fb] * 4, iq, 0);
            qmul(iq, 0, nq, 0, lq, 0);
            qnormalize(lq, 0);
            // same hemisphere as the slerped value it replaces
            const dot = lq[0] * s[i * 4] + lq[1] * s[i * 4 + 1] + lq[2] * s[i * 4 + 2] + lq[3] * s[i * 4 + 3], sg = dot < 0 ? -1 : 1;
            for (let c = 0; c < 4; c++) s[i * 4 + c] = sg * lq[c];
            low = l2; lifted++;
            if (th > maxLift) maxLift = th;
          }
        }
        if (low < worstAfter) worstAfter = low;
      });
    }
    return { perInterval: D, lifted, maxLiftDeg: maxLift * 180 / Math.PI, subKeyLowestBeforeM: worstBefore, subKeyLowestAfterM: worstAfter };
  }

  /** Height of the lowest skinned sole vertex of foot `f` under a palette. */
  soleHeight(f, body, palette, verts = f.verts) {
    const P = body.positions, si = this.data.skinIndex, swt = this.data.skinWeight;
    let low = Infinity;
    for (let n = 0; n < verts.length; n++) {
      const v = verts[n], x = P[v * 3], y = P[v * 3 + 1], z = P[v * 3 + 2];
      let oy = 0;
      for (let i = 0; i < 4; i++) {
        const w = swt[v * 4 + i];
        if (w === 0) continue;
        const o = si[v * 4 + i] * 12;
        oy += w * (palette[o + 4] * x + palette[o + 5] * y + palette[o + 6] * z + palette[o + 7]);
      }
      if (oy < low) low = oy;
    }
    return low;
  }

  /**
   * Upright stance for a locomotion clip (see POSTURE).  Runs after grounding,
   * so the feet are where they should be; they stay there exactly:
   *  1. trunk, neck and head: a constant rotation per bone about the lateral
   *     axis moves the bone's mean forward pitch to the target.  Clavicles turn
   *     with the chest; upper arms, forearms and hands keep their world
   *     rotations (arms that hung vertically still do).
   *  2. hips height: per key the highest position at which both legs still
   *     reach their ankles at `legExtension`, capped at standing height (the
   *     "reach"); the hips ride the curve nearest to it that never exceeds it
   *     and whose vertical acceleration stays within `hipsAccel`.
   *  3. legs: two-bone IK from the new hip joints to the old ankle positions,
   *     knee kept in its plane, foot and toe world rotations unchanged.
   */
  normalisePosture(clip, body, cfg, forward, speed) {
    if (cfg.standingTurn) return normaliseStandingTurn(this, clip, body, cfg);
    const data = this.data, bi = data.boneIndex, parents = data.parents, nb = this.nb, nk = clip.keyCount, n = nk - 1;   // key nk-1 repeats key 0
    const J = body.joints, H = clip.hipsPos, root = this.root;
    const lat = [forward[2], 0, -forward[0]];                         // up x forward
    const localQ = new Float32Array(nb * 4), palette = new Float32Array(nb * 12), rootPos = [0, 0, 0];
    const scratch = { wq: new Float64Array(nb * 4), wp: new Float64Array(nb * 3) };
    const W = new Float64Array(nk * nb * 4), ankle = new Float64Array(nk * 6), knee = new Float64Array(nk * 6), hipJ = new Float64Array(nk * 6), ball = new Float64Array(nk * 6), soleLow = new Float64Array(nk * 2);
    const legs = this.feet;
    const v = [0, 0, 0];
    const BP = body.positions, ballLow = new Float64Array(nk * 2);
    const ballVerts = legs.map((f) => Array.from(f.verts).filter((u) => Math.hypot(BP[u * 3] - J[f.toeBone * 3], BP[u * 3 + 2] - J[f.toeBone * 3 + 2]) <= BALL_RADIUS && BP[u * 3 + 1] <= BALL_SOLE));
    for (let k = 0; k < nk; k++) {
      samplePoseAtKey(clip, k, localQ, rootPos);
      computePalette(parents, J, localQ, rootPos, palette, scratch);
      W.set(scratch.wq, k * nb * 4);
      legs.forEach((f, fi) => { for (let c = 0; c < 3; c++) { ankle[k * 6 + fi * 3 + c] = scratch.wp[f.footBone * 3 + c]; knee[k * 6 + fi * 3 + c] = scratch.wp[f.legBone * 3 + c]; hipJ[k * 6 + fi * 3 + c] = scratch.wp[f.upBone * 3 + c]; ball[k * 6 + fi * 3 + c] = scratch.wp[f.toeBone * 3 + c]; } });
      if (cfg.swingKneeDeg) legs.forEach((f, fi) => { soleLow[k * 2 + fi] = this.soleHeight(f, body, palette); });
      legs.forEach((f, fi) => { ballLow[k * 2 + fi] = this.soleHeight(f, body, palette, ballVerts[fi]); });
    }
    // --- 1. constant pitch correction per bone
    const pitchOf = (k, b) => { qrot(W, (k * nb + b) * 4, 0, 1, 0, v); return Math.atan2(v[0] * forward[0] + v[2] * forward[2], v[1]); };
    const corr = new Float64Array(nb * 4);
    for (let b = 0; b < nb; b++) corr[b * 4 + 3] = 1;
    const meanPitchDeg = {};
    const setCorr = (name, targetDeg) => {
      const b = bi['mixamorig' + name];
      if (b === undefined || !clip.quats[b]) return;
      let mean = 0;
      for (let k = 0; k < n; k++) mean += pitchOf(k, b) / n;
      meanPitchDeg[name] = mean * 180 / Math.PI;
      const th = targetDeg * Math.PI / 180 - mean, sh = Math.sin(th / 2);
      corr[b * 4] = lat[0] * sh; corr[b * 4 + 1] = 0; corr[b * 4 + 2] = lat[2] * sh; corr[b * 4 + 3] = Math.cos(th / 2);
    };
    for (const name of TRUNK_BONES) setCorr(name, cfg.trunkPitchDeg);
    setCorr('Neck', cfg.headPitchDeg); setCorr('Head', cfg.headPitchDeg);
    const chest = bi.mixamorigSpine2;
    for (const S of ['Left', 'Right']) { const b = bi[`mixamorig${S}Shoulder`]; if (b !== undefined) for (let c = 0; c < 4; c++) corr[b * 4 + c] = corr[chest * 4 + c]; }
    const NW = new Float64Array(nk * nb * 4);
    for (let k = 0; k < nk; k++) {
      for (let b = 0; b < nb; b++) {
        const o = (k * nb + b) * 4, p = parents[b];
        if (!clip.quats[b] && p >= 0) { for (let c = 0; c < 4; c++) NW[o + c] = NW[(k * nb + p) * 4 + c]; continue; }   // rides on its parent
        qmul(corr, b * 4, W, o, NW, o);
      }
    }
    // --- 1b. feet and pelvis, in the walk's own frame: u along `forward`, w sideways (along `lat`), about the rest hips.
    // Planted feet are pinned, then stance width and stride are sized to this body (see placeFeet).
    const c0x = J[root * 3], c0z = J[root * 3 + 2];
    const U = (x, z) => (x - c0x) * forward[0] + (z - c0z) * forward[2], Wd = (x, z) => (x - c0x) * lat[0] + (z - c0z) * lat[2];
    const feet = cfg.stanceWidth ? placeFeet({ n, nk, times: clip.times, duration: clip.duration, speed, planted: this.sourceFootClearance(clip, true).map((c, fi) => (k) => c[k] <= CONTACT_NEAR || (ballVerts[fi].length > 0 && ballLow[k * 2 + fi] <= BALL_DOWN)), ankle, ball, U, Wd,
      hipW: Math.hypot(J[legs[0].upBone * 3] - J[legs[1].upBone * 3], J[legs[0].upBone * 3 + 2] - J[legs[1].upBone * 3 + 2]), stanceWidth: cfg.stanceWidth }) : null;
    const HU = new Float64Array(nk), HW = new Float64Array(nk);
    for (let k = 0; k < nk; k++) { HU[k] = U(H[k * 3], H[k * 3 + 2]); HW[k] = Wd(H[k * 3], H[k * 3 + 2]); }
    // pelvis rotation about the vertical: the hip of the leading leg goes forward (up to cfg.pelvisYawDeg each way, in step
    // with the feet's forward spread); the bones above the hips keep their world rotations, so only the pelvis turns
    let yawMaxDeg = 0;
    if (feet && cfg.pelvisYawDeg) {
      let spreadMax = 0;
      for (let k = 0; k < n; k++) spreadMax = Math.max(spreadMax, Math.abs(feet.u[k] - feet.u[nk + k]));
      const yq = [0, 0, 0, 1], tq = [0, 0, 0, 1], a = [0, 0, 0], b = [0, 0, 0];
      for (let k = 0; k < nk; k++) {
        const kk = k % n, o = (k * nb + root) * 4;
        qrot(NW, o, J[legs[0].upBone * 3] - J[root * 3], J[legs[0].upBone * 3 + 1] - J[root * 3 + 1], J[legs[0].upBone * 3 + 2] - J[root * 3 + 2], a);
        qrot(NW, o, J[legs[1].upBone * 3] - J[root * 3], J[legs[1].upBone * 3 + 1] - J[root * 3 + 1], J[legs[1].upBone * 3 + 2] - J[root * 3 + 2], b);
        const now = Math.atan2((a[0] - b[0]) * forward[0] + (a[2] - b[2]) * forward[2], (a[0] - b[0]) * lat[0] + (a[2] - b[2]) * lat[2]);
        const want = cfg.pelvisYawDeg * Math.PI / 180 * (spreadMax > 1e-6 ? (feet.u[kk] - feet.u[nk + kk]) / spreadMax : 0);
        const th = -(want - now), sh = Math.sin(th / 2);          // about +y, a positive angle turns lat towards -forward
        yq[1] = sh; yq[3] = Math.cos(th / 2);
        qmul(yq, 0, NW, o, tq, 0);
        for (let c = 0; c < 4; c++) NW[o + c] = tq[c];
        yawMaxDeg = Math.max(yawMaxDeg, Math.abs(want) * 180 / Math.PI);
      }
    }
    // --- 2. hips height
    const reach = new Float64Array(n), rel = new Float64Array(nk * 6);
    const lens = legs.map((f) => {
      const d = (a, b) => Math.hypot(J[a * 3] - J[b * 3], J[a * 3 + 1] - J[b * 3 + 1], J[a * 3 + 2] - J[b * 3 + 2]);
      return [d(f.upBone, f.legBone), d(f.legBone, f.footBone)];
    });
    // ceiling: the hips height of this body standing with straight, vertical legs
    // (a little above the rest pose, whose legs are spread)
    let stand = J[root * 3 + 1];
    {
      let gain = 0;
      legs.forEach((f, fi) => { gain = Math.max(gain, lens[fi][0] + lens[fi][1] - (J[f.upBone * 3 + 1] - J[f.footBone * 3 + 1])); });
      stand += gain;
    }
    for (let k = 0; k < nk; k++) legs.forEach((f, fi) => {
      qrot(NW, (k * nb + root) * 4, J[f.upBone * 3] - J[root * 3], J[f.upBone * 3 + 1] - J[root * 3 + 1], J[f.upBone * 3 + 2] - J[root * 3 + 2], v);
      rel[k * 6 + fi * 3] = v[0]; rel[k * 6 + fi * 3 + 1] = v[1]; rel[k * 6 + fi * 3 + 2] = v[2];
    });
    // ankle goal and hips position (x, z) at stride scale s (s = 1: the clip's own stride, feet pinned)
    const goal = new Float64Array(nk * 6), hxz = new Float64Array(nk * 2);
    const place = (s) => {
      for (let k = 0; k < nk; k++) {
        if (!feet) { hxz[k * 2] = H[k * 3]; hxz[k * 2 + 1] = H[k * 3 + 2]; legs.forEach((f, fi) => { for (let c = 0; c < 3; c++) goal[k * 6 + fi * 3 + c] = ankle[k * 6 + fi * 3 + c]; }); continue; }
        const kk = k % n, hu = s * HU[k], hw = feet.sx * HW[k];
        hxz[k * 2] = c0x + forward[0] * hu + lat[0] * hw; hxz[k * 2 + 1] = c0z + forward[2] * hu + lat[2] * hw;
        legs.forEach((f, fi) => {
          const i = fi * nk + kk, u = s * feet.u[i] + feet.offU[i], w = feet.sx * feet.w[i] + feet.offW[i], o = k * 6 + fi * 3;
          goal[o] = c0x + forward[0] * u + lat[0] * w; goal[o + 1] = ankle[o + 1]; goal[o + 2] = c0z + forward[2] * u + lat[2] * w;
        });
      }
    };
    const dt = clip.duration / n;
    const hipsFor = (s) => {
      place(s);
      for (let k = 0; k < n; k++) {
        let r = stand;
        legs.forEach((f, fi) => {
          const o = k * 6 + fi * 3;
          const dx = goal[o] - (hxz[k * 2] + rel[o]), dz = goal[o + 2] - (hxz[k * 2 + 1] + rel[o + 2]);
          const L = cfg.legExtension * (lens[fi][0] + lens[fi][1]);
          const y = goal[o + 1] - rel[o + 1] + Math.sqrt(Math.max(1e-8, L * L - dx * dx - dz * dz));
          if (y < r) r = y;
        });
        reach[k] = r;
      }
      // The reach has a cusp at each heel strike (the leading leg lands straight,
      // far in front of the hips), and a blur clamped to the reach keeps it: the
      // hips bounced there at 13-16 m/s2.  The hips ride the curve nearest to the
      // reach that never exceeds it and whose acceleration stays within the limit.
      const sm = cfg.hipsAccel ? smoothUnder(reach, reach, cfg.hipsAccel * dt * dt) : null;
      const h = sm ? sm.y : blurUnder(reach, 6);
      let lo = Infinity, hi = -Infinity;
      for (let k = 0; k < n; k++) { lo = Math.min(lo, h[k]); hi = Math.max(hi, h[k]); }
      return { sm, h, dip: hi - lo };
    };
    // Stride: the clip's own (scaled to this body's legs) unless the hips would travel up and down by more than
    // cfg.hipsDip; then the longest stride (down to cfg.strideMin of it) whose hips path stays within that.  Pelvis
    // rotation is already in the reach, so the stride shortens only by what the pelvis cannot take up.
    let stride = 1, hp = hipsFor(1);
    if (feet && cfg.hipsDip && hp.dip > cfg.hipsDip) {
      let lo = cfg.strideMin, hi = 1;
      const low = hipsFor(lo);
      if (low.dip <= cfg.hipsDip) {
        for (let it = 0; it < 14; it++) { const mid = (lo + hi) / 2; if (hipsFor(mid).dip <= cfg.hipsDip) lo = mid; else hi = mid; }
      }
      stride = lo;
      hp = hipsFor(stride);
    }
    const { sm, h } = hp;
    for (let k = 0; k < nk; k++) { H[k * 3] = hxz[k * 2]; H[k * 3 + 2] = hxz[k * 2 + 1]; }
    let hipsAccelMax = 0, hMin = Infinity, hMax = -Infinity;
    for (let k = 0; k < n; k++) {
      hipsAccelMax = Math.max(hipsAccelMax, Math.abs(h[(k + n - 1) % n] - 2 * h[k] + h[(k + 1) % n]) / (dt * dt));
      hMin = Math.min(hMin, h[k]); hMax = Math.max(hMax, h[k]);
    }
    let raiseMax = 0, raiseMean = 0;
    for (let k = 0; k < nk; k++) {
      const y = h[k % n];
      raiseMax = Math.max(raiseMax, y - H[k * 3 + 1]); raiseMean += (y - H[k * 3 + 1]) / nk;
      H[k * 3 + 1] = y;
    }
    // --- 3. legs, then write the local rotations
    const q1 = [0, 0, 0, 1], q2 = [0, 0, 0, 1], iq = [0, 0, 0, 1];
    let maxAnkleErr = 0, swingDropMax = 0;
    for (let k = 0; k < nk; k++) {
      const base = k * nb * 4;
      legs.forEach((f, fi) => {
        const o = k * 6 + fi * 3;
        const hipAt = [H[k * 3] + rel[o], H[k * 3 + 1] + rel[o + 1], H[k * 3 + 2] + rel[o + 2]];
        if (cfg.swingKneeDeg) {
          // high step: a foot closer to the hip than the swing knee limit allows is lowered (rigidly) until the knee
          // bends no more than cfg.swingKneeDeg, but its sole never comes nearer the ground than cfg.swingClearance
          // (or than it already was)
          const l1 = lens[fi][0], l2 = lens[fi][1], cb = Math.cos(cfg.swingKneeDeg * Math.PI / 180);
          const dMin = Math.sqrt(l1 * l1 + l2 * l2 + 2 * l1 * l2 * cb);
          const hx = goal[o] - hipAt[0], hz = goal[o + 2] - hipAt[2], hy = goal[o + 1] - hipAt[1];
          const need = dMin * dMin - hx * hx - hz * hz;
          if (need > 0 && hx * hx + hy * hy + hz * hz < dMin * dMin) {
            const drop = Math.min(hy + Math.sqrt(need), Math.max(0, soleLow[(k % n) * 2 + fi] - cfg.swingClearance));
            if (drop > 0) { goal[o + 1] -= drop; swingDropMax = Math.max(swingDropMax, drop); }
          }
        }
        const err = twoBoneIK([hipJ[o], hipJ[o + 1], hipJ[o + 2]], [knee[o], knee[o + 1], knee[o + 2]], [ankle[o], ankle[o + 1], ankle[o + 2]], hipAt,
          W, base + f.upBone * 4, W, base + f.legBone * 4, q1, q2, [goal[o], goal[o + 1], goal[o + 2]]);
        if (err > maxAnkleErr) maxAnkleErr = err;
        for (let c = 0; c < 4; c++) { NW[base + f.upBone * 4 + c] = q1[c]; NW[base + f.legBone * 4 + c] = q2[c]; NW[base + f.footBone * 4 + c] = W[base + f.footBone * 4 + c]; NW[base + f.toeBone * 4 + c] = W[base + f.toeBone * 4 + c]; }
      });
      for (let b = 0; b < nb; b++) {
        const q = clip.quats[b], p = parents[b];
        if (!q) continue;
        if (p < 0) { for (let c = 0; c < 4; c++) q[k * 4 + c] = NW[base + b * 4 + c]; } else {
          qconj(NW, base + p * 4, iq, 0);
          qmul(iq, 0, NW, base + b * 4, q, k * 4);
        }
        qnormalize(q, k * 4);
        if (k > 0 && q[k * 4] * q[k * 4 - 4] + q[k * 4 + 1] * q[k * 4 - 3] + q[k * 4 + 2] * q[k * 4 - 2] + q[k * 4 + 3] * q[k * 4 - 1] < 0) {
          q[k * 4] = -q[k * 4]; q[k * 4 + 1] = -q[k * 4 + 1]; q[k * 4 + 2] = -q[k * 4 + 2]; q[k * 4 + 3] = -q[k * 4 + 3];
        }
      }
    }
    return { meanSourcePitchDeg: meanPitchDeg, hipsRaiseMaxM: raiseMax, hipsRaiseMeanM: raiseMean, maxAnkleErrorM: maxAnkleErr, hipsDipM: hMax - hMin, hipsAccelMax, hipsSmoothSweeps: sm ? sm.sweeps : 0,
      stride, stanceScale: feet ? feet.sx : 1, stanceWidthM: feet ? feet.widthM : null, hipJointDistanceM: feet ? feet.hipW : null, pinMaxM: feet ? feet.pinMax : 0, pelvisYawMaxDeg: yawMaxDeg, swingDropMaxM: swingDropMax, travelSpeed: speed * stride };
  }

  /**
   * The source character is slimmer than most bodies made here, so its arm
   * swing can pass through this body's flank or hip.  Per side, find the
   * smallest constant outward rotation of the upper arm (about the chest's
   * forward axis) that keeps the arm ARM_MARGIN clear of the trunk over the
   * whole clip, and apply it to every key.
   */
  clearArms(clip, body) {
    const data = this.data, bi = data.boneIndex, parents = data.parents, nb = this.nb, nk = clip.keyCount;
    const P = body.positions, J = body.joints, si = data.skinIndex, sw = data.skinWeight;
    if (!this.armSetup) {
      // sample vertices on forearm, hand and the lower part of the upper arm; trunk triangles below the armpit
      const sides = ['Left', 'Right'].map((S) => {
        const arm = bi[`mixamorig${S}Arm`], fore = bi[`mixamorig${S}ForeArm`];
        const isArm = data.bones.map((b) => b.name.startsWith(`mixamorig${S}Arm`) || b.name.startsWith(`mixamorig${S}ForeArm`) || b.name.startsWith(`mixamorig${S}Hand`));
        const ax = [J[fore * 3] - J[arm * 3], J[fore * 3 + 1] - J[arm * 3 + 1], J[fore * 3 + 2] - J[arm * 3 + 2]];
        const al = Math.hypot(ax[0], ax[1], ax[2]);
        const verts = [];
        for (let v = 0; v < data.bodyVertexCount; v += 2) {
          let w = 0;
          for (let i = 0; i < 4; i++) if (isArm[si[v * 4 + i]]) w += sw[v * 4 + i];
          if (w < 0.95) continue;
          const along = ((P[v * 3] - J[arm * 3]) * ax[0] + (P[v * 3 + 1] - J[arm * 3 + 1]) * ax[1] + (P[v * 3 + 2] - J[arm * 3 + 2]) * ax[2]) / (al * al);
          if (along > 0.45) verts.push(v);
        }
        return { S, sign: S === 'Left' ? 1 : -1, arm, verts: Uint32Array.from(verts) };
      });
      const yTop = Math.min(J[bi.mixamorigLeftArm * 3 + 1], J[bi.mixamorigRightArm * 3 + 1]) - 0.07 * (J[bi.mixamorigNeck * 3 + 1] / 1.4);
      const yBot = (J[bi.mixamorigLeftLeg * 3 + 1] + J[bi.mixamorigRightLeg * 3 + 1]) / 2;
      const tris = [], used = new Uint8Array(data.bodyVertexCount);
      const T = data.trunkTris;
      for (let t = 0; t < T.length; t += 3) {
        const ya = P[T[t] * 3 + 1], yb = P[T[t + 1] * 3 + 1], yc = P[T[t + 2] * 3 + 1];
        if (Math.max(ya, yb, yc) > yTop || Math.min(ya, yb, yc) < yBot) continue;
        tris.push(T[t], T[t + 1], T[t + 2]);
        used[T[t]] = used[T[t + 1]] = used[T[t + 2]] = 1;
      }
      const trunkVerts = [];
      for (let v = 0; v < data.bodyVertexCount; v++) if (used[v]) trunkVerts.push(v);
      this.armSetup = { sides, tris: Uint32Array.from(tris), trunkVerts: Uint32Array.from(trunkVerts), posed: new Float32Array(data.bodyVertexCount * 3) };
    }
    const { sides, tris, trunkVerts, posed } = this.armSetup;
    const chest = bi.mixamorigSpine2;
    const localQ = new Float32Array(nb * 4), palette = new Float32Array(nb * 12), rootPos = [0, 0, 0];
    const scratch = { wq: new Float64Array(nb * 4), wp: new Float64Array(nb * 3) };
    const skinTo = (v, out, o) => {
      const x = P[v * 3], y = P[v * 3 + 1], z = P[v * 3 + 2];
      let ox = 0, oy = 0, oz = 0;
      for (let i = 0; i < 4; i++) {
        const w = sw[v * 4 + i];
        if (w === 0) continue;
        const m = si[v * 4 + i] * 12;
        ox += w * (palette[m] * x + palette[m + 1] * y + palette[m + 2] * z + palette[m + 3]);
        oy += w * (palette[m + 4] * x + palette[m + 5] * y + palette[m + 6] * z + palette[m + 7]);
        oz += w * (palette[m + 8] * x + palette[m + 9] * y + palette[m + 10] * z + palette[m + 11]);
      }
      out[o] = ox; out[o + 1] = oy; out[o + 2] = oz;
    };
    const keys = [];
    const fwd = [0, 0, 0], lat = [0, 0, 0];
    for (let k = 0; k < nk - 1; k++) {
      samplePoseAtKey(clip, k, localQ, rootPos);
      computePalette(parents, J, localQ, rootPos, palette, scratch);
      for (let n = 0; n < trunkVerts.length; n++) skinTo(trunkVerts[n], posed, trunkVerts[n] * 3);
      const wind = new WindingX(posed.slice(), tris, 0.012);
      qrot(scratch.wq, chest * 4, 0, 0, 1, fwd);
      qrot(scratch.wq, chest * 4, 1, 0, 0, lat);
      const perSide = sides.map((sd) => {
        const pts = new Float32Array(sd.verts.length * 3);
        for (let n = 0; n < sd.verts.length; n++) skinTo(sd.verts[n], pts, n * 3);
        return { pts, joint: [scratch.wp[sd.arm * 3], scratch.wp[sd.arm * 3 + 1], scratch.wp[sd.arm * 3 + 2]], armQ: Array.from(scratch.wq.subarray(sd.arm * 4, sd.arm * 4 + 4)), parentQ: Array.from(scratch.wq.subarray(parents[sd.arm] * 4, parents[sd.arm] * 4 + 4)) };
      });
      keys.push({ wind, fwd: [fwd[0], fwd[1], fwd[2]], lat: [lat[0], lat[1], lat[2]], perSide });
    }
    const rq = [0, 0, 0, 1], v3 = [0, 0, 0];
    const result = [];
    sides.forEach((sd, sIdx) => {
      const fails = (th) => {
        for (const key of keys) {
          const ps = key.perSide[sIdx], sh = Math.sin(sd.sign * th / 2);
          rq[0] = key.fwd[0] * sh; rq[1] = key.fwd[1] * sh; rq[2] = key.fwd[2] * sh; rq[3] = Math.cos(th / 2);
          const mx = -sd.sign * ARM_MARGIN * key.lat[0], my = -sd.sign * ARM_MARGIN * key.lat[1], mz = -sd.sign * ARM_MARGIN * key.lat[2];
          for (let n = 0; n < ps.pts.length; n += 3) {
            qrot(rq, 0, ps.pts[n] - ps.joint[0], ps.pts[n + 1] - ps.joint[1], ps.pts[n + 2] - ps.joint[2], v3);
            if (key.wind.count(ps.joint[0] + v3[0] + mx, ps.joint[1] + v3[1] + my, ps.joint[2] + v3[2] + mz, sd.sign) >= 1) return true;
          }
        }
        return false;
      };
      let th = 0;
      if (fails(0)) {
        let lo = 0, hi = MAX_ARM_ABDUCTION;
        if (!fails(hi)) { for (let it = 0; it < 9; it++) { const mid = (lo + hi) / 2; if (fails(mid)) lo = mid; else hi = mid; } }
        th = hi;
      }
      result.push(th * 180 / Math.PI);
      if (th === 0) return;
      const q = clip.quats[sd.arm], nq = [0, 0, 0, 1], iq = [0, 0, 0, 1];
      for (let k = 0; k < nk; k++) {
        const key = keys[k === nk - 1 ? 0 : k], ps = key.perSide[sIdx], sh = Math.sin(sd.sign * th / 2);
        rq[0] = key.fwd[0] * sh; rq[1] = key.fwd[1] * sh; rq[2] = key.fwd[2] * sh; rq[3] = Math.cos(th / 2);
        qmul(rq, 0, ps.armQ, 0, nq, 0);
        qconj(ps.parentQ, 0, iq, 0);
        qmul(iq, 0, nq, 0, q, k * 4);
        qnormalize(q, k * 4);
        if (k > 0 && q[k * 4] * q[k * 4 - 4] + q[k * 4 + 1] * q[k * 4 - 3] + q[k * 4 + 2] * q[k * 4 - 2] + q[k * 4 + 3] * q[k * 4 - 1] < 0) {
          q[k * 4] = -q[k * 4]; q[k * 4 + 1] = -q[k * 4 + 1]; q[k * 4 + 2] = -q[k * 4 + 2]; q[k * 4 + 3] = -q[k * 4 + 3];
        }
      }
    });
    return result;
  }

  /**
   * Source motion clips often omit finger bones, leaving the hands frozen in
   * the splayed A-pose bind geometry.  For any finger chain with no source
   * track, derive a natural, gently curled hand posture from this body's rest
   * finger joints and tails and write it to every key before clearArms runs.
   */
  relaxHands(clip, body) {
    if (!this.handChains.length) return;
    const J = body.joints, T = body.tails, nk = clip.keyCount;
    const RAD = Math.PI / 180;
    const pt = (arr, b) => [arr[b * 3], arr[b * 3 + 1], arr[b * 3 + 2]];
    const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
    const fillTrack = (b, q) => {
      const a = clip.quats[b];
      if (!a) return;
      for (let k = 0; k < nk; k++) { a[k * 4] = q[0]; a[k * 4 + 1] = q[1]; a[k * 4 + 2] = q[2]; a[k * 4 + 3] = q[3]; }
    };
    const wq1 = [0, 0, 0, 1], wq2 = [0, 0, 0, 1], wq3 = [0, 0, 0, 1], stepQ = [0, 0, 0, 1], lq2 = [0, 0, 0, 1], lq3 = [0, 0, 0, 1], inv = [0, 0, 0, 1], tmp = [0, 0, 0];
    const alignChain = (b1, b2, b3, d1, d2, d3) => {
      const p1 = pt(J, b1), p2 = pt(J, b2), p3 = pt(J, b3), p4 = pt(T, b3);
      const v1 = norm(sub(p2, p1)), v2 = norm(sub(p3, p2)), v3 = norm(sub(p4, p3));
      qFromTo(v1, d1, wq1, 0);
      qrot(wq1, 0, v2[0], v2[1], v2[2], tmp);
      qFromTo(tmp, d2, stepQ, 0); qmul(stepQ, 0, wq1, 0, wq2, 0);
      qrot(wq2, 0, v3[0], v3[1], v3[2], tmp);
      qFromTo(tmp, d3, stepQ, 0); qmul(stepQ, 0, wq2, 0, wq3, 0);
      qconj(wq1, 0, inv, 0); qmul(inv, 0, wq2, 0, lq2, 0);
      qconj(wq2, 0, inv, 0); qmul(inv, 0, wq3, 0, lq3, 0);
      qnormalize(wq1, 0); qnormalize(lq2, 0); qnormalize(lq3, 0);
      fillTrack(b1, wq1); fillTrack(b2, lq2); fillTrack(b3, lq3);
    };
    for (const h of this.handChains) {
      const idxB = h.fingers[0].bones, midB = h.fingers[1].bones, pnkB = h.fingers[3].bones;
      if (idxB[0] === undefined || midB[0] === undefined || pnkB[0] === undefined) continue;
      const w = pt(J, h.hand), ix = pt(J, idxB[0]), mid = pt(J, midB[0]), pk = pt(J, pnkB[0]);
      const hx = norm(sub(mid, w)), spanRaw = norm(sub(ix, pk)), nrm = norm(cross(hx, spanRaw));
      const palmN = [h.sign * nrm[0], h.sign * nrm[1], h.sign * nrm[2]];
      const sH = dot(spanRaw, hx), sP = dot(spanRaw, palmN);
      const rad = norm([spanRaw[0] - sH * hx[0] - sP * palmN[0], spanRaw[1] - sH * hx[1] - sP * palmN[1], spanRaw[2] - sH * hx[2] - sP * palmN[2]]);
      const dirInHand = (a, b, c) => norm([a * hx[0] + b * rad[0] + c * palmN[0], a * hx[1] + b * rad[1] + c * palmN[1], a * hx[2] + b * rad[2] + c * palmN[2]]);
      const fingerDir = (splayDeg, curlDeg, archDeg) => {
        const sp = splayDeg * RAD, cl = curlDeg * RAD, ar = archDeg * RAD;
        const base = [Math.cos(sp) * hx[0] + Math.sin(sp) * rad[0], Math.cos(sp) * hx[1] + Math.sin(sp) * rad[1], Math.cos(sp) * hx[2] + Math.sin(sp) * rad[2]];
        const pTilt = norm([palmN[0] * Math.cos(ar) + rad[0] * Math.sin(ar), palmN[1] * Math.cos(ar) + rad[1] * Math.sin(ar), palmN[2] * Math.cos(ar) + rad[2] * Math.sin(ar)]);
        const d = dot(pTilt, base);
        const pOrtho = norm([pTilt[0] - d * base[0], pTilt[1] - d * base[1], pTilt[2] - d * base[2]]);
        return norm([base[0] * Math.cos(cl) + pOrtho[0] * Math.sin(cl), base[1] * Math.cos(cl) + pOrtho[1] * Math.sin(cl), base[2] * Math.cos(cl) + pOrtho[2] * Math.sin(cl)]);
      };
      for (const f of h.fingers) {
        if (!f.active) continue;
        const { splayDeg, mcpDeg, pipDeg, dipDeg, archDeg } = f.spec;
        alignChain(f.bones[0], f.bones[1], f.bones[2],
          fingerDir(splayDeg, mcpDeg, archDeg),
          fingerDir(splayDeg, mcpDeg + pipDeg, archDeg),
          fingerDir(splayDeg, mcpDeg + pipDeg + dipDeg, archDeg));
      }
      if (h.thumb.active) {
        const th = RELAXED_HAND.thumb;
        alignChain(h.thumb.bones[0], h.thumb.bones[1], h.thumb.bones[2],
          dirInHand(th.d1[0], th.d1[1], th.d1[2]),
          dirInHand(th.d2[0], th.d2[1], th.d2[2]),
          dirInHand(th.d3[0], th.d3[1], th.d3[2]));
      }
    }
  }

}

/**
 * Two-bone IK.  hip, knee, ankle: current joint positions; newHip: where the
 * hip joint is now; the ankle stays where it is.  wqUp / wqLow: current world
 * rotations of the two bones.  Writes their new world rotations to q1, q2 and
 * returns the distance by which the ankle is out of reach (0 if reached).
 * The knee keeps the side it bends to.
 */
function twoBoneIK(hip, knee, ankle, newHip, wqUp, uo, wqLow, lo, q1, q2, goal = ankle) {
  const kr = [knee[0] - hip[0], knee[1] - hip[1], knee[2] - hip[2]], sr = [ankle[0] - knee[0], ankle[1] - knee[1], ankle[2] - knee[2]];
  const l1 = Math.hypot(kr[0], kr[1], kr[2]), l2 = Math.hypot(sr[0], sr[1], sr[2]);
  const t = [goal[0] - newHip[0], goal[1] - newHip[1], goal[2] - newHip[2]];
  let d = Math.hypot(t[0], t[1], t[2]), miss = 0;
  const dMax = (l1 + l2) * 0.9999;
  if (d > dMax) { miss = d - dMax; for (let c = 0; c < 3; c++) t[c] *= dMax / d; d = dMax; }
  const u = [t[0] / d, t[1] / d, t[2] / d];
  // bend direction: the old knee offset from the old hip->ankle line, made perpendicular to the new line
  const ol = [ankle[0] - hip[0], ankle[1] - hip[1], ankle[2] - hip[2]], oll = Math.hypot(ol[0], ol[1], ol[2]) || 1;
  const ko = (kr[0] * ol[0] + kr[1] * ol[1] + kr[2] * ol[2]) / (oll * oll);
  let b = [kr[0] - ol[0] * ko, kr[1] - ol[1] * ko, kr[2] - ol[2] * ko];
  if (Math.hypot(b[0], b[1], b[2]) < 1e-6) b = [0, 0, 1];
  const bu = b[0] * u[0] + b[1] * u[1] + b[2] * u[2];
  b = [b[0] - u[0] * bu, b[1] - u[1] * bu, b[2] - u[2] * bu];
  const bl = Math.hypot(b[0], b[1], b[2]) || 1;
  const ca = Math.min(1, Math.max(-1, (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d))), sa = Math.sqrt(1 - ca * ca);
  const k2 = [l1 * (ca * u[0] + sa * b[0] / bl), l1 * (ca * u[1] + sa * b[1] / bl), l1 * (ca * u[2] + sa * b[2] / bl)];
  const r1 = [0, 0, 0, 1], r2 = [0, 0, 0, 1], tmp = [0, 0, 0, 1], sh = [0, 0, 0];
  qFromTo([kr[0] / l1, kr[1] / l1, kr[2] / l1], [k2[0] / l1, k2[1] / l1, k2[2] / l1], r1);
  qmul(r1, 0, wqUp, uo, q1, 0);
  qrot(r1, 0, sr[0] / l2, sr[1] / l2, sr[2] / l2, sh);
  const s2 = [t[0] - k2[0], t[1] - k2[1], t[2] - k2[2]], s2l = Math.hypot(s2[0], s2[1], s2[2]);
  qFromTo(sh, [s2[0] / s2l, s2[1] / s2l, s2[2] / s2l], r2);
  qmul(r1, 0, wqLow, lo, tmp, 0);
  qmul(r2, 0, tmp, 0, q2, 0);
  qnormalize(q1, 0); qnormalize(q2, 0);
  return miss;
}

/**
 * Where the feet go in a travelling loop that is played in place (see normalisePosture, step 1b).
 * Coordinates: u along the walk, w sideways, both about the rest hips; `speed` is the travel speed at the clip's
 * own stride (the source's root motion scaled to this body's legs).
 *  1. Pinning.  While a source foot is planted (`planted[fi](k)`, the T3 contact rule) the ball of the foot (toe
 *     joint) must stand still on the travelling ground, i.e. u + speed t is constant.  The source foot creeps forward
 *     by a few centimetres over a stance; each planted stretch is held at the mean of its travelling positions, and
 *     between stretches the correction is blended over the swing (smoothstep in time), so the swing foot starts and
 *     lands where the pinned foot is.
 *  2. Stance width.  Sideways positions (feet and hips sway alike, about the body's midline, so a planted foot stays
 *     planted) are scaled so that the widest sideways distance between the ankle joints is at most `stanceWidth`
 *     times the distance between this body's hip joints.
 * Returns per foot (index fi * nk + k) the pinned ball u, w at stride 1, the ankle's offset from the ball (u, w; the
 * foot is moved rigidly, its rotation is the clip's), the sideways scale `sx`, the resulting width, and the largest
 * pinning correction.  The stride scale itself is applied by the caller: u -> s * u keeps a pinned ball pinned at
 * speed s * speed.
 */
function placeFeet({ n, nk, times, duration, speed, planted, ankle, ball, U, Wd, hipW, stanceWidth }) {
  const u = new Float64Array(2 * nk), w = new Float64Array(2 * nk), offU = new Float64Array(2 * nk), offW = new Float64Array(2 * nk);
  let pinMax = 0;
  for (let fi = 0; fi < 2; fi++) {
    const bu = new Float64Array(n), bw = new Float64Array(n), du = new Float64Array(n), dw = new Float64Array(n);
    for (let k = 0; k < n; k++) {
      const o = k * 6 + fi * 3;
      bu[k] = U(ball[o], ball[o + 2]); bw[k] = Wd(ball[o], ball[o + 2]);
      offU[fi * nk + k] = U(ankle[o], ankle[o + 2]) - bu[k]; offW[fi * nk + k] = Wd(ankle[o], ankle[o + 2]) - bw[k];
    }
    let start = 0;
    while (start < n && planted[fi](start)) start++;
    if (start < n) {
      // keys in order from just after a lifted key, with unrolled times; planted stretches
      const seq = [];
      for (let i = 1; i <= n; i++) { const k = (start + i) % n; seq.push({ k, t: times[k] + (start + i >= n ? duration : 0), p: planted[fi](k) }); }
      const stretches = [];
      for (let i = 0; i < seq.length; i++) {
        if (!seq[i].p) continue;
        const s = { a: i, b: i };
        while (s.b + 1 < seq.length && seq[s.b + 1].p) s.b++;
        stretches.push(s); i = s.b;
      }
      for (const s of stretches) {
        let pu = 0, pw = 0;
        for (let i = s.a; i <= s.b; i++) { pu += (bu[seq[i].k] + speed * seq[i].t) / (s.b - s.a + 1); pw += bw[seq[i].k] / (s.b - s.a + 1); }
        for (let i = s.a; i <= s.b; i++) { const k = seq[i].k; du[k] = pu - (bu[k] + speed * seq[i].t); dw[k] = pw - bw[k]; }
      }
      if (stretches.length) {
        const m = stretches.length;
        for (let i = 0; i < seq.length; i++) {
          if (seq[i].p) continue;
          let j = 0;
          while (j < m && stretches[j].b < i) j++;            // next stretch after i is j (or the first one, a cycle later)
          const prev = j === 0 ? stretches[m - 1] : stretches[j - 1], next = j === m ? stretches[0] : stretches[j];
          const te = seq[prev.b].t - (j === 0 ? duration : 0), ts = seq[next.a].t + (j === m ? duration : 0);
          const ke = seq[prev.b].k, ks = seq[next.a].k;
          let f = Math.min(1, Math.max(0, (seq[i].t - te) / (ts - te)));
          f = f * f * (3 - 2 * f);
          du[seq[i].k] = du[ke] + (du[ks] - du[ke]) * f; dw[seq[i].k] = dw[ke] + (dw[ks] - dw[ke]) * f;
        }
      }
    }
    for (let k = 0; k < n; k++) {
      u[fi * nk + k] = bu[k] + du[k]; w[fi * nk + k] = bw[k] + dw[k];
      pinMax = Math.max(pinMax, Math.hypot(du[k], dw[k]));
    }
  }
  const widthAt = (sx) => { let m = 0; for (let k = 0; k < n; k++) m = Math.max(m, Math.abs(sx * (w[k] - w[nk + k]) + offW[k] - offW[nk + k])); return m; };
  let sx = 1;
  const target = stanceWidth * hipW;
  if (widthAt(1) > target) {
    let lo = 0, hi = 1;
    for (let it = 0; it < 30; it++) { const mid = (lo + hi) / 2; if (widthAt(mid) > target) hi = mid; else lo = mid; }
    sx = lo;
  }
  return { u, w, offU, offW, sx, widthM: widthAt(sx), hipW, pinMax };
}

/** Blur over the loop, clamped to the reach key by key (used when a clip sets no acceleration limit).  It keeps a cusp wherever the reach has one. */
function blurUnder(reach, passes) {
  const n = reach.length;
  let h = Float64Array.from(reach);
  for (let it = 0; it < passes; it++) {
    const s = new Float64Array(n);
    for (let k = 0; k < n; k++) s[k] = Math.min(reach[k], 0.25 * h[(k + n - 1) % n] + 0.5 * h[k] + 0.25 * h[(k + 1) % n]);
    h = s;
  }
  return h;
}

/**
 * The periodic curve y that is nearest to `target` (least squares) among all
 * curves with  y[k] <= reach[k]  and  |y[k-1] - 2 y[k] + y[k+1]| <= bend  at
 * every key (bend = acceleration limit x key spacing squared).
 * Dykstra's alternating projections over the half-spaces; the set is never
 * empty (a level line at the lowest reach is in it).  At the end the curve is
 * lowered as a whole by what is left above the reach (below a nanometre), so
 * the result never asks a leg to reach farther than it can.
 */
function smoothUnder(target, reach, bend, sweeps = SMOOTH_SWEEPS) {
  const n = reach.length;
  const y = Float64Array.from(target), box = new Float64Array(n), up = new Float64Array(n), dn = new Float64Array(n);
  let used = 0;
  for (let it = 0; it < sweeps; it++) {
    let moved = 0;
    for (let k = 0; k < n; k++) {             // y <= reach
      const v = y[k] + box[k], p = v > reach[k] ? reach[k] : v;
      box[k] = v - p; y[k] = p;
    }
    for (let k = 0; k < n; k++) {             // second difference <= bend, then >= -bend  (normal (1, -2, 1), squared length 6)
      const a = k === 0 ? n - 1 : k - 1, b = k === n - 1 ? 0 : k + 1;
      let g = y[a] - 2 * y[k] + y[b] + 6 * up[k];
      let l = g > bend ? (g - bend) / 6 : 0;
      let d = up[k] - l;
      if (d !== 0) { y[a] += d; y[k] -= 2 * d; y[b] += d; moved = Math.max(moved, Math.abs(d)); }
      up[k] = l;
      g = -(y[a] - 2 * y[k] + y[b]) + 6 * dn[k];
      l = g > bend ? (g - bend) / 6 : 0;
      d = dn[k] - l;
      if (d !== 0) { y[a] -= d; y[k] += 2 * d; y[b] -= d; moved = Math.max(moved, Math.abs(d)); }
      dn[k] = l;
    }
    used = it + 1;
    if (it > 8 && moved < 1e-9) break;
  }
  let over = 0;
  for (let k = 0; k < n; k++) over = Math.max(over, y[k] - reach[k]);
  for (let k = 0; k < n; k++) y[k] -= over;
  return { y, sweeps: used, loweredM: over };
}

function samplePoseAtKey(clip, k, localQ, rootPos) {
  const nb = clip.quats.length;
  for (let b = 0; b < nb; b++) {
    const q = clip.quats[b];
    if (q) { localQ[b * 4] = q[k * 4]; localQ[b * 4 + 1] = q[k * 4 + 1]; localQ[b * 4 + 2] = q[k * 4 + 2]; localQ[b * 4 + 3] = q[k * 4 + 3]; }
    else { localQ[b * 4] = 0; localQ[b * 4 + 1] = 0; localQ[b * 4 + 2] = 0; localQ[b * 4 + 3] = 1; }
  }
  rootPos[0] = clip.hipsPos[k * 3]; rootPos[1] = clip.hipsPos[k * 3 + 1]; rootPos[2] = clip.hipsPos[k * 3 + 2];
}

/** Pose of the clip at time t (seconds, wrapped into the clip). */
export function samplePose(clip, t, localQ, rootPos) {
  const times = clip.times, n = times.length;
  t = ((t % clip.duration) + clip.duration) % clip.duration;
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (times[m] <= t) lo = m; else hi = m; }
  const f = (t - times[lo]) / (times[hi] - times[lo]);
  const nb = clip.quats.length;
  // foot bones: their own denser track (Retargeter.denseFeet), as the mixer plays it
  const st = clip.subTimes;
  let slo = 0, sf = 0;
  if (st) {
    let shi = st.length - 1;
    while (shi - slo > 1) { const m = (slo + shi) >> 1; if (st[m] <= t) slo = m; else shi = m; }
    sf = (t - st[slo]) / (st[slo + 1] - st[slo]);
  }
  for (let b = 0; b < nb; b++) {
    const q = clip.quats[b], s = clip.subQuats && clip.subQuats[b];
    if (s) qslerp(s, slo * 4, s, (slo + 1) * 4, sf, localQ, b * 4);
    else if (q) qslerp(q, lo * 4, q, hi * 4, f, localQ, b * 4);
    else { localQ[b * 4] = 0; localQ[b * 4 + 1] = 0; localQ[b * 4 + 2] = 0; localQ[b * 4 + 3] = 1; }
  }
  const H = clip.hipsPos;
  for (let c = 0; c < 3; c++) rootPos[c] = H[lo * 3 + c] + (H[hi * 3 + c] - H[lo * 3 + c]) * f;
}

/** Sorted list of valid clip names in a loaded motion bundle. */
export function listMotionClips(motion) {
  return Object.keys(motion.clips).sort();
}

function unknownClipError(name, motion) {
  const valid = listMotionClips(motion);
  return new Error(`unknown animation clip "${name}"; valid clips (${valid.length}): ${valid.join(', ')}`);
}

/**
 * Posture & foot-pinning for a cyclic standing-turn clip (e.g. `ready`, iteration 63).
 * Kept separate from `normalisePosture` so `walk` stays bit-identical.
 */
function normaliseStandingTurn(ret, clip, body, cfg) {
  const data = ret.data, bi = data.boneIndex, parents = data.parents, nb = ret.nb, nk = clip.keyCount, n = nk - 1;
  const J = body.joints, P = body.positions, si = data.skinIndex, sw = data.skinWeight, H = clip.hipsPos, root = ret.root;
  const legs = ret.feet, RAD = Math.PI / 180;
  const localQ = new Float32Array(nb * 4), palette = new Float32Array(nb * 12), rootPos = [0, 0, 0];
  const scratch = { wq: new Float64Array(nb * 4), wp: new Float64Array(nb * 3) };
  const W = new Float64Array(nk * nb * 4), ankle = new Float64Array(nk * 6), knee = new Float64Array(nk * 6), hipJ = new Float64Array(nk * 6);
  for (let k = 0; k < nk; k++) {
    samplePoseAtKey(clip, k, localQ, rootPos);
    computePalette(parents, J, localQ, rootPos, palette, scratch);
    W.set(scratch.wq, k * nb * 4);
    legs.forEach((f, fi) => {
      for (let c = 0; c < 3; c++) {
        ankle[k * 6 + fi * 3 + c] = scratch.wp[f.footBone * 3 + c];
        knee[k * 6 + fi * 3 + c] = scratch.wp[f.legBone * 3 + c];
        hipJ[k * 6 + fi * 3 + c] = scratch.wp[f.upBone * 3 + c];
      }
    });
  }
  const wrapPi = (a) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
  const meanQuat = (bone) => {
    const m = [0, 0, 0, 0], o0 = bone * 4;
    for (let k = 0; k < n; k++) {
      const o = (k * nb + bone) * 4;
      const dot = W[o] * W[o0] + W[o + 1] * W[o0 + 1] + W[o + 2] * W[o0 + 2] + W[o + 3] * W[o0 + 3];
      const sg = dot < 0 ? -1 : 1;
      for (let c = 0; c < 4; c++) m[c] += sg * W[o + c];
    }
    qnormalize(m, 0);
    return m;
  };
  const v = [0, 0, 0], tOff = [0, 0, 0], vf = [0, 0, 0], vt = [0, 0, 0];
  // 1. Pin each foot's world rotation to its circular mean and ground it at y = 0.
  const footQ = legs.map((f) => meanQuat(f.footBone));
  const toeQ = legs.map((f) => meanQuat(f.toeBone));
  const meanX = [0, 0], meanZ = [0, 0], pinY = [0, 0];
  legs.forEach((f, fi) => {
    for (let k = 0; k < n; k++) { meanX[fi] += ankle[k * 6 + fi * 3] / n; meanZ[fi] += ankle[k * 6 + fi * 3 + 2] / n; }
    const fb = f.footBone, tb = f.toeBone;
    qrot(footQ[fi], 0, J[tb * 3] - J[fb * 3], J[tb * 3 + 1] - J[fb * 3 + 1], J[tb * 3 + 2] - J[fb * 3 + 2], tOff);
    let low = Infinity;
    for (let i = 0; i < f.verts.length; i++) {
      const u = f.verts[i], x = P[u * 3], y = P[u * 3 + 1], z = P[u * 3 + 2];
      let wf = 0, wt = 0;
      for (let c = 0; c < 4; c++) {
        const b = si[u * 4 + c];
        if (b === fb) wf += sw[u * 4 + c];
        else if (b === tb) wt += sw[u * 4 + c];
      }
      if (wf + wt < 0.99) continue; // ignore ankle-collar vertices blended with the shin
      qrot(footQ[fi], 0, x - J[fb * 3], y - J[fb * 3 + 1], z - J[fb * 3 + 2], vf);
      qrot(toeQ[fi], 0, x - J[tb * 3], y - J[tb * 3 + 1], z - J[tb * 3 + 2], vt);
      const wy = (wf * vf[1] + wt * (tOff[1] + vt[1])) / (wf + wt);
      if (wy < low) low = wy;
    }
    pinY[fi] = Number.isFinite(low) ? -low : ankle[fi * 3 + 1];
  });
  const c0x = J[root * 3];
  const hipW = Math.hypot(J[legs[0].upBone * 3] - J[legs[1].upBone * 3], J[legs[0].upBone * 3 + 2] - J[legs[1].upBone * 3 + 2]);
  const rawW = Math.abs(meanX[0] - meanX[1]);
  const sx = (cfg.stanceWidth && rawW > cfg.stanceWidth * hipW) ? (cfg.stanceWidth * hipW / rawW) : 1;
  const pinX = [c0x + sx * (meanX[0] - c0x), c0x + sx * (meanX[1] - c0x)];
  const pinZ = [meanZ[0], meanZ[1]];
  // mean foot facing yaw
  let fySin = 0, fyCos = 0;
  for (let fi = 0; fi < 2; fi++) { qrot(footQ[fi], 0, 0, 0, 1, v); const l = Math.hypot(v[0], v[2]) || 1; fySin += v[0] / l; fyCos += v[2] / l; }
  const meanFootYaw = Math.atan2(fySin, fyCos);

  // 2. Smoothly cap pelvis yaw relative to mean foot yaw; upper-body bones keep world orientation (full turn preserved).
  const NW = Float64Array.from(W);
  const maxYaw = (cfg.pelvisYawMaxDeg || 28) * RAD;
  const hipsFwdX = new Float64Array(nk), hipsFwdZ = new Float64Array(nk);
  const yq = [0, 0, 0, 1], tq = [0, 0, 0, 1];
  for (let k = 0; k < nk; k++) {
    const kk = k % n, o = (kk * nb + root) * 4;
    qrot(W, o, 0, 0, 1, v);
    const hy = Math.atan2(v[0], v[2]);
    const dy = wrapPi(hy - meanFootYaw);
    const wantDy = maxYaw * Math.tanh(dy / maxYaw);
    const dth = wantDy - dy;
    yq[1] = Math.sin(dth / 2); yq[3] = Math.cos(dth / 2);
    qmul(yq, 0, W, o, tq, 0);
    for (let c = 0; c < 4; c++) NW[(k * nb + root) * 4 + c] = tq[c];
    for (let b = 0; b < nb; b++) if (b !== root) for (let c = 0; c < 4; c++) NW[(k * nb + b) * 4 + c] = W[(kk * nb + b) * 4 + c];
    qrot(tq, 0, 0, 0, 1, v);
    const fl = Math.hypot(v[0], v[2]) || 1;
    hipsFwdX[k] = v[0] / fl; hipsFwdZ[k] = v[2] / fl;
  }

  // 3. Per-key trunk / neck / head pitch normalisation in the pelvis's own forward frame.
  const pitchScale = cfg.trunkPitchScale ?? 1;
  const boneNames = [...TRUNK_BONES, 'Neck', 'Head'];
  const chestCorr = new Float64Array(nk * 4);
  for (let k = 0; k < nk; k++) chestCorr[k * 4 + 3] = 1;
  const meanPitchDeg = {};
  const pq = [0, 0, 0, 1];
  for (const name of boneNames) {
    const b = bi['mixamorig' + name];
    if (b === undefined || !clip.quats[b]) continue;
    const ps = new Float64Array(n);
    let mean = 0;
    for (let k = 0; k < n; k++) {
      qrot(NW, (k * nb + b) * 4, 0, 1, 0, v);
      ps[k] = Math.atan2(v[0] * hipsFwdX[k] + v[2] * hipsFwdZ[k], v[1]);
      mean += ps[k] / n;
    }
    meanPitchDeg[name] = mean / RAD;
    const isTrunk = TRUNK_BONES.includes(name);
    const tgt = (isTrunk ? cfg.trunkPitchDeg : cfg.headPitchDeg) * RAD;
    const sc = isTrunk ? pitchScale : 1;
    for (let k = 0; k < nk; k++) {
      const kk = k % n, th = (tgt + (ps[kk] - mean) * sc) - ps[kk], sh = Math.sin(th / 2);
      // lat = up x fwd = (fwdZ, 0, -fwdX); positive angle tilts +Y toward +fwd
      pq[0] = hipsFwdZ[kk] * sh; pq[1] = 0; pq[2] = -hipsFwdX[kk] * sh; pq[3] = Math.cos(th / 2);
      const o = (k * nb + b) * 4;
      qmul(pq, 0, NW, o, tq, 0);
      for (let c = 0; c < 4; c++) NW[o + c] = tq[c];
      if (name === 'Spine2') for (let c = 0; c < 4; c++) chestCorr[k * 4 + c] = pq[c];
    }
  }
  for (const S of ['Left', 'Right']) {
    const b = bi[`mixamorig${S}Shoulder`];
    if (b === undefined) continue;
    for (let k = 0; k < nk; k++) {
      const o = (k * nb + b) * 4;
      qmul(chestCorr, k * 4, NW, o, tq, 0);
      for (let c = 0; c < 4; c++) NW[o + c] = tq[c];
    }
  }
  for (let k = 0; k < nk; k++) for (let b = 0; b < nb; b++) {
    const p = parents[b];
    if (!clip.quats[b] && p >= 0) for (let c = 0; c < 4; c++) NW[(k * nb + b) * 4 + c] = NW[(k * nb + p) * 4 + c];
  }

  // 4. Hips height (smoothed under leg reach) and two-bone IK to the pinned ankles.
  const lens = legs.map((f) => {
    const d = (a, b) => Math.hypot(J[a * 3] - J[b * 3], J[a * 3 + 1] - J[b * 3 + 1], J[a * 3 + 2] - J[b * 3 + 2]);
    return [d(f.upBone, f.legBone), d(f.legBone, f.footBone)];
  });
  let stand = J[root * 3 + 1];
  { let gain = 0; legs.forEach((f, fi) => { gain = Math.max(gain, lens[fi][0] + lens[fi][1] - (J[f.upBone * 3 + 1] - J[f.footBone * 3 + 1])); }); stand += gain; }
  const rel = new Float64Array(nk * 6), reach = new Float64Array(n);
  for (let k = 0; k < nk; k++) {
    const kk = k % n;
    H[k * 3] = c0x + sx * (H[kk * 3] - c0x);
    H[k * 3 + 2] = H[kk * 3 + 2];
    legs.forEach((f, fi) => {
      qrot(NW, (k * nb + root) * 4, J[f.upBone * 3] - J[root * 3], J[f.upBone * 3 + 1] - J[root * 3 + 1], J[f.upBone * 3 + 2] - J[root * 3 + 2], v);
      for (let c = 0; c < 3; c++) rel[k * 6 + fi * 3 + c] = v[c];
    });
  }
  for (let k = 0; k < n; k++) {
    let r = stand;
    legs.forEach((f, fi) => {
      const o = k * 6 + fi * 3, dx = pinX[fi] - (H[k * 3] + rel[o]), dz = pinZ[fi] - (H[k * 3 + 2] + rel[o + 2]);
      const L = cfg.legExtension * (lens[fi][0] + lens[fi][1]);
      const y = pinY[fi] - rel[o + 1] + Math.sqrt(Math.max(1e-8, L * L - dx * dx - dz * dz));
      if (y < r) r = y;
    });
    reach[k] = r;
  }
  const dt = clip.duration / n;
  const sm = smoothUnder(reach, reach, cfg.hipsAccel * dt * dt);
  const h = sm.y;
  let hipsAccelMax = 0, hMin = Infinity, hMax = -Infinity;
  for (let k = 0; k < n; k++) {
    hipsAccelMax = Math.max(hipsAccelMax, Math.abs(h[(k + n - 1) % n] - 2 * h[k] + h[(k + 1) % n]) / (dt * dt));
    if (h[k] < hMin) hMin = h[k];
    if (h[k] > hMax) hMax = h[k];
  }
  for (let k = 0; k < nk; k++) H[k * 3 + 1] = h[k % n];

  const q1 = [0, 0, 0, 1], q2 = [0, 0, 0, 1], iq = [0, 0, 0, 1];
  let maxAnkleErr = 0;
  for (let k = 0; k < nk; k++) {
    const kk = k % n, base = k * nb * 4, baseW = kk * nb * 4;
    legs.forEach((f, fi) => {
      const o = k * 6 + fi * 3, ow = kk * 6 + fi * 3;
      const hipAt = [H[k * 3] + rel[o], H[k * 3 + 1] + rel[o + 1], H[k * 3 + 2] + rel[o + 2]];
      const err = twoBoneIK([hipJ[ow], hipJ[ow + 1], hipJ[ow + 2]], [knee[ow], knee[ow + 1], knee[ow + 2]], [ankle[ow], ankle[ow + 1], ankle[ow + 2]],
        hipAt, W, baseW + f.upBone * 4, W, baseW + f.legBone * 4, q1, q2, [pinX[fi], pinY[fi], pinZ[fi]]);
      if (err > maxAnkleErr) maxAnkleErr = err;
      for (let c = 0; c < 4; c++) {
        NW[base + f.upBone * 4 + c] = q1[c]; NW[base + f.legBone * 4 + c] = q2[c];
        NW[base + f.footBone * 4 + c] = footQ[fi][c]; NW[base + f.toeBone * 4 + c] = toeQ[fi][c];
      }
    });
    for (let b = 0; b < nb; b++) {
      const q = clip.quats[b], p = parents[b];
      if (!q) continue;
      if (p < 0) { for (let c = 0; c < 4; c++) q[k * 4 + c] = NW[base + b * 4 + c]; } else {
        qconj(NW, base + p * 4, iq, 0);
        qmul(iq, 0, NW, base + b * 4, q, k * 4);
      }
      qnormalize(q, k * 4);
      if (k > 0 && q[k * 4] * q[k * 4 - 4] + q[k * 4 + 1] * q[k * 4 - 3] + q[k * 4 + 2] * q[k * 4 - 2] + q[k * 4 + 3] * q[k * 4 - 1] < 0) {
        q[k * 4] = -q[k * 4]; q[k * 4 + 1] = -q[k * 4 + 1]; q[k * 4 + 2] = -q[k * 4 + 2]; q[k * 4 + 3] = -q[k * 4 + 3];
      }
    }
  }
  return { meanSourcePitchDeg: meanPitchDeg, maxAnkleErrorM: maxAnkleErr, hipsDipM: hMax - hMin, hipsAccelMax, hipsSmoothSweeps: sm.sweeps,
    stanceScale: sx, stanceWidthM: Math.abs(pinX[0] - pinX[1]), hipJointDistanceM: hipW, meanFootYawDeg: meanFootYaw / RAD, travelSpeed: 0 };
}
