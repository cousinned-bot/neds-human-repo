// A frame-accurate local turntable comparison. Node, Chromium, FFmpeg.
import assert from 'node:assert/strict';
import {parseArgs} from 'node:util';
import {spawn,spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {join} from 'node:path';
import {existsSync} from 'node:fs';
import {inStudio,inspect,studio} from './compare-characters.mjs';
import {fresh,input,profileInput,pick,verify,localPath,digest} from './studio/files.mjs';
import {prepareFilm} from './studio/film-frame.mjs';

const {positionals,values}=parseArgs({allowPositionals:true,options:{native:{type:'boolean'},
  ids:{type:'string'},profiles:{type:'string'},preview:{type:'boolean'}}});
assert(positionals.length===4,'node tools/film.mjs reference-directory meshy-directory studio-directory new-output');
const [refs,meshy,ours,dest]=positionals;
const fps=30,seconds=12,frames=fps*seconds;
const write=fresh(dest),cast=pick(undefined,values.profiles);
const chosen=pick(values.ids,values.profiles);
const latest=JSON.parse(input(ours,'build.json')).models;
const encode=['-c:v','libx264','-threads','4','-preset','veryfast','-crf','16'];
const ff=process.env.FFMPEG||'ffmpeg',probe=process.env.FFPROBE||'ffprobe';
const files=new Map(),records=[];
const root=verify(localPath(dest),true);
function verifyClip(p,n){
  const scan=spawnSync(probe,['-v','error','-select_streams','v:0','-show_entries',
    'stream=width,height,nb_frames,r_frame_rate,codec_name,pix_fmt','-of','json',verify(p)],{windowsHide:true});
  assert.equal(scan.status,0);
  const m=JSON.parse(scan.stdout).streams[0];
  assert(m.width===1440&&m.height===1920&&+m.nb_frames===n&&m.r_frame_rate==='30/1'&&m.pix_fmt==='yuv420p'&&m.codec_name==='h264');
}
await inStudio(files,async(page,origin)=>{
  for(const person of chosen){
    const {id}=person,number=cast.findIndex(p=>p.id===id)+1,profile=JSON.parse(profileInput(values.profiles,id));
    const ref=input(refs,id+'.png'),models=[meshy,ours].map(folder=>input(folder,id+'.glb'));
    const identity=latest.find(p=>p.id===id);
    assert(identity.reference===digest(ref)&&identity.sha256===digest(models[1]));
    for(const [i,data] of models.entries()){
      inspect(data,id+'.glb');
      files.set(origin+'ab'[i]+'.glb',{contentType:'model/gltf-binary',body:data});
    }
    files.set(origin+'drawing',{contentType:'image/png',body:ref});
    if(records.length)await page.reload();
    const bounds=await page.evaluate(studio,{labels:['Meshy','Neds Human Repo']});
    const hardware=await page.evaluate(prepareFilm,{person,number,count:cast.length,profile,fps,seconds});
    console.log(id,hardware);
    const grab=async n=>Buffer.from(await page.evaluate(n=>window.movieFrame(n),n),'base64');
    const checkpoints=[0,88,125,192,234,309,359],stills=[];
    if(values.preview){
      for(const n of checkpoints){const jpg=await grab(n);write(id+'-'+n+'.jpg',jpg);stills.push(digest(jpg))}
    }else{
      const out=join(root,id+'.mp4');assert(!existsSync(out));
      const proc=spawn(ff,['-nostdin','-n','-loglevel','error','-f','image2pipe','-framerate',String(fps),
        '-vcodec','mjpeg','-i','pipe:0','-an','-vf','scale=in_range=pc:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709,format=yuv420p',
        ...encode,'-g',String(fps*2),'-color_primaries','bt709','-color_trc','bt709','-colorspace','bt709',
        '-movflags','+faststart',out],{windowsHide:true,stdio:['pipe','ignore','inherit']});
      const completion=once(proc,'close');let failed;
      proc.stdin.on('error',e=>{failed=e});
      try{
        for(let n=0;n<frames;n++){
          const jpg=await grab(n);
          if(checkpoints.includes(n)){write(id+'-'+n+'.jpg',jpg);stills.push(digest(jpg))}
          if(failed||proc.exitCode!==null)throw failed||Error('Encoder stopped');
          if(!proc.stdin.write(jpg))await once(proc.stdin,'drain');
        }
      }finally{proc.stdin.end();const [code]=await completion;assert.equal(code,0,'Encoding failed')}
      verifyClip(out,frames);
      console.log('PASS',id,frames,'frames');
    }
    records.push({id,number,start:(records.length*seconds),seconds,source:digest(ref),meshy:digest(models[0]),
      studio:digest(models[1]),hardware,bounds,checkpoints,stills});
  }
},{nativeGL:values.native});
if(!values.preview){
  const list=write('chapters.txt',records.map(p=>"file '"+p.id+".mp4'").join('\n')+'\n');
  const meta=write('chapters.ffmeta',';FFMETADATA1\ntitle=Neds Human Repo\n'+records.map((r,i)=>
    '[CHAPTER]\nTIMEBASE=1/1000\nSTART='+r.start*1000+'\nEND='+(r.start+seconds)*1000+'\ntitle='+chosen[i].name+' - '+chosen[i].role+'\n').join(''));
  const full=join(root,'Neds Human Repo.mp4');
  const merged=spawnSync(ff,['-nostdin','-n','-loglevel','error','-f','concat','-safe','1','-i',list,
    '-i',meta,'-map','0:v:0','-map_metadata','1','-map_chapters','1','-c','copy','-movflags','+faststart',full],
    {windowsHide:true,stdio:'inherit'});
  assert.equal(merged.status,0);verifyClip(full,frames*records.length);
}
write('film.json',{title:'Neds Human Repo',fps,seconds,records});
