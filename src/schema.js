// The character format described for machines:   node tools/make.mjs --schema   and   node tools/make.mjs --describe
//
// Everything here is GENERATED from the tables the code itself uses, so it cannot say something else than the code does:
//   names, ranges and defaults of the body sliders          SLIDERS (body.js)
//   garment types, their wearing order and parameters       GARMENTS (garment/outfit.js) and each garment's own params()
//   numeric ranges, rules between two parameters            GARMENT_RANGES, GARMENT_RULES (validate.js)
//   format name, version, body base, clips                  character.js, validate.js
// The only thing written by hand is CONTROL_DOCS below: the unit and the meaning of every control.  tests/agent.mjs (A6)
// fails when a control has no unit or meaning here, when a text here names a control the code does not have, and when
// docs/character.schema.json is not exactly what characterSchema() returns.  A7 compares the schema with the validator
// on thousands of documents.  Pure JS, runs in Node and in the page.
import { SLIDERS } from './body.js';
import { portraitSchema } from './portrait.js';
import { FORMAT, FORMAT_VERSION, BODY_BASE, readCharacter } from './character.js';
import { LEGACY_BODY_BASES, SUPPORTED_CLIPS, MOTION_CLIPS, GARMENT_RULES, APPEARANCE, garmentTypes, garmentParameters } from './validate.js';
import { COLOR_PATTERN } from './appearance.js';
import { FABRIC_PRESETS } from './garment/material.js';

const M_SCALED = 'm at 1.66 m stature (scales with the stature)';
const SOLVER = 'Solver setting: leave it out. Only the default is covered by the test suite; another value is built and listed under warnings in report.json.';
const MESH = 'Mesh density: leave it out. Only the default is covered by the test suite; another value is built and listed under warnings in report.json.';
const EVENING = { meaning: 'How the corrections that keep the cloth clear of the moving body are spread over the cloth around them. ' + SOLVER };
const SOLVER_DOCS = {
  minClearance: { unit: 'm', meaning: 'Smallest cloth-to-skin distance enforced in the rest pose and over the whole clip. ' + SOLVER },
  pinchClearance: { unit: 'm', meaning: 'Clearance asked of a cloth vertex that sits where two body parts (arm and trunk) leave less room than two full clearances. ' + SOLVER },
  relaxIterations: { unit: 'passes', meaning: 'Relaxation passes that pull the draped cloth back to the edge lengths of its pattern. ' + SOLVER },
  caughtRestart: { unit: 'true / false', meaning: 'true: a vertex the clearance passes gave up on is put back where the cloth around it carries it and checked again. ' + SOLVER },
  'clearanceEvening.rounds': { unit: 'rounds', meaning: 'Rounds of evening-out (0 = off). ' + SOLVER },
  'clearanceEvening.reach': { unit: 'rings of cloth vertices', meaning: 'Cloth rings around a corrected vertex that share its correction. ' + SOLVER },
  'clearanceEvening.passes': { unit: 'passes', meaning: 'Averaging passes per round. ' + SOLVER },
  'clearanceEvening.strength': { unit: 'fraction 0 .. 1', meaning: 'Strength of each averaging pass. ' + SOLVER },
};
const FABRIC_SUMMARY = Object.entries(FABRIC_PRESETS).map(([k, f]) => `"${k}" (default roughness ${f.roughness})`).join(', ');
const MATERIAL_GROUP_DOC = 'Optional opt-in per-garment surface appearance: base colour, fabric type, PBR roughness, optional restrained wear and optional grain-aligned woven pattern. When omitted, the garment stays on the legacy untextured welded surface and `material` is omitted when saved so legacy GLB bytes stay identical. Supplying an object (including `{}`) opts only that garment in without altering fit or welded geometry.';
const PATTERN_GROUP_DOC = 'Grain-aligned procedural pattern evaluated in physical panel pattern coordinates (metres) and baked into the base colour atlas with analytical anti-aliasing. Unused fields are ignored when `type` is "solid".';
const MATERIAL_DOCS = {
  'material.color': { unit: 'sRGB colour "#rrggbb"', meaning: 'Base (primary) sRGB colour of the garment fabric. Normalised to lowercase when saved.' },
  'material.fabric': { unit: 'fabric name', meaning: `Fabric type. One of: ${FABRIC_SUMMARY}.` },
  'material.roughness': { unit: 'fraction 0.1 .. 1', meaning: 'PBR surface roughness (lower = glossier, higher = more matte). When omitted alongside an explicit `fabric`, takes that fabric\'s preset roughness.' },
  'material.wear': { unit: 'fraction 0 .. 1', meaning: 'Optional restrained surface wear: 0 = pristine (default), higher values add subtle deterministic seam/hem-edge fading and gentle patina baked into the base colour atlas without altering roughness or geometry.' },
  'material.pattern.type': { unit: 'pattern name', meaning: 'Pattern style: "solid" (default, single colour), "stripes" (50/50 periodic stripes) or "check" (3-tone woven gingham).' },
  'material.pattern.color': { unit: 'sRGB colour "#rrggbb"', meaning: 'Secondary sRGB colour blended with `material.color` for "stripes" and "check". Normalised to lowercase when saved.' },
  'material.pattern.scale': { unit: 'm per repeat', meaning: 'Physical repeat period of one full pattern cycle in metres (0.004 .. 0.4, default 0.04). Stays constant across body sizes.' },
  'material.pattern.direction': { unit: 'orientation', meaning: 'Stripe orientation relative to panel grain: "horizontal" (default, aligned across side seams from the hem) or "vertical" (centred along panel grain / sleeves / legs).' },
};

/**
 * Unit and meaning of every control: the hand-written part.  Sliders by name; per garment type its own meaning, the
 * meaning of each parameter group, and unit + meaning of each parameter by its dotted path.  `measuredBy` names the tape
 * measurement (a key of Body.measurements) the slider is meant to raise; A6 checks that it does, over the whole range.
 */
export const CONTROL_DOCS = {
  sliders: {
    gender: { unit: 'blend, 0 .. 1', meaning: 'Blend between the female (0) and the male (1) base body; 0.5 is halfway. Changes the whole figure, the stature included.' },
    height: { unit: 'slider position, -1 .. 1', measuredBy: 'heightCm', meaning: 'Stature: -1 the shortest body, 0 average, 1 the tallest. Not a uniform scale: the waist height changes by a larger factor than the shoulder width.' },
    shoulders: { unit: 'slider position, -1 .. 1', measuredBy: 'shoulderWidthCm', meaning: 'Shoulder width (distance between the two shoulder joints): -1 narrow, 0 average, 1 broad.' },
    waist: { unit: 'slider position, -1 .. 1', measuredBy: 'waistCm', meaning: 'Waist girth (taut tape around the trunk at waist height): -1 slim, 0 average, 1 wide.' },
    // face sliders (iteration 34): they move the head only; the rest of the body stays where it is
    jawWidth: { unit: 'slider position, -1 .. 1', measuredBy: 'jawWidthMm', meaning: 'Width of the jaw (distance between two landmarks at the jaw angles, mm): -1 narrow, 0 neutral, 1 wide. Moves the face only.' },
    noseLength: { unit: 'slider position, -1 .. 1', measuredBy: 'noseLengthMm', meaning: 'Length of the nose (bridge to tip, mm): -1 short, 0 neutral, 1 long. Moves the face only.' },
    eyeSpacing: { unit: 'slider position, -1 .. 1', measuredBy: 'eyeSpacingMm', meaning: 'Distance between the eyes (centre to centre of the eyeballs, mm): -1 close-set, 0 neutral, 1 wide-set. Moves the face only.' },
  },
  sliderNote: 'The sliders have no unit of their own. `node tools/make.mjs --describe` lists the stature, shoulder width and waist girth in cm (and the jaw width, nose length and eye spacing in mm) that each slider gives at its minimum, default and maximum; the built character\'s own measurements are in report.json (body.measurements).',
  garments: {
    trousers: {
      meaning: 'Trousers or shorts (the same pattern; `length` sets the hem), drafted from the body\'s own girths and heights and fitted over the walk. Four leg panels and a waistband. Worn next to the skin.',
      groups: {
        ease: 'Extra girth of the cloth over the body girth (taut tape) at six heights; between them the ease is interpolated. More ease = looser.',
        clearanceEvening: EVENING.meaning,
        resolution: 'Number of cloth vertices. ' + MESH,
        material: MATERIAL_GROUP_DOC,
        'material.pattern': PATTERN_GROUP_DOC,
      },
      parameters: {
        'ease.waist': { unit: 'm of girth', meaning: 'Ease at the waistband.' },
        'ease.seat': { unit: 'm of girth', meaning: 'Ease at the seat (height of the hip joints).' },
        'ease.thigh': { unit: 'm of girth', meaning: 'Ease at the top of each thigh.' },
        'ease.knee': { unit: 'm of girth', meaning: 'Ease at each knee.' },
        'ease.calf': { unit: 'm of girth', meaning: 'Ease at each calf (62 % of the way from the ankle to the knee). Advanced: only the default is covered by the checks.' },
        'ease.hem': { unit: 'm of girth', meaning: 'Ease at each ankle; with a shorter `length` the hem takes the ease interpolated at its height.' },
        rise: { unit: 'fraction: 0 = hip joints, 1 = waist', meaning: 'Height of the top of the waistband between the hip joints and the waist. Higher = high-waisted.' },
        waistband: { unit: M_SCALED, meaning: 'Height of the waistband strip.' },
        crotchDrop: { unit: M_SCALED, meaning: 'How far the crotch seam hangs below the body.' },
        length: { unit: 'fraction of the inside leg (crotch to ankle joint)', meaning: 'Where the hem is: 0.95 = full length (the default), 0.3 = shorts with the hem above the knee.' },
        ...SOLVER_DOCS,
        flattening: { unit: 'passes', meaning: 'Passes that unroll each leg panel into its flat 2D pattern piece. ' + SOLVER },
        'resolution.legColumns': { unit: 'vertices', meaning: 'Cloth vertices around each leg (even). ' + MESH },
        'resolution.legRows': { unit: 'rows', meaning: 'Vertex rows from the crotch down to the hem. ' + MESH },
        'resolution.riseRows': { unit: 'rows', meaning: 'Vertex rows from the waistband down to the crotch. ' + MESH },
        'resolution.bandRows': { unit: 'rows', meaning: 'Vertex rows of the waistband. ' + MESH },
        ...MATERIAL_DOCS,
      },
    },
    tee: {
      meaning: 'T-shirt: front, back and two sleeves, drafted from the body\'s own girths and heights and fitted over the walk. Worn over the trousers when both are listed (its hip girth is then taken over them).',
      groups: {
        ease: 'Extra girth of the cloth over the body girth (taut tape). More ease = looser.',
        neck: 'The neck opening and its neckband.',
        rimEvening: 'Evening-out of the cut edges (neckband, sleeve hems, bottom hem) along the rim only, after relaxing. ' + SOLVER,
        clearanceEvening: EVENING.meaning,
        resolution: 'Number of cloth vertices. ' + MESH,
        material: MATERIAL_GROUP_DOC,
        'material.pattern': PATTERN_GROUP_DOC,
      },
      parameters: {
        'ease.chest': { unit: 'm of girth', meaning: 'Ease at the chest.' },
        'ease.waist': { unit: 'm of girth', meaning: 'Ease at the waist.' },
        'ease.hip': { unit: 'm of girth', meaning: 'Ease at the hip (over the trousers when they are worn).' },
        'ease.sleeve': { unit: 'm of girth', meaning: 'Ease around the upper arm.' },
        standoff: { unit: 'm', meaning: 'Cloth-to-skin distance where the shirt rests on the body (shoulders, collar).' },
        armholeDrop: { unit: M_SCALED, meaning: 'How far below the armpit the armhole is cut. More = a deeper, looser armhole.' },
        sleeveCorrection: { unit: 'true / false', meaning: 'Experimental pose corrections on the shirt alone. Adds animated morph targets to GLB exports.' },
        sleeveLength: { unit: 'fraction of the upper-arm length', meaning: 'Where the cuff is, measured from the shoulder: 0.72 = a T-shirt sleeve (the default), smaller = shorter, 0.95 = almost to the elbow.' },
        hem: { unit: 'fraction of the trunk length (hip joints to neck joint)', meaning: 'Hem height relative to the hip joints: negative = below them (longer shirt), positive = above (shorter).' },
        'neck.ease': { unit: 'm', meaning: 'Added to half the width of the neck: a wider opening.' },
        'neck.frontDepth': { unit: M_SCALED, meaning: 'Depth of the neckline at the front, below the neck points.' },
        'neck.backDepth': { unit: M_SCALED, meaning: 'Depth of the neckline at the back, below the neck points.' },
        'neck.band': { unit: M_SCALED, meaning: 'Width of the neckband (crew-neck rib), a pattern piece of its own sewn to the neck cut line and lying on the body towards the neck; 0 = no band, a raw cut edge. Advanced setting: only the default is covered by the test suite; another value is built and listed under warnings in report.json.' },
        'neck.bandEase': { unit: 'fraction of its length', meaning: 'How much shorter than the body line the neckband is cut (-0.08 = 8 % shorter, which holds it to the neck). Advanced setting: only the default is covered by the test suite; another value is built and listed under warnings in report.json.' },
        'neck.waves': { unit: 'waves round the neck', meaning: 'How many of the longest waves round the neck the cut line keeps (fewer = rounder, more = follows the body more closely). ' + SOLVER },
        'neck.bandWaves': { unit: 'waves round the neck', meaning: 'The same for the neckband\'s free edge. ' + SOLVER },
        'neck.bandClearance': { unit: 'm', meaning: 'Rest distance of the neckband from the skin (never under minClearance). ' + SOLVER },
        'neck.bandSettle': { unit: 'true / false', meaning: 'true: the neckband\'s free edge is drawn back to its relaxed place after the clearance passes, as far as every pose allows. ' + SOLVER },
        'rimEvening.passes': { unit: 'passes', meaning: 'Evening passes along every cut edge (neckband, sleeve hems, bottom hem); 0 = off, which also turns off the evened neckline. ' + SOLVER },
        'rimEvening.window': { unit: 'rim vertices each side', meaning: 'Rim vertices on each side that tell what is curve and what is tooth. ' + SOLVER },
        'rimEvening.strength': { unit: 'fraction 0 .. 1', meaning: 'Share of a tooth taken away per pass. ' + SOLVER },
        'rimEvening.rounds': { unit: 'rounds', meaning: 'Rounds of evening, each followed by the clearance check. ' + SOLVER },
        'rimEvening.weightPasses': { unit: 'passes', meaning: 'The same evening applied to the rim\'s skin weights and clearance corrections. ' + SOLVER },
        ...SOLVER_DOCS,
        plumbSideSeam: { unit: 'true / false', meaning: 'true: the side seams hang straight below the underarm points. ' + SOLVER },
        yokeSmoothing: { unit: 'passes', meaning: 'Evening-out passes over the shoulder part of the shirt on the body (0 = off). ' + SOLVER },
        yokeFlattening: { unit: 'passes', meaning: 'Passes that unroll the shoulder part into its flat 2D pattern piece. ' + SOLVER },
        'resolution.columns': { unit: 'vertices', meaning: 'Cloth vertices around the trunk (even). ' + MESH },
        'resolution.bodyRows': { unit: 'rows', meaning: 'Vertex rows from the underarm down to the hem. ' + MESH },
        'resolution.sleeveColumns': { unit: 'vertices', meaning: 'Cloth vertices around each sleeve (even). ' + MESH },
        'resolution.sleeveRows': { unit: 'rows', meaning: 'Vertex rows along each sleeve. ' + MESH },
        'resolution.shoulder': { unit: 'vertices', meaning: 'Cloth vertices across each shoulder. ' + MESH },
        ...MATERIAL_DOCS,
      },
    },
  },
  // skin, eyes and hair (iterations 33 and 35; hair styles 74), eyebrows and eyelashes (73): one meaning per block, unit + meaning per field
  appearance: {
    skin: { meaning: 'Skin colour and shine. The pore, mottling and lip / cheek tints are drawn over this colour; the exported GLB carries the same material.',
      fields: { color: { unit: 'sRGB colour "#rrggbb"', meaning: 'Base skin colour (albedo).' }, roughness: { unit: 'fraction', meaning: 'Surface roughness: lower = shinier skin.' } } },
    eyes: { meaning: 'Eye colour.', fields: { color: { unit: 'sRGB colour "#rrggbb"', meaning: 'Iris colour; the pupil stays black and the white of the eye stays white.' } } },
    hair: { meaning: 'Hair on the head: a shaped cap with strand cards or swept solid locks generated from the shape of the head built and moved with the head (long styles also with the neck and upper back). null (or style "none") = bald.',
      fields: {
        style: { unit: 'name', meaning: 'Choose short-layered (default), swept-back, buzz, bob or long-straight for lightweight hair. The denser studio grooms are crown-bun, side-wave, tight-coils, curly-high-top, swept-fringe, jaw-wave and receding-curls. Use none for bald. Only bob and long-straight use the neck and upper back.' },
        length: { unit: 'fraction 0 .. 1', meaning: 'Hair length: 0 cropped, 1 longest the style allows. Only the default is covered by the head test (D1); at 1 a lock can touch the top of the ear (gate 33).' },
        volume: { unit: 'fraction 0 .. 1', meaning: 'How far the hair stands off the scalp: 0 flat, 1 full.' },
        color: { unit: 'sRGB colour "#rrggbb"', meaning: 'Hair colour.' },
      } },
    beard: { meaning: 'Optional facial hair follows the shaped jaw and upper lip. Omit this group, set it to null, or choose none for a clean shave.',
      fields: {
        style: { unit: 'name', meaning: 'Choose stubble, moustache, trimmed, full, long, or none. Fuller styles add a chin volume and blend the ends towards the neck.' },
        length: { unit: 'fraction 0 .. 1', meaning: 'Length within the chosen style, from shortest to longest.' },
        gray: { unit: 'fraction 0 .. 1', meaning: 'Proportion of silver in the facial hair.' },
        color: { unit: 'sRGB colour "#rrggbb"', meaning: 'Base facial hair colour before silver strands.' },
      } },
    eyebrows: { meaning: 'Eyebrows: hair cards on the brow ridge, built from the shape of the face and moved with the head; colour from hair.color (#3a271c when bald). null (or thickness 0) = none.',
      fields: { thickness: { unit: 'fraction 0 .. 1', meaning: 'Eyebrow fullness: 0 none, 0.5 default, 1 full. Men get fuller brows than women at the same value.' } } },
    eyelashes: { meaning: 'Eyelashes: upper and lower lash cards on the eyelid edges, moved with the head; a darker shade of hair.color. null (or thickness 0) = none.',
      fields: { thickness: { unit: 'fraction 0 .. 1', meaning: 'Eyelash length and density: 0 none, 0.5 default, 1 full.' } } },
  },
  clips: {
    idle: {meaning:'A slow breathing cycle with a small weight shift.'},
    run: {meaning:'An in-place running cycle with a flight phase.'},
    walk: { meaning: 'A walk cycle on the spot, retargeted to the body built (step length, hip height and foot contacts are recomputed for it). It is the clip in character.glb and the pose of the preview pictures.' },
  },
};

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const drop = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
const garmentDocs = (type) => (has(CONTROL_DOCS.garments, type) ? CONTROL_DOCS.garments[type] : { groups: {}, parameters: {} });
const SCHEMA_FILE = 'docs/character.schema.json';

/** Rules between two parameters of a garment type, in words. */
export function garmentRuleTexts(type) {
  return (has(GARMENT_RULES, type) ? GARMENT_RULES[type] : []).map((r) => `${r.path} must be at least ${r.atLeast.times} x ${r.atLeast.of} + ${r.atLeast.plus} (a value left out counts with its default)`);
}

/** Every garment list the code can build: each subset of the garment types, in wearing order (innermost first). */
export function garmentCombinations() {
  const types = garmentTypes().map((g) => g.type), out = [];
  for (let mask = 0; mask < (1 << types.length); mask++) out.push(types.filter((_, i) => mask & (1 << i)));
  return out.sort((a, b) => a.length - b.length || types.indexOf(a[0]) - types.indexOf(b[0]));
}

/** The garment types worn when a description has no `garments` field at all (read from the loader itself). */
export function garmentsWhenLeftOut() {
  const read = readCharacter({ format: FORMAT, version: FORMAT_VERSION });
  return garmentTypes().filter((g) => !!read[g.id]).map((g) => g.type);
}

// { a: { b: leaf } } for the path "a.b"; with `require` every step must be present
function nested(path, leaf, require) {
  return path.split('.').reduceRight((inner, k) => ({ ...(require ? { required: [k] } : {}), properties: { [k]: inner } }), leaf);
}

// A rule "path >= times x of + plus" as JSON Schema: one if / then for every value `of` can take (JSON Schema has no arithmetic
// between two fields).  A value left out counts with its default, as in the validator.
function ruleClauses(type, rule, flat) {
  const { times, of, plus } = rule.atLeast, P = flat[rule.path], O = flat[of];
  if (!P || !O || !O.integer || !P.integer || O.min === undefined || O.max === undefined || P.min === undefined) throw new Error(`${type}: the rule on ${rule.path} needs two whole-number parameters with ranges; write its schema form in src/schema.js`);
  const then = (bound) => nested(rule.path, { minimum: bound }, bound > P.default);      // the default no longer holds: the value must be written
  const clauses = [];
  const bound0 = times * O.default + plus;
  if (bound0 > P.min) clauses.push({ description: `${of} left out (default ${O.default}): ${rule.path} at least ${bound0}`, if: { not: nested(of, true, true) }, then: then(bound0) });
  for (let o = O.min; o <= O.max; o += (O.multipleOf || 1)) {
    const bound = times * o + plus;
    if (bound > P.min) clauses.push({ if: nested(of, { const: o }, true), then: then(bound) });
  }
  return clauses;
}

function garmentSchema(g) {
  const docs = garmentDocs(g.type), flat = Object.fromEntries(garmentParameters(g.type).map((p) => [p.path, p]));
  const leaf = (p) => {
    const d = has(docs.parameters, p.path) ? docs.parameters[p.path] : {};
    const advanced = (p.solver || p.kind === 'boolean') ? { 'x-advanced': true } : {};
    if (p.kind === 'number') return drop({ type: p.integer ? 'integer' : 'number', minimum: p.min, maximum: p.max, multipleOf: p.multipleOf, default: p.default, 'x-unit': d.unit, description: d.meaning, ...advanced });
    if (p.kind === 'color') return drop({ type: 'string', pattern: COLOR_PATTERN, default: p.default, examples: [p.default, '#1c2d42', '#a83232', '#2b211a', '#e8e4dc'], 'x-unit': d.unit, description: d.meaning, ...advanced });
    if (p.kind === 'enum') return drop({ enum: [...p.values], default: p.default, 'x-unit': d.unit, description: d.meaning, ...advanced });
    return drop({ type: p.kind, default: p.default, 'x-unit': d.unit, description: d.meaning, ...advanced });
  };
  const walk = (prefix, o) => {
    const props = {};
    for (const [k, v] of Object.entries(o)) {
      if (!prefix && (k === 'type' || k === 'version')) continue;
      const p = prefix ? `${prefix}.${k}` : k;
      if (!isPlainObject(v)) { props[k] = leaf(flat[p]); continue; }
      const inner = walk(p, v);
      props[k] = drop({ type: 'object', description: has(docs.groups, p) ? docs.groups[p] : undefined, ...(Object.values(inner).every((s) => s['x-advanced']) ? { 'x-advanced': true } : {}), additionalProperties: false, properties: inner });
    }
    return props;
  };
  const rules = (has(GARMENT_RULES, g.type) ? GARMENT_RULES[g.type] : []).flatMap((r) => ruleClauses(g.type, r, flat));
  const ruleTexts = garmentRuleTexts(g.type);
  return drop({
    title: g.type,
    description: [docs.meaning, 'Every parameter is optional and takes its default. Lengths are metres.', ...(ruleTexts.length ? [`Rule: ${ruleTexts.join('; ')}.`] : [])].filter(Boolean).join(' '),
    type: 'object', required: ['type'], additionalProperties: false,
    properties: {
      type: { const: g.type },
      id: { type: 'string', description: `A label; the editor writes "${g.id}". Not read.` },
      // the type is stated beside the fixed value: some JSON Schema implementations compare true with 1 as equal
      version: { type: 'integer', const: g.defaults.version, description: 'Version of this pattern type; may be left out.' },
      ...walk('', g.defaults),
    },
    allOf: rules.length ? rules : undefined,
  });
}

/** The skin, eyes and hair blocks as JSON Schema properties (APPEARANCE in validate.js, words from CONTROL_DOCS.appearance). */
function appearanceSchemas() {
  const out = {};
  for (const [block, spec] of Object.entries(APPEARANCE)) {
    const docs = has(CONTROL_DOCS.appearance, block) ? CONTROL_DOCS.appearance[block] : { fields: {} };
    const props = {};
    for (const [k, f] of Object.entries(spec.fields)) {
      const d = has(docs.fields, k) ? docs.fields[k] : {};
      const base = { default: f.default, 'x-unit': d.unit, description: d.meaning };
      if (f.kind === 'color') props[k] = drop({ type: 'string', pattern: COLOR_PATTERN, ...base, examples: [f.default, '#000000', '#ffffff', '#8d5524'] });
      else if (f.kind === 'enum') props[k] = drop({ enum: [...f.values], ...base });
      else props[k] = drop({ type: 'number', minimum: f.min, maximum: f.max, ...base });
    }
    const object = { type: 'object', additionalProperties: false, properties: props };
    out[block] = spec.nullable
      ? drop({ description: docs.meaning, oneOf: [{ type: 'null', description: 'none' }, object] })
      : drop({ description: `${docs.meaning || ''} Every field is optional and takes its default.`.trim(), ...object });
  }
  return out;
}

/**
 * The character format as a JSON Schema (draft 2020-12).  A document is valid by this schema exactly when
 * validateCharacterErrors (validate.js) finds no fault in it.  "x-unit" is the unit of a control; "x-advanced": true marks
 * solver and mesh-density settings a description should leave out.
 */
export function characterSchema() {
  const types = garmentTypes(), combos = garmentCombinations(), leftOut = garmentsWhenLeftOut();
  const sliders = {};
  for (const [k, s] of Object.entries(SLIDERS)) {
    const d = has(CONTROL_DOCS.sliders, k) ? CONTROL_DOCS.sliders[k] : {};
    sliders[k] = drop({ type: 'number', minimum: s.min, maximum: s.max, default: s.default, title: s.label, 'x-unit': d.unit, description: d.meaning });
  }
  const bases = [BODY_BASE, ...LEGACY_BODY_BASES];
  const clipDocs = SUPPORTED_CLIPS.map((c) => `"${c}": ${has(CONTROL_DOCS.clips, c) ? CONTROL_DOCS.clips[c].meaning : ''}`).join(' ');
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    title: `Character description (${FORMAT}, version ${FORMAT_VERSION})`,
    description: 'A character for the public editor, including body shape, grooming, clothing and built-in motion. Only format and version are required.',
    $comment: 'Generated by src/schema.js and checked by tests/lite.mjs.',
    type: 'object',
    required: ['format', 'version'],
    additionalProperties: false,
    properties: {
      $schema: { type: 'string', description: 'Optional path or URL of this schema, for editors. Not read.' },
      format: { const: FORMAT, description: 'Identifies the file.' },
      version: { type: 'integer', minimum: 1, maximum: FORMAT_VERSION, description: `Format version. Write ${FORMAT_VERSION}.` },
      name: { type: 'string', default: 'Unnamed', description: 'Name of the character. Copied to character.json and report.json.' },
      seed: { type: 'integer', minimum: -Number.MAX_SAFE_INTEGER, maximum: Number.MAX_SAFE_INTEGER, default: 0, description: 'Reserved for randomised features; nothing is random yet. Kept so a later version stays reproducible.' },
      body: {
        type: 'object', additionalProperties: false,
        description: 'The body. Skeleton, joints and the walk are recomputed from the body the sliders give.',
        properties: {
          base: { enum: bases, default: BODY_BASE, description: `Base mesh family the sliders refer to. Write "${BODY_BASE}" or leave it out.${LEGACY_BODY_BASES.length ? ` ${LEGACY_BODY_BASES.map((b) => `"${b}"`).join(', ')}: version 1 files only (built on the same body).` : ''}` },
          portrait: portraitSchema,
          sliders: { type: 'object', additionalProperties: false, description: `Shape of the body. Out of range is an error, not clamped. ${CONTROL_DOCS.sliderNote}`, properties: sliders },
        },
      },
      ...appearanceSchemas(),
      garments: {
        description: `The garments worn, innermost first (wearing order: ${types.map((t) => t.type).join(', ')}), at most one of each type. `
          + `Obeyed as written: [] is a bare body. Left out: ${leftOut.length ? leftOut.map((t) => `the default ${t}`).join(' and ') : 'nothing'}${leftOut.length < types.length ? ` and no ${types.filter((t) => !leftOut.includes(t.type)).map((t) => t.type).join(', no ')}` : ''}. `
          + `A garment is a pattern type and its parameters; { "type": "${types[0].type}" } alone is that garment with every default.`,
        default: leftOut.map((type) => ({ type })),
        oneOf: combos.map((c) => drop({ title: c.length ? c.join(' + ') : 'bare body', type: 'array', minItems: c.length, maxItems: c.length, prefixItems: c.length ? c.map((t) => ({ $ref: `#/$defs/${t}` })) : undefined })),
      },
      animation: {
        type: 'object', additionalProperties: false,
        description: 'The animation in character.glb.',
        properties: {
          clip: { enum: [...SUPPORTED_CLIPS], default: SUPPORTED_CLIPS[0], description: `The clip. ${clipDocs}`.trim() },
          clips: { type: 'array', minItems: 1, prefixItems: [{ enum: [...SUPPORTED_CLIPS] }], items: { enum: [...MOTION_CLIPS] },
            description: `Optional: every clip character.glb carries, each a named animation retargeted to the body (duplicates count once). `
              + `The first must be ${SUPPORTED_CLIPS.join(' or ')} (the clip the build measures). Left out: only animation.clip.` },
        },
      },
      derived: { type: 'object', description: 'Written by the builder into the normalised character.json (tape measurements in cm, 2D patterns). Not read: leave it out.' },
    },
    allOf: LEGACY_BODY_BASES.length ? [{
      description: 'A version 1 body base only in a version 1 file.',
      if: { required: ['body'], properties: { body: { required: ['base'], properties: { base: { enum: [...LEGACY_BODY_BASES] } } } } },
      then: { properties: { version: { const: 1 } } },
    }] : undefined,
    $defs: Object.fromEntries(types.map((g) => [g.type, garmentSchema(g)])),
    examples: [
      { format: FORMAT, version: FORMAT_VERSION },
      { format: FORMAT, version: FORMAT_VERSION, name: 'Example', body: { sliders: Object.fromEntries(Object.entries(SLIDERS).map(([k, s]) => [k, s.default])) }, garments: types.map((t) => ({ type: t.type })), animation: { clip: SUPPORTED_CLIPS[0] } },
    ],
  };
}

/** The schema as the text of docs/character.schema.json (and of --schema). */
export function characterSchemaText() {
  return JSON.stringify(JSON.parse(JSON.stringify(characterSchema())), null, 2) + '\n';
}

/**
 * What an agent needs to know to write a description, as one JSON object (--describe).
 * @param measure   optional (sliders) => Body.measurements: with it every slider lists the measured body at its minimum,
 *                  default and maximum (tools/make.mjs passes the body code on the body assets)
 * @param extra     { command, outputs, exitCodes, glbMeshes: { <garment id>: mesh name in the GLB } } from the command itself
 */
export function describeFormat({ measure = null, extra = {} } = {}) {
  const defaults = Object.fromEntries(Object.entries(SLIDERS).map(([k, s]) => [k, s.default]));
  const round = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'number' ? +v.toFixed(6) : v]));
  const points = (s) => [...new Set([s.min, s.default, s.max])];
  const sliders = Object.entries(SLIDERS).map(([k, s]) => {
    const d = has(CONTROL_DOCS.sliders, k) ? CONTROL_DOCS.sliders[k] : {};
    const row = { name: k, path: `body.sliders.${k}`, min: s.min, max: s.max, default: s.default, label: s.label, unit: d.unit, meaning: d.meaning, raises: d.measuredBy };
    if (measure) {
      // the slider at its minimum, default and maximum, every other slider at its default; for the others also at each gender
      const genders = (k !== 'gender' && has(SLIDERS, 'gender')) ? points(SLIDERS.gender) : [undefined];
      row.measured = genders.flatMap((g) => points(s).map((v) => {
        const at = { ...defaults, ...(g === undefined ? {} : { gender: g }), [k]: v };
        return { ...(g === undefined ? {} : { gender: g }), [k]: v, ...round(measure(at)) };
      }));
    }
    return drop(row);
  });
  const glbMeshes = extra.glbMeshes || {};
  const garments = garmentTypes().map((g, i) => {
    const docs = garmentDocs(g.type);
    return drop({
      type: g.type, id: g.id, order: i, glbMesh: glbMeshes[g.id], wornOver: g.over.map((id) => garmentTypes().find((x) => x.id === id).type), meaning: docs.meaning,
      smallest: { type: g.type },
      parameters: garmentParameters(g.type).map((p) => {
        const d = has(docs.parameters, p.path) ? docs.parameters[p.path] : {};
        return drop({ path: p.path, kind: p.kind === 'number' ? (p.integer ? 'integer' : 'number') : p.kind, values: p.values, pattern: p.kind === 'color' ? COLOR_PATTERN : undefined, min: p.min, max: p.max, multipleOf: p.multipleOf, default: p.default, unit: d.unit, meaning: d.meaning, advanced: !!(p.solver || p.kind === 'boolean') });
      }),
      groups: docs.groups,
      rules: garmentRuleTexts(g.type),
    });
  });
  return drop({
    format: FORMAT, version: FORMAT_VERSION,
    command: extra.command,
    schema: SCHEMA_FILE,
    smallestDescription: { format: FORMAT, version: FORMAT_VERSION },
    rules: [
      'Only format and version are required; every field left out takes its default.',
      'Unknown fields are errors at every level, and a value out of its range is an error, not clamped: nothing is built (exit code 2).',
      'Leave out the parameters marked advanced (solver and mesh-density settings): only their defaults are covered by the test suite.',
      'A valid description can still fail a check after it is built (exit code 1): report.json says which and by how much.',
    ],
    body: {
      base: BODY_BASE,
      note: measure ? 'The sliders have no unit of their own. "measured" is the body each slider gives at its minimum, default and maximum with every other slider at its default (for height, shoulders and waist at gender 0, 0.5 and 1). The built character\'s own measurements are in report.json (body.measurements).' : CONTROL_DOCS.sliderNote,
      measuredUnits: measure ? 'heightCm, shoulderWidthCm, waistCm: cm (stature, distance between the shoulder joints, taut tape at the waist); waistHeightM: m above the ground; jawWidthMm, noseLengthMm, eyeSpacingMm: mm (face landmarks)' : undefined,
      sliders,
    },
    appearance: Object.entries(APPEARANCE).map(([block, spec]) => {
      const docs = has(CONTROL_DOCS.appearance, block) ? CONTROL_DOCS.appearance[block] : { fields: {} };
      return drop({ block, nullable: !!spec.nullable, meaning: docs.meaning, fields: Object.entries(spec.fields).map(([k, f]) => drop({ path: `${block}.${k}`, kind: f.kind, values: f.values, min: f.min, max: f.max, pattern: f.kind === 'color' ? COLOR_PATTERN : undefined, default: f.default, unit: has(docs.fields, k) ? docs.fields[k].unit : undefined, meaning: has(docs.fields, k) ? docs.fields[k].meaning : undefined })) });
    }),
    garments: {
      field: 'garments: a list, innermost first, at most one garment of each type; obeyed as written',
      wearingOrder: garmentTypes().map((g) => g.type),
      combinations: garmentCombinations(),
      whenLeftOut: garmentsWhenLeftOut(),
      whenEmpty: 'garments: [] is a bare body: nothing is worn.',
      fabrics: Object.entries(FABRIC_PRESETS).map(([name, f]) => ({ name, defaultRoughness: f.roughness, description: f.description })),
      types: garments,
    },
    clips: SUPPORTED_CLIPS.map((c, i) => drop({ name: c, path: 'animation.clip', default: i === 0, meaning: has(CONTROL_DOCS.clips, c) ? CONTROL_DOCS.clips[c].meaning : undefined })),
    outputs: extra.outputs,
    exitCodes: extra.exitCodes,
  });
}
