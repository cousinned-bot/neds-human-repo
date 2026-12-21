# Landmark pins

In the editor, choose **Face**, shape the portrait, then scroll to **Landmark pins**. Raise **Jawline** to 100% and change **Jaw taper**. The local jaw stays at the captured shape while the surrounding face takes the edit. At 50% the target is halfway between the captured and requested shapes. The triangle smoothing pass can adjust this blend.

Each pin remembers the face from the moment its strength first rises above zero. Set it to 0% to release it and raise it again to capture a new shape. **Pin all** sets the four strengths to 100% while preserving existing targets. **Release all** keeps your sculpt edits. **Reset face** clears the entire portrait.

Pins protect the outer eye corners, nose bridge and tip, mouth corners and sides of the jaw. They follow the rest mesh through body slider changes and move with the animated head. Body proportions, skin color, reference pigment and material weathering remain editable. The rig has no independent facial expression controls.

When adjacent pins capture very different reference depths, holding both at full strength can fold the skin between them. In that case, the solver allows the holds to move enough to smooth the transition.

## Saved settings

**Save JSON** stores strengths between 0 and 1 in `body.portrait.pins`. An optional `body.portrait.pinRest` stores the captured sculpt controls for each active pin. A capture made with a likeness can include the depth grid, so the saved character can retain reference geometry after replacing a likeness. Releasing the pin removes its capture. The exported GLB contains the resulting skinned shape.

To protect the unsculpted base shape, omit `pinRest`. For example, the following portrait applies facial planes while preserving the base mouth and partially protecting the jaw.

```json
{
  "carve": 0.84,
  "pins": { "mouth": 1, "jaw": 0.65 }
}
```

For a programmatic edit, capture the current sculpt first.

```js
import { adjustPins } from './src/portrait.js';
app.setPortrait(adjustPins(app.state.portrait, { nose: 1, eyes: 0.7 }));
app.setPortrait({ cheek: 0.8, bridge: 0.65 });
```

## Checks

Run `node tests/portrait-pins.mjs`. It exercises nine body shapes, weighted edits on both sides of the face, saturated opposing reference depths, pin recapture, JSON round trips and invalid inputs. It checks projected triangle area, protected openings, neck, skin weights, skeleton and retargeted motion. The motion test samples three times in each available clip. These checks cover the sampled geometry and tracks. They do not establish collision-free expression animation or guarantee a likeness match.
