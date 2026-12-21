export const GLB_MESHES = { body: 'Body', trousers: 'Trousers', shirt: 'Shirt' };
export const OPTIONAL_CHARACTER_MESHES = ['Shirt', 'Trousers', 'Hair', 'Beard', 'HairEyebrows', 'HairEyelashes'];

/** Returns every skinned mesh expected inside the exported GLB for a normalised character document. */
export function expectedGlbMeshes(built) {
  const meshes = ['Body'];
  for (const g of built.garments || []) {
    if (g.type === 'trousers') meshes.push('Trousers');
    else if (g.type === 'tee') meshes.push('Shirt');
  }
  if (built.hair) meshes.push('Hair');
  if (built.beard) meshes.push('Beard');
  if (built.eyebrows) meshes.push('HairEyebrows');
  if (built.eyelashes) meshes.push('HairEyelashes');
  return meshes;
}
