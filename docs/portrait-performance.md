# Portrait performance in Fit Studio

Run `node tools/serve.mjs` and open `/performance.html` on the local server. The [hosted portrait editor](https://cousinned-bot.github.io/neds-human-repo/performance.html) also runs in a browser.

1. Choose **Smile**, scrub **Time**, and click **Play face**. Use the existing motion picker to combine a separate body action. **Neutral** detaches the preview morphs.
2. Click **Sample hair** to run the current hairstyle through the curve reader, or load your own JSON. The sample keeps the original underlay by default. Toggle it off to inspect the new ribbons alone.
3. Click **Save performance GLB**. This includes the visible groom, the editor's selected body actions and the selected expression as a separate clip. Use a Three.js AnimationMixer to play one body clip and one face clip simultaneously. The normal character JSON contains the underlying editor state only. Keep the source files for later edits.

## Mesh2Hair

The [original post](https://www.reddit.com/r/TopologyAI/comments/1ym9kg3/mesh2hair_turns_the_baked_hair_on_ai_3d/) describes [Mesh2Hair](https://github.com/vibegameengine/mesh-2-hair). Extract hair from a prepared mesh upstream, then export [v3 curves JSON](https://github.com/vibegameengine/mesh-2-hair/blob/c60789fc63832fad98aeb936698229a21e87273e/packages/plugin-mesh2hair/src/mesh2hair/serializers.ts). This integration consumes the curves locally. It does not segment a raw character, import the source scalp or run strand physics.

- Choose **Crown** for an approximate full scalp fit. **Aligned** assumes the same rest coordinates as the current body. For a different body, a cropped cut or facial hair, choose **Eye anchors**, enter the two source eye centres in increasing X order after conversion to Y-up metres, and click **Refit**. Orient the source facing positive Z first. Translation and scale do not fix rotation.
- Inspect the root count and largest adjustment from the front, side and back. The fitter limits searches to 44 mm and rejects a fit if over 35% of sampled roots fail. Remaining accepted cards bind to the head. Facial roots follow local expression deltas. The body remains unchanged.
- Scalp, moustache, beard, stubble and eyebrows share a budget. Simulation copies are skipped. Crowd, Standard and Close cap at 144, 480 and 1,200 cards with 4, 7 and 10 segments. Choose manually. The reader accepts JSON up to 128 MiB. Split large grooms upstream.

## Facial animation

The [Astra study](https://www.reddit.com/r/TopologyAI/comments/1yncxyx/exploring_character_creation_with_astra_63/) led to [Thrum face assets](https://github.com/ryannel/thrum-characters/blob/main/docs/faces.md). Use **Load Thrum GLB** with a self-contained GLB up to 256 MiB. The reader selects the most complete named ARKit weight track in each animation, with priority given to Face on ties. It reads embedded, tightly packed float32 SCALAR timelines and weights with LINEAR or STEP sampling. Sparse and compressed accessors, cubic splines and unnamed targets are unsupported.

The editor creates its own 52 relative morphs in the current eye frame. Skin normals use the welded surface. Brows, lashes and facial ribbons follow the corresponding movement. These are procedural approximations. There is no tongue mesh, dedicated oral cavity or actor-specific corrective sculpt. Inspect strong expressions before use. No source rig, texture, animation code or cloud service is needed.
