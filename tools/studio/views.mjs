// Register the independent back/profile study in plate coordinates. Only the
// reference artwork is used. A competitor's mesh or textures are never inputs.
import { at,abs,clamp,fade,mix,min,max,round,lerp,PI,atan2,sin,cos,gauss,rgb,tone } from '../../src/studio/geom.mjs';
import { luma } from './materials.mjs';
import { pile } from './fleece.mjs';
function spans(img,y,from,to) {
  const parts=[];
  let last=-6;
  for(let x=from;x<to;x++)if(img.inside(x,y)){
    if(x>last+5)parts.push([x,x]);
    last=x;parts.at(-1)[1]=x;
  }
  return parts.filter(([l,r])=>r-l>=4);
}
function study(ctx,img,guide){
  const {profile:p}=ctx;
  const {x:middle,split,axis,vertical,sleeve,near}=guide;
  const k=(vertical.at(-1)[1]-vertical[0][1])/(vertical.at(-1)[0]-vertical[0][0]);
  const map=[];
  for(let y=0;y<1536;y++){
    const [yb,ys]=at(vertical,y,true);
    const rear=spans(img,yb,0,split), lateral=spans(img,ys,split,img.w);
    let left=lateral[0]?.[0]??axis-24,right=lateral.at(-1)?.[1]??axis+24;
    // The far leg often shows beside the near one. The guide can then give
    // the outline of the near leg alone, in rows of the study.
    if(near&&ys>=near[0][0]&&ys<=near.at(-1)[0])[left,right]=at(near,ys,true);
    const arm=at(sleeve,y);
    const clear=y>p.j.shoulder[1]+51&&y<p.j.wrist[1]+p.j.fingers[1]+92;
    const torso=clear&&rear.length>=2?
      rear.filter(([l,r])=>abs(.5*(l+r)-middle)<(y>p.j.wrist[1]-36?193:120)):rear;
    const ends=torso.length?torso:rear;
    const low=ends[0]?.[0]??middle-60,high=ends.at(-1)?.[1]??middle+60;
    const upper=p.j.shoulder[1]+10,valid=y>upper&&rear.length>=3&&clear;
    map.push({yb,ys,left,right,arm,low,high,
      limbs:[...[-1,1]].map(s=>{
        const side=s>0?0:rear.length-1;
        const outer=rear[side];
        const foot=s>0?ends[0]:ends.at(-1);
        return {arm:valid&&outer&&(s>0?outer[1]<middle-60:outer[0]>middle+60)?outer:null,
          leg:ends.length>=2&&foot&&(s>0?foot[1]<middle+9:foot[0]>middle-9)?foot:null};
      })
    });
  }
  return {img,map,middle,k,axis};
}
export function register(ctx,img,guide){
  if(!guide||img.w!==1254||img.h!==1254)throw Error('Turnaround requires its landmark registration');
  ctx.study=study(ctx,img,guide);
}
export function tonePanel(ctx,layer,s) {
  const {front,profile:p,study:aux}=ctx;
  const shape=layer.shape,arm=shape==='arm',shoe=shape==='shoe',leg=shape==='leg'||shoe;
  const rough=layer.rough??(shoe?.58:.805),metal=layer.metal??.012;
  const orient=s>0?1:0;
  const [end,dr]=layer.knots.at(-1);
  const atWrist=arm&&end>p.j.wrist[1]-22&&!p.glove;
  const rolled=arm&&end>p.j.elbow[1]-20&&end<p.j.elbow[1]+100&&p.layers.some(l=>l.skin);
  const cuff=rolled||atWrist;
  const bandMap=layer.sideBand&&Array.from({length:1536},(_,i)=>at(layer.sideBand,i));
  return (x,y,z,nx,ny,nz,cz,sx,c,r)=>{
    // Limit projection at a turned cuff. Side studies put the hand at a
    // different angle than the front study, so sample a few mm up the sleeve.
    if(cuff){
      const endX=p.center+dr*s;
      const d=(end-y)-(x-endX)*s*.53;
      const out=fade(36,-9,d)*(rolled?27:layer.cuff??17);
      x-=out*.52*s;y-=out;
    }
    const t=clamp(round(y),0,1535),frontWeight=fade(-.33,.38,cz);
    const ax=abs(sx),ay=abs(cz);
    let a=front.get(x,y),color=a;
    let detail=luma(a)-front.mean(x,y,3);
    if(layer.repair&&cz>0){
      // Sample the unoccluded matching panel underneath a removable braid,
      // buckle or pouch. The fourth channel after height adjusts the width
      // of the donor swatch where the opposite side is also partly covered.
      for(const patch of layer.repair){
        if(y<=patch[0][0]||y>=patch.at(-1)[0])continue;
        const [offset,radius,source,scale=1]=at(patch,y);
        const dx=x-p.center-offset,f=fade(radius+3,radius-4,abs(dx));
        if(f<=0)continue;
        const xx=p.center+source-dx*scale;
        const sample=front.get(xx,y);
        color=a=lerp(a,sample,f);
        detail=mix(detail,luma(sample)-front.mean(xx,y,3),f);
      }
    }
    if(aux&&cz<.91){
      const {img,map,middle,k}=aux;
      const {yb:by,ys:sy,left,right,low,high,limbs,arm:axis}=map[t];
      const yb=by+(y-t)*k,ys=sy+(y-t)*k;
      const band=limbs[orient][arm?'arm':'leg'];
      const dx=clamp((x-c)/max(2,r),-1,1),v=clamp((x-p.center)*k,-.5*img.w,.5*img.w);
      const belowHand=p.j.wrist[1]+p.j.fingers[1]+32;
      // Redirect the hidden side of the upper leg to the rear garment.
      // The profile contains fingers there that must not transfer to the trousers.
      const hidden=leg?fade(belowHand+20,belowHand-10,y):0;
      const arc=atan2(ax,-cz);
      const angular=Math.sign(sx)*min(.97,arc*.47);
      // When one surface supplies the hidden flank, unwrap by arc length
      // near a tangent. An orthographic sample there stretches one texel
      // across the entire seam and repeats the outer pocket on the inseam.
      const oblique=fade(.91,.3,ay);
      const radial=mix(dx,angular,arm?.22*oblique:max(.81*hidden,.8*oblique));
      let u=middle-v;
      if(arm||leg){
        // A split projection through the arm/leg gaps follows each limb independently.
        if(band&&band[1]-band[0]<3.6*r*k+12){
          const mid=(band[0]+band[1])*.5,half=max(2,(band[1]-band[0])*.5-2);
          u=mid-radial*half;
        }else u=middle-(c-p.center)*k-.964*r*k*radial;
      }else{
        const mid=clamp((high+low)*.5,middle-9,middle+9);
        const w=clamp((high-low)*.5-3,.82*r*k,r*k*1.09);
        // Preserve the dorsal centre while transitioning to arc length around the flank.
        const coeff=.36*ax+.64*arc*.485;
        u=mid-Math.sign(sx)*clamp(coeff,0,.969)*w;
      }
      const sampleY=layer.sideEnd?min(layer.sideEnd[0],yb):yb;
      let other=img.get(u,sampleY);
      let bDetail=luma(other)-img.mean(u,sampleY,3);
      // Straps and hair on a rear study can be occluders too. Resample
      // from another patch of the same material, preserving the weave.
      if(layer.rearRepair)for(const patch of layer.rearRepair){
        if(sampleY<=patch[0][0]||sampleY>=patch.at(-1)[0])continue;
        const [offset,radius,source,scale=1]=at(patch,sampleY);
        const dx=u-middle-offset,weight=fade(radius+4,radius-3,abs(dx));
        if(weight<=0)continue;
        const xx=middle+source-dx*scale;
        const sample=img.get(xx,sampleY);
        other=lerp(other,sample,weight);
        bDetail=mix(bDetail,luma(sample)-img.mean(xx,sampleY,3),weight);
      }
      if(!arm&&!leg&&shape!=='skirt'&&shape!=='coat'&&layer.backTone)other=lerp(other,rgb(layer.backTone),.48);
      const seam=leg?mix(frontWeight,fade(.25,.72,cz),hidden):
        arm?frontWeight:fade(0,.41,cz);
      color=lerp(other,a,seam);
      detail=mix(bDetail,detail,seam);
      // Side samples are trusted only where the corresponding layer can be seen.
      let amount=0,q=0,profileY=ys;
      const stable=fade(.831,.4,ay);
      if(arm){
        q=axis[0]-cz*axis[1]*.97;
        amount=stable*(s*sx<0?.71:1);
      }else if(leg){
        const zt=clamp(cz,-1,1);
        q=mix(right-2,left+2,(zt+1)*.5);
        const from=layer.sideStart??belowHand;
        amount=stable*fade(from-7,from+37,y);
        if(shoe){
          const reach=fade(p.sole-95,p.sole-38,y);
          amount=fade(mix(.86,.962,reach),.465,ay);
        }
      }else if((shape==='coat'||shape==='skirt')&&y>p.j.wrist[1]){
        q=mix(right-3,left+3,(cz+1)*.5);
        amount=stable*fade(belowHand+18,belowHand+65,y);
        if(bandMap){
          const [l,h]=bandMap[t];
          q=mix(h,l,clamp((cz+.7)/1.35,.02,.98));
          profileY=layer.sideEnd?min(layer.sideEnd[1],ys):ys;
          amount=stable*fade(layer.sideBand[0][0],layer.sideBand[0][0]+66,y);
        }
      }else if(shape==='body'&&y<p.j.shoulder[1]-55){
        q=mix(right-3,left+3,(cz+1)*.5);
        amount=.88*stable*fade(p.j.shoulder[1]-36,p.j.shoulder[1]-71,y);
      }
      // The profile only sees the outside of one limb. A distinctive knee
      // cup or holster must not be repeated on the other leg or inseam.
      if(leg&&!shoe&&s*sx<0)amount*=fade(-.77,-.06,s*sx);
      if(amount&&layer.profileOcclusions)for(const [start,end,side] of layer.profileOcclusions){
        if(side&&s!==side)continue;
        amount*=1-fade(start-18,start,y)*fade(end+18,end,y);
      }
      if(amount>.001){
        const lateral=img.get(q,profileY);
        color=lerp(color,lateral,amount);
        detail=mix(detail,luma(lateral)-img.mean(q,profileY,3),amount);
      }
    }else if(!aux&&cz<.65){
      // Fallback fabric swatch drawn away from centre fasteners.
      const phase=atan2(sx,-cz),pos=sin(phase*2.65+.45*sin(y*.034));
      const bx=c+r*(.59+.227*pos),by=y+sin(phase*4+.03*y)*4;
      const swatch=front.get(bx,by),weight=fade(-.04,.48,cz);
      color=lerp(layer.backTone?lerp(swatch,rgb(layer.backTone),.69):swatch,a,weight);
      detail=mix(luma(swatch)-front.mean(bx,by,3),detail,weight);
    }
    if(layer.binding?.shirt){
      const d=abs(x-p.center),drop=y-layer.knots[0][0];
      const shirt=fade(91,62,drop)*fade(65,44,d)*fade(.16,.69,cz);
      color=lerp(color,tone(layer.binding.shirt,.89+.03*cz-.0012*d),shirt);
      detail*=1-shirt;
    }
    if(layer.collarSwatch){
      // A long beard can occlude the neckline even in the side study.
      // Resample a clean patch of the same shoulder with its own weave.
      const [height,threshold,u,v]=layer.collarSwatch;
      const alpha=fade(height+31,height,y)*fade(threshold-19,threshold+10,luma(color));
      if(alpha>0){
        const xi=u+20*sin(.037*x+.023*y),yi=v+24*cos(.041*y-.009*z);
        const swatch=front.get(xi,yi);
        color=lerp(color,swatch,alpha);
        detail=mix(detail,luma(swatch)-front.mean(xi,yi,3),alpha);
      }
    }
    if(layer.bareNeck&&y<p.face[5]+106){
      const skin=fade(p.face[5]+104,p.face[5]+76,y)*fade(124,79,abs(x-p.center));
      color=lerp(color,tone(p.skin,.95+.05*cz+.0004*(y-p.face[5])),skin*.96);
      detail*=1-skin;
    }
    if(!p.nape&&layer.neckline&&y<p.face[5]+25){
      const dy=p.face[5]+25-y;
      const xs=x-p.center,dx=abs(xs);
      const chin=fade(58,20,dx)*fade(.37,.75,cz)*fade(0,18,dy);
      color=lerp(color,tone(p.skin,.77+.12*cz),chin);
      detail*=1-chin;
    }
    if(layer.under&&y<layer.under+7){
      // Patches seen only through an opening retain the cloth underneath.
      // Discount hues that belong to the upper garment or its lining.
      const dye=layer.inside,level=luma(color),ref=luma(dye);
      const error=abs((color[0]-color[1])/(level+6)-(dye[0]-dye[1])/(ref+6))+
        abs((color[2]-color[1])/(level+6)-(dye[2]-dye[1])/(ref+6));
      const occluded=max(fade(.055,.28,error),fade(.92,.13,cz),fade(ref*1.5,ref*2.15,level));
      const stripes=sin(x*.21+y*.009+sin(y*.05+x*.04));
      const f=.87+.07*stripes+.34*clamp((level-ref)/ref,-.6,.48)+.30*clamp(detail/(ref+15),-.51,.47);
      color=lerp(color,tone(dye,f),occluded*fade(layer.under+7,layer.under-12,y));
      detail*=1-.55*occluded;
    }
    if(layer.pile)[color,detail]=pile(layer.pile,x-p.center,y,z,cz,sx,color,detail);
    const Y=luma(color);
    const bump=clamp(detail/(Y+42),-.52,.52);
    const relief=layer.bump??(shoe?1.25:1.06);
    const patina=clamp((Y-110)/155,-.51,.6);
    return [...color,rough-.09*patina-.06*bump,metal,bump*relief];
  };
}
