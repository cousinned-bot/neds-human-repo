// Swept oval cross sections keep shadows, opacity and volume in profile.
// Shared strand maps repeat in the lengthwise direction of each guide. No
// transparent quads, camera-facing planes or custom viewer shader required.
import {abs,add,at,clamp,cos,cross,dot,fade,hypot,lerp,max,min,mix,PI,rng,sin,solid,spline,
  Surface,surface,tau,tone,tube,ellipsoid,scale,sub,unit,gauss} from './geom.mjs';
export function fibres(ctx,name){
  return new Surface(ctx,name,'hair',{w:386,h:127,paint:(x,y,z,nx,ny,nz,u,v)=>{
    const phase=(u+.0044*sin(tau*(2*u+v))+.0031*sin(tau*(6*u-1.82*v)))*tau;
    const groove=sin(phase*21+2*v)+.66*cos(phase*42+v*6)+.49*sin(phase*69+sin(v*22));
    const A=.909+.078*groove+.036*cos(phase*7+3*v)+.03*sin(v*32+phase*3);
    const L=clamp(A,0,1)*255;
    return [L,L,L,.634+.033*groove,.004,groove*.129];
  }});
}
export function lock(M,path,width,height,color,weight,axis,{n=8,m=16,texture=true}={}){
  let p,tangent,B,U,thick,rad,shade,wt,previous;
  return surface(M,n,m,(u,v,i,j)=>{
    if(!j){
      p=path(v);
      tangent=unit(sub(path(min(1,v+.002)),path(max(0,v-.002))));
      const normal=typeof axis==='function'?axis(v,p):axis;
      U=unit(cross(tangent,normal));
      if(hypot(...U)<.01)U=previous??unit(cross(tangent,abs(tangent[0])>.9?[0,1,0]:[1,0,0]));
      if(previous&&dot(previous,U)<0)U=scale(U,-1);
      previous=U;B=unit(cross(U,tangent));
      rad=typeof width==='function'?width(v):width;
      thick=typeof height==='function'?height(v):height;
      shade=typeof color==='function'?color(v,p):color;
      wt=typeof weight==='function'?weight(v,p):weight;
    }
    const a=(u-.5)*tau;
    const fine=1+.04*sin(4*a+3*v)+.025*sin(7*a-v);
    const o=add(scale(U,sin(a)*rad*fine),scale(B,cos(a)*thick*fine));
    const d=texture?.88+.087*cos(3*a+.5*v)+.08*sin(7*a+4*v)+.05*sin(a*2+14*v):1;
    return {p:add(p,o),w:wt,color:tone(shade,d),attr:[u,v,0,0]};
  },{seam:true});
}
export function kit(ctx,base){
  const p=ctx.profile,[cx,eye,,,,,half,cz]=p.face,{hair}=p;
  const locks=fibres(ctx,'Combed locks'),fine=new Surface(ctx,'Wisps','hair');
  const head=solid('Head'),rand=rng(2991+Number.parseInt(p.id)*13),color=hair.tone;
  const outward=(v,q)=>unit([q[0]-cx,q[1]-eye,q[2]-cz]);
  const tip=(t,r=.85,end=.72)=>r*(.025+.975*fade(1,end,t));
  // A main lock with root and tip embedded into the foundation. Additional
  // flyaways break up the contour at oblique angles.
  function clump(path,width,depth,col,settings={}){
    const {angle=outward,w=head,m=19,n=9,free=false,variation=.19,point=.63}=settings;
    const k=.966+rand()*.214,phase=rand()*tau;
    const start=t=>.37+.63*fade(0,.25,t);
    const f=t=>start(t)*tip(t,1,point)*(.96+.07*cos(t*8+phase));
    const bias=t=>settings.tipShade?1-settings.tipShade*fade(.418,.96,t):1;
    lock(locks,path,t=>max(.04,width*f(t)),t=>max(.039,depth*f(t)),
      t=>tone(col,bias(t)*k*(.92+.14*sin(PI*t)+variation*cos(t*7+phase))),w,angle,{m,n});
    for(let j=0;j<(settings.fly??1);j++){
      const offset=rand()-.5,swirl=rand()*tau,r=.18+rand()*.36;
      const lift=rand()*(free?5.2:1.92);
      const a=t=>{
        const q=path(t),normal=typeof angle==='function'?angle(t,q):angle;
        const d=sub(path(min(1,t+.006)),path(max(0,t-.006)));
        const side=unit(cross(d,normal));
        return add(add(q,scale(normal,depth*f(t)*.89+.36+sin(PI*t)*lift)),
          scale(side,width*offset*f(t)+sin(PI*t)*.78*sin(9*t+swirl)));
      };
      const tint=tone(col,.84+.47*rand());
      tube(fine,a,t=>tip(t,r),settings.tipShade?t=>tone(tint,bias(t)):tint,w,4,m);
    }
  }
  return {ctx,p,cx,eye,half,cz,base,hair,locks,fine,head,rand,color,outward,tip,clump};
}
