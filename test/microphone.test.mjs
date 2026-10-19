import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { createDeckServer } from '../src/server.mjs';
import { fakeWpctl } from './helpers/fake-wpctl.mjs';
const adminToken='a'.repeat(64), deviceToken='d'.repeat(64);
async function fixture(t, options={}) {
  const dir=await mkdtemp(join(process.cwd(),'.test-mic-'));
  const audio=await fakeWpctl(join(dir,'audio'));
  const server=await createDeckServer({dataDir:join(dir,'data'),adminToken,deviceToken,commandEnv:audio.env,microphoneCacheMs:0,...options});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));await rm(dir,{recursive:true,force:true});});
  const request=async(path,{token=deviceToken,method='GET',body}={})=>{
    const response=await fetch(`http://127.0.0.1:${server.address().port}`+path,{method,headers:{Authorization:`Bearer ${token}`,...(body===undefined?{}:{'Content-Type':'application/json'})},body:body===undefined?undefined:JSON.stringify(body)});
    return {status:response.status,body:await response.json()};
  };
  const config=()=>request('/api/config',{token:adminToken});
  const save=body=>request('/api/config',{token:adminToken,method:'PUT',body});
  const initial=(await config()).body;
  return {audio,request,config,save,initial};
}
function toggle(config) {
  return {...config,actions:[{id:'a-mic',type:'toggle',target:'default-microphone'}],buttons:[{id:'mic',label:'Main mic',icon:'✦',color:'#59e1c5',x:0,y:0,actionId:'a-mic'}]};
}
const known=on=>({available:true,on,name:'Test microphone'});
const unavailable={available:false,on:null,name:null,error:'Main microphone is unavailable. Check wpctl and WirePlumber.'};

test('configured toggle reads actual state and external changes without mutating configuration',async t=>{
  const f=await fixture(t);
  assert.deepEqual(await f.request('/api/state'),{status:200,body:{revision:0,states:{}}});
  assert.equal(f.audio.status().calls.length,0);
  assert.equal((await f.save(toggle(f.initial))).status,200);
  assert.deepEqual(await f.request('/api/state'),{status:200,body:{revision:1,states:{mic:known(false)}}});
  f.audio.change({muted:false});
  assert.deepEqual((await f.request('/api/state')).body.states.mic,known(true));
  assert.equal((await f.config()).body.revision,1);
  assert.equal((await f.request('/api/deck')).body.buttons[0].control,'toggle');
  assert.equal(f.audio.status().calls.some(args=>args[0]==='set-mute'),false);
});

test('desired-state activation explicitly unmutes/mutes and repeated requests cannot invert the result',async t=>{
  const f=await fixture(t); await f.save(toggle(f.initial));
  assert.deepEqual(await f.request('/api/activate/mic',{method:'POST',body:{on:true}}),{status:200,body:{ok:true,state:known(true),states:{mic:known(true)},revision:1}});
  assert.equal(f.audio.status().muted,false);
  assert.deepEqual(f.audio.status().calls.filter(a=>a[0]==='set-mute'),[['set-mute','121','0']]);
  assert.equal((await f.request('/api/activate/mic',{method:'POST',body:{on:true}})).status,200);
  assert.equal(f.audio.status().calls.filter(a=>a[0]==='set-mute').length,1);
  assert.deepEqual(await f.request('/api/activate/mic',{method:'POST',body:{on:false}}),{status:200,body:{ok:true,state:known(false),states:{mic:known(false)},revision:1}});
  assert.equal(f.audio.status().muted,true);
  assert.deepEqual(f.audio.status().calls.filter(a=>a[0]==='set-mute'),[['set-mute','121','0'],['set-mute','121','1']]);
  assert.equal((await f.config()).body.revision,1);
});

test('unavailable, malformed or timed-out probes never unmute and return unknown rather than invented state',async t=>{
  const f=await fixture(t,{microphoneTimeoutMs:150}); await f.save(toggle(f.initial));
  for(const failure of [{fail:'inspect'},{wrongClass:true},{badVolume:true},{hang:'inspect'},{oversize:'inspect'}]) {
    f.audio.change({fail:null,wrongClass:false,badVolume:false,hang:null,oversize:null,...failure});
    assert.deepEqual((await f.request('/api/state')).body.states.mic,unavailable);
    assert.deepEqual(await f.request('/api/activate/mic',{method:'POST',body:{on:true}}),{status:422,body:{error:unavailable.error}});
    assert.equal(f.audio.status().muted,true);
    assert.equal(f.audio.status().calls.some(args=>args[0]==='set-mute'),false);
    assert.equal((await f.config()).body.revision,1);
  }
});

test('write failures and unconfirmed results are errors, not fabricated microphone state',async t=>{
  const f=await fixture(t);await f.save(toggle(f.initial));
  f.audio.change({fail:'set-mute'});
  assert.deepEqual(await f.request('/api/activate/mic',{method:'POST',body:{on:true}}),{status:422,body:{error:'Could not change the main microphone.'}});
  assert.deepEqual((await f.request('/api/state')).body.states.mic,known(false));
  f.audio.change({fail:null,ignoreSet:true});
  assert.deepEqual(await f.request('/api/activate/mic',{method:'POST',body:{on:true}}),{status:422,body:{error:'Microphone state could not be confirmed.'}});
  assert.deepEqual((await f.request('/api/state')).body.states.mic,known(false));
});

test('default-source changes are detected before writes and do not target a different device',async t=>{
  const f=await fixture(t);await f.save(toggle(f.initial));f.audio.change({switchAfterVolume:true});
  assert.deepEqual(await f.request('/api/activate/mic',{method:'POST',body:{on:true}}),{status:422,body:{error:'Main microphone changed. Try again.'}});
  assert.equal(f.audio.status().calls.some(args=>args[0]==='set-mute'),false);
  assert.equal(f.audio.status().muted,true);
});

test('state/activation remain paired and validated; rejected requests leave stored state and audio unchanged',async t=>{
  const f=await fixture(t);const saved=await f.save(toggle(f.initial));
  assert.equal((await f.request('/api/state',{token:''})).status,401);
  assert.equal(f.audio.status().calls.length,0);
  for(const body of [{on:'true'},{on:true,command:'bad'},{on:true,target:'999'}]) {
    assert.deepEqual(await f.request('/api/activate/mic',{method:'POST',body}),{status:400,body:{error:'Use an empty object to toggle or an on boolean to set the state.'}});
    assert.deepEqual((await f.config()).body,saved.body);assert.equal(f.audio.status().calls.length,0);
  }
  const invalid=structuredClone(saved.body);invalid.actions[0].target='arbitrary';
  assert.equal((await f.save(invalid)).status,400);assert.deepEqual((await f.config()).body,saved.body);
  assert.equal((await f.request('/api/config',{method:'PUT',body:invalid})).status,403);
});

test('parallel taps are serialized and simultaneous state reads share the same bounded probe',async t=>{
  const f=await fixture(t,{microphoneCacheMs:1000});await f.save(toggle(f.initial));
  const reads=await Promise.all(Array.from({length:5},()=>f.request('/api/state')));
  assert.ok(reads.every(r=>r.status===200&&r.body.states.mic.on===false));
  assert.equal(f.audio.status().calls.filter(a=>a[0]==='inspect').length,1);
  f.audio.change({delaySet:100});
  const actions=await Promise.all([f.request('/api/activate/mic',{method:'POST',body:{on:true}}),f.request('/api/activate/mic',{method:'POST',body:{on:true}})]);
  assert.deepEqual(actions.map(r=>r.status).sort(),[200,409]);
  assert.equal(f.audio.status().calls.filter(a=>a[0]==='set-mute').length,1);
  assert.equal((await f.request('/api/state')).body.states.mic.on,true);
});
