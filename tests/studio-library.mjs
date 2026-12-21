import assert from 'node:assert/strict';
import { cast,pick,profileInput,selectProfiles } from '../tools/studio/files.mjs';

const renamed={id:'42-fan',name:'Míng',era:'Contemporary',role:'Painter'};
assert.deepEqual(selectProfiles([{...renamed,junk:'x'}]),[renamed]);
assert.deepEqual(selectProfiles([cast[1],renamed,cast[0]],'42-fan,01-mira'),[renamed,cast[0]]);
assert.deepEqual(pick(),cast);
for(const row of cast)assert.equal(JSON.parse(profileInput(null,row.id)).id,row.id);
for(const invalid of [[],[renamed,renamed],[{...renamed,id:'42-../bad'}],
  [{...renamed,name:'Pete</script>'}],[{...renamed,era:' '.repeat(2)}],[{...renamed,role:0}]])
  assert.throws(()=>selectProfiles(invalid));
for(const bad of ['01-mira,01-mira','',',','42-unknown','../source','02-amos,x.html'])
  assert.throws(()=>pick(bad));
for(const bad of ['..','../secret','./cast','d:/cast','042.json','foo\\bar'])
  assert.throws(()=>profileInput(null,bad));
console.log('Passed cast selection, Unicode, unknown and duplicate ids, display fields and profile paths.');
