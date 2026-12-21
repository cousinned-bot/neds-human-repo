// Approximate diffuse visibility with cosine-weighted depth tests in object
// space. The rays see neighbouring forms such as the helix, lips and nostrils.
// No lighting from the reference photograph or a particular camera is baked.
import {abs,clamp,cross,fade,max,min,round,sqrt,unit} from './geom.mjs';
export function visibility(parts,{size=320,directions=44,reach=35}={}){
  if(!(Number.isInteger(size)&&size>3&&size<=4096&&directions>=4&&reach>0))throw Error('Invalid ambient sampling');
  const count=parts.reduce((n,m)=>n+m.p.length,0);
  const f=parts.reduce((n,m)=>n+m.faces.length,0);
  const pos=new Float32Array(count*3),norm=new Float32Array(pos.length),index=new Uint32Array(f);
  const lit=new Float32Array(count),weight=new Float32Array(count);
  const u=new Float32Array(count),v=new Float32Array(count),z=new Float32Array(count);
  const depth=new Float32Array(size*size);
  let off=0,face=0;
  for(const m of parts){
    m.normals();
    for(let i=0;i<m.p.length;i++){
      pos.set(m.p[i],3*(off+i));
      norm.set(m.n[i],3*(off+i));
    }
    for(const j of m.faces)index[face++]=off+j;
    off+=m.p.length;
  }
  for(let sample=0;sample<directions;sample++){
    const a=sample*2.399963229728653,h=(2*sample+1)/directions-1;
    const r=sqrt(1-h*h),D=[r*Math.cos(a),h,r*Math.sin(a)];
    const U=unit(cross(D,[0,1,0])),V=cross(U,D);
    let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity;
    for(let i=0,k=0;i<count;i++,k+=3){
      const x=pos[k],y=pos[k+1],d=pos[k+2];
      u[i]=U[0]*x+U[1]*y+U[2]*d;
      v[i]=V[0]*x+V[1]*y+V[2]*d;
      z[i]=D[0]*x+D[1]*y+D[2]*d;
      x0=min(x0,u[i]);x1=max(x1,u[i]);
      y0=min(y0,v[i]);y1=max(y1,v[i]);
    }
    const scale=(size-4)/max(x1-x0,y1-y0,1e-6);
    for(let i=0;i<count;i++){u[i]=2+(u[i]-x0)*scale;v[i]=2+(v[i]-y0)*scale}
    depth.fill(-Infinity);
    for(let i=0;i<f;i+=3){
      const a=index[i],b=index[i+1],c=index[i+2];
      const A=u[a],B=v[a],s=u[b]-A,t=v[b]-B,p=u[c]-A,q=v[c]-B,d=s*q-p*t;
      if(abs(d)<1e-6)continue;
      const u0=Math.ceil(min(A,u[b],u[c])),u1=Math.floor(max(A,u[b],u[c]));
      const v0=Math.ceil(min(B,v[b],v[c])),v1=Math.floor(max(B,v[b],v[c]));
      const z0=z[a],db=z[b]-z0,dc=z[c]-z0;
      for(let y=v0;y<=v1;y++){
        const Y=y-B;
        for(let x=u0;x<=u1;x++){
          const X=x-A,l=(q*X-p*Y)/d,j=(s*Y-t*X)/d;
          if(l<0||j<0||j+l>1)continue;
          const k=x+y*size;
          depth[k]=max(depth[k],z0+l*db+j*dc);
        }
      }
    }
    for(let i=0,k=0;i<count;i++,k+=3){
      const N=norm[k]*D[0]+norm[k+1]*D[1]+norm[k+2]*D[2];
      if(N<=.025)continue;
      const dz=depth[round(u[i])+size*round(v[i])]-z[i];
      // A depth bias in shadow texels leaves a grazing plane fully visible.
      const bias=(.39+.52/N)/scale;
      const block=dz<=bias?0:fade(bias,bias+1.3/scale,dz)*fade(reach,reach*.48,dz);
      weight[i]+=N;lit[i]+=N*(1-block);
    }
  }
  // Blend only across shared triangle edges. UV seams remain geometrically
  // coincident and the per-vertex result can be used on any atlas layout.
  const out=new Float32Array(count),n=new Uint32Array(count);
  for(let i=0;i<count;i++)lit[i]=weight[i]>0?clamp(lit[i]/weight[i]):1;
  for(let i=0;i<f;i+=3){
    const a=index[i],b=index[i+1],c=index[i+2];
    out[a]+=lit[b]+lit[c];out[b]+=lit[c]+lit[a];out[c]+=lit[a]+lit[b];
    n[a]+=2;n[b]+=2;n[c]+=2;
  }
  for(let i=0;i<count;i++)out[i]=n[i] ? .69*lit[i]+.31*out[i]/n[i] : lit[i];
  off=0;
  return parts.map(m=>{
    const data=out.slice(off,off+m.p.length);
    off+=m.p.length;
    return data;
  });
}
