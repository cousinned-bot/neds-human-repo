// Write a full recipe from a short brief. The brief says what the garments are
// and where they start and stop; every radius, depth, joint and registration
// number is measured from the plates. Anything measured badly can be corrected
// in the brief, so the brief stays the only file a person or an agent edits.
import assert from 'node:assert/strict';
import {abs,at,clamp,fade,gauss,hypot,max,min,mix,round} from '../../src/studio/geom.mjs';
import {luma} from './materials.mjs';
import {silhouette,trunk,armAt,legAt,joints,findFace,register,findSplit,median} from './measure.mjs';

export const shapes=['body','coat','skirt','arm','leg','shoe'];
const base={
  female:{shape:{gender:0,shoulders:.2,height:.2,waist:-.1,jawWidth:.05,noseLength:.05,eyeSpacing:0},
    sculpt:{age:.3,cheek:.45,taper:.2,bridge:0,hollow:.15,chin:.08,eyeOpen:.3,eyeTilt:-.03}},
  male:{shape:{gender:1,shoulders:.3,height:.5,waist:0,jawWidth:.1,noseLength:.2,eyeSpacing:0},
    sculpt:{age:.5,cheek:.42,taper:.1,bridge:.1,hollow:.25,chin:.2,brow:.25,eyeOpen:.25,eyeTilt:-.02}}
};
const keep=new Set(['name','shape','from','to','ease','depthEase','covered','r','front','back','shift','step']);
export const merge=(a,b)=>{
  if(!b||typeof b!=='object'||Array.isArray(b)||!a||typeof a!=='object'||Array.isArray(a))return b===undefined?a:b;
  const out={...a};
  for(const [k,v] of Object.entries(b))if(k!=='__proto__')out[k]=merge(a[k],v);
  return out;
};
const table=(rows,y,fallback)=>{
  if(typeof rows==='number')return rows;
  if(!rows)return fallback;
  // Outside the given rows the measured value stands.
  return y<rows[0][0]-1||y>rows.at(-1)[0]+1?fallback:at(rows,y,true)[0];
};
const calm=(f,y,r=5)=>{
  let s=0,n=0;
  for(let d=-r;d<=r;d++){const v=f(y+d);if(v!=null&&Number.isFinite(v)){s+=v;n++}}
  return n?s/n:null;
};

// All the sections of one garment, as [y, shift, radius, front, back].
export function sections(ctx,layer){
  const {m,j,reg}=ctx,{shape,from,to}=layer,k=m.H/1505;
  assert(shapes.includes(shape),'Unknown shape '+shape+' for '+layer.name);
  assert(from<to&&from>=m.top&&to<=m.sole+1,'Rows of '+layer.name+' must run down the plate from '+m.top+' to '+m.sole);
  const [sx,sy]=j.shoulder,arm=shape==='arm',limb=shape==='leg'||shape==='shoe';
  const pit=m.pit||round(m.top+.29*m.H),inner=calm(y=>armAt(m,y)?.[0],pit+8)??sx;
  // The spine leans. Seen from the side the neck is behind the hips.
  const lean=[[sy-75*k,14],[sy,1],[sy+75*k,-10],[sy+140*k,-14]];
  const depth=y=>{
    const s=reg?.span(clamp(y,m.top,m.sole));
    if(!s)return null;
    const x0=reg.axis+at(lean,y,true)[0]*reg.k;
    return [(x0-s[0])/reg.k,(s[1]-x0)/reg.k];
  };
  const half=y=>{const t=trunk(m,y);return t&&(t[0]+t[1])/2};
  // Where the body ends under the sleeve, from the shoulder point to the armpit.
  const seam=y=>mix(sx*1.2,inner,fade(sy-20,pit+6,y));
  const hidden=layer.covered??0;
  function one(y){
    let dx=0,r,f,b;
    const ys=max(y,hidden?hidden+8:0);
    if(arm){
      const span=t=>{
        const v=armAt(m,t);
        if(v)return v;
        const q=trunk(m,t),out=(q[0]+q[1])/2;
        // Above the armpit the inner edge runs up inside the shoulder.
        const start=sy-52*k,u=clamp((t-start)/(pit-start));
        const lo=mix(sx*.96,inner,u);
        return [min(lo,out-4),out];
      };
      const e=[0,1].map(i=>calm(t=>span(t)[i],y));
      const a=calm(t=>(span(t)[0]+span(t)[1])/2,y-26),c=calm(t=>(span(t)[0]+span(t)[1])/2,y+26);
      const slope=clamp((c-a)/52,0,.8)*fade(sy-53,sy+81,y);
      dx=(e[0]+e[1])/2;r=(e[1]-e[0])/2/hypot(1,slope);
      const cz=at([[sy-60,0],[sy,-4],[mix(sy,j.elbow[1],.55),-13],[j.elbow[1],-24],
        [mix(j.elbow[1],j.wrist[1],.5),-3],[j.wrist[1],18]],y,true)[0];
      const hd=r*at([[sy-50,1.45],[sy+10,1.25],[j.elbow[1],1.2],[j.wrist[1]-40,1.12],[j.wrist[1],1.08]],y,true)[0];
      f=hd+cz;b=hd-cz;
    }else if(limb){
      const free=calm(t=>legAt(m,t)?.[1],ys,3),mid=calm(t=>legAt(m,t)?.[0],ys,3);
      const ready=ys>m.crotch+6?fade(m.crotch+6,m.crotch+90,ys):0;
      const out=half(ys)??ctx.hipHalf;
      dx=mix(out/2,mid??out/2,ready);r=mix(out/2,free??out/2,ready);
      if(y<ys){const u=fade(ys,j.hip[1]-90*k,y);dx*=mix(1,.86,u);r*=mix(1,.84,u)}
      const d=depth(ys);
      [f,b]=d??[r*1.1,r*1.15];
      if(y<ys){const s=mix(1,.88,fade(ys,j.hip[1]-90*k,y));f*=s;b*=s}
    }else{
      r=half(ys);
      if(y>sy-40*k&&y<pit+30)r=min(r,seam(y));
      const d=depth(ys);
      [f,b]=d??[r*.8,r*.72];
    }
    if(limb&&hidden){
      // Cloth under a coat is pressed in. Keep it clear of the hem.
      const tuck=mix(.9,1,fade(hidden-4,hidden+34,y));r*=tuck;f*=tuck;b*=tuck;
    }
    const e=layer.ease??0,ez=layer.depthEase??e;
    r=table(layer.r,y,r+e);f=table(layer.front,y,f+ez);b=table(layer.back,y,b+ez);dx=table(layer.shift,y,dx);
    return [y,dx,r,f,b];
  }
  const step=layer.step??(shape==='shoe'?18:30)*k,count=max(2,round((to-from)/step));
  const ys=Array.from({length:count+1},(_,i)=>round(mix(from,to,i/count)));
  // Read a couple of rows inside each end. The hem itself is a noisy edge.
  const rows=ys.map((y,i)=>{const q=one(clamp(y,from+3,to-3));q[0]=y;return q});
  return rows.map((q,i)=>q.map((v,c)=>{
    if(!c)return v;
    const a=rows[max(0,i-1)][c],b=rows[min(rows.length-1,i+1)][c];
    const s=shape==='shoe'||c<3?v:mix(v,median([a,v,b]),.7);
    return c===1?round(s):max(4,round(s));
  }));
}

function sampleSkin(img,F){
  const list=[];
  for(const s of [-1,1])for(let y=F.eye+F.gap*.35;y<F.mouth-4;y+=2)for(let x=F.gap*.42;x<F.gap*.82;x+=2)list.push(img.get(F.cx+s*x,y));
  list.sort((a,b)=>luma(a)-luma(b));
  const mid=list.slice(round(list.length*.35),round(list.length*.7));
  return [0,1,2].map(c=>round(mid.reduce((s,p)=>s+p[c],0)/mid.length*.92));
}
function sampleHair(m,F){
  const list=[];
  for(let y=m.top+5;y<m.top+16;y+=2)for(let x=-F.half*.45;x<=F.half*.45;x+=3)if(abs(x)>F.half*.16&&m.img.inside(F.cx+x,y))list.push(m.img.get(F.cx+x,y));
  if(!list.length)return [70,50,38];
  return [0,1,2].map(c=>round(median(list.map(p=>p[c]))*.94));
}
// The first row of forehead below the hair.
function hairline(m,F,skin,tone){
  const near=(p,q)=>hypot(p[0]-q[0],p[1]-q[1],p[2]-q[2]);
  for(let y=m.top+8;y<F.eye-18;y++){
    let n=0;
    for(let x=-8;x<=8;x+=2){const p=m.img.get(F.cx+x,y+3);if(near(p,skin)<near(p,tone))n++}
    if(n>=7)return y;
  }
  return round(F.eye-F.gap*1.1);
}
export function draft(brief,front,sheet){
  const m=silhouette(front),notes=[];
  const auto=findFace(m),F={...auto,...brief.face},k=m.H/1505;
  if(brief.face?.gap&&!brief.face.half)F.half=min(round(1.275*F.gap),auto.wide);
  if(!m.pit)notes.push('The arms were not found apart from the body. Check that daylight shows between them.');
  const j=merge(joints(m,F.chin),brief.joints);
  let reg=null;
  if(sheet)reg=register(m,sheet,brief.split??findSplit(sheet),brief.rows,brief.near);
  const ctx={m,j,reg,F};
  ctx.hipHalf=(()=>{const t=trunk(m,j.hip[1]);return (t[0]+t[1])/2})();
  const coats=brief.layers.filter(l=>['body','coat','skirt'].includes(l.shape));
  const layers=brief.layers.map(l=>{
    const spec={...l};
    if(l.shape==='leg'&&spec.covered===undefined){
      // Trousers start inside whatever hangs lowest over them.
      const over=max(0,...coats.filter(c=>c.from<l.from+40&&c.to>l.from+12).map(c=>c.to));
      if(over)spec.covered=over;
    }
    const knots=l.knots??sections(ctx,spec);
    const extra=Object.fromEntries(Object.entries(l).filter(([key])=>!keep.has(key)&&key!=='knots'));
    return {name:l.name,shape:l.shape,...extra,knots};
  });
  const kind=base[brief.gender==='male'?'male':'female'];
  const skin=brief.skin??sampleSkin(front,F);
  const recipe={id:brief.id,height:brief.height,top:m.top,sole:m.sole,center:m.center,
    shape:{...kind.shape,...brief.shape},sculpt:{...kind.sculpt,...brief.sculpt},
    face:[F.cx,F.eye,F.gap,F.nose,F.mouth,F.chin,F.half,F.cz],skin,iris:brief.iris??[70,52,38]};
  if(brief.hair?.style&&brief.hair.style!=='bald'){
    const tone=brief.hair.tone??sampleHair(m,F),top=brief.hair.line?.[0]??hairline(m,F,skin,tone);
    const e=F.eye,h=F.half/69;
    const line=[top,min(top+11,e-20),e-22,e+22*h,e+44*h,e+66*h,e+68*h].map(round);
    recipe.hair={start:m.top+6,span:round(F.half*1.17),line,extra:9,...brief.hair,tone};
  }else recipe.hair={style:'bald'};
  recipe.j=j;
  const n=F.half/69,female=brief.gender!=='male';
  recipe.nape=(female?[[16,44,46,44],[36,46,47,49],[57,55,58,59],[76,67,68,67]]:
    [[16,49,49,44],[33,51,51,50],[52,57,58,58],[76,71,68,66]]).map(r=>r.map((v,i)=>round(i?v*n:v*k)));
  recipe.features={lid:.86,tilt:-.25,noseWidth:female?1.03:1.1,noseDepth:-1,mouthWidth:1.04,smile:.2,chin:-1,jaw:0,
    irisSize:.099,gaze:[0,-.15],depthPins:[-3,-5,-3,-4,-3,8],throat:female?5:3};
  if(reg)recipe.features.profile=profile(m,reg,F,sheet);
  const guide=reg&&{x:reg.x,split:reg.split,axis:reg.axis,vertical:reg.vertical,...(brief.near?{near:brief.near}:{}),sleeve:sleeves(ctx,layers)};
  if(brief.details)recipe.details=brief.details;
  const {turnaround:regTune,layers:layerTune,...tune}=brief.tune??{};
  const out=merge(recipe,{...tune});
  out.layers=layers.map(l=>merge(l,layerTune?.[l.name]));
  for(const name of Object.keys(layerTune??{}))assert(layers.some(l=>l.name===name),'tune.layers names an unknown layer '+name);
  for(const [name,v] of Object.entries({eye:F.eye-auto.eye,mouth:F.mouth-auto.mouth}))
    if(abs(v)>20)notes.push('Your '+name+' row differs from the detected one by '+round(v)+' px. Look at the face sheet once more.');
  return {recipe:out,guide:guide&&merge(guide,regTune),measure:{top:m.top,sole:m.sole,center:m.center,armpit:m.pit,crotch:m.crotch,fingertips:m.tip,face:auto,joints:j},notes,m,reg};
}
// Ear, pupil and the rows of the features on the left-facing side study.
function profile(m,reg,F,img){
  const row=y=>at(reg.vertical,y,true)[1];
  // The nose is the point furthest forward on the head. It sits a little
  // above the base of the nose on the front view, so it corrects the rows.
  let tip=0,best=1e9;
  for(let y=round(row(F.eye)-8);y<row(F.mouth)-2;y++){
    let x=reg.split;while(x<reg.split+470&&!img.inside(x,y))x++;
    if(x<best){best=x;tip=y}
  }
  const shift=clamp(tip+4-row(F.nose),-14,14),at0=y=>round(row(y)+shift);
  const eyeRow=at0(F.eye);
  let edge=reg.split;while(edge<img.w&&!img.inside(edge,eyeRow))edge++;
  const eyeX=edge+12;
  return [round(eyeX+.92*F.half),eyeX,eyeRow,at0(F.nose),at0(F.mouth)+4,at0(F.chin)+7];
}
// The sleeve hangs just behind the side axis at the elbow and in front of it
// at the wrist. Its width follows the front sections.
function sleeves({reg,j},layers){
  const arms=layers.filter(l=>l.shape==='arm');
  if(!arms.length)return [[j.shoulder[1],reg.axis,30],[j.wrist[1],reg.axis,24]];
  const top=min(...arms.map(l=>l.knots[0][0])),end=max(...arms.map(l=>l.knots.at(-1)[0]));
  const rows=[];
  for(let i=0;i<=7;i++){
    const y=round(mix(top,end,i/7));
    const wide=max(...arms.filter(l=>y>=l.knots[0][0]&&y<=l.knots.at(-1)[0]).map(l=>{const [,r,f,b]=at(l.knots,y);return (f+b)/2}),14);
    const x=at([[j.shoulder[1],18],[j.elbow[1],22],[j.wrist[1],-2]],y,true)[0];
    rows.push([y,round(reg.axis+x),max(8,round(wide*reg.k*.88))]);
  }
  return rows;
}
