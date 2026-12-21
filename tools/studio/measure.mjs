// Read a figure off its plates: silhouette, joints, face and the row by row
// match between the front, back and side. The proportions used where nothing
// can be seen are averages over the ten hand-made recipes in examples/ten, and
// tests/studio-draft.mjs checks the results against those same recipes.
import {abs,at,clamp,max,min,mix,round,hypot} from '../../src/studio/geom.mjs';
import {luma} from './materials.mjs';

// Weight of the nose and mouth against the eyes. 0.7 to 3 give the same rows.
const FW=1.5;
export const median=a=>[...a].sort((x,y)=>x-y)[a.length>>1];
export function spans(img,y,from=0,to=img.w,gap=3){
  const parts=[];let last=-99;
  for(let x=from;x<to;x++)if(img.inside(x,y)){
    if(x>last+gap)parts.push([x,x]);
    last=x;parts.at(-1)[1]=x;
  }
  return parts.filter(([l,r])=>r-l>=4);
}

export function silhouette(img){
  const rows=Array.from({length:img.h},(_,y)=>spans(img,y));
  let top=0,sole=img.h-1;
  while(!rows[top].length)top++;
  while(!rows[sole].length)sole--;
  const H=sole-top,Y=f=>round(top+f*H);
  // The centre comes from the lower legs, which are never covered by the arms.
  const mids=[];
  for(let y=Y(.72);y<Y(.94);y+=4){
    const q=rows[y];if(q.length)mids.push((q[0][0]+q.at(-1)[1])/2);
  }
  for(let y=Y(.02);y<Y(.07);y+=2)mids.push((rows[y][0][0]+rows[y].at(-1)[1])/2);
  const center=round(median(mids));
  // Follow each arm up from the hand. The row where it meets the body is the
  // armpit. A loose hair or a gap at the waist cannot start a limb.
  let tip=0;
  for(let y=Y(.45);y<Y(.68);y++){
    const q=rows[y];
    if(q.length>1&&q[0][1]<center-90&&q.at(-1)[0]>center+90&&center-q[0][0]>H*.19)tip=y;
  }
  const arms=[-1,1].map(s=>{
    const line=new Map();let prev=null;
    for(let y=tip-26;y>Y(.2);y--){
      const q=rows[y],e=s<0?q[0]:q.at(-1);
      if(!e||q.length<2||(s<0?e[1]>center-40:e[0]<center+40))break;
      if(prev&&abs((e[0]+e[1])-(prev[0]+prev[1]))>46)break;
      // Offsets from the centre, inner edge first.
      line.set(y,s<0?[center-e[1],center-e[0]]:[e[0]-center,e[1]-center]);prev=e;
    }
    return line;
  });
  const pits=arms.map(a=>min(...a.keys()));
  const pit=arms.some(a=>a.size<60)?0:max(...pits);
  // The crotch is the highest row from which daylight runs down to the shoes.
  let crotch=Y(.6);
  for(let y=Y(.86);y>Y(.45);y--){
    if(rows[y].some(([l,r])=>l<=center+7&&r>=center-7)){crotch=y+1;break}
  }
  return {img,rows,top,sole,H,center,tip,arms,pit,crotch};
}
// Half widths of the body without its arms, left and right of the centre.
export function trunk(m,y){
  const q=m.rows[clamp(round(y),0,m.rows.length-1)];
  if(!q.length)return null;
  const c=m.center,armed=y>m.pit&&y<m.tip+8&&m.pit;
  const own=armed?q.filter(([l,r])=>r>c-m.H*.16&&l<c+m.H*.16&&(l+r)/2>c-m.H*.115&&(l+r)/2<c+m.H*.115):q;
  if(!own.length)return null;
  return [c-own[0][0],own.at(-1)[1]-c];
}
const armAt=(m,y)=>{
  const v=m.arms.map(a=>a.get(round(y))).filter(Boolean);
  return v.length?[0,1].map(i=>v.reduce((s,e)=>s+e[i],0)/v.length):null;
};
export {armAt};
export function legAt(m,y){
  const q=m.rows[round(y)],c=m.center;
  const l=q.filter(e=>(e[0]+e[1])/2<c),r=q.filter(e=>(e[0]+e[1])/2>=c);
  if(!l.length||!r.length||l.at(-1)[1]>=r[0][0])return null;
  const out=[(c-l[0][0]+r.at(-1)[1]-c)/2,(c-l.at(-1)[1]+r[0][0]-c)/2];
  return [(out[0]+out[1])/2,(out[0]-out[1])/2];
}

export function joints(m,chin){
  const {H,top,sole,tip}=m,k=H/1505;
  const neck=round(chin+22*k),sy=round(top+.2065*H);
  // Trace where the outline of the shoulder turns into the arm.
  const wide=trunkOuter(m,sy);
  const shoulder=[round(wide*.725),sy,-5];
  const wy=round(tip-161*k),hand=armAt(m,wy)??[shoulder[0]+185*k,shoulder[0]+235*k];
  const wrist=[round((hand[0]+hand[1])/2),wy,27];
  const ey=round(mix(sy,wy,.482)),e=armAt(m,ey);
  const straight=mix(shoulder[0],wrist[0],.47);
  const elbow=[round(e?mix(straight,(e[0]+e[1])/2,.7):straight),ey,-33];
  const ends=armAt(m,tip-30)??[wrist[0]+15,wrist[0]+45];
  const reach=clamp((ends[0]+ends[1])/2-wrist[0]+8,20,56);
  const leg=f=>legAt(m,top+f*H)?.[0];
  const knee=round(leg(.703)??103*k),ankle=round(leg(.938)??113*k);
  const hip=round(clamp(knee*.9+2,80*k,108*k));
  return {neck,shoulder,elbow,wrist,fingers:[round(reach),round(152*k),42,.07],
    hip:[hip,round(top+.4645*H),-14],knee:[knee,round(top+.702*H),2],ankle:[ankle,round(top+.9395*H),-24]};
}
function trunkOuter(m,y){const q=m.rows[y];return (q.at(-1)[1]-q[0][0])/2}

// Pupils are small, dark, level with each other and paler to either side.
// Brows are long and dark, so they fail the side test.
export function findFace(m){
  const {img,top,H}=m,k=H/1505,L=(x,y)=>luma(img.get(x,y));
  const disc=(x,y,r)=>{let s=0,n=0;for(let j=-r;j<=r;j+=2)for(let i=-r;i<=r;i+=2)if(hypot(i,j)<=r){s+=L(x+i,y+j);n++}return s/n};
  const rough=[];
  for(let y=top+45*k;y<top+130*k;y+=3){const q=m.rows[round(y)];if(q.length)rough.push((q[0][0]+q.at(-1)[1])/2)}
  const c0=median(rough),score=new Map();
  const eye=(x,y)=>{
    const key=x+'/'+y;
    if(!score.has(key)){
      const d=disc(x,y,4),white=(disc(x-9*k,y+1,2)+disc(x+9*k,y+1,2))/2;
      const below=disc(x,y+15*k,3),lid=disc(x,y-15*k,3);
      score.set(key,(min(white,d+70)-d)*1.0+(below-d)*.7+(lid-d)*.25);
    }
    return score.get(key);
  };
  // Row averages down the middle of the face. The lips meet in the darkest
  // line, the nostrils in the darkest pair of spots above it.
  const dip=(a,b,f)=>{let q=round(a),v=-1e9;for(let y=round(a);y<=b;y++){const s=f(y);if(s>v){v=s;q=y}}return [q,v]};
  const line=(cx,y,w)=>{let s=0,n=0;for(let x=-w;x<=w;x++){s+=L(cx+x,y);n++}return s/n};
  const below=({cx,eye:ey,gap})=>{
    const q=gap/55,off=(v,mid,slack,rate)=>max(0,abs(v-mid)-slack)*rate;
    const [mouth,m1]=dip(ey+gap*.8,ey+gap*1.36,y=>(line(cx,y-6*q,9)+line(cx,y+7*q,9))/2-line(cx,y,9)-off(y,ey+gap*1.06,gap*.08,1));
    const nostril=y=>[-1,1].reduce((s,d)=>s+L(cx+d*7*q,y)+L(cx+d*10*q,y),0)/4;
    const [nose,m2]=dip(ey+gap*.42,mouth-gap*.27,y=>nostril(y-7)-nostril(y)+.4*(nostril(y+6)-nostril(y))-off(y,ey+gap*.66,gap*.07,.6));
    return {mouth,nose:nose+1,s:m1+m2};
  };
  // A brow can beat a shaded eye on its own, but no mouth and nose sit at the
  // right distance under a brow. Judge the best pair of every row together.
  const rows=[];
  for(let y=round(top+66*k);y<top+138*k;y++){
    let r={s:-1e9};
    for(let c=round(c0-9);c<=c0+9;c++)for(let g=round(48*k);g<=68*k;g+=2){
      const a=eye(round(c-g/2),y),b=eye(round(c+g/2),y);
      const s=a+b-abs(a-b)*.6-abs(c-c0)*.9-abs(g-56*k)*.6-max(0,abs(y-top-102*k)-18*k)*2;
      if(s>r.s)r={s,cx:c,eye:y,gap:g};
    }
    rows.push(r);
  }
  rows.sort((a,b)=>b.s-a.s);
  const best=rows.slice(0,30).map(r=>{const q=below(r);return {...r,...q,s:r.s+q.s*FW}}).sort((a,b)=>b.s-a.s)[0];
  const {cx,eye:ey,gap,mouth,nose}=best;
  // Light falls off under the jaw. Look for that edge close to where the
  // proportions put it.
  const guess=mouth+(mouth-ey)*.70;
  const chin=round(dip(guess-9*k,guess+9*k,y=>(line(cx,y-5,11)-line(cx,y+5,11))-abs(y-guess)*1.1)[0]);
  // Wide-set eyes on a narrow face would ask for too large a head, so the
  // outline across the ears sets the limit.
  const edge=y=>{const q=m.rows[y];return q.length?(q.at(-1)[1]-q[0][0])/2:1e3};
  const wide=round(median([10,12,14,16,18].map(d=>edge(ey+round(d*k))))/1.12);
  const half=min(round(1.275*gap),wide);
  return {cx,eye:ey,gap,nose,mouth,chin,half,wide,cz:14};
}

// Where a row of the front plate appears on the back and side figures, as an
// offset from a straight line between crown and sole. A camera at chest height
// raises the shoulders of a figure seen from behind and lowers its feet. These
// are averages over the registered turnarounds in examples/ten.
const lens=[[0,0,0],[.07,1,0],[.13,-11,-10],[.18,-6,-9],[.25,-1,-6],[.34,-2,-5],[.4,-5,0],
  [.48,2,6],[.57,3,7],[.7,-1,1],[.8,4,4],[.91,9,8],[1,0,0]];
// Rows that were read off the sheet replace the average near them and carry
// their own offset halfway to the next known row.
function rowMap(m,back,side,known=[]){
  const line=(b,f)=>mix(b.top,b.sole,f),boxes=[back,side];
  const pins=known.map(([y,...v])=>{
    const f=(y-m.top)/(m.sole-m.top);
    return [f,...v.map((q,c)=>Number.isFinite(q)?q-line(boxes[c],f):at(lens,f,true)[c])];
  }).sort((a,b)=>a[0]-b[0]);
  const rows=[...lens.filter(([f])=>!f||f===1||!pins.some(p=>abs(p[0]-f)<.05)),
    ...pins.filter(([f])=>f>0&&f<1)].sort((a,b)=>a[0]-b[0]);
  const out=rows.map(([f,b,s])=>[round(mix(m.top,m.sole,f)),round(line(back,f)+b),round(line(side,f)+s)]);
  for(let i=1;i<out.length;i++)for(const c of [1,2])out[i][c]=max(out[i][c],out[i-1][c]+1);
  return out;
}
export function figureBox(img,from,to){
  let top=0,sole=img.h-1;
  while(!spans(img,top,from,to).length)top++;
  while(!spans(img,sole,from,to).length)sole--;
  const mids=[];
  for(let y=round(mix(top,sole,.72));y<mix(top,sole,.94);y+=4){
    const q=spans(img,y,from,to);if(q.length)mids.push((q[0][0]+q.at(-1)[1])/2);
  }
  return {from,to,top,sole,mid:median(mids)};
}
// Without a hint, the split is the widest empty column strip in the middle.
export function findSplit(img){
  const empty=[];
  for(let x=round(img.w*.4);x<img.w*.8;x++){
    let hit=0;for(let y=0;y<img.h&&!hit;y+=3)hit=img.inside(x,y)?1:0;
    empty.push(hit?0:1);
  }
  let best=[0,0],run=0;
  empty.forEach((e,i)=>{run=e?run+1:0;if(run>best[0])best=[run,i]});
  return round(img.w*.4+best[1]-best[0]/2);
}
export function register(m,img,split,known,near){
  const back=figureBox(img,0,split),side=figureBox(img,split,img.w);
  const vertical=rowMap(m,back,side,known);
  const k=(side.sole-side.top)/(m.sole-m.top);
  const span=y=>{
    const row=at(vertical,y,true)[1];
    if(near&&row>=near[0][0]&&row<=near.at(-1)[0])return at(near,row,true);
    const q=spans(img,round(at(vertical,y,true)[1]),split,img.w);return q.length?[q[0][0],q.at(-1)[1]]:null;
  };
  // The hip sits just in front of the middle of the pelvis.
  const mids=[];
  for(let f=.36;f<.46;f+=.01){const s=span(m.top+f*m.H);if(s)mids.push((s[0]+s[1])/2)}
  const axis=round(median(mids)+24*k);
  return {img,x:round(back.mid),split,axis,vertical,k,span};
}
