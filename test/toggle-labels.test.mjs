import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toggleView } from '../public/toggles.mjs';
test('custom labels change only presentation and unknown never adopts either label',()=>{
 assert.equal(toggleView({available:true,on:true},{onLabel:'Live',offLabel:'Quiet'}).label,'Live');
 assert.equal(toggleView({available:true,on:false},{onLabel:'Live',offLabel:'Quiet'}).label,'Quiet');
 assert.equal(toggleView({available:false,on:null},{onLabel:'Live',offLabel:'Quiet'}).label,'Unavailable');
});
