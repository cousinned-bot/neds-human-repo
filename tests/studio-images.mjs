import assert from 'node:assert/strict';
import { png,decodePNG } from '../tools/studio/png.mjs';
for(const n of [1,3,4]) {
  for(const [w,h] of [[1,1],[7,31],[83,32],[257,3]]) {
    const data=Buffer.alloc(w*h*n);
    for(let i=0;i<data.length;i++)data[i]=(i*19+Math.floor(i/n)**2)&255;
    const src={w,h,n,data}, bytes=png(src);
    assert.deepEqual(decodePNG(bytes),src);
    assert.throws(()=>decodePNG(bytes.subarray(0,bytes.length-4)));
    bytes[48]^=1;
    assert.throws(()=>decodePNG(bytes));
  }
}
assert.throws(()=>png({w:9000,h:2,data:Buffer.alloc(54000)}));
console.log('Passed PNG round trips, limits, checksum and truncation tests.');
