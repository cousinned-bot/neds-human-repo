// Run with node tests/swept-hair.mjs. CPU geometry checks on the real creator morphs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Body, decodeBodyData } from '../src/body.js';
import { generateHair, hairParams, HAIR_STYLES } from '../src/hair.js';
import { hairPoseMetrics, hairCapStrandCrossings } from './metrics.js';

const bytes = fs.readFileSync(new URL('../assets/body/body.bin', import.meta.url));
const data = decodeBodyData(
  JSON.parse(fs.readFileSync(new URL('../assets/body/body.json', import.meta.url), 'utf8')),
  bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
);
const body = new Body(data);
const style = 'swept-back';
assert.equal(hairParams({}).style, 'short-layered');
assert.equal(hairParams({ style: 'missing' }).style, 'short-layered');
assert.equal(hairParams(null), null);
for (const name of HAIR_STYLES) assert.equal(hairParams({ style: name }).style, name);

let cases = 0, rootMm = 0, tipMm = 0, cardMm = 0;
for (const gender of [0, .5, 1]) {
  for (const [length, volume] of [[0, 0], [0, 1], [.5, .5], [1, 0], [1, 1]]) {
    const height = 2 * length - 1;
    body.update({ gender, height, eyeSpacing: 2 * volume - 1, jawWidth: height });
    const hair = generateHair(data, body, { style, volume, length });
    const { positions, normals, skinIndex, skinWeight, _meta: { NU, NV } } = hair;
    assert.equal(hair.params.style, style);
    assert.equal(hair.groups.length, 2);
    // Denser comb lines must fit the original two-material mesh budget.
    assert.ok(hair.stats.triangles <= 13284 && hair.stats.vertices <= 7269);
    // Reconstruct the actual attachment under every card after the clearance
    // pass. A low root distance alone misses lifted temples and floating tips.
    const { bi, bw, startV, count } = hair._strandBind;
    assert.equal(count, hair.stats.strandVertices);
    for (let i = 0; i < count; i++) {
      const delta = Array.from(positions.subarray(3 * (startV + i), 3 * (startV + i + 1)));
      let sum = 0;
      for (let k = 4 * i; k < 4 * i + 4; k++) {
        assert.ok(bi[k] >= 0 && bi[k] < startV && bw[k] >= 0);
        sum += bw[k];
        for (let j = 0; j < 3; j++) delta[j] -= positions[3 * bi[k] + j] * bw[k];
      }
      assert.ok(Math.abs(sum - 1) < 1e-6);
      cardMm = Math.max(cardMm, 1000 * Math.hypot(...delta));
    }
    for (const attr of [positions, normals, hair.colors, hair.uv]) assert.ok(attr.every(Number.isFinite));
    for (let i = 0; i < positions.length / 3; i++) {
      assert.equal(skinIndex[4 * i], data.boneIndex.mixamorigHead);
      assert.equal(skinWeight[4 * i], 1);
      assert.ok(Math.hypot(...normals.subarray(3 * i, 3 * i + 3)) > .99);
    }
    // The duplicated UV seam must stay welded and shade continuously.
    for (let row = 0; row <= NV; row++) {
      const a = 3 * row * (NU + 1), b = a + 3 * NU;
      for (const arr of [positions, normals]) {
        assert.deepEqual(arr.subarray(a, a + 3), arr.subarray(b, b + 3));
      }
    }
    // Front hairline dips at the widow's peak relative to either corner.
    const y = 3 * (NV * (NU + 1) + NU / 2) + 1, offset = 3 * Math.round(NU / 18);
    assert.ok(Math.min(positions[y - offset], positions[y + offset]) - positions[y] > .005);

    const metrics = hairPoseMetrics({ data, hair, capture: () => ({ hair: positions, body: body.positions }) });
    assert.equal(metrics.penetratingVertices, 0);
    assert.equal(metrics.penetratingCentres, 0);
    assert.equal(hairCapStrandCrossings(hair), 0);
    rootMm = Math.max(rootMm, metrics.maxRootToScalpMm);
    tipMm = Math.max(tipMm, metrics.maxHairToHeadMm);
    cases++;
  }
}
assert.ok(rootMm < 5 && tipMm < 45);
assert.ok(cardMm < 6, `Card-to-shell distance ${cardMm.toFixed(2)} mm`);
console.log(`Swept-back hair passed ${cases} rest poses. Maximum root gap ${rootMm.toFixed(2)} mm, maximum hair distance ${tipMm.toFixed(2)} mm, maximum card offset ${cardMm.toFixed(2)} mm.`);
