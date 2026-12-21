// Material supports for a fitted, welded tee. Search only the wearer's bind
// pose. Even when the arm and ribs touch, posing never picks a new triangle.
import { TriMeshQuery } from '../geom/closest.js';

// Match the arm threshold used to draft the tee. The front/back panels also
// cover the tops of the arms. Their existing skin weights disambiguate those
// patches and the welded sleeve seam. The sleeves themselves own their side.
function armRegion(mesh, v, sides) {
  let left = 0, right = 0;
  for (let k = 4 * v; k < 4 * v + 4; k++) {
    const side = sides[mesh.skinIndex[k]];
    if (side === 1) left += mesh.skinWeight[k];
    if (side === 2) right += mesh.skinWeight[k];
  }
  return left >= 0.35 ? 1 : right >= 0.35 ? 2 : 0;
}

// Under the arm, two close points in the bind pose can be carried by very
// different bones. Compare the support's interpolated skinning distribution
// to the tee's smoothed one. A bisquare weight fades the solver's pull to
// zero if at least a fifth of the mass would have to change bones.
function supportConfidence(shirt, body, v, indices, weights, delta) {
  delta.fill(0);
  for (let i = 3 * v; i < 3 * v + 3; i++) {
    const a = 4 * indices[i];
    for (let j = a; j < a + 4; j++) delta[body.skinIndex[j]] += weights[i] * body.skinWeight[j];
  }
  for (let j = 4 * v; j < 4 * v + 4; j++) delta[shirt.skinIndex[j]] -= shirt.skinWeight[j];
  let distance = 0;
  for (let j = 0; j < delta.length; j++) distance += 0.5 * Math.abs(delta[j]);
  return Math.max(0, 1 - (distance / 0.2) ** 2) ** 2;
}

// Keep area in these sums. It lets us soften a collapsing patch continuously
// before its orientation becomes undefined. A single tiny or inverted face
// should not flip the cloth offset when its neighbours still have good area.
function sumNormals(p, tris, sums) {
  sums.fill(0);
  for (let k = 0; k < tris.length; k += 3) {
    const a = 3 * tris[k], b = 3 * tris[k + 1], c = 3 * tris[k + 2];
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    for (let j = k; j < k + 3; j++) {
      const i = 3 * tris[j];
      sums[i] += x;
      sums[i + 1] += y;
      sums[i + 2] += z;
    }
  }
}

// Same material frame at bind and evaluation. The tangent follows a fixed
// edge projected into the smooth tangent plane. Select the longest projected
// edge just once, including for hits on triangle boundaries.
function frame(binding, v, p, sums, f, rest) {
  const { indices, weights, edge, minArea, minSpan } = binding;
  const i = 3 * v, a = 3 * indices[i], b = 3 * indices[i + 1], c = 3 * indices[i + 2];
  const wa = weights[i], wb = weights[i + 1], wc = weights[i + 2];
  const nx = wa * sums[a] + wb * sums[b] + wc * sums[c];
  const ny = wa * sums[a + 1] + wb * sums[b + 1] + wc * sums[c + 1];
  const nz = wa * sums[a + 2] + wb * sums[b + 2] + wc * sums[c + 2];
  const area = Math.sqrt(nx * nx + ny * ny + nz * nz);
  if (rest) {
    if (!(area > 1e-14)) throw new Error('No rest normal for shirt support ' + v);
    minArea[v] = 0.25 * area;
    let best = 0;
    for (let j = 0; j < 3; j++) {
      const s = 3 * indices[i + j], t = 3 * indices[i + (j + 1) % 3];
      const x = p[t] - p[s], y = p[t + 1] - p[s + 1], z = p[t + 2] - p[s + 2];
      const along = (x * nx + y * ny + z * nz) / area;
      const span2 = x * x + y * y + z * z - along * along;
      if (span2 > best) { best = span2; edge[v] = j; }
    }
    if (!(best > 1e-14)) throw new Error('No rest tangent for shirt support ' + v);
    minSpan[v] = 0.25 * Math.sqrt(best);
  }
  // Clamp the denominators relative to the rest area and edge length. This
  // damps the offset towards the support on collapse, with no stale pose
  // state, arbitrary world axis or frame switch on playback or scrubbing.
  const n = 1 / Math.max(area, minArea[v]);
  const x = nx * n, y = ny * n, z = nz * n;
  const s = 3 * indices[i + edge[v]], t = 3 * indices[i + (edge[v] + 1) % 3];
  const dx = p[t] - p[s], dy = p[t + 1] - p[s + 1], dz = p[t + 2] - p[s + 2];
  const bx = y * dz - z * dy, by = z * dx - x * dz, bz = x * dy - y * dx;
  const m = 1 / Math.max(Math.sqrt(bx * bx + by * by + bz * bz), minSpan[v]);
  f[0] = (by * z - bz * y) * m;
  f[1] = (bz * x - bx * z) * m;
  f[2] = (bx * y - by * x) * m;
  f[3] = bx * m; f[4] = by * m; f[5] = bz * m;
  f[6] = x; f[7] = y; f[8] = z;
}

function evaluator(binding, patch, sums) {
  const { indices, weights, offsets } = binding;
  const f = new Float64Array(9);
  return function evaluate(posedBody, out = new Float32Array(indices.length)) {
    if (posedBody.length < sums.length || out.length !== indices.length || out === posedBody) {
      throw new RangeError('Expected posed body and separate welded shirt positions');
    }
    sumNormals(posedBody, patch, sums);
    for (let i = 0; i < indices.length; i += 3) {
      frame(binding, i / 3, posedBody, sums, f, false);
      const a = 3 * indices[i], b = 3 * indices[i + 1], c = 3 * indices[i + 2];
      for (let k = 0; k < 3; k++) {
        const centre = weights[i] * posedBody[a + k] + weights[i + 1] * posedBody[b + k] + weights[i + 2] * posedBody[c + k];
        out[i + k] = centre + offsets[i] * f[k] + offsets[i + 1] * f[k + 3] + offsets[i + 2] * f[k + 6];
      }
    }
    return out;
  };
}

/**
 * Bind once per fit. input is a fitShirt input or {...data, positions: body.positions}.
 * For each welded vertex, indices and weights hold a body triangle and its
 * barycentrics, offsets its tangent/bitangent/normal displacement in metres.
 * region is 0 for trunk/neck, 1 for left arm, 2 for right arm. confidence
 * in [0,1] is a suggested multiplier on the solver's pull. evaluate(body,
 * out?) returns positional targets for a cloth solver. No garment morph,
 * collision or layer response is applied here. Treat the binding as read-only.
 */
export function bindShirtAnchors(shirt, input) {
  const { positions, bodyTris, bodyVertexCount } = input;
  const names = input.boneNames ?? input.bones.map(b => b.name);
  const sides = names.map(name => /^mixamorigLeft(Arm|ForeArm|Hand)/.test(name) ? 1 :
    /^mixamorigRight(Arm|ForeArm|Hand)/.test(name) ? 2 : 0);
  const arm = Uint8Array.from({ length: bodyVertexCount }, (_, v) => armRegion(input, v, sides));
  const groups = [[], [], []];
  for (let i = 0; i < bodyTris.length; i += 3) {
    const a = bodyTris[i], b = bodyTris[i + 1], c = bodyTris[i + 2];
    groups[arm[a] || arm[b] || arm[c]].push(a, b, c);
  }
  const sums = new Float64Array(bodyVertexCount * 3);
  sumNormals(positions, bodyTris, sums);
  const queries = groups.map(g => g.length ? new TriMeshQuery(positions, Uint32Array.from(g), 0.02, sums) : null);
  const count = shirt.positions.length / 3;
  const region = new Uint8Array(count), indices = new Uint32Array(3 * count);
  const weights = new Float64Array(3 * count), offsets = new Float64Array(3 * count);
  const binding = { indices, weights, offsets, edge: new Uint8Array(count),
    minArea: new Float64Array(count), minSpan: new Float64Array(count) };
  const used = new Uint8Array(bodyVertexCount), f = new Float64Array(9);
  const confidence = new Float32Array(count), delta = new Float64Array(names.length);
  const counts = [0, 0, 0];
  let maxOffsetMm = 0;
  for (let v = 0; v < count; v++) {
    const part = shirt.part[v], i = 3 * v;
    const side = part === 2 || part === 3 ? part - 1 : part === 4 ? 0 : armRegion(shirt, v, sides);
    const q = queries[side], x = shirt.positions[i], y = shirt.positions[i + 1], z = shirt.positions[i + 2];
    if (!q?.closest(x, y, z, 0.25)) throw new Error('Missing anatomical support for shirt vertex ' + v);
    region[v] = side;
    counts[side]++;
    maxOffsetMm = Math.max(maxOffsetMm, q.dist * 1000);
    for (let j = 0; j < 3; j++) {
      indices[i + j] = q.tris[q.tri * 3 + j];
      used[indices[i + j]] = 1;
    }
    weights[i] = q.b0; weights[i + 1] = q.b1; weights[i + 2] = q.b2;
    confidence[v] = supportConfidence(shirt, input, v, indices, weights, delta);
    frame(binding, v, positions, sums, f, true);
    for (let j = 0; j < 3; j++) {
      offsets[i + j] = (x - q.cx) * f[3 * j] + (y - q.cy) * f[3 * j + 1] + (z - q.cz) * f[3 * j + 2];
    }
  }
  // Only the one-rings of the support vertices contribute to the frames.
  const patch = [];
  for (let i = 0; i < bodyTris.length; i += 3) {
    const a = bodyTris[i], b = bodyTris[i + 1], c = bodyTris[i + 2];
    if (used[a] || used[b] || used[c]) patch.push(a, b, c);
  }
  const stats = { count, torso: counts[0], left: counts[1], right: counts[2], maxOffsetMm };
  return { indices, weights, offsets, region, confidence, stats, evaluate: evaluator(binding, Uint32Array.from(patch), sums) };
}
