// Shared, dependency-free Mesh2Hair v3 reader for the editor and CLI.
const axes={
  threeYUpNormalized:(x,y,z)=>[x,y,z],
  ue5MetaHumanCentimeters:(x,y,z)=>[-y,z,x],
  blenderZUpMeters:(x,y,z)=>[x,z,-y]
};
export const finite=x=>Number.isFinite(x)&&Math.abs(x)<1e7;
const vector=v=>Array.isArray(v)&&v.length===3&&v.every(finite);
export const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
export const zones=['Scalp','Moustache','Beard','Stubble','Eyebrows'];
export const quality={Crowd:[144,4],Standard:[480,7],Close:[1200,10]};
export function readGroom(doc,level='Standard'){
  if(doc?.format!=='mesh2hair.curves.v3'||!Object.hasOwn(axes,doc.coordinateSpace)||!Object.hasOwn(quality,level))
    throw Error('Choose Mesh2Hair v3 JSON in Three.js, Unreal or Blender coordinates.');
  const [max,steps]=quality[level],scale=doc.unitScaleToMeters;
  const frame=doc.exportTransform?.targetImportFrame??doc.exportTransform?.sourceImportFrame;
  const xyz=doc.coordinateSpace==='ue5MetaHumanCentimeters'&&frame==='ue5InterchangeXZY'
    ?(x,y,z)=>[x,z,y]:axes[doc.coordinateSpace];
  if(!finite(scale)||scale<=0||!Array.isArray(doc.strands)||doc.strands.length>250000)throw Error('Invalid curve count or scale.');
  const groups=zones.map(()=>[]);let guides=0,points=0;
  for(const s of doc.strands){
    const k=s?.groom_group_id,p=s?.points;
    if(!Number.isInteger(k)||!groups[k]||![0,1].includes(s.groom_guide)||!Array.isArray(p)||
      p.length<6||p.length%3||p.length>3072||!p.every(finite)||!vector(s.rootColorLinear)||
      !finite(s.groom_width)||s.groom_width<=0)throw Error('Invalid strand data.');
    points+=p.length/3;
    if(points>4000000)throw Error('Split the groom by group before importing.');
    if(s.groom_guide===1){guides++;continue;}
    groups[k].push(s);
  }
  const visible=doc.strands.length-guides;
  if(!visible)throw Error('Export render strands as well as simulation guides.');
  const counts=groups.map(q=>q.length?1:0);
  for(let i=counts.reduce((a,b)=>a+b,0);i<Math.min(visible,max);i++){
    let best=-1,value=0;
    for(let k=0;k<groups.length;k++){
      const g=groups[k],score=Math.sqrt(g.length)/(1+counts[k]);
      if(counts[k]<g.length&&score>value){value=score;best=k;}
    }
    counts[best]++;
  }
  const curves=[];
  groups.forEach((g,k)=>{
    for(let i=0;i<counts[k];i++){
      const s=g[Math.floor((i+.5)*g.length/counts[k])],p=s.points;
      const n=Math.min(steps,p.length/3-1),path=[];
      for(let j=0;j<=n;j++){
        const t=j*(p.length/3-1)/n,a=Math.floor(t),b=Math.min(a+1,p.length/3-1);
        const v=xyz(...[0,1,2].map(l=>(p[3*a+l]+(p[3*b+l]-p[3*a+l])*(t-a))*scale));
        if(!vector(v))throw Error('Out-of-range groom coordinates.');
        path.push(v);
      }
      curves.push({k,path,rgb:s.rootColorLinear.map(v=>clamp(v,0,1)),width:s.groom_width*scale});
    }
  });
  return {curves,guides,visible,counts,level,steps};
}
