import {abs,add,at,atan2,clamp,cos,fade,hypot,lerp,max,min,mix,PI,rng,sin,solid,spline,
  Surface,surface,tau,tone,tube,ellipsoid,scale,sub,unit,gauss} from './geom.mjs';

export function knot(g){
  const {cx,eye,half,base,head,rand,color,clump,fine,tip}=g;
  // Gather the rear hair into a narrow stem on the skull. A ring of
  // looped locks folds over it and turns back into the central tuck.
  // Size and drop below the eye line, both in half widths of the face.
  const [size,drop]=g.ctx.profile.hair.knot??[.632,-.144];
  const R=half*size;
  const z=base(PI,clamp(.692+(drop+.144)*.36,.4,.93),0)[2]-R*.28;
  const center=[cx,eye+drop*half,z];
  const shell=new Surface(g.ctx,'Chignon','hair');
  ellipsoid(shell,center,[.763*R,.847*R,.391*R],tone(color,.638),head,44,24);
  function loop(u,t,h){
    const beta=PI*(-.725+1.744*t),theta=u+1.27*t+.195*sin(PI*t)+.067*sin(5*u+.3);
    const wave=cos(8*u+.82*sin(6*u)+1.32*t);
    const band=sin(3*u+sin(t*3))+.71*cos(5*u-1.7*t);
    const r=R*(.536+.062*band+.046*wave)+h;
    const d=R*(.53+.039*band)+r*cos(beta);
    const a=theta+.038*sin(7*theta+beta);
    return add(center,[d*cos(a),1.048*d*sin(a)-.069*R*cos(a+1),
      -.963*r*sin(beta)+R*(.033*band-.066*wave)*sin(PI*t)]);
  }
  surface(shell,176,38,(u,v)=>{
    const a=tau*u,q=loop(a,v,0);
    const d=.836-.172*cos(8*a+.3)+.081*cos(56*a+v)+.119*sin(21*a);
    return {p:q,w:head,color:tone(color,d*(.92-.41*fade(.79,1,v)))};
  },{seam:true,flip:true});
  for(let i=0;i<39;i++){
    const a=tau*(i+.18*rand())/39,phase=6*rand(),lift=1.73+3.6*rand();
    const path=t=>loop(a+.018*sin(8*t+phase),t,-3.18+lift*sin(PI*t));
    const normal=(t,q)=>unit(sub(loop(a,t,1),loop(a,t,0)));
    clump(path,4.1+rand()*2.7,2.19+rand()*1.3,tone(color,.91+rand()*.52),
      {angle:normal,m:20,point:.74,tipShade:.32});
    for(let j=0;j<2;j++){
      const u=a+.067*rand(),L=lift+rand()*5,shift=rand()*2;
      const strand=t=>loop(u+.015*cos(6*t+shift),t,-1.9+L*sin(PI*t)+.71*sin(11*t+shift));
      tube(fine,strand,t=>tip(t,.231,.71),tone(color,.86+rand()*.49),head,4,18);
    }
  }
  // Brush the hair up behind each ear. Let fine strands break up the
  // contour of the fold at the nape, clear of the equipment collar.
  for(const s of [-1,1]){
    const roots=[base(s*1.936,.798,1),base(s*2.213,.92,1.5),
      base(s*2.54,.927,1.06),base(s*2.882,.946,1.23),base(PI,.97,1.77)];
    for(let i=0;i<29;i++){
      const t=(i+rand()*.4)/29,h=rand(),angle=1.871+t*1.26;
      const pos=spline(roots,t),q=base(s*angle,.763,7);
      const line=[pos,add(pos,[s*2,-6.48,-4.06-4*t]),
        [q[0]+s*1.6,mix(pos[1],center[1],.271),mix(q[2],z,.29+.39*t)-4.32*h],
        [cx+s*R*(1-t)*.83,center[1]+R*.5,z+.68*R],center];
      clump(t=>spline(line,t),4.68+1.64*h,2.31+1.61*h,tone(color,.79+.43*rand()),
        {m:14,n:6,point:.76});
    }
  }
}
// A jaw-length bob. Build whole meridians from the part to the nape.
// The two-dimensional spline lets both the tangents and the depth of
// the strands change continuously as they pass the ear. Root height,
// front/back depth and wrapping over the skull come from the actual cap.
export function bob(g){
  const {p,ctx,cx,eye,cz,head,rand,color,base,clump,hair}=g;
  const chin=p.face[5],cap=hair.span,fall=chin-eye;
  const inner=new Surface(ctx,'Bob underlayer','hair');
  for(const s of [-1,1]){
    const b=(a,v,h=0)=>base(s*a,v,h);
    const end=(r,h,d)=>[cx+s*cap*r,eye+h*fall,cz+d*cap];
    const root=(a,t)=>{const q=b(a,t,-1.9);q[0]=cx+s*(.68+sin(7*t)*.31);q[1]-=3.84*fade(1,.748,t);q[2]+=6.76*fade(.32,.85,t);return q};
    // Meridians run from the bright front band, through the parietal
    // ridge to the centre back. The cut turns under the jawline.
    const grid=[
      [root(0,.985),b(.268,.882,6.34),b(.575,.841,7.82),b(.903,.806,7.12),
        b(1.24,.787,6.7),end(.967,-.204,.063),end(1.011,.095,-.179),end(1.068,.394,-.241),
        end(.987,.646,-.16),end(.766,.817,-.117),end(.402,.888,-.189)],
      [root(0,.81),b(.33,.654,5.4),b(.65,.632,7.3),b(1.02,.665,6.5),
        b(1.31,.698,6.5),end(.989,-.254,-.021),end(1.036,.026,-.236),end(1.087,.35,-.303),
        end(1.039,.623,-.195),end(.834,.852,-.146),end(.447,.947,-.168)],
      [root(0,.575),b(.482,.517,3.4),b(.891,.502,5.6),b(1.278,.55,5.2),
        b(1.505,.601,5.7),end(.989,-.298,-.154),end(1.038,.002,-.308),end(1.063,.345,-.332),
        end(1.011,.647,-.287),end(.84,.876,-.246),end(.457,.999,-.201)],
      [root(0,.317),b(.83,.322,2),b(1.224,.398,5.2),b(1.57,.465,4.81),
        b(1.75,.497,5),end(.937,-.326,-.428),end(.984,-.008,-.549),end(.981,.336,-.566),
        end(.914,.647,-.538),end(.763,.87,-.474),end(.463,1.036,-.394)],
      [root(0,.038),b(1.54,.174,1.8),b(1.747,.289,3.8),b(1.907,.379,4),
        b(2.038,.465,4.8),end(.845,-.33,-.676),end(.889,-.03,-.797),end(.878,.306,-.82),
        end(.772,.612,-.759),end(.615,.838,-.663),end(.387,1.024,-.597)],
      [root(PI,.125),b(2.39,.174,1.4),b(2.246,.254,3.6),b(2.239,.35,4.3),
        b(2.301,.432,5.3),end(.673,-.324,-.917),end(.701,-.027,-1.007),end(.68,.289,-1.054),
        end(.581,.588,-.971),end(.449,.838,-.809),end(.304,1.005,-.695)],
      [root(PI,.234),b(2.774,.241,1.47),b(2.68,.286,3.1),b(2.617,.354,4.3),
        b(2.621,.432,5.27),end(.456,-.329,-1.119),end(.483,-.033,-1.239),end(.474,.271,-1.229),
        end(.39,.574,-1.086),end(.309,.838,-.942),end(.201,1.001,-.828)],
      [root(PI,.291),b(2.958,.297,1.3),b(2.897,.326,3.1),b(2.88,.377,4.15),
        b(2.867,.444,5),end(.231,-.332,-1.211),end(.242,-.04,-1.312),end(.234,.281,-1.309),
        end(.194,.591,-1.159),end(.146,.846,-.984),end(.111,.988,-.908)],
      [root(PI,.331),b(PI,.344,1.54),b(PI,.367,3.1),b(PI,.404,4.8),
        b(PI,.469,4.97),end(0,-.331,-1.246),end(0,-.04,-1.371),end(0,.279,-1.365),
        end(0,.604,-1.218),end(0,.859,-1.023),end(0,.978,-.907)]
    ];
    const columns=grid[0].map((_,i)=>grid.map(r=>r[i]));
    const guide=k=>{
      const line=columns.map(row=>spline(row,k));
      return t=>spline(line,t);
    };
    const axis=(t,q)=>unit([q[0]-cx,min(q[1]-eye,0),q[2]-cz+2]);
    const tracks=Array.from({length:67},(_,i)=>guide(i/66));
    surface(inner,66,40,(u,v,i,j)=>{
      const q=tracks[j](v);
      const back=.539+.074*sin(62*u+4*v)-.319*fade(.52,.96,v);
      return {p:add(q,scale(axis(v,q),-2.4)),w:head,color:tone(color,back)};
    },{flip:s<0});
    // Curl the lining underneath the tips, closing the crescent visible
    // below the ear. It shares the last row around the full perimeter.
    surface(inner,66,24,(u,v,i,j)=>{
      const t=1-.61*v,q=tracks[j](t);
      const inner=lerp(q,[cx,eye+.568*fall,cz-29],.637*sin(PI*v));
      return {p:add(inner,scale(axis(t,q),-2.4)),w:head,color:tone(color,.352+.078*v)};
    },{flip:s>0});
    // The inward turn still has thickness at the nape. Introduce a
    // short fan behind, clear of the helix even on a narrow head.
    ellipsoid(inner,end(.635,.386,-.58),[cap*.273,fall*.477,cap*.415],
      tone(color,.228),head,31,22);
    for(let i=0;i<32;i++){
      const k=i/31,phi=rand()*5,d=-.228-.227*k;
      const fan=[end(.719-.11*k,-.276,d),end(.897-.131*k,.091,d-.055),
        end(.953-.171*k,.409,d-.056),end(.837-.161*k,.635-.193*k,d+.074),
        end(.615-.175*k,.754-.214*k,d+.081),end(.364,.835-.244*k,d)];
      const path=t=>{
        const q=spline(fan,t);
        q[1]+=1.94*sin(13*t+phi);
        return q;
      };
      clump(path,4.61,3.87,tone(color,.423+.224*rand()),{n:7,m:20,fly:1,point:.721});
    }
    for(let i=0;i<68;i++){
      const k=(i+.45*rand())/67.51,phase=rand()*tau,hue=rand(),end=.943+.055*rand();
      const lift=rand()*3.12-1.03,pts=guide(k);
      const path=t=>{
        const v=t*end,q=pts(v),d=axis(v,q),w=fade(0,.12,t);
        const radius=lift+1.41*sin(9.1*v+8*k+s*.59)+.68*sin(15*v+phase)+.45*cos(65*k+6*t);
        q[0]+=s*(.42*sin(51*k+.49*s)+.89*sin(7*v+phase)*w-.38*gauss(t/.053));
        q[1]+=1.59*sin(8*v+phase)*w;
        return add(q,scale(d,w*radius+1.45*gauss((v-.102)/.092)));
      };
      const silver=.455*gauss((k-.053)/.071);
      const c=tone(color,.746+.258*hue+silver+.105*cos(62*k+.23*s));
      clump(path,3.74+rand()*2.93,1.72,c,{n:9,m:36,fly:2,point:.811,variation:.084,angle:axis,tipShade:.384});
    }
    // Curl the front band into the roots. The shorter hairs underneath
    // the first courses have to follow the hairline as it descends.
    for(let i=0;i<27;i++){
      const a=i/26,phi=rand()*tau,offset=rand()*.068;
      const pts=[root(0,.974+.026*a),b(.188,.978-.145*a,1.7+5.46*a),
        b(.467,.97-.178*a,4.35+4.4*a),b(.68,.952-.158*a,4.1+3.74*a),
        b(.91,.932-.148*a,3.98+3.81*a),b(1.205,.85-.127*a+offset,4.1+3*a),
        b(1.477,.85-.051*a,9.1),end(.921,-.167,-.127),end(.932,.098,-.262)];
      const path=t=>{
        const q=spline(pts,t);
        q[0]+=s*(.54*sin(7*t+phi)-1.64*gauss(t/.084));
        q[1]+=sin(5*t+phi)*1.48;
        return q;
      };
      clump(path,3.35+rand()*1.66,2.17,tone(color,.835+.32*a+.192*rand()),
        {m:28,n:8,fly:1,point:.68,variation:.066});
    }
    for(let i=0;i<30;i++){
      const r=i/29,tint=.515+.276*rand();
      const pts=[b(.34+.389*r,.96,-2),b(.68+.21*r,.862+.116*r,2.5),
        b(1.01+.14*r,.804+.119*r,4.87),b(1.317,.834+.138*r,7.61),b(1.618,.866+.059*r,8.41),
        end(.931,-.12,-.222),end(.911,.283,-.417)];
      const path=t=>spline(pts,t);
      clump(path,2.64,1.99,tone(color,tint),{m:19,n:7,fly:1,point:.78,variation:.105});
    }
  }
}
