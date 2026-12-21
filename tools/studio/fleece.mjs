// Roll the standing neckline back on itself. The inner edge starts
// down inside the coat and the outer curve ends on the fitted shoulder.
// The front needs clearance for braids, a beard or a scarf.
import {cos,sin,atan2,hypot,max,clamp,lerp,tone,mix,spline,fade,gauss} from '../../src/studio/geom.mjs';

export function rollNeck(spec,x,y,s,c,point){
  const {curve,start,end}=spec;
  if(y>end||c>.74)return point;
  const u=clamp((y-start)/(end-start)),arc=fade(.74,-.21,c)*fade(1,.777,u);
  const [width,level,b]=spline(curve,u);
  const wiggle=.87*sin(8*s+5*u)*cos(14*u+7*c)+.35*sin(18*s+12*c-5*u);
  return lerp(point,[x+s*(width+wiggle),level+2.16*wiggle+16*fade(-.65,.32,c),c*(b+wiggle)],arc);
}

// Mussed loops of shearling. Use a staggered grid in a radial chart at
// the back so neither the original hair nor skin gets painted onto it.
// Both pigment and embossed tangents use the same loop field.
export function pile(spec,x,y,z,c,s,color,bump) {
  const {dye,start,end}=spec;
  const amount=max(fade(.78,.21,c),fade(start+92,start+39,y))*fade(end+46,end+12,y);
  if(amount<=0)return [color,bump];
  const radius=hypot(x,z);
  const a=atan2(s,-c);
  const u=(99*a+1.53*cos(.31*y+.036*x)+1.55*cos(.39*z))/10;
  const v=(y*.98+radius*.41+1.78*sin(12*a+.12*y)+1.06*cos(.58*x+.16*z))/10;
  const i=Math.round(u),j=Math.round(v);
  let fall=0,twist=0;
  for(let l=j-1;l<=j+1;l++)for(let k=i-1;k<=i+1;k++){
    const angle=k*8.324+l*27.117;
    const dx=u-k-.27*sin(angle),dy=v-l-.18*cos(1.45*angle);
    const d=hypot(dx,dy),f=gauss(d/.473);
    const phase=atan2(dx,dy)+d*19+3.5*sin(angle*.37);
    const spiral=cos(phase+.41*sin(2*phase)+1.23*sin(5*dx));
    fall+=f;
    twist+=f*(spiral+.62*cos(3*phase));
  }
  const grain=sin(x*1.67+y*1.54+z*.34)*sin(.6*y+z*1.86+sin(x*.43));
  const value=.86+.171*fall+.053*twist+.102*grain+.043*cos(v*1.3+u*.33)+.049*sin(.61*u+sin(v));
  return [lerp(color,tone(dye,value),amount),mix(bump,36*(fall-.68)+19*twist+25*grain,amount)];
}
