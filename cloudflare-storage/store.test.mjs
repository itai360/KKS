import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from './store.mjs';
class Bucket {
  objects=new Map();
  serial=0;
  async head(key){return this.objects.get(key)??null;}
  async get(key){return this.objects.get(key)??null;}
  async put(key,body,options={}){
    const old=this.objects.get(key), h=options.onlyIf;
    if(h?.get('If-None-Match')==='*'&&old)return null;
    if(h?.has('If-Match')&&h.get('If-Match')!==old?.httpEtag)return null;
    const obj={httpEtag:'"'+(++this.serial)+'"',customMetadata:options.customMetadata,json:async()=>JSON.parse(body),text:async()=>body};
    this.objects.set(key,obj);return obj;
  }
  async delete(key){this.objects.delete(key);}
}
test('state bootstrap, fetch and stale write protection',async()=>{
  const s=createStore(new Bucket());
  assert.equal(await s.kks_version(),null);
  assert.equal(await s.kks_save({p_expected:0,p_data:'one'}),true);
  assert.equal(await s.kks_save({p_expected:0,p_data:'other'}),false);
  assert.deepEqual(await s.kks_fetch({p_have:1}),{version:1});
  assert.deepEqual(await s.kks_fetch({p_have:0}),{version:1,data:'one'});
  const writes=await Promise.all([s.kks_save({p_expected:1,p_data:'two'}),s.kks_save({p_expected:1,p_data:'other'})]);
  assert.equal(writes.filter(Boolean).length,1);
  assert.equal(await s.kks_version(),2);
});
test('file operations preserve existing contract',async()=>{
  const s=createStore(new Bucket());
  await s.kks_put_file({p_name:'a/b',p_data:'abc'});
  assert.equal(await s.kks_get_file({p_name:'a/b'}),'abc');
  await s.kks_delete_file({p_name:'a/b'});
  assert.equal(await s.kks_get_file({p_name:'a/b'}),null);
});
