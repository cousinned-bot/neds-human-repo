// Runs the garment fits (the whole outfit, inside out) off the main thread so the walk keeps playing while the
// garment is regenerated.
import { fitOutfit, outfitBuffers } from './outfit.js';

self.onmessage = (ev) => {
  const { id, input } = ev.data;
  try {
    const r = fitOutfit(input);
    self.postMessage({ id, ok: true, result: r }, outfitBuffers(r));
  } catch (err) {
    self.postMessage({ id, ok: false, error: String(err && err.stack || err) });
  }
};
