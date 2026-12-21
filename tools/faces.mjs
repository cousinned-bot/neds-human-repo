// Labelled portrait contact sheets from matched offline Three.js passes.
import assert from 'node:assert/strict';
import { parseArgs } from 'node:util';
import { inStudio } from './compare-characters.mjs';
import { input, fresh, get, pick, digest, profileInput } from './studio/files.mjs';
const {positionals,values}=parseArgs({allowPositionals:true,options:{profiles:{type:'string'},ids:{type:'string'},version:{type:'string'}}});
assert(positionals.length===4,'node tools/faces.mjs source-images studio-proofs meshy-proofs new-directory');
const [refs,studio,meshy,out]=positionals,write=fresh(out),cast=pick(values.ids,values.profiles);
const version=values.version??'Neds Human Repo';
assert(/^[A-Za-z0-9 .-]+$/.test(version));
const sets=[studio,meshy].map(x=>new Map(JSON.parse(input(x,'report.json')).models.map(m=>[m.id,m])));
const views=['face','side','bust','sculpt'];
const output=[];
await inStudio(new Map(),async page=>{
  for(const person of cast){
    const {id}=person;
    const p=JSON.parse(profileInput(values.profiles,id));
    const ref=input(refs,id+'.png'),record={...person,source:digest(ref)};
    for(const key of views){
      const pair=[studio,meshy].map((x,i)=>{
        const buffer=input(x,id+'-'+key+'.png'),info=sets[i].get(id);
        const {sha256,nonempty,...spec}=info.views[key];
        assert.equal(sha256,digest(buffer));
        return {spec,img:buffer.toString('base64')};
      });
      assert.deepEqual(pair[0].spec,pair[1].spec);
      const {proof,images}=await page.evaluate(async ({pair,ref,cx,top,height,role,key})=>{
        const load=async data=>{
          const im=new Image();
          im.src=URL.createObjectURL(new Blob([Uint8Array.from(atob(data),q=>q.charCodeAt(0))],{type:'image/png'}));
          await im.decode();URL.revokeObjectURL(im.src);return im;
        };
        const canvas=document.createElement('canvas'),c=canvas.getContext('2d');
        const images=[];
        canvas.width=640;canvas.height=624;
        c.fillStyle='#fff';c.fillRect(0,0,640,624);
        const h=height*.203,w=h*640/624;
        c.drawImage(await load(ref),cx-w/2,top+.084*height-h/2,w,h,0,0,640,624);
        images.push(canvas.toDataURL('image/jpeg',.97));
        const shots=await Promise.all(pair.map(row=>load(row.img)));
        for(const shot of shots){
          canvas.width=shot.width;canvas.height=shot.height;
          c.drawImage(shot,0,0);
          images.push(canvas.toDataURL('image/jpeg',.97));
        }
        return {proof:pair[0].spec,images};
      },{pair,ref:ref.toString('base64'),cx:p.face[0],top:p.top,height:p.sole-p.top,key});
      if(!record.art)record.art=images[0];
      record[key]=images.slice(1);
    }
    output.push(record);
  }
  for(const mode of ['face','side','reference','sculpt','bust']){
    const ref=mode==='reference';
    const perPage=ref?5:10;
    for(let batch=0;batch*perPage<output.length;batch++){
      const records=output.slice(batch*perPage,(batch+1)*perPage).map(o=>({
        no:o.id.slice(0,2),name:o.name,role:o.role,imgs:ref?[o.art,...o.face]:o[mode]}));
      const jpg=await page.evaluate(async({records,ref,mode,version})=>{
        const canvas=document.createElement('canvas'),c=canvas.getContext('2d');
        const w=ref?422:338,h=Math.round(w*(mode==='bust'?700/768:624/640));
        const margin=24,inner=3,gap=23,band=39,top=111,block=(ref?3:2)*(w+inner)-inner;
        const cols=ref||records.length===1?1:2;
        canvas.width=margin*2+cols*block+(cols-1)*gap;
        canvas.height=top+Math.ceil(records.length/cols)*(h+band+10)+31;
        c.fillStyle='#101b21';c.fillRect(0,0,canvas.width,canvas.height);
        const label=(s,x,y,font,ink)=>{c.font=font;c.fillStyle=ink;c.fillText(s,x,y)};
        const title={face:'Faces',reference:'Likeness',side:'Profiles',bust:'Three-quarter view',sculpt:'Untextured geometry'}[mode];
        label(title,margin,49,'40px Georgia','#fcf5e8');
        c.textAlign='right';
        label('ACROSS ERAS    /    '+version.toUpperCase(),canvas.width-margin,45,'600 15px Consolas','#deb887');
        c.textAlign='left';
        for(let j=0;j<cols;j++){
          const tags=ref?['REFERENCE ART','OUR REPO','MESHY']:['OUR REPO','MESHY'];
          for(const [idx,s] of tags.entries()){
            const x=margin+j*(block+gap)+idx*(w+inner);
            label(s,x+4,94,'bold 17px Segoe UI',s==='OUR REPO'?'#99decf':'#efd5b6');
          }
        }
        for(const [i,row] of records.entries()){
          const x=margin+(ref?0:(i%2)*(block+gap)),y=top+(ref?i:Math.floor(i/2))*(h+band+10);
          for(const [idx,src] of row.imgs.entries()){
            const image=new Image();
            image.src=URL.createObjectURL(new Blob([Uint8Array.from(atob(src.split(',')[1]),q=>q.charCodeAt(0))],{type:'image/jpeg'}));
            await image.decode();URL.revokeObjectURL(image.src);
            c.drawImage(image,x+idx*(w+inner),y,w,h);
          }
          label(row.no,x+4,y+h+27,'16px Consolas','#daae77');
          label(row.name,x+39,y+h+27,'22px Georgia','#f7ead7');
          c.textAlign='right';label(row.role,x+block-4,y+h+26,'16px Segoe UI','#c5d4d9');c.textAlign='left';
        }
        label('THREE.JS     /     SAME CAMERA, LIGHTING AND RELATIVE FIGURE HEIGHT',margin,canvas.height-14,'14px Consolas','#9baeb9');
        return canvas.toDataURL('image/jpeg',.96).split(',')[1];
      },{records,ref,mode,version});
      write(mode+(ref||batch?'-'+(batch+1):'')+'.jpg',Buffer.from(jpg,'base64'));
    }
  }
});
write('index.html',get('tools/studio/portraits.html').toString().replace('%%VERSION%%',version).replace('%%CAST%%',JSON.stringify(output)));
write('sources.json',output.map(({id,source})=>({id,source,studio:sets[0].get(id).sha256,meshy:sets[1].get(id).sha256})));
console.log('Sheets and offline portrait view written to',out);
