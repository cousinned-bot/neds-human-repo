// A directional alpha mask breaks up the edge of the undercoat in glTF.
// Roll the fibres under the jaw and curl them away from the upper lip.
// Individual tapered whiskers occupy the white swatch in the top corner.
import * as THREE from 'three';
import {cos,sin,exp,abs,rng,fade,clamp,round} from './studio/geom.mjs';

export function beardMap(){
  const w=768,h=384;
  const canvas=document.createElement('canvas');
  canvas.width=w;canvas.height=h;
  const context=canvas.getContext('2d');
  const pixels=context.createImageData(w,h),data=pixels.data,random=rng(382);
  const noise=Float32Array.from({length:w*146},()=>random()-.5);
  const f=(x,y)=>{
    const j=Math.floor(x),k=Math.floor(y);
    const a=x-j,b=y-k;
    const row=t=>noise[t*w+(j+w)%w]*(1-a)+noise[t*w+(j+1+w)%w]*a;
    return row(k)*(1-b)+row(k+1)*b;
  };
  for(let j=0;j<h;j++)for(let i=0;i<w;i++){
    const q=4*(j*w+i);
    if(i<w*.053&&j<h*.053){data.fill(255,q,q+4);continue}
    const x=i-w*.5,y=j/h*143+90;
    const lip=exp(-(((y-168-.12*abs(x))/9)**2+(x/67)**2));
    const curve=x*(1+.0035*(y-145))-.31*lip*x+1.8*sin(.36*y+.13*x)+sin(.85*y+.084*x);
    const grain=f(curve,.145*j)+.65*f(curve*.57,.047*j)+.28*f(curve*1.36,j*.29);
    const details=.45*(random()-.5)+.27*sin(curve*1.96+.36*y);
    const value=round(clamp(204+68*grain+38*details,106,255));
    const alpha=round(clamp(130+158*grain+94*details+44*fade(147,195,y),12,255));
    data[q]=data[q+1]=data[q+2]=value;data[q+3]=alpha;
  }
  context.putImageData(pixels,0,0);
  const texture=new THREE.CanvasTexture(canvas);
  texture.name='Beard fibres';
  texture.flipY=false;
  texture.colorSpace=THREE.SRGBColorSpace;
  texture.anisotropy=4;
  return texture;
}
