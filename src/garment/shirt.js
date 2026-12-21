// T-shirt generated from a sewn-panel pattern (front, back, two sleeves).
//
//   body measurements + ease  ->  2D panels (made-to-measure draft)
//   panels -> grids -> sewn (seam vertices welded) -> arranged around the body
//   (the yoke above the armholes is laid on the body as an even sheet and its
//   pattern piece is that sheet unrolled; side seams hang plumb below the underarm)
//   -> relaxed towards the pattern's edge lengths with body collision
//   -> skin weights from the body -> clearance check over the walk cycle
//   (sewing, relaxing, skinning and the clearance check are shared with the other garments: cloth.js;
//   garments worn underneath, input.under, are measured over and cleared like the body)
//   (each clearance correction is evened out over the cloth around it, then checked again)
//   (a vertex the check gives up on is settled in steps instead of being left where its last move dropped it)
//   Cut edges (iteration 8 / 21): the neckline is drafted as one closed line evened along itself and finished with a
//   neckband, a pattern piece of its own (laid on the body from the neckline towards the neck, unrolled, cut with
//   negative ease, sewn on; it has twice the neckline's vertices on its free edge).  Every cut edge (neckband,
//   sleeve hems, bottom hem) is evened along the rim only after relaxing, and its skin weights likewise.
//
// Nothing here is a hand-fitted mesh: every vertex position follows from the
// current body, the pattern parameters and the clip.  The function is pure and
// deterministic (same input -> bit-identical output), which is what makes
// save / reload reproduce the garment exactly.
//
// Pure JS: runs in the garment worker, on the main thread, or in Node.
import { TriMeshQuery, computeVertexNormals } from '../geom/closest.js';
import { planeSection, convexHull, perimeter, offsetConvex, closedCurve } from '../geom/section.js';
import { buildShirtSleeveCorrectives } from '../sleeves.js';
import { blendMatrix } from '../pose.js';
import { sub, add, mul, dot, cross, norm, dist, mod, now, polylineLength, resample, ClothBuilder, clothStrain, clearOverClip, clothStats, closedGarment, capOpenings } from './cloth.js';
import { GARMENT_MATERIAL_DEFAULTS, hasGarmentMaterial, materialParams } from './material.js';

/** Add one triangle of raw points to a ClothBuilder (e.g. a band where two rows of different vertex counts meet). */
function addTri(cloth, a, b, c, flip) {
  const { newId, index } = cloth;
  const [p, q, r] = flip ? [a, c, b] : [a, b, c];
  if (newId[p] === newId[q] || newId[q] === newId[r] || newId[p] === newId[r]) return;
  index.push(newId[p], newId[q], newId[r]);
  if (cloth.rawIndex) cloth.rawIndex.push(p, q, r);   // unwelded corners for seam-split UV atlas
  cloth.addEdge(p, q); cloth.addEdge(q, r); cloth.addEdge(r, p);
}

/**
 * Unroll a band into its 2D pattern piece.  A band is a strip of triangles with every vertex on one of its two long
 * edges (coarse edge of n + 1 points O, fine edge of 2 n + 1 points I, O[k] abreast of I[2 k]); it has no inner vertex,
 * so it unrolls into the plane with every edge keeping its length exactly.
 */
function unrollStrip(O, I) {
  const n = O.length - 1, o2 = [[0, 0]], i2 = [[0, dist(O[0], I[0])]];
  const place = (a, b, la, lb, side) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], d = Math.hypot(dx, dy) || 1e-12;
    const x = (la * la - lb * lb + d * d) / (2 * d), h = Math.sqrt(Math.max(0, la * la - x * x)) * side;
    return [a[0] + (dx * x - dy * h) / d, a[1] + (dy * x + dx * h) / d];
  };
  for (let k = 0; k < n; k++) {
    i2.push(place(i2[2 * k], o2[k], dist(I[2 * k], I[2 * k + 1]), dist(O[k], I[2 * k + 1]), 1));
    o2.push(place(o2[k], i2[2 * k + 1], dist(O[k], O[k + 1]), dist(I[2 * k + 1], O[k + 1]), -1));
    i2.push(place(i2[2 * k + 1], o2[k + 1], dist(I[2 * k + 1], I[2 * k + 2]), dist(O[k + 1], I[2 * k + 2]), 1));
  }
  return { O: o2, I: i2 };
}

/**
 * Rim-only evening of a closed loop of points (a cut edge of the cloth): removes point-to-point teeth while keeping
 * smooth curvature, with optional `keep(a, o, i)` callback to maintain body clearance.
 */
function evenRim(pos, loop, { passes = 8, window = 2, strength = 0.4, rounds = 6, keep = null } = {}) {
  const n = loop.length;
  if (n < 2 * window + 3 || passes <= 0) return 0;
  const off = new Float64Array(n * 3), T = new Float64Array(n * 3), F = new Float64Array(n * 3), q = new Float64Array(3);
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) T[i * 3 + c] = pos[loop[i] * 3 + c];
  const even = () => {
    F.set(T);
    for (let it = 0; it < passes; it++) {
      for (let i = 0; i < n; i++) {
        const a = ((i + n - 1) % n) * 3, b = i * 3, c = ((i + 1) % n) * 3;
        for (let k = 0; k < 3; k++) off[b + k] = F[b + k] - (F[a + k] + F[c + k]) / 2;
      }
      for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) {
        let m = 0;
        for (let w = -window; w <= window; w++) m += off[((i + w + n) % n) * 3 + k];
        F[i * 3 + k] -= strength * (off[i * 3 + k] - m / (2 * window + 1));
      }
    }
  };
  if (!keep) rounds = 1;
  for (let round = 0; round < rounds; round++) {
    even();
    if (!keep || round === rounds - 1) break;
    for (let i = 0; i < n; i++) {
      q[0] = F[i * 3]; q[1] = F[i * 3 + 1]; q[2] = F[i * 3 + 2];
      keep(q, 0, i, F);
      for (let k = 0; k < 3; k++) T[i * 3 + k] += q[k] - F[i * 3 + k];
    }
  }
  let moved = 0;
  for (let i = 0; i < n; i++) {
    const o = loop[i] * 3;
    moved = Math.max(moved, Math.hypot(pos[o] - F[i * 3], pos[o + 1] - F[i * 3 + 1], pos[o + 2] - F[i * 3 + 2]));
    pos[o] = F[i * 3]; pos[o + 1] = F[i * 3 + 1]; pos[o + 2] = F[i * 3 + 2];
    if (keep) keep(pos, o, i, F);
  }
  return moved;
}

/** Relax cloth towards pattern edge lengths with per-vertex minimum clearance against surface `q` (rest pose). */
function relaxShirt(pos, nv, eA, eB, eL, iterations, q, minDAll) {
  const ne = eA.length;
  const collide = () => {
    for (let v = 0; v < nv; v++) {
      if (!q.closest(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2], 0.06)) continue;
      const minD = minDAll[v];
      if (q.sd < minD) { pos[v * 3] = q.cx + q.nxr * minD; pos[v * 3 + 1] = q.cy + q.nyr * minD; pos[v * 3 + 2] = q.cz + q.nzr * minD; }
    }
  };
  for (let it = 0; it < iterations; it++) {
    for (let e = 0; e < ne; e++) {
      const a = eA[e] * 3, b = eB[e] * 3;
      const dx = pos[b] - pos[a], dy = pos[b + 1] - pos[a + 1], dz = pos[b + 2] - pos[a + 2];
      const l = Math.hypot(dx, dy, dz);
      if (l < 1e-9) continue;
      const k = 0.25 * (l - eL[e]) / l;
      pos[a] += dx * k; pos[a + 1] += dy * k; pos[a + 2] += dz * k;
      pos[b] -= dx * k; pos[b + 1] -= dy * k; pos[b + 2] -= dz * k;
    }
    collide();
  }
  collide();
}

/** Skin weights from the body with rim weight smoothing, 5th-bone fade-out on rims, and ownWeights for the neckband. */
function skinShirtFromBody({ pos, nv, nb, si, sw, eA, eB, queryFor, qAll, rims = [], rimPasses = 0, rimStrength = 0.42, ownWeights = null }) {
  const ne = eA.length;
  const wAcc = new Float32Array(nv * nb);
  for (let v = 0; v < nv; v++) {
    let q = queryFor(v);
    if (!q.closest(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2], 0.15)) { q = qAll; q.closest(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2], 1); }
    const t = q.tri * 3, bc = [q.b0, q.b1, q.b2];
    for (let c = 0; c < 3; c++) {
      const bv = q.tris[t + c];
      for (let k = 0; k < 4; k++) wAcc[v * nb + si[bv * 4 + k]] += bc[c] * sw[bv * 4 + k];
    }
  }
  const nbrStart = new Uint32Array(nv + 1);
  for (let e = 0; e < ne; e++) { nbrStart[eA[e] + 1]++; nbrStart[eB[e] + 1]++; }
  for (let v = 0; v < nv; v++) nbrStart[v + 1] += nbrStart[v];
  const nbr = new Uint32Array(nbrStart[nv]), fillN = nbrStart.slice(0, nv);
  for (let e = 0; e < ne; e++) { nbr[fillN[eA[e]]++] = eB[e]; nbr[fillN[eB[e]]++] = eA[e]; }
  const wTmp = new Float32Array(nv * nb);
  for (let pass = 0; pass < 2; pass++) {
    for (let v = 0; v < nv; v++) {
      const n = nbrStart[v + 1] - nbrStart[v];
      for (let b = 0; b < nb; b++) {
        let s = 0;
        for (let k = nbrStart[v]; k < nbrStart[v + 1]; k++) s += wAcc[nbr[k] * nb + b];
        wTmp[v * nb + b] = ownWeights && ownWeights[v] ? wAcc[v * nb + b] : 0.5 * wAcc[v * nb + b] + 0.5 * s / n;
      }
    }
    wAcc.set(wTmp);
  }
  rims.forEach((loop, r) => {
    const n = loop.length, passes = Array.isArray(rimPasses) ? rimPasses[r] : rimPasses;
    for (let pass = 0; pass < passes; pass++) {
      for (let i = 0; i < n; i++) {
        const v = loop[i] * nb, a = loop[(i + n - 1) % n] * nb, c = loop[(i + 1) % n] * nb;
        for (let b = 0; b < nb; b++) wTmp[v + b] = wAcc[v + b] + rimStrength * ((wAcc[a + b] + wAcc[c + b]) / 2 - wAcc[v + b]);
      }
      for (const u of loop) for (let b = 0; b < nb; b++) wAcc[u * nb + b] = wTmp[u * nb + b];
    }
    if (!passes) return;
    const fifth = new Float64Array(n), cut = new Float64Array(n), row = new Float64Array(nb);
    for (let i = 0; i < n; i++) { row.set(wAcc.subarray(loop[i] * nb, loop[i] * nb + nb)); row.sort(); fifth[i] = nb > 4 ? row[nb - 5] : 0; }
    for (let i = 0; i < n; i++) { let m = 0; for (let w = -2; w <= 2; w++) m = Math.max(m, fifth[(i + w + n) % n]); cut[i] = m; }
    for (let pass = 0; pass < 2; pass++) { const c0 = Float64Array.from(cut); for (let i = 0; i < n; i++) cut[i] = Math.max(fifth[i], (c0[(i + n - 1) % n] + 2 * c0[i] + c0[(i + 1) % n]) / 4); }
    for (let i = 0; i < n; i++) for (let b = 0; b < nb; b++) wAcc[loop[i] * nb + b] = Math.max(0, wAcc[loop[i] * nb + b] - cut[i]);
  });
  const skinIndex = new Uint16Array(nv * 4), skinWeight = new Float32Array(nv * 4);
  for (let v = 0; v < nv; v++) {
    const best = [0, 0, 0, 0], bw = [0, 0, 0, 0];
    for (let b = 0; b < nb; b++) {
      const w = wAcc[v * nb + b];
      if (w <= bw[3]) continue;
      let k = 3;
      while (k > 0 && bw[k - 1] < w) { bw[k] = bw[k - 1]; best[k] = best[k - 1]; k--; }
      bw[k] = w; best[k] = b;
    }
    const s = bw[0] + bw[1] + bw[2] + bw[3];
    for (let k = 0; k < 4; k++) { skinIndex[v * 4 + k] = bw[k] > 0 ? best[k] : 0; skinWeight[v * 4 + k] = bw[k] / s; }
  }
  return { skinIndex, skinWeight, nbrStart, nbr };
}

/**
 * Settle the neckband's free edge back towards its relaxed place (`pos`) as far as the clip AND rest pose allow,
 * then even the neckband rim along itself in bind space while keeping clearance in all clip poses and the rest pose.
 */
function settleNeckband({ bind, pos, posed, sdist, vertElStart, vertEl, elOff, elV, moveCount, MAX_MOVES, minC, travelled, animStats, skinIndex, skinWeight, qRest, prm, nv, settleIn, settleRim }) {
  animStats.settled = 0;
  const nPose = posed.length;
  if (!settleIn.length || !nPose) return;
  const okC = minC * 0.95;
  const m = new Float64Array(12);
  const rsd = (x, y, z) => (qRest.closest(x, y, z, 0.05) ? qRest.sd : 0.05);
  const reach = (v, x, y, z) => {
    const e0 = vertElStart[v], nEl = vertElStart[v + 1] - e0;
    let mn = rsd(x, y, z);
    for (let k = 0; k < nEl && mn >= okC; k++) {
      const el = vertEl[e0 + k], c = elOff[el + 1] - elOff[el];
      let sx = 0, sy = 0, sz = 0;
      for (let o = elOff[el]; o < elOff[el + 1]; o++) {
        const u = elV[o];
        sx += u === v ? x : bind[u * 3]; sy += u === v ? y : bind[u * 3 + 1]; sz += u === v ? z : bind[u * 3 + 2];
      }
      mn = Math.min(mn, rsd(sx / c, sy / c, sz / c));
    }
    for (let ip = 0; ip < nPose && mn >= okC; ip++) {
      const { pal, q, wind } = posed[ip];
      blendMatrix(pal, skinIndex, skinWeight, v, m);
      mn = Math.min(mn, sdist(q, wind, m[0] * x + m[1] * y + m[2] * z + m[3], m[4] * x + m[5] * y + m[6] * z + m[7], m[8] * x + m[9] * y + m[10] * z + m[11]));
      for (let k = 0; k < nEl && mn >= okC; k++) {
        const el = vertEl[e0 + k], c = elOff[el + 1] - elOff[el];
        let sx = 0, sy = 0, sz = 0;
        for (let o = elOff[el]; o < elOff[el + 1]; o++) {
          const u = elV[o], ux = u === v ? x : bind[u * 3], uy = u === v ? y : bind[u * 3 + 1], uz = u === v ? z : bind[u * 3 + 2];
          blendMatrix(pal, skinIndex, skinWeight, u, m);
          sx += m[0] * ux + m[1] * uy + m[2] * uz + m[3]; sy += m[4] * ux + m[5] * uy + m[6] * uz + m[7]; sz += m[8] * ux + m[9] * uy + m[10] * uz + m[11];
        }
        mn = Math.min(mn, sdist(q, wind, sx / c, sy / c, sz / c));
      }
    }
    return mn;
  };
  const from = Float32Array.from(bind), share = new Float64Array(nv), STEPS = [1, 0.8, 0.6, 0.4, 0.2, 0];
  const at = (v, t) => [from[v * 3] + (pos[v * 3] - from[v * 3]) * t, from[v * 3 + 1] + (pos[v * 3 + 1] - from[v * 3 + 1]) * t, from[v * 3 + 2] + (pos[v * 3 + 2] - from[v * 3 + 2]) * t];
  for (const v of settleIn) if (moveCount[v] < MAX_MOVES) for (const t of STEPS) { const [x, y, z] = at(v, t); if (t === 0 || reach(v, x, y, z) >= okC) { share[v] = t; break; } }
  for (const loop of settleRim) {
    const n = loop.length, t0 = loop.map((v) => share[v]);
    for (let i = 0; i < n; i++) { let t = t0[i]; for (let w = -2; w <= 2; w++) t = Math.min(t, t0[(i + w + n) % n]); share[loop[i]] = t; }
  }
  for (const v of settleIn) { const [x, y, z] = at(v, share[v]); bind[v * 3] = x; bind[v * 3 + 1] = y; bind[v * 3 + 2] = z; }
  for (let round = 0; round < STEPS.length; round++) {
    let back = 0;
    for (const v of settleIn) {
      if (share[v] <= 0 || reach(v, bind[v * 3], bind[v * 3 + 1], bind[v * 3 + 2]) >= okC) continue;
      share[v] = Math.max(0, share[v] - 0.2);
      const [x, y, z] = at(v, share[v]); bind[v * 3] = x; bind[v * 3 + 1] = y; bind[v * 3 + 2] = z; back++;
    }
    if (!back) break;
  }
  for (const v of settleIn) if (share[v] > 0) { animStats.settled++; travelled[v] += Math.hypot(bind[v * 3] - from[v * 3], bind[v * 3 + 1] - from[v * 3 + 1], bind[v * 3 + 2] - from[v * 3 + 2]); }
  animStats.rimSettleKept = 0;
  const re = prm.rimEvening || { passes: 0 };
  if (re.passes > 0) for (const loop of settleRim) {
    const was = Float32Array.from(bind), E = Float32Array.from(bind);
    const inLoop = new Int32Array(nv).fill(-1);
    loop.forEach((v, idx) => { inLoop[v] = idx; });
    const keep = (a, o, i, F) => {
      const v = loop[i], e0 = vertElStart[v], nEl = vertElStart[v + 1] - e0;
      const getU = (u) => {
        if (u === v) return [a[o], a[o + 1], a[o + 2]];
        if (F && inLoop[u] >= 0) { const j = inLoop[u] * 3; return [F[j], F[j + 1], F[j + 2]]; }
        return [bind[u * 3], bind[u * 3 + 1], bind[u * 3 + 2]];
      };
      for (let it = 0; it < 4; it++) {
        let worstDef = 0, wx = 0, wy = 0, wz = 0, wpal = null, isRest = false, wScale = 1;
        const checkRest = (x, y, z, scale, need) => {
          const d = rsd(x, y, z), def = need - d;
          if (def > worstDef) {
            worstDef = def; isRest = true; wpal = null; wScale = scale;
            if (qRest.closest(x, y, z, 0.05)) { wx = qRest.nxr; wy = qRest.nyr; wz = qRest.nzr; }
          }
        };
        checkRest(a[o], a[o + 1], a[o + 2], 1, minC + 0.0002);
        for (let k = 0; k < nEl; k++) {
          const el = vertEl[e0 + k], c = elOff[el + 1] - elOff[el];
          let sx = 0, sy = 0, sz = 0;
          for (let j = elOff[el]; j < elOff[el + 1]; j++) { const p = getU(elV[j]); sx += p[0]; sy += p[1]; sz += p[2]; }
          checkRest(sx / c, sy / c, sz / c, c, okC + 0.00015);
        }
        for (let ip = 0; ip < nPose; ip++) {
          const { pal, q, wind } = posed[ip];
          const checkPosed = (x, y, z, scale, need) => {
            const d = sdist(q, wind, x, y, z), def = need - d;
            if (def > worstDef) {
              worstDef = def; wpal = pal; isRest = false; wScale = scale;
              if (q.closest(x, y, z, 0.05)) { const l = q.dist || 1; wx = (x - q.cx) / l; wy = (y - q.cy) / l; wz = (z - q.cz) / l; if (d < 0) { wx = -wx; wy = -wy; wz = -wz; } }
            }
          };
          blendMatrix(pal, skinIndex, skinWeight, v, m);
          const vx = m[0] * a[o] + m[1] * a[o + 1] + m[2] * a[o + 2] + m[3], vy = m[4] * a[o] + m[5] * a[o + 1] + m[6] * a[o + 2] + m[7], vz = m[8] * a[o] + m[9] * a[o + 1] + m[10] * a[o + 2] + m[11];
          checkPosed(vx, vy, vz, 1, minC + 0.0002);
          for (let k = 0; k < nEl; k++) {
            const el = vertEl[e0 + k], c = elOff[el + 1] - elOff[el];
            let sx = 0, sy = 0, sz = 0;
            for (let j = elOff[el]; j < elOff[el + 1]; j++) {
              const u = elV[j];
              if (u === v) { sx += vx; sy += vy; sz += vz; continue; }
              const p = getU(u);
              blendMatrix(pal, skinIndex, skinWeight, u, m);
              sx += m[0] * p[0] + m[1] * p[1] + m[2] * p[2] + m[3]; sy += m[4] * p[0] + m[5] * p[1] + m[6] * p[2] + m[7]; sz += m[8] * p[0] + m[9] * p[1] + m[10] * p[2] + m[11];
            }
            checkPosed(sx / c, sy / c, sz / c, c, okC + 0.00015);
          }
        }
        if (worstDef <= 0) return;
        const s = Math.min(0.004, (worstDef + 0.0002) * wScale), dx = wx * s, dy = wy * s, dz = wz * s;
        if (isRest) { a[o] += dx; a[o + 1] += dy; a[o + 2] += dz; continue; }
        if (!wpal) return;
        blendMatrix(wpal, skinIndex, skinWeight, v, m);
        const A = m[0], B = m[1], C = m[2], D = m[4], E2 = m[5], F2 = m[6], G = m[8], H = m[9], I = m[10];
        const det = A * (E2 * I - F2 * H) - B * (D * I - F2 * G) + C * (D * H - E2 * G);
        if (Math.abs(det) < 1e-6) return;
        a[o] += ((E2 * I - F2 * H) * dx + (C * H - B * I) * dy + (B * F2 - C * E2) * dz) / det;
        a[o + 1] += ((F2 * G - D * I) * dx + (A * I - C * G) * dy + (C * D - A * F2) * dz) / det;
        a[o + 2] += ((D * H - E2 * G) * dx + (B * G - A * H) * dy + (A * E2 - B * D) * dz) / det;
      }
    };
    evenRim(E, loop, { passes: re.passes, window: re.window, strength: re.strength, rounds: re.rounds, keep });
    const moved = [], f = new Float64Array(nv);
    const put = (v) => { for (let k = 0; k < 3; k++) bind[v * 3 + k] = was[v * 3 + k] + (E[v * 3 + k] - was[v * 3 + k]) * f[v]; };
    for (const v of loop) if (moveCount[v] < MAX_MOVES) { f[v] = 1; put(v); moved.push(v); }
    for (let round = 0; round < 12; round++) {
      let back = 0;
      for (const v of moved) {
        if (f[v] <= 0 || reach(v, bind[v * 3], bind[v * 3 + 1], bind[v * 3 + 2]) >= okC) continue;
        f[v] = Math.max(0, f[v] - 0.25); put(v); back++;
      }
      animStats.rimSettleBack = (animStats.rimSettleBack || 0) + back;
      if (!back) break;
    }
    for (const v of moved) if (bind[v * 3] !== was[v * 3] || bind[v * 3 + 1] !== was[v * 3 + 1] || bind[v * 3 + 2] !== was[v * 3 + 2]) { animStats.rimSettleKept++; travelled[v] += Math.hypot(bind[v * 3] - was[v * 3], bind[v * 3 + 1] - was[v * 3 + 1], bind[v * 3 + 2] - was[v * 3 + 2]); }
  }
}

export const SHIRT_DEFAULTS = {
  type: 'tee',
  version: 1,
  // girth ease in metres (added to the body girth measured with a taut tape)
  ease: { chest: 0.06, waist: 0.08, hip: 0.06, sleeve: 0.05 },
  standoff: 0.006,        // clearance where the cloth rests on the body (shoulders, collar)
  armholeDrop: 0.025,     // how far below the armpit the armhole is cut (metres at 1.66 m stature)
  sleeveLength: 0.72,     // cuff position as a fraction of the upper-arm length
  hem: -0.03,             // hem height relative to the hip joints, as a fraction of torso length
  // neck opening: the cut line (ease on the neck width, depth below the neck points at front and back) and its finish:
  // a neckband `band` wide (metres at 1.66 m stature; 0 = raw cut edge), cut shorter than it measures on the body by
  // `bandEase` (negative ease, as a fraction of its length)
  neck: { ease: 0.018, frontDepth: 0.05, backDepth: 0.012, band: 0.024, bandEase: -0.08, waves: 5, bandWaves: 4, bandClearance: 0.004, bandSettle: true },
  // rim-only evening of the cut edges (neck, sleeve hems, bottom hem) after relaxing: passes (0 = off), points on each
  // side that say what is curve and what is tooth, share of a tooth taken away per pass; and passes of the same kind
  // over the rim's skin weights
  rimEvening: { passes: 20, window: 2, strength: 0.4, rounds: 20, weightPasses: 4 },
  minClearance: 0.004,    // enforced against the body in the rest pose and over the clip
  relaxIterations: 24,
  // evening-out of the clearance corrections: rounds (0 = off), cloth rings around a corrected point that share its correction, averaging passes and their strength
  clearanceEvening: { rounds: 3, reach: 1, passes: 4, strength: 0.5 },
  caughtRestart: true,    // a vertex the clearance passes gave up on is put back where the cloth around it carries it and checked again (false: left where its last move dropped it)
  pinchClearance: 0.003,  // clearance asked of a vertex that is given up on a second time: it sits where arm and trunk leave less than two clearances of room
  plumbSideSeam: true,    // side seams hang straight below the underarm points (false: abreast of each section's centre)
  yokeSmoothing: 30,      // evening-out passes over the yoke sheet on the body (0 = off)
  yokeFlattening: 400,    // passes that unroll the yoke sheet into its 2D pattern piece (0 = straight-edged draft)
  resolution: { columns: 32, bodyRows: 30, sleeveColumns: 24, sleeveRows: 10, shoulder: 10 },
};

export function shirtParams(p = {}) {
  const d = SHIRT_DEFAULTS;
  return {
    type: 'tee', version: 1,
    ease: { ...d.ease, ...(p.ease || {}) },
    standoff: p.standoff ?? d.standoff,
    armholeDrop: p.armholeDrop ?? d.armholeDrop,
    ...(p.sleeveCorrection === true ? { sleeveCorrection: true } : {}),
    sleeveLength: p.sleeveLength ?? d.sleeveLength,
    hem: p.hem ?? d.hem,
    neck: { ...d.neck, ...(p.neck || {}) },
    minClearance: p.minClearance ?? d.minClearance,
    relaxIterations: p.relaxIterations ?? d.relaxIterations,
    clearanceEvening: { ...d.clearanceEvening, ...(p.clearanceEvening || {}) },
    rimEvening: { ...d.rimEvening, ...(p.rimEvening || {}) },
    caughtRestart: p.caughtRestart ?? d.caughtRestart,
    pinchClearance: p.pinchClearance ?? d.pinchClearance,
    plumbSideSeam: p.plumbSideSeam ?? d.plumbSideSeam,
    yokeSmoothing: p.yokeSmoothing ?? d.yokeSmoothing,
    yokeFlattening: p.yokeFlattening ?? d.yokeFlattening,
    resolution: { ...d.resolution, ...(p.resolution || {}) },
    ...(hasGarmentMaterial(p) ? { material: materialParams(p.material, GARMENT_MATERIAL_DEFAULTS.tee) } : {}),
  };
}

/**
 * @param input.positions     morphed rest-pose body (logical vertices, metres)
 * @param input.bodyTris      triangles of the skin surface (logical indices)
 * @param input.bodyVertexCount
 * @param input.skinIndex / skinWeight   body skinning (4 per vertex)
 * @param input.joints        rest joint positions
 * @param input.boneNames     bone names (index = bone)
 * @param input.waistHeight   height of the waist measurement (metres)
 * @param input.stature       body height (metres)
 * @param input.palettes      skin matrix palettes of the clip poses the garment must clear
 * @param input.params        shirt parameters (see SHIRT_DEFAULTS)
 * @param input.under         fitted garments worn underneath (results of their fit functions): the shirt is drafted
 *                            around them where they are worn and kept outside them in every pose
 * @param input.debug         also return the shirt after arranging and after relaxing (stages)
 * @param input.recheckAll    look every point up again in every clearance pass (slow; same result)
 */
export function fitShirt(input) {
  const t0 = now();
  const P = input.positions, tris = input.bodyTris, nBody = input.bodyVertexCount;
  const si = input.skinIndex, sw = input.skinWeight, J = input.joints;
  const prm = shirtParams(input.params);
  const res = prm.resolution;
  const bone = Object.fromEntries(input.boneNames.map((n, i) => [n, i]));
  const jt = (n) => { const i = bone['mixamorig' + n] * 3; return [J[i], J[i + 1], J[i + 2]]; };
  const scaleH = input.stature / 1.66;
  const under = input.under || [];
  const underClosed = under.map(closedGarment);

  // ---- which body vertices belong to an arm ---------------------------------
  const armBones = { Left: new Set(), Right: new Set() };
  input.boneNames.forEach((n, i) => {
    for (const S of ['Left', 'Right']) {
      if (n.startsWith(`mixamorig${S}Arm`) || n.startsWith(`mixamorig${S}ForeArm`) || n.startsWith(`mixamorig${S}Hand`)) armBones[S].add(i);
    }
  });
  const armness = { Left: new Float32Array(nBody), Right: new Float32Array(nBody) };
  for (let v = 0; v < nBody; v++) {
    for (let k = 0; k < 4; k++) {
      const b = si[v * 4 + k], w = sw[v * 4 + k];
      if (armBones.Left.has(b)) armness.Left[v] += w;
      if (armBones.Right.has(b)) armness.Right[v] += w;
    }
  }
  const ARM_T = 0.35;
  const torsoTris = [], armTris = { Left: [], Right: [] };
  for (let t = 0; t < tris.length; t += 3) {
    const a = tris[t], b = tris[t + 1], c = tris[t + 2];
    const l = Math.max(armness.Left[a], armness.Left[b], armness.Left[c]);
    const r = Math.max(armness.Right[a], armness.Right[b], armness.Right[c]);
    if (l >= ARM_T) armTris.Left.push(a, b, c);
    if (r >= ARM_T) armTris.Right.push(a, b, c);
    if (l < ARM_T && r < ARM_T) torsoTris.push(a, b, c);
  }
  const normals = computeVertexNormals(P.subarray(0, nBody * 3), tris);
  const qAll = new TriMeshQuery(P, tris, 0.015, normals);
  const torsoT = Uint32Array.from(torsoTris);
  const qTorso = new TriMeshQuery(P, torsoT, 0.015, normals);
  const armT = { Left: Uint32Array.from(armTris.Left), Right: Uint32Array.from(armTris.Right) };
  const qArm = { Left: new TriMeshQuery(P, armT.Left, 0.015, normals), Right: new TriMeshQuery(P, armT.Right, 0.015, normals) };

  /** move p onto the surface offset by d (outside), using the closest body point */
  const wrap = (p, d, q = qAll) => {
    if (!q.closest(p[0], p[1], p[2], 0.25)) return p;
    return [q.cx + q.nxr * d, q.cy + q.nyr * d, q.cz + q.nzr * d];
  };

  // ---- torso rings -----------------------------------------------------------
  const X1 = [1, 0, 0], Y1 = [0, 1, 0], Z1 = [0, 0, 1];
  const torsoRing = (y, d, zSide = null) => {
    const pts = planeSection(P, torsoT, [0, y, 0], Y1, X1, Z1);
    // the tape goes round what is worn underneath as well
    for (const u of under) for (const p of planeSection(u.positions, u.index, [0, y, 0], Y1, X1, Z1)) pts.push(p);
    const hull = convexHull(pts);
    let cx = 0, cz = 0;
    for (let i = 0; i < hull.length; i += 2) { cx += hull[i]; cz += hull[i + 1]; }
    cx /= hull.length / 2; cz /= hull.length / 2;
    const girth = perimeter(hull);
    const curve = closedCurve(offsetConvex(hull, d));
    // side seams: on the line z = zSide when given (a plumb seam below the underarm), else abreast of the section's centre
    const zs = zSide === null ? cz : zSide;
    const sL = curve.arcAtAngle(cx, zs, 0), sR = curve.arcAtAngle(cx, zs, Math.PI);
    const F = mod(sR - sL, curve.length), B = curve.length - F;
    const tmp = [0, 0];
    return {
      y, d, girth, curve, F, B, cx, cz,
      front: (f) => { curve.at(sR - F * f, tmp); return [tmp[0], y, tmp[1]]; },   // f: 0 = wearer's right side, 1 = left side
      back: (f) => { curve.at(sR + B * f, tmp); return [tmp[0], y, tmp[1]]; },
    };
  };

  // ---- arms ------------------------------------------------------------------
  const arms = {};
  for (const S of ['Left', 'Right']) {
    const sh = jt(`${S}Arm`), el = jt(`${S}ForeArm`);
    const axis = norm(sub(el, sh));
    const u = norm(sub(Y1, mul(axis, dot(Y1, axis))));     // up/out, perpendicular to the arm
    let w = cross(axis, u);
    if (w[2] < 0) w = mul(w, -1);                           // w always points to the front
    const upperArm = dist(sh, el);
    const ring = (a, d) => {
      const c = add(sh, mul(axis, a));
      const pts = planeSection(P, armT[S], c, axis, u, w);
      // keep the crossings that belong to this arm's tube (the plane may clip the flank)
      const near = [];
      for (let i = 0; i < pts.length; i += 2) if (Math.hypot(pts[i], pts[i + 1]) < 0.11 * scaleH) near.push(pts[i], pts[i + 1]);
      const hull = convexHull(near);
      let cu = 0, cw = 0;
      for (let i = 0; i < hull.length; i += 2) { cu += hull[i]; cw += hull[i + 1]; }
      cu /= hull.length / 2; cw /= hull.length / 2;
      const girth = perimeter(hull);
      const curve = closedCurve(offsetConvex(hull, d));
      const sT = curve.arcAtAngle(cu, cw, 0), sB = curve.arcAtAngle(cu, cw, Math.PI);
      const Hf = mod(sB - sT, curve.length), Hb = curve.length - Hf;
      const tmp = [0, 0];
      const to3 = (s) => { curve.at(s, tmp); return [c[0] + u[0] * tmp[0] + w[0] * tmp[1], c[1] + u[1] * tmp[0] + w[1] * tmp[1], c[2] + u[2] * tmp[0] + w[2] * tmp[1]]; };
      return {
        a, girth, length: curve.length, Hf, Hb,
        // g in [0,1]: 0 = underarm seam, 0.5 = top of the arm (via the front), 1 = seam again (via the back)
        at: (g) => (g <= 0.5 ? to3(sB - Hf * (g * 2)) : to3(sT - Hb * ((g - 0.5) * 2))),
      };
    };
    arms[S] = { sh, el, axis, u, w, upperArm, ring };
  }
  const dSleeve = Math.max(prm.minClearance, prm.ease.sleeve / (2 * Math.PI));
  const dChest = Math.max(prm.minClearance, prm.ease.chest / (2 * Math.PI));
  // armscye: the ring where the sleeve joins.  It sits as high up the arm as
  // possible while its underarm point still clears the flank by the chest ease.
  for (const S of ['Left', 'Right']) {
    const A = arms[S];
    let a0 = 0.03 * scaleH;
    for (; a0 < 0.13 * scaleH; a0 += 0.004) {
      const U = A.ring(a0, dSleeve).at(0);
      if (!qTorso.closest(U[0], U[1], U[2], 0.2) || qTorso.sd >= dChest) break;
    }
    A.a0 = a0 + prm.armholeDrop * scaleH;
    A.a1 = Math.max(A.a0 + 0.04 * scaleH, prm.sleeveLength * A.upperArm);
    A.rings = [];
    for (let r = 0; r <= res.sleeveRows; r++) A.rings.push(A.ring(A.a0 + (A.a1 - A.a0) * r / res.sleeveRows, dSleeve));
    A.U = A.rings[0].at(0);
    A.T = A.rings[0].at(0.5);
  }

  // ---- levels ----------------------------------------------------------------
  const yScye = (arms.Left.U[1] + arms.Right.U[1]) / 2;
  const yHip = (jt('LeftUpLeg')[1] + jt('RightUpLeg')[1]) / 2;
  const neckJ = jt('Neck');
  const yHem = yHip + prm.hem * (neckJ[1] - yHip);
  const yWaist = Math.min(yScye - 0.02, Math.max(yHem + 0.02, input.waistHeight));
  const easeAt = (y) => {
    const e = prm.ease;
    if (y <= yWaist) return e.hip + (e.waist - e.hip) * (y - yHem) / (yWaist - yHem);
    return e.waist + (e.chest - e.waist) * (y - yWaist) / (yScye - yWaist);
  };
  const Ka = res.bodyRows, Nu = res.columns, Ny = res.sleeveColumns / 2, Nv = Ka + Ny, ks = res.shoulder;
  const zSeam = (arms.Left.U[2] + arms.Right.U[2]) / 2;
  const rings = [];
  for (let i = 0; i <= Ka; i++) {
    const y = yHem + (yScye - yHem) * i / Ka;
    rings.push(torsoRing(y, Math.max(prm.minClearance, easeAt(y) / (2 * Math.PI)), prm.plumbSideSeam ? zSeam : null));
  }

  // ---- neck and shoulder landmarks --------------------------------------------
  const neckPts = planeSection(P, torsoT, [0, neckJ[1] + 0.015 * scaleH, 0], Y1, X1, Z1);
  let nx0 = Infinity, nx1 = -Infinity, nz0 = Infinity, nz1 = -Infinity;
  for (let i = 0; i < neckPts.length; i += 2) {
    if (Math.abs(neckPts[i]) > 0.09 * scaleH) continue;
    nx0 = Math.min(nx0, neckPts[i]); nx1 = Math.max(nx1, neckPts[i]);
    nz0 = Math.min(nz0, neckPts[i + 1]); nz1 = Math.max(nz1, neckPts[i + 1]);
  }
  const xNp = (nx1 - nx0) / 2 + prm.neck.ease, zNeck = (nz0 + nz1) / 2;
  /** highest body point (below yCap) on the vertical line through (x, z) */
  const yCap = neckJ[1] + 0.05 * scaleH;
  const shoulderTris = [];
  for (let t = 0; t < tris.length; t += 3) {
    const ya = P[tris[t] * 3 + 1], yb = P[tris[t + 1] * 3 + 1], yc = P[tris[t + 2] * 3 + 1];
    if (Math.max(ya, yb, yc) > yCap || Math.min(ya, yb, yc) < neckJ[1] - 0.25 * scaleH) continue;
    shoulderTris.push(tris[t], tris[t + 1], tris[t + 2]);
  }
  const topOfBody = (x, z) => {
    let best = -Infinity;
    for (let t = 0; t < shoulderTris.length; t += 3) {
      const a = shoulderTris[t] * 3, b = shoulderTris[t + 1] * 3, c = shoulderTris[t + 2] * 3;
      const ax = P[a] - x, az = P[a + 2] - z, bx = P[b] - x, bz = P[b + 2] - z, cx = P[c] - x, cz = P[c + 2] - z;
      const w0 = bx * cz - bz * cx, w1 = cx * az - cz * ax, w2 = ax * bz - az * bx;
      if (!((w0 >= 0 && w1 >= 0 && w2 >= 0) || (w0 <= 0 && w1 <= 0 && w2 <= 0))) continue;
      const sum = w0 + w1 + w2;
      if (Math.abs(sum) < 1e-14) continue;
      const y = (w0 * P[a + 1] + w1 * P[b + 1] + w2 * P[c + 1]) / sum;
      if (y > best) best = y;
    }
    return best > -Infinity ? [x, best, z] : wrap([x, neckJ[1], z], 0);
  };
  const NP = {}, seam = {};
  for (const S of ['Left', 'Right']) NP[S] = wrap(topOfBody((S === 'Left' ? 1 : -1) * xNp, zNeck), prm.standoff);
  // ---- neckline: ONE closed line round the neck, evened along itself ----------------------
  const nN = Nu - 2 * ks, nD = 48, yNp0 = (NP.Left[1] + NP.Right[1]) / 2;
  const neckHalf = (front) => {
    const depth = (front ? prm.neck.frontDepth : prm.neck.backDepth) * scaleH;
    const yC = yNp0 - depth;
    const pts = planeSection(P, torsoT, [0, yC, 0], Y1, X1, Z1);
    let zc = front ? -Infinity : Infinity;
    for (let i = 0; i < pts.length; i += 2) {
      if (Math.abs(pts[i]) > 0.02) continue;
      zc = front ? Math.max(zc, pts[i + 1]) : Math.min(zc, pts[i + 1]);
    }
    const b = Math.abs(zc - zNeck);
    const raw = [];
    for (let k = 0; k <= nD; k++) {
      const phi = Math.PI * k / nD;                   // 0 = right neck point, pi = left neck point
      const f = Math.sin(phi);
      const x = NP.Right[0] + (NP.Left[0] - NP.Right[0]) * (1 - Math.cos(phi)) / 2;
      const zEnds = NP.Right[2] + (NP.Left[2] - NP.Right[2]) * k / nD;
      const z = zEnds + (front ? 1 : -1) * b * f + (zNeck - zEnds) * f;
      const y = (NP.Right[1] + (NP.Left[1] - NP.Right[1]) * k / nD) * (1 - f * f) + yC * f * f;
      if (k === 0) raw.push(NP.Right); else if (k === nD) raw.push(NP.Left);
      else raw.push(wrap([x, y, z], prm.standoff));
    }
    return raw;
  };
  const offBody = (p, d, lay) => {
    if (!qAll.closest(p[0], p[1], p[2], 0.25)) return p;
    if (!lay && qAll.sd >= d) return p;
    return [qAll.cx + qAll.nxr * d, qAll.cy + qAll.nyr * d, qAll.cz + qAll.nzr * d];
  };
  const evenLine = (pts, d, waves) => {
    const n = pts.length;
    const even = (L) => resample([...L, L[0]], n).slice(0, n);
    if (!(prm.rimEvening.passes > 0)) return even(pts);
    const cs = [];
    for (let h = 1; h <= waves; h++) for (let i = 0; i < n; i++) cs.push(Math.cos(2 * Math.PI * h * i / n), Math.sin(2 * Math.PI * h * i / n));
    const longWaves = (L) => {
      const out = L.map(() => [0, 0, 0]);
      for (let c = 0; c < 3; c++) {
        let mean = 0;
        for (let i = 0; i < n; i++) mean += L[i][c] / n;
        for (let i = 0; i < n; i++) out[i][c] = mean;
        for (let h = 0; h < waves; h++) {
          let a = 0, b = 0;
          for (let i = 0; i < n; i++) { a += L[i][c] * cs[(h * n + i) * 2]; b += L[i][c] * cs[(h * n + i) * 2 + 1]; }
          a *= 2 / n; b *= 2 / n;
          for (let i = 0; i < n; i++) out[i][c] += a * cs[(h * n + i) * 2] + b * cs[(h * n + i) * 2 + 1];
        }
      }
      return out;
    };
    let L = even(pts);
    for (let round = 0; round < 4; round++) L = even(longWaves(L).map((p) => offBody(p, d, true)));
    const T = L.map((p) => [...p]);
    for (let round = 0; round < 10; round++) {
      const F = longWaves(T);
      for (let i = 0; i < n; i++) { const q = offBody(F[i], d, false); for (let c = 0; c < 3; c++) T[i][c] += q[c] - F[i][c]; }
    }
    return even(longWaves(T));
  };
  const halves = (L, a, b, n) => {
    const m = L.length;
    const near = (p) => { let best = 0, bd = Infinity; for (let i = 0; i < m; i++) { const dd = dist(L[i], p); if (dd < bd) { bd = dd; best = i; } } return best; };
    const ia = near(a), ib = near(b), one = [], two = [];
    for (let i = ia; ; i = (i + 1) % m) { one.push(L[i]); if (i === ib) break; }
    for (let i = ia; ; i = (i + m - 1) % m) { two.push(L[i]); if (i === ib) break; }
    const meanZ = (H) => H.reduce((t, p) => t + p[2], 0) / H.length;
    const [front, back] = meanZ(one) > meanZ(two) ? [one, two] : [two, one];
    return { front: resample(front, n), back: resample(back, n) };
  };
  const nLine = 2 * nD;
  const cutLine = evenLine(resample([...neckHalf(true), ...neckHalf(false).slice(1, nD).reverse(), NP.Right], nLine).slice(0, nLine), prm.standoff, prm.neck.waves);
  const neckCut = halves(cutLine, NP.Right, NP.Left, nN);
  NP.Right = neckCut.front[0]; NP.Left = neckCut.front[nN];
  // ---- neckband line: the band's free edge, `band` away from the cut line along the skin, towards the neck ---------
  const bandW = Math.max(0, prm.neck.band) * scaleH;
  let neckRim = null;
  const neckDraft = {};
  if (bandW > 0) {
    const c = [0, 0, 0];
    for (const p of cutLine) for (let k = 0; k < 3; k++) c[k] += p[k] / nLine;
    const rim = cutLine.map((o, i) => {
      const t = sub(cutLine[(i + 1) % nLine], cutLine[(i + nLine - 1) % nLine]);
      qAll.closest(o[0], o[1], o[2], 0.25);
      let d = norm(cross([qAll.nxr, qAll.nyr, qAll.nzr], t));
      if (dot(d, sub(c, o)) < 0) d = mul(d, -1);
      return wrap(add(o, mul(d, bandW)), prm.standoff);
    });
    const rimLine = evenLine(rim, prm.standoff, prm.neck.bandWaves);
    if (input.debug) { neckDraft.rimRaw = Float64Array.from(rim.flat()); neckDraft.rim = Float64Array.from(rimLine.flat()); neckDraft.cut = Float64Array.from(cutLine.flat()); }
    const cum = [0];
    for (let i = 0; i < nLine; i++) cum.push(cum[i] + dist(rimLine[i], rimLine[(i + 1) % nLine]));
    const total = cum[nLine], at = (u) => {
      u = mod(u, total);
      let i = 0;
      while (i < nLine - 1 && cum[i + 1] < u) i++;
      const f = (u - cum[i]) / ((cum[i + 1] - cum[i]) || 1), a = rimLine[i], b = rimLine[(i + 1) % nLine];
      return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
    };
    const near = (p) => { let best = 0, bd = Infinity; for (let i = 0; i < nLine; i++) { const dd = dist(rimLine[i], p); if (dd < bd) { bd = dd; best = i; } } return cum[best]; };
    const uR = near(NP.Right), uL = near(NP.Left);
    const fwd = at(uR + mod(uL - uR, total) / 2)[2] > at(uR - mod(uR - uL, total) / 2)[2] ? 1 : -1;
    const frontLen = mod(fwd * (uL - uR), total), backLen = total - frontLen, nR = 4 * nN, hB = nN;
    let step = Array.from({ length: nR }, (_, m) => ((m >= hB && m < hB + 2 * nN) ? frontLen : backLen) / (2 * nN));
    for (let pass = 0; pass < 12; pass++) step = step.map((v, m) => (step[(m + nR - 1) % nR] + 2 * v + step[(m + 1) % nR]) / 4);
    const pts = [];
    let u = uR - fwd * step.slice(0, hB).reduce((a, b) => a + b, 0);
    for (let m = 0; m <= nR; m++) { pts.push(at(u)); u += fwd * step[m % nR]; }
    pts[nR] = pts[0];
    neckRim = pts;
  }
  for (const S of ['Left', 'Right']) {
    const A = arms[S];
    const raw = [];
    const n = 24;
    for (let q = 0; q <= n; q++) {
      const f = q / n;
      const x = A.T[0] + (NP[S][0] - A.T[0]) * f, z = A.T[2] + (NP[S][2] - A.T[2]) * f;
      if (q === 0) raw.push(A.T);
      else if (q === n) raw.push(NP[S]);
      else raw.push(wrap(topOfBody(x, z), prm.standoff + (dSleeve - prm.standoff) * (1 - f) * (1 - f)));
    }
    seam[S] = resample(raw, ks);
  }
  const necklinePts = (front) => (front ? neckCut.front : neckCut.back);

  // ---- panels: 3D arrangement ---------------------------------------------------
  const vertsPerPanel = (Nu + 1) * (Nv + 1);
  const Ms = res.sleeveColumns, Ns = res.sleeveRows;
  const vertsPerSleeve = (Ms + 1) * (Ns + 1);
  const nB = neckRim ? 2 * nN : 0, bandBase = 2 * vertsPerPanel + 2 * vertsPerSleeve;
  const nRaw = bandBase + (nB ? 3 * nB + 2 : 0);
  const cloth = new ClothBuilder(nRaw);
  const { raw3, raw2, rawPart } = cloth;
  const PART = { front: 0, back: 1, sleeveL: 2, sleeveR: 3, neckband: 4 };
  const bandO = (k) => bandBase + k, bandI = (m) => bandBase + nB + 1 + m;
  const pid = (panel, i, j) => panel * vertsPerPanel + i * (Nu + 1) + j;
  const sid = (k, r, c) => 2 * vertsPerPanel + k * vertsPerSleeve + r * (Ms + 1) + c;
  const yokeMeasure = [];
  const yokeFlatten = [];
  const panelOutline = {};
  const buildPanel = (panel) => {
    const front = panel === 0;
    const g3 = (i, j) => raw3[pid(panel, i, j)];
    for (let i = 0; i <= Ka; i++) {
      for (let j = 0; j <= Nu; j++) raw3[pid(panel, i, j)] = front ? rings[i].front(j / Nu) : rings[i].back(j / Nu);
    }
    // the scye row ends in the underarm points of the armscye rings
    raw3[pid(panel, Ka, 0)] = arms.Right.U;
    raw3[pid(panel, Ka, Nu)] = arms.Left.U;
    // yoke boundaries
    const sideAt = (S, i) => arms[S].rings[0].at(front ? 0.5 * (i - Ka) / Ny : 1 - 0.5 * (i - Ka) / Ny);
    const neck = necklinePts(front);
    const topAt = (j) => {
      if (j <= ks) return seam.Right[j];
      if (j >= Nu - ks) return seam.Left[Nu - j];
      return neck[j - ks];
    };
    const P00 = g3(Ka, 0), P10 = g3(Ka, Nu), P01 = topAt(0), P11 = topAt(Nu);
    for (let i = Ka + 1; i <= Nv; i++) {
      const t = (i - Ka) / Ny;
      const Lp = sideAt('Right', i), Rp = sideAt('Left', i);
      for (let j = 0; j <= Nu; j++) {
        const s = j / Nu;
        let p;
        if (j === 0) p = Lp; else if (j === Nu) p = Rp; else if (i === Nv) p = topAt(j);
        else {
          const Bp = g3(Ka, j), Tp = topAt(j);
          p = [0, 0, 0];
          for (let c = 0; c < 3; c++) {
            p[c] = (1 - t) * Bp[c] + t * Tp[c] + (1 - s) * Lp[c] + s * Rp[c] -
              ((1 - s) * (1 - t) * P00[c] + s * (1 - t) * P10[c] + (1 - s) * t * P01[c] + s * t * P11[c]);
          }
          // lay the interpolated sheet on the body at the local ease distance
          const dHere = prm.standoff + (dChest - prm.standoff) * (1 - t);
          p = wrap(p, dHere);
        }
        raw3[pid(panel, i, j)] = p;
      }
    }
    // The wrapped sheet is uneven (neighbouring points land on different body
    // parts near the armpit and under the bust).  Even it out: every interior
    // yoke point moves towards the mean of its four grid neighbours and is put
    // back outside the body at its ease distance.  The result is a taut sheet
    // spanning the yoke's edges and resting on the chest, shoulder and bust.
    if (prm.yokeSmoothing > 0) {
      const nI = Ny - 1, nJ = Nu - 1, buf = new Float64Array(nI * nJ * 3);
      for (let it = 0; it < prm.yokeSmoothing; it++) {
        for (let i = Ka + 1; i < Nv; i++) {
          for (let j = 1; j < Nu; j++) {
            const a = g3(i - 1, j), b = g3(i + 1, j), c = g3(i, j - 1), d = g3(i, j + 1), o = ((i - Ka - 1) * nJ + (j - 1)) * 3;
            for (let k = 0; k < 3; k++) buf[o + k] = (a[k] + b[k] + c[k] + d[k]) / 4;
          }
        }
        for (let i = Ka + 1; i < Nv; i++) {
          const dHere = prm.standoff + (dChest - prm.standoff) * (1 - (i - Ka) / Ny);
          for (let j = 1; j < Nu; j++) {
            const o = ((i - Ka - 1) * nJ + (j - 1)) * 3;
            let p = [buf[o], buf[o + 1], buf[o + 2]];
            if (qAll.closest(p[0], p[1], p[2], 0.25) && qAll.sd < dHere) p = [qAll.cx + qAll.nxr * dHere, qAll.cy + qAll.nyr * dHere, qAll.cz + qAll.nzr * dHere];
            raw3[pid(panel, i, j)] = p;
          }
        }
      }
    }
    // ---- 2D draft ------------------------------------------------------------
    // body rows: unrolled rings (girth + ease), row spacing = surface distance
    const Yrow = [0];
    for (let i = 1; i <= Ka; i++) {
      const dr = (rings[i].curve.length - rings[i - 1].curve.length) / (2 * Math.PI);
      Yrow.push(Yrow[i - 1] + Math.hypot(rings[i].y - rings[i - 1].y, dr));
    }
    const width = (i) => (front ? rings[i].F : rings[i].B);
    for (let i = 0; i <= Ka; i++) {
      for (let j = 0; j <= Nu; j++) raw2[pid(panel, i, j)] = [-width(i) / 2 + width(i) * j / Nu, Yrow[i]];
    }
    // The scye row ends in the underarm points, which lie out on the arm, beyond
    // the chest ring: the draft gets that extra width at both ends of the row
    // (as measured on the body), or the chest would be cut too narrow there.
    if (prm.yokeFlattening > 0) {
      raw2[pid(panel, Ka, 0)] = [raw2[pid(panel, Ka, 1)][0] - dist(g3(Ka, 0), g3(Ka, 1)), Yrow[Ka]];
      raw2[pid(panel, Ka, Nu)] = [raw2[pid(panel, Ka, Nu - 1)][0] + dist(g3(Ka, Nu), g3(Ka, Nu - 1)), Yrow[Ka]];
    }
    // yoke: triangulated from measured lengths (armscye half, shoulder seam, neck height)
    const colLen = (j) => { let l = 0; for (let i = Ka; i < Nv; i++) l += dist(g3(i, j), g3(i + 1, j)); return l; };
    const half = {};
    for (const S of ['Left', 'Right']) {
      const sgn = S === 'Left' ? 1 : -1;
      const jn = S === 'Left' ? Nu - ks : ks;
      const hN = colLen(jn);
      const armLen = front ? arms[S].rings[0].Hf : arms[S].rings[0].Hb;
      const Ls = polylineLength(seam[S]);
      const corner = [sgn * width(Ka) / 2, Yrow[Ka]];
      // neck point x: arc length of the top row between the two neck points, halved
      const np2 = [sgn * Math.abs(NP[S][0]), Yrow[Ka] + hN];
      const dx = np2[0] - corner[0], dy = np2[1] - corner[1], dd = Math.hypot(dx, dy);
      let tip;
      if (dd < armLen + Ls && dd > Math.abs(armLen - Ls)) {
        const a = (armLen * armLen - Ls * Ls + dd * dd) / (2 * dd);
        const h = Math.sqrt(Math.max(0, armLen * armLen - a * a));
        const mx = corner[0] + dx * a / dd, my = corner[1] + dy * a / dd;
        const c1 = [mx + h * dy / dd, my - h * dx / dd], c2 = [mx - h * dy / dd, my + h * dx / dd];
        tip = (sgn * c1[0] > sgn * c2[0]) ? c1 : c2;         // the outer solution
      } else {
        const f = armLen / (armLen + Ls);
        tip = [corner[0] + dx * f, corner[1] + dy * f];
      }
      half[S] = { corner, tip, np2, hN, armLen, Ls };
    }
    const neckLen3 = polylineLength(neck);
    const a2 = (half.Left.np2[0] - half.Right.np2[0]) / 2;
    const ellipseLen = (dep) => { let l = 0, px = -a2, py = 0; for (let k = 1; k <= 64; k++) { const th = Math.PI * k / 64; const x = -a2 * Math.cos(th), y = -dep * Math.sin(th); l += Math.hypot(x - px, y - py); px = x; py = y; } return l; };
    let lo = 0, hi = 0.4;
    for (let it = 0; it < 40; it++) { const m = (lo + hi) / 2; if (ellipseLen(m) < neckLen3) lo = m; else hi = m; }
    const depth2 = neckLen3 > 2 * a2 ? (lo + hi) / 2 : 0;
    const yN2 = (half.Left.np2[1] + half.Right.np2[1]) / 2;
    const neck2raw = [];
    for (let k = 0; k <= 64; k++) {
      const th = Math.PI * k / 64;
      const f = k / 64;
      neck2raw.push([-a2 * Math.cos(th) + (half.Left.np2[0] + half.Right.np2[0]) / 2,
        half.Right.np2[1] + (half.Left.np2[1] - half.Right.np2[1]) * f - depth2 * Math.sin(th), 0]);
    }
    const neck2 = resample(neck2raw, Nu - 2 * ks);
    const top2 = (j) => {
      if (j <= ks) { const f = j / ks; return [half.Right.tip[0] + (half.Right.np2[0] - half.Right.tip[0]) * f, half.Right.tip[1] + (half.Right.np2[1] - half.Right.tip[1]) * f]; }
      if (j >= Nu - ks) { const f = (Nu - j) / ks; return [half.Left.tip[0] + (half.Left.np2[0] - half.Left.tip[0]) * f, half.Left.tip[1] + (half.Left.np2[1] - half.Left.tip[1]) * f]; }
      return [neck2[j - ks][0], neck2[j - ks][1]];
    };
    const side2 = (S, i) => { const f = (i - Ka) / Ny, h = half[S]; return [h.corner[0] + (h.tip[0] - h.corner[0]) * f, h.corner[1] + (h.tip[1] - h.corner[1]) * f]; };
    const q00 = raw2[pid(panel, Ka, 0)], q10 = raw2[pid(panel, Ka, Nu)], q01 = top2(0), q11 = top2(Nu);
    for (let i = Ka + 1; i <= Nv; i++) {
      const t = (i - Ka) / Ny;
      const Lq = side2('Right', i), Rq = side2('Left', i);
      for (let j = 0; j <= Nu; j++) {
        const s = j / Nu, Bq = raw2[pid(panel, Ka, j)], Tq = top2(j);
        raw2[pid(panel, i, j)] = [0, 1].map((c) => (1 - t) * Bq[c] + t * Tq[c] + (1 - s) * Lq[c] + s * Rq[c] -
          ((1 - s) * (1 - t) * q00[c] + s * (1 - t) * q10[c] + (1 - s) * t * q01[c] + s * t * q11[c]));
      }
    }
    // Flatten the yoke: the draft above is drawn from four measured lengths with
    // straight edges, but the sheet it has to become lies around the shoulder and
    // the armhole.  Move the yoke's 2D points (the scye row stays fixed) until
    // every grid edge and quad diagonal has the length it has on the body.  The
    // yoke pattern piece is then the unrolled sheet, as in draping on a stand.
    let flatten = null;
    if (prm.yokeFlattening > 0) {
      const nI = Ny, nJ = Nu + 1, q = new Float64Array(nI * nJ * 2);
      const qi = (i, j) => ((i - Ka - 1) * nJ + j) * 2;
      // start: each point at its distance along its grid row from the centre
      // column and along its grid column from the scye row (never folded)
      const jc = Nu >> 1;
      for (let j = 0; j <= Nu; j++) {
        let yy = Yrow[Ka];
        for (let i = Ka + 1; i <= Nv; i++) { yy += dist(g3(i, j), g3(i - 1, j)); q[qi(i, j) + 1] = yy; }
      }
      for (let i = Ka + 1; i <= Nv; i++) {
        let xx = 0;
        q[qi(i, jc)] = 0;
        for (let j = jc + 1; j <= Nu; j++) { xx += dist(g3(i, j), g3(i, j - 1)); q[qi(i, j)] = xx; }
        xx = 0;
        for (let j = jc - 1; j >= 0; j--) { xx -= dist(g3(i, j), g3(i, j + 1)); q[qi(i, j)] = xx; }
      }
      // links between grid points: grid edges and both quad diagonals, each with its length on the body.
      // Point index n = (row above the scye row) * nJ + column; the scye row itself (row 0) is fixed.
      const nP = (Ny + 1) * nJ, X = new Float64Array(nP), Y = new Float64Array(nP);
      for (let j = 0; j <= Nu; j++) { const r2 = raw2[pid(panel, Ka, j)]; X[j] = r2[0]; Y[j] = r2[1]; }
      for (let n = nJ; n < nP; n++) { X[n] = q[(n - nJ) * 2]; Y[n] = q[(n - nJ) * 2 + 1]; }
      const la = [], lb = [], lL = [];
      const link = (i, j, i2, j2) => { la.push((i - Ka) * nJ + j); lb.push((i2 - Ka) * nJ + j2); lL.push(dist(g3(i, j), g3(i2, j2))); };
      for (let i = Ka; i <= Nv; i++) {
        for (let j = 0; j <= Nu; j++) {
          if (j < Nu && i > Ka) link(i, j, i, j + 1);
          if (i < Nv) link(i, j, i + 1, j);
          if (i < Nv && j < Nu) { link(i, j, i + 1, j + 1); link(i, j + 1, i + 1, j); }
          // next-but-one neighbours: without them a strip of the sheet can satisfy every
          // length by lying folded back on itself, which is not a pattern piece
          if (i + 2 <= Nv) link(i, j, i + 2, j);
          if (j + 2 <= Nu && i > Ka) link(i, j, i, j + 2);
        }
      }
      const nL = la.length, LA = Uint32Array.from(la), LB = Uint32Array.from(lb), LL = Float64Array.from(lL);
      const ax = new Float64Array(nP), ay = new Float64Array(nP), cn = new Uint16Array(nP);
      const err = () => { let s = 0, mx = 0; for (let e = 0; e < nL; e++) { const a = LA[e], b = LB[e], v = Math.abs(Math.hypot(X[a] - X[b], Y[a] - Y[b]) / LL[e] - 1); s += v; if (v > mx) mx = v; } return { mean: s / nL, max: mx }; };
      const before = err();
      // the quad triangles of the yoke (as the fold check below splits them), with their area on the body
      const ta = [], tb = [], tc = [], tA = [];
      const area3 = (p, q, r) => { const u = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], v = [r[0] - p[0], r[1] - p[1], r[2] - p[2]]; return 0.5 * Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]); };
      for (let i = Ka; i < Nv; i++) for (let j = 0; j < Nu; j++) {
        const n = (ii, jj) => (ii - Ka) * nJ + jj;
        ta.push(n(i, j), n(i, j)); tb.push(n(i, j + 1), n(i + 1, j + 1)); tc.push(n(i + 1, j + 1), n(i + 1, j));
        tA.push(area3(g3(i, j), g3(i, j + 1), g3(i + 1, j + 1)), area3(g3(i, j), g3(i + 1, j + 1), g3(i + 1, j)));
      }
      // A flat piece cannot be folded over.  Where the body sheet is a saddle (the
      // armpit) the lengths alone are met best by folding a corner back over the
      // fixed scye row; this keeps every triangle's 2D area at least a quarter of
      // its area on the body (the lengths then give way a little instead, which
      // the pattern strain measures).
      const unfold = () => {
        let worst = Infinity;
        for (let t = 0; t < ta.length; t++) {
          const a = ta[t], b = tb[t], c = tc[t];
          const A = 0.5 * ((X[b] - X[a]) * (Y[c] - Y[a]) - (Y[b] - Y[a]) * (X[c] - X[a]));
          const def = 0.25 * tA[t] - A;
          worst = Math.min(worst, A / tA[t]);
          if (def <= 0) continue;
          const g = [[0.5 * (Y[b] - Y[c]), 0.5 * (X[c] - X[b])], [0.5 * (Y[c] - Y[a]), 0.5 * (X[a] - X[c])], [0.5 * (Y[a] - Y[b]), 0.5 * (X[b] - X[a])]];
          const ids = [a, b, c];
          let gg = 0;
          for (let k = 0; k < 3; k++) if (ids[k] >= nJ) gg += g[k][0] * g[k][0] + g[k][1] * g[k][1];
          if (gg < 1e-20) continue;
          for (let k = 0; k < 3; k++) if (ids[k] >= nJ) { X[ids[k]] += def * g[k][0] / gg; Y[ids[k]] += def * g[k][1] / gg; }
        }
        return worst;
      };
      for (let it = 0; it < prm.yokeFlattening; it++) {
        if (it > 0) unfold();
        ax.fill(0); ay.fill(0); cn.fill(0);
        for (let e = 0; e < nL; e++) {
          const a = LA[e], b = LB[e];
          const dx = X[b] - X[a], dy = Y[b] - Y[a], l = Math.sqrt(dx * dx + dy * dy);
          if (l < 1e-9) continue;
          const k = (l - LL[e]) / l;
          if (a < nJ) { ax[b] -= dx * k; ay[b] -= dy * k; cn[b]++; }            // a is on the fixed scye row: b takes the whole correction
          else { ax[a] += dx * k * 0.5; ay[a] += dy * k * 0.5; cn[a]++; ax[b] -= dx * k * 0.5; ay[b] -= dy * k * 0.5; cn[b]++; }
        }
        for (let n = nJ; n < nP; n++) if (cn[n]) { X[n] += 1.5 * ax[n] / cn[n]; Y[n] += 1.5 * ay[n] / cn[n]; }
      }
      for (let it = 0; it < 200 && unfold() < 0.25 - 1e-9; it++);
      for (let n = nJ; n < nP; n++) { q[(n - nJ) * 2] = X[n]; q[(n - nJ) * 2 + 1] = Y[n]; }
      for (let i = Ka + 1; i <= Nv; i++) for (let j = 0; j <= Nu; j++) raw2[pid(panel, i, j)] = [q[qi(i, j)], q[qi(i, j) + 1]];
      let inverted = 0;
      const invertedAt = [];
      const sgn2 = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      for (let i = Ka; i < Nv; i++) for (let j = 0; j < Nu; j++) {
        const a = raw2[pid(panel, i, j)], b = raw2[pid(panel, i, j + 1)], c = raw2[pid(panel, i + 1, j + 1)], d = raw2[pid(panel, i + 1, j)];
        if (sgn2(a, b, c) <= 0) { inverted++; invertedAt.push([i - Ka, j, 0]); }
        if (sgn2(a, c, d) <= 0) { inverted++; invertedAt.push([i - Ka, j, 1]); }
      }
      flatten = { iterations: prm.yokeFlattening, lengthErrorBefore: before, lengthErrorAfter: err(), invertedTriangles: inverted, invertedAt };
    }
    yokeFlatten.push(flatten);
    for (let i = 0; i <= Nv; i++) for (let j = 0; j <= Nu; j++) rawPart[pid(panel, i, j)] = front ? PART.front : PART.back;
    yokeMeasure.push({ panel: front ? 'front' : 'back', neckline: neckLen3, neckDepth: depth2, left: half.Left, right: half.Right });
    // outline for the pattern record (counter-clockwise from the hem's right end)
    const out = [];
    for (let j = 0; j <= Nu; j++) out.push(raw2[pid(panel, 0, j)]);
    for (let i = 1; i <= Nv; i++) out.push(raw2[pid(panel, i, Nu)]);
    for (let j = Nu - 1; j >= 0; j--) out.push(raw2[pid(panel, Nv, j)]);
    for (let i = Nv - 1; i >= 1; i--) out.push(raw2[pid(panel, i, 0)]);
    panelOutline[front ? 'front' : 'back'] = out;
  };
  buildPanel(0);
  buildPanel(1);
  ['Left', 'Right'].forEach((S, k) => {
    const A = arms[S];
    let y = 0;
    const out = [];
    for (let r = 0; r <= Ns; r++) {
      const R = A.rings[r];
      if (r > 0) {
        const prev = A.rings[r - 1];
        y -= Math.hypot(R.a - prev.a, (R.length - prev.length) / (2 * Math.PI));
      }
      for (let c = 0; c <= Ms; c++) {
        const g = c / Ms;
        raw3[sid(k, r, c)] = R.at(g);
        raw2[sid(k, r, c)] = [-R.length / 2 + (g <= 0.5 ? R.Hf * g * 2 : R.Hf + R.Hb * (g - 0.5) * 2), y];
        rawPart[sid(k, r, c)] = k === 0 ? PART.sleeveL : PART.sleeveR;
      }
    }
    for (let c = 0; c <= Ms; c++) out.push(raw2[sid(k, 0, c)]);
    for (let r = 1; r <= Ns; r++) out.push(raw2[sid(k, r, Ms)]);
    for (let c = Ms - 1; c >= 0; c--) out.push(raw2[sid(k, Ns, c)]);
    for (let r = Ns - 1; r >= 1; r--) out.push(raw2[sid(k, r, 0)]);
    panelOutline[k === 0 ? 'sleeveLeft' : 'sleeveRight'] = out;
  });

  // ---- neckband ------------------------------------------------------------------
  const bandSewn = [];
  let bandMeasure = null;
  if (nB) {
    const jb = ks + (nN >> 1);
    for (let j = jb; j >= ks; j--) bandSewn.push(pid(1, Nv, j));
    for (let j = ks + 1; j <= Nu - ks; j++) bandSewn.push(pid(0, Nv, j));
    for (let j = Nu - ks - 1; j >= jb; j--) bandSewn.push(pid(1, Nv, j));
    const O = [], I = [];
    for (let k = 0; k <= nB; k++) O.push(raw3[bandSewn[k]]);
    for (let m = 0; m <= 2 * nB; m++) I.push(neckRim[m]);
    const flat = unrollStrip(O, I), cutTo = 1 + prm.neck.bandEase;
    for (let k = 0; k <= nB; k++) { raw3[bandO(k)] = O[k]; raw2[bandO(k)] = [flat.O[k][0] * cutTo, flat.O[k][1] * cutTo]; rawPart[bandO(k)] = PART.neckband; }
    for (let m = 0; m <= 2 * nB; m++) { raw3[bandI(m)] = I[m]; raw2[bandI(m)] = [flat.I[m][0] * cutTo, flat.I[m][1] * cutTo]; rawPart[bandI(m)] = PART.neckband; }
    const out = [];
    for (let k = 0; k <= nB; k++) out.push(raw2[bandO(k)]);
    for (let m = 2 * nB; m >= 0; m--) out.push(raw2[bandI(m)]);
    panelOutline.neckband = out;
    let widthSum = 0;
    for (let k = 0; k < nB; k++) widthSum += dist(O[k], I[2 * k]);
    bandMeasure = { sewnOnBody: polylineLength(O), freeOnBody: polylineLength(I), width: widthSum / nB, cutTo };
    // UV-only straight-cut rectangular strip for the neckband (never alters raw2, rest lengths or fit)
    // so knit/weave grain runs circumferentially around the collar with vertical rib wales across its width.
    const cumO = [0];
    for (let k = 0; k < nB; k++) cumO.push(cumO[k] + dist(O[k], O[k + 1]));
    const lenO = cumO[nB] || 1;
    const stripLen = 0.5 * (bandMeasure.sewnOnBody + bandMeasure.freeOnBody) * cutTo;
    const stripW = Math.max(1e-4, bandMeasure.width * cutTo);
    const rawUV = cloth.rawUV || (cloth.rawUV = new Array(nRaw));
    for (let k = 0; k <= nB; k++) rawUV[bandO(k)] = [(cumO[k] / lenO - 0.5) * stripLen, 0];
    for (let k = 0; k < nB; k++) {
      const x0 = rawUV[bandO(k)][0], x1 = rawUV[bandO(k + 1)][0];
      rawUV[bandI(2 * k)] = [x0, stripW];
      rawUV[bandI(2 * k + 1)] = [0.5 * (x0 + x1), stripW];
    }
    rawUV[bandI(2 * nB)] = [rawUV[bandO(nB)][0], stripW];
  }

  // ---- sewing: weld the seam vertices ------------------------------------------
  const seams = [];
  for (let i = 0; i <= Ka; i++) { cloth.sew(pid(0, i, 0), pid(1, i, 0)); cloth.sew(pid(0, i, Nu), pid(1, i, Nu)); }
  seams.push({ name: 'side-right', a: 'front.right', b: 'back.right', vertices: Ka + 1 }, { name: 'side-left', a: 'front.left', b: 'back.left', vertices: Ka + 1 });
  for (let j = 0; j <= ks; j++) { cloth.sew(pid(0, Nv, j), pid(1, Nv, j)); cloth.sew(pid(0, Nv, Nu - j), pid(1, Nv, Nu - j)); }
  seams.push({ name: 'shoulder-right', a: 'front.top[0..s]', b: 'back.top[0..s]', vertices: ks + 1 }, { name: 'shoulder-left', a: 'front.top[n-s..n]', b: 'back.top[n-s..n]', vertices: ks + 1 });
  ['Left', 'Right'].forEach((S, k) => {
    const col = S === 'Left' ? Nu : 0;
    for (let i = Ka; i <= Nv; i++) { cloth.sew(pid(0, i, col), sid(k, 0, i - Ka)); cloth.sew(pid(1, i, col), sid(k, 0, Ms - (i - Ka))); }
    for (let r = 0; r <= Ns; r++) cloth.sew(sid(k, r, 0), sid(k, r, Ms));
    seams.push({ name: `armscye-${S.toLowerCase()}`, a: `sleeve${S}.cap`, b: 'front.armscye + back.armscye', vertices: Ms + 1 },
      { name: `underarm-${S.toLowerCase()}`, a: `sleeve${S}.front-edge`, b: `sleeve${S}.back-edge`, vertices: Ns + 1 });
  });
  if (nB) {
    for (let k = 0; k <= nB; k++) cloth.sew(bandO(k), bandSewn[k]);
    cloth.sew(bandI(0), bandI(2 * nB));
    seams.push({ name: 'neckband', a: 'neckband.sewn-edge', b: 'front.neckline + back.neckline', vertices: nB }, { name: 'neckband-centre-back', a: 'neckband.end', b: 'neckband.start', vertices: 2 });
  }
  cloth.weld();
  const { nv, pos, uv, part, seamVertex } = cloth;

  // Preserve sewing IDs for the optional low-resolution preview. The render
  // mesh can have unrelated, duplicated UV vertices on the same sewing line.
  const grids = [];
  function recordGrid(rows, cols, start, flip) {
    if (prm.sleeveCorrection) grids.push({
      rows, cols, flip, ids: cloth.newId.slice(start, start + (rows + 1) * (cols + 1)),
    });
  }
  // ---- triangles and pattern rest lengths ----------------------------------------
  for (let panel = 0; panel < 2; panel++) {
    const i0 = Ka >> 1, j0 = Nu >> 1;
    const flip = !cloth.outward(pid(panel, i0, j0), pid(panel, i0, j0 + 1), pid(panel, i0 + 1, j0 + 1), qAll);
    recordGrid(Nv, Nu, pid(panel, 0, 0), flip);
    for (let i = 0; i < Nv; i++) for (let j = 0; j < Nu; j++) cloth.quad(pid(panel, i, j), pid(panel, i, j + 1), pid(panel, i + 1, j + 1), pid(panel, i + 1, j), flip);
  }
  for (let k = 0; k < 2; k++) {
    const r0 = Ns >> 1, c0 = Ms >> 2;
    const flip = !cloth.outward(sid(k, r0, c0), sid(k, r0, c0 + 1), sid(k, r0 + 1, c0 + 1), qAll);
    recordGrid(Ns, Ms, sid(k, 0, 0), flip);
    for (let r = 0; r < Ns; r++) for (let c = 0; c < Ms; c++) cloth.quad(sid(k, r, c), sid(k, r, c + 1), sid(k, r + 1, c + 1), sid(k, r + 1, c), flip);
  }
  if (nB) {
    const flip = !cloth.outward(bandI(nB), bandO(nB >> 1), bandI(nB + 1), qAll);
    for (let k = 0; k < nB; k++) {
      addTri(cloth, bandI(2 * k), bandO(k), bandI(2 * k + 1), flip);
      addTri(cloth, bandO(k), bandO(k + 1), bandI(2 * k + 1), flip);
      addTri(cloth, bandI(2 * k + 1), bandO(k + 1), bandI(2 * k + 2), flip);
    }
  }
  cloth.finish();
  const { index, ne, eA, eB, eL, boundary } = cloth;

  const strainBefore = clothStrain(pos, eA, eB, eL);
  const stages = input.debug ? { arranged: Float64Array.from(pos), neckDraft } : null;
  const tArrange = now();

  // ---- relax towards the pattern, colliding with the body (rest pose) ---------------
  // (and with what is worn underneath: the body and those garments, closed, as one surface)
  let qRest = qAll;
  if (under.length) {
    let n = nBody;
    const list = [Array.from(tris)];
    for (const c of underClosed) { list.push(Array.from(c.tris, (i) => i + n)); n += c.positions.length / 3; }
    const all = new Float32Array(n * 3);
    all.set(P.subarray(0, nBody * 3));
    n = nBody;
    for (const c of underClosed) { all.set(c.positions, n * 3); n += c.positions.length / 3; }
    qRest = new TriMeshQuery(all, Uint32Array.from(list.flat()), 0.015);
  }
  const restClear = Math.max(prm.minClearance, prm.standoff);
  const bandClear = Math.max(prm.minClearance, prm.neck.bandClearance ?? restClear);
  const clearOf = new Float32Array(nv).fill(restClear), bandFree = [];
  for (let v = 0; v < nv; v++) if (part[v] === PART.neckband && !seamVertex[v] && prm.neck.bandSettle) bandFree.push(v);
  for (let v = 0; v < nv; v++) if (part[v] === PART.neckband) clearOf[v] = bandClear;
  relaxShirt(pos, nv, eA, eB, eL, prm.relaxIterations, qRest, clearOf);
  // ---- cut edges: evened along the rim only -----------------------------------------------
  const rims = capOpenings(index, nv).loops;
  const rimMoved = [];
  if (prm.rimEvening.passes > 0) {
    for (const loop of rims) {
      const c = clearOf[loop[0]];
      const keep = (a, o) => { if (qRest.closest(a[o], a[o + 1], a[o + 2], 0.06) && qRest.sd < c) { a[o] = qRest.cx + qRest.nxr * c; a[o + 1] = qRest.cy + qRest.nyr * c; a[o + 2] = qRest.cz + qRest.nzr * c; } };
      rimMoved.push(evenRim(pos, loop, { passes: prm.rimEvening.passes, window: prm.rimEvening.window, strength: prm.rimEvening.strength, rounds: prm.rimEvening.rounds, keep }));
    }
  }
  const strainAfter = clothStrain(pos, eA, eB, eL);
  if (stages) stages.relaxed = Float64Array.from(pos);
  const tRelax = now();

  // ---- skin weights from the body ---------------------------------------------------
  const nb = input.boneNames.length;
  const partQuery = [qTorso, qTorso, qArm.Left, qArm.Right, qAll];
  const ownWeights = new Uint8Array(nv);
  for (const v of bandFree) ownWeights[v] = 1;
  const { skinIndex, skinWeight, nbrStart, nbr } = skinShirtFromBody({ pos, nv, nb, si, sw, eA, eB, qAll, rims, rimPasses: prm.rimEvening.passes > 0 ? prm.rimEvening.weightPasses : 0, ownWeights,
    queryFor: (v) => ((seamVertex[v] || (part[v] < 2 && pos[v * 3 + 1] > yScye)) ? qAll : partQuery[part[v]]) });
  const tWeights = now();

  // ---- clearance over the clip ---------------------------------------------------------
  const settleRim = rims.filter((loop) => part[loop[0]] === PART.neckband);
  const { bind, animStats } = clearOverClip({ input, P, tris, nBody, si, sw, prm, nv, pos, index, eA, eB, skinIndex, skinWeight, nbrStart, nbr, part, tWeights, under, rims, rimPasses: prm.rimEvening.passes > 0 ? (prm.rimEvening.clearPasses ?? prm.rimEvening.weightPasses) : 0,
    afterClear: (ctx) => settleNeckband({ ...ctx, skinIndex, skinWeight, qRest, prm, nv, settleIn: bandFree, settleRim }) });
  const tAnim = now();

  // rest-pose distance statistics
  const { minD, maxD, area2 } = clothStats(bind, nv, qAll, boundary, index, uv);
  const round = (x) => Math.round(x * 1e5) / 1e5;
  const outline = (pts) => pts.map((p) => [round(p[0]), round(p[1])]);
  return {
    positions: bind,
    ...(prm.sleeveCorrection ? { grids, morphTargets: buildShirtSleeveCorrectives({
      ...input, scyeHeight: yScye, shirtPositions: bind, shirtIndex: index,
      shirtPart: part, shirtSeamVertex: seamVertex, shirtSkinIndex: skinIndex, shirtSkinWeight: skinWeight,
    }) } : {}),
    index: Uint32Array.from(index),
    name: 'Shirt',
    uv, skinIndex, skinWeight, part, boundary, seamVertex,
    renderIndex: cloth.renderIndex, renderToWelded: cloth.renderToWelded, renderUV: cloth.renderUV,
    renderPart: cloth.renderPart, uvScale: cloth.uvScale, uvPanels: cloth.uvPanels,
    edges: { a: eA, b: eB, rest: eL },      // pattern edges (incl. quad diagonals) with their length in the 2D draft
    ...(stages ? { stages } : {}),
    pattern: {
      units: 'metres',
      measurements: {
        chestGirth: round(rings[Ka].girth), waistGirth: round(torsoRing(yWaist, 0).girth), hipGirth: round(rings[0].girth),
        scyeHeight: round(yScye), hemHeight: round(yHem), waistHeight: round(yWaist),
        upperArmGirthLeft: round(arms.Left.rings[0].girth), upperArmGirthRight: round(arms.Right.rings[0].girth),
        armscyeDropLeft: round(arms.Left.a0), armscyeDropRight: round(arms.Right.a0),
        sleeveLengthLeft: round(arms.Left.a1 - arms.Left.a0), sleeveLengthRight: round(arms.Right.a1 - arms.Right.a0),
        neckWidth: round(2 * xNp),
        ...(bandMeasure ? { neckbandWidth: round(bandMeasure.width), neckbandSewnEdge: round(bandMeasure.sewnOnBody * bandMeasure.cutTo), neckbandFreeEdge: round(bandMeasure.freeOnBody * bandMeasure.cutTo), necklineOnBody: round(bandMeasure.sewnOnBody) } : {}),
      },
      yoke: yokeMeasure.map((y) => ({ panel: y.panel, necklineLength: round(y.neckline), neckDepth: round(y.neckDepth), shoulderSeamLeft: round(y.left.Ls), shoulderSeamRight: round(y.right.Ls), armscyeLeft: round(y.left.armLen), armscyeRight: round(y.right.armLen) })),
      panels: Object.fromEntries(Object.entries(panelOutline).map(([k, v]) => [k, outline(v)])),
      seams,
      clothArea: round(area2),
    },
    stats: {
      vertices: nv, triangles: index.length / 3, edges: ne,
      strainBeforeRelax: strainBefore, strainAfterRelax: strainAfter,
      yokeFlatten,
      rims: rims.length, rimEvenedMaxM: rimMoved,
      restMinDistanceM: minD, restMaxDistanceM: maxD,
      anim: animStats,
      ms: { arrange: tArrange - t0, relax: tRelax - tArrange, weights: tWeights - tRelax, anim: tAnim - tWeights, total: now() - t0 },
    },
  };
}
