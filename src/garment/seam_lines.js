// Pure-JS seam and hem edge extraction + stitch styling from a garment's seam-split UV topology.
// Zero three.js or DOM dependency: works in Node tests, workers and the browser.
// Adds zero extra vertices or triangles; returns numeric [r, g, b, a] tuples (no CSS strings)
// for pure-JS deterministic SDF rasterisation onto the per-garment 1024x1024 baseColor atlas.
import { srgbLuma } from '../appearance.js';

function hexToRgb(hex) {
  const s = typeof hex === 'string' && hex.length === 7 ? hex : '#808080';
  return [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16)];
}
const clampByte = (v) => (v < 0 ? 0 : (v > 255 ? 255 : Math.round(v)));
const mixRgb = (a, b, t) => [
  clampByte(a[0] + (b[0] - a[0]) * t),
  clampByte(a[1] + (b[1] - a[1]) * t),
  clampByte(a[2] + (b[2] - a[2]) * t),
];
const rgba = (rgb, a = 1) => [rgb[0], rgb[1], rgb[2], a];

/**
 * Extract classified panel seam and open hem polylines from a fitted garment's seam-split UVs.
 *
 * Edge classification (`bandParts` defaults to `{ 4 }` for tee neckband / trousers waistband;
 * multi-panel outer garments with different part IDs must pass their own `bandParts` set):
 *   - logUse === 1: open cut edge -> 'bandHem' (band part rim) or 'wideHem' (bottom/cuff/leg hem)
 *   - logUse >= 2 && renUse === 1: UV-split sewn seam ->
 *       'bandJoin'  (band part to same band part: centre-back join of neckband/waistband)
 *       'bandSeam'  (band part to body/leg panel, on both sides)
 *       'wrapSeam'  (same non-band panel wrapping around itself: sleeve underarm)
 *       'panelSeam' (distinct non-band panels: side, shoulder, armscye, outseam, inseam, crotch)
 *
 * Returns an array of polylines:
 *   { part, otherPart, kind, closed, uv: Float32Array (2*n), normal: Float32Array (2*n), miter: Float32Array (2*n), lengthM }
 * where `normal` is the unit inward 2D UV normal pointing into `part`, and `miter` is clamped to 1.35.
 */
export function extractSeamLines(fit, opts = {}) {
  const { renderIndex, renderToWelded, renderUV, renderPart, uvScale } = fit || {};
  if (!renderIndex || !renderToWelded || !renderUV || !renderPart || !(uvScale > 0)) return [];
  const bandSet = opts.bandParts instanceof Set
    ? opts.bandParts
    : (Array.isArray(opts.bandParts) ? new Set(opts.bandParts) : new Set([4]));
  const isBand = (pid) => bandSet.has(pid);

  let nvW = 0;
  for (let i = 0; i < renderToWelded.length; i++) if (renderToWelded[i] >= nvW) nvW = renderToWelded[i] + 1;
  const nvR = renderToWelded.length;
  const logUse = new Map();
  const logParts = new Map();
  const renUse = new Map();

  for (let t = 0; t < renderIndex.length; t += 3) {
    const tri = [renderIndex[t], renderIndex[t + 1], renderIndex[t + 2]];
    const pid = renderPart[tri[0]];
    for (let k = 0; k < 3; k++) {
      const a = tri[k], b = tri[(k + 1) % 3];
      const rk = a < b ? a * nvR + b : b * nvR + a;
      renUse.set(rk, (renUse.get(rk) || 0) + 1);
      const wa = renderToWelded[a], wb = renderToWelded[b];
      const lk = wa < wb ? wa * nvW + wb : wb * nvW + wa;
      logUse.set(lk, (logUse.get(lk) || 0) + 1);
      let lp = logParts.get(lk);
      if (!lp) { lp = [pid]; logParts.set(lk, lp); } else lp.push(pid);
    }
  }

  // Collect directed boundary edges grouped by (part, kind)
  const edges = [];
  for (let t = 0; t < renderIndex.length; t += 3) {
    const tri = [renderIndex[t], renderIndex[t + 1], renderIndex[t + 2]];
    const pid = renderPart[tri[0]];
    for (let k = 0; k < 3; k++) {
      const a = tri[k], b = tri[(k + 1) % 3], c = tri[(k + 2) % 3];
      const wa = renderToWelded[a], wb = renderToWelded[b];
      const lk = wa < wb ? wa * nvW + wb : wb * nvW + wa;
      const lu = logUse.get(lk) || 0;
      const rk = a < b ? a * nvR + b : b * nvR + a;
      const ru = renUse.get(rk) || 0;
      let kind = null, otherPart = -1;
      if (lu === 1) {
        kind = isBand(pid) ? 'bandHem' : 'wideHem';
      } else if (lu >= 2 && ru === 1) {
        const lp = logParts.get(lk);
        otherPart = pid;
        for (let i = 0; i < lp.length; i++) if (lp[i] !== pid) { otherPart = lp[i]; break; }
        if (isBand(pid) && pid === otherPart) kind = 'bandJoin';
        else if (isBand(pid) || isBand(otherPart)) kind = 'bandSeam';
        else if (pid === otherPart) kind = 'wrapSeam';
        else kind = 'panelSeam';
      } else {
        continue;
      }
      const ax = renderUV[a * 2], ay = renderUV[a * 2 + 1];
      const bx = renderUV[b * 2], by = renderUV[b * 2 + 1];
      const cx = renderUV[c * 2], cy = renderUV[c * 2 + 1];
      const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy);
      if (len < 1e-9) continue;
      const tx = dx / len, ty = dy / len;
      let nx = -ty, ny = tx;
      if (nx * (cx - ax) + ny * (cy - ay) < 0) { nx = -nx; ny = -ny; }
      edges.push({ a, b, part: pid, otherPart, kind, tx, ty, nx, ny, len, used: false });
    }
  }

  // Index edges by (start vertex, part, kind)
  const byStart = new Map();
  const byEnd = new Map();
  const eKey = (v, part, kind) => `${v}:${part}:${kind}`;
  edges.forEach((e, idx) => {
    const sk = eKey(e.a, e.part, e.kind);
    let sl = byStart.get(sk); if (!sl) { sl = []; byStart.set(sk, sl); } sl.push(idx);
    const ek = eKey(e.b, e.part, e.kind);
    let el = byEnd.get(ek); if (!el) { el = []; byEnd.set(ek, el); } el.push(idx);
  });

  const COS_MIN = 0.35; // split polylines at corners sharper than ~70 deg
  const pickBest = (list, refTx, refTy) => {
    let best = -1, bestDot = COS_MIN;
    if (!list) return -1;
    for (let i = 0; i < list.length; i++) {
      const idx = list[i], e = edges[idx];
      if (e.used) continue;
      const d = refTx * e.tx + refTy * e.ty;
      if (d > bestDot) { bestDot = d; best = idx; }
    }
    return best;
  };

  const lines = [];
  for (let i = 0; i < edges.length; i++) {
    if (edges[i].used) continue;
    edges[i].used = true;
    const chain = [edges[i]];
    while (true) {
      const last = chain[chain.length - 1];
      const ni = pickBest(byStart.get(eKey(last.b, last.part, last.kind)), last.tx, last.ty);
      if (ni < 0) break;
      edges[ni].used = true;
      chain.push(edges[ni]);
    }
    while (true) {
      const first = chain[0];
      const pi = pickBest(byEnd.get(eKey(first.a, first.part, first.kind)), first.tx, first.ty);
      if (pi < 0) break;
      edges[pi].used = true;
      chain.unshift(edges[pi]);
    }

    const first = chain[0], last = chain[chain.length - 1];
    const closed = last.b === first.a && (last.tx * first.tx + last.ty * first.ty) > COS_MIN;
    const nVerts = closed ? chain.length : chain.length + 1;
    const uv = new Float32Array(nVerts * 2);
    const normal = new Float32Array(nVerts * 2);
    const miter = new Float32Array(nVerts * 2);
    let lenUV = 0;
    for (let k = 0; k < chain.length; k++) lenUV += chain[k].len;

    const verts = new Int32Array(nVerts);
    for (let k = 0; k < chain.length; k++) verts[k] = chain[k].a;
    if (!closed) verts[chain.length] = last.b;

    const MITER_MAX = 1.35;
    for (let k = 0; k < nVerts; k++) {
      const v = verts[k];
      uv[k * 2] = renderUV[v * 2];
      uv[k * 2 + 1] = renderUV[v * 2 + 1];
      let e0 = null, e1 = null;
      if (closed) {
        e0 = chain[(k + chain.length - 1) % chain.length];
        e1 = chain[k];
      } else {
        if (k > 0) e0 = chain[k - 1];
        if (k < chain.length) e1 = chain[k];
      }
      if (e0 && e1) {
        let sx = e0.nx + e1.nx, sy = e0.ny + e1.ny;
        const sl = Math.hypot(sx, sy);
        if (sl < 1e-6) { sx = e1.nx; sy = e1.ny; } else { sx /= sl; sy /= sl; }
        normal[k * 2] = sx; normal[k * 2 + 1] = sy;
        const denom = Math.max(1 / MITER_MAX, sx * e1.nx + sy * e1.ny);
        const sc = 1 / denom;
        miter[k * 2] = sx * sc; miter[k * 2 + 1] = sy * sc;
      } else {
        const e = e0 || e1;
        normal[k * 2] = e.nx; normal[k * 2 + 1] = e.ny;
        miter[k * 2] = e.nx; miter[k * 2 + 1] = e.ny;
      }
    }

    lines.push({
      part: first.part,
      otherPart: first.otherPart,
      kind: first.kind,
      closed,
      uv,
      normal,
      miter,
      lengthM: lenUV / uvScale,
    });
  }
  return lines;
}

/** Summarise extracted seam lines by kind: { count, lengthM }. */
export function summarizeSeamLines(lines) {
  const out = {};
  for (const l of lines) {
    let s = out[l.kind];
    if (!s) { s = { count: 0, lengthM: 0 }; out[l.kind] = s; }
    s.count++;
    s.lengthM += l.lengthM;
  }
  return out;
}

/**
 * Compute adaptive numeric [r, g, b, a] thread, shadow, hole, seam-ditch, soft-AO,
 * ridge-highlight, fold-crease and restrained wear-fade colours from base hex + fabric.
 * Stays legible from pure black (#000000) to pure white (#ffffff), with classic warm
 * golden-ochre contrast topstitching on medium/dark indigo denim.
 */
export function adaptiveThreadPalette(baseHex, fabric) {
  const rgb = hexToRgb(baseHex);
  const luma = srgbLuma(baseHex);
  const isIndigoDenim = fabric === 'denim' && rgb[2] > rgb[0] * 1.06 && luma < 0.65;
  let threadRgb, threadAlpha = 0.94, ditchRgb, ditchAlpha = 0.50, highlightRgb, highlightAlpha = 0.18;
  let wearRgb;

  if (isIndigoDenim) {
    threadRgb = [218, 162, 68]; // warm gold-ochre contrast denim topstitch
    threadAlpha = 0.98;
    ditchRgb = mixRgb(rgb, [6, 10, 16], 0.66);
    ditchAlpha = 0.62;
    highlightRgb = mixRgb(rgb, [215, 224, 236], 0.30);
    highlightAlpha = 0.25;
    wearRgb = mixRgb(rgb, [168, 184, 206], 0.62); // classic faded dusty indigo weft show-through
  } else if (luma < 0.12) {
    // Near-black (e.g. #141414 leather or charcoal): warm-grey thread & subtle bevel highlight
    threadRgb = mixRgb(rgb, [196, 190, 180], 0.46);
    threadAlpha = 0.95;
    ditchRgb = [0, 0, 0];
    ditchAlpha = 0.70;
    highlightRgb = mixRgb(rgb, [178, 174, 170], 0.30);
    highlightAlpha = 0.32;
    wearRgb = fabric === 'leather' ? mixRgb(rgb, [104, 92, 82], 0.55) : mixRgb(rgb, [98, 96, 94], 0.52);
  } else if (luma < 0.28) {
    threadRgb = mixRgb(rgb, [224, 218, 208], 0.42);
    threadAlpha = 0.94;
    ditchRgb = mixRgb(rgb, [0, 0, 0], 0.62);
    ditchAlpha = 0.56;
    highlightRgb = mixRgb(rgb, [230, 226, 220], 0.25);
    highlightAlpha = 0.23;
    const gray = clampByte(luma * 255 + 64);
    wearRgb = mixRgb(rgb, [gray, gray, gray], 0.55);
  } else if (luma > 0.78) {
    // White / ivory: refined cool-taupe tonal thread & clean shadow ditch; wear softens to warm pale grey-cream
    threadRgb = mixRgb(rgb, [82, 86, 94], 0.30);
    threadAlpha = 0.90;
    ditchRgb = mixRgb(rgb, [54, 58, 66], 0.38);
    ditchAlpha = 0.44;
    highlightRgb = [255, 255, 255];
    highlightAlpha = 0.16;
    wearRgb = mixRgb(rgb, [214, 208, 198], 0.58);
  } else {
    // Mid-tone: warm tonal lift for thread paired with crisp darkened ditch & needle holes
    threadRgb = mixRgb(rgb, [246, 242, 234], 0.38);
    threadAlpha = 0.94;
    ditchRgb = mixRgb(rgb, [6, 8, 12], 0.54);
    ditchAlpha = 0.54;
    highlightRgb = mixRgb(rgb, [248, 246, 240], 0.25);
    highlightAlpha = 0.22;
    const lift = clampByte(Math.min(242, luma * 255 + 58));
    wearRgb = fabric === 'leather'
      ? mixRgb(rgb, [Math.min(245, rgb[0] + 54), Math.min(240, rgb[1] + 46), Math.min(232, rgb[2] + 34)], 0.58)
      : mixRgb(rgb, [lift, lift - 2, lift - 4], 0.55);
  }

  const holeRgb = luma < 0.12 ? [0, 0, 0] : mixRgb(rgb, [4, 6, 8], 0.74);
  const foldRgb = luma < 0.12 ? [0, 0, 0] : mixRgb(rgb, [8, 10, 14], 0.44);
  const aoRgb = luma < 0.12 ? [0, 0, 0] : mixRgb(rgb, [6, 8, 12], 0.62);
  const isHeavy = fabric === 'denim' || fabric === 'canvas' || fabric === 'leather';
  if (isHeavy) {
    ditchAlpha = Math.min(0.72, ditchAlpha + 0.08);
    highlightAlpha = Math.min(0.36, highlightAlpha + 0.06);
  }
  return {
    baseRgb: rgb,
    wearRgb,
    thread: rgba(threadRgb, threadAlpha),
    shadow: rgba(holeRgb, luma < 0.12 ? 0.58 : 0.64),
    hole: rgba(holeRgb, luma < 0.12 ? 0.80 : 0.86),
    ditch: rgba(ditchRgb, ditchAlpha),
    // Soft ambient seam darkening baked into baseColor (replaces separate 1024x1024 aoMap so
    // Blender 5.2 EEVEE renders matching depth while staying under the 40 MiB VRAM+mip budget).
    ditchAo: rgba(aoRgb, luma > 0.78 ? 0.18 : (isHeavy ? 0.28 : 0.22)),
    highlight: rgba(highlightRgb, highlightAlpha),
    fold: rgba(foldRgb, luma < 0.12 ? 0.48 : 0.34),
    foldAo: rgba(aoRgb, luma > 0.78 ? 0.12 : 0.18),
    isHeavy,
    isIndigoDenim,
    luma,
  };
}

/**
 * Physical-scale stitch & crease specification (metres) for a given garment slot, fabric and polyline.
 * Returns { ditchM, edgeShadeM, foldOffsetM, highlightOffsetM, dashM, gapM, widthM, wearWidthM, wearGain, rows: number[] }.
 */
export function stitchSpecFor(fabric, slotKey, kind, part, otherPart = -1, bandParts = null) {
  const isShirt = slotKey === 'shirt';
  const isHeavy = fabric === 'denim' || fabric === 'canvas' || fabric === 'leather';
  const isKnit = fabric === 'cotton-jersey' || fabric === 'wool-knit';
  const isBandPart = bandParts instanceof Set ? bandParts.has(part) : part === 4;
  const dashM = fabric === 'wool-knit' ? 0.0052 : (isHeavy ? 0.0048 : 0.0044);
  const gapM = fabric === 'wool-knit' ? 0.0032 : (isHeavy ? 0.0029 : 0.0027);
  const widthM = isHeavy ? 0.00155 : 0.00135;

  if (kind === 'wideHem') {
    if (isShirt) {
      const rows = (isKnit || isHeavy) ? [0.013, 0.017] : [0.0145];
      return { ditchM: 0, edgeShadeM: 0.0024, foldOffsetM: 0.0195, highlightOffsetM: 0.0025, dashM, gapM, widthM, wearWidthM: 0.018, wearGain: 1.0, rows };
    }
    const rows = (fabric === 'denim' || fabric === 'canvas') ? [0.0135, 0.0175] : [0.016];
    return { ditchM: 0, edgeShadeM: 0.0026, foldOffsetM: 0.022, highlightOffsetM: 0.0027, dashM, gapM, widthM, wearWidthM: 0.022, wearGain: 1.15, rows };
  }
  if (kind === 'bandHem') {
    return { ditchM: 0, edgeShadeM: 0.0020, foldOffsetM: 0, highlightOffsetM: 0.002, dashM, gapM, widthM: widthM * 0.95, wearWidthM: 0.011, wearGain: 0.95, rows: isShirt ? [] : [0.0046] };
  }
  if (kind === 'bandSeam') {
    if (isBandPart) {
      return { ditchM: 0.0028, edgeShadeM: 0, foldOffsetM: 0, highlightOffsetM: 0.0024, dashM, gapM, widthM: widthM * 0.95, wearWidthM: 0.010, wearGain: 0.85, rows: isShirt ? [] : [0.0046] };
    }
    const rows = (isShirt && (isKnit || isHeavy)) ? [0.0044, 0.0080] : [0.0048];
    return { ditchM: 0.0030, edgeShadeM: 0, foldOffsetM: 0, highlightOffsetM: 0.0026, dashM, gapM, widthM, wearWidthM: 0.013, wearGain: 0.95, rows };
  }
  if (kind === 'panelSeam') {
    if (isHeavy) {
      const fellSide = otherPart < 0 || part < otherPart;
      return { ditchM: 0.0028, edgeShadeM: 0, foldOffsetM: 0, highlightOffsetM: 0.0024, dashM, gapM, widthM, wearWidthM: fellSide ? 0.015 : 0.010, wearGain: fellSide ? 1.0 : 0.72, rows: fellSide ? [0.0046, 0.0084] : [] };
    }
    return { ditchM: 0.0026, edgeShadeM: 0, foldOffsetM: 0, highlightOffsetM: 0.0022, dashM, gapM, widthM, wearWidthM: 0.011, wearGain: 0.78, rows: [0.0048] };
  }
  // 'wrapSeam' (sleeve underarm) and 'bandJoin' (centre-back collar/waistband join)
  return { ditchM: 0.0024, edgeShadeM: 0, foldOffsetM: 0, highlightOffsetM: 0.0020, dashM, gapM, widthM: widthM * 0.92, wearWidthM: 0.009, wearGain: 0.60, rows: [0.0044] };
}
