// Direct checks against the original plate. A single 2D translation and
// uniform scale are allowed per head. No fitting of individual features.
// Both models were textured from the same source, so this measures frontal
// registration and contrast retention only, never artistic merit or depth.
import assert from 'node:assert/strict';
import {parseArgs} from 'node:util';
import { pick, input, fresh, digest, profileInput } from './studio/files.mjs';
import {decodePNG} from './studio/png.mjs';
const {abs,min,max,round,sqrt,floor}=Math;
const {values,positionals}=parseArgs({allowPositionals:true,options:{profiles:{type:'string'},ids:{type:'string'}}});
assert([3,4].includes(positionals.length),'node tools/likeness.mjs plates [benchmark-proof] trial-proof output [--ids list]');
const [refs,...rest]=positionals,out=rest.pop(),trial=rest.pop(),benchmark=rest.pop();
const models=pick(values.ids,values.profiles),write=fresh(out),dirs=benchmark?{benchmark,trial}:{trial};
const reports=new Map(Object.values(dirs).map(dir=>[dir,new Map(
  JSON.parse(input(dir,'report.json')).models.map(m=>[m.id,m]))]));
const mean=a=>a.reduce((s,v)=>s+v,0)/a.length;
const precision=x=>+x.toFixed(4);
function sample(image){
  const {data,n,w,h}=image;
  const b=new Float32Array(w*h);
  for(let i=0;i<w*h;i++)b[i]=.25*data[i*n]+.6*data[i*n+1]+.15*data[i*n+2];
  return (x,y)=>{
    const u=floor(x),v=floor(y),r=x-u,t=y-v,i=v*w+u;
    assert(u>=0&&u<w-1&&v>=0&&v<h-1);
    return (b[i]*(1-r)+b[i+1]*r)*(1-t)+(b[i+w]*(1-r)+b[i+w+1]*r)*t;
  };
}
function samples({face},src){
  const [cx,eye,span,nose,mouth,chin,half]=face;
  const out=[];
  for(let y=eye-43;y<=chin-8;y+=2){
    const frac=(y-eye)/(chin-eye);
    const w=half*(.868-.33*max(0,frac)**2);
    for(let u=-w;u<=w;u+=2){
      const x=round(u),d=abs(x);
      const area=abs(d-span*.5)<18&&abs(y-eye)<11?'eyes':
        abs(d-span*.52)<23&&y<eye-7&&y>eye-27?'brow':
        abs(y-nose)<15&&d<19?'nose':abs(y-mouth)<12&&d<27?'lips':'skin';
      out.push([x,y,src(x+cx,y),area]);
    }
  }
  return out;
}
function compare(rows,source,tx,ty,s){
  let a=0,b=0,c=0,d=0,e=0,sad=0;
  for(let i=0;i<rows.length;i++){
    const p=rows[i],A=p[2],B=source(tx+s*p[0],ty+s*p[1]);
    a+=A;b+=B;c+=A*A;d+=B*B;e+=A*B;sad+=abs(A-B);
  }
  const n=rows.length;
  const va=max(.01,c/n-(a/n)**2),vb=max(.01,d/n-(b/n)**2);
  return {corr:(e/n-a*b/(n*n))/sqrt(va*vb),brightness:(b-a)/n,contrast:sqrt(vb/va),absolute:sad/n};
}
function check(profile,id,rows,dir){
  const bytes=input(dir,id+'-face.png'),m=reports.get(dir).get(id),spec=m.views.face;
  assert.equal(digest(bytes),spec.sha256);
  assert(!spec.gray&&!spec.angle);
  const f=sample(decodePNG(bytes)),h=profile.sole-profile.top;
  const zoom=spec.height/(spec.span*h),wy=profile.top+h*(1-spec.y);
  const source=(x,y)=>f(spec.width*.5+zoom*x,spec.height*.5+zoom*(y-wy));
  const sparse=rows.filter((_,i)=>i%4===0);
  const middle=profile.face[3];
  const fit=(x,y,k)=>[x,y+(1-k)*middle,k];
  let best={x:0,y:0,k:1,score:-10};
  for(const step of [5,2,1,.5]){
    const b={...best};
    for(let i=-3;i<=3;i++)for(let j=-3;j<=3;j++)for(let l=-2;l<=2;l++){
      const x=b.x+step*i,y=b.y+step*j,k=b.k+step*l*.008;
      if(abs(x)>23||abs(y)>23||abs(k-1)>.131)continue;
      const {corr}=compare(sparse,source,...fit(x,y,k));
      if(corr>best.score)best={x,y,k,score:corr};
    }
  }
  const {x,y,k}=best,reg=fit(x,y,k);
  const result={sha256:m.sha256,dx:x,dy:y,scale:precision(k)};
  for(const region of ['face','eyes','brow','nose','lips','skin']){
    const s=region==='face'?rows:rows.filter(r=>r[3]===region);
    const v=compare(s,source,...reg);
    result[region]=Object.fromEntries(Object.entries(v).map(([key,x])=>[key,precision(x)]));
  }
  return result;
}
const results=models.map(({id})=>{
  const profile=JSON.parse(profileInput(values.profiles,id)),ref=input(refs,id+'.png');
  const rows=samples(profile,sample(decodePNG(ref)));
  return {id,source:digest(ref),...Object.fromEntries(Object.entries(dirs).map(([tag,dir])=>[tag,check(profile,id,rows,dir)]))};
});
const averages={};
for(const tag of Object.keys(dirs)){
  const avg=averages[tag]={};
  for(const key of ['face','eyes','brow','nose','lips','skin']){
    const items=results.map(r=>r[tag][key]);
    avg[key]=Object.fromEntries(Object.keys(items[0]).map(k=>[k,precision(mean(items.map(r=>r[k])))]));
  }
  console.log(tag,JSON.stringify(avg));
}
write('likeness.json',{note:'Frontal luma correlation after a single similarity alignment. Positive brightness means the rendered face is lighter than the art. This does not assess the sculpt.',averages,results});
