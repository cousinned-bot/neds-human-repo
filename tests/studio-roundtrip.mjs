// Smoke test the editor UI, JSON and actual glTF skin. Optional output is a
// new directory containing matched full-resolution browser renders.
import assert from 'node:assert/strict';
import {openEditor} from './harness.mjs';
import {STUDIO_STYLES} from '../src/studio/editor.mjs';
import {fresh} from '../tools/studio/files.mjs';

const out=process.argv[2]?fresh(process.argv[2]):null;
const {page,close,errors}=await openEditor({width:1080,height:696});
try{
  const rows=await page.evaluate(async({styles,capture})=>{
    const T=await import('three');
    const {GLTFLoader}=await import('three/addons/loaders/GLTFLoader.js');
    const app=window.cc;
    app.renderer.setAnimationLoop(null);
    app.setPlaying(false);
    await app.whenIdle();
    const result=[],select=document.getElementById('hair-style');
    if(!styles.every(k=>[...select.options].some(o=>o.value===k)))throw Error('Style missing');
    const field=(id,value)=>{
      const picker=document.getElementById(id);
      picker.value=String(value);picker.dispatchEvent(new Event('change'));
    };
    app.setHair(null);
    app.setSliders({gender:.14,height:.37,shoulders:.24,jawWidth:-.52,eyeSpacing:.46});
    app.setClips(['walk','run'],'walk');
    for(const [i,style] of styles.entries()){
      if(i===2)app.setSliders({gender:.97,height:-.15,shoulders:-.05,jawWidth:.51,eyeSpacing:-.12});
      if(i===4)app.setSliders({gender:.42,height:.03,shoulders:.1,jawWidth:-.05,eyeSpacing:.23});
      const facial=['none','stubble','moustache','trimmed','full','long','none'][i];
      field('beard-style',facial);
      const visible=facial!=='none';
      if(visible){
        field('beard-gray',.42);field('beard-length',.71);field('beard-color','#624c3b');
      }
      if(visible===document.getElementById('beard-length').disabled)throw Error('Beard input state');
      const face={eyeOpen:i<3?.63:-.35,eyeTilt:i<3?-.16:.46,noseTip:.42,noseFlare:i<2?-.41:.68,lipSpan:.65,jawAngle:i<2?-.31:.57};
      for(const [key,val] of Object.entries(face)){
        const field=document.getElementById('face-'+key);
        field.value=String(val);field.dispatchEvent(new Event('change'));
      }
      select.value=style;select.dispatchEvent(new Event('change'));
      app.setHair({color:['#592717','#a7987e','#241711','#261a19','#ac235f','#a39c98','#67534a'][i]});
      await app.whenIdle();
      const doc=app.toJSON();
      app.setBeard(null);app.setHair(null);app.setPortrait(null);
      await app.loadJSON(JSON.parse(JSON.stringify(doc)));
      await app.whenIdle();
      const updated=app.toJSON(),hair=app.hair;
      if(updated.hair.style!==style||!hair||hair.params.style!==style||
        Object.entries(face).some(([k,v])=>updated.body.portrait[k]!==v))throw Error('round trip failed on '+style);
      const b=updated.beard;
      if(visible?b?.style!==facial||b.gray!==.42||b.length!==.71||b.color!=='#624c3b':!!b)
        throw Error('Facial hair round trip failed on '+style);
      app.setRestPose();
      const picture=[];
      if(capture){
        const {mx,my,mz,headDepth}=hair._meta;
        const canvas=document.createElement('canvas');
        canvas.width=canvas.height=466;
        const ctx=canvas.getContext('2d');
        for(const yaw of [.32,1.72]){
          const z=mz-.45*headDepth;
          app.camera.position.set(mx+Math.sin(yaw)*.64,my+.034,z+Math.cos(yaw)*.64);
          app.camera.lookAt(mx,my,z);
          app.renderer.render(app.scene,app.camera);
          const src=app.renderer.domElement,size=Math.min(src.width,src.height);
          ctx.drawImage(src,(src.width-size)/2,(src.height-size)/2,size,size,0,0,466,466);
          picture.push(canvas.toDataURL('image/png').split(',')[1]);
        }
      }
      const glb=await app.exportGLB(),loaded=await new GLTFLoader().parseAsync(glb,'');
      const mesh=loaded.scene.getObjectByName('Hair');
      if(!mesh?.isSkinnedMesh)throw Error('Missing hair skin on '+style);
      const sourceSkin=app.skinMaterial;
      let seenSkin=false;
      loaded.scene.traverse(o=>{
        if(!o.material)return;
        for(const mat of [o.material].flat())if(mat.name===sourceSkin.name){
          seenSkin=true;
          for(const k of ['r','g','b']){
            const source=sourceSkin.sheenColor[k]*sourceSkin.sheen;
            if(Math.abs(source-mat.sheenColor[k]*mat.sheen)>1e-5)
              throw Error('Skin sheen changed on export');
          }
        }
      });
      if(!seenSkin)throw Error('Lost skin on export');
      const jaw=loaded.scene.getObjectByName('Beard');
      if(!!jaw!==visible)throw Error('Facial hair visibility changed in export');
      if(visible&&(!jaw.isSkinnedMesh||jaw.material.alphaTest<.1||!jaw.material.map||
          jaw.geometry.attributes.color.itemSize!==4||!jaw.material.vertexColors||
          jaw.geometry.attributes.position.count!==app.beard.stats.vertices))
        throw Error('Facial hair material, skin or topology lost');
      const m=mesh.geometry.attributes;
      if(m.position.count!==hair.stats.vertices)throw Error('Incomplete export');
      const joint=mesh.skeleton.bones.findIndex(b=>b.name==='mixamorigHead');
      const head=mesh.skeleton.bones[joint];
      for(let j=0;j<m.position.count;j++)
        if(m.skinIndex.getX(j)!==joint||m.skinWeight.getX(j)!==1)throw Error('Lost head weights');
      const mix=new T.AnimationMixer(loaded.scene),clip=loaded.animations.find(c=>c.name==='run');
      mix.clipAction(clip).play();
      let drift=0,travel=0,start,jawStart,jawTravel=0;
      for(const fraction of [0,.145,.452,.753]){
        mix.setTime(clip.duration*fraction);
        loaded.scene.updateMatrixWorld(true);
        mesh.skeleton.update();
        if(jaw){
          jaw.skeleton.update();
          const v=jaw.getVertexPosition(50,new T.Vector3()).applyMatrix4(jaw.matrixWorld);
          if(!v.toArray().every(Number.isFinite))throw Error('Invalid animated beard');
          if(!jawStart)jawStart=v;
          jawTravel=Math.max(jawTravel,jawStart.distanceTo(v));
        }
        const v=mesh.getVertexPosition(50,new T.Vector3()).applyMatrix4(mesh.matrixWorld);
        const local=head.worldToLocal(v.clone());
        if(!start)start={local,v};
        drift=Math.max(drift,local.distanceTo(start.local));
        travel=Math.max(travel,v.distanceTo(start.v));
      }
      if(jaw&&jawTravel<.01)throw Error('Rigid facial hair stayed behind');
      loaded.scene.traverse(o=>{
        o.geometry?.dispose();
        for(const mat of [o.material].flat())if(mat){for(const tex of Object.values(mat))if(tex?.isTexture)tex.dispose();mat.dispose()}
      });
      result.push({style,facial,jawTravel,drift,travel,bytes:glb.byteLength,picture});
    }
    return result;
  },{styles:STUDIO_STYLES,capture:!!out});
  assert.deepEqual(errors,[]);
  for(const {style,facial,jawTravel,drift,travel,bytes,picture} of rows){
    assert(drift<2e-6&&travel>.01&&bytes>1e6,JSON.stringify({drift,travel,bytes}));
    if(out)picture.forEach((data,i)=>out(style+'-'+i+'.png',Buffer.from(data,'base64')));
    console.log('PASS',style,facial,jawTravel.toFixed(3),bytes,'bytes, travel',travel.toFixed(3),'m, drift',drift.toExponential(2),'m');
  }
}finally{await close()}
