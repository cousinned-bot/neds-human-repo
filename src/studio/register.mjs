// Narrow vertical registration of the darkest part of an eye or a closed
// lip seam. Runs on the source pixels, without sampling a rendered model.
// All coordinates in the sampling function increase down the image.
import {abs,clamp,fade,floor,max,min} from './geom.mjs';
const level=p=>p[0]*.25+p[1]*.60+p[2]*.15;
function line(sample,cx,cy,r,above,below){
  const rows=[];
  for(let y=-above;y<=below;y++){
    let sum=0,n=0;
    for(let x=-r;x<=r;x++){
      const p=sample(cx+x,cy+y);
      if(!p)continue;
      sum+=level(p);
      n++;
    }
    if(n<=r)return;
    rows.push(sum/n);
  }
  const i=rows.indexOf(min(...rows));
  if(i===0||i+1===rows.length)return;
  const dark=rows[i],bright=min(max(...rows.slice(0,i)),max(...rows.slice(i+1)));
  const strength=fade(.11,.35,(bright-dark)/(bright+9));
  if(!strength)return;
  const offset=.5*(rows[i-1]-rows[i+1])/max(1,rows[i-1]+rows[i+1]-2*dark);
  return {center:cy+i-above+clamp(offset,-.5,.5),strength};
}

export function featureOffsets(sample,cx,eye,span,mouth,lidY,lipY){
  const eyeRadius=max(3,floor(span*.149));
  const eyeOffsets=[-1,1].map((s,i)=>{
    const a=line(sample,cx+s*span/2,eye,eyeRadius,8,5);
    const target=lidY[i];
    return a?clamp((a.center-target-.36)*a.strength,-4.85,3.7):0;
  });
  const seam=line(sample,cx,mouth,max(5,floor(span*.167)),6,5);
  const lipOffset=seam?clamp((seam.center-lipY)*seam.strength,-3.7,3.7):0;
  const at=(x,y)=>{
    const d=abs(x-cx),i=x>cx?1:0;
    const aroundEye=fade(18,5,abs(y-lidY[i]))*fade(.33,.158,abs(d/span-.5));
    const aroundLip=fade(15,4,abs(y-lipY))*fade(.49,.16,d/span);
    // Small offsets correspond to the thickness of a lash or lip liner.
    const sharp=fade(.65,3.75,abs(eyeOffsets[i]));
    return eyeOffsets[i]*(.2+.8*sharp)*aroundEye+lipOffset*.58*aroundLip;
  };
  return {eyeOffsets,lipOffset,at};
}
