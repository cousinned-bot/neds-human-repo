// Shared cloth code for every garment generated from a sewn-panel pattern.
//
//   a garment module (shirt.js, trousers.js, ...) drafts its panels from body
//   measurements + ease and says how they are sewn; everything after that is
//   the same for all garments and lives here:
//     ClothBuilder      panel grid points -> sewn mesh (seam vertices welded), triangles, pattern rest lengths, open edges
//     flattenGrid       unroll a panel laid on the body into its 2D pattern piece
//     relaxCloth        relax towards the pattern's edge lengths with collision
//     skinFromBody      skin weights from the body surface, evened over the cloth
//     clearOverClip     clearance over the clip poses (with the garments worn underneath as part of the surface to clear)
//     capOpenings       close a garment's openings so that "inside the garment" is defined for the layer above it
//     clothStats        rest-pose distance statistics and pattern area
//
// Pure JS: runs in the garment worker, on the main thread, or in Node.  Deterministic.
import { TriMeshQuery, WindingX, computeVertexNormals } from '../geom/closest.js';
import { skinPoints, skinPointsAt, blendMatrix } from '../pose.js';

export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a) => Math.hypot(a[0], a[1], a[2]);
export const norm = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
export const lerp3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
export const mod = (a, n) => ((a % n) + n) % n;

export function now() { return (typeof performance !== 'undefined' ? performance : Date).now(); }

export function polylineLength(pts) {
  let l = 0;
  for (let i = 1; i < pts.length; i++) l += dist(pts[i], pts[i - 1]);
  return l;
}

/** Resample a polyline to n+1 points, uniform in arc length. */
export function resample(pts, n) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + dist(pts[i], pts[i - 1]));
  const total = cum[cum.length - 1];
  const out = [];
  let k = 0;
  for (let i = 0; i <= n; i++) {
    const s = total * i / n;
    while (k < pts.length - 2 && cum[k + 1] < s) k++;
    const seg = cum[k + 1] - cum[k];
    out.push(lerp3(pts[k], pts[k + 1], seg > 0 ? (s - cum[k]) / seg : 0));
  }
  return out;
}

/**
 * Panels -> sewn cloth.  A garment fills raw3 (position on the body), raw2 (position in the 2D pattern) and rawPart
 * (panel id) for every panel grid point, calls sew(a, b) for every pair of points a seam joins, weld(), then quad()
 * for every grid cell, then finish().
 */
export class ClothBuilder {
  constructor(nRaw) {
    this.nRaw = nRaw;
    this.raw3 = new Array(nRaw); this.raw2 = new Array(nRaw); this.rawPart = new Uint8Array(nRaw);
    const parent = this.parent = new Int32Array(nRaw);
    for (let i = 0; i < nRaw; i++) parent[i] = i;
    this.index = [];
    this.rawIndex = [];                           // unwelded corner ids matching `index`, used for seam-split UV atlas
    this.rest = new Map();                        // edge key -> [sum, count]
  }

  find(a) { const parent = this.parent; while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; }

  sew(a, b) { a = this.find(a); b = this.find(b); if (a !== b) this.parent[Math.max(a, b)] = Math.min(a, b); }

  /** Weld the sewn points: a seam vertex sits at the mean of the panel points it joins and takes the pattern position of the first. */
  weld() {
    const { nRaw, raw3, raw2, rawPart } = this;
    const newId = this.newId = new Int32Array(nRaw).fill(-1);
    let nv = 0;
    for (let i = 0; i < nRaw; i++) if (this.find(i) === i) newId[i] = nv++;
    for (let i = 0; i < nRaw; i++) newId[i] = newId[this.find(i)];
    const pos = new Float64Array(nv * 3), cnt = new Uint8Array(nv), uv = new Float32Array(nv * 2), part = new Uint8Array(nv);
    const seamVertex = new Uint8Array(nv);
    for (let i = 0; i < nRaw; i++) {
      const v = newId[i];
      pos[v * 3] += raw3[i][0]; pos[v * 3 + 1] += raw3[i][1]; pos[v * 3 + 2] += raw3[i][2];
      cnt[v]++;
      if (this.find(i) === i) { uv[v * 2] = raw2[i][0]; uv[v * 2 + 1] = raw2[i][1]; part[v] = rawPart[i]; }
    }
    for (let v = 0; v < nv; v++) { pos[v * 3] /= cnt[v]; pos[v * 3 + 1] /= cnt[v]; pos[v * 3 + 2] /= cnt[v]; if (cnt[v] > 1) seamVertex[v] = 1; }
    this.nv = nv; this.pos = pos; this.uv = uv; this.part = part; this.seamVertex = seamVertex;
    return this;
  }

  addEdge(ra, rb) {
    const { newId, nv, raw2, rest } = this;
    const a = newId[ra], b = newId[rb];
    if (a === b) return;
    const key = a < b ? a * nv + b : b * nv + a;
    const l = Math.hypot(raw2[ra][0] - raw2[rb][0], raw2[ra][1] - raw2[rb][1]);
    const e = rest.get(key);
    if (e) { e[0] += l; e[1]++; } else rest.set(key, [l, 1]);
  }

  /** One grid cell: a-b bottom, d-c top (raw point ids). */
  quad(a, b, c, d, flip) {
    const { newId, index } = this;
    const t = flip ? [[a, c, b], [a, d, c]] : [[a, b, c], [a, c, d]];
    for (const [p, q, r] of t) {
      if (newId[p] === newId[q] || newId[q] === newId[r] || newId[p] === newId[r]) continue;
      index.push(newId[p], newId[q], newId[r]);
      this.rawIndex.push(p, q, r);
      this.addEdge(p, q); this.addEdge(q, r); this.addEdge(r, p);
    }
    this.addEdge(b, d);                               // the other diagonal resists shear
  }

  /** Does triangle (a, b, c) of raw points face away from the body `q` (a TriMeshQuery)? */
  outward(ra, rb, rc, q) {
    const A = this.raw3[ra], B = this.raw3[rb], C = this.raw3[rc];
    const n = cross(sub(B, A), sub(C, A));
    const m = mul(add(add(A, B), C), 1 / 3);
    q.closest(m[0], m[1], m[2], 0.3);
    return dot(n, [m[0] - q.cx, m[1] - q.cy, m[2] - q.cz]) > 0;
  }

  /** Pattern edges with their rest lengths, and the open edges (hems, cuffs, collar, waist). */
  finish() {
    const { rest, nv, index } = this;
    const ne = rest.size;
    const eA = new Uint32Array(ne), eB = new Uint32Array(ne), eL = new Float64Array(ne);
    { let e = 0; for (const [key, [sum, c]] of rest) { eA[e] = Math.floor(key / nv); eB[e] = key % nv; eL[e] = sum / c; e++; } }
    // open edges: triangle edges used once
    const edgeUse = new Map();
    for (let t = 0; t < index.length; t += 3) {
      for (let k = 0; k < 3; k++) {
        const a = index[t + k], b = index[t + (k + 1) % 3];
        const key = a < b ? a * nv + b : b * nv + a;
        edgeUse.set(key, (edgeUse.get(key) || 0) + 1);
      }
    }
    const boundary = new Uint8Array(nv);
    for (const [key, c] of edgeUse) if (c === 1) { boundary[Math.floor(key / nv)] = 1; boundary[key % nv] = 1; }
    this.ne = ne; this.eA = eA; this.eB = eB; this.eL = eL; this.boundary = boundary;
    this._buildRenderUV();
    return this;
  }

  /**
   * Pack each 2D pattern panel (raw2 grouped by rawPart) into a single non-overlapping,
   * uniform-scale [0, 1]^2 UV atlas with gutter padding, 0-deg rotation (preserving panel
   * warp/weft grain) and consistent outward winding, splitting only vertices along UV seams so
   * interior vertices stay shared and welded simulation topology remains untouched.
   */
  _buildRenderUV(pad = 0.015) {
    const { rawIndex, raw2, rawPart, newId, nRaw } = this;
    const ux = new Float64Array(nRaw), uy = new Float64Array(nRaw);
    const used = new Uint8Array(nRaw);
    const panels = new Map();
    for (let i = 0; i < rawIndex.length; i++) {
      const r = rawIndex[i];
      if (!used[r]) { used[r] = 1; const q = (this.rawUV && this.rawUV[r]) || raw2[r]; ux[r] = q[0]; uy[r] = q[1]; }
      const pid = rawPart[r];
      if (!panels.has(pid)) panels.set(pid, { id: pid, minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity, signedArea: 0, tris: [] });
    }
    for (let t = 0; t < rawIndex.length; t += 3) {
      const a = rawIndex[t], b = rawIndex[t + 1], c = rawIndex[t + 2];
      const p = panels.get(rawPart[a]);
      p.tris.push(t);
      p.signedArea += (ux[b] - ux[a]) * (-uy[c] + uy[a]) - (ux[c] - ux[a]) * (-uy[b] + uy[a]);
    }
    // UV-only unfold guard (never mutates raw2, rest lengths or fit).
    for (const p of panels.values()) {
      const orient = p.signedArea >= 0 ? 1 : -1;
      const area2 = (a, b, c) => (ux[b] - ux[a]) * (-uy[c] + uy[a]) - (ux[c] - ux[a]) * (-uy[b] + uy[a]);
      let inv = 0;
      for (const t of p.tris) if (orient * area2(rawIndex[t], rawIndex[t + 1], rawIndex[t + 2]) <= 1e-12) inv++;
      if (inv > 0) {
        const epsA = 1e-6;
        for (let it = 0; it < 200; it++) {
          let bad = 0;
          for (const t of p.tris) {
            const a = rawIndex[t], b = rawIndex[t + 1], c = rawIndex[t + 2];
            const A = 0.5 * orient * area2(a, b, c);
            if (A >= epsA) continue;
            bad++;
            const def = epsA - A;
            const gx0 = 0.5 * orient * (-uy[b] + uy[c]), gy0 = 0.5 * orient * (ux[c] - ux[b]);
            const gx1 = 0.5 * orient * (-uy[c] + uy[a]), gy1 = 0.5 * orient * (ux[a] - ux[c]);
            const gx2 = 0.5 * orient * (-uy[a] + uy[b]), gy2 = 0.5 * orient * (ux[b] - ux[a]);
            const gg = gx0 * gx0 + gy0 * gy0 + gx1 * gx1 + gy1 * gy1 + gx2 * gx2 + gy2 * gy2;
            if (gg < 1e-20) continue;
            const s = def / gg;
            ux[a] += gx0 * s; uy[a] -= gy0 * s;
            ux[b] += gx1 * s; uy[b] -= gy1 * s;
            ux[c] += gx2 * s; uy[c] -= gy2 * s;
          }
          if (!bad) break;
        }
      }
      for (const t of p.tris) for (let k = 0; k < 3; k++) {
        const r = rawIndex[t + k];
        if (ux[r] < p.minX) p.minX = ux[r]; if (ux[r] > p.maxX) p.maxX = ux[r];
        if (uy[r] < p.minY) p.minY = uy[r]; if (uy[r] > p.maxY) p.maxY = uy[r];
      }
    }
    const list = [];
    let maxDim = 1e-6;
    for (const p of panels.values()) {
      p.w = Math.max(1e-5, p.maxX - p.minX);
      p.h = Math.max(1e-5, p.maxY - p.minY);
      p.mirrorU = p.signedArea > 0;
      if (p.w > maxDim) maxDim = p.w;
      if (p.h > maxDim) maxDim = p.h;
      list.push(p);
    }
    const usable = 1 - 2 * pad;
    const tryPack = (order, s) => {
      let x = pad, y = pad, rowH = 0;
      const placed = new Map();
      for (const p of order) {
        const pw = p.w * s, ph = p.h * s;
        if (pw > usable + 1e-12 || ph > usable + 1e-12) return null;
        if (x > pad + 1e-12 && x + pw > 1 - pad + 1e-12) { x = pad; y += rowH + pad; rowH = 0; }
        if (y + ph > 1 - pad + 1e-12) return null;
        placed.set(p.id, { ox: x, oy: y });
        x += pw + pad;
        if (ph > rowH) rowH = ph;
      }
      return placed;
    };
    const orders = [
      list.slice().sort((a, b) => (b.h - a.h) || (b.w - a.w) || (a.id - b.id)),
      list.slice().sort((a, b) => (b.w - a.w) || (b.h - a.h) || (a.id - b.id)),
    ];
    let bestScale = 0, bestPlaced = null;
    for (const order of orders) {
      let lo = 0, hi = usable / maxDim, loPlaced = tryPack(order, 0);
      for (let it = 0; it < 40; it++) {
        const mid = (lo + hi) * 0.5;
        const res = tryPack(order, mid);
        if (res) { lo = mid; loPlaced = res; } else hi = mid;
      }
      if (lo > bestScale && loPlaced) { bestScale = lo; bestPlaced = loPlaced; }
    }
    const vMap = new Map();
    const r2w = [], ruv = [], rPart = [];
    const rIdx = new Uint32Array(rawIndex.length);
    for (let i = 0; i < rawIndex.length; i++) {
      const r = rawIndex[i], w = newId[r], pid = rawPart[r];
      const p = panels.get(pid), pl = bestPlaced.get(pid);
      const px = p.mirrorU ? (p.maxX - ux[r]) : (ux[r] - p.minX);
      const py = p.h - (uy[r] - p.minY);
      const u = pl.ox + px * bestScale;
      const v = pl.oy + py * bestScale;
      const key = `${w}:${pid}:${Math.round(u * 1e6)}:${Math.round(v * 1e6)}`;
      let id = vMap.get(key);
      if (id === undefined) {
        id = r2w.length;
        vMap.set(key, id);
        r2w.push(w);
        ruv.push(u, v);
        rPart.push(pid);
      }
      rIdx[i] = id;
    }
    this.renderIndex = rIdx;
    this.renderToWelded = Uint32Array.from(r2w);
    this.renderUV = Float32Array.from(ruv);
    this.renderPart = Uint8Array.from(rPart);
    this.uvScale = bestScale;
    this.uvPanels = list.map((p) => {
      const pl = bestPlaced.get(p.id);
      return { id: p.id, minX: p.minX, maxX: p.maxX, minY: p.minY, maxY: p.maxY, w: p.w, h: p.h, mirrorU: p.mirrorU, ox: pl.ox, oy: pl.oy, scale: bestScale };
    });
  }
}

/**
 * Expand a per-welded-vertex attribute (positions, normals, skinIndex, skinWeight, or morph target
 * deltas) to the seam-split render vertex layout via `renderToWelded`.
 * When `renderToWelded` is omitted, copies `src` verbatim.
 */
export function expandWeldedAttribute(src, renderToWelded, itemSize, dst = null) {
  const Ctor = (src && src.constructor && src.constructor.BYTES_PER_ELEMENT) ? src.constructor : Float32Array;
  if (!renderToWelded) {
    const out = dst || new Ctor(src.length);
    out.set(src);
    return out;
  }
  const nr = renderToWelded.length;
  const out = dst || new Ctor(nr * itemSize);
  for (let i = 0; i < nr; i++) {
    const w = renderToWelded[i] * itemSize;
    const o = i * itemSize;
    for (let k = 0; k < itemSize; k++) out[o + k] = src[w + k];
  }
  return out;
}

/**
 * Expand welded morph target deltas (array of `{ name?, position, normal?, influence? }`)
 * through `renderToWelded` so split UV seam vertices share identical position and normal deltas.
 */
export function expandWeldedMorphTargets(morphTargets, renderToWelded) {
  if (!Array.isArray(morphTargets) || morphTargets.length === 0) return [];
  return morphTargets.map((mt, idx) => ({
    name: mt.name || `morph_${idx}`,
    position: expandWeldedAttribute(mt.position, renderToWelded, 3, new Float32Array((renderToWelded ? renderToWelded.length : mt.position.length / 3) * 3)),
    normal: mt.normal ? expandWeldedAttribute(mt.normal, renderToWelded, 3, new Float32Array((renderToWelded ? renderToWelded.length : mt.normal.length / 3) * 3)) : null,
    influence: Number.isFinite(mt.influence) ? mt.influence : 0,
  }));
}

/** Mean and largest relative difference between the cloth's edge lengths and their pattern lengths. */
export function clothStrain(pos, eA, eB, eL) {
  const ne = eA.length;
  let s = 0, mx = 0;
  for (let e = 0; e < ne; e++) {
    const a = eA[e] * 3, b = eB[e] * 3;
    const l = Math.hypot(pos[a] - pos[b], pos[a + 1] - pos[b + 1], pos[a + 2] - pos[b + 2]);
    const st = Math.abs(l / eL[e] - 1);
    s += st; if (st > mx) mx = st;
  }
  return { mean: s / ne, max: mx };
}

/** Put every cloth vertex nearer to the surface `q` than minD back at that distance (rest pose). */
export function collideCloth(pos, nv, q, minD) {
  let n = 0;
  for (let v = 0; v < nv; v++) {
    if (!q.closest(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2], 0.06)) continue;
    if (q.sd < minD) {
      pos[v * 3] = q.cx + q.nxr * minD; pos[v * 3 + 1] = q.cy + q.nyr * minD; pos[v * 3 + 2] = q.cz + q.nzr * minD;
      n++;
    }
  }
  return n;
}

/** Relax towards the pattern's edge lengths, colliding with the surface `q` (rest pose). */
export function relaxCloth(pos, nv, eA, eB, eL, iterations, q, clearance) {
  const ne = eA.length;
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
    collideCloth(pos, nv, q, clearance);
  }
  collideCloth(pos, nv, q, clearance);
}

/**
 * Skin weights from the body: each cloth vertex takes the weights of the nearest point of the body surface that
 * `queryFor(v)` names (its own body part, or the whole body on seams), `qAll` when that one is out of reach; then two
 * smoothing passes over the cloth so weights do not jump between neighbours.  Also returns the cloth's neighbour lists.
 */
export function skinFromBody({ pos, nv, nb, si, sw, eA, eB, queryFor, qAll }) {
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
        wTmp[v * nb + b] = 0.5 * wAcc[v * nb + b] + 0.5 * s / n;
      }
    }
    wAcc.set(wTmp);
  }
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
 * Close the openings of a garment (waist, hems, cuffs, collar): every loop of open edges gets a fan of triangles to
 * a centre point, wound so that the closed surface is consistently oriented.  The centre points are extra vertices
 * nv, nv + 1, ... (one per loop); capCentres() places them.  Used to decide "inside the garment" for the layer above.
 */
export function capOpenings(index, nv) {
  const use = new Map();
  for (let t = 0; t < index.length; t += 3) for (let k = 0; k < 3; k++) {
    const a = index[t + k], b = index[t + (k + 1) % 3], key = a < b ? a * nv + b : b * nv + a;
    use.set(key, (use.get(key) || 0) + 1);
  }
  const next = new Map();
  for (let t = 0; t < index.length; t += 3) for (let k = 0; k < 3; k++) {
    const a = index[t + k], b = index[t + (k + 1) % 3], key = a < b ? a * nv + b : b * nv + a;
    if (use.get(key) === 1) next.set(a, b);
  }
  const loops = [], tris = [], seen = new Set();
  for (const start of next.keys()) {
    if (seen.has(start)) continue;
    const loop = [];
    for (let v = start; v !== undefined && !seen.has(v); v = next.get(v)) { seen.add(v); loop.push(v); }
    const c = nv + loops.length;
    for (let i = 0; i < loop.length; i++) tris.push(loop[(i + 1) % loop.length], loop[i], c);
    loops.push(loop);
  }
  return { loops, tris: Uint32Array.from(tris) };
}

/** Write each loop's centre (mean of its vertices) into positions nv, nv + 1, ... */
export function capCentres(pos, nv, loops) {
  loops.forEach((loop, k) => {
    let x = 0, y = 0, z = 0;
    for (const v of loop) { x += pos[v * 3]; y += pos[v * 3 + 1]; z += pos[v * 3 + 2]; }
    const o = (nv + k) * 3;
    pos[o] = x / loop.length; pos[o + 1] = y / loop.length; pos[o + 2] = z / loop.length;
  });
  return pos;
}

/** A fitted garment as a closed surface in its rest pose: { positions, tris } (positions include the cap centres). */
export function closedGarment(g) {
  const nv = g.positions.length / 3, caps = capOpenings(g.index, nv);
  const positions = new Float32Array((nv + caps.loops.length) * 3);
  positions.set(g.positions);
  capCentres(positions, nv, caps.loops);
  const tris = new Uint32Array(g.index.length + caps.tris.length);
  tris.set(g.index); tris.set(caps.tris, g.index.length);
  return { positions, tris, vertices: nv };
}

/**
 * Unroll a panel that lies on the body into its 2D pattern piece (as in draping on a stand): move the 2D points until
 * every grid edge, quad diagonal and next-but-one link has the length it has on the body.
 * @param rows, cols   grid size in cells (points: (rows + 1) x (cols + 1))
 * @param p3(i, j)     the grid point on the body
 * @param init(i, j)   its starting place in 2D [x, y] (must not be folded)
 * @param iterations   passes
 * @returns { at(i, j) -> [x, y], lengthErrorBefore, lengthErrorAfter, invertedTriangles }
 */
export function flattenGrid({ rows, cols, p3, init, iterations }) {
  const nJ = cols + 1, nP = (rows + 1) * nJ, X = new Float64Array(nP), Y = new Float64Array(nP);
  for (let i = 0; i <= rows; i++) for (let j = 0; j <= cols; j++) { const q = init(i, j); X[i * nJ + j] = q[0]; Y[i * nJ + j] = q[1]; }
  const la = [], lb = [], lL = [];
  const link = (i, j, i2, j2) => { la.push(i * nJ + j); lb.push(i2 * nJ + j2); lL.push(dist(p3(i, j), p3(i2, j2))); };
  for (let i = 0; i <= rows; i++) {
    for (let j = 0; j <= cols; j++) {
      if (j < cols) link(i, j, i, j + 1);
      if (i < rows) link(i, j, i + 1, j);
      if (i < rows && j < cols) { link(i, j, i + 1, j + 1); link(i, j + 1, i + 1, j); }
      // next-but-one neighbours: without them a strip of the sheet can satisfy every length by lying folded back on itself
      if (i + 2 <= rows) link(i, j, i + 2, j);
      if (j + 2 <= cols) link(i, j, i, j + 2);
    }
  }
  const nL = la.length, LA = Uint32Array.from(la), LB = Uint32Array.from(lb), LL = Float64Array.from(lL);
  const ax = new Float64Array(nP), ay = new Float64Array(nP), cn = new Uint16Array(nP);
  const err = () => { let s = 0, mx = 0, n = 0; for (let e = 0; e < nL; e++) { if (LL[e] < 1e-9) continue; const a = LA[e], b = LB[e], v = Math.abs(Math.hypot(X[a] - X[b], Y[a] - Y[b]) / LL[e] - 1); s += v; n++; if (v > mx) mx = v; } return { mean: s / n, max: mx }; };
  const before = err();
  // Quarter-area floor (ported from shirt.js yoke flattening): keeps every pattern triangle unfolded with at least a
  // quarter of its 3D area, matching the initial 2D orientation sign.
  const ta = [], tb = [], tc = [], tA = [];
  const area3 = (p, q, r) => { const u = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], v = [r[0] - p[0], r[1] - p[1], r[2] - p[2]]; return 0.5 * Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]); };
  const area2 = (a, b, c) => (X[b] - X[a]) * (Y[c] - Y[a]) - (Y[b] - Y[a]) * (X[c] - X[a]);
  let initSign = 0;
  for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) {
    const a = i * nJ + j, b = a + 1, c = a + nJ + 1, d = a + nJ;
    initSign += area2(a, b, c) + area2(a, c, d);
    ta.push(a, a); tb.push(b, c); tc.push(c, d);
    tA.push(area3(p3(i, j), p3(i, j + 1), p3(i + 1, j + 1)), area3(p3(i, j), p3(i + 1, j + 1), p3(i + 1, j)));
  }
  const orient = initSign >= 0 ? 1 : -1;
  const unfold = () => {
    let worst = Infinity;
    for (let t = 0; t < ta.length; t++) {
      if (tA[t] < 1e-12) continue;
      const a = ta[t], b = tb[t], c = tc[t];
      const A = 0.5 * orient * area2(a, b, c);
      const def = 0.25 * tA[t] - A;
      worst = Math.min(worst, A / tA[t]);
      if (def <= 0) continue;
      const g = [[0.5 * orient * (Y[b] - Y[c]), 0.5 * orient * (X[c] - X[b])], [0.5 * orient * (Y[c] - Y[a]), 0.5 * orient * (X[a] - X[c])], [0.5 * orient * (Y[a] - Y[b]), 0.5 * orient * (X[b] - X[a])]];
      const ids = [a, b, c];
      let gg = 0;
      for (let k = 0; k < 3; k++) gg += g[k][0] * g[k][0] + g[k][1] * g[k][1];
      if (gg < 1e-20) continue;
      for (let k = 0; k < 3; k++) { X[ids[k]] += def * g[k][0] / gg; Y[ids[k]] += def * g[k][1] / gg; }
    }
    return worst;
  };
  for (let it = 0; it < iterations; it++) {
    if (it > 0) unfold();
    ax.fill(0); ay.fill(0); cn.fill(0);
    for (let e = 0; e < nL; e++) {
      const a = LA[e], b = LB[e];
      const dx = X[b] - X[a], dy = Y[b] - Y[a], l = Math.sqrt(dx * dx + dy * dy);
      if (l < 1e-9) continue;
      const k = (l - LL[e]) / l;
      ax[a] += dx * k * 0.5; ay[a] += dy * k * 0.5; cn[a]++; ax[b] -= dx * k * 0.5; ay[b] -= dy * k * 0.5; cn[b]++;
    }
    for (let n = 0; n < nP; n++) if (cn[n]) { X[n] += 1.5 * ax[n] / cn[n]; Y[n] += 1.5 * ay[n] / cn[n]; }
  }
  for (let it = 0; it < 200 && unfold() < 0.25 - 1e-9; it++);
  let inverted = 0, sign = 0;
  for (let pass = 0; pass < 2; pass++) for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) {
    const a = i * nJ + j, b = a + 1, c = a + nJ + 1, d = a + nJ;
    for (const s of [area2(a, b, c), area2(a, c, d)]) { if (pass === 0) sign += s; else if (s * sign <= 0) inverted++; }
  }
  return { at: (i, j) => [X[i * nJ + j], Y[i * nJ + j]], iterations, lengthErrorBefore: before, lengthErrorAfter: err(), invertedTriangles: inverted };
}

/**
 * Clearance over the clip: skin body (and the garments worn underneath) and the cloth to each given pose; wherever the
 * cloth comes closer to that surface than minClearance, move the cloth vertex outwards (in its bind space).
 * @param input.palettes / input.recheckAll   poses to clear; recheckAll repeats every look-up (slow; same result)
 * @param P, tris, nBody, si, sw              the body (rest positions, skin triangles, skinning)
 * @param prm                                 { minClearance, pinchClearance, clearanceEvening, caughtRestart }
 * @param nv, pos, index, eA, eB              the relaxed cloth (rest positions, triangles, pattern edges)
 * @param skinIndex, skinWeight, nbrStart, nbr   from skinFromBody()
 * @param part                                panel id per vertex (for the statistics only)
 * @param under                               fitted garments worn underneath: [{ positions, index, skinIndex, skinWeight }]
 * @param maxStandoff                         cloth farther than this from the surface in a pose is drawn back towards it
 * @returns { bind, animStats }               cleared rest positions and statistics
 */
export function clearOverClip({ input, P, tris, nBody, si, sw, prm, nv, pos, index, eA, eB, skinIndex, skinWeight, nbrStart, nbr, part, tWeights, under = [], maxStandoff = 0.034, rims = [], rimPasses = 0, rimStrength = 0.42, afterClear = null }) {
  const ne = eA.length;
  // Skin body and shirt to each given pose; wherever the shirt comes closer to the
  // skin than minClearance, move that shirt vertex outwards (in its bind space).
  const bind = new Float32Array(nv * 3);
  for (let i = 0; i < nv * 3; i++) bind[i] = pos[i];
  const m = new Float64Array(12);
  const animStats = { poses: (input.palettes || []).length, passes: 0, moved: [], worstBefore: 0 };
  // The posed bodies do not change between passes: build their queries once.
  // Garments worn underneath are part of what this cloth must clear: each is skinned to the pose, closed with caps
  // over its openings (so that "inside" is defined) and added to the skin's triangles.
  const layers = under.map((u) => ({ u, caps: capOpenings(u.index, u.positions.length / 3) }));
  let nAll = nBody, allTris = tris;
  if (layers.length) {
    const list = [Array.from(tris)];
    for (const l of layers) {
      l.offset = nAll;
      const nu = l.u.positions.length / 3;
      list.push(Array.from(l.u.index, (i) => i + nAll), Array.from(l.caps.tris, (i) => i + nAll));
      nAll += nu + l.caps.loops.length;
    }
    allTris = Uint32Array.from(list.flat());
  }
  const posed = (input.palettes || []).map((pal) => {
    const body = new Float32Array(nAll * 3);
    skinPoints(P, si, sw, pal, body, nBody);
    for (const l of layers) {
      const nu = l.u.positions.length / 3, part = body.subarray(l.offset * 3, (l.offset + nu + l.caps.loops.length) * 3);
      skinPoints(l.u.positions, l.u.skinIndex, l.u.skinWeight, pal, part, nu);
      capCentres(part, nu, l.caps.loops);
    }
    return { pal, q: new TriMeshQuery(body, allTris, 0.015, computeVertexNormals(body, allTris)), wind: new WindingX(body, allTris) };
  });
  animStats.msBuild = now() - tWeights;
  const PASSES = 40, MAX_MOVES = 14, minC = prm.minClearance, pinchC = Math.min(prm.pinchClearance, minC), MAX_STANDOFF = maxStandoff;
  // Where must a posed shirt point go to be outside the skin with clearance?
  // "Inside" is decided by the winding number, which stays correct where the arm
  // is pressed into the flank and surface normals say nothing useful.
  const out3 = [0, 0, 0];
  let lastDist = 0;                       // distance to the skin of the last point given to escape()
  const clearOf = (q, wind, x, y, z, need) => wind.count(x, y, z) === 0 && (!q.closest(x, y, z, 0.03) || q.dist >= need * 0.95);
  const escape = (q, wind, x, y, z, pull, need) => {
    const found = q.closest(x, y, z, 0.05);
    const inside = wind.count(x, y, z) >= 1;
    lastDist = inside ? 0 : (found ? q.dist : 0.05);
    if (!inside && (!found || q.dist >= need)) {
      // clear of the skin; but cloth must not stand far off it either
      if (!pull) return false;
      const far = found ? q.dist > MAX_STANDOFF : q.closest(x, y, z, 0.3);
      if (!far) return false;
      const k = (MAX_STANDOFF - 0.006) / q.dist;
      const fx = q.cx + (x - q.cx) * k, fy = q.cy + (y - q.cy) * k, fz = q.cz + (z - q.cz) * k;
      if (!clearOf(q, wind, fx, fy, fz, need)) return false;
      out3[0] = fx; out3[1] = fy; out3[2] = fz;
      return true;
    }
    const cx = q.cx, cy = q.cy, cz = q.cz, dist = found ? q.dist : 0;
    let nx = q.nxr, ny = q.nyr, nz = q.nzr;
    if (!inside) {
      // outside but too close: straight away from the nearest skin point
      if (dist > 1e-5) { nx = (x - cx) / dist; ny = (y - cy) / dist; nz = (z - cz) / dist; }
      out3[0] = cx + nx * (need + 0.0005); out3[1] = cy + ny * (need + 0.0005); out3[2] = cz + nz * (need + 0.0005);
      return true;
    }
    if (found) {
      // under the skin: through the nearest skin point
      if (dist > 1e-5) { nx = (cx - x) / dist; ny = (cy - y) / dist; nz = (cz - z) / dist; }
      const s = dist + need + 0.0005;
      if (clearOf(q, wind, x + nx * s, y + ny * s, z + nz * s, need)) { out3[0] = x + nx * s; out3[1] = y + ny * s; out3[2] = z + nz * s; return true; }
    }
    // inside two overlapping parts (armpit): take the shortest way out among a few directions
    const side = x >= 0 ? 1 : -1, r = Math.SQRT1_2;
    const dirs = [[nx, ny, nz], [0, -1, 0], [side, 0, 0], [0, 0, 1], [0, 0, -1], [side * r, -r, 0], [0, -r, r], [0, -r, -r]];
    let best = Infinity;
    for (const d of dirs) {
      for (let s = 0.0015; s < Math.min(best, 0.03); s += 0.0015) {
        if (clearOf(q, wind, x + d[0] * s, y + d[1] * s, z + d[2] * s, need)) { best = s; out3[0] = x + d[0] * s; out3[1] = y + d[1] * s; out3[2] = z + d[2] * s; break; }
      }
    }
    return best < Infinity;
  };
  // Checked points: every vertex and every triangle centre (a triangle can cut
  // through the skin while its corners are clear).  A point whose vertices did
  // not move in a pass has been checked against every pose and stays clear, so
  // each pass only revisits what the previous pass moved.
  const travelled = new Float64Array(nv);            // how far each vertex has been moved in bind space, in total
  const moveVertex = (pal, v, dx, dy, dz) => {       // posed delta -> bind delta (inverse of the blended 3x3)
    blendMatrix(pal, skinIndex, skinWeight, v, m);
    const a = m[0], b = m[1], c = m[2], d = m[4], e = m[5], f = m[6], g = m[8], h = m[9], i = m[10];
    const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
    if (Math.abs(det) < 1e-6) return false;
    const x0 = bind[v * 3], y0 = bind[v * 3 + 1], z0 = bind[v * 3 + 2];
    bind[v * 3] += ((e * i - f * h) * dx + (c * h - b * i) * dy + (b * f - c * e) * dz) / det;
    bind[v * 3 + 1] += ((f * g - d * i) * dx + (a * i - c * g) * dy + (c * d - a * f) * dz) / det;
    bind[v * 3 + 2] += ((d * h - e * g) * dx + (b * g - a * h) * dy + (a * e - b * d) * dz) / det;
    travelled[v] += Math.hypot(bind[v * 3] - x0, bind[v * 3 + 1] - y0, bind[v * 3 + 2] - z0);
    return true;
  };
  // elements = triangles (centre) and pattern edges incl. quad diagonals (midpoint)
  const nt = index.length / 3, nel = nt + ne;
  const elOff = new Uint32Array(nel + 1), elV = new Uint32Array(nt * 3 + ne * 2);
  for (let t = 0; t < nt; t++) { elOff[t + 1] = elOff[t] + 3; elV[t * 3] = index[t * 3]; elV[t * 3 + 1] = index[t * 3 + 1]; elV[t * 3 + 2] = index[t * 3 + 2]; }
  for (let e = 0; e < ne; e++) { const o = elOff[nt + e]; elOff[nt + e + 1] = o + 2; elV[o] = eA[e]; elV[o + 1] = eB[e]; }
  const vertElStart = new Uint32Array(nv + 1);
  for (let i = 0; i < elV.length; i++) vertElStart[elV[i] + 1]++;
  for (let v = 0; v < nv; v++) vertElStart[v + 1] += vertElStart[v];
  const vertEl = new Uint32Array(elV.length), veFill = vertElStart.slice(0, nv);
  for (let el = 0; el < nel; el++) for (let o = elOff[el]; o < elOff[el + 1]; o++) vertEl[veFill[elV[o]]++] = el;
  let active = new Uint32Array(nv), activeEl = new Uint32Array(nel);
  for (let v = 0; v < nv; v++) active[v] = v;
  for (let el = 0; el < nel; el++) activeEl[el] = el;
  const moveCount = new Uint8Array(nv), cache = new Float32Array(nv * 3), vd = new Float64Array(nv), vdHi = new Float64Array(nv), vdAt = new Uint32Array(nv), corrected = new Uint8Array(nv), settled = new Uint8Array(nv);
  // What a check found is kept: the distance to the skin of every vertex and
  // element point in every pose, with how far its vertices had been moved by
  // then.  A posed point moves no farther than its vertices move in bind space
  // (skinning blends rotations), and its distance to the skin changes by no
  // more than it moves.  So a point that was clear by more than it has moved
  // since, and not near the stand-off limit either, is still clear and need not
  // be looked up again.
  // (input.recheckAll switches this off; the result must be the same, see test T7.)
  const nPose = posed.length, SAFE = 1e-5, KEEP = !input.recheckAll;
  const vRec = new Float32Array(nv * nPose).fill(-1), vRecAt = new Float32Array(nv * nPose);
  const eRec = new Float32Array(nel * nPose).fill(-1), eRecAt = new Float32Array(nel * nPose);
  let poseTick = 0;
  const runPasses = (first) => {
  for (let pass = 0; pass < PASSES && animStats.poses && (active.length || activeEl.length); pass++) {
    const movedFlag = new Uint8Array(nv);
    // only the vertices this pass looks at need their posed position
    let need = null;
    if (active.length < nv) {
      const flag = new Uint8Array(nv), l = [];
      for (let n = 0; n < active.length; n++) if (!flag[active[n]]) { flag[active[n]] = 1; l.push(active[n]); }
      for (let n = 0; n < activeEl.length; n++) for (let o = elOff[activeEl[n]]; o < elOff[activeEl[n] + 1]; o++) if (!flag[elV[o]]) { flag[elV[o]] = 1; l.push(elV[o]); }
      need = Uint32Array.from(l);
    }
    for (let ip = 0; ip < nPose; ip++) {
      const { pal, q, wind } = posed[ip];
      if (need) skinPointsAt(bind, skinIndex, skinWeight, pal, cache, need); else skinPoints(bind, skinIndex, skinWeight, pal, cache, nv);
      poseTick++;
      for (let n = 0; n < active.length; n++) {
        const v = active[n];
        if (moveCount[v] >= MAX_MOVES) continue;      // cloth caught between arm and trunk: given up on here, settled by settleCaught() below
        const rec = v * nPose + ip, hi = settled[v] ? Infinity : MAX_STANDOFF, need = settled[v] === 2 ? pinchC : minC;
        if (KEEP && vRec[rec] >= 0) {
          const went = travelled[v] - vRecAt[rec] + SAFE;
          if (vRec[rec] - went >= need && vRec[rec] + went <= hi) { vd[v] = vRec[rec] - went; vdHi[v] = vRec[rec] + went; vdAt[v] = poseTick; continue; }
        }
        const px = cache[v * 3], py = cache[v * 3 + 1], pz = cache[v * 3 + 2];
        if (!escape(q, wind, px, py, pz, !settled[v], need)) { vd[v] = vdHi[v] = lastDist; vdAt[v] = poseTick; vRec[rec] = lastDist; vRecAt[rec] = travelled[v]; continue; }
        const dx = out3[0] - px, dy = out3[1] - py, dz = out3[2] - pz;
        if (first && pass === 0) { const dd = Math.hypot(dx, dy, dz); if (dd > animStats.worstBefore) animStats.worstBefore = dd; }
        vRec[rec] = -1;
        if (moveVertex(pal, v, dx, dy, dz)) { movedFlag[v] = 1; cache[v * 3] = out3[0]; cache[v * 3 + 1] = out3[1]; cache[v * 3 + 2] = out3[2]; }
      }
      for (let n = 0; n < activeEl.length; n++) {
        const el = activeEl[n], o0 = elOff[el], cnt = elOff[el + 1] - o0;
        let cx = 0, cy = 0, cz = 0, skip = false, sumT = 0, free = 0, pull = true, need = minC;
        for (let c = 0; c < cnt; c++) {
          const v = elV[o0 + c];
          if (moveCount[v] < MAX_MOVES) free++;
          if (settled[v]) { pull = false; if (settled[v] === 2) need = pinchC; }
          cx += cache[v * 3]; cy += cache[v * 3 + 1]; cz += cache[v * 3 + 2];
          sumT += travelled[v];
        }
        if (!free) continue;                           // every vertex of it has been given up on
        if (free < cnt) pull = false;
        const hi = pull ? MAX_STANDOFF : Infinity;
        const rec = el * nPose + ip;
        sumT /= cnt;                                   // the point is the mean of its vertices: it moved no farther than they did on average
        if (KEEP && eRec[rec] >= 0) {
          const went = sumT - eRecAt[rec] + SAFE;
          if (eRec[rec] - went >= need && eRec[rec] + went <= hi) continue;
        }
        cx /= cnt; cy /= cnt; cz /= cnt;
        // a vertex found clear in this pose (and not moved since), whose distance to the
        // skin is known (between vd and vdHi): a point so close to it that it can be
        // neither nearer to the skin than the clearance nor beyond the stand-off limit
        // needs no look-up
        for (let c = 0; c < cnt && !skip; c++) {
          const v = elV[o0 + c];
          if (vdAt[v] !== poseTick) continue;
          const r = Math.hypot(cx - cache[v * 3], cy - cache[v * 3 + 1], cz - cache[v * 3 + 2]);
          if (vd[v] - r >= need && vdHi[v] + r <= hi) skip = true;
        }
        if (skip) continue;
        if (!escape(q, wind, cx, cy, cz, pull, need)) { eRec[rec] = lastDist; eRecAt[rec] = sumT; continue; }
        eRec[rec] = -1;
        // the vertices that can still be moved carry the point to its place between them
        const kf = cnt / free, dx = (out3[0] - cx) * kf, dy = (out3[1] - cy) * kf, dz = (out3[2] - cz) * kf;
        for (let c = 0; c < cnt; c++) {
          const v = elV[o0 + c];
          if (moveCount[v] >= MAX_MOVES) continue;
          if (moveVertex(pal, v, dx, dy, dz)) { movedFlag[v] = 1; vdAt[v] = 0; cache[v * 3] += dx; cache[v * 3 + 1] += dy; cache[v * 3 + 2] += dz; }
        }
      }
    }
    const next = [], elFlag = new Uint8Array(nel), nextEl = [];
    for (let v = 0; v < nv; v++) {
      if (!movedFlag[v]) continue;
      if (moveCount[v] < 255) moveCount[v]++;
      corrected[v] = 1;
      next.push(v);
      for (let k = vertElStart[v]; k < vertElStart[v + 1]; k++) if (!elFlag[vertEl[k]]) { elFlag[vertEl[k]] = 1; nextEl.push(vertEl[k]); }
    }
    active = Uint32Array.from(next);
    activeEl = Uint32Array.from(nextEl);
    animStats.passes++;
    animStats.moved.push(next.length);
    if (first && pass === 0) animStats.msFirstPass = now() - tWeights - animStats.msBuild;
  }
  };
  runPasses(true);
  // A vertex the passes gave up on has been thrown back and forth between "too
  // near in one pose" and "too far in another" (up to 87 mm from the cloth around
  // it), and the triangles it stretches cut through the skin unchecked.  Giving
  // up is therefore done in steps:
  //  1. the vertex goes back to where the cloth around it carries it (its
  //     correction becomes the mean of its neighbours', solved over the whole
  //     patch) and is checked again without the stand-off wish: staying out of
  //     the skin comes before lying close to it;
  //  2. if the passes give up on it again it sits where arm and trunk leave less
  //     than two clearances of room; it is then checked against the pinch
  //     clearance, which it can meet from both sides.
  //  3. a vertex that fails this too has no place that is clear in every pose.
  //     It gets the best there is: of the places around it (26 directions, three
  //     distances, three rounds of halving distance) the one where it and the
  //     cloth it holds (centres of its triangles, middles of its edges) keep the
  //     largest distance to the skin in their worst pose.  It stays counted in
  //     animStats.unresolved, with that distance in animStats.squeezedMinMm.
  const sdist = (q, wind, x, y, z) => { const found = q.closest(x, y, z, 0.05), d = found ? q.dist : 0.05; return wind.count(x, y, z) >= 1 ? -d : d; };
  const DIRS = [];
  for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) if (a || b || c) { const l = Math.hypot(a, b, c); DIRS.push([a / l, b / l, c / l]); }
  const squeeze = (list, steps) => {
    const mats = new Float64Array(nPose * 12);
    let worst = Infinity;
    for (const step of steps) {
      worst = Infinity;
      for (const v of list) {
        const e0 = vertElStart[v], nEl = vertElStart[v + 1] - e0;
        const others = new Float64Array(nPose * nEl * 3), elCnt = new Uint8Array(nEl);
        for (let ip = 0; ip < nPose; ip++) {
          const pal = posed[ip].pal;
          blendMatrix(pal, skinIndex, skinWeight, v, m);
          mats.set(m, ip * 12);
          for (let k = 0; k < nEl; k++) {
            const el = vertEl[e0 + k], o = (ip * nEl + k) * 3;
            elCnt[k] = elOff[el + 1] - elOff[el];
            for (let c = elOff[el]; c < elOff[el + 1]; c++) {
              const u = elV[c];
              if (u === v) continue;
              blendMatrix(pal, skinIndex, skinWeight, u, m);
              const x = bind[u * 3], y = bind[u * 3 + 1], z = bind[u * 3 + 2];
              others[o] += m[0] * x + m[1] * y + m[2] * z + m[3]; others[o + 1] += m[4] * x + m[5] * y + m[6] * z + m[7]; others[o + 2] += m[8] * x + m[9] * y + m[10] * z + m[11];
            }
          }
        }
        // smallest distance to the skin over all poses and points, not looked at further once it is no better than `bound`
        // (the poses that were worst at the starting place are looked at first)
        const order = new Uint16Array(nPose), poseMin = new Float64Array(nPose);
        for (let ip = 0; ip < nPose; ip++) order[ip] = ip;
        const value = (x, y, z, bound, record) => {
          let mn = minC;
          for (let n = 0; n < nPose && mn > bound; n++) {
            const ip = order[n], { q, wind } = posed[ip], M = ip * 12;
            if (record) mn = minC;
            const px = mats[M] * x + mats[M + 1] * y + mats[M + 2] * z + mats[M + 3], py = mats[M + 4] * x + mats[M + 5] * y + mats[M + 6] * z + mats[M + 7], pz = mats[M + 8] * x + mats[M + 9] * y + mats[M + 10] * z + mats[M + 11];
            mn = Math.min(mn, sdist(q, wind, px, py, pz));
            for (let k = 0; k < nEl && mn > bound; k++) {
              const o = (ip * nEl + k) * 3, c = elCnt[k];
              mn = Math.min(mn, sdist(q, wind, (others[o] + px) / c, (others[o + 1] + py) / c, (others[o + 2] + pz) / c));
            }
            if (record) poseMin[ip] = mn;
          }
          return mn;
        };
        const x0 = bind[v * 3], y0 = bind[v * 3 + 1], z0 = bind[v * 3 + 2];
        value(x0, y0, z0, -Infinity, true);
        order.sort((a, b) => poseMin[a] - poseMin[b] || a - b);
        let best = poseMin[order[0]], bx = x0, by = y0, bz = z0;
        for (let r = 1; r <= 4 && best < minC; r *= 2) for (const d of DIRS) {
          const x = x0 + d[0] * step * r, y = y0 + d[1] * step * r, z = z0 + d[2] * step * r, val = value(x, y, z, best, false);
          if (val > best) { best = val; bx = x; by = y; bz = z; }
        }
        bind[v * 3] = bx; bind[v * 3 + 1] = by; bind[v * 3 + 2] = bz;
        travelled[v] += Math.hypot(bx - x0, by - y0, bz - z0);
        if (best < worst) worst = best;
      }
    }
    return worst;
  };
  const settleCaught = () => {
    let count = 0;
    for (let step = 0; step < 2 && prm.caughtRestart; step++) {
      const list = [], fill = [];
      for (let v = 0; v < nv; v++) if (moveCount[v] >= MAX_MOVES && settled[v] < 2) { list.push(v); if (!settled[v]) fill.push(v); }
      if (!list.length) break;
      if (fill.length) {
        const D = new Float64Array(nv * 3);
        for (let i = 0; i < nv * 3; i++) D[i] = bind[i] - pos[i];
        for (let it = 0; it < 60; it++) for (const v of fill) {
          let sx = 0, sy = 0, sz = 0;
          for (let k = nbrStart[v]; k < nbrStart[v + 1]; k++) { const u = nbr[k] * 3; sx += D[u]; sy += D[u + 1]; sz += D[u + 2]; }
          const c = nbrStart[v + 1] - nbrStart[v];
          D[v * 3] = sx / c; D[v * 3 + 1] = sy / c; D[v * 3 + 2] = sz / c;
        }
        for (const v of fill) {
          const x0 = bind[v * 3], y0 = bind[v * 3 + 1], z0 = bind[v * 3 + 2];
          bind[v * 3] = pos[v * 3] + D[v * 3]; bind[v * 3 + 1] = pos[v * 3 + 1] + D[v * 3 + 1]; bind[v * 3 + 2] = pos[v * 3 + 2] + D[v * 3 + 2];
          travelled[v] += Math.hypot(bind[v * 3] - x0, bind[v * 3 + 1] - y0, bind[v * 3 + 2] - z0);
        }
      }
      const elFlag = new Uint8Array(nel), nextEl = [];
      for (const v of list) {
        settled[v]++; moveCount[v] = 0; corrected[v] = 1; count++;
        for (let k = vertElStart[v]; k < vertElStart[v + 1]; k++) if (!elFlag[vertEl[k]]) { elFlag[vertEl[k]] = 1; nextEl.push(vertEl[k]); }
      }
      active = Uint32Array.from(list);
      activeEl = Uint32Array.from(nextEl);
      runPasses(false);
    }
    const last = [];
    for (let v = 0; v < nv; v++) if (moveCount[v] >= MAX_MOVES && settled[v] === 2) { settled[v] = 3; last.push(v); count++; }
    if (last.length) squeeze(last, [0.002, 0.001, 0.0005]);
    return count;
  };
  animStats.settleSteps = settleCaught();
  // The passes above move each point on its own, straight to the nearest clear
  // place in whichever pose it was caught in; neighbours end up at unrelated
  // places and the cloth between them is creased.  Cloth cannot do that: a push
  // on one point carries its neighbours along.  So even out the correction
  // (bind-space offset from the relaxed shirt) over the cloth around every
  // corrected point, then check the clearance of what was changed again; the
  // last step is always a clearance check.
  animStats.evenRounds = 0;
  for (let round = 0; round < prm.clearanceEvening.rounds && animStats.poses; round++) {
    const D = new Float64Array(nv * 3), reg = new Uint8Array(nv);
    let any = false;
    for (let v = 0; v < nv; v++) {
      D[v * 3] = bind[v * 3] - pos[v * 3]; D[v * 3 + 1] = bind[v * 3 + 1] - pos[v * 3 + 1]; D[v * 3 + 2] = bind[v * 3 + 2] - pos[v * 3 + 2];
      if (corrected[v]) { reg[v] = 1; any = true; }
    }
    if (!any) break;
    for (let ring = 0; ring < prm.clearanceEvening.reach; ring++) {
      const grow = [];
      for (let v = 0; v < nv; v++) if (!reg[v]) for (let k = nbrStart[v]; k < nbrStart[v + 1]; k++) if (reg[nbr[k]]) { grow.push(v); break; }
      for (const v of grow) reg[v] = 1;
    }
    // Not the caught vertices (the passes gave up on them) and not their neighbours:
    // the points between a caught vertex and its neighbours are not checked, so
    // those neighbours stay where the point-by-point passes verified them.
    for (let v = 0; v < nv; v++) if (moveCount[v] >= MAX_MOVES) { reg[v] = 0; for (let k = nbrStart[v]; k < nbrStart[v + 1]; k++) if (moveCount[nbr[k]] < MAX_MOVES) reg[nbr[k]] = 2; }
    const list = [];
    for (let v = 0; v < nv; v++) if (reg[v] === 1) list.push(v);
    const T = new Float64Array(list.length * 3), lam = prm.clearanceEvening.strength;
    for (let it = 0; it < prm.clearanceEvening.passes; it++) {
      for (let n = 0; n < list.length; n++) {
        const v = list[n], c = nbrStart[v + 1] - nbrStart[v];
        let sx = 0, sy = 0, sz = 0;
        for (let k = nbrStart[v]; k < nbrStart[v + 1]; k++) { const u = nbr[k] * 3; sx += D[u]; sy += D[u + 1]; sz += D[u + 2]; }
        T[n * 3] = D[v * 3] + lam * (sx / c - D[v * 3]); T[n * 3 + 1] = D[v * 3 + 1] + lam * (sy / c - D[v * 3 + 1]); T[n * 3 + 2] = D[v * 3 + 2] + lam * (sz / c - D[v * 3 + 2]);
      }
      for (let n = 0; n < list.length; n++) { const v = list[n] * 3; D[v] = T[n * 3]; D[v + 1] = T[n * 3 + 1]; D[v + 2] = T[n * 3 + 2]; }
    }
    // A cut edge has cloth on one side only, so evening along each rim keeps open edges smooth (opt-in via rimPasses).
    for (let it = 0; it < rimPasses; it++) for (const loop of rims) {
      const n = loop.length, R = new Float64Array(n * 3);
      for (let i = 0; i < n; i++) {
        const v = loop[i] * 3, a = loop[(i + n - 1) % n] * 3, c = loop[(i + 1) % n] * 3;
        for (let k = 0; k < 3; k++) R[i * 3 + k] = D[v + k] + rimStrength * ((D[a + k] + D[c + k]) / 2 - D[v + k]);
      }
      for (let i = 0; i < n; i++) if (reg[loop[i]] === 1) { const v = loop[i] * 3; D[v] = R[i * 3]; D[v + 1] = R[i * 3 + 1]; D[v + 2] = R[i * 3 + 2]; }
    }
    // every vertex not given up on is, at this point, clear in every pose
    const elFlag = new Uint8Array(nel), nextEl = [], held = Float32Array.from(bind), wasCaught = new Uint8Array(nv);
    for (let v = 0; v < nv; v++) if (moveCount[v] >= MAX_MOVES) wasCaught[v] = 1;
    for (const v of list) {
      const x0 = bind[v * 3], y0 = bind[v * 3 + 1], z0 = bind[v * 3 + 2];
      bind[v * 3] = pos[v * 3] + D[v * 3]; bind[v * 3 + 1] = pos[v * 3 + 1] + D[v * 3 + 1]; bind[v * 3 + 2] = pos[v * 3 + 2] + D[v * 3 + 2];
      travelled[v] += Math.hypot(bind[v * 3] - x0, bind[v * 3 + 1] - y0, bind[v * 3 + 2] - z0);
      moveCount[v] = 0;
      for (let k = vertElStart[v]; k < vertElStart[v + 1]; k++) if (!elFlag[vertEl[k]]) { elFlag[vertEl[k]] = 1; nextEl.push(vertEl[k]); }
    }
    active = Uint32Array.from(list);
    activeEl = Uint32Array.from(nextEl);
    runPasses(false);
    // A vertex the check gave up on in this round (its last move left it clear in
    // one pose only) goes back to where it was before the round.
    animStats.settleSteps += settleCaught();
    const backFlag = new Uint8Array(nel), backEl = [];
    for (let v = 0; v < nv; v++) {
      if (moveCount[v] < MAX_MOVES || wasCaught[v] || settled[v] === 3) continue;
      travelled[v] += Math.hypot(bind[v * 3] - held[v * 3], bind[v * 3 + 1] - held[v * 3 + 1], bind[v * 3 + 2] - held[v * 3 + 2]);
      bind[v * 3] = held[v * 3]; bind[v * 3 + 1] = held[v * 3 + 1]; bind[v * 3 + 2] = held[v * 3 + 2];
      for (let k = vertElStart[v]; k < vertElStart[v + 1]; k++) if (!backFlag[vertEl[k]]) { backFlag[vertEl[k]] = 1; backEl.push(vertEl[k]); }
    }
    // the cloth between a vertex put back and its neighbours, which have moved since, is checked with the neighbours free to move
    if (backEl.length) { active = new Uint32Array(0); activeEl = Uint32Array.from(backEl); runPasses(false); }
    animStats.evenRounds++;
  }
  if (afterClear) afterClear({ bind, pos, posed, sdist, vertElStart, vertEl, elOff, elV, moveCount, MAX_MOVES, minC, travelled, animStats });
  // the neighbours of the squeezed vertices may have moved since: once more, finely
  const squeezed = [];
  for (let v = 0; v < nv; v++) if (settled[v] === 3) squeezed.push(v);
  animStats.squeezedMinMm = squeezed.length ? squeeze(squeezed, [0.001, 0.0005]) * 1000 : null;
  let caught = 0;
  animStats.caughtAt = []; animStats.caughtList = [];
  for (let v = 0; v < nv; v++) if (moveCount[v] >= MAX_MOVES) { caught++; animStats.caughtList.push(v); if (animStats.caughtAt.length < 60) animStats.caughtAt.push([part[v], Math.round(pos[v * 3] * 1000), Math.round(pos[v * 3 + 1] * 1000), Math.round(pos[v * 3 + 2] * 1000)]); }
  animStats.unresolved = caught;
  return { bind, animStats };
}

/** Rest-pose distance of the cloth to the surface `q` (smallest, and largest away from the open edges) and the pattern's area. */
export function clothStats(bind, nv, q, boundary, index, uv) {
  let minD = Infinity, maxD = 0;
  for (let v = 0; v < nv; v++) {
    if (!q.closest(bind[v * 3], bind[v * 3 + 1], bind[v * 3 + 2], 0.2)) continue;
    if (q.sd < minD) minD = q.sd;
    if (!boundary[v] && q.sd > maxD) maxD = q.sd;
  }
  let area2 = 0;
  for (let t = 0; t < index.length; t += 3) {
    const a = index[t] * 2, b = index[t + 1] * 2, c = index[t + 2] * 2;
    area2 += Math.abs((uv[b] - uv[a]) * (uv[c + 1] - uv[a + 1]) - (uv[c] - uv[a]) * (uv[b + 1] - uv[a + 1])) / 2;
  }
  return { minD, maxD, area2 };
}
