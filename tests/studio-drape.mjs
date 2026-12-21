// Test in plate units without loading any art or moving the wearer.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {normWeights,at,Surface,surface,solid} from '../src/studio/geom.mjs';
import {fitRim} from '../tools/studio/edges.mjs';
import {drape,torso,wardrobe} from '../tools/studio/tailoring.mjs';
import {rollNeck,pile} from '../tools/studio/fleece.mjs';
import {bone,rig} from '../tools/studio/rig.mjs';

const front={get:()=>[149,124,99],mean:()=>124,cloth:()=>0,inside:()=>true};
const files=['03-felix','04-kofi','05-elin','06-saran','07-ivo','10-vega'];
let counts=0,discarded=0,coats=0,insets=0;
for(const id of files){
  const p=JSON.parse(readFileSync(new URL('../examples/ten/'+id+'.json',import.meta.url)));
  const before=structuredClone(p),r=rig(p),bind=structuredClone(r.ibm);
  const ctx={profile:p,front,parts:[],patterns:[],rig:r};
  wardrobe(ctx);
  assert.deepEqual(bind,r.ibm);
  assert.deepEqual(before,p);
  const hip=p.j.hip[1],step=p.j.knee[1]-hip;
  for(const {layer,M,n,angles} of ctx.patterns){
    if(layer.pile){
      const sample=[55,261,-14];
      const {pile:spec}=layer;
      assert.deepEqual(rollNeck(spec,0,spec.end,.5,-.866,sample),sample);
      assert.deepEqual(rollNeck(spec,0,spec.start,0,1,sample),sample);
      // The rear join is a single continuous strip, including its albedo.
      const a=pile(spec,0,185,-99,-1,-1e-11,[130,130,130],0);
      const b=pile(spec,0,185,-99,-1, 1e-11,[130,130,130],0);
      assert.ok(a.flat().every((x,i)=>Number.isFinite(x)&&Math.abs(x-b.flat()[i])<1e-5));
    }
    if(layer.binding?.inset){
      const under=ctx.parts.find(q=>q.name===layer.name+' inset');
      for(let j=0;j<=n;j++){
        assert.deepEqual(under.p[j],M.p[j]);
        assert.deepEqual(under.w[j],M.w[j]);
      }
      insets++;
    }
    if(!['coat','skirt'].includes(layer.shape))continue;
    coats++;
    const atHip=(x,y,z)=>drape(p,layer,p.center+x,y,z);
    assert.deepEqual(atHip(22,p.j.neck,36),torso(p,p.j.neck));
    const frontKnee=normWeights(atHip(60,hip+step,110)),backKnee=normWeights(atHip(60,hip+step,-110));
    const shin=values=>values.reduce((a,[b,w])=>a+(b==='LeftLeg'||b==='RightLeg'?w:0),0);
    assert.ok(shin(frontKnee)>shin(backKnee));
    const start=hip-.86*step,stop=hip+1.91*step;
    for(let y=start;y<=stop;y+=step/50){
      const [offset,r,f,b]=at(layer.knots,y);
      for(const z of [-b,0,f]){
        let prev;
        for(let i=-20;i<=20;i++){
          const raw=atHip(offset+r*i/20,y,z),w=normWeights(raw,bone);
          assert.ok(w.every(([j,v])=>v>0&&v<=1&&Number.isInteger(j)));
          assert.ok(Math.abs(w.reduce((a,[,v])=>a+v,0)-1)<1e-7);
          assert.ok(w.length<=4);
          const total=new Map(w);
          if(prev)for(const [j,v] of w)assert.ok(Math.abs(v-(prev.get(j)??0))<.143);
          prev=total;
          if(raw.length>w.length)discarded++;
          counts++;
        }
      }
    }
    for(let i=0;i<angles.length;i++){
      if(Math.abs(angles[i][1]-angles[i][0]-Math.PI*2)>1e-6)continue;
      const a=i*(n+1);
      assert.deepEqual(M.w[a],M.w[a+n]);
    }
  }
}
assert.equal(coats,7);
assert.equal(insets,1);
assert.equal(discarded,0);

// Fit against two skin layers to verify the throat wins over a nearby jaw.
{
  const ctx={parts:[]},n=48,m=4,angles=[[0,2*Math.PI]];
  const cylinder=(name,r,bone,y0=90)=>{
    const M=new Surface(ctx,name);
    surface(M,n,m,(u,v)=>({p:[500+r*Math.sin(2*Math.PI*u),y0+v*85,r*Math.cos(2*Math.PI*u)],w:solid(bone)}),{seam:true});
    return M;
  };
  const throat=cylinder('Throat',44,'Neck');
  cylinder('Face',58,'Head');
  const M=cylinder('Test',56,'Spine2',102);
  const ring=structuredClone(throat.p);
  const rows=Array.from({length:m+1},(_,i)=>({x:500,y:102+85*i/m}));
  fitRim(ctx,{layer:{binding:{fit:[3,50]}},M,rows,n,m,angles});
  assert.deepEqual(throat.p,ring);
  for(let j=0;j<=n;j++){
    const [x,,z]=M.p[j];
    assert.ok(Math.abs(Math.hypot(x-500,z)-47)<.12);
    assert.deepEqual(M.w[j],solid('Neck'));
    assert.deepEqual(M.w[m*(n+1)+j],solid('Spine2'));
  }
  assert.deepEqual(M.p[0],M.p[n]);
}
console.log('drape',coats,'panels,',counts,'samples, no weight discarded');
