// A single scalp shell with raised, overlapping locks. Growth lines travel
// back over the crown rather than meeting at a pole above the forehead.
const clamp = x => Math.max(0, Math.min(1, x));
function smooth(a, b, x) {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}
const bell = x => Math.exp(-x * x);
const TOP = Math.PI * .494;
const GUIDE_BASE = .00215; // metres above the fitted shell before per-renderer adjustment

// Project scalp directions onto a plane. A pair of poles outside the visible
// hairline gives a family of circular arcs. Their angle labels the lock and
// log distance along each arc controls the varying width and lift.
const front = 1.15, back = 3.6;
function growth(az, el) {
  const r = Math.cos(el) / (1 + Math.sin(el)), x = r * Math.sin(az), z = r * Math.cos(az);
  const arc = Math.atan2((front + back) * x, (front - z) * (back + z) - x * x);
  const distance = Math.log(Math.hypot(front - z, x) / Math.hypot(back + z, x));
  return [arc, distance];
}

// A loose sweep, strongest at the front and relaxed behind the crown.
function drift(arc, t) {
  return (.12 + .036 * Math.cos(arc * 5.4 + 1.7)) * bell((t + 1.53) / .59)
    - .038 * Math.sin(arc * 3.8 + t * 2.2) * bell((t + .50) / .83);
}

export function sweptBack(lm, params) {
  const { crownH, earAzMin, earAzMax, headDepth } = lm;
  const { volume, length } = params;
  const scale = crownH / .11;
  const temple = Math.max(1.30, Math.min(1.34, earAzMin));
  const behind = Math.max(1.77, Math.min(1.94, earAzMax + .055));
  const nape = -.43 - .29 * length;
  // Height above the eye line in units of eye-to-crown distance. The slim
  // forward point at the temple falls in front of the root of each ear.
  const profile = [
    [0, .423], [.08, .485], [.32, .546], [.52, .56], [.70, .531],
    [.84, .408], [1.035, .171], [temple - .17, -.022], [temple - .086, -.206],
    [temple - .04, -.112], [temple + .008, .145], [1.58, .177],
    [behind, .125], [behind + .18, -.163], [2.56, nape], [Math.PI, nape - .045],
  ];
  function elevation(az) {
    const x = Math.abs(az);
    let i = 1;
    while (i < profile.length - 1 && x > profile[i][0]) i++;
    const [a, ya] = profile[i - 1], [b, yb] = profile[i];
    const f = clamp((x - a) / (b - a));
    const y = ya + (yb - ya) * (.58 * f + .42 * smooth(0, 1, f))
      + (.012 * Math.sin(az * 5.1) + .006 * Math.sin(az * 23)) * smooth(1.5, .4, x);
    const radius = headDepth * (.422 + .072 * Math.abs(Math.cos(x)));
    return Math.atan2((y - .34) * crownH, radius);
  }

  // The sideburn extends far below its two neighbours. Concentrate that
  // extra length near the rim so every row above the ear stays smooth.
  function rowAt(az, v) {
    const mask = smooth(.86, 1.12, Math.abs(az)) * smooth(1.85, 1.53, Math.abs(az));
    if (!mask) return v;
    const excess = Math.max(0, -.194 - elevation(az));
    const ratio = excess / (TOP - elevation(az));
    return v - mask * ratio * (v - v ** 5);
  }
  function gridAt(az, v) {
    if (rowAt(az, v) === v) return v;
    let lo = v, hi = 1;
    for (let i = 0; i < 15; i++) {
      const mid = (lo + hi) / 2;
      if (rowAt(az, mid) < v) lo = mid;
      else hi = mid;
    }
    return (lo + hi) / 2;
  }

  // Pigment and relief use the same streamlines. Fine variation lives
  // in the map and the short guard cards, leaving the silhouette smooth.
  function sculpt(az, v) {
    const el = v < .001 ? Math.PI / 2 : TOP + (elevation(az) - TOP) * v;
    const [arc, t] = growth(az, el), u = arc + drift(arc, t);
    const rise = smooth(1, .72, v);
    const crest = bell((t + 1.62) / .73) * bell((u - .05) / .84);
    const crown = bell((t + .97) / .99) * bell(u / 1.06);
    const side = smooth(.5, 1.05, Math.abs(arc));
    const napePuff = smooth(1.85, 2.66, Math.abs(az)) * bell((v - .77) / .19);
    const wave = 20.3 * u + .88 * Math.sin(6.4 * u + .82 * t) + .41 * Math.sin(9.1 * u - 1.5 * t);
    const ridge = .5 + .5 * Math.cos(wave);
    const furrow = (1 - ridge) ** 3;
    const shaping = (.76 * ridge - .32 * furrow + .13 * Math.sin(2.5 * wave + 3 * t))
      * (.64 + .36 * Math.sin(3 * u + 1.1 * t) ** 2);
    // Lift the swept brow and return to the skull at the nape. Limit the
    // front mass on the tallest, fullest heads without flattening the locks.
    const puff = .0026 * crest + .0011 * crown + .0058 * napePuff;
    const mass = .0031 + .0038 * length + .007 * crown + .0062 * crest - .0016 * side;
    const lift = .001 + .0022 * smooth(1, .86, v) + scale * rise *
      ((.62 + .73 * volume) * (mass + (.001 + .0032 * crest + .0014 * crown) * shaping) +
       (.64 + .43 * volume) * puff);
    const ash = smooth(.69, 1.20, Math.abs(az)) * smooth(2.58, 1.67, Math.abs(az))
      * smooth(.26, .76, v) * (.36 + .64 * ridge);
    const shade = (.77 + .21 * rise) * (1 + (.11 + .10 * crest) * shaping - .16 * furrow)
      * (1 - .07 * side);
    return { lift, shade, u: u * 1.42 + .5, ash };
  }

  // Paths on the unit sphere, in the creator's +Y up, +Z front frame.
  // Broad locks cross the crown. Short guards break up the hairline and
  // temple fibres run around the skull, over the ear instead of through it.
  // The bespoke portrait and the editor sample their own fitted cap at the
  // returned coordinates. t is root to tip, x is across one bundle [-1,1].
  function guides() {
    const paths = [];
    const palette = [
      [.53, .53, .60], [1, .95, .89], [1.80, 1.32, .89], [1.26, 1.73, 2.43],
    ];
    const polar = (a, v) => {
      const e = TOP + (elevation(a) - TOP) * v;
      return [Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)];
    };
    const arch = (a, v, root) => {
      const q = Math.min(1, Math.abs(a) / 1.46), sign = a < 0 ? -1 : 1;
      const p = polar(a, root), e = polar(sign * (Math.PI - 1.20 * q ** 1.46), .91);
      const d = 1 - v, w = 3 * v * d, k = v ** 3;
      const x = (d ** 3 + w * d) * p[0] + w * d * (-.25 * (1 - q) + sign * .39 * q)
        + w * v * (sign * 1.31 * Math.sin(1.62 * q) - .18 * (1 - q)) + k * e[0];
      const y = (d ** 3 + w * d) * p[1] + w * d * (1.08 - .64 * q)
        + w * v * (.69 - .52 * q) + k * e[1];
      const z = (d ** 3 + w * d) * p[2] - w * d * (.14 + .69 * q)
        - w * v * (1.30 - .63 * q) + k * e[2];
      const az = Math.atan2(x, z), el = Math.atan2(y, Math.hypot(x, z));
      return [az, (TOP - el) / (TOP - elevation(az))];
    };
    function add(kind, index, az0, width, reach, depth, rows, color, silver = false) {
      const phase = 2.39996 * index, broad = kind === 'ridge';
      const root = (kind === 'guard' ? .981 : .928) + .014 * Math.sin(phase);
      function center(t) {
        const a = az0 + (kind === 'guard' ? .002 : .014) * Math.sin(phase + 9 * t);
        if (kind !== 'temple') return arch(a, reach * t, root);
        const az = a + Math.sign(a) * reach * t;
        const e = -.112 + .083 * index + .32 * Math.sin(Math.PI * t) - .24 * t * t;
        return [az, Math.min(.87, (TOP - e) / (TOP - elevation(az)))];
      }
      function at(t, x = 0) {
        const archHeight = Math.max(0, Math.sin(Math.PI * t));
        let [az, v] = center(t);
        if (x !== 0) {
          // Offset perpendicular to the path on the unit sphere. An azimuth
          // offset alone would fold back on itself at the temple and nape.
          const q = polar(az, v), h = .5 / rows;
          const a = polar(...center(clamp(t - h))), b = polar(...center(clamp(t + h)));
          const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
          const u = dy * q[2] - dz * q[1], w = dz * q[0] - dx * q[2], r = dx * q[1] - dy * q[0];
          const k = x * width * (1 - .79 * t ** 4) / (Math.hypot(u, w, r) || 1);
          const X = q[0] + k * u, Y = q[1] + k * w, Z = q[2] + k * r;
          az = Math.atan2(X, Z);
          v = (TOP - Math.atan2(Y, Math.hypot(X, Z))) / (TOP - elevation(az));
        }
        const bulge = broad ? (1 - x * x) * (1 - .28 * x) : 1;
        const sway = broad ? 1 : .87 + .13 * Math.sin(t * 11 + phase);
        const lift = GUIDE_BASE + depth * scale * (.68 + .60 * volume)
          * archHeight ** .56 * bulge * sway;
        v = Math.max(.008, Math.min(.995, v));
        return { az, v, lift, el: TOP + (elevation(az) - TOP) * v, relief: lift - GUIDE_BASE };
      }
      paths.push({ kind, rows, color: silver ? [2.82, 4.26, 6.23] : palette[color], silver, at });
    }
    for (let i = 0; i < 14; i++) {
      const a = (i - 6.5) * .166;
      add('ridge', i, a, (.115 + .022 * Math.sin(i * 1.9)) * (1 - .35 * smooth(.73, 1.09, Math.abs(a))),
        .72 + .12 * length + .065 * Math.cos(i * 2.83), .0028 + .0008 * Math.sin(5 * i),
        13, [0, 2, 1, 1, 3, 2, 0][i % 7]);
    }
    for (let i = 0; i < 16; i++) {
      const a = (i - 7.5) * .16 + .025 * Math.sin(i * 4.58);
      add('stroke', i, a, .033, .49 + .11 * length + .16 * Math.sin(i * 2.17),
        .0039 + .001 * Math.cos(i * 1.78), 13, [0, 2, 3, 1, 2][i % 5]);
    }
    for (let i = 0; i < 12; i++) {
      add('guard', i, (i - 5.5) * .19, .026, .088 + .035 * Math.sin(i * 1.81),
        .00126, 6, [1, 2, 0][i % 3]);
    }
    for (const side of [-1, 1]) for (let i = 0; i < 4; i++) {
      add('temple', i, side * (1.017 + .063 * i), .025, .87 + .17 * Math.sin(i + side),
        .00127, 13, i, i === 1);
    }
    return paths;
  }

  function locks(sampleCap, pushV, idx, bindIndex, bindWeight) {
    for (const guide of guides()) {
      const { color, rows, kind } = guide;
      // The strand atlas has a group of narrow clumps down its centre.
      // Fine strokes sample a subset of it, so they survive mipmapping.
      const cols = kind === 'ridge' ? 5 : 2;
      let prev;
      for (let i = 0; i <= rows; i++) {
        const f = i / rows, row = [];
        for (let j = 0; j < cols; j++) {
          const q = j / (cols - 1), x = 2 * q - 1;
          const { az, v, relief } = guide.at(f, x);
          const sp = sampleCap(az, gridAt(az, v));
          // Keep the finer cards close to the silhouette, especially above
          // the ear. A short span needs less allowance for the cap curvature.
          const side = smooth(.72, 1.14, Math.abs(az)) * smooth(.22, .68, v);
          const clearance = kind === 'guard' ? .00039 : kind === 'temple' ? .00078 : .00134;
          const offset = clearance + relief * (.56 - .32 * side);
          const p = sp.p.map((value, k) => value + sp.n[k] * offset);
          const tone = (.87 + .13 * Math.sin(f * Math.PI)) * (cols > 2 ? 1 - .14 * x * x : 1);
          const u = cols > 2 ? q : .5 + (kind === 'temple' ? .46 : .19) * x;
          row.push(pushV(p, u, f, color[0] * tone, color[1] * tone, color[2] * tone, false, false));
          bindIndex.push(...sp.ids);
          bindWeight.push(...sp.ws);
        }
        if (prev) for (let j = 0; j < cols - 1; j++) {
          idx.push(prev[j], prev[j + 1], row[j + 1], prev[j], row[j + 1], row[j]);
        }
        prev = row;
      }
    }
  }
  return { elevation, rowAt, sculpt, guides, locks };
}
