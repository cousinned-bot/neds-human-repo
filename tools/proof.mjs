// Render independently loaded GLBs using the comparison rig, with no local server or external assets.
import { parseArgs } from 'node:util';
import assert from 'node:assert/strict';
import { inStudio, studio, inspect } from './compare-characters.mjs';
import { pick, input, fresh, digest } from './studio/files.mjs';
import { decodePNG } from './studio/png.mjs';

const {positionals,values}=parseArgs({allowPositionals:true,options:{profiles:{type:'string'},
  ids:{type:'string'},quick:{type:'boolean'},repeat:{type:'boolean'},angles:{type:'string'}
}});
assert(positionals.length===2,'node tools/proof.mjs model-directory new-proof-directory [--ids 01-mira] [--quick] [--repeat]');
const [source,dest]=positionals;
const list=pick(values.ids,values.profiles), write=fresh(dest);
const all=[
  ['front',640,1024,1.065,.5,0], ['quarter',640,1024,1.065,.5,35],
  ['profile',520,1024,1.065,.5,90], ['back',640,1024,1.065,.5,180],
  ['face',640,624,.203,.916,0], ['bust',768,700,.322,.858,-37],
  ['clay',640,1024,1.065,.5,32,true], ['sculpt',640,624,.212,.912,48,true],
  ['detail',736,792,.556,.565,-20], ['turn',640,1024,1.065,.5,-135],
  ['boots',600,528,.251,.11,-36], ['side',640,624,.234,.907,-90],
  ['mask',640,1024,1.065,.5,0,false,true]
];
const requested=values.angles?.split(',');
if(requested)all.push(['mask-side',640,1024,1.065,.5,90,false,true],['nape',640,624,.224,.909,158],['far',640,624,.234,.907,90],
  ['temple',640,624,.217,.911,46],['jaw',640,624,.209,.905,-53,true]);
const shots=values.quick?[['check',300,504,1.065,.5,0]]:
  all.filter(([id])=>!requested||requested.includes(id));
assert(shots.length&&(!requested||shots.length===requested.length));
const report=[], files=new Map();
await inStudio(files,async (page,origin)=>{
  for(const {id} of list){
    const model=input(source,id+'.glb');
    const record=inspect(model,id+'.glb');
    files.set(origin+'a.glb',{contentType:'model/gltf-binary',body:model});
    if(report.length)await page.reload();
    const [boundsXYZ]=await page.evaluate(studio,{labels:['A'],reference:false});
    const views={};
    for(const [tag,width,height,span,y,angle,gray=false,mask=false] of shots){
      const spec={width,height,span,y,angle,gray,mask};
      const capture=async()=>Buffer.from(await page.evaluate(s=>window.singleView(s),spec),'base64');
      const buffer=await capture();
      if(values.repeat && !report.length)assert(buffer.equals(await capture()),'Non-reproducible '+tag);
      const img=decodePNG(buffer);
      assert(img.w===width&&img.h===height&&img.n===4);
      let nonempty=0;
      for(let j=0;j<img.data.length;j+=4){
        if(mask?img.data[j+3]>127:Math.abs(img.data[j]-img.data[0])+Math.abs(img.data[j+1]-img.data[1])+Math.abs(img.data[j+2]-img.data[2])>12)nonempty++;
      }
      assert(nonempty>width*height*.015,'Empty view '+id+' '+tag);
      write(id+'-'+tag+'.png',buffer);
      views[tag]={...spec,sha256:digest(buffer),nonempty};
    }
    const {glbBytes,triangles,vertices,animationCount,meshCount,jointCount,imageCount,materialCount,rgba8MipBytes}=record;
    report.push({id,sha256:digest(model),boundsXYZ,glbBytes,triangles,vertices,animationCount,meshCount,jointCount,imageCount,materialCount,rgba8MipBytes,views});
    console.log(id,triangles,'triangles',jointCount,'joints',animationCount,'clips',shots.length,'views');
  }
  await page.goto(origin);
  const tag=shots[0][0],row=await page.evaluate(async ({tiles,w,h,cols})=>{
    const canvas=document.createElement('canvas');
    canvas.width=cols*w; canvas.height=Math.ceil(tiles.length/cols)*h;
    const ctx=canvas.getContext('2d'); ctx.fillStyle='#111e25'; ctx.fillRect(0,0,canvas.width,canvas.height);
    for(const [i,{id,data}] of tiles.entries()){
      const im=new Image(); im.src=URL.createObjectURL(new Blob([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],{type:'image/png'}));
      await im.decode(); URL.revokeObjectURL(im.src);
      const x=i%cols*w,y=Math.floor(i/cols)*h,scale=Math.min((w-6)/im.width,(h-34)/im.height);
      ctx.drawImage(im,x+(w-im.width*scale)/2,y,im.width*scale,im.height*scale);
      ctx.fillStyle='#ecded0'; ctx.font='16px Georgia';ctx.fillText(id,x+12,y+h-12);
    }
    return canvas.toDataURL('image/jpeg',.95).split(',')[1];
  },{tiles:list.map(({id,name})=>({id:id.slice(0,2)+'   '+name,data:input(dest,id+'-'+tag+'.png').toString('base64')})),
      w:300,h:Math.round(296*shots[0][2]/shots[0][1])+34,cols:Math.min(list.length,5)});
  write('overview.jpg',Buffer.from(row,'base64'));
});
write('report.json',{firstRepeated:!!values.repeat,models:report});
