// Runs in an offline browser, on freshly imported skinned meshes.
// Report severe edge distortion separately from numerical validity.
// Small triangle edges are excluded from strain rates, never from pose checks.
export async function poseCheck({steps,selection,tile,angles,clay,contact}){
  const {model,animations,renderer,scene,group,T,size,gray}=window.motionStage;
  function verify(test,message){if(!test)throw Error(message)}
  group.scale.setScalar(1);group.position.set(0,0,0);scene.add(group);
  scene.overrideMaterial=clay?gray:null;
  scene.updateMatrixWorld(true);
  const rest=[],v=new T.Vector3(),pairs=new Set();
  let bind=0,vertices=0,weightError=0,edgeCount=0;
  const sq=(P,a,b)=>{const x=P[a]-P[b],y=P[a+1]-P[b+1],z=P[a+2]-P[b+2];return x*x+y*y+z*z};
  model.traverse(mesh=>{
    if(!mesh.isMesh)return;
    verify(mesh.isSkinnedMesh,'Rigid object lacks a bone '+mesh.name);
    mesh.frustumCulled=false;
    const sk=mesh.skeleton;sk.update();
    verify(sk.bones.length===52&&new Set(sk.bones).size===52,'Skeleton');
    const {position,skinWeight,skinIndex,normal}=mesh.geometry.attributes,idx=mesh.geometry.index;
    verify(idx&&normal&&skinIndex.itemSize===4&&skinWeight.itemSize===4,'Layout');
    const A=position.array,from=[],to=[],len=[];
    pairs.clear();
    for(let j=0;j<idx.count;j++){
      const a=idx.array[j],b=idx.array[j%3===2?j-2:j+1];
      verify(a<position.count&&b<position.count,'Index range');
      const key=Math.min(a,b)*position.count+Math.max(a,b);
      if(pairs.has(key))continue;
      pairs.add(key);
      const h=sq(A,a*3,b*3);
      if(h<.004**2)continue;
      from.push(a*3);to.push(b*3);len.push(h);
    }
    for(let i=0;i<position.count;i++){
      let weight=0;
      for(let j=0;j<4;j++){
        const w=skinWeight.getComponent(i,j);
        verify(skinIndex.getComponent(i,j)<52&&w>=0&&w<=1,'Weight bounds');
        weight+=w;
      }
      weightError=Math.max(weightError,Math.abs(weight-1));
      const len=v.fromBufferAttribute(normal,i).length();
      verify(len>.999&&len<1.001,'Non-unit normal '+mesh.name);
      mesh.getVertexPosition(i,v);
      const a=i*3;
      bind=Math.max(bind,Math.hypot(v.x-A[a],v.y-A[a+1],v.z-A[a+2]));
    }
    edgeCount+=from.length;vertices+=position.count;
    rest.push({mesh,sk,A,ids:skinIndex.array,weights:skinWeight.array,scale:skinWeight.normalized?1/65535:1,
      posed:new Float32Array(A.length),start:new Float32Array(A.length),
      a:new Uint32Array(from),b:new Uint32Array(to),len:new Float32Array(len)});
  });
  verify(vertices>1000&&weightError<1e-6&&bind<.00001,'Bind or weights '+bind+' '+weightError);
  const measure=contact?(await import('/contacts.mjs')).monitor(rest,contact):null;
  const mixer=new T.AnimationMixer(model);
  const clips=animations.filter(c=>!selection||selection.includes(c.name));
  verify(clips.length&&(!selection||selection.length===clips.length),'Requested animations unavailable');
  const W=tile,H=Math.round(W*1.26),cols=Math.min(6,clips.length);
  const sheet=document.createElement('canvas');
  const gap=4,rows=Math.ceil(clips.length/cols);
  sheet.width=cols*(W+gap);sheet.height=rows*angles.length*(H+gap+25);
  const ctx=sheet.getContext('2d');
  ctx.fillStyle='#111e25';ctx.fillRect(0,0,sheet.width,sheet.height);
  renderer.setSize(W,H,false);
  function draw(i,name,box){
    const center=box.getCenter(new T.Vector3()),s=box.getSize(new T.Vector3());
    angles.forEach((angle,r)=>{
      const a=angle*Math.PI/180;
      let projected=0;
      const co=Math.cos(a),si=Math.sin(a);
      for(const {posed:P} of rest)for(let j=0;j<P.length;j+=3){
        projected=Math.max(projected,Math.abs((P[j]-center.x)*co-(P[j+2]-center.z)*si));
      }
      const span=Math.max(.50*size.y,s.y,2*projected*H/W)*.54,width=span*W/H;
      const camera=new T.OrthographicCamera(-width,width,span,-span,.01,12);
      camera.position.set(center.x+si*4,center.y,center.z+co*4);camera.lookAt(center);
      renderer.render(scene,camera);
      const x=i%cols*(W+gap),y=(Math.floor(i/cols)+rows*r)*(H+gap+25);
      ctx.drawImage(renderer.domElement,x,y);
      ctx.font='15px Segoe UI';ctx.fillStyle='#efdfcb';
      ctx.fillText(name+'   /   '+angle+'°',x+7,y+H+18);
    });
  }
  const samples=Array.from({length:steps},(_,i)=>i/steps);
  const result=[];
  for(const [i,c] of clips.entries()){
    const action=mixer.clipAction(c);
    action.reset().play();
    let travel=0,high=0,low=0,peak=0,span=0,sampled=0,worst=null;
    const components={},intersectionsMM=measure?[]:undefined;
    const show=Math.round(({down:.83,run:.21,walk:.31,shoot:.37,throw:.4,melee:.56,crouchDown:.7,sitToStand:.34}[c.name]??.46)*(steps-1));
    for(const [frame,t] of samples.entries()){
      action.time=t*c.duration;
      mixer.update(0);scene.updateMatrixWorld(true);
      const box=new T.Box3(),lo=box.min,hi=box.max;
      for(const {mesh,sk,A,posed:P,start,ids,weights,scale,a,b,len} of rest){
        sk.update();
        const M=sk.boneMatrices;
        for(let j=0,k=0;j<A.length;j+=3,k+=4){
          const x=A[j],y=A[j+1],z=A[j+2];
          let X=0,Y=0,Z=0;
          for(let l=k;l<k+4;l++){
            const w=weights[l]*scale;
            if(!w)continue;
            const h=ids[l]*16;
            X+=w*(M[h]*x+M[h+4]*y+M[h+8]*z+M[h+12]);
            Y+=w*(M[h+1]*x+M[h+5]*y+M[h+9]*z+M[h+13]);
            Z+=w*(M[h+2]*x+M[h+6]*y+M[h+10]*z+M[h+14]);
          }
          P[j]=X;P[j+1]=Y;P[j+2]=Z;
          if(!Number.isFinite(X+Y+Z))throw Error('Invalid vertex '+mesh.name);
          lo.x=Math.min(lo.x,X);lo.y=Math.min(lo.y,Y);lo.z=Math.min(lo.z,Z);
          hi.x=Math.max(hi.x,X);hi.y=Math.max(hi.y,Y);hi.z=Math.max(hi.z,Z);
          if(frame){
            const dx=start[j]-X,dy=start[j+1]-Y,dz=start[j+2]-Z;
            travel=Math.max(travel,dx*dx+dy*dy+dz*dz);
          }
        }
        if(!frame)start.set(P);
        const j=(frame*227+127)%(A.length/3);
        mesh.getVertexPosition(j,v);
        verify(Math.hypot(v.x-P[j*3],v.y-P[j*3+1],v.z-P[j*3+2])<.000004,'Skin evaluation disagrees with Three');
        let stretch=0,compress=0;
        for(let e=0;e<len.length;e++){
          const ratio=sq(P,a[e],b[e])/len[e];
          if(ratio>4)stretch++;
          if(ratio<.25)compress++;
          if(ratio>peak){peak=ratio;worst={mesh:mesh.name,t,edge:[a[e]/3,b[e]/3],mm:Math.sqrt(len[e])*1000}}
        }
        if(stretch+compress){
          const row=components[mesh.name]??={high:0,low:0};
          row.high+=stretch;row.low+=compress;
        }
        high+=stretch;low+=compress;sampled+=len.length;
      }
      if(measure)intersectionsMM.push(measure());
      span=Math.max(span,box.getSize(v).length());
      if(frame===show)draw(i,c.name,box);
    }
    action.stop();
    verify(travel>1e-9&&Number.isFinite(span)&&span<3.8*size.y,'Static or invalid '+c.name+' '+travel+' '+span);
    result.push({name:c.name,duration:c.duration,travel:Math.sqrt(travel),span,
      maxStretch:Math.sqrt(peak),worst,high,low,sampled,shown:samples[show],components,intersectionsMM});
  }
  scene.remove(group);
  return {vertices,weightError,bind,edgeCount,steps,angles,result,jpeg:sheet.toDataURL('image/jpeg',.95).split(',')[1]};
}
