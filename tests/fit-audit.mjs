// node tests/fit-audit.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { AnimationClip, AnimationMixer, BoxGeometry, LoopOnce, Object3D, VectorKeyframeTrack } from '../vendor/three/build/three.module.js';
import { Body, decodeBodyData } from '../src/body.js';
import { fitShirt } from '../src/garment/shirt.js';
import { auditShirtFit, auditShirtMotion } from '../src/garment/fitAudit.js';

function near(x, y, tol = 1e-6) {
  assert.ok(Math.abs(x - y) <= tol, x + ' vs ' + y);
}

const hinge = (y = -1, z = 0) => [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, y, z];
const fit = { positions: hinge(), index: [0, 1, 2, 1, 0, 3] };

test('an actual Three.js clock catches one missed hinge despite two flat sampled keys', () => {
  const end = 4 / 120, p = Math.SQRT1_2, obj = new Object3D(), mixer = new AnimationMixer(obj);
  const track = new VectorKeyframeTrack('.position', [0, end / 2, end], [0, -1, 0, 0, p, p, 0, -1, 0]);
  const action = mixer.clipAction(new AnimationClip('hinge', end, [track]));
  action.setLoop(LoopOnce, 1);
  action.clampWhenFinished = true;
  action.play();
  const frames = Array.from({ length: 5 }, (_, i) => {
    mixer.setTime(i / 120);
    return { shirt: Float32Array.from(hinge(obj.position.y, obj.position.z)) };
  });
  const before = structuredClone(frames);
  const result = auditShirtMotion(fit, frames, { startTime: 2.1 });
  assert.deepEqual(frames, before);
  assert.equal(result.hinges, 1);
  assert.equal(result.intervals, 1);
  assert.equal(result.folds.length, 1);
  assert.deepEqual(result.folds[0].edge, [0, 1]);
  assert.deepEqual(result.folds[0].times, [2.1, 2.1 + 2 / 120, 2.1 + 4 / 120]);
  near(result.folds[0].angles[1], 135, 1e-5);
  near(result.maxAngleDeg, 135, 1e-5);
  // At 60 Hz the peak is already seen at a coarse endpoint.
  const finer = auditShirtMotion(fit, frames, { checkHz: 60 });
  assert.equal(finer.folds.length, 0);
  assert.equal(finer.sharpSamples, 1);
});

test('counts hinge-interval pairs, accepts 90° endpoints, rejects sharp or collapsed endpoints', () => {
  const rightAngle = hinge(0, 1), inverted = hinge(1), sharp = hinge(1, 1);
  const run = (...frames) => auditShirtMotion(fit, frames);
  const result = run(rightAngle, sharp, inverted, sharp, rightAngle, inverted, inverted, rightAngle, rightAngle);
  assert.deepEqual(result.folds.map(f => f.angles), [[90, 180, 90], [90, 180, 90]]);
  assert.deepEqual(result.folds.map(f => f.times[1]), [2 / 120, 5 / 120]);
  assert.equal(result.sharpSamples, 5);
  assert.equal(run(sharp, inverted, inverted, sharp, rightAngle).folds.length, 0);
  const undefinedEnd = run(hinge(0), sharp, inverted, sharp, rightAngle);
  assert.equal(undefinedEnd.undefinedAngles, 1);
  assert.equal(undefinedEnd.folds.length, 0);
  assert.equal(undefinedEnd.maxAngleDeg, 180);
});

test('area loss and reversal are independent, with meaningful rest-area and endpoint limits', () => {
  const triangle = (h, z = 0) => [0, 0, 0, 1, 0, 0, 0, h, z];
  const mesh = { positions: triangle(1), index: [0, 1, 2] };
  function run(...heights) { return auditShirtMotion(mesh, heights.map(h => triangle(h))); }
  const collapse = run(0.4, 0.099, 0, 0.05, 0.4);
  assert.equal(collapse.collapses.length, 1);
  assert.deepEqual(collapse.collapses[0], { face: 0, times: [0, 2 / 120, 4 / 120], relative: [0.4, 0, 0.4] });
  assert.equal(collapse.collapsedSamples, 3);
  assert.equal(collapse.minAreaRatio, 0);
  assert.equal(collapse.flips.length, 0);
  assert.equal(collapse.maxAngleDeg, null);
  assert.equal(run(0.399, 0, 0, 0, 1).collapses.length, 0);
  assert.equal(run(1, 0.1, 0.1, 0.1, 1).collapses.length, 0);
  const reversed = run(1, 1, -1, 1, 1);
  assert.equal(reversed.flips.length, 1);
  assert.equal(reversed.flips[0].turnDeg, 180);
  assert.equal(reversed.flips[0].signedAreaRatio, -1);
  assert.equal(reversed.collapses.length, 0);
  // Endpoint normals are local to the interval. An entire rotated pose is safe.
  assert.equal(run(-1, -1, -1, -1, -1).flips.length, 0);
  assert.equal(run(1, 1, 1, -1, -1).flips.length, 0);
});

test('invalid captures do not silently become a clean audit', () => {
  const frames = Array.from({ length: 5 }, () => hinge());
  assert.throws(() => auditShirtMotion(fit, frames, { checkHz: 25 }), /equal sample steps/);
  assert.throws(() => auditShirtMotion(fit, frames.slice(1)), /complete intervals/);
  assert.throws(() => auditShirtMotion({ ...fit, positions: hinge(0) }, frames), /Degenerate rest/);
  assert.throws(() => auditShirtMotion({ ...fit, index: [0, 1, 6] }, frames), /index/);
  assert.throws(() => auditShirtMotion({ ...fit, index: [...fit.index, 0, 1, 2] }, frames), /edge/);
  frames[2][5] = NaN;
  assert.throws(() => auditShirtMotion(fit, frames), /Non-finite frame 2/);
});

test('signed millimetres and quantiles include skin contact wholly between vertices', () => {
  const cube = new BoxGeometry(0.2, 0.2, 0.2);
  const body = cube.attributes.position.array, faceZ = body[2];
  const triangle = z => [-0.04, -0.04, z, 0.04, -0.04, z, 0, 0.04, z];
  const sleeve = { positions: triangle(0.12), part: [2, 2, 2], index: [0, 1, 2] };
  const report = shirt => auditShirtFit(sleeve, cube.index.array, { body, shirt });
  const outside = report(triangle(faceZ + 0.012));
  assert.equal(outside.overall.count, 10); // three vertices, three edges, four interiors
  assert.equal(outside.overall.inside, 0);
  for (const key of ['minMm', 'medianMm', 'p95Mm', 'maxMm']) near(outside.overall[key], 12);
  assert.equal(outside.regions.find(r => r.id === 'sleeveL').count, 10);
  assert.equal(outside.regions.find(r => r.id === 'sleeveR').minMm, null);
  const inside = report(triangle(faceZ - 0.007));
  assert.equal(inside.overall.inside, 10);
  near(inside.overall.minMm, -7);
  // Linear ramp over one triangle gives ten analytically known distances.
  const ramp = triangle(faceZ + 0.00525);
  ramp[2] -= 0.01;
  ramp[8] += 0.01;
  const mixed = report(ramp).overall;
  assert.equal(mixed.inside, 1);
  near(mixed.minMm, -4.75);
  near(mixed.medianMm, 5.25);
  near(mixed.p95Mm, 13);
  near(mixed.maxMm, 15.25);
  const crossing = report([-0.21, -0.14, 0, 0.21, -0.14, 0, 0, 0.28, 0]);
  assert.equal(crossing.overall.insideVertices, 0);
  assert.ok(crossing.overall.inside > 0);
  assert.equal(crossing.overall.worst.face, 0);
  near(crossing.overall.minMm, -100, 1e-5);
  assert.throws(() => report(triangle(1)), /search radius/);
  cube.dispose();
});

test('actual welded shirt covers all six regions, with a band or a raw neckline', () => {
  const asset = name => readFileSync(new URL('../assets/body/body.' + name, import.meta.url));
  const bin = asset('bin');
  const data = decodeBodyData(JSON.parse(asset('json')), bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength));
  const body = new Body(data);
  for (const params of [{}, { neck: { band: 0 } }]) {
    const fitted = fitShirt({
      positions: body.positions, bodyTris: data.bodyTris, bodyVertexCount: data.bodyVertexCount,
      skinIndex: data.skinIndex, skinWeight: data.skinWeight, joints: body.joints,
      parents: data.parents, boneNames: data.bones.map(b => b.name), waistHeight: body.measurements.waistHeightM,
      stature: body.measurements.heightCm / 100, palettes: [], params,
    });
    const report = auditShirtFit(fitted, data.bodyTris, { body: body.positions, shirt: fitted.positions });
    const { overall, regions } = report;
    assert.deepEqual(regions.map(r => r.id), ['shoulderL', 'shoulderR', 'sleeveL', 'sleeveR', 'neck', 'torso']);
    for (const key of ['count', 'vertices', 'inside', 'insideVertices', 'edgeSamples', 'interiorSamples']) {
      assert.equal(regions.reduce((n, r) => n + r[key], 0), overall[key]);
    }
    assert.equal(overall.vertices, fitted.positions.length / 3);
    assert.equal(overall.interiorSamples, 4 * fitted.index.length / 3);
    assert.equal(overall.edgeSamples, (fitted.index.length + fitted.boundary.reduce((a, b) => a + b)) / 2);
    assert.equal(overall.count, overall.vertices + overall.edgeSamples + overall.interiorSamples);
    for (const r of regions) {
      assert.ok(r.vertices > 0 && r.minMm <= r.medianMm && r.medianMm <= r.p95Mm && r.p95Mm <= r.maxMm);
      assert.equal(r.minMm, r.worst.mm);
      if (r.id.endsWith('L')) assert.ok(r.worst.point[0] > 0);
      if (r.id.endsWith('R')) assert.ok(r.worst.point[0] < 0);
    }
  }
});
