import * as THREE from 'three';
import { eyesOf } from './portrait.js';
import { faceUV, portraitMaps, WIDTH, HEIGHT } from './portrait-maps.js';

const cache=new WeakMap();
function texture(data,name,srgb=false){
  const canvas=document.createElement('canvas');
  canvas.width=WIDTH;canvas.height=HEIGHT;
  const pixels=new ImageData(new Uint8ClampedArray(data.buffer,data.byteOffset,data.length),WIDTH,HEIGHT);
  canvas.getContext('2d').putImageData(pixels,0,0);
  const t=new THREE.CanvasTexture(canvas);
  t.flipY=false;
  t.name=name;t.channel=1;t.generateMipmaps=true;
  t.minFilter=THREE.LinearMipmapLinearFilter;t.magFilter=THREE.LinearFilter;
  if(srgb)t.colorSpace=THREE.SRGBColorSpace;
  t.needsUpdate=true;
  return t;
}
function dispose(state){
  if(state.atlases)for(const map of Object.values(state.atlases))map.dispose();
  state.atlases=null;
}
export function applyPortraitSkin(geometry,material,d,body){
  const config=body.portrait,enabled=config&&(config.carve||config.age||config.reference&&config.likeness);
  let state=cache.get(material);
  if(!state){
    const {map,normalMap,roughnessMap}=material;
    state={original:{map,normalMap,roughnessMap,metalnessMap:material.metalnessMap},
      normalScale:material.normalScale.clone()};
    cache.set(material,state);
  }
  if(!enabled){
    if(state.atlases){
      Object.assign(material,state.original);material.normalScale.copy(state.normalScale);material.needsUpdate=true;
      dispose(state);state.controls=null;geometry.deleteAttribute('uv1');
    }
    return;
  }
  const {x,y,z,unit}=eyesOf(d,body.positions);
  let attr=geometry.getAttribute('uv1');
  if(!attr){attr=new THREE.BufferAttribute(new Float32Array(d.renderToLogical.length*2),2);geometry.setAttribute('uv1',attr);}
  const P=body.positions;
  for(let j=0;j<d.renderToLogical.length;j++){
    const i=d.renderToLogical[j]*3;
    const uv=faceUV((P[i]-x)/unit,(P[i+1]-y)/unit,(P[i+2]-z)/unit);
    attr.setXY(j,...uv);
  }
  attr.needsUpdate=true;
  // Geometry edits change the sampling coordinates. Rebuild pixel data only
  // for material controls or a new reference, including edits in place.
  const stubble=config.age?Math.max(0,2*body.sliders.gender-1):0;
  const controls=[config.age,config.carve,config.likeness,config.reference?.pigment,config.reference?.format,stubble];
  if(state.atlases&&controls.every((v,i)=>v===state.controls[i]))return;
  const {color,normal,rough}=portraitMaps(config,.72,stubble);
  dispose(state);
  state.atlases={
    map:texture(color,'Portrait pigment',true),
    normalMap:texture(normal,'Portrait relief'),
    roughnessMap:texture(rough,'Portrait roughness')
  };
  // The map is packed in glTF order already (G roughness, B zero metal).
  // Sharing it also keeps the exporter from re-encoding it with canvas UV0.
  Object.assign(material,state.atlases,{metalnessMap:state.atlases.roughnessMap});
  // Derivative tangent frames use the same sign convention as GLTFLoader.
  // The exporter can then share these pixels without flipping a channel.
  const scale=.42+.12*Math.max(config.age||0,config.carve||0);
  material.normalScale.set(scale,-scale);
  state.controls=controls;material.needsUpdate=true;
}
