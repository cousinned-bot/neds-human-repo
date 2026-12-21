import { FEATURES, PIN_LABELS, adjustPins, range, eyesOf } from './portrait.js';
import { BEARD_STYLES, BEARD_DEFAULTS } from './beard.js';
import { HAIR_STYLES } from './hair.js';
import {photoUI} from './photo-ui.js';

export function portraitUI(app){
  const $=id=>document.getElementById(id);
  const controls=[];
  function slider(id,title,min,max,read,apply,parent='portrait-controls'){
    const row=document.createElement('div');
    row.className='row';
    row.innerHTML='<label><span>'+title+'</span><output></output></label><input type="range" step="0.01">';
    const input=row.querySelector('input'),value=row.querySelector('output');
    input.id=id;input.min=min;input.max=max;row.querySelector('label').htmlFor=id;
    const sync=state=>{const v=read(state);input.value=v??0;value.textContent=v===undefined?'—':Math.round(v*100)+'%';input.disabled=v===undefined;};
    input.oninput=()=>{value.textContent=Math.round(Number(input.value)*100)+'%';};
    input.onchange=()=>apply(Number(input.value));
    controls.push(sync);$(parent).append(row);
  }
  for(const [key,title] of Object.entries(FEATURES)){
    slider('face-'+key,title,...range(key),s=>key==='likeness'&&!s.portrait?.reference?undefined:(s.portrait?.[key]??0),v=>app.setPortrait({[key]:v}));
  }
  const pins=document.createElement('div');
  pins.id='portrait-pins';
  pins.innerHTML='<h2>Landmark pins</h2>'+
    '<div class="sub">Pin the current shape before sculpting. Set a pin to 0% to release it. Body sliders still change proportions.</div>'+
    '<button type="button" id="pin-all">Pin all</button><button type="button" id="release-pins">Release all</button>';
  $('portrait-label').after(pins);
  const changePins=changes=>app.setPortrait(adjustPins(app.state.portrait,changes));
  for(const [key,title] of Object.entries(PIN_LABELS)){
    slider('pin-'+key,title,0,1,s=>s.portrait?.pins?.[key]??0,v=>changePins({[key]:v}),pins.id);
  }
  $('pin-all').onclick=()=>changePins(Object.fromEntries(Object.keys(PIN_LABELS).map(k=>[k,1])));
  $('release-pins').onclick=()=>app.setPortrait({pins:{},pinRest:{}});
  controls.push(state=>{ $('release-pins').disabled=!state.portrait?.pins; });
  for(const name of ['none',...HAIR_STYLES]){
    const label=name==='none'?'Bald':name.replaceAll('-',' ').replace(/^./,x=>x.toUpperCase());
    $('hair-style').add(new Option(label,name));
  }
  $('hair-style').onchange=e=>app.setHair(e.target.value==='none'?null:{style:e.target.value});
  $('hair-color').onchange=e=>app.setHair({color:e.target.value});
  $('skin-color').onchange=e=>app.setSkin({color:e.target.value});
  $('eye-color').onchange=e=>app.setEyes({color:e.target.value});
  slider('hair-length','Hair length',0,1,s=>s.hair?.length,v=>app.setHair({length:v}),'groom');
  slider('hair-volume','Hair volume',0,1,s=>s.hair?.volume,v=>app.setHair({volume:v}),'groom');
  slider('skin-roughness','Skin roughness',.35,.98,s=>s.skin.roughness,v=>app.setSkin({roughness:v}),'groom');
  for(const style of ['none',...BEARD_STYLES]){
    $('beard-style').add(new Option(style==='none'?'Clean shaven':style[0].toUpperCase()+style.slice(1),style));
  }
  $('beard-style').onchange=e=>app.setBeard(e.target.value==='none'?null:{style:e.target.value});
  $('beard-color').onchange=e=>app.setBeard({color:e.target.value});
  slider('beard-length','Length',0,1,s=>s.beard?.length,v=>app.setBeard({length:v}),'beard-controls');
  slider('beard-gray','Silver',0,1,s=>s.beard?.gray,v=>app.setBeard({gray:v}),'beard-controls');
  $('portrait-reset').onclick=()=>app.setPortrait(null);
  $('portrait-file').onchange=async e=>{
    const f=e.target.files[0];if(!f)return;
    try{
      if(f.size>500000)throw Error('Choose a .portrait.json file from fit-portrait.mjs.');
      app.setPortrait({reference:JSON.parse(await f.text()),likeness:1});
      await app.whenIdle();focus();
    }catch(error){$('portrait-label').textContent=error.message;}
    e.target.value='';
  };
  function focus(){
    app.setRestPose();$('play').textContent='Play';
    const {y,unit}=eyesOf(app.data,app.body.positions);
    app.setView('front',Math.max(.52,.625*unit*1000),y);
  }
  photoUI(app,focus);
  $('photo-load').onclick=()=>$('photo-file').click();
  $('focus-head').onclick=focus;
  $('focus-all').onclick=()=>app.setView('threeQuarter');
  $('portrait-study').onclick=()=>{
    app.setPortrait({brow:.24,hollow:.32,cheek:.26,bridge:.32,chin:.26,taper:.46,age:.76,carve:.84});
    app.setHair({style:'swept-back',color:'#372b26',volume:.62,length:.56});
    app.setSkin({color:'#b88975',roughness:.63});app.setEyes({color:'#8ccac5'});
    focus();
  };
  return state=>{
    for(const sync of controls)sync(state);
    $('beard-style').value=state.beard?.style??'none';
    $('beard-color').disabled=!state.beard;
    $('beard-color').value=state.beard?.color??BEARD_DEFAULTS.color;
    $('hair-style').value=state.hair?.style??'none';
    $('hair-color').disabled=!state.hair;
    $('hair-color').value=state.hair?.color??'#322922';
    $('skin-color').value=state.skin.color;
    $('eye-color').value=state.eyes.color;
    $('portrait-label').textContent=state.portrait?.reference?.id??'No reference loaded';
  };
}
