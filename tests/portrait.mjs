// CPU regression: node tests/portrait.mjs [build/spiral-v1.portrait.json]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Body, decodeBodyData } from '../src/body.js';
import { eyesOf, portraitParams, GRID, MAP } from '../src/portrait.js';
import { makeCharacter, readCharacter } from '../src/character.js';
import { validateCharacterErrors } from '../src/validate.js';

const bytes = fs.readFileSync(new URL('../assets/body/body.bin', import.meta.url));
const data = decodeBodyData(
  JSON.parse(fs.readFileSync(new URL('../assets/body/body.json', import.meta.url), 'utf8')),
  bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
);
const body = new Body(data);
const reference = process.argv[2] ? JSON.parse(fs.readFileSync(process.argv[2], 'utf8')) : {
  format: 'cc-head/v1', id: 'synthetic',
  surface: Array.from({ length: GRID[0] * GRID[1] }, (_, i) => {
    const x = (i % GRID[0] - 32) * 2.5, y = 76 - Math.floor(i / GRID[0]) * 2.5;
    return Math.round(175 - .09 * x * x - .015 * y * y + 155 * Math.exp(-((x / 12) ** 2 + ((y + 25) / 20) ** 2))) || 0;
  }),
  pigment: 'A'.repeat(MAP[0] * MAP[1] * 4),
};

const controls = sign => ({ brow: sign, cheek: sign, hollow: sign, bridge: sign, chin: sign, taper: sign, age: 1 });
const profiles = {
  negative: controls(-1), positive: controls(1),
  reference: { reference, likeness: 1 },
  combined: { reference, likeness: 1, ...controls(1), hollow: -1, taper: -1 },
};

assert.equal(portraitParams({ likeness: 1, age: 0 }), undefined);
assert.equal(portraitParams(), undefined);
const doc = makeCharacter({ portrait: profiles.combined });
assert.deepEqual(validateCharacterErrors(doc), []);
assert.notEqual(doc.body.portrait.reference.surface, reference.surface);
assert.deepEqual(readCharacter(JSON.stringify(doc)).portrait, profiles.combined);

const badRef = patch => ({ reference: { ...reference, ...patch } });
const invalid = [
  null, [], { unknown: 1 }, { chin: NaN }, { cheek: 1.01 }, { brow: -1.01 },
  { age: -.1 }, { likeness: 1.5 }, { taper: '1' },
  badRef({ format: 'unknown' }), badRef({ id: '../test' }), badRef({ url: 'extra' }),
  badRef({ surface: reference.surface.slice(1) }),
  badRef({ surface: [2001, ...reference.surface.slice(1)] }),
  badRef({ surface: [1.5, ...reference.surface.slice(1)] }),
  badRef({ pigment: reference.pigment.slice(1) }),
  badRef({ pigment: '#' + reference.pigment.slice(1) }),
];
for (const portrait of invalid) {
  assert.throws(() => portraitParams(portrait));
  const errors = validateCharacterErrors({ ...doc, body: { ...doc.body, portrait } });
  assert.ok(errors.some(error => error.field === 'body.portrait'));
}

function normal(p, a, b, c) {
  const x = p[b] - p[a], y = p[b + 1] - p[a + 1], z = p[b + 2] - p[a + 2];
  const u = p[c] - p[a], v = p[c + 1] - p[a + 1], w = p[c + 2] - p[a + 2];
  return [y * w - z * v, z * u - x * w, x * v - y * u];
}

const peaks = [];
let cases = 0;
const rig = [data.skinIndex, data.skinWeight, data.parents];
const original = rig.map(a => a.slice());
for (const gender of [0, 1]) for (const size of [-1, 0, 1]) {
  const sliders = { gender, height: size, jawWidth: size, eyeSpacing: -size, noseLength: size };
  const base = new Body(data).update(sliders);
  const old = base.positions, frame = eyesOf(data, old);
  for (const [name, profile] of Object.entries(profiles)) {
    const label = `${gender}/${size}/${name}`;
    const p = body.update(sliders, portraitParams(profile)).positions;
    assert.deepEqual(body.joints, base.joints);
    assert.deepEqual(body.tails, base.tails);
    let eyes = 0, lips = 0, changed = 0, maxMm = 0;
    for (let j = 0; j < old.length; j += 3) {
      const a = Math.abs(old[j] - frame.x) / frame.unit;
      const y = (old[j + 1] - frame.y) / frame.unit, z = (old[j + 2] - frame.z) / frame.unit;
      const eye = Math.hypot((a - 33) / 18, y / 10) < .9 && z > -15;
      const lip = Math.hypot(a / 25, (y + 72) / 8) < .8 && z > -15;
      const outside = j >= 3 * data.bodyVertexCount || y <= -119 || y >= 67 || a >= 78 || z <= -33;
      const mm = 1000 * Math.hypot(p[j] - old[j], p[j + 2] - old[j + 2]);
      assert.ok(Number.isFinite(mm) && p[j + 1] === old[j + 1]);
      if (eye || lip || outside) assert.equal(mm, 0, `${label} moved pinned vertex ${j / 3}`);
      if (eye && !outside) eyes++;
      if (lip && !outside) lips++;
      if (mm > .1) changed++;
      maxMm = Math.max(maxMm, mm);
    }
    let flips = 0;
    const tris = data.bodyTris;
    for (let i = 0; i < tris.length; i += 3) {
      const a = 3 * tris[i], b = 3 * tris[i + 1], c = 3 * tris[i + 2];
      const [x, y, z] = normal(old, a, b, c), [u, v, w] = normal(p, a, b, c);
      if (x * u + y * v + z * w <= 0) flips++;
    }
    assert.ok(eyes > 0 && lips > 0, label + ' empty pin set');
    assert.ok(changed > 100 && maxMm > .5, label + ' weak or missing sculpt');
    assert.equal(flips, 0, label + ' inverted or collapsed faces');
    if (name === 'reference') peaks.push(maxMm);
    cases++;
  }
  // Report when the displacement limiter saturates the likeness slider early.
  if (size === 0) {
    const atHalf = body.update(sliders, { reference, likeness: .5 }).positions.slice();
    const atFull = body.update(sliders, { reference, likeness: 1 }).positions;
    assert(atFull.some((x,i)=>Math.abs(x-atHalf[i])>.0005), 'Likeness saturated at half strength');
  }
  body.update(sliders);
  assert.deepEqual(body.positions, old);
}
assert.deepEqual(rig, original);
console.log(`${reference.id}: ${cases} sculpt cases passed, ${invalid.length} invalid profiles rejected.`);
console.log(`Peak reference displacement range ${Math.min(...peaks).toFixed(2)}-${Math.max(...peaks).toFixed(2)} mm.`);
