// Strict check of a character document, for the one-command builder (tools/make.mjs).
//
// The editor's own loader (readCharacter in character.js) is forgiving: it clamps sliders and ignores what it does
// not know.  That is right for a person with a file dialog and wrong for an agent with one shot: a misspelt field
// would give a different character with exit code 0.  So this check refuses everything the editor would silently
// change or ignore, and every message starts with the path of the field at fault ("garments[0].length: ...").
//
// Nothing here is a second copy of the format:
//   - slider names and ranges are SLIDERS (body.js);
//   - garment types and their wearing order are GARMENTS (garment/outfit.js);
//   - the parameter names of a garment and the type of each value are read from that garment's own defaults
//     (g.params() with no argument), so a parameter another change adds is accepted the moment it exists;
//   - only the numeric ranges below are written here.  tests/agent.mjs (A2) fails if a numeric default has no range
//     here, lies outside its range, or a range names a parameter the code does not have.
// Pure JS, runs in Node and in the page.
import { SLIDERS } from './body.js';
import { portraitParams } from './portrait.js';
import { GARMENTS } from './garment/outfit.js';
import { FORMAT, FORMAT_VERSION, BODY_BASE } from './character.js';
import { SKIN_DEFAULTS, EYE_DEFAULTS, SKIN_ROUGHNESS, COLOR_PATTERN } from './appearance.js';
import { BEARD_DEFAULTS, BEARD_STYLES } from './beard.js';
import { HAIR_DEFAULTS, HAIR_STYLES } from './hair.js';
import { EYEBROW_DEFAULTS, EYELASH_DEFAULTS } from './brows.js';
import { FABRICS, MATERIAL_ROUGHNESS, MATERIAL_WEAR, PATTERN_TYPES, PATTERN_DIRECTIONS, PATTERN_SCALE, GARMENT_MATERIAL_DEFAULTS } from './garment/material.js';

export const LEGACY_BODY_BASES = ['makehuman-hm08'];   // version 1 files; their sliders are read as they are
// The clip the build (tools/make.mjs) measures and checks.  The editor reads any clip of the motion file since iteration 62, but only the walk is checked.
export const SUPPORTED_CLIPS = ['walk', 'idle', 'run'];
// Built-in procedural cycles. Local files are session-specific.
export const MOTION_CLIPS = ['idle', 'run', 'walk'];

const shape = (min, max) => ({ min, max });
const solver = (min, max, more = {}) => ({ min, max, solver: true, ...more });
const count = (min, max, more = {}) => ({ min, max, solver: true, integer: true, ...more });
const MATERIAL_FIELDS = {
  'material.color': { kind: 'color' },
  'material.fabric': { kind: 'enum', values: FABRICS },
  'material.roughness': shape(MATERIAL_ROUGHNESS.min, MATERIAL_ROUGHNESS.max),
  'material.wear': shape(MATERIAL_WEAR.min, MATERIAL_WEAR.max),
  'material.pattern.type': { kind: 'enum', values: PATTERN_TYPES },
  'material.pattern.color': { kind: 'color' },
  'material.pattern.scale': shape(PATTERN_SCALE.min, PATTERN_SCALE.max),
  'material.pattern.direction': { kind: 'enum', values: PATTERN_DIRECTIONS },
};

/**
 * Accepted range of every numeric garment parameter (metres or fractions, as in docs/FORMAT.md).
 * Shape parameters (no `solver` mark) are what a description is expected to vary: the pass run of iteration 41
 * draws each of them uniformly from its whole range here (renders/iter/041/verify41.mjs), so "valid" means "was built
 * and passed its checks", not "looked plausible".  Ease stops where the build check's 40 mm cloth-to-skin limit was still
 * met on the seeded builds of iteration 41 (see below): looser garments are not supported yet.
 * Solver and mesh-density settings (`solver: true`) are accepted inside plausible bounds so that saved files stay
 * loadable, but only their defaults are covered by the test suite; make.mjs lists any other value under `warnings`.
 */
// Narrowed in iteration 41 on measurements (renders/iter/041/verify41-explore-41002.json, seed 41002, 40 builds over the ranges first
// written down: 5 failed the 40 mm cloth-to-skin limit, none let the body through): tee standoff 0.004-0.010 -> 0.004-0.007
// (all 4 shirts past 40 mm had 0.0082 or more; one of them rebuilt with 0.006: 42.2 -> 35.9 mm), tee chest / waist / hip ease
// 0.12 -> 0.10 and trousers seat ease 0.12 -> 0.08, thigh 0.12 -> 0.10 (a shirt lies over the trousers: their ease is in its
// distance; 39.5 mm was reached with a standoff under 0.008).  Trouser length keeps the editor slider's 0.2-1.0.
export const GARMENT_RANGES = {
  trousers: {
    // Iteration 40 (gated, merged 2026-12-15) raised the trouser ease defaults (knee 0.08 -> 0.135, hem 0.10 -> 0.165) and added
    // ease.calf; the knee and hem ranges are widened only as far as the new defaults (which pass the suite); values between the old
    // maxima and the new defaults were not measured across bodies.  ease.calf is new and only its default is covered: advanced.
    'ease.waist': shape(0, 0.08), 'ease.seat': shape(0.02, 0.08), 'ease.thigh': shape(0.03, 0.10), 'ease.knee': shape(0.04, 0.135), 'ease.hem': shape(0.05, 0.165),
    'ease.calf': solver(0.05, 0.12),
    rise: shape(0.4, 0.9), waistband: shape(0.02, 0.05), crotchDrop: shape(0.005, 0.03), length: shape(0.2, 1.0),
    minClearance: solver(0.003, 0.01), pinchClearance: solver(0.002, 0.01), relaxIterations: count(8, 80), flattening: count(0, 2000),
    'clearanceEvening.rounds': count(0, 10), 'clearanceEvening.reach': count(1, 4), 'clearanceEvening.passes': count(0, 20), 'clearanceEvening.strength': solver(0, 1),
    'resolution.legColumns': count(16, 48, { multipleOf: 2 }), 'resolution.legRows': count(12, 60), 'resolution.riseRows': count(6, 24), 'resolution.bandRows': count(1, 6),
    ...MATERIAL_FIELDS,
  },
  tee: {
    'ease.chest': shape(0.03, 0.10), 'ease.waist': shape(0.04, 0.10), 'ease.hip': shape(0.03, 0.10), 'ease.sleeve': shape(0.03, 0.10),
    standoff: shape(0.004, 0.007), armholeDrop: shape(0.015, 0.04), sleeveLength: shape(0.4, 0.95), hem: shape(-0.10, 0.05),
    'neck.ease': shape(0.01, 0.03), 'neck.frontDepth': shape(0.03, 0.08), 'neck.backDepth': shape(0.005, 0.025),
    minClearance: solver(0.003, 0.01), pinchClearance: solver(0.002, 0.01), relaxIterations: count(8, 80), yokeSmoothing: count(0, 200), yokeFlattening: count(0, 2000),
    'clearanceEvening.rounds': count(0, 10), 'clearanceEvening.reach': count(1, 4), 'clearanceEvening.passes': count(0, 20), 'clearanceEvening.strength': solver(0, 1),
    'resolution.columns': count(24, 64, { multipleOf: 2 }), 'resolution.bodyRows': count(16, 60), 'resolution.sleeveColumns': count(16, 48, { multipleOf: 2 }), 'resolution.sleeveRows': count(6, 24), 'resolution.shoulder': count(6, 20),
    // neckband and rim evening (iteration 21, merged at the agent gate): only their defaults are covered by the suite (N1),
    // so they are accepted as advanced settings inside plausible bounds and make.mjs warns on any other value
    'neck.band': solver(0, 0.04), 'neck.bandEase': solver(-0.15, 0), 'neck.waves': count(2, 10), 'neck.bandWaves': count(2, 10), 'neck.bandClearance': solver(0.003, 0.01),
    'rimEvening.passes': count(0, 80), 'rimEvening.window': count(1, 6), 'rimEvening.strength': solver(0, 1), 'rimEvening.rounds': count(1, 60), 'rimEvening.weightPasses': count(0, 20),
    ...MATERIAL_FIELDS,
  },
};

/**
 * The appearance blocks of a description (iterations 33-35: skin, eyes, hair; 73: eyebrows, eyelashes), field by field: `color` is "#rrggbb"
 * (COLOR_PATTERN), `number` has a range, `enum` a list.  Defaults and limits are read from the code that uses them
 * (appearance.js, hair.js).  `nullable` blocks may be null: hair null is a bald head (style "none" is the same).
 * The loader (character.js) clamps and falls back to defaults; this check refuses instead, as for sliders.
 */
export const APPEARANCE = {
  skin: { fields: { color: { kind: 'color', default: SKIN_DEFAULTS.color }, roughness: { kind: 'number', min: SKIN_ROUGHNESS.min, max: SKIN_ROUGHNESS.max, default: SKIN_DEFAULTS.roughness } } },
  eyes: { fields: { color: { kind: 'color', default: EYE_DEFAULTS.color } } },
  hair: {
    nullable: true,
    fields: {
      style: { kind: 'enum', values: [...HAIR_STYLES, 'none'], default: HAIR_DEFAULTS.style },
      length: { kind: 'number', min: 0, max: 1, default: HAIR_DEFAULTS.length },
      volume: { kind: 'number', min: 0, max: 1, default: HAIR_DEFAULTS.volume },
      color: { kind: 'color', default: HAIR_DEFAULTS.color },
    },
  },
  beard: {
    nullable: true,
    fields: {
      style: { kind: 'enum', values: [...BEARD_STYLES, 'none'], default: BEARD_DEFAULTS.style },
      length: { kind: 'number', min: 0, max: 1, default: BEARD_DEFAULTS.length },
      gray: { kind: 'number', min: 0, max: 1, default: BEARD_DEFAULTS.gray },
      color: { kind: 'color', default: BEARD_DEFAULTS.color },
    },
  },
  // eyebrows and eyelashes (iteration 73): null (or thickness 0) = none; colour follows hair.color
  eyebrows: { nullable: true, fields: { thickness: { kind: 'number', min: 0, max: 1, default: EYEBROW_DEFAULTS.thickness } } },
  eyelashes: { nullable: true, fields: { thickness: { kind: 'number', min: 0, max: 1, default: EYELASH_DEFAULTS.thickness } } },
};
const COLOR_RE = new RegExp(COLOR_PATTERN);

/**
 * Rules between two parameters of one garment, as the drafts need them.  `path` must be at least `times` x the value at
 * `of` + `plus`; a value the description leaves out counts with its default.  One table for the validator below and for
 * the JSON Schema (src/schema.js), so the two cannot differ.
 */
export const GARMENT_RULES = {
  tee: [{ path: 'resolution.columns', atLeast: { times: 2, of: 'resolution.shoulder', plus: 4 } }],
};

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
// a key counts only when the table itself has it: "toString" or "constructor" are not sliders or parameters
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const valueAt = (o, path) => path.split('.').reduce((v, k) => (isPlainObject(v) && has(v, k) ? v[k] : undefined), o);
const show = (v) => { const s = JSON.stringify(v); return s === undefined ? String(v) : (s.length > 60 ? `${s.slice(0, 57)}...` : s); };

/** The garment types the code can make, innermost first, each with its full schema defaults (including optional `material`). */
export function garmentTypes() {
  return GARMENTS.map((g) => ({
    id: g.id, type: g.type, over: g.over,
    defaults: { ...(g.type === 'tee' ? { sleeveCorrection: false } : {}),
      ...(has(GARMENT_MATERIAL_DEFAULTS, g.type) ? g.params({ material: {} }) : g.params()) },
  }));
}

/** Every parameter of one garment type as a flat list: { path, kind: 'number' | 'boolean' | 'color' | 'enum', default, min, max, integer, multipleOf, values, solver }. */
export function garmentParameters(type) {
  const g = garmentTypes().find((x) => x.type === type);
  if (!g) return null;
  const ranges = GARMENT_RANGES[type] || {}, out = [];
  const walk = (prefix, o) => {
    for (const [k, v] of Object.entries(o)) {
      const p = prefix ? `${prefix}.${k}` : k;
      if (!prefix && (k === 'type' || k === 'version')) continue;
      if (isPlainObject(v)) walk(p, v);
      else {
        const rule = (has(ranges, p) && ranges[p]) || {};
        out.push({ path: p, kind: rule.kind || typeof v, default: v, ...rule });
      }
    }
  };
  walk('', g.defaults);
  return out;
}

function checkValue(path, value, def, ranges, rel, errors, what) {
  if (isPlainObject(def)) {
    if (!isPlainObject(value)) { errors.push({ field: path, message: `${path}: expected an object with ${Object.keys(def).join(', ')} (got ${show(value)})` }); return; }
    for (const [k, v] of Object.entries(value)) {
      const p = `${path}.${k}`, r = rel ? `${rel}.${k}` : k;
      if (!has(def, k)) errors.push({ field: p, message: `${p}: unknown ${what} (valid: ${Object.keys(def).join(', ')})` });
      else checkValue(p, v, def[k], ranges, r, errors, what);
    }
    return;
  }
  const rule = (has(ranges, rel) && ranges[rel]) || {};
  if (rule.kind === 'color') {
    if (typeof value !== 'string' || !COLOR_RE.test(value)) errors.push({ field: path, message: `${path}: expected a colour written "#rrggbb" (got ${show(value)}; default ${def})` });
    return;
  }
  if (rule.kind === 'enum') {
    if (typeof value !== 'string' || !rule.values.includes(value)) errors.push({ field: path, message: `${path}: must be one of ${rule.values.join(', ')} (got ${show(value)})` });
    return;
  }
  if (typeof def === 'boolean') {
    if (typeof value !== 'boolean') errors.push({ field: path, message: `${path}: expected true or false (got ${show(value)})` });
    return;
  }
  if (typeof def === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value)) { errors.push({ field: path, message: `${path}: expected a number (got ${show(value)})` }); return; }
    if (rule.integer && !Number.isInteger(value)) { errors.push({ field: path, message: `${path}: expected a whole number (got ${value})` }); return; }
    if ((rule.min !== undefined && value < rule.min) || (rule.max !== undefined && value > rule.max)) { errors.push({ field: path, message: `${path}: must be between ${rule.min} and ${rule.max} (got ${value}; default ${def})` }); return; }
    if (rule.multipleOf && value % rule.multipleOf !== 0) errors.push({ field: path, message: `${path}: must be a multiple of ${rule.multipleOf} (got ${value})` });
    return;
  }
  if (typeof value !== typeof def) errors.push({ field: path, message: `${path}: expected ${typeof def} (got ${show(value)})` });
}

/**
 * All faults of a document as [{ field, message }], empty when it can be built as written.
 * `field` is the dotted path ("body.sliders.height", "garments[1].ease.chest"); every message starts with it.
 */
export function validateCharacterErrors(doc) {
  if (typeof doc === 'string') {
    try { doc = JSON.parse(doc); } catch (e) { return [{ field: 'input', message: `input: not valid JSON (${e.message})` }]; }
  }
  if (!isPlainObject(doc)) return [{ field: 'input', message: `input: expected one JSON object (got ${Array.isArray(doc) ? 'an array' : show(doc)})` }];
  const errors = [], err = (field, text) => errors.push({ field, message: `${field}: ${text}` });

  const top = ['format', 'version', 'name', 'seed', 'body', ...Object.keys(APPEARANCE), 'garments', 'animation', 'derived'];
  for (const k of Object.keys(doc)) if (k !== '$schema' && !top.includes(k)) err(k, `unknown field (valid: ${top.join(', ')})`);
  if (doc.$schema !== undefined && typeof doc.$schema !== 'string') err('$schema', `expected a string (got ${show(doc.$schema)})`);
  if (doc.format !== FORMAT) err('format', `must be "${FORMAT}" (got ${show(doc.format)})`);
  if (!(Number.isInteger(doc.version) && doc.version >= 1 && doc.version <= FORMAT_VERSION)) err('version', `must be a whole number from 1 to ${FORMAT_VERSION}; write ${FORMAT_VERSION} (got ${show(doc.version)})`);
  if (doc.name !== undefined && typeof doc.name !== 'string') err('name', `expected a string (got ${show(doc.name)})`);
  if (doc.seed !== undefined && !Number.isSafeInteger(doc.seed)) err('seed', `expected a whole number (got ${show(doc.seed)})`);

  if (doc.body !== undefined) {
    if (!isPlainObject(doc.body)) err('body', `expected an object with base, sliders (got ${show(doc.body)})`);
    else {
      for (const k of Object.keys(doc.body)) if (k !== 'base' && k !== 'sliders' && k !== 'portrait') err(`body.${k}`, 'unknown field (valid: base, sliders, portrait)');
      try { portraitParams(doc.body.portrait); } catch (e) { err('body.portrait', e.message); }
      if (doc.body.base !== undefined) {
        const bases = doc.version === 1 ? [BODY_BASE, ...LEGACY_BODY_BASES] : [BODY_BASE];
        if (!bases.includes(doc.body.base)) err('body.base', `must be "${bases.join('" or "')}" (got ${show(doc.body.base)})`);
      }
      const s = doc.body.sliders;
      if (s !== undefined) {
        if (!isPlainObject(s)) err('body.sliders', `expected an object with ${Object.keys(SLIDERS).join(', ')} (got ${show(s)})`);
        else for (const [k, v] of Object.entries(s)) {
          const def = has(SLIDERS, k) ? SLIDERS[k] : null, p = `body.sliders.${k}`;
          if (!def) err(p, `unknown slider (valid: ${Object.keys(SLIDERS).join(', ')})`);
          else if (typeof v !== 'number' || !Number.isFinite(v)) err(p, `expected a number from ${def.min} to ${def.max} (got ${show(v)})`);
          else if (v < def.min || v > def.max) err(p, `must be between ${def.min} and ${def.max} (got ${v}; default ${def.default})`);
        }
      }
    }
  }

  for (const [block, spec] of Object.entries(APPEARANCE)) {
    const v = doc[block], names = Object.keys(spec.fields).join(', ');
    if (v === undefined || (v === null && spec.nullable)) continue;
    if (!isPlainObject(v)) { err(block, `expected an object with ${names}${spec.nullable ? ', or null' : ''} (got ${show(v)})`); continue; }
    for (const [k, x] of Object.entries(v)) {
      const p = `${block}.${k}`, f = has(spec.fields, k) ? spec.fields[k] : null;
      if (!f) err(p, `unknown field (valid: ${names})`);
      else if (f.kind === 'color') { if (typeof x !== 'string' || !COLOR_RE.test(x)) err(p, `expected a colour written "#rrggbb" (got ${show(x)}; default ${f.default})`); }
      else if (f.kind === 'enum') { if (!f.values.includes(x)) err(p, `must be one of ${f.values.join(', ')} (got ${show(x)})`); }
      else if (typeof x !== 'number' || !Number.isFinite(x)) err(p, `expected a number from ${f.min} to ${f.max} (got ${show(x)})`);
      else if (x < f.min || x > f.max) err(p, `must be between ${f.min} and ${f.max} (got ${x}; default ${f.default})`);
    }
  }

  if (doc.garments !== undefined) {
    if (!Array.isArray(doc.garments)) err('garments', `expected an array of garments, innermost first (got ${show(doc.garments)})`);
    else {
      const types = garmentTypes(), names = types.map((t) => t.type);
      let last = -1;
      const seen = new Set();
      doc.garments.forEach((g, i) => {
        const gp = `garments[${i}]`;
        if (!isPlainObject(g)) { err(gp, `expected an object with a type (got ${show(g)})`); return; }
        const at = names.indexOf(g.type);
        if (at < 0) { err(`${gp}.type`, `must be one of ${names.join(', ')} (got ${show(g.type)})`); return; }
        if (seen.has(g.type)) { err(`${gp}.type`, `"${g.type}" is listed twice; one garment of each type`); return; }
        seen.add(g.type);
        // the array is the wearing order, innermost first; the code has one order (GARMENTS) and would silently use it
        if (at < last) err(`${gp}.type`, `"${g.type}" must come before "${names[last]}" (wearing order, innermost first: ${names.join(', ')}); another layering is not supported`);
        last = Math.max(last, at);
        const def = types[at].defaults;
        if (g.id !== undefined && typeof g.id !== 'string') err(`${gp}.id`, `expected a string (got ${show(g.id)})`);
        if (g.version !== undefined && g.version !== def.version) err(`${gp}.version`, `must be ${def.version} (got ${show(g.version)})`);
        const params = Object.fromEntries(Object.entries(def).filter(([k]) => k !== 'type' && k !== 'version'));
        for (const [k, v] of Object.entries(g)) {
          if (k === 'id' || k === 'type' || k === 'version') continue;
          if (!has(params, k)) err(`${gp}.${k}`, `unknown ${g.type} parameter (valid: ${Object.keys(params).join(', ')})`);
          else checkValue(`${gp}.${k}`, v, params[k], GARMENT_RANGES[g.type] || {}, k, errors, `${g.type} parameter`);
        }
        // rules between two values, as the drafts use them (a value left out counts with its default)
        for (const rule of (has(GARMENT_RULES, g.type) ? GARMENT_RULES[g.type] : [])) {
          const { times, of, plus } = rule.atLeast;
          const v = valueAt(g, rule.path) ?? valueAt(def, rule.path), o = valueAt(g, of) ?? valueAt(def, of);
          if (Number.isInteger(v) && Number.isInteger(o) && v < times * o + plus) err(`${gp}.${rule.path}`, `must be at least ${times} x ${of} + ${plus} = ${times * o + plus} (got ${v})`);
        }
      });
    }
  }

  if (doc.animation !== undefined) {
    if (!isPlainObject(doc.animation)) err('animation', `expected an object with clip (got ${show(doc.animation)})`);
    else {
      for (const k of Object.keys(doc.animation)) if (k !== 'clip' && k !== 'clips') err(`animation.${k}`, 'unknown field (valid: clip, clips)');
      if (doc.animation.clip !== undefined && !SUPPORTED_CLIPS.includes(doc.animation.clip)) err('animation.clip', `must be one of ${SUPPORTED_CLIPS.join(', ')} (got ${show(doc.animation.clip)})`);
      const cl = doc.animation.clips;
      if (cl !== undefined) {
        if (!Array.isArray(cl) || cl.length === 0) err('animation.clips', `expected a non-empty array of clip names (got ${show(cl)})`);
        else {
          if (!SUPPORTED_CLIPS.includes(cl[0])) err('animation.clips[0]', `the first clip must be one of ${SUPPORTED_CLIPS.join(', ')}: the build measures and checks it (got ${show(cl[0])})`);
          cl.forEach((c, i) => { if (i > 0 && !MOTION_CLIPS.includes(c)) err(`animation.clips[${i}]`, `must be one of ${MOTION_CLIPS.join(', ')} (got ${show(c)})`); });
        }
      }
    }
  }
  // informative only and regenerated by every build; whatever is in it is ignored
  if (doc.derived !== undefined && !isPlainObject(doc.derived)) err('derived', `expected an object (got ${show(doc.derived)})`);
  return errors;
}

/** Throws an Error listing every fault (error.errors = [{ field, message }]); returns true otherwise. */
export function validateCharacter(doc) {
  const errors = validateCharacterErrors(doc);
  if (errors.length) {
    const e = new Error(errors.map((x) => x.message).join('\n'));
    e.errors = errors;
    throw e;
  }
  return true;
}

/** Garment parameters of `doc` that are solver or mesh-density settings and differ from the defaults (not covered by the test suite). */
export function nonDefaultSolverSettings(doc) {
  const out = [];
  (Array.isArray(doc.garments) ? doc.garments : []).forEach((g, i) => {
    for (const p of garmentParameters(g && g.type) || []) {
      if (!(p.solver || p.kind === 'boolean')) continue;
      const v = valueAt(g, p.path);
      if (v !== undefined && v !== p.default) out.push(`garments[${i}].${p.path}`);
    }
  });
  return out;
}
