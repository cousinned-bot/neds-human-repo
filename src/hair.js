// Procedural hair in Node and the browser. Original to this project (CC0 1.0).
// Five sculpted studio styles and five lightweight styles recompute from the head surface
// with no per-body constant tables:
//   - 'short-layered' (default): smooth parted sculpted crop shell (feathered alpha-masked hairline)
//     + broad, curved, surface-conforming alpha-masked strand cards strictly outside the shell
//     (zero scale-like plates piercing the cap).  100% skinned to mixamorigHead.
//   - 'swept-back': brushed-back crown locks and tapered sideburns, skinned to the head.
//   - 'buzz': tight close-cropped sculpted shell hugging the scalp with a soft feathered hairline.
//     100% skinned to mixamorigHead.
//   - 'bob': softly parted chin/jaw-length layered curtain draping cleanly past the ears and tucking
//     gently inward under the jaw, overlaid with flowing alpha-masked strand cards.
//   - 'long-straight': softly parted straight hair sweeping past the ears and cascading smoothly down
//     behind the shoulders over the upper back, overlaid with layered alpha-masked strand cards.
// Hanging styles ('bob', 'long-straight') use smooth Head -> Neck -> Spine2 skin weights and are
// cleared against BOTH the posed body and the posed closed shirt across the walk cycle.
import { STUDIO_STYLES, studioHair } from './studio/editor.mjs';
import { sweptBack } from './hair_swept.js';
import { TriMeshQuery, WindingX, computeVertexNormals } from './geom/closest.js';
import { skinPoints, blendMatrix } from './pose.js';
import { capOpenings, capCentres } from './garment/cloth.js';

export const HAIR_DEFAULTS = {
  style: 'short-layered',
  length: 0.5,
  volume: 0.5,
  color: '#3a271c',
};

export const HAIR_STYLES = ['short-layered', 'buzz', 'bob', 'long-straight', 'swept-back', ...STUDIO_STYLES];   // exported for the strict validator and the schema (src/validate.js, src/schema.js)
const VALID_STYLES = new Set(HAIR_STYLES);

/** Normalise and clamp hair parameters from a character document, or return null for bald. */
export function hairParams(partial = {}) {
  if (partial === null || partial === false) return null;
  const style = partial.style === undefined ? HAIR_DEFAULTS.style : String(partial.style);
  if (!style || style === 'none' || style === 'bald') return null;
  const clamp01 = (v, d) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : d);
  const color = typeof partial.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(partial.color) ? partial.color.toLowerCase() : HAIR_DEFAULTS.color;
  return {
    style: VALID_STYLES.has(style) ? style : HAIR_DEFAULTS.style,
    length: clamp01(partial.length, HAIR_DEFAULTS.length),
    volume: clamp01(partial.volume, HAIR_DEFAULTS.volume),
    color,
  };
}

/** True when a hair style can reach the neck/shoulders/shirt and benefits from shirt clearance. */
export function hairNeedsShirtClearance(params) {
  return !!params && (params.style === 'bob' || params.style === 'long-straight');
}

function mulberry32(seed) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function smoothstep(e0, e1, x) {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

function wrapAz(az) {
  let a = az % (Math.PI * 2);
  if (a > Math.PI) a -= Math.PI * 2;
  if (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/** Collect triangle indices of the head and upper neck once per base mesh topology. */
function headTriangles(data) {
  if (data._headTris) return data._headTris;
  const hb = data.boneIndex.mixamorigHead, nb = data.boneIndex.mixamorigNeck;
  const n = data.bodyVertexCount, isHead = new Uint8Array(n);
  for (let v = 0; v < n; v++) {
    let w = 0;
    for (let k = 0; k < 4; k++) {
      const bi = data.skinIndex[v * 4 + k];
      if (bi === hb || bi === nb) w += data.skinWeight[v * 4 + k];
    }
    if (w > 0.05) isHead[v] = 1;
  }
  const tris = data.bodyTris, out = [];
  for (let t = 0; t < tris.length; t += 3) {
    const a = tris[t], b = tris[t + 1], c = tris[t + 2];
    if (isHead[a] || isHead[b] || isHead[c]) out.push(a, b, c);
  }
  data._headTris = Uint32Array.from(out);
  return data._headTris;
}

function filterTrisAboveY(P, tris, yCut) {
  const out = [];
  for (let t = 0; t < tris.length; t += 3) {
    const a = tris[t], b = tris[t + 1], c = tris[t + 2];
    if (P[a * 3 + 1] >= yCut || P[b * 3 + 1] >= yCut || P[c * 3 + 1] >= yCut) out.push(a, b, c);
  }
  return Uint32Array.from(out);
}

/** Angular-bucketed ray caster against head triangles from an interior cranium origin. */
function buildHeadRayCaster(P, tris, origin) {
  const NA = 36, NE = 18;
  const buckets = Array.from({ length: NA * NE }, () => []);
  const ox = origin[0], oy = origin[1], oz = origin[2];
  const binOf = (x, y, z) => {
    const dx = x - ox, dy = y - oy, dz = z - oz;
    const len = Math.hypot(dx, dy, dz) || 1;
    const az = Math.atan2(dx, dz);
    const el = Math.asin(Math.max(-1, Math.min(1, dy / len)));
    const ia = Math.max(0, Math.min(NA - 1, Math.floor(((az + Math.PI) / (2 * Math.PI)) * NA)));
    const ie = Math.max(0, Math.min(NE - 1, Math.floor(((el + Math.PI / 2) / Math.PI) * NE)));
    return [ia, ie];
  };
  for (let t = 0; t < tris.length; t += 3) {
    const a = tris[t] * 3, b = tris[t + 1] * 3, c = tris[t + 2] * 3;
    const [ia0, ie0] = binOf(P[a], P[a + 1], P[a + 2]);
    const [ia1, ie1] = binOf(P[b], P[b + 1], P[b + 2]);
    const [ia2, ie2] = binOf(P[c], P[c + 1], P[c + 2]);
    const ieMin = Math.max(0, Math.min(ie0, ie1, ie2) - 1);
    const ieMax = Math.min(NE - 1, Math.max(ie0, ie1, ie2) + 1);
    const nearPole = ieMax >= NE - 2 || ieMin <= 1;
    const iaMin = Math.min(ia0, ia1, ia2), iaMax = Math.max(ia0, ia1, ia2);
    const wraps = (iaMax - iaMin) > NA / 2;
    for (let ie = ieMin; ie <= ieMax; ie++) {
      if (nearPole || wraps) {
        for (let ia = 0; ia < NA; ia++) buckets[ie * NA + ia].push(t);
      } else {
        for (let ia = iaMin - 1; ia <= iaMax + 1; ia++) buckets[ie * NA + (((ia % NA) + NA) % NA)].push(t);
      }
    }
  }
  const stamp = new Int32Array(tris.length / 3);
  let callId = 0;

  return function cast(dx, dy, dz) {
    const len = Math.hypot(dx, dy, dz) || 1;
    dx /= len; dy /= len; dz /= len;
    const az = Math.atan2(dx, dz), el = Math.asin(Math.max(-1, Math.min(1, dy)));
    const ia = Math.max(0, Math.min(NA - 1, Math.floor(((az + Math.PI) / (2 * Math.PI)) * NA)));
    const ie = Math.max(0, Math.min(NE - 1, Math.floor(((el + Math.PI / 2) / Math.PI) * NE)));
    const list = buckets[ie * NA + ia];
    callId++;
    let bestT = -1, bnx = dx, bny = dy, bnz = dz;
    for (let k = 0; k < list.length; k++) {
      const t = list[k], ti = t / 3;
      if (stamp[ti] === callId) continue;
      stamp[ti] = callId;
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
      if (dist > 0.045 && dist > bestT) {
        bestT = dist;
        const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
        const nl = Math.hypot(nx, ny, nz) || 1;
        const sgn = (nx * dx + ny * dy + nz * dz) >= 0 ? 1 : -1;
        bnx = (nx / nl) * sgn; bny = (ny / nl) * sgn; bnz = (nz / nl) * sgn;
      }
    }
    if (bestT < 0) return null;
    return { x: ox + dx * bestT, y: oy + dy * bestT, z: oz + dz * bestT, nx: bnx, ny: bny, nz: bnz, t: bestT };
  };
}

/** Measure dynamic head, ear, neck, and shoulder landmarks straight from the morphed mesh. */
function measureLandmarks(data, body) {
  const P = body.positions, J = body.joints, nBody = data.bodyVertexCount, bi = data.boneIndex;
  const hb = bi.mixamorigHead, nb = bi.mixamorigNeck, sb2 = bi.mixamorigSpine2 ?? nb;
  const la = bi.mixamorigLeftArm ?? sb2, ra = bi.mixamorigRightArm ?? sb2;
  const gL = data.meta.groups.find((g) => g.name === 'eye-l');
  const gR = data.meta.groups.find((g) => g.name === 'eye-r');
  const boxMid = (g) => {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = g.start; i < g.start + g.count; i++) {
      const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
    return [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2];
  };
  const cL = boxMid(gL), cR = boxMid(gR);
  const mx = 0.5 * (cL[0] + cR[0]), my = 0.5 * (cL[1] + cR[1]), mz = 0.5 * (cL[2] + cR[2]);
  const ipd = Math.max(0.04, Math.hypot(cL[0] - cR[0], cL[1] - cR[1], cL[2] - cR[2]));

  let crownY = -Infinity, backZ = Infinity, maxSideX = 0, chinY = my - 0.10;
  for (let v = 0; v < nBody; v++) {
    const x = P[v * 3], y = P[v * 3 + 1], z = P[v * 3 + 2];
    if (y > crownY) crownY = y;
    if (y > my - 0.04 && y < crownY + 0.01 && z < backZ) backZ = z;
    if (y > my - 0.04 && y < my + 0.025 && z < mz - 0.045 && z > mz - 0.13) {
      const ax = Math.abs(x - mx);
      if (ax > maxSideX) maxSideX = ax;
    }
    let hw = 0;
    for (let k = 0; k < 4; k++) if (data.skinIndex[v * 4 + k] === hb) hw += data.skinWeight[v * 4 + k];
    if (hw >= 0.85 && z > mz - 0.02 && Math.abs(x - mx) < 0.03 && y < chinY) chinY = y;
  }
  const crownH = Math.max(0.08, crownY - my);
  const headDepth = Math.max(0.14, mz - backZ);
  const origin = [mx, my + 0.34 * crownH, mz - 0.52 * headDepth];

  let earTopY = my + 0.010, earBotY = my - 0.026, earAzMin = 1.38, earAzMax = 1.82;
  let foundEar = false;
  for (let v = 0; v < nBody; v++) {
    const x = P[v * 3], y = P[v * 3 + 1], z = P[v * 3 + 2];
    if (Math.abs(x - mx) > 0.87 * maxSideX && y > my - 0.036 && y < my + 0.034 && z < mz - 0.045 && z > mz - 0.135) {
      const a = Math.abs(Math.atan2(x - origin[0], z - origin[2]));
      if (!foundEar) { earTopY = y; earBotY = y; earAzMin = a; earAzMax = a; foundEar = true; }
      else {
        if (y > earTopY) earTopY = y;
        if (y < earBotY) earBotY = y;
        if (a < earAzMin) earAzMin = a;
        if (a > earAzMax) earAzMax = a;
      }
    }
  }
  const headJoint = [J[hb * 3], J[hb * 3 + 1], J[hb * 3 + 2]];
  const neckJoint = [J[nb * 3], J[nb * 3 + 1], J[nb * 3 + 2]];
  const spine2Joint = [J[sb2 * 3], J[sb2 * 3 + 1], J[sb2 * 3 + 2]];
  const shoulderY = 0.5 * (J[la * 3 + 1] + J[ra * 3 + 1]);
  const shoulderHalfW = 0.5 * Math.abs(J[la * 3] - J[ra * 3]);
  return {
    hb, nb, sb2, mx, my, mz, ipd, crownY, crownH, backZ, headDepth, maxSideX, chinY,
    origin, earTopY, earBotY, earAzMin, earAzMax, headJoint, neckJoint, spine2Joint, shoulderY, shoulderHalfW,
  };
}

/**
 * Push a hanging hair mesh ('bob' or 'long-straight') cleanly outside BOTH the posed body and
 * (when provided) the posed closed shirt across the rest pose and sampled walk palettes.
 * Operates in two stages: first pushes the cap shell vertices, propagates displacements smoothly to
 * bound strand-card vertices (preserving strict >= 2 mm strand-outside-cap offset), then checks all
 * strand-card vertices + edge midpoints + 4 sub-triangle centres so zero penetration or crossings remain.
 */
export function clearHairOverObstacles(hair, data, body, shirt = null, palettes = null) {
  if (!hair || !hair.positions || !hair._basePositions || STUDIO_STYLES.includes(hair.params.style)) return hair;
  const pos = hair.positions;
  pos.set(hair._basePositions);
  const nv = pos.length / 3;
  const idx = hair.index;
  const capVertCount = hair._capVertCount || nv;
  const capTriCount = hair._capTriCount || (idx.length / 3);
  const meta = hair._meta;
  const isHanging = hairNeedsShirtClearance(hair.params);
  const P0 = body.positions, nBody = data.bodyVertexCount;
  const hb = data.boneIndex.mixamorigHead, nb = data.boneIndex.mixamorigNeck, sb2 = data.boneIndex.mixamorigSpine2 ?? nb;

  let minHY = Infinity;
  for (let i = 1; i < pos.length; i += 3) if (pos[i] < minHY) minHY = pos[i];
  const yCut = minHY - 0.14;
  const bodyBand = filterTrisAboveY(P0, data.bodyTris, yCut);

  // Build closed shirt topology once per shirt fit object
  let shirtTrisClosed = null, shirtBand = null, shirtCaps = null, nShirt = 0;
  if (shirt && shirt.positions && shirt.positions.length && isHanging) {
    nShirt = shirt.positions.length / 3;
    shirtBand = filterTrisAboveY(shirt.positions, shirt.index, yCut);
    if (shirtBand.length > 0) {
      if (!shirt._hairCaps) shirt._hairCaps = capOpenings(shirt.index, nShirt);
      shirtCaps = shirt._hairCaps;
      shirtTrisClosed = new Uint32Array(shirt.index.length + shirtCaps.tris.length);
      shirtTrisClosed.set(shirt.index);
      shirtTrisClosed.set(shirtCaps.tris, shirt.index.length);
    }
  }

  // Only vertices with head weight < 0.999 can move relative to the head during walk phases
  const movingV = [];
  for (let v = 0; v < nv; v++) {
    let hw = 0;
    for (let k = 0; k < 4; k++) if (hair.skinIndex[v * 4 + k] === hb) hw += hair.skinWeight[v * 4 + k];
    if (hw < 0.999) movingV.push(v);
  }
  const hasWalk = isHanging && palettes && palettes.length > 0 && movingV.length > 0;
  const poseCount = 1 + (hasWalk ? palettes.length : 0);

  // Pre-build posed obstacle queries for rest + walk phases (fast: filtered to upper torso band)
  const posedBody = new Float32Array(nBody * 3);
  const posedHair = new Float32Array(nv * 3);
  const posedShirt = nShirt ? new Float32Array(nShirt * 3) : null;
  const closedShirtBuf = shirtCaps ? new Float32Array((nShirt + shirtCaps.loops.length) * 3) : null;
  const mBlend = new Float64Array(12);

  // Store pre-computed per-pose queries (max 13 poses, reused across 4 clearance passes)
  const poses = [];
  for (let pi = 0; pi < poseCount; pi++) {
    const pal = pi === 0 ? null : palettes[pi - 1];
    const B = pal ? skinPoints(P0, data.skinIndex, data.skinWeight, pal, new Float32Array(nBody * 3), nBody) : P0;
    const bSub = filterTrisAboveY(B, bodyBand, yCut - 0.08);
    const bq = new TriMeshQuery(B, bSub, 0.024, computeVertexNormals(B, bSub));
    const bw = new WindingX(B, bSub);
    // Posed spine/neck/head centreline for outward radial reference
    const xformJoint = (j) => {
      if (!pal) return j;
      const bi = j === meta.headJoint ? hb : (j === meta.neckJoint ? nb : sb2);
      const o = bi * 12;
      return [
        pal[o] * j[0] + pal[o + 1] * j[1] + pal[o + 2] * j[2] + pal[o + 3],
        pal[o + 4] * j[0] + pal[o + 5] * j[1] + pal[o + 6] * j[2] + pal[o + 7],
        pal[o + 8] * j[0] + pal[o + 9] * j[1] + pal[o + 10] * j[2] + pal[o + 11],
      ];
    };
    const jH = xformJoint(meta.headJoint), jN = xformJoint(meta.neckJoint), jS = xformJoint(meta.spine2Joint);
    let sq = null, sw = null, sMaxY = -Infinity;
    if (shirtTrisClosed && shirtBand.length) {
      const S = pal ? skinPoints(shirt.positions, shirt.skinIndex, shirt.skinWeight, pal, posedShirt).slice() : shirt.positions;
      for (let i = 1; i < S.length; i += 3) if (S[i] > sMaxY) sMaxY = S[i];
      const cl = new Float32Array(closedShirtBuf.length);
      cl.set(S);
      capCentres(cl, nShirt, shirtCaps.loops);
      const sSub = filterTrisAboveY(S, shirtBand, yCut - 0.08);
      if (sSub.length) {
        sq = new TriMeshQuery(S, sSub, 0.024, computeVertexNormals(S, sSub));
        sw = new WindingX(cl, shirtTrisClosed);
      }
    }
    poses.push({ pal, bq, bw, sq, sw, sMaxY, jH, jN, jS });
  }

  const refCentreAtY = (pose, y) => {
    const { jH, jN, jS } = pose;
    if (y >= jN[1]) {
      const t = smoothstep(jN[1], jH[1], y);
      return [jN[0] + (jH[0] - jN[0]) * t, y, jN[2] + (jH[2] - jN[2]) * t];
    }
    const t = smoothstep(jS[1], jN[1], y);
    return [jS[0] + (jN[0] - jS[0]) * t, y, jS[2] + (jN[2] - jS[2]) * t];
  };

  const pushSample = (pose, px, py, pz, bodyClear, shirtClear, isBackHint) => {
    let dx = 0, dy = 0, dz = 0, moved = false;
    let rc = null;
    const applyOne = (q, w, mc) => {
      if (!q) return;
      const qx = px + dx, qy = py + dy, qz = pz + dz;
      // Fast O(1) WindingX first; keep TriMeshQuery search radius tiny (~mc) when outside, wide (0.14 m) if deeply inside
      const inside = w.count(qx, qy, qz) >= 1;
      const hit = q.closest(qx, qy, qz, inside ? 0.14 : (mc + 0.0005));
      if (!inside && (!hit || q.dist >= mc)) return;
      if (!rc) rc = refCentreAtY(pose, py);
      let rx = qx - rc[0], ry = 0, rz = qz - rc[2];
      // For back-draping hair behind torso/neck, strongly prefer pushing backward (-Z) & outward
      if (isBackHint && rz > -0.02) rz -= 0.04;
      const rl = Math.hypot(rx, ry, rz) || 1;
      rx /= rl; rz /= rl;
      let nx = hit ? q.nxr : rx, ny = hit ? q.nyr : 0, nz = hit ? q.nzr : rz;
      if (inside) {
        // When trapped inside, steer firmly along radial outward from spine/neck so hair never snaps to front of chest
        if (nx * rx + nz * rz < 0.25) { nx = rx; ny = 0.08; nz = rz; }
        else { nx = 0.45 * nx + 0.55 * rx; ny = 0.45 * ny + 0.05; nz = 0.45 * nz + 0.55 * rz; }
      } else if (nx * rx + ny * ry + nz * rz < 0.15) {
        nx = 0.35 * nx + 0.65 * rx; ny = 0.35 * ny; nz = 0.35 * nz + 0.65 * rz;
      }
      if (isBackHint && nz > 0.15) nz = Math.min(nz, 0.05);
      const nl = Math.hypot(nx, ny, nz) || 1;
      const dist = hit ? q.dist : 0.025;
      const shift = inside ? (dist + mc + 0.0022) : (mc - dist + 0.0008);
      dx += (nx / nl) * shift; dy += (ny / nl) * shift; dz += (nz / nl) * shift;
      moved = true;
    };
    applyOne(pose.bq, pose.bw, bodyClear);
    if (pose.sq && py <= pose.sMaxY + shirtClear + 0.006) applyOne(pose.sq, pose.sw, shirtClear);
    return moved ? [dx, dy, dz] : null;
  };

  const addWorldDeltaToRest = (v, pal, d, accum, count) => {
    let rx = d[0], ry = d[1], rz = d[2];
    if (pal) {
      blendMatrix(pal, hair.skinIndex, hair.skinWeight, v, mBlend);
      // Transpose of orthonormal blended 3x3 maps world delta back to rest space
      rx = mBlend[0] * d[0] + mBlend[4] * d[1] + mBlend[8] * d[2];
      ry = mBlend[1] * d[0] + mBlend[5] * d[1] + mBlend[9] * d[2];
      rz = mBlend[2] * d[0] + mBlend[6] * d[1] + mBlend[10] * d[2];
    }
    const mag = rx * rx + ry * ry + rz * rz;
    const o = v * 3;
    const cur = accum[o] * accum[o] + accum[o + 1] * accum[o + 1] + accum[o + 2] * accum[o + 2];
    if (mag > cur) { accum[o] = rx; accum[o + 1] = ry; accum[o + 2] = rz; }
    count[v] = 1;
  };

  const backHint = hair._backHint || new Uint8Array(nv);
  const bodyClear = isHanging ? 0.0095 : hair.params.style === 'swept-back' ? 0.0008 : 0.0028;
  const shirtClear = 0.0120;
  const bSample = [
    [0.5, 0.5, 0], [0, 0.5, 0.5], [0.5, 0, 0.5],
    [2 / 3, 1 / 6, 1 / 6], [1 / 6, 2 / 3, 1 / 6], [1 / 6, 1 / 6, 2 / 3], [1 / 3, 1 / 3, 1 / 3],
  ];

  // Propagate cap clearance pushes to bound strand-card vertices so cards stay strictly outside the cap
  const strandBind = hair._strandBind; // null or { idx: Int32Array(nS*4), w: Float32Array(nS*4), startV }
  const capDelta = new Float32Array(capVertCount * 3);
  const accum = new Float32Array(nv * 3);
  const hitFlag = new Uint8Array(nv);

  const vNear = new Uint8Array(nv);
  const runClearance = (vEnd, tStart, tEnd, passes, bClear, sClear, trackCapDelta) => {
    const vMin = trackCapDelta ? 0 : (strandBind ? strandBind.startV : 0);
    let activeV = null, activeT = null;
    for (let pass = 0; pass < passes; pass++) {
      accum.fill(0); hitFlag.fill(0); vNear.fill(0);
      let any = false;
      const nextV = new Set(), nextT = new Set();
      for (let pi = 0; pi < poseCount; pi++) {
        const pose = poses[pi];
        const pal = pose.pal;
        const H = pal ? skinPoints(pos, hair.skinIndex, hair.skinWeight, pal, posedHair, nv) : pos;
        const checkV = (v) => {
          const d = pushSample(pose, H[v * 3], H[v * 3 + 1], H[v * 3 + 2], bClear, sClear, backHint[v]);
          if (d) { addWorldDeltaToRest(v, pal, d, accum, hitFlag); nextV.add(v); vNear[v] = 1; any = true; }
          else if (pass === 0) {
            // Mark vertex near obstacle if within 38 mm (so all near triangles including tall hanging quads run the 7 sub-triangle checks)
            const x = H[v * 3], y = H[v * 3 + 1], z = H[v * 3 + 2];
            if (pose.bq.closest(x, y, z, 0.038) || (pose.sq && y <= pose.sMaxY + 0.040 && pose.sq.closest(x, y, z, 0.038))) vNear[v] = 1;
          }
        };
        if (activeV === null) {
          if (pi === 0) { for (let v = vMin; v < vEnd; v++) checkV(v); }
          else { for (let i = 0; i < movingV.length; i++) { const v = movingV[i]; if (v >= vMin && v < vEnd) checkV(v); } }
        } else {
          for (const v of activeV) {
            if (pi > 0 && hair.skinWeight[v * 4] >= 0.999 && hair.skinIndex[v * 4] === hb) continue;
            checkV(v);
          }
        }
        const checkT = (t) => {
          const ia = idx[t * 3], ib = idx[t * 3 + 1], ic = idx[t * 3 + 2];
          if (pass === 0 && !(vNear[ia] | vNear[ib] | vNear[ic])) return;
          if (pi > 0 && hair.skinWeight[ia * 4] >= 0.999 && hair.skinWeight[ib * 4] >= 0.999 && hair.skinWeight[ic * 4] >= 0.999 && hair.skinIndex[ia * 4] === hb && hair.skinIndex[ib * 4] === hb && hair.skinIndex[ic * 4] === hb) return;
          const bh = backHint[ia] | backHint[ib] | backHint[ic];
          let tHit = false;
          for (let si = 0; si < bSample.length; si++) {
            const [wa, wb, wc] = bSample[si];
            const sx = H[ia * 3] * wa + H[ib * 3] * wb + H[ic * 3] * wc;
            const sy = H[ia * 3 + 1] * wa + H[ib * 3 + 1] * wb + H[ic * 3 + 1] * wc;
            const sz = H[ia * 3 + 2] * wa + H[ib * 3 + 2] * wb + H[ic * 3 + 2] * wc;
            const d = pushSample(pose, sx, sy, sz, bClear * 0.92, sClear * 0.92, bh);
            if (d) {
              addWorldDeltaToRest(ia, pal, d, accum, hitFlag);
              addWorldDeltaToRest(ib, pal, d, accum, hitFlag);
              addWorldDeltaToRest(ic, pal, d, accum, hitFlag);
              nextV.add(ia); nextV.add(ib); nextV.add(ic);
              tHit = true; any = true;
            }
          }
          if (tHit) nextT.add(t);
        };
        if (activeT === null) { for (let t = tStart; t < tEnd; t++) checkT(t); }
        else { for (const t of activeT) checkT(t); }
      }
      if (!any) break;
      for (let v = vMin; v < vEnd; v++) {
        if (!hitFlag[v]) continue;
        const o = v * 3;
        pos[o] += accum[o]; pos[o + 1] += accum[o + 1]; pos[o + 2] += accum[o + 2];
        if (trackCapDelta && v < capVertCount) {
          capDelta[o] += accum[o]; capDelta[o + 1] += accum[o + 1]; capDelta[o + 2] += accum[o + 2];
        }
      }
      activeV = nextV; activeT = nextT;
    }
  };

  // Stage 1: clear cap shell vertices & triangles
  runClearance(capVertCount, 0, capTriCount, isHanging ? 6 : 5, bodyClear, shirtClear, true);

  // Sync duplicated UV seam column (iu=0 and iu=NU) and crown pole row (iv=0) so no crack can open
  if (meta && meta.NU && meta.NV) {
    const stride = meta.NU + 1;
    let px = 0, py = 0, pz = 0;
    for (let iu = 0; iu < meta.NU; iu++) { px += pos[iu * 3]; py += pos[iu * 3 + 1]; pz += pos[iu * 3 + 2]; }
    px /= meta.NU; py /= meta.NU; pz /= meta.NU;
    for (let iu = 0; iu <= meta.NU; iu++) { pos[iu * 3] = px; pos[iu * 3 + 1] = py; pos[iu * 3 + 2] = pz; }
    for (let iv = 1; iv <= meta.NV; iv++) {
      const a = (iv * stride) * 3, b = (iv * stride + meta.NU) * 3;
      for (let k = 0; k < 3; k++) { const m = 0.5 * (pos[a + k] + pos[b + k]); pos[a + k] = m; pos[b + k] = m; }
    }
  }

  // Stage 2: propagate cap delta to bound strand-card vertices (keeps strands gliding outside cap!)
  if (strandBind) {
    const { startV, bi: sbIdx, bw: sbW, count } = strandBind;
    for (let i = 0; i < count; i++) {
      const v = startV + i, o = v * 3;
      let dx = 0, dy = 0, dz = 0;
      for (let k = 0; k < 4; k++) {
        const w = sbW[i * 4 + k];
        if (w <= 0) continue;
        const co = sbIdx[i * 4 + k] * 3;
        dx += capDelta[co] * w; dy += capDelta[co + 1] * w; dz += capDelta[co + 2] * w;
      }
      pos[o] += dx; pos[o + 1] += dy; pos[o + 2] += dz;
    }
    // Stage 3: clear any strand card (e.g. overhanging tips/face-framing locks) directly against body & shirt
    runClearance(nv, capTriCount, idx.length / 3, isHanging ? 6 : 4, bodyClear + 0.0012, shirtClear + 0.0012, false);

    // Stage 4: ensure zero strand-card vertices/edges dip behind the cap shell (strict anti-scale guard on ALL styles)
    {
      const capTris = idx.subarray(0, capTriCount * 3);
      const capN = computeVertexNormals(pos, capTris);
      const cq = new TriMeshQuery(pos, capTris, 0.020, capN);
      // The dense swept cap has painted feathering and very short temple
      // cards. A 2 mm stand-off here would tent them visibly above the ear.
      const closeCrop = hair.params.style === 'swept-back';
      const minSep = closeCrop ? .00032 : isHanging ? .0026 : .0020;
      const margin = closeCrop ? .00022 : .0010;
      const edgeMargin = closeCrop ? .00020 : .0009;
      const outDir = (px, py, pz) => {
        let nx = cq.nxr, ny = cq.nyr, nz = cq.nzr;
        const rx = px - meta.mx, ry = isHanging ? Math.max(0, py - meta.headJoint[1]) : (py - (meta.my + 0.02)), rz = pz - meta.headJoint[2];
        if (nx * rx + ny * ry + nz * rz < 0) {
          const rl = Math.hypot(rx, ry, rz) || 1;
          nx = rx / rl; ny = ry / rl; nz = rz / rl;
        }
        return [nx, ny, nz];
      };
      const edgeSamples = [[0.5, 0.5, 0], [0, 0.5, 0.5], [0.5, 0, 0.5], [0.25, 0.75, 0], [0.75, 0.25, 0], [0, 0.25, 0.75], [0, 0.75, 0.25], [0.25, 0, 0.75], [0.75, 0, 0.25], [1 / 3, 1 / 3, 1 / 3]];
      for (let pass = 0; pass < 8; pass++) {
        let moved = false;
        for (let v = strandBind.startV; v < nv; v++) {
          const px = pos[v * 3], py = pos[v * 3 + 1], pz = pos[v * 3 + 2];
          if (!cq.closest(px, py, pz, 0.012)) continue;
          if (cq.sd >= minSep) continue;
          const [nx, ny, nz] = outDir(px, py, pz);
          const shift = Math.min(0.012, (minSep - cq.sd) + margin);
          pos[v * 3] += nx * shift; pos[v * 3 + 1] += ny * shift; pos[v * 3 + 2] += nz * shift;
          moved = true;
        }
        const nt = idx.length / 3;
        for (let t = capTriCount; t < nt; t++) {
          const ia = idx[t * 3], ib = idx[t * 3 + 1], ic = idx[t * 3 + 2];
          for (let si = 0; si < edgeSamples.length; si++) {
            const [wa, wb, wc] = edgeSamples[si];
            const sx = pos[ia * 3] * wa + pos[ib * 3] * wb + pos[ic * 3] * wc;
            const sy = pos[ia * 3 + 1] * wa + pos[ib * 3 + 1] * wb + pos[ic * 3 + 1] * wc;
            const sz = pos[ia * 3 + 2] * wa + pos[ib * 3 + 2] * wb + pos[ic * 3 + 2] * wc;
            if (cq.closest(sx, sy, sz, 0.008) && cq.sd < minSep * 0.85) {
              const [nx, ny, nz] = outDir(sx, sy, sz);
              const sh = Math.min(0.010, (minSep * 0.85 - cq.sd) + edgeMargin);
              for (const vi of [ia, ib, ic]) {
                pos[vi * 3] += nx * sh; pos[vi * 3 + 1] += ny * sh; pos[vi * 3 + 2] += nz * sh;
              }
              moved = true;
            }
          }
        }
        if (!moved) break;
      }
    }
    // Stage 5: quick safety re-check on strands against body & shirt in case Stage 4 moved a vertex near an edge
    if (isHanging) {
      runClearance(nv, capTriCount, idx.length / 3, 2, bodyClear + 0.0008, shirtClear + 0.0008, false);
    }
  }

  // Enforce K1 (builder T10) forehead guard on rest pose for front crown/hairline vertices
  if (hair.params.style === 'short-layered' || hair.params.style === 'buzz') {
    const fY = meta.my + 0.585 * meta.crownH;
    const fZ = meta.mz - 0.012;
    const fX = 0.88 * meta.ipd;
    const bq0 = poses[0].bq, bw0 = poses[0].bw;
    for (let v = 0; v < nv; v++) {
      const o = v * 3;
      if (pos[o + 2] > fZ && pos[o + 1] < fY && Math.abs(pos[o] - meta.mx) < fX) {
        pos[o + 1] = fY;
        if (bq0.closest(pos[o], pos[o + 1], pos[o + 2], 0.05) && (bw0.count(pos[o], pos[o + 1], pos[o + 2]) >= 1 || bq0.dist < 0.0028)) {
          let nx = bq0.nxr, ny = bq0.nyr, nz = bq0.nzr;
          const nl = Math.hypot(nx, ny, nz) || 1;
          pos[o] = bq0.cx + (nx / nl) * 0.0028; pos[o + 1] = bq0.cy + (ny / nl) * 0.0028; pos[o + 2] = bq0.cz + (nz / nl) * 0.0028;
        }
      }
    }
  }

  computeVertexNormals(pos, idx, hair.normals);
  if (hair.params.style === 'swept-back') {
    // A single smooth normal at the pole and across the cap's duplicated UV seam.
    const n = hair.normals, stride = meta.NU + 1;
    for (let i = 0; i < stride; i++) n.set([0, 1, 0], 3 * i);
    for (let j = 1; j <= meta.NV; j++) {
      const a = j * stride * 3, b = a + meta.NU * 3;
      const len = Math.hypot(n[a] + n[b], n[a+1] + n[b+1], n[a+2] + n[b+2]) || 1;
      for (let k = 0; k < 3; k++) n[a+k] = n[b+k] = (n[a+k] + n[b+k]) / len;
    }
    // Use the same four-point binding to carry the scalp's lighting onto
    // the fine cards. Pure face normals expose each narrow strip at grazing
    // angles, especially where the temple sweeps over the ear.
    if (strandBind) {
      const { bi, bw, count, startV } = strandBind;
      for (let i = 0; i < count; i++) {
        const p = 3 * (startV + i);
        for (let j = 0; j < 3; j++) {
          let scalp = 0;
          for (let k = 4 * i; k < 4 * i + 4; k++) scalp += bw[k] * n[3 * bi[k] + j];
          n[p+j] = .39 * n[p+j] + .61 * scalp;
        }
        const length = Math.hypot(n[p], n[p+1], n[p+2]) || 1;
        for (let j = 0; j < 3; j++) n[p+j] /= length;
      }
    }
  }
  void posedBody;
  return hair;
}

/**
 * Generate a complete procedural hair mesh from the current morphed body.
 * Returns null if hair is disabled (`params === null`), else:
 *   { params, positions, normals, colors, uv, index, groups, skinIndex, skinWeight, rootMask, stats, ... }.
 * `groups` partitions `index` for the 2 paired materials in src/hair_material.js:
 *   - materialIndex 0: 'hair-cap' (sculpted shell with feathered hairline/hem)
 *   - materialIndex 1: 'hair-strands' (broad layered alpha-masked strand cards, strictly outside cap)
 */
export function generateHair(data, body, rawParams = {}, precomputedNormals = null, obstacles = null) {
  const params = hairParams(rawParams);
  if (!params) return null;
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const P = body.positions, hTris = headTriangles(data);
  const lm = measureLandmarks(data, body);
  if (STUDIO_STYLES.includes(params.style)) {
    const hair = studioHair(P, hTris, params, lm);
    hair.stats.ms = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
    return hair;
  }
  const { hb, nb, sb2, mx, my, mz, ipd, crownH, headDepth, maxSideX, chinY, origin, earTopY, earAzMin, earAzMax, headJoint, neckJoint, spine2Joint, shoulderY } = lm;
  const style = params.style;
  const sweep = style === 'swept-back' ? sweptBack(lm, params) : null;
  const isBuzz = style === 'buzz';
  const isShort = style === 'short-layered';
  const isBob = style === 'bob';
  const isLong = style === 'long-straight';
  const isHanging = isBob || isLong;

  const cast = buildHeadRayCaster(P, hTris, origin);
  const bodyNormals = precomputedNormals || computeVertexNormals(P, data.bodyTris);
  const hQuery = new TriMeshQuery(P, hTris, 0.012, bodyNormals);
  const hBand = filterTrisAboveY(P, data.bodyTris, my - 0.14);
  const hWind = new WindingX(P, hBand);

  // Smooth C1 scalp hairline using dynamically measured ear azimuths (natural temple & close ear curve)
  const foreY = my + 0.595 * crownH;
  const templeY = my + 0.30 * crownH;
  const sideburnY = my + (isBuzz ? 0.05 : -0.02) * crownH;
  const earArchY = Math.min(my + 0.14 * crownH, earTopY + 0.002);
  const behindEarY = my - 0.24 * crownH;
  const napeY = my - (isBuzz ? 0.36 : 0.42) * crownH;
  const ea0 = Math.max(1.30, earAzMin - 0.01);
  const eaMid = 0.5 * (earAzMin + earAzMax);
  const ea1 = Math.min(1.98, earAzMax + 0.02);
  const knots = [
    [0.00, foreY],
    [0.52, foreY - 0.028 * crownH],
    [0.92, templeY],
    [ea0 - 0.08, sideburnY],
    [ea0 + 0.03, earArchY - 0.012 * crownH],
    [eaMid, earArchY],
    [ea1, earArchY - 0.04 * crownH],
    [ea1 + 0.18, behindEarY],
    [2.46, napeY],
    [Math.PI, napeY - 0.015 * crownH],
  ];
  // Strictly sort by azimuth in case of unusual ear extremes
  knots.sort((a, b) => a[0] - b[0]);

  const partAz = isShort ? 0.34 : (isBob ? 0.24 : (isLong ? 0.18 : 0.0));
  const hairlineElev = (az) => {
    if (sweep) return sweep.elevation(az);
    const a = Math.abs(az);
    let yTarget = knots[knots.length - 1][1];
    for (let i = 0; i < knots.length - 1; i++) {
      if (a <= knots[i + 1][0]) {
        const span = Math.max(1e-4, knots[i + 1][0] - knots[i][0]);
        const t = smoothstep(0, 1, (a - knots[i][0]) / span);
        yTarget = knots[i][1] * (1 - t) + knots[i + 1][1] * t;
        break;
      }
    }
    if (!isBuzz) yTarget += 0.018 * crownH * Math.exp(-Math.pow((az - partAz) / 0.26, 2));
    const dy = yTarget - origin[1];
    const rHoriz = Math.max(0.068, 0.48 * headDepth * (0.86 + 0.16 * Math.abs(Math.cos(a))));
    return Math.atan2(dy, rHoriz);
  };

  // Scalp ray cast at (az, v in [0..1])
  const sampleScalpRay = (az, v) => {
    const elRim = hairlineElev(az);
    const elTop = Math.PI * 0.494;
    const el = elTop + (elRim - elTop) * v;
    const ce = Math.cos(el), se = Math.sin(el);
    const dx = Math.sin(az) * ce, dy = se, dz = Math.cos(az) * ce;
    const hit = cast(dx, dy, dz);
    const t = hit ? hit.t : 0.092;
    const sx = hit ? hit.x : origin[0] + dx * t;
    const sy = hit ? hit.y : origin[1] + dy * t;
    const sz = hit ? hit.z : origin[2] + dz * t;
    let nx = hit ? hit.nx : dx, ny = hit ? hit.ny : dy, nz = hit ? hit.nz : dz;
    nx = 0.45 * nx + 0.55 * dx; ny = 0.45 * ny + 0.55 * dy; nz = 0.45 * nz + 0.55 * dz;
    const nl = Math.hypot(nx, ny, nz) || 1;
    return { s: [sx, sy, sz], n: [nx / nl, ny / nl, nz / nl], dir: [dx, dy, dz], t };
  };

  const volScale = 0.72 + 0.56 * params.volume;
  const lenScale = params.length;

  // Sculpted scalp offset (metres) above morphed skin
  const scalpOffset = (az, vs) => {
    if (sweep) return sweep.sculpt(az, vs).lift;
    const a = Math.abs(az);
    const crownW = 1 - smoothstep(0.04, 0.90, vs);
    const rimTaper = 1 - smoothstep(0.72, 1.0, vs);
    if (isBuzz) {
      const base = 0.0026 + 0.0022 * lenScale + 0.0014 * params.volume;
      return Math.max(0.0024, 0.0024 + (base - 0.0024) * (0.55 + 0.45 * crownW) * (0.45 + 0.55 * rimTaper));
    }
    const dPart = Math.abs(wrapAz(az - partAz));
    const partMask = Math.exp(-Math.pow(dPart / 0.14, 2)) * (1 - smoothstep(0.45, 0.85, vs)) * smoothstep(0.05, 0.20, vs);
    const puffMask = Math.exp(-Math.pow((dPart - 0.34) / 0.24, 2)) * (1 - smoothstep(0.55, 0.92, vs)) * smoothstep(0.05, 0.25, vs);
    const partSign = wrapAz(az - partAz) >= 0 ? 1 : -1;
    // Gentle macro combed wave flutes so the shell never reads as a smooth plastic dome
    const wave = 0.0012 * Math.sin(az * 16 + vs * 4.2 * partSign) * Math.sin(vs * Math.PI);
    if (isShort) {
      // Keep crown cap <= 7.8 mm at default volume so strand roots sit strictly outside cap AND <= 12 mm from scalp (D1, builder T11)
      const topVol = (0.0044 + 0.0014 * lenScale) * crownW * volScale;
      const sideVol = (0.0016 + 0.0014 * smoothstep(1.2, 2.8, a)) * rimTaper * volScale;
      const earHug = 1 - 0.45 * Math.exp(-Math.pow((a - eaMid) / 0.24, 2)) * smoothstep(0.55, 1.0, vs);
      const raw = (0.0025 + topVol + sideVol + 0.0014 * puffMask - 0.0012 * partMask + wave) * earHug;
      return Math.max(0.0025, Math.min(0.0078 * (0.85 + 0.30 * params.volume), raw));
    }
    // Hanging styles (bob / long-straight): lush, naturally rounded crown volume (no boxy corners)
    const topVol = (isBob ? 0.0135 : 0.0125) * crownW * volScale;
    const sideVol = (isBob ? 0.0095 : 0.0085) * (0.45 + 0.55 * smoothstep(0.40, 1.0, a)) * Math.sin(vs * Math.PI * 0.72) * volScale;
    return Math.max(0.0032, 0.0032 + topVol + sideVol + 0.0036 * puffMask - 0.0022 * partMask + wave * 1.1);
  };

  // ---- Build Cap / Shell Grid (NU columns + 1 duplicated UV seam column, NV+1 rows) ----
  const NU = sweep ? 144 : 72;
  const NV = sweep ? 36 : isBuzz ? 16 : (isShort ? 20 : (isBob ? 26 : 32));
  const vSplit = isBob ? 0.44 : (isLong ? 0.40 : 1.0);
  const gridP = Array.from({ length: NV + 1 }, () => new Array(NU));
  const gridN = Array.from({ length: NV + 1 }, () => new Array(NU));
  const gridScalpD = Array.from({ length: NV + 1 }, () => new Float32Array(NU));
  const gridAz = Array.from({ length: NV + 1 }, () => new Float32Array(NU));

  // First sample raw scalp points along the NU azimuths and v rows
  const earClearR = maxSideX + 0.011 + 0.009 * params.volume;
  const bobHemBaseY = chinY + 0.024 - 0.060 * lenScale;
  const longHemBaseY = shoulderY - 0.055 - 0.140 * lenScale;

  // Dynamic outer-radius envelope for long-straight over the morphed upper torso/back (+ shirt if available),
  // so broad muscular bodies (e.g. male +1/+1/+1) start smoothly outside the back with zero deep penetration.
  const NY_ENV = 20, NA_ENV = 24;
  const backEnv = isLong ? new Float32Array(NY_ENV * NA_ENV) : null;
  const envY0 = longHemBaseY - 0.04, envY1 = headJoint[1] + 0.02;
  const envCenterZ = (y) => origin[2] + (neckJoint[2] - 0.018 - origin[2]) * smoothstep(headJoint[1], shoulderY - 0.08, y);
  if (isLong) {
    const addPts = (arr, pad) => {
      if (!arr) return;
      for (let i = 0; i < arr.length; i += 3) {
        const x = arr[i], y = arr[i + 1], z = arr[i + 2];
        if (y < envY0 || y > envY1) continue;
        const cz = envCenterZ(y);
        const dx = x - mx, dz = z - cz;
        const a = Math.abs(Math.atan2(dx, dz));
        if (a < 1.1) continue;
        const r = Math.hypot(dx, dz) + pad;
        const iy = Math.max(0, Math.min(NY_ENV - 1, Math.floor(((y - envY0) / (envY1 - envY0)) * NY_ENV)));
        const ia = Math.max(0, Math.min(NA_ENV - 1, Math.floor(((a - 1.1) / (Math.PI - 1.1)) * NA_ENV)));
        for (let dy = -1; dy <= 1; dy++) for (let da = -1; da <= 1; da++) {
          const jy = iy + dy, ja = ia + da;
          if (jy >= 0 && jy < NY_ENV && ja >= 0 && ja < NA_ENV) {
            const k = jy * NA_ENV + ja;
            if (r > backEnv[k]) backEnv[k] = r;
          }
        }
      }
    };
    addPts(P.subarray(0, data.bodyVertexCount * 3), 0.024);
    if (obstacles && obstacles.shirt && obstacles.shirt.positions) addPts(obstacles.shirt.positions, 0.026);
    // Monotonic downward fill only lightly (so hair drapes smoothly over the upper-back shoulder crest instead of diving into the lower back hollow)
    for (let ia = 0; ia < NA_ENV; ia++) {
      for (let iy = NY_ENV - 2; iy >= 0; iy--) {
        const k = iy * NA_ENV + ia, ku = (iy + 1) * NA_ENV + ia;
        if (backEnv[k] < backEnv[ku] - 0.006) backEnv[k] = backEnv[ku] - 0.006;
      }
    }
  }
  const sampleBackEnv = (y, absAz) => {
    if (!backEnv || absAz < 1.1) return 0;
    const fy = Math.max(0, Math.min(NY_ENV - 1.001, ((y - envY0) / (envY1 - envY0)) * (NY_ENV - 1)));
    const fa = Math.max(0, Math.min(NA_ENV - 1.001, ((absAz - 1.1) / (Math.PI - 1.1)) * (NA_ENV - 1)));
    const iy = Math.floor(fy), ia = Math.floor(fa), ty = fy - iy, ta = fa - ia;
    const r00 = backEnv[iy * NA_ENV + ia], r10 = backEnv[iy * NA_ENV + ia + 1];
    const r01 = backEnv[(iy + 1) * NA_ENV + ia], r11 = backEnv[(iy + 1) * NA_ENV + ia + 1];
    return (r00 * (1 - ta) + r10 * ta) * (1 - ty) + (r01 * (1 - ta) + r11 * ta) * ty;
  };

  for (let iu = 0; iu < NU; iu++) {
    const az0 = -Math.PI + (2 * Math.PI * iu) / NU;
    const a0 = Math.abs(az0);
    const sgn = az0 >= 0 ? 1 : -1;
    // For hanging styles, determine the equator transition point P0 at the scalp rim
    let rimPt = null, rimN = null, rimScalpD = 0.004;
    if (isHanging) {
      // At sides & back, transition off the scalp slightly above the ear/occiput hairline so the curtain drapes smoothly over the ears
      const vsEnd = 0.72 + 0.28 * (1 - smoothstep(0.55, 1.05, a0));
      const sr = sampleScalpRay(az0, vsEnd);
      rimScalpD = scalpOffset(az0, vsEnd) + 0.006 * smoothstep(0.60, 1.15, a0) * volScale;
      rimPt = [sr.s[0] + sr.n[0] * rimScalpD, sr.s[1] + sr.n[1] * rimScalpD, sr.s[2] + sr.n[2] * rimScalpD];
      rimN = sr.n;
      // Push outward past ear pinna width on the sides
      const rNow = Math.hypot(rimPt[0] - mx, rimPt[2] - origin[2]);
      const sideW = Math.sin(Math.min(Math.PI, a0));
      const minR = (earClearR * 0.96) * sideW + (headDepth * 0.56) * (1 - sideW);
      if (a0 > 0.78 && rNow < minR) {
        const sc = minR / (rNow || 1);
        const blend = smoothstep(0.78, 1.18, a0);
        rimPt[0] = mx + (rimPt[0] - mx) * (1 + (sc - 1) * blend);
        rimPt[2] = origin[2] + (rimPt[2] - origin[2]) * (1 + (sc - 1) * blend);
      }
    }

    for (let iv = 0; iv <= NV; iv++) {
      const v = iv / NV;
      if (!isHanging || v <= vSplit) {
        const vs = isHanging ? (v / vSplit) * (0.72 + 0.28 * (1 - smoothstep(0.55, 1.05, a0)))
          : sweep ? sweep.rowAt(az0, v) : v;
        const sr = sampleScalpRay(az0, Math.max(0.002, vs));
        let off = scalpOffset(az0, vs);
        if (isHanging) off += 0.006 * smoothstep(0.60, 1.15, a0) * smoothstep(0.50, 1.0, v / vSplit) * volScale;
        const direction = sweep ? sr.dir : sr.n;
        const p = [sr.s[0] + direction[0] * off, sr.s[1] + direction[1] * off, sr.s[2] + direction[2] * off];
        if (isHanging && a0 > 0.78 && v / vSplit > 0.50) {
          const rNow = Math.hypot(p[0] - mx, p[2] - origin[2]);
          const sideW = Math.sin(Math.min(Math.PI, a0));
          const minR = (earClearR * 0.96) * sideW + (headDepth * 0.56) * (1 - sideW);
          if (rNow < minR) {
            const sc = minR / (rNow || 1);
            const blend = smoothstep(0.78, 1.18, a0) * smoothstep(0.50, 1.0, v / vSplit);
            p[0] = mx + (p[0] - mx) * (1 + (sc - 1) * blend);
            p[2] = origin[2] + (p[2] - origin[2]) * (1 + (sc - 1) * blend);
          }
        }
        // Subtle back-nape extension for short-layered driven by params.length (tucks gently inward toward neck)
        if (isShort && a0 > 1.85 && v > 0.80) {
          const ext = (v - 0.80) / 0.20;
          const backW = smoothstep(1.85, 2.40, a0);
          p[1] -= ext * backW * (0.004 + 0.018 * lenScale);
          p[2] += ext * backW * 0.004;
        }
        gridP[iv][iu] = p;
        gridN[iv][iu] = sr.n.slice();
        gridScalpD[iv][iu] = Math.hypot(p[0] - sr.s[0], p[1] - sr.s[1], p[2] - sr.s[2]);
        gridAz[iv][iu] = az0;
      } else {
        // Hanging curtain drape for bob / long-straight (td in (0..1])
        const td = (v - vSplit) / (1 - vSplit);
        // Smooth face-opening ramp: gentle wide curve across temples avoids sharp corner creases on hanging cards
        const drapeMask = smoothstep(isBob ? 0.50 : 0.48, isBob ? 1.14 : 1.22, a0);
        const r0 = Math.hypot(rimPt[0] - mx, rimPt[2] - origin[2]);
        const y0 = rimPt[1];
        if (isBob) {
          // Softly graduated bob hem: slightly shorter framing front cheeks, full around jaw & nape
          const hemY = bobHemBaseY + 0.016 * (1 - smoothstep(1.0, 2.0, a0));
          const drop = Math.max(0.006, (y0 - hemY)) * drapeMask + 0.004 * (1 - drapeMask);
          const y = y0 - drop * Math.pow(td, 0.94);
          // Sweep sides slightly backward/outward off cheekbones; round swell over ears; soft inward tuck at chin/tips
          const az = az0 + sgn * 0.16 * Math.sin(td * Math.PI * 0.7) * smoothstep(0.62, 1.25, a0) * (1 - smoothstep(1.6, 2.5, a0));
          const swell = (0.011 + 0.010 * params.volume) * Math.sin(td * Math.PI * 0.78) * drapeMask;
          const tuck = -(0.012 + 0.004 * params.volume) * smoothstep(0.58, 1.0, td) * drapeMask;
          const r = r0 + swell + tuck;
          const p = [mx + Math.sin(az) * r, y, origin[2] + Math.cos(az) * r];
          // Tiny forehead fade offset for |az| < 0.56 so triangles stay non-degenerate along forehead
          if (drapeMask < 0.05) { p[0] = rimPt[0]; p[1] = y0 - 0.005 * td; p[2] = rimPt[2] + 0.0005 * td; }
          const nx = Math.sin(az), nz = Math.cos(az);
          gridP[iv][iu] = p;
          gridN[iv][iu] = [nx, 0.10 * (1 - td), nz];
          gridScalpD[iv][iu] = rimScalpD + Math.max(0, swell);
          gridAz[iv][iu] = az;
        } else {
          // long-straight: strictly monotonic azimuth remap (NO folding at |az|=1.98!) gathering sleekly
          // behind the shoulders & inside the swinging upper arms, riding cleanly over the dynamic back envelope.
          const backU = smoothstep(1.35, Math.PI, a0);
          const hemY = longHemBaseY + 0.045 * (1 - backU);
          const drop = Math.max(0.008, (y0 - hemY)) * drapeMask + 0.005 * (1 - drapeMask);
          const y = y0 - drop * td;
          const remapped = 2.02 + (Math.max(0, a0 - 0.62) / (Math.PI - 0.62)) * (Math.PI - 2.02);
          const gatherT = smoothstep(0.08, 0.56, td) * drapeMask;
          const targetAbsAz = a0 + (remapped - a0) * gatherT;
          const az = sgn * targetAbsAz;
          const cz = envCenterZ(y);
          // Smooth swell over ears/cheeks, then follow the morphed upper-back/shirt envelope cleanly
          const swell = (0.010 + 0.010 * params.volume) * Math.sin(td * Math.PI * 0.68) * drapeMask;
          let r = r0 + swell;
          const envR = sampleBackEnv(y, targetAbsAz);
          if (envR > r && drapeMask > 0.05) r = r + (envR - r) * smoothstep(0.10, 0.35, td) * drapeMask;
          const wave = 0.0018 * Math.sin(td * Math.PI * 2.5 + az0 * 2.0) * drapeMask;
          const p = [mx + Math.sin(az) * (r + wave), y, cz + Math.cos(az) * (r + wave)];
          if (drapeMask < 0.05) { p[0] = rimPt[0]; p[1] = y0 - 0.006 * td; p[2] = rimPt[2] + 0.0005 * td; }
          gridP[iv][iu] = p;
          gridN[iv][iu] = [Math.sin(az), 0.08 * (1 - td), Math.cos(az)];
          gridScalpD[iv][iu] = rimScalpD + 0.010;
          gridAz[iv][iu] = az;
        }
        void rimN;
      }
    }
  }

  // Smooth tangential Laplacian relaxation on cap grid (4 passes on hanging styles for soft rounded crown & drape, 2 on short/buzz)
  const smoothPasses = isHanging ? 5 : 2;
  for (let pass = 0; pass < smoothPasses; pass++) {
    const snap = gridP.map((row) => row.map((p) => p.slice()));
    for (let iv = 1; iv <= NV; iv++) {
      const iv0 = Math.max(1, iv - 1), iv1 = Math.min(NV, iv + 1);
      for (let iu = 0; iu < NU; iu++) {
        const im = (iu + NU - 1) % NU, ip = (iu + 1) % NU;
        const c = snap[iv][iu], l = snap[iv][im], r = snap[iv][ip], u = snap[iv0][iu], d = snap[iv1][iu];
        const w = iv === NV ? 0.30 : (isHanging ? 0.44 : 0.36);
        for (let k = 0; k < 3; k++) gridP[iv][iu][k] = c[k] * (1 - w) + (0.28 * l[k] + 0.28 * r[k] + 0.22 * u[k] + 0.22 * d[k]) * w;
      }
    }
  }

  // Keep the brushed-back rim close to the temples where the hair tapers.
  const scalpClear = sweep ? .0009 : .0025;
  // Quick head-skin push on the scalp portion so sampleCap starts strictly outside the skull
  for (let iv = 0; iv <= NV; iv++) {
    const v = iv / NV;
    if (isHanging && v > vSplit) continue;
    for (let iu = 0; iu < NU; iu++) {
      const p = gridP[iv][iu];
      if (hQuery.closest(p[0], p[1], p[2], 0.04)) {
        const inside = hWind.count(p[0], p[1], p[2]) >= 1;
        if (inside || hQuery.dist < scalpClear) {
          let nx = hQuery.nxr, ny = hQuery.nyr, nz = hQuery.nzr;
          const rx = p[0] - origin[0], ry = p[1] - origin[1], rz = p[2] - origin[2];
          if (nx * rx + ny * ry + nz * rz < 0) { nx = rx; ny = ry; nz = rz; }
          const nl = Math.hypot(nx, ny, nz) || 1;
          const offset = sweep ? .001 : .0026;
          p[0] = hQuery.cx + (nx / nl) * offset; p[1] = hQuery.cy + (ny / nl) * offset; p[2] = hQuery.cz + (nz / nl) * offset;
          gridScalpD[iv][iu] = offset;
        }
      }
    }
  }

  // Snap crown pole ring (iv=0) to exact centroid so the apex is strictly watertight
  {
    let px = 0, py = 0, pz = 0;
    for (let iu = 0; iu < NU; iu++) { px += gridP[0][iu][0]; py += gridP[0][iu][1]; pz += gridP[0][iu][2]; }
    px /= NU; py /= NU; pz /= NU;
    for (let iu = 0; iu < NU; iu++) { gridP[0][iu][0] = px; gridP[0][iu][1] = py; gridP[0][iu][2] = pz; }
  }

  // Recompute smooth analytical cap normals from grid finite differences
  for (let iv = 0; iv <= NV; iv++) {
    for (let iu = 0; iu < NU; iu++) {
      if (iv === 0) { gridN[iv][iu] = [0, 1, 0]; continue; }
      const pL = gridP[iv][(iu + NU - 1) % NU], pR = gridP[iv][(iu + 1) % NU];
      const pU = gridP[iv - 1][iu], pD = gridP[Math.min(NV, iv + 1)][iu];
      const ux = pR[0] - pL[0], uy = pR[1] - pL[1], uz = pR[2] - pL[2];
      const vx = pD[0] - pU[0], vy = pD[1] - pU[1], vz = pD[2] - pU[2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const p = gridP[iv][iu];
      const rx = p[0] - origin[0], ry = p[1] - (isHanging ? Math.min(origin[1], p[1]) : origin[1]), rz = p[2] - origin[2];
      if (nx * rx + ny * ry + nz * rz < 0) { nx = -nx; ny = -ny; nz = -nz; }
      const nl = Math.hypot(nx, ny, nz) || 1;
      gridN[iv][iu] = [nx / nl, ny / nl, nz / nl];
    }
  }

  // Emit cap vertices (with duplicated seam column iu = NU so UV u never interpolates backward!)
  const pos = [], uvs = [], cols = [], idx = [], rootMask = [], backHint = [];
  const pushV = (p, u, v, cr, cg, cb, isRoot, isBack) => {
    const id = pos.length / 3;
    pos.push(p[0], p[1], p[2]);
    uvs.push(u, v);
    cols.push(cr, cg, cb);
    rootMask.push(isRoot ? 1 : 0);
    backHint.push(isBack ? 1 : 0);
    return id;
  };

  const uRepeat = isBuzz ? 16 : (isShort ? 9 : 8);
  // Precompute arc-length-normalised UV v per column on hanging styles so the front hairline band never squishes
  const colV = Array.from({ length: NU }, () => new Float32Array(NV + 1));
  for (let iu = 0; iu < NU; iu++) {
    let acc = 0; colV[iu][0] = 0;
    for (let iv = 1; iv <= NV; iv++) {
      const a = gridP[iv - 1][iu], b = gridP[iv][iu];
      acc += Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      colV[iu][iv] = acc;
    }
    const inv = acc > 1e-5 ? 1 / acc : 1 / NV;
    for (let iv = 0; iv <= NV; iv++) colV[iu][iv] *= inv;
  }
  const capId = Array.from({ length: NV + 1 }, () => new Int32Array(NU + 1));
  for (let iv = 0; iv <= NV; iv++) {
    const v = iv / NV;
    const baseShade = isBuzz ? (0.90 + 0.10 * Math.sin(v * Math.PI * 0.85)) : (0.86 + 0.14 * Math.sin(v * Math.PI * 0.82));
    for (let iu = 0; iu <= NU; iu++) {
      const iuW = iu % NU;
      const az0 = -Math.PI + (2 * Math.PI * iuW) / NU;
      const a0 = Math.abs(az0);
      // Mark scalp-attached hairline rim only (exclude free-hanging short nape extension tips)
      const isRim = !isHanging && iv === NV - 1 && (isBuzz || a0 < 1.90);
      const dPart = Math.abs(wrapAz(az0 - partAz));
      // Softly darken parting line on top of head for natural depth
      const partAo = isBuzz ? 1.0 : (1.0 - 0.18 * Math.exp(-Math.pow(dPart / 0.10, 2)) * (1 - smoothstep(0.28, 0.68, v)));
      const tipAo = isHanging ? (0.94 + 0.08 * smoothstep(0.25, 0.75, v) - 0.06 * smoothstep(0.84, 1.0, v)) : 1.0;
      const lock = sweep?.sculpt(az0, sweep.rowAt(az0, v));
      const s = lock ? lock.shade : baseShade * partAo * tipAo;
      const isBack = isHanging && Math.abs(gridAz[iv][iuW]) > 1.40 && v > vSplit * 0.85;
      const u = lock ? lock.u : (iu / NU) * uRepeat + (isBuzz ? 0 : 0.10 * Math.sin(v * Math.PI * 2.0));
      const vUv = sweep ? v * .98 : isHanging ? colV[iuW][iv] : v;
      // A cooler temple plane between the warm dark locks. The underlying
      // user-selected colour remains the material's linear colour factor.
      const ash = lock ? lock.ash : 0;
      capId[iv][iu] = pushV(gridP[iv][iuW], u, vUv,
        s * (1 + .26 * ash), s * (.985 + .71 * ash), s * (.97 + 1.42 * ash), isRim, isBack);
    }
  }
  for (let iv = 0; iv < NV; iv++) {
    for (let iu = 0; iu < NU; iu++) {
      const a = capId[iv][iu], b = capId[iv + 1][iu], c = capId[iv + 1][iu + 1], d = capId[iv][iu + 1];
      idx.push(a, b, c);
      if (!sweep || iv !== 0) idx.push(a, c, d);
    }
  }
  const capVertCount = pos.length / 3;
  const capIndexCount = idx.length;

  // Bilinear sampler over the exact cap grid (also returns 4 vertex indices + weights for strand binding!)
  const sampleCap = (az, vRaw) => {
    const a = wrapAz(az);
    const v = Math.max(0.008, Math.min(0.999, vRaw));
    const fu = ((a + Math.PI) / (2 * Math.PI)) * NU;
    const iu0 = ((Math.floor(fu) % NU) + NU) % NU, iu1 = (iu0 + 1) % NU, tu = fu - Math.floor(fu);
    const fv = v * NV;
    const iv0 = Math.max(0, Math.min(NV - 1, Math.floor(fv))), iv1 = iv0 + 1, tv = fv - iv0;
    const w00 = (1 - tu) * (1 - tv), w10 = tu * (1 - tv), w01 = (1 - tu) * tv, w11 = tu * tv;
    const p00 = gridP[iv0][iu0], p10 = gridP[iv0][iu1], p01 = gridP[iv1][iu0], p11 = gridP[iv1][iu1];
    const n00 = gridN[iv0][iu0], n10 = gridN[iv0][iu1], n01 = gridN[iv1][iu0], n11 = gridN[iv1][iu1];
    const p = [
      p00[0] * w00 + p10[0] * w10 + p01[0] * w01 + p11[0] * w11,
      p00[1] * w00 + p10[1] * w10 + p01[1] * w01 + p11[1] * w11,
      p00[2] * w00 + p10[2] * w10 + p01[2] * w01 + p11[2] * w11,
    ];
    let nx = n00[0] * w00 + n10[0] * w10 + n01[0] * w01 + n11[0] * w11;
    let ny = n00[1] * w00 + n10[1] * w10 + n01[1] * w01 + n11[1] * w11;
    let nz = n00[2] * w00 + n10[2] * w10 + n01[2] * w01 + n11[2] * w11;
    const nl = Math.hypot(nx, ny, nz) || 1;
    const scalpD = gridScalpD[iv0][iu0] * w00 + gridScalpD[iv0][iu1] * w10 + gridScalpD[iv1][iu0] * w01 + gridScalpD[iv1][iu1] * w11;
    const azG = gridAz[iv0][iu0] * w00 + gridAz[iv0][iu1] * w10 + gridAz[iv1][iu0] * w01 + gridAz[iv1][iu1] * w11;
    return {
      p, n: [nx / nl, ny / nl, nz / nl], scalpD, azG,
      ids: [capId[iv0][iu0], capId[iv0][iu1], capId[iv1][iu0], capId[iv1][iu1]],
      ws: [w00, w10, w01, w11],
    };
  };

  // ---- Build Broad, Curved, Surface-Conforming Alpha-Masked Strand Cards (materialIndex 1) ----
  // Every vertex of every card is sampled directly on sampleCap and lifted strictly outward (+2.0..+6.5 mm),
  // using NC=5 columns across card width so even 34 mm cards hug the curved cap with ZERO scale crossings.
  const strandStartV = pos.length / 3;
  const sbIdxArr = [], sbWArr = [];
  const addStrandCard = (azList, vList, halfW, minLift, archLift, tipLift, tone, warm, overDrop = 0, clampRoot11 = false) => {
    const SEGS = azList.length - 1;
    const NC = isHanging ? 5 : 4;
    const rows = [];
    for (let s = 0; s <= SEGS; s++) {
      const f = s / SEGS;
      const azC = azList[s], vC = vList[s];
      const sc = sampleCap(azC, vC);
      const prev = sampleCap(azList[Math.max(0, s - 1)], vList[Math.max(0, s - 1)]);
      const next = sampleCap(azList[Math.min(SEGS, s + 1)], vList[Math.min(SEGS, s + 1)]);
      let tx = next.p[0] - prev.p[0], ty = next.p[1] - prev.p[1], tz = next.p[2] - prev.p[2];
      const tl = Math.hypot(tx, ty, tz) || 1;
      tx /= tl; ty /= tl; tz /= tl;
      // Tangent-space lateral azimuth/v step size converted from metres to parameter delta
      const dAzEps = 0.03, dVEps = 0.02;
      const pAz = sampleCap(azC + dAzEps, vC).p;
      const pV = sampleCap(azC, Math.min(0.999, vC + dVEps)).p;
      const mPerAz = Math.max(0.018, Math.hypot(pAz[0] - sc.p[0], pAz[1] - sc.p[1], pAz[2] - sc.p[2]) / dAzEps);
      const mPerV = Math.max(0.018, Math.hypot(pV[0] - sc.p[0], pV[1] - sc.p[1], pV[2] - sc.p[2]) / dVEps);
      const dAzC = wrapAz(azList[Math.min(SEGS, s + 1)] - azList[Math.max(0, s - 1)]) * mPerAz;
      const dVC = (vList[Math.min(SEGS, s + 1)] - vList[Math.max(0, s - 1)]) * mPerV;
      const dl = Math.hypot(dAzC, dVC) || 1;
      // Perpendicular unit vector in metric cap coordinates
      const bAzM = -dVC / dl, bVM = dAzC / dl;

      const wFac = f < 0.22 ? (0.78 + 0.22 * (f / 0.22)) : (1.0 - 0.16 * smoothstep(0.65, 1.0, f));
      const hw = halfW * wFac;
      const liftBase = minLift + archLift * Math.sin(Math.pow(f, 0.80) * Math.PI * 0.88) + tipLift * smoothstep(0.60, 1.0, f);
      const isRoot = s === 0 && clampRoot11;
      const rootAo = 0.86 + 0.18 * Math.pow(f, 0.55);
      const row = [];
      for (let ic = 0; ic < NC; ic++) {
        const cf = ic / (NC - 1); // 0..1 UV u
        const cs = cf * 2 - 1;    // -1..+1
        const lat = cs * hw;
        const azS = azC + (bAzM * lat) / mPerAz;
        const vS = Math.max(0.012, Math.min(0.996, vC + (bVM * lat) / mPerV));
        const sp = sampleCap(azS, vS);
        const camber = 0.0010 * (1 - cs * cs);
        let off = liftBase + camber;
        // Keep ear-adjacent short cards snug while still strictly >= 1.8 mm outside the cap
        if (isShort && Math.abs(wrapAz(azS)) > ea0 - 0.1 && Math.abs(wrapAz(azS)) < ea1 + 0.1 && vS > 0.72) {
          off = Math.min(off, minLift + 0.0008 + camber * 0.5);
        }
        if (isRoot) off = Math.min(off, Math.max(0.0018, 0.0098 - sp.scalpD));
        const p = [sp.p[0] + sp.n[0] * off, sp.p[1] + sp.n[1] * off, sp.p[2] + sp.n[2] * off];
        if (overDrop > 0 && f > 0.78) {
          const et = (f - 0.78) / 0.22;
          // Follow downward + gently outward normal so overhanging tips flare softly past inward-tucked bob hem
          p[0] += sp.n[0] * et * overDrop * 0.28;
          p[1] -= et * overDrop;
          p[2] += sp.n[2] * et * overDrop * 0.28;
        }
        const cr = tone * rootAo * warm, cg = tone * rootAo, cb = tone * rootAo * (2 - warm);
        const isBack = isHanging && Math.abs(sp.azG) > 1.45 && vS > vSplit * 0.85;
        row.push(pushV(p, cf, f, cr, cg, cb, isRoot, isBack));
        for (let k = 0; k < 4; k++) { sbIdxArr.push(sp.ids[k]); sbWArr.push(sp.ws[k]); }
      }
      rows.push(row);
    }
    for (let s = 0; s < SEGS; s++) {
      const r0 = rows[s], r1 = rows[s + 1];
      for (let ic = 0; ic < NC - 1; ic++) {
        idx.push(r0[ic], r1[ic], r1[ic + 1], r0[ic], r1[ic + 1], r0[ic + 1]);
      }
    }
  };

  if (sweep) {
    sweep.locks(sampleCap, pushV, idx, sbIdxArr, sbWArr);
  } else if (isShort) {
    const rand = mulberry32(740301);
    const flow = (az, v) => {
      const a = Math.abs(az);
      const sideOfPart = wrapAz(az - partAz);
      const ps = sideOfPart >= 0 ? 1 : -1;
      let dAz, dV;
      if (v < 0.36) { dAz = ps * 0.52; dV = 0.85; }
      else if (a < 0.76) { dAz = ps * 0.90; dV = Math.max(0.08, 0.24 * (0.94 - v)); }
      else if (a < 2.05) { dAz = (az >= 0 ? 1 : -1) * 0.56; dV = 0.82; }
      else { dAz = (az > 0 ? 0.06 : -0.06) * (Math.PI - a); dV = 0.99; }
      const l = Math.hypot(dAz, dV) || 1;
      return [dAz / l, dV / l];
    };
    // 3 dense overlapping layers hugging the crown closely (1.8-4.4 mm above cap -> lush texture, ZERO sky slits, ZERO scales!)
    const layers = [
      { v0: 0.06, v1: 0.14, count: 30, vLen: 0.58 + 0.16 * lenScale, hw: 0.0170, minL: 0.0018, archL: 0.0022 * volScale, tipL: 0.0005 },
      { v0: 0.24, v1: 0.36, count: 36, vLen: 0.48 + 0.16 * lenScale, hw: 0.0155, minL: 0.0022, archL: 0.0024 * volScale, tipL: 0.0006 },
      { v0: 0.46, v1: 0.60, count: 38, vLen: 0.36 + 0.12 * lenScale, hw: 0.0140, minL: 0.0018, archL: 0.0018 * volScale, tipL: 0.0004 },
    ];
    for (const lay of layers) {
      for (let i = 0; i < lay.count; i++) {
        const az0 = -Math.PI + (2 * Math.PI * (i + 0.2 + 0.6 * rand())) / lay.count;
        const v0 = lay.v0 + (lay.v1 - lay.v0) * rand();
        const SEGS = 9;
        const azL = [], vL = [];
        let az = az0, v = v0;
        const step = (lay.vLen * (0.88 + 0.24 * rand())) / SEGS;
        const waveP = rand() * Math.PI * 2;
        for (let s = 0; s <= SEGS; s++) {
          azL.push(az); vL.push(v);
          const [dAz, dV] = flow(az, v);
          az = wrapAz(az + dAz * step * 0.95 + Math.sin(s * 0.7 + waveP) * 0.025);
          const vMax = Math.abs(az) < 0.72 ? 0.91 : (Math.abs(az) > ea0 && Math.abs(az) < ea1 ? 0.90 : 0.96);
          v = Math.min(vMax, v + dV * step);
        }
        // Only add card if it actually covers meaningful arc
        if (vL[SEGS] - vL[0] < 0.06 && Math.abs(wrapAz(azL[SEGS] - azL[0])) < 0.12) continue;
        const tone = 0.88 + 0.26 * rand(), warm = 0.97 + 0.06 * rand();
        const over = Math.abs(azL[SEGS]) > 2.0 ? (0.003 + 0.008 * lenScale) : 0;
        addStrandCard(azL, vL, lay.hw * (0.9 + 0.2 * rand()), lay.minL, lay.archL, lay.tipL, tone, warm, over, true);
      }
    }
    // 18 soft delicate side-swept fringe wisps softening the entire forehead & temple hairline (strictly above the K1 forehead patch)
    for (let i = 0; i < 18; i++) {
      const f = (i + 0.5) / 18;
      const az0 = -1.15 + 2.30 * f;
      const ps = wrapAz(az0 - partAz) >= 0 ? 1 : -1;
      const SEGS = 8, azL = [], vL = [];
      const v0 = 0.54 + 0.18 * (i % 2);
      for (let s = 0; s <= SEGS; s++) {
        const t = s / SEGS;
        azL.push(wrapAz(az0 + ps * t * 0.36));
        vL.push(Math.min(0.95, v0 + t * (0.94 - v0)));
      }
      addStrandCard(azL, vL, 0.0125, 0.0018, 0.0014 * volScale, 0.0004, 0.94 + 0.16 * rand(), 0.99, 0, true);
    }
  } else if (isHanging) {
    const rand = mulberry32(isBob ? 740401 : 740501);
    const layers = isBob
      ? [
        { v0: 0.09, count: 28, hw: 0.0185, minL: 0.0034, archL: 0.0038 * volScale, tipL: 0.0020, vEndMin: 0.88, vEndMax: 0.995, over: 0.012 },
        { v0: 0.24, count: 32, hw: 0.0170, minL: 0.0046, archL: 0.0042 * volScale, tipL: 0.0026, vEndMin: 0.82, vEndMax: 0.990, over: 0.014 },
        { v0: 0.44, count: 28, hw: 0.0155, minL: 0.0058, archL: 0.0036 * volScale, tipL: 0.0030, vEndMin: 0.90, vEndMax: 0.995, over: 0.016 },
      ]
      : [
        { v0: 0.09, count: 28, hw: 0.0205, minL: 0.0036, archL: 0.0040 * volScale, tipL: 0.0022, vEndMin: 0.90, vEndMax: 0.995, over: 0.016 },
        { v0: 0.24, count: 32, hw: 0.0190, minL: 0.0050, archL: 0.0044 * volScale, tipL: 0.0028, vEndMin: 0.84, vEndMax: 0.992, over: 0.018 },
        { v0: 0.48, count: 28, hw: 0.0175, minL: 0.0062, archL: 0.0040 * volScale, tipL: 0.0032, vEndMin: 0.90, vEndMax: 0.995, over: 0.020 },
      ];
    const SEGS = isBob ? 12 : 15;
    for (const lay of layers) {
      for (let i = 0; i < lay.count; i++) {
        // Place cards across the draping sides & back (skip center forehead |az| < 0.48 where hair is open)
        const u = (i + 0.15 + 0.70 * rand()) / lay.count;
        const side = u < 0.5 ? -1 : 1;
        const fSide = u < 0.5 ? (u * 2) : ((u - 0.5) * 2);
        const az0 = side * (0.52 + (Math.PI - 0.52) * fSide);
        const a0 = Math.abs(az0);
        const isFaceFrame = a0 < 0.96;
        const vStart = lay.v0 + rand() * 0.04;
        const vEnd = isFaceFrame
          ? Math.min(0.95, 0.68 + 0.24 * ((a0 - 0.52) / 0.44) + rand() * 0.05)
          : (lay.vEndMin + (lay.vEndMax - lay.vEndMin) * rand());
        if (vEnd - vStart < 0.16) continue;
        const azL = [], vL = [];
        const waveP = rand() * Math.PI * 2;
        const waveAmp = isBob ? 0.035 : 0.045;
        const sweep = isFaceFrame ? side * 0.24 : side * 0.08 * (1 - a0 / Math.PI);
        for (let s = 0; s <= SEGS; s++) {
          const t = s / SEGS;
          azL.push(wrapAz(az0 + sweep * smoothstep(0.0, 0.7, t) + Math.sin(t * Math.PI * 2.2 + waveP) * waveAmp * t));
          vL.push(vStart + (vEnd - vStart) * t);
        }
        const tone = 0.88 + 0.26 * rand(), warm = 0.97 + 0.06 * rand();
        const over = isFaceFrame ? 0 : lay.over * (0.6 + 0.8 * rand());
        addStrandCard(azL, vL, lay.hw * (0.88 + 0.24 * rand()), lay.minL, lay.archL, lay.tipL, tone, warm, over, false);
      }
    }
    // Full sweeping parted curtain staying smoothly along the upper forehead/crown dome (never straddling the temple drape corner)
    for (const side of [-1, 1]) {
      for (let i = 0; i < 10; i++) {
        const t0 = i / 9;
        const azStart = wrapAz(partAz + side * (0.04 + 0.16 * t0));
        const azEnd = side * (0.52 + 0.38 * t0);
        const vStart = 0.08 + 0.22 * (1 - t0);
        const vEnd = vSplit * (0.88 - 0.04 * t0);
        const SEGS_B = 10, azL = [], vL = [];
        for (let s = 0; s <= SEGS_B; s++) {
          const t = s / SEGS_B;
          azL.push(azStart + (azEnd - azStart) * smoothstep(0, 1, t));
          vL.push(Math.min(0.98, vStart + (vEnd - vStart) * Math.pow(t, 0.90)));
        }
        addStrandCard(azL, vL, 0.0175, 0.0028 + (i % 3) * 0.0005, 0.0022 * volScale, 0.0008, 0.92 + 0.16 * rand(), 0.99, 0, false);
      }
    }
  }

  const positions = Float32Array.from(pos);
  const uv = Float32Array.from(uvs);
  const colors = Float32Array.from(cols);
  const index = Uint32Array.from(idx);
  const roots = Uint8Array.from(rootMask);
  const backArr = Uint8Array.from(backHint);
  const nv = positions.length / 3;
  const normals = computeVertexNormals(positions, index);

  // Skin weights: 100% head for short-layered & buzz; smooth Head -> Neck -> Spine2 for bob & long-straight
  const skinIndex = new Uint16Array(nv * 4);
  const skinWeight = new Float32Array(nv * 4);
  for (let v = 0; v < nv; v++) {
    const o4 = v * 4;
    if (!isHanging) {
      skinIndex[o4] = hb; skinWeight[o4] = 1.0;
    } else {
      const y = positions[v * 3 + 1];
      const tNeck = smoothstep(headJoint[1] + 0.005, neckJoint[1] - 0.015, y);
      const tSpine = smoothstep(neckJoint[1] + 0.005, shoulderY - 0.035, y);
      let wS = tSpine, wN = tNeck * (1 - tSpine), wH = (1 - tNeck) * (1 - tSpine);
      const sum = wH + wN + wS || 1;
      wH /= sum; wN /= sum; wS /= sum;
      skinIndex[o4] = hb; skinWeight[o4] = wH;
      skinIndex[o4 + 1] = nb; skinWeight[o4 + 1] = wN;
      skinIndex[o4 + 2] = sb2; skinWeight[o4 + 2] = wS;
      skinIndex[o4 + 3] = 0; skinWeight[o4 + 3] = 0;
    }
  }

  const groups = [{ start: 0, count: capIndexCount, materialIndex: 0 }];
  if (index.length > capIndexCount) {
    groups.push({ start: capIndexCount, count: index.length - capIndexCount, materialIndex: 1 });
  }

  const strandBind = sbIdxArr.length
    ? { startV: strandStartV, count: nv - strandStartV, bi: Int32Array.from(sbIdxArr), bw: Float32Array.from(sbWArr) }
    : null;

  const hair = {
    params, positions, normals, colors, uv, index, groups, skinIndex, skinWeight, rootMask: roots,
    _basePositions: positions.slice(),
    _capVertCount: capVertCount,
    _capTriCount: capIndexCount / 3,
    _strandBind: strandBind,
    _backHint: backArr,
    _meta: { mx, my, mz, ipd, crownH, headJoint, neckJoint, spine2Joint, shoulderY, NU, NV },
    stats: { vertices: nv, triangles: index.length / 3, capVertices: capVertCount, strandVertices: nv - capVertCount, ms: 0 },
  };

  // Run body + optional shirt clearance (rest pose + optional walk palettes)
  const shirt = obstacles ? obstacles.shirt : null;
  const palettes = obstacles ? obstacles.palettes : null;
  clearHairOverObstacles(hair, data, body, shirt, palettes);
  hair.stats.ms = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
  return hair;
}
