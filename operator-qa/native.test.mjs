import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {createNative,payoutUnits} from '../agency-runtime.mjs';
import {startProtocolFixture,operatorSession,TOKEN} from './fixture.mjs';
const spin=(p={})=>({request_id:randomUUID(),bet:'2',ante:false,buy_bonus:false,release_id:'bundled',...p});
async function fixture(t,options){const f=await startProtocolFixture(options);t.after(()=>f.close());return f;}
async function cookie(f){const r=await f.request('launch',{token:TOKEN});assert.equal(r.status,200,JSON.stringify(r.data));return r.cookie;}
const rows=(f,sql)=>{const db=new DatabaseSync(f.env.LEGEND_AGENCY_DB_PATH,{readOnly:true});try{return db.prepare(sql).all();}finally{db.close();}};
test('real native HTTP signs agency.v2 and commits authoritative outcome before one debit/credit',async t=>{
 const f=await fixture(t),auth=await cookie(f),p=spin();
 f.controls.beforeReserve=payload=>{const [r]=rows(f,'SELECT * FROM rounds');assert.equal(r.state,'intent');assert.equal(r.id,payload.round_ref);assert.equal(r.stake,payload.stake);assert.equal(r.max_payout,payload.max_payout);assert.equal(JSON.parse(r.result_json).request_id,p.request_id);};
 const r=await f.request('spin',p,auth);assert.equal(r.status,200,JSON.stringify(r.data));assert.equal(r.data.cost_minor,'200');assert.equal(r.data.payout_minor,String(payoutUnits('2',r.data.round.winX,2)));assert.equal(r.data.state.balance_minor,String(10000000n-200n+BigInt(r.data.payout_minor)));assert.equal(r.data.state.xdplay_display_session.currency_display.display.rate.numerator,'3');
 for(const key of ['initialSeed','rngStateStart','rngStateEnd'])assert.equal(r.data.round[key],null);assert.ok(r.data.round.base);assert.equal(r.data.round.rng,'server-seeded-research-engine');
 assert.deepEqual(f.calls.map(c=>c.action),['redeem','status','reserve','settle','status']);assert.equal(new Set(f.calls.map(c=>c.nonce)).size,f.calls.length);
 const again=await f.request('spin',p,auth);assert.deepEqual(again.data,r.data);assert.equal(f.wallet.prepare('SELECT count(*) n FROM effects').get().n,2);assert.equal(rows(f,'SELECT count(*) n FROM rounds')[0].n,1);
});
test('parallel duplicates share one outcome and client payout/seed/balance injection is rejected',async t=>{
 const f=await fixture(t),auth=await cookie(f),p=spin();const [a,b]=await Promise.all([f.request('spin',p,auth),f.request('spin',p,auth)]);assert.equal(a.status,200);assert.equal(b.status,200);assert.deepEqual(a.data.round,b.data.round);assert.equal(f.wallet.prepare('SELECT count(*) n FROM effects').get().n,2);
 assert.equal((await f.request('spin',{...p,bet:'4'},auth)).status,409);
 for(const patch of [{payout:'999'},{seed:4},{balance:'999'},{result:{winX:1000}},{operator_id:'op_other'}])assert.equal((await f.request('spin',{...spin(),...patch},auth)).status,422);
 assert.equal(rows(f,'SELECT count(*) n FROM rounds')[0].n,1);
});
for(const uncertain of ['dropReserve','dropSettle'])test('lost '+uncertain+' acknowledgement survives restart with status reconciliation',async t=>{
 const f=await fixture(t),auth=await cookie(f),p=spin();f.controls[uncertain]=true;assert.equal((await f.request('spin',p,auth)).status,503);const [before]=rows(f,'SELECT * FROM rounds');assert.equal(before.state,uncertain==='dropReserve'?'intent':'reserved');
 await f.restart();const r=await f.request('spin',p,auth);assert.equal(r.status,200,JSON.stringify(r.data));assert.equal(r.data.id,before.id);assert.deepEqual(r.data.round,JSON.parse(before.result_json).round);assert.equal(rows(f,'SELECT result_json FROM rounds')[0].result_json,before.result_json);
 assert.equal(f.wallet.prepare('SELECT count(*) n FROM effects').get().n,2);for(const action of ['round-status','reserve','settle'])assert.equal(f.calls.filter(c=>c.action===action).length,1);
});
test('pending outcome blocks new rounds and recovers settlement after session expiry',async t=>{
 let now=Date.now();const f=await fixture(t,{clock:()=>now}),auth=await cookie(f);f.controls.failSettle=true;assert.equal((await f.request('spin',spin(),auth)).status,503);assert.equal((await f.request('spin',spin(),auth)).status,409);now+=1000000;f.controls.failSettle=false;assert.equal((await f.request('spin',spin(),auth)).status,409);await f.native.test.recover();assert.equal(rows(f,'SELECT state FROM rounds')[0].state,'settled');assert.equal(f.wallet.prepare('SELECT count(*) n FROM effects').get().n,2);
});
test('status not_found retries exact saved request; conflicting status cannot change outcome',async t=>{
 const f=await fixture(t),auth=await cookie(f),p=spin();f.controls.dropReserveBefore=true;assert.equal((await f.request('spin',p,auth)).status,503);const [intent]=rows(f,'SELECT * FROM rounds');assert.equal(f.wallet.prepare('SELECT count(*) n FROM effects').get().n,0);
 f.controls.failSettle=true;assert.equal((await f.request('spin',p,auth)).status,503);const retries=f.calls.filter(c=>c.action==='reserve');assert.equal(retries.length,2);assert.deepEqual(retries[0].payload,retries[1].payload);assert.notEqual(retries[0].nonce,retries[1].nonce);
 for(const patch of [{tenant_id:'op_other'},{session_id:'ss_other'},{game:'uno-luck'},{stake:'999'},{payout:'999',evidence:'forged'},{pending_action:'void'}]){f.controls.roundStatusPatch=patch;assert.equal((await f.request('spin',p,auth)).status,503);assert.equal(rows(f,'SELECT result_json FROM rounds')[0].result_json,intent.result_json);assert.equal(f.wallet.prepare('SELECT count(*) n FROM effects').get().n,1);}
 f.controls.roundStatusPatch=null;f.controls.failSettle=false;assert.equal((await f.request('spin',p,auth)).status,200);assert.equal(f.wallet.prepare('SELECT count(*) n FROM effects').get().n,2);
});
test('lost reserve response is reconciled after expiry without another debit',async t=>{
 let now=Date.now();const f=await fixture(t,{clock:()=>now}),auth=await cookie(f);f.controls.dropReserve=true;assert.equal((await f.request('spin',spin(),auth)).status,503);now+=1000000;await f.native.test.recover();assert.equal(rows(f,'SELECT state FROM rounds')[0].state,'settled');assert.equal(f.calls.filter(c=>c.action==='reserve').length,1);assert.equal(f.wallet.prepare('SELECT count(*) n FROM effects').get().n,2);
});
test('definitive reserve rejection stays terminal for its request',async t=>{
 const f=await fixture(t),auth=await cookie(f),p=spin();f.controls.reserveReject=409;assert.equal((await f.request('spin',p,auth)).status,409);assert.equal(rows(f,'SELECT state FROM rounds')[0].state,'failed');f.controls.reserveReject=null;assert.equal((await f.request('spin',p,auth)).status,409);assert.equal((await f.request('spin',spin(),auth)).status,200);assert.equal(f.wallet.prepare("SELECT count(*) n FROM effects WHERE action='debit'").get().n,1);
});
test('wrong game/operator/Core/environment/identity/currency/expiry and synthetic sessions fail closed',async t=>{
 const f=await fixture(t);for(const patch of [{game:'uno-luck'},{operator_id:'op_other'},{environment:'production'},{core_deployment_id:'other-core'},{player_id:''},{xdplay_player_id:''},{player_fingerprint:''},{currency:'OTHER'},{coin_scale:3},{expires_at:new Date(Date.now()-1000).toISOString()},{v2_synthetic_only:true},{v2_session_kind:undefined},{commercial_invoice_eligible:true},{currency_display:null}]){f.controls.redeemPatch=patch;assert.equal((await f.request('launch',{token:TOKEN})).status,409,JSON.stringify(patch));}assert.equal(rows(f,'SELECT count(*) n FROM launches')[0].n,0);assert.equal(f.wallet.prepare('SELECT count(*) n FROM effects').get().n,0);
});
test('status changes to pinned currency or identity stop before reserve',async t=>{
 const f=await fixture(t),auth=await cookie(f);for(const patch of [{session_id:'ss_other'},{tenant_id:'op_other'},{player_id:'pl_other'},{currency:'OTHER'},{xdplay_player_id:'xp_other'},{player_fingerprint:'xf_other'},{session_expired:true},{balance:'-1'},{currency_display:{...operatorSession().currency_display,version:2}}]){f.controls.statusPatch=patch;assert.equal((await f.request('spin',spin(),auth)).status,409);}assert.equal(rows(f,'SELECT count(*) n FROM rounds')[0].n,0);assert.equal(f.calls.filter(c=>c.action==='reserve').length,0);
});
test('same-origin, session boundaries, authentication and missing reset API are enforced',async t=>{
 const f=await fixture(t),auth=await cookie(f),p=spin();assert.equal((await f.request('spin',p)).status,401);assert.equal((await f.request('spin',p,auth,{headers:{Origin:'https://attacker.example'}})).status,403);assert.equal((await f.request('spin',p,auth,{headers:{'X-Legend-Client':''}})).status,403);assert.equal((await f.request('spin',p,auth)).status,200);
 const token=TOKEN+'2';f.tokens.set(token,{...f.session,session_id:'ss_other'});const launched=await f.request('launch',{token});assert.equal(launched.status,200);assert.equal((await f.request('spin',p,launched.cookie)).status,409);assert.equal((await f.request('reset',{},auth)).status,404);assert.equal((await f.request('state',undefined,launched.cookie)).data.history.length,0);
});
test('deployment identity is immutable and production cannot use a sandbox Core',async t=>{
 const f=await fixture(t);assert.throws(()=>createNative({env:{...f.env,AGENCY_CORE_DEPLOYMENT_ID:'other-core'},releases:{live:async()=>null}}),/IDENTITY_MISMATCH/);
 const production=createNative({env:{...f.env,AGENCY_ENVIRONMENT:'production',LEGEND_AGENCY_DB_PATH:f.env.LEGEND_AGENCY_DB_PATH+'.production'},releases:{live:async()=>null}});try{await assert.rejects(production.test.redeem(TOKEN),e=>e.status===401);assert.equal(production.health().production_enabled,true);}finally{production.close();}assert.equal(f.calls.length,0);assert.equal(createNative({env:{}}).enabled,false);assert.throws(()=>createNative({env:{...f.env,AGENCY_CORE_DEPLOYMENT_ID:''}}),/Explicit/);
});
test('per-tab header blocks a replaced cookie before any wallet callback',async t=>{
 const f=await fixture(t),first=await cookie(f),token=TOKEN+'_operator2';f.tokens.set(token,{...f.session,tenant_id:'op_other',operator_id:'op_other',player_id:'pl_other',session_id:'ss_other',xdplay_player_id:'xp_other',player_fingerprint:'xf_other'});const launch=await f.request('launch',{token});assert.equal(launch.status,200);const before=f.calls.length;
 for(const [path,p] of [['context',undefined],['state',undefined],['spin',spin()]]){assert.equal((await f.request(path,p,first,{headers:{'X-XDPLAY-Session':''}})).status,409);assert.equal((await f.request(path,p,launch.cookie,{headers:{'X-XDPLAY-Session':'ss_fixture'}})).status,409);}assert.equal(f.calls.length,before);assert.equal(rows(f,'SELECT count(*) n FROM rounds')[0].n,0);
});
test('inherited engine/config bytes and explicitly recorded SDK adaptation match source pins',async()=>{
 const proof=JSON.parse(await readFile(new URL('./source-proof.json',import.meta.url),'utf8'));
 const adaptation=JSON.parse(await readFile(new URL('./sdk-preproduction-adaptation.json',import.meta.url),'utf8'));
 assert.equal(createHash('sha256').update(await readFile(new URL('./source-proof.json',import.meta.url))).digest('hex'),adaptation.historical_source_proof_sha256);
 assert.equal(adaptation.base_commit,'b242cf1bf8c44843a30ca29ac0aeba6c909eedbf');
 for(const [file,expected] of Object.entries({...proof.unchanged_math_sha256,'play/xdplay-sdk/currency-display.mjs':proof.operator_sdk.sha256['currency-display.mjs'],...adaptation.adapted_sha256}))assert.equal(createHash('sha256').update(await readFile(new URL('../'+file,import.meta.url))).digest('hex'),expected,file);
 assert.equal(proof.local_protocol_fixture_is_hosted_proof,false);
});
