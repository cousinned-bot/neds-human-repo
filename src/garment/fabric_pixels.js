// Pure-JS deterministic seamless procedural PBR fabric pixel synthesis (CC0 1.0, original).
// Zero three.js or DOM dependency: works in Node tests, workers and the browser.
//
// Stated texel density:
//   FABRIC_TILE_PX = 256 px  over  FABRIC_TILE_M = 0.08 m  (8 cm x 8 cm physical tile)
//   => FABRIC_TEXEL_DENSITY_PX_PER_M = 3,200 px/m (32 px/cm, 3.2 px/mm).
//
// Normal map convention: standard glTF 2.0 / OpenGL tangent space with flipY = false
// (+u = right = +x, +v = down = +y):
//   nx = -dh/dx, ny = +dh/dy, nz = 1 (normalised).
// Paired with normalScale = (+s, -s) on meshes without explicit vertex TANGENT attributes,
// matching GLTFLoader and avoiding a Y-flip canvas copy inside GLTFExporter so shared fabric
// images deduplicate across garments.
//
// Metallic-roughness map convention: glTF 2.0 packed RGBA with R = 255, G = roughness, B = 0.
// Every fabric's quantized G mean is >= FABRIC_PRESETS[fabric].roughness so
//   material.roughness = userRoughness / roughMean <= 1.0
// reproduces the fabric's preset roughness without clamping.
import { FABRIC_PRESETS } from './material.js';

export const FABRIC_TILE_PX = 256;
export const FABRIC_TILE_M = 0.08;
export const FABRIC_TEXEL_DENSITY_PX_PER_M = FABRIC_TILE_PX / FABRIC_TILE_M; // 3200 px/m

export const FABRIC_SHADING = {
  'cotton-jersey': { normalScale: 1.55, sheen: 0.24, sheenRoughness: 0.72, roughMin: 0.84, roughMax: 1.00, normStrength: 0.55 },
  denim:           { normalScale: 2.65, sheen: 0.14, sheenRoughness: 0.68, roughMin: 0.80, roughMax: 1.00, normStrength: 0.54 },
  twill:           { normalScale: 2.60, sheen: 0.14, sheenRoughness: 0.62, roughMin: 0.86, roughMax: 1.00, normStrength: 0.21 },
  'wool-knit':     { normalScale: 2.35, sheen: 0.36, sheenRoughness: 0.80, roughMin: 0.89, roughMax: 1.00, normStrength: 0.72 },
  leather:         { normalScale: 2.20, sheen: 0.04, sheenRoughness: 0.50, roughMin: 0.60, roughMax: 1.00, normStrength: 0.48 },
  canvas:          { normalScale: 2.40, sheen: 0.16, sheenRoughness: 0.74, roughMin: 0.88, roughMax: 1.00, normStrength: 0.46 },
};

function mulberry32(seed) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function periodicGrid(period, seed) {
  const r = mulberry32(seed), g = new Float32Array(period * period);
  for (let i = 0; i < g.length; i++) g[i] = r();
  return { period, g };
}

function samplePeriodic(grid, u, v) {
  const P = grid.period, g = grid.g;
  const fx = ((u * P) % P + P) % P, fy = ((v * P) % P + P) % P;
  const x0 = Math.floor(fx), y0 = Math.floor(fy);
  const x1 = (x0 + 1) % P, y1 = (y0 + 1) % P;
  const tx = fx - x0, ty = fy - y0;
  const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
  const a = g[y0 * P + x0], b = g[y0 * P + x1], c = g[y1 * P + x0], d = g[y1 * P + x1];
  return (a + (b - a) * sx) + ((c + (d - c) * sx) - (a + (b - a) * sx)) * sy;
}

function periodic1D(period, seed) {
  const r = mulberry32(seed), g = new Float32Array(period);
  for (let i = 0; i < period; i++) g[i] = r();
  return { period, g };
}

function samplePeriodic1D(line, t) {
  const P = line.period, g = line.g;
  const f = ((t * P) % P + P) % P;
  const i0 = Math.floor(f), i1 = (i0 + 1) % P;
  const s = f - i0, ss = s * s * (3 - 2 * s);
  return g[i0] + (g[i1] - g[i0]) * ss;
}

function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
function smoothstep(e0, e1, x) { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); }
function fract(x) { return x - Math.floor(x); }
function byte01(v) { return clamp(Math.round(v * 255), 0, 255); }

function buildVoronoi(G, seed, jitter = 0.72) {
  const r = mulberry32(seed);
  const px = new Float32Array(G * G), py = new Float32Array(G * G), tone = new Float32Array(G * G);
  const pad = (1 - jitter) * 0.5;
  for (let i = 0; i < G * G; i++) {
    px[i] = pad + jitter * r();
    py[i] = pad + jitter * r();
    tone[i] = r();
  }
  return { G, px, py, tone };
}

function sampleVoronoi(vor, u, v) {
  const G = vor.G, fx = u * G, fy = v * G;
  const cx = Math.floor(fx), cy = Math.floor(fy);
  let d1 = 99, d2 = 99, t1 = 0.5;
  for (let oy = -1; oy <= 1; oy++) {
    const gy = ((cy + oy) % G + G) % G;
    for (let ox = -1; ox <= 1; ox++) {
      const gx = ((cx + ox) % G + G) % G;
      const idx = gy * G + gx;
      const dx = (cx + ox + vor.px[idx]) - fx;
      const dy = (cy + oy + vor.py[idx]) - fy;
      const d = Math.hypot(dx, dy);
      if (d < d1) { d2 = d1; d1 = d; t1 = vor.tone[idx]; }
      else if (d < d2) { d2 = d; }
    }
  }
  return { d1, d2, edge: d2 - d1, tone: t1 };
}

// Evaluate one fabric's seamless height [0..1], albedo multiplier [0..1], and roughness bias [0..1]
// (where 0 = roughMin, 1 = roughMax).  All frequencies are exact integers so (u, v) wraps cleanly on [0,1)^2.
function makeSampler(fabric) {
  const TAU = Math.PI * 2;
  if (fabric === 'cotton-jersey') {
    // Fine vertical stockinette knit: 32 wales x 32 courses per 8 cm tile (2.5 mm/wale, 2.5 mm/course;
    // slightly larger than 1 mm yarn so the vertical V-wale reads clearly without moire at close-up).
    const nFuzz = periodicGrid(32, 10701), nFine = periodicGrid(64, 10702), nHeather = periodicGrid(16, 10703);
    const cols = 32, rows = 32;
    return (u, v) => {
      // Shift by +0.25 in y so cell wrap sits near a smooth yarn ridge midpoint
      const tx = fract(u * cols), ty = fract(v * rows + 0.25);
      // Left and right tilted V-legs meeting at the bottom of the stitch
      const dx = tx - 0.5;
      const legCenter = 0.24 - 0.14 * ty;
      const dLeg = Math.abs(Math.abs(dx) - legCenter);
      const yarn = Math.exp(-Math.pow(dLeg / 0.17, 2));
      const loopArch = 0.68 + 0.32 * Math.sin(ty * Math.PI);
      const rib = yarn * loopArch;
      const fuzz = samplePeriodic(nFuzz, u, v) - 0.5;
      const fine = samplePeriodic(nFine, u, v) - 0.5;
      const heather = samplePeriodic(nHeather, u, v) - 0.5;
      const h = clamp(0.18 + 0.70 * rib + 0.08 * fuzz + 0.06 * fine, 0, 1);
      const alb = clamp(0.88 + 0.12 * rib + 0.03 * heather + 0.02 * fuzz, 0.78, 1.0);
      const rBias = clamp(1.0 - 0.80 * rib + 0.15 * fine, 0, 1);
      return [h, alb, rBias];
    };
  }

  if (fabric === 'denim') {
    // Classic 3/1 right-hand diagonal twill: 32 diagonal repeats per 8 cm tile (2.5 mm twill rib pitch)
    // with longitudinal warp slub (ring-spun yarn variation) and subtle pale weft peek every 4th thread.
    const nSlubY = periodicGrid(16, 10711), nWarp = periodic1D(64, 10712), nWeft = periodic1D(64, 10713);
    const nFine = periodicGrid(64, 10714);
    const rep = 32;
    return (u, v) => {
      // Phase aligned so u=0, v=0 starts at a smooth ridge plateau (low boundary gradient)
      const diag = fract((u + v) * rep + 0.375);
      // 3/1 warp-faced twill: warp floats 0..0.72, crisp recessed weft valley 0.72..1.0
      let rib, isWeft = 0;
      if (diag < 0.72) {
        const s = diag / 0.72;
        rib = 0.42 + 0.58 * Math.pow(Math.sin(s * Math.PI), 0.55);
      } else {
        const s = (diag - 0.72) / 0.28;
        rib = 0.10 + 0.32 * Math.sin(s * Math.PI);
        isWeft = Math.sin(s * Math.PI);
      }
      // Subtle individual yarn cross-ribs along u and v
      const warpCol = 0.5 + 0.5 * Math.cos(u * rep * 4 * TAU);
      const weftRow = 0.5 + 0.5 * Math.cos(v * rep * 4 * TAU);
      const slub = (samplePeriodic1D(nWarp, u) - 0.5) * 0.65 + (samplePeriodic(nSlubY, u * 2, v) - 0.5) * 0.55;
      const weftVar = samplePeriodic1D(nWeft, v) - 0.5;
      const fine = samplePeriodic(nFine, u, v) - 0.5;
      const h = clamp(0.10 + 0.66 * rib + 0.08 * warpCol * (1 - isWeft) + 0.05 * weftRow * isWeft + 0.14 * slub + 0.04 * fine, 0, 1);
      // Indigo-dyed warp is richer/darker; undyed weft peek brightens the recessed 1/4 twill groove
      const alb = clamp(0.80 + 0.10 * rib + 0.15 * isWeft + 0.08 * slub + 0.03 * weftVar, 0.70, 1.0);
      const rBias = clamp(0.88 - 0.72 * rib + 0.18 * isWeft - 0.14 * slub + 0.08 * fine, 0, 1);
      return [h, alb, rBias];
    };
  }

  if (fabric === 'twill') {
    // Tight, smooth balanced 2/2 diagonal twill (chino/suiting): 64 repeats per 8 cm tile (1.25 mm rib, 4 px/cycle).
    const nVar = periodicGrid(32, 10721), nFine = periodicGrid(64, 10722);
    const rep = 64;
    return (u, v) => {
      const diag = 0.5 + 0.5 * Math.cos(((u + v) * rep) * TAU);
      const cross = 0.5 + 0.5 * Math.cos(((u - v) * rep) * TAU);
      const v1 = samplePeriodic(nVar, u, v) - 0.5;
      const v2 = samplePeriodic(nFine, u, v) - 0.5;
      const rib = 0.82 * diag + 0.18 * (diag * cross);
      const h = clamp(0.24 + 0.62 * rib + 0.08 * v1 + 0.06 * v2, 0, 1);
      const alb = clamp(0.90 + 0.09 * rib + 0.025 * v1, 0.84, 1.0);
      const rBias = clamp(0.92 - 0.70 * rib + 0.14 * v2, 0, 1);
      return [h, alb, rBias];
    };
  }

  if (fabric === 'wool-knit') {
    // Chunky sweater knit: 16 wales x 16 courses per 8 cm tile (5 mm stitch, exact 16x16 px) with twisted plied V-loops.
    const nFuzz = periodicGrid(64, 10731), nTwist = periodicGrid(64, 10732), nMelange = periodicGrid(16, 10733);
    const cols = 16, rows = 16;
    return (u, v) => {
      const tx = fract(u * cols + 0.5), ty = fract(v * rows + 0.25);
      const sx = tx - 0.5;
      // Curved V-leg centerline curving gracefully inward from top (0.28) to bottom (0.11)
      const cx = 0.28 - 0.17 * (ty * ty * (3 - 2 * ty));
      const d = Math.abs(Math.abs(sx) - cx);
      const halfW = 0.20;
      const q = clamp(d / halfW, 0, 1);
      // Rounded cylindrical yarn cross-section
      const cyl = Math.sqrt(Math.max(0, 1 - q * q));
      // Interlocking vertical undulation (tucks under the stitch below)
      const arch = 0.45 + 0.55 * Math.sin(clamp((ty + 0.05) / 1.05, 0, 1) * Math.PI);
      // Mirror-symmetric helical yarn ply ridges wrapping across each leg (S on left, Z on right)
      const along = ty * 3.0 + (Math.abs(sx) - cx) * 1.8;
      const ply = 0.84 + 0.16 * Math.sin(along * TAU);
      // Subtle under-loop peeking from the bottom pocket
      const under = Math.exp(-Math.pow(sx / 0.17, 2)) * Math.exp(-Math.pow((ty - 0.88) / 0.18, 2)) * 0.45;
      const stitch = Math.max(cyl * arch * ply, under);
      const fuzz = samplePeriodic(nFuzz, u, v) - 0.5;
      const fine = samplePeriodic(nTwist, u, v) - 0.5;
      const mel = samplePeriodic(nMelange, u, v) - 0.5;
      const h = clamp(0.06 + 0.82 * stitch + 0.09 * fuzz + 0.05 * fine, 0, 1);
      const alb = clamp(0.72 + 0.27 * stitch + 0.04 * mel + 0.03 * fuzz, 0.64, 1.0);
      const rBias = clamp(0.98 - 0.72 * stitch + 0.18 * fuzz + 0.10 * fine, 0, 1);
      return [h, alb, rBias];
    };
  }

  if (fabric === 'leather') {
    // Supple pebbled leather grain: organic domain-warped periodic Voronoi (32x32 cells, 2.5 mm pebbles).
    const vor = buildVoronoi(32, 10747, 0.72);
    const warpX = periodicGrid(16, 10742), warpY = periodicGrid(16, 10743);
    const nMicro = periodicGrid(64, 10744), nMacro = periodicGrid(8, 10745);
    return (u, v) => {
      const wu = u + 0.5 / 32 + (samplePeriodic(warpX, u, v) - 0.5) * 0.015;
      const wv = v + 0.5 / 32 + (samplePeriodic(warpY, u, v) - 0.5) * 0.015;
      const cell = sampleVoronoi(vor, wu, wv);
      const crease = smoothstep(0.0, 0.28, cell.edge);
      const dome = Math.pow(crease, 0.46);
      const micro = samplePeriodic(nMicro, u, v) - 0.5;
      const macro = samplePeriodic(nMacro, u, v) - 0.5;
      const h = clamp(0.08 + 0.74 * dome + 0.08 * (cell.tone - 0.5) + 0.08 * micro + 0.06 * macro, 0, 1);
      const alb = clamp(0.85 + 0.13 * dome + 0.035 * (cell.tone - 0.5) + 0.03 * macro, 0.76, 1.0);
      // Pebble domes are smooth satin (low rBias); grain creases stay matte (high rBias)
      const rBias = clamp(1.0 - 0.84 * dome + 0.10 * micro - 0.06 * (cell.tone - 0.5), 0, 1);
      return [h, alb, rBias];
    };
  }

  // 'canvas' (heavy plain-weave 1/1 duck canvas: 32x32 cells = 64x64 threads per 8 cm, 1.25 mm/yarn, exact 4 px/yarn)
  const nSlubU = periodic1D(64, 10751), nSlubV = periodic1D(64, 10752);
  const nFine = periodicGrid(64, 10753), nMottle = periodicGrid(16, 10754);
  const cells = 32;
  return (u, v) => {
    const gx = u * cells * 2 + 0.5, gy = v * cells * 2 + 0.5;
    const ix = Math.floor(gx), iy = Math.floor(gy);
    const fx = gx - ix, fy = gy - iy;
    const warpOver = ((ix + iy) & 1) === 0;
    const across = warpOver ? fx : fy;
    const along = warpOver ? fy : fx;
    const domeAcross = Math.pow(Math.sin(across * Math.PI), 0.72);
    const domeAlong = 0.58 + 0.42 * Math.sin(along * Math.PI);
    const pillow = domeAcross * domeAlong;
    const slub = ((warpOver ? samplePeriodic1D(nSlubU, u) : samplePeriodic1D(nSlubV, v)) - 0.5) * 0.18;
    const fine = (samplePeriodic(nFine, u, v) - 0.5) * 0.08;
    const mottle = (samplePeriodic(nMottle, u, v) - 0.5) * 0.05;
    const h = clamp(0.10 + 0.78 * pillow + slub + fine, 0, 1);
    const alb = clamp(0.80 + 0.19 * pillow + slub * 0.4 + mottle, 0.72, 1.0);
    const rBias = clamp(0.98 - 0.78 * pillow - slub * 0.5 + fine, 0, 1);
    return [h, alb, rBias];
  };
}

/**
 * Generate seamless RGBA buffers (albedo, OpenGL tangent-space normal, packed metallic-roughness)
 * and exact quantized summary statistics for `fabric` at `size x size`.
 */
export function generateFabricPixels(fabric, size = FABRIC_TILE_PX) {
  const key = FABRIC_SHADING[fabric] ? fabric : 'cotton-jersey';
  const cfg = FABRIC_SHADING[key];
  const preset = FABRIC_PRESETS[key];
  const sample = makeSampler(key);
  const n = size * size;
  const height = new Float32Array(n);
  const rRaw = new Float32Array(n);
  const albedo = new Uint8ClampedArray(n * 4);

  let rSumRaw = 0, aSum = 0;
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const [h, alb, rBias] = sample(u, v);
      const i = y * size + x;
      height[i] = h;
      const rv = cfg.roughMin + (cfg.roughMax - cfg.roughMin) * rBias;
      rRaw[i] = rv;
      rSumRaw += rv;
      const ab = byte01(alb);
      aSum += ab / 255;
      const o = i * 4;
      albedo[o] = ab; albedo[o + 1] = ab; albedo[o + 2] = ab; albedo[o + 3] = 255;
    }
  }

  // Lift roughness curve only if needed so quantized G mean >= preset.roughness (never clamps at preset).
  const targetMinMean = preset ? Math.min(0.99, preset.roughness + 0.004) : 0.5;
  const meanRaw = rSumRaw / n;
  const lift = meanRaw < targetMinMean ? (targetMinMean - meanRaw) : 0;

  const mr = new Uint8ClampedArray(n * 4);
  let rSum = 0, rSq = 0;
  for (let i = 0; i < n; i++) {
    const rb = byte01(clamp(rRaw[i] + lift, 0.02, 1.0));
    const rf = rb / 255;
    rSum += rf; rSq += rf * rf;
    const o = i * 4;
    mr[o] = 255; mr[o + 1] = rb; mr[o + 2] = 0; mr[o + 3] = 255;
  }
  const roughMean = rSum / n;
  const roughStd = Math.sqrt(Math.max(0, rSq / n - roughMean * roughMean));

  // Periodic central-difference OpenGL tangent-space normal map (flipY = false: +x right, +y down -> ny = +dy)
  const normal = new Uint8ClampedArray(n * 4);
  const str = cfg.normStrength;
  let nxSum = 0, nySum = 0, nxSq = 0, nySq = 0;
  for (let y = 0; y < size; y++) {
    const ym = (y + size - 1) % size, yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x + size - 1) % size, xp = (x + 1) % size;
      const dx = (height[y * size + xp] - height[y * size + xm]) * str;
      const dy = (height[yp * size + x] - height[ym * size + x]) * str;
      const inv = 1 / Math.hypot(-dx, dy, 1);
      const nr = byte01(-dx * inv * 0.5 + 0.5);
      const ng = byte01(dy * inv * 0.5 + 0.5);
      const nb = byte01(inv * 0.5 + 0.5);
      nxSum += nr; nySum += ng; nxSq += nr * nr; nySq += ng * ng;
      const o = (y * size + x) * 4;
      normal[o] = nr; normal[o + 1] = ng; normal[o + 2] = nb; normal[o + 3] = 255;
    }
  }
  const normalStd = Math.sqrt(Math.max(0, (nxSq / n - (nxSum / n) ** 2) + (nySq / n - (nySum / n) ** 2)));

  return {
    fabric: key, size, height, albedo, normal, mr,
    albedoMean: aSum / n, roughMean, roughStd, normalStd,
    shading: cfg,
  };
}

/** Repeat factor on a [0,1]^2 packed UV atlas with scale `uvScale` (UV/m) for 3,200 px/m. */
export function fabricRepeatForUvScale(uvScale) {
  return uvScale > 0 ? 1 / (uvScale * FABRIC_TILE_M) : 1 / FABRIC_TILE_M;
}

function squareIntegral(x) {
  const f = Math.floor(x);
  const r = x - f;
  return 0.5 * f + (r > 0.5 ? r - 0.5 : 0);
}

/**
 * Analytically box-filtered 50/50 periodic square wave in [0, 1] (0 on [0, 0.5), 1 on [0.5, 1)).
 * Converges smoothly to 0.5 when filter width `fw >= 1` so fine pinstripes never alias.
 */
export function boxWave01(t, fw) {
  if (!(fw > 1e-6)) return (t - Math.floor(t)) < 0.5 ? 0 : 1;
  return clamp((squareIntegral(t + 0.5 * fw) - squareIntegral(t - 0.5 * fw)) / fw, 0, 1);
}

/**
 * Linear-space mix factor in [0, 1] between primary `material.color` (0) and secondary
 * `pattern.color` (1) at physical panel pattern coordinates `(rx, ry)` in metres.
 * `ry = 0` sits at the hem of torso/leg panels so horizontal stripes match across side seams;
 * vertical stripes shift by +0.25 cycle so a primary stripe centres on `rx = 0`.
 * `check` returns `0.5 * (mu + mv)` (authentic 3-tone woven gingham: primary, 50/50 blend, secondary).
 */
export function patternMix(pattern, rx, ry, aaM = 0) {
  if (!pattern || pattern.type === 'solid') return 0;
  const scale = pattern.scale > 1e-6 ? pattern.scale : 0.04;
  const fw = aaM / scale;
  if (pattern.type === 'stripes') {
    return pattern.direction === 'vertical'
      ? boxWave01(rx / scale + 0.25, fw)
      : boxWave01(ry / scale, fw);
  }
  if (pattern.type === 'check') {
    const mu = boxWave01(rx / scale + 0.25, fw);
    const mv = boxWave01(ry / scale, fw);
    return 0.5 * (mu + mv);
  }
  return 0;
}

/**
 * Bake a deterministic, seamless packed glTF 2.0 metallic-roughness tile (`R=255, G=rough, B=0, A=255`)
 * for a target effective roughness `targetRoughness` above the base tile's mean roughness.
 * Uses the affine contraction `g'(t) = round(g + t * (255 - g))` toward 255 with exact 256-bin
 * histogram bisection for the smallest `t in [0, 1]` whose quantized mean `qMean >= target`, paired
 * with `roughnessFactor = Math.min(1, target / qMean)`. Because `(1 - t) in [0, 1]` is a contraction,
 * every adjacent quantized step (including periodic wrap edges) stays `<=` the base step (zero seams)
 * but 8-bit quantization can flatten the tile just below 1. At 1 the tile is uniformly 255
 * and the roughness factor is exactly 1.
 */
export function bakeRoughnessTile(baseMrPixels, size, targetRoughness) {
  const target = clamp(Number.isFinite(targetRoughness) ? targetRoughness : 1, 0, 1);
  const n = size * size;
  const mr = new Uint8ClampedArray(n * 4);
  if (target >= 1 - 1e-12) {
    for (let i = 0; i < n; i++) {
      const o = i * 4;
      mr[o] = 255; mr[o + 1] = 255; mr[o + 2] = 0; mr[o + 3] = 255;
    }
    return { mr, qMean: 1, roughnessFactor: 1, rMin: 1, rMax: 1, rStd: 0, t: 1 };
  }
  const hist = new Uint32Array(256);
  for (let i = 0; i < n; i++) hist[baseMrPixels[i * 4 + 1]]++;
  const denom = n * 255;
  const evalMean = (t) => {
    let sum = 0;
    for (let b = 0; b < 256; b++) {
      const c = hist[b];
      if (!c) continue;
      const g = Math.min(255, Math.max(0, Math.round(b + t * (255 - b))));
      sum += c * g;
    }
    return sum / denom;
  };
  let lo = 0, hi = 1;
  if (evalMean(0) >= target) {
    hi = 0;
  } else {
    for (let it = 0; it < 32; it++) {
      const mid = 0.5 * (lo + hi);
      if (evalMean(mid) >= target) hi = mid;
      else lo = mid;
    }
  }
  const lut = new Uint8Array(256);
  for (let b = 0; b < 256; b++) lut[b] = Math.min(255, Math.max(0, Math.round(b + hi * (255 - b))));
  let rSum = 0, rSq = 0, gMin = 255, gMax = 0;
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    const g = lut[baseMrPixels[o + 1]];
    mr[o] = 255; mr[o + 1] = g; mr[o + 2] = 0; mr[o + 3] = 255;
    rSum += g; rSq += g * g;
    if (g < gMin) gMin = g;
    if (g > gMax) gMax = g;
  }
  const qMean = rSum / denom;
  const meanB = rSum / n;
  const rStd = Math.sqrt(Math.max(0, rSq / n - meanB * meanB)) / 255;
  return {
    mr,
    qMean,
    roughnessFactor: qMean > 0 ? Math.min(1, target / qMean) : 1,
    rMin: gMin / 255,
    rMax: gMax / 255,
    rStd,
    t: hi,
  };
}
