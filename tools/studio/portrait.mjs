// Landmark warps use the same continuous field for the facial surface, eyes,
// lips and mouth interior. Never move one UV island independently.
import {at,add,sub,dot,unit,scale,lerp,clamp,mix,gauss,sin,cos,atan2,
  hypot,abs,min,max,floor,fade,blend,tone,PI,rgb} from '../../src/studio/geom.mjs';
import {faceRegions,proportions,profileDepth} from '../../src/studio/landmarks.mjs';
import {beardColor} from '../../src/studio/beard.mjs';
import {luma} from './materials.mjs';
import {earWarp,earPigment} from '../../src/studio/ear.mjs';
export function sculpt(p,x,y,z){
  const [cx,eye,gap,nose,mouth,chin,half,cz]=p.face;
  const {lid=1,tilt=0,noseWidth=1,noseDepth=0,mouthWidth=1,smile=0,chin:jawDepth=0,jaw=0}=p.features??{};
  const d=x-cx,a=abs(d),sign=Math.sign(d),w=z-cz;
  const regions=faceRegions(d,y,w,nose,mouth,chin);
  const {front,nostril,lips,jawline}=regions,nearEye=a-gap*.5;
  const socket=gauss(nearEye/17)*gauss((y-eye)/13)*front;
  const [dx,dz]=proportions(d,regions,noseWidth,noseDepth,mouthWidth,jaw);
  const ear=fade(.825,1.07,a/half)*gauss((w+15)/27)*gauss((y-eye-18)/39);
  const tendon=fade(chin-35,chin+6,y)*fade(49,8,w);
  const slim=p.features?.throat??0;
  // A smile lifts the malar pads, gathers the lower eyelid and draws
  // the mouth corners back. Scale the field with the interocular distance
  // so its fold follows the cheek on narrow and broad faces.
  const joy=clamp(p.features?.cheekRaise??0)*front;
  const ax=a*(57/gap),drop=y-eye,fy=(y-nose)/(mouth-nose);
  const crescent=gauss((ax-35)/18.5)*gauss((drop-19+.22*(ax-30))/16);
  const underLid=gauss((ax-32)/16)*gauss((drop-7-.022*(ax-30))/4);
  const fold=20.7+13.71*fy-4.32*fy*fy;
  const corner=gauss((ax-25.32)/8.72)*gauss((y-mouth)/10.6);
  const puff=gauss((fy-.88)/1.03)*gauss((ax-39.43)/11.87);
  const X=x+dx-.35*ear*sign-slim*tendon*d/half+joy*sign*(1.8*corner+2.34*puff+1.33*crescent);
  const gaze=fade(-5,4,y-eye)*fade(10,3,y-eye);
  const Y=y+(lid-1)*(y-eye)*socket+tilt*socket*nearEye*.13+
    .46*socket*(1-gaze)+
    2.25*nostril-1.10*lips-smile*fade(3,24,a)*lips+
    ear*((p.features?.earDrop??6.03)+.37*(y-eye-17))-
    joy*(1.91*crescent+.72*underLid+1.09*corner+1.47*puff);
  const age=p.sculpt.age??.2;
  const smileLine=gauss((a-16-.38*(y-nose))/2.85)*gauss((y-mouth+10)/17);
  const cheek=gauss((a-35)/17)*gauss((y-eye-20)/15);
  const chinLine=gauss((y-mouth-11)/3.8)*gauss(d/18);
  const brow=gauss((a-23)/21)*gauss((y-eye+15+.18*nearEye)/7);
  const planes=1.73*cheek+(p.sculpt.brow??.3)*2.08*brow-
    (.91+2.4*age)*smileLine-.97*chinLine;
  // Accommodate the collar below the jaw without cutting a skin patch out.
  const neck=fade(chin-7,chin+38,y);
  const posterior=fade(-26,-68,w)*gauss((y-eye+15)/74);
  const side=profileDepth(p.features?.depthPins,eye,nose,mouth,chin,y,w);
  const nasolabial=gauss((ax-fold)/3.18)*gauss((fy-.754)/1.11);
  const smileSculpt=7.81*crescent+1.18*underLid-3.45*corner+4.81*puff-
    2.12*nasolabial-1.77*gauss((ax-24)/22)*gauss((drop+11)/7.8);
  const Z=z+side+dz+front*planes+joy*smileSculpt-7*posterior-2.1*ear-.5*slim*tendon+
    jawDepth*jawline*front-2.0*gauss((y-nose+1)/10)*gauss((a-14)/6)*front;
  const tight=p.features?.neckFit??.33;
  const earGuide=p.features?.ear;
  const [down,forward]=earGuide?earWarp(a/half,Y-eye,Z-cz,...earGuide.slice(4)):[0,0];
  // On an exposed crown the widest section belongs at temple height.
  // Taper as a smooth section, independently of brows and ear cartilage.
  const [taper=0,round=0]=p.features?.vault??[];
  const crown=gauss((y-(p.cranium??p.top)+3)/35);
  const occiput=fade(5,-50,w)*gauss((y-eye+24)/50);
  return [mix(X,cx,tight*neck)-d*taper*crown,Y+down,
    mix(Z,1,.32*neck)+forward+round*occiput];
}
export function refine(M){
  // A shared midpoint is pulled toward both tangent planes. Near the
  // mouth/eyelids keep the offset small to preserve the authored rim.
  const normals=M.normals().n;
  const mid=new Map(),F=M.faces,orig=M.p.length;
  const divide=(a,b)=>{
    const key=min(a,b)*orig+max(a,b);
    if(mid.has(key))return mid.get(key);
    const P=M.p[a],Q=M.p[b],m=lerp(P,Q,.5),D=sub(P,m);
    const A=normals[a],B=normals[b];
    const lift=scale(sub(scale(A,dot(A,D)),scale(B,dot(B,D))),.34);
    const p=add(m,scale(lift,min(1,1.15/(.00001+hypot(...lift)))));
    const uv=M.uv[a]?.map((v,i)=>mix(v,M.uv[b][i],.5));
    const k=M.vertex(p,blend(M.w[a],M.w[b],.5),uv,lerp(M.tint[a],M.tint[b],.5));
    mid.set(key,k);return k;
  };
  M.faces=[];M.n=null;
  for(let i=0;i<F.length;i+=3){
    const a=F[i],b=F[i+1],c=F[i+2];
    const d=divide(a,b),e=divide(b,c),f=divide(c,a);
    M.tri(a,d,f);M.tri(b,e,d);M.tri(c,f,e);M.tri(d,e,f);
  }
}
export function complexion(ctx){
  const {front,profile:p,study}=ctx;
  const [cx,eye,span,nose,mouth,chin,half,cz]=p.face;
  const {profile}=p.features??{};
  const aux=study&&profile;
  const [earX,eyeX,yEye,yNose,yMouth,yChin]=profile??[];
  const anchor=cz-(p.shape.gender?12:7);
  const sz=(earX-eyeX)/(half*(p.shape.gender?1.20:1.13));
  const curve=[[p.top,yEye-.82*(eye-p.top)],[eye,yEye],[nose,yNose],[mouth,yMouth],[chin,yChin],[chin+96,yChin+79]];
  // Area samples for an unobstructed skin undertone. Lateral photos should
  // be colour compatible while retaining freckles, stubble and ear details.
  const tissue=lerp(p.skin,front.get(cx+span*.48,eye+15),.26);
  const crop=p.hair?.line;
  const clipped=crop&&['pink','coil','afro'].includes(p.hair.style);
  const swept=crop&&['bun','twin','braid'].includes(p.hair.style);
  const edge=clipped||swept?crop.map((v,i)=>[PI*i/(crop.length-1),v]):null;
  return (x,y,z,nx,ny,nz,_u,_v,_a,_b,access=1)=>{
    const xx=abs(x-cx),h=xx/half,depth=z-cz;
    const ear=fade(.789,1.028,h)*fade(eye-23,eye+1,y)*fade(eye+70,eye+38,y)*gauss((z-anchor)/23);
    // Ear landmarks are as much as a helix-width apart across views.
    // Suppress the source ear on the surrounding skull and let its own
    // cartilage supply the silhouette and small highlights.
    const auricle=fade(47,18,abs(z-anchor+6))*fade(54,25,abs(y-eye-20))*fade(.34,.62,h);
    const angle=atan2(xx,depth);
    const t=ctx.nasal?.map(x,y,depth)??0;
    const extra=1-(ctx.fitted?.amount??0);
    const sx=x+extra*(t?Math.sign(x-cx)*fade(0,6,xx)*t*ctx.nasal.du:0);
    const sy=y+extra*((ctx.registration?.at(x,y)??0)*fade(25,58,depth)*(1-t)+
      (t?ctx.nasal.dv*t:0));
    const portrait=front.get(sx,sy),base=front.mean(sx,sy,3);
    const fadeNeck=fade(chin-6,chin+16,y);
    const throat=fadeNeck*fade(10,53,depth);
    // A single frontal ray near the jaw can hit the earlobe, collar or
    // white matte. Blend to a registered side before that ray is tangent.
    const jaw=fade(eye-10,eye+37,y);
    const safe=mix(1,fade(.96,.66,h),jaw);
    const faceWeight=fade(1.075,.45,angle)*fade(chin,chin-14,y)*fade(1,.79,h)*safe;
    const warm=[tissue[0]*.972,tissue[1]*.923,tissue[2]*.906];
    const grey=tone(lerp(tissue,warm,clamp(ear+auricle)),(.953+.035*nz-.03*ny-.062*ear)*(1-.12*throat));
    let flank=grey,other=0;
    if(aux&&angle>.26){
      const sy=at(curve,y)[0],u=earX-(z-anchor)*sz;
      const density=fade(.98,1.43,angle);
      const sideWeight=fade(2.64,1.65,angle)*fade(chin+32,chin-11,y)*
        max(ear,.83+.17*density)*fade(eye-80,eye-36,y);
      const im=study.img;
      const plat=im.get(u,sy);
      const bright=luma(plat);
      const chroma=clamp((plat[0]-plat[2])*.026);
      const skin=p.beard?1:1-.88*fade(.28,.04,chroma)*fade(eye+8,eye+32,y);
      const valid=fade(239,213,bright)*skin;
      const mandible=1-fade(chin-38,chin-1,y)*fade(54,26,depth);
      const plait=p.hair.style==='braid'||p.hair.style==='twin';
      const occluded=plait?fade(.36,.82,angle)*fade(1.83,.94,angle):0;
      const coverage=(1-.83*occluded)*(1-auricle);
      const trust=clamp(sideWeight*valid*(.75-.18*ear)*mandible*fade(chin+1,chin-18,y)*coverage);
      flank=lerp(grey,plat,trust);
      other=trust*(bright-im.mean(u,sy,3));
      // For the back of a bald head retain the occipital markings.
      if(p.hair?.style==='bald'&&depth<7){
        const rear=im.get(study.middle-(x-cx)*.77,study.map[clamp(Math.round(y),0,1535)].yb);
        const safe=fade(.951,.63,h)*fade(1.79,2.57,angle);
        flank=lerp(flank,rear,.63*safe*(1-auricle)*fade(chin+1,chin-29,y));
      }
    }
    const eyeShadow=gauss((y-eye-1)/6)*gauss((xx-span*.5)/13)*fade(48,67,depth);
    const col=beardColor(ctx,x,y,z,lerp(flank,portrait,faceWeight));
    const detail=clamp(mix(other,luma(portrait)-base,faceWeight)/95,-.52,.52);
    const pores=sin(x*2.17+sin(y*3.2)+.36*z)*sin(2.1*y+sin(1.9*z+x*2.32));
    const T=gauss((y-nose)/18)*gauss((x-cx)/15);
    const gloss=gauss((y-mouth)/4)*gauss((x-cx)/22);
    const pigment=1+pores*.018+.036*detail-.036*eyeShadow;
    // Frontal images carry a soft key light already. Compress the
    // highlights before the renderer adds its own, with a smaller
    // adjustment in the shade of the lids and at the mouth opening.
    const y0=luma(col),Y=luma(tissue);
    const dark=fade(.74,.3,y0/(Y+1));
    const lip=gauss((y-mouth)/9)*gauss((xx-9)/18)*fade(46,79,depth);
    const lit=fade(13,61,depth)*(1-.81*lip-.6*eyeShadow);
    const energy=1-(.103+.04*fade(.8,1.38,y0/(Y+1)))*lit*(1-.31*dark);
    const shadow=gauss((y-eye+5)/13)*gauss((xx-span/2)/23)*fade(36,65,depth);
    let grading=lerp(col,tissue,(.049+.16*shadow)*dark*faceWeight*(1-t));
    if(clipped&&angle>.49){
      const h=at(edge,angle)[0],pink=p.hair.style==='pink';
      const noise=2*sin(1.32*y+.53*x+sin(z*2.44))+1.1*sin(.91*x-.37*y+z*.84);
      const behind=fade(1.62,2.36,angle);
      const short=pink?24:11;
      const amount=fade(.49,.93,angle)*fade(h+short+behind*11,h-16,y+noise)*(1-ear);
      const stubble=tone(p.hair.tone,1.04+.124*noise+.096*pores);
      grading=lerp(grading,stubble,amount*.96);
    }
    if(swept&&angle>.12){
      // A short underlayer spreads at the temples. Blend this pigment into
      // the actual skinned scalp instead of painting a hard line at the cap.
      const limit=at(edge,angle)[0],a=angle;
      const tuck=gauss((a-1.5)/.246)*max(0,limit-eye+10);
      const behind=fade(1.79,2.34,a);
      const grain=.57*sin(1.78*y+2.3*x+z)+.23*cos(2*z-y*.425)+.39*sin(171*a+.64*y);
      const wisps=gauss((a-1.107)/.182)*(6+8*fade(.79,.21,grain));
      const rim=limit-tuck+wisps-5.88*behind;
      const tint=tone(p.hair.tone,1.12+grain*.25+pores*.06);
      const amount=fade(rim+7,rim-10,y+grain*2.45)*fade(.13,.554,a)*(1-ear*.96);
      grading=lerp(grading,tint,amount*.84);
    }
    if(ctx.earBounds&&p.features?.ear&&aux){
      grading=earPigment(ctx.earBounds,p.features.ear,profile,study.img,grading,h,y,z,
        nx*Math.sign(x-cx),nz);
    }
    // Keep recessed tissue matte. Most of the occlusion lives in the
    // red ORM channel so it can respond to environment lighting in Three.
    const cavity=fade(.65,.23,access)*t;
    const poresBase=.722-.048*T-.028*gloss+detail*.053+pores*.019+.185*cavity;
    // Reduce broad, baked facial highlights where a second light would
    // wash them out. Preserve the dark lash line and the edge of the lips.
    const mask=faceWeight*fade(chin-1,mouth-1,y);
    const key=clamp((luma(grading)+16)/(luma(tissue)+16),.37,1.7);
    const mid=mask*fade(.27,.56,key)*fade(.63,.93,access);
    const film=(1-.24*cavity+.025*fade(.92,1,access)*dark)*
      (1-.145*(key-.91)*mid-.081*gloss*mask);
    return [...tone(grading,pigment*energy*film),poresBase,0,detail*.59+pores*.065];
  };
}
