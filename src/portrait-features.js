// Face-local surface refinement for the rigged, millimetre-scale portraits.
// Apply after the artist's large forms, before measuring accessory anchors.
// No use of camera space or animation state.
import {faceUV} from './portrait-maps.js';
const {abs,exp,sin,cos,PI,sqrt,max,min,pow,hypot}=Math;
const mix=(a,b,t)=>a+t*(b-a);
const blend=(a,b,t)=>a.map((x,i)=>mix(x,b[i],t));
const gain=(a,f)=>a.map(x=>x*f);
const G=(x,w)=>exp(-(x*x)/(w*w));
function fade(a,b,x){
  const t=max(0,min(1,(x-a)/(b-a)));
  return t*t*(3-2*t);
}
function mean(values){
  const r=values[0].map(()=>0);
  for(const v of values)for(let k=0;k<r.length;k++)r[k]+=v[k]/values.length;
  return r;
}
function binding(a,b){
  const w=new Map();
  for(const [i,t] of [...a,...b])if(t>0)w.set(i,(w.get(i)||0)+t);
  const top=[...w].sort((x,y)=>y[1]-x[1]).slice(0,4);
  const sum=top.reduce((s,v)=>s+v[1],0);
  if(!sum)throw Error('Empty portrait binding');
  return top.map(([i,w])=>[i,w/sum]);
}

// Local Loop refinement. A shared edge gets one midpoint. Split the
// neighbour too, even across the falloff, so there are no T junctions.
export function refinePortraitSkin(skin,eyeY,eyeZ){
  const {v,f}=skin,n=v.length;
  const weight=v.map(({p:[x,y,z]})=>fade(85,62,abs(x))*fade(-115,-92,y-eyeY)*
    fade(64,38,y-eyeY)*fade(-64,-25,z-eyeZ));
  const around=v.map(()=>new Set()),edges=new Map();
  function key(a,b){return min(a,b)*n+max(a,b)}
  for(let i=0;i<f.length;i+=3){
    for(let k=0;k<3;k++){
      const a=f[i+k],b=f[i+(k+1)%3],c=f[i+(k+2)%3];
      if(!weight[a]&&!weight[b])continue;
      around[a].add(b);around[b].add(a);
      const id=key(a,b);
      if(!edges.has(id))edges.set(id,{a,b,opp:[]});
      edges.get(id).opp.push(c);
    }
  }
  for(const e of edges.values()){
    const {a,b,opp}=e,A=v[a],B=v[b];
    const m=blend(A.p,B.p,.5),s=.25*min(weight[a],weight[b]);
    const p=opp.length===2&&s?blend(m,blend(v[opp[0]].p,v[opp[1]].p,.5),s):m;
    e.id=v.length;
    v.push({p,c:blend(A.c,B.c,.5),uv:blend(A.uv,B.uv,.5),w:binding(A.w,B.w),n:[0,0,0]});
  }
  const out=[];
  for(let i=0;i<f.length;i+=3){
    let a=f[i],b=f[i+1],c=f[i+2];
    let d=edges.get(key(a,b))?.id,e=edges.get(key(b,c))?.id,h=edges.get(key(c,a))?.id;
    if(d===undefined&&e===undefined&&h===undefined){out.push(a,b,c);continue}
    // A marked vertex always splits its two incident edges.
    if(d!==undefined&&e!==undefined&&h!==undefined){
      out.push(a,d,h,d,b,e,h,e,c,d,e,h);
    }else{
      while(d===undefined||e===undefined){
        [a,b,c]=[b,c,a];[d,e,h]=[e,h,d];
      }
      out.push(d,b,e,a,d,e,a,e,c);
    }
  }
  const old=v.slice(0,n).map(q=>q.p),color=v.slice(0,n).map(q=>q.c);
  for(let i=0;i<n;i++){
    const w=weight[i];
    if(!w)continue;
    const ids=[...around[i]];
    if(ids.length<3)continue;
    const beta=.625-(.375+.25*cos(2*PI/ids.length))**2;
    v[i].p=blend(old[i],mean(ids.map(j=>old[j])),w*beta);
    v[i].c=blend(color[i],mean(ids.map(j=>color[j])),w*.52);
  }
  skin.f=out;
  return v.length-n;
}

// The socket, mouth line and skin colours stay individual to the design.
// y coordinates are relative to the centre of the eyes, except mouthY.
const profiles={
  ink:{base:0xaa7657,shade:0x674332,lip:0x824a3c,iris:0x71462b,brow:0x211b1c,
    width:13.7,up:3.35,down:2.46,tilt:1.14,gaze:[1.85,-.04],arch:[12,15,19,18,13],browDepth:7.7,
    mouthY:1609.3,mouthW:27,lift:-3.2,bow:4.3,lower:6.5,nostril:11.6,naresY:1637.2},
  cook:{base:0xb87d55,shade:0x6e3b2c,lip:0x85443b,iris:0x714529,brow:0x301d1b,
    width:13.65,up:3.5,down:2.68,tilt:1.57,gaze:[-.71,-.01],arch:[13,15,18.75,18,12],browDepth:5.78,
    mouthY:1610.9,mouthW:27.6,lift:5,bow:6.1,lower:8.4,nostril:11.9,naresY:1640.2},
  dj:{base:0xd9a68c,shade:0x7e4842,lip:0x934854,iris:0x806041,brow:0x382026,
    width:13.9,up:3.38,down:2.89,tilt:1.59,gaze:[-.51,-1.11],arch:[14,16,20,21,16],browDepth:5.05,
    mouthY:1607.6,mouthW:25.6,lift:-.88,bow:5.15,lower:7.35,nostril:10.6,naresY:1636},
  broker:{base:0x794630,shade:0x49241d,lip:0x754038,iris:0x6d4227,brow:0x231b19,
    width:13.33,up:2.91,down:2.67,tilt:-.35,gaze:[-.35,-.57],arch:[16,19,21,19,13],browDepth:8.6,
    mouthY:1610,mouthW:30,lift:-2.7,bow:6.3,lower:9,nostril:13.8,naresY:1639}
};

export function finishPortrait(role,tools){
  const {skin,eyeY,eyeZ,mesh,projector,surface,tube,bead,ink,pathAt,head}=tools;
  const P=profiles[role];
  if(!P||!Number.isInteger(head))throw Error('Missing head or facial proportions');
  const cook=role==='cook',dj=role==='dj',broker=role==='broker',artist=role==='ink';
  // Keep a coarse copy for cap fitting so the groom is independent
  // of facial tessellation and hair rays don't hit the lid details.
  const scalpBase={f:skin.f,v:skin.v.map(v=>({p:v.p.slice()}))};
  let state=73152;
  const rand=(a,b)=>mix(a,b,(state=Math.imul(1664525,state)+1013904223>>>0)/4294967296);
  refinePortraitSkin(skin,eyeY,eyeZ);
  const warm=ink(P.base),shadow=ink(P.shade);
  for(const v of skin.v){
    const [x,Y,z]=v.p,y=Y-eyeY,a=abs(x);
    const gate=fade(80,58,a)*fade(-116,-91,y)*fade(65,45,y)*fade(-42,-8,z-eyeZ);
    if(!gate)continue;
    const S=(u,t,w,h)=>G(a-u,w)*G(y-t,h);
    const fold=S(17+.41*(-y-40),-55,5.5,19);
    const eye=S(33,-.6,16,8.5),bag=S(32,-10,17,4.6);
    const cheek=S(43,-24,21,12),sunken=S(48,-46,19,19);
    const age=broker?1:artist?.73:cook?.41:.19;
    const lip=S(0,P.mouthY-eyeY,28,12);
    const temple=S(56,6,13,18);
    const philtrum=S(4.3,-55,2.8,7)-.8*S(0,-55,2.6,6);
    const furrow=S(4+.15*(y-17),20,1.86,9);
    const crease=G(y-30-1.25*sin(.12*x),.94)+.7*G(y-37-1.62*cos(x*.09),1.05);
    const lines=age*(.73*furrow+.45*crease*G(x,36));
    const line=S(29,-14+.013*(a-33)**2,17,1.9);
    const crow=G(a-52,9)*(G(y+3+(a-48)*.44,1.11)+.74*G(y+1+(a-48)*.086,.95));
    const groove=(broker?1.2:age)*(.33*crow+.52*line);
    const nose=G(a-P.nostril,6)*G(Y-P.naresY,3.2);
    const scar=cook?G(x-49-3*sin(y*.17),9)*G(y+45,25):0;
    v.p[2]+=gate*((dj?2.3:cook?2.6:1.25)*cheek-(dj?2.35:artist?1.55:.25)*sunken
      -1.26*temple-2.2*eye+.84*bag-.8*groove+.48*philtrum-.87*lines-.6*age*fold
      +1.05*S(0,-36,8,6)-.83*nose+.48*scar+.65*S(0,-98,22,11));
    v.c=blend(v.c,warm,gate*(.06+.19*lip+.11*sunken));
    v.c=gain(v.c,1+gate*(.075*cheek-.12*eye-.26*groove-.31*lines-.58*nose-.08*age*fold));
    v.n=[0,0,0];
  }
  // Look up the colour of the surrounding real skin at the outer
  // eyelid. Reuse its UVs, texture and material on the new lid surface.
  const cells=new Map();
  for(const {p:[x,y,z],c} of skin.v){
    if(abs(x)>62||abs(y-eyeY)>24||z<eyeZ+1)continue;
    const key=Math.floor(x/6)+64*Math.floor(y/6);
    if(!cells.has(key))cells.set(key,[]);
    cells.get(key).push({x,y,c});
  }
  function nearby(x,y){
    const key=Math.floor(x/6)+64*Math.floor(y/6);
    const color=[0,0,0];
    let total=0;
    for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++){
      for(const v of cells.get(key+i+64*j)||[]){
        const k=G(x-v.x,3.7)*G(y-v.y,3.7);
        for(let c=0;c<3;c++)color[c]+=k*v.c[c];
        total+=k;
      }
    }
    return total>.005?gain(color,1/total):shadow;
  }
  const faceZ=projector(skin,([x,y])=>y>1510&&abs(x)<110),skinZ=projector(skin);
  const lid=mesh('02 • Eyelids, nostrils and folds','Warm folds',null,.58);
  const brows=mesh('03 • Layered eyebrows','Brow','strand',.76);
  const eyes=mesh('04 • Eyes | radial irises and pupils','Cornea',null,.28);
  const glints=mesh('05 • Catchlights','Catchlight',null,.18,0,[.46,.41,.36]);
  const lips=mesh('05a • Vermilion and lip corners','Vermilion',null,.51);
  const faceLine=(points,r,c,offset=.15,M=lid,n=6,m=20)=>tube(M,t=>{
    const [x,y]=pathAt(points,t);
    return [x,y,faceZ(x,y)+offset];
  },t=>r*(.025+.975*pow(max(0,sin(PI*t)),.59)),c,head,n,m);

  for(const s of [-1,1]){
    // Match the exposed part of the globe to both lid margins. The back
    // of an open socket is never a valid anchor for a surface detail.
    const cx=33.1,cy=eyeY+(broker?-1.75:artist?-1.23:dj?-.95:-.14);
    const [dx,dy]=P.gaze,irisX=cx+s*dx-.58;
    const radius=5.96,iris=ink(P.iris);
    function gap(t,upper){
      const q=2*t-1,w=pow(max(.002,1-q*q),.79);
      return P.tilt*q-.22+(upper?P.up*(1-.19*q): -P.down*(1+.13*q))*w;
    }
    function dome(x,y){
      const u=(x-cx)/P.width;
      return eyeZ+(broker?11.79:artist?12.67:13.25)-2.44*u-6.07*u*u-.027*y*y;
    }
    function orbit(t,dy){
      const x=cx+P.width*(2*t-1);
      return [x*s,cy+dy,dome(x,dy)];
    }
    const aspect=128;
    surface(eyes,aspect,38,(t,u)=>{
      const y=mix(gap(t,false),gap(t,true),u),pt=orbit(t,y);
      const x=s*pt[0]-irisX,Y=y-dy;
      const r=hypot(x,Y)/radius,theta=Math.atan2(Y,x);
      const gold=.44+.23*sin(theta*43+r*5)+.19*sin(theta*61-r*3)+.14*sin(theta*24);
      const sclera=blend(ink(broker?0xaa9183:artist?0xbda996:0xc0ab9c),ink(0x884b44),.84*G(t,.095)+.23*G(t-1,.14));
      const pigment=gain(iris,(.55+.93*gold)*(.93-.28*Y/radius));
      const ring=blend(pigment,ink(0x261a19),fade(.75,.94,r));
      const pupil=blend(ink(0x100d11),ring,fade(.405,.49,r));
      let c=blend(pupil,sclera,fade(.98,1.05,r));
      c=gain(c,.99-.61*fade(.4,1,u)-.26*fade(.26,0,u)-.23*pow(abs(2*t-1),4));
      pt[2]+=.18*max(0,1-r*r)*sin(u*PI);
      return [pt,c,head];
    },s<0);
    for(const [a,b,r] of [[-1.44,1.35,.66],[1.75,-1.04,.24]]){
      const x=irisX+s*a,y=dy+b,t=.5+.5*(x-cx)/P.width;
      if(y-r>gap(t,false)&&y+r<gap(t,true))
        bead(glints,[s*x,cy+y,dome(x,y)+.19],[r,r*.86,.21],0xfff3df,head,12,8);
    }
    for(const upper of [true,false]){
      const sign=upper?1:-1;
      function fold(t,u){
        const q=t*2-1,span=pow(max(0,sin(PI*t)),.62);
        const a=gap(t,upper),pt=orbit(t,a);
        const x=pt[0]+s*q*u*5.2;
        const y=pt[1]+sign*u*span*(upper?9.85:8.91);
        const edge=faceZ(x,y);
        const lift=span*(upper?.99:.55)*sin(PI*u)*fade(.78,.19,u);
        const end=mix(pt[2]-.61,edge,fade(eyeZ+1,eyeZ+6,edge));
        const depth=mix(pt[2]+.08,end-.32,fade(.04,.99,u));
        const base=mix(depth,end+.035,fade(.32,.95,u));
        const crease=span*(upper?.48:.16)*G(u-.56,.147);
        const roll=fade(.96,.67,abs(q));
        const z=base+lift-crease-.38*fade(.63,1,u);
        return [x,y,mix(z,end-.45,fade(.08,.66,u)*(1-roll))];
      }
      surface(skin,aspect,16,(t,u)=>{
        const point=fold(t,u),[x,y,z]=point;
        const tone=nearby(x,y);
        const amount=fade(.78,0,u)*(upper?.5:.23);
        const c=blend(tone,gain(shadow,dj?.55:.77),amount);
        const shade=1-(upper?.22:.08)*G(u-.54,.13);
        return [point,gain(c,shade),head,...faceUV(x,y-eyeY,z-eyeZ)];
      },(s<0)===upper);
      tube(lid,t=>fold(t,0),t=>((upper?(dj?.72:.47):.27)*(.02+.98*sin(PI*t))),
        upper?0x2c1818:(dj?0x733e3d:0x84473e),head,7,60);
      if(upper){
        // Group short and long lashes along the actual waterline.
        for(let k=0;k<46;k++){
          const t=.17+.796*(k+rand(.15,.85))/46;
          const p=fold(t,0),l=rand(1.4,3.4)*(dj||cook?1.34:1)*(.45+t*.72);
          tube(brows,[p,[p[0]+s*l*.39,p[1]+.24,p[2]+.58*l],
            [p[0]+s*l*(.47+.46*t),p[1]+.48*l,p[2]+.81*l]],
            v=>.16*(1-v)+.018,0x28191a,head,4,4);
        }
      }
    }
    // Brow hairs follow the arch, with a soft root instead of a dark rod.
    const curve=P.arch.map((v,i)=>[10+12.25*i,cy+v+(cook?s*1.62:dj?s*.83:-s*.59)]);
    const brow=(t,w)=>{
      const [a,b]=pathAt(curve,t);
      const span=pow(max(.00001,sin(PI*t)),.55);
      const y=b+P.browDepth*w*(1.6-.97*t)*span;
      return [a*s,y,faceZ(a*s,y)+(.9+.3*G(t-.4,.3))*span*(1-4*w*w)-.15];
    };
    surface(brows,58,8,(t,v)=>[brow(t,v-.5),gain(ink(P.brow),1.14+.45*v),head,v*.13,t],s<0);
    for(let j=0;j<146;j++){
      const u=rand(.017,.942),h=rand(-.6,.27),l=rand(.05,.133),r=rand(.105,.26);
      const rise=rand(.08,.66)*(1-u)+.08;
      const c=gain(ink(P.brow),rand(.67,2.3));
      tube(brows,t=>{
        const p=brow(min(.999,u+l*t),h+rise*t);
        p[2]+=.27+.57*sin(t*PI);
        return p;
      },t=>.013+r*pow(1-t,.54),c,head,4,5);
    }
    // Set the nostril in the underside of the alar wing. Sample the
    // surrounding skin rather than tracing the nasal cavity itself.
    surface(lid,36,9,(u,v)=>{
      const q=u*2-1,x=s*(P.nostril+q*(broker?6:4.93)),t=pow(max(.001,1-q*q),.68);
      const y=P.naresY+.58-q*q*1.36-q*.57+(v-.5)*(broker?4.6:3.66)*t;
      const z=faceZ(x,y),bridge=mix(faceZ(x,P.naresY-4.6),faceZ(x,P.naresY+5.7),fade(-4.6,5.7,y-P.naresY));
      const a=sin(PI*v)*t;
      return [[x,y,max(z,bridge-.68)+.41*a-.095],blend(shadow,ink(0x281313),fade(0,.68,a)),head];
    },s<0);
  }

  // A continuous lip section spans the mouth opening. The centre of
  // the seam is on the outer envelope of both lips, not the rear wall.
  function mouth(t){
    const x=(t*2-1)*P.mouthW,u=abs(x/P.mouthW);
    const bow=.37*G(abs(x)-7.1,4.4)-.26*G(x,3.9);
    const y=P.mouthY+P.lift*u**1.83+bow+(cook?1.3*x/P.mouthW:0);
    const span=pow(max(.0001,1-u*u),.74);
    const probes=[-5,-3,-1,1,3,5].map(h=>faceZ(x,y+h));
    return {x,y,span,bow,z:max(...probes)};
  }
  const envelope=Array.from({length:97},(_,i)=>mouth(i/96).z);
  function outer(t){
    const i=Math.round(96*t);
    const samples=[-2,-1,0,1,2].map(k=>envelope[max(0,min(96,i+k))]);
    return (samples[0]+4*samples[1]+6*samples[2]+4*samples[3]+samples[4])/16;
  }
  for(const side of [1,-1]){
    surface(lips,96,20,(t,u)=>{
      const {x,y,span,bow}=mouth(t),z=outer(t);
      const size=(side>0?P.bow+bow:P.lower)*span;
      const Y=y+side*u*size;
      const vol=(side>0?1.3:1.94)*pow(sin(PI*u),.9)*span;
      const edge=faceZ(x,Y),base=mix(z,edge>z-6?edge:z-1,fade(.27,1,u));
      const Z=max(base,edge)+vol+(.44-1.1*fade(.53,1,u))*span;
      const shade=(side>0?.82:1.16)+.16*sin(PI*u)-.46*G(u,.16);
      const fine=.043*cos(x*3.4+sin(x*.8)+.8*u)+.045*cos(x*1.46+.31*u);
      let c=blend(ink(P.lip),warm,.14+.79*fade(.53,1,u));
      c=gain(c,(shade+fine)*(.72+.28*span));
      return [[x,Y,Z],c,head];
    },side<0);
  }
  tube(lips,t=>{
    const {x,y,span}=mouth(t),z=outer(t);
    return [x,y,z+.49*span];
  },t=>(dj?.53:.37)*pow(max(.001,sin(PI*t)),.6),dj?0x31161d:0x4f2924,head,7,96);

  if(cook){
    for(let k=0;k<8;k++){
      const path=Array.from({length:10},(_,j)=>[
        47+k+3.65*sin(.96*j+.42*k)+rand(-1,1),1657-4.85*j-1.55*k+rand(-1,1)
      ]);
      faceLine(path,rand(.24,.57),k%3===0?0xaa5141:k%3===1?0xcf7b5f:0x913b35,.16,lid,5,34);
    }
  }
  if(cook||dj){
    for(let k=0;k<78;k++){
      const x=rand(-58,58),y=eyeY-rand(14,41)-abs(x)*.08;
      const w=rand(.17,.49),z=faceZ(x,y);
      if(z<eyeZ-4||abs(x)<16&&y<eyeY-30)continue;
      bead(lid,[x,y,z+.017],[w,w*.87,.17],gain(shadow,rand(.96,1.68)),head,6,4);
    }
  }
  // Include the finished mouth when attaching hair. Without this step
  // a moustache guide can run to the back of the mouth in a single span.
  const vermilion=projector(lips);
  function attachment(x,y,sign=1,fallback=0){
    const z=faceZ(x,y,sign,fallback);
    if(sign!==1||abs(x)>P.mouthW||abs(y-P.mouthY)>14)return z;
    return max(z,vermilion(x,y,1,z));
  }
  return {faceZ:attachment,skinZ,lid,brows,faceLine,scalpBase};
}
