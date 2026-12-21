// Procedural RGBA alpha-masked eyebrow and eyelash textures and PBR materials (CC0 1.0 original).
// Kept separate from src/brows.js so src/brows.js stays pure JS with zero three.js dependency.
// Alpha is baked directly into the RGBA map with transparent: false and alphaTest > 0 so
// GLTFExporter writes standard glTF 2.0 alphaMode: "MASK" + embedded PNG (renders cleanly in both
// Three.js WebGL and Blender Eevee with zero depth-sort artifacts).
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

/** Draw one crisp tapered curved hair strand (optional root ease, needle tip). */
function drawTaperedHair(g, x0, y0, x1, y1, x2, y2, w0, w1, fillStyle, taperRoot = true) {
  const segs = 6;
  const lx = [], ly = [], rx = [], ry = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs, mt = 1 - t;
    const px = mt * mt * x0 + 2 * mt * t * x1 + t * t * x2;
    const py = mt * mt * y0 + 2 * mt * t * y1 + t * t * y2;
    const tx = 2 * mt * (x1 - x0) + 2 * t * (x2 - x1);
    const ty = 2 * mt * (y1 - y0) + 2 * t * (y2 - y1);
    const tl = Math.hypot(tx, ty) || 1;
    const nx = -ty / tl, ny = tx / tl;
    // Softly tapered at both very root (no blunt dot) and sharp needle tip
    const rootEase = taperRoot ? (0.35 + 0.65 * Math.min(1, t / 0.14)) : 1.0;
    const tipEase = Math.pow(1 - t, 0.85);
    const hw = 0.5 * (w1 + (w0 - w1) * rootEase * tipEase);
    lx.push(px + nx * hw); ly.push(py + ny * hw);
    rx.push(px - nx * hw); ry.push(py - ny * hw);
  }
  g.fillStyle = fillStyle;
  g.beginPath();
  g.moveTo(lx[0], ly[0]);
  for (let i = 1; i <= segs; i++) g.lineTo(lx[i], ly[i]);
  for (let i = segs; i >= 0; i--) g.lineTo(rx[i], ry[i]);
  g.closePath();
  g.fill();
}

/**
 * Generate a 1024x256 RGBA eyebrow strand-card texture authored medial (u=0) -> lateral (u=1).
 * Intentionally omits any opaque background bar: ONLY crisp, tapered, curving individual hair
 * strands are drawn (with bright RGB 220..255 so material.color = hair.color drives the true hue).
 * Three staggered card layers in src/brows.js build natural richness in the core while leaving
 * airy skin-peeking gaps at the medial head, upper/lower margins, and tapered tail.
 */
function createBrowTexture(W = 1024, H = 256) {
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  g.clearRect(0, 0, W, H);
  const rand = mulberry32(730109);

  // Stratified sampling along u so density is even without accidental bald bands
  const N = 490;
  for (let i = 0; i < N; i++) {
    const u = Math.min(0.97, Math.max(0.02, (i + 0.15 + 0.70 * rand()) / N * 0.94 + 0.025));
    const isMedial = Math.max(0, 1 - u / 0.22);
    const isTail = Math.max(0, (u - 0.68) / 0.32);

    // Sparser, feathery medial head so the brow begins softly above the inner canthus
    if (isMedial > 0 && rand() < isMedial * 0.42) continue;
    // Slightly thinner outer tail
    if (isTail > 0 && rand() < isTail * 0.24) continue;

    // Wide vertical distribution filling ~80% of card height so borders are wispy, never clipped flat
    const spread = 0.44 * (0.92 + 0.12 * Math.sin(u * Math.PI)) * (1 - 0.18 * isTail);
    const vRaw = 0.5 + (rand() + rand() - 1.0) * spread;
    if (vRaw < 0.09 || vRaw > 0.91) continue;

    const x0 = u * W;
    const y0 = vRaw * H;
    const distFromSpine = vRaw - 0.5; // negative = top (canvas y down), positive = bottom

    // Realistic brow hair flow:
    //  - medial head fans steeply upward (-1.10..-0.75 rad)
    //  - central body sweeps diagonally outward, lower hairs rising into spine, upper hairs easing down
    //  - lateral tail flows smoothly outward & gently downward
    const baseAng = -1.05 * isMedial * isMedial - 0.24 * (1 - isMedial) + 0.26 * isTail * isTail;
    const converge = -distFromSpine * (1.35 * (1 - isMedial * 0.75));
    const ang = baseAng + converge + (rand() - 0.5) * 0.26;

    const len = (54 + rand() * 58) * (0.82 + 0.22 * (1 - u * 0.35));
    const x2 = x0 + Math.cos(ang) * len;
    const y2 = y0 + Math.sin(ang) * len;
    const curve = (rand() - 0.5) * 14 + (distFromSpine > 0 ? -9 : 8) * (1 - isMedial * 0.5);
    const x1 = 0.5 * (x0 + x2) - Math.sin(ang) * curve;
    const y1 = 0.5 * (y0 + y2) + Math.cos(ang) * curve;

    // Bright RGB (220..255) preserves hair.color warmth instead of crushing brown to black
    const shade = Math.round(218 + rand() * 37);
    const warmR = Math.min(255, shade + 4);
    const warmB = Math.max(0, shade - 4);
    const edgeFade = 1 - 0.22 * Math.min(1, Math.abs(distFromSpine) / 0.38);
    const alpha = Math.min(1, (0.78 + rand() * 0.22) * edgeFade);
    const grad = g.createLinearGradient(x0, y0, x2, y2);
    grad.addColorStop(0.00, `rgba(${warmR},${shade},${warmB},${(alpha * 0.25).toFixed(3)})`);
    grad.addColorStop(0.18, `rgba(${warmR},${shade},${warmB},${alpha.toFixed(3)})`);
    grad.addColorStop(0.76, `rgba(${warmR},${shade},${warmB},${(alpha * 0.92).toFixed(3)})`);
    grad.addColorStop(1.00, `rgba(${warmR},${shade},${warmB},0)`);

    // Sized at 4.0..7.8 px on 1024x256 so distinct hair tufts survive mipmap minification at portrait distance
    const w0 = (4.2 + rand() * 3.8) * (1 - 0.22 * isTail);
    drawTaperedHair(g, x0, y0, x1, y1, x2, y2, w0, 0.8, grad);
  }

  // Gentle perimeter margin fade so no stroke ever terminates against a hard UV rectangle edge
  const img = g.getImageData(0, 0, W, H), d = img.data;
  const ss = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  for (let y = 0; y < H; y++) {
    const vf = y / (H - 1);
    const vy = ss(0.01, 0.11, vf) * (1 - ss(0.89, 0.99, vf));
    for (let x = 0; x < W; x++) {
      const uf = x / (W - 1);
      const vx = ss(0.00, 0.06, uf) * (1 - ss(0.92, 1.00, uf));
      const o = (y * W + x) * 4 + 3;
      d[o] = Math.round(d[o] * vx * vy);
    }
  }
  g.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Generate a 1024x256 RGBA eyelash atlas texture:
 *   - UV v in [0, 0.5] (canvas bottom half, flipY=true): fine outward-swept curved upper lashes
 *   - UV v in [0.5, 1.0] (canvas top half, flipY=true): delicate sparse lower lashes
 */
function createLashTexture(W = 1024, H = 256) {
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  g.clearRect(0, 0, W, H);
  const rand = mulberry32(730211);

  const drawHalf = (yRoot, yTip, count, rootBandPx, baseWidth, baseAlpha, sweepPx) => {
    const dir = Math.sign(yTip - yRoot); // -1 (going upward in canvas)
    const span = Math.abs(yTip - yRoot);
    // Sleek tight-line root grounding band fading out softly at both corners
    const rg = g.createLinearGradient(0, yRoot, 0, yRoot + dir * rootBandPx);
    rg.addColorStop(0.0, `rgba(210,206,202,${(baseAlpha * 0.92).toFixed(3)})`);
    rg.addColorStop(0.55, `rgba(225,222,218,${(baseAlpha * 0.45).toFixed(3)})`);
    rg.addColorStop(1.0, 'rgba(235,232,228,0)');
    g.fillStyle = rg;
    g.fillRect(W * 0.04, Math.min(yRoot, yRoot + dir * rootBandPx), W * 0.92, rootBandPx);

    for (let i = 0; i < count; i++) {
      const u = 0.025 + 0.95 * ((i + 0.1 + 0.8 * rand()) / count);
      const edgeFade = Math.min(1, Math.min(u / 0.14, (1 - u) / 0.08));
      const x0 = u * W;
      const len = span * (0.58 + 0.40 * rand()) * (0.68 + 0.32 * edgeFade);
      // Graceful outward sweep increasing toward the lateral canthus
      const tilt = (u - 0.18) * sweepPx + (rand() - 0.5) * 18;
      const x2 = x0 + tilt;
      const y2 = yRoot + dir * len;
      // Soft progressive curve (straighter at root, curving outward near tip)
      const x1 = x0 + tilt * 0.32 + (rand() - 0.5) * 8;
      const y1 = yRoot + dir * len * 0.55;
      const w0 = baseWidth * (0.72 + 0.52 * rand());
      const shade = Math.round(205 + rand() * 50);
      const alpha = baseAlpha * (0.72 + 0.28 * rand()) * (0.45 + 0.55 * edgeFade);
      const lg = g.createLinearGradient(x0, yRoot, x2, y2);
      lg.addColorStop(0.00, `rgba(${Math.round(shade * 0.86)},${Math.round(shade * 0.85)},${Math.round(shade * 0.84)},${alpha.toFixed(3)})`);
      lg.addColorStop(0.60, `rgba(${shade},${shade},${shade},${(alpha * 0.86).toFixed(3)})`);
      lg.addColorStop(1.00, `rgba(${shade},${shade},${shade},0)`);
      drawTaperedHair(g, x0, yRoot, x1, y1, x2, y2, w0, 0.4, lg, false);
    }
  };

  // Upper lashes: UV v in [0.01, 0.49] -> canvas y from H-2 down to H/2+2
  drawHalf(H - 2, H * 0.5 + 2, 240, 14, 3.0, 0.96, 62);
  // Lower lashes: UV v in [0.51, 0.99] -> canvas y from H/2-2 down to 2
  drawHalf(H * 0.5 - 2, 2, 105, 6, 2.1, 0.62, 34);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 4;
  return tex;
}

export function createBrowMaterial(hexColor = '#3a271c') {
  return new THREE.MeshStandardMaterial({
    name: 'hair-eyebrows',
    color: new THREE.Color(hexColor),
    vertexColors: true,
    map: createBrowTexture(1024, 256),
    transparent: false,
    alphaTest: 0.40,
    roughness: 0.62,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
}

export function createLashMaterial(hexColor = '#3a271c') {
  const col = new THREE.Color(hexColor).multiplyScalar(0.70);
  return new THREE.MeshStandardMaterial({
    name: 'hair-eyelashes',
    color: col,
    vertexColors: true,
    map: createLashTexture(1024, 256),
    transparent: false,
    alphaTest: 0.33,
    roughness: 0.66,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
}

/** Sync eyebrow and eyelash material colours from hair.color (lashes subtly darker by 0.70x linear). */
export function syncFacialHairColors(browsMat, lashesMat, hexColor = '#3a271c') {
  if (browsMat) browsMat.color.set(hexColor);
  if (lashesMat) lashesMat.color.set(hexColor).multiplyScalar(0.70);
}
