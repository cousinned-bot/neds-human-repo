// Diagnostics on the logical, welded shirt. Both routines read snapshots only.
// Neither advances the animation nor changes any fit, skinning or render buffers.
import { TriMeshQuery, WindingX } from '../geom/closest.js';

function checkPoints(p, name, size) {
  if (!p?.length || p.length % 3 || (size != null && p.length !== size)) throw Error('Invalid ' + name + ' positions');
  for (let i = 0; i < p.length; i++) if (!Number.isFinite(p[i])) throw Error('Non-finite ' + name + ' position at ' + i);
}

function checkMesh(p, index, name) {
  checkPoints(p, name);
  if (!index?.length || index.length % 3) throw Error('Invalid ' + name + ' triangles');
  for (let i = 0; i < index.length; i++) {
    if (!Number.isInteger(index[i]) || index[i] < 0 || index[i] >= p.length / 3) throw Error('Invalid ' + name + ' index at ' + i);
  }
}

// The fitter's spring list contains both diagonals. Only edges of actual
// triangles belong here. Use one entry even where the texture atlas splits.
function shirtEdges({ positions, index }) {
  checkMesh(positions, index, 'shirt');
  const nv = positions.length / 3, edges = new Map();
  for (let t = 0; t < index.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const u = index[t + k], v = index[t + (k + 1) % 3], a = Math.min(u, v), b = Math.max(u, v);
      const key = a * nv + b, e = edges.get(key);
      if (a === b || (e && e.right >= 0)) throw Error('Invalid shirt edge ' + a + '-' + b);
      if (e) e.right = t / 3;
      else edges.set(key, { a, b, left: t / 3, right: -1 });
    }
  }
  return Array.from(edges.values());
}

const REGIONS = [
  ['shoulderL', 'Left shoulder'], ['shoulderR', 'Right shoulder'],
  ['sleeveL', 'Left sleeve'], ['sleeveR', 'Right sleeve'],
  ['neck', 'Neckline'], ['torso', 'Torso'],
];

// shirt.js welds seams onto the first panel. Recover all incident panels so
// the sewn rim of each sleeve and the attached edge of the band are included.
// The upper seam shared by front and back, plus two rings of yoke vertices,
// defines a shoulder. Body left is +X. These labels stay fixed through a pose.
function shirtRegions({ index, positions, part, pattern }, edges) {
  const n = positions.length / 3, panels = new Uint8Array(n);
  if (part?.length !== n) throw Error('Expected one shirt part per welded vertex');
  let low = Infinity, high = -Infinity;
  for (let v = 0; v < n; v++) {
    if (!Number.isInteger(part[v]) || part[v] < 0 || part[v] > 4) throw Error('Unknown shirt part at vertex ' + v);
    low = Math.min(low, positions[3 * v + 1]);
    high = Math.max(high, positions[3 * v + 1]);
  }
  for (let t = 0; t < index.length; t += 3) {
    const a = index[t], b = index[t + 1], c = index[t + 2];
    const panel = 1 << Math.max(part[a], part[b], part[c]);
    panels[a] |= panel; panels[b] |= panel; panels[c] |= panel;
  }
  const cut = pattern?.measurements?.scyeHeight ?? (low + high) / 2;
  const labels = new Uint8Array(n).fill(5);
  // An unbanded neck is the upper open boundary on the body panels.
  for (const { a, b, right } of edges) {
    if (right < 0 && part[a] < 2 && part[b] < 2 && (positions[3 * a + 1] + positions[3 * b + 1]) / 2 > cut) {
      labels[a] = labels[b] = 4;
    }
  }
  // Only shoulder seams join the front and back *and* touch the neck.
  // Following that chain avoids mistaking a high side seam for a shoulder.
  const shared = new Map(), queue = [];
  let shoulder = new Uint8Array(n);
  for (let v = 0; v < n; v++) {
    const p = panels[v];
    if (p & 16) labels[v] = 4;
    else if (p & 4) labels[v] = 2;
    else if (p & 8) labels[v] = 3;
    if ((p & 3) === 3) {
      shared.set(v, []);
      if (labels[v] === 4) { shoulder[v] = 1; queue.push(v); }
    }
  }
  for (const { a, b } of edges) if (shared.has(a) && shared.has(b)) {
    shared.get(a).push(b);
    shared.get(b).push(a);
  }
  for (const v of queue) {
    for (const u of shared.get(v)) if (!shoulder[u]) { shoulder[u] = 1; queue.push(u); }
  }
  for (let ring = 0; ring < 2; ring++) {
    const next = shoulder.slice();
    for (const { a, b } of edges) if (shoulder[a] || shoulder[b]) next[a] = next[b] = 1;
    shoulder = next;
  }
  for (let i = 0; i < n; i++) if (labels[i] === 5 && shoulder[i]) labels[i] = positions[i * 3] >= 0 ? 0 : 1;
  return labels;
}

function bucket() {
  return { distances: [], vertices: 0, edgeSamples: 0, interiorSamples: 0, inside: 0, insideVertices: 0, worst: null };
}

function summarize({ distances, ...stats }) {
  distances.sort((a, b) => a - b);
  const count = distances.length;
  const quantile = p => {
    if (!count) return null;
    const x = p * (count - 1), i = Math.floor(x);
    return distances[i] + (x - i) * (distances[Math.ceil(x)] - distances[i]);
  };
  return { count, ...stats, minMm: quantile(0), medianMm: quantile(0.5), p95Mm: quantile(0.95), maxMm: quantile(1) };
}

/**
 * auditShirtFit(cc.fit.last, cc.data.bodyTris, cc.capture())
 * Signed distance to posed skin in mm. Negative means inside by winding
 * number. Sample every vertex, each unique edge midpoint, and the four
 * subtriangle centroids used by the project's cloth penetration check.
 * Quantiles use equally weighted probes, including open rims. Coordinates
 * in worst.point and worst.skinPoint remain in the capture's metres.
 */
export function auditShirtFit(fit, bodyIndex, { body, shirt }) {
  const edges = shirtEdges(fit), labels = shirtRegions(fit, edges), { index } = fit;
  checkMesh(body, bodyIndex, 'body');
  checkPoints(shirt, 'posed shirt', fit.positions.length);
  const q = new TriMeshQuery(body, bodyIndex), wind = new WindingX(body, bodyIndex);
  const groups = REGIONS.map(bucket), total = bucket();
  function probe(label, type, x, y, z, a, b) {
    if (!q.closest(x, y, z, 0.5)) throw Error('Shirt sample outside the 500 mm skin search radius');
    const mm = (wind.count(x, y, z) >= 1 ? -1000 : 1000) * q.dist;
    const group = groups[label];
    for (const row of [group, total]) {
      row.distances.push(mm);
      row[type]++;
      if (mm < 0) {
        row.inside++;
        if (type === 'vertices') row.insideVertices++;
      }
      if (!row.worst || mm < row.worst.mm) {
        const site = type === 'vertices' ? { vertex: a } : type === 'edgeSamples' ? { edge: [a, b] } : { face: a };
        row.worst = { ...site, region: REGIONS[label][0], mm, point: [x, y, z], skinFace: q.tri, skinPoint: [q.cx, q.cy, q.cz] };
      }
    }
  }
  for (let v = 0; v < labels.length; v++) {
    const i = v * 3;
    probe(labels[v], 'vertices', shirt[i], shirt[i + 1], shirt[i + 2], v);
  }
  // Assign midpoint ties in region order. For triangle interiors take the
  // closest corner's label, or the majority for the central sample.
  for (const { a, b } of edges) {
    const i = a * 3, j = b * 3;
    probe(Math.min(labels[a], labels[b]), 'edgeSamples', (shirt[i] + shirt[j]) / 2,
      (shirt[i + 1] + shirt[j + 1]) / 2, (shirt[i + 2] + shirt[j + 2]) / 2, a, b);
  }
  for (let t = 0; t < index.length; t += 3) {
    const a = index[t], b = index[t + 1], c = index[t + 2], i = 3 * a, j = 3 * b, k = 3 * c;
    const x = (shirt[i] + shirt[j] + shirt[k]) / 3, y = (shirt[i + 1] + shirt[j + 1] + shirt[k + 1]) / 3;
    const z = (shirt[i + 2] + shirt[j + 2] + shirt[k + 2]) / 3;
    const A = labels[a], B = labels[b], C = labels[c];
    const center = A === B || A === C ? A : B === C ? B : Math.min(A, B, C);
    probe(center, 'interiorSamples', x, y, z, t / 3);
    for (let d = 0; d < 3; d++) {
      const v = index[t + d], o = v * 3;
      probe(labels[v], 'interiorSamples', (x + shirt[o]) / 2, (y + shirt[o + 1]) / 2, (z + shirt[o + 2]) / 2, t / 3);
    }
  }
  return { regions: REGIONS.map(([id, label], i) => ({ id, label, ...summarize(groups[i]) })), overall: summarize(total) };
}

function dot(a, i, b, j) {
  return a[i] * b[j] + a[i + 1] * b[j + 1] + a[i + 2] * b[j + 2];
}

function measureFaces(p, index, { normals, areas }) {
  for (let i = 0; i < index.length; i += 3) {
    const a = 3 * index[i], b = 3 * index[i + 1], c = 3 * index[i + 2];
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    const size = Math.sqrt(x * x + y * y + z * z), scale = size ? 1 / size : 0;
    normals[i] = x * scale; normals[i + 1] = y * scale; normals[i + 2] = z * scale;
    areas[i / 3] = size / 2;
  }
}

const degrees = cosine => Math.acos(Math.max(-1, Math.min(1, cosine))) * 180 / Math.PI;

/**
 * Compare coarse inspection endpoints with captured intermediate poses. Supply
 * cc.capture().shirt or whole snapshots at startTime + i / sampleHz, ending
 * on a coarse endpoint. Do not feed requestAnimationFrame times or lerps.
 * A finding is one hinge or face per interval, reported at its worst tick.
 * A missed fold exceeds 90° with both endpoints at or below 90°. A missed
 * collapse falls below 10% of rest area with both endpoints at or above 40%.
 * A flip warns that a face points away from both endpoint normals at the
 * same 40% endpoint threshold. A turn alone cannot prove an inversion in 3D.
 */
export function auditShirtMotion(fit, frames, { sampleHz = 120, checkHz = 30, startTime = 0 } = {}) {
  const stride = sampleHz / checkHz, samples = frames.length;
  if (!Number.isFinite(sampleHz) || !Number.isFinite(checkHz) || checkHz <= 0 ||
      !Number.isInteger(stride) || stride < 2 || !Number.isFinite(startTime)) {
    throw Error('Expected finite startTime and at least two equal sample steps per check interval');
  }
  if (samples <= stride || (samples - 1) % stride) throw Error('Expected complete intervals, including the last endpoint');
  const edges = shirtEdges(fit).filter(e => e.right >= 0);
  const { index, positions } = fit, triangles = index.length / 3, hinges = edges.length;
  const intervals = (samples - 1) / stride, folds = [], collapses = [], flips = [];
  let minCos = Infinity, minAreaRatio = Infinity, sharpSamples = 0, collapsedSamples = 0, undefinedAngles = 0;
  // Reuse the slots of a single interval, carrying only its final endpoint forward.
  const slots = Array.from({ length: stride + 1 }, () => ({
    normals: new Float64Array(index.length), areas: new Float64Array(triangles), cos: new Float64Array(hinges),
  }));
  measureFaces(positions, index, slots[0]);
  const rest = slots[0].areas.slice();
  if (rest.some(area => !area)) throw Error('Degenerate rest triangle');
  function measure(tick, slot) {
    const p = frames[tick]?.shirt ?? frames[tick];
    checkPoints(p, 'frame ' + tick, positions.length);
    measureFaces(p, index, slot);
    const { normals, areas, cos } = slot;
    for (let f = 0; f < triangles; f++) {
      areas[f] /= rest[f];
      if (areas[f] < 0.1) collapsedSamples++;
      minAreaRatio = Math.min(minAreaRatio, areas[f]);
    }
    for (let e = 0; e < hinges; e++) {
      const { left, right } = edges[e];
      if (!areas[left] || !areas[right]) { undefinedAngles++; cos[e] = NaN; continue; }
      const d = cos[e] = dot(normals, 3 * left, normals, 3 * right);
      if (d < 0) sharpSamples++;
      minCos = Math.min(minCos, d);
    }
  }
  measure(0, slots[0]);
  for (let tick = 0; tick < samples - 1; tick += stride) {
    for (let j = 1; j <= stride; j++) measure(tick + j, slots[j]);
    const left = slots[0], right = slots[stride];
    const times = j => [0, j, stride].map(offset => startTime + (tick + offset) / sampleHz);
    for (let e = 0; e < hinges; e++) {
      if (!(left.cos[e] >= 0 && right.cos[e] >= 0)) continue;
      let worst = 0, peak = 0;
      for (let j = 1; j < stride; j++) {
        const d = slots[j].cos[e];
        if (d < worst) { worst = d; peak = j; }
      }
      if (peak) {
        const { a, b } = edges[e];
        folds.push({ edge: [a, b], times: times(peak), angles: [left.cos[e], worst, right.cos[e]].map(degrees) });
      }
    }
    for (let face = 0; face < triangles; face++) {
      const a = left.areas[face], b = right.areas[face], i = 3 * face;
      if (a < 0.4 || b < 0.4) continue;
      let low = 0.1, collapse = 0, turn = 0, flip = 0;
      for (let j = 1; j < stride; j++) {
        const { areas, normals } = slots[j], area = areas[face];
        if (area < low) { low = area; collapse = j; }
        const d = dot(normals, i, left.normals, i);
        if (d < turn) {
          const closer = Math.max(d, dot(normals, i, right.normals, i));
          if (closer < turn) { turn = closer; flip = j; }
        }
      }
      if (collapse) collapses.push({ face, times: times(collapse), relative: [a, low, b] });
      if (flip) {
        const ratio = slots[flip].areas[face];
        flips.push({ face, times: times(flip), relative: [a, ratio, b], signedAreaRatio: ratio * turn, turnDeg: degrees(turn) });
      }
    }
    slots[0] = right;
    slots[stride] = left;
  }
  return { sampleHz, checkHz, startTime, samples, intervals, hinges, triangles, folds, collapses, flips,
    maxAngleDeg: minCos === Infinity ? null : degrees(minCos), minAreaRatio, sharpSamples, collapsedSamples, undefinedAngles };
}
