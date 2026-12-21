// Procedural 3D eyebrows and eyelashes generator (pure JS, no three.js — works identically in
// headless Node builds and the browser viewer).  Original to this project (CC0 1.0).
// Recomputes all geometry dynamically from the morphed head and eyeball surfaces with no
// per-body constant tables:
//   1. Eyebrows: two layered, gently cambered alpha-tested strand cards per brow projected radially
//      onto the morphed supraorbital ridge, with strict off-grid zero-penetration clearance.
//   2. Eyelashes: exact front-ray eyelid-margin detection against each eyeball sphere; two layered
//      curled upper-lash fans + one delicate lower-lash fan per eye, clearing both skin & eyeball.
import {lidLight} from './studio/lid-light.mjs';
import { TriMeshQuery, WindingX, computeVertexNormals } from './geom/closest.js';

export const EYEBROW_DEFAULTS = { thickness: 0.5 };
export const EYELASH_DEFAULTS = { thickness: 0.5 };

const clamp01 = (v, d) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : d);
const smoothstep = (e0, e1, x) => {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/** Normalise eyebrow parameters from a character document, or return null for none. */
export function eyebrowParams(partial = {}) {
  if (partial === null || partial === false) return null;
  const p = partial && typeof partial === 'object' ? partial : {};
  const thickness = clamp01(p.thickness, EYEBROW_DEFAULTS.thickness);
  if (thickness <= 0) return null;
  return { thickness };
}

/** Normalise eyelash parameters from a character document, or return null for none. */
export function eyelashParams(partial = {}) {
  if (partial === null || partial === false) return null;
  const p = partial && typeof partial === 'object' ? partial : {};
  const thickness = clamp01(p.thickness, EYELASH_DEFAULTS.thickness);
  if (thickness <= 0) return null;
  return { thickness };
}

function eyeBox(P, g) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (let i = g.start; i < g.start + g.count; i++) {
    const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
    if (x < x0) x0 = x; if (x > x1) x1 = x;
    if (y < y0) y0 = y; if (y > y1) y1 = y;
    if (z < z0) z0 = z; if (z > z1) z1 = z;
  }
  return { c: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], r: [(x1 - x0) / 2, (y1 - y0) / 2, (z1 - z0) / 2] };
}

function collectTrisInBox(P, tris, x0, x1, y0, y1, z0, z1) {
  const out = [];
  for (let t = 0; t < tris.length; t += 3) {
    const a = tris[t] * 3, b = tris[t + 1] * 3, c = tris[t + 2] * 3;
    const minX = Math.min(P[a], P[b], P[c]), maxX = Math.max(P[a], P[b], P[c]);
    if (maxX < x0 || minX > x1) continue;
    const minY = Math.min(P[a + 1], P[b + 1], P[c + 1]), maxY = Math.max(P[a + 1], P[b + 1], P[c + 1]);
    if (maxY < y0 || minY > y1) continue;
    const minZ = Math.min(P[a + 2], P[b + 2], P[c + 2]), maxZ = Math.max(P[a + 2], P[b + 2], P[c + 2]);
    if (maxZ < z0 || minZ > z1) continue;
    out.push(tris[t], tris[t + 1], tris[t + 2]);
  }
  return Uint32Array.from(out);
}

/** Collect all body triangles overlapping y in [y0, y1] (exact for +X WindingX). */
function collectTrisInYBand(P, tris, y0, y1) {
  const out = [];
  for (let t = 0; t < tris.length; t += 3) {
    const a = tris[t], b = tris[t + 1], c = tris[t + 2];
    const ay = P[a * 3 + 1], by = P[b * 3 + 1], cy = P[c * 3 + 1];
    if ((ay >= y0 || by >= y0 || cy >= y0) && (ay <= y1 || by <= y1 || cy <= y1)) out.push(a, b, c);
  }
  return Uint32Array.from(out);
}

/** Möller-Trumbore outermost positive ray hit against a small local triangle list. */
function castOutermost(P, tris, orig, dir) {
  const ox = orig[0], oy = orig[1], oz = orig[2];
  const dl = Math.hypot(dir[0], dir[1], dir[2]) || 1;
  const dx = dir[0] / dl, dy = dir[1] / dl, dz = dir[2] / dl;
  let bestT = -1, bnx = dx, bny = dy, bnz = dz;
  for (let t = 0; t < tris.length; t += 3) {
    const a = tris[t] * 3, b = tris[t + 1] * 3, c = tris[t + 2] * 3;
    const e1x = P[b] - P[a], e1y = P[b + 1] - P[a + 1], e1z = P[b + 2] - P[a + 2];
    const e2x = P[c] - P[a], e2y = P[c + 1] - P[a + 1], e2z = P[c + 2] - P[a + 2];
    const hx = dy * e2z - dz * e2y, hy = dz * e2x - dx * e2z, hz = dx * e2y - dy * e2x;
    const det = e1x * hx + e1y * hy + e1z * hz;
    if (Math.abs(det) < 1e-14) continue;
    const inv = 1 / det;
    const sx = ox - P[a], sy = oy - P[a + 1], sz = oz - P[a + 2];
    const u = (sx * hx + sy * hy + sz * hz) * inv;
    if (u < -1e-4 || u > 1.0001) continue;
    const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
    const v = (dx * qx + dy * qy + dz * qz) * inv;
    if (v < -1e-4 || u + v > 1.0001) continue;
    const dist = (e2x * qx + e2y * qy + e2z * qz) * inv;
    if (dist > 0.02 && dist > bestT) {
      bestT = dist;
      const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
      const nl = Math.hypot(nx, ny, nz) || 1;
      const sgn = (nx * dx + ny * dy + nz * dz) >= 0 ? 1 : -1;
      bnx = (nx / nl) * sgn; bny = (ny / nl) * sgn; bnz = (nz / nl) * sgn;
    }
  }
  if (bestT < 0) return null;
  return { x: ox + dx * bestT, y: oy + dy * bestT, z: oz + dz * bestT, nx: bnx, ny: bny, nz: bnz };
}

/** Largest Z hit (with outward +Z triangle normal) of any triangle in `tris` whose XY contains `(x, y)`. */
function rayFrontHit(P, tris, x, y) {
  let bestZ = -Infinity, bnx = 0, bny = 0, bnz = 1;
  for (let t = 0; t < tris.length; t += 3) {
    const a = tris[t] * 3, b = tris[t + 1] * 3, c = tris[t + 2] * 3;
    const ax = P[a], ay = P[a + 1], bx = P[b], by = P[b + 1], cx = P[c], cy = P[c + 1];
    const v0x = cx - ax, v0y = cy - ay, v1x = bx - ax, v1y = by - ay, v2x = x - ax, v2y = y - ay;
    const den = v0x * v1y - v1x * v0y;
    if (Math.abs(den) < 1e-16) continue;
    const u = (v2x * v1y - v1x * v2y) / den;
    if (u < -1e-4 || u > 1.0001) continue;
    const v = (v0x * v2y - v2x * v0y) / den;
    if (v < -1e-4 || u + v > 1.0001) continue;
    const z = P[a + 2] + u * (P[c + 2] - P[a + 2]) + v * (P[b + 2] - P[a + 2]);
    if (z > bestZ) {
      bestZ = z;
      const e1z = P[b + 2] - P[a + 2], e2z = P[c + 2] - P[a + 2];
      const nx = v1y * e2z - e1z * v0y, ny = e1z * v0x - v1x * e2z, nz = v1x * v0y - v1y * v0x;
      const nl = Math.hypot(nx, ny, nz) || 1;
      const sgn = nz >= 0 ? 1 : -1;
      bnx = (nx / nl) * sgn; bny = (ny / nl) * sgn; bnz = (nz / nl) * sgn;
    }
  }
  return bestZ > -Infinity ? { x, y, z: bestZ, nx: bnx, ny: bny, nz: bnz } : null;
}

/** Largest Z of any triangle in `tris` whose XY projection contains `(x, y)`. */
function rayFrontZ(P, tris, x, y) {
  const h = rayFrontHit(P, tris, x, y);
  return h ? h.z : -Infinity;
}

/** Enforce strict off-grid zero-penetration (vertices, edge midpoints, 4 sub-triangle centres). */
function enforceClearance(positions, index, query, wind, refOrigin, minClear, eyes = null) {
  const nv = positions.length / 3, nt = index.length / 3;
  const pushFor = (px, py, pz, mc) => {
    let dx = 0, dy = 0, dz = 0, moved = false;
    if (query.closest(px, py, pz, 0.03)) {
      const inside = (query.sd < mc + 0.001 || query.dist < mc) && wind.count(px, py, pz) >= 1;
      if (inside || query.dist < mc) {
        let rx = px - refOrigin[0], ry = py - refOrigin[1], rz = pz - refOrigin[2];
        const rl = Math.hypot(rx, ry, rz) || 1;
        rx /= rl; ry /= rl; rz /= rl;
        let nx = query.nxr, ny = query.nyr, nz = query.nzr;
        if (nx * rx + ny * ry + nz * rz < 0.25) { nx = rx; ny = ry; nz = rz; }
        else { nx = 0.65 * nx + 0.35 * rx; ny = 0.65 * ny + 0.35 * ry; nz = 0.65 * nz + 0.35 * rz; }
        const nl = Math.hypot(nx, ny, nz) || 1;
        const shift = inside ? (query.dist + mc + 0.0006) : (mc - query.dist + 0.0003);
        dx += (nx / nl) * shift; dy += (ny / nl) * shift; dz += (nz / nl) * shift;
        moved = true;
      }
    }
    if (eyes) {
      const qx = px + dx, qy = py + dy, qz = pz + dz;
      for (const eye of eyes) {
        const ec = eye.c, er = eye.r;
        const ex = (qx - ec[0]) / er[0], ey = (qy - ec[1]) / er[1], ez = (qz - ec[2]) / er[2];
        const nr = Math.hypot(ex, ey, ez);
        const minR = 1.0 + mc / Math.min(er[0], er[1], er[2]);
        if (nr < minR && nr > 1e-6) {
          const s = (minR / nr) - 1.0;
          dx += (qx - ec[0]) * s; dy += (qy - ec[1]) * s; dz += (qz - ec[2]) * s;
          moved = true;
        }
      }
    }
    return moved ? [dx, dy, dz] : null;
  };
  for (let pass = 0; pass < 8; pass++) {
    let any = false;
    for (let v = 0; v < nv; v++) {
      const d = pushFor(positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2], minClear);
      if (d) { positions[v * 3] += d[0]; positions[v * 3 + 1] += d[1]; positions[v * 3 + 2] += d[2]; any = true; }
    }
    const samplePts = [
      [0.5, 0.5, 0], [0, 0.5, 0.5], [0.5, 0, 0.5],
      [2 / 3, 1 / 6, 1 / 6], [1 / 6, 2 / 3, 1 / 6], [1 / 6, 1 / 6, 2 / 3], [1 / 3, 1 / 3, 1 / 3],
    ];
    for (let t = 0; t < nt; t++) {
      const ia = index[t * 3], ib = index[t * 3 + 1], ic = index[t * 3 + 2];
      for (let si = 0; si < samplePts.length; si++) {
        const [wa, wb, wc] = samplePts[si];
        const sx = positions[ia * 3] * wa + positions[ib * 3] * wb + positions[ic * 3] * wc;
        const sy = positions[ia * 3 + 1] * wa + positions[ib * 3 + 1] * wb + positions[ic * 3 + 1] * wc;
        const sz = positions[ia * 3 + 2] * wa + positions[ib * 3 + 2] * wb + positions[ic * 3 + 2] * wc;
        const d = pushFor(sx, sy, sz, minClear * 0.9);
        if (d) {
          for (const vi of [ia, ib, ic]) {
            positions[vi * 3] += d[0]; positions[vi * 3 + 1] += d[1]; positions[vi * 3 + 2] += d[2];
          }
          any = true;
        }
      }
    }
    if (!any) break;
  }
}

function packHeadMesh(pos, uvs, cols, idx, rootMask, hb, params) {
  const positions = Float32Array.from(pos);
  const uv = Float32Array.from(uvs);
  const colors = Float32Array.from(cols);
  const index = Uint32Array.from(idx);
  const roots = Uint8Array.from(rootMask);
  const normals = computeVertexNormals(positions, index);
  const nv = positions.length / 3;
  const skinIndex = new Uint16Array(nv * 4);
  const skinWeight = new Float32Array(nv * 4);
  for (let v = 0; v < nv; v++) { skinIndex[v * 4] = hb; skinWeight[v * 4] = 1.0; }
  return { params, positions, normals, colors, uv, index, skinIndex, skinWeight, rootMask: roots };
}

/**
 * Generate layered alpha-tested eyebrow meshes dynamically fitted to the morphed brow bone.
 * Returns null if disabled, else a skinned mesh payload matching src/hair.js.
 */
export function generateBrows(data, body, rawParams = {}, precomputedNormals = null) {
  const params = eyebrowParams(rawParams);
  if (!params) return null;
  const P = body.positions, nBody = data.bodyVertexCount, hb = data.boneIndex.mixamorigHead;
  const gL = data.meta.groups.find((g) => g.name === 'eye-l'), gR = data.meta.groups.find((g) => g.name === 'eye-r');
  const eL = eyeBox(P, gL), eR = eyeBox(P, gR);
  const mx = 0.5 * (eL.c[0] + eR.c[0]), my = 0.5 * (eL.c[1] + eR.c[1]), mz = 0.5 * (eL.c[2] + eR.c[2]);
  let crownY = -Infinity;
  for (let v = 0; v < nBody; v++) if (P[v * 3 + 1] > crownY) crownY = P[v * 3 + 1];
  const crownH = Math.max(0.08, crownY - my);
  const faceScale = crownH * 0.60;
  const g = body.sliders ? clamp01(body.sliders.gender, 0.5) : 0.5;

  const yBand = collectTrisInYBand(P, data.bodyTris, my + 0.002, my + 0.052);
  const localTris = collectTrisInBox(P, yBand, mx - 0.080, mx + 0.080, my + 0.004, my + 0.048, mz - 0.030, mz + 0.055);
  const bodyNormals = precomputedNormals || computeVertexNormals(P, data.bodyTris);
  const query = new TriMeshQuery(P, localTris, 0.006, bodyNormals);
  const wind = new WindingX(P, yBand);
  const rayOrig = [mx, my + 0.20 * crownH, mz - 0.058];

  // Smooth rounded asymmetric arch profile (zero slope at peakU, no pinched inverted-V)
  const archOffset = (u, peakU, peakH, tailH) => {
    if (u <= peakU) {
      const t = u / peakU;
      return peakH * Math.sin(t * Math.PI * 0.5);
    }
    const t = (u - peakU) / (1 - peakU);
    return tailH + (peakH - tailH) * Math.cos(t * Math.PI * 0.5);
  };

  // Gender-modulated natural arch and height in true front-view face millimetres (no radial shrinkage)
  const gScale = 0.88 + 0.28 * g; // female sleeker, male fuller
  const peakHalfH = (0.0024 + 0.0046 * params.thickness) * gScale;
  const startY = my + (0.242 * (1 - g) + 0.238 * g) * faceScale;
  const peakU = 0.65 * (1 - g) + 0.58 * g;
  const peakH = (0.090 * (1 - g) + 0.044 * g) * faceScale;
  const tailH = (0.004 * (1 - g) - 0.012 * g) * faceScale;
  const axSpan = (0.67 + 0.03 * g) * faceScale;

  const NU = 26, NV = 4;
  // Three thin staggered layers give feathered outer edges & subtle 3D parallax volume without looking painted
  const layers = [
    { hScale: 1.00, edgeOff: 0.00090, midOff: 0.00130, dyOff: 0.00000, uShift: 0.000, vFlip: false, shade: 0.96 },
    { hScale: 0.90, edgeOff: 0.00125, midOff: 0.00175, dyOff: 0.00028, uShift: 0.032, vFlip: false, shade: 1.02 },
    { hScale: 0.78, edgeOff: 0.00160, midOff: 0.00215, dyOff: -0.00018, uShift: -0.024, vFlip: true, shade: 1.07 },
  ];

  const pos = [], uvs = [], cols = [], idx = [], rootMask = [];
  for (const [sign, ec] of [[1, eL.c], [-1, eR.c]]) {
    const eyeCxAbs = Math.abs(ec[0] - mx);
    const ax0 = eyeCxAbs - 0.28 * faceScale;
    for (const lay of layers) {
      const baseV = pos.length / 3;
      for (let iu = 0; iu <= NU; iu++) {
        const u = iu / NU;
        const ax = ax0 + u * axSpan;
        const cy = startY + archOffset(u, peakU, peakH, tailH) + lay.dyOff;
        // Soft rounded medial head, full natural body, graceful tapered lateral tail (no 1-px pinch)
        const headTaper = 0.86 + 0.14 * smoothstep(0.0, 0.16, u);
        const tailTaper = 1.0 - 0.62 * Math.pow(smoothstep(0.54, 1.0, u), 1.50);
        const hh = peakHalfH * lay.hScale * headTaper * tailTaper;
        // Bright neutral-warm tint so hair.color drives the true brow hue (never crushed to pitch black)
        const uShade = lay.shade * (0.98 + 0.04 * smoothstep(0.0, 0.25, u));
        for (let iv = 0; iv <= NV; iv++) {
          const vf = iv / NV; // 0 = bottom, 1 = top
          const vs = vf * 2 - 1; // -1..+1
          const yTgt = cy + vs * hh;
          const xTgt = mx + sign * ax;
          // Exact orthographic -Z front hit gives true 1:1 anatomical brow span from inner canthus past outer corner
          let hit = rayFrontHit(P, localTris, xTgt, yTgt);
          if (!hit || hit.z < mz - 0.018) {
            const zApprox = mz + 0.016 - 0.024 * Math.pow(ax / 0.060, 2);
            hit = castOutermost(P, localTris, rayOrig, [xTgt - rayOrig[0], yTgt - rayOrig[1], zApprox - rayOrig[2]]);
          }
          let px, py, pz, nx, ny, nz;
          if (hit) {
            px = hit.x; py = hit.y; pz = hit.z;
            nx = hit.nx; ny = hit.ny; nz = hit.nz;
          } else {
            px = xTgt; py = yTgt; pz = mz + 0.012;
            nx = sign * 0.35; ny = 0; nz = 0.93;
          }
          // Gentle convex camber along V (hugs brow ridge closely at edges, lifts subtly at spine)
          const camber = Math.cos(vs * Math.PI * 0.5);
          const off = lay.edgeOff + (lay.midOff - lay.edgeOff) * camber;
          const rx = px - rayOrig[0], ry = py - rayOrig[1], rz = pz - rayOrig[2];
          const rl = Math.hypot(rx, ry, rz) || 1;
          let ox = 0.65 * nx + 0.35 * (rx / rl);
          let oy = 0.65 * ny + 0.35 * (ry / rl);
          let oz = 0.65 * nz + 0.35 * (rz / rl);
          const ol = Math.hypot(ox, oy, oz) || 1;
          pos.push(px + (ox / ol) * off, py + (oy / ol) * off, pz + (oz / ol) * off);
          const uUv = Math.min(0.995, Math.max(0.005, u + lay.uShift * Math.sin(u * Math.PI)));
          const vUv = lay.vFlip ? (1.0 - vf) : vf;
          uvs.push(uUv, vUv);
          const vShade = uShade * (0.97 + 0.05 * (1 - camber));
          cols.push(vShade, vShade * 0.99, vShade * 0.98);
          rootMask.push(Math.abs(vs) >= 0.99 ? 1 : 0);
        }
      }
      const stride = NV + 1;
      for (let iu = 0; iu < NU; iu++) {
        for (let iv = 0; iv < NV; iv++) {
          const a = baseV + iu * stride + iv;
          const b = a + stride;
          const c = b + 1;
          const d0 = a + 1;
          if (sign > 0) idx.push(a, b, c, a, c, d0);
          else idx.push(a, c, b, a, d0, c);
        }
      }
    }
  }

  const mesh = packHeadMesh(pos, uvs, cols, idx, rootMask, hb, params);
  enforceClearance(mesh.positions, mesh.index, query, wind, rayOrig, 0.0008, null);
  computeVertexNormals(mesh.positions, mesh.index, mesh.normals);
  return mesh;
}

// Share the fitted lash line with the globe shading. This uses only
// the current skin and eyes, including when lashes are turned off.
export function traceEyeLight(data,body,group){
  const P=body.positions,eye=eyeBox(P,group),[x,y,z]=eye.c;
  const band=collectTrisInYBand(P,data.bodyTris,y-.024,y+.024);
  const local=collectTrisInBox(P,band,x-.022,x+.022,y-.020,y+.020,z-.006,z+.028);
  const rows=traceEyelidMargins(P,local,eye,group.name==='eye-r'?-1:1);
  return lidLight(rows.map(q=>[q.x,-q.yTop,-q.yBot]));
}

/** Find exact visible upper & lower eyelid margin curves around one eyeball via front-Z ray casting. */
function traceEyelidMargins(P, localTris, eye, sign) {
  const ec = eye.c, er = eye.r;
  const cols = [];
  const N = 48;
  for (let i = 0; i <= N; i++) {
    const dx = (-0.96 + 1.92 * (i / N)) * er[0];
    const x = ec[0] + dx;
    const rx = dx / er[0];
    const maxDy = er[1] * Math.sqrt(Math.max(0, 0.985 - rx * rx));
    if (maxDy < 0.0008) continue;
    const isEyeVis = (y) => {
      const ry = (y - ec[1]) / er[1];
      if (rx * rx + ry * ry >= 0.99) return false;
      const ez = ec[2] + er[2] * Math.sqrt(1 - rx * rx - ry * ry);
      return rayFrontZ(P, localTris, x, y) < ez - 0.0001;
    };
    const steps = 64;
    let firstVis = -1, lastVis = -1;
    for (let s = 0; s <= steps; s++) {
      const y = ec[1] - maxDy + (2 * maxDy * s) / steps;
      if (isEyeVis(y)) { if (firstVis < 0) firstVis = s; lastVis = s; }
    }
    if (firstVis < 0 || lastVis - firstVis < 2) continue;
    const yAt = (s) => ec[1] - maxDy + (2 * maxDy * s) / steps;
    // Refine upper and lower boundary with 6 bisection steps
    let lo = yAt(Math.max(0, firstVis - 1)), hi = yAt(firstVis);
    for (let k = 0; k < 6; k++) { const m = 0.5 * (lo + hi); if (isEyeVis(m)) hi = m; else lo = m; }
    const yBot = 0.5 * (lo + hi);
    lo = yAt(lastVis); hi = yAt(Math.min(steps, lastVis + 1));
    for (let k = 0; k < 6; k++) { const m = 0.5 * (lo + hi); if (isEyeVis(m)) lo = m; else hi = m; }
    const yTop = 0.5 * (lo + hi);
    const ezTop = ec[2] + er[2] * Math.sqrt(Math.max(0.01, 1 - rx * rx - Math.pow((yTop - ec[1]) / er[1], 2)));
    const ezBot = ec[2] + er[2] * Math.sqrt(Math.max(0.01, 1 - rx * rx - Math.pow((yBot - ec[1]) / er[1], 2)));
    const szTop = rayFrontZ(P, localTris, x, yTop + 0.0003);
    const szBot = rayFrontZ(P, localTris, x, yBot - 0.0003);
    cols.push({
      dx: dx * sign, // negative = medial (inner canthus), positive = lateral (outer canthus)
      x,
      yTop, zTop: Math.max(ezTop, szTop),
      yBot, zBot: Math.max(ezBot, szBot),
    });
  }
  cols.sort((a, b) => a.dx - b.dx);
  return cols;
}

function resampleCurve(cols, isUpper, trimIn, trimOut, count) {
  if (cols.length < 3) return [];
  const d0 = cols[0].dx, d1 = cols[cols.length - 1].dx;
  const a0 = d0 + (d1 - d0) * trimIn, a1 = d0 + (d1 - d0) * (1 - trimOut);
  const pts = [];
  for (let i = 0; i <= count; i++) {
    const u = i / count;
    const target = a0 + (a1 - a0) * u;
    let k = 0;
    while (k < cols.length - 2 && cols[k + 1].dx < target) k++;
    const c0 = cols[k], c1 = cols[k + 1];
    const t = Math.max(0, Math.min(1, (target - c0.dx) / ((c1.dx - c0.dx) || 1e-9)));
    pts.push({
      u,
      x: c0.x + (c1.x - c0.x) * t,
      y: (isUpper ? c0.yTop : c0.yBot) + ((isUpper ? c1.yTop - c0.yTop : c1.yBot - c0.yBot)) * t,
      z: (isUpper ? c0.zTop : c0.zBot) + ((isUpper ? c1.zTop - c0.zTop : c1.zBot - c0.zBot)) * t,
    });
  }
  // 2 passes of light 1D smoothing preserving endpoints
  for (let pass = 0; pass < 2; pass++) {
    const prev = pts.map((p) => ({ ...p }));
    for (let i = 1; i < pts.length - 1; i++) {
      pts[i].y = 0.25 * prev[i - 1].y + 0.50 * prev[i].y + 0.25 * prev[i + 1].y;
      pts[i].z = 0.25 * prev[i - 1].z + 0.50 * prev[i].z + 0.25 * prev[i + 1].z;
    }
  }
  return pts;
}

/**
 * Generate curled alpha-tested upper and lower eyelash strips dynamically anchored to the exact
 * morphed eyelid margins.  UV V in [0.02, 0.48] samples the upper-lash atlas half; [0.52, 0.98]
 * samples the sparser lower-lash half (both in one RGBA PNG material 'hair-eyelashes').
 */
export function generateLashes(data, body, rawParams = {}, precomputedNormals = null) {
  const params = eyelashParams(rawParams);
  if (!params) return null;
  const P = body.positions, hb = data.boneIndex.mixamorigHead;
  const gL = data.meta.groups.find((g) => g.name === 'eye-l'), gR = data.meta.groups.find((g) => g.name === 'eye-r');
  const eL = eyeBox(P, gL), eR = eyeBox(P, gR);
  const mx = 0.5 * (eL.c[0] + eR.c[0]), my = 0.5 * (eL.c[1] + eR.c[1]), mz = 0.5 * (eL.c[2] + eR.c[2]);
  const g = body.sliders ? clamp01(body.sliders.gender, 0.5) : 0.5;

  const yBand = collectTrisInYBand(P, data.bodyTris, my - 0.024, my + 0.024);
  const bodyNormals = precomputedNormals || computeVertexNormals(P, data.bodyTris);
  const wind = new WindingX(P, yBand);

  const upperLenBase = (0.0016 + 0.0042 * params.thickness) * (1.28 - 0.38 * g);
  const lowerLenBase = upperLenBase * 0.36;

  const pos = [], uvs = [], cols = [], idx = [], rootMask = [];
  const allLocalTris = [];

  for (const [sign, eye] of [[1, eL], [-1, eR]]) {
    const ec = eye.c;
    const local = collectTrisInBox(P, yBand, ec[0] - 0.022, ec[0] + 0.022, ec[1] - 0.020, ec[1] + 0.020, ec[2] - 0.006, ec[2] + 0.028);
    for (let i = 0; i < local.length; i++) allLocalTris.push(local[i]);
    const margin = traceEyelidMargins(P, local, eye, sign);
    const upperPts = resampleCurve(margin, true, 0.10, 0.03, 24);
    const lowerPts = resampleCurve(margin, false, 0.20, 0.06, 18);

    const buildStrip = (pts, isUpper, nv, lenBase, lift1, lift2, dyRoot, zRootOff, uShift, vLo, vHi) => {
      if (pts.length < 2) return;
      const baseV = pos.length / 3;
      const nu = pts.length - 1;
      for (let iu = 0; iu <= nu; iu++) {
        const pt = pts[iu], u = pt.u;
        const fan = isUpper
          ? (0.42 + 0.66 * Math.sin(Math.pow(u, 0.72) * Math.PI * 0.88))
          : (0.40 + 0.60 * Math.sin(u * Math.PI));
        const L = lenBase * fan;
        const lat = sign * (u - 0.15) * (isUpper ? 0.56 : 0.36);
        const rx = pt.x, ry = pt.y + dyRoot, rz = pt.z + zRootOff;
        for (let iv = 0; iv <= nv; iv++) {
          const f = iv / nv;
          const dx = L * lat * (0.72 * f + 0.28 * f * f);
          const dy = (isUpper ? 1 : -1) * L * (lift1 * f + lift2 * f * f);
          const dz = L * ((isUpper ? 0.92 : 0.88) * f - (isUpper ? 0.26 : 0.16) * f * f);
          pos.push(rx + dx, ry + dy, rz + dz);
          uvs.push(Math.min(1, Math.max(0, u * (1 - uShift) + uShift * 0.5)), vLo + (vHi - vLo) * f);
          const shade = isUpper ? (0.86 + 0.16 * f) : (0.90 + 0.10 * f);
          cols.push(shade, shade, shade);
          rootMask.push(iv === 0 ? 1 : 0);
        }
      }
      const stride = nv + 1;
      for (let iu = 0; iu < nu; iu++) {
        for (let iv = 0; iv < nv; iv++) {
          const a = baseV + iu * stride + iv;
          const b = a + stride;
          const c = b + 1;
          const d0 = a + 1;
          if (sign > 0) idx.push(a, b, c, a, c, d0);
          else idx.push(a, c, b, a, d0, c);
        }
      }
    };

    // Two interleaved upper lash fans (soft outward sweep, no straight-up spikes)
    buildStrip(upperPts, true, 4, upperLenBase, 0.26, 0.50, 0.00050, 0.00055, 0.00, 0.01, 0.49);
    buildStrip(upperPts, true, 4, upperLenBase * 0.90, 0.38, 0.62, 0.00072, 0.00060, 0.042, 0.01, 0.49);
    // One delicate sparser lower lash fan
    buildStrip(lowerPts, false, 3, lowerLenBase, 0.32, 0.28, -0.00045, 0.00050, 0.00, 0.51, 0.99);
  }

  const mesh = packHeadMesh(pos, uvs, cols, idx, rootMask, hb, params);
  const query = new TriMeshQuery(P, Uint32Array.from(allLocalTris), 0.005, bodyNormals);
  enforceClearance(mesh.positions, mesh.index, query, wind, [mx, my, mz - 0.045], 0.00045, [eL, eR]);
  computeVertexNormals(mesh.positions, mesh.index, mesh.normals);
  return mesh;
}
