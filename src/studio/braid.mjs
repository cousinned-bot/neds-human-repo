import {abs,add,at,blend,clamp,cos,cross,dot,fade,hypot,lerp,max,min,mix,PI,sin,solid,spline,
  Surface,surface,tau,tone,tube,ellipsoid,scale,sub,unit,weights} from './geom.mjs';
import {lock} from './locks.mjs';

function plait(g,points,radius,turns,wt,normal){
  const {rand,color,locks,fine}=g;
  const axis=t=>spline(points,t),m=Math.ceil(turns*24);
  for(let j=0;j<3;j++){
    const phase=j*tau/3;
    const path=t=>{
      const q=axis(t);
      const d=unit(sub(axis(min(1,t+.01)),axis(max(0,t-.01))));
      const side=unit(cross(d,normal(t,q))),forward=unit(cross(side,d));
      const a=phase+t*turns*tau+.15*sin(t*7);
      return add(add(q,scale(side,.56*radius(t)*sin(a))),scale(forward,.36*radius(t)*sin(2*a)));
    };
    const dye=tone(color,1.16+.26*rand());
    lock(locks,path,t=>radius(t)*.536,t=>radius(t)*.491,
      t=>tone(dye,1+.12*cos(phase+t*turns*tau*3)),wt,normal,{m,n:10});
    for(let i=0;i<3;i++){
      const theta=(i-1)*.47;
      const strand=t=>{
        const q=path(t),d=unit(sub(path(min(1,t+.01)),path(max(0,t-.01))));
        const n=normal(t,q),s=unit(cross(d,n));
        return add(q,scale(add(scale(n,cos(theta)),scale(s,sin(theta))),.52*radius(t)));
      };
      tube(fine,strand,.36,tone(color,1.06+rand()*.32),wt,4,m);
    }
  }
}
export function braids(g){
  const {ctx,p,base,cx,eye,cz,head,hair,color,rand,clump,fine}=g;
  const twin=hair.style==='twin';
  if(!twin){
    // Pinned crown, passing in front of the bun and behind the ears.
    for(const s of [-1,1]){
      const way=([x,y,z])=>[cx+s*x,y,cz+z];
      const near=[[0,28,50],[27,33,48],[51,46,43],[69,67,36],[79,96,25],
        [77,126,4],[70,139,-33],[53,142,-63],[28,140,-83],[0,138,-91]];
      plait(g,near.map(way),t=>11.8+1.35*cos(t*11),4.2,head,(t,q)=>unit([q[0]-cx,q[1]-eye,q[2]-cz]));
    }
  }
  const ties=new Surface(ctx,'Braid clasps',twin?'brass':'leather');
  // Lower braid is supported by the chest. A blend over the bend lets
  // the wearer turn their head without swinging the tail through the bust.
  for(const s of (twin?[-1,1]:[1])){
    // Route the first crossover behind the earlobe in the local head
    // frame. At the shoulder the braid switches to garment coordinates.
    const a=twin?[[56,eye+27,cz-39],[66,eye+53,cz-19],[75,eye+73,cz+12],[78,202,43],
      [79,224,71],[74,244,94],[76,268,115],[85,281,129]]:
      [[60,117,-46],[67,156,-4],[61,193,34],[63,221,65],[75,257,95],
      [81,286,114],[87,330,119],[89,367,125],[92,396,113],[91,416,104]];
    const points=a.map(([x,y,z])=>[cx+s*x,y,z]);
    const wt=(t,q)=>blend(weights('Head','Neck',fade(151,220,q[1])),solid('Spine2'),fade(187,266,q[1]));
    const radius=t=>twin?12.3+2*cos(t*3.8):19-5*t+3.3*sin(t*5)-6*fade(.86,1,t);
    const normal=(t,q)=>unit([s*fade(.54,0,t),.03,fade(.03,.5,t)+.24]);
    plait(g,points,radius,twin?2.5:4.9,wt,normal);
    const path=t=>spline(points,t),tip=points.at(-1);
    const start=path(.98);
    for(let i=0;i<(twin?13:17);i++){
      const a=tau*i/17,r=rand()*5+3,length=42+rand()*29;
      const offset=rand()*3,theta=rand()*tau;
      const path=t=>add(lerp(start,tip,t),[s*(twin?23:1)*t+r*cos(a)*(1.6*sin(PI*t)+.7)+
        3*t*sin(10*t+theta),t*length, sin(a)*r*(1+sin(PI*t))+(twin?52:-14)*t+3*sin(t*7+offset)]);
      clump(path,6,4.1,tone(color,.98+.27*rand()),{w:wt,angle:[0,0,1],m:15,n:8,free:true,point:.42});
    }
    const bands=twin?[.68,.91,.978]:[.965,.978,.99,1];
    for(const t of bands){
      const q=path(t),r=radius(t)+1;
      const d=unit(sub(path(min(1,t+.04)),path(t-.04)));
      const u=unit(cross(d,[0,0,1])),v=unit(cross(u,d));
      const ring=f=>add(q,add(scale(u,r*sin(f*tau)),scale(v,r*cos(f*tau))));
      const w=wt(t,q);
      tube(ties,ring,twin?2.8:1.8,twin?0xc88d42:0x865436,w,7,22);
      if(twin)for(let i=0;i<10;i++)ellipsoid(ties,ring(i/10),[3.15,3.12,3.37],0xe0b866,w,7,5);
    }
  }
}
