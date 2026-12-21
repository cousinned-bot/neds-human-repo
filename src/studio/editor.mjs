// Apply the same groom guides as the plate builder to any slider head.
// The authoring frame has positive Y down. Map only the head triangles into it,
// then return one fully skinned indexed primitive in editor units.
import { groom } from './groom.mjs';
import { clamp } from './geom.mjs';

const presets={
  'crown-bun':    ['bun', [57,64,104,150,180,185], 8,9],
  'side-wave':    ['wave',[50,51,78,98,152,175,186], 15,14],
  'tight-coils':  ['coil',[64,64,83,118,158,179,185], 8,7],
  'curly-high-top':['afro',[64,68,90,118,155,173,179], 14,23],
  'swept-fringe': ['pink',[65,62,71,111,143,172,174], 3,5],
  'jaw-wave':     ['bob', [59,69,109,165,185,196,201], 10,12],
  'receding-curls':['friar',[19,23,55,117,157,183,189], 9,7]
};
export const STUDIO_STYLES=Object.keys(presets);

export function studioHair(P,triangles,params,lm){
  const {mx,my,mz,hb,crownH,headDepth,maxSideX,ipd}=lm;
  const [style,rim,pad,lift]=presets[params.style];
  const len=params.length-.5, vol=params.volume-.5;
  const eye=120, unit=crownH/93, center=mz-.431*headDepth;
  const half=clamp(maxSideX/unit*.93,57,84);
  const face=[0,eye,ipd/unit,157,179,style==='bob'?199+42*len:214,half,0];
  const line=rim.map((y,i)=>y+len*(9+26*i/(rim.length-1)));
  const hair={style,line,start:27-lift*(1+vol*1.08)-4*len,span:half+16+(style==='bob'?vol*13:0),
    extra:pad*(1+vol*1.09),volume:vol,length:len,
    tone:style==='pink'?[97,97,97]:[192,192,192],dye:[242,242,242]};
  const head={p:[],faces:[]},ids=new Map();
  for(const i of triangles){
    if(!ids.has(i)){
      ids.set(i,head.p.length);
      head.p.push([(P[3*i]-mx)/unit,eye+(my-P[3*i+1])/unit,(P[3*i+2]-center)/unit]);
    }
    head.faces.push(ids.get(i));
  }
  const ctx={profile:{id:'41',face,hair},parts:[],head:[head]};
  groom(ctx);
  const nv=ctx.parts.reduce((s,m)=>s+m.p.length,0);
  const ni=ctx.parts.reduce((s,m)=>s+m.faces.length,0);
  const positions=new Float32Array(3*nv),normals=new Float32Array(3*nv);
  const colors=new Float32Array(3*nv),uv=new Float32Array(2*nv);
  const skinIndex=new Uint16Array(4*nv),skinWeight=new Float32Array(4*nv);
  const rootMask=new Uint8Array(nv),index=new Uint32Array(ni);
  let a=0,b=0;
  for(const m of ctx.parts){
    m.normals();
    for(const id of m.faces)index[b++]=a+id;
    for(let i=0;i<m.p.length;i++,a++){
      const [x,y,z]=m.p[i], [nx,ny,nz]=m.n[i], [u,v]=m.uv[i];
      positions.set([mx+x*unit,my+(eye-y)*unit,center+z*unit],3*a);
      normals.set([nx,-ny,nz],3*a);
      // Use the opaque combed portion of the existing cap material.
      uv.set([m===ctx.parts[0]?u:u*.08,.08+.72*v],a*2);
      const intensity=(m.tint[i][0]/174)**1.75;
      colors.fill(intensity,a*3,a*3+3);
      skinIndex[4*a]=hb;skinWeight[4*a]=1;
      if(m===ctx.parts[0]&&v>.92)rootMask[a]=1;
    }
  }
  const cap=ctx.parts[0];
  return {params,positions,normals,uv,colors,index,skinIndex,skinWeight,rootMask,
    groups:[{start:0,count:ni,materialIndex:0}],_basePositions:positions.slice(),
    _capVertCount:cap.p.length,_capTriCount:cap.faces.length/3,_strandBind:null,
    _backHint:new Uint8Array(nv),_meta:lm,
    stats:{vertices:nv,triangles:ni/3,capVertices:cap.p.length,strandVertices:nv-cap.p.length,ms:0}};
}
