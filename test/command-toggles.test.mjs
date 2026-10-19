import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { createDeckServer } from '../src/server.mjs';
import { fakeToggle } from './helpers/fake-toggle.mjs';
import { fakeWpctl } from './helpers/fake-wpctl.mjs';
const admin='a'.repeat(64),device='d'.repeat(64);
async function fixture(t,options={}) {
 const dir=await mkdtemp(join(process.cwd(),'.test-command-toggle-'));
 const a=await fakeToggle(join(dir,'a'));const b=await fakeToggle(join(dir,'b'),true);const audio=await fakeWpctl(join(dir,'audio'));
 const server=await createDeckServer({dataDir:join(dir,'data'),adminToken:admin,deviceToken:device,commandEnv:audio.env,toggleCacheMs:0,...options});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{await new Promise(resolve=>server.close(resolve));await rm(dir,{recursive:true,force:true})});
 const request=async(path,{method='GET',body,token=device}={})=>{const response=await fetch(`http://127.0.0.1:${server.address().port}`+path,{method,headers:{Authorization:`Bearer ${token}`,...(body===undefined?{}:{'Content-Type':'application/json'})},body:body===undefined?undefined:JSON.stringify(body)});return{status:response.status,body:await response.json()}};
 const save=async(actions,buttons)=>{const old=(await request('/api/config',{token:admin})).body;return request('/api/config',{method:'PUT',token:admin,body:{...old,actions,buttons:buttons||actions.map((a,i)=>({id:a.id,label:a.id,icon:'✦',color:'#59e1c5',x:i,y:0,actionId:a.id}))}})};
 return {a,b,audio,request,save};
}
const action=(id,fake,two=false)=>({id,type:'toggle',stateCommand:fake.command('state'),commands:two?[fake.command('on'),fake.command('off')]:[fake.command('toggle')]});
const writes=fake=>fake.status().calls.filter(call=>call!=='state');

test('one configurable command toggles; empty-body activation works and explicit requests are idempotent',async t=>{
 const f=await fixture(t);assert.equal((await f.save([action('switch',f.a)],[])).status,200);
 assert.deepEqual((await f.request('/api/state')).body.states,{});assert.deepEqual(f.a.status().calls,[]);
 assert.equal((await f.save([action('switch',f.a)])).status,200);
 assert.equal((await f.request('/api/state')).body.states.switch.on,false);
 assert.equal((await f.request('/api/activate/switch',{method:'POST',body:{}})).status,200);
 assert.equal(f.a.status().on,true);assert.deepEqual(writes(f.a),['toggle']);
 assert.equal((await f.request('/api/activate/switch',{method:'POST',body:{on:true}})).status,200);
 assert.deepEqual(writes(f.a),['toggle']);
 assert.equal((await f.request('/api/activate/switch',{method:'POST',body:{on:false}})).status,200);
 assert.equal(f.a.status().on,false);assert.deepEqual(writes(f.a),['toggle','toggle']);
});

test('two commands mean On then Off; separate controls and shared-action updates stay independent',async t=>{
 const f=await fixture(t);assert.equal((await f.save([action('first',f.a,true),action('second',f.b,true)])).status,200);
 const before=await f.request('/api/state');assert.equal(before.body.states.first.on,false);assert.equal(before.body.states.second.on,true);
 const result=await f.request('/api/activate/first',{method:'POST',body:{on:true}});assert.equal(result.status,200);
 assert.deepEqual(Object.keys(result.body.states),['first']);assert.deepEqual(writes(f.a),['on']);assert.deepEqual(writes(f.b),[]);
 assert.equal((await f.request('/api/activate/first',{method:'POST',body:{on:false}})).status,200);assert.deepEqual(writes(f.a),['on','off']);
 f.b.patch({on:false});assert.equal((await f.request('/api/state')).body.states.second.on,false);
});

test('display labels round trip without changing the lowercase on/off protocol or stored revision',async t=>{
 const f=await fixture(t);const a=action('a',f.a);const button={id:'a',label:'A',icon:'✦',color:'#59e1c5',x:0,y:0,actionId:'a',onLabel:'Listening',offLabel:'Quiet'};
 assert.equal((await f.save([a],[button])).status,200);
 const deck=(await f.request('/api/deck')).body;assert.equal(deck.buttons[0].onLabel,'Listening');assert.equal(deck.buttons[0].offLabel,'Quiet');
 assert.equal((await f.request('/api/state')).body.states.a.on,false);f.a.patch({on:true});assert.equal((await f.request('/api/state')).body.states.a.on,true);
 assert.equal((await f.request('/api/config',{token:admin})).body.revision,1);
});

test('failed, unexpected or timed-out probes never run actions, and unconfirmed writes are errors',async t=>{
 const f=await fixture(t,{toggleProbeTimeoutMs:150});assert.equal((await f.save([action('a',f.a)])).status,200);
 for(const patch of [{output:'Listening'},{fail:'state'},{delay:1000}]) {
  f.a.patch({output:null,fail:null,delay:0,...patch});
  const state=(await f.request('/api/state')).body.states.a;assert.equal(state.available,false);assert.equal(state.on,null);
  assert.equal((await f.request('/api/activate/a',{method:'POST',body:{}})).status,422);assert.deepEqual(writes(f.a),[]);assert.equal(f.a.status().on,false);
 }
 f.a.patch({output:null,fail:null,delay:0,ignoreWrite:true});
 const result=await f.request('/api/activate/a',{method:'POST',body:{on:true}});assert.equal(result.status,422);assert.equal(result.body.error,'Toggle state could not be confirmed.');assert.equal(f.a.status().on,false);
});

test('invalid definitions and activation bodies preserve config and counters; unpaired devices cannot probe',async t=>{
 const f=await fixture(t);const valid=action('a',f.a);const saved=await f.save([valid]);assert.equal(saved.status,200);
 assert.equal((await f.request('/api/state',{token:''})).status,401);assert.deepEqual(f.a.status().calls,[]);
 for(const commands of [[],[...valid.commands,...valid.commands,...valid.commands],[{executable:'',args:[]}]]) assert.equal((await f.save([{...valid,commands}])).status,400);
 for(const body of [{on:'true'},{on:true,executable:'bad'},true]) assert.equal((await f.request('/api/activate/a',{method:'POST',body})).status,400);
 assert.deepEqual((await f.request('/api/config',{token:admin})).body,saved.body);assert.deepEqual(f.a.status().calls,[]);
});

test('legacy microphone records accept empty activation and preserve their saved schema',async t=>{
 const f=await fixture(t);const saved=await f.save([{id:'mic',type:'toggle',target:'default-microphone'}]);assert.equal(saved.status,200);
 assert.equal((await f.request('/api/activate/mic',{method:'POST',body:{}})).status,200);assert.equal(f.audio.status().muted,false);
 assert.deepEqual((await f.request('/api/config',{token:admin})).body,saved.body);
});

test('concurrent taps are excluded and cached reads coalesce for one command-defined toggle',async t=>{
 const f=await fixture(t,{toggleCacheMs:750});assert.equal((await f.save([action('a',f.a)])).status,200);
 await Promise.all(Array.from({length:4},()=>f.request('/api/state')));assert.deepEqual(f.a.status().calls,['state']);
 f.a.patch({delay:80});const results=await Promise.all([f.request('/api/activate/a',{method:'POST',body:{on:true}}),f.request('/api/activate/a',{method:'POST',body:{on:true}})]);
 assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);assert.deepEqual(writes(f.a),['toggle']);
});
