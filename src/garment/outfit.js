// The outfit: every garment of the character, fitted from the inside out.  A garment is given the fitted garments
// that lie under it (`under`), measures over them and stays outside them (see cloth.js clearOverClip).
// To add a garment: write its draft (panels, seams) on top of cloth.js, add it to GARMENTS in wearing order.
import { fitShirt, shirtParams } from './shirt.js';
import { fitTrousers, trousersParams } from './trousers.js';

/** Wearing order, innermost first.  `over` lists the garments each one is worn over. */
export const GARMENTS = [
  { id: 'trousers', type: 'trousers', fit: fitTrousers, params: trousersParams, over: [] },
  { id: 'shirt', type: 'tee', fit: fitShirt, params: shirtParams, over: ['trousers'] },
];

/**
 * @param input           the body, clip poses etc. as for fitShirt (see shirt.js), and
 * @param input.garments  { shirt: params, trousers: params | null }: a garment that is null or missing is not worn
 * @returns { shirt, trousers } fit results (null for a garment not worn)
 */
export function fitOutfit(input) {
  const out = {};
  for (const g of GARMENTS) {
    const params = input.garments ? input.garments[g.id] : null;
    if (!params) { out[g.id] = null; continue; }
    out[g.id] = g.fit({ ...input, params, under: g.over.map((id) => out[id]).filter(Boolean) });
  }
  return out;
}

/** Transferable buffers of a fitOutfit result (for the worker). */
export function outfitBuffers(out) {
  const list = [];
  for (const r of Object.values(out)) if (r) {
    list.push(r.positions.buffer, r.index.buffer, r.uv.buffer, r.skinIndex.buffer, r.skinWeight.buffer);
    if (r.renderIndex) list.push(r.renderIndex.buffer, r.renderToWelded.buffer, r.renderUV.buffer);
    for (const mt of r.morphTargets || []) list.push(mt.position.buffer, mt.normal.buffer);
    for (const grid of r.grids || []) list.push(grid.ids.buffer);
    if (r.renderPart) list.push(r.renderPart.buffer);
  }
  return list;
}
