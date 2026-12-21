// Eye-relative pigment, relief and oil maps for both the rigged editor and
// the standalone portrait. All dimensions use a 66 mm interocular distance.
export const WIDTH=512, HEIGHT=640;
const saturate=x=>Math.max(0,Math.min(1,x));
const smooth=(a,b,x)=>{const v=saturate((x-a)/(b-a));return v*v*(3-2*v);};
const G=x=>Math.exp(-x*x);
const clamp=x=>Math.round(Math.min(255,Math.max(0,x)));

export function faceUV(x,y,z){
  // Fade the temples sideways into the blank margin before routing the
  // back of the head to the neutral bottom row. This keeps projected lid
  // and lip pigment off the sides of the skull as the jaw gets narrower.
  const spread=smooth(-5,-30,z)*smooth(18,55,Math.abs(x));
  const side=Math.max(spread*.46,smooth(-27,-39,z));
  const u=saturate(.5+x/160+(x<0?-.5:.5)*side);
  return [u,1-smooth(-57,-39,z)*(1-saturate((76-y)/200))];
}

// Shared, deterministic value noise. Grain and colour use different seeds
// and physical scales, so pores don't become black flecks in the albedo.
function grainField(seed,step){
  const w=Math.ceil(WIDTH/step)+1,h=Math.ceil(HEIGHT/step)+1;
  const grid=new Float32Array(w*h);
  for(let i=0;i<grid.length;i++){
    seed=(Math.imul(1664525,seed)+1013904223)>>>0;
    grid[i]=seed/2147483648-1;
  }
  return (x,y)=>{
    x/=step;y/=step;
    const i=Math.floor(x),j=Math.floor(y),k=i+j*w;
    const u=smooth(0,1,x-i),v=smooth(0,1,y-j);
    return (1-v)*((1-u)*grid[k]+u*grid[k+1])+v*((1-u)*grid[k+w]+u*grid[k+w+1]);
  };
}

// Reuse anatomical fields across slider changes. These contain no captured
// reference pixels or body-specific state.
let fields;
function buildFields(){
  const channel=()=>new Float32Array(WIDTH*HEIGHT);
  const fade=channel(),capture=channel(),warm=channel(),form=channel(),weather=channel();
  const oil=channel(),surface=channel(),pores=channel(),folds=channel(),beard=channel();
  const broad=grainField(107,29),mid=grainField(803,9),fine=grainField(237,3);
  const follicle=grainField(423,1.95),grain=grainField(339,1.13);
  for(let j=0;j<HEIGHT;j++)for(let i=0;i<WIDTH;i++){
    const x=(i+.5)/3.2-80,a=Math.abs(x),y=76-(j+.5)/3.2,m=j*WIDTH+i;
    const inside=smooth(73,48,a)*smooth(64,39,y)*smooth(-119,-92,y);
    if(!inside)continue;
    const eye=G((a-33)/16)*G(y/6),lip=G(x/23)*G((y+70)/6);
    const brow=smooth(1,7,y)*smooth(25,17,y)*smooth(2,13,a);
    fade[m]=inside;
    capture[m]=inside*(1-eye)*(1-brow)*smooth(1,.25,lip)*smooth(52,38,y);

    // Blind sculpt sections measured down from the crown. Scale the lateral
    // distances from its 31 mm eye offset to the portrait atlas.
    const X=a*31/33,t=111-y,gx=X-31,ey=t-111+.035*gx;
    const broadTone=broad(i,j),medium=mid(i,j),detail=fine(i,j),micro=grain(i,j);
    const grainValue=.52*broadTone+.3*medium+.18*detail;
    const socket=G(ey/14)*G(gx/20);
    const hollow=G((t-155+.45*(X-40))/21)*G((X-43)/17);
    const cheeks=G((t-134+.17*(X-35))/16)*G((X-40)/22);
    const tip=G(X/16)*G((t-149)/9);
    const sep=G(x/15)*G((t-156)/4);
    const fold=X-19-(t-156)*.52+.0055*(t-161)**2;
    const asym=.38*medium+.41*broadTone;
    // Each crease has a soft, raised bank. It catches raking light while
    // the narrower pigmented valley survives lower resolution and mipmaps.
    const laugh=(fold-asym)/1.9,laughMask=G((t-171)/16);
    const frown=(X-4.2-.22*(98-t)+.3*asym)/1.24,frownMask=G((t-93)/10);
    const bag=(ey-15+.012*gx*gx+.68*asym)/1.31,bagMask=G((gx+5)/16);
    let valley=.82*G(laugh)*laughMask+G(frown)*frownMask+.53*G(bag)*bagMask;
    let bank=.56*G((laugh-1.83)/1.7)*laughMask+.8*G(frown-1.6)*frownMask+.63*G(bag+1.6)*bagMask;
    for(let k=0;k<3;k++){
      const arc=(t-66-9*k+.0018*x*x-.65*Math.sin(x*.27+k)+asym)/.9;
      const crow=(ey-2-.38*(X-43)*(k-1)-2*k+asym)/.88;
      const foreheadMask=G((x+4*k-4)/(33+3*k))*(.84+.16*Math.cos(.19*x+k));
      const outerMask=G((X-50)/7);
      valley+=.83*G(arc)*foreheadMask+.61*G(crow)*outerMask;
      bank+=.65*G(arc-1.65)*foreheadMask+.53*G(crow+1.6)*outerMask;
    }
    warm[m]=.78*cheeks+tip;
    form[m]=.203*socket+.028*hollow+.073*sep+.025*G(laugh)*laughMask;
    const crease=valley-.35*bank;
    weather[m]=.184*crease+.036*socket+.008*hollow-.037*grainValue;
    const jaw=smooth(1,26,t-168+.47*X+1.5*Math.sin(.17*X))*smooth(61,47,X);
    const growth=jaw*(1-smooth(.025,.51,lip))*(1-G((t-182)/12)*G(X/29));
    beard[m]=growth*(.67+.33*smooth(.54,.92,follicle(i,j)));
    const pore=smooth(.51,.95,-detail*.23-micro*.77);
    pores[m]=.048*detail+.061*micro-.092*pore;
    folds[m]=.56*crease;
    surface[m]=grainValue;
    oil[m]=.94*G(x/18)*G((y+12)/54)+.41*G(x/42)*G((y-34)/20)+.52*lip
      -.15*crease-.27*pore-.09*detail;
  }
  return {fade,capture,warm,form,weather,oil,surface,pores,folds,beard};
}

function edgeDistance(src){
  const valid=new Uint8Array(256*320);
  for(let j=0;j<valid.length;j++)valid[j]=src[j*3]||src[j*3+1]||src[j*3+2]?32:0;
  for(let i=0;i<valid.length;i++)valid[i]=Math.min(valid[i],i%256?valid[i-1]+1:0,i>=256?valid[i-256]+1:0);
  for(let i=valid.length-1;i>=0;i--)valid[i]=Math.min(valid[i],(i+1)%256?valid[i+1]+1:0,i<valid.length-256?valid[i+256]+1:0);
  return valid;
}
const tones=[156,132,127].map(d=>Float32Array.from({length:256},(_,p)=>Math.pow(p/d,1.42)-1));

function pigment(k,tone,sample,src,idx){
  return clamp(255*tone*(1+(sample?sample*tones[k][src[idx+k]]:0)));
}
export function portraitMaps({age=0,carve=0,reference,likeness=0},strength=1,stubble=0){
  const src=reference&&likeness?Uint8Array.from(atob(reference.pigment),s=>s.charCodeAt(0)):null;
  const valid=src&&edgeDistance(src);
  const photo=src&&reference.format==='cc-photo/v1';
  const W=WIDTH,H=HEIGHT,n=W*H;
  const color=new Uint8Array(n*4),normal=new Uint8Array(n*4),rough=new Uint8Array(n*4),height=new Float32Array(n);
  const f=fields??=buildFields();
  const detail=Math.max(carve,age,src?likeness*strength:0);
  const growth=saturate(stubble)*age;
  for(let m=0;m<n;m++){
    const i=m%W,j=(m-i)/W,o=m*4,weight=f.fade[m];
    const idx=(Math.floor(j*.5)*256+Math.floor(i*.5))*3;
    let sample=src?likeness*strength*f.capture[m]*smooth(1,29,valid[idx/3])*smooth(18,68,src[idx]):0;
    if(photo)sample=likeness*smooth(1,14,valid[idx/3])*(.59*weight+.41*f.capture[m]);
    // Captured colour can already contain eye and cheek contrast.
    const sculpt=carve*(1-.72*sample);
    const base=1-weight*(.029*detail+sculpt*(f.form[m]-.044*f.surface[m])+age*f.weather[m]);
    const flush=weight*sculpt*f.warm[m],stubbleTone=weight*growth*f.beard[m];
    if(photo){
      for(let k=0;k<3;k++){
        const channel=src[idx+k]/184;
        color[o+k]=clamp(255*base*(1+sample*(channel-1)));
      }
    }else{
      color[o]=pigment(0,base+.025*flush-.128*stubbleTone,sample,src,idx);
      color[o+1]=pigment(1,base-.034*flush-.077*stubbleTone,sample,src,idx);
      color[o+2]=pigment(2,base-.026*flush-.052*stubbleTone,sample,src,idx);
    }
    color[o+3]=255;
    height[m]=weight*(detail*f.pores[m]-(age+.23*carve)*f.folds[m]+.068*growth*f.beard[m]);
    rough[o]=255;
    rough[o+1]=clamp(255-weight*detail*(27+43*f.oil[m]-7*f.surface[m])+11*stubbleTone);
    rough[o+2]=0;rough[o+3]=255;
  }
  // glTF tangent normal convention, also used by the standalone GLB writer.
  // Canvas rows increase downward. With flipY=false, encode +dH/drow.
  for(let i=0;i<n;i++){
    const u=i%W,v=Math.floor(i/W),x=u&&u<W-1?height[i-1]-height[i+1]:0,y=v&&v<H-1?height[i+W]-height[i-W]:0;
    const l=Math.sqrt(x*x+y*y+1);
    normal[4*i]=clamp(127.5*(1+x/l));normal[4*i+1]=clamp(127.5*(1+y/l));
    normal[4*i+2]=clamp(127.5*(1+1/l));normal[4*i+3]=255;
  }
  return {color,normal,rough};
}
