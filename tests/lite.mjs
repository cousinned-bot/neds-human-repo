// Fast offline regression selection.
import {spawn} from 'node:child_process';
import {availableParallelism} from 'node:os';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

import assert from 'node:assert/strict';
import {characterSchemaText} from '../src/schema.js';
const root=fileURLToPath(new URL('../',import.meta.url));
const read=p=>readFileSync(new URL('../'+p,import.meta.url));
assert.equal(read('docs/character.schema.json').toString().trim(),characterSchemaText().trim());
const argv=process.argv.slice(2);
const browser=argv.includes('--browser');
const args=argv.filter(x=>x!=='--browser');
if(args.length) throw Error('node tests/lite.mjs [--browser]');
for(const file of ['vendor/three/build/three.module.js','vendor/three/build/three.core.js',
   'src/motion.js','assets/body/body.bin'])
  assert.ok(read(file).length>0,'Missing '+file);
const cases=[
 'cycles','portrait','portrait-pins','portrait-data','portrait-skin','swept-hair','studio-editor','studio-eyes','studio-beard','studio-anatomy','studio-photo','studio-visibility',
 'studio-draft','studio-details','studio-drape','studio-crossings','studio-roots','studio-library','studio-images',
 'fit-audit','cloth-proxy','planar-contact','planar-walk',
];
// Each case is its own process with no shared output, so a few can run together.
// The browser cases start Chrome and stay in a queue of their own.
const run=name=>new Promise((resolve,reject)=>{
  const child=spawn(process.execPath,['tests/'+name+'.mjs'],{cwd:root,windowsHide:true});
  let log='';
  for(const s of [child.stdout,child.stderr])s.on('data',d=>{log+=d});
  child.on('error',reject);
  child.on('close',code=>{
    console.log(code===0?'PASS':'FAIL',name);
    if(code!==0){console.error(log);failed.push(name)}
    resolve();
  });
});
const failed=[];
const drain=async queue=>{while(queue.length)await run(queue.shift())};
const heavy=browser?['rebind','studio-roundtrip']:[];
const workers=Math.max(1,Math.min(6,Math.floor(availableParallelism()/2)));
await Promise.all([...Array.from({length:workers},()=>drain(cases)),drain(heavy)]);
if(failed.length)throw Error('Failed '+failed.join(', '));
