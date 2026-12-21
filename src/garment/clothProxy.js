// Coarsen in pattern space, never in 3D. An arm against a rib cage can be
// less than a millimetre away from a different piece of the same shirt.
import { bindShirtAnchors } from './anchors.js';

export function sewnProxy(shirt) {
  const { grids, index, positions } = shirt, n = positions.length / 3;
  if (!grids?.length) throw new Error('Missing sewn shirt grids');
  const local = new Int32Array(n).fill(-1), source = [], faces = [];
  const ends = new Int32Array(n * 2).fill(-1);
  function keep(i) {
    if (local[i] < 0) { local[i] = source.length; source.push(i); }
    ends[2*i] = ends[2*i+1] = local[i];
    return local[i];
  }
  function split(i, a, b) {
    ends[2*i] = keep(a);
    ends[2*i+1] = keep(b);
  }
  let offset = 0;
  for (const { rows, cols, flip, ids } of grids) {
    const at = (i,j) => ids[i*(cols+1)+j];
    const tri = (a,b,c) => faces.push(keep(a), keep(flip ? c : b), keep(flip ? b : c));
    const h = rows - rows%2, w = cols - cols%2;
    for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) {
      const center = at(y+1,x+1), ring = [];
      function side(a,m,b,border) {
        ring.push(a);
        if (border) ring.push(m);
        else split(m,a,b);
      }
      const a = at(y,x), b = at(y,x+2), c = at(y+2,x+2), d = at(y+2,x);
      side(a,at(y,x+1),b,y === 0);
      side(b,at(y+1,x+2),c,x+2 === w);
      side(c,at(y+2,x+1),d,y+2 === h);
      side(d,at(y+1,x),a,x === 0);
      if (ring.length === 4) {
        tri(a,b,c); tri(a,c,d); split(center,a,c);
      } else {
        // Full border resolution keeps all seam IDs and every cuff point.
        for (let j = 0; j < ring.length; j++) tri(center,ring[j],ring[(j+1)%ring.length]);
      }
    }
    // Odd trailing rows/columns meet an unabridged border.
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
      if (x < w && y < h) continue;
      const a = at(y,x), b = at(y,x+1), c = at(y+1,x+1), d = at(y+1,x);
      tri(a,b,c); tri(a,c,d);
    }
    offset += rows * cols * 6;
  }
  // Neck binding uses a different triangulation, retained at full resolution.
  for (; offset < index.length; offset++) faces.push(keep(index[offset]));
  if (ends.includes(-1) || faces.length % 3) throw new Error('Incomplete sewn transfer');
  const m = source.length, edges = new Map(), springs = [];
  function spring(i,j,k) {
    const a = 3*source[i], b = 3*source[j];
    const rest = Math.hypot(positions[a]-positions[b],positions[a+1]-positions[b+1],positions[a+2]-positions[b+2]);
    if (!(rest > 0)) throw new Error('Degenerate sewn edge');
    springs.push({i,j,k,rest});
  }
  for (let f = 0; f < faces.length; f += 3) for (let r = 0; r < 3; r++) {
    const i = faces[f+r], j = faces[f+(r+1)%3], third = faces[f+(r+2)%3];
    const key = Math.min(i,j)*m + Math.max(i,j);
    const edge = edges.get(key);
    if (!edge) {
      spring(i,j,0.32);
      edges.set(key,{i,j,third});
    } else {
      if (edge.closed || edge.i !== j) throw new Error('Inconsistent proxy seam winding');
      // A weaker spring across the hinge resists excessive bending.
      spring(edge.third,third,0.12);
      edge.closed = true;
    }
  }
  for (const {i,j,closed} of edges.values()) {
    if (!closed && !(shirt.boundary[source[i]] && shirt.boundary[source[j]])) throw new Error('Open proxy seam');
  }
  return { source: Uint32Array.from(source), index: Uint32Array.from(faces), ends, springs };
}

// Stateless pose-space constraint solve. The only persistent information is
// the rest pattern, its transfer weights and the anatomical support triangles.
// Scrubbing backwards therefore gives the same result as forward playback.
export class ShirtProxy {
  constructor(shirt, input) {
    this.shirt = shirt;
    this.mesh = sewnProxy(shirt);
    this.anchors = bindShirtAnchors(shirt,input);
    this.targets = new Float32Array(shirt.positions.length);
    this.nodes = new Float64Array(3*this.mesh.source.length);
    this.mobile = Uint8Array.from(this.mesh.source, v => !shirt.boundary[v]);
  }

  propose(points, body, rim, wind, q, stats) {
    const {source, ends, springs, index} = this.mesh;
    const {nodes:p, mobile, targets, shirt} = this;
    this.anchors.evaluate(body, targets);
    stats.vertices = source.length;
    stats.faces = index.length/3;
    stats.fineFaces = shirt.index.length/3;
    for (let i = 0; i < source.length; i++) points[source[i]].toArray(p,3*i);
    // Relax stretch, then tether to transported supports and the current
    // detailed pose. The supports supply direction, never a hard skin snap.
    for (let pass = 0; pass < 4; pass++) {
      for (const {i,j,k,rest} of springs) {
        const a = 3*i, b = 3*j, mass = mobile[i]+mobile[j];
        if (!mass) continue;
        const x = p[b]-p[a], y = p[b+1]-p[a+1], z = p[b+2]-p[a+2];
        const l = Math.sqrt(x*x+y*y+z*z);
        if (l < 1e-8) continue;
        const t = k*(l-rest)/(mass*l);
        const u = t*mobile[i], v = t*mobile[j];
        p[a]+=u*x; p[a+1]+=u*y; p[a+2]+=u*z;
        p[b]-=v*x; p[b+1]-=v*y; p[b+2]-=v*z;
      }
      for (let i = 0; i < source.length; i++) {
        if (!mobile[i]) continue;
        const v = source[i], a = 3*i, b = 3*v, base = points[v];
        const x = targets[b]-base.x, y = targets[b+1]-base.y, z = targets[b+2]-base.z;
        const gain = 0.075*this.anchors.confidence[v]*Math.min(1,0.012/(Math.sqrt(x*x+y*y+z*z)||1));
        p[a] += gain*x + 0.24*(base.x-p[a]);
        p[a+1] += gain*y + 0.24*(base.y-p[a+1]);
        p[a+2] += gain*z + 0.24*(base.z-p[a+2]);
      }
    }
    // Transfer displacement only where the detailed upper shirt is inside
    // the body. Smoothing untouched hinges can move a threshold crossing
    // into a neighbouring time interval even when fewer frames look folded.
    for (let i = 0; i < source.length; i++) {
      const pt = points[source[i]];
      p[3*i]-=pt.x; p[3*i+1]-=pt.y; p[3*i+2]-=pt.z;
    }
    const rest = shirt.positions;
    const yMin = shirt.pattern.measurements.scyeHeight - 0.075;
    const u = points[0].clone(), v = u.clone();
    const trial = points.slice();
    stats.proposed = 0;
    for (let i = 0; i < points.length; i++) {
      if (rim[i] || rest[3*i+1] < yMin) continue;
      const pt = points[i], a = 3*ends[2*i], b = 3*ends[2*i+1];
      const inside = wind.count(pt.x,pt.y,pt.z) >= 1 && q.closest(pt.x,pt.y,pt.z,0.05);
      if (!inside || q.dist < 1e-6) continue;
      // Limit lateral sliding to a fraction of the normal correction and
      // fade both to zero as the cloth reaches the skin.
      // Even if a patch is blocked on the next frame, opposite corrections
      // differ by less than 1 mm (2 * 0.45 * hypot(1,0.35) mm).
      const step = Math.min(0.00045,q.dist*1.08);
      const outward = v.set(q.cx,q.cy,q.cz).sub(pt).normalize();
      const delta = u.set(p[a]+p[b],p[a+1]+p[b+1],p[a+2]+p[b+2]).multiplyScalar(0.5);
      delta.addScaledVector(outward,-delta.dot(outward)).clampLength(0,0.35*step);
      delta.addScaledVector(outward,step);
      if (delta.lengthSq() < 1e-12) continue;
      trial[i] = pt.clone().add(delta);
      trial[i].set(Math.fround(trial[i].x),Math.fround(trial[i].y),Math.fround(trial[i].z));
      stats.proposed++;
    }
    return trial;
  }
}
