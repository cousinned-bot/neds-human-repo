# Character file format

A character is one JSON document. It describes the character by parameters
only (no meshes), is independent of any game, and is versioned. Loading it in
the editor regenerates body, skeleton, retargeted clip and garments exactly
(test T4).

```json
{
  "format": "character-creator/character",
  "version": 2,
  "name": "Unnamed",
  "seed": 0,
  "body": {
    "base": "blender-studio-realistic",
    "sliders": {
      "gender": 0.5, "height": 0, "shoulders": 0, "waist": 0,
      "jawWidth": 0, "noseLength": 0, "eyeSpacing": 0
    }
  },
  "skin": { "color": "#d0a186", "roughness": 0.72 },
  "eyes": { "color": "#785231" },
  "hair": {
    "style": "short-layered", "length": 0.5, "volume": 0.5, "color": "#3a271c"
  },
  "eyebrows": { "thickness": 0.5 },
  "eyelashes": { "thickness": 0.5 },
  "garments": [
    {
      "id": "trousers", "type": "trousers", "version": 1,
      "ease": { "waist": 0.02, "seat": 0.06, "thigh": 0.095, "knee": 0.135, "calf": 0.09, "hem": 0.165 },
      "rise": 0.6, "waistband": 0.035, "crotchDrop": 0.022, "length": 0.95,
      "minClearance": 0.004, "relaxIterations": 24,
      "resolution": { "legColumns": 24, "legRows": 28, "riseRows": 10, "bandRows": 2 }
    },
    {
      "id": "shirt", "type": "tee", "version": 1,
      "ease": { "chest": 0.06, "waist": 0.08, "hip": 0.06, "sleeve": 0.05 },
      "standoff": 0.006, "armholeDrop": 0.025, "sleeveLength": 0.72, "hem": -0.03,
      "neck": { "ease": 0.018, "frontDepth": 0.05, "backDepth": 0.012, "band": 0.024, "bandEase": -0.08, "waves": 5, "bandWaves": 4, "bandClearance": 0.004, "bandSettle": true },
      "rimEvening": { "passes": 20, "window": 2, "strength": 0.4, "rounds": 20, "weightPasses": 4 },
      "minClearance": 0.004, "relaxIterations": 24,
      "resolution": { "columns": 32, "bodyRows": 30, "sleeveColumns": 24, "sleeveRows": 10, "shoulder": 10 }
    }
  ],
  "animation": { "clip": "walk" },
  "derived": { "measurements": { }, "shirtPattern": { }, "trousersPattern": { } }
}
```

| Field | Meaning |
|---|---|
| `format`, `version` | Identify the file. Readers reject other formats and versions newer than they know. |
| `seed` | Integer reserved for randomised features. Nothing is random in version 1; stored so later versions stay reproducible. |
| `body.base` | Base mesh family the sliders refer to: `blender-studio-realistic` (version 2). |
| `body.sliders` | `gender` 0 (female) .. 1 (male); body controls `height`, `shoulders`, `waist` -1 .. 1 (0 = average, head stays rigid); face controls `jawWidth`, `noseLength`, `eyeSpacing` -1 .. 1 (0 = neutral, non-head body stays rigid). Missing values take the default, values are clamped. |
| `skin` | Skin appearance (`color`: `#rrggbb` base albedo, default `#d0a186`; `roughness`: `0.35..0.98`, default `0.72`). Missing fields take defaults; sheen, lip tint, and brow darkness adapt to luminance, and the material exports into GLB. |
| `eyes` | Eye appearance (`color`: `#rrggbb` iris colour, default `#785231`). Drives the procedural 512x512 iris texture and embeds into exported GLB files. |
| `hair` | Procedural hair parameters (`style`: `'short-layered'` (default), `'buzz'`, `'bob'`, or `'long-straight'`; `length`: `0..1`, `volume`: `0..1`, `color`: `#rrggbb`), or `null` (or `style: 'none'`) for bald. Generated from the morphed head/body in pure JS as a paired alpha-masked shell + strand-card mesh (`alphaMode: "MASK"`). `'short-layered'` and `'buzz'` are skinned to `mixamorigHead`; `'bob'` and `'long-straight'` blend smoothly `mixamorigHead` → `mixamorigNeck` → `mixamorigSpine2` and clear both body and fitted shirt across the walk cycle. |
| `beard` | Optional skinned facial hair. The styles are `stubble`, `moustache`, `trimmed`, `full` and `long`. Both `length` and `gray` range from 0 to 1. `color` is sRGB `#rrggbb`. Omit this group or use `null` or style `none` for a clean shave. The mesh exports as `Beard` with an alpha mask. |
| `eyebrows` | Procedural 3D alpha-tested eyebrow cards (`thickness`: `0..1`, default `0.5`), or `null` (or `thickness: 0`) for none. Colour is taken from `hair.color` (default `#3a271c` when bald); arch and default fullness track `gender`. Skinned to `mixamorigHead` and exported as `HairEyebrows` (`alphaMode: "MASK"`). |
| `eyelashes` | Procedural 3D alpha-tested upper and lower eyelash cards (`thickness`: `0..1`, default `0.5`), or `null` (or `thickness: 0`) for none. Colour is derived from `hair.color` (`0.70x` linear luminance for natural root depth). Skinned to `mixamorigHead` and exported as `HairEyelashes` (`alphaMode: "MASK"`). |
| `garments[]` | Each garment is a pattern type plus its parameters, in wearing order (innermost first). Lengths are metres. A document without a `trousers` entry has no trousers (files written before trousers existed load as they were). |
| trousers `ease.*` | Extra girth over the body measurement at the waistband, the seat (hip joints), the top of the thigh, the knee, the calf (62 % of the way from ankle to knee) and the ankle (`hem`); between those heights the ease is interpolated. A file without `ease.calf` gets the default 0.09. The leg is then hung straight from the knee and seat (the cloth bridges the knee hollow and the buttock cleft, at most 29 mm from the skin); this shaping is part of the trousers draft and has no switch in the file. |
| `rise` | Top of the waistband: 0 = height of the hip joints, 1 = waist. |
| `waistband`, `crotchDrop` | Height of the waistband, and how far the crotch seam hangs below the body (both at 1.66 m stature; scale with height). |
| `length` | Hem position as a fraction of the inside leg (crotch to ankle joint): 0.95 = full length, 0.3 = shorts. |
| shirt `ease.*` | Extra girth over the body measurement at chest, waist, hip (taken over the trousers when they are worn) and upper arm. |
| `standoff` | Cloth-to-skin distance where the shirt rests on the body (shoulders, collar). |
| `armholeDrop` | How far below the armpit the armhole is cut (at 1.66 m stature; scales with height). |
| `sleeveLength` | Cuff position as a fraction of the upper-arm length. |
| `hem` | Hem height relative to the hip joints, as a fraction of torso length (negative = below). |
| `neck.ease`, `neck.frontDepth`, `neck.backDepth` | Neck opening: ease on the neck width, front and back depth of the cut line below the neck points. |
| `neck.band`, `neck.bandEase` | Neckband (crew-neck rib), a pattern piece of its own sewn to the cut line and lying on the body towards the neck: its width (metres at 1.66 m stature, scales with height; `0` = no band, a raw cut edge) and how much shorter than the body line it is cut (`-0.08` = 8 % shorter, which holds it to the neck). |
| `neck.waves`, `neck.bandWaves` | How many of the longest waves round the neck the cut line and the band's free edge keep (fewer = rounder, more = follows the body more closely). |
| `neck.bandClearance`, `neck.bandSettle` | Rest distance of the band from the skin (never under `minClearance`), and whether its free edge is drawn back to its relaxed place after the clearance passes as far as every pose allows. |
| `rimEvening.*` | Evening of every cut edge (neckband, sleeve hems, bottom hem) along the rim only: `passes` (0 = off; this also turns off the evened neckline), `window` (rim vertices each side that tell curve from tooth), `strength` (share of a tooth removed per pass), `rounds` (evening / clearance rounds), `weightPasses` (the same evening for the rim's skin weights and clearance corrections). |
| `minClearance` | Minimum cloth-to-skin distance enforced over the animation clip. |
| `relaxIterations`, `resolution` | Solver and mesh density settings; part of the document because they change the result. |
| `material` | Optional **opt-in** per-garment surface appearance (`color`: `#rrggbb` sRGB base colour, normalised to lowercase on save; `fabric`: one of `cotton-jersey`, `denim`, `twill`, `wool-knit`, `leather`, `canvas`; `roughness`: `0.1 .. 1`, PBR roughness; `wear`: `0 .. 1`, optional restrained seam/hem fading and gentle patina, default `0` pristine; `pattern`: optional grain-aligned `{ type, color, scale, direction }` where `type` is `solid` \| `stripes` \| `check`, `color` is `#rrggbb` default `#e8e4dc`, `scale` is `0.004 .. 0.4` m default `0.04`, `direction` is `horizontal` \| `vertical` default `horizontal`). Omitting `material` keeps that garment on the legacy untextured welded surface and omits `material` when saved (retaining exact original GLB bytes and geometry). Supplying `material` (including `{}`) opts only that garment in independently. Defaults when opted in: `tee` `#2f6f9f` / `cotton-jersey` / `0.85` / `wear 0` / `solid`, `trousers` `#6a6253` / `twill` / `0.9` / `wear 0` / `solid`. When `fabric` is specified and `roughness` is omitted, `roughness` takes the fabric's preset (`cotton-jersey` 0.85, `denim` 0.88, `twill` 0.9, `wool-knit` 0.94, `leather` 0.42, `canvas` 0.92). Opting in drives seam-split `[0,1]^2` panel UVs (via `renderToWelded` preserving welded positions, normals, skinning and morph deltas) and deterministic pure-JS procedural PBR maps: shared `256x256` `normalMap`/`metallicRoughnessMap` at `3,200 px/m` via `KHR_texture_transform` (with affine-contracted roughness baking above each fabric's base mean up to `1.0`), plus a per-garment `1024x1024` `baseColor` atlas baking analytically box-filtered pattern blending, yarn albedo, physical-scale seams, stitches, fold-edges, hems, seam ambient darkening, and optional wear (no separate `aoMap`). Does not alter welded garment fit or collision geometry. |
| `animation.clip` | Active animation. Defaults to the first listed clip or `walk`. Built-ins are `idle`, `walk` and `run`. |
| `animation.clips` | Optional list of clips to export in order. If absent, only the active clip is exported. Clothing is fitted for the active clip. Check other poses separately. Imported motions are available only after loading the corresponding local files. |
| `derived` | Optional and informative, ignored on load: tape measurements (`heightCm`, `shoulderWidthCm`, `waistCm`, `waistHeightM`, and facial landmark distances `jawWidthMm`, `noseLengthMm`, `eyeSpacingMm`) and the generated 2D pattern (measurements, yoke lengths, panel outlines in metres for `front`, `back`, `sleeveLeft`, `sleeveRight`, `neckband`, seam list, cloth area), and the same for the trousers (`trousersPattern`: girths, heights, inside and outside leg, front and back rise, panel outlines for `frontLeft`, `backLeft`, `frontRight`, `backRight`, `waistband`, seam list, cloth area). |

Unknown fields must be preserved by tools that edit files and ignored by readers.


[Character JSON schema](character.schema.json) covers built-in motion and is checked by `node tests/lite.mjs`. Local motion names are session-specific.

## Versions

* **2** (2026-12-13): the body is the Blender Studio realistic base mesh (female / male blend) instead of the
  MakeHuman hm08 mesh; `body.base` is `blender-studio-realistic`. The sliders keep their names, ranges and
  meaning (gender 0 female .. 1 male, height / shoulders / waist -1 .. 1, the same MakeHuman targets behind
  them), so nothing in the document changes but the version and `body.base`.
* **1**: `body.base` `makehuman-hm08`. Migration to 2: none needed; readers accept version 1 and read its
  sliders as they are (the character is then shown on the new base mesh, so it looks different, but its
  slider values, garments and clip are kept). Saving writes version 2.
