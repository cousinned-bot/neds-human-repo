import * as T from 'three';
import { GLTFLoader } from 'loader';

const $=id=>document.getElementById(id);
const records=JSON.parse($('manifest').textContent);
const notice=$('status'), pair=$('pair'),image=$('picture'),canvas=$('model');
const nonce=$('viewer').nonce;
const versions=$('comparison'),historyAvailable=records.every(m=>m.first);
const pairs={local:['local','external'],first:['first','external'],both:['first','local']};
const displayName={external:'Meshy',local:historyAvailable?'Neds Human Repo · Revision':'Neds Human Repo',first:'Neds Human Repo · First pass'};
const {clamp,degToRad}=T.MathUtils;
const modes={face:[.203,.916,.208],bust:[.322,.858,.33],full:[1.065,.5,.56],boot:[.251,.11,.39]};
const v={angle:0,pitch:0,zoom:1,x:0,y:0,mode:'face',clay:false,spin:false,hide:false,reverse:false};
let renderer,scene,camera,gray;
let active=-1,request=0,jobs=Promise.resolve(),items=[],currentImage=null;
let frame=0,last=0,movie=null,playing=false,length=0;
const on=(id,fn)=>$(id).addEventListener('click',fn);
const pressed=(el,b)=>el.setAttribute('aria-pressed',String(b));
const keyframes=document.querySelectorAll('[data-angle]');
const frames=document.querySelectorAll('[data-mode]');
const span=(ratio)=>Math.max(modes[v.mode][0],modes[v.mode][2]/ratio)/v.zoom;
function message(text){
  notice.hidden=!text;
  notice.textContent=text;
}
const lamps=[];
const lighting={
  studio:[1.45,.65,[-3,5,4,2.45],[3,1.7,3,1.04],[2,3,-2,2.16]],
  side:[.81,.35,[5,1.65,1.3,3.42],[-3,1,4,.43],[-2,2,-3,1.67]],
  soft:[1.74,.47,[-1,1,4,1.25],[2,2,4,.78],[0,1,-2,.73]]
};
function light(){
  const flat=$('light').value==='flat';
  const [sky,env,...spots]=lighting[flat?'studio':$('light').value];
  lamps[0].intensity=sky;
  scene.environmentIntensity=env;
  for(const [i,[x,y,z,intensity]] of spots.entries()){
    lamps[i+1].position.set(x,y,z);lamps[i+1].intensity=intensity;
  }
  for(const item of items)for(const [obj,original,plain] of item.surfaces){
    obj.material=flat?plain:original;
  }
  schedule();
}
function setup(){
  renderer=new T.WebGLRenderer({canvas,alpha:true,antialias:true});
  renderer.autoClear=false;
  renderer.toneMapping=T.ACESFilmicToneMapping;
  renderer.toneMappingExposure=1.08;
  renderer.outputColorSpace=T.SRGBColorSpace;
  camera=new T.OrthographicCamera(-1,1,1,-1,.01,8);
  scene=new T.Scene();
  scene.background=new T.Color(0x30373d);
  lamps.push(new T.HemisphereLight(0xe8efff,0xc5b49d,1.45));
  for(const c of [0xffedd9,0xd4eaff,0xcfe3ff])lamps.push(new T.DirectionalLight(c));
  scene.add(...lamps);
  const env=new T.Scene();
  env.background=new T.Color(.28,.292,.30);
  for(const [x,y,z,c] of [[-3,4,2,3.6],[4,0,2,.9],[0,2,-4,2.1]]){
    const lamp=new T.Mesh(new T.PlaneGeometry(3,4),
      new T.MeshBasicMaterial({color:new T.Color(c,c,c),side:T.DoubleSide}));
    lamp.position.set(x,y,z);lamp.lookAt(0,0,0);env.add(lamp);
  }
  const pm=new T.PMREMGenerator(renderer);
  scene.environment=pm.fromScene(env).texture;
  scene.environmentIntensity=.65;
  pm.dispose();
  env.children.forEach(n=>{n.material.dispose();n.geometry.dispose()});
  gray=new T.MeshStandardMaterial({color:0xb2b7b9,side:T.DoubleSide,roughness:.85});
}
// JS payloads keep the folder usable offline without file URL fetch privileges.
// Verify the uncompressed bytes match the GLB before parsing any geometry.
const waiting=new Map();
window.ccModel=(hash,encoded)=>waiting.get(hash)?.(encoded);
async function loadBytes(meta){
  const code=document.createElement('script');
  try{
    const packed=await new Promise((ok,bad)=>{
      waiting.set(meta.hash,ok);
      code.nonce=nonce;
      code.src=meta.hash.slice(0,24)+'.js';
      code.onload=()=>bad(Error('The payload has the wrong identity.'));
      code.onerror=()=>bad(Error('Missing data file. Keep the gallery folder together.'));
      document.head.append(code);
    });
    let bytes;
    if(Uint8Array.fromBase64)bytes=Uint8Array.fromBase64(packed);
    else {
      bytes=new Uint8Array(packed.length/4*3-(packed.endsWith('==')?2:packed.endsWith('=')?1:0));
      for(let i=0;i<packed.length;i+=1048576){
        const text=atob(packed.slice(i,i+1048576));
        for(let j=0;j<text.length;j++)bytes[(i/4)*3+j]=text.charCodeAt(j);
      }
    }
    const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    const raw=await new Response(stream).arrayBuffer();
    const hash=await crypto.subtle.digest('SHA-256',raw);
    const id=Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
    if(raw.byteLength!==meta.bytes||id!==meta.hash)throw Error('Model checksum mismatch.');
    return raw;
  }finally{code.remove();waiting.delete(meta.hash)}
}
async function load(meta,kind){
  const glb=await loadBytes(meta);
  const mgr=new T.LoadingManager();
  mgr.setURLModifier(url=>{
    if(!url.startsWith('blob:'))throw Error('The model requested an external resource.');
    return url;
  });
  const {scene:model,animations}=await new GLTFLoader(mgr).parseAsync(glb,'');
  model.updateMatrixWorld(true);
  model.traverse(n=>{
    if(n.isLight)n.visible=false;
    if(n.isSkinnedMesh){n.skeleton.update();n.frustumCulled=false}
  });
  const box=new T.Box3().setFromObject(model,true);
  const height=box.max.y-box.min.y,center=box.getCenter(new T.Vector3());
  if(!(height>0&&Number.isFinite(height)))throw Error('Empty model.');
  const group=new T.Group();
  group.add(model);
  group.scale.setScalar(1/height);
  group.position.set(-center.x/height,-box.min.y/height,-center.z/height);
  const cache=new Map(),surfaces=[];
  const simple=m=>{
    if(!cache.has(m))cache.set(m,new T.MeshBasicMaterial({
      color:m.color,map:m.map,vertexColors:m.vertexColors,side:m.side,
      opacity:m.opacity,transparent:m.transparent,alphaTest:m.alphaTest,
      alphaMap:m.alphaMap,toneMapped:false
    }));
    return cache.get(m);
  };
  model.traverse(obj=>{
    if(!obj.isMesh)return;
    const m=obj.material;
    surfaces.push([obj,m,Array.isArray(m)?m.map(simple):simple(m)]);
  });
  return {kind,group,model,animations,meta,surfaces,mixer:new T.AnimationMixer(model)};
}
function dispose(items){
  const release=new Set(),images=new Set();
  for(const {model,mixer,surfaces} of items){
    for(const [obj,original,plain] of surfaces){
      obj.material=original;
      for(const m of [].concat(plain))release.add(m);
    }
    mixer.stopAllAction();mixer.uncacheRoot(model);
    model.traverse(obj=>{
      if(obj.geometry)release.add(obj.geometry);
      if(obj.skeleton)release.add(obj.skeleton);
      if(obj.material)for(const material of [].concat(obj.material)){
        release.add(material);
        for(const tex of Object.values(material))if(tex?.isTexture){
          release.add(tex);if(tex.image?.close)images.add(tex.image);
        }
      }
    });
  }
  for(const x of release)x.dispose();
  for(const bitmap of images)bitmap.close();
  renderer.renderLists.dispose();
}
function select(i,retainView=false){
  const ticket=++request,kinds=pairs[versions.value];
  active=i;
  const m=records[i];
  $('title').textContent=m.name;
  $('role').textContent=m.role+' · '+m.era;
  $('num').textContent=m.id.slice(0,2);
  for(const [j,el] of Array.from($('rail').children).entries()){
    el.setAttribute('aria-current',String(i===j));
    if(i===j)el.scrollIntoView({block:'nearest',inline:'nearest'});
  }
  if(v.hide)shuffle();
  playing=false;movie=null;length=0;
  $('clip').length=1;$('clip').value='';$('seek').value=0;
  dispose(items);items=[];currentImage=null;
  message('Opening '+m.name+'…');
  if(retainView){spin(false);resize()}else reset();
  labels();
  jobs=jobs.then(async()=>{
    if(ticket!==request)return;
    const pending=[];
    try{
      const pic=new Image();pic.src=m.id+'.png';await pic.decode();
      if(ticket!==request)return;
      currentImage=pic;refit();
      for(const kind of kinds){
        pending.push(await load(m[kind],kind));
        if(ticket!==request){dispose(pending);return}
      }
      items=pending;light();
      for(const a of items[0].animations){
        if(items[1].kind==='external'||items[1].animations.some(c=>c.name===a.name)){
          $('clip').add(new Option(a.name,a.name));
        }
      }
      message('');labels();schedule();
    }catch(error){
      dispose(pending);
      if(ticket===request){items=[];labels();message('Unable to open this pair. '+error.message)}
    }
  });
}
function shuffle(){v.reverse=!!(crypto.getRandomValues(new Uint8Array(1))[0]&1)}
function ordered(){return v.reverse?[...items].reverse():items}
function labels(){
  const ab=ordered();
  for(const [i,el] of [$('a'),$('b')].entries()){
    const q=ab[i],cap=el.querySelector('figcaption');
    const label=v.hide||!q?'Model '+(i?'B':'A'):displayName[q.kind];
    cap.textContent=label;
    if(!v.hide&&q){
      const stats=document.createElement('small');
      const count=new Intl.NumberFormat('en-US',{notation:'compact',maximumFractionDigits:2}).format(q.meta.tris);
      stats.textContent=count+' triangles · '+(q.meta.clips.length?q.meta.clips.length+' clips':'static');
      cap.append(stats);
    }
  }
  versions.hidden=v.hide||!historyAvailable;
  document.querySelector('.motion').hidden=v.hide;
  $('clip').disabled=v.hide||items.length!==2||!items[0].animations.length;
  $('play').disabled=$('seek').disabled=!movie;
  $('play').textContent=playing?'Pause':'Play';
  pressed($('blind'),v.hide);
  $('blind').textContent=v.hide?'Reveal labels':'Hide labels';
  const hints={
    local:'Revision uses extra side and back studies. Meshy received the front image.',
    first:'Both started with the same front image. The studio recipe includes manual landmarks.',
    both:'Both rigs follow the same clip and relative time.'
  };
  $('note').textContent=v.hide?'Both models use their rest pose. Reveal labels to see motion.':
    historyAvailable?hints[versions.value]:'Matched lighting and relative figure height';
}
function animate(){
  const rig=items[0];
  movie=null;playing=false;
  $('seek').value=0;
  if(rig){
    rig.mixer.stopAllAction();
    const clip=rig.animations.find(q=>q.name===$('clip').value);
    if(clip&&!v.hide){
      movie=rig.mixer.clipAction(clip).reset().play();
      length=clip.duration;playing=true;
    }
    rig.mixer.update(0);
  }
  const second=items[1];
  if(second&&second.kind!=='external'){
    second.mixer.stopAllAction();
    second.link=null;
    const other=movie&&second.animations.find(c=>c.name===movie.getClip().name);
    if(other)second.link=second.mixer.clipAction(other).reset().play();
    second.mixer.update(0);
  }
  last=0;labels();schedule();
}
// The normalized instant is authoritative, including a paused seek and a
// clip loop. A static source is never driven by the animation controls.
function follow(){
  const second=items[1];
  if(!movie||!second?.link)return;
  second.link.time=second.link.getClip().duration*(movie.time/length);
  second.mixer.update(0);
}
function refit(){
  if($('art').hidden)return;
  const {width:w,height:h}=image.getBoundingClientRect();
  if(!w||!h)return;
  const d=Math.min(2,devicePixelRatio);
  image.width=Math.round(w*d);
  image.height=Math.round(h*d);
  const ctx=image.getContext('2d',{alpha:false});
  ctx.fillStyle='#fdfdfd';ctx.fillRect(0,0,image.width,image.height);
  if(!currentImage)return;
  const m=records[active];
  const center=modes[v.mode][1];
  const scale=image.height/(span(w/h)*m.extent);
  const x=image.width/2-(m.cx+v.x*m.extent)*scale;
  const y=image.height/2-(m.top+(1-center-v.y)*m.extent)*scale;
  ctx.imageSmoothingQuality='high';
  ctx.drawImage(currentImage,x,y,currentImage.width*scale,currentImage.height*scale);
}
function draw(){
  const box=pair.getBoundingClientRect();
  const d=Math.min(2,devicePixelRatio);
  const w=Math.round(box.width*d),h=Math.round(box.height*d);
  if(!w||!h)return;
  if(canvas.width!==w||canvas.height!==h)renderer.setSize(w,h,false);
  renderer.setScissorTest(false);
  renderer.setClearColor(0,0);
  renderer.clear();
  if(items.length!==2)return;
  renderer.setScissorTest(true);
  scene.overrideMaterial=v.clay?gray:null;
  const views=ordered();
  const a=degToRad(v.angle),b=degToRad(v.pitch),y=modes[v.mode][1];
  const center=new T.Vector3(0,y,0);
  camera.position.set(3*Math.sin(a)*Math.cos(b),y+3*Math.sin(b),3*Math.cos(b)*Math.cos(a));
  camera.lookAt(center);
  for(const [i,pane] of Array.from(pair.querySelectorAll('.pane')).entries()){
    const r=pane.getBoundingClientRect();
    const x=Math.round((r.left-box.left)*d),bottom=Math.round((box.bottom-r.bottom)*d);
    const width=Math.round(r.width*d),height=Math.round(r.height*d);
    if(width<1||height<1)continue;
    const half=span(width/height)*.5;
    camera.left=v.x-half*width/height;camera.right=v.x+half*width/height;
    camera.top=v.y+half;camera.bottom=v.y-half;
    camera.updateProjectionMatrix();
    renderer.setScissor(x,bottom,width,height);
    renderer.setViewport(x,bottom,width,height);
    const {group}=views[i];
    scene.add(group);
    renderer.render(scene,camera);
    scene.remove(group);
  }
  renderer.setScissorTest(false);
  for(const b of keyframes)pressed(b,Math.abs(Math.sin(degToRad(v.angle-Number(b.dataset.angle))/2))<.001&&Math.abs(v.pitch)<.05);
}
function tick(t){
  frame=0;
  const dt=last?Math.min((t-last)/1000,.12):0;
  last=t;
  if(v.spin)v.angle=(v.angle+dt*17)%360;
  if(playing&&movie){
    items[0].mixer.update(dt);follow();
    $('seek').value=Math.round(movie.time/length*1000);
  }
  draw();
  if(v.spin||playing)schedule();
}
function schedule(){
  if(!frame)frame=requestAnimationFrame(tick);
}
function resize(){refit();schedule()}
function spin(rotate){
  v.spin=rotate;last=0;
  pressed($('spin'),rotate);
  schedule();
}
function reset(){
  Object.assign(v,{angle:0,pitch:0,x:0,y:0,zoom:1});
  spin(false);resize();
}
function setMode(mode){
  v.mode=mode;
  for(const el of frames)pressed(el,el.dataset.mode===mode);
  v.x=v.y=0;v.zoom=1;resize();
}
function rail(){
  for(const [i,m] of records.entries()){
    const b=document.createElement('button'),c=document.createElement('canvas');
    b.title=m.name+' · '+m.role;b.setAttribute('aria-label',m.name);
    c.width=186;c.height=150;
    const face=new Image();
    face.onload=()=>{
      const ctx=c.getContext('2d');
      const crop=m.extent*.157;
      ctx.fillStyle='#fcfcfc';ctx.fillRect(0,0,c.width,c.height);
      ctx.drawImage(face,m.cx-crop*.62,m.top-4,crop*1.24,crop,0,0,c.width,c.height);
    };
    face.src=m.id+'.png';
    const row=document.createElement('span'),num=document.createElement('span');
    num.className='index';num.textContent=m.id.slice(0,2);row.append(num,m.name);
    b.append(c,row);
    b.onclick=()=>{if(i!==active||!items.length)select(i)};
    $('rail').append(b);
  }
}
function bind(){
  new ResizeObserver(resize).observe(pair);
  versions.onchange=()=>select(active,true);
  for(const el of frames)el.onclick=()=>setMode(el.dataset.mode);
  for(const el of keyframes)el.onclick=()=>{
    spin(false);v.angle=Number(el.dataset.angle);v.pitch=0;schedule();
  };
  on('ref',()=>{
    $('art').hidden=!$('art').hidden;
    pressed($('ref'),!$('art').hidden);resize();
  });
  on('blind',()=>{
    v.hide=!v.hide;
    if(v.hide){shuffle();$('clip').value='';animate()}
    labels();resize();
  });
  on('swap',()=>{v.reverse=!v.reverse;labels();schedule()});
  $('light').onchange=()=>{
    if($('light').value==='flat'){v.clay=false;pressed($('plain'),false)}
    light();
  };
  on('plain',()=>{
    if($('light').value==='flat'){$('light').value='studio';light()}
    v.clay=!v.clay;pressed($('plain'),v.clay);schedule();
  });
  on('spin',()=>spin(!v.spin));
  on('fit',reset);
  $('clip').onchange=animate;
  on('play',()=>{playing=!playing;last=0;labels();schedule()});
  $('seek').oninput=()=>{
    if(!movie)return;
    playing=false;
    movie.time=Number($('seek').value)*.001*length;
    items[0].mixer.update(0);follow();labels();schedule();
  };
  let grab=null;
  pair.oncontextmenu=e=>e.preventDefault();
  pair.onpointerdown=e=>{
    if(grab)return;
    spin(false);
    pair.setPointerCapture(e.pointerId);
    const {width,height}=pair.querySelector('.pane').getBoundingClientRect();
    grab={id:e.pointerId,x:e.clientX,y:e.clientY,pan:e.shiftKey||e.button===2,units:span(width/height)/height};
  };
  pair.onpointermove=e=>{
    if(!grab||e.pointerId!==grab.id)return;
    const dx=e.clientX-grab.x,dy=e.clientY-grab.y;
    grab.x=e.clientX;grab.y=e.clientY;
    if(grab.pan){v.x-=dx*grab.units;v.y+=dy*grab.units;refit()}
    else{v.angle-=dx*.42;v.pitch=clamp(v.pitch+dy*.32,-78,78)}
    schedule();
  };
  pair.onlostpointercapture=e=>{if(grab?.id===e.pointerId)grab=null};
  pair.ondblclick=reset;
  pair.addEventListener('wheel',e=>{
    e.preventDefault();
    const speed=e.deltaMode===1?.033:e.deltaMode===2?.44:.0011;
    v.zoom=clamp(v.zoom*Math.exp(-e.deltaY*speed),.28,7);resize();
  },{passive:false});
  pair.onkeydown=e=>{
    if(!['ArrowRight','ArrowLeft','ArrowUp','ArrowDown','Home','+','-','='].includes(e.key))return;
    e.preventDefault();spin(false);
    if(e.key==='Home')reset();
    if(e.key==='ArrowRight')v.angle+=10;
    if(e.key==='ArrowLeft')v.angle-=10;
    if(e.key==='ArrowDown')v.pitch=Math.max(v.pitch-10,-78);
    if(e.key==='ArrowUp')v.pitch=Math.min(v.pitch+10,78);
    if(['-','+','='].includes(e.key))v.zoom=clamp(v.zoom*(e.key==='-'?.88:1/.88),.28,7);
    resize();
  };
  canvas.addEventListener('webglcontextlost',()=>message('WebGL paused. Reload to reopen this view.'));
}
try{
  setup();rail();bind();setMode('face');select(0);
}catch(err){message('This review needs WebGL 2 in a recent desktop browser. '+err.message)}
