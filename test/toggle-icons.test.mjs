import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { createDeckServer } from '../src/server.mjs';
import { toggleView, toggleIcon } from '../public/toggles.mjs';
const svg = color => 'data:image/svg+xml;base64,' + Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="${color}" d="M2 2h20v20H2z"/></svg>`).toString('base64');
const onIcon = svg('#59e1c5'), offIcon = svg('#ffb0ba');
const token = 'a'.repeat(64), device = 'd'.repeat(64);
async function fixture(t) {
  const dir = await mkdtemp(join(process.cwd(), '.test-toggle-icons-'));
  let server;
  const start = async () => { server = await createDeckServer({ dataDir: dir, adminToken: token, deviceToken: device }); await new Promise(resolve => server.listen(0,'127.0.0.1',resolve)); };
  await start();
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await rm(dir,{recursive:true,force:true}); });
  const request = async (path, body, credential = token) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}` + path, { method: body === undefined ? 'GET' : 'PUT', headers: { Authorization: `Bearer ${credential}`, ...(body === undefined ? {} : {'Content-Type':'application/json'}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  return { request, restart: async () => { await new Promise(resolve => server.close(resolve)); await start(); } };
}
function config() {
  return { schemaVersion:1, revision:0, layout:{type:'grid',columns:4,rows:3}, buttons:[{id:'b',label:'Toggle',icon:'✦',iconSvg:onIcon,offIconSvg:offIcon,color:'#59e1c5',x:0,y:0,actionId:'a'}], actions:[{id:'a',type:'toggle',stateCommand:{executable:process.execPath,args:['-e','console.log("on")']},commands:[{executable:process.execPath,args:['-e','']}]}] };
}
test('icon follows known state and old buttons keep their original default',()=>{
 const button={iconSvg:onIcon,offIconSvg:offIcon};
 assert.equal(toggleIcon(button,toggleView({available:true,on:true})),onIcon);
 assert.equal(toggleIcon(button,toggleView({available:true,on:false})),offIcon);
 assert.equal(toggleIcon({iconSvg:onIcon},toggleView({available:true,on:false})),onIcon);
 assert.equal(toggleIcon(button,toggleView({available:false,on:null})),onIcon);
 assert.equal(toggleIcon(button,toggleView({available:true,on:false},{busy:true})),onIcon);
 assert.equal(toggleIcon(button,toggleView({available:true,on:false},{online:false})),onIcon);
});
test('both toggle icons survive save, paired deck reads and restart without changing actions',async t=>{
  const f=await fixture(t), original=config();const saved=await f.request('/api/config',original);
  assert.equal(saved.status,200);assert.equal(saved.body.buttons[0].iconSvg,onIcon);assert.equal(saved.body.buttons[0].offIconSvg,offIcon);assert.deepEqual(saved.body.actions,original.actions);
  assert.equal((await f.request('/api/deck',undefined,device)).body.buttons[0].offIconSvg,offIcon);
  await f.restart();assert.deepEqual((await f.request('/api/config')).body,saved.body);
});
test('invalid/oversized Off SVGs are rejected without changing saved config or revision',async t=>{
  const f=await fixture(t);const old=config();delete old.buttons[0].offIconSvg;
  const saved=await f.request('/api/config',old);assert.equal(saved.status,200);
  for(const bad of ['data:text/html;base64,PHNjcmlwdD4=', 'data:image/svg+xml;base64,?', 'data:image/svg+xml;base64,'+Buffer.from('<svg>'+ ' '.repeat(16384) +'</svg>').toString('base64')]) {
    const next=structuredClone(saved.body);next.buttons[0].offIconSvg=bad;
    assert.equal((await f.request('/api/config',next)).status,400);assert.deepEqual((await f.request('/api/config')).body,saved.body);
  }
  await f.restart();assert.deepEqual((await f.request('/api/config')).body,saved.body);
});
