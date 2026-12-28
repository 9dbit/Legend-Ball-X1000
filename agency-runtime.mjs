// Reconstructed Beta02 candidate: server outcomes, operator wallet via Core,
// persisted intent before network effects. Inherited research math is unchanged.
import {createHash,randomUUID,randomBytes} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {isAbsolute} from 'node:path';
import transport from './agency-wallet.cjs';
import {openBoundDatabase,validateRedeemed,nativeCookie,requestedIdentity,platformHealth} from './deployment-identity.mjs';
import {DurableWrites} from './durable-writes.mjs';
import math from './studio/math/engine.js';
import studioMath from './studio/math/studio_math.js';
import settings from './play/settings-model.js';
import {createOperatorGameDisplay} from './play/xdplay-sdk/game-display.mjs';

export const GAME_ID='legend-ball-x1000';
const COOKIE='legend_agency',BOOT_ID=randomUUID(),STARTED=performance.now();
const sha=x=>createHash('sha256').update(x).digest('hex');
const identifier=x=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{2,127}$/.test(x);
const unsigned=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,23})$/.test(x);
export class NativeError extends Error{constructor(status,message){super(message);this.status=status;}}
const fail=(status,code)=>{throw new NativeError(status,code);};
export function displayFields(session,clock=Date.now){
 try{return {xdplay_display_session:createOperatorGameDisplay(session,{gameId:GAME_ID,clock}).snapshot};}
 catch{fail(409,'INVALID_XDPLAY_OPERATOR_DISPLAY_SESSION');}
}
function decimal(value){
 if(typeof value!=='string'||!/^(0|[1-9][0-9]{0,15})(?:\.[0-9]{1,12})?$/.test(value))fail(422,'INVALID_DECIMAL_AMOUNT');
 const [whole,fraction='']=value.split('.');return {n:BigInt(whole+fraction),places:fraction.length};
}
export function amountUnits(value,scale,rounding='exact'){
 const {n,places}=decimal(value),num=n*10n**BigInt(scale),den=10n**BigInt(places),q=num/den,r=num%den;
 if(rounding==='exact'&&r)fail(422,'INEXACT_STAKE');
 return q+(rounding==='ceil'&&r?1n:rounding==='half_up'&&r*2n>=den?1n:0n);
}
export function payoutUnits(bet,multiplier,scale,rounding='half_up'){
 if(!Number.isFinite(multiplier)||multiplier<0)fail(503,'INVALID_SERVER_OUTCOME');
 const a=decimal(bet),b=decimal(multiplier.toFixed(10)),num=a.n*b.n*10n**BigInt(scale),den=10n**BigInt(a.places+b.places);
 return num/den+(rounding==='ceil'&&num%den?1n:rounding==='half_up'&&(num%den)*2n>=den?1n:0n);
}
export function credits(units,scale){const n=BigInt(units),factor=10n**BigInt(scale);return scale?`${n/factor}.${String(n%factor).padStart(scale,'0')}`:String(n);}

 function normalizeSession(s,id){
  if(!s||typeof s!=='object')return s;
  const environment=s.environment??id.environment;
  if(!['preproduction','production'].includes(environment))return s;
  const out={...s,environment,provider:s.provider??'soft-tech',
   deployment_id:s.deployment_id??id.core_deployment_id,core_deployment_id:s.core_deployment_id??id.core_deployment_id};
  if(!out.xdplay_player_id)out.xdplay_player_id='xp_'+sha('xdplay_player:'+out.player_id).slice(0,24);
  if(!out.player_fingerprint)out.player_fingerprint='xf_'+sha('xdplay_fp:'+out.player_id).slice(0,24);
  if(out.v2_session_kind===undefined)out.v2_session_kind='operator-sandbox';
  if(out.v2_synthetic_only===undefined)out.v2_synthetic_only=false;
  if(out.commercial_invoice_eligible===undefined)out.commercial_invoice_eligible=false;
  if(out.core_deployment_id===undefined&&out.deployment_id!==undefined)out.core_deployment_id=out.deployment_id;
  if(!out.currency_display)out.currency_display={version:1,transaction:{code:out.currency,scale:out.coin_scale},display:{code:out.currency,scale:out.coin_scale,rate:{numerator:'1',denominator:'1'},symbol:'COIN'},locale:'en-US',rounding:'HALF_UP'};
  return out;
 }
export function createNative({env=process.env,releases,clock=Date.now}={}){
 const mode=env.AGENCY_WALLET_MODE||'';
 if(!['','sandbox'].includes(mode))throw Error('Legend native mode supports sandbox only');
 if(!mode)return {enabled:false,health:()=>({native_provider_connected:false}),close(){},async handle(req,res,path){
  if(req.method!=='GET'||path!=='/api/agency/mode')return false;
  res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify({agency:false,native_provider_connected:false}));return true;
 }};
 if(!isAbsolute(env.LEGEND_AGENCY_DB_PATH||''))throw Error('Persistent LEGEND_AGENCY_DB_PATH required');
 if(!env.AGENCY_DEPLOYMENT_ID||!env.AGENCY_CORE_DEPLOYMENT_ID||!env.AGENCY_ENVIRONMENT)throw Error('Explicit native/Core deployment and environment required');
 const identity=requestedIdentity(env,GAME_ID);
 const playEnabled=['sandbox','preproduction','production'].includes(identity.environment);
 const requirePlay=()=>{if(!playEnabled)fail(423,'PRODUCTION_RELEASE_GATES_PENDING');};
 const client=transport.createAgencyWallet({environment:identity.environment,audience:identity.core_deployment_id,origin:env.AGENCY_WALLET_ORIGIN,keyId:env.AGENCY_WALLET_KEY_ID,secret:env.AGENCY_WALLET_SECRET,allowLocal:env.AGENCY_WALLET_LOCAL_QA==='1'});
 const {db}=openBoundDatabase(env.LEGEND_AGENCY_DB_PATH,env,GAME_ID);
 db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON;
 CREATE TABLE IF NOT EXISTS launches(cookie_hash TEXT PRIMARY KEY,session_json TEXT NOT NULL,created_at INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS rounds(id TEXT PRIMARY KEY,actor TEXT NOT NULL,session_id TEXT NOT NULL,request_id TEXT NOT NULL,payload_hash TEXT NOT NULL,
 session_json TEXT NOT NULL,stake TEXT NOT NULL,payout TEXT NOT NULL,max_payout TEXT NOT NULL,result_json TEXT NOT NULL,state TEXT NOT NULL DEFAULT 'intent',
 central_id TEXT,error_status INTEGER,created_at INTEGER NOT NULL,finished_at INTEGER,UNIQUE(actor,request_id));
 CREATE UNIQUE INDEX IF NOT EXISTS one_pending ON rounds(actor) WHERE state IN ('intent','reserved');`);
 const get=(sql,...args)=>db.prepare(sql).get(...args),all=(sql,...args)=>db.prepare(sql).all(...args);
 const journal=new DurableWrites(db,{fault:code=>new NativeError(503,code)});
 const write=(sql,...args)=>journal.run(()=>db.prepare(sql).run(...args));
 const queues=new Map();
 const serial=(key,fn)=>{const task=(queues.get(key)||Promise.resolve()).then(fn),tail=task.catch(()=>{});queues.set(key,tail);void tail.then(()=>{if(queues.get(key)===tail)queues.delete(key);});return task;};
 const df=(s)=>displayFields(normalizeSession(s,identity),clock);
 function validateSession(s){
  try{validateRedeemed(s,env,identity);}catch{fail(409,'CORE_DEPLOYMENT_IDENTITY_MISMATCH');}
  if(![s?.tenant_id,s?.operator_id,s?.player_id,s?.session_id].every(identifier)||s.tenant_id!==s.operator_id||(env.AGENCY_OPERATOR_ID&&s.operator_id!==env.AGENCY_OPERATOR_ID)||!Number.isInteger(s.coin_scale)||s.coin_scale<0||s.coin_scale>8)fail(409,'INVALID_SESSION_BINDING');
  df(s);return s;
 }
 function session(raw){
  requirePlay();if(!/^[a-f0-9]{64}$/.test(raw||''))fail(401,'OPEN_LEGEND_FROM_OPERATOR');
  const row=get('SELECT * FROM launches WHERE cookie_hash=? AND created_at>?',sha(raw),clock()-86400000);
  if(!row)fail(401,'NATIVE_SESSION_REQUIRED');const s=validateSession(JSON.parse(row.session_json));return {s,actor:s.tenant_id+':'+s.player_id};
 }
 const forSession=(raw,fn)=>{const {s,actor}=session(raw);return serial('player:'+actor,()=>{validateSession(s);return fn(s,actor);});};
 const launch=token=>serial('launch:'+sha(String(token??'')),()=>redeem(token));
 async function call(action,payload){try{return await client[action](payload);}catch(error){if(error instanceof transport.AgencyWalletError)throw error;fail(503,'WALLET_CONNECTION_UNKNOWN_RETRY_SAME_REQUEST');}}
 async function currentConfig(){
  const release=await releases.live();const cfg=release?.project?.math||JSON.parse(readFileSync(new URL('./play/config.js',import.meta.url),'utf8').replace(/^window\.SlotGameConfig\s*=\s*/,'').trim().replace(/;$/,''));
  math.validateConfig(cfg);return {release,cfg,id:release?.id||'bundled',hash:sha(JSON.stringify({cfg,jackpot:release?.project?.jackpot||null}))};
 }
 async function redeem(token){
  requirePlay();if(typeof token!=='string'||!/^[A-Za-z0-9_-]{30,120}$/.test(token))fail(422,'INVALID_LAUNCH_TOKEN');
  let s;try{s=await client.redeem(token,'legend-redeem-'+sha(token));}catch(error){fail(error instanceof transport.AgencyWalletError&&error.status<500?error.status:503,'LAUNCH_REJECTED_OR_PENDING');}
  validateSession(s);const cookie=nativeCookie(token,env,identity),old=get('SELECT session_json FROM launches WHERE cookie_hash=?',sha(cookie));
  if(old&&old.session_json!==JSON.stringify(s))fail(409,'LAUNCH_SESSION_CHANGED');
  await write('INSERT INTO launches VALUES(?,?,?) ON CONFLICT(cookie_hash) DO NOTHING',sha(cookie),JSON.stringify(s),clock());return {cookie,session:s};
 }
 async function advance(roundId,{freshIntent=false}={}){
  let row=get('SELECT * FROM rounds WHERE id=?',roundId);if(row.state==='failed')fail(row.error_status,'RESERVE_REJECTED');
  const s=JSON.parse(row.session_json),evidence='legend-native-v1:'+sha(row.result_json);
  if(!freshIntent&&['intent','reserved'].includes(row.state)){
   let remote;try{remote=await call('roundStatus',{tenant_id:s.tenant_id,session_id:s.session_id,round_ref:row.id});}catch{fail(503,'ROUND_STATUS_UNKNOWN_RETRY_SAME_REQUEST');}
   if(!remote||remote.tenant_id!==s.tenant_id||remote.session_id!==s.session_id||remote.game!==GAME_ID||remote.round_ref!==row.id)fail(503,'ROUND_STATUS_SCOPE_MISMATCH');
   if(remote.status==='not_found'){if(row.state!=='intent')fail(503,'RESERVED_ROUND_MISSING_AT_CORE');}
   else{
    if(!identifier(remote.id)||remote.currency!==s.currency||remote.coin_scale!==s.coin_scale||remote.stake!==row.stake||remote.max_payout!==row.max_payout||(row.central_id&&row.central_id!==remote.id))fail(503,'ROUND_STATUS_BINDING_MISMATCH');
    if(['rejected','voided'].includes(remote.status)){await write("UPDATE rounds SET state='failed',error_status=409 WHERE id=?",roundId);fail(409,'CORE_ROUND_REJECTED_OR_VOIDED');}
    if(remote.pending_action==='void')fail(503,'CORE_REVERSAL_PENDING');
    if(remote.payout!==null&&(remote.payout!==row.payout||remote.evidence!==evidence))fail(503,'ROUND_STATUS_OUTCOME_MISMATCH');
    if(remote.status==='settled'){
     if(remote.payout!==row.payout)fail(503,'ROUND_STATUS_OUTCOME_MISSING');
     await write("UPDATE rounds SET state='settled',central_id=?,finished_at=? WHERE id=?",remote.id,clock(),roundId);return get('SELECT * FROM rounds WHERE id=?',roundId);
    }
    if(remote.status==='reserved'){await write("UPDATE rounds SET state='reserved',central_id=? WHERE id=?",remote.id,roundId);row=get('SELECT * FROM rounds WHERE id=?',roundId);}
    else if(remote.status!=='intent'||row.state!=='intent')fail(503,'ROUND_STATUS_INVALID_STATE');
   }
  }
  if(row.state==='intent'){
   let result;try{result=await call('reserve',{tenant_id:s.tenant_id,session_id:s.session_id,round_ref:row.id,stake:row.stake,max_payout:row.max_payout});}
   catch(error){if(error instanceof transport.AgencyWalletError){if(error.status>=400&&error.status<500&&![408,429].includes(error.status))await write("UPDATE rounds SET state='failed',error_status=? WHERE id=?",error.status,roundId);fail(error.status<500?error.status:503,'RESERVE_REJECTED_OR_PENDING');}throw error;}
   if(!identifier(result?.id)||result.round_ref!==row.id||result.currency!==s.currency||result.stake!==row.stake)fail(503,'INVALID_CORE_RESERVE_RESPONSE');
   await write("UPDATE rounds SET state='reserved',central_id=? WHERE id=?",result.id,roundId);row=get('SELECT * FROM rounds WHERE id=?',roundId);
  }
  if(row.state==='reserved'){
   try{const settled=await call('settle',{tenant_id:s.tenant_id,round_id:row.central_id,payout:row.payout,evidence});if(settled?.id!==row.central_id||settled.status!=='settled'||settled.payout!==row.payout)throw Error('INVALID_CORE_SETTLEMENT_RESPONSE');}
   catch{fail(503,'SETTLEMENT_PENDING_OUTCOME_SAVED');}
   await write("UPDATE rounds SET state='settled',finished_at=? WHERE id=?",clock(),roundId);row=get('SELECT * FROM rounds WHERE id=?',roundId);
  }
  return row;
 }
 const context=s=>({...df(s),navigation:s.navigation||null,session_expires_at:s.expires_at,session_expired:false});
 function validateStatus(s,b){
  if(!b||['tenant_id','session_id','player_id','game','currency','coin_scale','expires_at'].some(key=>b[key]!==s[key])||b.session_expired!==false||!unsigned(b.balance)||!unsigned(b.reserved))fail(409,'CORE_STATUS_SESSION_MISMATCH');
  if(JSON.stringify(df(s))!==JSON.stringify(df(b)))fail(409,'CORE_DISPLAY_SESSION_CHANGED');
 }
 const resultView=row=>({...JSON.parse(row.result_json),id:row.id,payout_minor:row.payout,cost_minor:row.stake});
 async function snapshot(s,actor){
  const pending=get("SELECT id FROM rounds WHERE actor=? AND state IN ('intent','reserved')",actor);if(pending)await advance(pending.id);
  let status;try{status=await call('status',{tenant_id:s.tenant_id,session_id:s.session_id});}catch{fail(503,'CORE_BALANCE_UNAVAILABLE');}validateStatus(s,status);
  const cfg=await currentConfig();const history=all("SELECT * FROM rounds WHERE actor=? AND session_id=? AND state='settled' ORDER BY finished_at DESC LIMIT 30",actor,s.session_id).map(row=>({...resultView(row),payout:credits(row.payout,s.coin_scale),cost:credits(row.stake,s.coin_scale)}));
  return {...context(s),wallet:'operator-via-xdplay-core',simulation:true,coin_scale:s.coin_scale,balance_minor:status.balance,reserved_minor:status.reserved,balance:credits(status.balance,s.coin_scale),reserved:credits(status.reserved,s.coin_scale),release_id:cfg.id,config_hash:cfg.hash,history,policy:{rounding:'half_up',real_money:false,production_enabled:false}};
 }
 async function spin(s,actor,p){
  if(!p||typeof p!=='object'||Array.isArray(p)||Object.keys(p).some(key=>!['request_id','bet','ante','buy_bonus','release_id'].includes(key)))fail(422,'INVALID_SPIN_PAYLOAD');
  if(!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(p.request_id||'')||typeof p.ante!=='boolean'||typeof p.buy_bonus!=='boolean'||typeof p.release_id!=='string'||typeof p.bet!=='string')fail(422,'INVALID_SPIN_FIELDS');
  const payloadHash=sha(JSON.stringify({bet:p.bet,ante:p.ante,buy_bonus:p.buy_bonus,release_id:p.release_id}));let row=get('SELECT * FROM rounds WHERE actor=? AND request_id=?',actor,p.request_id);
  if(row&&(row.payload_hash!==payloadHash||row.session_id!==s.session_id))fail(409,'IDEMPOTENCY_SCOPE_MISMATCH');const freshIntent=!row;
  if(!row){
   if(get("SELECT id FROM rounds WHERE actor=? AND state IN ('intent','reserved')",actor))fail(409,'RECOVER_PENDING_ROUND_FIRST');
   await snapshot(s,actor);const {release,cfg,id,hash}=await currentConfig();if(p.release_id!==id)fail(409,'RELEASE_CHANGED_RELOAD_REQUIRED');
   if(p.ante&&p.buy_bonus)fail(422,'BUY_BONUS_WITH_ANTE_FORBIDDEN');
   if(!settings.combinations(p.ante).some(option=>option.base===Number(p.bet)))fail(422,'INVALID_BET');amountUnits(p.bet,s.coin_scale);
   const factor=p.buy_bonus?100:p.ante?1.25:1,stake=payoutUnits(p.bet,factor,s.coin_scale);
   if(amountUnits((Number(p.bet)*factor).toFixed(4),s.coin_scale)!==stake)fail(422,'INEXACT_STAKE');
   // Research generator remains unchanged; independent server seed per round.
   const seed=randomBytes(4).readUInt32BE(0),engine=release?studioMath.createStudioEngine(cfg,release.project.jackpot,seed):math.createEngine(cfg,seed);
   const generated=engine.playRound({trace:true,ante:p.ante,buyBonus:p.buy_bonus});const round={...generated,initialSeed:null,rngStateStart:null,rngStateEnd:null,rng:'server-seeded-research-engine'};
   const payout=payoutUnits(p.bet,round.winX,s.coin_scale),maximum=payoutUnits(p.bet,cfg.round_max_win_x,s.coin_scale,'ceil');if(payout>maximum)fail(503,'OUTCOME_EXCEEDS_RESERVED_LIABILITY');
   const roundId='legend-'+randomUUID(),result={request_id:p.request_id,round,bet:p.bet,ante:p.ante,buy_bonus:p.buy_bonus,release_id:id,config_hash:hash,rounding:'half_up'};
   await write('INSERT INTO rounds(id,actor,session_id,request_id,payload_hash,session_json,stake,payout,max_payout,result_json,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',roundId,actor,s.session_id,p.request_id,payloadHash,JSON.stringify(s),String(stake),String(payout),String(maximum),JSON.stringify(result),clock());row=get('SELECT * FROM rounds WHERE id=?',roundId);
  }
  row=await advance(row.id,{freshIntent});const state=await snapshot(s,actor);return {...resultView(row),payout:credits(row.payout,s.coin_scale),cost:credits(row.stake,s.coin_scale),state};
 }
 let recovering=false;
 async function recover(){if(!['sandbox','preproduction'].includes(identity.environment)||recovering)return;recovering=true;try{await Promise.allSettled(all("SELECT id,actor FROM rounds WHERE state IN ('intent','reserved') LIMIT 20").map(row=>serial('player:'+row.actor,()=>advance(row.id))));}finally{recovering=false;}}
 const timer=setInterval(()=>{void recover();},30000);timer.unref();
 async function handle(req,res,path){
  if(!path.startsWith('/api/agency/'))return false;
  const send=(status,value,headers={})=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...headers});res.end(JSON.stringify(value));};
  try{
   if(req.method==='GET'&&path==='/api/agency/mode'){send(200,{agency:true,environment:identity.environment,play_enabled:playEnabled});return true;}
   requirePlay();if(!['GET','POST'].includes(req.method))fail(405,'METHOD_NOT_ALLOWED');let data;
   if(req.method==='POST'){
    if(req.headers['x-legend-client']!=='agency-ui'||req.headers['sec-fetch-site']==='cross-site')fail(403,'SAME_ORIGIN_CLIENT_REQUIRED');
    if(req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host)fail(403,'SAME_ORIGIN_REQUEST_REQUIRED');
    if(!String(req.headers['content-type']).startsWith('application/json'))fail(415,'JSON_REQUIRED');let size=0;const parts=[];
    for await(const part of req){size+=part.length;if(size>4096)fail(413,'PAYLOAD_TOO_LARGE');parts.push(part);}try{data=JSON.parse(Buffer.concat(parts));}catch{fail(400,'INVALID_JSON');}
   }
   if(req.method==='POST'&&path==='/api/agency/launch'){
    if(!data||Object.keys(data).some(key=>key!=='token'))fail(422,'INVALID_LAUNCH_PAYLOAD');const result=await launch(data.token),secure=env.NODE_ENV==='production'||req.headers['x-forwarded-proto']==='https'||req.socket.encrypted;
    send(200,{ok:true,mode:identity.environment,session_id:result.session.session_id,...context(result.session)},{'Set-Cookie':`${COOKIE}=${result.cookie}; Path=/; HttpOnly; SameSite=Strict; Max-Age=86400${secure?'; Secure':''}`});return true;
   }
   const raw=(req.headers.cookie||'').split(';').map(v=>v.trim()).find(v=>v.startsWith(COOKIE+'='))?.slice(COOKIE.length+1);
   const result=await forSession(raw,async(s,actor)=>{
    if(req.headers['x-xdplay-session']!==s.session_id)fail(409,'NATIVE_SESSION_HEADER_MISMATCH');
    if(req.method==='GET'&&path==='/api/agency/context')return context(s);if(req.method==='GET'&&path==='/api/agency/state')return snapshot(s,actor);if(req.method==='POST'&&path==='/api/agency/spin')return spin(s,actor,data);fail(404,'ENDPOINT_NOT_FOUND');
   });send(200,result);
  }catch(error){send(error instanceof NativeError?error.status:500,{error:error instanceof NativeError?error.message:'NATIVE_WALLET_ERROR_RETRY_SAME_REQUEST'});}return true;
 }
 return {enabled:true,handle,health:()=>{get('SELECT 1');return {provider:'soft-tech',native_provider_connected:true,integration:'xdplay-operator-beta02',game:GAME_ID,environment:identity.environment,real_money:false,source_commit:env.RAILWAY_GIT_COMMIT_SHA||env.SOURCE_COMMIT||'',deployment_identity:{...identity,identity_bound:true,play_enabled:playEnabled},production_enabled:identity.environment==='production',database:'connected',replicas_supported:1,...platformHealth(env),pending_rounds:get("SELECT count(*) n FROM rounds WHERE state IN ('intent','reserved')").n,durable_journal:journal.status(),callback_transport:client.transportMetrics(),process_boot_id:BOOT_ID,uptime_seconds:Math.floor((performance.now()-STARTED)/1000),rng_qualified:false};},
 close(){clearInterval(timer);journal.close();db.close();},test:{redeem:launch,state:raw=>forSession(raw,snapshot),spin:(raw,p)=>forSession(raw,(s,a)=>spin(s,a,p)),recover}};
}
