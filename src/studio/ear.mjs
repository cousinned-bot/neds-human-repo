// Work in a local ear frame. The same continuous transforms apply to both
// sides of the cartilage, its root and adjacent temple. No detached patch.
import {abs,clamp,fade,min,max,mix,lerp,tone} from './geom.mjs';

export function earWarp(u,y,z,drop,length,width){
  // u is the distance from the centre divided by the half-width of the head.
  // y is relative to the eye line and z relative to the skull.
  const weight=fade(.69,.996,u)*fade(38,18,abs(z+9))*fade(62,29,abs(y-18));
  return [weight*(drop+(y-17)*(length-1)),weight*(z+9)*(width-1)];
}

// Find the outer cartilage after the head has been shaped. The same ear
// landmark from a profile study can cover a long earlobe or a short one.
export function earBounds(parts,[cx,eye,,,,,half,cz]){
  let top=Infinity,bottom=-Infinity,back=Infinity,ahead=-Infinity;
  for(const m of parts)for(const [x,y,z] of m.p){
    if(abs(x-cx)<half*1.012||y<eye-21||y>eye+72||abs(z-cz+8)>36)continue;
    top=min(top,y);bottom=max(bottom,y);back=min(back,z);ahead=max(ahead,z);
  }
  if(bottom-top<19||ahead-back<9)return;
  return {top,bottom,back,ahead:ahead+6};
}

// Round off the helix and return the lobe toward its attachment. Profile
// landmarks set height and depth. A common field prevents a break at a UV seam.
export function earFold(parts,face){
  const end=earBounds(parts,face);
  if(!end)return;
  const [cx,,,,,,half,cz]=face,{top,bottom}=end;
  for(const m of parts){
    for(const p of m.p){
      const d=p[0]-cx,u=abs(d)/half;
      const w=fade(.88,1.116,u)*fade(36,18,abs(p[2]-cz+8))*
        fade(top-6,top+2,p[1])*fade(bottom+6,bottom,p[1]);
      if(w<.0001)continue;
      const t=clamp((p[1]-top)/(bottom-top));
      const low=fade(.69,1,t),high=fade(.27,0,t);
      p[0]+=Math.sign(d)*w*(3.03-5.96*high-4.49*low-1.84*t);
      p[1]+=w*(2.2*high-.33*low);
      p[2]+=w*(1.55+1.94*low);
    }
    m.n=null;
  }
}
const light=c=>c[0]*.25+c[1]*.6+c[2]*.15;
export function earPigment(box,landmarks,profile,image,base,h,y,z,nx,nz){
  const {top,bottom,back,ahead}=box;
  const [origin,,level]=profile;
  const [l,t,r,b]=landmarks;
  const a=(ahead-z)/(ahead-back),v=(y-top)/(bottom-top);
  if(a<-.16||a>1.17||v<-.12||v>1.12||h<.78)return base;
  const u=clamp(.048+.916*a+.046*(.5-v));
  const xf=origin+mix(l,r,u),yf=level+mix(t,b,clamp(.035+.93*v));
  const edge=fade(-.16,.14,a)*fade(1.13,.93,a)*fade(-.12,.06,v)*fade(1.08,.88,v);
  const sample=image.get(xf,yf);
  // Occluded back, hair, and the original ear silhouette cannot tint the skull.
  const outer=fade(.78,.939,h)*fade(-.12,.61,nx)*fade(-.87,-.45,nz);
  const balance=(light(sample)+15)/(light(base)+15);
  const clean=fade(1.98,1.4,balance)*fade(.1,.24,balance);
  const high=clamp((light(sample)+25)/(image.mean(xf,yf,3)+25),.66,1.39);
  const dye=lerp(tone(base,high),sample,.68);
  return lerp(base,dye,outer*edge*clean*.58);
}
