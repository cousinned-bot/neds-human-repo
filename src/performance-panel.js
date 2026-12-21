import {examples,readFaceClips,sample,withFaceTake} from './face-takes.js';
import {expressionRig} from './face-field.js';
import {localGroom,readGroom,fitGroom} from './groom-curves.js';

const $=id=>document.getElementById(id);
const field=(id,label,min,max,step,value)=>'<div class="row"><label for="'+id+'">'+label+'<output id="'+id+'-value"></output></label><input type="range" id="'+id+'" min="'+min+'" max="'+max+'" step="'+step+'" value="'+value+'"></div>';
function download(name,data,type){
  const a=document.createElement('a'),url=URL.createObjectURL(new Blob([data],{type}));
  a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
}
export function installPerformance(app){
  const panel=document.createElement('section');panel.id='performance-panel';
  panel.innerHTML=`
    <style>
      #performance-panel{margin:14px -5px 10px;padding:12px;background:#202830;border:1px solid #44515b;border-radius:8px}
      #performance-panel h2{margin:0 0 10px;color:#8cdaca;letter-spacing:.1em;font-size:11px}
      #performance-panel summary{cursor:pointer;color:#e3efe8;margin:9px 0}
      #performance-panel details{border-top:1px solid #414c56;margin-top:8px}
      #performance-panel input[type=range]{accent-color:#84cbb8}
      #performance-panel select{max-width:158px;min-width:102px}
      #performance-panel input[type=text]{width:100%;box-sizing:border-box;background:#131b21;color:#f2efe5;border:1px solid #5d6b76;padding:6px}
      #performance-panel .primary{background:#255c52;border-color:#467769}
      #performance-panel .sub{font-size:12px;color:#b2c3ca;overflow-wrap:anywhere}
      #performance-panel [role=status]{color:#a8dfca;margin:5px 0}
      #performance-panel [role=status].warn{color:#ffb294}
    </style>
    <h2>Portrait performance</h2>
    <label class="pick">Expression <select id="take"></select></label>
    <button class="primary" id="run-take">Play face</button><button id="neutral">Neutral</button>
    ${field('face-time','Time',0,3.2,.001,0)}
    ${field('strength','Intensity',0,1,.01,1)}
    <label class="file">Load Thrum GLB<input type="file" id="take-file" hidden accept=".glb"></label>
    <div id="take-info" role="status" class="sub"></div>
    <details open><summary>Hair guides</summary>
      <div class="sub">Import local Mesh2Hair v3 curves or sample the current hairstyle.</div>
      <label class="file">Load curves<input type="file" id="curve-file" hidden accept=".json"></label>
      <button id="demo-hair">Sample hair</button>
      <label class="pick">Detail <select id="lod"><option>Crowd</option><option selected>Standard</option><option>Close</option></select></label>
      <label class="pick">Placement <select id="placement"><option>Crown</option><option>Aligned</option><option>Eye anchors</option></select></label>
      <div id="anchor-wrap" hidden><label for="anchor-eyes">Eye centers in Y-up metres</label><input id="anchor-eyes" type="text" placeholder="x y z, x y z"></div>
      <label><input type="checkbox" id="underlay"> Keep original scalp hair</label>
      <div id="guide-info" class="sub" role="status">No curves loaded</div>
      <details><summary>Refine placement</summary>
        ${field('groom-size','Scale',.6,1.4,.01,1)}
        ${field('groom-y','Lift · mm',-40,40,1,0)}
        ${field('groom-z','Forward · mm',-40,40,1,0)}
        ${field('groom-width','Card width',.25,2,.05,1)}
      </details>
      <button id="refit">Refit</button><button id="clear-curves">Clear curves</button>
    </details>
    <hr style="border:0;border-top:1px solid #414c56">
    <button id="bake" class="primary">Save performance GLB</button>
    <div class="sub">Includes the current take and hair. The editor JSON saves the underlying character only.</div>`;
  $('views').after(panel);
  let clips=examples(),selected=clips[0],at=0,playing=false,last=0,rig=null,hair=null,source=null,local=false;
  let busy=false;
  function message(id,text,error=false){$(id).textContent=text;$(id).classList.toggle('warn',error);}
  function menu(){const box=$('take');box.replaceChildren();clips.forEach((q,i)=>box.add(new Option(q.name,i)));}
  function sync(){
    for(const id of ['strength','groom-size','groom-y','groom-z','groom-width'])$(id+'-value').textContent=$(id).value;
    $('face-time').max=selected.duration;$('face-time').value=at;
    $('face-time-value').textContent=at.toFixed(2)+' s';
    $('run-take').textContent=playing?'Pause face':'Play face';
    $('anchor-wrap').hidden=$('placement').value!=='Eye anchors';
  }
  function suspend(){rig?.dispose();rig=null;}
  function refresh(){
    if(!rig&&selected!==clips[0])rig=expressionRig(app,hair?[hair.mesh]:[]);
    if(rig)rig.set(sample(selected,at,+$('strength').value));
    sync();
  }
  function choose(index){
    if(!clips[index])throw Error('Unknown take.');
    playing=false;selected=clips[index];at=selected.peak;$('take').value=index;
    if(index===0)suspend();
    refresh();
    message('take-info',selected.channels?selected.channels+' named channels · '+selected.frames.length+' keys':index?'Local expression · 52 channels':'Choose an expression to preview it.');
  }
  function visible(){
    if(hair?.stats.groups.includes('Scalp')&&!$('underlay').checked)app.hairMesh.visible=false;
    if(hair?.stats.groups.includes('Eyebrows'))app.browsMesh.visible=false;
  }
  function resetHair(){
    suspend();hair?.dispose();hair=null;
    app.hairMesh.visible=!!app.hair;app.browsMesh.visible=!!app.brows;
  }
  function clear(){resetHair();source=null;local=false;message('guide-info','No curves loaded');refresh();}
  function refit(doc=source,demo=local){
    if(!doc)return;
    const settings={align:$('placement').value,y:+$('groom-y').value,z:+$('groom-z').value,
      scale:+$('groom-size').value,width:+$('groom-width').value,
      eyes:$('anchor-eyes').value.trim().split(/[ ,]+/).map(Number)};
    const parsed=readGroom(doc,$('lod').value);
    const fitted=fitGroom(app,parsed,settings);
    resetHair();source=doc;local=demo;hair=fitted;app.character.add(hair.mesh);visible();refresh();
    const s=hair.stats;
    message('guide-info',s.groups.join(' · ')+' · '+s.cards+' cards / '+s.triangles+' triangles. '+s.skipped+' skipped. Peak root adjustment '+s.rootSnapMm.toFixed(1)+' mm.',s.skipped>0||s.rootSnapMm>20);
    return s;
  }
  // Release preview geometry before the editor writes a new neutral mesh.
  for(const key of ['applyBody','setSkin','setEyebrows','setEyelashes','setHair']){
    const old=app[key].bind(app);
    app[key]=(...args)=>{
      suspend();
      const result=old(...args);
      try{
        if(key==='applyBody'&&source)refit(local?localGroom(app):source,local);
        else if(key==='setHair'&&local)clear();
        else{visible();refresh();}
      }catch(e){clear();message('guide-info',e.message,true);}
      return result;
    };
  }
  const frame=app.frame.bind(app);
  app.frame=()=>{
    const now=performance.now();
    if(!busy&&playing&&rig){
      at=(at+Math.min(.1,(now-last)/1000))%selected.duration;
      rig.set(sample(selected,at,+$('strength').value));
      $('face-time').value=at;$('face-time-value').textContent=at.toFixed(2)+' s';
    }
    last=now;visible();frame();
  };
  function loadClips(buffer){
    const added=readFaceClips(buffer);
    clips=[...examples(),...added];menu();choose(clips.length-added.length);return added.length;
  }
  function setTime(t){playing=false;at=Math.min(Math.max(t,0),selected.duration);refresh();}
  function demo(){
    if(!app.hair?._strandBind)app.setHair({style:'swept-back',color:'#372b26'});
    $('placement').value='Aligned';$('underlay').checked=true;
    return refit(localGroom(app),true);
  }
  async function bake(){
    if(busy)throw Error('Export already running.');
    busy=true;$('panel').inert=true;
    try{
      await app.whenIdle();visible();const raw=await app.exportGLB();
      return rig?withFaceTake(raw,selected,+$('strength').value):raw;
    }finally{busy=false;$('panel').inert=false;}
  }
  function handle(id,fn){
    return async e=>{try{await fn(e);}catch(err){message(id,err.message,true);}};
  }
  function upload(id,status,limit,fn){
    $(id).onchange=handle(status,async e=>{
      const f=e.target.files[0];e.target.value='';if(!f)return;
      if(f.size>limit*1024*1024)throw Error('File limit is '+limit+' MiB. Export fewer curves or split by group.');
      await fn(f);
    });
  }
  upload('take-file','take-info',256,async f=>loadClips(await f.arrayBuffer()));
  upload('curve-file','guide-info',128,async f=>refit(JSON.parse(await f.text()),false));
  $('take').onchange=handle('take-info',()=>choose(+$('take').value));
  $('face-time').oninput=()=>setTime(+$('face-time').value);
  $('strength').oninput=refresh;
  $('neutral').onclick=()=>choose(0);
  $('run-take').onclick=()=>{
    if(!rig){choose(2);at=0;}playing=!playing;last=performance.now();sync();
  };
  $('demo-hair').onclick=handle('guide-info',demo);
  $('clear-curves').onclick=clear;
  $('refit').onclick=handle('guide-info',()=>refit());
  for(const id of ['placement','underlay','lod','groom-width','groom-size','groom-y','groom-z']){
    $(id).oninput=sync;$(id).onchange=handle('guide-info',()=>{sync();if(id!=='placement'||$('placement').value!=='Eye anchors')refit();});
  }
  $('bake').onclick=handle('take-info',async()=>download('portrait-performance.glb',await bake(),'model/gltf-binary'));
  menu();choose(0);
  $('focus-head').click();
  return {choose,setTime,loadClips,refit,clear,demo,bake,get clips(){return clips;},get stats(){return hair?.stats;}};
}
