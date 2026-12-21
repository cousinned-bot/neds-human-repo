// The cutouts on the fitted skin are not ellipses. Use a measured
// aperture per eye to express light falloff in fractions of visible
// height. Coordinates are x across the face and y down the image.
import {abs,clamp,fade,max,min,mix} from './geom.mjs';

export function lidLight(rows) {
  const edge=rows.filter(([x,y,b])=>Number.isFinite(x+y+b)&&b>y)
    .sort((a,b)=>a[0]-b[0]);
  if(edge.length<3)return null;
  const left=edge[0][0],right=edge.at(-1)[0];
  if(right<=left)return null;
  const width=right-left;
  return (x,y)=>{
    let i=0,j=edge.length-1;
    while(j>i+1){
      const k=(i+j)>>1;
      if(x>edge[k][0])i=k;else j=k;
    }
    const a=edge[i],b=edge[j];
    const t=clamp((x-a[0])/max(width*1e-6,b[0]-a[0]));
    const top=mix(a[1],b[1],t),bot=mix(a[2],b[2],t);
    const v=clamp((y-top)/max(bot-top,width*.022));
    const side=abs((x-left)/width*2-1);
    const corner=fade(.56,1.03,side);
    const shade=.54+.44*fade(-.04,.62,v)-.176*fade(.75,1.08,v);
    return {v,corner,shade:min(1,shade*(1-.144*corner))};
  };
}

export function eyeShadeStrength(p){
  const photo=p?.reference?.format==='cc-photo/v1'?p.likeness??0:0;
  const sculpt=max(abs(p?.eyeOpen??0),abs(p?.eyeTilt??0));
  return max(photo,.82*fade(0,.186,sculpt));
}
