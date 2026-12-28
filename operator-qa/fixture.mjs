// Local signed protocol fixture, not hosted Core or external operator proof.
import {createServer} from 'node:http';
import {createHash,createHmac,randomBytes,randomUUID,timingSafeEqual} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import {createNative} from '../agency-runtime.mjs';
import transport from '../agency-wallet.cjs';
export const TOKEN='legend_protocol_fixture_launch_token_00001';
export function operatorSession(now=Date.now()){
 return {tenant_id:'op_fixture',operator_id:'op_fixture',player_id:'pl_fixture',session_id:'ss_fixture',game:'legend-ball-x1000',coin_scale:2,currency:'VCOIN',provider:'soft-tech',environment:'sandbox',deployment_id:'core-protocol-fixture',core_deployment_id:'core-protocol-fixture',expires_at:new Date(now+900000).toISOString(),navigation:{home_url:'https://operator.example/',label:'Operator sandbox'},xdplay_player_id:'xp_fixture',player_fingerprint:'xf_fixture',v2_session_kind:'operator-sandbox',v2_synthetic_only:false,commercial_invoice_eligible:false,currency_display:{version:1,transaction:{code:'VCOIN',scale:2},display:{code:'TESTDISPLAY',scale:2,symbol:'TD',rate:{numerator:'3',denominator:'2'}},locale:'en-US',rounding:'HALF_UP'}};
}
async function listen(server){await new Promise((ok,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',ok);});return 'http://127.0.0.1:'+server.address().port;}
async function close(server){server.closeAllConnections();await new Promise(ok=>server.close(ok));}
export async function startProtocolFixture({clock=Date.now,environment='sandbox',session={...operatorSession(clock()),environment},nativeHttp=true}={}){
 const directory=await mkdtemp(join(tmpdir(),'legend-operator-qa-')),secret=randomBytes(32).toString('hex');
 const wallet=new DatabaseSync(join(directory,'protocol-wallet.sqlite'));
 wallet.exec(`CREATE TABLE account(balance TEXT NOT NULL); INSERT INTO account VALUES('10000000');
 CREATE TABLE rounds(id TEXT PRIMARY KEY,round_ref TEXT UNIQUE,stake TEXT NOT NULL,payout TEXT,state TEXT NOT NULL,max_payout TEXT,evidence TEXT);
 CREATE TABLE effects(round_ref TEXT NOT NULL,action TEXT NOT NULL,amount TEXT NOT NULL,UNIQUE(round_ref,action));`);
 const controls={dropReserve:false,dropReserveBefore:false,dropSettle:false,failSettle:false,reserveReject:null,roundStatusPatch:null,statusPatch:null,redeemPatch:null,beforeReserve:null};
 const calls=[],nonces=new Set(),tokens=new Map([[TOKEN,session]]),cookieSessions=new Map();let nativeServer,native,nativeOrigin;
 const fixtureServer=createServer(async(req,res)=>{
  const send=(status,payload)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(payload));};
  try{
   let body='';for await(const part of req)body+=part;
   const h=req.headers,hash=createHash('sha256').update(body).digest('hex'),expected=createHmac('sha256',secret).update(['agency.v2',environment,'core-protocol-fixture',req.method,req.url,h['x-agency-timestamp'],h['x-agency-nonce'],hash].join('\n')).digest('hex');
   if(h['x-agency-key']!=='engine-fixture'||h['x-agency-version']!=='2'||h['x-agency-environment']!==environment||h['x-agency-audience']!=='core-protocol-fixture'||!/^[a-f0-9]{64}$/.test(h['x-agency-signature']||'')||!timingSafeEqual(Buffer.from(expected),Buffer.from(h['x-agency-signature']))||nonces.has(h['x-agency-nonce'])||Math.abs(Date.now()/1000-Number(h['x-agency-timestamp']))>60)return send(401,{error:'BAD_AGENCY_SIGNATURE'});
   nonces.add(h['x-agency-nonce']);const action=req.url.split('/').at(-1),payload=JSON.parse(body);calls.push({action,payload,nonce:h['x-agency-nonce']});
   if(action==='redeem'){const found=tokens.get(payload.token);return found?send(200,{...found,...controls.redeemPatch}):send(401,{error:'INVALID_TOKEN'});}
   if(action==='status'){
    const found=[...tokens.values()].find(s=>s.session_id===payload.session_id&&s.tenant_id===payload.tenant_id);if(!found)return send(401,{error:'SESSION_REQUIRED'});
    return send(200,{...found,balance:wallet.prepare('SELECT balance FROM account').get().balance,reserved:'0',session_expired:false,...controls.statusPatch});
   }
   if(action==='round-status'){
    const row=wallet.prepare('SELECT * FROM rounds WHERE round_ref=?').get(payload.round_ref),scope={tenant_id:payload.tenant_id,session_id:payload.session_id,game:'legend-ball-x1000',round_ref:payload.round_ref};
    return send(200,row?{...scope,id:row.id,round_id:row.id,status:row.state,currency:'VCOIN',coin_scale:2,stake:row.stake,max_payout:row.max_payout,payout:row.payout,evidence:row.evidence,pending_action:null,finished_at:null,...controls.roundStatusPatch}:{...scope,status:'not_found'});
   }
   if(action==='reserve'){
    if(controls.beforeReserve)await controls.beforeReserve(payload);if(controls.dropReserveBefore){controls.dropReserveBefore=false;res.destroy();return;}
    if(controls.reserveReject)return send(controls.reserveReject,{error:'INSUFFICIENT_BALANCE'});
    let row=wallet.prepare('SELECT * FROM rounds WHERE round_ref=?').get(payload.round_ref);
    if(!row){wallet.exec('BEGIN IMMEDIATE');wallet.prepare('INSERT INTO rounds VALUES(?,?,?,NULL,?,?,NULL)').run('rd_'+randomUUID(),payload.round_ref,payload.stake,'reserved',payload.max_payout);wallet.prepare('UPDATE account SET balance=?').run(String(BigInt(wallet.prepare('SELECT balance FROM account').get().balance)-BigInt(payload.stake)));wallet.prepare('INSERT INTO effects VALUES(?,?,?)').run(payload.round_ref,'debit',payload.stake);wallet.exec('COMMIT');row=wallet.prepare('SELECT * FROM rounds WHERE round_ref=?').get(payload.round_ref);}
    if(row.stake!==payload.stake)return send(409,{error:'IDEMPOTENCY_CONFLICT'});if(controls.dropReserve){controls.dropReserve=false;res.destroy();return;}
    return send(200,{id:row.id,round_id:row.id,round_ref:row.round_ref,status:row.state,currency:'VCOIN',stake:row.stake});
   }
   if(action==='settle'){
    const row=wallet.prepare('SELECT * FROM rounds WHERE id=?').get(payload.round_id);if(!row)return send(404,{error:'ROUND_NOT_FOUND'});
    if(controls.failSettle)return send(503,{error:'WALLET_OUTCOME_UNKNOWN'});if(row.payout!==null&&row.payout!==payload.payout)return send(409,{error:'IDEMPOTENCY_CONFLICT'});
    if(row.state!=='settled'){wallet.exec('BEGIN IMMEDIATE');wallet.prepare('UPDATE account SET balance=?').run(String(BigInt(wallet.prepare('SELECT balance FROM account').get().balance)+BigInt(payload.payout)));wallet.prepare("UPDATE rounds SET payout=?,state='settled',evidence=? WHERE id=?").run(payload.payout,payload.evidence,row.id);wallet.prepare('INSERT INTO effects VALUES(?,?,?)').run(row.round_ref,'credit',payload.payout);wallet.exec('COMMIT');}
    if(controls.dropSettle){controls.dropSettle=false;res.destroy();return;}return send(200,{id:row.id,status:'settled',payout:payload.payout});
   }
   send(404,{error:'UNKNOWN_FIXTURE_ACTION'});
  }catch(error){send(500,{error:'FIXTURE_ERROR',message:error.message});}
 });
 const coreOrigin=await listen(fixtureServer);
 const env={AGENCY_WALLET_MODE:'sandbox',AGENCY_WALLET_ORIGIN:coreOrigin,AGENCY_WALLET_KEY_ID:'engine-fixture',AGENCY_WALLET_SECRET:secret,AGENCY_ENVIRONMENT:environment,AGENCY_DEPLOYMENT_ID:'legend-protocol-fixture',AGENCY_CORE_DEPLOYMENT_ID:'core-protocol-fixture',AGENCY_WALLET_LOCAL_QA:'1',LEGEND_AGENCY_DB_PATH:join(directory,'native.sqlite'),SOURCE_COMMIT:'local-protocol-fixture'};
 async function restart(){if(nativeServer){await close(nativeServer);native.close();}native=createNative({env,releases:{live:async()=>null},clock});nativeServer=createServer(async(req,res)=>{if(!await native.handle(req,res,new URL(req.url,'http://localhost').pathname)){res.writeHead(404);res.end();}});nativeOrigin=await listen(nativeServer);}
 if(nativeHttp)await restart();
 return {directory,env,controls,calls,tokens,session,wallet,coreOrigin,get origin(){return nativeOrigin;},get native(){return native;},restart,
 async request(path,payload,cookie,options={}){
  const response=await fetch(nativeOrigin+'/api/agency/'+path,{method:payload?'POST':'GET',headers:{'Content-Type':'application/json','X-Legend-Client':'agency-ui',...(cookie?{Cookie:cookie,'X-XDPLAY-Session':cookieSessions.get(cookie)||''}:{}),...options.headers},...(payload?{body:JSON.stringify(payload)}:{})});
  const data=await response.json(),nextCookie=response.headers.get('set-cookie')?.split(';')[0];if(nextCookie&&data.session_id)cookieSessions.set(nextCookie,data.session_id);return {status:response.status,data,cookie:nextCookie,headers:response.headers};
 },async close(){if(nativeServer){await close(nativeServer);native.close();}transport.closeTransport();await close(fixtureServer);wallet.close();await rm(directory,{recursive:true,force:true});}};
}
