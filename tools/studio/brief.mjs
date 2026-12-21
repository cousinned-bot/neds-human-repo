// Check a brief before any work starts, with messages that say what to change.
import assert from 'node:assert/strict';
import {shapes} from './draft.mjs';
const known=new Set(['id','name','era','role','height','gender','images','background','face','skin','iris','hair','shape','sculpt',
  'joints','rows','split','near','layers','details','tune','note','$schema']);
const number=v=>typeof v==='number'&&Number.isFinite(v);
export function checkBrief(b){
  assert(b&&typeof b==='object'&&!Array.isArray(b),'The brief must be a JSON object');
  for(const k of Object.keys(b))assert(known.has(k),`Unknown field "${k}" in the brief. Known fields: ${[...known].join(', ')}`);
  assert(/^\d\d-[a-z][a-z0-9-]{0,39}$/.test(b.id??''),'"id" must look like 11-isla');
  assert(number(b.height)&&b.height>1.2&&b.height<2.3,'"height" is in metres, for example 1.72');
  assert(['female','male'].includes(b.gender),'"gender" picks the base body: "female" or "male"');
  assert(b.images?.front,'"images.front" is required. Paths are relative to the brief');
  assert(!!b.images.back===!!b.images.side,'Give both "images.back" and "images.side", or one "images.turnaround"');
  for(const k of Object.keys(b.face??{}))assert(['cx','eye','gap','nose','mouth','chin','half','cz'].includes(k)&&number(b.face[k]),'Unknown or non-numeric face landmark '+k);
  for(const r of b.rows??[])assert(Array.isArray(r)&&r.length===3&&number(r[0]),'Each entry of "rows" is [front row, back row or null, side row or null]');
  assert(!b.near||b.near.length>1&&b.near.every((r,i)=>Array.isArray(r)&&r.length===3&&r.every(number)&&(!i||r[0]>b.near[i-1][0])),'"near" is a list of [turnaround row, left x, right x], from top to bottom');
  b.layers??=[];
  const names=new Set();
  for(const l of b.layers){
    assert(typeof l.name==='string'&&l.name&&!names.has(l.name),'Each layer needs its own name');names.add(l.name);
    assert(shapes.includes(l.shape),`Layer "${l.name}": shape must be one of ${shapes.join(', ')}`);
    assert(l.knots||number(l.from)&&number(l.to)&&l.to-l.from>=8,`Layer "${l.name}": give "from" and "to" rows of the front plate`);
    for(const k of ['r','front','back','shift'])assert(l[k]===undefined||number(l[k])||Array.isArray(l[k])&&l[k].every(q=>Array.isArray(q)&&q.length===2&&q.every(number)),
      `Layer "${l.name}": "${k}" is a number or a list of [row, value]`);
  }
  if(b.layers.length)for(const s of ['arm','leg','shoe'])assert(b.layers.some(l=>l.shape===s),`Add at least one "${s}" layer. The hands and feet attach to it`);
  return b;
}
