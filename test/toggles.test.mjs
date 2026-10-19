import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toggleView } from '../public/toggles.mjs';
test('generic state labels default to On and Off',()=>{
  assert.deepEqual(toggleView({available:true,on:true}),{known:true,on:true,state:'on',label:'On'});
  assert.deepEqual(toggleView({available:true,on:false}),{known:true,on:false,state:'off',label:'Off'});
});
test('unknown, disconnected and in-flight states never claim On or Off',()=>{
  for(const state of [undefined,{available:false,on:false},{available:true,on:'true'}, {available:true,on:null}]) {
    assert.deepEqual(toggleView(state),{known:false,on:null,state:'unknown',label:'Unavailable'});
  }
  assert.deepEqual(toggleView({available:true,on:true},{online:false}),{known:false,on:null,state:'unknown',label:'Offline'});
  assert.deepEqual(toggleView({available:true,on:false},{busy:true}),{known:false,on:null,state:'unknown',label:'Updating…'});
});
