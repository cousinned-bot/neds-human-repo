// Minimal GLB reader (JSON + first BIN chunk, non-sparse accessors).  Pure JS.
const COMPONENTS = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const SIZES = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

export function parseGLB(arrayBuffer) {
  const dv = new DataView(arrayBuffer);
  if (dv.byteLength < 20 || dv.getUint32(0, true) !== 0x46546c67) throw new Error('not a GLB file');
  let off = 12, json = null, bin = null;
  while (off < dv.byteLength) {
    const len = dv.getUint32(off, true), type = dv.getUint32(off + 4, true);
    const chunk = new Uint8Array(arrayBuffer, off + 8, len);
    if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(chunk));
    else if (type === 0x004e4942 && !bin) bin = chunk;
    off += 8 + len;
  }
  return {
    json,
    accessor(i) {
      const a = json.accessors[i];
      const bv = json.bufferViews[a.bufferView];
      const n = SIZES[a.type];
      const C = COMPONENTS[a.componentType];
      const start = bin.byteOffset + (bv.byteOffset || 0) + (a.byteOffset || 0);
      const stride = bv.byteStride || 0;
      if (!stride || stride === n * C.BYTES_PER_ELEMENT) {
        // copy so the array is aligned and independent of the file buffer
        return new C(arrayBuffer.slice(start, start + a.count * n * C.BYTES_PER_ELEMENT));
      }
      const out = new C(a.count * n);
      const view = new DataView(arrayBuffer, start);
      for (let k = 0; k < a.count; k++)
        for (let c = 0; c < n; c++) out[k * n + c] = view.getFloat32(k * stride + c * 4, true);
      return out;
    },
  };
}

const align4 = (n) => (n + 3) & ~3;

/**
 * Rebuild a binary glTF 2.0 (GLB) buffer into canonical bufferView/BIN layout so
 * async image encoding completion order (e.g. GLTFExporter canvas.toBlob races)
 * cannot change the output bytes.  Every bufferView payload is copied verbatim.
 * Order: referenced non-image bufferViews (first-reference accessor order, then
 * remaining index order), followed by image bufferViews in json.images order.
 */
export function canonicalizeGLB(arrayBuffer) {
  const dv = new DataView(arrayBuffer);
  if (dv.byteLength < 12 || dv.getUint32(0, true) !== 0x46546c67) throw new Error('not a GLB file');
  const version = dv.getUint32(4, true);
  let off = 12, json = null, bin = null;
  while (off + 8 <= dv.byteLength) {
    const len = dv.getUint32(off, true), type = dv.getUint32(off + 4, true);
    const chunk = new Uint8Array(arrayBuffer, off + 8, len);
    if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(chunk));
    else if (type === 0x004e4942 && !bin) bin = chunk;
    off += 8 + len;
  }
  if (!json) throw new Error('GLB missing JSON chunk');
  // Blender splits a skinned node with animated weights into an empty and
  // a mesh. Preserve the shirt identity on the mesh data as well as the node.
  for (const node of json.nodes || []) {
    const mesh = json.meshes?.[node.mesh];
    if (node.name === 'Shirt' && mesh?.primitives?.some(p => p.targets?.length)) mesh.name ??= node.name;
  }
  if (Array.isArray(json.bufferViews) && bin && (!json.buffers || json.buffers.length === 1) && (!json.buffers?.[0]?.uri)) {
    const bvs = json.bufferViews;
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

    const imageBvSet = new Set();
    const imageOrder = [];
    for (const im of json.images || []) {
      if (im && Number.isInteger(im.bufferView) && im.bufferView >= 0 && im.bufferView < bvs.length && !imageBvSet.has(im.bufferView)) {
        imageBvSet.add(im.bufferView);
        imageOrder.push(im.bufferView);
      }
    }
    const nonImageSeen = new Set();
    const nonImageOrder = [];
    const addNonImage = (idx) => {
      if (Number.isInteger(idx) && idx >= 0 && idx < bvs.length && !imageBvSet.has(idx) && !nonImageSeen.has(idx)) {
        nonImageSeen.add(idx);
        nonImageOrder.push(idx);
      }
    };
    for (const acc of json.accessors || []) {
      if (!acc) continue;
      addNonImage(acc.bufferView);
      if (acc.sparse) {
        addNonImage(acc.sparse.indices?.bufferView);
        addNonImage(acc.sparse.values?.bufferView);
      }
    }
    for (let i = 0; i < bvs.length; i++) if (referenced.has(i)) addNonImage(i);

    const order = [...nonImageOrder, ...imageOrder];
    const oldToNew = new Map();
    order.forEach((oldIdx, newIdx) => oldToNew.set(oldIdx, newIdx));

    let newBinLen = 0;
    for (const oldIdx of order) newBinLen += align4(bvs[oldIdx].byteLength);
    const newBin = new Uint8Array(newBinLen);
    const newBufferViews = new Array(order.length);
    let cursor = 0;
    for (let i = 0; i < order.length; i++) {
      const oldBv = bvs[order[i]];
      const srcOff = oldBv.byteOffset || 0;
      newBin.set(bin.subarray(srcOff, srcOff + oldBv.byteLength), cursor);
      newBufferViews[i] = { ...oldBv, byteOffset: cursor };
      cursor += align4(oldBv.byteLength);
    }
    const remap = (node) => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) { for (const x of node) remap(x); return; }
      for (const [k, v] of Object.entries(node)) {
        if (k === 'bufferViews' || k === 'extras') continue;
        if (k === 'bufferView' && Number.isInteger(v) && oldToNew.has(v)) node[k] = oldToNew.get(v);
        else remap(v);
      }
    };
    remap(json);
    json.bufferViews = newBufferViews;
    if (json.buffers && json.buffers.length > 0) json.buffers[0].byteLength = newBinLen;
    bin = newBin;
  }
  if (Array.isArray(json.extensionsUsed)) json.extensionsUsed.sort();
  if (Array.isArray(json.extensionsRequired)) json.extensionsRequired.sort();

  const jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jsonPadLen = align4(jsonBytes.byteLength);
  const binLen = bin ? bin.byteLength : 0;
  const binPadLen = align4(binLen);
  const totalLen = 12 + 8 + jsonPadLen + (binPadLen > 0 ? 8 + binPadLen : 0);
  const out = new Uint8Array(totalLen);
  const odw = new DataView(out.buffer);
  odw.setUint32(0, 0x46546c67, true);
  odw.setUint32(4, version, true);
  odw.setUint32(8, totalLen, true);
  odw.setUint32(12, jsonPadLen, true);
  odw.setUint32(16, 0x4e4f534a, true);
  out.set(jsonBytes, 20);
  for (let i = jsonBytes.byteLength; i < jsonPadLen; i++) out[20 + i] = 0x20;
  if (binPadLen > 0) {
    const bo = 20 + jsonPadLen;
    odw.setUint32(bo, binPadLen, true);
    odw.setUint32(bo + 4, 0x004e4942, true);
    out.set(bin, bo + 8);
  }
  return out.buffer;
}
