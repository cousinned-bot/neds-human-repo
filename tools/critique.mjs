// Geometry and appearance checks are separate. These are diagnostics, never a perceptual score.
import assert from 'node:assert/strict';
import { parseArgs } from 'node:util';
import { pick,input,fresh,digest } from './studio/files.mjs';
import { decodePNG } from './studio/png.mjs';
const {min,max,abs,round}=Math;
const ratio=(a,b)=>a/max(1,b);
const mean=a=>a.reduce((s,v)=>s+v,0)/a.length;
const result=v=>Number(v.toFixed(4));
const {positionals,values}=parseArgs({allowPositionals:true,options:{profiles:{type:'string'},ids:{type:'string'}}});
assert(positionals.length===4,
  'node tools/critique.mjs reference-directory target-proof candidate-proof new-directory [--ids 01-mira]');
const [plates,target,trial,dest]=positionals;
const list=pick(values.ids,values.profiles),write=fresh(dest);
const records=dir=>new Map(JSON.parse(input(dir,'report.json')).models.map(row=>[row.id,row]));
const lhs=records(target),rhs=records(trial);
function importShot(dir,record,name) {
  const {sha256,width,height}=record.views[name];
  const bytes=input(dir,record.id+'-'+name+'.png');
  assert.equal(digest(bytes),sha256);
  const img=decodePNG(bytes);
  assert(img.w===width&&img.h===height&&img.n===4);
  return img;
}
// Flood only the border-connected neutral background, retaining white shirt fronts and
// isolated dark interior pixels. Straight-through alpha is available for the front mask.
function foreground({w,h,data,n},kind='shot') {
  const out=new Uint8Array(w*h);
  if(kind==='mask'){
    for(let i=0;i<out.length;i++)out[i]=data[i*n+3]>127?1:0;
    return out;
  }
  const todo=new Int32Array(w*h);
  let count=0;
  const visit=i=>{
    if(out[i])return;
    const j=i*n;
    if(kind==='plate'?min(data[j],data[j+1],data[j+2])>=228:
      max(abs(data[j]-data[0]),abs(data[j+1]-data[1]),abs(data[j+2]-data[2]))<=2){
      todo[count++]=i;out[i]=1;
    }
  };
  for(let i=0;i<w;i++){visit(i);visit(w*(h-1)+i)}
  for(let j=0;j<h;j++){visit(j*w);visit(j*w+w-1)}
  for(let k=0;k<count;k++) {
    const i=todo[k],x=i%w;
    if(x)visit(i-1);if(x+1<w)visit(i+1);
    if(i>=w)visit(i-w);if(i<out.length-w)visit(i+w);
  }
  for(let i=0;i<out.length;i++)out[i]=1-out[i];
  return out;
}
function plateMask(id,spec){
  const src=decodePNG(input(plates,id+'.png')),M=foreground(src,'plate');
  const {width:w,height:h,span}=spec;
  let l=src.w,t=src.h,r=-1,b=-1;
  for(let y=0,i=0;y<src.h;y++)for(let x=0;x<src.w;x++,i++)if(M[i]){
    l=min(x,l);r=max(x,r);t=min(t,y);b=max(b,y);
  }
  const out=new Uint8Array(w*h),scale=(b+1-t)*span/h;
  for(let j=0,i=0;j<h;j++)for(let x=0;x<w;x++,i++){
    const u=round((l+r)*.5+(x+.5-w/2)*scale),v=round((b+t)*.5+(j+.5-h/2)*scale);
    if(v>=0&&v<src.h&&u>=0&&u<src.w)out[i]=M[v*src.w+u];
  }
  return out;
}
function overlap(A,B) {
  let intersection=0,union=0;
  assert.equal(A.length,B.length);
  for(let i=0;i<A.length;i++){intersection+=A[i]&B[i];union+=A[i]|B[i]}
  return result(100*ratio(intersection,union));
}
// Areas dominated by long horizontal bands are a recurring single-view failure.
// Count 11x11 interior windows with appreciable vertical variation and little horizontal detail.
function grain({w,h,data},mask){
  const Y=new Float32Array(w*h);
  for(let i=0;i<Y.length;i++)Y[i]=.25*data[4*i]+.6*data[4*i+1]+.15*data[4*i+2];
  let count=0,bands=0,grad=0,active=0;
  for(let y=6;y<h-6;y+=5)for(let x=6;x<w-6;x+=5){
    let dx=0,dy=0,n=0;
    for(let v=y-5;v<=y+5;v+=2)for(let u=x-5;u<=x+5;u+=2){
      const k=v*w+u;
      if(mask[k]&&mask[k-1]&&mask[k+1]&&mask[k-w]&&mask[k+w]){
        dx+=abs(Y[k+1]-Y[k-1]);dy+=abs(Y[k+w]-Y[k-w]);n++;
      }
    }
    if(n!==36)continue;
    count++; dx/=n;dy/=n;
    if(dy>4&&dy>4*dx)bands++;
    if(dx+dy>=7)active++;
    grad+=dx+dy;
  }
  return {bands:result(100*ratio(bands,count)),detail:result(100*ratio(active,count)),gradient:result(ratio(grad,count))};
}
function compare(id){
  const a=lhs.get(id),b=rhs.get(id);
  assert(a&&b,'Missing proof '+id);
  const ref=plateMask(id,a.views.mask);
  const maskA=foreground(importShot(target,a,'mask'),'mask'),maskB=foreground(importShot(trial,b,'mask'),'mask');
  const out={id,target:a.sha256,candidate:b.sha256,
    trianglePercent:result(100*b.triangles/a.triangles),bytePercent:result(100*b.glbBytes/a.glbBytes),
    targetFrontToPlate:overlap(maskA,ref),frontToPlate:overlap(maskB,ref),
    frontToTarget:overlap(maskA,maskB),views:{}};
  for(const tag of ['front','profile','back','quarter','clay','detail','face','bust','side','sculpt','boots','turn']){
    if(!a.views[tag]||!b.views[tag])continue;
    const {sha256:x,nonempty:m,...one}=a.views[tag],{sha256:y,nonempty:n,...two}=b.views[tag];
    assert.deepEqual(one,two);
    const A=importShot(target,a,tag),B=importShot(trial,b,tag);
    const M=tag==='front'?maskA:foreground(A),N=tag==='front'?maskB:foreground(B);
    const interiorA=grain(A,M),interiorB=grain(B,N);
    let error=0,count=0;
    for(let k=0;k<M.length;k++)if(M[k]&&N[k]){
      for(let l=4*k;l<4*k+3;l++){error+=abs(A.data[l]-B.data[l]);count++}
    }
    out.views[tag]={overlap:overlap(M,N),rgbError:result(ratio(error,count)),target:interiorA,candidate:interiorB};
  }
  return out;
}
const models=list.map(({id})=>compare(id));
const summarize=f=>result(mean(models.map(f)));
const totals=Object.fromEntries(['targetFrontToPlate','frontToPlate','frontToTarget','trianglePercent','bytePercent']
  .map(k=>[k,summarize(r=>r[k])]));
for(const tag of Object.keys(models[0].views)){
  totals[tag]={overlap:summarize(r=>r.views[tag].overlap),rgbError:summarize(r=>r.views[tag].rgbError),
    bands:summarize(r=>r.views[tag].candidate.bands),targetBands:summarize(r=>r.views[tag].target.bands),
    detail:summarize(r=>r.views[tag].candidate.detail),targetDetail:summarize(r=>r.views[tag].target.detail)};
}
write('comparison.json',{models,means:totals});
console.table(models.map(m=>({id:m.id,plate:m.frontToPlate,profile:m.views.profile?.overlap,bands:m.views.profile?.candidate.bands,
  rear:m.views.back?.rgbError,clay:m.views.clay?.candidate.detail})));
console.log(totals.frontToPlate,totals.profile,totals.back);
