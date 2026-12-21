// Run the compiled gallery with a deny-by-default, offline asset map.
// Rendering and animation use the actual paired GLBs.
import {inStudio} from '../tools/compare-characters.mjs';
import {input,fresh,digest,selectProfiles} from '../tools/studio/files.mjs';
import {decodePNG} from '../tools/studio/png.mjs';
import assert from 'node:assert/strict';

const [dir,dest]=process.argv.slice(2);
const nativeGL=process.argv.includes('--native');
assert(dir&&dest,'node tests/gallery.mjs output-folder new-report-directory');
const write=fresh(dest);
const records=JSON.parse(input(dir,'files.json'));
selectProfiles(records);
const hasHistory=records.every(x=>x.first);
const files=new Map();
const results=[];
await inStudio(files,async(page,origin)=>{
  page.setDefaultTimeout(120000);
  const base=origin+'gallery/';
  const html=input(dir,'index.html');
  files.set(base+'index.html',{body:html,contentType:'text/html; charset=utf-8'});
  for(const m of records){
    files.set(base+m.id+'.png',{body:input(dir,m.id+'.png'),contentType:'image/png'});
    for(const {hash} of [m.local,m.external,m.first].filter(Boolean)){
      assert(/^[0-9a-f]{64}$/.test(hash));
      const name=hash.slice(0,24)+'.js';
      files.set(base+name,{get body(){return input(dir,name)},contentType:'text/javascript'});
    }
  }
  await page.setViewportSize({width:1440,height:868});
  page.on('console',m=>{if(m.type()==='error')console.error(m.text().slice(0,320))});
  page.on('pageerror',e=>console.error(e.message.slice(0,340)));
  await page.goto(base+'index.html');
  const frame=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true)))));
  const click=async sel=>{await page.locator(sel).click();await frame()};
  async function ready(){
    await page.waitForFunction(()=>{const n=document.querySelector('#status');return n.hidden||n.textContent.startsWith('Unable')||n.textContent.startsWith('This review')});
    const msg=await page.locator('#status').textContent();
    assert(!msg,msg);
    await frame();
  }
  async function wait(i){
    await ready();
    const m=records[i];
    const labels=await page.locator('#pair figcaption').allTextContents();
    assert.equal(await page.locator('#title').textContent(),m.name);
    assert(labels.some(x=>x.startsWith('Neds Human Repo'))&&labels.some(x=>x.startsWith('Meshy')));
    assert.equal(await page.locator('#clip option').count(),m.local.clips.length+1);
    const shot=await page.screenshot();
    const {data,w,h,n}=decodePNG(shot);
    const boxes=await page.locator('.pane').evaluateAll(els=>els.map(e=>e.getBoundingClientRect().toJSON()));
    const fill=boxes.map(b=>{
      let fg=0,k=0;
      for(let y=Math.ceil(b.top)+4;y<b.bottom-4;y+=4)for(let x=Math.ceil(b.left)+4;x<b.right-4;x+=4){
        assert(x<w&&y<h);
        const j=(y*w+x)*n;
        if(Math.abs(data[j]-48)+Math.abs(data[j+1]-55)+Math.abs(data[j+2]-61)>22)fg++;
        k++;
      }
      assert(fg>k*.1,'Missing model pixels');
      return +(fg/k).toFixed(3);
    });
    if(i===0)write('portrait.png',shot);
    results.push({id:m.id,labels,fill,clips:m.local.clips.length});
    console.log(m.id,fill,labels.join(' / '));
  }
  await wait(0);
  const pair=page.locator('#pair'),clip=page.locator('#clip');
  const baseline=await pair.screenshot();
  write('baseline.png',baseline);
  const original=digest(baseline);
  // Some GPUs round a few colour channels by one when restoring the
  // viewport. Keep byte equality in software and cap this quirk on hardware.
  function verifyRest(actual,reason){
    if(!nativeGL || original===digest(actual))return assert.equal(original,digest(actual),reason);
    const a=decodePNG(baseline),b=decodePNG(actual);
    assert.deepEqual([a.w,a.h,a.n],[b.w,b.h,b.n],reason);
    let changed=0,max=0;
    for(let i=0;i<a.data.length;i++){
      const d=Math.abs(a.data[i]-b.data[i]);
      if(d){changed++;max=Math.max(d,max)}
    }
    console.log('GPU rest comparison',changed,'changed channels, maximum delta',max);
    assert(max<=1 && changed<=a.w*a.h*.0001,reason);
  }
  const lights=new Set([original]);
  for(const preset of ['side','soft','flat','studio']){
    await page.locator('#light').selectOption(preset);await frame();
    const shot=await pair.screenshot();
    if(preset==='studio')assert.equal(digest(shot),original);
    else {
      lights.add(digest(shot));
      write(preset+'.png',shot);
    }
  }
  assert.equal(lights.size,4,'Lighting controls');
  await click('[data-angle="-90"]');
  assert.notEqual(digest(await pair.screenshot()),original);
  await click('#plain');
  write('relief.png',await page.screenshot());
  await click('#plain');await click('#fit');
  await click('#swap');
  assert.match(await page.locator('#a figcaption').textContent(),/^Meshy/);
  await click('#blind');
  assert.deepEqual(await page.locator('#pair figcaption').allTextContents(),['Model A','Model B']);
  assert(await clip.isHidden());
  assert(await page.locator('#comparison').isHidden());
  await click('#blind');await click('[data-mode="full"]');await click('#ref');
  assert(await page.locator('#art').isHidden());
  await clip.selectOption('walk');
  await page.waitForFunction(()=>+document.querySelector('#seek').value>1);
  await click('#play');
  assert.equal(await page.locator('#play').textContent(),'Play');
  const motion=async value=>{
    await page.locator('#seek').evaluate((s,v)=>{s.value=v;s.dispatchEvent(new Event('input'))},value);
    await frame();return digest(await pair.screenshot());
  };
  const k=await motion(220);
  assert.notEqual(k,await motion(720));
  assert.equal(k,await motion(220));
  write('motion.png',await page.screenshot());
  await clip.selectOption('');
  await click('#ref');await click('[data-mode="face"]');
  if(await page.locator('#a figcaption').textContent().then(x=>x.startsWith('Meshy')))await click('#swap');
  const restored=await pair.screenshot();
  write('restored.png',restored);
  verifyRest(restored,'Rest view did not survive scrubbing');
  await pair.press('ArrowRight');await frame();
  assert.notEqual(original,digest(await pair.screenshot()));
  await pair.press('Home');await frame();
  const compare=page.locator('#comparison');
  assert.equal(await compare.isVisible(),hasHistory);
  if(hasHistory){
    const choose=async mode=>{
      await compare.selectOption(mode);await ready();
      return page.locator('#pair figcaption').allTextContents();
    };
    // The angle and light survive switching between iterations.
    await click('[data-angle="-90"]');
    const first=await choose('first');
    assert.match(first[0],/First pass/);assert.match(first[1],/Meshy/);
    assert.equal(await page.locator('[data-angle="-90"]').getAttribute('aria-pressed'),'true');
    await click('#fit');
    write('first.png',await page.screenshot());
    const both=await choose('both');
    assert.match(both[0],/First pass/);assert.match(both[1],/Revision/);
    write('iterations.png',await page.screenshot());
    await click('[data-mode="full"]');
    await clip.selectOption('walk');
    const left=page.locator('#a .pane'),right=page.locator('#b .pane');
    const sample=async v=>{
      await motion(v);
      return [digest(await left.screenshot()),digest(await right.screenshot())];
    };
    const old=await sample(190),other=await sample(680);
    assert(old.every((x,i)=>x!==other[i]),'Both local models must animate');
    assert.deepEqual(old,await sample(190),'Different pixels on seeking the same pose');
    write('linked.png',await page.screenshot());
    await click('[data-mode="face"]');
    const back=await choose('local');
    assert.match(back[0],/Revision/);assert.match(back[1],/Meshy/);
    verifyRest(await pair.screenshot(),'Rest view changed after switching pairs');
  }
  for(let i=1;i<records.length;i++){
    await page.locator('#rail button').nth(i).click();
    await wait(i);
  }
  await page.setViewportSize({width:393,height:850});
  await frame();
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await click('#ref');
  write('mobile.png',await page.screenshot());
},{nativeGL});
write('tests.json',results);
