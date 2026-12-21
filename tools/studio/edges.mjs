// Pattern edges are measured from centre in plate units. Signed, asymmetric
// openings are useful for wrap coats. The seam is smooth until the panels part.
import { Ray,Triangle,Vector3 } from '../../vendor/three/build/three.module.js';
import { Surface,normWeights,surface,floor,gauss,blend,spline,at,abs,max,min,signed,tau,clamp,mix,fade,lerp,sin,cos,tone,tube } from '../../src/studio/geom.mjs';
export function slit(layer,y){
  const [start]=layer.opening[0];
  const [a,b]=at(layer.opening,y);
  const q=fade(start-136,start,y);
  return b===undefined?[-q*a,q*a]:[q*a,q*b];
}
export function sweep(layer,row,center,power){
  if(!layer.opening)return [-Math.PI,Math.PI];
  const {x,y,widths}=row;
  const angle=v=>{
    const d=v+center-x,w=widths[d<0?0:1];
    return Math.asin(signed(clamp(d/w,-.956,.956),1/power));
  };
  const [left,right]=slit(layer,y);
  return [angle(right),tau+angle(left)];
}
// Unroll a second band from the actual neckline to a lower section of the
// shirt. Fold back on the first third, then let both points hang free.
// Every seam vertex has exactly the same weights as the row it came from.
function turnCollar(ctx,{n,m,rows,M,layer},spec){
  const {width=41,rise=18,start=52,dye,thread}=spec;
  if(layer.opening||n%2||start<=0||start>=90)throw Error('Expected a closed neckline for a folded collar');
  const first=Math.round(n*(.5+start/360)),span=(n-first)*2,N=26;
  const row=(rows[m].y-rows[0].y)/m;
  const outer=new Surface(ctx,layer.name+' fold','cloth',{
    w:658,h:138,paint:(x,y,z,nx,ny,nz,u,v)=>{
      const uv=u*475+1.4*sin(v*5),d=min(u,1-u);
      const tweed=sin(uv*2.9)*cos(147*v)+.65*sin(.47*uv+v*4);
      const edge=min(d*416,76*(1-v));
      const wear=gauss((edge-1.6)/1.4)*(.61+.39*sin(7*v+.31*uv));
      const line=gauss((edge-4.37)/.85)*fade(-.65,.4,sin(2.47*(d<.012?69*v:uv)));
      const crown=gauss((v-.277)/.157);
      const stain=sin(.3*x+.33*y)*sin(.76*z+y*.97);
      const a=.885+.053*tweed+.086*stain+.069*sin(uv*.13+v)+.112*crown+.274*wear;
      return [...lerp(tone(dye,a),thread,.7*line),.798,0,.076*tweed+.211*line+.11*wear];
    }
  });
  const id=j=>(first+j)%n;
  const guides=Array.from({length:span+1},(_,j)=>{
    const a=id(j),ang=tau*(a/n-.5),c=cos(ang),s=sin(ang);
    const tip=fade(.57,0,min(j,span-j)*tau/n);
    const mid=fade(.28,.82,abs(s)),rear=fade(.13,-.67,c);
    const u=min(m-1,(width+tip*18.33-rear*5)/row),i=floor(u),f=u-i;
    const b=i*(n+1)+a,at=b+n+1;
    const root=M.p[a],dest=lerp(M.p[b],M.p[at],f),wt=blend(M.w[b],M.w[at],f);
    dest[0]+=s*(2+4*tip);dest[2]+=c*6+tip*5;
    dest[1]-=3.81+tip*6.08+rear*1.1;
    const shape=rise*(.72+.414*mid)*(1-.88*tip);
    const line=[root,
      [root[0]+s*1.12,root[1]-.91*shape-1,root[2]+c*1.12+tip*6],
      [root[0]+s*8.91,root[1]-shape,root[2]+c*9.36+tip*9],
      [mix(root[0],dest[0],.413)+s*4.3,mix(root[1],dest[1],.338)-shape*.58-3.9,
        mix(root[2],dest[2],.51)+c*4.5+tip*3],
      [mix(root[0],dest[0],.78)+s*1.56,mix(root[1],dest[1],.719)-3.07-1.46*tip,
        mix(root[2],dest[2],.81)+c*1.12],dest];
    return v=>{
      const p=spline(line,v);
      p[1]+=sin(Math.PI*v)*(.72*cos(7*ang+v)+.42*sin(16*ang+4*v));
      return {p,w:blend(M.w[a],wt,fade(.28,1,v))};
    };
  });
  surface(outer,span,N,(u,v,i,j)=>({...guides[j](v),attr:[u,v,0,0]}));
  const trim=new Surface(ctx,layer.name+' rolled edge','thread');
  const edge=(ids)=>{
    const path=ids.map(j=>outer.p[j]);
    const tint=t=>tone(dye,1.15+.15*sin(211*t));
    tube(trim,path,t=>1.15+.091*sin(t*56),tint,t=>outer.w[ids[Math.round(t*(ids.length-1))]],7);
  };
  edge(Array.from({length:span+1},(_,j)=>N*(span+1)+j));
  for(const j of [0,span])edge(Array.from({length:N+1},(_,i)=>i*(span+1)+j));
}
// Fit a raised neckline around the actual moving throat. Take the first
// skin hit along each spoke so a low jaw cannot drag the collar forward.
// Carry the skin weights as well as the offset up to the binding.
export function fitRim(ctx,{layer,rows,M,n,m,angles}){
  const fit=layer.binding?.fit;
  if(!fit)return;
  if(abs(angles[0][1]-angles[0][0]-tau)>1e-6)throw Error('Expected closed neckline');
  const [ease,fall]=fit,cx=rows[0].x;
  const wanted=ctx.parts.filter(q=>q.name==='Face'||q.name==='Throat');
  if(!wanted.length)return; // pattern-only fitting
  const low=min(...M.p.slice(0,n).map(v=>v[1])),high=max(...M.p.slice(0,n).map(v=>v[1]));
  const tri=[];
  for(const host of wanted){
    const {faces:f,p}=host;
    for(let i=0;i<f.length;i+=3){
      const a=f[i],b=f[i+1],c=f[i+2],ya=p[a][1],yb=p[b][1],yc=p[c][1];
      const l=min(ya,yb,yc),h=max(ya,yb,yc);
      if(h<low||l>high)continue;
      tri.push({l,h,host,ids:[a,b,c],A:new Vector3(...p[a]),B:new Vector3(...p[b]),C:new Vector3(...p[c])});
    }
  }
  const ray=new Ray(),out=new Vector3(),at=new Vector3(),bary=new Vector3();
  const samples=M.p.slice(0,n).map(([x,y,z])=>{
    ray.origin.set(cx,y,0);
    ray.direction.set(x-cx,0,z);
    const r=ray.direction.length();
    ray.direction.normalize();
    let contact,dist=Infinity;
    for(const t of tri){
      if(y<t.l||y>t.h||!ray.intersectTriangle(t.A,t.B,t.C,false,out))continue;
      const d=out.distanceTo(ray.origin);
      if(d<dist&&d>r*.49&&d<r*1.38){contact=t;at.copy(out);dist=d}
    }
    if(!contact)return {dx:0,dz:0};
    const {A,B,C,ids,host}=contact;
    Triangle.getBarycoord(at,A,B,C,bary);
    const w=normWeights(ids.flatMap((id,k)=>host.w[id].map(([b,t])=>[b,t*bary.getComponent(k)])));
    const d=clamp(dist+ease-r,-.34*r,.28*r);
    return {dx:ray.direction.x*d,dz:ray.direction.z*d,w};
  });
  const smooth=j=>{
    let dx=0,dz=0;
    for(let k=-2;k<=2;k++){
      const q=samples[(j+n+k)%n],s=(3-abs(k))/9;
      dx+=q.dx*s;dz+=q.dz*s;
    }
    return [dx,dz];
  };
  for(let j=0;j<n;j++){
    const [dx,dz]=smooth(j),{w}=samples[j];
    for(let i=0;i<=m;i++){
      const t=fade(fall,0,rows[i].y-rows[0].y),k=i*(n+1)+j;
      if(!t)break;
      M.p[k][0]+=t*dx;M.p[k][2]+=t*dz;
      if(w)M.w[k]=normWeights(blend(M.w[k],w,t));
      if(!j){M.p[k+n]=M.p[k];M.w[k+n]=M.w[k]}
    }
  }
  M.n=null;
}
// Follow the actual top edge, including notches, with a stitched binding.
// The inside of a raised collar gets a separate shaded facing all the way
// down to the torso, so a moving neck cannot reveal skin printed on cloth.
export function throatEdge(ctx,pattern){
  const {layer,M,n,m}=pattern,edge=layer.binding;
  if(!edge)return;
  const {dye,depth=0,width=1.8,inside}=edge;
  const trim=new Surface(ctx,layer.name+' binding',layer.edgeMetal?'brass':'thread');
  const k=pattern.rows[0],cx=k.x;
  const path=M.p.slice(0,n+1);
  const atIndex=t=>Math.round(t*n);
  const trimColor=t=>edge.fold?lerp(dye,edge.fold.dye,fade(edge.fold.start-4,edge.fold.start,abs(t-.5)*360)):dye;
  if(edge.fold)turnCollar(ctx,pattern,edge.fold);
  const tint=t=>tone(trimColor(t),.92+.06*sin(t*125)+.06*cos(429*t+1.3));
  tube(trim,path,t=>width*(.99+.04*sin(75*t)),tint,t=>M.w[atIndex(t)],8);
  // Facing along the top of an open standing collar. Follow the same
  // angular samples as the surface, including the two front corners.
  if(edge.band){
    const extent=min(m,max(1,Math.round(edge.band*m/(pattern.rows[m].y-k.y))));
    const band=new Surface(ctx,layer.name+' facing strip',layer.edgeMetal?'brass':'thread');
    surface(band,n,extent,(u,v,i,j)=>{
      const t=i*(n+1)+j,P=M.p[t],r=pattern.rows[i];
      const a=(width*.65+.76*sin(Math.PI*v))/r.r;
      const B=(r.f-r.b)*.5;
      const p=[mix(P[0],r.x,-a),P[1],mix(P[2],B,-a)];
      const color=tone(dye,.81+.16*sin(Math.PI*v)+.056*sin(139*u)+.063*sin(j*5+i));
      return {p,w:M.w[t],color};
    },{seam:!layer.opening});
    const idx=extent*(n+1);
    tube(trim,band.p.slice(idx),.86,t=>tone(trimColor(t),.76),t=>M.w[idx+atIndex(t)],7);
  }
  if(edge.inset){
    const {inset}=edge;
    if(abs(pattern.angles[0][1]-pattern.angles[0][0]-tau)>1e-6)
      throw Error('Inset requires a continuous neckline');
    const facing=new Surface(ctx,layer.name+' inset','cloth');
    // Carry the underside of the binding below the moving neck. This
    // is useful for wrap coats that are slit only below the waist.
    surface(facing,n,8,(u,v,i,j)=>{
      const [x,y,z]=path[j];
      const d=v*inset;
      const pt=[mix(x,cx,d),y+width*1.52*sin(v*Math.PI*.5)+d*9,mix(z,0,d)];
      const inner=tone(inside??dye,(.96-.55*fade(.02,.82,v))*(.934+.056*cos(118*u)));
      return {p:pt,w:M.w[j],color:inner};
    },{seam:true,flip:true});
  }
  if(depth&&!layer.opening){
    const under=new Surface(ctx,layer.name+' return','cloth');
    const extent=Math.min(m,Math.max(1,Math.round(depth/(pattern.rows[m].y-k.y)*m)));
    surface(under,n,extent,(u,v,i,j)=>{
      const idx=i*(n+1)+j,raw=M.p[idx],r=pattern.rows[i];
      const pull=1-Math.min(.15,(width+1.9)/r.r);
      const point=[mix(cx,raw[0],pull),raw[1]+width*.4,mix((r.f-r.b)*.5,raw[2],pull)];
      return {p:point,w:M.w[idx],color:tone(inside??dye,.77-.52*v+.049*sin(j*2.56))};
    },{seam:true,flip:true});
    surface(under,n,2,(u,v,i,j)=>({p:lerp(path[j],under.p[j],v),w:M.w[j],color:tone(trimColor(u),.85-.29*v)}),{seam:true});
  }
}
export function lining(ctx,pattern){
  const {layer,M,rows,n,m}=pattern;
  const {opening,lining:color,piping=0}=layer;
  const from=rows.findIndex(r=>r.y>=opening[0][0]);
  const start=Math.max(0,from-2);
  const L=new Surface(ctx,layer.name+' facing','cloth');
  const deep=layer.thickness??3;
  // Duplicate the actual draped shape on the inside and bridge the cut edges.
  // Skin weights must be the same along both sides, including the hem.
  const I=(i,j)=>i*(n+1)+j;
  const edge=(i,j)=>{
    const k=I(i,j),p=M.p[k],r=rows[i],{x,y,f,b}=r;
    const t=max(1,(f+b)*.5),dz=(f-b)*.5;
    const d=deep*(1+.11*sin(y*.037+29*j/n));
    const pastel=.88+.12*cos(30*j/n+sin(y*.022))+.045*sin(77*j/n-y*.008);
    return {p:[mix(p[0],x,d/r.r),p[1],mix(p[2],dz,d/t)],w:M.w[k],
      color:tone(color,pastel*(.58+.42*fade(0,.56,(i-start)/(m-start))))};
  };
  surface(L,n,m-start,(u,v,i,j)=>edge(i+start,j),{flip:true});
  function rim(i,j,t){
    const q=edge(i,j),k=I(i,j);
    return {p:lerp(M.p[k],q.p,t),w:q.w,color:tone(color,.75+.17*sin(Math.PI*t))};
  }
  surface(L,n,2,(u,v,i,j)=>rim(m,j,v));
  for(const j of [0,n]){
    surface(L,2,m-start,(u,v,i)=>rim(start+i,j,u),{flip:!j});
    if(layer.lapel){
      const {width,dye,steps=m-start}=layer.lapel;
      const strip=new Surface(ctx,layer.name+' placket',layer.edgeMetal?'brass':'thread');
      const sign=j?-1:1,from=Math.max(0,start),total=min(m-from,steps);
      const cross=(i,t)=>{
        const r=rows[from+i];
        const arc=(pattern.angles[from+i][1]-pattern.angles[from+i][0])*r.r;
        const move=t*width*n/arc,a=floor(move),k=I(from+i,j+a*sign);
        const f=move-a;
        const q=lerp(M.p[k],M.p[k+sign],f);
        const h=1.4+.7*sin(t*Math.PI)+.41*cos(6*t);
        q[0]+=sign*h*(.5+.31*cos(Math.PI*t));
        q[2]+=h;
        return {p:q,w:blend(M.w[k],M.w[k+sign],f),
          color:tone(dye,.86+.134*sin(Math.PI*t)+.031*sin(1.4*i+2*t))};
      };
      surface(strip,6,total,(u,v,i)=>cross(i,u),{flip:!!j});
      for(const k of [0,6]){
        const indices=Array.from({length:total+1},(_,i)=>i*7+k);
        tube(strip,indices.map(a=>strip.p[a]),k?.765:1.71,k?tone(dye,.73):dye,
          t=>strip.w[indices[Math.round(t*total)]],7);
      }
    }else if(piping){
      const trim=new Surface(ctx,layer.name+' braid',layer.edgeMetal?'brass':'thread');
      const ps=rows.slice(from).map((r,i)=>M.p[I(i+from,j)]);
      const w=u=>M.w[I(from+Math.round(u*(ps.length-1)),j)];
      tube(trim,ps,(u,i)=>piping*(.83+.16*cos(i*5)),(t,p)=>tone(layer.trim??color,.94+.09*sin(t*94)),w,7);
    }
  }
  if(piping&&!layer.tuck){
    const trim=new Surface(ctx,layer.name+' braid',layer.edgeMetal?'brass':'thread');
    tube(trim,M.p.slice(I(m,0)),piping*.86,layer.trim??color,u=>M.w[I(m,Math.round(u*n))],7);
  }
}
