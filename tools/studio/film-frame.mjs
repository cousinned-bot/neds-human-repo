// The camera is shared by the two real meshes. The reference stays still.
// Every frame can be regenerated independently, including chapter starts.
export async function prepareFilm({person,profile,number,count,fps,seconds}){
  const W=1440,H=1920,frames=seconds*fps;
  const canvas=()=>Object.assign(document.createElement('canvas'),{width:W,height:H});
  const still=canvas(),out=canvas();
  const c=still.getContext('2d',{alpha:false}),ctx=out.getContext('2d',{alpha:false});
  const cream='#f7f1e5',mint='#90e3d0',gold='#e9bd82',pale='#c3d1d1',quiet='#91a9b0';
  const ink='#101c21',panel='#30373d',rule='#42545a';
  const pad=n=>String(n).padStart(2,'0');
  const box=(g,x,y,w,h,color)=>{g.fillStyle=color;g.fillRect(x,y,w,h)};
  const text=(g,str,x,y,font,color,align='left',limit=1350)=>{
    g.textAlign=align;g.font=font;g.fillStyle=color;g.fillText(str,x,y,limit);
  };
  const sans=(size,weight=500)=>weight+' '+size+'px "Segoe UI",Arial,sans-serif';
  const mono=n=>'bold '+n+'px Consolas,monospace';
  const display=n=>n+'px Georgia,serif';
  const ref=new Image();ref.src='/drawing';await ref.decode();
  c.imageSmoothingEnabled=true;c.imageSmoothingQuality='high';
  box(c,0,0,W,H,ink);
  // Masthead and chapter number.
  text(c,'Neds Human Repo',48,70,display(51),cream);
  text(c,'CHARACTER STUDIES',1393,64,mono(25),gold,'right');
  box(c,48,100,1344,2,rule);
  const {face:[cx],top,sole}=profile,bodyH=sole-top;
  const rw=456,rh=648,rx=(W-rw)/2,ry=132;
  const scale=(rh-24)/bodyH;
  box(c,rx,ry,rw,rh,'#fff');
  c.save();c.beginPath();c.rect(rx,ry,rw,rh);c.clip();
  c.drawImage(ref,W/2-cx*scale,ry+12-top*scale,ref.width*scale,ref.height*scale);
  c.restore();
  const x=47;
  text(c,pad(number)+' / '+pad(count),x,198,mono(30),gold);
  const dl=34;
  for(let i=0;i<count;i++)box(c,x+i*(dl+6),222,dl,5,i===number-1?gold:rule);
  text(c,person.era.toUpperCase(),x,355,mono(28),mint);
  text(c,person.name,x-3,451,display(82),cream,'left',416);
  text(c,person.role,x,507,sans(36),pale,'left',413);
  box(c,x,624,386,2,rule);
  text(c,'REFERENCE',x,683,mono(25),gold);
  text(c,'Original front view',x,729,sans(30),cream);
  // The portrait is a true crop of the same source image.
  const px=984,py=190,pw=408,ph=440,srcH=bodyH*.20,srcW=srcH*pw/ph;
  text(c,'REFERENCE DETAIL',px,162,mono(24),pale);
  box(c,px,py,pw,ph,'#fff');
  c.drawImage(ref,cx-srcW/2,top-.017*bodyH,srcW,srcH,px,py,pw,ph);
  text(c,'A-POSE   /   THREE.JS',px,697,mono(25),gold);
  text(c,'Matched cameras and light',px,742,sans(28),pale,'left',406);
  box(c,0,810,W,2,rule);
  box(c,0,812,717,86,'#1c2a30');box(c,723,812,717,86,'#1c2a30');
  text(c,'Meshy',358,870,display(46),gold,'center');
  text(c,'Neds Human Repo',1081,870,display(46),mint,'center');
  box(c,0,898,717,956,panel);box(c,723,898,717,956,panel);
  box(c,0,898,717,4,gold);box(c,723,898,717,4,mint);
  // Orthographic turntable and a second, closer portrait pass.
  const ease=x=>.5-.5*Math.cos(Math.PI*Math.min(1,Math.max(0,x)));
  function sweep(t){
    const r=.14;
    if(t<=0)return 0;if(t>=1)return 1;
    if(t<r)return t*t/(2*r*(1-r));
    if(t>1-r)return 1-(1-t)**2/(2*r*(1-r));
    return (t-r/2)/(1-r);
  }
  const gl=window.renderStage({id:0,angle:0,width:717,height:952,span:1.07});
  const context=gl.getContext('webgl2');
  const debug=context.getExtension('WEBGL_debug_renderer_info');
  const hardware=debug?context.getParameter(debug.UNMASKED_RENDERER_WEBGL):'unknown';
  window.movieFrame=(n)=>{
    const t=n/fps;
    const portrait=t>=7.8;
    const angle=portrait?38*ease((t-8.72)/1.68)-38*ease((t-10.47)/1.34):
       360*sweep((t-1.10)/6.14);
    const key=portrait?'PORTRAIT':'FULL FIGURE';
    const spec=portrait?{width:717,height:952,span:.241,y:.904,angle}:{width:717,height:952,span:1.068,y:.5,angle};
    ctx.drawImage(still,0,0);
    for(let id=0;id<2;id++){
      const v=window.renderStage({...spec,id});
      if(v!==gl||context.isContextLost())throw Error('Lost comparison stage');
      ctx.drawImage(v,id*723,902);
    }
    text(ctx,key,39,1897,mono(26),cream);
    const a=Math.round(angle)%360;
    text(ctx,(a===0?'FRONT':a===180?'BACK':String(a).padStart(3,'0')+'°'),1400,1897,mono(26),pale,'right');
    box(ctx,315,1886,812,4,rule);
    box(ctx,315,1886,Math.max(1,Math.round(812*(n+1)/frames)),4,portrait?mint:gold);
    return out.toDataURL('image/jpeg',.97).split(',')[1];
  };
  return hardware;
}
