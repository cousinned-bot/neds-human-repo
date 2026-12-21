// Character document: the game-independent save format (see docs/FORMAT.md).
import { portraitParams } from './portrait.js';
import { clampSliders } from './body.js';
import { shirtParams } from './garment/shirt.js';
import { trousersParams } from './garment/trousers.js';
import { beardParams } from './beard.js';
import { hairParams } from './hair.js';
import { eyebrowParams, eyelashParams } from './brows.js';
import { skinParams, eyeParams } from './appearance.js';

export const FORMAT = 'character-creator/character';
export const FORMAT_VERSION = 2;   // 2: body.base 'blender-studio-realistic' (version 1 was 'makehuman-hm08'; its sliders are read as they are)
export const BODY_BASE = 'blender-studio-realistic';

function formatValidClips(validClips) {
  if (!validClips || !validClips.length) return '';
  const list = Array.from(validClips).sort();
  return `; valid clips (${list.length}): ${list.join(', ')}`;
}

/**
 * Validate and normalise `animation` (`{ clip, clips }`).
 * Keeps single-clip `clip` working (default `'walk'`); when `clips` is given it must be a
 * non-empty array of clip names (deduplicated preserving order).  When `validClips` is
 * supplied, any unknown name throws an Error listing every valid name.
 */
export function normalizeClips(anim, validClips = null) {
  const valid = validClips ? new Set(validClips) : null;
  const suffix = formatValidClips(validClips);
  const a = anim || {};
  let clips = null;
  if (a.clips !== undefined && a.clips !== null) {
    if (!Array.isArray(a.clips) || a.clips.length === 0) {
      throw new Error(`animation.clips must be a non-empty array of clip names${suffix}`);
    }
    const seen = new Set();
    clips = [];
    for (const item of a.clips) {
      if (typeof item !== 'string' || !item) throw new Error(`animation.clips entries must be non-empty strings${suffix}`);
      if (!seen.has(item)) { seen.add(item); clips.push(item); }
    }
  }
  let clip;
  if (a.clip !== undefined && a.clip !== null) {
    if (typeof a.clip !== 'string' || !a.clip) throw new Error(`animation.clip must be a non-empty string${suffix}`);
    clip = a.clip;
  } else {
    clip = clips ? clips[0] : 'walk';
  }
  if (valid) {
    const unknown = [];
    const check = (n) => { if (!valid.has(n) && !unknown.includes(n)) unknown.push(n); };
    check(clip);
    if (clips) for (const n of clips) check(n);
    if (unknown.length) {
      const label = unknown.map((n) => `"${n}"`).join(', ');
      throw new Error(`unknown animation clip${unknown.length > 1 ? 's' : ''} ${label}${suffix}`);
    }
  }
  return { clip, clips };
}

export function makeCharacter({ sliders, portrait, skin = undefined, eyes = undefined, shirt = {}, trousers = null, trousersPattern = null, hair = undefined, beard = null, eyebrows = undefined, eyelashes = undefined, seed = 0, clip = 'walk', clips = null, name = 'Unnamed', pattern = null, measurements = null } = {}) {
  const animation = { clip };
  if (Array.isArray(clips) && clips.length > 0) animation.clips = [...clips];
  const doc = {
    format: FORMAT,
    version: FORMAT_VERSION,
    name,
    seed,
    body: { base: BODY_BASE, sliders: clampSliders(sliders) },
    skin: skinParams(skin),
    eyes: eyeParams(eyes),
    hair: hair === undefined ? hairParams() : hairParams(hair),
    eyebrows: eyebrows === undefined ? eyebrowParams() : eyebrowParams(eyebrows),
    eyelashes: eyelashes === undefined ? eyelashParams() : eyelashParams(eyelashes),
    // wearing order, innermost first
    garments: [...(trousers ? [{ id: 'trousers', ...trousersParams(trousers) }] : []), ...(shirt ? [{ id: 'shirt', ...shirtParams(shirt) }] : [])],   // shirt null = no shirt
    animation,
  };
  const facialHair = beardParams(beard);
  if (facialHair) doc.beard = facialHair;
  const details = portraitParams(portrait);
  if (details) doc.body.portrait = details;
  // derived data: informative only, regenerated on load
  if (measurements || pattern || trousersPattern) doc.derived = { measurements, ...(shirt ? { shirtPattern: pattern } : {}), ...(trousers ? { trousersPattern } : {}) };
  return doc;
}

/** Validate and normalise a document; throws on anything that is not ours or on unknown clips when `validClips` is given. */
export function readCharacter(doc, { validClips = null } = {}) {
  if (typeof doc === 'string') doc = JSON.parse(doc);
  if (!doc || doc.format !== FORMAT) throw new Error('not a character-creator character file');
  if (!(doc.version >= 1 && doc.version <= FORMAT_VERSION)) throw new Error(`unsupported character version ${doc.version}`);
  const shirt = (doc.garments || []).find((g) => g.type === 'tee');
  const trousers = (doc.garments || []).find((g) => g.type === 'trousers');
  const { clip, clips } = normalizeClips(doc.animation, validClips);
  return {
    name: String(doc.name ?? 'Unnamed'),
    seed: Number.isFinite(doc.seed) ? doc.seed : 0,
    sliders: clampSliders(doc.body && doc.body.sliders),
    ...(doc.body?.portrait !== undefined ? { portrait: portraitParams(doc.body.portrait) } : {}),
    skin: skinParams(doc.skin),
    eyes: eyeParams(doc.eyes),
    hair: doc.hair === undefined ? hairParams() : hairParams(doc.hair),
    beard: beardParams(doc.beard),
    eyebrows: doc.eyebrows === undefined ? eyebrowParams() : eyebrowParams(doc.eyebrows),
    eyelashes: doc.eyelashes === undefined ? eyelashParams() : eyelashParams(doc.eyelashes),
    // a `garments` array is obeyed as written (no `tee` entry = no shirt); a document with no `garments` field at all keeps the default shirt
    shirt: shirt ? shirtParams(shirt) : (Array.isArray(doc.garments) ? null : shirtParams({})),
    trousers: trousers ? trousersParams(trousers) : null,      // a document without trousers has none
    clip,
    clips,
  };
}
