// Light visibility and the shape of the nasal opening are measured on the
// finished sculpt. Use the same measurements across heads, independent of
// sex, beard, skin colour, or the name of a character.
import {visibility} from '../../src/studio/visibility.mjs';
import {project} from '../../src/studio/contact.mjs';
import {abs,max,min,clamp,gauss,fade,cross,dot,sub,floor,mix} from '../../src/studio/geom.mjs';
import {luma} from './materials.mjs';

// Fit the silhouette only where the image is an unobstructed cranium.
// A hat, hair, or the top of an ear would be a poor guide to skull width.
export function matchCrown(ctx,head){
  const {profile:p,front}=ctx;
  if(p.hair?.style!=='bald'||!front.inside)return;
  const [cx,eye,,,,,half]=p.face;
  const y0=Math.ceil(p.cranium??p.top),y1=floor(eye-5),n=y1-y0+1;
  if(n<29||half<32)return;
  const radius=new Float64Array(n);
  for(const m of head){
    const f=m.faces;
    for(let i=0;i<f.length;i++){
      const a=m.p[f[i]],b=m.p[f[i%3===2?i-2:i+1]];
      if(a[1]===b[1])continue;
      const lo=max(y0,Math.ceil(min(a[1],b[1]))),hi=min(y1,max(a[1],b[1]));
      for(let y=lo;y<=hi;y++){
        const d=abs(mix(a[0],b[0],(y-a[1])/(b[1]-a[1]))-cx);
        radius[y-y0]=max(radius[y-y0],d);
      }
    }
  }
  const ratio=radius.map((r,i)=>{
    if(r<half*.195||!front.inside(cx,y0+i))return 1;
    let sum=0;
    for(const side of [-1,1]){
      let w=0;
      while(w<half*1.28&&front.inside(cx+side*(w+.5),y0+i))w++;
      if(w>half*1.125||w<r*.74||w>r*1.24)return 1;
      sum+=w/2;
    }
    return clamp(sum/r,.87,1.073);
  });
  // Symmetric, positive scales preserve the crown centreline and y/z
  // coordinates. Attenuate above the eyebrows before reaching the eyes.
  const smooth=ratio.map((_,i)=>{
    let h=0,s=0;
    for(let k=-8;k<=8;k++){
      const w=gauss(k/5);
      h+=ratio[clamp(i+k,0,n-1)]*w;
      s+=w;
    }
    return h/s;
  });
  for(const m of head){
    for(const q of m.p){
      const [x,y]=q,t=clamp(y-y0,0,n-1),a=floor(t),b=min(a+1,n-1);
      const r=mix(smooth[a],smooth[b],t-a);
      const mask=fade(eye+12,eye-12,y)*fade(.28,.69,abs(x-cx)/half);
      q[0]+=mask*(r-1)*(x-cx);
    }
    m.n=null;
  }
  ctx.crownRange=[min(...smooth),max(...smooth)];
}

export function shadeHead(ctx){
  const {profile:p,front,head}=ctx;
  const [cx,,,nose,mouth,,,cz]=p.face;
  const ambient=visibility(head);
  const surfaces=head.map((m,k)=>{
    const values=ambient[k];
    const w=m.p.map((_,i)=>[['open',values[i]],['shade',1-values[i]]]);
    return {p:m.p,faces:m.faces,w};
  });
  // Estimate a local translation by comparing the dark tissue in the
  // source to the least exposed part of the nose. Reduce a possible
  // moustache influence by favouring the expected position on each side.
  const ray=project(surfaces);
  let darkest=Infinity,brightest=-Infinity,peak=0;
  const samples=[];
  for(let y=nose-15;y<nose+5;y+=.5){
    const width=p.features?.noseWidth??1;
    for(let dx=4;dx<=min(18,width*15);dx+=.5){
      const q=ray(cx+dx,y);
      if(!q||q.p[2]<cz+49)continue;
      const shade=q.w.find(v=>v[0]==='shade')?.[1]??0;
      const value=.5*(luma(front.get(cx+dx,y))+luma(front.get(cx-dx,y)));
      peak=max(peak,shade);darkest=min(darkest,value);brightest=max(brightest,value);
      samples.push([shade,value,dx,y]);
    }
  }
  if(!samples.length||peak<.24||brightest-darkest<27)return;
  let ax=0,ay=0,a=0,px=0,py=0,w=0;
  for(const [occlusion,color,x,y] of samples){
    const u=max(0,occlusion/peak-.72)**2*gauss((x-9)/5.66);
    const v=max(0,(brightest-color)/(brightest-darkest)-.87)**1.28*gauss((x-9)/7);
    ax+=x*u;ay+=y*u;a+=u;
    px+=x*v;py+=y*v;w+=v;
  }
  if(a<.15||w<.16)return;
  const center=ax/a,level=ay/a;
  const du=clamp(px/w-center,-2,2),dv=clamp(py/w-level,-3,6.5);
  const bottom=min(level+17,mouth-3);
  const map=(x,y,depth)=>{
    if(depth<33||y<level-19||y>=bottom)return 0;
    const d=abs(x-cx);
    return fade(33,64,depth)*fade(center+18,center+5,d)*
      fade(level-18,level-3,y)*fade(bottom,level+2,y);
  };
  ctx.nasal={du,dv,center,level,map};
}

// Fit the three-dimensional cavity to the guide. Move the aperture, its
// globe and both lip edges as complete regions. A scalar movement limit
// keeps the remap one-to-one through steep contours.
export function alignFeatures(ctx){
  const {profile:p,nasal,registration}=ctx;
  const [cx,,,,,,,cz]=p.face;
  const patches=ctx.parts.filter(m=>['Face','Eyes','Mouth','Eyelids','Lashes'].includes(m.name));
  const field=([x,y,z])=>{
    const w=nasal?.map(x,y,z-cz)??0;
    const d=registration.at(x,y)*fade(29,58,z-cz)*(1-w);
    return [w?Math.sign(x-cx)*fade(0,6,abs(x-cx))*w*nasal.du:0,d+(w?nasal.dv*w:0),0];
  };
  const shifts=patches.map(m=>m.p.map(field));
  let amount=.91,lowest=1;
  for(;;){
    lowest=1;
    for(const [k,m] of patches.entries()){
      const delta=shifts[k];
      const dest=m.p.map(([x,y,z],i)=>[x+delta[i][0]*amount,y+delta[i][1]*amount,z]);
      const F=m.faces;
      const normal=(xyz,i,j,k)=>cross(sub(xyz[j],xyz[i]),sub(xyz[k],xyz[i]));
      for(let j=0;j<F.length;j+=3){
        const a=F[j],b=F[j+1],c=F[j+2];
        if(!delta[a][0]&&!delta[a][1]&&!delta[b][0]&&!delta[b][1]&&!delta[c][0]&&!delta[c][1])continue;
        const n=normal(m.p,a,b,c),s=dot(n,n);
        if(s<1e-13)continue;
        const t=normal(dest,a,b,c);
        lowest=min(lowest,dot(n,t)/s);
      }
    }
    if(lowest>.33)break;
    amount*=.77;
    if(amount<.01)throw Error('Unable to register facial features');
  }
  for(const [i,m] of patches.entries()){
    const delta=shifts[i];
    m.p=m.p.map(([x,y,z],j)=>[x+delta[j][0]*amount,y+delta[j][1]*amount,z]);
    m.n=null;
  }
  ctx.fitted={amount,lowest};
}

// Keep the small-radius facial pass for pores, the ear and the recesses
// around the nose. Add a broader pass for garment contact, hairline and
// collar shadow. Use just the underlying hair volumes as occluders. A
// short loose fibre should never paint a lasting shadow across the brow.
export function contactShade(ctx){
  const shells=new Set(['Beard volume','Bob underlayer','Hair foundation','Chignon']);
  const parts=ctx.parts.filter(m=>m.faces.length&&
    !(m.finish==='hair'&&!shells.has(m.name))&&
    !['Eyes','Eyelids','Mouth'].includes(m.name));
  const lit=visibility(parts,{directions:44,size:662,reach:116});
  for(const [k,m] of parts.entries()){
    if(!m.tile)continue;
    const sample=lit[k],prior=m.access;
    const strength=m.name==='Face'?.56:m.name==='Throat'?.76:.787;
    m.access=sample.map((v,i)=>{
      const w=1-strength*(1-v);
      return prior?min(w,prior[i]):w;
    });
  }
  // At a UV boundary the visible portion of the hemisphere is the same
  // on both sides. Average after filtering each chart's own neighbours.
  const joins=new Map();
  for(const m of parts){
    if(!m.access||!(m.name==='Throat'||m.name==='Face'))continue;
    for(const [i,p] of m.p.entries()){
      const key=p.map(v=>Math.round(v*1e4)).join('/');
      if(!joins.has(key))joins.set(key,[]);
      joins.get(key).push([m,i]);
    }
  }
  for(const row of joins.values()){
    if(row.length===1)continue;
    const v=row.reduce((s,[m,i])=>s+m.access[i],0)/row.length;
    for(const [m,i] of row)m.access[i]=v;
  }
}
