// Trousers generated from a sewn-panel pattern: front and back leg panel for each leg, and a waistband.
//
//   body measurements + ease  ->  tape sections of the morphed body, level by level:
//     below the crotch one ring round each leg (hem, knee, thigh), above it one half ring per leg from the centre-front
//     seam round the side to the centre-back seam (seat, waist); the two centre seams run down the crotch curve to the
//     crotch point, which hangs `crotchDrop` below the body
//   each panel is that sheet of rings unrolled into its 2D pattern piece (cloth.js flattenGrid); the waistband is a
//   straight strip
//   sewn: outseams, inseams, crotch seam (front and back), waistband
//   -> relaxed towards the pattern's edge lengths with body collision -> skin weights from the body (each leg panel from
//   its own leg and the trunk) -> clearance over the clip.  All of that is the shared cloth code (cloth.js).
//
// `length` is a parameter of the same pattern: 0.95 reaches the ankle, 0.3 gives shorts.
// Nothing here is a hand-fitted mesh or an offset copy of the body: every vertex follows from tape sections of the
// current body, the pattern parameters and the clip.  Pure and deterministic.
import { TriMeshQuery, computeVertexNormals } from '../geom/closest.js';
import { planeSection, convexHull, perimeter, offsetConvex, closedCurve } from '../geom/section.js';
import { blendMatrix } from '../pose.js';
import { dist, mod, now, ClothBuilder, flattenGrid, clothStrain, relaxCloth, skinFromBody, clearOverClip, clothStats } from './cloth.js';
import { GARMENT_MATERIAL_DEFAULTS, hasGarmentMaterial, materialParams } from './material.js';

export const TROUSERS_DEFAULTS = {
  type: 'trousers',
  version: 1,
  // girth ease in metres (added to the body girth measured with a taut tape)
  ease: { waist: 0.02, seat: 0.06, thigh: 0.095, knee: 0.135, calf: 0.09, hem: 0.165 },
  rise: 0.6,              // top of the waistband: 0 = height of the hip joints, 1 = waist
  waistband: 0.035,       // height of the waistband (metres at 1.66 m stature)
  crotchDrop: 0.022,      // how far the crotch seam hangs below the body (metres at 1.66 m stature)
  length: 0.95,           // hem position as a fraction of the inside leg (crotch to ankle joint); 0.3 = shorts
  minClearance: 0.004,    // enforced against the body in the rest pose and over the clip
  relaxIterations: 24,
  clearanceEvening: { rounds: 3, reach: 1, passes: 4, strength: 0.5 },
  caughtRestart: true,
  pinchClearance: 0.003,
  flattening: 300,        // passes that unroll each leg panel into its 2D pattern piece
  resolution: { legColumns: 24, legRows: 28, riseRows: 10, bandRows: 2 },
};

export function trousersParams(p = {}) {
  const d = TROUSERS_DEFAULTS;
  return {
    type: 'trousers', version: 1,
    ease: { ...d.ease, ...(p.ease || {}) },
    rise: p.rise ?? d.rise,
    waistband: p.waistband ?? d.waistband,
    crotchDrop: p.crotchDrop ?? d.crotchDrop,
    length: p.length ?? d.length,
    minClearance: p.minClearance ?? d.minClearance,
    relaxIterations: p.relaxIterations ?? d.relaxIterations,
    clearanceEvening: { ...d.clearanceEvening, ...(p.clearanceEvening || {}) },
    caughtRestart: p.caughtRestart ?? d.caughtRestart,
    pinchClearance: p.pinchClearance ?? d.pinchClearance,
    flattening: p.flattening ?? d.flattening,
    resolution: { ...d.resolution, ...(p.resolution || {}) },
    ...(hasGarmentMaterial(p) ? { material: materialParams(p.material, GARMENT_MATERIAL_DEFAULTS.trousers) } : {}),
  };
}

const SIDES = ['Left', 'Right'];
const PANEL_NAMES = ['frontLeft', 'backLeft', 'frontRight', 'backRight', 'waistband'];
const MAX_DRAPE_DIST = 0.029;

/**
 * After clearance, let each column hang from its first row below the calf.
 * Check each proposed move at rest and across the sampled poses. Using the
 * same 29 mm limit as the draft keeps ankle widening local to the lower leg.
 */
function settleLowerLeg({
  bind, nv, Nl, Nh, pid, newId, yCut, yHem, axisX, axisZ, qAll, posed, sdist,
  skinIndex, skinWeight, vertElStart, vertEl, elOff, elV, moveCount, MAX_MOVES,
  minC, travelled, animStats,
}) {
  const maxDist = MAX_DRAPE_DIST, taperFrac = 0.92;
  if (yHem > yCut) { if (animStats) animStats.lowerLegSettled = 0; return 0; }
  const nPose = posed ? posed.length : 0;
  const seen = new Uint8Array(nv);
  const m = new Float64Array(12);
  let settledCount = 0;
  for (let side = 0; side < 2; side++) {
    const S = SIDES[side], sgn = side === 0 ? 1 : -1;
    for (let pOff = 0; pOff < 2; pOff++) {
      const panel = 2 * side + pOff;
      for (let j = 0; j <= Nh; j++) {
        let rRef = 0;
        for (let i = Nl - 1; i >= 0; i--) {
          const v = newId[pid(panel, i, j)];
          const bx = bind[v * 3], by = bind[v * 3 + 1], bz = bind[v * 3 + 2];
          if (by > yCut) continue;
          const ax = axisX(S, by), az = axisZ(S, by);
          const dx = bx - ax, dz = bz - az, r = Math.hypot(dx, dz);
          if (rRef === 0) { rRef = r; continue; }
          if (seen[v]) continue;
          seen[v] = 1;
          if (moveCount[v] >= MAX_MOVES || r < 1e-6) continue;
          const target = rRef * taperFrac;
          if (r >= target - 1e-6) continue;
          const e0 = vertElStart[v], nEl = vertElStart[v + 1] - e0;
          let touchesCaught = false;
          for (let k = 0; k < nEl && !touchesCaught; k++) {
            const el = vertEl[e0 + k];
            for (let o = elOff[el]; o < elOff[el + 1]; o++) if (moveCount[elV[o]] >= MAX_MOVES) { touchesCaught = true; break; }
          }
          if (touchesCaught) continue;
          let dr = target - r;
          // Suppress backward (-Z) expansion below the calf: posterior lower leg already holds full depth and
          // presses against the posterior thigh in deep knee flexion (e.g. kneeling/crouching), whereas lateral/
          // medial and anterior expansion stays C0-continuous and keeps ankle silhouette straight.
          const ux = dx / r, uz = Math.max(0, dz / r), dirLen = Math.hypot(ux, uz);
          if (dirLen < 1e-6) continue;
          if ((bx + ux * dr) * sgn < minC && ux * sgn < -1e-6) dr = Math.max(0, (sgn * minC - bx) / ux);
          if (dr <= 1e-6) continue;
          if (!qAll.closest(bx, by, bz, 0.2) || qAll.dist >= maxDist - 1e-6 || qAll.sd < minC) continue;
          const elCnt = new Uint8Array(nEl), restOthers = new Float64Array(nEl * 3);
          for (let k = 0; k < nEl; k++) {
            const el = vertEl[e0 + k];
            elCnt[k] = elOff[el + 1] - elOff[el];
            for (let o = elOff[el]; o < elOff[el + 1]; o++) {
              const u = elV[o];
              if (u === v) continue;
              restOthers[k * 3] += bind[u * 3]; restOthers[k * 3 + 1] += bind[u * 3 + 1]; restOthers[k * 3 + 2] += bind[u * 3 + 2];
            }
          }
          const mats = new Float64Array(nPose * 12), poseOthers = new Float64Array(nPose * nEl * 3);
          for (let ip = 0; ip < nPose; ip++) {
            const pal = posed[ip].pal;
            blendMatrix(pal, skinIndex, skinWeight, v, m);
            mats.set(m, ip * 12);
            for (let k = 0; k < nEl; k++) {
              const el = vertEl[e0 + k], dst = (ip * nEl + k) * 3;
              for (let o = elOff[el]; o < elOff[el + 1]; o++) {
                const u = elV[o];
                if (u === v) continue;
                blendMatrix(pal, skinIndex, skinWeight, u, m);
                const px = bind[u * 3], py = bind[u * 3 + 1], pz = bind[u * 3 + 2];
                poseOthers[dst] += m[0] * px + m[1] * py + m[2] * pz + m[3];
                poseOthers[dst + 1] += m[4] * px + m[5] * py + m[6] * pz + m[7];
                poseOthers[dst + 2] += m[8] * px + m[9] * py + m[10] * pz + m[11];
              }
            }
          }
          const okAt = (t) => {
            const x = bx + ux * dr * t, y = by, z = bz + uz * dr * t;
            if (!qAll.closest(x, y, z, 0.2) || qAll.sd < minC || qAll.dist > maxDist) return false;
            const vd0 = qAll.dist;
            for (let k = 0; k < nEl; k++) {
              const c = elCnt[k], mx = (restOthers[k * 3] + x) / c, my = (restOthers[k * 3 + 1] + y) / c, mz = (restOthers[k * 3 + 2] + z) / c;
              if (vd0 - Math.hypot(mx - x, my - y, mz - z) >= minC) continue;
              if (qAll.closest(mx, my, mz, 0.05) && qAll.sd < minC) return false;
            }
            for (let ip = 0; ip < nPose; ip++) {
              const { q, wind } = posed[ip], M = ip * 12;
              const px = mats[M] * x + mats[M + 1] * y + mats[M + 2] * z + mats[M + 3];
              const py = mats[M + 4] * x + mats[M + 5] * y + mats[M + 6] * z + mats[M + 7];
              const pz = mats[M + 8] * x + mats[M + 9] * y + mats[M + 10] * z + mats[M + 11];
              if (!q.closest(px, py, pz, 0.2) || q.dist < minC || q.dist > maxDist) return false;
              const vdp = q.dist;
              if (wind.count(px, py, pz) >= 1) return false;
              for (let k = 0; k < nEl; k++) {
                const c = elCnt[k], dst = (ip * nEl + k) * 3;
                const mx = (poseOthers[dst] + px) / c, my = (poseOthers[dst + 1] + py) / c, mz = (poseOthers[dst + 2] + pz) / c;
                if (vdp - Math.hypot(mx - px, my - py, mz - pz) >= minC) continue;
                if (sdist(q, wind, mx, my, mz) < minC) return false;
              }
            }
            return true;
          };
          let best = 0;
          if (okAt(1)) best = 1;
          else {
            let lo = 0, hi = 1;
            for (let it = 0; it < 10; it++) { const midT = 0.5 * (lo + hi); if (okAt(midT)) lo = midT; else hi = midT; }
            best = lo;
          }
          if (best > 0) {
            const step = dr * best;
            bind[v * 3] = bx + ux * step;
            bind[v * 3 + 2] = bz + uz * step;
            if (travelled) travelled[v] += dirLen * step;
            settledCount++;
          }
        }
      }
    }
  }
  if (animStats) animStats.lowerLegSettled = settledCount;
  return settledCount;
}

/**
 * Same input as fitShirt (see shirt.js): positions, bodyTris, bodyVertexCount, skinIndex, skinWeight, joints, boneNames,
 * waistHeight, stature, palettes, params (see TROUSERS_DEFAULTS), under (garments worn underneath), recheckAll.
 */
export function fitTrousers(input) {
  const t0 = now();
  const P = input.positions, tris = input.bodyTris, nBody = input.bodyVertexCount;
  const si = input.skinIndex, sw = input.skinWeight, J = input.joints;
  const prm = trousersParams(input.params);
  const res = prm.resolution;
  const bone = Object.fromEntries(input.boneNames.map((n, i) => [n, i]));
  const jt = (n) => { const i = bone['mixamorig' + n] * 3; return [J[i], J[i + 1], J[i + 2]]; };
  const scaleH = input.stature / 1.66;

  // ---- body parts: arms are left out of every section; each leg panel is skinned from its own leg and the trunk ----
  const weightOf = (test) => {
    const is = input.boneNames.map(test), w = new Float32Array(nBody);
    for (let v = 0; v < nBody; v++) for (let k = 0; k < 4; k++) if (is[si[v * 4 + k]]) w[v] += sw[v * 4 + k];
    return w;
  };
  const armW = weightOf((n) => /^mixamorig(Left|Right)(Arm|ForeArm|Hand)/.test(n));
  const legW = { Left: weightOf((n) => /^mixamorigLeft(UpLeg|Leg|Foot|Toe)/.test(n)), Right: weightOf((n) => /^mixamorigRight(UpLeg|Leg|Foot|Toe)/.test(n)) };
  const PART_T = 0.35;
  const lower = [], side = { Left: [], Right: [] };
  for (let t = 0; t < tris.length; t += 3) {
    const a = tris[t], b = tris[t + 1], c = tris[t + 2];
    if (Math.max(armW[a], armW[b], armW[c]) >= PART_T) continue;
    lower.push(a, b, c);
    if (Math.max(legW.Right[a], legW.Right[b], legW.Right[c]) < PART_T) side.Left.push(a, b, c);
    if (Math.max(legW.Left[a], legW.Left[b], legW.Left[c]) < PART_T) side.Right.push(a, b, c);
  }
  const normals = computeVertexNormals(P.subarray(0, nBody * 3), tris);
  const qAll = new TriMeshQuery(P, tris, 0.015, normals);
  const lowerT = Uint32Array.from(lower);
  const qLower = new TriMeshQuery(P, lowerT, 0.015, normals);
  const qSide = { Left: new TriMeshQuery(P, Uint32Array.from(side.Left), 0.015, normals), Right: new TriMeshQuery(P, Uint32Array.from(side.Right), 0.015, normals) };

  // ---- levels -------------------------------------------------------------------------------------------------
  const X1 = [1, 0, 0], Y1 = [0, 1, 0], Z1 = [0, 0, 1];
  const hip = { Left: jt('LeftUpLeg'), Right: jt('RightUpLeg') }, knee = { Left: jt('LeftLeg'), Right: jt('RightLeg') }, ankle = { Left: jt('LeftFoot'), Right: jt('RightFoot') };
  const yHip = (hip.Left[1] + hip.Right[1]) / 2, yKnee = (knee.Left[1] + knee.Right[1]) / 2, yAnkle = (ankle.Left[1] + ankle.Right[1]) / 2;
  // crotch: the lowest point of the trunk on the body's centre plane (averaged over points within 5 mm of the bottom)
  const mid = planeSection(P, lowerT, [0, 0, 0], X1, Z1, Y1);
  let yCrotch = Infinity;
  for (let i = 0; i < mid.length; i += 2) if (mid[i + 1] > yKnee && mid[i + 1] < yCrotch) yCrotch = mid[i + 1];
  if (!(yCrotch < Infinity)) throw new Error('trousers: no crotch point found on the centre plane');
  let zSum = 0, zCnt = 0;
  for (let i = 0; i < mid.length; i += 2) if (mid[i + 1] > yKnee && mid[i + 1] <= yCrotch + 0.005) { zSum += mid[i]; zCnt++; }
  const zCrotch = zSum / zCnt;
  const yK = yCrotch - prm.crotchDrop * scaleH;                       // level of the crotch point of the trousers
  const yTop = yHip + prm.rise * (input.waistHeight - yHip), bandH = prm.waistband * scaleH, yBand = yTop - bandH;
  const yHem = yK - prm.length * (yK - yAnkle);
  if (!(yBand > yK + 0.03)) throw new Error('trousers: rise too low for this body');
  const minC = prm.minClearance, TAU = 2 * Math.PI;
  // cloth-to-tape distance at each height: the girth ease there, spread round the tape
  const yCalf = yAnkle + 0.62 * (yKnee - yAnkle);
  const easeKnots = [[yAnkle, prm.ease.hem], [yCalf, prm.ease.calf], [yKnee, prm.ease.knee], [yK, prm.ease.thigh], [yHip, prm.ease.seat], [yBand, prm.ease.waist]];
  const easeAt = (y) => {
    if (y <= easeKnots[0][0]) return easeKnots[0][1];
    for (let k = 1; k < easeKnots.length; k++) if (y <= easeKnots[k][0]) { const a = easeKnots[k - 1], b = easeKnots[k]; return a[1] + (b[1] - a[1]) * (y - a[0]) / (b[0] - a[0]); }
    return easeKnots[easeKnots.length - 1][1];
  };
  const dAt = (y) => Math.max(minC, easeAt(y) / TAU);
  // the line a leg hangs on (ankle, knee and hip joint): the seams and vertical leg drape refer to it
  const axisAt = (S, y, c) => {
    const a = ankle[S], k = knee[S], h = hip[S];
    if (y >= h[1]) return h[c];
    if (y >= k[1]) return k[c] + (h[c] - k[c]) * (y - k[1]) / (h[1] - k[1]);
    if (y >= a[1]) return a[c] + (k[c] - a[c]) * (y - a[1]) / (k[1] - a[1]);
    return a[c];
  };
  const axisX = (S, y) => axisAt(S, y, 0);
  const axisZ = (S, y) => axisAt(S, y, 2);

  // ---- tape sections ---------------------------------------------------------------------------------------------
  const sectionAt = (y) => planeSection(P, lowerT, [0, y, 0], Y1, X1, Z1);
  /** taut tape round the whole lower body at height y: its girth and where it crosses the centre plane in front and behind */
  const fullRing = (y) => {
    const hull = convexHull(sectionAt(y)), cross = closedCurve(hull).crossU(0);
    let zF = -Infinity, zB = Infinity;
    for (const c of cross) { if (c.v > zF) zF = c.v; if (c.v < zB) zB = c.v; }
    return { girth: perimeter(hull), zF, zB };
  };
  // Centre seams (the crotch J-curve): follow the whole-body bridging tape fullRing(y) down through the seat and
  // front groin (avoiding dipping into the buttock cleft or groin), and turn smoothly under to zCrotch over the
  // lower fork fraction of [yK, yHip], keeping the offset cloth within 35 mm of the body so clearance never snaps it back.
  const ringHip = fullRing(yHip);
  const FORK_FRAC = 0.28;
  const capSeamZ = (y, zTarget, dir, d) => {
    const ok = (z) => !qLower.closest(0, y, z + dir * d, 0.12) || qLower.dist <= 0.036;
    if (ok(zTarget)) return zTarget;
    if (!ok(zCrotch)) return zCrotch;
    let lo = zCrotch, hi = zTarget;
    for (let it = 0; it < 8; it++) { const m = 0.5 * (lo + hi); if (ok(m)) lo = m; else hi = m; }
    return lo;
  };
  const seamZ = (y) => {
    if (y <= yK) return [zCrotch, zCrotch];
    const r = fullRing(y);
    if (y >= yHip) return [r.zF, r.zB];
    const f = Math.max(0, (y - yK) / (yHip - yK));
    const u = Math.min(1, f / FORK_FRAC);
    const s = u * (2 - u);
    const d = dAt(y);
    return [
      capSeamZ(y, zCrotch + (r.zF - zCrotch) * s, 1, d),
      capSeamZ(y, zCrotch + (r.zB - zCrotch) * s, -1, d),
    ];
  };
  const tmp = [0, 0];
  /** one leg's part of the cloth at height y: a closed ring round the leg below the crotch level, a half ring from centre front to centre back above it */
  const legRing = (S, y, half) => {
    const sgn = S === 'Left' ? 1 : -1, d = dAt(y), all = sectionAt(y), pts = [];
    let xMed = Infinity;
    for (let i = 0; i < all.length; i += 2) if (all[i] * sgn > 0) {
      pts.push(all[i], all[i + 1]);
      if (all[i] * sgn < xMed) xMed = all[i] * sgn;
    }
    let girth = 0;
    if (!half) girth = perimeter(convexHull(pts));
    else { const [zF, zB] = seamZ(y); pts.push(0, zF, 0, zB); }
    const hull = convexHull(pts);
    let cx = 0;
    for (let i = 0; i < hull.length; i += 2) cx += hull[i];
    cx /= hull.length / 2;
    const cz = axisZ(S, y);
    let poly = offsetConvex(hull, d);
    let xCap = -Infinity;
    if (!half && xMed < Infinity) {
      // trim only excess ease beyond minC on the medial side so the leg ring does not push across x = 0 into the opposite thigh
      xCap = Math.min(0, xMed - minC);
      let trimmed = false;
      for (let i = 0; i < poly.length; i += 2) if (poly[i] * sgn < xCap) { poly[i] = sgn * xCap; trimmed = true; }
      if (trimmed) poly = convexHull(poly);
    }
    const curve = closedCurve(poly), L = curve.length;
    const sO = curve.arcAtAngle(cx, cz, sgn > 0 ? 0 : Math.PI);            // outseam: abreast of the leg's line, on the outside
    let sF, sB;                                                            // front and back end of the ring: inseam, or the centre seams
    if (!half) sF = sB = curve.arcAtAngle(cx, cz, sgn > 0 ? Math.PI : 0);
    else {
      const cr = curve.crossU(0);
      if (cr.length < 2) throw new Error(`trousers: half ring at ${y.toFixed(3)} does not reach the centre plane`);
      let f = cr[0], b = cr[0];
      for (const c of cr) { if (c.v > f.v) f = c; if (c.v < b.v) b = c; }
      sF = f.s; sB = b.s;
    }
    // the hull runs counter-clockwise seen from above (x to z): outside -> front -> inside -> back on the left leg
    const Hf = sgn > 0 ? mod(sF - sO, L) : mod(sO - sF, L), Hb = sgn > 0 ? mod(sO - sB, L) : mod(sB - sO, L);
    const at = (s) => { curve.at(s, tmp); return [tmp[0], y, tmp[1]]; };
    return {
      y, d, girth, Hf, Hb, xCap,
      front: (f) => at(sF - sgn * Hf * f),          // f: 0 = inseam / centre front, 1 = outseam
      back: (f) => at(sO - sgn * Hb * f),           // f: 0 = outseam, 1 = inseam / centre back
    };
  };

  // ---- panels: laid on the body ----------------------------------------------------------------------------------
  const Nh = res.legColumns / 2, Nl = res.legRows, Nr = res.riseRows, Nt = Nl + Nr, Nb = res.bandRows, Mb = 4 * Nh;
  const perPanel = (Nt + 1) * (Nh + 1), nRaw = 4 * perPanel + (Nb + 1) * (Mb + 1);
  const pid = (panel, i, j) => panel * perPanel + i * (Nh + 1) + j;
  const bid = (r, c) => 4 * perPanel + r * (Mb + 1) + c;
  const cloth = new ClothBuilder(nRaw);
  const { raw3, raw2, rawPart } = cloth;
  const rawSide = new Uint8Array(nRaw);                   // 1 = left leg panel, 2 = right leg panel, 0 = waistband
  const yRow = (i) => (i <= Nl ? yHem + (yK - yHem) * i / Nl : yK + (yBand - yK) * (i - Nl) / Nr);
  // Straight-hanging trouser leg drape: build eased rings along the full leg above the foot [yLegBot, yK], take the
  // upper convex hull of each column's radius r(y) around the leg axis (bridging the knee hollow and under-calf
  // concavity, capped at MAX_DRAPE_DIST from the leg's skin and respecting the medial cap), then sample at yRow(i) so
  // every length shares the same trouser silhouette.
  const yLegBot = Math.min(yHem, yK - 0.95 * (yK - yAnkle));
  // Clamp the reference leg bottom above the foot/heel bulge (at least 0.04*(yK-yAnkle) above yAnkle) so the ankle
  // section never slices into the foot when building the upper convex hull.
  const yEnvBot = Math.max(yLegBot, yAnkle + 0.05 * (yK - yAnkle));
  const rings = { Left: [], Right: [] };
  SIDES.forEach((S, k) => {
    const sgn = S === 'Left' ? 1 : -1, qS = qSide[S];
    const fullY = new Float64Array(Nl + 1), xCaps = new Float64Array(Nl + 1);
    const fullF = Array.from({ length: Nl + 1 }, () => new Array(Nh + 1));
    const fullB = Array.from({ length: Nl + 1 }, () => new Array(Nh + 1));
    for (let m = 0; m <= Nl; m++) {
      const y = yEnvBot + (yK - yEnvBot) * m / Nl;
      fullY[m] = y;
      const R = legRing(S, y, false);
      xCaps[m] = R.xCap;
      for (let j = 0; j <= Nh; j++) { fullF[m][j] = R.front(j / Nh); fullB[m][j] = R.back(j / Nh); }
    }
    const liftColumns = (grid) => {
      const r = new Float64Array(Nl + 1), dx = new Float64Array(Nl + 1), dz = new Float64Array(Nl + 1);
      for (let j = 0; j <= Nh; j++) {
        for (let m = 0; m <= Nl; m++) {
          const p = grid[m][j], ax = axisX(S, fullY[m]), az = axisZ(S, fullY[m]);
          dx[m] = p[0] - ax; dz[m] = p[2] - az; r[m] = Math.hypot(dx[m], dz[m]);
        }
        const h = [];
        for (let m = 0; m <= Nl; m++) {
          while (h.length >= 2) {
            const i0 = h[h.length - 2], i1 = h[h.length - 1];
            if ((fullY[i1] - fullY[i0]) * (r[m] - r[i0]) - (r[i1] - r[i0]) * (fullY[m] - fullY[i0]) >= 0) h.pop();
            else break;
          }
          h.push(m);
        }
        for (let seg = 0; seg < h.length - 1; seg++) {
          const a = h[seg], b = h[seg + 1];
          for (let m = a + 1; m < b; m++) {
            const rEnv = r[a] + (r[b] - r[a]) * (fullY[m] - fullY[a]) / (fullY[b] - fullY[a]);
            let dr = rEnv - r[m];
            if (dr <= 1e-6 || r[m] < 1e-6) continue;
            const p = grid[m][j], ux = dx[m] / r[m], uz = dz[m] / r[m];
            if (xCaps[m] > -Infinity && (p[0] + ux * dr) * sgn < xCaps[m] && ux * sgn < -1e-6) {
              dr = Math.max(0, (sgn * xCaps[m] - p[0]) / ux);
            }
            if (dr <= 1e-6) continue;
            const ok = (t) => qS.closest(p[0] + ux * dr * t, p[1], p[2] + uz * dr * t, 0.2) && qS.dist <= MAX_DRAPE_DIST;
            let best = 0;
            if (ok(1)) best = 1;
            else if (ok(0)) {
              let lo = 0, hi = 1;
              for (let it = 0; it < 8; it++) { const midT = 0.5 * (lo + hi); if (ok(midT)) lo = midT; else hi = midT; }
              best = lo;
            }
            if (best > 0) grid[m][j] = [p[0] + ux * dr * best, p[1], p[2] + uz * dr * best];
          }
        }
      }
    };
    liftColumns(fullF);
    liftColumns(fullB);
    const sampleGrid = (grid, y, j) => {
      const f = Math.max(0, Math.min(Nl, (y - yEnvBot) / (yK - yEnvBot) * Nl));
      const m0 = Math.min(Nl - 1, Math.floor(f)), w = f - m0, a = grid[m0][j], b = grid[m0 + 1][j];
      return [a[0] + (b[0] - a[0]) * w, y, a[2] + (b[2] - a[2]) * w];
    };
    for (let i = 0; i <= Nt; i++) {
      const y = yRow(i), R = legRing(S, y, i >= Nl);
      rings[S].push(R);
      for (let j = 0; j <= Nh; j++) {
        raw3[pid(2 * k, i, j)] = i < Nl ? sampleGrid(fullF, y, j) : R.front(j / Nh);
        raw3[pid(2 * k + 1, i, j)] = i < Nl ? sampleGrid(fullB, y, j) : R.back(j / Nh);
        rawPart[pid(2 * k, i, j)] = 2 * k; rawPart[pid(2 * k + 1, i, j)] = 2 * k + 1;
        rawSide[pid(2 * k, i, j)] = rawSide[pid(2 * k + 1, i, j)] = k + 1;
      }
    }
  });
  // Unify the four crotch-fork corners to their welded position before 2D flattening so flattenGrid measures the true
  // sewn edge lengths and relaxCloth does not pull the lower crotch rise inward like a drawstring.
  {
    const cIds = [pid(0, Nl, 0), pid(1, Nl, Nh), pid(2, Nl, 0), pid(3, Nl, Nh)];
    let cx = 0, cy = 0, cz = 0;
    for (const id of cIds) { cx += raw3[id][0]; cy += raw3[id][1]; cz += raw3[id][2]; }
    const cp = [cx / 4, cy / 4, cz / 4];
    for (const id of cIds) raw3[id] = cp;
  }
  // waistband: round the body from centre back over the left side, centre front and the right side back to centre back
  const bandRings = [];
  for (let r = 0; r <= Nb; r++) {
    const y = yBand + bandH * r / Nb, RL = legRing('Left', y, true), RR = legRing('Right', y, true);
    bandRings.push({ y, length: RL.Hf + RL.Hb + RR.Hf + RR.Hb });
    for (let c = 0; c <= Mb; c++) {
      raw3[bid(r, c)] = c <= Nh ? RL.back((Nh - c) / Nh) : c <= 2 * Nh ? RL.front((2 * Nh - c) / Nh) : c <= 3 * Nh ? RR.front((c - 2 * Nh) / Nh) : RR.back((c - 3 * Nh) / Nh);
      rawPart[bid(r, c)] = 4;
    }
  }

  // ---- 2D pattern ------------------------------------------------------------------------------------------------
  const flatten = [], panelOutline = {};
  for (let panel = 0; panel < 4; panel++) {
    const g3 = (i, j) => raw3[pid(panel, i, j)], jc = Nh >> 1;
    // start: each point at its distance along its row from the middle column and along its column from the hem
    const X0 = new Float64Array((Nt + 1) * (Nh + 1)), Y0 = new Float64Array((Nt + 1) * (Nh + 1));
    for (let i = 0; i <= Nt; i++) {
      const o = i * (Nh + 1);
      for (let j = jc + 1; j <= Nh; j++) X0[o + j] = X0[o + j - 1] + dist(g3(i, j), g3(i, j - 1));
      for (let j = jc - 1; j >= 0; j--) X0[o + j] = X0[o + j + 1] - dist(g3(i, j), g3(i, j + 1));
      if (i > 0) for (let j = 0; j <= Nh; j++) Y0[o + j] = Y0[o - (Nh + 1) + j] + dist(g3(i, j), g3(i - 1, j));
    }
    const fl = flattenGrid({ rows: Nt, cols: Nh, p3: g3, init: (i, j) => [X0[i * (Nh + 1) + j], Y0[i * (Nh + 1) + j]], iterations: prm.flattening });
    for (let i = 0; i <= Nt; i++) for (let j = 0; j <= Nh; j++) raw2[pid(panel, i, j)] = fl.at(i, j);
    flatten.push({ panel: PANEL_NAMES[panel], iterations: fl.iterations, lengthErrorBefore: fl.lengthErrorBefore, lengthErrorAfter: fl.lengthErrorAfter, invertedTriangles: fl.invertedTriangles });
    const out = [];
    for (let j = 0; j <= Nh; j++) out.push(raw2[pid(panel, 0, j)]);
    for (let i = 1; i <= Nt; i++) out.push(raw2[pid(panel, i, Nh)]);
    for (let j = Nh - 1; j >= 0; j--) out.push(raw2[pid(panel, Nt, j)]);
    for (let i = Nt - 1; i >= 1; i--) out.push(raw2[pid(panel, i, 0)]);
    panelOutline[PANEL_NAMES[panel]] = out;
  }
  // the waistband is a straight strip as long as the body is round at its middle
  const bandLength = bandRings.reduce((s, r) => s + r.length, 0) / bandRings.length;
  for (let r = 0; r <= Nb; r++) for (let c = 0; c <= Mb; c++) raw2[bid(r, c)] = [-bandLength / 2 + bandLength * c / Mb, bandH * r / Nb];
  panelOutline.waistband = [[-bandLength / 2, 0], [bandLength / 2, 0], [bandLength / 2, bandH], [-bandLength / 2, bandH]];

  // ---- sewing ----------------------------------------------------------------------------------------------------
  const seams = [];
  for (let k = 0; k < 2; k++) {
    const F = 2 * k, B = 2 * k + 1, name = SIDES[k].toLowerCase();
    for (let i = 0; i <= Nt; i++) cloth.sew(pid(F, i, Nh), pid(B, i, 0));
    for (let i = 0; i <= Nl; i++) cloth.sew(pid(F, i, 0), pid(B, i, Nh));
    seams.push({ name: `outseam-${name}`, a: `${PANEL_NAMES[F]}.side`, b: `${PANEL_NAMES[B]}.side`, vertices: Nt + 1 }, { name: `inseam-${name}`, a: `${PANEL_NAMES[F]}.inside`, b: `${PANEL_NAMES[B]}.inside`, vertices: Nl + 1 });
  }
  for (let i = Nl; i <= Nt; i++) { cloth.sew(pid(0, i, 0), pid(2, i, 0)); cloth.sew(pid(1, i, Nh), pid(3, i, Nh)); }
  seams.push({ name: 'crotch-front', a: 'frontLeft.centre', b: 'frontRight.centre', vertices: Nr + 1 }, { name: 'crotch-back', a: 'backLeft.centre', b: 'backRight.centre', vertices: Nr + 1 });
  for (let c = 0; c <= Mb; c++) cloth.sew(bid(0, c), c <= Nh ? pid(1, Nt, Nh - c) : c <= 2 * Nh ? pid(0, Nt, 2 * Nh - c) : c <= 3 * Nh ? pid(2, Nt, c - 2 * Nh) : pid(3, Nt, c - 3 * Nh));
  for (let r = 0; r <= Nb; r++) cloth.sew(bid(r, 0), bid(r, Mb));
  seams.push({ name: 'waistband', a: 'waistband.lower-edge', b: 'backLeft.top + frontLeft.top + frontRight.top + backRight.top', vertices: Mb + 1 }, { name: 'waistband-centre-back', a: 'waistband.end', b: 'waistband.end', vertices: Nb + 1 });
  cloth.weld();
  const { nv, pos, uv, part, seamVertex } = cloth;
  const sides = new Uint8Array(nv);
  for (let i = 0; i < nRaw; i++) sides[cloth.newId[i]] |= rawSide[i];

  // ---- triangles and pattern rest lengths ------------------------------------------------------------------------
  for (let panel = 0; panel < 4; panel++) {
    const i0 = Nl >> 1, j0 = Nh >> 1;
    const flip = !cloth.outward(pid(panel, i0, j0), pid(panel, i0, j0 + 1), pid(panel, i0 + 1, j0 + 1), qAll);
    for (let i = 0; i < Nt; i++) for (let j = 0; j < Nh; j++) cloth.quad(pid(panel, i, j), pid(panel, i, j + 1), pid(panel, i + 1, j + 1), pid(panel, i + 1, j), flip);
  }
  {
    const flip = !cloth.outward(bid(0, Nh >> 1), bid(0, (Nh >> 1) + 1), bid(1, (Nh >> 1) + 1), qAll);
    for (let r = 0; r < Nb; r++) for (let c = 0; c < Mb; c++) cloth.quad(bid(r, c), bid(r, c + 1), bid(r + 1, c + 1), bid(r + 1, c), flip);
  }
  // UV-only vertical seam-height equalisation across front/back leg seams (never mutates raw2, rest
  // lengths, or simulation geometry): independent flattenGrid passes can shift front and back leg
  // seams by 5-15 mm in flattened y; blending each paired midpoint y across the row keeps vertical
  // grain/pinstripes plumb while matching horizontal stripes across both outseam and inseam.
  const rawUV = cloth.rawUV = new Array(nRaw);
  for (let i = 0; i < nRaw; i++) rawUV[i] = [raw2[i][0], raw2[i][1]];
  for (let k = 0; k < 2; k++) {
    const F = 2 * k, B = 2 * k + 1;
    const dInCrotchF = 0.5 * (raw2[pid(F, Nl, 0)][1] + raw2[pid(B, Nl, Nh)][1]) - raw2[pid(F, Nl, 0)][1];
    const dInCrotchB = -dInCrotchF;
    for (let i = 0; i <= Nt; i++) {
      const yOut = 0.5 * (raw2[pid(F, i, Nh)][1] + raw2[pid(B, i, 0)][1]);
      const dOutF = yOut - raw2[pid(F, i, Nh)][1];
      const dOutB = yOut - raw2[pid(B, i, 0)][1];
      let dInF, dInB;
      if (i <= Nl) {
        const yIn = 0.5 * (raw2[pid(F, i, 0)][1] + raw2[pid(B, i, Nh)][1]);
        dInF = yIn - raw2[pid(F, i, 0)][1];
        dInB = yIn - raw2[pid(B, i, Nh)][1];
      } else {
        const decay = 1 - (i - Nl) / Math.max(1, Nr);
        dInF = dInCrotchF * decay;
        dInB = dInCrotchB * decay;
      }
      for (let j = 0; j <= Nh; j++) {
        const f = j / Nh;
        rawUV[pid(F, i, j)][1] = raw2[pid(F, i, j)][1] + dInF * (1 - f) + dOutF * f;
        rawUV[pid(B, i, j)][1] = raw2[pid(B, i, j)][1] + dOutB * (1 - f) + dInB * f;
      }
    }
  }
  cloth.finish();
  const { index, ne, eA, eB, eL, boundary } = cloth;
  const strainBefore = clothStrain(pos, eA, eB, eL);
  const stages = input.debug ? { arranged: Float64Array.from(pos) } : null;
  const tArrange = now();

  // ---- relax, skin, clear (shared cloth code) ----------------------------------------------------------------------
  // One-sided groin/buttock-cleft bridge during relaxation: prevents spring relaxation from bowstringing the curved
  // centre-front and centre-back crotch seams (and their immediate neighbour columns) backward into the groin or
  // forward into the buttock cleft across empty air.
  const bridgeF = [], bridgeB = [];
  for (let i = Nl + 1; i < Nt; i++) {
    for (const r of [pid(0, i, 0), pid(0, i, 1), pid(2, i, 1)]) { const v = cloth.newId[r]; bridgeF.push([v, pos[v * 3 + 1], pos[v * 3 + 2]]); }
    for (const r of [pid(1, i, Nh), pid(1, i, Nh - 1), pid(3, i, Nh - 1)]) { const v = cloth.newId[r]; bridgeB.push([v, pos[v * 3 + 1], pos[v * 3 + 2]]); }
  }
  for (let it = 0; it < prm.relaxIterations; it++) {
    relaxCloth(pos, nv, eA, eB, eL, 1, qAll, minC);
    for (const [v, y0, z0] of bridgeF) { if (pos[v * 3 + 2] < z0) pos[v * 3 + 2] = z0; if (pos[v * 3 + 1] > y0) pos[v * 3 + 1] = y0; }
    for (const [v, y0, z0] of bridgeB) { if (pos[v * 3 + 2] > z0) pos[v * 3 + 2] = z0; if (pos[v * 3 + 1] > y0) pos[v * 3 + 1] = y0; }
  }
  const strainAfter = clothStrain(pos, eA, eB, eL);
  if (stages) stages.relaxed = Float64Array.from(pos);
  const tRelax = now();
  const nb = input.boneNames.length;
  // a leg panel is skinned from its own leg and the trunk (never from the other leg, however near); the centre seams and the waistband from both
  const { skinIndex, skinWeight, nbrStart, nbr } = skinFromBody({ pos, nv, nb, si, sw, eA, eB, qAll,
    queryFor: (v) => (sides[v] === 1 ? qSide.Left : sides[v] === 2 ? qSide.Right : qLower) });
  const tWeights = now();
  const yLowerCut = yAnkle + 0.55 * (yKnee - yAnkle);
  const { bind, animStats } = clearOverClip({
    input, P, tris, nBody, si, sw, prm, nv, pos, index, eA, eB, skinIndex, skinWeight, nbrStart, nbr, part, tWeights,
    under: input.under || [], maxStandoff: 0.038,
    afterClear: (ctx) => settleLowerLeg({ ...ctx, nv, Nl, Nh, pid, newId: cloth.newId, yCut: yLowerCut, yHem, axisX, axisZ, qAll, skinIndex, skinWeight }),
  });
  const tAnim = now();
  const { minD, maxD } = clothStats(bind, nv, qAll, boundary, index, uv);
  // pattern area: the pieces themselves (uv of a seam vertex is its place in one of the pieces it joins)
  let area2 = bandLength * bandH;
  for (let panel = 0; panel < 4; panel++) for (let i = 0; i < Nt; i++) for (let j = 0; j < Nh; j++) {
    const a = raw2[pid(panel, i, j)], b = raw2[pid(panel, i, j + 1)], c = raw2[pid(panel, i + 1, j + 1)], d = raw2[pid(panel, i + 1, j)];
    area2 += Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2 + Math.abs((c[0] - a[0]) * (d[1] - a[1]) - (c[1] - a[1]) * (d[0] - a[0])) / 2;
  }

  const round = (x) => Math.round(x * 1e5) / 1e5;
  const outline = (pts) => pts.map((p) => [round(p[0]), round(p[1])]);
  const colLen = (panel, j, i0, i1) => { let l = 0; for (let i = i0; i < i1; i++) l += dist(raw3[pid(panel, i, j)], raw3[pid(panel, i + 1, j)]); return l; };
  const iKnee = Math.max(0, Math.min(Nl, Math.round(Nl * (yKnee - yHem) / (yK - yHem))));
  return {
    positions: bind,
    index: Uint32Array.from(index),
    name: 'Trousers',
    uv, skinIndex, skinWeight, part, boundary, seamVertex,
    renderIndex: cloth.renderIndex, renderToWelded: cloth.renderToWelded, renderUV: cloth.renderUV,
    renderPart: cloth.renderPart, uvScale: cloth.uvScale, uvPanels: cloth.uvPanels,
    edges: { a: eA, b: eB, rest: eL },
    ...(stages ? { stages } : {}),
    pattern: {
      units: 'metres',
      measurements: {
        waistbandGirth: round(fullRing(yBand + bandH / 2).girth), seatGirth: round(ringHip.girth),
        thighGirthLeft: round(rings.Left[Nl - 1].girth), thighGirthRight: round(rings.Right[Nl - 1].girth),
        kneeGirthLeft: round(yHem < yKnee ? rings.Left[iKnee].girth : 0), kneeGirthRight: round(yHem < yKnee ? rings.Right[iKnee].girth : 0),
        hemGirthLeft: round(rings.Left[0].girth), hemGirthRight: round(rings.Right[0].girth),
        waistbandTopHeight: round(yTop), hipJointHeight: round(yHip), crotchHeight: round(yK), bodyCrotchHeight: round(yCrotch), kneeHeight: round(yKnee), hemHeight: round(yHem),
        insideLeg: round(colLen(0, 0, 0, Nl)), outsideLeg: round(colLen(0, Nh, 0, Nt) + bandH),
        frontRise: round(colLen(0, 0, Nl, Nt) + bandH), backRise: round(colLen(1, Nh, Nl, Nt) + bandH),
        waistbandLength: round(bandLength),
      },
      ease: { waist: prm.ease.waist, seat: prm.ease.seat, thigh: prm.ease.thigh, knee: prm.ease.knee, calf: prm.ease.calf, hem: prm.ease.hem },
      panels: Object.fromEntries(Object.entries(panelOutline).map(([k, v]) => [k, outline(v)])),
      seams,
      clothArea: round(area2),
    },
    stats: {
      vertices: nv, triangles: index.length / 3, edges: ne,
      strainBeforeRelax: strainBefore, strainAfterRelax: strainAfter,
      flatten,
      restMinDistanceM: minD, restMaxDistanceM: maxD,
      anim: animStats,
      ms: { arrange: tArrange - t0, relax: tRelax - tArrange, weights: tWeights - tRelax, anim: tAnim - tWeights, total: now() - t0 },
    },
  };
}
