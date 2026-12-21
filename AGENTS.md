# Making a character

One command turns pictures and a short brief into a rigged GLB with idle, walk and run.

```sh
npm ci --ignore-scripts
node tools/create.mjs examples/briefs/11-isla.json ../isla      # about 25 seconds
```

It needs Node 24 or later and Chrome or Chromium (`CC_CHROME` if it is not found). Output folders must be new, so use `../isla-2` for the next round. Nothing is uploaded.

## The loop

1. **Get two pictures.** PNG, JPEG or WebP, any size, plain white background.
   - *Front:* full figure, A-pose, daylight between arms and body and between the legs, feet flat, neutral face, even light.
   - *Turnaround:* the same person and clothes twice, back view and strict side view, side by side. Separate `back` and `side` files also work. Ask for both feet side by side in the side view. Give the front picture to the image model as the reference.
2. **Plan.** Write a brief with `"layers": []` and run it. This takes a few seconds and builds nothing.
3. **Look at `review/`.** Every sheet has rulers in brief coordinates.
   - `face.jpg`: do the lines sit on pupils, nose base, lip line and chin?
   - `front.jpg`: read off where each garment starts and stops, and the button, pocket and seam positions.
   - `sheet.jpg`: does each dashed row meet the same place on back and side?
4. **Add the garments** with `from` and `to` rows, inner layers first. Run again. Now it builds.
5. **Look at `review/board.jpg`** and the single views in `proof/`. The command prints an outline match, a face match and the largest differences with their rows. Fix the brief, never the generated files.
6. **Stop** when the views look right. Outline matches near .96 and a face match above .8 are good. The scores cannot see torn seams or a colour in the wrong place, so always look at front, back, side and bust.

## The brief

Coordinates are pixels on the normalised front plate, 1024 by 1536, x to the right and y down. [examples/briefs/11-isla.json](examples/briefs/11-isla.json) uses most fields. Unknown fields are rejected by name.

| Field | Meaning |
| --- | --- |
| `id` `name` `era` `role` | `id` looks like `11-isla` |
| `height` `gender` | metres, and `female` or `male` for the base body |
| `images` | `front` with `turnaround`, or with `back` and `side`. Paths are relative to the brief |
| `background` | `{paper, shadow, tint}` thresholds if the cut-out is wrong |
| `face` | correct any of `cx eye gap nose mouth chin half`. The rest stays measured |
| `rows` | `[front row, back row, side row]` for matching places, `null` where unknown. Hems and cuffs are the best choice |
| `near` | `[side row, left x, right x]` outline of the near leg on `sheet.jpg`, when the far leg shows beside it |
| `joints` | correct `neck shoulder elbow wrist fingers hip knee ankle`. x is the distance from the centre line |
| `hair` | `style` is `bun bob wave afro coil twin braid pink friar bald`. `tone` is RGB. `line` holds seven hairline rows from forehead to nape. `knot` is `[size, drop]` of a bun |
| `skin` `iris` | RGB. Skin is sampled if left out |
| `shape` `sculpt` | body and face sliders, such as `age` |
| `layers` | garments, see below |
| `details` | lapels, buttons, pockets, straps. Same format as the [ten recipes](examples/ten) |
| `tune` | merged over the finished recipe. `tune.layers.<name>` reaches one layer, `tune.turnaround` the registration |

### Layers

`shape` is `body coat skirt arm leg shoe`. Each needs `name`, `from` and `to`. At least one `arm`, `leg` and `shoe` is required.

Width and depth are measured. Override them with a number or with `[[row, value], ...]` for `r` (half width), `front`, `back` and `shift`. Outside the given rows the measurement stands. `ease` adds a few pixels all round. Every other key goes to the garment builder: `fold rough neckline notch binding under inside profileOcclusions repair`, and so on.

## What usually goes wrong

| You see | Change |
| --- | --- |
| Face lines beside the features | `face` |
| Collar swallows the chin | start the layer lower at the front with `neckline`, set `front` for the first rows |
| Coat open at the chest | `"notch": "v"` with `neckline`, and run the shirt layer down behind it |
| Shirt colour printed on the coat collar | `profileOcclusions: [[row, row, 0]]` for the side view, `repair` for the front view |
| Hand colour printed on the trousers | `profileOcclusions` on the trousers over those rows |
| Bright strip under a coat hem | `under` set to the hem row and `inside` to the dark cloth colour |
| Cuffs or hems split between front and side | add their rows to `rows` |
| Boots twice as deep, torn at the ankle | `near` |
| Clothes brighter than the picture | `tune.exposure`, about .84 |
| Detached or short hands | `joints.wrist` and `joints.fingers` |

## Changing the code

`tools/studio/intake.mjs` cleans the pictures, `measure.mjs` finds landmarks, `draft.mjs` writes the recipe, `review.mjs` draws the sheets and `outline.mjs` scores. The recipe then goes through the same `tools/ten.mjs` and `tools/proof.mjs` as the ten examples. Run `node tests/lite.mjs` after every change and add `--browser` before you finish.
