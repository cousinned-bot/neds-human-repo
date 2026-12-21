// Browser/Three.js deterministic procedural fabric texture cache, per-garment 1024x1024
// seam/hem/wear atlas builder, and PBR material applicator (CC0 1.0).
// 100% pure-JS THREE.DataTexture (zero 2D canvas drawing/strokes/arcs/gradients) so encoded PNG
// and GLB bytes remain bit-exact deterministic across headless Chrome processes and platforms.
//
// Texture layout on TEXCOORD_0 (independent per-map transforms via KHR_texture_transform):
//   - normalMap & roughnessMap (=== metalnessMap): shared 256x256 seamless fabric tiles at
//     repeat = 1 / (uvScale * 0.08) so physical texel density stays 3,200 px/m (deduplicated
//     across garments sharing a fabric, even when their uvScale differs).
//   - map (baseColor): per-garment 1024x1024 DataTexture atlas at repeat = [1, 1] holding
//     linear-space colour x band-limited 64x64 yarn albedo modulation x subtle physical-scale
//     heather/slub variation, optional restrained wear (patina + seam-edge roping), and
//     physical-scale panel seam ambient darkening, ditches, turned edges, ridge highlights,
//     hem fold creases, needle holes and dashed topstitches (dilated 6 px into the 0.015 UV
//     gutter so mipmapping never bleeds across seams). No separate 1024x1024 aoMap is emitted:
//     Blender 5.2 EEVEE ignores glTF occlusionTexture, and baking seam AO directly into baseColor
//     saves 4 MiB base / 5.33 MiB w/ mips per garment to stay within the 40 MiB budget.
//
// All mutable runtime references (owned textures, atlas signatures, build counts, cached masks)
// live in module-private WeakMaps so GLTFExporter never serialises Three.js UUIDs into extras.
import * as THREE from 'three';
import { srgbLuma } from '../appearance.js';
import {
  FABRIC_TILE_PX, FABRIC_TILE_M, FABRIC_TEXEL_DENSITY_PX_PER_M,
  generateFabricPixels, fabricRepeatForUvScale, bakeRoughnessTile, patternMix,
} from './fabric_pixels.js';
import { extractSeamLines, summarizeSeamLines, adaptiveThreadPalette, stitchSpecFor } from './seam_lines.js';

export { FABRIC_TILE_PX, FABRIC_TILE_M, FABRIC_TEXEL_DENSITY_PX_PER_M, fabricRepeatForUvScale, bakeRoughnessTile };
export const GARMENT_ATLAS_PX = 1024;
const MIP_PX = 64; // 64 px / 0.08 m = 800 px/m, matched to 1024 px * ~0.75 UV/m atlas density

const fabricCache = new Map();
const mrCache = new Map();             // ref-counted baked 256x256 MR tiles for target > base.roughMean
const slotMrKey = new WeakMap();       // mat -> mrCache key currently held by mat
const slotActiveMrKey = new WeakMap(); // mat -> desired MR key currently bound (kept private from glTF extras)
const ownedSlotTextures = new WeakMap();
const ownedSlotAtlas = new WeakMap();
const slotAtlasSig = new WeakMap();
const slotAtlasFit = new WeakMap();    // mat -> exact fit object used to build the cached atlas
const slotAtlasBuilds = new WeakMap();
const fitMaskCache = new WeakMap();
const fitSeamCache = new WeakMap();

/** Return the number of times a garment material's 1024x1024 atlas has been built (for cache tests). */
export function getAtlasBuildCount(mat) {
  return slotAtlasBuilds.get(mat) || 0;
}

const clamp = (v, lo, hi) => (v < lo ? lo : (v > hi ? hi : v));
const clampByte = (v) => (v < 0 ? 0 : (v > 255 ? 255 : Math.round(v)));
function srgbToLin(c) { return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
function linToSrgb(c) { return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(Math.max(0, c), 1 / 2.4) - 0.055; }

const LIN_TO_SRGB_N = 4096;
const LIN_TO_SRGB_LUT = (() => {
  const t = new Uint8Array(LIN_TO_SRGB_N + 1);
  for (let i = 0; i <= LIN_TO_SRGB_N; i++) t[i] = clampByte(linToSrgb(i / LIN_TO_SRGB_N) * 255);
  return t;
})();
const LIN_YARN_LUT = (() => {
  const t = new Float32Array(256);
  for (let i = 0; i < 256; i++) t[i] = srgbToLin(i / 255);
  return t;
})();
const toSrgbByte = (v) => LIN_TO_SRGB_LUT[v <= 0 ? 0 : (v >= 1 ? LIN_TO_SRGB_N : Math.round(v * LIN_TO_SRGB_N))];

// Deterministic integer-hash 2D smooth value noise in [0, 1] (zero PRNG state, zero trig drift).
function hash2(ix, iy) {
  let h = (Math.imul(ix | 0, 374761393) + Math.imul(iy | 0, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) | 0;
  return ((h ^ (h >>> 16)) >>> 0) * 2.3283064365386963e-10;
}
function vnoise(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y);
  let fx = x - ix, fy = y - iy;
  fx = fx * fx * (3 - 2 * fx);
  fy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy), b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1), d = hash2(ix + 1, iy + 1);
  return a + (b - a) * fx + ((c - a) + (a - b - c + d) * fx) * fy;
}

// Per-fabric physical-scale fine anisotropic heather/slub (linear amp), variance-preserving
// phase-locked mip64 contrast gain (recovers real weave/wale contrast attenuated by 4x4 box
// downsampling 256 -> 64 while keeping std strictly below raw 256x256 tile std and mean exact),
// and restrained wear weights.
const FABRIC_MACRO = {
  'cotton-jersey': { amp: 0.15, mipGain: 3.6, wWarp: 0.40, wWeft: 0.15, wFine: 0.45, weftLift: 0.0,   edgeWear: 0.16, patina: 0.10, seed: 1.7 },
  denim:           { amp: 0.16, mipGain: 1.5, wWarp: 0.42, wWeft: 0.28, wFine: 0.30, weftLift: 0.002, edgeWear: 0.36, patina: 0.22, seed: 4.3 },
  twill:           { amp: 0.075, mipGain: 2.2, wWarp: 0.35, wWeft: 0.30, wFine: 0.35, weftLift: 0.0,  edgeWear: 0.22, patina: 0.12, seed: 7.9 },
  'wool-knit':     { amp: 0.13, mipGain: 1.0, wWarp: 0.32, wWeft: 0.22, wFine: 0.46, weftLift: 0.0,   edgeWear: 0.14, patina: 0.09, seed: 11.1 },
  leather:         { amp: 0.085, mipGain: 1.3, wWarp: 0.28, wWeft: 0.28, wFine: 0.44, weftLift: 0.0,  edgeWear: 0.26, patina: 0.16, seed: 15.5 },
  canvas:          { amp: 0.11, mipGain: 1.8, wWarp: 0.35, wWeft: 0.35, wFine: 0.30, weftLift: 0.0,   edgeWear: 0.30, patina: 0.16, seed: 19.3 },
};

function downsampleGrayMip(rgba, srcSize, dstSize) {
  const step = srcSize / dstSize;
  const out = new Float32Array(dstSize * dstSize);
  const inv = 1 / (step * step);
  for (let y = 0; y < dstSize; y++) {
    for (let x = 0; x < dstSize; x++) {
      let s = 0;
      for (let j = 0; j < step; j++) {
        const row = (y * step + j) * srcSize;
        for (let i = 0; i < step; i++) s += rgba[(row + x * step + i) * 4];
      }
      out[y * dstSize + x] = s * inv;
    }
  }
  return out;
}

function makeBaseDataTexture(rgba, size, name, srgb) {
  const data = new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength);
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.name = name;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.flipY = false;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

function makeAtlasDataTexture(rgba, size, name, srgb) {
  const t = new THREE.DataTexture(rgba, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.name = name;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.flipY = false;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.repeat.set(1, 1);
  t.offset.set(0, 0);
  t.rotation = 0;
  t.needsUpdate = true;
  return t;
}

/** Return (and cache) the shared 256x256 base DataTextures and stats for `fabric`. */
export function getFabricBase(fabric) {
  let entry = fabricCache.get(fabric);
  if (entry) return entry;
  const px = generateFabricPixels(fabric, FABRIC_TILE_PX);
  entry = {
    fabric: px.fabric,
    size: px.size,
    albedoPixels: px.albedo,
    normalPixels: px.normal,
    mrPixels: px.mr,
    albedoMip64: downsampleGrayMip(px.albedo, px.size, MIP_PX),
    albedo: makeBaseDataTexture(px.albedo, px.size, `fabric_${px.fabric}_baseColor`, true),
    normal: makeBaseDataTexture(px.normal, px.size, `fabric_${px.fabric}_normal`, false),
    mr: makeBaseDataTexture(px.mr, px.size, `fabric_${px.fabric}_metallicRoughness`, false),
    albedoMean: px.albedoMean,
    roughMean: px.roughMean,
    roughStd: px.roughStd,
    normalStd: px.normalStd,
    shading: px.shading,
  };
  fabricCache.set(px.fabric, entry);
  if (fabric !== px.fabric) fabricCache.set(fabric, entry);
  return entry;
}

/** Create a MeshPhysicalMaterial configured for a procedural garment slot (zero shader patches). */
export function createGarmentMaterial(name, defaults) {
  return new THREE.MeshPhysicalMaterial({
    name,
    color: defaults.color,
    roughness: defaults.roughness,
    metalness: 0,
    sheen: 0,
    sheenRoughness: 0.7,
    sheenColor: new THREE.Color(0xffffff),
    side: THREE.DoubleSide,
  });
}

function mrCacheKeyFor(base, target) {
  if (target <= base.roughMean) return `${base.fabric}|base`;
  if (target >= 1 - 1e-12) return `${base.fabric}|r|1`;
  return `${base.fabric}|r|${target}`;
}

function acquireMrTexture(base, targetRoughness) {
  const target = clamp(Number.isFinite(targetRoughness) ? targetRoughness : base.roughMean, 0, 1);
  const key = mrCacheKeyFor(base, target);
  if (target <= base.roughMean) {
    return {
      key,
      cached: false,
      tex: base.mr,
      qMean: base.roughMean,
      roughnessFactor: base.roughMean > 0 ? Math.min(1, target / base.roughMean) : 1,
    };
  }
  let entry = mrCache.get(key);
  if (!entry) {
    const tUse = target >= 1 - 1e-12 ? 1 : target;
    const baked = bakeRoughnessTile(base.mrPixels, base.size, tUse);
    const name = `fabric_${base.fabric}_metallicRoughness_r${Math.round(tUse * 1e6)}`;
    entry = {
      key,
      tex: makeBaseDataTexture(baked.mr, base.size, name, false),
      qMean: baked.qMean,
      rMin: baked.rMin,
      rMax: baked.rMax,
      rStd: baked.rStd,
      t: baked.t,
      refs: 0,
    };
    mrCache.set(key, entry);
  }
  entry.refs++;
  return {
    key,
    cached: true,
    tex: entry.tex,
    qMean: entry.qMean,
    roughnessFactor: entry.qMean > 0 ? Math.min(1, target / entry.qMean) : 1,
  };
}

function releaseSlotMr(mat) {
  const key = slotMrKey.get(mat);
  if (!key) return;
  slotMrKey.delete(mat);
  const entry = mrCache.get(key);
  if (!entry) return;
  if (--entry.refs <= 0) {
    entry.tex.dispose();
    mrCache.delete(key);
  }
}

/** Number of currently ref-held baked metallic-roughness tiles in `mrCache` (diagnostic). */
export function getRoughnessCacheSize() { return mrCache.size; }

function disposeSlotTextures(mat) {
  const owned = ownedSlotTextures.get(mat);
  if (owned) {
    if (owned.albedo) owned.albedo.dispose();
    if (owned.normal) owned.normal.dispose();
    if (owned.mr) owned.mr.dispose();
    ownedSlotTextures.delete(mat);
  }
  releaseSlotMr(mat);
  slotActiveMrKey.delete(mat);
}

function disposeSlotAtlas(mat) {
  const owned = ownedSlotAtlas.get(mat);
  if (!owned) return;
  for (const t of owned) t.dispose();
  ownedSlotAtlas.delete(mat);
}

/** Dispose all owned texture wrappers, baked MR refs and atlas textures, resetting an opted-in slot to unmapped state. */
export function disposeGarmentMaterial(mat) {
  if (!mat) return;
  disposeSlotTextures(mat);
  disposeSlotAtlas(mat);
  slotAtlasSig.delete(mat);
  slotAtlasFit.delete(mat);
  slotActiveMrKey.delete(mat);
  const had = !!(mat.map || mat.aoMap || mat.normalMap || mat.roughnessMap || mat.metalnessMap || mat.sheen > 0);
  mat.map = null;
  mat.aoMap = null;
  mat.normalMap = null;
  mat.roughnessMap = null;
  mat.metalnessMap = null;
  mat.sheen = 0;
  if (mat.userData) {
    for (const k of [
      'fabric', 'color', 'wear', 'patternType', 'uvScale', 'repeat',
      'texelDensityPxPerM', 'roughnessMapMean', 'bakedColor',
      'seamSummary', 'atlasSize', '_includeSeams',
    ]) delete mat.userData[k];
  }
  if (had) mat.needsUpdate = true;
}

function cloneWithRepeat(baseTex, repeat) {
  const t = baseTex.clone();
  t.source = baseTex.source;   // share underlying image buffer / GPU source for GLB image dedup
  t.name = baseTex.name;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.flipY = false;
  t.colorSpace = baseTex.colorSpace;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = baseTex.anisotropy;
  t.repeat.set(repeat, repeat);
  t.offset.set(0, 0);
  t.rotation = 0;
  return t;
}

function fitTopologySig(fit) {
  if (!fit || !fit.renderIndex || !fit.renderUV || !(fit.uvScale > 0)) return '';
  const ps = fit.uvPanels ? fit.uvPanels.map((p) => `${p.id}:${Math.round(p.ox * 1e4)},${Math.round(p.oy * 1e4)},${Math.round(p.w * 1e4)},${Math.round(p.h * 1e4)}`).join(';') : '';
  return `${fit.uvScale.toFixed(6)}|${fit.renderToWelded.length}|${fit.renderIndex.length}|${ps}`;
}

/** Rasterise all UV triangles to a panel-coverage mask (0 = gutter, partId + 1 = inside panel). */
function rasterizeUvMask(fit, size) {
  const mask = new Uint8Array(size * size);
  const { renderIndex, renderUV, renderPart } = fit;
  for (let t = 0; t < renderIndex.length; t += 3) {
    const a = renderIndex[t], b = renderIndex[t + 1], c = renderIndex[t + 2];
    const ax = renderUV[a * 2] * size, ay = renderUV[a * 2 + 1] * size;
    const bx = renderUV[b * 2] * size, by = renderUV[b * 2 + 1] * size;
    const cx = renderUV[c * 2] * size, cy = renderUV[c * 2 + 1] * size;
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx)) - 1);
    const x1 = Math.min(size - 1, Math.ceil(Math.max(ax, bx, cx)) + 1);
    const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy)) - 1);
    const y1 = Math.min(size - 1, Math.ceil(Math.max(ay, by, cy)) + 1);
    const denom = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(denom) < 1e-8) continue;
    const inv = 1 / denom;
    const val = (renderPart ? renderPart[a] : 0) + 1;
    for (let y = y0; y <= y1; y++) {
      const py = y + 0.5;
      const row = y * size;
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5;
        const w0 = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) * inv;
        if (w0 < -0.02) continue;
        const w1 = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) * inv;
        if (w1 < -0.02) continue;
        const w2 = 1 - w0 - w1;
        if (w2 < -0.02) continue;
        mask[row + x] = val;
      }
    }
  }
  return mask;
}

/** Multi-pass BFS edge dilation from mask > 0 into mask === 0 (eliminates seam mipmap bleeding). */
function dilateGutter(baseRgba, mask, size, passes, fillRgb) {
  const state = new Uint8Array(mask.length);
  let frontier = [];
  for (let y = 0; y < size; y++) {
    const row = y * size;
    for (let x = 0; x < size; x++) {
      const i = row + x;
      if (mask[i]) { state[i] = 1; continue; }
      if ((x > 0 && mask[i - 1]) || (x + 1 < size && mask[i + 1]) || (y > 0 && mask[i - size]) || (y + 1 < size && mask[i + size])) {
        state[i] = 2;
        frontier.push(i);
      }
    }
  }
  for (let p = 0; p < passes && frontier.length > 0; p++) {
    const next = [];
    const write = new Uint8Array(frontier.length * 3);
    for (let k = 0; k < frontier.length; k++) {
      const i = frontier[k], x = i % size, y = (i - x) / size;
      let sr = 0, sg = 0, sb = 0, cnt = 0;
      for (let oy = -1; oy <= 1; oy++) {
        const ny = y + oy;
        if (ny < 0 || ny >= size) continue;
        for (let ox = -1; ox <= 1; ox++) {
          if (ox === 0 && oy === 0) continue;
          const nx = x + ox;
          if (nx < 0 || nx >= size) continue;
          const ni = ny * size + nx;
          if (state[ni] === 1) {
            const o = ni * 4;
            sr += baseRgba[o]; sg += baseRgba[o + 1]; sb += baseRgba[o + 2];
            cnt++;
          } else if (state[ni] === 0 && (ox === 0 || oy === 0)) {
            state[ni] = 3;
            next.push(ni);
          }
        }
      }
      if (cnt > 0) {
        const wo = k * 3;
        write[wo] = Math.round(sr / cnt);
        write[wo + 1] = Math.round(sg / cnt);
        write[wo + 2] = Math.round(sb / cnt);
      }
    }
    for (let k = 0; k < frontier.length; k++) {
      const i = frontier[k], o = i * 4, wo = k * 3;
      baseRgba[o] = write[wo]; baseRgba[o + 1] = write[wo + 1]; baseRgba[o + 2] = write[wo + 2]; baseRgba[o + 3] = 255;
      state[i] = 1;
    }
    for (let k = 0; k < next.length; k++) state[next[k]] = 2;
    frontier = next;
  }
  for (let i = 0; i < state.length; i++) {
    if (state[i] !== 1) {
      const o = i * 4;
      baseRgba[o] = fillRgb[0]; baseRgba[o + 1] = fillRgb[1]; baseRgba[o + 2] = fillRgb[2]; baseRgba[o + 3] = 255;
    }
  }
}

// Reusable scratch buffers for single-blend max-coverage SDF polyline/disc rasterisation
// (prevents double-blended round caps at polyline vertices and avoids per-stroke allocation).
let scratchCap = 0;
let scratchCov = null;
let scratchDirty = null;
let dirtyLen = 0;

function ensureScratch(size) {
  const need = size * size;
  if (scratchCap < need) {
    scratchCov = new Float32Array(need);
    scratchDirty = new Int32Array(need);
    scratchCap = need;
  }
  dirtyLen = 0;
}

function scatterCapsule(size, ax, ay, bx, by, r, aa, mask, partVal, soft) {
  const pad = r + aa;
  const x0 = Math.max(0, Math.floor(Math.min(ax, bx) - pad));
  const x1 = Math.min(size - 1, Math.ceil(Math.max(ax, bx) + pad));
  const y0 = Math.max(0, Math.floor(Math.min(ay, by) - pad));
  const y1 = Math.min(size - 1, Math.ceil(Math.max(ay, by) + pad));
  const vx = bx - ax, vy = by - ay;
  const v2 = vx * vx + vy * vy;
  const invV2 = v2 > 1e-8 ? 1 / v2 : 0;
  const invAa = aa > 1e-6 ? 1 / aa : 1e6;
  const invPad = pad > 1e-6 ? 1 / pad : 1e6;
  const pad2 = pad * pad;
  for (let y = y0; y <= y1; y++) {
    const py = y + 0.5 - ay;
    const row = y * size;
    for (let x = x0; x <= x1; x++) {
      const idx = row + x;
      if (partVal > 0 && mask[idx] !== partVal) continue;
      const px = x + 0.5 - ax;
      let t = invV2 ? (px * vx + py * vy) * invV2 : 0;
      if (t < 0) t = 0; else if (t > 1) t = 1;
      const dx = px - vx * t, dy = py - vy * t;
      const d2 = dx * dx + dy * dy;
      if (d2 >= pad2) continue;
      const d = Math.sqrt(d2);
      let cov;
      if (soft) {
        const u = clamp(1 - d * invPad, 0, 1);
        cov = u * u * (3 - 2 * u);
      } else {
        cov = clamp(0.5 + (r - d) * invAa, 0, 1);
      }
      if (cov > scratchCov[idx]) {
        if (scratchCov[idx] === 0) scratchDirty[dirtyLen++] = idx;
        scratchCov[idx] = cov;
      }
    }
  }
}

function scatterDisc(size, cx, cy, r, aa, mask, partVal) {
  scatterCapsule(size, cx, cy, cx, cy, r, aa, mask, partVal, false);
}

function flushCov(data, rgba, mul = 1) {
  const sr = rgba[0], sg = rgba[1], sb = rgba[2], sa = rgba[3] * mul;
  for (let k = 0; k < dirtyLen; k++) {
    const idx = scratchDirty[k];
    const cov = scratchCov[idx];
    scratchCov[idx] = 0;
    const a = cov * sa;
    if (a <= 0) continue;
    const ia = 1 - a;
    const o = idx * 4;
    data[o] = clampByte(data[o] * ia + sr * a);
    data[o + 1] = clampByte(data[o + 1] * ia + sg * a);
    data[o + 2] = clampByte(data[o + 2] * ia + sb * a);
    data[o + 3] = 255;
  }
  dirtyLen = 0;
}

function flushWearCov(data, size, uvScale, wearRgb, baseAlpha, seed) {
  const sr = wearRgb[0], sg = wearRgb[1], sb = wearRgb[2];
  const invPxM = 1 / (size * uvScale);
  for (let k = 0; k < dirtyLen; k++) {
    const idx = scratchDirty[k];
    const cov = scratchCov[idx];
    scratchCov[idx] = 0;
    const x = idx % size, y = (idx - x) / size;
    const mx = (x + 0.5) * invPxM, my = (y + 0.5) * invPxM;
    const rope = 0.48 + 0.52 * (0.62 * vnoise(mx * 92 + seed, my * 92) + 0.38 * vnoise(mx * 27, my * 27 + seed * 2.7));
    const a = cov * baseAlpha * rope;
    if (a <= 0) continue;
    const ia = 1 - a;
    const o = idx * 4;
    data[o] = clampByte(data[o] * ia + sr * a);
    data[o + 1] = clampByte(data[o + 1] * ia + sg * a);
    data[o + 2] = clampByte(data[o + 2] * ia + sb * a);
    data[o + 3] = 255;
  }
  dirtyLen = 0;
}

function strokePolyline(data, size, pts, closed, lineWidthPx, rgba, mask, partVal, soft = false, aa = 1.0) {
  const n = pts.length / 2;
  if (n < 2) return;
  const r = Math.max(0.25, lineWidthPx * 0.5);
  const segCount = closed ? n : n - 1;
  dirtyLen = 0;
  for (let s = 0; s < segCount; s++) {
    const i0 = s, i1 = (s + 1) % n;
    scatterCapsule(size, pts[i0 * 2], pts[i0 * 2 + 1], pts[i1 * 2], pts[i1 * 2 + 1], r, aa, mask, partVal, soft);
  }
  flushCov(data, rgba);
}

function buildOffsetPoints(line, offsetUV, size) {
  const n = line.uv.length / 2;
  const pts = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    pts[i * 2] = (line.uv[i * 2] + line.miter[i * 2] * offsetUV) * size;
    pts[i * 2 + 1] = (line.uv[i * 2 + 1] + line.miter[i * 2 + 1] * offsetUV) * size;
  }
  return pts;
}

function drawDashedStitch(data, size, pts, closed, dashPx, gapPx, widthPx, pal, mask, partVal, trimPx = 0) {
  const n = pts.length / 2;
  if (n < 2) return;
  const segCount = closed ? n : n - 1;
  let totalLen = 0;
  for (let s = 0; s < segCount; s++) {
    const i0 = s, i1 = (s + 1) % n;
    totalLen += Math.hypot(pts[i1 * 2] - pts[i0 * 2], pts[i1 * 2 + 1] - pts[i0 * 2 + 1]);
  }
  const tStart = closed ? 0 : Math.min(trimPx, totalLen * 0.25);
  const tEnd = closed ? totalLen : Math.max(tStart, totalLen - Math.min(trimPx, totalLen * 0.25));
  if (tEnd - tStart < dashPx * 0.4) return;
  const cycle = dashPx + gapPx;
  let dist = 0;
  let phase = gapPx * 0.35;
  const dashes = [];
  let inDash = phase < dashPx;
  let curPts = [];
  const flush = () => { if (curPts.length >= 4) dashes.push(curPts); curPts = []; };
  for (let s = 0; s < segCount; s++) {
    const i0 = s, i1 = (s + 1) % n;
    const ax = pts[i0 * 2], ay = pts[i0 * 2 + 1], bx = pts[i1 * 2], by = pts[i1 * 2 + 1];
    const segLen = Math.hypot(bx - ax, by - ay);
    if (segLen < 1e-4) continue;
    const dx = (bx - ax) / segLen, dy = (by - ay) / segLen;
    const lo = Math.max(0, tStart - dist), hi = Math.min(segLen, tEnd - dist);
    dist += segLen;
    if (hi <= lo + 1e-4) continue;
    let x0 = ax + dx * lo, y0 = ay + dy * lo, rem = hi - lo;
    if (inDash && curPts.length === 0) curPts.push(x0, y0);
    while (rem > 1e-4) {
      const target = inDash ? (dashPx - phase) : (cycle - phase);
      if (rem < target - 1e-4) {
        x0 += dx * rem; y0 += dy * rem;
        phase += rem;
        if (inDash) curPts.push(x0, y0);
        rem = 0;
      } else {
        x0 += dx * target; y0 += dy * target;
        rem -= target;
        if (inDash) { curPts.push(x0, y0); flush(); inDash = false; phase = dashPx; }
        else { inDash = true; phase = 0; curPts = [x0, y0]; }
      }
    }
  }
  flush();
  if (!dashes.length) return;

  // 1. Needle-hole dots (single-blend max coverage)
  const holeR = Math.max(0.75, widthPx * 0.58);
  dirtyLen = 0;
  for (let d = 0; d < dashes.length; d++) {
    const p = dashes[d], m = p.length;
    scatterDisc(size, p[0], p[1], holeR, 0.9, mask, partVal);
    scatterDisc(size, p[m - 2], p[m - 1], holeR, 0.9, mask, partVal);
  }
  flushCov(data, pal.hole);

  // 2. Subtle offset drop-shadow under thread dash (3D relief in both Three.js and Blender)
  const shR = widthPx * 0.58;
  dirtyLen = 0;
  for (let d = 0; d < dashes.length; d++) {
    const p = dashes[d];
    for (let i = 0; i < p.length - 2; i += 2) {
      scatterCapsule(size, p[i] + 0.55, p[i + 1] + 0.75, p[i + 2] + 0.55, p[i + 3] + 0.75, shR, 1.0, mask, partVal, false);
    }
  }
  flushCov(data, pal.shadow);

  // 3. Crisp thread dash
  const thR = widthPx * 0.5;
  dirtyLen = 0;
  for (let d = 0; d < dashes.length; d++) {
    const p = dashes[d];
    for (let i = 0; i < p.length - 2; i += 2) {
      scatterCapsule(size, p[i], p[i + 1], p[i + 2], p[i + 3], thR, 0.9, mask, partVal, false);
    }
  }
  flushCov(data, pal.thread);
}

/**
 * Build a pure-JS deterministic 1024x1024 sRGB baseColor DataTexture atlas (no 2D canvas, no aoMap).
 * `includeSeams = false` produces an un-stitched control atlas for X176_3 rendering tests.
 */
export function buildGarmentAtlas(base, m, fit, slotKey, { includeSeams = true, size = GARMENT_ATLAS_PX } = {}) {
  const data = new Uint8Array(size * size * 4);
  const r0 = parseInt(m.color.slice(1, 3), 16) / 255;
  const g0 = parseInt(m.color.slice(3, 5), 16) / 255;
  const b0 = parseInt(m.color.slice(5, 7), 16) / 255;
  const lr = srgbToLin(r0), lg = srgbToLin(g0), lb = srgbToLin(b0);

  const pal = adaptiveThreadPalette(m.color, base.fabric);
  const macro = FABRIC_MACRO[base.fabric] || FABRIC_MACRO['cotton-jersey'];
  const wear = Number.isFinite(m.wear) ? clamp(m.wear, 0, 1) : 0;
  const wr = srgbToLin(pal.wearRgb[0] / 255);
  const wg = srgbToLin(pal.wearRgb[1] / 255);
  const wb = srgbToLin(pal.wearRgb[2] / 255);

  const meanLin = LIN_YARN_LUT[clampByte(base.albedoMean * 255)];
  const fillRgb = [toSrgbByte(lr * meanLin), toSrgbByte(lg * meanLin), toSrgbByte(lb * meanLin)];

  const pat = m.pattern;
  const hasPattern = !!(pat && pat.type !== 'solid' && fit.uvPanels && fit.uvPanels.length > 0);
  let lrB = lr, lgB = lg, lbB = lb, panelsById = null;
  if (hasPattern) {
    const sc = pat.color || '#e8e4dc';
    lrB = srgbToLin(parseInt(sc.slice(1, 3), 16) / 255);
    lgB = srgbToLin(parseInt(sc.slice(3, 5), 16) / 255);
    lbB = srgbToLin(parseInt(sc.slice(5, 7), 16) / 255);
    let maxPid = 15;
    for (let i = 0; i < fit.uvPanels.length; i++) if (fit.uvPanels[i].id > maxPid) maxPid = fit.uvPanels[i].id;
    panelsById = new Array(maxPid + 1).fill(null);
    for (let i = 0; i < fit.uvPanels.length; i++) panelsById[fit.uvPanels[i].id] = fit.uvPanels[i];
  }

  let mask = size === GARMENT_ATLAS_PX ? fitMaskCache.get(fit) : null;
  if (!mask) {
    mask = rasterizeUvMask(fit, size);
    if (size === GARMENT_ATLAS_PX) fitMaskCache.set(fit, mask);
  }
  let lines = fitSeamCache.get(fit);
  if (!lines) {
    lines = extractSeamLines(fit);
    fitSeamCache.set(fit, lines);
  }

  // Fill baseColor with phase-locked band-limited 64x64 yarn albedo x subtle physical-scale
  // heather/slub variation (plus optional restrained patina fade when wear > 0).
  const mip = base.albedoMip64;
  const repeat = fabricRepeatForUvScale(fit.uvScale);
  const texPerPx = (repeat * MIP_PX) / size;
  const mipMask = MIP_PX - 1;
  const invSize = 1 / size;
  const invPxM = 1 / (size * fit.uvScale);
  const aaM = 1.25 * invPxM;
  const { amp, mipGain = 1.0, wWarp, wWeft, wFine, weftLift, patina, seed } = macro;
  const mipMean = base.albedoMean * 255;
  const hasWear = wear > 1e-4;
  const patScale = wear * patina;

  for (let y = 0; y < size; y++) {
    const ty = (y + 0.5) * texPerPx - 0.5;
    const iy0 = Math.floor(ty);
    const fy = ty - iy0;
    const row0 = (iy0 & mipMask) * MIP_PX;
    const row1 = ((iy0 + 1) & mipMask) * MIP_PX;
    const pRow = y * size;
    const vCoord = (y + 0.5) * invSize;
    const my = (y + 0.5) * invPxM;
    const myWarp = my * 85 + seed;
    const myWeft = my * 210;
    const myFine = my * 380 + seed * 1.9;
    const myP1 = my * 7.5 + 3.7 + seed;
    const myP2 = my * 19.0 + 7.1;

    for (let x = 0; x < size; x++) {
      const idx = pRow + x;
      const o = idx * 4;
      const mv = mask[idx];
      if (!mv) {
        data[o] = fillRgb[0]; data[o + 1] = fillRgb[1]; data[o + 2] = fillRgb[2]; data[o + 3] = 255;
        continue;
      }
      const tx = (x + 0.5) * texPerPx - 0.5;
      const ix0 = Math.floor(tx);
      const fx = tx - ix0;
      const x0 = ix0 & mipMask, x1 = (ix0 + 1) & mipMask;
      const a = mip[row0 + x0], b = mip[row0 + x1], c = mip[row1 + x0], d = mip[row1 + x1];
      const yRaw = (a + (b - a) * fx) + ((c + (d - c) * fx) - (a + (b - a) * fx)) * fy;
      const yv = clampByte(mipGain === 1 ? yRaw : (mipMean + (yRaw - mipMean) * mipGain));
      const ly = LIN_YARN_LUT[yv];

      const mx = (x + 0.5) * invPxM;
      const nWarp = vnoise(mx * 210, myWarp);
      const nWeft = vnoise(mx * 85 + seed * 0.7, myWeft);
      const nFine = vnoise(mx * 380, myFine);
      const nv = wWarp * nWarp + wWeft * nWeft + wFine * nFine;
      const mod = ly * clamp(1 + amp * (nv * 2 - 1), 0.82, 1.18);
      const lift = weftLift > 0 && nWeft > 0.58 ? weftLift * (nWeft - 0.58) * 2.2 : 0;

      let cr = lr, cg = lg, cb = lb;
      if (hasPattern) {
        const panel = panelsById[mv - 1];
        if (panel) {
          const uCoord = (x + 0.5) * invSize;
          const px = (uCoord - panel.ox) / panel.scale;
          const py = (vCoord - panel.oy) / panel.scale;
          const rx = panel.mirrorU ? (panel.maxX - px) : (panel.minX + px);
          const ry = panel.minY + (panel.h - py);
          const mix = patternMix(pat, rx, ry, aaM);
          if (mix > 0) {
            cr += (lrB - lr) * mix;
            cg += (lgB - lg) * mix;
            cb += (lbB - lb) * mix;
          }
        }
      }
      if (hasWear) {
        const pn = 0.55 * vnoise(mx * 7.5 + 11.3, myP1) + 0.45 * vnoise(mx * 19.0 + seed, myP2);
        const wm = pn > 0.25 ? patScale * ((pn - 0.25) / 0.75) : 0;
        if (wm > 0) {
          cr += (wr - cr) * wm;
          cg += (wg - cg) * wm;
          cb += (wb - cb) * wm;
        }
      }
      data[o] = toSrgbByte(cr * mod + lift);
      data[o + 1] = toSrgbByte(cg * mod + lift * 0.99);
      data[o + 2] = toSrgbByte(cb * mod + lift * 0.97);
      data[o + 3] = 255;
    }
  }

  ensureScratch(size);
  const pxPerM = fit.uvScale * size;

  // Pass 0: restrained seam/hem-edge fading & roping (only when wear > 0; drawn beneath seams/stitches)
  if (hasWear && lines.length > 0) {
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const spec = stitchSpecFor(base.fabric, slotKey, line.kind, line.part, line.otherPart);
      if (!(spec.wearWidthM > 0)) continue;
      const partVal = line.part + 1;
      const basePts = buildOffsetPoints(line, 0, size);
      const wrPx = Math.max(3.0, spec.wearWidthM * pxPerM);
      const n = basePts.length / 2;
      const segCount = line.closed ? n : n - 1;
      dirtyLen = 0;
      for (let s = 0; s < segCount; s++) {
        const i0 = s, i1 = (s + 1) % n;
        scatterCapsule(size, basePts[i0 * 2], basePts[i0 * 2 + 1], basePts[i1 * 2], basePts[i1 * 2 + 1], 0, wrPx, mask, partVal, true);
      }
      flushWearCov(data, size, fit.uvScale, pal.wearRgb, wear * macro.edgeWear * spec.wearGain, macro.seed + i * 0.37);
    }
  }

  if (includeSeams && lines.length > 0) {
    // Pass 1: soft baked seam ambient darkening, ditches, turned edges, ridge highlights & fold creases
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const partVal = line.part + 1;
      const spec = stitchSpecFor(base.fabric, slotKey, line.kind, line.part, line.otherPart);
      if (spec.ditchM > 0) {
        const basePts = buildOffsetPoints(line, 0, size);
        const dw = Math.max(1.8, spec.ditchM * pxPerM);
        // Wide soft ambient seam shadow (replaces separate aoMap)
        strokePolyline(data, size, basePts, line.closed, dw * 1.1, pal.ditchAo, mask, partVal, true, Math.max(2.6, dw * 1.35));
        // Crisp seam ditch
        strokePolyline(data, size, basePts, line.closed, dw, pal.ditch, mask, partVal, false, 1.0);
      }
      if (spec.edgeShadeM > 0) {
        const edgePts = buildOffsetPoints(line, 0, size);
        const ew = Math.max(1.5, spec.edgeShadeM * pxPerM);
        strokePolyline(data, size, edgePts, line.closed, ew * 0.9, pal.foldAo, mask, partVal, true, Math.max(2.0, ew * 1.15));
        strokePolyline(data, size, edgePts, line.closed, ew, pal.fold, mask, partVal, false, 1.0);
      }
      if (spec.highlightOffsetM > 0) {
        const hiPts = buildOffsetPoints(line, spec.highlightOffsetM * fit.uvScale, size);
        strokePolyline(data, size, hiPts, line.closed, Math.max(1.2, 0.0016 * pxPerM), pal.highlight, mask, partVal, false, 1.0);
      }
      if (spec.foldOffsetM > 0) {
        const foldPts = buildOffsetPoints(line, spec.foldOffsetM * fit.uvScale, size);
        const fw = Math.max(1.8, 0.0032 * pxPerM);
        strokePolyline(data, size, foldPts, line.closed, fw * 0.85, pal.foldAo, mask, partVal, true, Math.max(2.2, fw * 1.15));
        strokePolyline(data, size, foldPts, line.closed, fw, pal.fold, mask, partVal, false, 1.0);
      }
    }

    // Pass 2: crisp dashed topstitch / coverstitch / lockstitch lines with needle holes & drop-shadows
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const partVal = line.part + 1;
      const spec = stitchSpecFor(base.fabric, slotKey, line.kind, line.part, line.otherPart);
      const dashPx = Math.max(2.6, spec.dashM * pxPerM);
      const gapPx = Math.max(1.7, spec.gapM * pxPerM);
      const widthPx = Math.max(1.25, spec.widthM * pxPerM);
      const trimPx = line.closed ? 0 : Math.max(2.2, 0.003 * pxPerM);
      for (let r = 0; r < spec.rows.length; r++) {
        const offUV = spec.rows[r] * fit.uvScale;
        const pts = buildOffsetPoints(line, offUV, size);
        drawDashedStitch(data, size, pts, line.closed, dashPx, gapPx, widthPx, pal, mask, partVal, trimPx);
      }
    }
  }

  // Dilate 6 px into UV gutter and clean untouched padding (compresses cleanly in PNG)
  dilateGutter(data, mask, size, 6, fillRgb);

  const label = `${slotKey || 'garment'}_${base.fabric}`;
  return {
    baseTex: makeAtlasDataTexture(data, size, `${label}_baseColor`, true),
    seamSummary: summarizeSeamLines(lines),
  };
}

/**
 * Apply `{ color, fabric, roughness, wear }` to `mat`.
 * `normalMap` and `roughnessMap` use shared 256x256 DataTexture fabric tiles at 3,200 px/m.
 * When `fit` has seam-split UV topology, `map` is a per-garment 1024x1024 DataTexture atlas
 * at `repeat = [1, 1]` with baked colour, band-limited yarn albedo, subtle heather/slub,
 * optional wear, baked seam ambient darkening, and physical-scale seams/hems/stitches.
 */
export function applyFabricToMaterial(mat, m, uvScale = 1, fit = null, slotKey = 'garment') {
  if (!mat || !m) return;
  const base = getFabricBase(m.fabric);
  const effUvScale = (fit && fit.uvScale > 0) ? fit.uvScale : uvScale;
  const repeat = fabricRepeatForUvScale(effUvScale);
  const wear = Number.isFinite(m.wear) ? clamp(m.wear, 0, 1) : 0;
  const ud = mat.userData || (mat.userData = {});

  const targetRough = clamp(Number.isFinite(m.roughness) ? m.roughness : base.roughMean, 0, 1);
  const desiredMrKey = mrCacheKeyFor(base, targetRough);
  const prevHadMaps = !!mat.map;
  const prevHadAo = !!mat.aoMap;
  const prevHadSheen = mat.sheen > 0;
  const sameFabric = ud.fabric === base.fabric;
  const ownedPbr = ownedSlotTextures.get(mat);
  let roughMapMean = base.roughMean;
  let roughFactor = base.roughMean > 0 ? Math.min(1, targetRough / base.roughMean) : 1;

  if (sameFabric && mat.normalMap && mat.roughnessMap && ownedPbr && ownedPbr.normal && ownedPbr.mr) {
    ownedPbr.normal.repeat.set(repeat, repeat);
    if (slotActiveMrKey.get(mat) === desiredMrKey && Number.isFinite(ud.roughnessMapMean) && ud.roughnessMapMean > 0) {
      ownedPbr.mr.repeat.set(repeat, repeat);
      roughMapMean = ud.roughnessMapMean;
      roughFactor = Math.min(1, targetRough / roughMapMean);
    } else {
      ownedPbr.mr.dispose();
      releaseSlotMr(mat);
      const mrInfo = acquireMrTexture(base, targetRough);
      if (mrInfo.cached) slotMrKey.set(mat, mrInfo.key);
      const rTex = cloneWithRepeat(mrInfo.tex, repeat);
      ownedPbr.mr = rTex;
      mat.roughnessMap = rTex;
      mat.metalnessMap = rTex;
      roughMapMean = mrInfo.qMean;
      roughFactor = mrInfo.roughnessFactor;
    }
    if (!ud.bakedColor && ownedPbr.albedo) ownedPbr.albedo.repeat.set(repeat, repeat);
  } else {
    disposeSlotTextures(mat);
    const mrInfo = acquireMrTexture(base, targetRough);
    if (mrInfo.cached) slotMrKey.set(mat, mrInfo.key);
    const nTex = cloneWithRepeat(base.normal, repeat);
    const rTex = cloneWithRepeat(mrInfo.tex, repeat);
    mat.normalMap = nTex;
    // Share the exact Texture between metalnessMap and roughnessMap (with metalness: 0, B: 0)
    // so GLTFExporter returns it directly without re-compositing a duplicate canvas.
    mat.roughnessMap = rTex;
    mat.metalnessMap = rTex;
    let aTex = null;
    if (!fit || !fit.renderUV) {
      aTex = cloneWithRepeat(base.albedo, repeat);
      mat.map = aTex;
    }
    ownedSlotTextures.set(mat, { albedo: aTex, normal: nTex, mr: rTex });
    roughMapMean = mrInfo.qMean;
    roughFactor = mrInfo.roughnessFactor;
  }

  const hasFitAtlas = !!(fit && fit.renderIndex && fit.renderUV && fit.renderToWelded && fit.uvScale > 0);
  if (hasFitAtlas) {
    // Release any initial tiled albedo clone created before the first garment fit arrived.
    const curPbr = ownedSlotTextures.get(mat);
    if (curPbr && curPbr.albedo) {
      curPbr.albedo.dispose();
      curPbr.albedo = null;
    }
    const includeSeams = ud._includeSeams !== false;
    const pat = m.pattern;
    const patSig = (!pat || pat.type === 'solid') ? 'solid' : `${pat.type}:${pat.color}:${Number(pat.scale).toFixed(6)}:${pat.direction}`;
    const sig = `${slotKey}|${m.color}|${base.fabric}|${wear.toFixed(6)}|${patSig}|${includeSeams ? 1 : 0}|${fitTopologySig(fit)}`;
    if (slotAtlasSig.get(mat) !== sig || slotAtlasFit.get(mat) !== fit || !ownedSlotAtlas.get(mat)) {
      disposeSlotAtlas(mat);
      const atlas = buildGarmentAtlas(base, { ...m, wear }, fit, slotKey, { includeSeams });
      mat.map = atlas.baseTex;
      mat.aoMap = null;
      ownedSlotAtlas.set(mat, [atlas.baseTex]);
      slotAtlasSig.set(mat, sig);
      slotAtlasFit.set(mat, fit);
      slotAtlasBuilds.set(mat, (slotAtlasBuilds.get(mat) || 0) + 1);
      ud.seamSummary = atlas.seamSummary;
      ud.atlasSize = GARMENT_ATLAS_PX;
    } else {
      const owned = ownedSlotAtlas.get(mat);
      if (owned && owned[0] && mat.map !== owned[0]) mat.map = owned[0];
      mat.aoMap = null;
    }
    // Base colour is baked into the 1024x1024 sRGB atlas so contrast stitches can exceed base colour on dark fabrics.
    mat.color.set('#ffffff');
    ud.bakedColor = true;
  } else {
    disposeSlotAtlas(mat);
    slotAtlasSig.delete(mat);
    slotAtlasFit.delete(mat);
    const curPbr = ownedSlotTextures.get(mat);
    if (curPbr && (!mat.map || !curPbr.albedo)) {
      const aTex = cloneWithRepeat(base.albedo, repeat);
      curPbr.albedo = aTex;
      mat.map = aTex;
    }
    mat.aoMap = null;
    mat.color.set(m.color);
    ud.bakedColor = false;
  }

  mat.metalness = 0;
  mat.roughness = roughFactor;
  // Negate normalScale.y on derivative-tangent meshes (matches GLTFLoader and keeps GLTFExporter flipY = false).
  mat.normalScale.set(base.shading.normalScale, -base.shading.normalScale);
  mat.sheen = base.shading.sheen;
  mat.sheenRoughness = base.shading.sheenRoughness;
  const luma = srgbLuma(m.color);
  mat.sheenColor.set(m.color).lerp(new THREE.Color(0xf5f2ec), 0.35 + 0.25 * luma);

  ud.fabric = base.fabric;
  ud.color = m.color;
  ud.wear = wear;
  ud.patternType = (m.pattern && m.pattern.type) || 'solid';
  ud.uvScale = effUvScale;
  ud.repeat = repeat;
  ud.texelDensityPxPerM = FABRIC_TEXEL_DENSITY_PX_PER_M;
  ud.roughnessMapMean = roughMapMean;
  slotActiveMrKey.set(mat, desiredMrKey);

  if (prevHadMaps !== !!mat.map || prevHadAo !== !!mat.aoMap || prevHadSheen !== (mat.sheen > 0)) mat.needsUpdate = true;
}
