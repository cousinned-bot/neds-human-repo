// Sweep out from a moving centreline. Bucket by height so an additional
// subdivision of the portrait does not require testing every face per ray.
import { Vector3, Ray } from '../../vendor/three/build/three.module.js';
import { abs,add,at,clamp,cos,fade,floor,hypot,lerp,max,min,mix,PI,sin,solid,
  Surface,surface,tau,tone,scale,sub,unit,gauss } from './geom.mjs';

export function scalp(ctx){
  const {face,hair}=ctx.profile,[cx,eye,,,,,half,cz]=face;
  const rear=cz-5,buckets=new Map(),pts=[];
  for(const m of ctx.head){
    const P=m.p.map(p=>new Vector3(...p));pts.push(...P);
    for(let i=0;i<m.faces.length;i+=3){
      const tri=m.faces.slice(i,i+3).map(j=>P[j]);
      const ys=tri.map(q=>q.y);
      for(let h=floor(min(...ys)/4);h<=floor(max(...ys)/4);h++){
        if(!buckets.has(h))buckets.set(h,[]);
        buckets.get(h).push(tri);
      }
    }
  }
  const top=pts.reduce((a,b)=>a.y<b.y?a:b),height=top.y;
  const ray=new Ray(),out=new Vector3();
  const line=hair.line.map((h,i)=>[i/(hair.line.length-1),h]);
  const n=112,m=40,table=[];
  const style=hair.style,frizzy=style==='friar',puff=style==='afro',coil=style==='coil';
  const swept=['bun','twin','braid'].includes(style);
  const crown=Math.max(0,height-hair.start);
  for(let i=0;i<=m;i++){
    const v=i/m,row=[];
    for(let j=0;j<n;j++){
      const a=(j/n-.5)*tau,s=sin(a),c=cos(a);
      const contour=at(line,abs(a)/PI)[0];
      const around=gauss((abs(a)-1.48)/.26);
      const rim=max(height+1,contour-around*max(0,contour-eye+11))+
        sin(a*9)*1.4+sin(a*14)*.62+.58*sin(a*29);
      const y=mix(height+.14,rim,1-cos(v*PI/2));
      const origin=lerp(top.toArray(),[cx,y,rear],fade(height-12,eye-8,y));
      origin[1]=y;
      ray.origin.set(...origin);ray.direction.set(s,0,c);
      let r=Infinity;
      for(const [A,B,C] of buckets.get(floor(y/4))||[]){
        if(ray.intersectTriangle(A,B,C,false,out)){
          const d=out.distanceTo(ray.origin);
          if(d>1&&d<r)r=d;
        }
      }
      if(!Number.isFinite(r))r=(half+(1-abs(s))*14)*Math.sqrt(max(.001,1-((y-eye)/(eye-height))**2));
      if(!i)r=.05;
      row.push({o:origin,r,a,s,c,y});
    }
    table.push(row);
  }
  const grid=table.map((row,i)=>row.map(({o,r,a,s,c,y},j)=>{
    const v=i/m;
    let smooth=0;
    for(let k=-2;k<=2;k++)smooth+=(3-abs(k))*row[(j+n+k)%n].r/9;
    const nearEar=gauss((abs(a)-1.54)/.39)*fade(eye-37,eye+8,y);
    const landing=fade(.68,.99,v);
    const fly=sin(a*6+2*v+.67*sin(4*a+4*v))+.51*sin(a*15-5*v)+.26*cos(a*24+11*v);
    let pad=hair.extra??9;
    if(puff)pad=16+4.5*cos(a-1.1)*v+3*sin(a*12+sin(v*13));
    if(coil)pad=9.1;
    if(style==='wave')pad=1.75;
    if(swept)pad*=.648;
    if(puff||coil)pad*=1+(hair.volume??0)*1.08;
    if(frizzy)pad*=fade(.32,1.34,abs(a));
    const bias=frizzy?fade(.57,1.41,abs(a)):1;
    const taper=style==='pink'?fade(.57,1,v):puff||coil?fade(.62,.99,v):landing;
    const radial=mix(r,smooth,.76)+mix(pad,style==='pink'?-1.32:-2.48,taper)*fade(0,.56,v)*bias+
      fly*(style==='pink'?.38:1.26)*v-5*nearEar;
    const lift=(style==='wave'?max(1,crown-6.3):swept?max(1,crown-3.2):crown+1.2)*(1-fade(0,puff?.87:.81,v));
    const full=frizzy?fade(.05,.64,v)*bias:1;
    const forward=fade(.09,.62,v)*(1-fade(.62,1,v));
    const pos=add(o,[s*radial,-lift*full-1.91*fly*forward,radial*c]);
    if(frizzy)pos[1]+=4.3*(1-full);
    return pos;
  }));
  return (a,v,lift=0)=>{
    const x=((a/tau+.5)%1+1)%1*n,y=clamp(v)*m;
    const i=min(floor(y),m-1),j=floor(x),k=(j+1)%n;
    const point=row=>lerp(row[j],row[k],x-j);
    const p=lerp(point(grid[i]),point(grid[i+1]),y-i);
    return add(p,scale(unit([p[0]-cx,p[1]-eye,p[2]-rear]),lift));
  };
}
export function cap(ctx,base){
  const {hair}=ctx.profile;
  const shell=new Surface(ctx,'Hair foundation','hair');
  const head=solid('Head'),cut=hair.style==='friar';
  const split=['bun','bob','twin','braid'].includes(hair.style)&&ctx.profile.skin;
  surface(shell,split?224:112,40,(u,v)=>{
    const a=tau*(u-.5);
    const p=base(a,v);
    const d=(hair.style==='pink'?.81+.52*fade(.63,.96,v):.71)+.059*cos(27*a+2*sin(9*v))+.12*sin(9*a-5*v)+.091*cos(4*a+12*v);
    if(cut&&abs(a)<.92)p[1]+=10;
    let color=tone(hair.tone,d);
    if(split){
      const side=abs(p[0]-ctx.profile.face[0]+.29*cos(v*13));
      const part=gauss(side/1.52)*fade(.32,.872,v)*fade(.44,.13,abs(a));
      color=lerp(color,tone(ctx.profile.skin,.918),part);
    }
    return {p,w:head,color};
  },{seam:true});
  return shell;
}
