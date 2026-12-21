// Fast offline regression selection.
import {spawnSync} from 'node:child_process';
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
 'studio-details','studio-drape','studio-crossings','studio-roots','studio-library','studio-images',
 'fit-audit','cloth-proxy','planar-contact','planar-walk',
 ...(browser?['rebind','studio-roundtrip']:[])
];
for (const name of cases) {
  const test=spawnSync(process.execPath,['tests/'+name+'.mjs'],{cwd:root,windowsHide:true,encoding:'utf8'});
  if(test.error)throw test.error;
  if(test.status!==0){console.error(test.stdout,test.stderr);throw Error('Failed '+name);}
  console.log('PASS',name);
}
