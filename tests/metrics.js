// Measurements for T1..T4, T6..T8, E1, K1, N1, S1, D1, D2, D3, M1 and M3.  Runs inside the editor page (imported by
// tests/run.mjs) and works on CPU-skinned copies of what the editor shows.
// Coverage masks do not exist in this build: the whole body skin is tested.
import { TriMeshQuery, WindingX, computeVertexNormals } from '../src/geom/closest.js';
import { planeSection } from '../src/geom/section.js';
import { capOpenings, capCentres } from '../src/garment/cloth.js';
import { samplePose } from '../src/retarget.js';
import { computePalette, skinPoints, skinPointsAt } from '../src/pose.js';

export const LEVELS = [-1, 0, 1];
export function combos() {
  const out = [];
  for (const height of LEVELS) for (const shoulders of LEVELS) for (const waist of LEVELS) out.push({ height, shoulders, waist });
  return out;
}

/** Shirt vertices excused from the 40 mm rule: hem, cuffs, collar and the two rows next to them. */
export function exemptVertices(fit) {
  const nv = fit.positions.length / 3, ex = Uint8Array.from(fit.boundary), idx = fit.index;
  for (let ring = 0; ring < 2; ring++) {
    const next = Uint8Array.from(ex);
    for (let t = 0; t < idx.length; t += 3) {
      if (ex[idx[t]] || ex[idx[t + 1]] || ex[idx[t + 2]]) { next[idx[t]] = 1; next[idx[t + 1]] = 1; next[idx[t + 2]] = 1; }
    }
    ex.set(next);
  }
  void nv;
  return ex;
}

/**
 * Body-through-shirt for the pose currently shown.
 * Every shirt triangle is split in four; each sub-triangle centre and every
 * shirt vertex is tested against the posed skin: a point is "penetrating" when
 * it lies inside the body (winding number >= 1, which also holds where arm and
 * flank overlap), and its depth is its distance to the nearest skin surface.
 */
export function shirtFrameMetrics(cc, exempt, surface = null) {
  return clothFrameMetrics(surface || poseSurface(cc), 'shirt', cc.fit.last, exempt);
}

/** The pose currently shown: CPU-skinned body, shirt and trousers, and the look-ups on the posed skin (built once per pose). */
export function poseSurface(cc) {
  const cap = cc.capture(), tris = cc.data.bodyTris;
  return { cap, q: new TriMeshQuery(cap.body, tris, 0.015, computeVertexNormals(cap.body, tris)), wind: new WindingX(cap.body, tris) };
}

/** Body-through-cloth for one garment (`which` = 'shirt' or 'trousers') in the pose of `surface`; same measure for every garment. */
export function clothFrameMetrics(surface, which, fit, exempt) {
  const { cap, q, wind } = surface;
  const S = cap[which], idx = fit.index, nv = S.length / 3;
  let maxPen = 0, penArea = 0, area = 0, maxFar = 0, farCount = 0, penVerts = 0;
  for (let v = 0; v < nv; v++) {
    const found = q.closest(S[v * 3], S[v * 3 + 1], S[v * 3 + 2], 0.5);
    const sd = !found ? 0.5 : (wind.count(S[v * 3], S[v * 3 + 1], S[v * 3 + 2]) >= 1 ? -q.dist : q.dist);
    if (sd < 0) { penVerts++; if (-sd > maxPen) maxPen = -sd; }
    if (!exempt[v]) { if (sd > maxFar) maxFar = sd; if (sd > 0.04) farCount++; }
  }
  const p = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], m = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  const sample = (a, b, c, w) => {
    const x = (a[0] + b[0] + c[0]) / 3, y = (a[1] + b[1] + c[1]) / 3, z = (a[2] + b[2] + c[2]) / 3;
    if (q.closest(x, y, z, 0.5) && wind.count(x, y, z) >= 1) { penArea += w; if (q.dist > maxPen) maxPen = q.dist; }
  };
  for (let t = 0; t < idx.length; t += 3) {
    for (let k = 0; k < 3; k++) { const o = idx[t + k] * 3; p[k][0] = S[o]; p[k][1] = S[o + 1]; p[k][2] = S[o + 2]; }
    for (let k = 0; k < 3; k++) for (let c = 0; c < 3; c++) m[k][c] = (p[k][c] + p[(k + 1) % 3][c]) / 2;
    const ux = p[1][0] - p[0][0], uy = p[1][1] - p[0][1], uz = p[1][2] - p[0][2];
    const vx = p[2][0] - p[0][0], vy = p[2][1] - p[0][1], vz = p[2][2] - p[0][2];
    const a = 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    area += a;
    sample(p[0], m[0], m[2], a / 4); sample(p[1], m[1], m[0], a / 4); sample(p[2], m[2], m[1], a / 4); sample(m[0], m[1], m[2], a / 4);
  }
  return { maxPenetrationMm: maxPen * 1000, penetratingAreaPct: 100 * penArea / area, shirtAreaM2: area, maxDistanceMm: maxFar * 1000, verticesBeyond40mm: farCount, penetratingVertices: penVerts };
}

/**
 * Bodies outside the grid that T1 also measures (added in iteration 4): six bodies at each end of the gender slider
 * (the grid is at gender 0.5) and four with fractional slider values.
 */
export function extraBodies() {
  const out = [];
  for (const gender of [0, 1]) for (const b of [[0, 0, 0], [1, 0, -1], [-1, -1, -1], [0, -1, -1], [1, 1, 1], [-1, 1, -1]]) out.push({ height: b[0], shoulders: b[1], waist: b[2], gender });
  for (const b of [[0.5, -0.5, 0.63, 0.25], [-0.37, 0.81, -0.44, 0.75], [0.63, -0.41, 0.77, 0.3], [-0.8, -0.2, 0.1, 0.1]]) out.push({ height: b[0], shoulders: b[1], waist: b[2], gender: b[3] });
  return out;
}

/**
 * T1: all 27 combinations x 8 walk frames (phases (k + 0.5) / 8, between the phases the fitter checks).
 * Since iteration 4 also ("wide"): the 8 phases halfway between those (k / 8), the same 16 phases on the
 * bodies of extraBodies(), and every body in the rest pose (reported apart: `rest`).  The first sample and
 * its numbers (`worst`, `perCombo`) are unchanged.
 */
export async function t1(cc, frames = 8, list = null) {
  const perCombo = [], extra = [];
  const KEYS = ['maxPenetrationMm', 'penetratingAreaPct', 'maxDistanceMm', 'verticesBeyond40mm'];
  const zero = () => ({ maxPenetrationMm: 0, penetratingAreaPct: 0, maxDistanceMm: 0, verticesBeyond40mm: 0 });
  const worst = zero(), wideWorst = { ...zero(), penetratingVertices: 0 }, restWorst = { ...zero(), penetratingVertices: 0 };
  const at = {}, wideAt = {}, restAt = {};
  let gridWideDistance = 0;
  const measure = async (sliders, grid) => {
    cc.setSliders(sliders);
    await cc.whenIdle();
    if (cc.fit.error) throw new Error(`shirt fit failed at ${JSON.stringify(sliders)}: ${cc.fit.error}`);
    const exempt = exemptVertices(cc.fit.last), an = cc.fit.last.stats.anim;
    const tr = cc.fit.garments.trousers, trExempt = tr ? exemptVertices(tr) : null, T = tr ? trousersRow(cc, tr) : null;
    const row = { sliders, ...zero(), shirtVertices: cc.fit.last.positions.length / 3, shirtAreaM2: 0, fitMs: cc.fit.last.stats.ms.total, caughtVertices: an.unresolved, squeezedMinMm: an.squeezedMinMm ?? null, armAbductionDeg: cc.clipData.stats.armAbductionDeg,
      wide: { ...zero(), penetratingVertices: 0, framesWithPenetration: 0 }, rest: null };
    for (let k = 0; k < 2 * frames; k++) {
      const first = k < frames;                         // the first sample, then the phases halfway between
      const phase = first ? (k + 0.5) / frames : (k - frames) / frames;
      cc.setTime(cc.clipData.duration * phase);
      const surface = poseSurface(cc);
      const f = shirtFrameMetrics(cc, exempt, surface);
      if (T) trousersTake(T, T.walk, phase, clothFrameMetrics(surface, 'trousers', tr, trExempt), layerFrameMetrics(cc, surface), shirtFoldMetrics(cc, surface.cap.trousers, tr));
      if (first) row.shirtAreaM2 = f.shirtAreaM2;
      if (first && grid) for (const key of KEYS) {
        if (f[key] > row[key]) row[key] = f[key];
        if (f[key] > worst[key]) { worst[key] = f[key]; at[key] = { sliders, frame: k }; }
      }
      if (f.maxPenetrationMm > 0) row.wide.framesWithPenetration++;
      for (const key of Object.keys(wideWorst)) {
        if (f[key] > row.wide[key]) row.wide[key] = f[key];
        if (f[key] > wideWorst[key]) { wideWorst[key] = f[key]; wideAt[key] = { sliders, phase: first ? (k + 0.5) / frames : (k - frames) / frames }; }
      }
      if (grid && f.maxDistanceMm > gridWideDistance) gridWideDistance = f.maxDistanceMm;
    }
    cc.setRestPose();
    const surface = poseSurface(cc);
    const f = shirtFrameMetrics(cc, exempt, surface);
    if (T) trousersTake(T, T.rest, -1, clothFrameMetrics(surface, 'trousers', tr, trExempt), layerFrameMetrics(cc, surface), shirtFoldMetrics(cc, surface.cap.trousers, tr));
    row.trousers = T;
    row.rest = { maxPenetrationMm: f.maxPenetrationMm, penetratingAreaPct: f.penetratingAreaPct, maxDistanceMm: f.maxDistanceMm, verticesBeyond40mm: f.verticesBeyond40mm, penetratingVertices: f.penetratingVertices };
    for (const key of Object.keys(restWorst)) if (f[key] > restWorst[key]) { restWorst[key] = f[key]; restAt[key] = { sliders }; }
    if (!grid) for (const key of KEYS) row[key] = row.wide[key];
    return row;
  };
  for (const sliders of (list || combos())) perCombo.push(await measure(sliders, true));
  if (!list) for (const sliders of extraBodies()) extra.push(await measure(sliders, false));
  cc.setSliders({ height: 0, shoulders: 0, waist: 0, gender: 0.5 });
  await cc.whenIdle();
  const rows = perCombo.concat(extra);
  return { combos: perCombo.length, framesPerCombo: frames, coverageMasks: 'off (none exist)', worst, worstAt: at, perCombo,
    wide: { bodies: rows.length, phasesPerBody: 2 * frames, worst: wideWorst, worstAt: wideAt, gridMaxDistanceMm: gridWideDistance, bodiesWithPenetration: rows.filter((r) => r.wide.maxPenetrationMm > 0).length,
      caughtVerticesSum: rows.reduce((n, r) => n + r.caughtVertices, 0), caughtVerticesMax: Math.max(...rows.map((r) => r.caughtVertices)) },
    rest: { bodies: rows.length, worst: restWorst, worstAt: restAt, bodiesWithPenetration: rows.filter((r) => r.rest.maxPenetrationMm > 0).length },
    trousers: trousersSummary(rows, perCombo.length),
    extra };
}

/** T2: face vertices in head-local space (relative to the head joint; the rest pose has no bone rotation). */
export async function t2(cc, faceVertices) {
  const head = cc.data.boneIndex.mixamorigHead;
  const local = () => {
    const P = cc.body.positions, J = cc.body.joints, out = new Float64Array(faceVertices.length * 3);
    for (let i = 0; i < faceVertices.length; i++) for (let c = 0; c < 3; c++) out[i * 3 + c] = P[faceVertices[i] * 3 + c] - J[head * 3 + c];
    return out;
  };
  cc.setSliders({ height: 0, shoulders: 0, waist: 0 });
  const ref = local();
  let worst = 0, worstAt = null;
  for (const sliders of combos()) {
    cc.setSliders(sliders);
    const cur = local();
    for (let i = 0; i < faceVertices.length; i++) {
      const dd = Math.hypot(cur[i * 3] - ref[i * 3], cur[i * 3 + 1] - ref[i * 3 + 1], cur[i * 3 + 2] - ref[i * 3 + 2]);
      if (dd > worst) { worst = dd; worstAt = { sliders, vertex: faceVertices[i] }; }
    }
  }
  await cc.whenIdle();
  return { faceVertices: faceVertices.length, combos: 27, maxDisplacementMm: worst * 1000, worstAt };
}

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));

/**
 * Contact frames: clip keys at which a source foot is planted, i.e. both its
 * ankle and its toe joint are within 10 mm of their standing height.  At those
 * keys the lowest sole vertex of that foot must be within 10 mm of the ground.
 */
export function footContact(cc) {
  const clip = cc.clipData, clear = cc.retargeter.sourceFootClearance(clip, true);
  let worst = 0, n = 0, worstAt = null;
  for (let k = 0; k < clip.keyCount - 1; k++) {
    let cap = null;
    cc.retargeter.feet.forEach((f, fi) => {
      if (clear[fi][k] > 0.010) return;
      if (!cap) { cc.setTime(clip.times[k]); cap = cc.capture().body; }
      let low = Infinity;
      for (const v of f.verts) if (cap[v * 3 + 1] < low) low = cap[v * 3 + 1];
      n++;
      if (Math.abs(low) > worst) { worst = Math.abs(low); worstAt = { key: k, foot: f.side, soleHeightMm: low * 1000 }; }
    });
  }
  return { contactSamples: n, maxFootErrorMm: worst * 1000, worstAt };
}

/**
 * Check that does not depend on any definition of "contact": in a walk one
 * foot is always on the ground, so the lowest skin vertex of the whole body
 * must stay within the foot limit of the ground at every sampled time
 * (96 phases, between the keys as well).  Added by the verifier.
 */
export function lowestPoint(cc, phases = 96) {
  const D = cc.clipData.duration;
  let lo = Infinity, hi = -Infinity, loT = 0, hiT = 0;
  for (let k = 0; k < phases; k++) {
    const t = D * k / phases;
    cc.setTime(t);
    const b = cc.capture().body;
    let mn = Infinity;
    for (let i = 1; i < b.length; i += 3) if (b[i] < mn) mn = b[i];
    if (mn < lo) { lo = mn; loT = t; }
    if (mn > hi) { hi = mn; hiT = t; }
  }
  return { phases, lowestMinMm: lo * 1000, lowestMinAtS: loT, lowestMaxMm: hi * 1000, lowestMaxAtS: hiT };
}

/** T3: drag the sliders while the walk plays; the mixer must advance by exactly the frame dt. */
export async function t3(cc) {
  cc.setSliders({ height: 0, shoulders: 0, waist: 0 });
  await cc.whenIdle();
  cc.setPlaying(true);
  for (let i = 0; i < 5; i++) await nextFrame();
  cc.frameLog = [];
  const N = 90;
  for (let i = 0; i < N; i++) {
    await nextFrame();
    if (i >= 15 && i < 75) {
      const f = (i - 15) / 59;                         // a drag from one extreme to the other
      cc.setSliders({ height: -1 + 2 * f, shoulders: 1 - 2 * f, waist: Math.sin(f * Math.PI * 2) });
    }
  }
  const log = cc.frameLog;
  cc.frameLog = null;
  let maxErr = 0, changes = 0, wraps = 0, maxDt = 0;
  const D = cc.clipData.duration;
  for (let i = 1; i < log.length; i++) {
    const a = log[i - 1], b = log[i];
    maxErr = Math.max(maxErr, Math.abs((b.mixerTime - a.mixerTime) - b.dt));
    let da = b.actionTime - a.actionTime;
    if (da < 0) { da += D; wraps++; }
    maxErr = Math.max(maxErr, Math.abs(da - b.dt));
    maxDt = Math.max(maxDt, b.dt);
    if (JSON.stringify(a.sliders) !== JSON.stringify(b.sliders)) changes++;
  }
  // feet at the contact keys, for the body the drag ended on and for the three extremes
  const feet = [];
  const states = [{ ...cc.state.sliders }, { height: -1, shoulders: -1, waist: -1 }, { height: 0, shoulders: 0, waist: 0 }, { height: 1, shoulders: 1, waist: 1 }];
  let worstFoot = 0, minContacts = Infinity, worstGround = 0;
  for (const s of states) {
    cc.setSliders(s);
    const f = footContact(cc), g = lowestPoint(cc);
    feet.push({ sliders: s, ...f, ...g });
    worstFoot = Math.max(worstFoot, f.maxFootErrorMm);
    minContacts = Math.min(minContacts, f.contactSamples);
    worstGround = Math.max(worstGround, Math.abs(g.lowestMinMm), Math.abs(g.lowestMaxMm));
  }
  await cc.whenIdle();
  return { frames: log.length, sliderChangesDuringPlayback: changes, loopWraps: wraps, maxTimeDeltaErrorS: maxErr, maxFrameDtS: maxDt, maxFootErrorMm: worstFoot, minContactSamples: minContacts, maxLowestPointErrorMm: worstGround, feet };
}

/**
 * Walk posture of the skeleton three.js shows (bone world positions), for the
 * body currently set, at `phases` times of the clip:
 *   hips height as a percentage of the standing (rest pose) hips height,
 *   trunk lean = forward tilt of the hips->neck line in the sagittal plane
 *                (the walk travels along +z; positive = leaning forward),
 *   knee bend  = angle between thigh and shin (0 = straight leg); "straighter"
 *                is the less bent of the two knees at one time.
 */
export function posture(cc, phases = 48) {
  const bi = cc.data.boneIndex, D = cc.clipData.duration, J = cc.body.joints;
  const stand = J[bi.mixamorigHips * 3 + 1];
  const wp = (n) => { const e = cc.bones[bi['mixamorig' + n]].matrixWorld.elements; return [e[12], e[13], e[14]]; };
  const ang = (a, b, c) => {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - b[0], c[1] - b[1], c[2] - b[2]];
    const d = (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / (Math.hypot(...u) * Math.hypot(...v));
    return Math.acos(Math.min(1, Math.max(-1, d))) * 180 / Math.PI;
  };
  const r = { phases, hipsPctMin: Infinity, hipsPctMax: -Infinity, hipsPctMean: 0, leanDegMin: Infinity, leanDegMax: -Infinity, leanDegMean: 0, headPitchDegMean: 0, straighterKneeDegMin: Infinity, straighterKneeDegMean: 0, kneeDegMean: 0, kneeDegMax: 0 };
  for (let k = 0; k < phases; k++) {
    cc.setTime(D * k / phases);
    const h = wp('Hips'), n = wp('Neck'), he = cc.bones[bi.mixamorigHead].matrixWorld.elements;   // column 1 = the head's up axis
    const pct = 100 * h[1] / stand, lean = Math.atan2(n[2] - h[2], n[1] - h[1]) * 180 / Math.PI;
    const kl = ang(wp('LeftUpLeg'), wp('LeftLeg'), wp('LeftFoot')), kr = ang(wp('RightUpLeg'), wp('RightLeg'), wp('RightFoot'));
    const lo = Math.min(kl, kr);
    r.hipsPctMin = Math.min(r.hipsPctMin, pct); r.hipsPctMax = Math.max(r.hipsPctMax, pct); r.hipsPctMean += pct / phases;
    r.leanDegMin = Math.min(r.leanDegMin, lean); r.leanDegMax = Math.max(r.leanDegMax, lean); r.leanDegMean += lean / phases;
    r.headPitchDegMean += Math.atan2(he[6], he[5]) * 180 / Math.PI / phases;
    r.straighterKneeDegMin = Math.min(r.straighterKneeDegMin, lo); r.straighterKneeDegMean += lo / phases;
    r.kneeDegMean += (kl + kr) / 2 / phases; r.kneeDegMax = Math.max(r.kneeDegMax, kl, kr);
  }
  return r;
}

/**
 * Smoothness of the hips' vertical path (added in iteration 5), read from the
 * skeleton three.js shows at the clip's own keys (30 per second; the last key
 * repeats the first): depth of the dip = highest minus lowest hips height, and
 * the peak vertical acceleration = largest second difference of the height
 * over the loop divided by the key spacing squared.
 */
export function hipsPath(cc) {
  const clip = cc.clipData, n = clip.keyCount - 1, dt = clip.duration / n, e = cc.bones[cc.data.boneIndex.mixamorigHips].matrixWorld.elements;
  const y = new Float64Array(n);
  for (let k = 0; k < n; k++) { cc.setTime(clip.times[k]); y[k] = e[13]; }
  let lo = Infinity, hi = -Infinity, acc = 0, accAt = 0, loAt = 0;
  for (let k = 0; k < n; k++) {
    if (y[k] < lo) { lo = y[k]; loAt = k; }
    if (y[k] > hi) hi = y[k];
    const a = Math.abs(y[(k + n - 1) % n] - 2 * y[k] + y[(k + 1) % n]) / (dt * dt);
    if (a > acc) { acc = a; accAt = k; }
  }
  return { hipsKeys: n, hipsDipCm: (hi - lo) * 100, hipsLowestAtS: clip.times[loAt], hipsAccelMax: acc, hipsAccelMaxAtS: clip.times[accAt] };
}

/**
 * Bodies the hips dip, foot slide and stance width are measured on (added with the hips-dip work on the Blender Studio
 * base): gender 0, 0.5 and 1 x the 27 grid bodies, and 20 random bodies (mulberry32, seed 20261213; every slider uniform).
 */
export function walkBodies() {
  const out = [];
  for (const gender of [0, 0.5, 1]) for (const c of combos()) out.push({ ...c, gender });
  let a = 20261213;
  const r = () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  for (let i = 0; i < 20; i++) out.push({ height: +(2 * r() - 1).toFixed(3), shoulders: +(2 * r() - 1).toFixed(3), waist: +(2 * r() - 1).toFixed(3), gender: +r().toFixed(3) });
  return out;
}

/**
 * Feet in the walk, read from the skeleton and the skin three.js shows (added with the hips-dip work; sampled between
 * the keys since iteration 16, because the skin shown between two keys is interpolated and a slide that happens only
 * between two keys is a slide):
 *  - the walk is played in place, so the ground travels backwards at the clip's travel speed v (clip.stats.travelSpeed);
 *    every point that stands on the ground must stand still on that ground: (x, z + v t) is constant.  Samples: SLIDE_SUB
 *    per key interval over one cycle; a stretch that runs over the end of the loop continues at the start, one cycle later.
 *  - ballSlideMm: ball of the foot = the sole vertices of that foot within BALL_RADIUS_M (horizontally) of the toe joint
 *    and at most BALL_SOLE_M above the ground in this body's standing pose (ballVertices); it is down while the lowest of
 *    them in the skin shown is at most BALL_DOWN_M above the ground; the toe joint's largest horizontal spread within one
 *    stretch of samples with the ball down (iteration 11's rule, now read between the keys too);
 *  - touchSlideMm: every sole vertex of each foot (retargeter.feet[].verts) while it is at most TOUCH_M above the ground:
 *    the largest horizontal spread of that vertex within one stretch of samples with it down (sees heel and toe tips,
 *    which the ball rule does not);
 *  - soleLowestMm: the lowest foot vertex over all samples (negative = under the ground);
 *  - slideKeysMm: the ball slide read at the keys only.  The feet are pinned exactly at the keys, so it reads about
 *    0.0001 mm by construction and says nothing about the slide shown; reported only (it was called slideMm until
 *    iteration 16).  slideSourceMm: the same at the keys over the stretches the source marks planted (reported only);
 *  - stance width: the widest sideways (x) distance between the two ankle joints over the keys, divided by the
 *    distance between the hip joints of the body at rest.
 */
export const BALL_DOWN_M = 0.005, BALL_RADIUS_M = 0.03, BALL_SOLE_M = 0.015, SLIDE_SUB = 4, TOUCH_M = 0.002;
/** Sole vertices under the ball of each foot of the body shown (see walkFeet). */
export function ballVertices(cc) {
  const P = cc.body.positions, J = cc.body.joints, bi = cc.data.boneIndex;
  return cc.retargeter.feet.map((f) => {
    const tb = bi['mixamorig' + f.side + 'ToeBase'] * 3;
    return Array.from(f.verts).filter((v) => Math.hypot(P[v * 3] - J[tb], P[v * 3 + 2] - J[tb + 2]) <= BALL_RADIUS_M && P[v * 3 + 1] <= BALL_SOLE_M);
  });
}
export function walkFeet(cc) {
  const clip = cc.clipData, n = clip.keyCount - 1, bi = cc.data.boneIndex, J = cc.body.joints, v = clip.stats.travelSpeed || 0;
  const flat = cc.retargeter.sourceFootClearance(clip, true);
  const wp = (name) => { const e = cc.bones[bi['mixamorig' + name]].matrixWorld.elements; return [e[12], e[13], e[14]]; };
  const lu = bi.mixamorigLeftUpLeg, ru = bi.mixamorigRightUpLeg;
  const hipW = Math.hypot(J[lu * 3] - J[ru * 3], J[lu * 3 + 2] - J[ru * 3 + 2]);
  const sides = ['Left', 'Right'], path = [[], []], keyPath = [[], []], srcPath = [[], []];
  const ballV = ballVertices(cc), soleV = cc.retargeter.feet.map((f) => Array.from(f.verts)), touchPath = soleV.map((vs) => vs.map(() => []));
  let width = 0, ballLowMm = Infinity, soleLow = Infinity, ballVerts = Math.min(ballV[0].length, ballV[1].length);
  for (let k = 0; k < n; k++) {
    for (let j = 0; j < SLIDE_SUB; j++) {
      const t = clip.times[k] + (clip.times[k + 1] - clip.times[k]) * j / SLIDE_SUB;
      cc.setTime(t);
      const cap = cc.capture().body;
      if (j === 0) { const al = wp('LeftFoot'), ar = wp('RightFoot'); width = Math.max(width, Math.abs(al[0] - ar[0])); }
      sides.forEach((S, fi) => {
        const tj = wp(S + 'ToeBase'), p = [tj[0], tj[2] + v * t];
        let low = Infinity;
        for (const vi of ballV[fi]) if (cap[vi * 3 + 1] < low) low = cap[vi * 3 + 1];
        ballLowMm = Math.min(ballLowMm, low * 1000);
        path[fi].push(low <= BALL_DOWN_M ? p : null);
        soleV[fi].forEach((vi, s) => { const y = cap[vi * 3 + 1]; if (y < soleLow) soleLow = y; touchPath[fi][s].push(y <= TOUCH_M ? [cap[vi * 3], cap[vi * 3 + 2] + v * t] : null); });
        if (j === 0) { keyPath[fi].push(low <= BALL_DOWN_M ? p : null); srcPath[fi].push(flat[fi][k] <= 0.010 ? p : null); }
      });
    }
  }
  const spread = (paths) => {
    let slide = 0, stretches = 0;
    for (const tp of paths) {
      const N = tp.length;
      let start = 0;
      while (start < N && tp[start]) start++;
      if (start === N) start = 0;
      let cur = [];
      const flush = () => { if (cur.length) stretches++; for (const a of cur) for (const b of cur) slide = Math.max(slide, Math.hypot(a[0] - b[0], a[1] - b[1])); cur = []; };
      for (let i = 1; i <= N; i++) {
        const k = (start + i) % N;
        if (tp[k]) cur.push([tp[k][0], tp[k][1] + (start + i >= N ? v * clip.duration : 0)]); else flush();
      }
      flush();
    }
    return { slide, stretches };
  };
  const res = spread(path), keys = spread(keyPath), src = spread(srcPath), touch = spread(touchPath.flat());
  return { ballSlideMm: res.slide * 1000, touchSlideMm: touch.slide * 1000, soleLowestMm: soleLow * 1000, plantedStretches: res.stretches, slideSamplesPerKey: SLIDE_SUB,
    slideKeysMm: keys.slide * 1000, slideSourceMm: src.slide * 1000, sourceStretches: src.stretches, ballLowestMm: ballLowMm, ballVertices: ballVerts,
    stanceWidthCm: width * 100, hipJointDistanceCm: hipW * 100, stanceRatio: width / hipW, travelSpeed: v };
}

/** T6: walk posture for all 27 combinations (no shirt needed); hips dip, foot slide and stance width also on walkBodies(). */
export async function t6(cc, phases = 48) {
  const perCombo = [];
  const worst = { hipsPctMin: Infinity, hipsPctMax: -Infinity, leanDegMin: Infinity, leanDegMax: -Infinity, leanDegMeanMin: Infinity, leanDegMeanMax: -Infinity, straighterKneeDegMin: -Infinity, straighterKneeDegMean: -Infinity, kneeDegMean: -Infinity, ankleOutOfReachMm: 0, hipsDipCm: 0, hipsAccelMax: 0 };
  for (const sliders of combos()) {
    cc.setSliders(sliders);
    const p = { ...posture(cc, phases), ...hipsPath(cc) };
    worst.hipsDipCm = Math.max(worst.hipsDipCm, p.hipsDipCm); worst.hipsAccelMax = Math.max(worst.hipsAccelMax, p.hipsAccelMax);
    const st = cc.clipData.stats.posture;   // null when the clip keeps the source posture
    p.ankleOutOfReachMm = st ? st.maxAnkleErrorM * 1000 : 0;
    worst.ankleOutOfReachMm = Math.max(worst.ankleOutOfReachMm, p.ankleOutOfReachMm);
    perCombo.push({ sliders, ...p });
    worst.hipsPctMin = Math.min(worst.hipsPctMin, p.hipsPctMin); worst.hipsPctMax = Math.max(worst.hipsPctMax, p.hipsPctMax);
    worst.leanDegMin = Math.min(worst.leanDegMin, p.leanDegMin); worst.leanDegMax = Math.max(worst.leanDegMax, p.leanDegMax);
    worst.leanDegMeanMin = Math.min(worst.leanDegMeanMin, p.leanDegMean); worst.leanDegMeanMax = Math.max(worst.leanDegMeanMax, p.leanDegMean);
    worst.straighterKneeDegMin = Math.max(worst.straighterKneeDegMin, p.straighterKneeDegMin);
    worst.straighterKneeDegMean = Math.max(worst.straighterKneeDegMean, p.straighterKneeDegMean);
    worst.kneeDegMean = Math.max(worst.kneeDegMean, p.kneeDegMean);
  }
  // hips dip, planted-foot slide, stance width and the most the knees bend on the wider set of bodies
  const feet = [], fw = { hipsDipCm: 0, ballSlideMm: 0, touchSlideMm: 0, soleLowestNegMm: 0, stanceRatio: 0, kneeDegMax: 0, slideKeysMm: 0, slideSourceMm: 0 }, fat = {};
  for (const sliders of walkBodies()) {
    cc.setSliders(sliders);
    const row = { sliders, ...hipsPath(cc), ...walkFeet(cc), kneeDegMax: posture(cc, phases).kneeDegMax };
    row.soleLowestNegMm = -row.soleLowestMm;   // depth under the ground, so that the worst is the largest
    for (const key of Object.keys(fw)) if (row[key] > fw[key]) { fw[key] = row[key]; fat[key] = sliders; }
    feet.push(row);
  }
  cc.setSliders({ height: 0, shoulders: 0, waist: 0, gender: 0.5 });
  await cc.whenIdle();
  return { combos: perCombo.length, phases, worst, default: perCombo.find((c) => c.sliders.height === 0 && c.sliders.shoulders === 0 && c.sliders.waist === 0), perCombo,
    walkBodies: { bodies: feet.length, worst: fw, worstAt: fat, perBody: feet } };
}

/**
 * Folds in the shirt for the pose currently shown: every shirt edge shared by
 * two triangles is measured for its fold angle (the angle between the two
 * triangle normals; 0 = flat cloth, 180 = folded back on itself).
 * Counted: edges folded by more than 60 and by more than 90 degrees, and the
 * summed length of the edges above 60 degrees.  `positions` defaults to the
 * CPU-skinned shirt of the current pose.
 */
export function shirtFoldMetrics(cc, positions = null, fit = cc.fit.last) {
  const idx = fit.index, S = positions || cc.capture().shirt, nv = S.length / 3, nt = idx.length / 3;
  const N = new Float64Array(nt * 3);
  for (let t = 0; t < nt; t++) {
    const a = idx[t * 3] * 3, b = idx[t * 3 + 1] * 3, c = idx[t * 3 + 2] * 3;
    const ux = S[b] - S[a], uy = S[b + 1] - S[a + 1], uz = S[b + 2] - S[a + 2], vx = S[c] - S[a], vy = S[c + 1] - S[a + 1], vz = S[c + 2] - S[a + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, l = Math.hypot(x, y, z) || 1;
    N[t * 3] = x / l; N[t * 3 + 1] = y / l; N[t * 3 + 2] = z / l;
  }
  const other = new Map();
  const r = { edges: 0, foldsOver60: 0, foldsOver90: 0, foldLengthMm: 0, maxFoldDeg: 0 };
  for (let t = 0; t < nt; t++) {
    for (let k = 0; k < 3; k++) {
      const a = idx[t * 3 + k], b = idx[t * 3 + (k + 1) % 3], key = a < b ? a * nv + b : b * nv + a;
      const u = other.get(key);
      if (u === undefined) { other.set(key, t); continue; }
      const d = N[t * 3] * N[u * 3] + N[t * 3 + 1] * N[u * 3 + 1] + N[t * 3 + 2] * N[u * 3 + 2];
      const ang = Math.acos(Math.max(-1, Math.min(1, d))) * 180 / Math.PI;
      r.edges++;
      if (ang > r.maxFoldDeg) r.maxFoldDeg = ang;
      if (ang > 60) { r.foldsOver60++; r.foldLengthMm += 1000 * Math.hypot(S[a * 3] - S[b * 3], S[a * 3 + 1] - S[b * 3 + 1], S[a * 3 + 2] - S[b * 3 + 2]); }
      if (ang > 90) r.foldsOver90++;
    }
  }
  return r;
}

/** Shirt vertices outside the skin but nearer to it than 2 mm, and the smallest such distance, for the pose currently shown. */
export function shirtNearSkin(cc) {
  const cap = cc.capture(), tris = cc.data.bodyTris;
  const q = new TriMeshQuery(cap.body, tris, 0.015, computeVertexNormals(cap.body, tris)), wind = new WindingX(cap.body, tris);
  const S = cap.shirt;
  let near = 0, min = Infinity;
  for (let v = 0; v < S.length; v += 3) {
    if (!q.closest(S[v], S[v + 1], S[v + 2], 0.5) || wind.count(S[v], S[v + 1], S[v + 2]) >= 1) continue;      // inside the skin is T1's business
    if (q.dist < 0.002) near++;
    if (q.dist < min) min = q.dist;
  }
  return { verticesNearer2mm: near, minDistanceMm: min * 1000 };
}

/**
 * T7: shirt folds for all 27 combinations at the T1 walk frames, plus the
 * rest pose, plus the example the defect was reported on (0,0,0 at 0.4 s),
 * plus four bodies at gender 0 and 1 (the grid itself is at gender 0.5).
 * Also measured per body:
 *  - how far the sewn shirt is from its own pattern: the mean relative
 *    difference between each edge's length in the rest pose and in the 2D draft;
 *  - pattern triangles of the yoke pieces that are folded over in the 2D draft;
 *  - shirt vertices nearer than 2 mm to the skin at 16 walk phases (the T1
 *    phases and the ones halfway between), and the smallest distance.
 * And once, on the example body: the fitter with its look-up records switched
 * off must give the same shirt (largest vertex difference).
 * At revision 1846894 (straight-edged yoke draft, clearance corrections point by
 * point): 420 / 248 folds over 60 / 90 degrees at the worst walk frame, 336 in
 * the rest pose, 362 on the example, pattern strain 0.062.
 */
const T7_KEYS = ['foldsOver60', 'foldsOver90', 'foldLengthMm'];
async function t7Body(cc, sliders, frames) {
  const fit = cc.fit.last;
  const rest = shirtFoldMetrics(cc, fit.positions);
  let strain = 0;
  const E = fit.edges, P = fit.positions;
  for (let e = 0; e < E.a.length; e++) { const a = E.a[e] * 3, b = E.b[e] * 3; strain += Math.abs(Math.hypot(P[a] - P[b], P[a + 1] - P[b + 1], P[a + 2] - P[b + 2]) / E.rest[e] - 1); }
  strain /= E.a.length;
  const inverted = fit.stats.yokeFlatten.reduce((n, y) => n + (y ? y.invertedTriangles : 0), 0);
  const row = { sliders, foldsOver60: 0, foldsOver90: 0, foldLengthMm: 0, worstFrame: -1, restFoldsOver60: rest.foldsOver60, restFoldsOver90: rest.foldsOver90, patternStrainMean: strain, patternInvertedTriangles: inverted, verticesNearer2mm: 0, minDistanceMm: Infinity, edges: rest.edges, fitMs: fit.stats.ms.total, caughtVertices: fit.stats.anim.unresolved };
  for (let k = 0; k < frames; k++) {
    cc.setTime(cc.clipData.duration * (k + 0.5) / frames);
    const f = shirtFoldMetrics(cc);
    if (f.foldsOver60 > row.foldsOver60) row.worstFrame = k;
    for (const key of T7_KEYS) if (f[key] > row[key]) row[key] = f[key];
  }
  for (let k = 0; k < 2 * frames; k++) {
    cc.setTime(cc.clipData.duration * (k + 0.25) / (2 * frames));
    const n = shirtNearSkin(cc);
    if (n.verticesNearer2mm > row.verticesNearer2mm) row.verticesNearer2mm = n.verticesNearer2mm;
    if (n.minDistanceMm < row.minDistanceMm) row.minDistanceMm = n.minDistanceMm;
  }
  return row;
}

export async function t7(cc, frames = 8) {
  const perCombo = [], gender = [];
  const worst = { foldsOver60: 0, foldsOver90: 0, foldLengthMm: 0, restFoldsOver60: 0, patternStrainMean: 0, patternInvertedTriangles: 0, verticesNearer2mm: 0 };
  const at = {};
  let example = null, minDistanceMm = Infinity, fitMs = 0, recheck = null;
  const take = (row) => {
    for (const key of Object.keys(worst)) if (row[key] > worst[key]) { worst[key] = row[key]; at[key] = { sliders: row.sliders, ...(T7_KEYS.includes(key) ? { frame: row.worstFrame } : {}) }; }
    if (row.minDistanceMm < minDistanceMm) minDistanceMm = row.minDistanceMm;
  };
  const fitTo = async (sliders) => {
    cc.setSliders(sliders);
    await cc.whenIdle();
    if (cc.fit.error) throw new Error(`shirt fit failed at ${JSON.stringify(sliders)}: ${cc.fit.error}`);
  };
  for (const sliders of combos()) {
    await fitTo(sliders);
    const row = await t7Body(cc, sliders, frames);
    take(row);
    fitMs += row.fitMs;
    if (sliders.height === 0 && sliders.shoulders === 0 && sliders.waist === 0) {
      cc.setTime(0.4);
      example = { sliders, timeS: 0.4, ...shirtFoldMetrics(cc) };
      // the same fit with every look-up repeated (no records): must be the same shirt
      // (the shirt is fitted over the trousers, so the whole outfit is fitted again, both garments without records)
      const { fitOutfit } = await import('../src/garment/outfit.js');
      const again = fitOutfit({ ...cc.fitInput(), recheckAll: true }).shirt, A = cc.fit.last.positions, B = again.positions;
      let d = A.length === B.length ? 0 : Infinity;
      for (let i = 0; i < A.length && d < Infinity; i++) d = Math.max(d, Math.abs(A[i] - B[i]));
      recheck = { maxDifferenceM: d, fitMs: cc.fit.last.stats.ms.total, fitMsRecheckAll: again.stats.ms.total };
    }
    perCombo.push(row);
  }
  // gender is not a dimension of the grid: two bodies each at its two ends
  for (const g of [0, 1]) for (const b of [{ height: 0, shoulders: 0, waist: 0 }, { height: 1, shoulders: 0, waist: -1 }]) {
    const sliders = { ...b, gender: g };
    await fitTo(sliders);
    const row = await t7Body(cc, sliders, frames);
    take(row);
    gender.push(row);
  }
  await fitTo({ height: 0, shoulders: 0, waist: 0, gender: 0.5 });
  return { combos: perCombo.length, framesPerCombo: frames, worst, worstAt: at, minDistanceMm, fitMsMean: fitMs / perCombo.length, example, recheck, gender, perCombo };
}

// ------------------------------------------------------------------------------------------------ T8: trousers
/** One body's trouser record: what the pattern says, then filled pose by pose (walk and rest apart) by trousersTake(). */
function trousersRow(cc, tr) {
  const m = tr.pattern.measurements, J = cc.body.joints, bi = cc.data.boneIndex, y = (n) => J[bi[n] * 3 + 1];
  let strain = 0;
  const E = tr.edges, P = tr.positions;
  for (let e = 0; e < E.a.length; e++) { const a = E.a[e] * 3, b = E.b[e] * 3; strain += Math.abs(Math.hypot(P[a] - P[b], P[a + 1] - P[b + 1], P[a + 2] - P[b + 2]) / E.rest[e] - 1); }
  const zero = () => ({ maxPenetrationMm: 0, penetratingAreaPct: 0, penetratingVertices: 0, maxDistanceMm: 0, verticesBeyond40mm: 0, shirtInsideSamples: 0, shirtInsideMm: 0, crossings: 0, foldsOver60: 0, foldsOver90: 0, at: {} });
  return {
    vertices: tr.positions.length / 3, areaM2: 0, patternAreaM2: tr.pattern.clothArea, panels: Object.keys(tr.pattern.panels), seams: tr.pattern.seams.map((s) => s.name),
    waistbandAboveHipJointsMm: 1000 * (m.waistbandTopHeight - Math.max(y('mixamorigLeftUpLeg'), y('mixamorigRightUpLeg'))),
    hemBelowKneeJointsMm: 1000 * (Math.min(y('mixamorigLeftLeg'), y('mixamorigRightLeg')) - m.hemHeight),
    patternStrainMean: strain / E.a.length, patternInvertedTriangles: tr.stats.flatten.reduce((n, f) => n + f.invertedTriangles, 0),
    caughtVertices: tr.stats.anim.unresolved, squeezedMinMm: tr.stats.anim.squeezedMinMm ?? null, fitMs: tr.stats.ms.total,
    walk: zero(), rest: zero(),
  };
}

function trousersTake(T, into, phase, f, layer, folds) {
  if (phase >= 0 || !T.areaM2) T.areaM2 = f.shirtAreaM2;                 // (clothFrameMetrics names the cloth area after the first garment)
  const v = { maxPenetrationMm: f.maxPenetrationMm, penetratingAreaPct: f.penetratingAreaPct, penetratingVertices: f.penetratingVertices, maxDistanceMm: f.maxDistanceMm, verticesBeyond40mm: f.verticesBeyond40mm,
    shirtInsideSamples: layer.shirtInsideSamples, shirtInsideMm: layer.shirtInsideMm, crossings: layer.crossings, foldsOver60: folds.foldsOver60, foldsOver90: folds.foldsOver90 };
  for (const key of Object.keys(v)) if (v[key] > into[key]) { into[key] = v[key]; into.at[key] = phase; }
}

function trousersSummary(rows, gridCount) {
  const withT = rows.filter((r) => r.trousers);
  if (!withT.length) return { bodies: 0 };
  const worst = (sel, key) => { let best = -Infinity, at = null; for (const r of withT) if (sel(r)[key] > best) { best = sel(r)[key]; at = { sliders: r.sliders, phase: sel(r).at[key] ?? null }; } return { value: best, at }; };
  const keys = ['maxPenetrationMm', 'penetratingAreaPct', 'penetratingVertices', 'maxDistanceMm', 'shirtInsideSamples', 'shirtInsideMm', 'crossings', 'foldsOver60', 'foldsOver90'];
  const part = (sel) => Object.fromEntries(keys.map((k) => [k, worst(sel, k)]));
  const grid = rows.slice(0, gridCount).filter((r) => r.trousers);
  const min = (g) => Math.min(...withT.map(g)), max = (g) => Math.max(...withT.map(g));
  return {
    bodies: withT.length, vertices: withT[0].trousers.vertices, panels: withT[0].trousers.panels, seams: withT[0].trousers.seams,
    samePanelsAndSeamsOnAll: withT.every((r) => r.trousers.panels.join() === withT[0].trousers.panels.join() && r.trousers.seams.join() === withT[0].trousers.seams.join()),
    minAreaM2: min((r) => r.trousers.areaM2), maxAreaM2: max((r) => r.trousers.areaM2),
    minWaistbandAboveHipJointsMm: min((r) => r.trousers.waistbandAboveHipJointsMm), minHemBelowKneeJointsMm: min((r) => r.trousers.hemBelowKneeJointsMm),
    maxPatternStrainMean: max((r) => r.trousers.patternStrainMean), patternInvertedTriangles: max((r) => r.trousers.patternInvertedTriangles),
    caughtVerticesSum: withT.reduce((n, r) => n + r.trousers.caughtVertices, 0), caughtVerticesMax: max((r) => r.trousers.caughtVertices),
    fitMsMean: withT.reduce((n, r) => n + r.trousers.fitMs, 0) / withT.length,
    gridMaxDistanceMm: Math.max(...grid.map((r) => r.trousers.walk.maxDistanceMm)),
    walk: part((r) => r.trousers.walk), rest: part((r) => r.trousers.rest),
  };
}

/**
 * Layer order of shirt over trousers in the pose of `surface`:
 *  - shirt samples (vertices and the centres of the 4 sub-triangles of every triangle, as T1) inside the trousers.
 *    "Inside" = winding number >= 1 around the trousers closed with caps over waist and hems (cloth.js capOpenings);
 *    depth = distance to the nearest trouser triangle;
 *  - crossings of the two cloths: shirt edges through trouser triangles and trouser edges through shirt triangles.
 */
export function layerFrameMetrics(cc, surface) {
  const tr = cc.fit.garments.trousers, sh = cc.fit.last, T = surface.cap.trousers, S = surface.cap.shirt;
  if (!tr || !sh) return { shirtInsideSamples: 0, shirtInsideMm: 0, crossings: 0 };
  const nT = T.length / 3;
  if (!tr._caps) tr._caps = capOpenings(tr.index, nT);
  const caps = tr._caps, closed = new Float32Array((nT + caps.loops.length) * 3);
  closed.set(T);
  capCentres(closed, nT, caps.loops);
  const tris = new Uint32Array(tr.index.length + caps.tris.length);
  tris.set(tr.index); tris.set(caps.tris, tr.index.length);
  const wind = new WindingX(closed, tris), q = new TriMeshQuery(T, tr.index, 0.015);
  let inside = 0, depth = 0;
  const test = (x, y, z) => { if (wind.count(x, y, z) >= 1) { inside++; if (q.closest(x, y, z, 0.5) && q.dist > depth) depth = q.dist; } };
  for (let v = 0; v < S.length; v += 3) test(S[v], S[v + 1], S[v + 2]);
  const idx = sh.index, p = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], m = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  const centre = (a, b, c) => test((a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3);
  for (let t = 0; t < idx.length; t += 3) {
    for (let k = 0; k < 3; k++) { const o = idx[t + k] * 3; p[k][0] = S[o]; p[k][1] = S[o + 1]; p[k][2] = S[o + 2]; }
    for (let k = 0; k < 3; k++) for (let c = 0; c < 3; c++) m[k][c] = (p[k][c] + p[(k + 1) % 3][c]) / 2;
    centre(p[0], m[0], m[2]); centre(p[1], m[1], m[0]); centre(p[2], m[2], m[1]); centre(m[0], m[1], m[2]);
  }
  return { shirtInsideSamples: inside, shirtInsideMm: depth * 1000, crossings: meshCrossings(S, sh.index, T, tr.index) + meshCrossings(T, tr.index, S, sh.index) };
}

/** Number of edges of mesh A that pass through a triangle of mesh B (segment-triangle intersections; B binned on a grid). */
export function meshCrossings(A, aIdx, B, bIdx, cell = 0.03) {
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (let i = 0; i < B.length; i += 3) { if (B[i] < x0) x0 = B[i]; if (B[i] > x1) x1 = B[i]; if (B[i + 1] < y0) y0 = B[i + 1]; if (B[i + 1] > y1) y1 = B[i + 1]; if (B[i + 2] < z0) z0 = B[i + 2]; if (B[i + 2] > z1) z1 = B[i + 2]; }
  const nx = Math.floor((x1 - x0) / cell) + 1, ny = Math.floor((y1 - y0) / cell) + 1, nz = Math.floor((z1 - z0) / cell) + 1;
  const cells = new Map();
  const ci = (v, o, n) => Math.max(0, Math.min(n - 1, Math.floor((v - o) / cell)));
  for (let t = 0; t < bIdx.length; t += 3) {
    const a = bIdx[t] * 3, b = bIdx[t + 1] * 3, c = bIdx[t + 2] * 3;
    const i0 = ci(Math.min(B[a], B[b], B[c]), x0, nx), i1 = ci(Math.max(B[a], B[b], B[c]), x0, nx), j0 = ci(Math.min(B[a + 1], B[b + 1], B[c + 1]), y0, ny), j1 = ci(Math.max(B[a + 1], B[b + 1], B[c + 1]), y0, ny), k0 = ci(Math.min(B[a + 2], B[b + 2], B[c + 2]), z0, nz), k1 = ci(Math.max(B[a + 2], B[b + 2], B[c + 2]), z0, nz);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) for (let k = k0; k <= k1; k++) { const key = (i * ny + j) * nz + k; let l = cells.get(key); if (!l) cells.set(key, l = []); l.push(t); }
  }
  const nA = A.length / 3, seen = new Set(), stamp = new Map();
  let crossings = 0, id = 0;
  for (let t = 0; t < aIdx.length; t += 3) for (let e = 0; e < 3; e++) {
    const u = aIdx[t + e], v = aIdx[t + (e + 1) % 3], key = u < v ? u * nA + v : v * nA + u;
    if (seen.has(key)) continue;
    seen.add(key);
    const px = A[u * 3], py = A[u * 3 + 1], pz = A[u * 3 + 2], dx = A[v * 3] - px, dy = A[v * 3 + 1] - py, dz = A[v * 3 + 2] - pz;
    if (Math.max(px, px + dx) < x0 || Math.min(px, px + dx) > x1 || Math.max(py, py + dy) < y0 || Math.min(py, py + dy) > y1 || Math.max(pz, pz + dz) < z0 || Math.min(pz, pz + dz) > z1) continue;
    id++;
    const i0 = ci(Math.min(px, px + dx), x0, nx), i1 = ci(Math.max(px, px + dx), x0, nx), j0 = ci(Math.min(py, py + dy), y0, ny), j1 = ci(Math.max(py, py + dy), y0, ny), k0 = ci(Math.min(pz, pz + dz), z0, nz), k1 = ci(Math.max(pz, pz + dz), z0, nz);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) for (let k = k0; k <= k1; k++) {
      const l = cells.get((i * ny + j) * nz + k);
      if (!l) continue;
      for (const bt of l) {
        if (stamp.get(bt) === id) continue;
        stamp.set(bt, id);
        // Moeller-Trumbore, segment p + s d (0 <= s <= 1) against triangle (a, b, c)
        const a = bIdx[bt] * 3, b = bIdx[bt + 1] * 3, c = bIdx[bt + 2] * 3;
        const e1x = B[b] - B[a], e1y = B[b + 1] - B[a + 1], e1z = B[b + 2] - B[a + 2], e2x = B[c] - B[a], e2y = B[c + 1] - B[a + 1], e2z = B[c + 2] - B[a + 2];
        const hx = dy * e2z - dz * e2y, hy = dz * e2x - dx * e2z, hz = dx * e2y - dy * e2x, det = e1x * hx + e1y * hy + e1z * hz;
        if (Math.abs(det) < 1e-18) continue;
        const sx = px - B[a], sy = py - B[a + 1], sz = pz - B[a + 2], uu = (sx * hx + sy * hy + sz * hz) / det;
        if (uu < 0 || uu > 1) continue;
        const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x, vv = (dx * qx + dy * qy + dz * qz) / det;
        if (vv < 0 || uu + vv > 1) continue;
        const s = (e2x * qx + e2y * qy + e2z * qz) / det;
        if (s >= 0 && s <= 1) crossings++;
      }
    }
  }
  return crossings;
}

/**
 * T8, second part: length is a parameter of the same pattern.  Shorts (length 0.3) on three bodies, measured like the
 * long trousers at 16 walk phases and in the rest pose.  The default trousers are put back afterwards.
 */
export async function t8Shorts(cc, frames = 8, length = 0.3) {
  const bodies = [{ height: 0, shoulders: 0, waist: 0, gender: 0.5 }, { height: -1, shoulders: -1, waist: -1, gender: 0 }, { height: 1, shoulders: 1, waist: 1, gender: 1 }];
  const before = cc.state.trousers, rows = [];
  cc.setTrousers({ length });
  for (const sliders of bodies) {
    cc.setSliders(sliders);
    await cc.whenIdle();
    if (cc.fit.error) throw new Error(`garment fit failed at ${JSON.stringify(sliders)}: ${cc.fit.error}`);
    const tr = cc.fit.garments.trousers, ex = exemptVertices(tr), T = trousersRow(cc, tr);
    for (let k = 0; k < 2 * frames; k++) {
      const phase = k < frames ? (k + 0.5) / frames : (k - frames) / frames;
      cc.setTime(cc.clipData.duration * phase);
      const surface = poseSurface(cc);
      trousersTake(T, T.walk, phase, clothFrameMetrics(surface, 'trousers', tr, ex), layerFrameMetrics(cc, surface), shirtFoldMetrics(cc, surface.cap.trousers, tr));
    }
    cc.setRestPose();
    const surface = poseSurface(cc);
    trousersTake(T, T.rest, -1, clothFrameMetrics(surface, 'trousers', tr, ex), layerFrameMetrics(cc, surface), shirtFoldMetrics(cc, surface.cap.trousers, tr));
    rows.push({ sliders, hemAboveKneeJointsMm: -T.hemBelowKneeJointsMm, ...T });
  }
  cc.state.trousers = before;
  cc.setSliders({ height: 0, shoulders: 0, waist: 0, gender: 0.5 });
  await cc.whenIdle();
  const all = (g) => Math.max(...rows.map(g));
  return { length, bodies: rows.length, minHemAboveKneeJointsMm: Math.min(...rows.map((r) => r.hemAboveKneeJointsMm)), maxAreaM2: all((r) => r.areaM2),
    maxPenetrationMm: all((r) => Math.max(r.walk.maxPenetrationMm, r.rest.maxPenetrationMm)), penetratingVertices: all((r) => Math.max(r.walk.penetratingVertices, r.rest.penetratingVertices)), penetratingAreaPct: all((r) => Math.max(r.walk.penetratingAreaPct, r.rest.penetratingAreaPct)),
    shirtInsideSamples: all((r) => Math.max(r.walk.shirtInsideSamples, r.rest.shirtInsideSamples)), crossings: all((r) => Math.max(r.walk.crossings, r.rest.crossings)), rows };
}

export function snapshot(cc, time) {
  cc.setTime(time);
  const c = cc.capture();
  return { body: Array.from(c.body), shirt: Array.from(c.shirt), trousers: Array.from(c.trousers), hair: c.hair ? Array.from(c.hair) : [] };
}

// ------------------------------------------------------------------------------------------------ E1: eyes
/**
 * Measure rendered pupil, iris and sclera pixels of both eyes in a close-up face render.
 * Uses the live WebGL framebuffer (gl.readPixels) with the camera aimed along the head bone's
 * forward axis toward the midpoint of the two eyeballs, so it works at any slider value and pose.
 */
export function eyeFrameMetrics(cc) {
  const d = cc.data, P = cc.body.positions, J = cc.body.joints, hb = d.boneIndex.mixamorigHead;
  const gL = d.meta.groups.find((g) => g.name === 'eye-l'), gR = d.meta.groups.find((g) => g.name === 'eye-r');
  const restCentre = (g) => {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = g.start; i < g.start + g.count; i++) {
      const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
    return [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2];
  };
  cc.character.updateMatrixWorld(true);
  const M = cc.bones[hb].matrixWorld.elements;
  const left = [M[0], M[1], M[2]], up = [M[4], M[5], M[6]], fwd = [M[8], M[9], M[10]];
  const hl = Math.hypot(...left) || 1, hu = Math.hypot(...up) || 1, hf = Math.hypot(...fwd) || 1;
  for (let i = 0; i < 3; i++) { left[i] /= hl; up[i] /= hu; fwd[i] /= hf; }
  const Jh = [J[hb * 3], J[hb * 3 + 1], J[hb * 3 + 2]];
  const toWorld = (p) => {
    const dx = p[0] - Jh[0], dy = p[1] - Jh[1], dz = p[2] - Jh[2];
    return [M[12] + M[0] * dx + M[4] * dy + M[8] * dz, M[13] + M[1] * dx + M[5] * dy + M[9] * dz, M[14] + M[2] * dx + M[6] * dy + M[10] * dz];
  };
  const cL = toWorld(restCentre(gL)), cR = toWorld(restCentre(gR));
  const mid = [(cL[0] + cR[0]) / 2, (cL[1] + cR[1]) / 2, (cL[2] + cR[2]) / 2];

  const savedPos = cc.camera.position.clone(), savedUp = cc.camera.up.clone(), savedTgt = cc.controls.target.clone();
  cc.camera.up.set(up[0], up[1], up[2]);
  cc.controls.target.set(mid[0] - up[0] * 0.01, mid[1] - up[1] * 0.01, mid[2] - up[2] * 0.01);
  cc.camera.position.set(mid[0] + fwd[0] * 0.42 - up[0] * 0.005, mid[1] + fwd[1] * 0.42 - up[1] * 0.005, mid[2] + fwd[2] * 0.42 - up[2] * 0.005);
  cc.camera.lookAt(cc.controls.target);
  cc.camera.updateMatrixWorld(true);
  cc.renderNow();

  const canvas = cc.renderer.domElement, gl = cc.renderer.getContext();
  const W = canvas.width, H = canvas.height, buf = new Uint8Array(W * H * 4);
  gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, buf);

  const proj = (p) => {
    const v = cc.camera.position.clone().set(p[0], p[1], p[2]).project(cc.camera);
    return [(v.x * 0.5 + 0.5) * W, (v.y * 0.5 + 0.5) * H];
  };
  const measureEye = (c) => {
    const R = 0.0118;
    const apex = [c[0] + fwd[0] * R, c[1] + fwd[1] * R, c[2] + fwd[2] * R];
    const [cx, cy] = proj(apex);
    const [rx, ry] = proj([apex[0] + left[0] * R, apex[1] + left[1] * R, apex[2] + left[2] * R]);
    const rPx = Math.hypot(rx - cx, ry - cy);
    const ring = (r0, r1, yMaxFrac = 1) => {
      const lumas = [], rb = [];
      let dark = 0;
      const rad = Math.ceil(r1 * rPx);
      for (let dy = -rad; dy <= rad; dy++) {
        if (Math.abs(dy) > yMaxFrac * rPx) continue;
        for (let dx = -rad; dx <= rad; dx++) {
          const dist = Math.hypot(dx, dy) / rPx;
          if (dist < r0 || dist > r1) continue;
          const px = Math.round(cx + dx), py = Math.round(cy + dy);
          if (px < 0 || px >= W || py < 0 || py >= H) continue;
          const o = (py * W + px) * 4;
          const luma = 0.2126 * buf[o] + 0.7152 * buf[o + 1] + 0.0722 * buf[o + 2];
          lumas.push(luma);
          rb.push(buf[o] - buf[o + 2]);
          if (luma < 55) dark++;
        }
      }
      lumas.sort((a, b) => a - b);
      const q = (f) => lumas.length ? lumas[Math.min(lumas.length - 1, Math.floor(lumas.length * f))] : 0;
      return { n: lumas.length, p50: q(0.5), p75: q(0.75), darkFrac: lumas.length ? dark / lumas.length : 0, meanRB: rb.length ? rb.reduce((a, b) => a + b, 0) / rb.length : 0 };
    };
    const pupil = ring(0, 0.14);
    const iris = ring(0.22, 0.42, 0.25);
    const sclera = ring(0.52, 0.80, 0.18);
    return {
      rPx, pupilLumaP50: pupil.p50, pupilDarkFrac: pupil.darkFrac,
      irisLumaP50: iris.p50, irisChromaRB: iris.meanRB,
      scleraLumaP75: sclera.p75,
      irisAbovePupil: iris.p50 - pupil.p50,
      scleraAboveIris: sclera.p75 - iris.p50,
      scleraAbovePupil: sclera.p75 - pupil.p50,
    };
  };
  const eyeL = measureEye(cL), eyeR = measureEye(cR);
  cc.camera.position.copy(savedPos); cc.camera.up.copy(savedUp); cc.controls.target.copy(savedTgt); cc.controls.update();
  return {
    eyeL, eyeR,
    lrPupilDiff: Math.abs(eyeL.pupilLumaP50 - eyeR.pupilLumaP50),
    lrIrisDiff: Math.abs(eyeL.irisLumaP50 - eyeR.irisLumaP50),
  };
}

/**
 * E1: iris and pupil visibility measured from rendered pixels across both genders at all 8 slider corners + mid
 * in rest pose (18 bodies) and 4 gender-corner bodies during the walk (t = 0.4 s) — 44 eyes total.
 */
export async function e1(cc) {
  const bodies = [];
  for (const gender of [0, 1]) {
    bodies.push({ gender, height: 0, shoulders: 0, waist: 0 });
    for (const height of [-1, 1]) for (const shoulders of [-1, 1]) for (const waist of [-1, 1]) bodies.push({ gender, height, shoulders, waist });
  }
  const rows = [];
  const worst = {
    maxPupilLumaP50: 0, minPupilDarkFrac: 1, minIrisAbovePupil: Infinity,
    minScleraAboveIris: Infinity, minScleraLumaP75: Infinity, minScleraAbovePupil: Infinity,
    maxLrPupilDiff: 0, maxLrIrisDiff: 0,
  };
  const at = {};
  const take = (sliders, pose, m) => {
    rows.push({ sliders, pose, ...m });
    if (m.lrPupilDiff > worst.maxLrPupilDiff) { worst.maxLrPupilDiff = m.lrPupilDiff; at.maxLrPupilDiff = { sliders, pose }; }
    if (m.lrIrisDiff > worst.maxLrIrisDiff) { worst.maxLrIrisDiff = m.lrIrisDiff; at.maxLrIrisDiff = { sliders, pose }; }
    for (const [side, e] of [['L', m.eyeL], ['R', m.eyeR]]) {
      if (e.pupilLumaP50 > worst.maxPupilLumaP50) { worst.maxPupilLumaP50 = e.pupilLumaP50; at.maxPupilLumaP50 = { sliders, pose, side }; }
      if (e.pupilDarkFrac < worst.minPupilDarkFrac) { worst.minPupilDarkFrac = e.pupilDarkFrac; at.minPupilDarkFrac = { sliders, pose, side }; }
      if (e.irisAbovePupil < worst.minIrisAbovePupil) { worst.minIrisAbovePupil = e.irisAbovePupil; at.minIrisAbovePupil = { sliders, pose, side }; }
      if (e.scleraAboveIris < worst.minScleraAboveIris) { worst.minScleraAboveIris = e.scleraAboveIris; at.minScleraAboveIris = { sliders, pose, side }; }
      if (e.scleraLumaP75 < worst.minScleraLumaP75) { worst.minScleraLumaP75 = e.scleraLumaP75; at.minScleraLumaP75 = { sliders, pose, side }; }
      if (e.scleraAbovePupil < worst.minScleraAbovePupil) { worst.minScleraAbovePupil = e.scleraAbovePupil; at.minScleraAbovePupil = { sliders, pose, side }; }
    }
  };
  const isWalkCorner = (s) => (s.height === -1 && s.shoulders === -1 && s.waist === -1) || (s.height === 1 && s.shoulders === 1 && s.waist === 1);
  // E1 measures the rendered eyes across all slider corners without waiting for 18 garment refits;
  // hide stale unfitted garments during the scan so an old tall shirt cannot hang in front of a short face.
  const shirtVis = cc.shirtMesh.visible, trousVis = cc.trousersMesh.visible;
  cc.shirtMesh.visible = false; cc.trousersMesh.visible = false;
  try {
    for (const sliders of bodies) {
      cc.setSliders(sliders);
      cc.setRestPose();
      take(sliders, 'rest', eyeFrameMetrics(cc));
      if (isWalkCorner(sliders)) {
        cc.setTime(0.4);
        take(sliders, 'walk@0.4s', eyeFrameMetrics(cc));
      }
    }
  } finally {
    cc.shirtMesh.visible = shirtVis; cc.trousersMesh.visible = trousVis;
    cc.setSliders({ height: 0, shoulders: 0, waist: 0, gender: 0.5 });
    await cc.whenIdle();
  }
  return { cases: rows.length, eyes: rows.length * 2, worst, worstAt: at, rows };
}

// ------------------------------------------------------------------------------------------------ K1: skin shading
/**
 * Measure rendered skin micro-texture, anatomical lip redness shift, shadow terminator warmth,
 * and forehead luminance on a close-up front portrait from the live WebGL framebuffer.
 */
export function skinFrameMetrics(cc) {
  const d = cc.data, P = cc.body.positions;
  const gL = d.meta.groups.find((g) => g.name === 'eye-l'), gR = d.meta.groups.find((g) => g.name === 'eye-r');
  const centre = (g) => {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = g.start; i < g.start + g.count; i++) {
      const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
    return [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2];
  };
  const cL = centre(gL), cR = centre(gR);
  const mid = [(cL[0] + cR[0]) / 2, (cL[1] + cR[1]) / 2, (cL[2] + cR[2]) / 2];

  const savedPos = cc.camera.position.clone(), savedUp = cc.camera.up.clone(), savedTgt = cc.controls.target.clone();
  cc.camera.up.set(0, 1, 0);
  cc.controls.target.set(mid[0], mid[1] - 0.012, mid[2]);
  cc.camera.position.set(mid[0], mid[1] - 0.008, mid[2] + 0.40);
  cc.camera.lookAt(cc.controls.target);
  cc.camera.updateMatrixWorld(true);
  cc.renderNow();

  const canvas = cc.renderer.domElement, gl = cc.renderer.getContext();
  const W = canvas.width, H = canvas.height, buf = new Uint8Array(W * H * 4);
  gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, buf);

  const proj = (p) => {
    const v = cc.camera.position.clone().set(p[0], p[1], p[2]).project(cc.camera);
    return [(v.x * 0.5 + 0.5) * W, (v.y * 0.5 + 0.5) * H];
  };
  const patch = (worldPt, halfPx = 14) => {
    const [cx, cy] = proj(worldPt);
    const w = 2 * halfPx + 1, grid = new Float32Array(w * w);
    let n = 0, sR = 0, sG = 0, sB = 0, sL = 0;
    for (let dy = -halfPx; dy <= halfPx; dy++) {
      for (let dx = -halfPx; dx <= halfPx; dx++) {
        const px = Math.max(0, Math.min(W - 1, Math.round(cx + dx)));
        const py = Math.max(0, Math.min(H - 1, Math.round(cy + dy)));
        const o = (py * W + px) * 4;
        const R = buf[o], G = buf[o + 1], B = buf[o + 2];
        const L = 0.2126 * R + 0.7152 * G + 0.0722 * B;
        grid[(dy + halfPx) * w + (dx + halfPx)] = L;
        sR += R; sG += G; sB += B; sL += L; n++;
      }
    }
    let hfSum = 0, hfN = 0;
    for (let y = 2; y < w - 2; y++) {
      for (let x = 2; x < w - 2; x++) {
        let m5 = 0;
        for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) m5 += grid[(y + j) * w + (x + i)];
        const diff = grid[y * w + x] - m5 / 25;
        hfSum += diff * diff; hfN++;
      }
    }
    const mR = sR / n, mG = sG / n, mB = sB / n, sum = mR + mG + mB || 1;
    return { luma: sL / n, rFrac: mR / sum, rgDiff: (mR - mG) / sum, rbDiff: (mR - mB) / sum, hfRms: Math.sqrt(hfSum / (hfN || 1)) };
  };
  const forehead = patch([mid[0], mid[1] + 0.048, mid[2] + 0.018], 18);
  const cheekLit = patch([mid[0] + 0.040, mid[1] - 0.026, mid[2] + 0.012], 16);
  const cheekShadow = patch([mid[0] - 0.056, mid[1] - 0.036, mid[2] - 0.010], 14);
  const lipLower = patch([mid[0], mid[1] - 0.074, mid[2] + 0.033], 7);
  cc.camera.position.copy(savedPos); cc.camera.up.copy(savedUp); cc.controls.target.copy(savedTgt); cc.controls.update();
  return {
    forehead, cheekLit, cheekShadow, lipLower,
    hfRmsMin: Math.min(forehead.hfRms, cheekLit.hfRms),
    hfRmsMax: Math.max(forehead.hfRms, cheekLit.hfRms),
    lipRedShift: lipLower.rFrac - forehead.rFrac,
    shadowWarmth: cheekShadow.rbDiff,
    foreheadLuma: forehead.luma,
  };
}

/** K1 (T10 on the builder's branch): non-plastic skin shading across both genders at min, mid and max slider corners (6 bodies). */
export async function k1(cc) {
  const bodies = [];
  for (const gender of [0, 1]) {
    for (const v of [-1, 0, 1]) bodies.push({ gender, height: v, shoulders: v, waist: v });
  }
  const rows = [];
  const worst = { minHfRms: Infinity, maxHfRms: 0, minLipRedShift: Infinity, minShadowWarmth: Infinity, minForeheadLuma: Infinity, maxForeheadLuma: 0 };
  const at = {};
  const shirtVis = cc.shirtMesh.visible, trousVis = cc.trousersMesh.visible;
  cc.shirtMesh.visible = false; cc.trousersMesh.visible = false;
  try {
    for (const sliders of bodies) {
      cc.setSliders(sliders);
      cc.setRestPose();
      const m = skinFrameMetrics(cc);
      rows.push({ sliders, ...m });
      if (m.hfRmsMin < worst.minHfRms) { worst.minHfRms = m.hfRmsMin; at.minHfRms = sliders; }
      if (m.hfRmsMax > worst.maxHfRms) { worst.maxHfRms = m.hfRmsMax; at.maxHfRms = sliders; }
      if (m.lipRedShift < worst.minLipRedShift) { worst.minLipRedShift = m.lipRedShift; at.minLipRedShift = sliders; }
      if (m.shadowWarmth < worst.minShadowWarmth) { worst.minShadowWarmth = m.shadowWarmth; at.minShadowWarmth = sliders; }
      if (m.foreheadLuma < worst.minForeheadLuma) { worst.minForeheadLuma = m.foreheadLuma; at.minForeheadLuma = sliders; }
      if (m.foreheadLuma > worst.maxForeheadLuma) { worst.maxForeheadLuma = m.foreheadLuma; at.maxForeheadLuma = sliders; }
    }
  } finally {
    cc.shirtMesh.visible = shirtVis; cc.trousersMesh.visible = trousVis;
    cc.setSliders({ height: 0, shoulders: 0, waist: 0, gender: 0.5 });
    await cc.whenIdle();
  }
  return { bodies: rows.length, worst, worstAt: at, rows };
}

/**
 * A garment's cut edges: the closed loops of open edges (cloth.js capOpenings), each with its centre in the bind pose.
 * For the shirt: neck = the highest loop, hem = the lowest, the two between are the sleeve hems (left = +x).
 */
export function shirtRims(fit) {
  const P = fit.positions, loops = capOpenings(fit.index, P.length / 3).loops.map((loop) => {
    const c = [0, 0, 0];
    for (const v of loop) for (let k = 0; k < 3; k++) c[k] += P[v * 3 + k] / loop.length;
    return { loop, c };
  }).sort((a, b) => b.c[1] - a.c[1]);
  if (loops.length !== 4) return null;
  const mid = loops.slice(1, 3).sort((a, b) => b.c[0] - a.c[0]);
  return { neck: loops[0].loop, cuffLeft: mid[0].loop, cuffRight: mid[1].loop, hem: loops[3].loop };
}

/**
 * How even one rim is in one pose (S = posed cloth positions):
 *   maxTurnDeg   largest angle between two consecutive rim edges (0 = straight on)
 *   turnSumDeg   sum of those angles round the loop (360 for a flat convex loop; more = wavy or toothed)
 *   zigzagMm     largest distance of a rim vertex from the middle of its two neighbours, after taking away the mean of
 *                that offset over the 5 vertices around it (what is left is tooth, not curve)
 */
export function rimMetrics(S, loop) {
  const n = loop.length, p = (i) => { const v = loop[((i % n) + n) % n] * 3; return [S[v], S[v + 1], S[v + 2]]; };
  let maxTurn = 0, sum = 0, len = 0;
  const off = [];
  for (let i = 0; i < n; i++) {
    const a = p(i - 1), b = p(i), c = p(i + 1);
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], w = [c[0] - b[0], c[1] - b[1], c[2] - b[2]];
    const d = (u[0] * w[0] + u[1] * w[1] + u[2] * w[2]) / ((Math.hypot(...u) * Math.hypot(...w)) || 1), ang = Math.acos(Math.max(-1, Math.min(1, d))) * 180 / Math.PI;
    if (ang > maxTurn) maxTurn = ang;
    sum += ang; len += Math.hypot(...w);
    off.push([b[0] - (a[0] + c[0]) / 2, b[1] - (a[1] + c[1]) / 2, b[2] - (a[2] + c[2]) / 2]);
  }
  let zig = 0;
  for (let i = 0; i < n; i++) {
    const m = [0, 0, 0];
    for (let k = -2; k <= 2; k++) { const o = off[((i + k) % n + n) % n]; m[0] += o[0] / 5; m[1] += o[1] / 5; m[2] += o[2] / 5; }
    zig = Math.max(zig, Math.hypot(off[i][0] - m[0], off[i][1] - m[1], off[i][2] - m[2]));
  }
  return { vertices: n, lengthMm: len * 1000, maxTurnDeg: maxTurn, turnSumDeg: sum, zigzagMm: zig * 1000 };
}

/**
 * N1 (iteration 21, ported from patch 008; called T9 on the builder's branch): the shirt's cut edges.  43 bodies (the 27 of the grid and extraBodies()),
 * each in the rest pose and at 16 walk phases (those of T1).  Per rim, worst over bodies: maxTurnDeg, turnSumDeg,
 * zigzagMm, apart for the rest pose and the walk.  Neck only, also:
 *   openingMm   side-to-side width of the neck rim in the bind pose minus the width of the neck itself
 *   rimGapMm    largest distance from a neck-rim vertex to the skin, rest pose and walk
 * and the neckband must be there as a pattern piece of its own, sewn on (pattern.panels.neckband, pattern.seams).
 */
export async function n1(cc, frames = 8) {
  const KEYS = ['maxTurnDeg', 'turnSumDeg', 'zigzagMm'], NAMES = ['neck', 'cuffLeft', 'cuffRight', 'hem'];
  const rows = [], worst = {}, worstAt = {};
  for (const name of NAMES) for (const part of ['rest', 'walk']) for (const k of KEYS) worst[`${name}.${part}.${k}`] = 0;
  worst.neckOpeningMm = 0; worst.neckRimGapMm = 0;
  const take = (key, v, sliders, phase) => { if (v > worst[key]) { worst[key] = v; worstAt[key] = { sliders, phase }; } };
  let fourRims = true, neckband = true, neckVerticesMin = Infinity;
  for (const sliders of combos().concat(extraBodies())) {
    cc.setSliders(sliders);
    await cc.whenIdle();
    if (cc.fit.error) throw new Error(`shirt fit failed at ${JSON.stringify(sliders)}: ${cc.fit.error}`);
    const fit = cc.fit.last, rims = shirtRims(fit);
    if (!rims) { fourRims = false; continue; }
    const pat = fit.pattern, band = pat.panels.neckband, bandSeam = (pat.seams || []).find((s) => s.name === 'neckband');
    if (!band || !bandSeam) neckband = false;
    const row = { sliders, neckVertices: rims.neck.length, rims: {} };
    neckVerticesMin = Math.min(neckVerticesMin, rims.neck.length);
    for (const name of NAMES) row.rims[name] = { rest: null, walk: { maxTurnDeg: 0, turnSumDeg: 0, zigzagMm: 0 } };
    let gap = 0;
    const one = (phase) => {
      const cap = cc.capture(), tris = cc.data.bodyTris, q = new TriMeshQuery(cap.body, tris, 0.015, computeVertexNormals(cap.body, tris));
      for (const name of NAMES) {
        const m = rimMetrics(cap.shirt, rims[name]), R = row.rims[name];
        if (phase < 0) R.rest = { maxTurnDeg: m.maxTurnDeg, turnSumDeg: m.turnSumDeg, zigzagMm: m.zigzagMm, lengthMm: m.lengthMm };
        else for (const k of KEYS) if (m[k] > R.walk[k]) R.walk[k] = m[k];
        for (const k of KEYS) take(`${name}.${phase < 0 ? 'rest' : 'walk'}.${k}`, m[k], sliders, phase);
      }
      for (const v of rims.neck) if (q.closest(cap.shirt[v * 3], cap.shirt[v * 3 + 1], cap.shirt[v * 3 + 2], 0.2) && q.dist > gap) gap = q.dist;
    };
    for (let k = 0; k < 2 * frames; k++) {
      const phase = k < frames ? (k + 0.5) / frames : (k - frames) / frames;
      cc.setTime(cc.clipData.duration * phase);
      one(phase);
    }
    cc.setRestPose();
    one(-1);
    let x0 = Infinity, x1 = -Infinity;
    for (const v of rims.neck) { x0 = Math.min(x0, fit.positions[v * 3]); x1 = Math.max(x1, fit.positions[v * 3]); }
    const neckMm = (pat.measurements.neckWidth - 2 * cc.state.shirt.neck.ease) * 1000;
    row.neck = { openingMm: (x1 - x0) * 1000 - neckMm, rimWidthMm: (x1 - x0) * 1000, neckWidthMm: neckMm, rimGapMm: gap * 1000, bandWidthMm: (pat.measurements.neckbandWidth ?? 0) * 1000 };
    take('neckOpeningMm', row.neck.openingMm, sliders, -1);
    take('neckRimGapMm', row.neck.rimGapMm, sliders, null);
    rows.push(row);
  }
  cc.setSliders({ height: 0, shoulders: 0, waist: 0, gender: 0.5 });
  await cc.whenIdle();
  cc.setTime(0.4);
  const fit = cc.fit.last, rims = shirtRims(fit), cap = cc.capture(), m = rimMetrics(cap.shirt, rims.neck);
  return { bodies: rows.length, phasesPerBody: 2 * frames, fourRims, neckband, neckVerticesMin, worst, worstAt,
    example: { sliders: { height: 0, shoulders: 0, waist: 0, gender: 0.5 }, timeS: 0.4, neck: m },
    perBody: rows };
}

// ------------------------------------------------------------------------------------------------ S1: arms, hands and skin overlap
/** Point-to-triangle squared distance (Ericson, exact; matches unseen.mjs skinOverlap). */
function ptTri2(px, py, pz, P, ia, ib, ic) {
  const ax = P[ia], ay = P[ia + 1], az = P[ia + 2], abx = P[ib] - ax, aby = P[ib + 1] - ay, abz = P[ib + 2] - az, acx = P[ic] - ax, acy = P[ic + 1] - ay, acz = P[ic + 2] - az;
  const apx = px - ax, apy = py - ay, apz = pz - az, d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
  let u, v;
  if (d1 <= 0 && d2 <= 0) { u = 0; v = 0; } else {
    const bpx = apx - abx, bpy = apy - aby, bpz = apz - abz, d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz;
    if (d3 >= 0 && d4 <= d3) { u = 1; v = 0; } else {
      const vc = d1 * d4 - d3 * d2;
      if (vc <= 0 && d1 >= 0 && d3 <= 0) { u = d1 / (d1 - d3); v = 0; } else {
        const cpx = apx - acx, cpy = apy - acy, cpz = apz - acz, d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz;
        if (d6 >= 0 && d5 <= d6) { u = 0; v = 1; } else {
          const vb = d5 * d2 - d1 * d6;
          if (vb <= 0 && d2 >= 0 && d6 <= 0) { u = 0; v = d2 / (d2 - d6); } else {
            const va = d3 * d6 - d5 * d4;
            if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const w = (d4 - d3) / ((d4 - d3) + (d5 - d6)); u = 1 - w; v = w; } else { const den = 1 / (va + vb + vc); u = vb * den; v = vc * den; }
          }
        }
      }
    }
  }
  const x = ax + u * abx + v * acx - px, y = ay + u * aby + v * acy - py, z = az + u * abz + v * acz - pz;
  return x * x + y * y + z * z;
}

/**
 * Topology and skin-weight vertex/triangle sets for S1 (computed once per base mesh; no per-body constants).
 *  - sides: arm vertices (>= 95 % bound to one side's Arm / ForeArm / Hand), lower (ForeArm / Hand), handVerts (>= 50 % Hand*) and handTris;
 *  - otherTris: every body triangle with no vertex in either arm set (no anatomy hidden or masked);
 *  - creaseVerts: body vertices outside arms, head/neck and feet/toes (trunk flank, buttock cleft, knee and hip creases).
 */
export function armHandSkinSets(data) {
  if (data._armHandSkinSets) return data._armHandSkinSets;
  const si = data.skinIndex, sw = data.skinWeight, nv = data.bodyVertexCount, bi = data.boneIndex, T = data.bodyTris;
  const inArm = new Uint8Array(nv);
  const sides = ['Left', 'Right'].map((S, sIdx) => {
    const all = data.bones.map((b) => b.name.startsWith(`mixamorig${S}Arm`) || b.name.startsWith(`mixamorig${S}ForeArm`) || b.name.startsWith(`mixamorig${S}Hand`));
    const low = data.bones.map((b) => b.name.startsWith(`mixamorig${S}ForeArm`) || b.name.startsWith(`mixamorig${S}Hand`));
    const hand = data.bones.map((b) => b.name.startsWith(`mixamorig${S}Hand`));
    const verts = [], lower = [], handVerts = [], inH = new Uint8Array(nv);
    for (let v = 0; v < nv; v++) {
      let w = 0, wl = 0, wh = 0;
      for (let i = 0; i < 4; i++) {
        const b = si[v * 4 + i], wt = sw[v * 4 + i];
        if (all[b]) w += wt; if (low[b]) wl += wt; if (hand[b]) wh += wt;
      }
      if (w >= 0.95) { verts.push(v); lower.push(wl >= 0.95 ? 1 : 0); inArm[v] = sIdx + 1; }
      if (wh >= 0.5) { handVerts.push(v); inH[v] = 1; }
    }
    const handTris = [];
    for (let t = 0; t < T.length; t += 3) if (inH[T[t]] || inH[T[t + 1]] || inH[T[t + 2]]) handTris.push(T[t], T[t + 1], T[t + 2]);
    return { S, sign: S === 'Left' ? 1 : -1, arm: bi[`mixamorig${S}Arm`], fore: bi[`mixamorig${S}ForeArm`], hand: bi[`mixamorig${S}Hand`],
      verts: Uint32Array.from(verts), lower: Uint8Array.from(lower), handVerts: Uint32Array.from(handVerts), handTris: Uint32Array.from(handTris) };
  });
  const otherTris = [];
  for (let t = 0; t < T.length; t += 3) if (!inArm[T[t]] && !inArm[T[t + 1]] && !inArm[T[t + 2]]) otherTris.push(T[t], T[t + 1], T[t + 2]);
  const skip = data.bones.map((b) => /mixamorig(Head|Neck|(Left|Right)(Foot|Toe))/.test(b.name));
  const creaseVerts = [];
  for (let v = 0; v < nv; v++) {
    if (inArm[v]) continue;
    let w = 0; for (let i = 0; i < 4; i++) if (skip[si[v * 4 + i]]) w += sw[v * 4 + i];
    if (w < 0.5) creaseVerts.push(v);
  }
  return (data._armHandSkinSets = { sides, otherTris: Uint32Array.from(otherTris), creaseVerts: Uint32Array.from(creaseVerts) });
}

/**
 * Pure per-frame measurement for S1 (works inside the browser page and in standalone Node scripts):
 *  - Skin-through-skin:
 *      * armpitArmIntoTrunk (arm vertices >=95 % arm weight with winding >= 2 at 0.5 mm inward; depth to nearest non-arm triangle),
 *        plus belowArmpitArmIntoTrunk (forearm, hand, upper arm >= 45 % along);
 *      * armpitCrease (outward-normal winding >= 1 on upper-arm vertices vs non-arm triangles, plus trunk-side armpit vertices);
 *      * buttockCleft, kneeCrease, hipCrease (non-arm/head/foot vertices with winding >= 1 at 0.5 mm outward, exact depth to nearest
 *        triangle with all 3 vertices >= 10 mm away in rest pose);
 *      * handSelfOverlap (hand/finger vertices with winding >= 1 at 0.5 mm outward against hand triangles >= 5 mm away in rest pose);
 *      * handClearanceMm (smallest distance from non-penetrating forearm/hand vertices to non-arm triangles).
 *  - Arm hang angle: shoulder->wrist line from world vertical, seen along chest forward (0 = plumb, + = held out).
 *  - Palm facing: palm normal (wrist + middle/index/pinky knuckles) along chest forward (0 = sideways, +1 = forward) and towards body (+1 = inward).
 *  - Finger splay and curl: adjacent in-palm-plane proximal splay angles (sum and max pair), thumb-to-index splay, index-to-pinky
 *    tip-to-knuckle spread ratio, and mean total flexion (MCP+PIP+DIP) over the four long fingers.
 */
export function armHandSkinFrame(data, posed, joints, palette, rest, chest) {
  const bi = data.boneIndex, tris = data.bodyTris, sets = armHandSkinSets(data);
  const normals = computeVertexNormals(posed, tris);
  const wind = new WindingX(posed, tris, 0.012);
  const qOther = new TriMeshQuery(posed, sets.otherTris, 0.035, normals);
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  const proj = (v, n) => { const d = dot(v, n); return norm([v[0] - d * n[0], v[1] - d * n[1], v[2] - d * n[2]]); };
  const angDeg = (a, b) => Math.acos(Math.max(-1, Math.min(1, dot(norm(a), norm(b))))) * 180 / Math.PI;
  const Jw = (n) => { const b = bi['mixamorig' + n]; return [joints[b * 3], joints[b * 3 + 1], joints[b * 3 + 2]]; };
  const Tw = (n) => {
    const b = bi['mixamorig' + n], x = rest.tails[b * 3], y = rest.tails[b * 3 + 1], z = rest.tails[b * 3 + 2];
    if (!palette) return [x, y, z];
    const o = b * 12;
    return [palette[o] * x + palette[o + 1] * y + palette[o + 2] * z + palette[o + 3],
      palette[o + 4] * x + palette[o + 5] * y + palette[o + 6] * z + palette[o + 7],
      palette[o + 8] * x + palette[o + 9] * y + palette[o + 10] * z + palette[o + 11]];
  };
  const E = 0.0005, R = rest.positions, RJ = rest.joints, f = chest.fwd;
  const up = norm([-f[1] * f[0], 1 - f[1] * f[1], -f[1] * f[2]]);
  const left = cross(up, f);

  let armpitCreaseMm = 0, armpitCreaseVerts = 0;
  const sides = sets.sides.map((sd) => {
    const ax = [RJ[sd.fore * 3] - RJ[sd.arm * 3], RJ[sd.fore * 3 + 1] - RJ[sd.arm * 3 + 1], RJ[sd.fore * 3 + 2] - RJ[sd.arm * 3 + 2]], l2 = dot(ax, ax) || 1;
    let pen = 0, penVerts = 0, penBelow = 0, penBelowVerts = 0, handClear = 0.25, apCreaseSide = 0, apCreaseSideV = 0;
    for (let n = 0; n < sd.verts.length; n++) {
      const v = sd.verts[n], o = v * 3, x = posed[o], y = posed[o + 1], z = posed[o + 2];
      const inside2 = wind.count(x - E * normals[o], y - E * normals[o + 1], z - E * normals[o + 2]) >= 2;
      const out1 = !inside2 && !sd.lower[n] && wind.count(x + E * normals[o], y + E * normals[o + 1], z + E * normals[o + 2]) >= 1;
      if (inside2) {
        const found = qOther.closest(x, y, z, 0.06) || qOther.closest(x, y, z, 0.25);
        const d = found ? qOther.dist : 0.25;
        penVerts++; if (d > pen) pen = d;
        apCreaseSideV++; if (d > apCreaseSide) apCreaseSide = d;
        const along = ((R[o] - RJ[sd.arm * 3]) * ax[0] + (R[o + 1] - RJ[sd.arm * 3 + 1]) * ax[1] + (R[o + 2] - RJ[sd.arm * 3 + 2]) * ax[2]) / l2;
        if (sd.lower[n] || along >= 0.45) { penBelowVerts++; if (d > penBelow) penBelow = d; }
        continue;
      }
      if (out1) {
        if (qOther.closest(x, y, z, 0.06)) { apCreaseSideV++; if (qOther.dist > apCreaseSide) apCreaseSide = qOther.dist; }
      }
      if (sd.lower[n]) {
        if (qOther.closest(x, y, z, handClear)) handClear = qOther.dist;
      }
    }
    armpitCreaseVerts += apCreaseSideV;
    if (apCreaseSide * 1000 > armpitCreaseMm) armpitCreaseMm = apCreaseSide * 1000;

    // hand / finger self-overlap (triangles >= 5 mm away in rest pose)
    let handSelfMm = 0, handSelfVerts = 0;
    const ht = sd.handTris;
    for (let i = 0; i < sd.handVerts.length; i++) {
      const v = sd.handVerts[i], o = v * 3;
      if (wind.count(posed[o] + E * normals[o], posed[o + 1] + E * normals[o + 1], posed[o + 2] + E * normals[o + 2]) < 1) continue;
      const rx = R[o], ry = R[o + 1], rz = R[o + 2];
      let best = Infinity;
      for (let ti = 0; ti < ht.length; ti += 3) {
        const i0 = ht[ti], i1 = ht[ti + 1], i2 = ht[ti + 2];
        if ((R[i0 * 3] - rx) ** 2 + (R[i0 * 3 + 1] - ry) ** 2 + (R[i0 * 3 + 2] - rz) ** 2 < 2.5e-5) continue;
        if ((R[i1 * 3] - rx) ** 2 + (R[i1 * 3 + 1] - ry) ** 2 + (R[i1 * 3 + 2] - rz) ** 2 < 2.5e-5) continue;
        if ((R[i2 * 3] - rx) ** 2 + (R[i2 * 3 + 1] - ry) ** 2 + (R[i2 * 3 + 2] - rz) ** 2 < 2.5e-5) continue;
        const d2 = ptTri2(posed[o], posed[o + 1], posed[o + 2], posed, i0 * 3, i1 * 3, i2 * 3);
        if (d2 < best) best = d2;
      }
      if (best < Infinity) { handSelfVerts++; const dm = Math.sqrt(best) * 1000; if (dm > handSelfMm) handSelfMm = dm; }
    }

    const a = Jw(sd.S + 'Arm'), w = Jw(sd.S + 'Hand'), m = Jw(sd.S + 'HandMiddle1'), ix = Jw(sd.S + 'HandIndex1'), pk = Jw(sd.S + 'HandPinky1');
    const line = sub(w, a), hx = norm(sub(m, w)), span = norm(sub(ix, pk));
    const nrm = norm(cross(hx, span)), palmN = [sd.sign * nrm[0], sd.sign * nrm[1], sd.sign * nrm[2]];
    const abductionDeg = Math.atan2(sd.sign * dot(line, left), -dot(line, up)) * 180 / Math.PI;
    const palmForward = dot(palmN, f), palmTowardsBody = -dot(nrm, chest.lat);

    const fNames = ['Index', 'Middle', 'Ring', 'Pinky'];
    const pDirs = [], tips = [];
    let curlSum = 0;
    for (const F of fNames) {
      const p1 = Jw(sd.S + 'Hand' + F + '1'), p2 = Jw(sd.S + 'Hand' + F + '2'), p3 = Jw(sd.S + 'Hand' + F + '3'), p4 = Tw(sd.S + 'Hand' + F + '3');
      const v1 = norm(sub(p2, p1)), v2 = norm(sub(p3, p2)), v3 = norm(sub(p4, p3));
      pDirs.push(proj(v1, palmN));
      tips.push(p4);
      curlSum += angDeg(hx, v1) + angDeg(v1, v2) + angDeg(v2, v3);
    }
    const s0 = angDeg(pDirs[0], pDirs[1]), s1 = angDeg(pDirs[1], pDirs[2]), s2 = angDeg(pDirs[2], pDirs[3]);
    const thDir = norm(sub(Jw(sd.S + 'HandThumb3'), Jw(sd.S + 'HandThumb1')));
    const thumbSplayDeg = angDeg(thDir, norm(sub(Jw(sd.S + 'HandIndex2'), Jw(sd.S + 'HandIndex1'))));
    const knSpan = Math.hypot(ix[0] - pk[0], ix[1] - pk[1], ix[2] - pk[2]) || 1;
    const tipSpreadRatio = Math.hypot(tips[0][0] - tips[3][0], tips[0][1] - tips[3][1], tips[0][2] - tips[3][2]) / knSpan;

    return { side: sd.S, armpitPenMm: pen * 1000, armpitPenVerts: penVerts, belowArmpitPenMm: penBelow * 1000, belowArmpitPenVerts: penBelowVerts,
      handClearanceMm: handClear * 1000, handSelfOverlapMm: handSelfMm, handSelfOverlapVerts: handSelfVerts,
      abductionDeg, palmForward, palmTowardsBody,
      fingerSplaySumDeg: s0 + s1 + s2, fingerSplayPairMaxDeg: Math.max(s0, s1, s2), thumbSplayDeg, tipSpreadRatio, fingerCurlMeanDeg: curlSum / 4 };
  });

  // Trunk & leg creases (armpit trunk-side, buttock cleft, knee crease, hip/groin crease), bounds recomputed from this body's joints
  const hipY = 0.5 * (RJ[bi.mixamorigLeftUpLeg * 3 + 1] + RJ[bi.mixamorigRightUpLeg * 3 + 1]);
  const kneeY = 0.5 * (RJ[bi.mixamorigLeftLeg * 3 + 1] + RJ[bi.mixamorigRightLeg * 3 + 1]);
  const armY = 0.5 * (RJ[bi.mixamorigLeftArm * 3 + 1] + RJ[bi.mixamorigRightArm * 3 + 1]);
  const hipZ = 0.5 * (RJ[bi.mixamorigLeftUpLeg * 3 + 2] + RJ[bi.mixamorigRightUpLeg * 3 + 2]);
  const hipW = Math.abs(RJ[bi.mixamorigLeftUpLeg * 3] - RJ[bi.mixamorigRightUpLeg * 3]);
  const thighLen = hipY - kneeY;
  let buttockCleftMm = 0, buttockCleftVerts = 0, kneeCreaseMm = 0, kneeCreaseVerts = 0, hipCreaseMm = 0, hipCreaseVerts = 0;
  for (let i = 0; i < sets.creaseVerts.length; i++) {
    const v = sets.creaseVerts[i], o = v * 3;
    if (wind.count(posed[o] + E * normals[o], posed[o + 1] + E * normals[o + 1], posed[o + 2] + E * normals[o + 2]) < 1) continue;
    const rx = R[o], ry = R[o + 1], rz = R[o + 2];
    let best = Infinity;
    for (let ti = 0; ti < tris.length; ti += 3) {
      const i0 = tris[ti], i1 = tris[ti + 1], i2 = tris[ti + 2];
      const fx = posed[i0 * 3] - posed[o], fy = posed[i0 * 3 + 1] - posed[o + 1], fz = posed[i0 * 3 + 2] - posed[o + 2];
      if (best < Infinity && fx * fx + fy * fy + fz * fz > (Math.sqrt(best) + 0.1) ** 2) continue;
      if ((R[i0 * 3] - rx) ** 2 + (R[i0 * 3 + 1] - ry) ** 2 + (R[i0 * 3 + 2] - rz) ** 2 < 0.0001) continue;
      if ((R[i1 * 3] - rx) ** 2 + (R[i1 * 3 + 1] - ry) ** 2 + (R[i1 * 3 + 2] - rz) ** 2 < 0.0001) continue;
      if ((R[i2 * 3] - rx) ** 2 + (R[i2 * 3 + 1] - ry) ** 2 + (R[i2 * 3 + 2] - rz) ** 2 < 0.0001) continue;
      const d2 = ptTri2(posed[o], posed[o + 1], posed[o + 2], posed, i0 * 3, i1 * 3, i2 * 3);
      if (d2 < best) best = d2;
    }
    if (best === Infinity) continue;
    const dMm = Math.sqrt(best) * 1000;
    if (ry > hipY + (armY - hipY) * 0.35) {
      armpitCreaseVerts++; if (dMm > armpitCreaseMm) armpitCreaseMm = dMm;
    } else if (Math.abs(ry - kneeY) < thighLen * 0.35) {
      kneeCreaseVerts++; if (dMm > kneeCreaseMm) kneeCreaseMm = dMm;
    } else if (rz < hipZ && Math.abs(rx) < 0.6 * hipW) {
      buttockCleftVerts++; if (dMm > buttockCleftMm) buttockCleftMm = dMm;
    } else {
      hipCreaseVerts++; if (dMm > hipCreaseMm) hipCreaseMm = dMm;
    }
  }
  return { sides, creases: { armpitCreaseMm, armpitCreaseVerts, buttockCleftMm, buttockCleftVerts, kneeCreaseMm, kneeCreaseVerts, hipCreaseMm, hipCreaseVerts } };
}

/**
 * S1 (added in iteration 26, measure only; called T9 on the builder's branch): skin-through-skin overlap (armpit arm into trunk, buttock cleft, knee and hip creases,
 * hand self-overlap), arm hang angle, palm facing, and finger splay/curl on all 43 T1-wide bodies at 16 off-key half-cycle-symmetric
 * walk phases (k + 0.375) / 16 plus the rest pose (computed without mutating mixer state).  No shirt or trousers needed.
 */
export async function s1(cc, phases = 16) {
  const d = cc.data, chestBone = cc.bones[d.boneIndex.mixamorigSpine2];
  const bodies = combos().map((c) => ({ ...c, gender: 0.5 })).concat(extraBodies());
  const emptyWorst = () => ({
    armpitArmIntoTrunkMm: 0, armpitArmIntoTrunkVerts: 0, belowArmpitArmIntoTrunkMm: 0, belowArmpitArmIntoTrunkVerts: 0,
    armpitCreaseMm: 0, armpitCreaseVerts: 0, buttockCleftMm: 0, buttockCleftVerts: 0, kneeCreaseMm: 0, kneeCreaseVerts: 0, hipCreaseMm: 0, hipCreaseVerts: 0,
    handSelfOverlapMm: 0, handSelfOverlapVerts: 0, handClearanceMinMm: Infinity,
    abductionMeanDeg: -Infinity, abductionMeanMinDeg: Infinity, abductionMaxDeg: -Infinity, abductionMinDeg: Infinity, leftRightDifferenceDeg: 0,
    palmForwardMax: -Infinity, palmForwardMin: Infinity, palmForwardAbsMax: 0, palmTowardsBodyMin: Infinity,
    fingerSplaySumDeg: 0, fingerSplayPairMaxDeg: 0, thumbSplayDeg: 0, tipSpreadRatio: 0, fingerCurlMeanMinDeg: Infinity, fingerCurlMeanMaxDeg: -Infinity,
  });
  const worst = emptyWorst(), at = {}, restWorst = emptyWorst();
  const rows = [];
  const takeMax = (obj, loc, key, val, info) => { if (val > obj[key]) { obj[key] = val; if (loc) loc[key] = info; } };
  const takeMin = (obj, loc, key, val, info) => { if (val < obj[key]) { obj[key] = val; if (loc) loc[key] = info; } };

  for (const sliders of bodies) {
    cc.setSliders(sliders);
    const sides = ['Left', 'Right'].map((side) => ({
      side, armpitPenMm: 0, armpitPenVerts: 0, belowArmpitPenMm: 0, belowArmpitPenVerts: 0, handClearanceMinMm: Infinity,
      handSelfOverlapMm: 0, handSelfOverlapVerts: 0,
      abductionMeanDeg: 0, abductionMaxDeg: -Infinity, abductionMinDeg: Infinity,
      palmForwardMean: 0, palmForwardMax: -Infinity, palmForwardMin: Infinity, palmTowardsBodyMin: Infinity, palmTowardsBodyMean: 0,
      fingerSplaySumMaxDeg: 0, fingerSplayPairMaxDeg: 0, thumbSplayMaxDeg: 0, tipSpreadRatioMax: 0, fingerCurlMeanMinDeg: Infinity, fingerCurlMeanMaxDeg: -Infinity,
    }));
    const crWorst = { armpitCreaseMm: 0, armpitCreaseVerts: 0, buttockCleftMm: 0, buttockCleftVerts: 0, kneeCreaseMm: 0, kneeCreaseVerts: 0, hipCreaseMm: 0, hipCreaseVerts: 0 };

    for (let k = 0; k < phases; k++) {
      const phase = (k + 0.375) / phases, t = cc.clipData.duration * phase;
      cc.setTime(t);
      const cap = cc.capture(), e = chestBone.matrixWorld.elements;
      const fr = armHandSkinFrame(d, cap.body, cc.scratch.fk.wp, cap.palette, cc.body, { lat: [e[0], e[1], e[2]], up: [e[4], e[5], e[6]], fwd: [e[8], e[9], e[10]] });
      for (const [kCr, vCr] of Object.entries(fr.creases)) {
        if (vCr > crWorst[kCr]) crWorst[kCr] = vCr;
        takeMax(worst, at, kCr, vCr, { sliders, phase });
      }
      fr.sides.forEach((a, i) => {
        const s = sides[i], info = { sliders, side: s.side, phase };
        s.armpitPenMm = Math.max(s.armpitPenMm, a.armpitPenMm); s.armpitPenVerts = Math.max(s.armpitPenVerts, a.armpitPenVerts);
        s.belowArmpitPenMm = Math.max(s.belowArmpitPenMm, a.belowArmpitPenMm); s.belowArmpitPenVerts = Math.max(s.belowArmpitPenVerts, a.belowArmpitPenVerts);
        s.handClearanceMinMm = Math.min(s.handClearanceMinMm, a.handClearanceMm);
        s.handSelfOverlapMm = Math.max(s.handSelfOverlapMm, a.handSelfOverlapMm); s.handSelfOverlapVerts = Math.max(s.handSelfOverlapVerts, a.handSelfOverlapVerts);
        s.abductionMeanDeg += a.abductionDeg / phases; s.abductionMaxDeg = Math.max(s.abductionMaxDeg, a.abductionDeg); s.abductionMinDeg = Math.min(s.abductionMinDeg, a.abductionDeg);
        s.palmForwardMean += a.palmForward / phases; s.palmForwardMax = Math.max(s.palmForwardMax, a.palmForward); s.palmForwardMin = Math.min(s.palmForwardMin, a.palmForward);
        s.palmTowardsBodyMean += a.palmTowardsBody / phases; s.palmTowardsBodyMin = Math.min(s.palmTowardsBodyMin, a.palmTowardsBody);
        s.fingerSplaySumMaxDeg = Math.max(s.fingerSplaySumMaxDeg, a.fingerSplaySumDeg); s.fingerSplayPairMaxDeg = Math.max(s.fingerSplayPairMaxDeg, a.fingerSplayPairMaxDeg);
        s.thumbSplayMaxDeg = Math.max(s.thumbSplayMaxDeg, a.thumbSplayDeg); s.tipSpreadRatioMax = Math.max(s.tipSpreadRatioMax, a.tipSpreadRatio);
        s.fingerCurlMeanMinDeg = Math.min(s.fingerCurlMeanMinDeg, a.fingerCurlMeanDeg); s.fingerCurlMeanMaxDeg = Math.max(s.fingerCurlMeanMaxDeg, a.fingerCurlMeanDeg);

        takeMax(worst, at, 'armpitArmIntoTrunkMm', a.armpitPenMm, info); takeMax(worst, at, 'armpitArmIntoTrunkVerts', a.armpitPenVerts, info);
        takeMax(worst, at, 'belowArmpitArmIntoTrunkMm', a.belowArmpitPenMm, info); takeMax(worst, at, 'belowArmpitArmIntoTrunkVerts', a.belowArmpitPenVerts, info);
        takeMax(worst, at, 'handSelfOverlapMm', a.handSelfOverlapMm, info); takeMax(worst, at, 'handSelfOverlapVerts', a.handSelfOverlapVerts, info);
        takeMin(worst, at, 'handClearanceMinMm', a.handClearanceMm, info);
        takeMax(worst, at, 'abductionMaxDeg', a.abductionDeg, info); takeMin(worst, at, 'abductionMinDeg', a.abductionDeg, info);
        takeMax(worst, at, 'palmForwardMax', a.palmForward, info); takeMin(worst, at, 'palmForwardMin', a.palmForward, info);
        takeMax(worst, at, 'palmForwardAbsMax', Math.abs(a.palmForward), info); takeMin(worst, at, 'palmTowardsBodyMin', a.palmTowardsBody, info);
        takeMax(worst, at, 'fingerSplaySumDeg', a.fingerSplaySumDeg, info); takeMax(worst, at, 'fingerSplayPairMaxDeg', a.fingerSplayPairMaxDeg, info);
        takeMax(worst, at, 'thumbSplayDeg', a.thumbSplayDeg, info); takeMax(worst, at, 'tipSpreadRatio', a.tipSpreadRatio, info);
        takeMin(worst, at, 'fingerCurlMeanMinDeg', a.fingerCurlMeanDeg, info); takeMax(worst, at, 'fingerCurlMeanMaxDeg', a.fingerCurlMeanDeg, info);
      });
    }
    for (const s of sides) {
      takeMax(worst, at, 'abductionMeanDeg', s.abductionMeanDeg, { sliders, side: s.side });
      takeMin(worst, at, 'abductionMeanMinDeg', s.abductionMeanDeg, { sliders, side: s.side });
    }
    const lrDiff = Math.abs(sides[0].abductionMeanDeg - sides[1].abductionMeanDeg);
    takeMax(worst, at, 'leftRightDifferenceDeg', lrDiff, { sliders });

    // Rest pose measured directly from cc.body (identity bone transforms; avoids mutating three.js mixer state)
    const restFr = armHandSkinFrame(d, cc.body.positions, cc.body.joints, null, cc.body, { lat: [1, 0, 0], up: [0, 1, 0], fwd: [0, 0, 1] });
    for (const [kCr, vCr] of Object.entries(restFr.creases)) takeMax(restWorst, null, kCr, vCr);
    for (const a of restFr.sides) {
      takeMax(restWorst, null, 'armpitArmIntoTrunkMm', a.armpitPenMm); takeMax(restWorst, null, 'armpitArmIntoTrunkVerts', a.armpitPenVerts);
      takeMax(restWorst, null, 'belowArmpitArmIntoTrunkMm', a.belowArmpitPenMm); takeMax(restWorst, null, 'belowArmpitArmIntoTrunkVerts', a.belowArmpitPenVerts);
      takeMax(restWorst, null, 'handSelfOverlapMm', a.handSelfOverlapMm); takeMax(restWorst, null, 'handSelfOverlapVerts', a.handSelfOverlapVerts);
      takeMin(restWorst, null, 'handClearanceMinMm', a.handClearanceMm);
      takeMax(restWorst, null, 'abductionMeanDeg', a.abductionDeg); takeMin(restWorst, null, 'abductionMeanMinDeg', a.abductionDeg);
      takeMax(restWorst, null, 'abductionMaxDeg', a.abductionDeg); takeMin(restWorst, null, 'abductionMinDeg', a.abductionDeg);
      takeMax(restWorst, null, 'palmForwardMax', a.palmForward); takeMin(restWorst, null, 'palmForwardMin', a.palmForward);
      takeMax(restWorst, null, 'palmForwardAbsMax', Math.abs(a.palmForward)); takeMin(restWorst, null, 'palmTowardsBodyMin', a.palmTowardsBody);
      takeMax(restWorst, null, 'fingerSplaySumDeg', a.fingerSplaySumDeg); takeMax(restWorst, null, 'fingerSplayPairMaxDeg', a.fingerSplayPairMaxDeg);
      takeMax(restWorst, null, 'thumbSplayDeg', a.thumbSplayDeg); takeMax(restWorst, null, 'tipSpreadRatio', a.tipSpreadRatio);
      takeMin(restWorst, null, 'fingerCurlMeanMinDeg', a.fingerCurlMeanDeg); takeMax(restWorst, null, 'fingerCurlMeanMaxDeg', a.fingerCurlMeanDeg);
    }
    takeMax(restWorst, null, 'leftRightDifferenceDeg', Math.abs(restFr.sides[0].abductionDeg - restFr.sides[1].abductionDeg));
    rows.push({ sliders, leftRightDifferenceDeg: lrDiff, sides, creases: crWorst, rest: restFr });
  }
  cc.setSliders({ height: 0, shoulders: 0, waist: 0, gender: 0.5 });
  await cc.whenIdle();
  const isDefault = (r) => r.sliders.height === 0 && r.sliders.shoulders === 0 && r.sliders.waist === 0 && r.sliders.gender === 0.5;
  return { bodies: rows.length, phases, worst, worstAt: at, rest: restWorst, default: rows.find(isDefault), perBody: rows };
}

// ------------------------------------------------------------------------------------------------ D1: generated hair (iteration 33; T11 on the builder's branch)
/**
 * Measure hair penetration, scalp root attachment, max hair distance from head, and cloth area
 * for the currently posed character (CPU-skinned hair vs posed body skin, using TriMeshQuery + WindingX).
 */
export function hairPoseMetrics(cc) {
  const h = cc.hair;
  if (!h || !h.positions || !h.positions.length) {
    return { vertices: 0, areaM2: 0, maxPenetrationMm: 0, penetratingVertices: 0, penetratingCentres: 0, maxRootToScalpMm: Infinity, maxHairToHeadMm: Infinity };
  }
  const cap = cc.capture(), B = cap.body, H = cap.hair, tris = cc.data.bodyTris;
  // Filter body triangles to the y-band reaching within 12 cm of the hair (mathematically identical for +X winding & closest point, ~8x faster)
  let minHY = Infinity;
  for (let i = 1; i < H.length; i += 3) if (H[i] < minHY) minHY = H[i];
  const yCut = minHY - 0.12, sub = [];
  for (let t = 0; t < tris.length; t += 3) {
    const a = tris[t], b = tris[t + 1], c = tris[t + 2];
    if (B[a * 3 + 1] >= yCut || B[b * 3 + 1] >= yCut || B[c * 3 + 1] >= yCut) sub.push(a, b, c);
  }
  const subTris = Uint32Array.from(sub);
  const q = new TriMeshQuery(B, subTris, 0.015, computeVertexNormals(B, subTris)), wind = new WindingX(B, subTris);
  const nv = H.length / 3, idx = h.index, roots = h.rootMask;
  let maxPen = 0, penVerts = 0, penCentres = 0, maxRoot = 0, maxDist = 0, area = 0;
  for (let v = 0; v < nv; v++) {
    const x = H[v * 3], y = H[v * 3 + 1], z = H[v * 3 + 2];
    const hit = q.closest(x, y, z, 0.25);
    const dist = hit ? q.dist : 0.25;
    if (hit && dist < 0.10 && wind.count(x, y, z) >= 1) {
      penVerts++;
      if (dist > maxPen) maxPen = dist;
    } else {
      if (dist > maxDist) maxDist = dist;
      if (roots && roots[v] && dist > maxRoot) maxRoot = dist;
    }
  }
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    const ux = H[b] - H[a], uy = H[b + 1] - H[a + 1], uz = H[b + 2] - H[a + 2];
    const vx = H[c] - H[a], vy = H[c + 1] - H[a + 1], vz = H[c + 2] - H[a + 2];
    area += 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    const cx = (H[a] + H[b] + H[c]) / 3, cy = (H[a + 1] + H[b + 1] + H[c + 1]) / 3, cz = (H[a + 2] + H[b + 2] + H[c + 2]) / 3;
    if (q.closest(cx, cy, cz, 0.15) && wind.count(cx, cy, cz) >= 1) {
      penCentres++;
      if (q.dist > maxPen) maxPen = q.dist;
    }
  }
  return {
    vertices: nv, areaM2: area, maxPenetrationMm: maxPen * 1000,
    penetratingVertices: penVerts, penetratingCentres: penCentres,
    maxRootToScalpMm: maxRoot * 1000, maxHairToHeadMm: maxDist * 1000,
  };
}

/** Measure head-local displacement of hair vertices between rest pose and current walk pose. */
function hairHeadDriftMm(cc) {
  const h = cc.hair;
  if (!h || !h.positions || !h.positions.length) return Infinity;
  const hb = cc.data.boneIndex.mixamorigHead, J = cc.body.joints;
  const Jh = [J[hb * 3], J[hb * 3 + 1], J[hb * 3 + 2]];
  cc.character.updateMatrixWorld(true);
  const M = cc.bones[hb].matrixWorld.elements;
  const H = cc.capture().hair, R = h.positions, nv = R.length / 3;
  let worst = 0;
  for (let v = 0; v < nv; v++) {
    const dx = R[v * 3] - Jh[0], dy = R[v * 3 + 1] - Jh[1], dz = R[v * 3 + 2] - Jh[2];
    const ex = M[12] + M[0] * dx + M[4] * dy + M[8] * dz;
    const ey = M[13] + M[1] * dx + M[5] * dy + M[9] * dz;
    const ez = M[14] + M[2] * dx + M[6] * dy + M[10] * dz;
    const d = Math.hypot(H[v * 3] - ex, H[v * 3 + 1] - ey, H[v * 3 + 2] - ez);
    if (d > worst) worst = d;
  }
  return worst * 1000;
}

/** Measure mean luminance on the rendered crown (top of head) from a front-upper portrait view. */
function crownLuma(cc) {
  const d = cc.data, P = cc.body.positions;
  let maxY = -Infinity, sumZ = 0, nTop = 0;
  for (let v = 0; v < d.bodyVertexCount; v++) if (P[v * 3 + 1] > maxY) maxY = P[v * 3 + 1];
  for (let v = 0; v < d.bodyVertexCount; v++) if (P[v * 3 + 1] > maxY - 0.025) { sumZ += P[v * 3 + 2]; nTop++; }
  const cz = sumZ / (nTop || 1);
  const savedPos = cc.camera.position.clone(), savedUp = cc.camera.up.clone(), savedTgt = cc.controls.target.clone();
  cc.camera.up.set(0, 1, 0);
  cc.controls.target.set(0, maxY - 0.03, cz);
  cc.camera.position.set(0, maxY + 0.14, cz + 0.42);
  cc.camera.lookAt(cc.controls.target);
  cc.camera.updateMatrixWorld(true);
  cc.renderNow();
  const canvas = cc.renderer.domElement, gl = cc.renderer.getContext();
  const W = canvas.width, H = canvas.height, buf = new Uint8Array(W * H * 4);
  gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, buf);
  const v = cc.camera.position.clone().set(0, maxY - 0.005, cz + 0.02).project(cc.camera);
  const cx = (v.x * 0.5 + 0.5) * W, cy = (v.y * 0.5 + 0.5) * H;
  let sum = 0, cnt = 0;
  for (let dy = -16; dy <= 16; dy++) for (let dx = -24; dx <= 24; dx++) {
    const px = Math.max(0, Math.min(W - 1, Math.round(cx + dx)));
    const py = Math.max(0, Math.min(H - 1, Math.round(cy + dy)));
    const o = (py * W + px) * 4;
    sum += 0.2126 * buf[o] + 0.7152 * buf[o + 1] + 0.0722 * buf[o + 2];
    cnt++;
  }
  cc.camera.position.copy(savedPos); cc.camera.up.copy(savedUp); cc.controls.target.copy(savedTgt); cc.controls.update();
  return sum / (cnt || 1);
}

/**
 * D1 (builder's T11): generated hair across both genders at all 8 body slider corners + mid (18 bodies, rest)
 * and 4 gender-corner bodies at 8 walk phases, plus rendered crown visibility and JSON headless controls.
 */
export async function d1(cc) {
  if (!cc.hair || typeof cc.setHair !== 'function') {
    return { bodies: 0, minVertices: 0, minAreaM2: 0, maxPenetrationMm: 0, penetratingSamples: 0, maxRootToScalpMm: Infinity, maxHairToHeadMm: Infinity, maxHeadDriftMm: Infinity, minCrownDeltaLuma: 0, jsonNullVertices: -1, jsonLengthDiffMm: 0 };
  }
  const bodies = [];
  for (const gender of [0, 1]) {
    bodies.push({ gender, height: 0, shoulders: 0, waist: 0 });
    for (const height of [-1, 1]) for (const shoulders of [-1, 1]) for (const waist of [-1, 1]) bodies.push({ gender, height, shoulders, waist });
  }
  const isWalkCorner = (s) => (s.height === -1 && s.shoulders === -1 && s.waist === -1) || (s.height === 1 && s.shoulders === 1 && s.waist === 1);
  let minVerts = Infinity, minArea = Infinity, maxPen = 0, penSamples = 0, maxRoot = 0, maxDist = 0, maxDrift = 0;
  const worstAt = {};
  const shirtVis = cc.shirtMesh.visible, trousVis = cc.trousersMesh.visible;
  cc.shirtMesh.visible = false; cc.trousersMesh.visible = false;
  let minCrownDelta = Infinity, jsonNullVerts = -1, jsonLengthDiffMm = 0;
  try {
    for (const sliders of bodies) {
      cc.setSliders(sliders);
      cc.setRestPose();
      const m = hairPoseMetrics(cc);
      minVerts = Math.min(minVerts, m.vertices);
      minArea = Math.min(minArea, m.areaM2);
      if (m.maxPenetrationMm > maxPen) { maxPen = m.maxPenetrationMm; worstAt.pen = { sliders, pose: 'rest' }; }
      penSamples += m.penetratingVertices + m.penetratingCentres;
      if (m.maxRootToScalpMm > maxRoot) { maxRoot = m.maxRootToScalpMm; worstAt.root = { sliders, pose: 'rest' }; }
      if (m.maxHairToHeadMm > maxDist) { maxDist = m.maxHairToHeadMm; worstAt.dist = { sliders, pose: 'rest' }; }
      if (isWalkCorner(sliders)) {
        for (let k = 0; k < 8; k++) {
          const phase = (k + 0.5) / 8;
          cc.setTime(cc.clipData.duration * phase);
          const mw = hairPoseMetrics(cc);
          const drift = hairHeadDriftMm(cc);
          if (mw.maxPenetrationMm > maxPen) { maxPen = mw.maxPenetrationMm; worstAt.pen = { sliders, phase }; }
          penSamples += mw.penetratingVertices + mw.penetratingCentres;
          if (mw.maxRootToScalpMm > maxRoot) { maxRoot = mw.maxRootToScalpMm; worstAt.root = { sliders, phase }; }
          if (mw.maxHairToHeadMm > maxDist) { maxDist = mw.maxHairToHeadMm; worstAt.dist = { sliders, phase }; }
          if (drift > maxDrift) { maxDrift = drift; worstAt.drift = { sliders, phase }; }
        }
      }
    }
    // Crown visibility vs bald on both genders
    const savedHair = cc.state.hair ? { ...cc.state.hair } : null;
    for (const gender of [0, 1]) {
      cc.setSliders({ gender, height: 0, shoulders: 0, waist: 0 });
      cc.setRestPose();
      cc.setHair(savedHair);
      const lHair = crownLuma(cc);
      cc.setHair(null);
      const lBald = crownLuma(cc);
      minCrownDelta = Math.min(minCrownDelta, lBald - lHair);
    }
    // JSON headless control check: null -> 0 verts, custom length -> measurable geometry change
    const doc = cc.toJSON();
    doc.hair = null;
    await cc.loadJSON(doc);
    jsonNullVerts = cc.hair ? cc.hair.positions.length / 3 : 0;
    doc.hair = { style: 'short-layered', length: 0.5, volume: 0.5, color: '#3a271c' };
    await cc.loadJSON(doc);
    const pShort = cc.hair.positions.slice();
    doc.hair = { style: 'short-layered', length: 0.85, volume: 0.7, color: '#3a271c' };
    await cc.loadJSON(doc);
    const pLong = cc.hair.positions;
    if (pShort.length === pLong.length) {
      for (let i = 0; i < pShort.length; i += 3) {
        jsonLengthDiffMm = Math.max(jsonLengthDiffMm, Math.hypot(pLong[i] - pShort[i], pLong[i + 1] - pShort[i + 1], pLong[i + 2] - pShort[i + 2]) * 1000);
      }
    } else {
      jsonLengthDiffMm = 999;
    }
    cc.setHair(savedHair);
  } finally {
    cc.shirtMesh.visible = shirtVis; cc.trousersMesh.visible = trousVis;
    cc.setSliders({ height: 0, shoulders: 0, waist: 0, gender: 0.5 });
    await cc.whenIdle();
  }
  return {
    bodies: bodies.length, minVertices: minVerts, minAreaM2: minArea,
    maxPenetrationMm: maxPen, penetratingSamples: penSamples,
    maxRootToScalpMm: maxRoot, maxHairToHeadMm: maxDist, maxHeadDriftMm: maxDrift,
    minCrownDeltaLuma: minCrownDelta, jsonNullVertices: jsonNullVerts, jsonLengthDiffMm, worstAt,
  };
}

// ------------------------------------------------------------------------------------------------ D2: face sliders (iteration 34; T12 on the builder's branch)
/**
 * D2 (builder's T12): three measured face controls (jawWidth, noseLength, eyeSpacing) with T2-style identity limits:
 *  - body sliders keep morphed face rigid (<= 0.5 mm) even at non-zero face-slider corners
 *  - face sliders keep non-head body vertices rigid (<= 0.5 mm)
 *  - each control moves its measured anatomical dimension monotonically on both genders with <= 0.5 mm cross-talk
 *  - eyes stay symmetrical and pass the E1 rendered-pixel checks at face corners
 *  - hair maintains 0.0 mm skin penetration at face corners
 *  - JSON round-trip with non-zero face sliders and legacy default=0
 */
export async function d2(cc, faceVertices) {
  const d = cc.data;
  const hasFaceSliders = ['jawWidth', 'noseLength', 'eyeSpacing'].every((k) => k in cc.state.sliders);
  const measureNow = () => {
    const m = cc.body.measurements || {};
    return {
      jaw: Number.isFinite(m.jawWidthMm) ? m.jawWidthMm : null,
      nose: Number.isFinite(m.noseLengthMm) ? m.noseLengthMm : null,
      eye: Number.isFinite(m.eyeSpacingMm) ? m.eyeSpacingMm : null,
    };
  };
  if (!hasFaceSliders || measureNow().jaw === null || measureNow().nose === null || measureNow().eye === null) {
    return {
      hasFaceSliders,
      maxBodyKeepsFaceMm: null, maxFaceKeepsBodyMm: null,
      minJawSpanMm: 0, minNoseSpanMm: 0, minEyeSpanMm: 0,
      monotonic: false, maxCrossTalkMm: null, maxEyeSymmetryMm: null,
      eyeCornerCases: 0, eyeCornerPass: false,
      hairCornerPenMm: null, hairCornerPenSamples: null, hairCornerMaxRootMm: null, hairCornerMaxDistMm: null,
      jsonMaxBodyDiffM: null, jsonMaxHairDiffM: null, jsonSlidersKept: false, legacyDefaultZero: false,
    };
  }

  const headBone = d.boneIndex.mixamorigHead, neckBone = d.boneIndex.mixamorigNeck;
  const nonHeadVerts = [];
  for (let v = 0; v < d.bodyVertexCount; v++) {
    let w = 0;
    for (let k = 0; k < 4; k++) {
      const bi = d.skinIndex[v * 4 + k];
      if (bi === headBone || bi === neckBone) w += d.skinWeight[v * 4 + k];
    }
    if (w < 0.001) nonHeadVerts.push(v);
  }
  const gL = d.meta.groups.find((g) => g.name === 'eye-l'), gR = d.meta.groups.find((g) => g.name === 'eye-r');
  const eyeMid = (g) => {
    const P = cc.body.positions;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = g.start; i < g.start + g.count; i++) {
      const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
    return [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2];
  };
  const faceLocal = () => {
    const P = cc.body.positions, J = cc.body.joints, out = new Float64Array(faceVertices.length * 3);
    for (let i = 0; i < faceVertices.length; i++) {
      for (let c = 0; c < 3; c++) out[i * 3 + c] = P[faceVertices[i] * 3 + c] - J[headBone * 3 + c];
    }
    return out;
  };
  const reset = () => cc.setSliders({ gender: 0.5, height: 0, shoulders: 0, waist: 0, jawWidth: 0, noseLength: 0, eyeSpacing: 0 });

  const shirtVis = cc.shirtMesh.visible, trousVis = cc.trousersMesh.visible;
  cc.shirtMesh.visible = false; cc.trousersMesh.visible = false;
  const savedHair = cc.state.hair ? { ...cc.state.hair } : null;

  let maxBodyKeepsFaceMm = 0, maxFaceKeepsBodyMm = 0, maxCrossTalkMm = 0, maxEyeSymmetryMm = 0;
  let minJawSpanMm = Infinity, minNoseSpanMm = Infinity, minEyeSpanMm = Infinity;
  let monotonic = true;
  const spans = {};
  const eyeWorst = {
    maxPupilLumaP50: 0, minPupilDarkFrac: 1, minIrisAbovePupil: Infinity,
    minScleraAboveIris: Infinity, minScleraLumaP75: Infinity, minScleraAbovePupil: Infinity,
    maxLrPupilDiff: 0, maxLrIrisDiff: 0,
  };
  let eyeCornerCases = 0;
  let hairCornerPenMm = 0, hairCornerPenSamples = 0, hairCornerMaxRootMm = 0, hairCornerMaxDistMm = 0;
  let jsonMaxBodyDiffM = Infinity, jsonMaxHairDiffM = Infinity, jsonSlidersKept = false, legacyDefaultZero = false;

  try {
    // Steps 1-3 inspect body geometry & measurements only; pause hair rebuilds until step 4.
    cc.setHair(null);
    // 1. Monotonicity, anatomical spans, and cross-talk across -1 -> -0.5 -> 0 -> +0.5 -> +1 on both genders
    const steps = [-1, -0.5, 0, 0.5, 1];
    const axisSpecs = [
      { key: 'jawWidth', field: 'jaw', others: ['nose', 'eye'] },
      { key: 'noseLength', field: 'nose', others: ['jaw', 'eye'] },
      { key: 'eyeSpacing', field: 'eye', others: ['jaw', 'nose'] },
    ];
    for (const gender of [0, 1]) {
      const gTag = gender === 0 ? 'female' : 'male';
      spans[gTag] = {};
      cc.setSliders({ gender, height: 0, shoulders: 0, waist: 0, jawWidth: 0, noseLength: 0, eyeSpacing: 0 });
      const baseM = measureNow();
      for (const ax of axisSpecs) {
        const vals = [];
        for (const s of steps) {
          cc.setSliders({ gender, height: 0, shoulders: 0, waist: 0, jawWidth: 0, noseLength: 0, eyeSpacing: 0, [ax.key]: s });
          const m = measureNow();
          vals.push(m[ax.field]);
          for (const ok of ax.others) maxCrossTalkMm = Math.max(maxCrossTalkMm, Math.abs(m[ok] - baseM[ok]));
        }
        for (let i = 1; i < vals.length; i++) if (!(vals[i] > vals[i - 1])) monotonic = false;
        const span = vals[vals.length - 1] - vals[0];
        spans[gTag][ax.key] = { valuesMm: vals.map((v) => +v.toFixed(3)), spanMm: +span.toFixed(3) };
        if (ax.key === 'jawWidth') minJawSpanMm = Math.min(minJawSpanMm, span);
        if (ax.key === 'noseLength') minNoseSpanMm = Math.min(minNoseSpanMm, span);
        if (ax.key === 'eyeSpacing') minEyeSpanMm = Math.min(minEyeSpanMm, span);
      }

      // 2. Non-head body invariance and left/right eye symmetry across all 8 face corners {-1, +1}^3
      cc.setSliders({ gender, height: 0, shoulders: 0, waist: 0, jawWidth: 0, noseLength: 0, eyeSpacing: 0 });
      const refBody = cc.body.positions.slice();
      for (const jawWidth of [-1, 1]) for (const noseLength of [-1, 1]) for (const eyeSpacing of [-1, 1]) {
        cc.setSliders({ gender, height: 0, shoulders: 0, waist: 0, jawWidth, noseLength, eyeSpacing });
        const P = cc.body.positions;
        for (let i = 0; i < nonHeadVerts.length; i++) {
          const v = nonHeadVerts[i] * 3;
          const dd = Math.hypot(P[v] - refBody[v], P[v + 1] - refBody[v + 1], P[v + 2] - refBody[v + 2]) * 1000;
          if (dd > maxFaceKeepsBodyMm) maxFaceKeepsBodyMm = dd;
        }
        const cL = eyeMid(gL), cR = eyeMid(gR);
        maxEyeSymmetryMm = Math.max(maxEyeSymmetryMm, Math.abs(cL[0] + cR[0]) * 1000, Math.abs(cL[1] - cR[1]) * 1000);
      }

      // 3. Body-slider face identity invariance (T2-style) at non-zero face corners
      for (const faceCorner of [{ jawWidth: -1, noseLength: -1, eyeSpacing: -1 }, { jawWidth: 1, noseLength: 1, eyeSpacing: 1 }]) {
        cc.setSliders({ gender, height: 0, shoulders: 0, waist: 0, ...faceCorner });
        const refFace = faceLocal();
        for (const height of [-1, 1]) for (const shoulders of [-1, 1]) for (const waist of [-1, 1]) {
          cc.setSliders({ gender, height, shoulders, waist, ...faceCorner });
          const cur = faceLocal();
          for (let i = 0; i < faceVertices.length; i++) {
            const dd = Math.hypot(cur[i * 3] - refFace[i * 3], cur[i * 3 + 1] - refFace[i * 3 + 1], cur[i * 3 + 2] - refFace[i * 3 + 2]) * 1000;
            if (dd > maxBodyKeepsFaceMm) maxBodyKeepsFaceMm = dd;
          }
        }
      }

      // 4. Rendered eye visibility (E1 metrics) at face extremes + hair clearance at combined face corners
      cc.setHair(savedHair);
      const eyeCorners = [
        { jawWidth: 0, noseLength: 0, eyeSpacing: -1 },
        { jawWidth: 0, noseLength: 0, eyeSpacing: 1 },
        { jawWidth: -1, noseLength: -1, eyeSpacing: -1 },
        { jawWidth: 1, noseLength: 1, eyeSpacing: 1 },
      ];
      for (const fc of eyeCorners) {
        cc.setSliders({ gender, height: 0, shoulders: 0, waist: 0, ...fc });
        cc.setRestPose();
        const em = eyeFrameMetrics(cc);
        eyeCornerCases++;
        eyeWorst.maxLrPupilDiff = Math.max(eyeWorst.maxLrPupilDiff, em.lrPupilDiff);
        eyeWorst.maxLrIrisDiff = Math.max(eyeWorst.maxLrIrisDiff, em.lrIrisDiff);
        for (const e of [em.eyeL, em.eyeR]) {
          eyeWorst.maxPupilLumaP50 = Math.max(eyeWorst.maxPupilLumaP50, e.pupilLumaP50);
          eyeWorst.minPupilDarkFrac = Math.min(eyeWorst.minPupilDarkFrac, e.pupilDarkFrac);
          eyeWorst.minIrisAbovePupil = Math.min(eyeWorst.minIrisAbovePupil, e.irisAbovePupil);
          eyeWorst.minScleraAboveIris = Math.min(eyeWorst.minScleraAboveIris, e.scleraAboveIris);
          eyeWorst.minScleraLumaP75 = Math.min(eyeWorst.minScleraLumaP75, e.scleraLumaP75);
          eyeWorst.minScleraAbovePupil = Math.min(eyeWorst.minScleraAbovePupil, e.scleraAbovePupil);
        }
        if (fc.jawWidth !== 0 && cc.hair) {
          const hm = hairPoseMetrics(cc);
          hairCornerPenMm = Math.max(hairCornerPenMm, hm.maxPenetrationMm);
          hairCornerPenSamples += hm.penetratingVertices + hm.penetratingCentres;
          hairCornerMaxRootMm = Math.max(hairCornerMaxRootMm, hm.maxRootToScalpMm);
          hairCornerMaxDistMm = Math.max(hairCornerMaxDistMm, hm.maxHairToHeadMm);
        }
      }
      // Restore null before next gender's steps 1-3
      cc.setHair(null);
    }

    // 5. Character JSON round-trip with non-zero face sliders + legacy omission default = 0
    cc.setHair(savedHair);
    const sample = { gender: 0.25, height: 0.4, shoulders: -0.3, waist: 0.2, jawWidth: 0.75, noseLength: -0.65, eyeSpacing: 0.85 };
    cc.setSliders(sample);
    await cc.whenIdle();
    const doc = cc.toJSON();
    const snapA = snapshot(cc, 0.37);
    reset();
    await cc.loadJSON(doc);
    const snapB = snapshot(cc, 0.37);
    const maxDiff = (a, b) => { if (a.length !== b.length) return Infinity; let mx = 0; for (let i = 0; i < a.length; i++) mx = Math.max(mx, Math.abs(a[i] - b[i])); return mx; };
    jsonMaxBodyDiffM = maxDiff(snapA.body, snapB.body);
    jsonMaxHairDiffM = maxDiff(snapA.hair || [], snapB.hair || []);
    jsonSlidersKept = Object.keys(sample).every((k) => Math.abs(cc.state.sliders[k] - sample[k]) < 1e-12);

    const legacyDoc = JSON.parse(JSON.stringify(doc));
    delete legacyDoc.body.sliders.jawWidth;
    delete legacyDoc.body.sliders.noseLength;
    delete legacyDoc.body.sliders.eyeSpacing;
    await cc.loadJSON(legacyDoc);
    legacyDefaultZero = cc.state.sliders.jawWidth === 0 && cc.state.sliders.noseLength === 0 && cc.state.sliders.eyeSpacing === 0;
  } finally {
    cc.shirtMesh.visible = shirtVis; cc.trousersMesh.visible = trousVis;
    cc.setHair(savedHair);
    reset();
    await cc.whenIdle();
  }
  return {
    hasFaceSliders,
    maxBodyKeepsFaceMm, maxFaceKeepsBodyMm,
    minJawSpanMm, minNoseSpanMm, minEyeSpanMm,
    monotonic, maxCrossTalkMm, maxEyeSymmetryMm,
    spans, eyeCornerCases, eyeWorst,
    hairCornerPenMm, hairCornerPenSamples, hairCornerMaxRootMm, hairCornerMaxDistMm,
    jsonMaxBodyDiffM, jsonMaxHairDiffM, jsonSlidersKept, legacyDefaultZero,
  };
}

// ------------------------------------------------------------------------------------------------ D3: appearance & lip anchoring (iteration 35; T13 on the builder's branch)
/** Sample mean RGB of the rendered iris annulus (both eyes averaged) from a close-up eye frame. */
function sampleIrisRgb(cc) {
  const d = cc.data, P = cc.body.positions;
  const gL = d.meta.groups.find((g) => g.name === 'eye-l'), gR = d.meta.groups.find((g) => g.name === 'eye-r');
  const box = (g) => {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = g.start; i < g.start + g.count; i++) {
      const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
    return { c: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], r: (x1 - x0 + y1 - y0 + z1 - z0) / 6 };
  };
  const savedPos = cc.camera.position.clone(), savedUp = cc.camera.up.clone(), savedTgt = cc.controls.target.clone();
  let sR = 0, sG = 0, sB = 0, cnt = 0;
  for (const g of [gL, gR]) {
    const { c, r } = box(g);
    const front = [c[0], c[1], c[2] + r];
    cc.camera.up.set(0, 1, 0);
    cc.controls.target.set(front[0], front[1], front[2]);
    cc.camera.position.set(front[0], front[1], front[2] + 0.14);
    cc.camera.lookAt(cc.controls.target);
    cc.camera.updateMatrixWorld(true);
    cc.renderNow();
    const canvas = cc.renderer.domElement, gl = cc.renderer.getContext();
    const W = canvas.width, H = canvas.height, buf = new Uint8Array(W * H * 4);
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    const proj = (p) => { const v = cc.camera.position.clone().set(p[0], p[1], p[2]).project(cc.camera); return [(v.x * 0.5 + 0.5) * W, (v.y * 0.5 + 0.5) * H]; };
    const [cx, cy] = proj(front);
    const [ex] = proj([c[0] + r * 0.475, c[1], c[2] + r * Math.sqrt(1 - 0.475 * 0.475)]);
    const irPx = Math.abs(ex - cx);
    const r0 = Math.max(2, Math.floor(irPx * 0.48)), r1 = Math.max(r0 + 1, Math.floor(irPx * 0.80));
    for (let dy = -r1; dy <= r1; dy++) for (let dx = -r1; dx <= r1; dx++) {
      const rr = Math.hypot(dx, dy);
      if (rr < r0 || rr > r1) continue;
      const px = Math.max(0, Math.min(W - 1, Math.round(cx + dx)));
      const py = Math.max(0, Math.min(H - 1, Math.round(cy + dy)));
      const o = (py * W + px) * 4;
      sR += buf[o]; sG += buf[o + 1]; sB += buf[o + 2]; cnt++;
    }
  }
  cc.camera.position.copy(savedPos); cc.camera.up.copy(savedUp); cc.controls.target.copy(savedTgt); cc.controls.update();
  return { r: sR / (cnt || 1), g: sG / (cnt || 1), b: sB / (cnt || 1), n: cnt };
}

/** Sample rendered forehead, philtrum (above upper lip), and lower lip patch chromaticity. */
function sampleLipPhiltrum(cc, gender) {
  const d = cc.data, P = cc.body.positions;
  const gL = d.meta.groups.find((g) => g.name === 'eye-l'), gR = d.meta.groups.find((g) => g.name === 'eye-r');
  const midOf = (g) => {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = g.start; i < g.start + g.count; i++) {
      const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
    return [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2];
  };
  const cL = midOf(gL), cR = midOf(gR);
  const mid = [(cL[0] + cR[0]) / 2, (cL[1] + cR[1]) / 2, (cL[2] + cR[2]) / 2];
  const savedPos = cc.camera.position.clone(), savedUp = cc.camera.up.clone(), savedTgt = cc.controls.target.clone();
  cc.camera.up.set(0, 1, 0);
  cc.controls.target.set(mid[0], mid[1] - 0.025, mid[2]);
  cc.camera.position.set(mid[0], mid[1] - 0.020, mid[2] + 0.36);
  cc.camera.lookAt(cc.controls.target);
  cc.camera.updateMatrixWorld(true);
  cc.renderNow();
  const canvas = cc.renderer.domElement, gl = cc.renderer.getContext();
  const W = canvas.width, H = canvas.height, buf = new Uint8Array(W * H * 4);
  gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, buf);
  const patch = (pt, hp = 6) => {
    const v = cc.camera.position.clone().set(pt[0], pt[1], pt[2]).project(cc.camera);
    const cx = (v.x * 0.5 + 0.5) * W, cy = (v.y * 0.5 + 0.5) * H;
    let sR = 0, sG = 0, sB = 0, n = 0;
    for (let dy = -hp; dy <= hp; dy++) for (let dx = -hp; dx <= hp; dx++) {
      const px = Math.max(0, Math.min(W - 1, Math.round(cx + dx)));
      const py = Math.max(0, Math.min(H - 1, Math.round(cy + dy)));
      const o = (py * W + px) * 4;
      sR += buf[o]; sG += buf[o + 1]; sB += buf[o + 2]; n++;
    }
    const r = sR / n, g = sG / n, b = sB / n, s = r + g + b || 1;
    return { r, g, b, rFrac: r / s };
  };
  const philDy = gender === 0 ? -0.052 : -0.056;
  const lipDy = gender === 0 ? -0.073 : -0.076;
  const forehead = patch([mid[0], mid[1] + 0.048, mid[2] + 0.018], 12);
  const philtrum = patch([mid[0], mid[1] + philDy, mid[2] + 0.032], 5);
  const lipLower = patch([mid[0], mid[1] + lipDy, mid[2] + 0.032], 5);
  // Find vertex-colour vertical centroid of lip redness along midline front face (mm relative to eye_mid)
  const col = cc.skinTopo ? cc.skinTopo.logicalColors : null;
  let wSum = 0, wySum = 0;
  if (col) {
    for (let v = 0; v < d.bodyVertexCount; v++) {
      const dx = P[v * 3] - mid[0], dy = P[v * 3 + 1] - mid[1], dz = P[v * 3 + 2] - mid[2];
      if (Math.abs(dx) < 0.012 && dy < -0.045 && dy > -0.088 && dz > 0.025) {
        const cr = col[v * 3], cg = col[v * 3 + 1], cb = col[v * 3 + 2];
        const red = Math.max(0, cr - 0.5 * (cg + cb) - 0.05);
        wSum += red; wySum += red * dy * 1000;
      }
    }
  }
  cc.camera.position.copy(savedPos); cc.camera.up.copy(savedUp); cc.controls.target.copy(savedTgt); cc.controls.update();
  return {
    foreheadR: forehead.rFrac, philtrumR: philtrum.rFrac, lipR: lipLower.rFrac,
    lipOverPhiltrum: lipLower.rFrac - philtrum.rFrac,
    philtrumLeak: philtrum.rFrac - forehead.rFrac,
    lipCentroidMm: wSum > 1e-6 ? wySum / wSum : null,
  };
}

/** Parse a binary GLB buffer and return its JSON chunk and raw BIN chunk. */
function parseGlb(ab) {
  const dv = new DataView(ab), u8 = new Uint8Array(ab);
  const jsonLen = dv.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(u8.subarray(20, 20 + jsonLen)));
  const binOff = 20 + jsonLen;
  const binLen = binOff + 8 <= u8.length ? dv.getUint32(binOff, true) : 0;
  const bin = u8.subarray(binOff + 8, binOff + 8 + binLen);
  return { json, bin };
}

/** D3 (builder's T13): JSON-driven skin & eye appearance, lip-to-philtrum anchoring across eyeSpacing, and GLB export. */
export async function d3(cc) {
  const hasAppearance = typeof cc.setSkin === 'function' && typeof cc.setEyes === 'function';
  const shirtVis = cc.shirtMesh.visible, trousVis = cc.trousersMesh.visible;
  cc.shirtMesh.visible = false; cc.trousersMesh.visible = false;
  const savedSkin = cc.state.skin ? { ...cc.state.skin } : null;
  const savedEyes = cc.state.eyes ? { ...cc.state.eyes } : null;
  const reset = () => {
    cc.setSliders({ gender: 0.5, height: 0, shoulders: 0, waist: 0, jawWidth: 0, noseLength: 0, eyeSpacing: 0 });
    if (hasAppearance) { cc.setSkin(savedSkin || {}); cc.setEyes(savedEyes || {}); }
  };
  let minLipOverPhiltrum = Infinity, maxPhiltrumLeak = 0, maxLipYShiftMm = 0, maxPhiltrumDrift = 0;
  const lipRows = [];
  const skinTones = {}, eyeColors = {};
  let skinLumaSpan = 0, skinMonotonic = false, minToneHfRms = 0, roughnessOk = false;
  let eyeBlueShift = 0, eyeGreenShift = 0, eyeContrastPass = false;
  let jsonRoundTripOk = false, legacyDefaultOk = false, glbSkinErr = Infinity, glbEyeBytesDiffer = false;
  try {
    // 1. Lip-to-philtrum anchoring across eyeSpacing in {-1, 0, +1} on both genders (measured even on HEAD)
    for (const gender of [0, 1]) {
      const ys = [], phs = [];
      for (const eyeSpacing of [-1, 0, 1]) {
        cc.setSliders({ gender, height: 0, shoulders: 0, waist: 0, jawWidth: 0, noseLength: 0, eyeSpacing });
        cc.setRestPose();
        const lp = sampleLipPhiltrum(cc, gender);
        lipRows.push({ gender, eyeSpacing, ...lp });
        minLipOverPhiltrum = Math.min(minLipOverPhiltrum, lp.lipOverPhiltrum);
        maxPhiltrumLeak = Math.max(maxPhiltrumLeak, Math.abs(lp.philtrumLeak));
        if (lp.lipCentroidMm !== null) ys.push(lp.lipCentroidMm);
        phs.push(lp.philtrumR);
      }
      if (ys.length >= 2) maxLipYShiftMm = Math.max(maxLipYShiftMm, Math.max(...ys) - Math.min(...ys));
      maxPhiltrumDrift = Math.max(maxPhiltrumDrift, Math.max(...phs) - Math.min(...phs));
    }

    if (hasAppearance) {
      // 2. Skin tone control via JSON (fair, default, deep)
      cc.setSliders({ gender: 0, height: 0, shoulders: 0, waist: 0, jawWidth: 0, noseLength: 0, eyeSpacing: 0 });
      minToneHfRms = Infinity;
      for (const [label, hex] of [['fair', '#f1ccb5'], ['default', '#d0a186'], ['deep', '#4d2e1e']]) {
        const doc = cc.toJSON();
        doc.skin = { color: hex, roughness: 0.72 };
        await cc.loadJSON(doc);
        cc.shirtMesh.visible = false; cc.trousersMesh.visible = false;
        cc.setRestPose();
        const sm = skinFrameMetrics(cc);
        skinTones[label] = { color: hex, luma: sm.foreheadLuma, hfRms: sm.hfRmsMin, lipRedShift: sm.lipRedShift };
        minToneHfRms = Math.min(minToneHfRms, sm.hfRmsMin);
      }
      skinMonotonic = skinTones.fair.luma > skinTones.default.luma && skinTones.default.luma > skinTones.deep.luma;
      skinLumaSpan = skinTones.fair.luma - skinTones.deep.luma;
      cc.setSkin({ roughness: 0.58 });
      const rMid = cc.skinMaterial ? cc.skinMaterial.roughness : -1;
      cc.setSkin({ roughness: 0.05 });
      const rLo = cc.skinMaterial ? cc.skinMaterial.roughness : -1;
      cc.setSkin({ roughness: 2.0 });
      const rHi = cc.skinMaterial ? cc.skinMaterial.roughness : -1;
      roughnessOk = Math.abs(rMid - 0.58) < 1e-6 && Math.abs(rLo - 0.35) < 1e-6 && Math.abs(rHi - 0.98) < 1e-6;
      cc.setSkin(savedSkin || {});

      // 3. Eye colour control via JSON (brown default, blue, green) + E1 contrast
      eyeContrastPass = true;
      for (const [label, hex] of [['brown', '#785231'], ['blue', '#356ea8'], ['green', '#467f4c']]) {
        const doc = cc.toJSON();
        doc.eyes = { color: hex };
        await cc.loadJSON(doc);
        cc.shirtMesh.visible = false; cc.trousersMesh.visible = false;
        cc.setRestPose();
        const rgb = sampleIrisRgb(cc);
        const em = eyeFrameMetrics(cc);
        const ok = em.lrPupilDiff <= 25 && em.lrIrisDiff <= 25 && [em.eyeL, em.eyeR].every((e) =>
          e.pupilLumaP50 <= 45 && e.pupilDarkFrac >= 0.7 && e.irisAbovePupil >= 25
          && e.scleraAboveIris >= 45 && e.scleraLumaP75 >= 150 && e.scleraAbovePupil >= 120);
        if (!ok) eyeContrastPass = false;
        eyeColors[label] = { color: hex, rgb, e1Ok: ok, pupilLuma: Math.max(em.eyeL.pupilLumaP50, em.eyeR.pupilLumaP50), irisAbovePupil: Math.min(em.eyeL.irisAbovePupil, em.eyeR.irisAbovePupil), scleraAboveIris: Math.min(em.eyeL.scleraAboveIris, em.eyeR.scleraAboveIris) };
      }
      eyeBlueShift = (eyeColors.blue.rgb.b - eyeColors.blue.rgb.r) - (eyeColors.brown.rgb.b - eyeColors.brown.rgb.r);
      eyeGreenShift = (eyeColors.green.rgb.g - eyeColors.green.rgb.r) - (eyeColors.brown.rgb.g - eyeColors.brown.rgb.r);

      // 4. JSON round-trip, legacy defaults, and GLB export verification
      const docDef = cc.toJSON();
      docDef.skin = { color: '#d0a186', roughness: 0.72 };
      docDef.eyes = { color: '#785231' };
      await cc.loadJSON(docDef);
      cc.shirtMesh.visible = true; cc.trousersMesh.visible = true;
      const glbDef = parseGlb(await cc.exportGLB());

      const docCustom = cc.toJSON();
      docCustom.skin = { color: '#6b422a', roughness: 0.62 };
      docCustom.eyes = { color: '#356ea8' };
      await cc.loadJSON(docCustom);
      const out = cc.toJSON();
      jsonRoundTripOk = out.skin && out.skin.color === '#6b422a' && Math.abs(out.skin.roughness - 0.62) < 1e-9
        && out.eyes && out.eyes.color === '#356ea8';
      const glbCust = parseGlb(await cc.exportGLB());
      const skinMat = (glbCust.json.materials || []).find((m) => m.name === 'skin');
      if (skinMat && skinMat.pbrMetallicRoughness && skinMat.pbrMetallicRoughness.baseColorFactor) {
        const srgbToLin = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
        const exp = [srgbToLin(0x6b / 255), srgbToLin(0x42 / 255), srgbToLin(0x2a / 255)];
        const got = skinMat.pbrMetallicRoughness.baseColorFactor;
        glbSkinErr = Math.max(Math.abs(got[0] - exp[0]), Math.abs(got[1] - exp[1]), Math.abs(got[2] - exp[2]));
      }
      const eyeImgBytes = (g) => {
        const m = (g.json.materials || []).find((x) => x.name === 'eye');
        const ti = m && m.pbrMetallicRoughness && m.pbrMetallicRoughness.baseColorTexture && m.pbrMetallicRoughness.baseColorTexture.index;
        const ii = ti !== undefined ? g.json.textures[ti].source : undefined;
        const bvi = ii !== undefined ? g.json.images[ii].bufferView : undefined;
        if (bvi === undefined) return null;
        const bv = g.json.bufferViews[bvi];
        return g.bin.subarray(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength);
      };
      const b0 = eyeImgBytes(glbDef), b1 = eyeImgBytes(glbCust);
      if (b0 && b1) {
        if (b0.length !== b1.length) glbEyeBytesDiffer = true;
        else for (let i = 0; i < b0.length; i++) if (b0[i] !== b1[i]) { glbEyeBytesDiffer = true; break; }
      }

      const legacy = JSON.parse(JSON.stringify(docCustom));
      delete legacy.skin; delete legacy.eyes;
      await cc.loadJSON(legacy);
      legacyDefaultOk = cc.state.skin.color === '#d0a186' && Math.abs(cc.state.skin.roughness - 0.72) < 1e-9 && cc.state.eyes.color === '#785231';
    }
  } finally {
    reset();
    cc.setTime(0);
    cc.shirtMesh.visible = shirtVis; cc.trousersMesh.visible = trousVis;
    await cc.whenIdle();
  }
  return {
    hasAppearance, skinMonotonic, skinLumaSpan,
    fairLuma: skinTones.fair ? skinTones.fair.luma : null,
    deepLuma: skinTones.deep ? skinTones.deep.luma : null,
    minToneHfRms, roughnessOk, skinTones,
    eyeBlueShift, eyeGreenShift, eyeContrastPass, eyeColors,
    minLipOverPhiltrum, maxPhiltrumLeak, maxLipYShiftMm, maxPhiltrumDrift, lipRows,
    jsonRoundTripOk, legacyDefaultOk, glbSkinErr, glbEyeBytesDiffer,
  };
}

// ------------------------------------------------------------------------------------------------ M1: motion clip audit
/** 6 slider-corner bodies across both sexes used by M1 (measure-only audit of all clips in the motion file). */
export const M1_BODIES = [
  { name: 'f-min',         gender: 0, height: -1, shoulders: -1, waist: -1 },
  { name: 'f-max',         gender: 0, height:  1, shoulders:  1, waist:  1 },
  { name: 'f-tall-narrow', gender: 0, height:  1, shoulders: -1, waist: -1 },
  { name: 'm-min',         gender: 1, height: -1, shoulders: -1, waist: -1 },
  { name: 'm-max',         gender: 1, height:  1, shoulders:  1, waist:  1 },
  { name: 'm-short-wide',  gender: 1, height: -1, shoulders:  1, waist:  1 },
];

/** True when key 0 and key nk-1 of the source clip match in world rotation (<= 4 deg) and height (< 2 cm). */
function isClipCyclic(clip) {
  const nk = clip.keyCount;
  if (nk < 2) return false;
  const wq = clip.world.wq, wp = clip.world.wp, nn = wq.length / (nk * 4);
  const cosLim = Math.cos(2 * Math.PI / 180);
  for (let i = 0; i < nn; i++) {
    const a = i * 4, b = ((nk - 1) * nn + i) * 4;
    if (Math.abs(wq[a] * wq[b] + wq[a + 1] * wq[b + 1] + wq[a + 2] * wq[b + 2] + wq[a + 3] * wq[b + 3]) < cosLim) return false;
    if (Math.abs(wp[((nk - 1) * nn + i) * 3 + 1] - wp[i * 3 + 1]) >= 0.02) return false;
  }
  return true;
}

/** Precomputed hand vertices and capped trunk+thighs topology for hand-through-torso/thigh detection. */
function makeHandTrunkProbe(data) {
  const nBody = data.bodyVertexCount, si = data.skinIndex, sw = data.skinWeight;
  const isHandL = data.bones.map((b) => b.name.startsWith('mixamorigLeftHand'));
  const isHandR = data.bones.map((b) => b.name.startsWith('mixamorigRightHand'));
  const hv = [], hs = [];
  for (let v = 0; v < nBody; v++) {
    let wl = 0, wr = 0;
    for (let k = 0; k < 4; k++) {
      if (isHandL[si[v * 4 + k]]) wl += sw[v * 4 + k];
      if (isHandR[si[v * 4 + k]]) wr += sw[v * 4 + k];
    }
    if (wl >= 0.5) { hv.push(v); hs.push(0); } else if (wr >= 0.5) { hv.push(v); hs.push(1); }
  }
  const boneReg = data.bones.map((b) => {
    const n = b.name.replace('mixamorig', '');
    if (/^(Hips|Spine|Spine1|Spine2|LeftShoulder|RightShoulder)$/.test(n)) return 0; // torso
    if (/^(Left|Right)UpLeg$/.test(n)) return 1;                                    // thigh
    return 2;                                                                       // head/neck/shin/foot
  });
  const vReg = new Uint8Array(nBody);
  for (let v = 0; v < nBody; v++) {
    const w = [0, 0, 0];
    for (let k = 0; k < 4; k++) w[boneReg[si[v * 4 + k]]] += sw[v * 4 + k];
    vReg[v] = w[0] >= w[1] && w[0] >= w[2] ? 0 : (w[1] >= w[2] ? 1 : 2);
  }
  const trunkTris = data.trunkTris, nt = trunkTris.length / 3;
  const triReg = new Uint8Array(nt);
  for (let t = 0; t < nt; t++) {
    const a = vReg[trunkTris[t * 3]], b = vReg[trunkTris[t * 3 + 1]], c = vReg[trunkTris[t * 3 + 2]];
    triReg[t] = (a === b || a === c) ? a : (b === c ? b : a);
  }
  const caps = capOpenings(trunkTris, nBody);
  const closedTris = new Uint32Array(trunkTris.length + caps.tris.length);
  closedTris.set(trunkTris);
  closedTris.set(caps.tris, trunkTris.length);
  return { handVerts: Uint32Array.from(hv), handSide: Uint8Array.from(hs), caps, closedTris, triReg, closedBuf: new Float32Array((nBody + caps.loops.length) * 3) };
}

/** Measure hand vertices inside the capped trunk/thighs surface in a posed body buffer. */
function handTrunkFrame(bodyBuf, data, probe) {
  const nBody = data.bodyVertexCount;
  probe.closedBuf.set(bodyBuf.subarray(0, nBody * 3));
  capCentres(probe.closedBuf, nBody, probe.caps.loops);
  const wind = new WindingX(probe.closedBuf, probe.closedTris, 0.015);
  let qTrunk = null, torsoMm = 0, thighMm = 0, otherMm = 0, verts = 0, torsoVerts = 0, thighVerts = 0;
  const hv = probe.handVerts;
  for (let i = 0; i < hv.length; i++) {
    const o = hv[i] * 3, x = bodyBuf[o], y = bodyBuf[o + 1], z = bodyBuf[o + 2];
    if (wind.count(x, y, z) < 1) continue;
    if (!qTrunk) qTrunk = new TriMeshQuery(bodyBuf, data.trunkTris, 0.015);
    const dMm = qTrunk.closest(x, y, z, 0.5) ? qTrunk.dist * 1000 : 0;
    const reg = probe.triReg[qTrunk.tri];
    if (reg === 0) { torsoVerts++; verts++; if (dMm > torsoMm) torsoMm = dMm; }
    else if (reg === 1) { thighVerts++; verts++; if (dMm > thighMm) thighMm = dMm; }
    else { if (dMm > otherMm) otherMm = dMm; }
  }
  return { penMm: Math.max(torsoMm, thighMm), torsoMm, thighMm, otherMm, penVerts: verts, torsoVerts, thighVerts };
}

/** Measure one retargeted clip's feet (off-grid at (j+0.5)/4), slide, hips dip and posture on the current body. */
export function measureClipKinematics(cc, clip, cyclic = isClipCyclic(clip)) {
  const d = cc.data, ret = cc.retargeter, body = cc.body, bi = d.boneIndex, J = body.joints, P = body.positions;
  const nb = d.bones.length, nk = clip.keyCount, n = Math.max(1, nk - 1), D = clip.duration;
  const lq = new Float32Array(nb * 4), pal = new Float32Array(nb * 12), rp = [0, 0, 0];
  const fk = { wq: new Float64Array(nb * 4), wp: new Float64Array(nb * 3) };
  const posed = new Float32Array(d.bodyVertexCount * 3);
  const footAll = Uint32Array.from([...ret.feet[0].verts, ...ret.feet[1].verts]);
  const ballV = ballVertices(cc), soleV = ret.feet.map((f) => Array.from(f.verts));
  const flat = ret.sourceFootClearance(clip, true);
  // travel direction for in-place travelling loops
  const hs = ret.srcNode[ret.root], nn = ret.motion.nodeCount, swp = clip.world.wp;
  const dxD = swp[((nk - 1) * nn + hs) * 3] - swp[hs * 3], dzD = swp[((nk - 1) * nn + hs) * 3 + 2] - swp[hs * 3 + 2];
  const driftM = Math.hypot(dxD, dzD), v = clip.stats.travelSpeed || 0;
  const fwd = (clip.stats.looping && driftM > 1e-9) ? [dxD / driftM, dzD / driftM] : [0, 1];
  const poseAt = (t, skinFeet) => {
    samplePose(clip, Math.min(t, Math.max(0, D - 1e-7)), lq, rp);
    computePalette(d.parents, J, lq, rp, pal, fk);
    if (skinFeet) skinPointsAt(P, d.skinIndex, d.skinWeight, pal, posed, footAll);
  };
  // off-grid foot and slide sweep: (j + 0.5) / SLIDE_SUB per interval, disjoint from denseFeet's j / 4
  const ballPath = [[], []], touchPath = soleV.map((vs) => vs.map(() => []));
  let soleMin = Infinity, minFootHigh = -Infinity, width = 0;
  const lu = bi.mixamorigLeftUpLeg, ru = bi.mixamorigRightUpLeg, lf = bi.mixamorigLeftFoot, rf = bi.mixamorigRightFoot;
  const hipW = Math.hypot(J[lu * 3] - J[ru * 3], J[lu * 3 + 2] - J[ru * 3 + 2]);
  const sub = D > 0 ? SLIDE_SUB : 1;
  for (let k = 0; k < n; k++) {
    for (let j = 0; j < sub; j++) {
      const t = D > 0 ? clip.times[k] + (clip.times[k + 1] - clip.times[k]) * (j + 0.5) / sub : 0;
      poseAt(t, true);
      let frameLow = Infinity;
      for (let fi = 0; fi < 2; fi++) {
        const tb = ret.feet[fi].toeBone, tx = fk.wp[tb * 3], tz = fk.wp[tb * 3 + 2];
        const gp = [tx + fwd[0] * v * t, tz + fwd[1] * v * t];
        let bLow = Infinity;
        for (const vi of ballV[fi]) if (posed[vi * 3 + 1] < bLow) bLow = posed[vi * 3 + 1];
        ballPath[fi].push(bLow <= BALL_DOWN_M ? gp : null);
        const vs = soleV[fi];
        for (let s = 0; s < vs.length; s++) {
          const vi = vs[s], y = posed[vi * 3 + 1];
          if (y < soleMin) soleMin = y;
          if (y < frameLow) frameLow = y;
          touchPath[fi][s].push(y <= TOUCH_M ? [posed[vi * 3] + fwd[0] * v * t, posed[vi * 3 + 2] + fwd[1] * v * t] : null);
        }
      }
      if (frameLow > minFootHigh) minFootHigh = frameLow;
    }
  }
  const diameter = (pts) => {
    const m = pts.length;
    if (m < 2) return 0;
    let h = pts;
    if (m > 32) {
      // Andrew's monotone chain convex hull: exact 2D diameter is attained on hull vertices
      const s = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
      const lo = [], hi = [];
      for (const p of s) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
      for (let i = s.length - 1; i >= 0; i--) { const p = s[i]; while (hi.length >= 2 && cr(hi[hi.length - 2], hi[hi.length - 1], p) <= 0) hi.pop(); hi.push(p); }
      lo.pop(); hi.pop();
      h = lo.concat(hi);
    }
    let best2 = 0;
    for (let i = 0; i < h.length; i++) for (let j = i + 1; j < h.length; j++) {
      const dx = h[i][0] - h[j][0], dz = h[i][1] - h[j][1], d2 = dx * dx + dz * dz;
      if (d2 > best2) best2 = d2;
    }
    return Math.sqrt(best2);
  };
  const spread = (paths) => {
    let slide = 0, stretches = 0;
    const flush = (cur) => { if (!cur.length) return; stretches++; const d = diameter(cur); if (d > slide) slide = d; cur.length = 0; };
    for (const tp of paths) {
      const N = tp.length, cur = [];
      if (cyclic) {
        let start = 0;
        while (start < N && tp[start]) start++;
        if (start === N) start = 0;
        for (let i = 1; i <= N; i++) {
          const idx = (start + i) % N, wrap = start + i >= N ? 1 : 0;
          if (tp[idx]) cur.push([tp[idx][0] + wrap * fwd[0] * v * D, tp[idx][1] + wrap * fwd[1] * v * D]); else flush(cur);
        }
        flush(cur);
      } else {
        for (let i = 0; i < N; i++) { if (tp[i]) cur.push(tp[i]); else flush(cur); }
        flush(cur);
      }
    }
    return { slide, stretches };
  };
  const bRes = spread(ballPath), tRes = spread(touchPath.flat());
  // key sweep: hips path, contact-key sole error, posture, stance width, yaw
  const nKey = cyclic ? n : nk;
  const hy = new Float64Array(nKey);
  const standHips = J[ret.root * 3 + 1], neck = bi.mixamorigNeck, ll = bi.mixamorigLeftLeg, rl = bi.mixamorigRightLeg;
  const wp = (b) => [fk.wp[b * 3], fk.wp[b * 3 + 1], fk.wp[b * 3 + 2]];
  const ang = (a, b, c) => {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - b[0], vy = c[1] - b[1], vz = c[2] - b[2];
    const den = (Math.hypot(ux, uy, uz) * Math.hypot(vx, vy, vz)) || 1;
    return Math.acos(Math.min(1, Math.max(-1, (ux * vx + uy * vy + uz * vz) / den))) * 180 / Math.PI;
  };
  let contactErr = 0, contactN = 0, hipsPctMin = Infinity, hipsPctMax = -Infinity;
  let leanMin = Infinity, leanMax = -Infinity, leanSum = 0, tiltMax = 0;
  let strKneeMin = Infinity, kneeSum = 0, kneeMax = 0;
  let yawSin = 0, yawCos = 0;
  const yaws = new Float64Array(nKey);
  for (let k = 0; k < nKey; k++) {
    const t = k === nk - 1 ? Math.max(0, D - 1e-7) : clip.times[k];
    const anyContact = flat[0][k] <= 0.010 || flat[1][k] <= 0.010;
    poseAt(t, anyContact);
    const h = wp(ret.root), nkP = wp(neck);
    hy[k] = h[1];
    const pct = 100 * h[1] / standHips;
    if (pct < hipsPctMin) hipsPctMin = pct;
    if (pct > hipsPctMax) hipsPctMax = pct;
    // hips world +Z projected to XZ (column 2 of hips palette)
    const mo = ret.root * 12, hfx = pal[mo + 2], hfz = pal[mo + 10], hfl = Math.hypot(hfx, hfz) || 1;
    const fx = hfx / hfl, fz = hfz / hfl;
    const yaw = Math.atan2(fx, fz);
    yaws[k] = yaw; yawSin += Math.sin(yaw); yawCos += Math.cos(yaw);
    const tdx = nkP[0] - h[0], tdy = nkP[1] - h[1], tdz = nkP[2] - h[2];
    const lean = Math.atan2(tdx * fx + tdz * fz, tdy) * 180 / Math.PI;
    const tilt = Math.atan2(Math.hypot(tdx, tdz), tdy) * 180 / Math.PI;
    if (lean < leanMin) leanMin = lean;
    if (lean > leanMax) leanMax = lean;
    leanSum += lean / nKey;
    if (tilt > tiltMax) tiltMax = tilt;
    const kl = ang(wp(lu), wp(ll), wp(lf)), kr = ang(wp(ru), wp(rl), wp(rf));
    if (Math.min(kl, kr) < strKneeMin) strKneeMin = Math.min(kl, kr);
    kneeSum += (kl + kr) / 2 / nKey;
    if (kl > kneeMax) kneeMax = kl;
    if (kr > kneeMax) kneeMax = kr;
    // sideways ankle spread perpendicular to travel forward (or +Z when stationary)
    const lx = -fwd[1], lz = fwd[0];
    width = Math.max(width, Math.abs((fk.wp[lf * 3] - fk.wp[rf * 3]) * lx + (fk.wp[lf * 3 + 2] - fk.wp[rf * 3 + 2]) * lz));
    if (anyContact) for (let fi = 0; fi < 2; fi++) {
      if (flat[fi][k] > 0.010) continue;
      let low = Infinity;
      for (const vi of ret.feet[fi].verts) if (posed[vi * 3 + 1] < low) low = posed[vi * 3 + 1];
      contactN++;
      if (Math.abs(low) > contactErr) contactErr = Math.abs(low);
    }
  }
  const meanYaw = Math.atan2(yawSin, yawCos);
  let yLo = Infinity, yHi = -Infinity;
  for (let k = 0; k < nKey; k++) {
    let dy = yaws[k] - meanYaw;
    while (dy > Math.PI) dy -= 2 * Math.PI;
    while (dy < -Math.PI) dy += 2 * Math.PI;
    if (dy < yLo) yLo = dy;
    if (dy > yHi) yHi = dy;
  }
  let hLo = Infinity, hHi = -Infinity, acc = 0;
  const dt = D > 0 ? D / n : 1;
  for (let k = 0; k < nKey; k++) {
    if (hy[k] < hLo) hLo = hy[k];
    if (hy[k] > hHi) hHi = hy[k];
    if (D > 0 && (cyclic || (k > 0 && k < nKey - 1))) {
      const a = Math.abs(hy[(k + nKey - 1) % nKey] - 2 * hy[k] + hy[(k + 1) % nKey]) / (dt * dt);
      if (a > acc) acc = a;
    }
  }
  return {
    soleUnderGroundMm: Math.max(0, -soleMin * 1000), soleMinMm: soleMin * 1000, minFootHighMm: minFootHigh * 1000,
    contactSamples: contactN, contactErrMm: contactErr * 1000,
    ballSlideMm: bRes.slide * 1000, touchSlideMm: tRes.slide * 1000, plantedStretches: bRes.stretches,
    hipsDipCm: (hHi - hLo) * 100, hipsAccelMax: acc, hipsPctMin, hipsPctMax,
    leanDegMin: leanMin, leanDegMax: leanMax, leanDegMean: leanSum, tiltDegMax: tiltMax,
    straighterKneeDegMin: strKneeMin, kneeDegMean: kneeSum, kneeDegMax: kneeMax,
    stanceRatio: hipW > 1e-9 ? width / hipW : 0, yawSpanDeg: (yHi - yLo) * 180 / Math.PI,
    ankleOutOfReachMm: clip.stats.posture ? clip.stats.posture.maxAnkleErrorM * 1000 : 0,
    driftM, travelSpeed: v, armAbductionMaxDeg: Math.max(...clip.stats.armAbductionDeg),
  };
}

/** Measure cloth (shirt, trousers, layer) and hands-through-torso/thighs for one clip on `phases` off-grid times. */
export function measureClipClothAndHands(cc, clip, phases = 12, probe = null) {
  const d = cc.data, body = cc.body, nb = d.bones.length, nBody = d.bodyVertexCount, D = clip.duration;
  const sh = cc.fit.last, tr = cc.fit.garments.trousers;
  const exS = sh ? exemptVertices(sh) : null, exT = tr ? exemptVertices(tr) : null;
  const pr = probe || makeHandTrunkProbe(d);
  const lq = new Float32Array(nb * 4), pal = new Float32Array(nb * 12), rp = [0, 0, 0];
  const fk = { wq: new Float64Array(nb * 4), wp: new Float64Array(nb * 3) };
  const bodyBuf = new Float32Array(nBody * 3);
  const shirtBuf = sh ? new Float32Array(sh.positions.length) : new Float32Array(0);
  const trousBuf = tr ? new Float32Array(tr.positions.length) : new Float32Array(0);
  const r = {
    phases, lowestBodyMm: Infinity,
    shirtPenMm: 0, shirtPenPct: 0, shirtDistMm: 0,
    trousersPenMm: 0, trousersPenPct: 0, trousersDistMm: 0,
    layerInsideSamples: 0, layerCrossings: 0,
    handsPenMm: 0, handsTorsoMm: 0, handsThighMm: 0, handsOtherMm: 0, handsPenVerts: 0,
  };
  for (let k = 0; k < phases; k++) {
    const t = D > 0 ? D * (k + 0.37) / phases : 0;
    samplePose(clip, t, lq, rp);
    computePalette(d.parents, body.joints, lq, rp, pal, fk);
    skinPoints(body.positions, d.skinIndex, d.skinWeight, pal, bodyBuf, nBody);
    for (let i = 1; i < bodyBuf.length; i += 3) if (bodyBuf[i] * 1000 < r.lowestBodyMm) r.lowestBodyMm = bodyBuf[i] * 1000;
    const q = new TriMeshQuery(bodyBuf, d.bodyTris, 0.015, computeVertexNormals(bodyBuf, d.bodyTris));
    const wind = new WindingX(bodyBuf, d.bodyTris);
    if (sh) skinPoints(sh.positions, sh.skinIndex, sh.skinWeight, pal, shirtBuf);
    if (tr) skinPoints(tr.positions, tr.skinIndex, tr.skinWeight, pal, trousBuf);
    const surface = { cap: { body: bodyBuf, shirt: shirtBuf, trousers: trousBuf }, q, wind };
    if (sh) {
      const sf = clothFrameMetrics(surface, 'shirt', sh, exS);
      if (sf.maxPenetrationMm > r.shirtPenMm) r.shirtPenMm = sf.maxPenetrationMm;
      if (sf.penetratingAreaPct > r.shirtPenPct) r.shirtPenPct = sf.penetratingAreaPct;
      if (sf.maxDistanceMm > r.shirtDistMm) r.shirtDistMm = sf.maxDistanceMm;
    }
    if (tr) {
      const tf = clothFrameMetrics(surface, 'trousers', tr, exT);
      if (tf.maxPenetrationMm > r.trousersPenMm) r.trousersPenMm = tf.maxPenetrationMm;
      if (tf.penetratingAreaPct > r.trousersPenPct) r.trousersPenPct = tf.penetratingAreaPct;
      if (tf.maxDistanceMm > r.trousersDistMm) r.trousersDistMm = tf.maxDistanceMm;
    }
    if (sh && tr) {
      const lf = layerFrameMetrics(cc, surface);
      if (lf.shirtInsideSamples > r.layerInsideSamples) r.layerInsideSamples = lf.shirtInsideSamples;
      if (lf.crossings > r.layerCrossings) r.layerCrossings = lf.crossings;
    }
    const hf = handTrunkFrame(bodyBuf, d, pr);
    if (hf.penMm > r.handsPenMm) r.handsPenMm = hf.penMm;
    if (hf.torsoMm > r.handsTorsoMm) r.handsTorsoMm = hf.torsoMm;
    if (hf.thighMm > r.handsThighMm) r.handsThighMm = hf.thighMm;
    if (hf.otherMm > r.handsOtherMm) r.handsOtherMm = hf.otherMm;
    if (hf.penVerts > r.handsPenVerts) r.handsPenVerts = hf.penVerts;
  }
  return r;
}

/**
 * M1 (measure-only, iteration 61): retarget every clip in the motion file onto M1_BODIES (6 slider corners,
 * both sexes) wearing the default outfit (fitted as the app currently does) and report per-clip grounding,
 * planted foot slide (off-grid), hips dip / posture, cloth penetration & distance, and hands through torso/thighs.
 */
export async function m1(cc, clothPhases = 12, clipNames = null) {
  const names = clipNames || Object.keys(cc.motion.clips);
  const d = cc.data, ret = cc.retargeter, probe = makeHandTrunkProbe(d);
  const clipCache = new Map();
  const cyclicMap = {};
  const perBodyClip = [];
  let mixerDiffMm = 0;
  for (let bi = 0; bi < M1_BODIES.length; bi++) {
    const b = M1_BODIES[bi];
    cc.setSliders({ gender: b.gender, height: b.height, shoulders: b.shoulders, waist: b.waist });
    await cc.whenIdle();
    if (cc.fit.error) throw new Error(`M1 fit failed on ${b.name}: ${cc.fit.error}`);
    if (bi === 0 && cc.clipData) {
      // verify samplePose + computePalette matches THREE.AnimationMixer on an off-grid walk time
      const tChk = cc.clipData.duration * 0.37 / clothPhases;
      cc.setTime(tChk + 0.05);
      cc.setTime(tChk);
      const cap = cc.capture().body;
      const nb = d.bones.length, lq = new Float32Array(nb * 4), pal = new Float32Array(nb * 12), rp = [0, 0, 0];
      samplePose(cc.clipData, tChk, lq, rp);
      computePalette(d.parents, cc.body.joints, lq, rp, pal);
      const buf = skinPoints(cc.body.positions, d.skinIndex, d.skinWeight, pal, new Float32Array(d.bodyVertexCount * 3), d.bodyVertexCount);
      for (let i = 0; i < buf.length; i += 3) {
        const dd = Math.hypot(buf[i] - cap[i], buf[i + 1] - cap[i + 1], buf[i + 2] - cap[i + 2]) * 1000;
        if (dd > mixerDiffMm) mixerDiffMm = dd;
      }
    }
    for (const name of names) {
      let clip = clipCache.get(name);
      if (!clip) { clip = ret.createClip(name, cc.body); clipCache.set(name, clip); cyclicMap[name] = isClipCyclic(clip); }
      else ret.update(clip, cc.body);
      const kin = measureClipKinematics(cc, clip, cyclicMap[name]);
      const ch = measureClipClothAndHands(cc, clip, clothPhases, probe);
      perBodyClip.push({ body: b.name, sliders: { gender: b.gender, height: b.height, shoulders: b.shoulders, waist: b.waist }, clip: name, keys: clip.keyCount, durationS: clip.duration, cyclic: cyclicMap[name], loopingFlag: clip.stats.looping, ...kin, ...ch });
    }
  }
  cc.setSliders({ height: 0, shoulders: 0, waist: 0, gender: 0.5 });
  await cc.whenIdle();
  const MAX_KEYS = ['soleUnderGroundMm', 'minFootHighMm', 'contactErrMm', 'ballSlideMm', 'touchSlideMm', 'hipsDipCm', 'hipsAccelMax', 'hipsPctMax', 'leanDegMax', 'leanDegMean', 'tiltDegMax', 'straighterKneeDegMin', 'kneeDegMean', 'kneeDegMax', 'stanceRatio', 'yawSpanDeg', 'ankleOutOfReachMm', 'driftM', 'travelSpeed', 'armAbductionMaxDeg', 'shirtPenMm', 'shirtPenPct', 'shirtDistMm', 'trousersPenMm', 'trousersPenPct', 'trousersDistMm', 'layerInsideSamples', 'layerCrossings', 'handsPenMm', 'handsTorsoMm', 'handsThighMm', 'handsOtherMm', 'handsPenVerts'];
  const MIN_KEYS = ['soleMinMm', 'lowestBodyMm', 'hipsPctMin', 'leanDegMin', 'plantedStretches', 'contactSamples'];
  const clips = names.map((name) => {
    const rows = perBodyClip.filter((r) => r.clip === name);
    const s = { clip: name, keys: rows[0].keys, durationS: rows[0].durationS, cyclic: rows[0].cyclic, loopingFlag: rows[0].loopingFlag, bodies: rows.length };
    for (const k of MAX_KEYS) { let v = -Infinity, at = null; for (const r of rows) if (r[k] > v) { v = r[k]; at = r.body; } s[k] = v; s[`${k}At`] = at; }
    for (const k of MIN_KEYS) { let v = Infinity, at = null; for (const r of rows) if (r[k] < v) { v = r[k]; at = r.body; } s[k] = v; s[`${k}At`] = at; }
    return s;
  });
  const allFinite = clips.every((c) => [...MAX_KEYS, ...MIN_KEYS].every((k) => Number.isFinite(c[k])));
  return { clipCount: names.length, bodies: M1_BODIES.length, clothPhases, footSamplesPerKey: SLIDE_SUB, footSampleOffset: 0.5, clothPhaseOffset: 0.37, mixerDiffMm, allFinite, clips, perBodyClip };
}

// ------------------------------------------------------------------------------------------------ M3: ready turn T3/T6
/**
 * M3 (iteration 63): verify `ready` (the standing turn clip) meets every T3 and T6 limit the walk meets,
 * across all 101 `walkBodies()` (which includes all 27 `combos()` at gender 0.5), sampled off-grid at
 * `(j + 0.5) / 4` per key interval, checking both local hips-forward lean and T6's world-Z lean (48 phases),
 * plus preserving chest (`Spine2`) yaw turn span.
 */
export async function m3(cc, phases = 48) {
  const d = cc.data, ret = cc.retargeter, body = cc.body, bi = d.boneIndex;
  const saved = { ...body.sliders };
  const clip = ret.createClip('ready', body);
  const nb = d.bones.length, lq = new Float32Array(nb * 4), pal = new Float32Array(nb * 12), rp = [0, 0, 0];
  const fk = { wq: new Float64Array(nb * 4), wp: new Float64Array(nb * 3) };
  const list = walkBodies();
  const worst = {
    soleUnderGroundMm: 0, contactErrMm: 0, lowestPointErrMm: 0,
    ballSlideMm: 0, touchSlideMm: 0, hipsDipCm: 0, hipsAccelMax: 0,
    hipsPctMin: Infinity, hipsPctMax: -Infinity,
    leanDegMin: Infinity, leanDegMax: -Infinity, leanDegMeanMin: Infinity, leanDegMeanMax: -Infinity,
    worldZLeanDegMin: Infinity, worldZLeanDegMax: -Infinity, worldZLeanDegMeanMin: Infinity, worldZLeanDegMeanMax: -Infinity,
    straighterKneeDegMin: 0, kneeDegMean: 0, kneeDegMax: 0,
    stanceRatio: 0, ankleOutOfReachMm: 0,
    minPlantedStretches: Infinity, minContactSamples: Infinity, minChestYawSpanDeg: Infinity,
  };
  const at = {};
  const takeMax = (k, v, s) => { if (v > worst[k]) { worst[k] = v; at[k] = s; } };
  const takeMin = (k, v, s) => { if (v < worst[k]) { worst[k] = v; at[k] = s; } };
  const neck = bi.mixamorigNeck, spine2 = bi.mixamorigSpine2, n = clip.keyCount - 1;
  for (const s of list) {
    body.update(s);
    ret.update(clip, body);
    const r = measureClipKinematics(cc, clip, true);
    takeMax('soleUnderGroundMm', r.soleUnderGroundMm, s);
    takeMax('contactErrMm', r.contactErrMm, s);
    takeMax('lowestPointErrMm', Math.max(r.soleUnderGroundMm, Math.abs(r.minFootHighMm)), s);
    takeMax('ballSlideMm', r.ballSlideMm, s);
    takeMax('touchSlideMm', r.touchSlideMm, s);
    takeMax('hipsDipCm', r.hipsDipCm, s);
    takeMax('hipsAccelMax', r.hipsAccelMax, s);
    takeMin('hipsPctMin', r.hipsPctMin, s);
    takeMax('hipsPctMax', r.hipsPctMax, s);
    takeMin('leanDegMin', r.leanDegMin, s);
    takeMax('leanDegMax', r.leanDegMax, s);
    takeMin('leanDegMeanMin', r.leanDegMean, s);
    takeMax('leanDegMeanMax', r.leanDegMean, s);
    takeMax('straighterKneeDegMin', r.straighterKneeDegMin, s);
    takeMax('kneeDegMean', r.kneeDegMean, s);
    takeMax('kneeDegMax', r.kneeDegMax, s);
    takeMax('stanceRatio', r.stanceRatio, s);
    takeMax('ankleOutOfReachMm', r.ankleOutOfReachMm, s);
    takeMin('minPlantedStretches', r.plantedStretches, s);
    takeMin('minContactSamples', r.contactSamples, s);
    let zm = Infinity, zx = -Infinity, zs = 0;
    for (let k = 0; k < phases; k++) {
      samplePose(clip, clip.duration * k / phases, lq, rp);
      computePalette(d.parents, body.joints, lq, rp, pal, fk);
      const ho = ret.root * 3, no = neck * 3;
      const lz = Math.atan2(fk.wp[no + 2] - fk.wp[ho + 2], fk.wp[no + 1] - fk.wp[ho + 1]) * 180 / Math.PI;
      if (lz < zm) zm = lz;
      if (lz > zx) zx = lz;
      zs += lz / phases;
    }
    takeMin('worldZLeanDegMin', zm, s);
    takeMax('worldZLeanDegMax', zx, s);
    takeMin('worldZLeanDegMeanMin', zs, s);
    takeMax('worldZLeanDegMeanMax', zs, s);
    // chest yaw span on sampled keys (every 4th key) to verify turn is preserved
    let ys = 0, yc = 0;
    const cy = [];
    for (let k = 0; k < n; k += 4) {
      samplePose(clip, clip.times[k], lq, rp);
      computePalette(d.parents, body.joints, lq, rp, pal, fk);
      const o = spine2 * 12, y = Math.atan2(pal[o + 2], pal[o + 10]);
      cy.push(y); ys += Math.sin(y); yc += Math.cos(y);
    }
    const my = Math.atan2(ys, yc);
    let yLo = Infinity, yHi = -Infinity;
    for (const y of cy) {
      let dy = y - my;
      while (dy > Math.PI) dy -= 2 * Math.PI;
      while (dy < -Math.PI) dy += 2 * Math.PI;
      if (dy < yLo) yLo = dy;
      if (dy > yHi) yHi = dy;
    }
    takeMin('minChestYawSpanDeg', (yHi - yLo) * 180 / Math.PI, s);
  }
  body.update(saved);
  return { clip: 'ready', bodies: list.length, phases, footSamplesPerKey: SLIDE_SUB, footSampleOffset: 0.5, worst, worstAt: at };
}

// ------------------------------------------------------------------------------------------------ F1: face dimorphism & portrait baseline (iter 71)
export const F1_FACES = [
  { id: '01-f-neutral',  sliders: { gender: 0.0, jawWidth: 0,  noseLength: 0,  eyeSpacing: 0  }, skin: '#d0a186' },
  { id: '02-mid-neutral', sliders: { gender: 0.5, jawWidth: 0,  noseLength: 0,  eyeSpacing: 0  }, skin: '#d0a186' },
  { id: '03-m-neutral',  sliders: { gender: 1.0, jawWidth: 0,  noseLength: 0,  eyeSpacing: 0  }, skin: '#d0a186' },
  { id: '04-f-fair',     sliders: { gender: 0.0, jawWidth: 0,  noseLength: 0,  eyeSpacing: 0  }, skin: '#f1ccb5' },
  { id: '05-m-deep',     sliders: { gender: 1.0, jawWidth: 0,  noseLength: 0,  eyeSpacing: 0  }, skin: '#5c3824' },
  { id: '06-f-jaw-min',  sliders: { gender: 0.0, jawWidth: -1, noseLength: 0,  eyeSpacing: 0  }, skin: '#d0a186' },
  { id: '07-m-jaw-max',  sliders: { gender: 1.0, jawWidth: 1,  noseLength: 0,  eyeSpacing: 0  }, skin: '#d0a186' },
  { id: '08-f-nose-min', sliders: { gender: 0.0, jawWidth: 0,  noseLength: -1, eyeSpacing: 0  }, skin: '#f1ccb5' },
  { id: '09-m-nose-max', sliders: { gender: 1.0, jawWidth: 0,  noseLength: 1,  eyeSpacing: 0  }, skin: '#5c3824' },
  { id: '10-f-eye-max',  sliders: { gender: 0.0, jawWidth: 0,  noseLength: 0,  eyeSpacing: 1  }, skin: '#d0a186' },
  { id: '11-f-all-min',  sliders: { gender: 0.0, jawWidth: -1, noseLength: -1, eyeSpacing: -1 }, skin: '#5c3824' },
  { id: '12-m-all-max',  sliders: { gender: 1.0, jawWidth: 1,  noseLength: 1,  eyeSpacing: 1  }, skin: '#f1ccb5' },
];

/**
 * Measure mesh-derived facial dimorphism metrics and rendered brow contrast on the currently
 * configured character in rest pose (no hardcoded vertex IDs; everything recomputes from the mesh).
 */
export function faceDimorphismMetrics(cc) {
  const d = cc.data, P = cc.body.positions, N = cc.logicalNormals, nBody = d.bodyVertexCount;
  const gL = d.meta.groups.find((g) => g.name === 'eye-l'), gR = d.meta.groups.find((g) => g.name === 'eye-r');
  const eyeBox = (g) => {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = g.start; i < g.start + g.count; i++) {
      const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
    return { c: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], rz: (z1 - z0) / 2 };
  };
  const eL = eyeBox(gL), eR = eyeBox(gR);
  const mx = 0.5 * (eL.c[0] + eR.c[0]), my = 0.5 * (eL.c[1] + eR.c[1]), mz = 0.5 * (eL.c[2] + eR.c[2]);
  const eyeRz = 0.5 * (eL.rz + eR.rz);
  let crownY = -Infinity;
  for (let v = 0; v < nBody; v++) if (P[v * 3 + 1] > crownY) crownY = P[v * 3 + 1];
  const crownH = Math.max(0.08, crownY - my);
  const faceScale = crownH * 0.60;

  // Anterior midline sagittal profile (|x - mx| < 2.5 mm, nz > 0.35, z > mz + 5 mm), sorted top to bottom
  const ml = [];
  for (let v = 0; v < nBody; v++) {
    const dx = P[v * 3] - mx, dy = P[v * 3 + 1] - my, dz = P[v * 3 + 2] - mz;
    if (Math.abs(dx) < 0.0025 && N[v * 3 + 2] > 0.35 && dz > 0.005 && dy > -1.18 * crownH && dy < 0.62 * crownH) {
      ml.push({ y: dy, z: dz, ny: N[v * 3 + 1] });
    }
  }
  ml.sort((a, b) => b.y - a.y);

  // Brow ridge (glabella) and nasion on the midline (use measure.nasionRef for continuous nasionY,
  // avoiding discrete vertex jumps when gender shifts min-Z between adjacent midline vertices).
  let glb = null, nas = null;
  for (const p of ml) {
    if (p.y >= 0.10 * crownH && p.y <= 0.30 * crownH && (!glb || p.z > glb.z)) glb = p;
    if (p.y >= -0.02 * crownH && p.y <= 0.14 * crownH && (!nas || p.z < nas.z)) nas = p;
  }
  const interpZ = (yTarget) => {
    for (let i = 0; i < ml.length - 1; i++) {
      if (ml[i].y >= yTarget && ml[i + 1].y <= yTarget) {
        const t = (yTarget - ml[i].y) / ((ml[i + 1].y - ml[i].y) || -1e-9);
        return ml[i].z + t * (ml[i + 1].z - ml[i].z);
      }
    }
    return ml.length ? ml[0].z : 0;
  };
  let nasionY = nas ? nas.y : 0;
  const nasRef = d.meta.measure && d.meta.measure.nasionRef;
  if (nasRef && nasRef.length) {
    let sy = 0;
    for (const vi of nasRef) sy += P[vi * 3 + 1] - my;
    nasionY = sy / nasRef.length;
  }
  const fhZ = interpZ(0.40 * crownH);
  const browRidgeDepthMm = glb && nas ? (glb.z - nas.z) * 1000 : NaN;
  const browOverForeheadMm = glb ? (glb.z - fhZ) * 1000 : NaN;

  // Lateral supraorbital brow prominence ahead of eyeball cornea apex (mean of L and R)
  const sideBrowZ = (ec) => {
    let best = -Infinity;
    for (let v = 0; v < nBody; v++) {
      const dx = P[v * 3] - ec[0], dy = P[v * 3 + 1] - my, dz = P[v * 3 + 2] - mz;
      if (Math.abs(dx) < 0.012 && dy > 0.12 * crownH && dy < 0.30 * crownH && N[v * 3 + 2] > 0.25 && dz > best) best = dz;
    }
    return best;
  };
  const browLateralDepthMm = (0.5 * (sideBrowZ(eL.c) + sideBrowZ(eR.c)) - eyeRz) * 1000;

  // Mouth cleft & continuous interpolated lip vermilion height + protrusion along midline
  let upBot = -1, upBotNy = 0;
  for (let i = 0; i < ml.length; i++) {
    if (ml[i].y < -0.52 * crownH && ml[i].y > -0.72 * crownH && ml[i].ny < upBotNy) { upBotNy = ml[i].ny; upBot = i; }
  }
  let loTop = -1, loTopNy = 0;
  if (upBot >= 0) {
    for (let i = upBot + 1; i < ml.length; i++) {
      if (ml[i].y < ml[upBot].y - 0.014) break;
      if (ml[i].ny > loTopNy) { loTopNy = ml[i].ny; loTop = i; }
    }
  }
  const findCross = (start, step, target) => {
    for (let i = start; i + step >= 0 && i + step < ml.length; i += step) {
      const a = ml[i].ny, b = ml[i + step].ny;
      if ((a - target) * (b - target) <= 0 && a !== b) {
        const t = (target - a) / (b - a);
        return ml[i].y + t * (ml[i + step].y - ml[i].y);
      }
    }
    return NaN;
  };
  const cleftY = (upBot >= 0 && loTop >= 0) ? 0.5 * (ml[upBot].y + ml[loTop].y) : -0.635 * crownH;
  const upTopY = upBot >= 0 ? findCross(upBot, -1, 0.20) : NaN;
  const loBotY = loTop >= 0 ? findCross(loTop, 1, -0.45) : NaN;
  const lipFullnessMm = (upTopY - loBotY) * 1000;
  let upMaxZ = -Infinity, loMaxZ = -Infinity, phMinZ = Infinity, mlMinZ = Infinity;
  for (const p of ml) {
    if (p.y > cleftY && p.y <= upTopY + 0.002) upMaxZ = Math.max(upMaxZ, p.z);
    if (p.y < cleftY && p.y >= loBotY - 0.002) loMaxZ = Math.max(loMaxZ, p.z);
    if (p.y > upTopY && p.y < cleftY + 0.026) phMinZ = Math.min(phMinZ, p.z);
    if (p.y < loBotY && p.y > cleftY - 0.026) mlMinZ = Math.min(mlMinZ, p.z);
  }
  const lipProtrusionMm = (0.5 * (upMaxZ + loMaxZ) - 0.5 * (phMinZ + mlMinZ)) * 1000;

  // Chin bottom (menton): anterior head-bound midline lowest Y (excludes neck-blended submental fold)
  const hb = d.boneIndex.mixamorigHead;
  const headW = (v) => {
    let w = 0;
    for (let k = 0; k < 4; k++) if (d.skinIndex[v * 4 + k] === hb) w += d.skinWeight[v * 4 + k];
    return w;
  };
  let chinY = Infinity;
  for (let v = 0; v < nBody; v++) {
    if (headW(v) < 0.90) continue;
    const dx = P[v * 3] - mx, dy = P[v * 3 + 1] - my, dz = P[v * 3 + 2] - mz;
    if (Math.abs(dx) < 0.010 && dz > 0.005 && dy > -1.35 * crownH && dy < -0.75 * crownH && dy < chinY) chinY = dy;
  }

  // Continuous horizontal cross-section widths (excluding ears via z >= mz + zMinRel and neck via headW >= 0.85)
  const headOnlyTris = d._f1HeadTris || (() => {
    const out = [], t = d.bodyTris;
    for (let i = 0; i < t.length; i += 3) {
      if (headW(t[i]) >= 0.85 && headW(t[i + 1]) >= 0.85 && headW(t[i + 2]) >= 0.85) out.push(t[i], t[i + 1], t[i + 2]);
    }
    return (d._f1HeadTris = Uint32Array.from(out));
  })();
  const sliceWidthMm = (yWorld, zMinRel, zMaxRel) => {
    const pts = planeSection(P, headOnlyTris, [mx, yWorld, mz], [0, 1, 0], [1, 0, 0], [0, 0, 1]);
    let x0 = Infinity, x1 = -Infinity;
    for (let i = 0; i < pts.length; i += 2) {
      const px = pts[i], pz = pts[i + 1];
      if (pz >= zMinRel && pz <= zMaxRel) { if (px < x0) x0 = px; if (px > x1) x1 = px; }
    }
    return x1 > x0 ? (x1 - x0) * 1000 : NaN;
  };
  const faceWidthMm = Math.max(
    sliceWidthMm(my - 0.14 * crownH, -0.048, 0.030),
    sliceWidthMm(my - 0.22 * crownH, -0.048, 0.030),
    sliceWidthMm(my - 0.30 * crownH, -0.048, 0.030),
  );
  const bigonialWidthMm = sliceWidthMm(my - 0.78 * crownH, -0.055, 0.010);
  const lowerJawWidthMm = sliceWidthMm(my - 0.88 * crownH, -0.045, 0.025);
  const chinWidthMm = sliceWidthMm(my + chinY + 0.012, -0.008, 0.040);
  const faceHeightMm = (nasionY - chinY) * 1000;
  const upperFaceHeightMm = (0.18 * crownH - upTopY) * 1000;
  const faceWidthHeightRatio = faceWidthMm / faceHeightMm;
  const fwhrUpper = faceWidthMm / upperFaceHeightMm;
  const jawToFaceRatio = bigonialWidthMm / faceWidthMm;
  const lipHeightPctFace = (lipFullnessMm / faceHeightMm) * 100;

  // Nose alar width
  const m = cc.body.measurements || {};
  let noseTipZ = -Infinity, noseTipY = -0.35 * crownH;
  for (const p of ml) if (p.y < -0.15 * crownH && p.y > -0.50 * crownH && p.z > noseTipZ) { noseTipZ = p.z; noseTipY = p.y; }
  const noseWidthMm = sliceWidthMm(my + noseTipY - 0.002, noseTipZ - 0.022, noseTipZ + 0.010);

  // Eyebrow mesh geometric thickness (mean vertical span across central 20..80% of each brow; 0 if no brow mesh)
  let eyebrowThicknessMm = 0;
  if (cc.brows && cc.brows.positions && cc.brows.positions.length) {
    const BP = cc.brows.positions, nb = BP.length / 3;
    const sideThick = (sign) => {
      const xs = [];
      for (let i = 0; i < nb; i++) if ((BP[i * 3] - mx) * sign > 0.001) xs.push(i);
      if (xs.length < 4) return 0;
      let ax0 = Infinity, ax1 = -Infinity;
      for (const i of xs) { const a = Math.abs(BP[i * 3] - mx); if (a < ax0) ax0 = a; if (a > ax1) ax1 = a; }
      const span = ax1 - ax0;
      if (span < 0.005) return 0;
      const BINS = 6;
      const yLo = new Float64Array(BINS).fill(Infinity), yHi = new Float64Array(BINS).fill(-Infinity);
      for (const i of xs) {
        const u = (Math.abs(BP[i * 3] - mx) - ax0) / span;
        if (u < 0.2 || u > 0.8) continue;
        const b = Math.min(BINS - 1, Math.floor(((u - 0.2) / 0.6) * BINS));
        const y = BP[i * 3 + 1];
        if (y < yLo[b]) yLo[b] = y;
        if (y > yHi[b]) yHi[b] = y;
      }
      let sum = 0, cnt = 0;
      for (let b = 0; b < BINS; b++) if (yHi[b] > yLo[b]) { sum += (yHi[b] - yLo[b]) * 1000; cnt++; }
      return cnt ? sum / cnt : 0;
    };
    eyebrowThicknessMm = 0.5 * (sideThick(1) + sideThick(-1));
  }

  // Vertex-colour brow tint thickness on skin mesh (vertical span where luma < 0.90 of forehead tint)
  let browTintThicknessMm = 0;
  const col = cc.skinTopo ? cc.skinTopo.logicalColors : null;
  if (col) {
    let fhL = 0, fhN = 0;
    for (let v = 0; v < nBody; v++) {
      const dx = P[v * 3] - mx, dy = P[v * 3 + 1] - my, dz = P[v * 3 + 2] - mz;
      if (Math.abs(dx) < 0.025 && dy > 0.36 * crownH && dy < 0.50 * crownH && dz > 0.008) {
        fhL += 0.2126 * col[v * 3] + 0.7152 * col[v * 3 + 1] + 0.0722 * col[v * 3 + 2]; fhN++;
      }
    }
    const baseL = fhN ? fhL / fhN : 1.0;
    const tintSide = (ec) => {
      let y0 = Infinity, y1 = -Infinity;
      for (let v = 0; v < nBody; v++) {
        const dx = P[v * 3] - ec[0], dy = P[v * 3 + 1] - my, dz = P[v * 3 + 2] - mz;
        if (Math.abs(dx) < 0.012 && dy > 0.12 * crownH && dy < 0.34 * crownH && dz > 0.004 && N[v * 3 + 2] > 0.25) {
          const l = 0.2126 * col[v * 3] + 0.7152 * col[v * 3 + 1] + 0.0722 * col[v * 3 + 2];
          if (l < baseL * 0.90) { if (dy < y0) y0 = dy; if (dy > y1) y1 = dy; }
        }
      }
      return y1 > y0 ? (y1 - y0) * 1000 : 0;
    };
    browTintThicknessMm = 0.5 * (tintSide(eL.c) + tintSide(eR.c));
  }

  // Rendered eyebrow contrast against forehead (close-up portrait readPixels)
  const savedPos = cc.camera.position.clone(), savedUp = cc.camera.up.clone(), savedTgt = cc.controls.target.clone();
  cc.camera.up.set(0, 1, 0);
  cc.controls.target.set(mx, my - 0.010, mz);
  cc.camera.position.set(mx, my - 0.006, mz + 0.40);
  cc.camera.lookAt(cc.controls.target);
  cc.camera.updateMatrixWorld(true);
  cc.renderNow();
  const canvas = cc.renderer.domElement, gl = cc.renderer.getContext();
  const W = canvas.width, H = canvas.height, buf = new Uint8Array(W * H * 4);
  gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, buf);
  const proj = (pt) => {
    const v = cc.camera.position.clone().set(pt[0], pt[1], pt[2]).project(cc.camera);
    return [(v.x * 0.5 + 0.5) * W, (v.y * 0.5 + 0.5) * H];
  };
  const lumaAt = (px, py) => {
    const x = Math.max(0, Math.min(W - 1, Math.round(px))), y = Math.max(0, Math.min(H - 1, Math.round(py)));
    const o = (y * W + x) * 4;
    return 0.2126 * buf[o] + 0.7152 * buf[o + 1] + 0.0722 * buf[o + 2];
  };
  const sideContrast = (ec) => {
    // Sample forehead strip directly above the brow (+34 mm) and upper-lid strip below (+13 mm),
    // plus the brow arch itself (+17..+24 mm) so brow contrast is separated from brow-bone shading.
    const bandMean = (dyM, halfY = 4) => {
      let s = 0, n = 0;
      const [fx, fy] = proj([ec[0], my + dyM, mz + 0.018]);
      for (let dy = -halfY; dy <= halfY; dy++) for (let dx = -12; dx <= 12; dx++) { s += lumaAt(fx + dx, fy + dy); n++; }
      return s / (n || 1);
    };
    const above = bandMean(0.32 * crownH, 5);
    const below = bandMean(0.125 * crownH, 3);
    const vals = [];
    for (let k = 0; k < 5; k++) {
      const u = (k - 2) * 0.0055;
      const [bx, by] = proj([ec[0] + u, my + 0.195 * crownH, mz + 0.020]);
      for (let dy = -10; dy <= 10; dy++) for (let dx = -3; dx <= 3; dx++) vals.push(lumaAt(bx + dx, by + dy));
    }
    vals.sort((a, b) => a - b);
    const p10 = vals[Math.floor(vals.length * 0.10)];
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    const surr = 0.5 * (above + below);
    return { p10, above, below, mean, dropSurr: surr - p10, dropBelow: below - p10, dropAbove: above - p10, dropFrac: surr > 1 ? (surr - p10) / surr : 0 };
  };
  const cLeft = sideContrast(eL.c), cRight = sideContrast(eR.c);
  const browMinLuma = 0.5 * (cLeft.p10 + cRight.p10);
  const browVsBelowLuma = 0.5 * (cLeft.dropBelow + cRight.dropBelow);
  const browContrastLuma = 0.5 * (cLeft.dropSurr + cRight.dropSurr);
  const browContrastFrac = 0.5 * (cLeft.dropFrac + cRight.dropFrac);
  const browMeanDropLuma = 0.5 * ((cLeft.above - cLeft.mean) + (cRight.above - cRight.mean));
  cc.camera.position.copy(savedPos); cc.camera.up.copy(savedUp); cc.controls.target.copy(savedTgt); cc.controls.update();

  const r3 = (x) => (Number.isFinite(x) ? +x.toFixed(3) : null);
  return {
    jawWidthMm: r3(m.jawWidthMm),
    bigonialWidthMm: r3(bigonialWidthMm),
    lowerJawWidthMm: r3(lowerJawWidthMm),
    chinWidthMm: r3(chinWidthMm),
    faceWidthMm: r3(faceWidthMm),
    faceHeightMm: r3(faceHeightMm),
    upperFaceHeightMm: r3(upperFaceHeightMm),
    faceWidthHeightRatio: r3(faceWidthHeightRatio),
    fwhrUpper: r3(fwhrUpper),
    jawToFaceRatio: r3(jawToFaceRatio),
    browRidgeDepthMm: r3(browRidgeDepthMm),
    browLateralDepthMm: r3(browLateralDepthMm),
    browOverForeheadMm: r3(browOverForeheadMm),
    lipFullnessMm: r3(lipFullnessMm),
    lipProtrusionMm: r3(lipProtrusionMm),
    lipHeightPctFace: r3(lipHeightPctFace),
    eyebrowThicknessMm: r3(eyebrowThicknessMm),
    browTintThicknessMm: r3(browTintThicknessMm),
    browMinLuma: r3(browMinLuma),
    browVsBelowLuma: r3(browVsBelowLuma),
    browContrastLuma: r3(browContrastLuma),
    browContrastFrac: r3(browContrastFrac),
    browMeanDropLuma: r3(browMeanDropLuma),
    eyelashVertices: cc.lashes && cc.lashes.positions ? cc.lashes.positions.length / 3 : 0,
    noseWidthMm: r3(noseWidthMm),
    noseLengthMm: r3(m.noseLengthMm),
    eyeSpacingMm: r3(m.eyeSpacingMm),
    crownHeightMm: r3(crownH * 1000),
  };
}

/**
 * F1: measure-first facial dimorphism report across the 12 canonical faces (gender 0/0.5/1,
 * face slider ends, 3 skin tones), gender sweep deltas, body-slider invariance of face measures,
 * and per-gender T2 face identity displacement across the 8 body corners.
 */
export async function f1(cc, faceVertices) {
  const savedSliders = { ...cc.state.sliders };
  const savedSkin = cc.state.skin ? { ...cc.state.skin } : null;
  const savedHair = cc.state.hair ? { ...cc.state.hair } : null;
  const shirtVis = cc.shirtMesh.visible, trousVis = cc.trousersMesh.visible;
  cc.shirtMesh.visible = false; cc.trousersMesh.visible = false;
  const faces = [];
  const t2ByGender = {};
  let maxBodyMoveOnFaceMetricMm = 0;
  const headBone = cc.data.boneIndex.mixamorigHead;
  const faceLocal = () => {
    const P = cc.body.positions, J = cc.body.joints, out = new Float64Array(faceVertices.length * 3);
    for (let i = 0; i < faceVertices.length; i++) for (let c = 0; c < 3; c++) out[i * 3 + c] = P[faceVertices[i] * 3 + c] - J[headBone * 3 + c];
    return out;
  };
  try {
    // Keep savedHair (default #3a271c) during the 12-face scan so hair.color drives brows/lashes realistically
    for (const f of F1_FACES) {
      cc.setSkin({ color: f.skin, roughness: 0.72 });
      cc.setSliders({ height: 0, shoulders: 0, waist: 0, ...f.sliders });
      cc.setRestPose();
      faces.push({ id: f.id, sliders: f.sliders, skin: f.skin, ...faceDimorphismMetrics(cc) });
    }
    // Check T2 face-identity across all 8 body corners at gender = 0, 0.5, 1
    cc.setHair(null);
    if (savedSkin) cc.setSkin(savedSkin);
    for (const gender of [0, 0.5, 1]) {
      cc.setSliders({ gender, height: 0, shoulders: 0, waist: 0, jawWidth: 0, noseLength: 0, eyeSpacing: 0 });
      const ref = faceLocal();
      const refM = faceDimorphismMetrics(cc);
      let worst = 0;
      for (const height of [-1, 1]) for (const shoulders of [-1, 1]) for (const waist of [-1, 1]) {
        cc.setSliders({ gender, height, shoulders, waist, jawWidth: 0, noseLength: 0, eyeSpacing: 0 });
        const cur = faceLocal();
        for (let i = 0; i < faceVertices.length; i++) {
          const dd = Math.hypot(cur[i * 3] - ref[i * 3], cur[i * 3 + 1] - ref[i * 3 + 1], cur[i * 3 + 2] - ref[i * 3 + 2]) * 1000;
          if (dd > worst) worst = dd;
        }
      }
      // Also check that body extreme (1,1,1) leaves the reported face metrics invariant
      cc.setSliders({ gender, height: 1, shoulders: 1, waist: 1, jawWidth: 0, noseLength: 0, eyeSpacing: 0 });
      const extM = faceDimorphismMetrics(cc);
      for (const k of ['jawWidthMm', 'bigonialWidthMm', 'browRidgeDepthMm', 'lipFullnessMm', 'faceWidthMm', 'faceHeightMm']) {
        if (refM[k] !== null && extM[k] !== null) maxBodyMoveOnFaceMetricMm = Math.max(maxBodyMoveOnFaceMetricMm, Math.abs(extM[k] - refM[k]));
      }
      t2ByGender[String(gender)] = +worst.toFixed(4);
    }
  } finally {
    cc.setHair(savedHair);
    if (savedSkin) cc.setSkin(savedSkin);
    cc.setSliders(savedSliders);
    cc.setTime(0);
    cc.shirtMesh.visible = shirtVis; cc.trousersMesh.visible = trousVis;
    await cc.whenIdle();
  }
  const f0 = faces[0], fMid = faces[1], f1m = faces[2];
  const diffKeys = [
    'jawWidthMm', 'bigonialWidthMm', 'lowerJawWidthMm', 'chinWidthMm', 'faceWidthMm', 'faceHeightMm',
    'faceWidthHeightRatio', 'fwhrUpper', 'jawToFaceRatio', 'browRidgeDepthMm', 'browLateralDepthMm',
    'browOverForeheadMm', 'lipFullnessMm', 'lipProtrusionMm', 'lipHeightPctFace',
    'eyebrowThicknessMm', 'browTintThicknessMm', 'browContrastLuma', 'noseWidthMm',
  ];
  const maleMinusFemale = {};
  for (const k of diffKeys) {
    maleMinusFemale[k] = (f1m[k] !== null && f0[k] !== null) ? +(f1m[k] - f0[k]).toFixed(3) : null;
  }
  const allFinite = faces.length === 12 && faces.every((row) => diffKeys.every((k) => Number.isFinite(row[k])));
  return {
    measureOnly: true,
    faceCount: faces.length,
    allFinite,
    genderNeutral: { female: f0, mid: fMid, male: f1m },
    maleMinusFemale,
    maxBodyMoveOnFaceMetricMm: +maxBodyMoveOnFaceMetricMm.toFixed(4),
    t2ByGender,
    faces,
  };
}

// ------------------------------------------------------------------------------------------------ F2: eyebrows & eyelashes (iter 73)
/** Off-grid penetration check of a small head-mounted mesh (brows or lashes) against posed body skin (+ optional eyeballs). */
export function facialHairPenMetrics(P, bodyTris, M, mIdx, rootMask = null, eyeCentres = null, eyeRadii = null) {
  let minY = Infinity, maxY = -Infinity;
  for (let i = 1; i < M.length; i += 3) { if (M[i] < minY) minY = M[i]; if (M[i] > maxY) maxY = M[i]; }
  const y0 = minY - 0.04, y1 = maxY + 0.04, sub = [];
  for (let t = 0; t < bodyTris.length; t += 3) {
    const a = bodyTris[t], b = bodyTris[t + 1], c = bodyTris[t + 2];
    const ay = P[a * 3 + 1], by = P[b * 3 + 1], cy = P[c * 3 + 1];
    if ((ay >= y0 || by >= y0 || cy >= y0) && (ay <= y1 || by <= y1 || cy <= y1)) sub.push(a, b, c);
  }
  const subTris = Uint32Array.from(sub);
  const q = new TriMeshQuery(P, subTris, 0.008, computeVertexNormals(P, subTris));
  const wind = new WindingX(P, subTris);
  let maxPen = 0, penSamples = 0, maxDist = 0, maxRootDist = 0;
  const checkPt = (x, y, z, trackDist, isRoot) => {
    const hit = q.closest(x, y, z, 0.05);
    const dist = hit ? q.dist : 0.05;
    if (hit && dist < 0.03 && wind.count(x, y, z) >= 1) {
      penSamples++;
      if (dist > maxPen) maxPen = dist;
    } else if (trackDist) {
      if (dist > maxDist) maxDist = dist;
      if (isRoot && dist > maxRootDist) maxRootDist = dist;
    }
    if (eyeCentres && eyeRadii) {
      for (let ei = 0; ei < eyeCentres.length; ei++) {
        const ec = eyeCentres[ei], er = eyeRadii[ei];
        const dx = (x - ec[0]) / er[0], dy = (y - ec[1]) / er[1], dz = (z - ec[2]) / er[2];
        const nr = Math.hypot(dx, dy, dz);
        if (nr < 1.0 - 1e-4) {
          penSamples++;
          const d = (1.0 - nr) * Math.min(er[0], er[1], er[2]);
          if (d > maxPen) maxPen = d;
        }
      }
    }
  };
  const nv = M.length / 3;
  for (let v = 0; v < nv; v++) checkPt(M[v * 3], M[v * 3 + 1], M[v * 3 + 2], true, rootMask ? !!rootMask[v] : false);
  const p0 = [0, 0, 0], p1 = [0, 0, 0], p2 = [0, 0, 0];
  for (let t = 0; t < mIdx.length; t += 3) {
    const a = mIdx[t] * 3, b = mIdx[t + 1] * 3, c = mIdx[t + 2] * 3;
    for (let k = 0; k < 3; k++) { p0[k] = M[a + k]; p1[k] = M[b + k]; p2[k] = M[c + k]; }
    // 3 edge midpoints
    checkPt(0.5 * (p0[0] + p1[0]), 0.5 * (p0[1] + p1[1]), 0.5 * (p0[2] + p1[2]), false, false);
    checkPt(0.5 * (p1[0] + p2[0]), 0.5 * (p1[1] + p2[1]), 0.5 * (p1[2] + p2[2]), false, false);
    checkPt(0.5 * (p2[0] + p0[0]), 0.5 * (p2[1] + p0[1]), 0.5 * (p2[2] + p0[2]), false, false);
    // 4 sub-triangle centres
    const m0 = [0.5 * (p0[0] + p1[0]), 0.5 * (p0[1] + p1[1]), 0.5 * (p0[2] + p1[2])];
    const m1 = [0.5 * (p1[0] + p2[0]), 0.5 * (p1[1] + p2[1]), 0.5 * (p1[2] + p2[2])];
    const m2 = [0.5 * (p2[0] + p0[0]), 0.5 * (p2[1] + p0[1]), 0.5 * (p2[2] + p0[2])];
    checkPt((p0[0] + m0[0] + m2[0]) / 3, (p0[1] + m0[1] + m2[1]) / 3, (p0[2] + m0[2] + m2[2]) / 3, false, false);
    checkPt((p1[0] + m1[0] + m0[0]) / 3, (p1[1] + m1[1] + m0[1]) / 3, (p1[2] + m1[2] + m0[2]) / 3, false, false);
    checkPt((p2[0] + m2[0] + m1[0]) / 3, (p2[1] + m2[1] + m1[1]) / 3, (p2[2] + m2[2] + m1[2]) / 3, false, false);
    checkPt((m0[0] + m1[0] + m2[0]) / 3, (m0[1] + m1[1] + m2[1]) / 3, (m0[2] + m1[2] + m2[2]) / 3, false, false);
  }
  return { maxPenMm: maxPen * 1000, penSamples, maxDistMm: maxDist * 1000, maxRootDistMm: maxRootDist * 1000 };
}

/**
 * F2: eyebrows & eyelashes verification — geometry counts, JSON thickness monotonicity, gender
 * dimorphism, rendered portrait contrast on medium & deep skin, hair.color tracking (rendered +
 * material + GLB alphaMode MASK), off-grid zero-penetration against face & eyeballs across body
 * corners & walk poses, standoff bounds, head-bone drift, eyeSpacing tracking, and JSON round-trip.
 */
export async function f2(cc) {
  const hasBrows = typeof cc.setEyebrows === 'function' && typeof cc.setEyelashes === 'function' && !!cc.brows && !!cc.lashes;
  if (!hasBrows) {
    return {
      hasBrows: false,
      browVertices: cc.brows && cc.brows.positions ? cc.brows.positions.length / 3 : 0,
      lashVertices: cc.lashes && cc.lashes.positions ? cc.lashes.positions.length / 3 : 0,
    };
  }
  const d = cc.data, hb = d.boneIndex.mixamorigHead;
  const gL = d.meta.groups.find((g) => g.name === 'eye-l'), gR = d.meta.groups.find((g) => g.name === 'eye-r');
  const eyeBox = (g) => {
    const P = cc.body.positions;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = g.start; i < g.start + g.count; i++) {
      const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
    return { c: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], r: [(x1 - x0) / 2, (y1 - y0) / 2, (z1 - z0) / 2] };
  };
  const savedSliders = { ...cc.state.sliders };
  const savedSkin = cc.state.skin ? { ...cc.state.skin } : null;
  const savedHair = cc.state.hair ? { ...cc.state.hair } : null;
  const savedBrows = cc.state.eyebrows ? { ...cc.state.eyebrows } : null;
  const savedLashes = cc.state.eyelashes ? { ...cc.state.eyelashes } : null;
  const shirtVis = cc.shirtMesh.visible, trousVis = cc.trousersMesh.visible;
  cc.shirtMesh.visible = false; cc.trousersMesh.visible = false;

  const lashSpanMm = (mesh) => {
    if (!mesh || !mesh.positions || !mesh.positions.length) return 0;
    const Q = mesh.positions, nv = Q.length / 3;
    const eL = eyeBox(gL);
    let maxD = 0;
    for (let i = 0; i < nv; i++) {
      if (Q[i * 3] <= 0) continue;
      if (mesh.rootMask && mesh.rootMask[i]) continue;
      const d0 = Math.hypot(Q[i * 3] - eL.c[0], Q[i * 3 + 1] - eL.c[1], Q[i * 3 + 2] - eL.c[2]);
      if (d0 > maxD) maxD = d0;
    }
    return maxD > 0 ? (maxD - Math.max(...eL.r)) * 1000 : 0;
  };
  const renderFaceBuf = (dist = 0.36) => {
    const eL = eyeBox(gL), eR = eyeBox(gR);
    const mid = [(eL.c[0] + eR.c[0]) / 2, (eL.c[1] + eR.c[1]) / 2, (eL.c[2] + eR.c[2]) / 2];
    const savedPos = cc.camera.position.clone(), savedUp = cc.camera.up.clone(), savedTgt = cc.controls.target.clone();
    cc.camera.up.set(0, 1, 0);
    cc.controls.target.set(mid[0], mid[1] + 0.008, mid[2]);
    cc.camera.position.set(mid[0], mid[1] + 0.010, mid[2] + dist);
    cc.camera.lookAt(cc.controls.target);
    cc.camera.updateMatrixWorld(true);
    cc.renderNow();
    const cv = cc.renderer.domElement, gl = cc.renderer.getContext();
    const W = cv.width, H = cv.height, buf = new Uint8Array(W * H * 4);
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    const camSnap = cc.camera.clone();
    camSnap.updateMatrixWorld(true);
    const proj = (pt) => { const v = camSnap.position.clone().set(pt[0], pt[1], pt[2]).project(camSnap); return [(v.x * 0.5 + 0.5) * W, (v.y * 0.5 + 0.5) * H]; };
    cc.camera.position.copy(savedPos); cc.camera.up.copy(savedUp); cc.controls.target.copy(savedTgt); cc.controls.update();
    return { W, H, buf, proj, eL, eR, mid };
  };
  const headDriftMm = (restPos, posedPos) => {
    const J = cc.body.joints, Jh = [J[hb * 3], J[hb * 3 + 1], J[hb * 3 + 2]];
    cc.character.updateMatrixWorld(true);
    const M = cc.bones[hb].matrixWorld.elements;
    let worst = 0;
    for (let v = 0; v < restPos.length; v += 3) {
      const dx = restPos[v] - Jh[0], dy = restPos[v + 1] - Jh[1], dz = restPos[v + 2] - Jh[2];
      const ex = M[12] + M[0] * dx + M[4] * dy + M[8] * dz;
      const ey = M[13] + M[1] * dx + M[5] * dy + M[9] * dz;
      const ez = M[14] + M[2] * dx + M[6] * dy + M[10] * dz;
      const dd = Math.hypot(posedPos[v] - ex, posedPos[v + 1] - ey, posedPos[v + 2] - ez);
      if (dd > worst) worst = dd;
    }
    return worst * 1000;
  };
  const luma = (buf, W, H, x, y) => {
    const px = Math.max(0, Math.min(W - 1, Math.round(x))), py = Math.max(0, Math.min(H - 1, Math.round(y)));
    const o = (py * W + px) * 4;
    return 0.2126 * buf[o] + 0.7152 * buf[o + 1] + 0.0722 * buf[o + 2];
  };

  try {
    cc.setHair({ style: 'short-layered', length: 0.5, volume: 0.5, color: '#3a271c' });
    cc.setEyebrows({ thickness: 0.5 });
    cc.setEyelashes({ thickness: 0.5 });
    cc.setSkin({ color: '#d0a186', roughness: 0.72 });
    const browVertices = cc.brows.positions.length / 3;
    const lashVertices = cc.lashes.positions.length / 3;

    // 1. Thickness sweep & gender dimorphism
    const thickVals = {};
    const lashVals = {};
    for (const gender of [0, 1]) {
      const tag = gender === 0 ? 'female' : 'male';
      thickVals[tag] = []; lashVals[tag] = [];
      for (const th of [0.1, 0.5, 1.0]) {
        cc.setSliders({ gender, height: 0, shoulders: 0, waist: 0, jawWidth: 0, noseLength: 0, eyeSpacing: 0 });
        cc.setEyebrows({ thickness: th });
        cc.setEyelashes({ thickness: th });
        cc.setRestPose();
        thickVals[tag].push(faceDimorphismMetrics(cc).eyebrowThicknessMm);
        lashVals[tag].push(+lashSpanMm(cc.lashes).toFixed(3));
      }
    }
    cc.setEyebrows({ thickness: 0.5 }); cc.setEyelashes({ thickness: 0.5 });
    const browMono = ['female', 'male'].every((t) => thickVals[t][0] < thickVals[t][1] && thickVals[t][1] < thickVals[t][2]);
    const lashMono = ['female', 'male'].every((t) => lashVals[t][0] < lashVals[t][1] && lashVals[t][1] < lashVals[t][2]);
    const minBrowThicknessSpanMm = Math.min(thickVals.female[2] - thickVals.female[0], thickVals.male[2] - thickVals.male[0]);
    const minLashHeightSpanMm = Math.min(lashVals.female[2] - lashVals.female[0], lashVals.male[2] - lashVals.male[0]);
    const meanDefaultBrowThicknessMm = 0.5 * (thickVals.female[1] + thickVals.male[1]);
    const browGenderDimorphismMm = thickVals.male[1] - thickVals.female[1];

    // 2. Rendered portrait brow & lash contrast on medium and deep skin (both genders)
    // Measure brow/lash pixel drops by comparing rendered frame WITH brows/lashes against NULL brows/lashes
    // (guarantees we sample actual rendered brow/lash pixels and never adjacent shadows).
    let minBrowContrastMedLuma = Infinity, minBrowVsBelowMedLuma = Infinity, minBrowContrastDeepLuma = Infinity, minLashContrastMedLuma = Infinity;
    const contrastRows = [];
    for (const [sTag, sHex] of [['med', '#d0a186'], ['deep', '#5c3824']]) {
      cc.setSkin({ color: sHex, roughness: 0.72 });
      for (const gender of [0, 1]) {
        cc.setSliders({ gender, height: 0, shoulders: 0, waist: 0, jawWidth: 0, noseLength: 0, eyeSpacing: 0 });
        cc.setEyebrows(null); cc.setEyelashes(null); cc.setRestPose();
        const off = renderFaceBuf(0.36);
        cc.setEyebrows({ thickness: 0.5 }); cc.setEyelashes({ thickness: 0.5 }); cc.setRestPose();
        const on = renderFaceBuf(0.36);
        const browDrops = [], lashDrops = [], browOn = [], belowRef = [];
        const [exMid, eyMidC] = on.proj(on.mid);
        for (let y = Math.max(0, Math.floor(eyMidC - 35)); y < Math.min(on.H, Math.ceil(eyMidC + 115)); y++) {
          for (let x = Math.max(0, Math.floor(exMid - 240)); x < Math.min(on.W, Math.ceil(exMid + 240)); x++) {
            const o = (y * on.W + x) * 4;
            const lo = 0.2126 * off.buf[o] + 0.7152 * off.buf[o + 1] + 0.0722 * off.buf[o + 2];
            const ln = 0.2126 * on.buf[o] + 0.7152 * on.buf[o + 1] + 0.0722 * on.buf[o + 2];
            if (Math.abs(lo - ln) > 3) {
              if (y > eyMidC + 28) { browDrops.push(lo - ln); browOn.push(ln); }
              else lashDrops.push(lo - ln);
            }
          }
        }
        browDrops.sort((a, b) => b - a); lashDrops.sort((a, b) => b - a);
        const topMean = (arr, frac = 0.25) => {
          if (!arr.length) return 0;
          const k = Math.max(1, Math.floor(arr.length * frac));
          let s = 0; for (let i = 0; i < k; i++) s += arr[i]; return s / k;
        };
        const bDrop = topMean(browDrops, 0.4);
        const lDrop = topMean(lashDrops, 0.35);
        // Below-brow reference strip (5 mm above upper lid, just below brow)
        for (const ec of [on.eL.c, on.eR.c]) {
          const [bx, by] = on.proj([ec[0], ec[1] + 0.011, ec[2] + 0.014]);
          for (let dy = -3; dy <= 3; dy++) for (let dx = -10; dx <= 10; dx++) belowRef.push(luma(on.buf, on.W, on.H, bx + dx, by + dy));
        }
        browOn.sort((a, b) => a - b);
        const bP25 = browOn.length ? browOn[Math.floor(browOn.length * 0.25)] : 255;
        const bBelow = belowRef.reduce((a, b) => a + b, 0) / (belowRef.length || 1);
        const vsBelow = bBelow - bP25;
        contrastRows.push({ skin: sTag, gender, browPx: browDrops.length, lashPx: lashDrops.length, bDrop: +bDrop.toFixed(2), vsBelow: +vsBelow.toFixed(2), lDrop: +lDrop.toFixed(2) });
        if (sTag === 'med') {
          minBrowContrastMedLuma = Math.min(minBrowContrastMedLuma, bDrop);
          minBrowVsBelowMedLuma = Math.min(minBrowVsBelowMedLuma, vsBelow);
          minLashContrastMedLuma = Math.min(minLashContrastMedLuma, lDrop);
        } else {
          minBrowContrastDeepLuma = Math.min(minBrowContrastDeepLuma, bDrop);
        }
      }
    }

    // 3. hair.color tracking (rendered brow luma shift from #1e1612 to #d8b56c + material RGB check)
    cc.setSkin({ color: '#d0a186', roughness: 0.72 });
    cc.setSliders({ gender: 0, height: 0, shoulders: 0, waist: 0, jawWidth: 0, noseLength: 0, eyeSpacing: 0 });
    cc.setEyebrows(null); cc.setEyelashes(null); cc.setRestPose();
    const baseOff = renderFaceBuf(0.36);
    cc.setEyebrows({ thickness: 0.6 }); cc.setEyelashes({ thickness: 0.5 });
    cc.setHair({ color: '#1e1612' }); cc.setRestPose();
    const darkOn = renderFaceBuf(0.36);
    const srgbToLin = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
    cc.setHair({ color: '#d8b56c' }); cc.setRestPose();
    const blondeOn = renderFaceBuf(0.36);
    const expLin = [srgbToLin(0xd8 / 255), srgbToLin(0xb5 / 255), srgbToLin(0x6c / 255)];
    const bm = cc.browsMaterial.color, lm = cc.lashesMaterial.color;
    const maxColorMatErr = Math.max(
      Math.abs(bm.r - expLin[0]), Math.abs(bm.g - expLin[1]), Math.abs(bm.b - expLin[2]),
      Math.abs(lm.r - expLin[0] * 0.70), Math.abs(lm.g - expLin[1] * 0.70), Math.abs(lm.b - expLin[2] * 0.70),
    );
    const [exMid3, eyMid] = darkOn.proj(darkOn.mid);
    let dSum = 0, bSum = 0, pxCnt = 0;
    for (let y = Math.floor(eyMid + 28); y < Math.min(darkOn.H, Math.ceil(eyMid + 115)); y++) {
      for (let x = Math.max(0, Math.floor(exMid3 - 240)); x < Math.min(darkOn.W, Math.ceil(exMid3 + 240)); x++) {
        const o = (y * darkOn.W + x) * 4;
        const lo = 0.2126 * baseOff.buf[o] + 0.7152 * baseOff.buf[o + 1] + 0.0722 * baseOff.buf[o + 2];
        const ld = 0.2126 * darkOn.buf[o] + 0.7152 * darkOn.buf[o + 1] + 0.0722 * darkOn.buf[o + 2];
        const lb = 0.2126 * blondeOn.buf[o] + 0.7152 * blondeOn.buf[o + 1] + 0.0722 * blondeOn.buf[o + 2];
        if (Math.abs(lo - ld) > 4 || Math.abs(lo - lb) > 4) { dSum += ld; bSum += lb; pxCnt++; }
      }
    }
    const hairColorLumaShift = pxCnt ? (bSum - dSum) / pxCnt : 0;

    // 4. Off-grid zero penetration, standoff, and head drift across body corners (rest) + 4 walk phases
    cc.setHair({ style: 'short-layered', length: 0.5, volume: 0.5, color: '#3a271c' });
    cc.setEyebrows({ thickness: 0.5 }); cc.setEyelashes({ thickness: 0.5 });
    let maxBrowPenMm = 0, browPenSamples = 0, maxBrowStandoffMm = 0;
    let maxLashPenMm = 0, lashPenSamples = 0, maxLashRootStandoffMm = 0;
    let maxHeadDriftMm = 0;
    const isWalkCorner = (h, s, w) => (h === -1 && s === -1 && w === -1) || (h === 1 && s === 1 && w === 1);
    const checkPose = () => {
      const cap = cc.capture();
      // Compute posed eyeball centres/radii via head bone world matrix
      const M = cc.bones[hb].matrixWorld.elements;
      const J = cc.body.joints, Jh = [J[hb * 3], J[hb * 3 + 1], J[hb * 3 + 2]];
      const xform = (pt) => {
        const dx = pt[0] - Jh[0], dy = pt[1] - Jh[1], dz = pt[2] - Jh[2];
        return [M[12] + M[0] * dx + M[4] * dy + M[8] * dz, M[13] + M[1] * dx + M[5] * dy + M[9] * dz, M[14] + M[2] * dx + M[6] * dy + M[10] * dz];
      };
      const eL = eyeBox(gL), eR = eyeBox(gR);
      const bp = facialHairPenMetrics(cap.body, d.bodyTris, cap.brows, cc.brows.index, null, null, null);
      const lp = facialHairPenMetrics(cap.body, d.bodyTris, cap.lashes, cc.lashes.index, cc.lashes.rootMask, [xform(eL.c), xform(eR.c)], [eL.r, eR.r]);
      maxBrowPenMm = Math.max(maxBrowPenMm, bp.maxPenMm); browPenSamples += bp.penSamples; maxBrowStandoffMm = Math.max(maxBrowStandoffMm, bp.maxDistMm);
      maxLashPenMm = Math.max(maxLashPenMm, lp.maxPenMm); lashPenSamples += lp.penSamples; maxLashRootStandoffMm = Math.max(maxLashRootStandoffMm, lp.maxRootDistMm);
      maxHeadDriftMm = Math.max(maxHeadDriftMm, headDriftMm(cc.brows.positions, cap.brows), headDriftMm(cc.lashes.positions, cap.lashes));
    };
    cc.setHair(null); // speed up body-corner scan
    for (const gender of [0, 1]) {
      for (const height of [-1, 1]) for (const shoulders of [-1, 1]) for (const waist of [-1, 1]) {
        cc.setSliders({ gender, height, shoulders, waist, jawWidth: 0, noseLength: 0, eyeSpacing: 0 });
        cc.setRestPose();
        checkPose();
        if (isWalkCorner(height, shoulders, waist)) {
          for (let k = 0; k < 4; k++) { cc.setTime(cc.clipData.duration * (k + 0.5) / 4); checkPose(); }
        }
      }
    }
    // Also check extreme face corners {-1, +1}^3 on both genders
    for (const gender of [0, 1]) for (const c of [-1, 1]) {
      cc.setSliders({ gender, height: 0, shoulders: 0, waist: 0, jawWidth: c, noseLength: c, eyeSpacing: c });
      cc.setRestPose();
      checkPose();
    }

    // 5. eyeSpacing tracking
    let maxEyeSpacingTrackErrMm = 0;
    const centroidLeftX = (pos) => { let s = 0, n = 0; for (let i = 0; i < pos.length; i += 3) if (pos[i] > 0) { s += pos[i]; n++; } return n ? s / n : 0; };
    cc.setSliders({ gender: 0, height: 0, shoulders: 0, waist: 0, jawWidth: 0, noseLength: 0, eyeSpacing: 0 });
    const e0 = eyeBox(gL).c[0], b0 = centroidLeftX(cc.brows.positions), l0 = centroidLeftX(cc.lashes.positions);
    for (const es of [-1, 1]) {
      cc.setSliders({ gender: 0, height: 0, shoulders: 0, waist: 0, jawWidth: 0, noseLength: 0, eyeSpacing: es });
      const de = (eyeBox(gL).c[0] - e0) * 1000;
      const db = (centroidLeftX(cc.brows.positions) - b0) * 1000;
      const dl = (centroidLeftX(cc.lashes.positions) - l0) * 1000;
      maxEyeSpacingTrackErrMm = Math.max(maxEyeSpacingTrackErrMm, Math.abs(db - de), Math.abs(dl - de));
    }

    // 6. JSON round-trip, legacy defaults, null -> 0 verts, GLB alphaMode MASK
    cc.setHair({ style: 'short-layered', length: 0.5, volume: 0.5, color: '#7d2e1b' });
    cc.setSliders({ gender: 0.25, height: 0.2, shoulders: -0.1, waist: 0.1, jawWidth: 0, noseLength: 0, eyeSpacing: 0 });
    cc.setEyebrows({ thickness: 0.85 }); cc.setEyelashes({ thickness: 0.75 });
    await cc.whenIdle();
    const doc = cc.toJSON();
    cc.setRestPose();
    const restBrowA = cc.brows.positions.slice(), restLashA = cc.lashes.positions.slice();
    cc.setEyebrows({ thickness: 0.1 }); cc.setEyelashes({ thickness: 0.1 });
    await cc.loadJSON(doc);
    cc.setRestPose();
    const mdiff = (a, b) => { if (a.length !== b.length) return Infinity; let mx = 0; for (let i = 0; i < a.length; i++) mx = Math.max(mx, Math.abs(a[i] - b[i])); return mx; };
    const maxJsonDiffM = Math.max(mdiff(restBrowA, cc.brows.positions), mdiff(restLashA, cc.lashes.positions));
    const outDoc = cc.toJSON();
    const jsonFieldsOk = outDoc.eyebrows && Math.abs(outDoc.eyebrows.thickness - 0.85) < 1e-9 && outDoc.eyelashes && Math.abs(outDoc.eyelashes.thickness - 0.75) < 1e-9;

    const legacy = JSON.parse(JSON.stringify(doc));
    delete legacy.eyebrows; delete legacy.eyelashes;
    await cc.loadJSON(legacy);
    const legacyDefaultOk = cc.state.eyebrows && Math.abs(cc.state.eyebrows.thickness - 0.5) < 1e-9 && cc.state.eyelashes && Math.abs(cc.state.eyelashes.thickness - 0.5) < 1e-9;

    const nullDoc = JSON.parse(JSON.stringify(doc));
    nullDoc.eyebrows = null; nullDoc.eyelashes = null;
    await cc.loadJSON(nullDoc);
    const nullVertsZero = (!cc.brows || !cc.brows.positions.length) && (!cc.lashes || !cc.lashes.positions.length);

    await cc.loadJSON(doc);
    const glb = parseGlb(await cc.exportGLB());
    const mats = glb.json.materials || [];
    const browMat = mats.find((m) => m.name === 'hair-eyebrows');
    const lashMat = mats.find((m) => m.name === 'hair-eyelashes');
    const glbMaskOk = !!(browMat && browMat.alphaMode === 'MASK' && lashMat && lashMat.alphaMode === 'MASK');

    return {
      hasBrows: true,
      browVertices, lashVertices,
      thickVals, lashVals, browMono, lashMono,
      minBrowThicknessSpanMm: +minBrowThicknessSpanMm.toFixed(3),
      minLashHeightSpanMm: +minLashHeightSpanMm.toFixed(3),
      meanDefaultBrowThicknessMm: +meanDefaultBrowThicknessMm.toFixed(3),
      browGenderDimorphismMm: +browGenderDimorphismMm.toFixed(3),
      minBrowContrastMedLuma: +minBrowContrastMedLuma.toFixed(2),
      minBrowVsBelowMedLuma: +minBrowVsBelowMedLuma.toFixed(2),
      minBrowContrastDeepLuma: +minBrowContrastDeepLuma.toFixed(2),
      minLashContrastMedLuma: +minLashContrastMedLuma.toFixed(2),
      contrastRows,
      hairColorLumaShift: +hairColorLumaShift.toFixed(2),
      hairColorDiffPx: pxCnt,
      maxColorMatErr,
      maxBrowPenMm: +maxBrowPenMm.toFixed(4), browPenSamples, maxBrowStandoffMm: +maxBrowStandoffMm.toFixed(3),
      maxLashPenMm: +maxLashPenMm.toFixed(4), lashPenSamples, maxLashRootStandoffMm: +maxLashRootStandoffMm.toFixed(3),
      maxHeadDriftMm: +maxHeadDriftMm.toFixed(5),
      maxEyeSpacingTrackErrMm: +maxEyeSpacingTrackErrMm.toFixed(3),
      maxJsonDiffM, jsonFieldsOk, legacyDefaultOk, nullVertsZero, glbMaskOk,
    };
  } finally {
    cc.setHair(savedHair);
    if (savedSkin) cc.setSkin(savedSkin);
    cc.setEyebrows(savedBrows);
    cc.setEyelashes(savedLashes);
    cc.setSliders(savedSliders);
    cc.setTime(0);
    cc.shirtMesh.visible = shirtVis; cc.trousersMesh.visible = trousVis;
    await cc.whenIdle();
  }
}

// ------------------------------------------------------------------------------------------------ F3: hair quality & styles (iter 74)
/**
 * Measure cap-vs-strand crossings (anti-scale check) using meshCrossings between geometry group 0
 * (cap shell) and group 1 (strand cards). On legacy single-group hair returns null.
 */
export function hairCapStrandCrossings(hair) {
  if (!hair || !hair.groups || hair.groups.length < 2) return hair && hair.groups ? 0 : null;
  const g0 = hair.groups.find((g) => g.materialIndex === 0);
  const g1 = hair.groups.find((g) => g.materialIndex === 1);
  if (!g0 || !g1 || !g0.count || !g1.count) return 0;
  const i0 = hair.index.subarray(g0.start, g0.start + g0.count);
  const i1 = hair.index.subarray(g1.start, g1.start + g1.count);
  return meshCrossings(hair.positions, i1, hair.positions, i0, 0.025)
    + meshCrossings(hair.positions, i0, hair.positions, i1, 0.025);
}

/**
 * Off-grid hair penetration & crossing check against posed body skin and (optionally) posed closed shirt.
 * Reuses a prebuilt pose surface ({ cap, yCut, bq, bw, sq, sw, S, sSubTris, sMaxY }) so multiple styles
 * share the same body/shirt acceleration structures on each walk phase.
 */
export function buildHairObstacleSurface(cc, yCut) {
  const cap = cc.capture();
  const B = cap.body, bt = cc.data.bodyTris, bSub = [];
  for (let t = 0; t < bt.length; t += 3) {
    const a = bt[t], b = bt[t + 1], c = bt[t + 2];
    if (B[a * 3 + 1] >= yCut || B[b * 3 + 1] >= yCut || B[c * 3 + 1] >= yCut) bSub.push(a, b, c);
  }
  const bTris = Uint32Array.from(bSub);
  const bq = new TriMeshQuery(B, bTris, 0.024, computeVertexNormals(B, bTris));
  const bw = new WindingX(B, bTris);
  let sq = null, sw = null, S = null, sSubTris = null, sMaxY = -Infinity;
  const sh = cc.fit && cc.fit.last;
  if (sh && cap.shirt && cap.shirt.length) {
    S = cap.shirt;
    const nS = S.length / 3;
    for (let i = 1; i < S.length; i += 3) if (S[i] > sMaxY) sMaxY = S[i];
    if (!sh._f3Caps) sh._f3Caps = capOpenings(sh.index, nS);
    const caps = sh._f3Caps;
    const closed = new Float32Array((nS + caps.loops.length) * 3);
    closed.set(S);
    capCentres(closed, nS, caps.loops);
    const closedTris = new Uint32Array(sh.index.length + caps.tris.length);
    closedTris.set(sh.index); closedTris.set(caps.tris, sh.index.length);
    const sSub = [];
    for (let t = 0; t < sh.index.length; t += 3) {
      const a = sh.index[t], b = sh.index[t + 1], c = sh.index[t + 2];
      if (S[a * 3 + 1] >= yCut || S[b * 3 + 1] >= yCut || S[c * 3 + 1] >= yCut) sSub.push(a, b, c);
    }
    sSubTris = Uint32Array.from(sSub);
    if (sSubTris.length) {
      sq = new TriMeshQuery(S, sSubTris, 0.015, computeVertexNormals(S, sSubTris));
      sw = new WindingX(closed, closedTris);
    }
  }
  return { cap, yCut, bq, bw, sq, sw, S, sSubTris, sMaxY };
}

export function hairObstacleMetrics(cc, H, hair, surf) {
  const { bq, bw, sq, sw, S, sSubTris, sMaxY } = surf;
  const nv = H.length / 3, idx = hair.index;
  let minHY = Infinity;
  for (let i = 1; i < H.length; i += 3) if (H[i] < minHY) minHY = H[i];
  const nearShirt = !!(sq && sw && minHY <= sMaxY + 0.03);
  let maxBodyPen = 0, bodyPenSamples = 0, maxBodyDist = 0;
  let shirtInsideSamples = 0, maxShirtPen = 0;
  const checkPt = (x, y, z, trackDist) => {
    // WindingX is an O(1) 2D-(y,z) grid lookup; only invoke TriMeshQuery.closest when inside (or tracking max dist)!
    if (bw.count(x, y, z) >= 1) {
      const hit = bq.closest(x, y, z, 0.10);
      bodyPenSamples++;
      const d = hit ? bq.dist : 0.10;
      if (d > maxBodyPen) maxBodyPen = d;
    } else if (trackDist) {
      const hit = bq.closest(x, y, z, 0.04);
      const dist = hit ? bq.dist : 0.25;
      if (dist > maxBodyDist) maxBodyDist = dist;
    }
    if (nearShirt && y <= sMaxY + 0.015 && sw.count(x, y, z) >= 1) {
      shirtInsideSamples++;
      if (sq.closest(x, y, z, 0.10) && sq.dist > maxShirtPen) maxShirtPen = sq.dist;
    }
  };
  const trackBuzz = !!(hair.params && hair.params.style === 'buzz');
  for (let v = 0; v < nv; v++) checkPt(H[v * 3], H[v * 3 + 1], H[v * 3 + 2], trackBuzz);
  const p0 = [0, 0, 0], p1 = [0, 0, 0], p2 = [0, 0, 0];
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    for (let k = 0; k < 3; k++) { p0[k] = H[a + k]; p1[k] = H[b + k]; p2[k] = H[c + k]; }
    const m0x = 0.5 * (p0[0] + p1[0]), m0y = 0.5 * (p0[1] + p1[1]), m0z = 0.5 * (p0[2] + p1[2]);
    const m1x = 0.5 * (p1[0] + p2[0]), m1y = 0.5 * (p1[1] + p2[1]), m1z = 0.5 * (p1[2] + p2[2]);
    const m2x = 0.5 * (p2[0] + p0[0]), m2y = 0.5 * (p2[1] + p0[1]), m2z = 0.5 * (p2[2] + p0[2]);
    checkPt(m0x, m0y, m0z, false); checkPt(m1x, m1y, m1z, false); checkPt(m2x, m2y, m2z, false);
    checkPt((p0[0] + m0x + m2x) / 3, (p0[1] + m0y + m2y) / 3, (p0[2] + m0z + m2z) / 3, false);
    checkPt((p1[0] + m1x + m0x) / 3, (p1[1] + m1y + m0y) / 3, (p1[2] + m1z + m0z) / 3, false);
    checkPt((p2[0] + m2x + m1x) / 3, (p2[1] + m2y + m1y) / 3, (p2[2] + m2z + m1z) / 3, false);
    checkPt((m0x + m1x + m2x) / 3, (m0y + m1y + m2y) / 3, (m0z + m1z + m2z) / 3, false);
  }
  let hairShirtCrossings = 0;
  if (nearShirt && sSubTris && sSubTris.length) {
    // Filter hair triangles reaching within 4 cm of the shirt for fast exact meshCrossings
    const hSub = [];
    for (let t = 0; t < idx.length; t += 3) {
      const a = idx[t], b = idx[t + 1], c = idx[t + 2];
      if (H[a * 3 + 1] <= sMaxY + 0.04 || H[b * 3 + 1] <= sMaxY + 0.04 || H[c * 3 + 1] <= sMaxY + 0.04) hSub.push(a, b, c);
    }
    if (hSub.length) {
      const hSubTris = Uint32Array.from(hSub);
      hairShirtCrossings = meshCrossings(H, hSubTris, S, sSubTris, 0.025)
        + meshCrossings(S, sSubTris, H, hSubTris, 0.025);
    }
  }
  void cc;
  return {
    minHY, maxBodyPenMm: maxBodyPen * 1000, bodyPenSamples, maxBodyDistMm: maxBodyDist * 1000,
    shirtInsideSamples, maxShirtPenMm: maxShirtPen * 1000, hairShirtCrossings,
  };
}

/**
 * F3: hair style variety, anti-scale cap-vs-strand crossings, zero hair-through-body and
 * zero hair-through-shirt across rest + 12 off-grid walk phases on 6 bodies (2 genders x 3 sizes),
 * crown coverage, JSON round-trip, and glTF 2.0 alphaMode MASK verification.
 */
export async function f3(cc) {
  const { skinPoints } = await import('../src/pose.js');
  const { hairParams } = await import('../src/hair.js');
  const reqStyles = ['short-layered', 'buzz', 'bob', 'long-straight'];
  const acceptedStyles = reqStyles.filter((s) => {
    const p = hairParams({ style: s });
    return p && p.style === s;
  });
  const unknownFallbackOk = (hairParams({ style: 'no-such-style' })?.style === 'short-layered');
  const nullOk = hairParams(null) === null && hairParams({ style: 'none' }) === null;

  const savedSliders = { ...cc.state.sliders };
  const savedHair = cc.state.hair ? { ...cc.state.hair } : null;
  const savedSkin = cc.state.skin ? { ...cc.state.skin } : null;
  const shirtVis = cc.shirtMesh.visible, trousVis = cc.trousersMesh.visible;
  const hb = cc.data.boneIndex.mixamorigHead;
  const la = cc.data.boneIndex.mixamorigLeftArm, ra = cc.data.boneIndex.mixamorigRightArm;

  const headDrift = (restPos, posedPos) => {
    const J = cc.body.joints, Jh = [J[hb * 3], J[hb * 3 + 1], J[hb * 3 + 2]];
    cc.character.updateMatrixWorld(true);
    const M = cc.bones[hb].matrixWorld.elements;
    let w = 0;
    for (let v = 0; v < restPos.length; v += 3) {
      const dx = restPos[v] - Jh[0], dy = restPos[v + 1] - Jh[1], dz = restPos[v + 2] - Jh[2];
      const ex = M[12] + M[0] * dx + M[4] * dy + M[8] * dz;
      const ey = M[13] + M[1] * dx + M[5] * dy + M[9] * dz;
      const ez = M[14] + M[2] * dx + M[6] * dy + M[10] * dz;
      const dd = Math.hypot(posedPos[v] - ex, posedPos[v + 1] - ey, posedPos[v + 2] - ez);
      if (dd > w) w = dd;
    }
    return w * 1000;
  };

  try {
    if (acceptedStyles.length < reqStyles.length) {
      return {
        styleCount: acceptedStyles.length, acceptedStyles, missingStyles: reqStyles.filter((s) => !acceptedStyles.includes(s)),
        unknownFallbackOk, nullOk,
      };
    }

    // 1. Distinctness, groups, anti-scale cap-vs-strand crossings, and crown visibility on female neutral
    cc.setSkin({ color: '#d0a186', roughness: 0.72 });
    cc.setSliders({ gender: 0, height: 0, shoulders: 0, waist: 0, jawWidth: 0, noseLength: 0, eyeSpacing: 0 });
    await cc.whenIdle();
    const shoulderY = 0.5 * (cc.body.joints[la * 3 + 1] + cc.body.joints[ra * 3 + 1]);
    cc.shirtMesh.visible = false; cc.trousersMesh.visible = false;
    cc.setHair(null); cc.setRestPose();
    const baldLuma = crownLuma(cc);
    const styleStats = {};
    let minVertices = Infinity, maxCapStrandCrossings = 0, minCrownDeltaLuma = Infinity, hasStrandGroups = true;
    for (const s of reqStyles) {
      cc.setHair({ style: s, length: 0.5, volume: 0.5, color: '#3a271c' });
      cc.setRestPose();
      const h = cc.hair;
      const nv = h ? h.positions.length / 3 : 0;
      minVertices = Math.min(minVertices, nv);
      let minY = Infinity, maxY = -Infinity;
      for (let i = 1; i < h.positions.length; i += 3) {
        if (h.positions[i] < minY) minY = h.positions[i];
        if (h.positions[i] > maxY) maxY = h.positions[i];
      }
      const nGroups = h.groups ? h.groups.length : 0;
      if (s === 'buzz') { if (nGroups < 1) hasStrandGroups = false; }
      else if (nGroups < 2) hasStrandGroups = false;
      const csCross = hairCapStrandCrossings(h);
      if (csCross === null) { hasStrandGroups = false; maxCapStrandCrossings = 999999; }
      else maxCapStrandCrossings = Math.max(maxCapStrandCrossings, csCross);
      const cDelta = baldLuma - crownLuma(cc);
      minCrownDeltaLuma = Math.min(minCrownDeltaLuma, cDelta);
      styleStats[s] = {
        vertices: nv, triangles: h.index.length / 3, groups: nGroups,
        capStrandCrossings: csCross, minY: +minY.toFixed(4), maxY: +maxY.toFixed(4),
        crownDeltaLuma: +cDelta.toFixed(2),
      };
    }
    const bobBelowShortMm = (styleStats['short-layered'].minY - styleStats.bob.minY) * 1000;
    const longBelowBobMm = (styleStats.bob.minY - styleStats['long-straight'].minY) * 1000;
    const longBelowShoulder = styleStats['long-straight'].minY < shoulderY - 0.02;

    // 2. Off-grid body & closed-shirt penetration + crossings across 6 bodies x 4 styles x (rest + 12 unseen walk phases)
    cc.shirtMesh.visible = true; cc.trousersMesh.visible = true;
    const bodies = [];
    for (const gender of [0, 1]) {
      for (const v of [0, -1, 1]) bodies.push({ gender, height: v, shoulders: v, waist: v, jawWidth: 0, noseLength: 0, eyeSpacing: 0 });
    }
    const N_PHASES = 12;
    let maxBodyPenMm = 0, bodyPenSamples = 0, maxShirtInsideSamples = 0, totalShirtInsideSamples = 0;
    let maxHairShirtCrossings = 0, totalHairShirtCrossings = 0, maxBuzzStandoffMm = 0, maxShortHeadDriftMm = 0;
    const worstAt = {};

    for (const sliders of bodies) {
      cc.setSliders(sliders);
      await cc.whenIdle();
      // Snapshot generated rest hair for all 4 styles on this fitted body
      const hairs = {};
      let globalMinY = Infinity;
      for (const s of reqStyles) {
        cc.setHair({ style: s, length: 0.5, volume: 0.5, color: '#3a271c' });
        const h = cc.hair;
        hairs[s] = {
          params: h.params,
          positions: h.positions.slice(), index: h.index.slice(),
          skinIndex: h.skinIndex.slice(), skinWeight: h.skinWeight.slice(),
          groups: h.groups ? h.groups.map((g) => ({ ...g })) : null,
        };
        for (let i = 1; i < h.positions.length; i += 3) if (h.positions[i] < globalMinY) globalMinY = h.positions[i];
        if (s !== 'buzz') {
          const cs = hairCapStrandCrossings(hairs[s]);
          if (cs !== null && cs > maxCapStrandCrossings) { maxCapStrandCrossings = cs; worstAt.capStrand = { sliders, style: s, cs }; }
        }
      }
      const yCut = globalMinY - 0.14;
      const order = [];
      for (let k = 0; k < N_PHASES; k++) order.push(k);
      order.push(-1); // run walk phases before setRestPose() to avoid PropertyMixer cache quirk
      for (const k of order) {
        const phase = k < 0 ? -1 : (k + 0.37) / N_PHASES;
        if (k < 0) cc.setRestPose();
        else cc.setTime(cc.clipData.duration * phase);
        const surf = buildHairObstacleSurface(cc, yCut);
        for (const s of reqStyles) {
          const h = hairs[s];
          const H = k < 0 ? h.positions : skinPoints(h.positions, h.skinIndex, h.skinWeight, surf.cap.palette, new Float32Array(h.positions.length));
          const om = hairObstacleMetrics(cc, H, h, surf);
          if (om.maxBodyPenMm > maxBodyPenMm) { maxBodyPenMm = om.maxBodyPenMm; worstAt.bodyPen = { sliders, style: s, phase, mm: +om.maxBodyPenMm.toFixed(3) }; }
          bodyPenSamples += om.bodyPenSamples;
          if (om.shirtInsideSamples > maxShirtInsideSamples) { maxShirtInsideSamples = om.shirtInsideSamples; worstAt.shirtIn = { sliders, style: s, phase, n: om.shirtInsideSamples, mm: +om.maxShirtPenMm.toFixed(3) }; }
          totalShirtInsideSamples += om.shirtInsideSamples;
          if (om.hairShirtCrossings > maxHairShirtCrossings) { maxHairShirtCrossings = om.hairShirtCrossings; worstAt.shirtCross = { sliders, style: s, phase, n: om.hairShirtCrossings }; }
          totalHairShirtCrossings += om.hairShirtCrossings;
          if (s === 'buzz' && om.maxBodyDistMm > maxBuzzStandoffMm) { maxBuzzStandoffMm = om.maxBodyDistMm; worstAt.buzz = { sliders, phase, mm: +om.maxBodyDistMm.toFixed(3) }; }
          if ((s === 'short-layered' || s === 'buzz') && k >= 0) {
            const dr = headDrift(h.positions, H);
            if (dr > maxShortHeadDriftMm) { maxShortHeadDriftMm = dr; worstAt.drift = { sliders, style: s, phase, mm: +dr.toFixed(5) }; }
          }
        }
      }
    }

    // 3. JSON round-trip for every style with custom length/volume/color + GLB alphaMode MASK check
    let maxJsonDiffM = 0, jsonStylesOk = true;
    const mdiff = (a, b) => { if (!a || !b || a.length !== b.length) return Infinity; let mx = 0; for (let i = 0; i < a.length; i++) mx = Math.max(mx, Math.abs(a[i] - b[i])); return mx; };
    const customColors = ['#2b1e16', '#4a3525', '#7d3420', '#b89250'];
    cc.setSliders({ gender: 0.2, height: 0.15, shoulders: -0.2, waist: 0.1, jawWidth: 0, noseLength: 0, eyeSpacing: 0 });
    await cc.whenIdle();
    for (let i = 0; i < reqStyles.length; i++) {
      const s = reqStyles[i];
      cc.setHair({ style: s, length: 0.35 + 0.15 * i, volume: 0.3 + 0.15 * i, color: customColors[i] });
      const doc = cc.toJSON();
      const posA = cc.hair.positions.slice();
      cc.setHair(null);
      await cc.loadJSON(doc);
      const posB = cc.hair ? cc.hair.positions : null;
      maxJsonDiffM = Math.max(maxJsonDiffM, mdiff(posA, posB));
      if (cc.toJSON().hair?.style !== s) jsonStylesOk = false;
    }
    // Legacy omission -> 'short-layered'
    const legDoc = cc.toJSON(); delete legDoc.hair;
    await cc.loadJSON(legDoc);
    const legacyDefaultOk = cc.state.hair && cc.state.hair.style === 'short-layered';

    // GLB alphaMode MASK verification on 'short-layered' and 'long-straight'
    let glbMaskOk = true;
    const glbMats = {};
    for (const s of ['short-layered', 'long-straight']) {
      cc.setHair({ style: s, length: 0.5, volume: 0.5, color: '#3a271c' });
      const glb = parseGlb(await cc.exportGLB());
      const mats = glb.json.materials || [];
      const mc = mats.find((m) => m.name === 'hair-cap');
      const ms = mats.find((m) => m.name === 'hair-strands');
      const ok = !!(mc && mc.alphaMode === 'MASK' && mc.pbrMetallicRoughness?.baseColorTexture
        && ms && ms.alphaMode === 'MASK' && ms.pbrMetallicRoughness?.baseColorTexture);
      if (!ok) glbMaskOk = false;
      glbMats[s] = { cap: mc ? mc.alphaMode : null, strands: ms ? ms.alphaMode : null, images: (glb.json.images || []).length };
    }

    return {
      styleCount: acceptedStyles.length, acceptedStyles, unknownFallbackOk, nullOk,
      minVertices, hasStrandGroups, maxCapStrandCrossings,
      bobBelowShortMm: +bobBelowShortMm.toFixed(2),
      longBelowBobMm: +longBelowBobMm.toFixed(2),
      longBelowShoulder,
      maxBuzzStandoffMm: +maxBuzzStandoffMm.toFixed(3),
      minCrownDeltaLuma: +minCrownDeltaLuma.toFixed(2),
      bodiesChecked: bodies.length, phasesPerBody: N_PHASES + 1,
      maxBodyPenMm: +maxBodyPenMm.toFixed(4), bodyPenSamples,
      maxShirtInsideSamples, totalShirtInsideSamples,
      maxHairShirtCrossings, totalHairShirtCrossings,
      maxShortHeadDriftMm: +maxShortHeadDriftMm.toFixed(5),
      maxJsonDiffM, jsonStylesOk, legacyDefaultOk, glbMaskOk, glbMats,
      styleStats, worstAt,
    };
  } finally {
    cc.setHair(savedHair);
    if (savedSkin) cc.setSkin(savedSkin);
    cc.setSliders(savedSliders);
    cc.setTime(0);
    cc.shirtMesh.visible = shirtVis; cc.trousersMesh.visible = trousVis;
    await cc.whenIdle();
  }
}

// ------------------------------------------------------------------------------------------------ F4: gaze & upper-lip parity (iter 75)
/** Measure exact visible upper-eyelid Y above eyeball centre via front-Z ray casting over the pupil column. */
function upperEyelidCoverMm(cc) {
  const P = cc.body.positions, tris = cc.data.bodyTris;
  const gL = cc.data.meta.groups.find((g) => g.name === 'eye-l');
  const gR = cc.data.meta.groups.find((g) => g.name === 'eye-r');
  const eyeBox = (g) => {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = g.start; i < g.start + g.count; i++) {
      const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
    return { c: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], r: [(x1 - x0) / 2, (y1 - y0) / 2, (z1 - z0) / 2] };
  };
  const rayFrontZ = (local, x, y) => {
    let best = -Infinity;
    for (let t = 0; t < local.length; t += 3) {
      const a = local[t] * 3, b = local[t + 1] * 3, c = local[t + 2] * 3;
      const ax = P[a], ay = P[a + 1], bx = P[b], by = P[b + 1], cx = P[c], cy = P[c + 1];
      const v0x = cx - ax, v0y = cy - ay, v1x = bx - ax, v1y = by - ay, v2x = x - ax, v2y = y - ay;
      const den = v0x * v1y - v1x * v0y;
      if (Math.abs(den) < 1e-16) continue;
      const u = (v2x * v1y - v1x * v2y) / den; if (u < -1e-4 || u > 1.0001) continue;
      const v = (v0x * v2y - v2x * v0y) / den; if (v < -1e-4 || u + v > 1.0001) continue;
      const z = P[a + 2] + u * (P[c + 2] - P[a + 2]) + v * (P[b + 2] - P[a + 2]);
      if (z > best) best = z;
    }
    return best;
  };
  const measureOne = (g) => {
    const e = eyeBox(g), ec = e.c, er = e.r;
    const local = [];
    for (let t = 0; t < tris.length; t += 3) {
      const a = tris[t] * 3, b = tris[t + 1] * 3, c = tris[t + 2] * 3;
      if (Math.max(P[a], P[b], P[c]) < ec[0] - 0.008 || Math.min(P[a], P[b], P[c]) > ec[0] + 0.008) continue;
      if (Math.max(P[a + 1], P[b + 1], P[c + 1]) < ec[1] - 0.015 || Math.min(P[a + 1], P[b + 1], P[c + 1]) > ec[1] + 0.015) continue;
      if (Math.max(P[a + 2], P[b + 2], P[c + 2]) < ec[2] - 0.004) continue;
      local.push(tris[t], tris[t + 1], tris[t + 2]);
    }
    let lo = ec[1], hi = ec[1] + er[1] * 0.92;
    const isVis = (y) => {
      const ry = (y - ec[1]) / er[1];
      const ez = ec[2] + er[2] * Math.sqrt(Math.max(0, 1 - ry * ry));
      return rayFrontZ(local, ec[0], y) < ez - 0.0001;
    };
    for (let k = 0; k < 14; k++) { const m = 0.5 * (lo + hi); if (isVis(m)) lo = m; else hi = m; }
    const upLidMm = (0.5 * (lo + hi) - ec[1]) * 1000;
    const irisTopMm = er[1] * 0.475 * 1000;
    return { upLidMm, irisTopMm, coverMm: irisTopMm - upLidMm };
  };
  const L = measureOne(gL), R = measureOne(gR);
  return {
    left: L, right: R,
    upLidMm: 0.5 * (L.upLidMm + R.upLidMm),
    irisTopMm: 0.5 * (L.irisTopMm + R.irisTopMm),
    coverMm: 0.5 * (L.coverMm + R.coverMm),
    symDiffMm: Math.abs(L.upLidMm - R.upLidMm),
  };
}

/** Sample upper-vs-lower vertical ambient-occlusion shadow directly from an eye texture image/canvas (flipY=false). */
function eyeTexShadowMetrics(imgOrCanvas) {
  const S = imgOrCanvas.width, H = imgOrCanvas.height;
  const cv = document.createElement('canvas'); cv.width = S; cv.height = H;
  const g = cv.getContext('2d');
  // Support RGBA DataTexture pixels alongside HTML canvas and image sources.
  if (imgOrCanvas.data instanceof Uint8Array) {
    const rgba = new Uint8ClampedArray(imgOrCanvas.data.buffer, imgOrCanvas.data.byteOffset, imgOrCanvas.data.byteLength);
    g.putImageData(new ImageData(rgba, S, H), 0, 0);
  } else g.drawImage(imgOrCanvas, 0, 0);
  const d = g.getImageData(0, 0, S, H).data;
  const patchL = (u, v, rad = 4) => {
    const cx = Math.round(u * (S - 1)), cy = Math.round(v * (H - 1));
    let s = 0, n = 0;
    for (let dy = -rad; dy <= rad; dy++) for (let dx = -rad; dx <= rad; dx++) {
      const x = Math.max(0, Math.min(S - 1, cx + dx)), y = Math.max(0, Math.min(H - 1, cy + dy));
      const o = (y * S + x) * 4;
      s += 0.2126 * d[o] + 0.7152 * d[o + 1] + 0.0722 * d[o + 2]; n++;
    }
    return s / n;
  };
  // Symmetric pairs equidistant from optical axis (0.5, 0.5); top of eye is v < 0.5
  const uL = patchL(0.28, 0.34), uR = patchL(0.72, 0.34);
  const bL = patchL(0.28, 0.66), bR = patchL(0.72, 0.66);
  const uIris = patchL(0.50, 0.34, 6), bIris = patchL(0.50, 0.66, 6);
  return {
    upperScleraShadowLuma: +(0.5 * ((bL - uL) + (bR - uR))).toFixed(2),
    upperIrisShadowLuma: +(bIris - uIris).toFixed(2),
    lrDiff: +Math.abs((bL - uL) - (bR - uR)).toFixed(2),
  };
}

/** Measure rendered upper-lip vs lower-lip vs philtrum redness and luminance on the live WebGL portrait. */
function sampleUpperLowerLip(cc, gender) {
  const d = cc.data, P = cc.body.positions, N = cc.logicalNormals, nBody = d.bodyVertexCount;
  const gL = d.meta.groups.find((g) => g.name === 'eye-l'), gR = d.meta.groups.find((g) => g.name === 'eye-r');
  const midOf = (g) => { let a=[1e9,1e9,1e9],b=[-1e9,-1e9,-1e9]; for(let i=g.start;i<g.start+g.count;i++) for(let k=0;k<3;k++){a[k]=Math.min(a[k],P[i*3+k]);b[k]=Math.max(b[k],P[i*3+k]);} return [(a[0]+b[0])/2,(a[1]+b[1])/2,(a[2]+b[2])/2]; };
  const cL = midOf(gL), cR = midOf(gR);
  const mx = 0.5 * (cL[0] + cR[0]), my = 0.5 * (cL[1] + cR[1]), mz = 0.5 * (cL[2] + cR[2]);
  let crownY = -Infinity; for (let v = 0; v < nBody; v++) if (P[v * 3 + 1] > crownY) crownY = P[v * 3 + 1];
  const crownH = crownY - my;
  // Detect midline mouth cleft from normal-Y sign flip (identical to src/skin.js, no hardcoded vertex IDs)
  let upUnderY = null, upUnderNy = 0, loOverY = null, loOverNy = 0;
  for (let v = 0; v < nBody; v++) {
    const dx = P[v * 3] - mx, dy = P[v * 3 + 1] - my, dz = P[v * 3 + 2] - mz;
    if (Math.abs(dx) < 0.004 && dy < -0.54 * crownH && dy > -0.70 * crownH && dz > 0.024 && N[v * 3 + 2] > 0.15) {
      if (N[v * 3 + 1] < upUnderNy) { upUnderNy = N[v * 3 + 1]; upUnderY = P[v * 3 + 1]; }
    }
  }
  if (upUnderY !== null) {
    for (let v = 0; v < nBody; v++) {
      const dx = P[v * 3] - mx, dy = P[v * 3 + 1] - upUnderY, dz = P[v * 3 + 2] - mz;
      if (Math.abs(dx) < 0.004 && dy < 0.001 && dy > -0.008 && dz > 0.024 && N[v * 3 + 2] > 0.15) {
        if (N[v * 3 + 1] > loOverNy) { loOverNy = N[v * 3 + 1]; loOverY = P[v * 3 + 1]; }
      }
    }
  }
  const mouthY = (upUnderY !== null && loOverY !== null) ? 0.5 * (upUnderY + loOverY) : (my - 0.64 * crownH);
  // Midline upper vermilion border logical vertex redness (ly in [+10,+13.5] mm F / [+8,+11.2] mm M)
  const col = cc.skinTopo ? cc.skinTopo.logicalColors : null;
  let ubSum = 0, ubN = 0;
  const loMm = gender === 0 ? 10.0 : 8.0, hiMm = gender === 0 ? 13.5 : 11.2;
  if (col) {
    for (let v = 0; v < nBody; v++) {
      const dx = P[v * 3] - mx, lyMm = (P[v * 3 + 1] - mouthY) * 1000, dz = P[v * 3 + 2] - mz;
      if (Math.abs(dx) < 0.004 && lyMm >= loMm && lyMm <= hiMm && dz > 0.024 && N[v * 3 + 2] > 0.35) {
        ubSum += col[v * 3] - 0.5 * (col[v * 3 + 1] + col[v * 3 + 2]); ubN++;
      }
    }
  }
  const upperBorderRedness = ubN ? ubSum / ubN : 0;

  const savedPos = cc.camera.position.clone(), savedUp = cc.camera.up.clone(), savedTgt = cc.controls.target.clone();
  cc.camera.up.set(0, 1, 0);
  cc.controls.target.set(mx, my - 0.068, mz + 0.028);
  cc.camera.position.set(mx, my - 0.066, mz + 0.28);
  cc.camera.lookAt(cc.controls.target); cc.camera.updateMatrixWorld(true); cc.renderNow();
  const cv = cc.renderer.domElement, gl = cc.renderer.getContext();
  const W = cv.width, H = cv.height, buf = new Uint8Array(W * H * 4);
  gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, buf);
  const camSnap = cc.camera.clone(); camSnap.updateMatrixWorld(true);
  const patch = (pt, rx = 14, ry = 4) => {
    const v = camSnap.position.clone().set(pt[0], pt[1], pt[2]).project(camSnap);
    const cx = (v.x * 0.5 + 0.5) * W, cy = (v.y * 0.5 + 0.5) * H;
    let sR = 0, sG = 0, sB = 0, sL = 0, n = 0;
    for (let dy = -ry; dy <= ry; dy++) for (let dx = -rx; dx <= rx; dx++) {
      const px = Math.max(0, Math.min(W - 1, Math.round(cx + dx))), py = Math.max(0, Math.min(H - 1, Math.round(cy + dy)));
      const o = (py * W + px) * 4;
      const R = buf[o], G = buf[o + 1], B = buf[o + 2];
      sR += R; sG += G; sB += B; sL += 0.2126 * R + 0.7152 * G + 0.0722 * B; n++;
    }
    const mR = sR / n, mG = sG / n, mB = sB / n, sum = mR + mG + mB || 1;
    return { rFrac: mR / sum, luma: sL / n };
  };
  const philDy = gender === 0 ? -0.052 : -0.056;
  const phil = patch([mx, my + philDy, mz + 0.032], 8, 4);
  const up = patch([mx, mouthY + (gender === 0 ? 0.0068 : 0.0056), mz + 0.034], 12, 4);
  const lo = patch([mx, mouthY - (gender === 0 ? 0.0056 : 0.0050), mz + 0.034], 12, 4);
  cc.camera.position.copy(savedPos); cc.camera.up.copy(savedUp); cc.controls.target.copy(savedTgt); cc.controls.update();
  const upOverPhil = up.rFrac - phil.rFrac;
  const loOverPhil = lo.rFrac - phil.rFrac;
  const ratioDiff = loOverPhil > 1e-4 ? Math.abs(upOverPhil / loOverPhil - 1.0) : 99;
  const shadeDrop = lo.luma - up.luma;
  return {
    mouthYRelMm: +((mouthY - my) * 1000).toFixed(2),
    upperBorderRedness: +upperBorderRedness.toFixed(4),
    upOverPhil: +upOverPhil.toFixed(4),
    loOverPhil: +loOverPhil.toFixed(4),
    ratioDiff: +ratioDiff.toFixed(3),
    shadeDropLuma: +shadeDrop.toFixed(2),
    upLuma: +up.luma.toFixed(2), loLuma: +lo.luma.toFixed(2),
  };
}

/**
 * F4: relaxed gaze (female/male upper-eyelid iris cover + curved upper-eyelid AO shadow on
 * eyeTexture & exported GLB) and cohesive upper-lip vermilion coverage, shading, and philtrum safety.
 */
export async function f4(cc) {
  const savedSliders = { ...cc.state.sliders };
  const savedSkin = cc.state.skin ? { ...cc.state.skin } : null;
  const savedEyes = cc.state.eyes ? { ...cc.state.eyes } : null;
  const savedHair = cc.state.hair ? { ...cc.state.hair } : null;
  const shirtVis = cc.shirtMesh.visible, trousVis = cc.trousersMesh.visible;
  cc.shirtMesh.visible = false; cc.trousersMesh.visible = false;
  try {
    cc.setSkin({ color: '#d0a186', roughness: 0.72 });
    cc.setEyes({ color: '#785231' });
    cc.setHair(null);

    // 1. Upper-eyelid iris cover across gender = 0, 0.5, 1
    const lids = {};
    for (const [tag, g] of [['female', 0], ['mid', 0.5], ['male', 1]]) {
      cc.setSliders({ gender: g, height: 0, shoulders: 0, waist: 0, jawWidth: 0, noseLength: 0, eyeSpacing: 0 });
      cc.setRestPose();
      lids[tag] = upperEyelidCoverMm(cc);
    }
    const maxEyelidSymDiffMm = Math.max(lids.female.symDiffMm, lids.mid.symDiffMm, lids.male.symDiffMm);

    // 2. eyeTexture upper-eyelid AO shadow + GLB embedded PNG check (default brown + custom blue)
    const texBrown = eyeTexShadowMetrics(cc.eyeMaterial.map.image);
    const decodeGlbEye = async () => {
      const glb = parseGlb(await cc.exportGLB());
      const m = (glb.json.materials || []).find((x) => x.name === 'eye');
      const ti = m?.pbrMetallicRoughness?.baseColorTexture?.index;
      const ii = ti !== undefined ? glb.json.textures[ti].source : undefined;
      const bvi = ii !== undefined ? glb.json.images[ii].bufferView : undefined;
      if (bvi === undefined) return null;
      const bv = glb.json.bufferViews[bvi];
      const bytes = glb.bin.subarray(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength);
      const blob = new Blob([bytes], { type: 'image/png' });
      const bmp = await createImageBitmap(blob);
      const res = eyeTexShadowMetrics(bmp);
      bmp.close();
      return res;
    };
    cc.shirtMesh.visible = true; cc.trousersMesh.visible = true;
    const glbBrown = await decodeGlbEye();
    cc.setEyes({ color: '#356ea8' });
    const glbBlue = await decodeGlbEye();
    cc.setEyes({ color: '#785231' });
    cc.shirtMesh.visible = false; cc.trousersMesh.visible = false;
    const glbEyeShadowOk = !!(glbBrown && glbBlue
      && glbBrown.upperScleraShadowLuma >= 32 && glbBlue.upperScleraShadowLuma >= 32
      && glbBrown.upperIrisShadowLuma >= 15 && glbBlue.upperIrisShadowLuma >= 15);

    // 3. Upper-lip vermilion border, rendered contrast, balance, and downward shadow + philtrum leak + eyeSpacing invariance
    const lips = {};
    let minUpperBorderRedness = Infinity, minUpperLipOverPhiltrum = Infinity, maxUpperLowerRedRatioDiff = 0;
    let minUpperLipShadeDropLuma = Infinity, maxPhiltrumLeak = 0, maxLipEyeSpacingShiftMm = 0;
    for (const [tag, g] of [['female', 0], ['male', 1]]) {
      cc.setSliders({ gender: g, height: 0, shoulders: 0, waist: 0, jawWidth: 0, noseLength: 0, eyeSpacing: 0 });
      cc.setRestPose();
      const ul = sampleUpperLowerLip(cc, g);
      lips[tag] = ul;
      minUpperBorderRedness = Math.min(minUpperBorderRedness, ul.upperBorderRedness);
      minUpperLipOverPhiltrum = Math.min(minUpperLipOverPhiltrum, ul.upOverPhil);
      maxUpperLowerRedRatioDiff = Math.max(maxUpperLowerRedRatioDiff, ul.ratioDiff);
      minUpperLipShadeDropLuma = Math.min(minUpperLipShadeDropLuma, ul.shadeDropLuma);
      const cents = [];
      for (const es of [-1, 0, 1]) {
        cc.setSliders({ gender: g, height: 0, shoulders: 0, waist: 0, jawWidth: 0, noseLength: 0, eyeSpacing: es });
        cc.setRestPose();
        const lp = sampleLipPhiltrum(cc, g);
        maxPhiltrumLeak = Math.max(maxPhiltrumLeak, Math.abs(lp.philtrumLeak));
        if (lp.lipCentroidMm !== null) cents.push(lp.lipCentroidMm);
      }
      if (cents.length >= 2) maxLipEyeSpacingShiftMm = Math.max(maxLipEyeSpacingShiftMm, Math.max(...cents) - Math.min(...cents));
    }

    return {
      femaleIrisCoverMm: +lids.female.coverMm.toFixed(3),
      femaleUpLidMm: +lids.female.upLidMm.toFixed(3),
      midIrisCoverMm: +lids.mid.coverMm.toFixed(3),
      maleIrisCoverMm: +lids.male.coverMm.toFixed(3),
      maxEyelidSymDiffMm: +maxEyelidSymDiffMm.toFixed(3),
      eyeTexUpperShadowLuma: texBrown.upperScleraShadowLuma,
      eyeTexUpperIrisShadowLuma: texBrown.upperIrisShadowLuma,
      eyeTexShadowLrDiff: texBrown.lrDiff,
      glbBrown, glbBlue, glbEyeShadowOk,
      minUpperBorderRedness: +minUpperBorderRedness.toFixed(4),
      minUpperLipOverPhiltrum: +minUpperLipOverPhiltrum.toFixed(4),
      maxUpperLowerRedRatioDiff: +maxUpperLowerRedRatioDiff.toFixed(3),
      minUpperLipShadeDropLuma: +minUpperLipShadeDropLuma.toFixed(2),
      maxPhiltrumLeak: +maxPhiltrumLeak.toFixed(4),
      maxLipEyeSpacingShiftMm: +maxLipEyeSpacingShiftMm.toFixed(4),
      lips,
    };
  } finally {
    cc.setHair(savedHair);
    if (savedSkin) cc.setSkin(savedSkin);
    if (savedEyes) cc.setEyes(savedEyes);
    cc.setSliders(savedSliders);
    cc.setTime(0);
    cc.shirtMesh.visible = shirtVis; cc.trousersMesh.visible = trousVis;
    await cc.whenIdle();
  }
}
