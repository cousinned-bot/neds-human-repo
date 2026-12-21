# Portrait and shoulder workflow

See [landmark pins](portrait-pins.md) for preserving facial features while sculpting. Open **Shirt diagnostics** in the editor to inspect animated shoulders.

## Edit a character

Start the editor from this checkout with `node tools/serve.mjs` and open the local address it prints. Select **Face** and try **Weathered preset**. **Facial planes** shapes the orbital ridge, cheek shelf and hollow, nasal tip, jaw and chin together. Local sliders adjust the brow, cheekbones, hollows, bridge, chin, jaw taper and breadth, nostril width, nose projection and mouth width. Weathering controls crease depth, pigment and shine. **Load likeness** takes a portrait profile made below. Reference strength blends the captured surface and color. A separate group controls hairstyle, hair color, length, volume, eye color, skin color and roughness.

**Eye opening** rotates the eyelids over each globe. **Outer eye tilt** raises or lowers the outer corners. Try small adjustments first, especially on a squint. Both controls work with the eye pin, keep eyeball positions and the skeleton fixed and save with the face. They change the resting sculpt.

## Facial hair

Select **Facial hair** and choose stubble, moustache, trimmed, full or long. The length slider changes the cut within that style. Silver varies the light strands. The beard colour is independent of scalp hair and brows. The roots follow the morphed jaw and upper lip. The tips of the longer styles blend toward the neck and upper back.

The beard is a separate skinned mesh in the GLB. It adds no bones and leaves the skin and rest pose unchanged. Check a long beard against a high collar when the head turns. No live collision solver runs on these fibres. The photo tool can still capture facial-hair pigment. A clean-shaven source makes it easier to switch styles.

## Fit a front photograph

Choose **Fit a front photo**. Use a well lit, nearly straight-on head with both eyes and a closed mouth visible. PNG, WebP and JPEG files stay on your machine. The photograph can include the entire body. Zoom in until both eyes are easy to mark. Scroll to zoom and drag to pan.

Click each pupil in image order, left then right, followed by the base of the nose, the middle of the lip seam and the bottom of the chin. Use **Undo point** if a mark is misplaced. Turn off **Match skin tone** to retain the current body color. Click **Apply likeness** and inspect the face from an angle. At full reference strength the brow and lash tint follows the dark area over both eyes. You can dye the hair separately. Reduce reference strength to blend the brows back toward the hair color. The chin and nose sliders still control depth. A side view cannot be recovered exactly from this one photograph.

The **Reference strength** slider blends the aligned facial pigment and eyelid shading. The photo profile stores just a bounded skin map, its name and the format identifier `cc-photo/v1`. All vertices, joints and body sliders are preserved. Light, make-up, facial hair, shadows and occlusions in the photograph can all transfer into the texture. Choose an unobstructed view for best results. Matching the skin tone sets the body skin color independently of reference strength.

For a 3D source use **Load likeness** with the existing `cc-head/v1` workflow below. Both profile formats use the same editor, rig and GLB export.

**Save JSON** embeds the optional profile under `body.portrait` in the existing version 2 document. Treat that file as derived reference data. **Load JSON** restores the editable body, portrait and ordinary creator outfit. **Reset face** clears sculpt controls and the reference. The separate hair, skin and eye choices are retained. Existing character documents without portrait settings keep their previous defaults.

**Export GLB** carries the mesh, skeleton and material maps into Three.js. Use the JSON to keep editing the sliders. The worked example has a separate generator for its custom costume, stance and eyes.

## Bring the Blender portrait treatment to a rig

The starting point was the independent Spiral Apothecary Blender study and its portrait, hair, material and apron generators. The creator evaluates their forms and growth paths on its own geometry. It needs no Blender file at runtime.

- Set `body.portrait.carve` from 0 to 1. An omitted or zero value adds no sculpt. The preset uses 0.84 and weathering of 0.76. Start lower when adding a pronounced reference. Both the base body and the subdivided study use `sculptSurface` to limit displacement gradients and loss of triangle area. Eye and mouth openings stay pinned.
- Choose **Swept back** for a scalp fitted to the current head. Fifty guides distribute broad locks, individual strokes, shorter hairs at the hairline and cool strands at the temples. In the editor each card follows four points on the cap. The cap and cards follow the head joint. The study uses the same paths for denser geometry and reprojects the paths onto its own crown. Existing swept-back characters inherit the new hairstyle.
- The portable maps combine skin tone, fine grain, pore and crease relief, and varying roughness. Weathering adds a subtle beard shadow as the body blend approaches its male endpoint. The Three.js shader also adds skin lighting effects. The GLB uses the baked textures and standard materials. Blender's Cycles subsurface scattering and curve renderer are approximated.
- The custom study adds model-specific eyelids, luminous irises, brow hairs and stubble. Colour, relief and roughness vary independently on the waxed apron, leather, hair and tarnished metal. The custom outfit and its high-density fibres stay in the example generator. The general editor continues to use its own clothing patterns and fabric presets.
