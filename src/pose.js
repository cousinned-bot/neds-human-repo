// Forward kinematics and linear-blend skinning on plain typed arrays.
// The character skeleton has identity rest rotations: bone b rests at joint
// j[b] with world axes, so its bind matrix is a pure translation.
// Quaternions are [x, y, z, w].  Palettes are 3x4 row-major per bone.

export function qmul(a, ao, b, bo, out, oo) {
  const ax = a[ao], ay = a[ao + 1], az = a[ao + 2], aw = a[ao + 3];
  const bx = b[bo], by = b[bo + 1], bz = b[bo + 2], bw = b[bo + 3];
  out[oo] = aw * bx + ax * bw + ay * bz - az * by;
  out[oo + 1] = aw * by - ax * bz + ay * bw + az * bx;
  out[oo + 2] = aw * bz + ax * by - ay * bx + az * bw;
  out[oo + 3] = aw * bw - ax * bx - ay * by - az * bz;
}

export function qconj(a, ao, out, oo) {
  out[oo] = -a[ao]; out[oo + 1] = -a[ao + 1]; out[oo + 2] = -a[ao + 2]; out[oo + 3] = a[ao + 3];
}

export function qnormalize(q, o) {
  const l = Math.hypot(q[o], q[o + 1], q[o + 2], q[o + 3]) || 1;
  q[o] /= l; q[o + 1] /= l; q[o + 2] /= l; q[o + 3] /= l;
}

/** rotate vector v by quaternion q; returns [x,y,z] in out */
export function qrot(q, qo, vx, vy, vz, out, oo = 0) {
  const x = q[qo], y = q[qo + 1], z = q[qo + 2], w = q[qo + 3];
  const tx = 2 * (y * vz - z * vy), ty = 2 * (z * vx - x * vz), tz = 2 * (x * vy - y * vx);
  out[oo] = vx + w * tx + (y * tz - z * ty);
  out[oo + 1] = vy + w * ty + (z * tx - x * tz);
  out[oo + 2] = vz + w * tz + (x * ty - y * tx);
}

/** shortest-arc quaternion rotating unit vector a onto unit vector b */
export function qFromTo(a, b, out, oo = 0) {
  const d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  if (d < -0.999999) { out[oo] = 1; out[oo + 1] = 0; out[oo + 2] = 0; out[oo + 3] = 0; return; }
  out[oo] = a[1] * b[2] - a[2] * b[1];
  out[oo + 1] = a[2] * b[0] - a[0] * b[2];
  out[oo + 2] = a[0] * b[1] - a[1] * b[0];
  out[oo + 3] = 1 + d;
  qnormalize(out, oo);
}

export function qslerp(a, ao, b, bo, t, out, oo) {
  let bx = b[bo], by = b[bo + 1], bz = b[bo + 2], bw = b[bo + 3];
  const ax = a[ao], ay = a[ao + 1], az = a[ao + 2], aw = a[ao + 3];
  let c = ax * bx + ay * by + az * bz + aw * bw;
  if (c < 0) { c = -c; bx = -bx; by = -by; bz = -bz; bw = -bw; }
  let s0 = 1 - t, s1 = t;
  if (c < 0.9995) {
    const th = Math.acos(c), sn = Math.sin(th);
    s0 = Math.sin((1 - t) * th) / sn; s1 = Math.sin(t * th) / sn;
  }
  out[oo] = ax * s0 + bx * s1; out[oo + 1] = ay * s0 + by * s1;
  out[oo + 2] = az * s0 + bz * s1; out[oo + 3] = aw * s0 + bw * s1;
  qnormalize(out, oo);
}

/**
 * @param parents  Int32Array, parent index per bone (-1 root), parents first
 * @param joints   rest joint positions (nb*3)
 * @param localQ   local rotations (nb*4)
 * @param rootPos  world position of the root joint [x,y,z]
 * @param palette  out, nb*12
 * @param scratch  optional {wq: Float64Array(nb*4), wp: Float64Array(nb*3)}
 */
export function computePalette(parents, joints, localQ, rootPos, palette, scratch = null) {
  const nb = parents.length;
  const wq = scratch ? scratch.wq : new Float64Array(nb * 4);
  const wp = scratch ? scratch.wp : new Float64Array(nb * 3);
  const tmp = [0, 0, 0];
  for (let b = 0; b < nb; b++) {
    const p = parents[b];
    if (p < 0) {
      wq[b * 4] = localQ[b * 4]; wq[b * 4 + 1] = localQ[b * 4 + 1];
      wq[b * 4 + 2] = localQ[b * 4 + 2]; wq[b * 4 + 3] = localQ[b * 4 + 3];
      wp[b * 3] = rootPos[0]; wp[b * 3 + 1] = rootPos[1]; wp[b * 3 + 2] = rootPos[2];
    } else {
      qmul(wq, p * 4, localQ, b * 4, wq, b * 4);
      qrot(wq, p * 4, joints[b * 3] - joints[p * 3], joints[b * 3 + 1] - joints[p * 3 + 1],
        joints[b * 3 + 2] - joints[p * 3 + 2], tmp);
      wp[b * 3] = wp[p * 3] + tmp[0]; wp[b * 3 + 1] = wp[p * 3 + 1] + tmp[1]; wp[b * 3 + 2] = wp[p * 3 + 2] + tmp[2];
    }
    const x = wq[b * 4], y = wq[b * 4 + 1], z = wq[b * 4 + 2], w = wq[b * 4 + 3];
    const m = b * 12;
    const r00 = 1 - 2 * (y * y + z * z), r01 = 2 * (x * y - z * w), r02 = 2 * (x * z + y * w);
    const r10 = 2 * (x * y + z * w), r11 = 1 - 2 * (x * x + z * z), r12 = 2 * (y * z - x * w);
    const r20 = 2 * (x * z - y * w), r21 = 2 * (y * z + x * w), r22 = 1 - 2 * (x * x + y * y);
    const jx = joints[b * 3], jy = joints[b * 3 + 1], jz = joints[b * 3 + 2];
    palette[m] = r00; palette[m + 1] = r01; palette[m + 2] = r02; palette[m + 3] = wp[b * 3] - (r00 * jx + r01 * jy + r02 * jz);
    palette[m + 4] = r10; palette[m + 5] = r11; palette[m + 6] = r12; palette[m + 7] = wp[b * 3 + 1] - (r10 * jx + r11 * jy + r12 * jz);
    palette[m + 8] = r20; palette[m + 9] = r21; palette[m + 10] = r22; palette[m + 11] = wp[b * 3 + 2] - (r20 * jx + r21 * jy + r22 * jz);
  }
  return palette;
}

/** Blend the 3x4 matrices of one vertex into m (12 numbers). */
export function blendMatrix(palette, skinIndex, skinWeight, v, m) {
  for (let k = 0; k < 12; k++) m[k] = 0;
  for (let i = 0; i < 4; i++) {
    const w = skinWeight[v * 4 + i];
    if (w === 0) continue;
    const o = skinIndex[v * 4 + i] * 12;
    for (let k = 0; k < 12; k++) m[k] += palette[o + k] * w;
  }
  return m;
}

/** Linear blend skinning of `count` vertices (default all). */
export function skinPoints(pos, skinIndex, skinWeight, palette, out, count = pos.length / 3) {
  for (let v = 0; v < count; v++) {
    const x = pos[v * 3], y = pos[v * 3 + 1], z = pos[v * 3 + 2];
    let ox = 0, oy = 0, oz = 0;
    for (let i = 0; i < 4; i++) {
      const w = skinWeight[v * 4 + i];
      if (w === 0) continue;
      const o = skinIndex[v * 4 + i] * 12;
      ox += w * (palette[o] * x + palette[o + 1] * y + palette[o + 2] * z + palette[o + 3]);
      oy += w * (palette[o + 4] * x + palette[o + 5] * y + palette[o + 6] * z + palette[o + 7]);
      oz += w * (palette[o + 8] * x + palette[o + 9] * y + palette[o + 10] * z + palette[o + 11]);
    }
    out[v * 3] = ox; out[v * 3 + 1] = oy; out[v * 3 + 2] = oz;
  }
  return out;
}

/** Linear blend skinning of the listed vertices only (same arithmetic as skinPoints); other entries of `out` are left as they are. */
export function skinPointsAt(pos, skinIndex, skinWeight, palette, out, list) {
  for (let n = 0; n < list.length; n++) {
    const v = list[n];
    const x = pos[v * 3], y = pos[v * 3 + 1], z = pos[v * 3 + 2];
    let ox = 0, oy = 0, oz = 0;
    for (let i = 0; i < 4; i++) {
      const w = skinWeight[v * 4 + i];
      if (w === 0) continue;
      const o = skinIndex[v * 4 + i] * 12;
      ox += w * (palette[o] * x + palette[o + 1] * y + palette[o + 2] * z + palette[o + 3]);
      oy += w * (palette[o + 4] * x + palette[o + 5] * y + palette[o + 6] * z + palette[o + 7]);
      oz += w * (palette[o + 8] * x + palette[o + 9] * y + palette[o + 10] * z + palette[o + 11]);
    }
    out[v * 3] = ox; out[v * 3 + 1] = oy; out[v * 3 + 2] = oz;
  }
  return out;
}
