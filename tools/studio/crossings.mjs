// Intersection length of two triangle meshes. Inputs are indexed xyz metres.
// The topology and the tree are built once. Refit the boxes from each posed
// coordinate array before measuring it. Ignore coplanar contact, point contact
// and shared-edge tangency. A crossing behind an opaque layer is still counted.
const {min,max,sqrt}=Math;

function plane(P,a,b,c,out){
  const x=P[b]-P[a],y=P[b+1]-P[a+1],z=P[b+2]-P[a+2];
  const X=P[c]-P[a],Y=P[c+1]-P[a+1],Z=P[c+2]-P[a+2];
  const i=y*Z-z*Y,j=z*X-x*Z,k=x*Y-y*X;
  const len=sqrt(i*i+j*j+k*k);
  if(len<1e-13)return false;
  out[0]=i/len;out[1]=j/len;out[2]=k/len;
  out[3]=-(i*P[a]+j*P[a+1]+k*P[a+2])/len;
  return true;
}
const dot=(p,a,n)=>p[a]*n[0]+p[a+1]*n[1]+p[a+2]*n[2];
const zero=(x,y,a,b)=>x+(y-x)*a/(a-b);
function interval(p,a,b,c,n,u,out){
  const x=dot(p,a,n)+n[3],y=dot(p,b,n)+n[3],z=dot(p,c,n)+n[3];
  if(min(x,y,z)>=-1e-9||max(x,y,z)<=1e-9)return false;
  // One corner must lie alone on one side of the other triangle's plane.
  const A=dot(p,a,u),B=dot(p,b,u),C=dot(p,c,u);
  let l,h;
  if((x<0)!==(y<0)&&(x<0)!==(z<0)){
    l=zero(A,B,x,y);h=zero(A,C,x,z);
  }else if((y<0)!==(x<0)&&(y<0)!==(z<0)){
    l=zero(B,A,y,x);h=zero(B,C,y,z);
  }else{
    l=zero(C,A,z,x);h=zero(C,B,z,y);
  }
  out[0]=min(l,h);out[1]=max(l,h);
  return true;
}
const left=new Float64Array(4),right=new Float64Array(4),u=new Float64Array(3);
const I=new Float64Array(2),J=new Float64Array(2);
export function overlap(P,a,b,c,Q,d,e,f){
  if(!plane(P,a,b,c,left)||!plane(Q,d,e,f,right))return 0;
  const x=left[1]*right[2]-left[2]*right[1];
  const y=left[2]*right[0]-left[0]*right[2];
  const z=left[0]*right[1]-left[1]*right[0];
  const l=sqrt(x*x+y*y+z*z);
  if(l<1e-10)return 0;
  u[0]=x/l;u[1]=y/l;u[2]=z/l;
  if(!interval(P,a,b,c,right,u,I)||!interval(Q,d,e,f,left,u,J))return 0;
  return max(0,min(I[1],J[1])-max(I[0],J[0]));
}

const stride=6;
function node(lo,hi){
  return {lo,hi,a:null,b:null,x0:0,x1:0,y0:0,y1:0,z0:0,z1:0};
}
function build(F,lo,hi){
  const root=node(lo,hi);
  if(hi-lo<=7)return root;
  let x=Infinity,y=Infinity,z=Infinity,X=-Infinity,Y=-Infinity,Z=-Infinity;
  for(let i=lo;i<hi;i++){
    const t=F[i];
    x=min(x,t[3]);y=min(y,t[4]);z=min(z,t[5]);
    X=max(X,t[3]);Y=max(Y,t[4]);Z=max(Z,t[5]);
  }
  const dim=X-x>Y-y?(X-x>Z-z?3:5):(Y-y>Z-z?4:5);
  const sorted=F.slice(lo,hi).sort((a,b)=>a[dim]-b[dim]);
  for(let i=0;i<sorted.length;i++)F[lo+i]=sorted[i];
  const mid=(lo+hi)>>>1;
  root.a=build(F,lo,mid);root.b=build(F,mid,hi);
  return root;
}
function refit(n,B){
  if(n.a){
    const l=n.a,r=n.b;
    refit(l,B);refit(r,B);
    n.x0=min(l.x0,r.x0);n.x1=max(l.x1,r.x1);
    n.y0=min(l.y0,r.y0);n.y1=max(l.y1,r.y1);
    n.z0=min(l.z0,r.z0);n.z1=max(l.z1,r.z1);
    return;
  }
  n.x0=n.y0=n.z0=Infinity;
  n.x1=n.y1=n.z1=-Infinity;
  for(let i=n.lo*stride;i<n.hi*stride;i+=stride){
    n.x0=min(n.x0,B[i]);n.x1=max(n.x1,B[i+1]);
    n.y0=min(n.y0,B[i+2]);n.y1=max(n.y1,B[i+3]);
    n.z0=min(n.z0,B[i+4]);n.z1=max(n.z1,B[i+5]);
  }
}
export function crossings(rest,indices,keep){
  if(rest.length%3||indices.length%3)throw Error('Triangle layout');
  const F=[];
  for(let i=0;i<indices.length;i+=3){
    const a=indices[i]*3,b=indices[i+1]*3,c=indices[i+2]*3;
    if(min(a,b,c)<0||max(a,b,c)>=rest.length)throw Error('Triangle index');
    const x=rest[a]+rest[b]+rest[c],y=rest[a+1]+rest[b+1]+rest[c+1],z=rest[a+2]+rest[b+2]+rest[c+2];
    if(!keep||keep(x/3,y/3,z/3))F.push([a,b,c,x,y,z]);
  }
  const root=build(F,0,F.length);
  const T=new Uint32Array(F.length*3),B=new Float64Array(F.length*stride);
  for(let i=0;i<F.length;i++){
    T[i*3]=F[i][0];T[i*3+1]=F[i][1];T[i*3+2]=F[i][2];
  }
  const out={root,T,B,count:F.length,P:rest,update};
  function update(P){
    if(P.length!==rest.length)throw Error('Pose layout');
    out.P=P;
    for(let i=0,k=0;i<T.length;i+=3,k+=stride){
      const a=T[i],b=T[i+1],c=T[i+2];
      for(let d=0;d<3;d++){
        const x=P[a+d],y=P[b+d],z=P[c+d];
        B[k+2*d]=min(x,y,z);B[k+2*d+1]=max(x,y,z);
      }
    }
    refit(root,B);
    return out;
  }
  return update(rest);
}

export function crossingMM(L,R){
  if(!L.count||!R.count)return 0;
  const {B:A,T,P}=L,{B,T:U,P:Q}=R;
  let mm=0;
  function scan(a,b){
    if(a.x1<b.x0||a.y1<b.y0||a.z1<b.z0||
       a.x0>b.x1||a.y0>b.y1||a.z0>b.z1)return;
    if(a.a&&(!b.a||a.hi-a.lo>b.hi-b.lo)){
      scan(a.a,b);scan(a.b,b);return;
    }
    if(b.a){scan(a,b.a);scan(a,b.b);return}
    for(let i=a.lo;i<a.hi;i++){
      const j=i*stride,h=i*3;
      for(let r=b.lo;r<b.hi;r++){
        const k=r*stride,t=r*3;
        if(A[j+1]<B[k]||A[j+3]<B[k+2]||A[j+5]<B[k+4]||
           B[k+1]<A[j]||B[k+3]<A[j+2]||B[k+5]<A[j+4])continue;
        mm+=1000*overlap(P,T[h],T[h+1],T[h+2],Q,U[t],U[t+1],U[t+2]);
      }
    }
  }
  scan(L.root,R.root);
  return mm;
}
