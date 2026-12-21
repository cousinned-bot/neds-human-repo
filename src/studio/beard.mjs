// Short facial hair belongs to the same jaw as the face. Grow at a density
// per unit area rather than one seed per triangle. Long hair continues onto
// a tapered closed section that blends Head, Neck and Spine2.
import {abs,add,at,clamp,cos,cross,fade,floor,gauss,hypot,lerp,max,min,mix,PI,rng,
  sin,solid,Surface,surface,tau,tone,tube,scale,sub,unit,weights,blend} from './geom.mjs';

export function growth(p,x,y,z){
  const [cx,eye,,nose,mouth,chin,half,cz]=p.face;
  const long=p.beard.length>32,d=abs(x-cx),D=z-cz;
  const clipped=p.beard.length>=17&&!long;
  const a=d/(long?34:clipped?35:29),w=long?7:clipped?5.64:4.25;
  const arch=mix(nose,mouth,clipped?.411:.47)+(.39+.52*a)*a*a*(mouth-nose)+1.05*gauss(d/4);
  const whisker=p.beard.realtime?1.13:1;
  const s=fade((w+2)*whisker,w*.39,abs(y-arch))*fade(1.23*whisker,.83,a)*fade(40,67,D);
  // Progress from the lower lip to the sideburns. Cut off just below the
  // bony edge of the mandible. In particular the throat is never a root.
  const cheek=fade(7,87,D);
  const top=mix(eye+10,mouth+(long?1:9),cheek)+
    (long?5:8)*gauss((d-15)/8)-3*gauss(d/8)+1.48*sin(.16*x)+.98*cos(.31*y);
  const under=fade(chin+4,chin-7,y)*fade(chin+10,chin-4,y+max(0,75-D)*.46);
  const atEar=fade(-2,23,D-10*fade(eye+53,eye+9,y));
  const distance=(y-top)+1.46*cos(.51*y+.13*z);
  const sideburn=fade(-11,16,distance)*atEar;
  const link=gauss((d-(long?31:27)-.18*(y-mouth))/6.4)*fade(mouth-13,mouth+4,y);
  const lipGap=p.beard.realtime?fade(.81,1.31,hypot(d/26,(y-mouth)/10.6)):max(fade(mouth+6,mouth+12,y),fade(19,27,d));
  const jaw=max(sideburn,link)*fade(eye+4,eye+23,y)*under*fade(5,28,D)*lipGap;
  return [s,p.beard.style==='moustache'?0:jaw];
}
export function shapeBeard(p,face){
  if(!p.beard)return;
  for(const M of face){
    M.normals();
    for(let i=0;i<M.p.length;i++){
      const q=M.p[i],[s,j]=growth(p,...q);
      const amount=min(1,p.beard.length/17);
      const d=s*(1.24+amount*1.39)+j*(.92+amount*3.9);
      if(!d)continue;
      const n=M.n[i];
      const t=n[2]<-.1?0:1;
      M.p[i]=add(q,scale(n,d*t));
    }
    M.n=null;
  }
}
export function beardColor(ctx,x,y,z,skin){
  const {profile:p,front}=ctx,b=p.beard;
  if(!b)return skin;
  const [s,j]=growth(p,x,y,z);
  if(s+j<.001)return skin;
  const [cx,,,,mouth,chin,half,cz]=p.face;
  const u=x-cx,d=abs(u),long=b.length>32;
  const path=u+1.35*sin(y*.316+u*.12)+.72*sin(y*.71+x*.26);
  const fibre=sin(path*2.8)+.58*sin(path*5.9+y*.35)+.44*cos(path*1.34+y*.21);
  const gray=b.gray*(long?.52:1.4)*(.55+.72*gauss((d-21)/15))*fade(mouth,chin-8,y);
  const salt=lerp(b.color,b.silver,clamp(gray));
  const own=tone(salt,.95+.147*fibre);
  const w=fade(28,69,z-cz)*fade(half*.97,half*.72,d)*fade(chin+3,chin-8,y);
  const shade=lerp(own,front.get(x,y),.73*w);
  return lerp(skin,shade,.88*max(s,j));
}
function whiskers(ctx,fine,rand){
  const {profile:p,front}=ctx,{beard:b}=p;
  const [cx,,,,mouth,chin,half,cz]=p.face,long=b.length>32;
  for(const M of ctx.head){
    for(let i=0;i<M.faces.length;i+=3){
      const [a,k,l]=M.faces.slice(i,i+3),A=M.p[a],B=M.p[k],C=M.p[l];
      if(A[1]<p.face[1]-6||A[1]>chin+12||A[2]<cz-3)continue;
      const u=sub(B,A),v=sub(C,A),area=hypot(...cross(u,v))*.5;
      const density=b.realtime?(b.style==='moustache'?.31:b.style==='stubble'?.141:.12):(long?.33:b.length>=17?.44:.285);
      const count=floor(area*density+rand());
      for(let t=0;t<count;t++){
        let s=rand(),r=rand();
        if(s+r>1){s=1-s;r=1-r}
        const root=add(A,add(scale(u,s),scale(v,r)));
        const [x,y,z]=root,[mustache,cheek]=growth(p,x,y,z);
        const h=max(mustache,cheek);
        if(rand()>h*h)continue;
        const n=unit(add(scale(M.n[a],1-s-r),add(scale(M.n[k],s),scale(M.n[l],r))));
        if(n[2]<-.09||n[1]<-.54)continue;
        const d=abs(x-cx),side=Math.sign(x-cx);
        const m=mustache>cheek,frac=clamp(d/half);
        const reach=b.style==='moustache'||b.style==='stubble'?b.length:long?(m?9:17):(m?5.5:1.45+b.length*.34);
        const length=reach*(.51+rand()*.87)*(.52+.48*h);
        const spread=m?side*(.32+.46*gauss((d-15)/12)):-side*.25*frac;
        const wobble=rand()-.5,phase=rand()*tau;
        const drift=[spread+.36*wobble,m?.52+.57*frac:.91,-(m?.29:.04)-.24*frac];
        const rise=(b.style==='stubble'?.56:b.style==='moustache'?1.57:long?1.88:.91)*(.78+.41*rand());
        const path=t=>{
          const q=add(root,scale(drift,t*length));
          q[0]+=(long?.59:.31)*t*sin(t*7+phase);
          const height=-.31+rise*(.36*t+sin(t*2.58));
          const extra=b.realtime?(m?1.23:b.style==='stubble'?.48:1.46+min(b.length,30)*.032):0;
          return add(q,scale(n,height+extra*fade(0,.65,t)));
        };
        const grey=b.realtime?(m?.263:.45+.89*gauss((d-17)/14))*b.gray:long?b.gray*(m?.43:.8):b.gray*(m?.53:.38+1.1*gauss((d-18)/12));
        const color=lerp(b.color,b.silver,clamp(grey+(rand()-.5)*(b.realtime?1.23:1)));
        const feed=b.realtime?(m?.13:.26):m?.22:.41;
        const tint=tone(lerp(color,front.get(x,y),feed*fade(22,77,z-cz)),(m?.61:.72)+.36*rand());
        const rad=(long?.38:m?.297:.245)*(.6+rand()*.75)*(b.realtime?1.32:1);
        const weights=b.interpolate?
          blend(blend(M.w[a],M.w[k],s/max(1-r,1e-8)),M.w[l],r):M.w[a];
        tube(fine,path,t=>rad*(1-.966*t**1.7),tint,weights,3,b.realtime?(long?4:2):long?6:3);
      }
    }
  }
}
function cascade(ctx,fine,rand){
  const {profile:p,front}=ctx,b=p.beard;
  const [cx,,,,mouth,chin,half,cz]=p.face;
  const short=b.length<=32,upper=mouth+(short?12:6),end=chin+b.length*(short?.512:1),head=solid('Head');
  const wt=(v,q)=>blend(head,weights('Neck','Spine2',.54),fade(chin-12,chin+78,q[1])*.44);
  // Breadth, front and back as fractions of the cheek width.
  const shape=short?
    [[0,.41,1.134,.41],[.13,.663,1.339,.23],[.38,.844,1.493,.11],[.55,.831,1.497,.092],
      [.77,.76,1.43,.166],[.88,.611,1.35,.29],[.97,.374,1.129,.527],[1,.012,.79,.76]]:
    [[0,.42,1.17,.73],[.105,.67,1.34,.35],[.31,.80,1.42,.19],
    [.55,.835,1.49,.22],[.76,.786,1.48,.39],[.88,.687,1.39,.56],[.963,.513,1.29,.72],[1,.01,1,1]];
  function point(a,v,off=0){
    const [w,f,k]=at(shape,v),s=sin(a),c=cos(a);
    const wave=a+.046*sin(14*v+3*a)+.019*cos(25*v+11*a);
    const fluting=2.26*sin(wave*12)+1.53*cos(wave*24+6*v)+1.08*sin(wave*41+11*v);
    const lift=fluting*fade(0,.34,v)*fade(1,.94,v)+off;
    const d=half*(f-k)*.5;
    if(short){
      const depth=half*(f+k)*.5+(d+.58*lift)*c;
      const turn=gauss(s/.186)*fade(.32,.82,v);
      const side=abs(s)**1.84*fade(1,.48,v);
      return [cx+(half*w+.68*lift)*s,
        mix(upper,end,v)-side*14-3.81*turn-.72*cos(wave*8)*v,
        cz+depth+.32*lift*c-2.4*turn-8*abs(s)**1.61*fade(.94,.32,v)-
          (b.setback??0)*(.93+.07*c)*(.94+.14*v)];
    }
    return [cx+(half*w+lift)*s,
      mix(upper,end,v)-sin(PI*v)*(6*s*s+2.2*cos(wave*9))+fade(.6,.99,v)*(1.61-10*gauss(s/.26))-(1-v)*fade(.3,.9,abs(s))*6,
      cz+half*(f+k)*.5+(d+lift)*c-10*gauss(s/.17)*fade(.19,.84,v)];
  }
  function shade(x,y,z){
    const d=abs(x-cx),v=clamp((y-upper)/(end-upper));
    const salt=short?(.19+.52*gauss((d-19)/11.6)):(.20+.34*sin(PI*v));
    const f=lerp(b.color,b.silver,b.realtime?clamp(.75*b.gray+salt*.61*b.gray):salt);
    const phase=d+.97*sin(y*.23+d*.16)+.63*cos(y*.47+d*.073);
    const fibre=sin(2.1*phase)+.65*sin(3.4*phase+y*.11)+.42*cos(6.15*phase-.21*y);
    const base=tone(f,.807+.06*fibre+.054*cos(.29*phase)+.044*sin(.48*phase+.4*y)-.27*gauss(v/.26));
    const trust=fade(2,65,z-cz)*fade(.99,.71,v)*fade(half*.97,half*.62,d);
    return lerp(base,front.get(x,y),.69*trust);
  }
  const cover=new Surface(ctx,'Beard volume','hair',{w:614,h:247,paint:(x,y,z)=>{
    const q=shade(x,y,z),bump=x+1.4*sin(.27*y+x*.17)+.67*cos(y*.8+x*.13);
    return [...q,.71,0,.23*sin(bump*2.9)+.17*cos(bump*1.9+y*.09)];
  }});
  surface(cover,b.realtime?86:128,b.realtime?34:55,(u,v)=>{
    const a=tau*(u-.5),q=point(a,v);
    return {p:q,w:wt(v,q),color:b.interpolate?shade(...q):undefined};
  },{seam:true});
  // Fine, tone-matched corkscrews break up both sides. Vary the start of
  // each tuft so no horizontal layer or hard attachment edge appears.
  for(let j=0;j<(b.realtime?(short?307:437):(short?870:1050));j++){
    const a=(rand()-.5)*5.14,phase=rand()*tau;
    const start=.05+rand()*.83,span=min(1.02-start,.104+rand()*.263);
    const reach=1.12+rand()*2.13,twist=.02+.054*rand();
    const path=t=>{
      const v=start+t*span;
      const u=a+twist*sin(t*9+phase)+.019*sin(t*16+phase);
      const q=point(u,v,-.47+reach*sin(t*2.26)+1.26*t*sin(12*t+phase));
      q[1]+=t*(1.1+1.67*cos(7*t+phase));
      return q;
    };
    const color=tone(shade(...path(.32)),.78+.39*rand());
    const radius=(short?.191:.22)+(short?.243:.53)*rand();
    tube(fine,path,t=>radius*(1-.97*fade(.41,1,t)),color,wt,b.realtime?3:4,b.realtime?(short?4:6):short?6:10);
  }
}
export function beard(ctx){
  const fine=new Surface(ctx,'Whiskers','hair');
  const rand=rng(8134+floor(ctx.profile.face[1]));
  whiskers(ctx,fine,rand);
  if(ctx.profile.beard.length>=17)cascade(ctx,fine,rand);
}
