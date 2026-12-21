// Draft a recipe from drawn figures with known proportions, so the test needs no artwork.
import assert from 'node:assert/strict';
import {png,decodePNG} from '../tools/studio/png.mjs';
import {frontPlate,sheetPlate} from '../tools/studio/intake.mjs';
import {plate} from '../tools/studio/materials.mjs';
import {draft} from '../tools/studio/draft.mjs';
import {checkBrief} from '../tools/studio/brief.mjs';
import {planSheets} from '../tools/studio/review.mjs';

const canvas=(w,h)=>({w,h,data:Buffer.alloc(w*h*3,250)});
const image=c=>decodePNG(png(c,8));
function fill(c,test,[x0,y0,x1,y1],color){
  for(let y=Math.max(0,y0|0);y<Math.min(c.h,y1);y++)for(let x=Math.max(0,x0|0);x<Math.min(c.w,x1);x++)
    if(test(x,y))for(let k=0;k<3;k++)c.data[(y*c.w+x)*3+k]=color[k];
}
const oval=(c,x,y,a,b,col)=>fill(c,(i,j)=>((i-x)/a)**2+((j-y)/b)**2<1,[x-a,y-b,x+a+1,y+b+1],col);
// A limb or a trunk with half widths r and s at its ends.
const bar=(c,[x,y,r],[u,v,s],col)=>fill(c,(i,j)=>{const t=(j-y)/(v-y);return Math.abs(i-x-(u-x)*t)<r+(s-r)*t},[Math.min(x-r,u-s),y,Math.max(x+r,u+s)+1,v],col);
const skin=[190,136,108],shirt=[60,96,150],navy=[34,40,66],boot=[62,44,34];
function person(c,cx,y0,z,front){
  const X=x=>cx+x*z,Y=y=>y0+y*z,B=(p,q,col)=>bar(c,[X(p[0]),Y(p[1]),p[2]*z],[X(q[0]),Y(q[1]),q[2]*z],col);
  for(const s of [-1,1]){
    B([s*140,280,40],[s*330,735,28],shirt);B([s*330,735,24],[s*375,860,14],skin);
    B([s*78,690,78],[s*92,1390,46],navy);B([s*92,1390,46],[s*100,1505,52],boot);
  }
  B([0,250,150],[0,700,150],shirt);B([0,190,48],[0,260,60],skin);
  oval(c,X(0),Y(110),70*z,110*z,skin);
  if(front)for(const s of [-1,1]){
    oval(c,X(s*28),Y(106),13*z,6*z,[238,234,230]);oval(c,X(s*28),Y(106),6*z,6*z,[36,26,20]);
    oval(c,X(s*8),Y(142),4*z,3*z,[92,50,40]);
  }
  if(front)oval(c,X(0),Y(166),24*z,4*z,[110,44,44]);
}
function sideways(c,cx,y0,z,dir){
  const X=x=>cx+dir*x*z,Y=y=>y0+y*z,B=(p,q,col)=>bar(c,[X(p[0]),Y(p[1]),p[2]*z],[X(q[0]),Y(q[1]),q[2]*z],col);
  B([0,250,95],[0,700,105],shirt);B([0,690,100],[10,1390,56],navy);B([10,1390,56],[10,1440,60],boot);B([-45,1440,115],[-45,1505,125],boot);
  B([0,190,55],[0,260,62],skin);oval(c,X(0),Y(110),92*z,110*z,skin);
}
const front=canvas(1500,2100);person(front,760,110,1.24,true);
fill(front,()=>true,[30,30,36,36],[20,20,20]);
const sheet=canvas(1900,1500);person(sheet,560,60,.9,false);sideways(sheet,1500,60,.9,-1);
const F=frontPlate(image(front)),S=sheetPlate({turnaround:image(sheet)});
const A=plate(F.buffer),T=plate(S.buffer,true);
assert.deepEqual([A.w,A.h,T.w,T.h],[1024,1536,1254,1254]);
assert(!A.inside(25,25),'A stray mark must not survive intake');
assert(Math.abs((110+106*1.24)*F.map.scale+F.map.dy-decodedEye(A))<=2,'The map must lead from the source image to the plate');
function decodedEye(img){
  // The dark pupil row on the finished plate.
  let best=1e9,row=0;
  for(let y=60;y<180;y++){let s=0;for(let x=478;x<=490;x++)s+=img.get(x,y)[0];if(s<best){best=s;row=y}}
  return row;
}
const brief=checkBrief({id:'90-test',name:'Test',era:'Now',role:'Drawing',height:1.7,gender:'female',images:{front:'a.png',turnaround:'b.png'},
  layers:[{name:'Shirt',shape:'body',from:262,to:710},{name:'Sleeves',shape:'arm',from:300,to:735},
    {name:'Trousers',shape:'leg',from:640,to:1400},{name:'Boots',shape:'shoe',from:1390,to:1518}]});
const plan=draft(brief,A,T),{recipe:r,guide,measure}=plan;
const near=(v,want,slack,what)=>assert(Math.abs(v-want)<=slack,`${what}: ${v}, expected ${want}`);
near(r.face[1],121,7,'eye row');near(r.face[2],56,9,'eye distance');near(r.face[4],181,9,'mouth row');
near(measure.joints.wrist[0],330,30,'wrist');near(r.center,512,3,'centre');
const shirtRows=r.layers[0].knots.filter(k=>k[0]>520&&k[0]<690);
for(const [y,,w,f,b] of shirtRows){near(w,150,6,'shirt width at '+y);near(f+b,200,26,'shirt depth at '+y)}
for(const l of r.layers)for(let i=1;i<l.knots.length;i++)assert(l.knots[i][0]>l.knots[i-1][0]&&l.knots[i].every(Number.isInteger));
assert(guide.x<guide.split&&guide.split<guide.axis,'back, gap and side in order: '+[guide.x,guide.split,guide.axis]);
assert.equal(planSheets(plan).length,3);
// The same side view facing the other way gives the same sheet.
const mirrored=canvas(1900,1500);person(mirrored,560,60,.9,false);sideways(mirrored,1500,60,.9,1);
const other=draft(brief,A,plate(sheetPlate({turnaround:image(mirrored)}).buffer,true));
near(other.recipe.layers[3].knots.at(-1)[3],r.layers[3].knots.at(-1)[3],4,'toe direction');
// The outline of the near leg replaces the measured one.
const row=y=>guide.vertical.reduce((a,v,i,q)=>i&&y>=q[i-1][0]&&y<=v[0]?q[i-1][2]+(v[2]-q[i-1][2])*(y-q[i-1][0])/(v[0]-q[i-1][0]):a,0);
const slim=draft({...brief,near:[[row(1000),guide.axis-20,guide.axis+20],[row(1300),guide.axis-20,guide.axis+20]]},A,T);
const leg=p=>p.recipe.layers[2].knots.find(k=>k[0]>1100&&k[0]<1250);
near(leg(slim)[3]+leg(slim)[4],40*(1505/(guide.vertical.at(-1)[2]-guide.vertical[0][2])),8,'near leg depth');
assert(leg(plan)[3]+leg(plan)[4]>90);
// Overrides win over measurements, and mistakes are named.
const fixed=draft({...brief,face:{chin:233},tune:{layers:{Shirt:{fold:.3}},exposure:.9}},A,T).recipe;
assert.deepEqual([fixed.face[5],fixed.layers[0].fold,fixed.exposure],[233,.3,.9]);
const bad=(change,text)=>assert.throws(()=>checkBrief({...structuredClone(brief),...change}),text);
bad({colour:1},/Unknown field "colour"/);bad({layers:brief.layers.slice(0,2)},/"leg" layer/);
bad({layers:[{name:'X',shape:'hat',from:1,to:90}]},/shape must be one of/);bad({face:{nos:3}},/landmark nos/);
assert.throws(()=>draft({...brief,tune:{layers:{Coat:{}}}},A,T),/unknown layer Coat/);
console.log('Intake, measurement and drafting OK');
