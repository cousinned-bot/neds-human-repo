// Continuous bands share a smooth bed, with low ridges and separate fine
// filaments running *along* each flow. The broad shape survives downsampling.
import {abs,add,cos,fade,gauss,max,min,mix,PI,scale,sin,spline,
  surface,tau,tone,tube} from './geom.mjs';

function waveBed(g,curves,side,width,roll,shade,n=168,m=36){
  const {locks,fine,head,rand,color,outward,tip}=g;
  const columns=curves[0].map((p,i)=>curves.map(a=>a[i]));
  const strand=u=>{
    const line=columns.map(pts=>spline(pts,u));
    return v=>{
      const q=spline(line,v),d=outward(v,q);
      const lift=roll(u,v)+.43*sin(53*u+7*v)+.154*sin(138*u+4*v);
      return add(q,scale(d,lift));
    };
  };
  const bundle=Array.from({length:n+1},(_,i)=>strand(i/n));
  surface(locks,n,m,(u,v,i,j)=>{
    const p=bundle[j](v),hue=shade(u,v)*(.979+.055*cos(76*u+v)+.077*sin(211*u+2.76*v));
    return {p,w:head,color:tone(color,hue),attr:[u,v,0,0]};
  },{flip:side>0});
  for(let j=0;j<width;j++){
    const u=(j+.47*rand())/width,r=rand(),phi=tau*rand();
    for(let i=0;i<2;i++){
      const tint=1.02+.237*rand(),radius=.131+.165*rand(),lift=(i===0?2.26:.79)*rand();
      const start=.115*rand(),extent=.74+rand()*.258;
      const loc=strand(max(0,min(1,u+(rand()-.5)*.024)));
      const path=v=>{
        const t=mix(start,extent,v),q=loc(t),s=sin(PI*v);
        const h=.21+.49*r+lift*s+.45*sin(v*7+phi)*s;
        q[0]+=.59*sin(v*7+phi+i)*s;
        q[1]+=.94*cos(v*4+phi+1.92*i)*s;
        return add(q,scale(outward(t,q),h*s**.55));
      };
      tube(fine,path,v=>tip(v,radius,.76),v=>tone(color,tint*shade(u,v)),head,4,24);
    }
  }
}

// A second sweep grows at the hairline, rolls over the temple and
// disappears into the nape. In profile this is a connected surface,
// including the area behind the ear where the lower braid is tied.
function temple(g,s,twin){
  const {base,rand,half,cx,eye,cz,head,fine,tip,color}=g;
  const b=(a,v,h)=>base(s*a,v,h);
  const guides=[];
  for(let k=0;k<=11;k++){
    const u=k/11,t=sin(PI*u),w=sin(14*u+1.2*s)*t;
    const curl=(twin?1.1:1.4)*w;
    const line=[
      b(.14+.96*u,.83+.157*u,-3.1),
      b(.48+.67*u,.738+.289*u,.32+6.04*t+curl),
      b(.846+.38*u,.671+.381*u,1.41+7.73*t+2*curl),
      b(1.182+.16*u,.669+.371*u,1.19+9.36*t+.69*curl),
      b(1.502+.089*u,.655+.342*u,-2.8+11.97*t+2.1*curl),
      b(1.85+.03*u,.617+.359*u,-1.36+10.21*t+curl),
      b(2.167+.012*u,.609+.365*u,-1.14+9.16*t+curl),
      b(2.562-.22*u,.699+.232*u,-2.13+6.19*t),
      b(2.893-.63*u,.741+.143*u,-6.14)
    ];
    for(let j=1;j<line.length-1;j++){
      const v=j/8,q=line[j],inset=fade(.69,1,u)*fade(.32,.57,v);
      q[1]+=3.38*cos(11*v+1.8*u+s*.35)*t+3.15*w-6.21*inset;
      q[0]+=s*((twin?-.92:1.08)*t+inset*1.5)-s*fade(.84,1,u)*5.36;
    }
    // Short hanging hair at the front of the ear. The lowest curve
    // rolls back up to clear the helix as it passes over it.
    const sideburn=fade(.58,1,u);
    line[1][1]+=sideburn*1.06;
    line[2][1]+=sideburn*2.81;
    line[3][1]+=sideburn*1.26;
    line[3][0]+=sideburn*s*.96;
    line[5][2]-=3.38*u;
    line[6][2]-=5.1*u;
    guides.push(line);
  }
  const lift=(u,t)=>sin(PI*t)*sin(PI*u)*(.86*sin(33*u+4*t)+.41*cos(56*u+12*t));
  const dye=(u,t)=>(.94+.12*cos(17*u+3*t)+.14*sin(33*u+2*t))*(.92+.097*sin(8*t)-.18*fade(.54,.92,t));
  waveBed(g,guides,s,47,lift,dye,84,26);
  // Curved wisps at the front of the ear blend into the shorter growth.
  for(let i=0;i<26;i++){
    const u=rand(),f=rand(),a=rand(),p=.88+.49*u;
    const q=b(p,.87,2.31),end=[cx+s*(half*(.904+.083*u)),eye-4+21*f,cz+32+6*a-14*u];
    const line=[q,[q[0]+s*(3.84+3*f),q[1]+8,q[2]+2*u],
      [end[0]+s*2.47,eye-3+9*a,end[2]+6],end];
    const path=t=>{
      const p=spline(line,t);
      p[0]+=s*sin(PI*t)*(1.87*sin(6*t+5*f)+1.2);
      p[2]+=t*3.4*sin(6*t+4*a);
      return p;
    };
    tube(fine,path,t=>tip(t,.18+a*.243,.477),tone(color,.69+.63*f),head,4,14);
  }
}

// A continuous centre part. Each guide starts on the fitted part and
// travels around the temple to the tie. Let wider curls lift from the
// same roots without opening a wedge in front of the ear.
export function parted(g){
  const {base,head,hair,cx,color,tip,rand,fine,clump}=g;
  const twin=hair.style==='twin',braid=hair.style==='braid';
  const volume=braid?.53:twin?.84:1;
  // Behind the end of the part, the two sweeps join in a small spiral.
  // Lay this section over the real crown to close the centre seam.
  const swirl=[];
  for(let i=0;i<=14;i++){
    const d=(i-7)/7,track=[];
    for(let j=0;j<=10;j++){
      const t=j/10,w=sin(PI*t),z=.048-.749*t;
      const x=d*(.266+.232*w)+.074*cos(8*t+2*d)*w;
      const a=Math.atan2(x,z);
      const k=fade(1,.52,abs(d))*(.7+.3*volume);
      const h=-3.72+fade(.03,.184,t)*fade(.89,.38,t)*k*(9.4+1.8*cos(9*d+6*t));
      const q=base(a,Math.hypot(x,z),h);
      q[0]+=k*t*5.47*sin(8*t+1.52*d);
      track.push(q);
    }
    swirl.push(track);
  }
  waveBed(g,swirl,1,28,(u,t)=>.63*cos(26*u+6*t)*sin(PI*t),
    (u,t)=>.962+.118*sin(18*u+5*t)-.237*fade(.39,.896,t));
  for(const s of [-1,1]){
    const b=(a,v,h)=>base(s*a,v,h);
    const tracks=[
      [[0,1],[.23,.995],[.48,.995],[.78,.997],[1.15,.989],[1.47,.981],[1.87,.899],[2.28,.89],[2.72,.85],[PI,.84]],
      [[0,.984],[.24,.938],[.515,.93],[.786,.954],[1.087,.957],[1.42,.943],[1.792,.833],[2.24,.805],[2.72,.761],[PI,.734]],
      [[0,.938],[.25,.858],[.544,.871],[.802,.88],[1.093,.852],[1.423,.868],[1.805,.796],[2.229,.717],[2.69,.668],[PI,.632]],
      [[0,.851],[.28,.772],[.565,.762],[.884,.764],[1.144,.756],[1.472,.768],[1.837,.735],[2.218,.651],[2.69,.616],[PI,.596]],
      [[0,.731],[.326,.68],[.621,.664],[.972,.683],[1.263,.657],[1.546,.701],[1.888,.629],[2.26,.581],[2.67,.551],[PI,.553]],
      [[0,.594],[.383,.53],[.794,.568],[1.12,.59],[1.357,.584],[1.708,.589],[2.048,.564],[2.38,.522],[2.83,.509],[PI,.497]],
      [[0,.412],[.506,.382],[.99,.428],[1.332,.466],[1.627,.512],[1.907,.51],[2.188,.472],[2.55,.459],[2.882,.441],[PI,.437]],
      [[0,.201],[.763,.214],[1.462,.302],[1.721,.414],[1.986,.434],[2.244,.406],[2.448,.427],[2.714,.409],[2.891,.401],[PI,.41]],
      [[0,0],[1.78,.157],[2.036,.266],[2.229,.337],[2.386,.361],[2.565,.381],[2.743,.391],[2.862,.396],[3.02,.388],[PI,.372]],
      [[PI,.175],[2.55,.2],[2.55,.279],[2.647,.315],[2.7,.327],[2.803,.342],[2.898,.358],[2.958,.367],[3.068,.372],[PI,.372]],
      [[PI,.24],[2.968,.248],[2.905,.288],[2.87,.307],[2.903,.345],[2.97,.357],[3.025,.374],[3.057,.385],[3.107,.392],[PI,.39]]
    ];
    const sheet=tracks.map((track,i)=>track.map(([a,v],j)=>{
      const u=i/10,t=j/9,k=sin(PI*t),off=.24*s+1.7*t;
      const ridge=sin(16*t+5.4*u+.32*s-.71)*volume;
      const crown=fade(.974,.767,v)*fade(.96,.69,u);
      const lift=volume*(4.02+1.76*ridge+1.75*cos(16*u+off))*fade(0,.13,u)*fade(.92,.755,u);
      const q=b(a,v,-.54+k**.68*(2.89*volume+lift)+3.27*crown*fade(0,.13,t)-1.5*fade(.123,0,u));
      q[1]+=k*(3.97*ridge+2.45*volume*sin(u*15+7*t));
      q[2]+=k*(-3.47*ridge+volume*cos(u*15+7*t));
      q[0]+=s*1.92*ridge*k;
      if(!j){
        q[0]=cx+s*(.57+.51*cos(v*9+.5*s)+.12*sin(v*19+s));q[1]+=.35;
      }
      return q;
    }));
    const roll=(u,v)=>volume*fade(0,.14,v)*fade(.986,.67,v)*
      (2.08*cos(37*u+4.87*v+sin(14*v+1.45*s))+.76*sin(57*u+9*v+s));
    const shade=(u,v)=>(1.075+.185*sin(32*u+5*v+.46*s)+.094*cos(68*u-5*v))*
      (.928-.32*fade(.678,.98,v)+.179*fade(.02,.16,v));
    waveBed(g,sheet,-s,74,roll,shade);
    // Loose hairs spring away from the hairline before tightening at the ear.
    for(let i=0;i<43;i++){
      const k=i/43,h=rand(),phi=rand()*2.14,outer=8.75*h;
      const a=.17+.83*k;
      const pts=[b(a,.995,-2),b(a+.163,.843,4.14+outer*.61),b(a+.423,.779,4.93+outer),
        b(a+.68,.707,5.24+outer),b(a+.973,.687,7.51),b(a+1.19,.669,2.41)];
      const path=t=>{
        const q=spline(pts,t);
        q[1]+=sin(PI*t)*(4.65*sin(9.68*t+phi+7*k));
        q[0]+=s*6.1*h*sin(PI*t);
        return q;
      };
      const rad=.21+.27*rand();
      tube(fine,path,t=>tip(t,rad,.63),tone(color,.77+.44*h),head,4,18);
    }
    // Embed the part into the crown and carry the darker roots past
    // the temple, without covering the edge of the ear.
    for(let i=0;i<38;i++){
      const u=i/37,v=.82+.16*u,phase=rand()*2;
      const pts=[b(0,v,-.89),b(.181,v-.036,3.38),b(.429,v-.021,5.11),
        b(.73,v-.048,5.88),b(.949,v-.038,6.32),b(1.12,v-.068,6.98),
        b(1.45,v-.072,6),b(1.767,v-.091,4),b(2.123,v-.11,1)];
      pts[0][0]=cx+s*(.762+.839*rand());
      const path=t=>{
        const q=spline(pts,t),w=sin(PI*t);
        q[1]+=w*(5.32*volume*sin(12*t+1.27*u+.58*s+phase*.51)+1.18*cos(17*u+2*t));
        q[0]+=w*s*1.04*cos(11*u+6*t);
        return q;
      };
      clump(path,2.8+rand()*1.24,1.31,tone(color,.933+.273*rand()),
        {m:22,n:6,fly:1,point:.67,variation:.142});
    }
    if(!braid)temple(g,s,twin);
    // Shorter, finer growth around the ear. Avoid letting the edge of
    // the longer locks make a vertical wall at the side of the face.
    for(let i=0;i<53;i++){
      const u=i/52,a=.986+.411*u,h=rand(),r=rand();
      const points=[b(a,.749,-1),b(a+.021,.876,2.1),b(a+.084,.966,1.11),b(a+.156,1,-1.78)];
      points[3][1]+=7+12*r-8*u;
      points[3][0]+=s*(1.25+h);points[3][2]+=1.56*r;
      tube(fine,t=>spline(points,t),t=>tip(t,.35+.44*h,.43),tone(color,.68+.47*h),head,4,11);
    }
    for(let i=0;i<(twin?13:9);i++){
      const u=rand(),phase=rand()*2.7,r=rand(),a=braid?.87+.32*u:1.03+.41*u;
      const q=b(a,.874,3.92);
      const len=braid?36+92*r:21+(twin?31:49)*r;
      const path=t=>add(q,[s*(t*(7+7.5*u)+7.3*sin(t*7.8+phase)*t+10*sin(PI*t)),
        len*t,7.26*sin(t*9+phase)*t+8.78*sin(PI*t)-16*t*u]);
      tube(fine,path,t=>tip(t,.194+.217*r,.56),tone(color,.87+.31*rand()),head,5,24);
    }
    // Feather a few flyaways across the mass at the temple.
    for(let i=0;i<29;i++){
      const start=rand(),phi=2.65*rand(),distance=.78+.15*rand();
      const line=sheet[1+i%6];
      const path=t=>{
        const q=spline(line,mix(.04*start,.91,t)),w=sin(PI*t);
        const d=g.outward(t,q);
        q[1]+=4.17*sin(9*t+phi)*w;
        return add(q,scale(d,w*(2.75+6*start)));
      };
      tube(fine,path,t=>tip(t,.142+.176*rand(),.66),tone(color,distance*1.47),head,4,26);
    }
  }
}

// Brushed back at the forehead, curling away at the temple and over
// the ear. The roots follow the fitted hairline at the two recessions.
export function wave(g){
  const {base,cx,eye,cz,half,color,rand,head,tip,fine,hair}=g;
  const top=base(0,0)[1]-7.5,depth=cz-base(PI,.59)[2]+7,span=half+hair.extra;
  const C=(x,y,z)=>[cx+x*span/82,eye+y*(eye-top)/109,cz+z*depth/103];
  // Root layer across the occipital bone. It follows the actual nape
  // instead of cutting a flat line across a fitted head.
  for(const s of [-1,1]){
    const down=[];
    for(let i=0;i<=12;i++){
      const u=i/12,a=mix(1.09,PI,u);
      const q=[];
      for(let j=0;j<=11;j++){
        const v=j/11,l=sin(PI*v);
        const k=a-(.13+.096*sin(10*v+4*u))*l*(1-u)+.045*sin(12*v+6*u)*l;
        const r=.285+.735*v;
        const p=base(s*k,r,-1.42+(2.84+u*1.16)*l);
        const back=fade(.83,1.67,a),edge=fade(.7,.99,v);
        p[0]+=s*(1-u)*l*(2.32+1.61*sin(16*v+14*u));
        p[1]+=(3.18*sin(13*u+3*v)+1.83*cos(25*u+1.44*v))*l+edge*back*5;
        p[2]-=back*(1.97*l+3.91*edge);
        q.push(p);
      }
      down.push(q);
    }
    waveBed(g,down,-s,31,(u,t)=>1.18*sin(23*u+5*t)*sin(PI*t),
      (u,t)=>(1.17+.117*sin(19*u+5*t))*(.96-.28*fade(.58,1,t)));
  }
  const arch=[];
  for(let k=0;k<=12;k++){
    const u=k/6-1,e=abs(u),a=.751*u+.093;
    const hairline=base(a,.996,-4.17);
    const start=base(a,.916,5.13);
    start[1]+=1.1*e;
    const radius=1-e*e,asym=sin(u*4)*4;
    const pts=[hairline,start,
      C(42*u+8,-79-5*radius+asym,73-21*e*e),
      C(51*u+6,-85-13*radius+asym,57-17*e*e),
      C(61*u-6,-77-30*radius,32-9*e),
      C(66*u-9,-68-39*radius,5-3*e),
      C(69*u-3,-61-44*radius,-24-4*e),
      C(66*u+1,-57-40*radius,-54+3*e),
      C(61*u+3,-43-34*radius,-84+15*e),
      C(51*u-4,-23-17*radius,-104+16*e),
      C(41*u-2,-3-11*radius,-106+13*e),
      C(31*u+3,19-3*radius,-98+9*e),
      C(14*u+2,42,-76+4*e),C(8*u,56,-44)];
    // Bury the border of each wave. It must meet the softer temporal
    // volume without drawing a horizontal ledge over it.
    pts.forEach((q,i)=>{
      const t=i/13,fadeOut=fade(.74,1,e)*sin(t*PI);
      q[1]+=13.12*fadeOut;q[2]+=14.01*fadeOut*fade(.36,.71,t);
    });
    arch.push(pts);
  }
  waveBed(g,arch,1,56,(u,v)=>2.31*sin(v*12+u*16)*sin(PI*v)+.56*sin(36*u+v*5),
    (u,v)=>(1.138+.104*cos(22*u-7*v)+.157*gauss((v-.207)/.085))*(.74+.26*fade(0,.152,v)-.32*fade(.57,.94,v)));
  for(const s of [-1,1]){
    const curves=[];
    for(let k=0;k<=9;k++){
      const u=k/9,d=(x,y,z)=>C(s*x,y,z),a=.63+.608*u;
      const start=base(s*a,.994,-2.2),lift=base(s*a,.896,6.18);
      const strand=[start,lift,d(57+9*u,-81+46*u,43-16*u),
        d(67+6*u,-79+53*u,28-13*u),d(74+5*u,-70+49*u,13-16*u),
        d(73+6*u,-61+39*u,-4-14*u),d(71+6*u,-51+36*u,-23-15*u),
        d(68+6*u,-46+49*u,-51-14*u),d(55+6*u,-35+53*u,-78-1*u),
        d(41+6*u,-18+48*u,-99+22*u),d(29+5*u,6+34*u,-103+28*u),
        d(21+2*u,29+17*u,-82+35*u),d(9,54+3*u,-49+13*u)];
      // At the temple the wave runs nearly parallel to the top of the ear.
      strand.forEach((p,i)=>{
        const w=sin(PI*i/12),a=sin(i*1.65+.91*u+s*.49);
        p[1]+=a*w*6.29;p[0]+=s*w*(2.84*a+2.67*sin(14*u+.59*i));
      });
      // Wrap the lower edge back in before the ear, and above the nape.
      for(const [i,q] of strand.entries()){
        const v=i/12,w=fade(.78,1,u)*sin(PI*v)**.37;
        q[0]-=s*(13.2+13.6*fade(.58,.86,v))*w+s*fade(.217,0,u)*sin(PI*v)*8.4;
        q[1]+=(6.37-7.91*fade(.29,.8,v))*w;
        q[2]+=10.63*fade(.42,.83,v)*w;
      }
      curves.push(strand);
    }
    waveBed(g,curves,s,42,(u,v)=>1.83*sin(18*u+8*v+.29*s)*sin(v*PI)+.58*sin(49*u+9*v),
      (u,v)=>(1.151+.109*cos(14*u-5*v)+.098*gauss((v-.31)/.15))*(.83+.17*fade(0,.142,v)-.34*fade(.52,.93,v)));
    // A narrow triangle of down at the root of the sideburn.
    for(let j=0;j<83;j++){
      const u=rand(),length=rand()*7.12;
      const pts=[base(s*(.934+.184*u),.78,1.69),C(s*64,-47+12*u,27-5*u),
        C(s*(66+1.6*u),-28+5*u,21-13*u),C(s*(64+2.3*u),-9+9*u,19-13*u),C(s*61,12+length-17*u,16-7*u)];
      tube(fine,t=>spline(pts,t),t=>tip(t,.38+u*.58,.47),tone(color,.83+.52*rand()),head,4,17);
    }
  }
}
