import {abs,add,at,clamp,cos,cross,dot,fade,hypot,lerp,max,min,mix,PI,sin,solid,spline,
  Surface,surface,tau,tone,tube,ellipsoid,scale,sub,unit,gauss} from './geom.mjs';

// A row near the nape can be several times as long as the same
// parameter interval over the brow. Invert the measured area along
// both axes so the short curls still meet behind either ear.
export function rootMap(base){
  const n=96,m=41;
  const grid=Array.from({length:n+1},(_,i)=>Array.from({length:m+1},
    (_,j)=>base((i/n-.5)*tau,j/m)));
  const weights=new Float64Array(n+1),rows=[];
  for(let i=0;i<n;i++){
    const w=new Float64Array(m+1);
    for(let j=0;j<m;j++){
      const a=grid[i][j],b=grid[i+1][j],c=grid[i][j+1],d=grid[i+1][j+1];
      const area=hypot(...cross(sub(d,a),sub(c,b)))*.5;
      w[j+1]=w[j]+max(1e-12,area)*(.92+.32*fade(.88,.51,j/m));
    }
    weights[i+1]=weights[i]+w[m];
    rows.push(w);
  }
  const quantile=(w,f)=>{
    const last=w.length-1,q=w[last]*clamp(f,0,.999999);
    let i=0,k=last;
    while(k-i>1){
      const j=(i+k)>>1;
      if(w[j]<=q)i=j;else k=j;
    }
    return i+(q-w[i])/(w[i+1]-w[i]);
  };
  return (u,v)=>{
    const a=quantile(weights,u);
    return [(a/n-.5)*tau,quantile(rows[Math.floor(a)],v)/m];
  };
}

export function coils(g){
  const {ctx,cx,eye,cz,head,hair,color,base,rand,outward,tip}=g;
  const puff=hair.style==='afro',friar=hair.style==='friar';
  const tufts=new Surface(ctx,'Curls','hair');
  const small=new Surface(ctx,'Loose curls','hair');
  const total=puff?1048:friar?453:1096;
  const locate=friar?null:rootMap(base);
  // Golden-angle offsets avoid uniform rings of identical curls at the temple.
  for(let i=0;i<total;i++){
    // Add a second, irregular band along the raised forehead of a high top.
    const peak=puff&&i>=911;
    const [a,v]=peak?[(rand()-.5)*2.13,.58+.38*rand()]:
      friar?[2.39996323*i+.085*rand(),(.012+.976*(i+.2)/total)**.53]:
      locate((i*.3819660113+.012*rand())%1,(i+.17+.67*rand())/(puff?911:total));
    const q=Math.acos(cos(a));
    if(friar&&(q<1.03||v<.12))continue;
    const taper=fade(1.08,.71,v);
    const fadeCut=fade(.34,1,q)*fade(.60,.94,v);
    const grow=puff?(.53+.54*taper-.32*fadeCut):friar?(.85+.5*taper):(.55+.46*taper-.19*fadeCut);
    const radius=(puff?4.5:friar?6.21:3.21)*(.73+.55*rand())*grow;
    const lift=(puff?7.4:friar?6.8:4.65)*(.45+.78*rand())*grow;
    const phase=tau*rand(),swing=(friar?6.6:4.91)+rand()*4.16,height=4.6*rand();
    const origin=base(a,v,friar?-1.72:-.97),normal=outward(0,origin);
    const curl=friar?0:rand()*tau;
    let U=unit(cross(normal,[.1,-.9,.22]));
    if(hypot(...U)<.6)U=unit(cross(normal,[.7,.6,0]));
    const V=unit(cross(normal,U));
    const path=(t,extra=0)=>{
      const u=t*swing+phase+extra*.14;
      const r=radius*(.93+.12*sin(t*9)+.16*extra+(friar?0:.206*sin(u*3+curl)));
      const e=sin(PI*t)*(lift+extra*2.2+1.03*cos(t*7+phase))+.15*height+
        (friar?0:1.26*sin(curl+u*2.67)*sin(PI*t));
      return add(origin,add(scale(normal,e),add(scale(U,r*cos(u)),scale(V,r*sin(u)))));
    };
    const amount=.71+.66*rand();
    const tint=tone(color,(puff?1.08:friar?1.02:1.16)*amount);
    const width=(puff?3.66:friar?1.13:2.82)*(.69+.43*rand())*grow;
    tube(tufts,t=>path(t),t=>width*(.36+.74*sin(t*PI)**.7),
      t=>tone(tint,.89+.16*sin(8*t+phase)),head,5,friar?12:10);
    if(rand()<(friar?.8:.46)){
      const extra=friar?rand()*2.71+.94:rand()*1.36+.55;
      tube(small,t=>path(t,extra),t=>tip(t,friar?.49+.22*grow:.292+.145*grow),tone(tint,1.09),head,4,13);
    }
  }
  if(friar){
    // A sparse arch of loose, fine hairs over the thinning crown.
    for(const s of [-1,1])for(let i=0;i<136;i++){
      const a=.94+.93*rand(),phase=tau*rand(),root=.26+.28*rand();
      const rise=6+13*rand(),arc=.39+.94*rand(),w=.26+.26*rand();
      const path=t=>{
        const q=base(s*(a+t*arc+.14*sin(11*t+phase)),root*(1-t*.61)-.094*sin(PI*t),
          -5+rise*sin(PI*t)+1.28*sin(13*t+phase));
        q[0]+=s*(sin(PI*t)*3.61*cos(10*t+phase));
        q[1]+=sin(PI*t)*2.52*sin(12*t+phase);
        return q;
      };
      tube(small,path,t=>tip(t,w,.45),tone(color,.79+.51*rand()),head,4,16);
    }
    for(const s of [-1,1])for(let i=0;i<294;i++){
      const a=1.14+1.78*rand(),phase=rand()*tau,v=.082+rand()*.72;
      const w=.28+rand()*1.04;
      const d=.21+.51*rand(),rise=2+rand()*6;
      const path=t=>{
        const q=base(s*(a+d*t+.06*sin(9*t+phase)),v+t*(1-v)*.62,-1+sin(PI*t)*rise);
        q[1]+=sin(t*PI)*3.5*sin(t*10+phase);
        return q;
      };
      tube(small,path,t=>tip(t,w),tone(color,.72+.56*rand()),head,4,15);
    }
  }
}
