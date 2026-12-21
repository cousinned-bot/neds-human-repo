// Small, deterministic PNG codec for studio plates and glTF maps. No native module install.
// Only noninterlaced 8-bit gray, RGB or RGBA inputs, with bounded inflate and CRC validation.
import { crc32, deflateSync, inflateSync } from 'node:zlib';
import assert from 'node:assert/strict';

const sig = Buffer.from('89504e470d0a1a0a','hex');
function ok(w,h,n) {
  assert([w,h].every(k => Number.isSafeInteger(k) && k >= 1 && k <= 8192)
    && w*h <= 16777216 && [1,3,4].includes(n), 'Unsupported PNG layout');
}
function pred(f,a,b,c) {
  switch (f) {
    case 0: return 0;
    case 1: return a;
    case 2: return b;
    case 3: return (a+b) >>> 1;
    case 4: {
      const u=Math.abs(b-c), v=Math.abs(a-c), t=Math.abs(a+b-2*c);
      return u<=v && u<=t ? a : v<=t ? b : c;
    }
    default: throw Error('Unknown PNG filter');
  }
}
export function decodePNG(buf) {
  assert(Buffer.isBuffer(buf) && buf.length <= 96*1024*1024 && buf.subarray(0,8).equals(sig), 'Expected PNG');
  let w,h,n,end=false,k=8;
  const blocks=[];
  while (k+12<=buf.length) {
    const len=buf.readUInt32BE(k), tag=buf.toString('ascii',k+4,k+8);
    assert(k+12+len<=buf.length && crc32(buf.subarray(k+4,k+8+len))===buf.readUInt32BE(k+8+len),'Invalid PNG chunk');
    const p=buf.subarray(k+8,k+8+len);
    if (tag==='IHDR') {
      assert(k===8 && len===13 && p[8]===8 && !p[10] && !p[11] && !p[12]);
      w=p.readUInt32BE(0); h=p.readUInt32BE(4);
      n=({0:1,2:3,6:4})[p[9]];
      ok(w,h,n);
    } else if (tag==='IDAT') blocks.push(p);
    else if (tag==='IEND') { end=true; break; }
    else if (tag==='tRNS') throw Error('Use RGB with opaque background');
    k+=12+len;
  }
  assert(end && w && blocks.length);
  const stride=w*n, size=(stride+1)*h;
  const raw=inflateSync(Buffer.concat(blocks),{maxOutputLength:size});
  assert.equal(raw.length,size);
  const data=Buffer.alloc(stride*h);
  for(let y=0,j=0,i=0;y<h;y++) {
    const f=raw[j++];
    for(let x=0;x<stride;x++,i++) {
      data[i]=raw[j++]+pred(f,x>=n?data[i-n]:0,y?data[i-stride]:0,y&&x>=n?data[i-stride-n]:0);
    }
  }
  return {w,h,n,data};
}
function chunk(tag,p) {
  const b=Buffer.alloc(p.length+12);
  b.writeUInt32BE(p.length,0); b.write(tag,4,4,'ascii'); b.set(p,8);
  b.writeUInt32BE(crc32(b.subarray(4,-4)),p.length+8);
  return b;
}
export function png({w,h,n=3,data},level=5) {
  ok(w,h,n);
  assert.equal(w*h*n,data.length);
  const hdr=Buffer.alloc(13);
  hdr.writeUInt32BE(w,0); hdr.writeUInt32BE(h,4); hdr[8]=8; hdr[9]=({1:0,3:2,4:6})[n];
  const stride=w*n, raw=Buffer.alloc((stride+1)*h);
  for(let y=0,j=0,i=0;y<h;y++) {
    raw[j++]=4;
    for(let x=0;x<stride;x++,i++) {
      raw[j++]=data[i]-pred(4,x>=n?data[i-n]:0,y?data[i-stride]:0,y&&x>=n?data[i-stride-n]:0);
    }
  }
  return Buffer.concat([sig,chunk('IHDR',hdr),chunk('IDAT',deflateSync(raw,{level})),chunk('IEND',Buffer.alloc(0))]);
}
