// Lower-body contact checks for the posed, re-imported GLB. Select triangles
// by rest height once. No particular test animation is assumed.
import {crossings,crossingMM} from './crossings.mjs';

export function monitor(rest,profile){
  const scale=profile.height/(profile.sole-profile.top);
  const y0=profile.j.hip[1],top=(profile.sole-y0+70)*scale;
  const byName=new Map();
  for(const r of rest){
    const key=r.mesh.userData?.name??r.mesh.name;
    const name=key.replaceAll('_',' ');
    if(!byName.has(name))byName.set(name,[]);
    byName.get(name).push(r);
  }
  const expected=name=>{
    const rows=byName.get(name);
    if(!rows?.length)throw Error('Cannot check missing '+name);
    return rows;
  };
  const inner=profile.layers.filter(l=>l.shape==='leg'||l.shape==='shoe')
    .flatMap(l=>['Left','Right'].flatMap(s=>expected(l.name+' '+s)));
  const build=(r,keep)=>{
    const tree=crossings(r.A,r.mesh.geometry.index.array,keep);
    return {tree,update:()=>tree.update(r.posed)};
  };
  const outer=profile.layers.filter(l=>l.shape==='coat'||l.shape==='skirt');
  if(!outer.length)return ()=>null;
  const hands=expected('Hands').map(r=>build(r));
  const set=outer.map(layer=>{
    const start=(profile.sole-y0-33)*scale;
    const hem=(profile.sole-layer.knots.at(-1)[0]+32)*scale;
    const band=(_,y)=>y<start&&y>hem;
    const legs=inner.map(r=>build(r,band)).filter(s=>s.tree.count);
    const shell=expected(layer.name).map(r=>build(r,(_,y)=>y<top));
    if(!legs.length||!shell.some(m=>m.tree.count))throw Error('Empty region on '+layer.name);
    return {shell,legs,name:layer.name};
  });
  const sum=(a,b)=>a.reduce((q,l)=>q+b.reduce((v,r)=>v+crossingMM(l.tree,r.tree),0),0);
  return ()=>{
    const out={};
    for(const h of hands)h.update();
    for(const {name,legs,shell} of set){
      for(const l of legs)l.update();
      for(const m of shell)m.update();
      out[name]={legs:sum(legs,shell),hands:sum(hands,shell)};
    }
    return out;
  };
}
