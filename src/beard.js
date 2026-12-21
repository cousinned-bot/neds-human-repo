// The editable head and the authored portraits use the same jaw mask,
// individual tapered hairs and (for longer styles) weighted chin volume.
// Work on a separate copy in head coordinates. Never displace the wearer's skin.
import {eyesOf} from './portrait.js';
import {normHex} from './appearance.js';
import {beard,growth} from './studio/beard.mjs';
import {Surface,abs,add,clamp,fade,gauss,lerp,max,min,normWeights,scale,sin,tone} from './studio/geom.mjs';

export const BEARD_STYLES=['stubble','moustache','trimmed','full','long'];
export const BEARD_DEFAULTS={style:'trimmed',length:.52,gray:.08,color:'#35251e'};
export function beardParams(raw){
  if(!raw||raw.style==='none')return null;
  const number=k=>Number.isFinite(raw[k])?clamp(raw[k]):BEARD_DEFAULTS[k];
  return {style:BEARD_STYLES.includes(raw.style)?raw.style:BEARD_DEFAULTS.style,
    length:number('length'),gray:number('gray'),color:normHex(raw.color,BEARD_DEFAULTS.color)};
}

function coat(ctx,M){
  const {profile:p}=ctx,b=p.beard;
  const cover=new Surface(ctx,'Facial hair roots','hair');
  const ids=new Map();
  const bias=b.style==='stubble'?.35:b.style==='moustache'?.7:.64+min(b.length,28)*.042;
  const root=i=>{
    let value=ids.get(i);
    if(value)return value;
    const P=M.p[i],N=M.n[i];
    const [s,j]=growth(p,...P),f=max(s,j)*fade(-.27,.04,N[2])*fade(-.67,-.34,N[1]);
    const dist=.13+bias*f;
    const opacity=b.style==='stubble'?.45+.04*b.length:.91;
    const feather=opacity*fade(.032,.98,f)**.66;
    const grey=clamp(b.gray*(.57+gauss((abs(P[0])-19)/14))*(s>j?.42:.94));
    const fiber=sin(P[0]*1.31+P[1]*.18)+.76*sin(1.87*P[1]+P[2]);
    const color=tone(lerp(b.color,b.silver,grey*.76),1.08+.128*fiber);
    const u=.5+Math.atan2(P[0],P[2])/4.8;
    value={p:add(P,scale(N,dist)),color,f,feather,uv:[clamp(u,.09,.91),clamp((P[1]-90)/143,.07,.95)]};
    ids.set(i,value);
    return value;
  };
  function vertex(i){
    const q=root(i);
    if(q.index===undefined)q.index=cover.vertex(q.p,M.w[i],q.uv,q.color,q.feather);
    return q.index;
  }
  for(let i=0;i<M.faces.length;i+=3){
    const a=M.faces[i],b=M.faces[i+1],c=M.faces[i+2];
    if(max(root(a).f,root(b).f,root(c).f)>.03)cover.tri(vertex(a),vertex(b),vertex(c));
  }
}

const linear=x=>x<=10.31475?x/3294.6:((x/255+.055)/1.055)**2.4;
export function generateBeard(d,body,raw){
  const params=beardParams(raw);
  if(!params)return null;
  const P=body.positions;
  const {x,y,z}=eyesOf(d,P);
  // Landmarks of the bundled logical topology. These stay on the same
  // lip loops and chin across all morphs, including eye spacing changes.
  const chin=7972,philtrum=8010,upper=8005,lower=7985;
  const unit=(y-P[3*chin+1])/111;
  if(!(unit>.00041&&unit<.002))throw Error('Incompatible jaw topology');
  const row=i=>100+(y-P[3*i+1])/unit;
  const mouth=.5*(row(upper)+row(lower));
  const {style,length:t,gray}=params;
  const length=({stubble:.75+2.71*t,moustache:3.4+8*t,trimmed:4+12*t,full:17+15*t,long:34+72*t})[style];
  const color=params.color.slice(1).match(/../g).map(c=>parseInt(c,16));
  const silver=lerp(color,[211,204,194],fade(0,.32,gray));
  const width=max(67,min(82,(76+(P[3*7976+2]-z)/unit+11)/1.47));
  const face=[0,100,66,row(philtrum),mouth,211,width,0];
  const spec={style,color,silver,gray,length,interpolate:true,realtime:true,setback:4};
  const front={get:(a,b)=>lerp(color,silver,gray*(.48+.43*gauss((abs(a)-20)/12))*fade(mouth-15,211,b))};
  const M=new Surface({parts:[]},'Jaw');
  const ids=new Map(),map=i=>{
    if(ids.has(i))return ids.get(i);
    const j=i*3,k=i*4,w=[];
    for(let l=k;l<k+4;l++)if(d.skinWeight[l]>0)w.push([d.skinIndex[l],d.skinWeight[l]]);
    const slot=M.vertex([(P[j]-x)/unit,row(i),76+(P[j+2]-z)/unit],w,[0,0]);
    ids.set(i,slot);
    return slot;
  };
  for(let i=0;i<d.bodyTris.length;i+=3){
    const a=d.bodyTris[i],b=d.bodyTris[i+1],c=d.bodyTris[i+2];
    if(row(a)<79||row(a)>244||P[3*a+2]<z-86*unit)continue;
    M.tri(map(a),map(b),map(c));
  }
  M.normals();
  const ctx={profile:{face,beard:spec},parts:[],head:[M],front};
  coat(ctx,M);
  beard(ctx);
  const n=ctx.parts.reduce((a,m)=>a+m.p.length,0),count=ctx.parts.reduce((a,m)=>a+m.faces.length,0);
  if(!count)throw Error('No beard supports on this head');
  const positions=new Float32Array(3*n),normals=new Float32Array(3*n),colors=new Float32Array(4*n);
  const uv=new Float32Array(2*n),index=new Uint32Array(count);
  const skinIndex=new Uint16Array(n*4),skinWeight=new Float32Array(n*4);
  const resolve=name=>d.boneIndex['mixamorig'+name];
  let v=0,offset=0,prior,weights;
  for(const m of ctx.parts){
    m.normals();
    for(const i of m.faces)index[offset++]=i+v;
    for(let i=0;i<m.p.length;i++,v++){
      const [X,Y,Z]=m.p[i],[nx,ny,nz]=m.n[i];
      positions.set([x+X*unit,y+(100-Y)*unit,z+(Z-76)*unit],v*3);
      normals.set([nx,-ny,nz],v*3);
      colors.set(m.tint[i].map(linear),v*4);
      colors[v*4+3]=m.attr[i]??1;
      uv.set(m.name==='Whiskers'?[.02,.02]:m.uv[i],v*2);
      if(m.w[i]!==prior){prior=m.w[i];weights=normWeights(prior,resolve)}
      for(const [l,[joint,w]] of weights.entries()){
        if(!Number.isInteger(joint))throw Error('Unknown beard bone');
        skinIndex[v*4+l]=joint;skinWeight[v*4+l]=w;
      }
    }
  }
  return {params,positions,normals,colors,uv,skinIndex,skinWeight,index,stats:{vertices:n,triangles:count/3}};
}
