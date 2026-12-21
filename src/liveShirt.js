// Three.js preview only. All distances and contact calculations are on the
// welded, skinned geometry in character space. The fitted mesh stays intact.
import * as THREE from 'three';
import { TriMeshQuery, WindingX } from './geom/closest.js';
import { ShirtProxy } from './garment/clothProxy.js';
import { ContactNormals } from './liveNormals.js';
import { capOpenings, capCentres, expandWeldedAttribute } from './garment/cloth.js';
import { skinPoints } from './pose.js';

const V = () => new THREE.Vector3();
const GAP = 0.0398;
const MAX_PASSES = 32;

function topology(shirt) {
  const { index, boundary } = shirt, nv = shirt.positions.length / 3;
  const rim = Uint8Array.from(boundary), edges = new Map(), hinges = [];
  for (let k = 0; k < index.length; k += 3) {
    for (let j = 0; j < 3; j++) {
      const a = index[k + j], b = index[k + (j + 1) % 3];
      const key = Math.min(a, b) * nv + Math.max(a, b);
      if (edges.has(key)) {
        const l = edges.get(key);
        hinges.push({ k, l, vertices: [...new Set([...index.subarray(k, k + 3), ...index.subarray(l, l + 3)])] });
      } else edges.set(key, k);
    }
  }
  // The distance check excludes the same two rings at garment openings as T1.
  for (let pass = 0; pass < 2; pass++) {
    const old = rim.slice();
    for (let k = 0; k < index.length; k += 3) {
      const a = index[k], b = index[k + 1], c = index[k + 2];
      if (old[a] || old[b] || old[c]) rim[a] = rim[b] = rim[c] = 1;
    }
  }
  return { rim, hinges };
}

function trousersAt(positions, index, caps) {
  const n = positions.length / 3;
  const closed = new Float32Array(positions.length + caps.loops.length * 3);
  closed.set(positions);
  capCentres(closed, n, caps.loops);
  const tris = new Uint32Array(index.length + caps.tris.length);
  tris.set(index);
  tris.set(caps.tris, index.length);
  return {
    surface: new TriMeshQuery(positions, index, 0.025),
    inside: new WindingX(closed, tris),
    caps: new TriMeshQuery(closed, caps.tris, 0.025),
  };
}

// Bound swept motion on each child of a triangle. No subdivision of the
// rendered mesh. Virtual caps are only used for the containment test.
function motionLimit(pants, a, b, c, da, db, dc, depth) {
  const move = Math.max(da, db, dc);
  const mid = V().copy(a).add(b).add(c).multiplyScalar(1 / 3);
  const radius = Math.sqrt(Math.max(mid.distanceToSquared(a), mid.distanceToSquared(b), mid.distanceToSquared(c))) + 0.0002;
  const { x, y, z } = mid;
  if (pants.inside.count(x, y, z) >= 1) return 0;
  const near = pants.surface.closest(x, y, z, radius + move + 0.012);
  const cap = pants.caps.closest(x, y, z, radius + move);
  if (!cap && !near) return 1;
  if (depth === 0) {
    if (cap) return 0;
    const t = Math.max(0, Math.min(1, (pants.surface.dist - radius - move) / 0.012));
    return t * t * (3 - 2 * t);
  }
  const ab = V().lerpVectors(a, b, 0.5), bc = V().lerpVectors(b, c, 0.5), ca = V().lerpVectors(c, a, 0.5);
  const dab = (da + db) / 2, dbc = (db + dc) / 2, dca = (dc + da) / 2, n = depth - 1;
  let factor = motionLimit(pants, a, ab, ca, da, dab, dca, n);
  if (factor) factor = Math.min(factor, motionLimit(pants, b, bc, ab, db, dbc, dab, n));
  if (factor) factor = Math.min(factor, motionLimit(pants, c, ca, bc, dc, dca, dbc, n));
  if (factor) factor = Math.min(factor, motionLimit(pants, ab, bc, ca, dab, dbc, dca, n));
  return factor;
}

// Limit outward travel using a point known to lie on the body. This also
// catches movement tangent to the original surface around a curved arm.
function limitGap(q, p, target, travel, factor) {
  if (q.closest(p.x, p.y, p.z, GAP) && q.dist + travel * factor <= GAP) return factor;
  if (!q.closest(p.x, p.y, p.z, 0.5)) return 0;
  const d = V().subVectors(target, p);
  const r = V().set(p.x - q.cx, p.y - q.cy, p.z - q.cz);
  const a = d.lengthSq(), b = d.dot(r), radius = Math.max(q.dist, GAP);
  const c = Math.min(0, r.lengthSq() - radius * radius);
  return Math.min(factor, Math.max(0, (Math.sqrt(b * b - a * c) - b) / a));
}

// Use the dot product of unnormalized face normals. Only guard folds that
// were at or below 90 degrees on BOTH input shirts. A fold inherited from
// one input may have no feasible solution by reducing motion alone.
function limitFolds(index, hinges, base, raw, out, factors, stats) {
  const u = V(), v = V(), first = V(), second = V();
  function normal(p, k, dest) {
    const a = p[index[k]];
    return dest.crossVectors(u.subVectors(p[index[k + 1]], a), v.subVectors(p[index[k + 2]], a));
  }
  const folded = (p, h) => normal(p, h.k, first).dot(normal(p, h.l, second)) < 0;
  const active = hinges.filter(h => !folded(base, h) && !folded(raw, h));
  const saved = [V(), V(), V(), V()];
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    factors.fill(1);
    let count = 0;
    for (const h of active) {
      if (!folded(out, h)) continue;
      count++;
      h.vertices.forEach((i, j) => saved[j].copy(out[i]));
      let lo = 0, hi = 1;
      for (let n = 0; n < 14; n++) {
        const t = (lo + hi) * 0.5;
        h.vertices.forEach((i, j) => out[i].lerpVectors(base[i], saved[j], t));
        if (folded(out, h)) hi = t;
        else lo = t;
      }
      h.vertices.forEach((i, j) => {
        out[i].copy(saved[j]);
        factors[i] = Math.min(factors[i], lo * 0.997);
      });
    }
    if (!count) return;
    stats.passes++;
    for (let i = 0; i < out.length; i++) if (factors[i] < 1) out[i].lerp(base[i], 1 - factors[i]);
  }
  stats.remaining = active.filter(h => folded(out, h)).length;
}

// Residual support acts only on already enclosed, moving shirt vertices.
// Check the support against the previous live geometry, never against a
// different frame. A rejected triangle can affect its neighbours, so retry
// the reduced region to a fixed point or keep the previous live geometry.
function supportInside(solver, q, pants, points, gain, stats, wind, refine = false) {
  const { topology: { rim }, distance } = solver;
  const movement = new Float64Array(points.length);
  const trial = points.slice();
  let pending = 0;
  for (let i = 0; i < points.length; i++) {
    if (rim[i] || distance[i] < 1e-7) continue;
    const p = points[i];
    if (wind.count(p.x, p.y, p.z) < 1 || !q.closest(p.x, p.y, p.z, 0.05) || q.dist < 1e-6) continue;
    // Fade the move at the surface and where shoulder action dies away.
    const previousDepth = q.dist;
    if (refine && previousDepth < 0.002) continue;
    const step = Math.min(refine ? 0.012 : 0.009, previousDepth * 1.15) * gain * Math.min(1, distance[i] / 0.002);
    if (step < 1e-7) continue;
    const v = V().set(q.cx, q.cy, q.cz).sub(p).multiplyScalar(step / q.dist).add(p);
    v.set(Math.fround(v.x), Math.fround(v.y), Math.fround(v.z));
    if (wind.count(v.x, v.y, v.z) >= 1 && (!q.closest(v.x, v.y, v.z, 0.05) || q.dist >= previousDepth)) continue;
    trial[i] = v;
    movement[i] = p.distanceTo(v);
    pending++;
  }
  if (!pending) return points;
  return acceptSupport(solver, q, pants, points, trial, movement, pending, stats, wind, refine);
}

// Check the detailed surface, including corners on either side of the sewing
// line. Each retry rechecks neighbours of rejected moves against the same pose.
function acceptSupport(solver, q, pants, points, trial, movement, pending, stats, wind, refine, proxy = false) {
  const { topology: { hinges }, shirt: { index: idx } } = solver;
  const candidates = [], folds = [];
  const depth = p => {
    const layers = wind.count(p.x, p.y, p.z);
    // A nearest surface inside both the arm and the chest is ambiguous.
    // Keep these patches on the original solve, including during retries.
    if (proxy && layers > 1) return Infinity;
    return layers < 1 ? 0 : q.closest(p.x, p.y, p.z, 0.5) ? q.dist : Infinity;
  };
  const midpoints = (P,a,b,c) => [[a,b],[b,c],[c,a]].map(([i,j]) => depth(V().lerpVectors(P[i],P[j],0.5)));
  const centers = (P, a, b, c) => {
    const center = V().copy(P[a]).add(P[b]).add(P[c]).multiplyScalar(1 / 3);
    return [depth(center), depth(center.clone().lerp(P[a], 0.5)),
      depth(center.clone().lerp(P[b], 0.5)), depth(center.clone().lerp(P[c], 0.5))];
  };
  const normal = (P, k) => {
    const a = P[idx[k]];
    return V().crossVectors(V().subVectors(P[idx[k+1]], a), V().subVectors(P[idx[k+2]], a));
  };
  const cosine = (P, h) => normal(P, h.k).normalize().dot(normal(P, h.l).normalize());
  // A local change can shrink both total area and buried area. When the
  // conservative bound below is inconclusive, compare the actual old ratio
  // of buried to total area, using the same four subtriangle probes as T1.
  function reducedFraction(areaChange, insideChange) {
    if (areaChange >= 0 || insideChange >= 0) return false;
    let total = 0, buried = 0;
    for (let k = 0; k < idx.length; k += 3) {
      const area = normal(points,k).length();
      const probes = centers(points,idx[k],idx[k+1],idx[k+2]);
      total += area;
      buried += area * probes.filter(d => d > 0).length / 4;
    }
    return insideChange * total < areaChange * buried;
  }
  const reject = new Set(), blocked = new Set();
  const retries = refine && new Uint8Array(points.length);
  for (let k = 0; k < idx.length; k += 3) {
    const a = idx[k], b = idx[k+1], c = idx[k+2];
    if (!movement[a] && !movement[b] && !movement[c]) continue;
    if (pants && motionLimit(pants, points[a], points[b], points[c], movement[a], movement[b], movement[c], 1) < 1) {
      blocked.add(a); blocked.add(b); blocked.add(c);
    }
    const before = centers(points, a, b, c);
    const peak = refine ? Math.max(...before, depth(points[a]), depth(points[b]), depth(points[c])) : 0;
    let edges, minArea;
    if (proxy) {
      edges = midpoints(points,a,b,c);
      if (!Number.isFinite(peak) || edges.includes(Infinity)) {
        blocked.add(a); blocked.add(b); blocked.add(c);
      }
      for (const i of [a,b,c]) if (movement[i] && depth(trial[i]) > depth(points[i])) blocked.add(i);
      const rest = i => V().fromArray(solver.shirt.positions,3*i);
      const origin = rest(a);
      minArea = 0.1 * rest(b).sub(origin).cross(rest(c).sub(origin)).length();
    }
    candidates.push({ k, a, b, c, before, peak, edges, minArea });
  }
  for (const h of hinges) {
    if (h.vertices.some(i => movement[i])) folds.push({ h, before: cosine(points, h) });
  }
  for (let pass = 0; pass < (proxy ? 20 : refine ? 9 : 6); pass++) {
    let areaChange = 0, insideChange = 0;
    for (const i of blocked) if (movement[i]) reject.add(i);
    for (const { k, a, b, c, before, peak, edges, minArea } of candidates) {
      if (!movement[a] && !movement[b] && !movement[c]) continue;
      const next = centers(trial, a, b, c);
      if (refine) {
        const oldArea = normal(points, k).length(), newArea = normal(trial, k).length();
        const oldWeight = before.filter(d => d > 0).length / 4;
        const newWeight = next.filter(d => d > 0).length / 4;
        if ((proxy && (next.some((d,j) => d > before[j]) || midpoints(trial,a,b,c).some((d,j) => d > edges[j]) ||
            newArea < Math.min(oldArea,minArea) ||
            normal(points,k).dot(normal(trial,k)) <= 0)) ||
            newWeight > oldWeight || Math.max(...next) > peak + 1e-9 ||
            newArea < oldArea * 0.72 || newArea > oldArea * 1.32) {
          reject.add(a); reject.add(b); reject.add(c);
        }
        areaChange += newArea - oldArea;
        insideChange += newArea * newWeight - oldArea * oldWeight;
      } else if (next.some((d, j) => d > before[j] + 1e-9)) {
        reject.add(a); reject.add(b); reject.add(c);
      }
    }
    for (const { h, before } of folds) {
      const after = cosine(trial, h);
      if ((proxy && before < 0 && after < before - 1e-6) ||
          (before >= 0 && after < 0) || (before >= 0.5 && after < 0.5)) {
        for (const i of h.vertices) reject.add(i);
      }
    }
    if (reject.size === 0) {
      // When total area shrinks, losing at least the same amount of
      // buried area is sufficient for every starting penetration ratio.
      if (refine && insideChange > Math.min(0, areaChange) &&
          !(proxy && reducedFraction(areaChange, insideChange))) return points;
      stats.supported += pending;
      return trial;
    }
    for (const i of reject) {
      if (refine && movement[i] && !blocked.has(i) && retries[i]++ < 3) {
        const v = trial[i].lerp(points[i], 0.5);
        v.set(Math.fround(v.x), Math.fround(v.y), Math.fround(v.z));
        if (depth(v) < depth(points[i])) continue;
      }
      if (movement[i]) pending--;
      movement[i] = 0;
      trial[i] = points[i];
    }
    if (!pending) return points;
    reject.clear();
  }
  return points;
}

export class ShirtContact {
  constructor(shirt, trousers) {
    this.shirt = shirt;
    this.trousers = trousers;
    this.topology = topology(shirt);
    const n = shirt.positions.length / 3;
    this.raw = Array.from({ length: n }, V);
    this.base = Array.from({ length: n }, V);
    this.out = Array.from({ length: n }, V);
    this.distance = new Float64Array(n);
    this.factors = new Float64Array(n);
    this.scratch = new Float64Array(n);
    this.bind = new Float32Array(shirt.positions.length);
    if (trousers) this.caps = capOpenings(trousers.index, trousers.positions.length / 3);
  }

  solve(cap, bodyIndex, stats, proxy = null) {
    const { shirt, trousers, base, raw, out, factors, scratch, distance, topology: { rim, hinges } } = this;
    const idx = shirt.index;
    skinPoints(shirt.positions, shirt.skinIndex, shirt.skinWeight, cap.palette, this.bind);
    let maxTravel = 0;
    for (let i = 0; i < base.length; i++) {
      base[i].fromArray(this.bind, i * 3);
      raw[i].fromArray(cap.shirt, i * 3);
      distance[i] = base[i].distanceTo(raw[i]);
      maxTravel = Math.max(maxTravel, distance[i]);
    }
    if (maxTravel < 1e-8 && !proxy) return cap.shirt;
    const body = new TriMeshQuery(cap.body, bodyIndex, 0.025);
    factors.fill(1);
    const other = trousers ? trousersAt(cap.trousers, trousers.index, this.caps) : null;
    if (other) {
      for (let k = 0; k < idx.length; k += 3) {
        const a = idx[k], b = idx[k + 1], c = idx[k + 2];
        if (Math.max(distance[a], distance[b], distance[c]) < 1e-12) continue;
        const f = motionLimit(other, base[a], base[b], base[c], distance[a], distance[b], distance[c], 2);
        factors[a] = Math.min(factors[a], f);
        factors[b] = Math.min(factors[b], f);
        factors[c] = Math.min(factors[c], f);
      }
    }
    let limited = false;
    for (let i = 0; i < base.length; i++) {
      if (distance[i] < 1e-12) continue;
      if (factors[i] && !rim[i]) factors[i] = limitGap(body, base[i], raw[i], distance[i], factors[i]);
      if (factors[i] < 1) limited = true;
    }
    // Only reduce upper bounds, including during smoothing.
    for (let pass = 0; pass < 2; pass++) {
      scratch.set(factors);
      for (let k = 0; k < idx.length; k += 3) {
        const a = idx[k], b = idx[k + 1], c = idx[k + 2];
        const f = Math.min(scratch[a], scratch[b], scratch[c]) + 0.38;
        factors[a] = Math.min(factors[a], f);
        factors[b] = Math.min(factors[b], f);
        factors[c] = Math.min(factors[c], f);
      }
    }
    for (let i = 0; i < base.length; i++) out[i].lerpVectors(base[i], raw[i], factors[i]);
    if (limited) limitFolds(idx, hinges, base, raw, out, factors, stats);
    const wind = new WindingX(cap.body, bodyIndex);
    const gain = Math.min(1, maxTravel / 0.008);
    const initial = supportInside(this, body, other, out, gain, stats, wind);
    // A second, local line search handles deeper contact. Reject triangle
    // stretch, extra covered samples or a higher peak within any touched
    // triangle. Keep the first result if the affected area fraction may grow.
    let final = supportInside(this, body, other, initial, gain, stats, wind, true);
    if (proxy) {
      // Compare to the same Float32 positions the renderer would upload.
      for (const v of final) v.set(Math.fround(v.x), Math.fround(v.y), Math.fround(v.z));
      const info = stats.proxy = { supported: 0, maxMm: 0 };
      const trial = proxy.propose(final, cap.body, rim, wind, body, info);
      const motion = new Float64Array(final.length);
      let pending = 0;
      for (let i = 0; i < final.length; i++) {
        if (final[i] === trial[i]) continue;
        const travel = trial[i].distanceTo(final[i]);
        if (limitGap(body, final[i], trial[i], travel, 1) < 1) trial[i] = final[i];
        else { motion[i] = travel; pending++; }
      }
      if (pending) {
        const accepted = acceptSupport(this, body, other, final, trial, motion, pending, info, wind, true, true);
        for (let i = 0; i < final.length; i++) info.maxMm = Math.max(info.maxMm, final[i].distanceTo(accepted[i])*1000);
        final = accepted;
      }
    }
    const result = new Float32Array(cap.shirt.length);
    for (let i = 0; i < out.length; i++) {
      final[i].toArray(result, i * 3);
      const d = final[i].distanceTo(raw[i]);
      if (d > 1e-7) stats.changed++;
      stats.maxMm = Math.max(stats.maxMm, d * 1000);
    }
    if (!Number.isFinite(stats.maxMm)) throw new Error('Nonfinite live shirt');
    return stats.changed ? result : cap.shirt;
  }
}

function emptyStats() {
  return { changed: 0, supported: 0, maxMm: 0, passes: 0, remaining: 0, ms: 0 };
}

// A sibling of the export root. Never write posed data back to the skinned
// geometry, fitted arrays or the animation tracks. Duplicate UV vertices all
// receive the same welded position and normal.
export class LiveShirt {
  constructor(app) {
    this.app = app;
    this.enabled = false;
    this.useProxy = false;
    this.mesh = null;
    this.stats = emptyStats();
  }

  reset() {
    if (this.mesh) this.mesh.visible = false;
    if (this.layerMask !== undefined) this.app.shirtMesh.layers.mask = this.layerMask;
    this.layerMask = undefined;
    this.last = null;
    this.stats = emptyStats();
  }

  prepare(raw) {
    const { app } = this, { fit, shirtMesh } = app;
    if (!this.enabled || !shirtMesh.visible || !fit.last?.morphTargets || app.atRest ||
        app.activeGLBExport || fit.running || fit.error || fit.applied !== fit.requested) {
      if (this.last || this.mesh?.visible) this.reset();
      return raw?.shirt;
    }
    const start = performance.now();
    const cap = raw || app.captureRaw(true);
    const old = this.last;
    if (old && old.shirt === fit.last && old.geometry === shirtMesh.geometry &&
        old.trousers === fit.garments.trousers && old.material === shirtMesh.material &&
        cap.palette.every((value, i) => value === old.palette[i]) &&
        cap.shirt.every((value, i) => value === old.raw[i])) {
      return old.result?.slice() || cap.shirt;
    }
    if (this.solver?.shirt !== fit.last || this.solver?.trousers !== fit.garments.trousers) {
      this.solver = new ShirtContact(fit.last, fit.garments.trousers);
    }
    const stats = emptyStats();
    let result;
    try {
      if (this.useProxy && this.proxy?.shirt !== fit.last) {
        this.proxy = new ShirtProxy(fit.last, { ...app.data, positions: app.body.positions });
      }
      result = this.solver.solve(cap, app.data.bodyTris, stats, this.useProxy ? this.proxy : null);
    } catch (err) {
      this.reset();
      if (!this.useProxy) throw err;
      this.useProxy = false;
      this.proxy = null;
      app.onState?.(app.state);
      app.onProxyError?.(err);
      // Retry the original live solver on the exact same unmodified pose.
      return this.prepare(cap);
    }
    if (result === cap.shirt) this.reset();
    else this.show(result, cap);
    this.last = {
      shirt: fit.last, trousers: fit.garments.trousers, material: shirtMesh.material,
      geometry: shirtMesh.geometry, palette: cap.palette.slice(), raw: cap.shirt.slice(),
      result: result === cap.shirt ? null : result.slice(),
    };
    stats.ms = performance.now() - start;
    this.stats = stats;
    return result;
  }

  show(positions, cap) {
    const { app } = this, source = app.shirtMesh, g = source.geometry;
    const map = g.userData.renderToWelded;
    if (!this.mesh) {
      this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), source.material);
      this.mesh.name = 'Live shirt';
      this.mesh.matrixAutoUpdate = false;
      this.mesh.frustumCulled = false;
      app.scene.add(this.mesh);
    }
    const mesh = this.mesh;
    if (this.source !== g || this.sourceFit !== app.fit.last) {
      mesh.geometry.dispose();
      const geom = mesh.geometry = new THREE.BufferGeometry();
      geom.setIndex(g.index.clone());
      geom.setAttribute('uv', g.attributes.uv.clone());
      for (const key of ['position', 'normal']) {
        geom.setAttribute(key, g.attributes[key].clone().setUsage(THREE.DynamicDrawUsage));
      }
      if (map) geom.userData.renderToWelded = map.slice();
      this.source = g;
      this.sourceFit = app.fit.last;
    }
    if (this.normals?.fit !== app.fit.last) this.normals = new ContactNormals(app.fit.last);
    const normals = this.normals.evaluate(cap.shirt, positions, cap.palette, source.morphTargetInfluences);
    const upload = (key, data) => {
      const attr = mesh.geometry.attributes[key];
      if (map) expandWeldedAttribute(data, map, 3, attr.array);
      else attr.array.set(data);
      attr.needsUpdate = true;
    };
    upload('position', positions);
    upload('normal', normals);
    mesh.material = source.material;
    mesh.castShadow = source.castShadow;
    mesh.receiveShadow = source.receiveShadow;
    app.character.updateMatrix();
    source.updateMatrix();
    mesh.matrix.multiplyMatrices(app.character.matrix, source.matrix);
    mesh.matrixWorldNeedsUpdate = true;
    if (this.layerMask === undefined) this.layerMask = source.layers.mask;
    mesh.layers.mask = this.layerMask;
    source.layers.mask = 0;
    mesh.visible = true;
  }
}
