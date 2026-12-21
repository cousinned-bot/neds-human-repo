// Read pixels into material samples. The photo plane never enters the model.
// Signed microrelief, roughness and conductive regions bake into separate glTF maps.
import assert from 'node:assert/strict';
import { png,decodePNG } from './png.mjs';
import { clamp,lerp,mix,fade,min,max,abs,floor,sqrt,round } from '../../src/studio/geom.mjs';
const byte=t=>clamp(round(t),0,255);
export const luma=c=>.25*c[0]+.60*c[1]+.15*c[2];
export function plate(buffer,side=false) {
  const {w,h,n,data}=decodePNG(buffer);
  assert(n>=3&&(side?w===1254&&h===1254:w===1024&&h===1536),'Unexpected studio plate dimensions');
  const size=w*h,nearest=new Int32Array(size), queue=new Int32Array(size),mask=new Uint8Array(size);
  const sums=new Float64Array(size);
  let k=0;
  nearest.fill(-1);
  for(let j=0,i=0;j<h;j++)for(let x=0;x<w;x++,i++){
    const t=i*n;
    const low=min(data[t],data[t+1],data[t+2]);
    if(low<227&&(n===3||data[t+3]>180))mask[i]=1;
  }
  // White linen, buttons and highlights inside an outline still belong to the model.
  const mark=q=>{if(!mask[q]){mask[q]=2;queue[k++]=q}};
  for(let i=0;i<w;i++){mark(i);mark(size-w+i)}
  for(let j=0;j<h;j++){mark(j*w);mark(j*w+w-1)}
  for(let i=0;i<k;i++){
    const q=queue[i];
    if(q%w)mark(q-1);if(q%w!==w-1)mark(q+1);
    if(q>=w)mark(q-w);if(q+w<size)mark(q+w);
  }
  for(let i=0;i<size;i++)mask[i]=mask[i]===2?0:1;
  k=0;
  for(let j=1;j<h-1;j++)for(let i=j*w+1;i<(j+1)*w-1;i++){
    if(mask[i]&&mask[i+1]&&mask[i-1]&&mask[i-w]&&mask[i+w]){
      nearest[i]=i;queue[k++]=i;
    }
  }
  assert(k>size*.075&&k<size*.79,'Expected a single figure on white');
  // Extend the actual garment color across the matte rim to keep white fringes out.
  for(let j=0;j<k;j++){
    const i=queue[j],x=i%w;
    for(const q of [x?i-1:i,x<w-1?i+1:i,i-w,i+w])if(q>=0&&q<size&&nearest[q]<0){
      queue[k++]=q; nearest[q]=nearest[i];
    }
  }
  for(let y=0,i=0;y<h;y++){
    let line=0;
    for(let x=0;x<w;x++,i++){
      const a=nearest[i]*n;
      line+=.25*data[a]+.6*data[a+1]+.15*data[a+2];
      sums[i]=line+(y?sums[i-w]:0);
    }
  }
  function mean(x,y,d){
    const l=clamp(round(x)-d-1,0,w-2),r=clamp(round(x)+d,1,w-1);
    const t=clamp(round(y)-d-1,0,h-2)*w,b=clamp(round(y)+d,1,h-1)*w;
    return (sums[b+r]-sums[t+r]-sums[b+l]+sums[t+l])/((r-l)*((b-t)/w));
  }
  function get(x,y){
    x=clamp(x,0,w-1.001);y=clamp(y,0,h-1.001);
    const X=floor(x),Y=floor(y),i=Y*w+X,a=nearest[i]*n,b=nearest[i+1]*n,c=nearest[i+w]*n,d=nearest[i+w+1]*n;
    const u=x-X,v=y-Y;
    return [
      mix(mix(data[a],data[b],u),mix(data[c],data[d],u),v),
      mix(mix(data[a+1],data[b+1],u),mix(data[c+1],data[d+1],u),v),
      mix(mix(data[a+2],data[b+2],u),mix(data[c+2],data[d+2],u),v)
    ];
  }
  const inside=(x,y)=>mask[clamp(round(y),0,h-1)*w+clamp(round(x),0,w-1)]===1;
  const cloth=(x,y,d=9)=>clamp((mean(x,y,2)-mean(x,y,d))/(mean(x,y,d)+35),-.45,.45);
  return {w,h,get,inside,cloth,mean};
}
// Plates arrive with the light of the picture already in the colour, and the
// viewer adds its own. Turn the cloth down below the chin to compensate.
export function expose(img,gain,from) {
  if(!gain||gain===1)return img;
  const g=y=>mix(1,gain,fade(from,from+24,y));
  return {...img,get:(x,y)=>img.get(x,y).map(v=>v*g(y)),mean:(x,y,d)=>img.mean(x,y,d)*g(y)};
}
// Shelf pack by height, scaling uniformly to fit all islands with a ten-pixel gutter.
export function pack(parts,size) {
  const pieces=parts.filter(m=>m.tile).map(m=>m.tile).sort((a,b)=>b.h-a.h||b.w-a.w);
  let scale=2.4;
  for(;scale>.19;scale*=.965) {
    const shelves=[];
    let y=0;
    for(const t of pieces){
      const w=round(scale*t.w)+14,h=round(scale*t.h)+14;
      let row=shelves.filter(s=>s.h>=h&&s.x+w<=size).sort((a,b)=>b.x-a.x)[0];
      if(!row){
        row={x:0,y,h};y+=h;
        shelves.push(row);
      }
      if(y>size||w>size){y=Infinity;break}
      t.box={x:row.x+7,y:row.y+7,w:w-14,h:h-14};
      row.x+=w;
    }
    if(y<=size)return scale;
  }
  throw Error('Too many texture islands');
}
export function bake(parts,size=2048) {
  const scale=pack(parts,size);
  const length=size*size, color=Buffer.alloc(length*3),mr=Buffer.alloc(length*3),
    normal=Buffer.alloc(length*3),height=new Float32Array(length),hit=new Uint8Array(length);
  let filled=0;
  for(const m of parts){
    if(!m.tile)continue;
    const {box,paint}=m.tile;
    m.uv=m.uv.map(([u,v])=>[(box.x+.5+u*(box.w-1))/size,(box.y+.5+v*(box.h-1))/size]);
    const texel=m.uv.map(([u,v])=>[u*size-.5,v*size-.5]);
    const interp=(a,b,c,j,r,s,t)=>r*a[j]+s*b[j]+t*c[j];
    const F=m.faces;
    for(let f=0;f<F.length;f+=3){
      const i=F[f],j=F[f+1],k=F[f+2],a=texel[i],b=texel[j],c=texel[k];
      const bx=b[0]-a[0],by=b[1]-a[1],cx=c[0]-a[0],cy=c[1]-a[1],det=bx*cy-by*cx;
      if(abs(det)<1e-9)continue;
      const x0=max(0,Math.ceil(min(a[0],b[0],c[0])-.001)),x1=min(size-1,floor(max(a[0],b[0],c[0])+.001));
      const y0=max(0,Math.ceil(min(a[1],b[1],c[1])-.001)),y1=min(size-1,floor(max(a[1],b[1],c[1])+.001));
      const A=m.p[i],B=m.p[j],C=m.p[k],D=m.n[i],E=m.n[j],G=m.n[k],U=m.attr[i],V=m.attr[j],W=m.attr[k];
      for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){
        const dx=x-a[0],dy=y-a[1],s=(dx*cy-dy*cx)/det,t=(bx*dy-by*dx)/det,r=1-s-t;
        if(min(r,s,t)<-1e-5)continue;
        const q=y*size+x,z=q*3;
        if(hit[q])continue;
        const access=m.access?clamp(m.access[i]*r+m.access[j]*s+m.access[k]*t):1;
        const value=paint(
          interp(A,B,C,0,r,s,t),interp(A,B,C,1,r,s,t),interp(A,B,C,2,r,s,t),
          interp(D,E,G,0,r,s,t),interp(D,E,G,1,r,s,t),interp(D,E,G,2,r,s,t),
          U?interp(U,V,W,0,r,s,t):0,U?interp(U,V,W,1,r,s,t):0,
          U?interp(U,V,W,2,r,s,t):0,U?interp(U,V,W,3,r,s,t):0,access);
        const [red,green,blue,rough,metal,bump]=value;
        if(!Number.isFinite(red+green+blue+rough+metal+bump))throw Error('Nonfinite map in '+m.name);
        color[z]=byte(red);color[z+1]=byte(green);color[z+2]=byte(blue);
        mr[z]=byte(255*access);mr[z+1]=byte(rough*255);mr[z+2]=byte(metal*255);
        height[q]=bump;hit[q]=1;filled++;
      }
    }
  }
  for(let i=0;i<length;i++) {
    const t=i*3;
    if(!hit[i]){normal[t]=normal[t+1]=128;normal[t+2]=255;continue}
    // glTF normal green points along the flipped tangent v used by Three.js and Blender.
    const x=hit[i-1]&&hit[i+1]?(height[i-1]-height[i+1])*.5*scale:0;
    const y=hit[i-size]&&hit[i+size]?(height[i+size]-height[i-size])*.5*scale:0;
    const mul=127.5/sqrt(1+x*x+y*y);
    normal[t]=byte(127.5+mul*x);normal[t+1]=byte(127.5+mul*y);normal[t+2]=byte(127.5+mul);
  }
  // Extrude island texels into unused space for mip filtering. Do not bleed across islands.
  for(let k=1;k<=6;k++)for(let q=size+1;q<length-size-1;q++)if(hit[q]===k){
    for(const j of [q-1,q+1,q-size,q+size])if(!hit[j]){
      hit[j]=k+1;
      for(const buf of [normal,color,mr]){
        buf[3*j]=buf[3*q];buf[3*j+1]=buf[3*q+1];buf[3*j+2]=buf[3*q+2];
      }
    }
  }
  assert(filled>length*.12,'Empty texture atlas');
  const maps=[color,mr,normal].map(data=>png({w:size,h:size,data},4));
  return {maps,scale,filled,size};
}
