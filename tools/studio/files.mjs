import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { read, verify, localPath } from '../compare-characters.mjs';

export {read,verify,localPath};
export const root=fileURLToPath(new URL('../../',import.meta.url));
export const get=(f)=>read(path.join(root,f));
export const cast=JSON.parse(get('examples/ten/cast.json'));
export const digest=b=>createHash('sha256').update(b).digest('hex');
export const bin=b=>b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength);
export function profileInput(dir,id){
  assert(typeof id==='string'&&/^[a-z0-9][a-z0-9-]*$/.test(id),'Invalid profile name');
  const pathName=id+'.json';
  return dir?input(dir,pathName,4*1024**2):get('examples/ten/'+pathName);
}
export function pick(list,dir) {
  return selectProfiles(dir?JSON.parse(profileInput(dir,'cast')):cast,list);
}
export function selectProfiles(catalog,list) {
  const ids=list?.split(',');
  assert(Array.isArray(catalog)&&catalog.length>0,'Missing cast');
  const seen=new Set();
  const selected=[];
  for(const {id,name,role,era} of catalog){
    assert(typeof id==='string'&&/^\d\d-[a-z][a-z0-9-]{0,39}$/.test(id)&&!seen.has(id),
      'Expected unique character id such as 01-mira');
    seen.add(id);
    assert([name,role,era].every(x=>typeof x==='string'&&x.trim()&&/^[\p{L}\p{M}0-9 .’'\-]{1,58}$/u.test(x)),
      'Expected a short name, role and era');
    // Copy just the displayed fields. Metadata is never passed to HTML
    // or the glTF writer as a whole object from a manifest.
    if(!list||ids.includes(id))selected.push({id,name,role,era});
  }
  assert(selected.length&&(!ids||selected.length===ids.length&&ids.every(key=>seen.has(key))),
    'Unknown character id or duplicate');
  return selected;
}
export function input(dir,name,max=96*1024**2) {
  assert(/^[a-z0-9_.-]+$/i.test(name)&&!name.startsWith('.'));
  const p=verify(path.join(verify(localPath(dir),true),name));
  assert(fs.statSync(p).size<=max,'Unexpected file size');
  return read(p);
}
export function fresh(dir) {
  const out=localPath(dir);
  verify(path.dirname(out),true);
  fs.mkdirSync(out);
  return (name,data)=>{
    assert(/^[a-z0-9_.-]+$/i.test(name)&&!name.startsWith('.'));
    const p=path.join(verify(out,true),name);
    fs.writeFileSync(p,Buffer.isBuffer(data)||typeof data==='string'?data:JSON.stringify(data,null,2)+'\n',{flag:'wx'});
    return p;
  };
}
