// Planar cross-sections of a triangle mesh and tape-measure style convex
// outlines.  Pure JS.

/**
 * Intersect triangles with the plane through `o` with unit normal `n`.
 * `e1`, `e2` span the plane.  Returns a flat array [u0, v0, u1, v1, ...] of
 * 2D points (edge crossings).  `triFilter(t)` may reject triangles.
 */
export function planeSection(pos, tris, o, n, e1, e2, triFilter = null, out = []) {
  out.length = 0;
  for (let t = 0; t < tris.length; t += 3) {
    if (triFilter && !triFilter(t / 3)) continue;
    const a = tris[t] * 3, b = tris[t + 1] * 3, c = tris[t + 2] * 3;
    const da = (pos[a] - o[0]) * n[0] + (pos[a + 1] - o[1]) * n[1] + (pos[a + 2] - o[2]) * n[2];
    const db = (pos[b] - o[0]) * n[0] + (pos[b + 1] - o[1]) * n[1] + (pos[b + 2] - o[2]) * n[2];
    const dc = (pos[c] - o[0]) * n[0] + (pos[c + 1] - o[1]) * n[1] + (pos[c + 2] - o[2]) * n[2];
    if ((da > 0) === (db > 0) && (db > 0) === (dc > 0)) continue;
    cross(pos, a, b, da, db, o, e1, e2, out);
    cross(pos, b, c, db, dc, o, e1, e2, out);
    cross(pos, c, a, dc, da, o, e1, e2, out);
  }
  return out;
}

function cross(pos, a, b, da, db, o, e1, e2, out) {
  if ((da > 0) === (db > 0)) return;
  const t = da / (da - db);
  const x = pos[a] + (pos[b] - pos[a]) * t - o[0];
  const y = pos[a + 1] + (pos[b + 1] - pos[a + 1]) * t - o[1];
  const z = pos[a + 2] + (pos[b + 2] - pos[a + 2]) * t - o[2];
  out.push(x * e1[0] + y * e1[1] + z * e1[2], x * e2[0] + y * e2[1] + z * e2[2]);
}

/** Convex hull (Andrew monotone chain) of flat [u,v,...]; CCW, flat output. */
export function convexHull(pts) {
  const n = pts.length / 2;
  if (n < 3) return pts.slice();
  const idx = new Array(n);
  for (let i = 0; i < n; i++) idx[i] = i;
  idx.sort((a, b) => pts[a * 2] - pts[b * 2] || pts[a * 2 + 1] - pts[b * 2 + 1]);
  const h = [];
  const turn = (i, j, k) => (pts[j * 2] - pts[i * 2]) * (pts[k * 2 + 1] - pts[i * 2 + 1]) -
    (pts[j * 2 + 1] - pts[i * 2 + 1]) * (pts[k * 2] - pts[i * 2]);
  for (let s = 0; s < n; s++) {
    const i = idx[s];
    while (h.length >= 2 && turn(h[h.length - 2], h[h.length - 1], i) <= 1e-14) h.pop();
    h.push(i);
  }
  const lower = h.length + 1;
  for (let s = n - 2; s >= 0; s--) {
    const i = idx[s];
    while (h.length >= lower && turn(h[h.length - 2], h[h.length - 1], i) <= 1e-14) h.pop();
    h.push(i);
  }
  h.pop();
  const out = new Array(h.length * 2);
  for (let i = 0; i < h.length; i++) { out[i * 2] = pts[h[i] * 2]; out[i * 2 + 1] = pts[h[i] * 2 + 1]; }
  return out;
}

export function perimeter(poly) {
  let p = 0;
  const n = poly.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    p += Math.hypot(poly[j * 2] - poly[i * 2], poly[j * 2 + 1] - poly[i * 2 + 1]);
  }
  return p;
}

/**
 * Offset a convex CCW polygon outward by d with rounded corners: returns a
 * dense closed polyline (flat).  Its perimeter is perimeter(poly) + 2*pi*d.
 */
export function offsetConvex(poly, d, arcStep = 0.35) {
  const n = poly.length / 2;
  const out = [];
  for (let i = 0; i < n; i++) {
    const h = (i + n - 1) % n, j = (i + 1) % n;
    const ax = poly[i * 2] - poly[h * 2], ay = poly[i * 2 + 1] - poly[h * 2 + 1];
    const bx = poly[j * 2] - poly[i * 2], by = poly[j * 2 + 1] - poly[i * 2 + 1];
    // outward normal of an edge (dx,dy) of a CCW polygon is (dy,-dx)
    const a0 = Math.atan2(-ax, ay);
    let a1 = Math.atan2(-bx, by);
    while (a1 < a0) a1 += Math.PI * 2;
    if (a1 - a0 > Math.PI) a1 = a0; // numerical guard (collinear / reflex)
    const steps = Math.max(1, Math.ceil((a1 - a0) / arcStep));
    for (let s = 0; s <= steps; s++) {
      const a = a0 + (a1 - a0) * s / steps;
      out.push(poly[i * 2] + d * Math.cos(a), poly[i * 2 + 1] + d * Math.sin(a));
    }
  }
  return out;
}

/**
 * Arc-length parametrisation of a closed polyline.  Returns an object with
 * at(s, out) -> point at arc length s (wraps), and `length`.
 */
export function closedCurve(poly) {
  const n = poly.length / 2;
  const cum = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    cum[i + 1] = cum[i] + Math.hypot(poly[j * 2] - poly[i * 2], poly[j * 2 + 1] - poly[i * 2 + 1]);
  }
  const length = cum[n];
  return {
    length,
    at(s, out) {
      s = ((s % length) + length) % length;
      let lo = 0, hi = n;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= s) lo = m; else hi = m; }
      const j = (lo + 1) % n;
      const seg = cum[lo + 1] - cum[lo];
      const t = seg > 0 ? (s - cum[lo]) / seg : 0;
      out[0] = poly[lo * 2] + (poly[j * 2] - poly[lo * 2]) * t;
      out[1] = poly[lo * 2 + 1] + (poly[j * 2 + 1] - poly[lo * 2 + 1]) * t;
      return out;
    },
    /** arc length of the point where the ray from `c` in direction angle `a` exits */
    arcAtAngle(cx, cy, a) {
      const dx = Math.cos(a), dy = Math.sin(a);
      let bestT = -1, bestS = 0;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const px = poly[i * 2] - cx, py = poly[i * 2 + 1] - cy;
        const ex = poly[j * 2] - poly[i * 2], ey = poly[j * 2 + 1] - poly[i * 2 + 1];
        const den = dx * ey - dy * ex;
        if (Math.abs(den) < 1e-12) continue;
        const t = (px * ey - py * ex) / den;
        const u = (px * dy - py * dx) / den;
        if (t > 0 && u >= 0 && u <= 1 && t > bestT) { bestT = t; bestS = cum[i] + u * (cum[i + 1] - cum[i]); }
      }
      return bestS;
    },
    /** where the curve crosses the line u = u0: [{ s: arc length, v }], in curve order */
    crossU(u0) {
      const out = [];
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n, a = poly[i * 2] - u0, b = poly[j * 2] - u0;
        if ((a > 0) === (b > 0)) continue;
        const t = a / (a - b);
        out.push({ s: cum[i] + t * (cum[i + 1] - cum[i]), v: poly[i * 2 + 1] + (poly[j * 2 + 1] - poly[i * 2 + 1]) * t });
      }
      return out;
    },
  };
}
