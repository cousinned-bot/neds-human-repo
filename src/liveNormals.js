// Match the skinned shirt's normal on the untouched part of the surface.
// The contact solve runs in character space after morphing and posing. Its
// rotation of each welded vertex fan is the only new contribution to shading.
import { Quaternion, Vector3 } from 'three';
import { computeVertexNormals } from './geom/closest.js';
import { skinPoints } from './pose.js';

export class ContactNormals {
  constructor(fit) {
    this.fit = fit;
    this.rest = computeVertexNormals(fit.positions, fit.index);
    this.before = new Float32Array(this.rest.length);
    this.after = new Float32Array(this.rest.length);
    this.morph = new Float32Array(this.rest.length);
    this.result = new Float32Array(this.rest.length);
    this.delta = new Quaternion();
    this.a = new Vector3();
    this.b = new Vector3();
    this.n = new Vector3();
  }

  evaluate(raw, corrected, palette, weights) {
    const { fit, rest, morph, result, before, after, delta, a, b, n } = this;
    const targets = fit.morphTargets;
    // Relative normal targets are present only when all target normals
    // exist, as in applyGarmentMorphTargets. Match the source of the draw.
    morph.set(rest);
    if (weights && targets?.every(t => t.normal)) {
      for (let k = 0; k < targets.length; k++) {
        const w = weights[k];
        if (!w) continue;
        const d = targets[k].normal;
        for (let i = 0; i < d.length; i++) morph[i] += w * d[i];
      }
    }
    // Three.js skinnormal_vertex transforms directions with w=0.
    if (this.linear?.length !== palette.length) this.linear = new Float64Array(palette.length);
    this.linear.set(palette);
    for (let i = 3; i < this.linear.length; i += 4) this.linear[i] = 0;
    skinPoints(morph, fit.skinIndex, fit.skinWeight, this.linear, result);
    computeVertexNormals(raw, fit.index, before);
    computeVertexNormals(corrected, fit.index, after);
    for (let i = 0; i < result.length; i += 3) {
      a.fromArray(before, i);
      b.fromArray(after, i);
      n.fromArray(result, i);
      if (n.lengthSq() < 1e-12) n.copy(b.lengthSq() ? b : a);
      if (!n.lengthSq()) n.fromArray(rest, i);
      if (!n.lengthSq()) n.set(0, 1, 0);
      if (!a.equals(b) && a.lengthSq() > .99 && b.lengthSq() > .99) {
        n.applyQuaternion(delta.setFromUnitVectors(a, b));
      }
      n.normalize().toArray(result, i);
    }
    return result;
  }
}
