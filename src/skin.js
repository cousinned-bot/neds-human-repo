// Procedural and geometric human skin shading (original to this project, CC0 / no external assets):
//  1. Seamless tileable 512x512 procedural micro-maps (dermal mottling albedo, pore/grain tangent
//     normal map, and micro-roughness map) that tile cleanly across all UDIM tiles with zero seams.
//  2. Dynamic per-vertex warm crevice occlusion (1-ring mean curvature) and geometric anatomical
//     face colour zones (lips, brow ridge, cheeks, nose, ears, eye rim) recomputed from the morphed
//     body mesh with no per-body constant tables.
//  3. Physical skin material (MeshPhysicalMaterial) with soft vellus-hair grazing sheen and a
//     pre-integrated warm subsurface scatter wrap band across the shadow terminator.
import * as THREE from 'three';
import {traceEyeLight} from './brows.js';
import {eyeShadeStrength} from './studio/lid-light.mjs';
import { SKIN_DEFAULTS, skinParams, srgbLuma } from './appearance.js';

function mulberry32(seed) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Periodic 2D value noise on a [0,1)^2 torus with exact integer period `period`. */
function periodicNoiseGrid(period, seed) {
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
  const sx = tx * tx * tx * (tx * (tx * 6 - 15) + 10);
  const sy = ty * ty * ty * (ty * (ty * 6 - 15) + 10);
  const a = g[y0 * P + x0], b = g[y0 * P + x1], c = g[y1 * P + x0], d = g[y1 * P + x1];
  return (a + (b - a) * sx) + ((c + (d - c) * sx) - (a + (b - a) * sx)) * sy;
}

/** Periodic cellular pore dimple field on a [0,1)^2 torus (G x G jittered pore centres). */
function buildPoreLayer(G, seed) {
  const r = mulberry32(seed);
  const px = new Float32Array(G * G), py = new Float32Array(G * G), rad = new Float32Array(G * G), amp = new Float32Array(G * G);
  for (let i = 0; i < G * G; i++) {
    px[i] = 0.15 + 0.70 * r();
    py[i] = 0.15 + 0.70 * r();
    rad[i] = 0.18 + 0.14 * r();
    amp[i] = 0.55 + 0.45 * r();
  }
  return { G, px, py, rad, amp };
}

function samplePores(layer, u, v) {
  const G = layer.G;
  const fx = u * G, fy = v * G;
  const cx = Math.floor(fx), cy = Math.floor(fy);
  let sum = 0;
  for (let oy = -1; oy <= 1; oy++) {
    const gy = ((cy + oy) % G + G) % G;
    for (let ox = -1; ox <= 1; ox++) {
      const gx = ((cx + ox) % G + G) % G;
      const idx = gy * G + gx;
      const dx = (cx + ox + layer.px[idx]) - fx;
      const dy = (cy + oy + layer.py[idx]) - fy;
      const r2 = (dx * dx + dy * dy) / (layer.rad[idx] * layer.rad[idx]);
      if (r2 < 4.0) sum += layer.amp[idx] * Math.exp(-r2 * 1.9);
    }
  }
  return Math.min(1.5, sum);
}

/** Generate seamless tileable 512x512 albedo mottling, tangent-space normal, and roughness maps. */
export function createSkinMaps(size = 512) {
  const n8a = periodicNoiseGrid(8, 3201), n16a = periodicNoiseGrid(16, 3202);
  const n32a = periodicNoiseGrid(32, 3203), n64a = periodicNoiseGrid(64, 3204);
  const n8b = periodicNoiseGrid(8, 3205), n24b = periodicNoiseGrid(24, 3206);
  const n48h = periodicNoiseGrid(48, 3207), n96h = periodicNoiseGrid(96, 3208);
  const poresCoarse = buildPoreLayer(40, 3209);
  const poresFine = buildPoreLayer(72, 3210);

  const height = new Float32Array(size * size);
  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = albedoCanvas.height = size;
  const aCtx = albedoCanvas.getContext('2d'), aImg = aCtx.createImageData(size, size);

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d'), rImg = rCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const p1 = samplePores(poresCoarse, u, v);
      const p2 = samplePores(poresFine, u, v);
      const grain = 0.55 * samplePeriodic(n48h, u, v) + 0.45 * samplePeriodic(n96h, u, v);
      // subtle crisscross micro-skin lines via diamond-rotated periodic waves
      const d1 = samplePeriodic(n32a, (u + v) % 1, ((u - v) % 1 + 1) % 1);
      const h = 0.55 + 0.24 * (grain - 0.5) + 0.18 * (d1 - 0.5) - 0.36 * p1 - 0.20 * p2;
      height[y * size + x] = h;

      // subtle dermal hemoglobin (rosy) & melanin (warm golden-brown) mottling around neutral ivory
      const hemo = 0.6 * samplePeriodic(n8a, u, v) + 0.4 * samplePeriodic(n16a, u, v) - 0.5;
      const mela = 0.55 * samplePeriodic(n8b, u, v) + 0.45 * samplePeriodic(n24b, u, v) - 0.5;
      const freck = samplePeriodic(n64a, u, v) - 0.5;
      const pitDark = (p1 * 6.5 + p2 * 3.5);
      const r = Math.max(0, Math.min(255, Math.round(244 + 14 * hemo - 10 * mela - 10 * freck - pitDark * 0.75)));
      const g = Math.max(0, Math.min(255, Math.round(239 - 10 * hemo - 14 * mela - 14 * freck - pitDark * 1.05)));
      const b = Math.max(0, Math.min(255, Math.round(235 - 12 * hemo - 16 * mela - 16 * freck - pitDark * 1.15)));
      const o = (y * size + x) * 4;
      aImg.data[o] = r; aImg.data[o + 1] = g; aImg.data[o + 2] = b; aImg.data[o + 3] = 255;

      // roughness: pores are matte (~0.88), micro-ridges slightly oilier (~0.56)
      const rough = Math.max(0.48, Math.min(0.95, 0.72 + 0.16 * p1 + 0.08 * p2 - 0.10 * (grain - 0.5) + 0.08 * mela));
      const rv = Math.round(rough * 255);
      rImg.data[o] = rv; rImg.data[o + 1] = rv; rImg.data[o + 2] = rv; rImg.data[o + 3] = 255;
    }
  }
  aCtx.putImageData(aImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  // tangent-space normal map via periodic central differences on height field
  const normCanvas = document.createElement('canvas');
  normCanvas.width = normCanvas.height = size;
  const nCtx = normCanvas.getContext('2d'), nImg = nCtx.createImageData(size, size);
  const strength = 2.6;
  for (let y = 0; y < size; y++) {
    const ym = (y + size - 1) % size, yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x + size - 1) % size, xp = (x + 1) % size;
      const dx = (height[y * size + xp] - height[y * size + xm]) * strength;
      const dy = (height[yp * size + x] - height[ym * size + x]) * strength;
      const inv = 1 / Math.hypot(-dx, -dy, 1);
      const o = (y * size + x) * 4;
      nImg.data[o] = Math.round((-dx * inv * 0.5 + 0.5) * 255);
      nImg.data[o + 1] = Math.round((-dy * inv * 0.5 + 0.5) * 255);
      nImg.data[o + 2] = Math.round((inv * 0.5 + 0.5) * 255);
      nImg.data[o + 3] = 255;
    }
  }
  nCtx.putImageData(nImg, 0, 0);

  const setup = (canvas, srgb) => {
    const t = new THREE.CanvasTexture(canvas);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(6, 6);
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  };
  return {
    albedo: setup(albedoCanvas, true),
    normal: setup(normCanvas, false),
    roughness: setup(roughCanvas, false),
  };
}

/** Build the physical skin material with procedural micro-maps, vellus sheen, and warm SSS terminator wrap. */
export function createSkinMaterial() {
  const maps = createSkinMaps(512);
  const mat = new THREE.MeshPhysicalMaterial({
    name: 'skin',
    color: 0xd0a186,
    vertexColors: true,
    map: maps.albedo,
    normalMap: maps.normal,
    normalScale: new THREE.Vector2(0.36, 0.36),
    roughnessMap: maps.roughness,
    roughness: 0.72,
    metalness: 0.0,
    sheen: 0.28,
    sheenRoughness: 0.62,
    sheenColor: new THREE.Color(0xf4cebc),
  });
  mat.onBeforeCompile = (shader) => {
    // The portable face maps on UV1 carry the individual creases and oil.
    // In the creator, keep the original higher-frequency dermal tile on UV0.
    if(mat.map?.channel===1){
      shader.uniforms.ccPores={value:maps.normal};
      shader.uniforms.ccDermis={value:maps.roughness};
      shader.vertexShader='varying vec2 ccSkinUV;\n'+shader.vertexShader.replace(
        '#include <uv_vertex>','#include <uv_vertex>\nccSkinUV = uv * 6.0;');
      shader.fragmentShader='varying vec2 ccSkinUV;uniform sampler2D ccPores,ccDermis;\n'+shader.fragmentShader
        .replace('#include <normal_fragment_maps>',`#include <normal_fragment_maps>
          #if defined(USE_NORMALMAP_TANGENTSPACE) && !defined(USE_TANGENT)
            vec3 pores=texture2D(ccPores,ccSkinUV).xyz*2.0-1.0;
            // The original UV0 tile keeps its own orientation and strength,
            // independent of the exported UV1 portrait relief.
            pores.xy*=.36;
            normal=normalize(getTangentFrame(-vViewPosition,normal,ccSkinUV)*pores);
          #endif`)
        .replace('#include <roughnessmap_fragment>',`#include <roughnessmap_fragment>
          roughnessFactor *= mix(1.0,texture2D(ccDermis,ccSkinUV).g,.45);`);
    }
    const anchor = 'reflectedLight.directDiffuse += irradiance * diffuseBRDF * ( 1.0 - F );';
    const sss = `${anchor}
    float sssRawNL = dot( geometryNormal, directLight.direction );
    float sssWrap = smoothstep( -0.50, 0.22, sssRawNL ) * ( 1.0 - smoothstep( 0.0, 0.68, sssRawNL ) );
    reflectedLight.directDiffuse += directLight.color * material.diffuseContribution * vec3( 0.48, 0.10, 0.030 ) * sssWrap * 0.80 * RECIPROCAL_PI;`;
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <lights_physical_pars_fragment>',
      THREE.ShaderChunk.lights_physical_pars_fragment.replace(anchor, sss)
    );
  };
  mat.customProgramCacheKey = () => mat.map?.channel===1?'cc-skin-portrait-v2':'cc-skin-sss-v1';
  return mat;
}

/** Update skin material base colour, roughness, and luminance-adapted warm vellus sheen. */
export function applySkinAppearance(mat, rawSkin = SKIN_DEFAULTS) {
  const s = skinParams(rawSkin);
  mat.color.set(s.color);
  mat.roughness = s.roughness;
  if (s.color === SKIN_DEFAULTS.color) {
    mat.sheenColor.set(0xf4cebc);
  } else {
    const luma = srgbLuma(s.color);
    const lift = 0.28 + 0.34 * luma;
    mat.sheenColor.copy(mat.color).lerp(new THREE.Color(0xf8dfd0), lift);
  }
  mat.needsUpdate = false;
  return s;
}

/** One-time 1-ring mesh adjacency and head skin weights for fast per-morphed-body skin toning. */
export function buildSkinTopology(data) {
  const n = data.bodyVertexCount, tris = data.bodyTris;
  const sets = Array.from({ length: n }, () => new Set());
  for (let t = 0; t < tris.length; t += 3) {
    const a = tris[t], b = tris[t + 1], c = tris[t + 2];
    sets[a].add(b); sets[a].add(c);
    sets[b].add(a); sets[b].add(c);
    sets[c].add(a); sets[c].add(b);
  }
  const offsets = new Uint32Array(n + 1);
  let total = 0;
  for (let i = 0; i < n; i++) { offsets[i] = total; total += sets[i].size; }
  offsets[n] = total;
  const neighbors = new Uint32Array(total);
  for (let i = 0; i < n; i++) {
    let k = offsets[i];
    for (const nb of sets[i]) neighbors[k++] = nb;
  }
  const hb = data.boneIndex.mixamorigHead;
  const headWeight = new Float32Array(n);
  for (let v = 0; v < n; v++) {
    let w = 0;
    for (let k = 0; k < 4; k++) if (data.skinIndex[v * 4 + k] === hb) w += data.skinWeight[v * 4 + k];
    headWeight[v] = w;
  }
  return { offsets, neighbors, headWeight, logicalColors: new Float32Array(data.meta.logicalVertexCount * 3) };
}

function smoothstep(e0, e1, x) {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

function hash3(x, y, z) {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453123;
  return s - Math.floor(s);
}

/**
 * Recompute per-vertex linear RGB skin tint (crevice AO + geometric anatomical facial zones)
 * directly from the current morphed body positions and normals.
 */
export function updateSkinColors(data, body, logicalNormals, topo, renderColorArray, rawSkin = SKIN_DEFAULTS) {
  const n = data.bodyVertexCount, P = body.positions, N = logicalNormals;
  const { offsets, neighbors, headWeight, logicalColors: C } = topo;
  const skinLuma = srgbLuma(skinParams(rawSkin).color);

  // locate eye centres dynamically from the morphed eyeballs
  const gL = data.meta.groups.find((g) => g.name === 'eye-l');
  const gR = data.meta.groups.find((g) => g.name === 'eye-r');
  const eyeBox = (g) => {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = g.start; i < g.start + g.count; i++) {
      const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
    return [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2];
  };
  const cL = eyeBox(gL), cR = eyeBox(gR);
  const mx = 0.5 * (cL[0] + cR[0]), my = 0.5 * (cL[1] + cR[1]), mz = 0.5 * (cL[2] + cR[2]);
  // Use crown height (invariant to eyeSpacing, noseLength, and jawWidth) for vertical facial scale
  // so changing eye spacing never drifts the lip, cheek, nose, or ear toning zones.
  let crownY = -Infinity;
  for (let v = 0; v < n; v++) if (P[v * 3 + 1] > crownY) crownY = P[v * 3 + 1];
  const crownH = Math.max(0.08, crownY - my);
  const faceScale = crownH * 0.60;

  // Detect nose tip and exact mouth cleft (where front midline normal Y flips sharply from negative
  // on the underside of the upper lip to positive on the top of the lower lip) from the morphed face.
  let noseZ = -Infinity, noseY = my - 0.50 * faceScale;
  let upUnderY = null, upUnderNy = 0;
  let loOverY = null, loOverNy = 0;
  for (let v = 0; v < n; v++) {
    if (headWeight[v] < 0.8) continue;
    const dx = P[v * 3] - mx, dy = P[v * 3 + 1] - my, dz = P[v * 3 + 2] - mz;
    if (Math.abs(dx) < 0.14 * faceScale && dy < -0.22 * faceScale && dy > -0.68 * faceScale && dz > noseZ) {
      noseZ = dz; noseY = P[v * 3 + 1];
    }
    if (Math.abs(dx) < 0.004 && dy < -0.54 * crownH && dy > -0.70 * crownH && dz > 0.024 && N[v * 3 + 2] > 0.15) {
      const ny = N[v * 3 + 1];
      if (ny < upUnderNy) { upUnderNy = ny; upUnderY = P[v * 3 + 1]; }
    }
  }
  if (upUnderY !== null && upUnderNy < -0.25) {
    for (let v = 0; v < n; v++) {
      if (headWeight[v] < 0.8) continue;
      const dx = P[v * 3] - mx, y = P[v * 3 + 1], dz = P[v * 3 + 2] - mz;
      if (Math.abs(dx) < 0.004 && y < upUnderY && y > upUnderY - 0.012 && dz > 0.024 && N[v * 3 + 2] > 0.15) {
        const ny = N[v * 3 + 1];
        if (ny > loOverNy) { loOverNy = ny; loOverY = y; }
      }
    }
  }
  const mouthY = (upUnderY !== null && loOverY !== null && loOverNy > 0.25)
    ? 0.5 * (upUnderY + loOverY)
    : (my - 0.635 * crownH);

  C.fill(1.0);
  // Vertex colours are linear. The upper shadow follows the new
  // opening across slider edits and travels with the eye in a GLB.
  const strength=eyeShadeStrength(body.portrait);
  if(strength>0)for(const group of [gL,gR]){
    const light=traceEyeLight(data,body,group);
    if(!light)continue;
    for(let v=group.start;v<group.start+group.count;v++){
      const i=3*v;
      const {corner,shade}=light(P[i],-P[i+1]);
      const value=shade**1.68*(.965-.21*corner);
      C[i]=1+strength*(value-1);
      C[i+1]=1+strength*(value*(1-.14*corner)-1);
      C[i+2]=1+strength*(value*(1-.17*corner)-1);
    }
  }

  for (let v = 0; v < n; v++) {
    const o3 = v * 3;
    const vx = P[o3], vy = P[o3 + 1], vz = P[o3 + 2];
    const nx = N[o3], ny = N[o3 + 1], nz = N[o3 + 2];

    // 1. 1-ring mean-curvature concavity -> warm crevice occlusion / subtle ridge lift
    const s0 = offsets[v], s1 = offsets[v + 1], deg = s1 - s0;
    let ax = 0, ay = 0, az = 0, avgLen = 0;
    for (let k = s0; k < s1; k++) {
      const u = neighbors[k] * 3;
      const ex = P[u] - vx, ey = P[u + 1] - vy, ez = P[u + 2] - vz;
      ax += ex; ay += ey; az += ez;
      avgLen += Math.hypot(ex, ey, ez);
    }
    let r = 1.0, g = 1.0, b = 1.0;
    if (deg > 0 && avgLen > 1e-8) {
      const inv = 1 / deg;
      const conc = (ax * inv * nx + ay * inv * ny + az * inv * nz) / (avgLen * inv);
      if (conc > 0) {
        const ao = Math.min(0.55, conc * 1.35);
        // crevices turn warmer & deeper (hemoglobin inter-reflection) rather than flat grey
        r *= 1.0 - 0.30 * ao;
        g *= 1.0 - 0.50 * ao;
        b *= 1.0 - 0.58 * ao;
      } else {
        const lift = Math.min(0.14, -conc * 0.25);
        r *= 1.0 + 0.16 * lift;
        g *= 1.0 + 0.14 * lift;
        b *= 1.0 + 0.10 * lift;
      }
    }

    // subtle body-wide warm bounce on downward-facing surfaces
    const down = Math.max(0, -ny);
    r *= 1.0 + 0.03 * down;
    g *= 1.0 - 0.02 * down;
    b *= 1.0 - 0.04 * down;

    // 2. Geometric anatomical facial zones on head vertices
    const hw = smoothstep(0.15, 0.85, headWeight[v]);
    if (hw > 0.001) {
      const dx = vx - mx, dy = vy - my, dz = vz - mz;
      const axAbs = Math.abs(dx);
      const front = smoothstep(-0.015, 0.012, dz);

      // (a) Lips: cohesive muted-rose vermilion spanning the full upper Cupid's bow border and
      //     lower lip, with natural downward-facing upper-lip depth and a subtle mouth-cleft line.
      //     Remains strictly clear of the philtrum above so D3 (builder T13) philtrumLeak stays <= 0.025.
      const ly = vy - mouthY;
      const lipHalfW = 0.41 * faceScale;
      const lipX = axAbs / lipHalfW;
      if (lipX < 1.25 && ly > -0.26 * faceScale && ly < 0.28 * faceScale && dz > 0.014 && nz > -0.15) {
        const bow = 1.0 + 0.12 * Math.cos(Math.min(1, lipX) * Math.PI * 2.0) * (1.0 - lipX);
        const taper = Math.sqrt(Math.max(0, 1.0 - Math.min(1, lipX * lipX)));
        const hUp = (0.189 * faceScale) * taper * bow;
        const hLo = (0.175 * faceScale) * taper;
        const normY = ly >= 0 ? (ly / Math.max(0.002, hUp)) : (-ly / Math.max(0.002, hLo));
        const upFade = ly >= 0 ? (1.0 - smoothstep(0.64, 1.06, normY)) : (1.0 - smoothstep(0.60, 1.05, normY));
        const nyEase = ly >= 0 ? (1.0 - 0.35 * smoothstep(0.24, 0.52, ny)) : 1.0;
        const lipMask = hw * upFade * nyEase * (1.0 - smoothstep(0.74, 1.06, lipX)) * smoothstep(0.016, 0.025, dz);
        if (lipMask > 0.001) {
          const deep = Math.max(0, Math.min(1, (0.60 - skinLuma) / 0.45));
          const isUpper = smoothstep(-0.0015, 0.0025, ly);
          const upperShade = 1.0 - 0.15 * isUpper * (1.0 - 0.45 * deep);
          const cleftAo = 1.0 - 0.16 * (1.0 - smoothstep(0.0, 0.0024, Math.abs(ly))) * (1.0 - smoothstep(0.65, 1.0, lipX));
          const lr = (0.97 - 0.04 * deep) * upperShade * cleftAo;
          const lg = (0.58 + 0.05 * deep) * upperShade * cleftAo;
          const lb = (0.60 + 0.05 * deep) * upperShade * cleftAo;
          r = r * (1 - lipMask) + r * lr * lipMask;
          g = g * (1 - lipMask) + g * lg * lipMask;
          b = b * (1 - lipMask) + b * lb * lipMask;
        }
      }

      // (b) Eyebrows: soft feathered arch centred directly over each eyeball (tracks eyeSpacing cleanly)
      const eyeCxAbs = Math.abs((dx >= 0 ? cL[0] : cR[0]) - mx);
      const browIn = eyeCxAbs - 0.30 * faceScale;
      const browSpan = 0.62 * faceScale;
      if (axAbs > browIn - 0.06 * faceScale && axAbs < browIn + browSpan * 1.1 && dy > 0.16 * faceScale && dy < 0.48 * faceScale && dz > 0.002 && nz > 0.25) {
        const t = (axAbs - browIn) / browSpan;
        if (t > -0.1 && t < 1.1) {
          const tc = Math.max(0, Math.min(1, t));
          const arch = 0.265 * faceScale + 0.075 * faceScale * Math.pow(Math.sin(Math.PI * tc), 0.78) - 0.020 * faceScale * tc;
          const halfH = (0.068 - 0.028 * tc) * faceScale;
          const dBrow = Math.abs(dy - arch) / halfH;
          const xFade = smoothstep(0.0, 0.14, t) * (1.0 - smoothstep(0.84, 1.04, t));
          const strand = 0.84 + 0.16 * hash3(Math.round(vx * 700), Math.round(vy * 700), Math.round(vz * 700));
          // Subtle follicular under-shadow only (actual eyebrows are 3D alpha-tested cards in src/brows.js)
          const browMask = hw * xFade * (1.0 - smoothstep(0.45, 1.15, dBrow)) * 0.16 * strand;
          if (browMask > 0.001) {
            const bDark = Math.max(0.42, Math.min(1.0, skinLuma / 0.55));
            r = r * (1 - browMask) + 0.16 * bDark * browMask;
            g = g * (1 - browMask) + 0.11 * bDark * browMask;
            b = b * (1 - browMask) + 0.085 * bDark * browMask;
          }
        }
      }

      // (c) Cheek blush, nose-tip warmth, ear translucency, and eye-rim grounding
      const dCheek = Math.hypot((axAbs - 0.54 * faceScale) / (0.38 * faceScale), (dy + 0.34 * faceScale) / (0.28 * faceScale));
      const cheekW = hw * front * (1.0 - smoothstep(0.25, 1.05, dCheek)) * 0.26;
      const dNose = Math.hypot(dx / (0.24 * faceScale), (vy - noseY) / (0.24 * faceScale));
      const noseW = hw * smoothstep(0.015, 0.032, dz) * (1.0 - smoothstep(0.2, 1.05, dNose)) * 0.30;
      const earW = hw * smoothstep(1.06 * faceScale, 1.24 * faceScale, axAbs) * (1.0 - smoothstep(0.35 * faceScale, 0.60 * faceScale, Math.abs(dy + 0.08 * faceScale))) * 0.34;
      const warm = Math.min(0.42, cheekW + noseW + earW);
      if (warm > 0.001) {
        r *= 1.0 + 0.06 * warm;
        g *= 1.0 - 0.14 * warm;
        b *= 1.0 - 0.18 * warm;
      }

      // subtle eye-socket / lashline grounding around each eyeball
      const dEye = Math.min(Math.hypot(vx - cL[0], vy - cL[1], vz - cL[2]), Math.hypot(vx - cR[0], vy - cR[1], vz - cR[2]));
      const rimW = hw * (1.0 - smoothstep(0.0125, 0.0185, dEye)) * smoothstep(-0.004, 0.008, dz) * 0.36;
      if (rimW > 0.001) {
        r *= 1.0 - 0.22 * rimW;
        g *= 1.0 - 0.34 * rimW;
        b *= 1.0 - 0.36 * rimW;
      }

      // subtle forehead golden-neutral lift & lower jaw/chin cool-neutral nuance
      const fhW = hw * front * smoothstep(0.38 * faceScale, 0.78 * faceScale, dy) * (1.0 - smoothstep(0.55 * faceScale, 1.05 * faceScale, axAbs)) * 0.20;
      if (fhW > 0.001) { r *= 1.0 + 0.04 * fhW; g *= 1.0 + 0.02 * fhW; b *= 1.0 - 0.04 * fhW; }
      const jawW = hw * smoothstep(-1.12 * faceScale, -1.55 * faceScale, dy) * front * 0.18;
      if (jawW > 0.001) { r *= 1.0 - 0.08 * jawW; g *= 1.0 - 0.04 * jawW; b *= 1.0 - 0.01 * jawW; }
    }

    C[o3] = Math.max(0.05, Math.min(1.25, r));
    C[o3 + 1] = Math.max(0.05, Math.min(1.25, g));
    C[o3 + 2] = Math.max(0.05, Math.min(1.25, b));
  }

  const r2l = data.renderToLogical;
  for (let i = 0; i < r2l.length; i++) {
    const l = r2l[i] * 3;
    renderColorArray[i * 3] = C[l];
    renderColorArray[i * 3 + 1] = C[l + 1];
    renderColorArray[i * 3 + 2] = C[l + 2];
  }
}
