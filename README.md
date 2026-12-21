# Neds Human Repo

[**Open the live editor**](https://cousinned-bot.github.io/neds-human-repo/) · [Portrait tools](https://cousinned-bot.github.io/neds-human-repo/performance.html) · [Character format](docs/FORMAT.md) · [Studio workflow](docs/ACROSS-ERAS.md)

Build a rigged human in Three.js, change their proportions while they move, and export an animated GLB. The demo runs in your browser with WebGL 2. It needs no account, model API or server-side generation.

[![The editor showing a walking character and the body and face sliders](docs/editor.png)](https://cousinned-bot.github.io/neds-human-repo/)

## Try it

1. Drag to orbit and scroll or pinch to zoom. Switch between **idle**, **walk** and **run**.
2. Change height, shoulders or waist. Watch the shirt and trousers refit. Open **Shirt diagnostics** to check clearance.
3. Choose **Face** and try **Weathered preset**, a different hairstyle or a beard. **Fit a front photo** uses five points you mark on a local image.
4. Use **Save JSON** to keep editing or **Export GLB** for the 52-joint model with the selected motion. If you use a photo, your saved files can contain its face texture.

The browser processes imported files locally. For other motions, use **Import FBX or GLB** with a trusted Mixamo-style humanoid file. Try a standard Mixamo FBX downloaded without skin, or a skinned GLB with inverse bind matrices and linear tracks. A saved JSON records local clip names. Reimport the same motion before loading that character in a new session. You are responsible for rights to imported files and exports.

## Ten characters across three eras

These frames compare the studio workflow with Meshy 7.5. The top row contains the reference image and a detail. The lower panels use matched camera angles and lighting.

| Amos · portrait | Vega · full figure |
| --- | --- |
| ![Amos portrait comparison](docs/amos.jpg) | ![Vega full figure comparison](docs/vega.jpg) |

Meshy received one front image per person. The studio builds used additional side and back studies, hand-placed landmarks, tailored clothing and multiple revisions. The demo shares their body and rigging code. Its standard clothing options are a shirt and trousers. The custom outfits shown here use the [ten recipes](examples/ten) and [studio tools](docs/ACROSS-ERAS.md). The original study images and meshes are separate.

## From pictures to a character, run by an agent

[![Isla: reference pictures above, the rigged model below](docs/isla.jpg)](AGENTS.md)

One command reads a front picture and a turnaround, measures the figure, drafts the recipe, builds the GLB and scores its outline and face against the pictures. You or a coding agent only write a short brief. [AGENTS.md](AGENTS.md) explains the loop.

```sh
npm ci --ignore-scripts
node tools/create.mjs examples/briefs/11-isla.json ../isla
```

## Run locally

Install Git and Node.js 24 or later. No package install is needed for the editor.

```sh
git clone https://github.com/cousinned-bot/neds-human-repo.git
cd neds-human-repo
node tools/serve.mjs
```

Open [localhost on port 8460](http://127.0.0.1:8460/). To choose another port use `node tools/serve.mjs --port 9000`.

## Development

- `node tests/lite.mjs` runs the offline geometry, rig, hairstyle, clothing and schema checks.
- Run `npm ci --ignore-scripts` and then `node tests/lite.mjs --browser` for the browser tests. Use Chrome or Chromium and set `CC_CHROME` if needed.
- Read about [facial sculpting](docs/PORTRAIT.md), [landmarks](docs/portrait-pins.md) and [expression and hair tools](docs/portrait-performance.md).

**Limitations.** The procedural cycles are in-place previews. Some body and motion combinations can still clip, particularly at the sleeves and hips. Experimental live contact corrections run in Three.js and are not baked into the exported GLB. Motion import expects a compatible skeleton. Results vary by rig.

## License

[MIT](LICENSE) for the project code, with separate terms for bundled libraries, CC0 body data and demonstration images. See [asset credits](docs/ASSETS.md). No Mixamo motion files or Meshy models are bundled.
