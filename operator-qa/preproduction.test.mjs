// Real native runtime against a local signed protocol fixture, not hosted QA evidence.
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {createNative,displayFields} from '../agency-runtime.mjs';
import {startProtocolFixture,operatorSession,TOKEN} from './fixture.mjs';
const spin=()=>({request_id:randomUUID(),bet:'2',ante:false,buy_bonus:false,release_id:'bundled'});
async function fixture(t,options){const f=await startProtocolFixture(options);t.after(()=>f.close());return f;}
async function launch(f){const r=await f.request('launch',{token:TOKEN});assert.equal(r.status,200,JSON.stringify(r.data));return r;}
function rounds(f){const db=new DatabaseSync(f.env.LEGEND_AGENCY_DB_PATH,{readOnly:true});try{return db.prepare('SELECT * FROM rounds').all();}finally{db.close();}}
for(const environment of ['preproduction','production'])test(environment+' keeps its identity through launch, native spin, replay and restart',async t=>{
 const f=await fixture(t,{environment}),auth=await launch(f),request=spin();
 assert.equal(auth.data.mode,environment);assert.equal(auth.data.xdplay_display_session.environment,environment);
 const mode=await f.request('mode');assert.equal(mode.data.environment,environment);assert.equal(mode.data.play_enabled,true);
 const health=f.native.health();assert.equal(health.environment,environment);assert.equal(health.deployment_identity.play_enabled,true);
 assert.equal(health.production_enabled,environment==='production');assert.equal(health.real_money,false);
 const result=await f.request('spin',request,auth.cookie);assert.equal(result.status,200,JSON.stringify(result.data));
 assert.equal(f.wallet.prepare('SELECT count(*) n FROM effects').get().n,2);
 await f.restart();const replay=await f.request('spin',request,auth.cookie);
 assert.equal(replay.status,200,JSON.stringify(replay.data));assert.deepEqual(replay.data,result.data);
 assert.equal(f.wallet.prepare('SELECT count(*) n FROM effects').get().n,2);
});
for(const environment of ['preproduction','production'])test(environment+' accepts exact legacy Core response fields without changing denomination',async t=>{
 const session={...operatorSession(),environment};
 for(const key of ['xdplay_player_id','player_fingerprint','v2_session_kind','v2_synthetic_only','commercial_invoice_eligible','currency_display'])delete session[key];
 const f=await fixture(t,{environment,session}),auth=await launch(f);
 f.controls.statusPatch={operator_id:undefined,provider:undefined,environment:undefined,deployment_id:undefined,core_deployment_id:undefined};
 const result=await f.request('spin',spin(),auth.cookie);assert.equal(result.status,200,JSON.stringify(result.data));
 const display=result.data.state.xdplay_display_session;
 assert.equal(display.environment,environment);assert.equal(display.currency,session.currency);assert.equal(display.coin_scale,session.coin_scale);
 assert.deepEqual(display.currency_display.display.rate,{numerator:'1',denominator:'1'});
 assert.equal(result.data.cost_minor,'200');assert.equal(f.wallet.prepare('SELECT count(*) n FROM effects').get().n,2);
});
test('preproduction rejects cross-environment or unbound Core replies before persisting a launch',async t=>{
 const f=await fixture(t,{environment:'preproduction'});
 for(const patch of [{environment:'production'},{environment:'sandbox'},{environment:undefined},{core_deployment_id:'other-core'},{game:'uno-luck'},{v2_synthetic_only:true}]){
  f.controls.redeemPatch=patch;const reply=await f.request('launch',{token:TOKEN});assert.equal(reply.status,409,JSON.stringify(patch));
 }
 assert.equal(f.wallet.prepare('SELECT count(*) n FROM effects').get().n,0);
 const db=new DatabaseSync(f.env.LEGEND_AGENCY_DB_PATH,{readOnly:true});try{assert.equal(db.prepare('SELECT count(*) n FROM launches').get().n,0);}finally{db.close();}
 assert.throws(()=>createNative({env:{...f.env,AGENCY_ENVIRONMENT:'production'},releases:{live:async()=>null}}),/IDENTITY_MISMATCH/);
});
for(const uncertain of ['dropReserve','dropSettle'])test('preproduction recovers '+uncertain+' after expiry with the saved outcome and exactly one debit/credit',async t=>{
 let time=Date.now();const f=await fixture(t,{environment:'preproduction',clock:()=>time}),auth=await launch(f);
 f.controls[uncertain]=true;const request=spin();assert.equal((await f.request('spin',request,auth.cookie)).status,503);
 const before=rounds(f)[0];time+=1000000;await f.restart();await f.native.test.recover();
 const after=rounds(f)[0];assert.equal(after.state,'settled');assert.equal(after.id,before.id);assert.equal(after.result_json,before.result_json);
 assert.equal(f.wallet.prepare('SELECT count(*) n FROM effects').get().n,2);assert.equal(f.calls.filter(c=>c.action==='reserve').length,1);
 assert.equal((await f.request('spin',spin(),auth.cookie)).status,409);
});
test('display support for preproduction does not accept unknown environments or inconsistent operator bindings',()=>{
 const session={...operatorSession(),environment:'preproduction'};
 assert.equal(displayFields(session).xdplay_display_session.environment,'preproduction');
 for(const patch of [{environment:'staging'},{environment:''},{operator_id:'other-operator'},{v2_synthetic_only:true},{commercial_invoice_eligible:true}])assert.throws(()=>displayFields({...session,...patch}));
});
