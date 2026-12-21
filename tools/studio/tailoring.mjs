// Sectional tailoring in image units. Contours adjust the pattern within a bounded
// allowance. Front/back depth, folds and arm articulation are solved in three dimensions.
import { Surface,surface,sub,unit,add,scale,at,PI,sin,cos,abs,tau,fade,mix,clamp,solid,
  blend,weights,round,max,min,hypot,gauss,signed,lerp,rgb,tone,tube } from '../../src/studio/geom.mjs';
import { side,sides } from './rig.mjs';
import { rollNeck } from './fleece.mjs';
import { tonePanel } from './views.mjs';
import { detailGarments } from '../../src/studio/details.mjs';
import { sweep,lining,fitRim,throatEdge } from './edges.mjs';
import { draft,legShape,seamJoin } from './trousers.mjs';
export function torso(profile,y) {
  const {hip,neck}=profile.j,h=hip[1]-43;
  const u=(h-y)/(h-neck);
  if(u<.20)return weights('Hips','Spine',fade(.02,.20,u));
  if(u<.405)return weights('Spine','Spine1',fade(.20,.405,u));
  return weights('Spine1','Spine2',fade(.405,.67,u));
}
// Extend the motion of each thigh toward its own hip before the leg
// rotates. The front of the panel lifts sooner, while the back has room
// to hang. A long continuous skirt spans the gap between feet. Split
// coats follow their nearer leg more closely. All lengths are ratios
// of the fitted hip-to-knee distance or the pattern radius.
export function drape(p,layer,x,y,z){
  const {hip,knee}=p.j;
  const length=knee[1]-hip[1],height=(y-hip[1])/length;
  if(height<=-.7)return torso(p,y);
  const [shift,r,f,b]=at(layer.knots,y);
  const front=clamp(z/(z>=0?f:b),-1,1);
  const hem=(layer.knots.at(-1)[0]-hip[1])/length;
  const long=fade(1.1,1.59,hem);
  const skirt=layer.shape==='skirt',split=!!layer.opening;
  const reach=skirt?mix(.81,1.029,long):mix(.666,.84,long);
  // A slit allows independent flaps. Ease the transfer across the
  // centre line over a wider arc towards the bottom of each flap.
  const give=split?mix(.13,.39,long):skirt?.13*long:0;
  const width=max(44,r*reach*(.82+.18*fade(0,1,height)+give*fade(.33,.87,height)));
  const across=clamp(.5+.5*(x-p.center-shift)/width);
  const side=mix(fade(0,1,across),across,split?.08:.69-(skirt?.35*long:0));
  // Keep the back of an unslit tunic out of the knee crease, but
  // return to two-sided knee weights for floor length pieces.
  const back=skirt||split?0:fade(.42,-.99,front)*fade(1.55,1.16,hem);
  const k=height+mix(.176,.046,long)*front-.27*back;
  const ankle=clamp(.5+(k-1)/(.768-.16*back));
  const flex=mix(fade(0,1,ankle),ankle,.28);
  const leg=s=>weights(s+'UpLeg',s+'Leg',flex);
  const panel=blend(leg('Right'),leg('Left'),side);
  const jacket=split?1-long:0;
  const lift=mix(.108,.053,long)+.098*jacket;
  const hipWeight=fade(mix(-.292,-.25,long)-.164*jacket,mix(.346,.375,long)+.232*jacket,height+lift*front);
  return blend(torso(p,y),panel,hipWeight);
}
export function bind(profile,layer,s,x,y,z){
  const j=profile.j,a=side(s),arm=j.shoulder[1],elbow=j.elbow[1],hip=j.hip[1],knee=j.knee[1],ankle=j.ankle[1];
  const leg=(b,Y)=>Y<knee+66?weights(b+'UpLeg',b+'Leg',fade(knee-72,knee+70,Y)):
    weights(b+'Leg',b+'Foot',fade(ankle-57,ankle+31,Y));
  const wrist=j.wrist[1];
  if(layer.shape==='arm'){
    const mid=elbow+.40*(abs(x-profile.center)-j.elbow[0]);
    if(y>elbow-77){
      return weights(a+'Arm',a+'ForeArm',fade(mid-66,mid+65,y));
    }
    const X=abs(x-profile.center);
    const d=fade(j.shoulder[0]-58,j.shoulder[0]+38,X);
    const cap=blend(solid('Spine2'),solid(a+'Shoulder'),.32+.5*d);
    const up=fade(arm-36,arm+114,y+60*(d-.5));
    return blend(cap,solid(a+'Arm'),up);
  }
  if(layer.shape==='leg'){
    return blend(torso(profile,y),leg(a,y),fade(hip-48,hip+135,y));
  }
  if(layer.shape==='shoe'){
    const w=leg(a,y);
    return blend(w,solid(a+'ToeBase'),fade(69,122,z)*fade(ankle,ankle+45,y));
  }
  if(layer.shape==='skirt'||layer.shape==='coat'){
    return drape(profile,layer,x,y,z);
  }
  if(layer.shape==='body'){
    const d=x-profile.center;
    const cap=fade(j.shoulder[0]*.42,j.shoulder[0]*1.08,abs(d))*fade(arm+110,arm-23,y);
    return blend(torso(profile,y),solid(side(d)+'Shoulder'),cap*.68);
  }
  return torso(profile,y);
}
function contour(img,x,y,dx,dy,r) {
  // Use the first inside-to-outside transition in a band around the designed seam.
  if(!img.inside(x+.55*r*dx,y+.55*r*dy))return r;
  const span=min(18,r*.26);
  for(let i=r-span;i<=r+span;i++) {
    if(!img.inside(x+i*dx,y+i*dy)&&!img.inside(x+(i+2)*dx,y+(i+2)*dy)){
      return i<=r-span+.1?r:i-.5;
    }
  }
  return r;
}
function buildRows(ctx,layer,s,count) {
  const {profile:p,front}=ctx,{knots,shape}=layer;
  const start=knots[0][0],end=knots.at(-1)[0],arm=shape==='arm';
  const samples=[];
  for(let i=0;i<=count;i++){
    const y=mix(start,end,i/count);
    const [shift,r,f,b,move=0]=at(knots,y),x=p.center+shift*(s||1)+move;
    const y0=max(start,y-42),y1=min(end,y+42);
    const slope=arm?s*clamp((at(knots,y1)[0]-at(knots,y0)[0])/(y1-y0),.15,.68):0;
    const tilt=slope*fade(p.j.shoulder[1]-53,p.j.shoulder[1]+81,y);
    const nx=1/hypot(1,tilt),ny=-nx*tilt;
    // A trouser hem hidden by an overcoat is not a visible edge of
    // the portrait. Keep the drafted ease under the coat and blend in
    // the observed outline as the leg emerges.
    const visible=layer.under&&shape==='leg'?fade(layer.under-14,layer.under+26,y):1;
    const radii=sides.map(d=>{
      if(layer.fit===false||r<16||(shape==='shoe'&&y>p.sole-9))return r;
      const obs=contour(front,x,y,d*nx,d*ny,r);
      return mix(r,obs,visible*(layer.allowance??.89));
    });
    samples.push({y,x,r,f,b,nx,ny,radii});
  }
  for(const [i,row] of samples.entries()) {
    row.widths=[0,1].map(j=>{
      let sum=0;
      for(let k=-2;k<=2;k++){
        const h=samples[clamp(i+k,0,count)];
        sum+=(h.radii[j]-h.r)*(3-abs(k));
      }
      return row.r+sum/9;
    });
  }
  return samples;
}
function piece(ctx,layer,s) {
  const {profile:p,front}=ctx,{knots,shape}=layer;
  const shoe=shape==='shoe',arm=shape==='arm',start=knots[0][0],end=knots.at(-1)[0];
  const radius=max(...knots.map(r=>r[2]));
  const n=layer.around??(shoe?60:arm?56:shape==='leg'?72:104);
  const m=layer.rows??max(12,round((end-start)/(shoe?4.5:6)));
  const rows=buildRows(ctx,layer,s,m);
  const name=layer.name+(s?' '+side(s):'');
  const width=max(156,round(radius*(arm?6:shoe?9:5.55)));
  const tile={w:width,h:max(85,round((end-start)*(shoe?1.6:1.06))),paint:tonePanel(ctx,layer,s)};
  const M=new Surface(ctx,name,'cloth',tile),power=layer.horizontal??.946;
  const amp=layer.fold??1,pleats=layer.pleats||0;
  const split=draft(p,layer,s,rows);
  const angles=rows.map(row=>sweep(layer,row,p.center,power));
  function sample(u,v,i){
    const {x,y,r,f,b,nx,ny,widths}=rows[i];
    const leg=split?legShape(rows[i],u,power,s):null;
    const a=leg?.a??mix(...angles[i],u),sx=leg?.sx??sin(a),cz=leg?.cz??cos(a);
    const w=widths[sx<0?0:1];
    const span=signed(sx,power),dist=leg?.dist??signed(cz,power);
    let X=leg?.X??(x+nx*w*span),Y=y+ny*w*span;
    if(layer.edge)Y+=layer.edge*(.5*sz(a)+cz)*(1-v);
    if(layer.train){
      const drop=fade(.65,1,v)*layer.train;
      Y-=drop*(1-.88*fade(-.68,.72,cz)-.12*fade(.28,.66,cz));
    }
    if(layer.neckline){
      const fall=max(107,layer.neckline*2.12);
      const cut=layer.notch==='v'?fade(-.55,.28,cz)*max(0,1-abs(sx)*1.024):
        layer.notch?fade(-.74,.77,cz)*(.35+.65*fade(.73,0,abs(sx))):fade(-.85,.96,cz);
      Y+=layer.neckline*cut*(1-fade(0,fall,y-start));
    }
    if(layer.hem)Y+=layer.hem*cos(7*a+1)*v**6;
    if(layer.shape==='skirt')Y+=v**4*min(12,w*.056)*(abs(cz)-1);
    if(layer.shape==='body'&&r>110)Y-=(layer.sweep??6)*(1-abs(cz))*v**3;
    const z=(f-b)*.5+dist*(f+b)*.5;
    const Zfold=front.cloth(X,Y,17);
    const wave=sin(.081*Y+6*a+1.8*sin(.037*Y-3*a))*1.15+.65*sin(.168*Y+8*a+sin(.017*Y));
    const stretch=fade(0,.35,abs(cz));
    const ridge=amp*(stretch*Zfold*(cz>0?14:5.3)+wave*(cz>0?.58:1));
    const pleat=pleats?fade(-.1,.82,v)*(.68*cos(pleats*a+sin(v*4+a)*.48)+.25*sin(pleats*2*a-.25))*min(12,r*.058):0;
    const welt=arm?((1.5+.023*r)*gauss((end-y-6)/5)-1.16*gauss((end-y-14)/4)):0;
    const d=ridge+pleat+welt;
    const point=[X+d*nx*sx*(1-.75*abs(sx)),Y+d*ny*sx*.24,z+d*cz];
    const pos=layer.pile?rollNeck(layer.pile,x,y,sx,cz,point):point;
    return {p:pos,w:bind(p,layer,s,...pos),attr:[cz,sx,x,r]};
  }
  const pattern={layer,s,M,n,m,rows,angles,split};
  surface(M,n,m,sample,{seam:!layer.opening&&!split});
  if(layer.opening||shape==='skirt'||shape==='coat'){
    // Share both position and weights on the closed seam. Nearly
    // equal influences can round in opposite order during GLB export.
    for(let i=0;i<=m;i++){
      const k=i*(n+1);
      if(abs(angles[i][1]-angles[i][0]-tau)<1e-5){
        M.p[k+n]=M.p[k]; M.w[k+n]=M.w[k]; M.weld[k+n]=k;
      }
    }
  }
  fitRim(ctx,pattern);
  throatEdge(ctx,pattern);
  if(layer.opening)lining(ctx,pattern);
  // Return the hem down its inner wall and finish the lining. A boot has a closed sole.
  const finish=shoe?'rubber':'cloth';
  const inner=new Surface(ctx,shoe?'Soles':'Linings',finish);
  for(const bottom of [false,true]) {
    if(!bottom&&arm&&layer.cap!==false){crownCap(ctx,pattern);continue}
    if((layer.opening&&bottom)||(!bottom&&(layer.binding?.depth||layer.binding?.inset)))continue;
    const row=rows[bottom?m:0];
    const y=row.y,x=(!bottom&&split)?row.cut.cx:row.x,z=(row.f-row.b)*.5;
    const base=bottom?m*(n+1):0;
    const sole=shoe&&bottom;
    const sealed=sole||(!arm&&row.r<22)||(!bottom&&['leg','arm','shoe','skirt'].includes(shape));
    const h=sole?0:(bottom?-1:1)*min(21,row.r*.31);
    surface(inner,n,4,(u,v,i,j)=>{
      const point=M.p[base+j],X=point[0],Y=point[1];
      const f=sealed?1-v*.999:1-.15*v;
      const c=front.get(mix(X,x,arm?.27:.067),Y+(bottom?(arm?-17:-3):4));
      const color=sole?[36,31,28]:layer.pile?tone(layer.pile.dye,mix(.79,.51,v)):tone(c,mix(.62,.16,v));
      return {p:[mix(x,X,f),mix(y,Y,f)+h*v,mix(z,point[2],f)],color,w:M.w[base+j]};
    },{seam:abs(angles[0][1]-angles[0][0]-tau)<1e-5,flip:!bottom});
  }
  ctx.patterns.push(pattern);
  return pattern;
}
// Close the head of a sleeve or a shoulder plate with a rounded crown. A flat
// lid is seen from every camera above the shoulder. The crown keeps the slope
// of the first rows, stays inside the outline of the plate and leans toward
// the neck, where the shirt or the trapezius takes over.
export function crownCap(ctx,{layer,M,n,rows,s}){
  const {front}=ctx,row=rows[0],{x,y,r}=row,z=(row.f-row.b)*.5;
  const depth=(row.f+row.b)*.5,steps=max(4,min(9,round(r/5)));
  let room=0;
  const full=layer.capHeight??min(r*.62,depth*.5,30);
  while(room<full&&front.inside(x-s*r*.35,y-room-2)&&front.inside(x+s*r*.15,y-room*.8-2))room++;
  const H=max(room,min(6,full)),dome=new Surface(ctx,layer.name+' crown','cloth',
    {w:max(60,round(r*5)),h:max(16,round((r+H)*1.1)),paint:tonePanel(ctx,layer,s)});
  surface(dome,n,steps,(u,v,i,j)=>{
    const q=M.p[j],a=v*PI/2,f=max(.0015,cos(a)),h=H*sin(a);
    const X=mix(x,q[0],f)-s*h*.3,Y=mix(y,q[1],f)-h,Z=mix(z,q[2],f);
    return {p:[X,Y,Z],w:M.w[j],attr:M.attr[j]};
  },{seam:true,flip:true});
}
function sz(a){return sin(3*a+1)}
export function wardrobe(ctx){
  for(const layer of ctx.profile.layers){
    if(layer.skin)continue;
    const paired=['arm','leg','shoe'].includes(layer.shape);
    const pattern=(paired?sides:[0]).map(s=>piece(ctx,layer,s));
    if(pattern[0].split)seamJoin(pattern);
  }
  detailGarments(ctx);
}
