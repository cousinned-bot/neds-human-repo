// Pure-JS character appearance parameter normalisers (no three.js dependency; works in Node
// headless builds and the browser viewer).  Original to this project (CC0 1.0).

export const SKIN_DEFAULTS = {
  color: '#d0a186',
  roughness: 0.72,
};

export const EYE_DEFAULTS = {
  color: '#785231',
};

// Exported for the strict validator and the schema (src/validate.js, src/schema.js): one rule, read by both.
export const COLOR_PATTERN = '^#[0-9a-fA-F]{6}$';
export const SKIN_ROUGHNESS = { min: 0.35, max: 0.98 };
const HEX_RE = new RegExp(COLOR_PATTERN);

export function normHex(v, fallback) {
  return typeof v === 'string' && HEX_RE.test(v) ? v.toLowerCase() : fallback;
}

/** Normalise and clamp skin appearance parameters from a character document. */
export function skinParams(partial = {}) {
  const p = partial && typeof partial === 'object' ? partial : {};
  const rough = Number.isFinite(p.roughness) ? Math.max(SKIN_ROUGHNESS.min, Math.min(SKIN_ROUGHNESS.max, p.roughness)) : SKIN_DEFAULTS.roughness;
  return {
    color: normHex(p.color, SKIN_DEFAULTS.color),
    roughness: rough,
  };
}

/** Normalise eye appearance parameters from a character document. */
export function eyeParams(partial = {}) {
  const p = partial && typeof partial === 'object' ? partial : {};
  return {
    color: normHex(p.color, EYE_DEFAULTS.color),
  };
}

/** Parse #rrggbb into [r, g, b] in [0..1] sRGB. */
export function hexToRgb(hex) {
  const h = normHex(hex, '#808080');
  return [
    parseInt(h.slice(1, 3), 16) / 255,
    parseInt(h.slice(3, 5), 16) / 255,
    parseInt(h.slice(5, 7), 16) / 255,
  ];
}

/** Approximate perceptual sRGB luminance in [0..1]. */
export function srgbLuma(hex) {
  const [r, g, b] = hexToRgb(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
