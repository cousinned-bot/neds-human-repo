// The groom is built from the fitted portrait, then follows the same rig.
import { scalp,cap } from './scalp.mjs';
import { kit } from './locks.mjs';
import { coils } from './curls.mjs';
import { beard } from './beard.mjs';
import { undercut } from './undercut.mjs';
import { braids } from './braid.mjs';
import { knot,bob } from './sweep.mjs';
import { wave,parted } from './comb.mjs';

export function groom(ctx){
  const {hair}=ctx.profile;
  if(ctx.profile.beard)beard(ctx);
  if(!hair||hair.style==='bald')return;
  const base=scalp(ctx);
  cap(ctx,base);
  const g=kit(ctx,base);
  if(['afro','coil','friar'].includes(hair.style))return coils(g);
  if(hair.style==='pink')return undercut(g);
  if(hair.style==='wave')return wave(g);
  if(hair.style!=='bob')parted(g);
  if(hair.style==='bun')knot(g);
  if(hair.style==='bob')bob(g);
  if(['twin','braid'].includes(hair.style))braids(g);
}
