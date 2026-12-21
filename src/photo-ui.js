// Process locally. Retain just the registered skin map in the character.
import {fitPhoto,faceMarks} from './studio/photo.mjs';

export function photoUI(app,focus){
  const el=id=>document.getElementById(id);
  const open=el('photo-file'),dialog=el('photo-dialog'),canvas=el('photo-target');
  const undo=el('photo-back'),apply=el('photo-use'),fit=el('photo-fit');
  const prompt=el('photo-next'),context=canvas.getContext('2d');
  let src,id,scale,offsetX,offsetY,marks=[],drag=null,request=0;

  const point=e=>{
    const box=canvas.getBoundingClientRect();
    return [(e.clientX-box.left)*canvas.width/box.width,(e.clientY-box.top)*canvas.height/box.height];
  };
  function draw(){
    context.fillStyle='#1d2932';
    context.fillRect(0,0,canvas.width,canvas.height);
    context.drawImage(src,offsetX,offsetY,src.width*scale,src.height*scale);
    for(let i=0;i<marks.length;i++){
      const x=marks[i][0]*scale+offsetX,y=marks[i][1]*scale+offsetY;
      context.beginPath();
      context.arc(x,y,10,0,Math.PI*2);
      for(const [u,v] of [[1,0],[-1,0],[0,1],[0,-1]]){
        context.moveTo(x+3*u,y+3*v);context.lineTo(x+17*u,y+17*v);
      }
      context.strokeStyle='#122734';context.lineWidth=5;context.stroke();
      context.strokeStyle='#7effe4';context.lineWidth=2.5;context.stroke();
    }
    undo.disabled=marks.length===0;
    apply.disabled=marks.length!==5;
    prompt.textContent=apply.disabled?(marks.length+1)+' of 5 · '+faceMarks[marks.length]:'Check the five marks, then apply.';
  }
  function fitImage(){
    scale=Math.min(canvas.width/src.width,canvas.height/src.height);
    offsetX=(canvas.width-src.width*scale)/2;offsetY=(canvas.height-src.height*scale)/2;
    draw();
  }
  function zoom(amount,x=canvas.width/2,y=canvas.height/2){
    const min=Math.min(canvas.width/src.width,canvas.height/src.height);
    const next=Math.min(min*64,Math.max(min,scale*amount));
    offsetX=x+(offsetX-x)*(next/scale);
    offsetY=y+(offsetY-y)*(next/scale);
    scale=next;draw();
  }
  open.onchange=async()=>{
    const file=open.files[0];if(!file)return;
    open.value='';
    const ticket=++request;
    try{
      if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>28*1024*1024)
        throw Error('Choose a PNG, JPEG or WebP up to 28 MB.');
      const pic=await createImageBitmap(file);
      if(ticket!==request){pic.close();return}
      if(pic.width*pic.height>32e6||Math.max(pic.width,pic.height)>16384||Math.min(pic.width,pic.height)<32){
        pic.close();throw Error('Choose a photo up to 32 megapixels, 32 to 16384 pixels per edge.');
      }
      id=file.name.replace(/\.[^.]+$/,'').replace(/[^A-Za-z0-9_-]/g,'-').slice(0,64)||'front-study';
      src=pic;marks=[];drag=null;
      dialog.showModal();fitImage();
    }catch(e){el('portrait-label').textContent=e.message}
  };
  canvas.onpointerdown=e=>{
    if(drag||e.button!==0)return;
    const [x,y]=point(e);
    drag={x,y,l:offsetX,t:offsetY,id:e.pointerId,moved:false};
    canvas.setPointerCapture(e.pointerId);
  };
  canvas.onpointermove=e=>{
    if(drag?.id!==e.pointerId)return;
    const [x,y]=point(e);
    if(Math.hypot(x-drag.x,y-drag.y)<6&&!drag.moved)return;
    drag.moved=true;
    offsetX=drag.l+x-drag.x;offsetY=drag.t+y-drag.y;draw();
  };
  canvas.onpointerup=e=>{
    if(drag?.id!==e.pointerId)return;
    if(!drag.moved&&marks.length<5){
      const [u,v]=point(e),x=(u-offsetX)/scale,y=(v-offsetY)/scale;
      if(x>=0&&x<src.width&&y>=0&&y<src.height){
        marks.push([x,y]);draw();
      }
    }
    drag=null;
  };
  canvas.onlostpointercapture=()=>{drag=null};
  canvas.addEventListener('wheel',e=>{
    e.preventDefault();
    zoom(Math.exp(-e.deltaY*(e.deltaMode?.036:.0019)),...point(e));
  },{passive:false});
  el('photo-plus').onclick=()=>zoom(1.5);
  el('photo-minus').onclick=()=>zoom(1/1.5);
  fit.onclick=fitImage;
  undo.onclick=()=>{marks.pop();draw()};
  el('photo-cancel').onclick=()=>dialog.close();
  dialog.onclose=()=>{
    src?.close();src=null;marks=[];drag=null;
    context.clearRect(0,0,canvas.width,canvas.height);
  };
  apply.onclick=async()=>{
    apply.disabled=true;
    try{
      const original=document.createElement('canvas');
      original.width=src.width;original.height=src.height;
      const ctx=original.getContext('2d');
      ctx.drawImage(src,0,0);
      const image=ctx.getImageData(0,0,src.width,src.height);
      const {portrait,color}=fitPhoto(image,marks,id);
      original.width=1;original.height=1;
      app.setPortrait(portrait);
      if(el('photo-skin').checked)app.setSkin({color});
      dialog.close();await app.whenIdle();focus();
    }catch(e){
      (dialog.open?prompt:el('portrait-label')).textContent=e.message;
      apply.disabled=false;
    }
  };
}
