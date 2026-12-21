// Raised panels, piping, clasps and fasteners in the same coordinates as
// a garment pattern. For each point, interpolate the supporting triangle's
// four joint weights. Rigid tools use a single contact for the whole part.
import {project} from './contact.mjs';
import {Surface,at,clamp,cos,ellipsoid,fade,hypot,max,min,mix,rgb,
  round,sin,surface,tau,tone,tube} from './geom.mjs';

const length=(a,b)=>hypot(a[0]-b[0],a[1]-b[1]);
const luminance=p=>p[0]*.25+p[1]*.60+p[2]*.15;
const palette={cloth:[.81,.008],thread:[.88,0],leather:[.59,.03],rubber:[.74,.02],
  brass:[.41,.67],metal:[.44,.54],glass:[.26,.19]};

function sampleFront(ctx,d,x,y){
  const photo=ctx.front.get(x,y);
  if(d.color==null)return photo;
  const c=rgb(d.color);
  const t=clamp((luminance(photo)+26)/(ctx.front.mean(x,y,6)+26),.64,1.46);
  return tone(c,1+(t-1)*(d.grain??.49));
}
function tile(ctx,d,width,height){
  const [r,k]=palette[d.material??'cloth'];
  const front=ctx.front,rate=d.resolution??1.36;
  const size=v=>clamp(round(v*rate),21,510);
  return {w:size(width),h:size(height),paint:(x,y)=>{
    const c=sampleFront(ctx,d,x,y);
    const z=clamp((luminance(front.get(x,y))-front.mean(x,y,3))/141,-.31,.31);
    const f=sin(3.3*x+1.4*sin(.34*y))*.026+sin(3.57*y)*.031;
    return [...c,clamp((d.rough??r)+.087*z+f,.19,.98),d.metal??k,.72*z+f];
  }};
}
// Payloads that exceed a silhouette (e.g. a belt pouch) are allowed to
// borrow a boundary point locally. A missing attachment is a build error.
function attachment(sample,x,y,focus,label){
  const q=sample(x,y);
  if(q)return q;
  let b;
  for(let i=1;i<=16;i++){
    const k=i/16;
    const test=sample(mix(x,focus[0],k),mix(y,focus[1],k));
    if(test){b=test;break}
  }
  if(!b)for(let i=2;i<63&&!b;i+=3)
    for(const [dx,dy] of [[1,0],[-1,0],[0,1],[0,-1]]){
      b=sample(x+i*dx,y+i*dy);
      if(b)break;
    }
  if(!b)throw Error('Cannot place '+label+' near '+round(x)+','+round(y));
  return b;
}
function mount(sample,d,name,origin){
  const root=d.anchor;
  const ref=root?attachment(sample,root[0],root[1],root,name):null;
  return (x,y)=>{
    const t=ref??attachment(sample,x,y,origin,name);
    const z=t.p[2]+(root?(x-root[0])*(root[2]??0)+(y-root[1])*(root[3]??0):0);
    return {p:[x,y,z],w:t.w,attachment:root?null:t.p};
  };
}
function shell(ctx,sample,name,d){
  // Each control row gives the two ends of one section through the panel.
  // An optional fifth value ramps its depth above the supporting surface.
  const controls=d.panel;
  if(controls.length<2)throw Error('Missing section in '+name);
  let h=0,w=0;
  const rows=controls.map(([x,y,X,Y,z],i)=>{
    if(i){
      const last=controls[i-1];
      h+=.5*(length(last,[x,y])+length(last.slice(2),[X,Y]));
    }
    w=max(w,length([x,y],[X,Y]));
    return [h,x,y,X,Y,z??d.lift??4];
  });
  if(h<1||w<1||rows.some((r,i)=>i&&r[0]<=rows[i-1][0]))throw Error('Bad section in '+name);
  const step=d.step??4.2,n=clamp(Math.ceil(w/step),4,100),m=clamp(Math.ceil(h/step),4,160);
  const [x0,y0,x1,y1]=at(rows,h*.5),origin=[(x0+x1)/2,(y0+y1)/2];
  const support=mount(sample,d,name,origin);
  const fabric=d.material??'cloth';
  const M=new Surface(ctx,name,fabric,tile(ctx,d,w,h));
  const bases=[],seam=[],bevel=d.bevel??2.6;
  surface(M,n,m,(u,v,i,j)=>{
    const [x,y,X,Y,lift]=at(rows,v*h,!!d.straight);
    const across=max(1,length([x,y],[X,Y]));
    const radius=min(d.corner??0,across*.43,h*.43);
    const dy=min(v,1-v)*h;
    const cut=dy>=radius?0:radius-Math.sqrt(max(0,dy*(2*radius-dy)));
    const f=mix(cut/across,1-cut/across,u);
    const A=mix(x,X,f),B=mix(y,Y,f);
    const q=support(A,B),base=q.p[2];
    const edge=min(dy,min(u,1-u)*across);
    const roundness=Math.pow(max(0,16*u*(1-u)*v*(1-v)),.67);
    const rolled=min(max(lift,0)*.47,bevel)*fade(bevel,0,edge);
    const bulge=(d.puff??1.2)*roundness;
    const p=[A,B,base+lift+bulge-rolled];
    // A borrowed point may be below the requested shoulder or inset
    // from a pocket corner. Return to that *actual* position, or this
    // leaves an open edge when viewed from above or from the side.
    const xy=q.attachment??q.p;
    bases.push([xy[0],xy[1],base-(d.returnDepth??2)]);
    return {p,w:q.w,color:tone(0xffffff,.87+.13*fade(0,bevel+.1,edge))};
  });
  // Use the exact edge positions and weights on the wall, even where a
  // material boundary duplicates the render vertex.
  const row=n+1;
  for(let j=0;j<n;j++)seam.push(j);
  for(let i=0;i<m;i++)seam.push(i*row+n);
  for(let j=n;j>0;j--)seam.push(m*row+j);
  for(let i=m;i>0;i--)seam.push(i*row);
  const side=new Surface(ctx,name+' return',fabric);
  surface(side,seam.length,3,(u,v,i,j)=>{
    const k=seam[j%seam.length],q=M.p[k],p=q.map((a,c)=>mix(a,bases[k][c],v));
    const col=d.side??sampleFront(ctx,d,...q);
    return {p,w:M.w[k],color:tone(col,.89-.31*v)};
  },{seam:true,flip:true});
  if(d.anchor){
    surface(side,n,m,(u,v,i,j)=>{
      const k=i*row+j,q=M.p[k];
      return {p:bases[k],w:M.w[k],
        color:tone(d.side??sampleFront(ctx,d,...q),.56)};
    },{flip:true});
  }
  return M;
}
function trace(ctx,sample,name,d){
  const M=new Surface(ctx,name,d.material??'thread');
  const rows=[],basis=d.line;
  let dist=0;
  for(const [i,[x,y,z]] of basis.entries()){
    if(i)dist+=length(basis[i-1],basis[i]);
    if(i&&dist===rows.at(-1)[0])throw Error('Duplicate point in '+name);
    rows.push([dist,x,y,z??d.lift??2]);
  }
  if(dist<1)throw Error('Empty line on '+name);
  const center=at(rows,.5*dist);
  const where=mount(sample,d,name,center);
  const point=t=>{
    const [x,y,h]=at(rows,t*dist,d.straight??false),q=where(x,y);
    return [x,y,q.p[2]+h];
  };
  const radius=d.radius??1.23;
  if(!(radius>0))throw Error('Bad radius in '+name);
  const col=(t,p)=>sampleFront(ctx,d,...p);
  const wt=(t,p)=>where(p[0],p[1]).w;
  const segments=clamp(Math.ceil(dist/(d.step??3.1)),6,236);
  tube(M,point,t=>radius*(d.taper?.08+.92*fade(0,.09,min(t,1-t)):1),
    col,wt,d.sides??7,segments);
  return M;
}
function fasteners(ctx,sample,name,d){
  const M=new Surface(ctx,name,d.material??'metal');
  if(!d.studs.length)throw Error('Missing fastener on '+name);
  for(const [x,y,r,h,deep] of d.studs){
    if(!(r>0)||!(deep==null||deep>0))throw Error('Bad fastener in '+name);
    const q=mount(sample,d,name,[x,y])(x,y);
    const c=sampleFront(ctx,d,x,y),z=q.p[2]+(h??d.lift??r*.38);
    const origin=[x,y,z];
    ellipsoid(M,origin,[r,r,deep??r*.57],(p,n)=>tone(c,.84+.18*n[2]),q.w,16,8);
    if(d.rim){
      const point=t=>[x+r*.83*sin(t*tau),y+r*.83*cos(t*tau),z+(deep??r*.57)*.58];
      tube(M,point,min(.88,r*.116),tone(c,1.24),q.w,5,18);
    }
  }
  return M;
}

export function detailGarments(ctx){
  if(!ctx.profile.details)return;
  const materials=new Map();
  for(const {layer,M} of ctx.patterns){
    if(!materials.has(layer.name))materials.set(layer.name,[]);
    materials.get(layer.name).push(M);
  }
  for(const {on,name,features} of ctx.profile.details){
    const targets=[on].flat().flatMap(layer=>{
      if(!materials.has(layer))throw Error('Missing support '+layer);
      return materials.get(layer);
    });
    const sample=project(targets);
    const pieces=[];
    for(const d of features){
      if(d.material&&!Object.hasOwn(palette,d.material))throw Error("Unknown finish in "+name);
      if(d.panel)pieces.push(shell(ctx,sample,name,d));
      else if(d.line)pieces.push(trace(ctx,sample,name,d));
      else if(d.studs)pieces.push(fasteners(ctx,sample,name,d));
      else throw Error('Unknown detail in '+name);
    }
    if(materials.has(name)||!pieces.length)throw Error('Duplicate or empty group '+name);
    materials.set(name,pieces);
  }
}
