// Turn whatever an image model returns (any size, PNG or JPEG or WebP, soft
// floor shadow, off-white paper) into the two exact plates the studio reads:
// a 1024 x 1536 front and a 1254 x 1254 sheet with the back on the left and a
// left-facing profile on the right. Everything after decoding is plain,
// deterministic arithmetic, so equal inputs give equal plates.
import assert from 'node:assert/strict';
import {inStudio} from '../compare-characters.mjs';
import {decodePNG,png} from './png.mjs';

export const FRONT={w:1024,h:1536,top:15,sole:1520};
export const SHEET={w:1254,h:1254,top:15,sole:1235,back:416,side:966,split:776};
const {min,max,round,floor,abs}=Math;

// Chrome is the only decoder this project already depends on.
export async function decodeAll(buffers){
  const out=buffers.map(b=>{
    try{const i=decodePNG(b);return i.n>=3?i:null}catch{return null}
  });
  const todo=out.map((v,i)=>v?-1:i).filter(i=>i>=0);
  if(!todo.length)return out;
  const files=new Map();
  await inStudio(files,async(page,origin)=>{
    for(const i of todo)files.set(origin+'image-'+i,{contentType:kind(buffers[i]),body:buffers[i]});
    for(const i of todo){
      const data=await page.evaluate(async url=>{
        const im=new Image();im.src=url;await im.decode();
        const c=document.createElement('canvas');
        const s=Math.min(1,Math.sqrt(16e6/(im.width*im.height)));
        c.width=Math.floor(im.width*s);c.height=Math.floor(im.height*s);
        const g=c.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,c.width,c.height);
        g.imageSmoothingQuality='high';g.drawImage(im,0,0,c.width,c.height);
        return c.toDataURL('image/png').split(',')[1];
      },origin+'image-'+i);
      out[i]=decodePNG(Buffer.from(data,'base64'));
    }
  });
  return out;
}
function kind(b){
  if(b[0]===0xff&&b[1]===0xd8)return 'image/jpeg';
  if(b.toString('latin1',1,4)==='PNG')return 'image/png';
  if(b.toString('latin1',8,12)==='WEBP')return 'image/webp';
  throw Error('Expected a PNG, JPEG or WebP image');
}

// Flood in from the border through anything pale and colourless. A contact
// shadow is a grey ramp, so near the floor a darker grey still counts as paper.
export function clean(img,{paper=222,shadow=150,tint=16}={}){
  const {w,h,n,data}=img,size=w*h,rgb=new Uint8Array(size*3),seen=new Uint8Array(size);
  for(let i=0;i<size;i++)for(let c=0;c<3;c++)rgb[i*3+c]=data[i*n+c];
  const queue=new Int32Array(size);let k=0;
  const visit=q=>{
    if(seen[q])return;
    const a=rgb[q*3],b=rgb[q*3+1],c=rgb[q*3+2],lo=min(a,b,c),hi=max(a,b,c);
    const limit=floor(q/w)>h*.86?shadow:paper;
    if(lo<limit||hi-lo>tint)return;
    seen[q]=1;queue[k++]=q;
  };
  for(let x=0;x<w;x++){visit(x);visit(size-w+x)}
  for(let y=0;y<h;y++){visit(y*w);visit(y*w+w-1)}
  for(let i=0;i<k;i++){
    const q=queue[i],x=q%w;
    if(x)visit(q-1);if(x<w-1)visit(q+1);if(q>=w)visit(q-w);if(q+w<size)visit(q+w);
  }
  // Label what is left. Specks and stray marks go, the figures stay.
  const label=new Int32Array(size),parts=[];
  for(let s=0;s<size;s++){
    if(seen[s]||label[s])continue;
    const id=parts.length+1,box={id,area:0,x0:w,x1:0,y0:h,y1:0};
    let head=0;k=0;label[s]=id;queue[k++]=s;
    while(head<k){
      const q=queue[head++],x=q%w,y=floor(q/w);
      box.area++;box.x0=min(box.x0,x);box.x1=max(box.x1,x);box.y0=min(box.y0,y);box.y1=max(box.y1,y);
      for(const t of [x?q-1:-1,x<w-1?q+1:-1,q-w,q+w])
        if(t>=0&&t<size&&!seen[t]&&!label[t]){label[t]=id;queue[k++]=t}
    }
    parts.push(box);
  }
  parts.sort((a,b)=>b.area-a.area);
  return {w,h,rgb,label,parts};
}
// Copy one labelled figure into a white plate at a given scale. Each output
// pixel averages the source area it covers.
function place(src,ids,box,dst,{scale,x,y,flip=false}){
  const steps=max(1,Math.ceil(1.5/scale)),{w,h,rgb,label}=src;
  const wide=(box.x1-box.x0+1)*scale,tall=(box.y1-box.y0+1)*scale;
  for(let v=floor(y);v<y+tall+1;v++)for(let u=floor(x);u<x+wide+1;u++){
    if(u<0||v<0||u>=dst.w||v>=dst.h)continue;
    let r=0,g=0,b=0,hit=0;
    for(let j=0;j<steps;j++)for(let i=0;i<steps;i++){
      let X=(u+(i+.5)/steps-x)/scale;
      const Y=box.y0+(v+(j+.5)/steps-y)/scale;
      X=flip?box.x1+1-X:box.x0+X;
      const a=floor(X),c=floor(Y),q=c*w+a;
      if(a<0||c<0||a>=w||c>=h||!ids.has(label[q])){r+=255;g+=255;b+=255;continue}
      r+=rgb[q*3];g+=rgb[q*3+1];b+=rgb[q*3+2];hit++;
    }
    if(!hit)continue;
    const t=(v*dst.w+u)*3,m=steps*steps;
    dst.data[t]=round(r/m);dst.data[t+1]=round(g/m);dst.data[t+2]=round(b/m);
  }
}
const blank=({w,h})=>({w,h,data:Buffer.alloc(w*h*3,255)});
// A hand or a hat can be cut off from the body by a pale cuff. Keep every
// sizeable island whose box is over the main one.
function figure(src,main){
  const near=src.parts.filter(p=>p===main||p.area>main.area*.0008&&p.x0<main.x1&&p.x1>main.x0&&p.area<main.area*.4);
  const box={x0:min(...near.map(p=>p.x0)),x1:max(...near.map(p=>p.x1)),
    y0:min(...near.map(p=>p.y0)),y1:max(...near.map(p=>p.y1))};
  return {ids:new Set(near.map(p=>p.id)),box};
}
function middle(src,{ids,box}){
  // Centre on the head and the feet, not on the hands.
  const {w,label}=src,mids=[],tall=box.y1-box.y0;
  for(const [a,b] of [[.03,.09],[.9,.96]])for(let y=round(box.y0+a*tall);y<box.y0+b*tall;y+=3){
    let l=-1,r=0;
    for(let x=box.x0;x<=box.x1;x++)if(ids.has(label[y*w+x])){if(l<0)l=x;r=x}
    if(l>=0)mids.push((l+r)/2);
  }
  mids.sort((a,b)=>a-b);
  return mids[mids.length>>1]??(box.x0+box.x1)/2;
}
// The outline of a photo or a painting blends into the paper over a few
// pixels. That pale rim would be stretched over every flank and shoulder, so
// give it the colour found just inside.
const DEEP=7;
function rim(dst){
  const {w,h,data}=dst,n=data.length/(w*h),size=w*h,depth=new Uint8Array(size),near=new Int32Array(size).fill(-1);
  const queue=new Int32Array(size);let k=0;
  const paper=q=>min(data[q*n],data[q*n+1],data[q*n+2])>=227;
  const put=q=>{if(!depth[q]&&paper(q)){depth[q]=9;queue[k++]=q}};
  for(let x=0;x<w;x++){put(x);put(size-w+x)}
  for(let y=0;y<h;y++){put(y*w);put(y*w+w-1)}
  const around=(q,f)=>{const x=q%w;if(x)f(q-1);if(x<w-1)f(q+1);if(q>=w)f(q-w);if(q+w<size)f(q+w)};
  for(let i=0;i<k;i++)around(queue[i],put);
  let edge=Array.from(queue.subarray(0,k));const rings=[];
  for(let d=1;d<=DEEP;d++){
    const next=[];
    for(const q of edge)around(q,t=>{if(!depth[t]){depth[t]=d;next.push(t)}});
    rings.push(next);edge=next;
  }
  for(const q of rings[DEEP-1])near[q]=q;
  for(let d=DEEP-2;d>=0;d--)for(const q of rings[d]){
    around(q,t=>{if(near[q]<0&&near[t]>=0&&depth[t]===d+2)near[q]=near[t]});
    if(near[q]<0)continue;
    const a=q*n,b=near[q]*n,l=i=>.25*data[i]+.6*data[i+1]+.15*data[i+2];
    const grey=i=>1-min(data[i],data[i+1],data[i+2])/max(data[i],data[i+1],data[i+2],1);
    if(l(a)>l(b)+10||l(a)>l(b)-6&&grey(a)<grey(b)*.8)for(let c=0;c<3;c++)data[a+c]=data[b+c];
  }
  return dst;
}
export function frontPlate(img,options){
  const src=clean(img,options),main=src.parts[0];
  assert(main&&main.area>img.w*img.h*.05,'No figure found on the front image');
  const f=figure(src,main),scale=(FRONT.sole-FRONT.top)/(f.box.y1-f.box.y0+1),dst=blank(FRONT);
  const x=FRONT.w/2-(middle(src,f)-f.box.x0)*scale;
  assert(x>=2&&x+(f.box.x1-f.box.x0)*scale<=FRONT.w-2,
    'The arms do not fit the plate. Use an A-pose with the hands about 30 degrees from the body');
  place(src,f.ids,f.box,dst,{scale,x,y:FRONT.top});
  // Where a source pixel landed, so landmarks read off the original still work.
  const map={scale:+scale.toFixed(6),dx:+(x-f.box.x0*scale).toFixed(3),dy:+(FRONT.top-f.box.y0*scale).toFixed(3)};
  return {buffer:png(rim(dst),8),map};
}
// The toes point the way the figure faces.
function facesRight(src,f){
  const {w,label}=src,tall=f.box.y1-f.box.y0;
  const mid=(a,b)=>{let s=0,n=0;
    for(let y=round(f.box.y0+a*tall);y<f.box.y0+b*tall;y++)for(let x=f.box.x0;x<=f.box.x1;x++)
      if(f.ids.has(label[y*w+x])){s+=x;n++}
    return s/n};
  return mid(.965,.995)>mid(.86,.92);
}
// Accept one sheet with two figures or two separate images.
export function sheetPlate({turnaround,back,side},options){
  let B,S;
  if(turnaround){
    const src=clean(turnaround,options),[a,b]=src.parts;
    assert(a&&b&&b.area>a.area*.25,'Expected two separate figures on the turnaround');
    const [l,r]=[a,b].sort((p,q)=>p.x0-q.x0);
    B=[src,figure(src,l)];S=[src,figure(src,r)];
    // The back view shows both arms, so it is the wider of the two.
    if(r.x1-r.x0>(l.x1-l.x0)*1.15)[B,S]=[S,B];
  }else{
    assert(back&&side,'Give a turnaround, or both a back and a side image');
    const one=img=>{const s=clean(img,options);return [s,figure(s,s.parts[0])]};
    B=one(back);S=one(side);
  }
  const dst=blank(SHEET);
  const draw=([src,f],centre,flip)=>{
    const scale=(SHEET.sole-SHEET.top)/(f.box.y1-f.box.y0+1);
    const wide=(f.box.x1-f.box.x0)*scale,m=(middle(src,f)-f.box.x0)*scale;
    const x=centre(wide,m);
    place(src,f.ids,f.box,dst,{scale,x,y:SHEET.top,flip});
    return [x,x+wide];
  };
  const b=draw(B,(w,m)=>max(4,SHEET.back-m),false);
  const s=draw(S,w=>SHEET.side-w/2,facesRight(...S));
  assert(b[1]+6<s[0]&&s[1]<SHEET.w-3,'The back and side figures overlap on the sheet');
  return {buffer:png(rim(dst),8),split:round((b[1]+s[0])/2)};
}
