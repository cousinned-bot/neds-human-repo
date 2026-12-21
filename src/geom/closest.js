// Closest-point / signed-distance queries against a triangle mesh, accelerated
// with a uniform grid.  Pure JS (no three.js) so it runs in the page, in the
// garment worker and in Node.
//
// Sign convention: `sd` is positive outside the surface (along the outward
// normal) and negative inside.  The sign comes from the area-weighted vertex
// normals interpolated at the closest point, which is reliable on a smooth,
// consistently wound mesh such as the body.

export function computeVertexNormals(pos, tris, out) {
  const n = out || new Float32Array(pos.length);
  n.fill(0);
  for (let t = 0; t < tris.length; t += 3) {
    const a = tris[t] * 3, b = tris[t + 1] * 3, c = tris[t + 2] * 3;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
    const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    n[a] += nx; n[a + 1] += ny; n[a + 2] += nz;
    n[b] += nx; n[b + 1] += ny; n[b + 2] += nz;
    n[c] += nx; n[c + 1] += ny; n[c + 2] += nz;
  }
  for (let i = 0; i < n.length; i += 3) {
    const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1;
    n[i] /= l; n[i + 1] /= l; n[i + 2] /= l;
  }
  return n;
}

export class TriMeshQuery {
  /**
   * @param pos     vertex positions (xyz ...)
   * @param tris    triangle vertex indices
   * @param cell    grid cell size in metres
   * @param normals optional vertex normals (computed if omitted)
   */
  constructor(pos, tris, cell = 0.015, normals = null) {
    this.pos = pos;
    this.tris = tris;
    this.cell = cell;
    this.normals = normals || computeVertexNormals(pos, tris);
    const nt = tris.length / 3;
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let i = 0; i < tris.length; i++) {
      const p = tris[i] * 3;
      if (pos[p] < x0) x0 = pos[p]; if (pos[p] > x1) x1 = pos[p];
      if (pos[p + 1] < y0) y0 = pos[p + 1]; if (pos[p + 1] > y1) y1 = pos[p + 1];
      if (pos[p + 2] < z0) z0 = pos[p + 2]; if (pos[p + 2] > z1) z1 = pos[p + 2];
    }
    this.x0 = x0; this.y0 = y0; this.z0 = z0;
    const inv = 1 / cell;
    const nx = this.nx = Math.max(1, Math.floor((x1 - x0) * inv) + 1);
    const ny = this.ny = Math.max(1, Math.floor((y1 - y0) * inv) + 1);
    const nz = this.nz = Math.max(1, Math.floor((z1 - z0) * inv) + 1);
    const counts = new Uint32Array(nx * ny * nz + 1);
    const lo = new Int32Array(nt * 3), hi = new Int32Array(nt * 3);
    for (let t = 0; t < nt; t++) {
      const a = tris[t * 3] * 3, b = tris[t * 3 + 1] * 3, c = tris[t * 3 + 2] * 3;
      for (let k = 0; k < 3; k++) {
        const o = k === 0 ? x0 : k === 1 ? y0 : z0;
        const mn = Math.min(pos[a + k], pos[b + k], pos[c + k]);
        const mx = Math.max(pos[a + k], pos[b + k], pos[c + k]);
        lo[t * 3 + k] = Math.floor((mn - o) * inv);
        hi[t * 3 + k] = Math.floor((mx - o) * inv);
      }
      for (let i = lo[t * 3]; i <= hi[t * 3]; i++)
        for (let j = lo[t * 3 + 1]; j <= hi[t * 3 + 1]; j++)
          for (let k = lo[t * 3 + 2]; k <= hi[t * 3 + 2]; k++) counts[(i * ny + j) * nz + k + 1]++;
    }
    for (let i = 1; i < counts.length; i++) counts[i] += counts[i - 1];
    const items = new Uint32Array(counts[counts.length - 1]);
    const fill = counts.slice(0, counts.length - 1);
    for (let t = 0; t < nt; t++) {
      for (let i = lo[t * 3]; i <= hi[t * 3]; i++)
        for (let j = lo[t * 3 + 1]; j <= hi[t * 3 + 1]; j++)
          for (let k = lo[t * 3 + 2]; k <= hi[t * 3 + 2]; k++) items[fill[(i * ny + j) * nz + k]++] = t;
    }
    this.start = counts;
    this.items = items;
    this.stamp = new Uint32Array(nt);
    this.stampId = 0;
    // result fields
    this.cx = 0; this.cy = 0; this.cz = 0;     // closest point
    this.nxr = 0; this.nyr = 0; this.nzr = 0;  // interpolated unit normal there
    this.b0 = 0; this.b1 = 0; this.b2 = 0;     // barycentric coordinates
    this.tri = -1; this.dist = Infinity; this.sd = Infinity;
  }

  /** Closest point within maxDist.  Returns false when nothing is that close. */
  closest(px, py, pz, maxDist = 0.08) {
    const { pos, tris, cell, nx, ny, nz, start, items, stamp } = this;
    const id = ++this.stampId;
    const inv = 1 / cell;
    const fx = (px - this.x0) * inv, fy = (py - this.y0) * inv, fz = (pz - this.z0) * inv;
    const ci = Math.floor(fx), cj = Math.floor(fy), ck = Math.floor(fz);
    let best = maxDist * maxDist, bt = -1, bx = 0, by = 0, bz = 0, bu = 0, bv = 0, bw = 0;
    const rmax = Math.ceil(maxDist * inv) + 1;
    const cell2 = cell * cell;
    for (let r = 0; r <= rmax; r++) {
      if (r > 0 && Math.sqrt(best) <= (r - 1) * cell) break;
      const i0 = Math.max(0, ci - r), i1 = Math.min(nx - 1, ci + r);
      const j0 = Math.max(0, cj - r), j1 = Math.min(ny - 1, cj + r);
      const k0 = Math.max(0, ck - r), k1 = Math.min(nz - 1, ck + r);
      for (let i = i0; i <= i1; i++) {
        const di = Math.abs(i - ci);
        // distance from the point to this slab of cells (in cells); a cell that is
        // farther away than the best point found so far cannot hold a closer one
        const ex = i > ci ? i - fx : (i < ci ? fx - i - 1 : 0), ex2 = ex * ex;
        if (ex2 * cell2 >= best) continue;
        for (let j = j0; j <= j1; j++) {
          const dj = Math.abs(j - cj);
          const ey = j > cj ? j - fy : (j < cj ? fy - j - 1 : 0), exy2 = ex2 + ey * ey;
          if (exy2 * cell2 >= best) continue;
          for (let k = k0; k <= k1; k++) {
            if (di !== r && dj !== r && Math.abs(k - ck) !== r) continue;
            const ez = k > ck ? k - fz : (k < ck ? fz - k - 1 : 0);
            if ((exy2 + ez * ez) * cell2 >= best) continue;
            const c = (i * ny + j) * nz + k;
            for (let q = start[c], qe = start[c + 1]; q < qe; q++) {
              const t = items[q];
              if (stamp[t] === id) continue;
              stamp[t] = id;
              // --- closest point on triangle (Ericson, Real-Time Collision Detection)
              const ia = tris[t * 3] * 3, ib = tris[t * 3 + 1] * 3, ic = tris[t * 3 + 2] * 3;
              const ax = pos[ia], ay = pos[ia + 1], az = pos[ia + 2];
              const abx = pos[ib] - ax, aby = pos[ib + 1] - ay, abz = pos[ib + 2] - az;
              const acx = pos[ic] - ax, acy = pos[ic + 1] - ay, acz = pos[ic + 2] - az;
              const apx = px - ax, apy = py - ay, apz = pz - az;
              const d1 = abx * apx + aby * apy + abz * apz;
              const d2 = acx * apx + acy * apy + acz * apz;
              let u, v, w;
              if (d1 <= 0 && d2 <= 0) { u = 1; v = 0; w = 0; } else {
                const bpx = apx - abx, bpy = apy - aby, bpz = apz - abz;
                const d3 = abx * bpx + aby * bpy + abz * bpz;
                const d4 = acx * bpx + acy * bpy + acz * bpz;
                if (d3 >= 0 && d4 <= d3) { u = 0; v = 1; w = 0; } else {
                  const vc = d1 * d4 - d3 * d2;
                  if (vc <= 0 && d1 >= 0 && d3 <= 0) { v = d1 / (d1 - d3); u = 1 - v; w = 0; } else {
                    const cpx = apx - acx, cpy = apy - acy, cpz = apz - acz;
                    const d5 = abx * cpx + aby * cpy + abz * cpz;
                    const d6 = acx * cpx + acy * cpy + acz * cpz;
                    if (d6 >= 0 && d5 <= d6) { u = 0; v = 0; w = 1; } else {
                      const vb = d5 * d2 - d1 * d6;
                      if (vb <= 0 && d2 >= 0 && d6 <= 0) { w = d2 / (d2 - d6); u = 1 - w; v = 0; } else {
                        const va = d3 * d6 - d5 * d4;
                        if (va <= 0 && (d4 - d3) >= 0 && (d5 - d6) >= 0) {
                          w = (d4 - d3) / ((d4 - d3) + (d5 - d6)); v = 1 - w; u = 0;
                        } else {
                          const den = 1 / (va + vb + vc);
                          v = vb * den; w = vc * den; u = 1 - v - w;
                        }
                      }
                    }
                  }
                }
              }
              const qx = ax + abx * v + acx * w, qy = ay + aby * v + acy * w, qz = az + abz * v + acz * w;
              const dx = px - qx, dy = py - qy, dz = pz - qz;
              const dd = dx * dx + dy * dy + dz * dz;
              if (dd < best) { best = dd; bt = t; bx = qx; by = qy; bz = qz; bu = u; bv = v; bw = w; }
            }
          }
        }
      }
    }
    if (bt < 0) { this.tri = -1; this.dist = Infinity; this.sd = Infinity; return false; }
    const n = this.normals;
    const ia = tris[bt * 3] * 3, ib = tris[bt * 3 + 1] * 3, ic = tris[bt * 3 + 2] * 3;
    let mx = n[ia] * bu + n[ib] * bv + n[ic] * bw;
    let my = n[ia + 1] * bu + n[ib + 1] * bv + n[ic + 1] * bw;
    let mz = n[ia + 2] * bu + n[ib + 2] * bv + n[ic + 2] * bw;
    const ml = Math.hypot(mx, my, mz) || 1;
    mx /= ml; my /= ml; mz /= ml;
    this.cx = bx; this.cy = by; this.cz = bz;
    this.nxr = mx; this.nyr = my; this.nzr = mz;
    this.b0 = bu; this.b1 = bv; this.b2 = bw;
    this.tri = bt;
    this.dist = Math.sqrt(best);
    const s = (px - bx) * mx + (py - by) * my + (pz - bz) * mz;
    this.sd = s >= 0 ? this.dist : -this.dist;
    return true;
  }
}

/**
 * Inside / outside test that does not depend on surface normals: the winding
 * number of a closed, outward-oriented triangle mesh around a point, counted
 * as signed crossings of the ray from the point towards +X.
 *   0 = outside, 1 = inside, 2 = inside two overlapping parts (e.g. arm pressed into the flank).
 * Triangles are binned on a (y, z) grid so a ray only meets the triangles of its cell.
 */
export class WindingX {
  constructor(pos, tris, cell = 0.01) {
    this.pos = pos; this.tris = tris; this.cell = cell;
    let y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = 0; i < tris.length; i++) {
      const y = pos[tris[i] * 3 + 1], z = pos[tris[i] * 3 + 2];
      if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
    this.y0 = y0; this.z0 = z0;
    const ny = this.ny = Math.max(1, Math.ceil((y1 - y0) / cell) + 1), nz = this.nz = Math.max(1, Math.ceil((z1 - z0) / cell) + 1);
    const start = new Uint32Array(ny * nz + 1);
    const nt = tris.length / 3, box = new Int32Array(nt * 4);
    for (let t = 0; t < nt; t++) {
      const a = tris[t * 3] * 3, b = tris[t * 3 + 1] * 3, c = tris[t * 3 + 2] * 3;
      const iy0 = Math.floor((Math.min(pos[a + 1], pos[b + 1], pos[c + 1]) - y0) / cell), iy1 = Math.floor((Math.max(pos[a + 1], pos[b + 1], pos[c + 1]) - y0) / cell);
      const iz0 = Math.floor((Math.min(pos[a + 2], pos[b + 2], pos[c + 2]) - z0) / cell), iz1 = Math.floor((Math.max(pos[a + 2], pos[b + 2], pos[c + 2]) - z0) / cell);
      box[t * 4] = iy0; box[t * 4 + 1] = iy1; box[t * 4 + 2] = iz0; box[t * 4 + 3] = iz1;
      for (let iy = iy0; iy <= iy1; iy++) for (let iz = iz0; iz <= iz1; iz++) start[iy * nz + iz + 1]++;
    }
    for (let i = 0; i < ny * nz; i++) start[i + 1] += start[i];
    const items = new Uint32Array(start[ny * nz]), fill = start.slice(0, ny * nz);
    for (let t = 0; t < nt; t++) {
      for (let iy = box[t * 4]; iy <= box[t * 4 + 1]; iy++) for (let iz = box[t * 4 + 2]; iz <= box[t * 4 + 3]; iz++) items[fill[iy * nz + iz]++] = t;
    }
    this.start = start; this.items = items;
  }

  /** Winding number around (px, py, pz).  dir = -1 casts the ray towards -X (same result on a closed mesh). */
  count(px, py, pz, dir = 1) {
    // a tiny fixed offset keeps the ray off mesh edges and vertices
    const y = py + 1.2345e-7, z = pz + 2.3456e-7;
    const iy = Math.floor((y - this.y0) / this.cell), iz = Math.floor((z - this.z0) / this.cell);
    if (iy < 0 || iz < 0 || iy >= this.ny || iz >= this.nz) return 0;
    const { pos, tris, start, items } = this;
    let wn = 0;
    for (let n = start[iy * this.nz + iz]; n < start[iy * this.nz + iz + 1]; n++) {
      const t = items[n] * 3, a = tris[t] * 3, b = tris[t + 1] * 3, c = tris[t + 2] * 3;
      const ay = pos[a + 1] - y, az = pos[a + 2] - z, by = pos[b + 1] - y, bz = pos[b + 2] - z, cy = pos[c + 1] - y, cz = pos[c + 2] - z;
      const w0 = by * cz - bz * cy, w1 = cy * az - cz * ay, w2 = ay * bz - az * by;
      const s = w0 + w1 + w2;               // twice the projected area = x component of the face normal
      if (s === 0) continue;
      if (s > 0 ? (w0 < 0 || w1 < 0 || w2 < 0) : (w0 > 0 || w1 > 0 || w2 > 0)) continue;
      const x = (w0 * pos[a] + w1 * pos[b] + w2 * pos[c]) / s;
      if (dir > 0 ? x > px : x < px) wn += (s > 0) === (dir > 0) ? 1 : -1;     // leaving the solid: +1, entering: -1
    }
    return wn;
  }
}
