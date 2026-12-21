// Pictures made for a reader that can look but cannot measure. Every sheet
// carries rulers in the units of the brief, so a correction can be read off
// the image and typed straight into the brief.
import {inStudio} from '../compare-characters.mjs';

const palette=['#ff4d4d','#1f9bff','#17b978','#d65cff','#ff9d1c','#00b8c4','#ff5fa8','#8a7dff','#7da600'];
export const colour=i=>palette[i%palette.length];
// images: Map name -> PNG/JPEG buffer. sheets: [{name,w,h,ops}] with ops drawn in order.
export async function drawSheets(images,sheets){
  const files=new Map(),out=new Map();
  await inStudio(files,async(page,origin)=>{
    const urls={};
    for(const [name,body] of images){
      urls[name]=origin+'review-'+name;
      files.set(urls[name],{contentType:body[0]===0xff?'image/jpeg':'image/png',body});
    }
    for(const sheet of sheets){
      const data=await page.evaluate(async({sheet,urls})=>{
        const c=document.createElement('canvas');c.width=sheet.w;c.height=sheet.h;
        const g=c.getContext('2d');g.fillStyle=sheet.paper??'#fff';g.fillRect(0,0,c.width,c.height);
        const cache={};
        const load=async n=>{if(!cache[n]){const i=new Image();i.src=urls[n];await i.decode();cache[n]=i}return cache[n]};
        g.imageSmoothingQuality='high';
        for(const o of sheet.ops){
          g.globalAlpha=o.alpha??1;g.strokeStyle=g.fillStyle=o.color??'#111';g.lineWidth=o.width??1;g.setLineDash(o.dash??[]);
          if(o.image){const i=await load(o.image),s=o.from??[0,0,i.width,i.height];g.drawImage(i,...s,...o.to)}
          else if(o.line){g.beginPath();o.line.forEach(([x,y],i)=>i?g.lineTo(x,y):g.moveTo(x,y));g.stroke()}
          else if(o.dot){g.beginPath();g.arc(o.dot[0],o.dot[1],o.r??4,0,7);o.hollow?g.stroke():g.fill()}
          else if(o.text!==undefined){
            g.font=(o.bold?'bold ':'')+(o.size??14)+'px Arial';g.textAlign=o.align??'left';
            const w=g.measureText(o.text).width,x=o.at[0]-(g.textAlign==='right'?w:0);
            g.globalAlpha=.82;g.fillStyle=o.back??'#fff';g.fillRect(x-2,o.at[1]-(o.size??14),w+4,(o.size??14)+4);
            g.globalAlpha=1;g.fillStyle=o.color??'#111';g.fillText(o.text,...o.at);
          }
        }
        return c.toDataURL('image/jpeg',.9).split(',')[1];
      },{sheet,urls});
      out.set(sheet.name,Buffer.from(data,'base64'));
    }
  });
  return out;
}
const ruler=(ops,{x0,x1,y0,y1,step,scale=1,ox=0,oy=0,label=100,size=13})=>{
  const X=x=>(x-ox)*scale,Y=y=>(y-oy)*scale;
  for(let y=Math.ceil(y0/step)*step;y<=y1;y+=step){
    const big=y%label===0;
    ops.push({line:[[X(x0),Y(y)],[X(x1),Y(y)]],color:'#2b4a66',alpha:big?.42:.16});
    if(big)ops.push({text:String(y),at:[X(x0)+3,Y(y)-2],size,color:'#2b4a66'});
  }
  for(let x=Math.ceil(x0/step)*step;x<=x1;x+=step){
    const big=x%label===0;
    ops.push({line:[[X(x),Y(y0)],[X(x),Y(y1)]],color:'#2b4a66',alpha:big?.42:.16});
    if(big)ops.push({text:String(x),at:[X(x)+2,Y(y0)+size+2],size,color:'#2b4a66'});
  }
};
export function planSheets({recipe:p,guide,reg}){
  const [cx,eye,gap,nose,mouth,chin,half]=p.face,j=p.j,sheets=[];
  const front=[{image:'front',to:[0,0,1024,1536]}];
  ruler(front,{x0:0,x1:1023,y0:0,y1:1535,step:50});
  p.layers.forEach((l,i)=>{
    const c=colour(i),paired=['arm','leg','shoe'].includes(l.shape);
    for(const s of paired?[-1,1]:[1])for(const e of [-1,1])
      front.push({line:l.knots.map(([y,d,r])=>[p.center+s*(paired?d:0)+(paired?0:d)+e*r,y]),color:c,width:2.5});
    const [y,d,r]=l.knots[0],z=l.knots.at(-1);
    for(const [Y,D,R] of [[y,d,r],[z[0],z[1],z[2]]])for(const s of paired?[-1,1]:[1])
      front.push({line:[[p.center+s*D-R,Y],[p.center+s*D+R,Y]],color:c,width:2,dash:[7,4]});
    front.push({text:`${l.name}  ${y}-${z[0]}`,at:[1018,44+i*21],align:'right',size:15,bold:true,color:c});
  });
  for(const s of [-1,1]){
    const pt=k=>[p.center+s*j[k][0],j[k][1]];
    front.push({line:[pt('shoulder'),pt('elbow'),pt('wrist')],color:'#000',alpha:.6},{line:[pt('hip'),pt('knee'),pt('ankle')],color:'#000',alpha:.6});
    for(const k of ['shoulder','elbow','wrist','hip','knee','ankle'])front.push({dot:pt(k),r:5,color:'#000'},{dot:pt(k),r:3,color:'#fff'});
  }
  sheets.push({name:'front.jpg',w:1024,h:1536,ops:front});

  const S=7,x0=Math.round(cx-half*1.28),y0=Math.max(0,p.top-4),w=Math.round(half*2.56),h=chin+26-y0,face=[{image:'front',from:[x0,y0,w,h],to:[0,0,w*S,h*S]}];
  ruler(face,{x0,x1:x0+w,y0,y1:y0+h,step:5,label:10,scale:S,ox:x0,oy:y0,size:15});
  const at=(x,y)=>[(x-x0)*S,(y-y0)*S];
  for(const [name,y,wide] of [['eye',eye,.8],['nose',nose,.35],['mouth',mouth,.45],['chin',chin,.4]]){
    face.push({line:[at(cx-half*wide,y),at(cx+half*wide,y)],color:'#e0002d',width:2},
      {text:`${name} ${y}`,at:[at(cx+half*wide,y)[0]+6,at(0,y)[1]+6],color:'#e0002d',size:20,bold:true});
  }
  for(const s of [-1,1])face.push({dot:at(cx+s*gap/2,eye),r:gap*.1*S,hollow:true,color:'#0077ff',width:3},
    {line:[at(cx+s*half,eye-20),at(cx+s*half,eye+25)],color:'#0a9950',width:3});
  if(p.hair.line)face.push({line:[at(cx-20,p.hair.line[0]),at(cx+20,p.hair.line[0])],color:'#b000c8',width:3},{text:'hairline '+p.hair.line[0],at:at(cx+22,p.hair.line[0]+1),color:'#b000c8',size:20,bold:true});
  face.push({text:`cx ${cx}  gap ${gap}  half ${half}`,at:[8,h*S-10],size:22,bold:true,color:'#0a9950'});
  sheets.push({name:'face.jpg',w:w*S,h:h*S,ops:face});

  if(guide){
    const side=[{image:'sheet',to:[0,0,1254,1254]}];
    ruler(side,{x0:0,x1:1253,y0:0,y1:1253,step:50});
    const row=y=>{const v=guide.vertical;let i=1;while(i<v.length-1&&v[i][0]<y)i++;
      const t=(y-v[i-1][0])/(v[i][0]-v[i-1][0]);return [1,2].map(c=>v[i-1][c]+(v[i][c]-v[i-1][c])*t)};
    p.layers.forEach((l,i)=>{
      for(const y of [l.knots[0][0],l.knots.at(-1)[0]]){
        const [b,s]=row(y),c=colour(i);
        side.push({line:[[guide.x-150,b],[guide.x+150,b]],color:c,width:2,dash:[8,4]},{line:[[guide.axis-130,s],[guide.axis+130,s]],color:c,width:2,dash:[8,4]},
          {text:`${y}`,at:[guide.x+152,b+5],color:c,bold:true},{text:`${y}`,at:[guide.axis+132,s+5],color:c,bold:true});
      }
      if(l.shape!=='arm')for(const e of [3,4])
        side.push({line:l.knots.map(q=>[guide.axis+(e===3?-1:1)*q[e]*reg.k,row(q[0])[1]]),color:colour(i),width:2});
      side.push({text:l.name,at:[8,1240-(p.layers.length-1-i)*20],color:colour(i),bold:true,size:15});
    });
    for(const t of guide.sleeve)side.push({line:[[t[1]-t[2],row(t[0])[1]],[t[1]+t[2],row(t[0])[1]]],color:'#fff',width:2});
    side.push({line:[[guide.axis,0],[guide.axis,1253]],color:'#000',dash:[3,5]});
    const f=p.features.profile;
    if(f){side.push({dot:[f[0],f[2]+6],r:6,hollow:true,color:'#0077ff',width:3},{dot:[f[1],f[2]],r:4,color:'#0077ff'});
      for(const y of f.slice(2))side.push({line:[[f[1]-30,y],[f[1]+22,y]],color:'#e0002d',width:1.5})}
    sheets.push({name:'sheet.jpg',w:1254,h:1254,ops:side});
  }
  return sheets;
}
// Reference above, model below, at matching scale.
export function board({recipe:p,guide}){
  const [cx,eye,,,,chin,half]=p.face,h=p.sole-p.top,ops=[];
  const zoom=1024/(1.065*h),body=(i,name)=>ops.push({image:name,to:[i*640,1024,640,1024]});
  const cut=(name,x,k,top,sole)=>{
    // Scale the plate to the framing of the render.
    const z=1024/(1.065*(sole-top)),y=top+(sole-top)/2-512/z;
    return {image:name,from:[x-320/z,y,640/z,1024/z],to:[k*640,0,640,1024]};
  };
  ops.push(cut('front',p.center,0,p.top,p.sole));
  body(0,'front-render');
  if(guide){
    const v=guide.vertical;
    ops.push(cut('sheet',guide.x,1,v[0][1],v.at(-1)[1]),cut('sheet',guide.axis,2,v[0][2],v.at(-1)[2]));
  }
  body(1,'back-render');
  ops.push({image:'profile-render',to:[1280+60,1024,520,1024]});
  const fz=624/(.203*h);
  ops.push({image:'front',from:[p.center-320/fz,p.top+h*(1-.916)-312/fz,640/fz,624/fz],to:[1920,0,640,624]});
  ops.push({image:'face-render',to:[1920,1024,640,624]});
  ops.push({image:'quarter-render',to:[1920,624,250,400]},{image:'bust-render',to:[2170,624,390,355]},{image:'turn-render',to:[1920,1648,250,400]},{image:'side-render',to:[2170,1648,390,380]});
  return {name:'board.jpg',w:2560,h:2048,paper:'#fff',ops};
}
