// A dyed asymmetric fringe on top of a close-cut foundation. Profiles are
// expressed in the portrait's eye frame so their roots follow face scaling.
import {abs,add,at,clamp,cos,cross,fade,hypot,lerp,max,min,mix,PI,sin,spline,
  Surface,surface,tau,tone,tube,ellipsoid,scale,sub,unit,gauss} from './geom.mjs';

import {lock} from './locks.mjs';

export function undercut(g){
  const {ctx,cx,eye,half,cz,head,hair,color,base,rand,outward,tip,clump}=g;
  const fine=new Surface(ctx,'Shaved sides','hair');
  for(let i=0;i<450;i++){
    const a=-PI+tau*rand(),v=.34+.59*rand(),am=.15*rand();
    const path=t=>base(a+Math.sign(a)*t*am,v-t*.16,sin(PI*t)*1.66);
    const width=.29+.41*rand(),shade=tone(color,.78+.97*rand());
    tube(fine,path,t=>tip(t,width),shade,head,4,5);
  }
  // The first few sections curl forward and fall over the brow. The
  // remainder follow the whorl over the crown and down toward the nape.
  // A common root rail keeps the dark-to-dyed transition on the scalp.
  const guides=[
    [[22,72,45],[20,61,64],[5,52,75],[-4,61,81],[-13,85,87],[-34,102,84],[-47,136,73]],
    [[34,71,40],[32,51,62],[12,38,78],[-11,51,84],[-23,75,90],[-46,94,83],[-59,147,65]],
    [[43,65,33],[42,37,52],[18,28,68],[-13,40,84],[-38,71,81],[-64,91,72],[-74,135,61]],
    [[46,60,19],[37,33,27],[11,20,37],[-19,38,53],[-56,52,61],[-75,87,55],[-98,117,41]],
    [[47,54,-5],[38,32,0],[11,17,7],[-35,32,14],[-65,52,23],[-83,83,31],[-94,108,41]],
    [[43,55,-28],[37,32,-29],[12,20,-31],[-30,27,-19],[-69,40,-12],[-84,67,-4],[-80,104,0]],
    [[42,63,-48],[38,34,-48],[12,24,-58],[-22,22,-54],[-49,46,-56],[-70,62,-43],[-70,98,-42]],
    [[38,70,-60],[35,46,-71],[21,32,-80],[-11,30,-87],[-40,51,-83],[-61,76,-72],[-56,103,-53]],
    [[29,77,-72],[31,62,-80],[23,45,-89],[-5,48,-92],[-24,69,-101],[-31,91,-101],[-35,117,-84]],
    [[20,76,-78],[17,59,-91],[4,56,-93],[-4,61,-98],[-14,72,-101],[-16,102,-106],[-9,120,-99]]
  ];
  const dye=hair.dye??[143,67,88],vol=hair.volume??0,len=hair.length??0;
  const num=104;
  for(let i=0;i<num;i++){
    const r=(i+.6*rand())/num,u=r*(guides.length-1);
    const k=Math.floor(u),phase=rand()*tau,h=rand(),e=rand()-.46;
    const tail=e*29+28*len-5*fade(.1,.65,r),gap=(rand()-.45)*18-2*fade(.1,.53,r);
    const points=guides[k].map((v,j)=>{
      const a=j/6,vary=fade(.19,1,a);
      const q=lerp(v,guides[k+1][j],u-k);
      q[0]+=4.1*sin(phase+a*5)+gap*vary;
      q[1]+=3.21*cos(phase+7*a)+tail*vary-(vol*14+h*2.8)*sin(PI*a)+7.2*sin(PI*a);
      q[2]+=4.28*sin(phase*.95+7*a)+vary*(h-.48)*13;
      return [cx+q[0]*half/67,eye+q[1]-124,cz+q[2]*half/67];
    });
    const path=t=>{
      const q=spline(points,t);
      q[1]+=sin(PI*t)*3.26*sin(10*t+phase);
      q[0]+=(6.33*sin(12.36*t+2.631*r+phase*.48)+4.27*cos(15.2*t+phase))*t*t;
      return q;
    };
    const tint=tone(dye,(.632+rand()*.37)*(1-.29*r**4));
    const radius=(.83+.57*h)*5.53;
    const swell=t=>(.64+.36*fade(0,.19,t))*tip(t,1,.5+e*.23);
    const shade=t=>tone(lerp(color,tint,fade(.049+e*.063,.414+e*.23,t)),
      .96+.07*cos(10*t+phase)+.13*sin(t*PI));
    lock(g.locks,path,t=>.078+radius*swell(t),t=>.057+radius*.847*swell(t),
      shade,head,outward,{m:26,n:9});
    for(let j=0;j<2;j++){
      const a=rand()*tau,v=rand(),twist=rand()*3.2+1;
      const width=.24+.42*rand();
      const strand=t=>{
        const q=path(t),N=outward(t,q);
        const T=unit(sub(path(min(1,t+.005)),path(max(0,t-.005))));
        const D=unit(cross(T,N));
        const r=radius*swell(t);
        const free=sin(PI*t)*(v*6.7+.6);
        return add(q,add(scale(N,r*.87+free+.68*sin(11*t+a)),
          scale(D,(r+2*free)*cos(a+twist*t)+2.2*t*sin(7*t+a))));
      };
      tube(fine,strand,t=>tip(t,width),t=>tone(shade(t),1+.3*v),head,4,23);
    }
  }
}
