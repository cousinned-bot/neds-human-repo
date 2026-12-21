// Procedural hair strand maps and physical alpha-masked hair materials (CC0 1.0 original).
// Kept separate from src/hair.js so src/hair.js remains pure JS with zero three.js dependency.
// Both materials bake alpha directly into the RGBA map with transparent: false and alphaTest > 0
// so GLTFExporter writes standard glTF 2.0 alphaMode: "MASK" + embedded PNG (renders cleanly in
// both Three.js WebGL and Blender Eevee with zero depth-sort artifacts).
import * as THREE from 'three';

function mulberry32(seed) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildNormalCanvas(height, W, H, strengthX, strengthY, wrapX) {
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const ctx = c.getContext('2d'), img = ctx.createImageData(W, H), d = img.data;
  for (let y = 0; y < H; y++) {
    const ym = Math.max(0, y - 1), yp = Math.min(H - 1, y + 1);
    for (let x = 0; x < W; x++) {
      const xm = wrapX ? (x + W - 1) % W : Math.max(0, x - 1);
      const xp = wrapX ? (x + 1) % W : Math.min(W - 1, x + 1);
      const dx = (height[y * W + xp] - height[y * W + xm]) * strengthX;
      const dy = (height[yp * W + x] - height[ym * W + x]) * strengthY;
      const inv = 1 / Math.hypot(-dx, -dy, 1);
      const o = (y * W + x) * 4;
      d[o] = Math.round((-dx * inv * 0.5 + 0.5) * 255);
      d[o + 1] = Math.round((-dy * inv * 0.5 + 0.5) * 255);
      d[o + 2] = Math.round((inv * 0.5 + 0.5) * 255);
      d[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/**
 * Generate 512x512 seamless-X RGBA cap/shell maps:
 *   - UV v=0 (canvas y=H-1): crown / parting line (100% opaque, subtly deeper root AO)
 *   - UV v=0..0.88: fine coherent longitudinal combed fibres with soft macro sub-lock shading
 *   - UV v=0.88..1.00 (canvas y=0..0.12*H): organic feathered wispy hairline / hem alpha fade
 */
function createCapMaps(W = 512, H = 512) {
  const r = mulberry32(740111);
  // Multi-scale column strand profiles (seamless in X via periodic harmonics + fine smoothed fibres)
  const fine = new Float32Array(W), med = new Float32Array(W), tone = new Float32Array(W), tipEnd = new Float32Array(W);
  const raw = new Float32Array(W), rawTip = new Float32Array(W);
  for (let x = 0; x < W; x++) { raw[x] = r(); rawTip[x] = r(); tone[x] = 0.84 + 0.28 * r(); }
  for (let x = 0; x < W; x++) {
    const xm = (x + W - 1) % W, xp = (x + 1) % W;
    const xm2 = (x + W - 2) % W, xp2 = (x + 2) % W;
    fine[x] = 0.20 * raw[xm] + 0.60 * raw[x] + 0.20 * raw[xp];
    med[x] = 0.15 * raw[xm2] + 0.22 * raw[xm] + 0.26 * raw[x] + 0.22 * raw[xp] + 0.15 * raw[xp2];
    // Ultra-fine, organic feathered hairline/hem ends between v = 0.945 and v = 0.996 (no chunky grass teeth)
    const th = (x / W) * Math.PI * 2;
    const fineHarm = 0.5 + 0.20 * Math.sin(th * 37 + 0.7) + 0.16 * Math.sin(th * 79 + 2.1) + 0.14 * Math.cos(th * 137 - 0.5);
    const local = 0.20 * rawTip[xm] + 0.60 * rawTip[x] + 0.20 * rawTip[xp];
    tipEnd[x] = 0.928 + 0.068 * Math.max(0, Math.min(1, 0.35 * fineHarm + 0.65 * local));
  }
  const height = new Float32Array(W * H);
  const aCanvas = document.createElement('canvas'); aCanvas.width = W; aCanvas.height = H;
  const aCtx = aCanvas.getContext('2d'), aImg = aCtx.createImageData(W, H), ad = aImg.data;
  const rCanvas = document.createElement('canvas'); rCanvas.width = W; rCanvas.height = H;
  const rCtx = rCanvas.getContext('2d'), rImg = rCtx.createImageData(W, H), rd = rImg.data;

  for (let y = 0; y < H; y++) {
    // flipY=true -> UV v = 1 - y / (H - 1)
    const v = 1.0 - y / (H - 1);
    const rootAo = 0.82 + 0.18 * Math.min(1, v / 0.18);
    // Subtle anisotropic-style sheen ribbon across upper-mid crown & lower mid-shaft
    const sheen1 = Math.exp(-Math.pow((v - 0.34) / 0.16, 2)) * 0.10;
    const sheen2 = Math.exp(-Math.pow((v - 0.68) / 0.14, 2)) * 0.05;
    for (let x = 0; x < W; x++) {
      // Gentle sinusoidal comb drift along v so fibres flow naturally instead of rigid ruler stripes
      const th = (x / W) * Math.PI * 2;
      const drift = Math.sin(v * Math.PI * 3.0 + Math.sin(th * 4) * 1.4) * 2.2;
      const sx = ((x + drift) % W + W) % W;
      const x0 = Math.floor(sx), x1 = (x0 + 1) % W, fx = sx - x0;
      const f = fine[x0] * (1 - fx) + fine[x1] * fx;
      const m = med[x0] * (1 - fx) + med[x1] * fx;
      const t = tone[x0] * (1 - fx) + tone[x1] * fx;
      // Soft macro combed lock grouping (12 broad locks per repeat)
      const clump = 0.5 + 0.35 * Math.sin(th * 10 + v * 1.6) + 0.15 * Math.cos(th * 19 - v * 2.1);
      const h = 0.45 * f + 0.30 * m + 0.25 * clump;
      height[y * W + x] = h;

      const lum = Math.max(0.60, Math.min(1.0, (0.72 + 0.30 * h) * (0.88 + 0.12 * t) * rootAo + sheen1 * 0.55 + sheen2 * 0.40));
      const te = tipEnd[x0] * (1 - fx) + tipEnd[x1] * fx;
      let alpha = 1.0;
      if (v > te - 0.028) {
        const uFade = Math.max(0, Math.min(1, (te - v) / 0.028));
        alpha = uFade * uFade * (3 - 2 * uFade);
      }
      if (v > 0.994) alpha *= Math.max(0, (1.0 - v) / 0.006);

      const o = (y * W + x) * 4;
      ad[o] = Math.round(lum * 255);
      ad[o + 1] = Math.round(lum * 250);
      ad[o + 2] = Math.round(lum * 244);
      ad[o + 3] = Math.round(alpha * 255);

      // Remember Three.js multiplies material.roughness (1.0) by roughnessMap -> keep 0.74..0.95 for soft dry matte hair!
      const rough = Math.max(0.74, Math.min(0.95, 0.88 - 0.10 * h - 0.06 * sheen1));
      const rv = Math.round(rough * 255);
      rd[o] = rv; rd[o + 1] = rv; rd[o + 2] = rv; rd[o + 3] = 255;
    }
  }
  aCtx.putImageData(aImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);
  const nCanvas = buildNormalCanvas(height, W, H, 2.4, 0.35, true);

  const mk = (cv, srgb) => {
    const tex = new THREE.CanvasTexture(cv);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  };
  return { albedo: mk(aCanvas, true), normal: mk(nCanvas, false), roughness: mk(rCanvas, false) };
}

/**
 * Generate 512x512 RGBA multi-strand hair-card maps:
 *   - UV u in [0, 1] across card width (ClampToEdge)
 *   - UV v=0 (canvas y=H) root -> v=1 (canvas y=0) wispy tapered needle tips
 *   - 5 organic sub-locks of ~12 crisp waving strands each + delicate outer flyaway wisps
 *   - Soft staggered root fade-in (v=0..0.14) and staggered needle tips (v=0.72..0.99)
 */
function createStrandCardMaps(W = 512, H = 512) {
  const rand = mulberry32(740223);
  const aCanvas = document.createElement('canvas'); aCanvas.width = W; aCanvas.height = H;
  const g = aCanvas.getContext('2d');
  g.clearRect(0, 0, W, H);

  // Height buffer for crisp strand-aligned normal & roughness maps
  const hCanvas = document.createElement('canvas'); hCanvas.width = W; hCanvas.height = H;
  const hg = hCanvas.getContext('2d');
  hg.fillStyle = 'rgb(0,0,0)';
  hg.fillRect(0, 0, W, H);

  const drawStrand = (uStart, uEnd, vStart, vEnd, waveAmp, waveFreq, wavePhase, wRoot, shade, alphaPeak, hVal) => {
    const steps = 28;
    const lx = [], ly = [], rx = [], ry = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const v = vStart + (vEnd - vStart) * t;
      const y = (1 - v) * H; // flipY=true: v=0 -> H, v=1 -> 0
      const env = Math.sin(t * Math.PI);
      const u = uStart + (uEnd - uStart) * t + Math.sin(t * Math.PI * waveFreq + wavePhase) * waveAmp * env;
      const x = u * W;
      // Softly tapered root (no blunt tab) and sharp needle point at tip
      const rootEase = Math.min(1, t / 0.14);
      const tipEase = t < 0.62 ? 1.0 : Math.pow(Math.max(0, 1 - (t - 0.62) / 0.38), 1.05);
      const hw = Math.max(0.4, 0.5 * wRoot * (0.28 + 0.72 * rootEase) * tipEase);
      lx.push(x - hw); ly.push(y);
      rx.push(x + hw); ry.push(y);
    }
    const y0 = (1 - vStart) * H, y1 = (1 - vEnd) * H;
    const rC = Math.min(255, shade + 4), gC = shade, bC = Math.max(0, shade - 5);
    const grad = g.createLinearGradient(0, y0, 0, y1);
    grad.addColorStop(0.00, `rgba(${Math.round(rC * 0.80)},${Math.round(gC * 0.80)},${Math.round(bC * 0.80)},0)`);
    grad.addColorStop(0.14, `rgba(${Math.round(rC * 0.90)},${Math.round(gC * 0.90)},${Math.round(bC * 0.90)},${(alphaPeak * 0.94).toFixed(3)})`);
    grad.addColorStop(0.44, `rgba(${Math.min(255, rC + 10)},${Math.min(255, gC + 10)},${Math.min(255, bC + 8)},${alphaPeak.toFixed(3)})`);
    grad.addColorStop(0.82, `rgba(${rC},${gC},${bC},${(alphaPeak * 0.90).toFixed(3)})`);
    grad.addColorStop(1.00, `rgba(${rC},${gC},${bC},0)`);
    const trace = (ctx) => {
      ctx.beginPath();
      ctx.moveTo(lx[0], ly[0]);
      for (let i = 1; i <= steps; i++) ctx.lineTo(lx[i], ly[i]);
      for (let i = steps; i >= 0; i--) ctx.lineTo(rx[i], ry[i]);
      ctx.closePath();
    };
    g.fillStyle = grad; trace(g); g.fill();
    const hv = Math.round(hVal * 255);
    hg.fillStyle = `rgb(${hv},${hv},${hv})`; trace(hg); hg.fill();
  };

  // 5 cohesive organic sub-locks forming a richly textured hair card with crisp fine gaps
  const clumps = [
    { uc: 0.16, spread: 0.085, v0: 0.02, v1: 0.84, count: 14 },
    { uc: 0.33, spread: 0.095, v0: 0.00, v1: 0.94, count: 18 },
    { uc: 0.50, spread: 0.105, v0: 0.00, v1: 0.99, count: 22 },
    { uc: 0.67, spread: 0.095, v0: 0.01, v1: 0.92, count: 18 },
    { uc: 0.84, spread: 0.085, v0: 0.03, v1: 0.82, count: 14 },
  ];
  for (const cl of clumps) {
    const clWaveP = rand() * Math.PI * 2;
    const clTipU = cl.uc + (rand() - 0.5) * 0.035;
    for (let i = 0; i < cl.count; i++) {
      const off = (rand() + rand() - 1.0) * cl.spread;
      const uStart = Math.max(0.04, Math.min(0.96, cl.uc + off));
      // Strands converge slightly toward their sub-lock's tapered tip
      const uEnd = Math.max(0.04, Math.min(0.96, clTipU + off * 0.42 + (rand() - 0.5) * 0.02));
      const vStart = cl.v0 + rand() * 0.09;
      const vEnd = Math.min(0.995, cl.v1 - rand() * 0.16);
      const wRoot = 6.5 + rand() * 7.5; // survives mipmap downsampling into crisp flowing strands
      const shade = Math.round(156 + rand() * 98);
      const alphaPeak = 0.82 + rand() * 0.18;
      const waveAmp = 0.006 + rand() * 0.014;
      const waveFreq = 1.2 + rand() * 1.2;
      const hVal = 0.40 + 0.55 * ((shade - 182) / 70);
      drawStrand(uStart, uEnd, vStart, vEnd, waveAmp, waveFreq, clWaveP + (rand() - 0.5) * 0.6, wRoot, shade, alphaPeak, hVal);
    }
  }
  // Delicate outer flyaway accent wisps breaking up the side edges of each card (kept cohesive, no isolated 1-px dots)
  for (let i = 0; i < 8; i++) {
    const side = i < 4 ? -1 : 1;
    const uStart = 0.5 + side * (0.33 + rand() * 0.09);
    const uEnd = Math.max(0.05, Math.min(0.95, uStart + side * (0.005 + rand() * 0.025)));
    drawStrand(uStart, uEnd, 0.08 + rand() * 0.22, 0.62 + rand() * 0.24, 0.008 + rand() * 0.010, 1.4, rand() * 6.28, 5.5 + rand() * 3.0, Math.round(195 + rand() * 52), 0.80, 0.72);
  }

  // Extract height & build normal + roughness canvases
  const hd = hg.getImageData(0, 0, W, H).data;
  const height = new Float32Array(W * H);
  const rCanvas = document.createElement('canvas'); rCanvas.width = W; rCanvas.height = H;
  const rCtx = rCanvas.getContext('2d'), rImg = rCtx.createImageData(W, H), rd = rImg.data;
  for (let y = 0; y < H; y++) {
    const v = 1 - y / (H - 1);
    const sheen = Math.exp(-Math.pow((v - 0.42) / 0.18, 2)) * 0.12;
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const hv = hd[i * 4] / 255;
      height[i] = hv;
      // Soft dry hair roughness (multiplied by material.roughness = 1.0) — no wet white crown blobs
      const rv = Math.round(Math.max(0.72, Math.min(0.94, 0.87 - 0.12 * hv - sheen * 0.5)) * 255);
      rd[i * 4] = rv; rd[i * 4 + 1] = rv; rd[i * 4 + 2] = rv; rd[i * 4 + 3] = 255;
    }
  }
  rCtx.putImageData(rImg, 0, 0);
  const nCanvas = buildNormalCanvas(height, W, H, 1.8, 0.25, false);

  const mk = (cv, srgb) => {
    const tex = new THREE.CanvasTexture(cv);
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  };
  return { albedo: mk(aCanvas, true), normal: mk(nCanvas, false), roughness: mk(rCanvas, false) };
}

/**
 * Create the paired alpha-masked hair PBR materials:
 *   - [0] 'hair-cap': sculpted volume shell with feathered wispy hairline/hem
 *   - [1] 'hair-strands': broad layered multi-strand cards strictly outside the shell
 */
export function createHairMaterials(hexColor = '#3a271c') {
  const capMaps = createCapMaps(512, 512);
  const strandMaps = createStrandCardMaps(512, 512);
  const col = new THREE.Color(hexColor);
  const sheenCol = col.clone().lerp(new THREE.Color(0xc8a484), 0.34);
  const cap = new THREE.MeshPhysicalMaterial({
    name: 'hair-cap',
    color: col.clone(),
    vertexColors: true,
    map: capMaps.albedo,
    normalMap: capMaps.normal,
    normalScale: new THREE.Vector2(0.28, 0.28),
    roughnessMap: capMaps.roughness,
    roughness: 1.0,
    metalness: 0.0,
    sheen: 0.24,
    sheenRoughness: 0.58,
    sheenColor: sheenCol.clone(),
    transparent: false,
    alphaTest: 0.42,
    side: THREE.DoubleSide,
  });
  const strands = new THREE.MeshPhysicalMaterial({
    name: 'hair-strands',
    color: col.clone(),
    vertexColors: true,
    map: strandMaps.albedo,
    normalMap: strandMaps.normal,
    normalScale: new THREE.Vector2(0.26, 0.26),
    roughnessMap: strandMaps.roughness,
    roughness: 1.0,
    metalness: 0.0,
    sheen: 0.28,
    sheenRoughness: 0.54,
    sheenColor: sheenCol.clone(),
    transparent: false,
    alphaTest: 0.35,
    side: THREE.DoubleSide,
  });
  return { cap, strands, list: [cap, strands] };
}

/** Sync all hair material colours & sheen tint from hair.color hex. */
export function syncHairColors(hairMats, hexColor = '#3a271c', style) {
  const col = new THREE.Color(hexColor);
  const sheenCol = col.clone().lerp(new THREE.Color(0xc8a484), 0.34);
  for (const m of hairMats.list) {
    m.color.copy(col);
    m.sheenColor.copy(sheenCol);
    // The swept cap's UVs follow growth around the temples and over the
    // crown. Stretch the highlight across the fibres, keeping roots dark.
    const swept = style === 'swept-back';
    const isCap = m === hairMats.cap;
    if (swept !== (m.anisotropy > 0)) m.needsUpdate = true;
    m.anisotropy = swept ? (isCap ? .29 : .38) : 0;
    m.roughness = swept ? (isCap ? .91 : .86) : 1;
    m.sheen = swept ? (isCap ? .11 : .16) : (isCap ? .24 : .28);
    m.specularIntensity = swept ? (isCap ? .27 : .33) : 1;
    m.alphaTest = swept ? (isCap ? .34 : .42) : (isCap ? .42 : .35);
    m.sheenRoughness = swept ? (isCap ? .63 : .56) : (isCap ? .58 : .54);
    m.normalScale.setScalar(swept ? (isCap ? .38 : .24) : (isCap ? .28 : .26));
  }
}

export function createHairMaterial(hexColor = '#3a271c') {
  return createHairMaterials(hexColor).cap;
}
