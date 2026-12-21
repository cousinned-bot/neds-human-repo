// Check the actual welded drafts, including the odd trailing rows of both
// torso and sleeves. No animation or renderer is needed for this topology test.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Body, decodeBodyData } from '../src/body.js';
import { fitShirt } from '../src/garment/shirt.js';
import { sewnProxy } from '../src/garment/clothProxy.js';

const asset = file => readFileSync(new URL('../assets/body/' + file, import.meta.url));
const data = decodeBodyData(JSON.parse(asset('body.json')), new Uint8Array(asset('body.bin')).buffer);
const body = new Body(data);
const input = {
  ...data, positions: body.positions, joints: body.joints, boneNames: data.bones.map(b => b.name),
  waistHeight: body.measurements.waistHeightM, stature: body.measurements.heightCm / 100, palettes: [],
};

// Inspect each surface with its own IDs. Each oriented edge may
// occur only once, and an unmatched direction must remain a true opening.
function inspect(index, count) {
  const graph = new Map(), boundary = new Set();
  for (let t = 0; t < index.length; t += 3) for (let j = 0; j < 3; j++) {
    const a = index[t + j], b = index[t + (j + 1) % 3];
    assert(a !== b && a < count && b < count);
    if (!graph.has(a)) graph.set(a, new Set());
    assert(!graph.get(a).has(b), 'Duplicate directed edge');
    graph.get(a).add(b);
  }
  const visited = new Set([index[0]]);
  for (const a of visited) for (const b of graph.get(a)) {
    visited.add(b);
    if (!graph.get(b).has(a)) boundary.add(a + '>' + b);
  }
  assert.equal(visited.size, count);
  const edges = (index.length + boundary.size) / 2;
  assert.equal(count - edges + index.length / 3, -2, 'Expected a connected tee with four openings');
  return { graph, boundary };
}

for (const [resolution, band] of [
  [{ columns: 26, bodyRows: 19, shoulder: 8, sleeveColumns: 20, sleeveRows: 7 }, 0.024],
  [{ columns: 34, bodyRows: 24, shoulder: 11, sleeveColumns: 22, sleeveRows: 9 }, 0],
]) {
  const shirt = fitShirt({ ...input, params: { resolution, sleeveCorrection: true, neck: { band } } });
  const { source, index, ends } = sewnProxy(shirt);
  const n = shirt.positions.length / 3;
  assert.equal(new Set(source).size, source.length);
  assert(index.length < shirt.index.length && source.length < n);
  const fine = inspect(shirt.index, n);
  const coarse = inspect(index, source.length);
  const mapped = new Set([...coarse.boundary].map(key => key.split('>').map(v => source[v]).join('>')));
  assert.deepEqual(mapped, fine.boundary);
  const panels = shirt.grids.reduce((n, grid) => n + grid.rows * grid.cols * 6, 0);
  const trim = shirt.index.length - panels;
  assert.equal(trim > 0, band > 0);
  if (trim) assert.deepEqual(index.slice(-trim).map(i => source[i]), shirt.index.slice(-trim));

  // Every retained displacement transfers identically. The other samples
  // must be exact midpoints of a retained edge in the same pattern panel.
  const retained = new Set(source);
  for (let v = 0; v < n; v++) {
    const a = ends[2 * v], b = ends[2 * v + 1];
    if (shirt.boundary[v] || shirt.seamVertex[v] || shirt.part[v] === 4) assert(retained.has(v));
    if (retained.has(v)) {
      assert.equal(a, b);
      assert.equal(source[a], v);
    } else assert(coarse.graph.get(a).has(b));
  }
  for (const { rows, cols, ids } of shirt.grids) {
    assert(rows % 2 === 1);
    const stride = cols + 1;
    for (let i = 0; i < ids.length; i++) {
      const v = ids[i];
      if (retained.has(v)) continue;
      const a = source[ends[2 * v]], b = source[ends[2 * v + 1]];
      assert([1, stride, stride + 1, stride - 1].some(d =>
        (ids[i - d] === a && ids[i + d] === b) || (ids[i - d] === b && ids[i + d] === a)));
    }
  }
  console.log(JSON.stringify({ resolution, band, fine: n, coarse: source.length, boundaryEdges: mapped.size }));
}
