// A marked front view supplies pigment only. Keep the slider head and
// its depth, sculpt, pins, eye geometry and skinning entirely independent.
import {hexToRgb} from '../appearance.js';
import {portraitParams} from '../portrait.js';
import {featureOffsets} from './register.mjs';
import {abs,at,clamp,fade,floor,hypot,max,mix,round} from './geom.mjs';

const check=(q,message)=>{if(!q)throw Error(message)};
const diffuse=a=>a.sort((x,y)=>x-y)[floor(a.length*.34)];
const byte=x=>round(clamp(x,0,255));
const hex=rgb=>'#'+rgb.map(x=>byte(x).toString(16).padStart(2,'0')).join('');
function encode(rgb){
  let s='';
  for(let i=0;i<rgb.length;i+=16384)s+=String.fromCharCode(...rgb.subarray(i,i+16384));
  return btoa(s);
}
// Natural eyebrow and lash pigment often differs from dyed scalp hair.
// Use the darker fifth of the two strips above the eye line. Average
// both sides to limit the influence of a shadow on one brow.
const browMemo=new WeakMap();
export function browTint(portrait,skin,hair) {
  const ref=portrait?.reference,t=portrait?.likeness;
  if(!t||ref?.format!=='cc-photo/v1')return hair;
  let factor=browMemo.get(ref);
  if(!factor){
    const rgb=atob(ref.pigment);
    const ratios=[];
    for(const s of [-1,1]){
      const samples=[];
      for(let dy=10;dy<=24;dy++)for(let dx=17;dx<=46;dx++){
        const j=round((76-dy)*1.6),i=round(128+s*dx*1.6),k=3*(j*256+i);
        const y=rgb.charCodeAt(k)+2*rgb.charCodeAt(k+1)+rgb.charCodeAt(k+2);
        if(y>0)samples.push(y/736);
      }
      if(samples.length>125)ratios.push(samples.sort((a,b)=>a-b)[floor(samples.length*.2)]);
    }
    factor=ratios.length===2?clamp(.68*mix(ratios[0],ratios[1],.5)**1.17,.206,.525):.37;
    browMemo.set(ref,factor);
  }
  const base=hexToRgb(skin),original=hexToRgb(hair);
  const core=base[0]*.25+base[1]*.6+base[2]*.15;
  return hex(base.map((c,i)=>255*mix(original[i],factor*mix(core,c,.559),t)));
}

export const faceMarks=['Left pupil in the image','Right pupil in the image','Base of nose','Centre of closed lips','Bottom of chin'];

function frame(image,marks){
  const {width:w,height:h,data}=image;
  check([w,h].every(n=>Number.isInteger(n)&&n>=32&&n<=16384)&&w*h<=32000000&&
    (data instanceof Uint8Array||data instanceof Uint8ClampedArray)&&data.length===4*w*h,
    'Use an RGBA image of up to 32 megapixels.');
  check(Array.isArray(marks)&&marks.length===5&&marks.every(q=>Array.isArray(q)&&q.length===2&&
    q.every(Number.isFinite)&&q[0]>=0&&q[0]<w&&q[1]>=0&&q[1]<h),'Mark all five points inside the image.');
  const [a,b,...rest]=marks;
  const cx=(a[0]+b[0])/2,cy=(a[1]+b[1])/2;
  const ex=b[0]-a[0],ey=b[1]-a[1],span=hypot(ex,ey);
  check(span>=18&&ex>span*.82,'Choose a front view with the image-left eye first and the pupils at least 18 pixels apart.');
  const scale=span/66,C=ex/span,S=ey/span;
  const rows=[[0,0,0],...rest.map(([x,y],i)=>[[45,72,111][i],
    (x-cx)*C+(y-cy)*S,(y-cy)*C-(x-cx)*S])];
  let prior=0;
  for(const [i,[,dx,dy]] of rows.slice(1).entries()){
    check(abs(dx)<span*.36&&dy>prior+span*.105&&dy<span*2.55,
      'Check the '+faceMarks[i+2].toLowerCase()+' mark and the eye order.');
    prior=dy;
  }
  rows.unshift([-83,0,-83*scale]);
  rows.push([130,rows[4][1],prior+19*scale]);
  function sample(x,y){
    const [drift,v]=at(rows,-y);
    const u=x*scale+drift*fade(74,14,abs(x));
    const X=cx+C*u-S*v,Y=cy+S*u+C*v;
    if(X<0||Y<0||X>w-1.001||Y>h-1.001)return null;
    const i=floor(X),j=floor(Y),off=(i+w*j)*4;
    const q=k=>mix(mix(data[off+k],data[off+4+k],X-i),
      mix(data[off+4*w+k],data[off+4*w+4+k],X-i),Y-j);
    if(q(3)<240)return null;
    return [q(0),q(1),q(2)];
  }
  // Estimate the underlying skin colour away from eyes, beard and nostrils.
  const swatches=[];
  for(const [x,y] of [[-37,-22],[37,-22],[-47,-34],[47,-34],[-26,-34],[26,-34],[0,33],[-26,33],[26,33]]){
    for(let j=-6;j<=6;j+=2)for(let i=-6;i<=6;i+=2){
      const c=sample(x+i,y+j);if(c&&c[0]+c[1]+c[2]>43)swatches.push(c);
    }
  }
  check(swatches.length>=44,'The cheek area is too dark, cropped or transparent.');
  const skin=[0,1,2].map(k=>diffuse(swatches.map(c=>c[k])));
  return {sample,skin};
}

export function fitPhoto(image,marks,id='front-study'){
  check(typeof id==='string'&&/^[a-zA-Z0-9_-]{1,64}$/.test(id),'Invalid portrait name.');
  const {sample:raw,skin}=frame(image,marks);
  const offset=featureOffsets((x,y)=>raw(x,-y),0,0,66,72,[-3.4,-3.4],72);
  const sample=(x,y)=>raw(x,y-offset.at(x,-y));
  const pigment=new Uint8Array(256*320*3);
  for(let j=0;j<320;j++)for(let i=0;i<256;i++){
    const x=(i+.5)/1.6-80,a=abs(x),y=76-(j+.5)/1.6;
    const radius=64-20*fade(-40,-116,y);
    if(a>radius+5||y< -118||y>57)continue;
    const c=sample(x,y);
    if(!c)continue;
    const l=(c[0]+c[1]*2+c[2])/(skin[0]+skin[1]*2+skin[2]);
    const edge=fade(radius,radius-13,a)*fade(57,38,y)*fade(-117,-100,y);
    // Remove photographed hairs and bright background at the face boundary.
    // Keep real eyes, lashes, brows and the lip seam on the rig.
    const keep=mix(fade(.37,.81,l)*fade(1.64,1.27,l),1,fade(61,43,a));
    // Reduce broad light gradients and retain local pigment. Avoid
    // replicating a directional shadow in the high-roughness cheek plane.
    let brightness=0,count=0;
    for(const sx of [-8,0,8])for(const sy of [-9,0,9]){
      const p=sample(x+sx,y+sy);
      if(p){brightness+=p[0]+2*p[1]+p[2];count++}
    }
    const local=clamp(brightness/(count*(skin[0]+2*skin[1]+skin[2])),.48,1.86);
    const exposure=Math.pow(local,mix(.10,.49,fade(23,53,a)));
    for(let k=0;k<3;k++){
      const relative=clamp(c[k]/max(20,skin[k])/exposure,.14,1.65);
      pigment[(i+j*256)*3+k]=byte(184*mix(1,Math.pow(relative,.82),edge*keep));
    }
  }
  const reference={id,format:'cc-photo/v1',pigment:encode(pigment)};
  const portrait=portraitParams({reference,likeness:1});
  return {portrait,color:hex(skin.map(x=>x*.93+3))};
}
