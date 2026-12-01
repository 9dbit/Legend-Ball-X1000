import test from 'node:test';
import assert from 'node:assert/strict';
import {get} from 'node:http';
import {startDisplayHarness,syntheticSession,GAME_ID,NATIVE_SCALE} from './server.mjs';
import {nativeMinor} from './native-format.mjs';
import {createGameDisplay} from './vendor/game-display.mjs';
const env={NODE_ENV:'test',XDPLAY_NATIVE_DISPLAY_TEST_ONLY:'true'};
test('native conversion is exact in native minor units and rejects unsafe input',()=>{
 assert.equal(nativeMinor(100,NATIVE_SCALE),NATIVE_SCALE===2?'10000':'100');
 assert.equal(nativeMinor(0,NATIVE_SCALE),'0');
 if(NATIVE_SCALE===2)assert.equal(nativeMinor(0.1+0.2,2),'30');
 for(const value of [-1,NaN,Infinity,Number.MAX_SAFE_INTEGER,'100'])assert.throws(()=>nativeMinor(value,2));
 assert.throws(()=>nativeMinor(1.005,2),/INEXACT_NATIVE_AMOUNT/);
 assert.throws(()=>nativeMinor(1.5,0),/INEXACT_NATIVE_AMOUNT/);
 for(const scale of [0,2])assert.throws(()=>nativeMinor(1e-10,scale),/INEXACT_NATIVE_AMOUNT/);
});
test('shared renderer pins the game and immutable synthetic session',()=>{
 const session=syntheticSession();const display=createGameDisplay(session,{gameId:GAME_ID});
 assert.equal(display.format(NATIVE_SCALE===2?'10000':'100'),NATIVE_SCALE===2?'TD 150.00':'TD 1.50');
 session.currency_display.display.rate.numerator='999';
 assert.equal(display.format(NATIVE_SCALE===2?'10000':'100'),NATIVE_SCALE===2?'TD 150.00':'TD 1.50');
 for(const override of [{game_id:'uno-luck'},{expires_at:1},{environment:'production'},{v2_synthetic_only:false},{currency:'USD'}])
  assert.throws(()=>createGameDisplay({...syntheticSession(),...override},{gameId:GAME_ID}));
});
test('native harness refuses nonlocal runtime configuration',async()=>{
 for(const input of [{},{...env,NODE_ENV:'production'},{...env,RAILWAY_PROJECT_ID:'hosted'},{...env,DATABASE_URL:'postgres://unavailable'}])
  await assert.rejects(startDisplayHarness({env:input}),/LOCAL_TEST_ONLY/);
});
test('loopback session route serves actual UI only, with host and origin binding',async t=>{
 const h=await startDisplayHarness({env});t.after(()=>h.close());
 const endpoint=h.origin+'/__xdplay_test/session';
 const response=await fetch(endpoint),data=await response.json();
 assert.equal(response.status,200);assert.equal(data.game_id,GAME_ID);assert.equal(data.native_provider_connected,false);
 assert.equal(data.session.currency,'VCOIN');assert.ok(data.scripts.length>5);
 const page=await fetch(h.origin+h.entry);const html=await page.text();
 assert.match(html,/__xdplay_test\/bootstrap\.mjs/);assert.doesNotMatch(html,/<script[^>]+src=["'](?:app|game)\.js/);
 assert.equal(await new Promise((ok,no)=>get(endpoint,{headers:{Host:'foreign.invalid'}},res=>{res.resume();ok(res.statusCode);}).on('error',no)),403);
 assert.equal((await fetch(endpoint,{headers:{origin:'https://foreign.invalid'}})).status,403);
 assert.equal((await fetch(endpoint+'?session=arbitrary')).status,400);
 assert.equal((await fetch(endpoint,{method:'POST'})).status,405);
 assert.equal((await fetch(h.origin+'/server.mjs')).status,404);
 assert.equal((await fetch(h.origin+'/__xdplay_test/../../package.json')).status,404);
 assert.equal((await fetch(h.origin+'/__xdplay_test/vendor/game-display.mjs')).status,200);
});
