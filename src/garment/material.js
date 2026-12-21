// Pure-JS garment material presets and normaliser (no three.js dependency; works in Node
// headless builds, the garment worker, validator, schema generator and browser viewer).
// Single source of truth for opt-in per-garment `material: { color, fabric, roughness, wear, pattern }` defaults.
import { normHex } from '../appearance.js';

export const MATERIAL_ROUGHNESS = { min: 0.1, max: 1 };
export const MATERIAL_WEAR = { min: 0, max: 1 };
export const PATTERN_TYPES = ['solid', 'stripes', 'check'];
export const PATTERN_DIRECTIONS = ['horizontal', 'vertical'];
export const PATTERN_SCALE = { min: 0.004, max: 0.4 };
const VALID_PATTERN_TYPES = new Set(PATTERN_TYPES);
const VALID_PATTERN_DIRECTIONS = new Set(PATTERN_DIRECTIONS);

export const PATTERN_DEFAULTS = {
  type: 'solid',
  color: '#e8e4dc',
  scale: 0.04,
  direction: 'horizontal',
};

/**
 * Documented garment fabrics. `roughness` is the default PBR roughness applied when an
 * explicit `material` block names `fabric` without an explicit `material.roughness`.
 */
export const FABRIC_PRESETS = {
  'cotton-jersey': {
    roughness: 0.85,
    description: 'Soft knitted cotton jersey (default for tees); fine vertical wale, matte drape.',
  },
  denim: {
    roughness: 0.88,
    description: 'Sturdy warp-faced diagonal twill cotton denim; pronounced twill ribs and slub.',
  },
  twill: {
    roughness: 0.9,
    description: 'Tight woven diagonal twill (default for trousers and chinos); smooth matte finish.',
  },
  'wool-knit': {
    roughness: 0.94,
    description: 'Thick textured wool knit; chunky interlocking loops and soft matte finish.',
  },
  leather: {
    roughness: 0.42,
    description: 'Supple grained leather; pebble micro-texture with satin sheen.',
  },
  canvas: {
    roughness: 0.92,
    description: 'Heavy plain-weave duck canvas; crisp balanced crosshatch grain.',
  },
};

export const FABRICS = Object.keys(FABRIC_PRESETS);
const VALID_FABRICS = new Set(FABRICS);

/** Per-garment-type default material (matches the legacy untextured viewer colours and roughness). */
export const GARMENT_MATERIAL_DEFAULTS = {
  tee: { color: '#2f6f9f', fabric: 'cotton-jersey', roughness: FABRIC_PRESETS['cotton-jersey'].roughness, wear: 0, pattern: { ...PATTERN_DEFAULTS } },
  trousers: { color: '#6a6253', fabric: 'twill', roughness: FABRIC_PRESETS.twill.roughness, wear: 0, pattern: { ...PATTERN_DEFAULTS } },
};

/** True when a garment params object carries an explicit opt-in `material` object (including `{}`). */
export function hasGarmentMaterial(garment) {
  const m = garment && garment.material;
  return m !== null && typeof m === 'object' && !Array.isArray(m);
}

/** Normalise and clamp a garment `material.pattern` block against `fallback`. */
export function patternParams(partial = {}, fallback = PATTERN_DEFAULTS) {
  const p = partial && typeof partial === 'object' && !Array.isArray(partial) ? partial : {};
  const type = typeof p.type === 'string' && VALID_PATTERN_TYPES.has(p.type) ? p.type : fallback.type;
  const direction = typeof p.direction === 'string' && VALID_PATTERN_DIRECTIONS.has(p.direction) ? p.direction : fallback.direction;
  const scale = Number.isFinite(p.scale)
    ? Math.max(PATTERN_SCALE.min, Math.min(PATTERN_SCALE.max, p.scale))
    : fallback.scale;
  return {
    type,
    color: normHex(p.color, fallback.color),
    scale,
    direction,
  };
}

/**
 * Normalise and clamp an opted-in garment `material` block against `fallback`.
 * When `partial.fabric` is given and `partial.roughness` is omitted, roughness defaults to
 * `FABRIC_PRESETS[fabric].roughness` (which equals `fallback.roughness` for the default fabric).
 */
export function materialParams(partial = {}, fallback = GARMENT_MATERIAL_DEFAULTS.tee) {
  const p = partial && typeof partial === 'object' && !Array.isArray(partial) ? partial : {};
  const fabric = typeof p.fabric === 'string' && VALID_FABRICS.has(p.fabric) ? p.fabric : fallback.fabric;
  const preset = FABRIC_PRESETS[fabric];
  const roughness = Number.isFinite(p.roughness)
    ? Math.max(MATERIAL_ROUGHNESS.min, Math.min(MATERIAL_ROUGHNESS.max, p.roughness))
    : preset.roughness;
  const wear = Number.isFinite(p.wear)
    ? Math.max(MATERIAL_WEAR.min, Math.min(MATERIAL_WEAR.max, p.wear))
    : (Number.isFinite(fallback.wear) ? fallback.wear : 0);
  return {
    color: normHex(p.color, fallback.color),
    fabric,
    roughness,
    wear,
    pattern: patternParams(p.pattern, fallback.pattern || PATTERN_DEFAULTS),
  };
}
