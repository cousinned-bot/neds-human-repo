// Reference profiles live in eye-relative coordinates (mm on a 66 mm eye span).
// They contain only bounded surface samples, never scripts, file paths or mesh indices.
import {faceRegions,proportions} from './studio/landmarks.mjs';
export const FEATURES = {
  brow: 'Brow ridge', cheek: 'Cheekbones', hollow: 'Cheek hollows',
  bridge: 'Nose bridge', chin: 'Chin projection', taper: 'Jaw taper',
  eyeOpen: 'Eye opening', eyeTilt: 'Outer eye tilt',
  noseFlare: 'Nostril width', noseTip: 'Nose projection', lipSpan: 'Mouth width', jawAngle: 'Jaw breadth',
  age: 'Weathering', carve: 'Facial planes', likeness: 'Reference strength'
};
export const range = k => k === 'age' || k === 'carve' || k === 'likeness' ? [0,1] : [-1,1];
export const GRID = [65,81], MAP = [256,320];
export const PIN_LABELS = {
  eyes:'Outer eye corners', nose:'Nose bridge and tip', mouth:'Mouth corners', jaw:'Jawline'
};
const bounded = (x,a=0,b=1) => Math.max(a,Math.min(b,x));
const fade = (a,b,x) => {const t=bounded((x-a)/(b-a));return t*t*(3-2*t);};
const gauss = t => Math.exp(-t*t);
const surfaceSpec={type:'array',minItems:5265,maxItems:5265,items:{type:'integer',minimum:-2000,maximum:2000}};
const featureSpecs=Object.fromEntries(Object.keys(FEATURES).map(k=>[k,{type:'number',minimum:range(k)[0],maximum:1,description:FEATURES[k]}]));
const pinSpec=spec=>({type:'object',additionalProperties:false,
  properties:Object.fromEntries(Object.entries(PIN_LABELS).map(([key,description])=>[key,{...spec,description}]))});
export const portraitSchema = {
  type:'object', additionalProperties:false,
  properties:{
    ...featureSpecs,
    pins:{...pinSpec({type:'number',minimum:0,maximum:1}),
      description:'Strength of each landmark hold. Zero releases the pin and one resists the entire sculpt edit.'},
    pinRest:{...pinSpec({type:'object',additionalProperties:false,properties:{...featureSpecs,surface:surfaceSpec}}),
      description:'Sculpt settings captured when each pin was enabled. Defaults to the unsculpted body.'},
    reference:{oneOf:['cc-head/v1','cc-photo/v1'].map(format=>{
      const depth=format==='cc-head/v1';
      return {type:'object',additionalProperties:false,required:['format','id',...(depth?['surface']:[]),'pigment'],properties:{
        format:{const:format},id:{type:'string',pattern:'^[a-zA-Z0-9_-]{1,64}$'},
        ...(depth?{surface:surfaceSpec}:{}),
        pigment:{type:'string',minLength:327680,maxLength:327680,pattern:'^[A-Za-z0-9+/]+$'}
      }};
    })}
  }
};
function validSurface(surface){
  if(!Array.isArray(surface)||surface.length!==5265)return false;
  for(const n of surface)if(!Number.isInteger(n)||Math.abs(n)>2000)return false;
  return true;
}
function setControl(out,key,x){
  if(!Object.hasOwn(FEATURES,key)||!Number.isFinite(x)||x<range(key)[0]||x>1)throw Error('Invalid portrait control '+key);
  if(x!==0)out[key]=x;
}
function pinParams(o,out){
  const pins={},rest={};
  for(const field of ['pins','pinRest']){
    if(!Object.hasOwn(o,field))continue;
    const values=o[field];
    if(!values||typeof values!=='object'||Array.isArray(values))throw Error('Invalid portrait '+field);
    for(const [key,value] of Object.entries(values)){
      if(!Object.hasOwn(PIN_LABELS,key))throw Error('Unknown portrait pin '+key);
      if(field==='pins'){
        if(!Number.isFinite(value)||value<0||value>1)throw Error('Invalid portrait pin weight '+key);
        if(value)pins[key]=value;
        continue;
      }
      if(!value||typeof value!=='object'||Array.isArray(value))throw Error('Invalid portrait pin rest '+key);
      const snapshot={};
      for(const [name,x] of Object.entries(value)){
        if(name==='surface'){
          if(!validSurface(x))throw Error('Invalid portrait pin surface');
          snapshot.surface=x.slice();
        }else setControl(snapshot,name,x);
      }
      if(!snapshot.surface)delete snapshot.likeness;
      if(!snapshot.likeness)delete snapshot.surface;
      if(pins[key]&&Object.keys(snapshot).length)rest[key]=snapshot;
    }
  }
  if(Object.keys(pins).length)out.pins=pins;
  if(Object.keys(rest).length)out.pinRest=rest;
}
export function portraitParams(o){
  if(o===undefined)return undefined;
  if(!o||typeof o!=='object'||Array.isArray(o))throw Error('body.portrait must be an object');
  const out={};
  for(const [key,x] of Object.entries(o)){
    if(key==='pins'||key==='pinRest')continue;
    if(key==='reference'){
      const depth=x?.format==='cc-head/v1';
      if(!x||(!depth&&x.format!=='cc-photo/v1')||!Object.hasOwn(x,'format')||!Object.hasOwn(x,'pigment')||!Object.hasOwn(x,'id')||typeof x.id!=='string'||!/^[a-zA-Z0-9_-]{1,64}$/.test(x.id)||
        Object.keys(x).length!==(depth?4:3)||(depth&&(!Object.hasOwn(x,'surface')||!validSurface(x.surface)))||typeof x.pigment!=='string'||
        x.pigment.length!==327680||/[^A-Za-z0-9+/]/.test(x.pigment))throw Error('Invalid portrait reference');
      out.reference={format:x.format,id:x.id,...(depth?{surface:x.surface.slice()}:{}),pigment:x.pigment};
    }else setControl(out,key,x);
  }
  pinParams(o,out);
  if(!out.reference)delete out.likeness;
  return Object.keys(out).length?out:undefined;
}
// Return a partial update for app.setPortrait. Strength changes leave the
// original target alone. Capture only geometry, never the pigment atlas.
export function adjustPins(portrait={},changes){
  const pins={...portrait.pins},pinRest={...portrait.pinRest};
  for(const [key,value] of Object.entries(changes)){
    if(!Object.hasOwn(PIN_LABELS,key)||!Number.isFinite(value)||value<0||value>1)throw Error('Invalid portrait pin '+key);
    if(!value){
      delete pins[key];delete pinRest[key];
      continue;
    }
    if(!pins[key]){
      const snapshot={};
      for(const name of Object.keys(FEATURES))if(portrait[name])snapshot[name]=portrait[name];
      if(snapshot.likeness&&portrait.reference?.surface)snapshot.surface=portrait.reference.surface.slice();
      else delete snapshot.likeness;
      if(Object.keys(snapshot).length)pinRest[key]=snapshot;
    }
    pins[key]=value;
  }
  return {pins,pinRest};
}
export function eyesOf(d,P){
  function mid(name){
    const g=d.meta.groups.find(t=>t.name===name);
    return [0,1,2].map(j=>{
      let min=Infinity,max=-Infinity;
      for(let i=g.start;i<g.start+g.count;i++){
        const x=P[3*i+j];min=Math.min(x,min);max=Math.max(x,max);
      }
      return (min+max)*.5;
    });
  }
  const L=mid('eye-l'),R=mid('eye-r');
  const [x,y,z]=L.map((a,i)=>(a+R[i])*.5);
  return {x,y,z,unit:Math.max(.00075,Math.min(.00135,Math.abs(L[0]-R[0])/66))};
}
export function targetDepth(ref,x,y){
  const u=bounded((x+80)/2.5,0,64),v=bounded((76-y)/2.5,0,80);
  const a=Math.min(63,Math.floor(u)),b=Math.min(79,Math.floor(v)),i=b*65+a;
  const f=u-a,g=v-b,D=ref.surface;
  return .1*((1-g)*((1-f)*D[i]+f*D[i+1])+g*((1-f)*D[i+65]+f*D[i+66]));
}
// Adapt the Spiral Apothecary sculpt to an already modelled face. In the
// original section table t grows down from the crown, with eyes at (+/-31,111).
// Add only the relief that survives at rig resolution. The base mesh supplies
// the skull, lips and sockets, so copying the absolute profile would double them.
function facialPlanes(x,y){
  const X=Math.abs(x)*31/33, t=111-y*.97, gx=X-31;
  const G=(d,w)=>gauss(d/w);
  const pad=(u,v,w,h)=>G(X-u,w)*G(t-v,h);

  // Offset the ridge slightly above the fixed orbital rim. Break the brow
  // arch at the temples and let the corrugator grooves fan out as they rise.
  const arch=98.7-3.3*Math.tanh((X-20)/13)+3.2*G(X-54,7)+.7*Math.sin(x*.13);
  const orbit=t-111+.035*gx;
  let depth=4.8*pad(31,arch,19,8.5)+2.4*pad(10,96,9,9)
    -2.3*pad(54,95,11,21)-1.35*pad(4.2+.22*(98-t),93,3.2,11)
    +1.45*G(X-24,14)*G(orbit-11,4.5)-1.05*G(X-21,15)*G(orbit-17+.32*gx,3.6);

  // Two oblique cheek planes meet a receding hollow and a firmer jaw angle.
  const shelf=pad(43,129-.35*(X-40),19,10.3);
  const hollow=pad(42,157-.62*(X-42),14,20);
  const jaw=pad(50,177,10,20);
  depth+=4.7*shelf+1.6*pad(31,139-.57*(X-30),18,9)-5.2*hollow+1.55*jaw;
  const width=Math.sign(x)*(1.7*shelf-2.7*hollow+1.25*jaw-1.8*pad(36,196,16,20));

  // The nasal dorsum broadens into the tip and tapers sharply at the septum.
  const tip=G(t-146,12);
  depth+=(1.9*G(t-125,24)+2.4*tip)*G(x,7.6+2.8*tip)*fade(162,151,t)
    +1.3*pad(11.8,151,5.7,5.1)-.9*pad(10,154.6-.15*(X-10),4,3.4)
    +.9*pad(4.1,168,3,7.3)-.75*pad(0,168,2.8,7.8);
  // Curved nasolabial groove and its outer roll, sublabial hollow and chin.
  const fold=19+.52*(t-156)-.0055*(t-161)**2;
  depth+=1.5*pad(fold+5.2,172,5.2,19)-1.3*pad(fold,168,3.7,16)
    -1.4*pad(25,185,5,7)-2*pad(0,195,14,4.5)
    +3.3*pad(8,210,14,11)-1.25*pad(0,214,3.7,8)-1.5*pad(26,201,6,8);
  return [width,depth];
}
// Face-local falloffs keep the eyeballs, orbital rim, mouth opening, ears and neck fixed.
export function shapePoint(x,y,z,controls){
  const a=Math.abs(x),s=Math.sign(x),H=(u,v,w,h)=>gauss((a-u)/w)*gauss((y-v)/h);
  const gate=fade(-119,-84,y)*fade(67,34,y)*fade(78,53,a)*fade(-33,2,z);
  if(!gate)return [0,0];
  const mask=gate*(1-fade(1.55,.9,Math.hypot((a-33)/18,y/10)))*
    (1-fade(1.5,.8,Math.hypot(a/25,(y+72)/8)));
  const {brow=0,cheek=0,hollow=0,bridge=0,chin=0,taper=0,age=0,carve=0,likeness=0}=controls;
  const reference=controls.reference??(controls.surface&&controls);
  let dx=s*(2.6*cheek*H(54,-20,20,18)-6*taper*H(49,-76,24,32)-2.5*hollow*H(57,-47,21,24));
  let dz=5*brow*H(26,18+.1*a,26,11)+4.5*cheek*H(43,-21,19,14)-
    5.7*hollow*H(47,-47,19,22)+4*bridge*H(0,-14,11,23)+5*chin*H(0,-99,23,12);
  dz-=age*(1.4*H(31,-14,17,5)+1.7*H(19+(-y-42)*.4,-56,4.5,18)+H(6,23,3,12));
  if(carve){
    const [width,depth]=facialPlanes(x,y);
    dx+=carve*width;
    dz+=carve*depth;
  }
  if(reference?.surface&&likeness){
    const goal=.5*(targetDepth(reference,x,y)+targetDepth(reference,-x,y));
    dz+=likeness*bounded(goal-z,-11,11)*fade(-18,13,z)*fade(68,46,a);
  }
  let width=0,depth=0;
  const {noseFlare=0,noseTip=0,lipSpan=0,jawAngle=0}=controls;
  if(noseFlare||noseTip||lipSpan||jawAngle){
    // The lip span is a horizontal stretch across BOTH edges of the
    // opening. Do not attenuate it with the central mouth depth mask.
    const regions=faceRegions(x,-y,z+72,44,72,110);
    [width,depth]=proportions(x,regions,1+.34*noseFlare,6*noseTip,1+.21*lipSpan,.084*jawAngle);
    width*=gate*fade(9,27,-y);
    depth*=mask;
  }
  return [dx*mask+width,dz*mask+depth];
}
// Mirrored landmark neighbourhoods in the undeformed eye frame. The depth
// coordinate distinguishes the jaw from the lip corners even in profile.
// A flat centre holds a patch across tessellations and the cubic edge
// lets the adjacent cheek, brow or chin keep taking the requested edit.
const landmarks=[
  ['eyes',51,0,1,17,21,21],
  ['nose',0,-20,34,17,40,30],
  ['mouth',28,-72,16,17,19,18],
  ['jaw',48,-78,-6,25,30,28]
];
function sameSculpt(a,b){
  if(!Object.keys(FEATURES).every(key=>(a[key]??0)===(b[key]??0)))return false;
  if(!a.likeness)return true;
  const p=a.reference?.surface??a.surface,q=b.reference?.surface??b.surface;
  return p===q||p&&q&&p.every((v,i)=>v===q[i]);
}
export function sculptPortrait(d,P,o){
  if(!o)return;
  // Bind the same logical skin vertices through jaw, nose and eye-spacing
  // changes. Only the falloff uses the bind shape. The captured sculpt and
  // the new edit both evaluate on the currently morphed face.
  const bind=o.pins?{positions:d.base,frame:eyesOf(d,d.base)}:null;
  sculptSurface(P,d.bodyTris,eyesOf(d,P),o,1,d.bodyVertexCount,bind);
}
// Deform flat xyz positions in place, including a subdivided portrait mesh
// with its own topology. frame.unit is the distance per eye-relative mm in P.
// The optional count excludes trailing eye/teeth groups on the editor body.
export function sculptSurface(P,t,frame,o,strength=1,count=P.length/3,bind=null){
  if(!o||!strength)return;
  const delta=solveField(P,t,frame,o,bind,ctrl=>sculptField(P,frame,ctrl,strength,count));
  for(let i=0;i<count;i++){
    P[i*3]+=delta[2*i];P[i*3+2]+=delta[2*i+1];
  }
  const active=a=>a?.eyeOpen||a?.eyeTilt;
  if(active(o)||(o.pinRest&&Object.values(o.pinRest).some(active))){
    // Use the same signed triangle and edge constraints in the vertical
    // plane. The trailing eye geometry is excluded by count.
    const Q=new Float32Array(3*count);
    for(let i=0;i<count;i++){
      Q[3*i]=P[3*i+1];Q[3*i+1]=P[3*i];Q[3*i+2]=P[3*i+2];
    }
    const d=solveField(Q,t,frame,o,bind??{positions:P,frame},ctrl=>lidField(P,frame,ctrl,strength,count));
    for(let i=0;i<count;i++){
      P[i*3+1]+=d[2*i];P[i*3+2]+=d[2*i+1];
    }
  }
}
function solveField(P,t,frame,o,bind,make){
  function solve(controls){
    const field=make(controls);
    relax(P,t,field);
    return field;
  }
  const delta=solve(o);
  if(o.pins){
    // Use the actual relaxed displacement, including the shape of the
    // small triangles around the eyelids. Share repeated capture solves.
    const solved=[{profile:o,field:delta}];
    const targets=landmarks.map(([key])=>{
      const profile=o.pinRest?.[key];
      if(!o.pins[key]||!profile)return null;
      const prior=solved.find(item=>sameSculpt(item.profile,profile));
      if(prior)return prior.field;
      const field=solve(profile);
      solved.push({profile,field});
      return field;
    });
    const fixed=constrain(delta,targets,o.pins,bind?.positions??P,bind?.frame??frame);
    if(fixed)relax(P,t,delta,fixed);
  }
  return delta;
}

// Rotate lid tissue over the globe around the interocular axis. Let the
// outer corner rise or fall independently. No scale is applied to the
// eye, and the mask dies out before the brow or bridge of the nose.
function lidField(P,frame,{eyeOpen=0,eyeTilt=0},strength,count){
  const k=frame.unit,delta=new Float32Array(count*2);
  if(!eyeOpen&&!eyeTilt)return delta;
  for(let i=0;i<count;i++){
    const j=3*i,y=(P[j+1]-frame.y)/k;
    if(Math.abs(y)>=19)continue;
    const x=Math.abs(P[j]-frame.x)/k-33,z=(P[j+2]-frame.z)/k;
    if(Math.abs(x)>=24||z< -7)continue;
    const band=fade(19,6,Math.abs(y))*fade(24,12,Math.abs(x))*fade(-7,5,z);
    const along=fade(17,5,Math.abs(x));
    const lift=eyeOpen*along*(fade(-4,3,y)*2-1);
    const tip=eyeTilt*(fade(-1,13,x)-.49*fade(-1,-13,x));
    const angle=(.248*lift+.194*tip)*band*strength;
    const s=Math.sin(angle),c=Math.cos(angle)-1;
    // At the canthus z approaches zero, so carry the crease a little
    // farther with a vertical translation.
    const corner=1.75*tip*band*fade(12,1,z)*strength;
    delta[2*i]=(z*s+y*c+corner)*k;
    delta[2*i+1]=(z*c-y*s)*k;
  }
  return delta;
}
function sculptField(P,frame,o,strength,count){
  const k=frame.unit,scale=k*strength;
  const delta=new Float32Array(count*2);
  for(let i=0;i<count;i++){
    const j=i*3,y=(P[j+1]-frame.y)/k;
    if(y < -119||y>67)continue;
    const [dx,dz]=shapePoint((P[j]-frame.x)/k,y,(P[j+2]-frame.z)/k,o);
    delta[i*2]=dx*scale;delta[i*2+1]=dz*scale;
  }
  return delta;
}
function constrain(delta,targets,pins,P,frame){
  // Weighted least squares in displacement space. For total support S,
  // pin i gets w_i = strength_i * support_i / max(1,S). The requested
  // shape gets the remaining weight. Count inactive supports too so
  // arming another pin leaves the previous constraints unchanged.
  const fixed=new Uint8Array(delta.length/2),k=frame.unit;
  let changed=false;
  for(let i=0;i<fixed.length;i++){
    const y=(P[3*i+1]-frame.y)/k;
    if(y < -119||y>67)continue;
    const x=Math.abs(P[3*i]-frame.x)/k,z=(P[3*i+2]-frame.z)/k;
    if(x>=78||z<=-35)continue;
    const a=2*i,b=a+1;
    let support=0,weight=0,dx=0,dz=0;
    for(let j=0;j<landmarks.length;j++){
      const [key,u,v,w,rx,ry,rz]=landmarks[j];
      const d=Math.hypot((x-u)/rx,(y-v)/ry,(z-w)/rz);
      if(d>=1)continue;
      const local=fade(1,.58,d);
      support+=local;
      if(!pins[key])continue;
      const t=local*pins[key],target=targets[j];
      weight+=t;
      dx+=t*((target?.[a]??0)-delta[a]);
      dz+=t*((target?.[b]??0)-delta[b]);
    }
    const norm=Math.max(1,support);
    if(weight===norm)fixed[i]=1;
    if(dx||dz){
      delta[a]+=dx/norm;delta[b]+=dz/norm;
      changed=true;
    }
  }
  return changed?fixed:null;
}
function relax(P,t,delta,fixed=null){
  // Relax only steep displacement gradients. A global reduction driven by
  // one short edge can cancel the entire likeness slider. Zero deltas pin
  // the eyes and mouth and must stay fixed, even while their neighbours relax.
  // Adjacent holds captured from different references can demand a 22 mm
  // step. If the constrained pass still leaves very low signed areas,
  // allow those holds to yield to the ordinary mesh safeguards.
  const passes=fixed?20:10;
  for(let pass=0;pass<passes;pass++){
    let changed=false,lowArea=false;
    for(let j=0;j<t.length;j+=3){
      for(let m=0;m<3;m++){
        const a=t[j+m],b=t[j+(m+1)%3],i=3*a,l=3*b;
        const ax=delta[2*a],az=delta[2*a+1],bx=delta[2*b],bz=delta[2*b+1];
        const dx=ax-bx,dz=az-bz;
        if(dx===0&&dz===0)continue;
        const v=Math.hypot(dx,dz);
        const limit=.65*Math.hypot(P[i]-P[l],P[i+1]-P[l+1],P[i+2]-P[l+2]);
        if(v<=limit+1e-7)continue;
        const ma=!!(ax||az)&&!fixed?.[a],mb=!!(bx||bz)&&!fixed?.[b];
        if(!ma&&!mb)continue;
        const g=(1-limit/v)/(ma&&mb?2:1);
        if(ma){delta[2*a]-=g*dx;delta[2*a+1]-=g*dz;}
        if(mb){delta[2*b]+=g*dx;delta[2*b+1]+=g*dz;}
        changed=true;
      }
    }
    // A skinny triangle can turn inside out while its edges stay long.
    // Project the signed area back onto the original normal using its
    // derivative at each movable point (x,z only).
    for(let j=0;j<t.length;j+=3){
      const a=t[j],b=t[j+1],c=t[j+2];
      if(!(delta[2*a]||delta[2*a+1]||delta[2*b]||delta[2*b+1]||delta[2*c]||delta[2*c+1]))continue;
      const A=3*a,B=3*b,C=3*c;
      let x=P[B]-P[A],y=P[B+1]-P[A+1],z=P[B+2]-P[A+2];
      let u=P[C]-P[A],v=P[C+1]-P[A+1],w=P[C+2]-P[A+2];
      const nx=y*w-z*v,ny=z*u-x*w,nz=x*v-y*u;
      x+=delta[2*b]-delta[2*a];z+=delta[2*b+1]-delta[2*a+1];
      u+=delta[2*c]-delta[2*a];w+=delta[2*c+1]-delta[2*a+1];
      const wanted=.31*(nx*nx+ny*ny+nz*nz);
      const area=nx*(y*w-z*v)+ny*(z*u-x*w)+nz*(x*v-y*u);
      if(area>=wanted)continue;
      if(area<wanted*.75)lowArea=true;
      const bx=v*nz-w*ny,bz=u*ny-v*nx,cx=ny*z-nz*y,cz=nx*y-ny*x;
      const g=[[a,-bx-cx,-bz-cz],[b,bx,bz],[c,cx,cz]].filter(([i])=>!fixed?.[i]&&(delta[2*i]||delta[2*i+1]));
      if(!g.length)continue;
      const k=(wanted*1.08-area)/Math.max(1e-30,g.reduce((s,[,p,q])=>s+p*p+q*q,0));
      for(const [i,p,q] of g){delta[2*i]+=p*k;delta[2*i+1]+=q*k;}
      changed=true;
    }
    if(fixed&&(pass===9||!changed)){
      if(!lowArea)break;
      fixed=null;
    }else if(!changed)break;
  }
}
