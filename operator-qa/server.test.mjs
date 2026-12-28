import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {startProtocolFixture,TOKEN} from './fixture.mjs';
for(const environment of ['sandbox','preproduction'])test('actual '+environment+' server health/source, private Studio, SDK MIME and cookie-bound native spin',{timeout:20000},async()=>{
 const f=await startProtocolFixture({environment,nativeHttp:false});
 const child=spawn(process.execPath,['server.mjs'],{cwd:new URL('../',import.meta.url),env:{...process.env,...f.env,NODE_ENV:'production',PORT:'0',SKYGATE_RELEASE_DIR:join(f.directory,'releases')},stdio:['ignore','pipe','pipe']});let logs='';child.stderr.on('data',x=>logs+=x);
 try{
  const origin=await new Promise((ok,no)=>{const timer=setTimeout(()=>no(Error('Native server startup timeout')),10000);child.once('exit',code=>{clearTimeout(timer);no(Error('Native server exited '+code+': '+logs));});child.stdout.on('data',x=>{const m=String(x).match(/Legend Ball listening on (\d+)/);if(m){clearTimeout(timer);ok('http://127.0.0.1:'+m[1]);}});});
  const health=await fetch(origin+'/health').then(r=>r.json());assert.equal(health.provider,'soft-tech');assert.equal(health.source_commit,'local-protocol-fixture');assert.equal(health.game,'legend-ball-x1000');assert.equal(health.environment,environment);assert.equal(health.deployment_identity.core_deployment_id,f.env.AGENCY_CORE_DEPLOYMENT_ID);assert.equal(health.production_enabled,false);assert.equal(health.native_volume.verified,false);
  const root=await fetch(origin+'/',{redirect:'manual'});assert.equal(root.status,308);assert.equal(root.headers.get('location'),'/play/');assert.equal((await fetch(origin+'/studio/')).status,503);assert.equal((await fetch(origin+'/play/')).status,200);
  const sdk=await fetch(origin+'/play/xdplay-sdk/game-display.mjs');assert.equal(sdk.status,200);assert.match(sdk.headers.get('content-type'),/javascript/);assert.equal((await fetch(origin+'/agency-runtime.mjs')).status,404);
  const launch=await fetch(origin+'/api/agency/launch',{method:'POST',headers:{'Content-Type':'application/json','X-Legend-Client':'agency-ui'},body:JSON.stringify({token:TOKEN})});assert.equal(launch.status,200);const data=await launch.json(),cookie=launch.headers.get('set-cookie');assert.match(cookie,/HttpOnly; SameSite=Strict; Max-Age=86400; Secure/);
  const headers={Cookie:cookie.split(';')[0],'X-XDPLAY-Session':data.session_id,'X-Legend-Client':'agency-ui','Content-Type':'application/json'};
  const state=await fetch(origin+'/api/agency/state',{headers}).then(r=>r.json());assert.equal(state.balance_minor,'10000000');
  const response=await fetch(origin+'/api/agency/spin',{method:'POST',headers,body:JSON.stringify({request_id:randomUUID(),bet:'2',ante:false,buy_bonus:false,release_id:state.release_id})});assert.equal(response.status,200);const result=await response.json();assert.equal(result.cost_minor,'200');assert.equal(result.state.history[0].id,result.id);assert.equal(f.wallet.prepare('SELECT count(*) n FROM effects').get().n,2);
 }finally{if(child.exitCode===null){child.kill('SIGTERM');await once(child,'exit');}await f.close();}
});
test('explicit launch with disabled or missing provider mode never downgrades to demo',async()=>{
 const source=await readFile(new URL('../play/agency-client.js',import.meta.url),'utf8');
 for(const mode of [{ok:true,json:async()=>({agency:false})},{ok:false,json:async()=>({})}]){
  const saved=[],errors=[],context={window:{LegendNavigation:{error:e=>errors.push(e.message)}},location:{hash:'#xdplay_launch='+TOKEN,pathname:'/play/',search:''},history:{replaceState:(_a,_b,url)=>saved.push(url)},fetch:async()=>mode,URLSearchParams,AbortSignal,sessionStorage:{setItem(){throw Error('TOKEN_STORAGE_FORBIDDEN');}},document:{querySelectorAll:()=>[]}};
  vm.runInNewContext(source,context);await assert.rejects(context.window.LegendAgencyReady);assert.equal(context.window.LegendAgencyBlocked,true);assert.equal(context.window.LegendAgency,undefined);assert.deepEqual(saved,['/play/']);assert.equal(errors.length,1);
 }
});
test('explicit launch fails before game initialization when provider client script is missing',async()=>{
 const source=await readFile(new URL('../play/game.js',import.meta.url),'utf8'),button={disabled:false},errors=[];
 const context={window:{SkygateBoot:{fail:e=>errors.push(e.message)}},location:{hash:'#xdplay_launch='+TOKEN},URLSearchParams,document:{getElementById:()=>button}};
 vm.runInNewContext(source,context);assert.equal(context.window.LegendAgencyBlocked,true);assert.equal(context.window.SlotGameTest,undefined);assert.equal(button.disabled,true);assert.deepEqual(errors,['OPERATOR_CLIENT_REQUIRED']);
});
