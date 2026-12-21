# Neds Human Repo · Across eras

The comparison film shows ten reference images above two rendered models. Meshy is below left and the studio build is below right. Both use the same lighting and camera settings. The editor and the custom studio recipes share body data and rigging.

## Rebuild the models

Use Node 24 or later. The recipes are included as examples. The exact reference PNGs, supplementary views, and original Meshy meshes used for the film are not included. To run the pipeline with your own images, tailor the landmarks and garment sections to your figures. The path names below are examples. Always choose fresh output folders.

```sh
node tools/ten.mjs ../Across-Eras-Inputs/Reference ../studio --turnarounds ../Across-Eras-Inputs/Turnarounds
```

A recipe in `examples/ten` specifies proportions, face landmarks, garment sections, colours, materials and accessories. The generator reads the editor body and motion assets. It builds a rigged GLB for each person, with 52 joints and three built-in cycles, and writes a manifest with SHA-256 digests.

Use `--ids 02-amos,08-nyx` for a subset or `--clips idle,walk` for a smaller export. For your own set pass `--profiles ../my-recipes` with a cast.json, matching character files and, if used, turnaround registrations. Use the same option on downstream tools. The existing recipes expect 1024 by 1536 front images and square 1254 by 1254 turnaround studies. New inputs need new landmarks and tailoring.

## Compare and film

For the optional rendering tools, run `npm ci --ignore-scripts` and set CC_CHROME to a Chrome or Chromium executable. Supply comparison GLBs in `../meshy` named by ID, such as `01-mira.glb`. For film output set FFMPEG and FFPROBE to the executable paths if absent from PATH. The encoder uses libx264.

```sh
node tools/proof.mjs ../studio ../proof-studio --repeat
node tools/proof.mjs ../meshy ../proof-meshy --repeat
node tools/faces.mjs ../Across-Eras-Inputs/Reference ../proof-studio ../proof-meshy ../faces
node tools/critique.mjs ../Across-Eras-Inputs/Reference ../proof-meshy ../proof-studio ../scores
node tools/likeness.mjs ../Across-Eras-Inputs/Reference ../proof-meshy ../proof-studio ../likeness
node tools/gallery.mjs ../Across-Eras-Inputs/Reference ../studio ../meshy ../viewer --edition "Across eras"
node tools/film.mjs ../Across-Eras-Inputs/Reference ../meshy ../studio ../movie --native
node tools/actions.mjs ../studio ../motion --steps 11 --angles 34,131 --tile 214 --contact
```

The film includes one twelve-second chapter per character, a full rotation and a closer portrait. The complete MP4 has 3,600 frames at 30 fps, 1440 by 1920. The player can also open a single chapter. Add `--preview` for stills only. Omit `--native` to request the slower software renderer. Keep the offline viewer files together. An optional `--before ../first-build` on the gallery includes the first iteration and synchronized playback of the two local rigs.

## Reading the comparison

Meshy 7.5 received one front view. The studio characters used manually tuned landmarks and clothing, additional side and back studies, and multiple revisions. They go beyond the ordinary editor presets. Neither the comparison nor the three demo motions establish collision-free clothing across poses.
