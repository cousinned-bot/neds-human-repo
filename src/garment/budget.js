// Pure-JS GLB output-size, RGBA8 texture-memory (base + full mipmap chain),
// dynamic skin/inverseBindMatrix integrity and compatibility inspector (CC0 1.0).
// Zero three.js and zero Node-only dependencies: works in both Node and browser tests.
import { parseGLB } from '../glb.js';

/** Original 40 MiB texture VRAM budget (41,943,040 bytes). */
export const TEXTURE_BUDGET_BYTES = 40 * 1024 * 1024;

/** Standard glTF 2.0 extensions emitted by CharacterCreator garment/head exports. */
export const ALLOWED_EXTENSIONS = ['KHR_texture_transform', 'KHR_materials_sheen'];

/** RGBA8 base-level (mip 0) byte count for a `w x h` image. */
export function rgba8BaseBytes(w, h) {
  if (!(w > 0 && h > 0)) return 0;
  return w * h * 4;
}

/** Exact RGBA8 full mipmap-chain byte count (mip 0 down to 1x1, inclusive). */
export function rgba8MipBytes(w, h) {
  if (!(w > 0 && h > 0)) return 0;
  let cw = w | 0, ch = h | 0, total = 0;
  while (true) {
    total += cw * ch * 4;
    if (cw === 1 && ch === 1) break;
    cw = cw > 1 ? (cw >> 1) : 1;
    ch = ch > 1 ? (ch >> 1) : 1;
  }
  return total;
}

/** Exact RGBA8 extra bytes added by mip levels 1..N (excluding mip 0). */
export function rgba8MipOnlyBytes(w, h) {
  return rgba8MipBytes(w, h) - rgba8BaseBytes(w, h);
}

/** Parse a PNG signature + IHDR chunk from a Uint8Array (returns null if invalid). */
export function parsePngHeader(bytes) {
  if (!bytes || bytes.byteLength < 33) return null;
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < 8; i++) if (bytes[i] !== sig[i]) return null;
  if (bytes[12] !== 0x49 || bytes[13] !== 0x48 || bytes[14] !== 0x44 || bytes[15] !== 0x52) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = dv.getUint32(16, false);
  const height = dv.getUint32(20, false);
  const bitDepth = bytes[24];
  const colorType = bytes[25];
  return {
    width, height, bitDepth, colorType,
    hasAlpha: colorType === 4 || colorType === 6,
    compression: bytes[26], filter: bytes[27], interlace: bytes[28],
    bytes: bytes.byteLength,
  };
}

/** Read a JPEG frame header without decoding pixels or scanning entropy-coded data. */
export function parseJpegHeader(bytes) {
  if (!bytes || bytes.byteLength < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let p = 2;
  while (p < bytes.byteLength) {
    if (bytes[p++] !== 0xff) return null;
    while (bytes[p] === 0xff) p++; // optional marker fill
    if (p >= bytes.byteLength) return null;
    const marker = bytes[p++];
    if (marker === 0 || marker === 0xd8 || marker === 0xd9 || marker === 0xda) return null;
    if (marker === 1 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (p + 2 > bytes.byteLength) return null;
    const size = dv.getUint16(p);
    if (size < 2 || p + size > bytes.byteLength) return null;
    // C4, C8 and CC are tables or extensions, not Start of Frame markers.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (size < 8) return null;
      const bitDepth = bytes[p + 2], height = dv.getUint16(p + 3), width = dv.getUint16(p + 5);
      const components = bytes[p + 7];
      if (!width || !height || !components || !bitDepth || size !== 8 + 3 * components) return null;
      return { width, height, bitDepth, colorType: null, hasAlpha: false, bytes: bytes.byteLength };
    }
    p += size;
  }
  return null;
}

/** Column-major 4x4 determinant (glTF MAT4 layout). */
export function mat4Determinant(m, o = 0) {
  const n11 = m[o], n21 = m[o + 1], n31 = m[o + 2], n41 = m[o + 3];
  const n12 = m[o + 4], n22 = m[o + 5], n32 = m[o + 6], n42 = m[o + 7];
  const n13 = m[o + 8], n23 = m[o + 9], n33 = m[o + 10], n43 = m[o + 11];
  const n14 = m[o + 12], n24 = m[o + 13], n34 = m[o + 14], n44 = m[o + 15];
  const t11 = n23 * n34 * n42 - n24 * n33 * n42 + n24 * n32 * n43 - n22 * n34 * n43 - n23 * n32 * n44 + n22 * n33 * n44;
  const t12 = n14 * n33 * n42 - n13 * n34 * n42 - n14 * n32 * n43 + n12 * n34 * n43 + n13 * n32 * n44 - n12 * n33 * n44;
  const t13 = n13 * n24 * n42 - n14 * n23 * n42 + n14 * n22 * n43 - n12 * n24 * n43 - n13 * n22 * n44 + n12 * n23 * n44;
  const t14 = n14 * n23 * n32 - n13 * n24 * n32 - n14 * n22 * n33 + n12 * n24 * n33 + n13 * n22 * n34 - n12 * n23 * n34;
  return n11 * t11 + n21 * t12 + n31 * t13 + n41 * t14;
}

function mat4Identity() {
  const m = new Float64Array(16);
  m[0] = m[5] = m[10] = m[15] = 1;
  return m;
}

function mat4Mul(a, b, bo = 0) {
  const out = new Float64Array(16);
  for (let c = 0; c < 4; c++) {
    const b0 = b[bo + c * 4], b1 = b[bo + c * 4 + 1], b2 = b[bo + c * 4 + 2], b3 = b[bo + c * 4 + 3];
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] = a[r] * b0 + a[4 + r] * b1 + a[8 + r] * b2 + a[12 + r] * b3;
    }
  }
  return out;
}

function nodeLocalMat4(node) {
  if (node && Array.isArray(node.matrix) && node.matrix.length === 16) return Float64Array.from(node.matrix);
  const t = (node && node.translation) || [0, 0, 0];
  const q = (node && node.rotation) || [0, 0, 0, 1];
  const s = (node && node.scale) || [1, 1, 1];
  const x = q[0], y = q[1], z = q[2], w = q[3];
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2;
  const yy = y * y2, yz = y * z2, zz = z * z2;
  const wx = w * x2, wy = w * y2, wz = w * z2;
  const sx = s[0], sy = s[1], sz = s[2];
  const m = new Float64Array(16);
  m[0] = (1 - (yy + zz)) * sx; m[1] = (xy + wz) * sx; m[2] = (xz - wy) * sx; m[3] = 0;
  m[4] = (xy - wz) * sy; m[5] = (1 - (xx + zz)) * sy; m[6] = (yz + wx) * sy; m[7] = 0;
  m[8] = (xz + wy) * sz; m[9] = (yz - wx) * sz; m[10] = (1 - (xx + yy)) * sz; m[11] = 0;
  m[12] = t[0]; m[13] = t[1]; m[14] = t[2]; m[15] = 1;
  return m;
}

function computeWorldMatrices(nodes) {
  const n = nodes.length;
  const parent = new Int32Array(n).fill(-1);
  for (let i = 0; i < n; i++) {
    const ch = nodes[i] && nodes[i].children;
    if (Array.isArray(ch)) for (const c of ch) if (c >= 0 && c < n) parent[c] = i;
  }
  const world = new Array(n).fill(null);
  const get = (i) => {
    if (world[i]) return world[i];
    const loc = nodeLocalMat4(nodes[i]);
    world[i] = parent[i] >= 0 ? mat4Mul(get(parent[i]), loc) : loc;
    return world[i];
  };
  for (let i = 0; i < n; i++) get(i);
  return world;
}

/**
 * Inspect a binary glTF 2.0 (GLB) ArrayBuffer (or TypedArray/Buffer) for byte contents,
 * actual PNG/JPEG dimensions and RGBA8 base+mipmap VRAM against `budgetBytes` (default 40 MiB),
 * alpha-mask retention, extensions, unreferenced bufferViews, meshes, animations, and
 * dynamic skin/inverseBindMatrix integrity (no hard-coded skin count).
 *
 * Optional `opts.hashFn(uint8Array) -> string` supplies synchronous SHA-256 hex hashing
 * (or call `inspectGlbBudget` with `opts.includeImageSlices = true` to hash asynchronously).
 */
export function inspectGlbBudget(bufOrView, opts = {}) {
  const ab = ArrayBuffer.isView(bufOrView)
    ? bufOrView.buffer.slice(bufOrView.byteOffset, bufOrView.byteOffset + bufOrView.byteLength)
    : bufOrView;
  const budgetBytes = opts.budgetBytes ?? TEXTURE_BUDGET_BYTES;
  const allowedExt = new Set(opts.allowedExtensions || ALLOWED_EXTENSIONS);
  const hashFn = typeof opts.hashFn === 'function' ? opts.hashFn : null;
  const dv = new DataView(ab);
  if (ab.byteLength < 20 || dv.getUint32(0, true) !== 0x46546c67) throw new Error('not a GLB file');
  const version = dv.getUint32(4, true);
  let off = 12, jsonChunkBytes = 0, binChunkBytes = 0, bin = null;
  while (off + 8 <= dv.byteLength) {
    const len = dv.getUint32(off, true), type = dv.getUint32(off + 4, true);
    if (type === 0x4e4f534a) jsonChunkBytes = len;
    else if (type === 0x004e4942 && !bin) { binChunkBytes = len; bin = new Uint8Array(ab, off + 8, len); }
    off += 8 + len;
  }
  const parsed = parseGLB(ab);
  const { json } = parsed;
  const bvs = json.bufferViews || [];
  const nodes = json.nodes || [];
  const world = computeWorldMatrices(nodes);

  // Referenced bufferViews (excluding extras & bufferViews table itself)
  const referenced = new Set();
  const collectRefs = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { for (const x of node) collectRefs(x); return; }
    for (const [k, v] of Object.entries(node)) {
      if (k === 'bufferViews' || k === 'extras') continue;
      if (k === 'bufferView' && Number.isInteger(v) && v >= 0 && v < bvs.length) referenced.add(v);
      else collectRefs(v);
    }
  };
  collectRefs(json);
  const unreferencedBufferViews = bvs.length - referenced.size;

  // Images
  let externalImageUris = 0, nonPngImages = 0, totalImageEncodedBytes = 0;
  let totalBaseBytes = 0, totalMipOnlyBytes = 0, totalMipBytes = 0;
  const imageSlices = [];
  const imageBvSet = new Set();
  const images = (json.images || []).map((im, index) => {
    if (typeof im.uri === 'string') externalImageUris++;
    if (im.mimeType && im.mimeType !== 'image/png') nonPngImages++;
    const bv = Number.isInteger(im.bufferView) ? bvs[im.bufferView] : null;
    if (bv) imageBvSet.add(im.bufferView);
    const slice = (bv && bin) ? bin.subarray(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength) : null;
    // Measuring a JPEG must not let it satisfy the separate PNG-only export checks.
    const png = slice ? parsePngHeader(slice) : null;
    if (!png) nonPngImages++;
    const hdr = png || parseJpegHeader(slice);
    const w = hdr ? hdr.width : 0, h = hdr ? hdr.height : 0;
    const baseBytes = rgba8BaseBytes(w, h);
    const mipBytes = rgba8MipBytes(w, h);
    const mipOnlyBytes = mipBytes - baseBytes;
    const byteLength = slice ? slice.byteLength : 0;
    totalImageEncodedBytes += byteLength;
    totalBaseBytes += baseBytes;
    totalMipOnlyBytes += mipOnlyBytes;
    totalMipBytes += mipBytes;
    if (opts.includeImageSlices) imageSlices.push(slice ? slice.slice() : null);
    return {
      index,
      name: im.name || null,
      mimeType: im.mimeType || null,
      bufferView: im.bufferView ?? null,
      byteOffset: bv ? (bv.byteOffset || 0) : null,
      byteLength,
      width: w, height: h,
      bitDepth: hdr ? hdr.bitDepth : null,
      colorType: hdr ? hdr.colorType : null,
      hasAlpha: hdr ? hdr.hasAlpha : false,
      baseBytes, mipOnlyBytes, mipBytes,
      sha256: (hashFn && slice) ? hashFn(slice) : null,
    };
  });

  let totalBufferViewBytes = 0, nonImageBufferViewBytes = 0;
  bvs.forEach((bv, i) => {
    totalBufferViewBytes += bv.byteLength || 0;
    if (!imageBvSet.has(i)) nonImageBufferViewBytes += bv.byteLength || 0;
  });

  // Materials, alpha masks, occlusion textures, `_` extras
  const alphaMasks = {};
  let occlusionTextures = 0;
  const underscoreExtras = [];
  const maskNames = new Set(['hair-cap', 'hair-strands', 'hair-eyebrows', 'hair-eyelashes']);
  for (const m of (json.materials || [])) {
    if (m.occlusionTexture) occlusionTextures++;
    if (m.extras && typeof m.extras === 'object') {
      for (const k of Object.keys(m.extras)) if (k.startsWith('_')) underscoreExtras.push(`${m.name || '?'}.${k}`);
    }
    if (maskNames.has(m.name)) {
      const ti = m.pbrMetallicRoughness && m.pbrMetallicRoughness.baseColorTexture;
      const imgIdx = ti && json.textures && json.textures[ti.index] ? json.textures[ti.index].source : null;
      const im = imgIdx !== null && images[imgIdx] ? images[imgIdx] : null;
      alphaMasks[m.name] = {
        alphaMode: m.alphaMode || 'OPAQUE',
        alphaCutoff: m.alphaCutoff ?? null,
        imageIndex: imgIdx,
        width: im ? im.width : null,
        height: im ? im.height : null,
        bitDepth: im ? im.bitDepth : null,
        colorType: im ? im.colorType : null,
        hasAlpha: im ? im.hasAlpha : false,
        sha256: im ? im.sha256 : null,
      };
    }
  }

  // Dynamic skins & inverseBindMatrices check (against exact glTF 2.0 rest-pose formula M_joint * IBM == M_mesh)
  const skinnedNodes = [];
  const referencedSkins = new Set();
  const skinToMeshNode = new Map();
  nodes.forEach((nd, i) => {
    if (Number.isInteger(nd.skin)) {
      skinnedNodes.push({ nodeIndex: i, name: nd.name || null, skin: nd.skin, mesh: nd.mesh ?? null });
      referencedSkins.add(nd.skin);
      if (!skinToMeshNode.has(nd.skin)) skinToMeshNode.set(nd.skin, i);
    }
  });
  let maxIbmErrAll = 0;
  const skins = (json.skins || []).map((sk, index) => {
    const joints = Array.isArray(sk.joints) ? sk.joints : [];
    const jointsInBounds = joints.length > 0 && joints.every((j) => Number.isInteger(j) && j >= 0 && j < nodes.length);
    const hasIbm = Number.isInteger(sk.inverseBindMatrices);
    let ibmCount = 0, ibmAllFinite = true, ibmMinDet = Infinity, ibmMaxDet = -Infinity, maxIbmErr = Infinity;
    if (hasIbm && jointsInBounds) {
      const acc = json.accessors && json.accessors[sk.inverseBindMatrices];
      const ibm = parsed.accessor(sk.inverseBindMatrices);
      ibmCount = acc ? acc.count : ibm.length / 16;
      const meshIdx = skinToMeshNode.has(index) ? skinToMeshNode.get(index) : -1;
      const mMesh = meshIdx >= 0 ? world[meshIdx] : mat4Identity();
      maxIbmErr = 0;
      const nCheck = Math.min(joints.length, Math.floor(ibm.length / 16));
      for (let k = 0; k < ibm.length; k++) if (!Number.isFinite(ibm[k])) { ibmAllFinite = false; break; }
      if (ibmAllFinite) {
        for (let j = 0; j < nCheck; j++) {
          const det = mat4Determinant(ibm, j * 16);
          if (det < ibmMinDet) ibmMinDet = det;
          if (det > ibmMaxDet) ibmMaxDet = det;
          const prod = mat4Mul(world[joints[j]], ibm, j * 16);
          for (let c = 0; c < 16; c++) {
            const err = Math.abs(prod[c] - mMesh[c]);
            if (err > maxIbmErr) maxIbmErr = err;
          }
        }
      } else {
        maxIbmErr = Infinity;
      }
      if (maxIbmErr > maxIbmErrAll) maxIbmErrAll = maxIbmErr;
    }
    const ibmMatchesJoints = hasIbm && ibmCount === joints.length;
    const detOk = Number.isFinite(ibmMinDet) && Number.isFinite(ibmMaxDet)
      && Math.abs(ibmMinDet - 1) <= 1e-3 && Math.abs(ibmMaxDet - 1) <= 1e-3;
    const valid = jointsInBounds && ibmMatchesJoints && ibmAllFinite && detOk && maxIbmErr <= 1e-4;
    return {
      index,
      name: sk.name || null,
      meshNode: skinToMeshNode.has(index) ? (nodes[skinToMeshNode.get(index)].name || null) : null,
      jointCount: joints.length,
      hasInverseBindMatrices: hasIbm,
      ibmCount,
      ibmMatchesJoints,
      ibmAllFinite,
      ibmMinDet: Number.isFinite(ibmMinDet) ? ibmMinDet : null,
      ibmMaxDet: Number.isFinite(ibmMaxDet) ? ibmMaxDet : null,
      maxIbmErr: Number.isFinite(maxIbmErr) ? maxIbmErr : null,
      valid,
    };
  });
  const allSkinsValid = skins.length === referencedSkins.size && skins.length >= 1 && skins.every((s) => s.valid);

  // Meshes & animations
  const meshNames = new Map();
  nodes.forEach((nd) => { if (Number.isInteger(nd.mesh) && !meshNames.has(nd.mesh)) meshNames.set(nd.mesh, nd.name || null); });
  const meshes = (json.meshes || []).map((me, index) => {
    let vertices = 0, triangles = 0, hasMorphTargets = false;
    for (const pr of (me.primitives || [])) {
      const pa = pr.attributes && Number.isInteger(pr.attributes.POSITION) ? json.accessors[pr.attributes.POSITION] : null;
      if (pa) vertices += pa.count;
      const ia = Number.isInteger(pr.indices) ? json.accessors[pr.indices] : null;
      triangles += ia ? Math.floor(ia.count / 3) : Math.floor((pa ? pa.count : 0) / 3);
      if (Array.isArray(pr.targets) && pr.targets.length > 0) hasMorphTargets = true;
    }
    return { index, name: me.name || meshNames.get(index) || null, primitives: (me.primitives || []).length, vertices, triangles, hasMorphTargets };
  });
  const animations = (json.animations || []).map((a, index) => ({
    index, name: a.name || null, channels: (a.channels || []).length, samplers: (a.samplers || []).length,
  }));

  const extensionsUsed = Array.isArray(json.extensionsUsed) ? [...json.extensionsUsed] : [];
  const extensionsRequired = Array.isArray(json.extensionsRequired) ? [...json.extensionsRequired] : [];
  const unexpectedExtensions = [...new Set([...extensionsUsed, ...extensionsRequired])].filter((e) => !allowedExt.has(e));
  const externalBufferUris = (json.buffers || []).filter((b) => typeof b.uri === 'string').length;

  return {
    version,
    glbBytes: ab.byteLength,
    jsonChunkBytes,
    binChunkBytes,
    bufferCount: (json.buffers || []).length,
    bufferViewCount: bvs.length,
    unreferencedBufferViews,
    totalBufferViewBytes,
    nonImageBufferViewBytes,
    externalBufferUris,
    externalImageUris,
    nonPngImages,
    extensionsUsed,
    extensionsRequired,
    unexpectedExtensions,
    occlusionTextures,
    underscoreExtras,
    meshCount: meshes.length,
    meshes,
    animationCount: animations.length,
    animations,
    skinCount: skins.length,
    skinnedNodeCount: skinnedNodes.length,
    referencedSkinCount: referencedSkins.size,
    allSkinsValid,
    maxIbmErr: Number.isFinite(maxIbmErrAll) ? maxIbmErrAll : null,
    skins,
    imageCount: images.length,
    totalImageEncodedBytes,
    rgba8BaseBytes: totalBaseBytes,
    rgba8MipOnlyBytes: totalMipOnlyBytes,
    rgba8MipBytes: totalMipBytes,
    budgetBytes,
    withinBaseBudget: totalBaseBytes <= budgetBytes,
    withinMipBudget: totalMipBytes <= budgetBytes,
    baseHeadroomBytes: budgetBytes - totalBaseBytes,
    mipHeadroomBytes: budgetBytes - totalMipBytes,
    images,
    alphaMasks,
    ...(opts.includeImageSlices ? { imageSlices } : {}),
  };
}
