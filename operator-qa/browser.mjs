import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {once} from 'node:events';
import {chromium} from 'playwright';
import {startProtocolFixture,TOKEN} from './fixture.mjs';
const output='qa-artifacts/legend-operator-beta02';await mkdir(output,{recursive:true});
const sourceCommit=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
const sourceTreeDirty=!!execFileSync('git',['status','--porcelain','--untracked-files=normal'],{encoding:'utf8'}).trim();
if(process.env.GITHUB_SHA&&process.env.GITHUB_SHA!==sourceCommit)throw Error('CI_SOURCE_COMMIT_MISMATCH');
const fixture=await startProtocolFixture({nativeHttp:false});
const child=spawn(process.execPath,['server.mjs'],{env:{...process.env,...fixture.env,NODE_ENV:'test',PORT:'0',SOURCE_COMMIT:sourceCommit,SKYGATE_RELEASE_DIR:join(fixture.directory,'releases')},stdio:['ignore','pipe','pipe']});
let browser,stderr='';child.stderr.on('data',x=>stderr+=x);const results=[];
try{
 const origin=await new Promise((ok,no)=>{const timer=setTimeout(()=>no(Error('Native startup timeout: '+stderr)),15000);child.once('exit',code=>{clearTimeout(timer);no(Error('Native exited '+code));});child.stdout.on('data',x=>{const m=String(x).match(/Legend Ball listening on (\d+)/);if(m){clearTimeout(timer);ok('http://127.0.0.1:'+m[1]);}});});
 const health=await fetch(origin+'/health').then(r=>r.json());assert.equal(health.source_commit,sourceCommit);assert.equal(health.game,'legend-ball-x1000');assert.equal(health.production_enabled,false);
 browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE}:{})});
 for(const [view,viewport] of [['desktop',{width:1440,height:900}],['mobile',{width:390,height:844}]]){
  const context=await browser.newContext({viewport,reducedMotion:'reduce'}),page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  try{
   await page.goto(origin+'/play/#softtech_launch='+TOKEN);await page.waitForFunction(()=>!!window.LegendAgency&&!!window.SlotGameTest);
   assert.equal(new URL(page.url()).hash,'');assert.equal(await page.evaluate(()=>Object.values(sessionStorage).some(v=>v.includes('legend_protocol_fixture_launch_token'))),false);
   assert.equal(await page.locator('#betText').textContent(),'TD 3.00');assert.equal(await page.locator('#reset').isDisabled(),true);assert.equal(await page.locator('#seedInput').isDisabled(),true);
   await page.evaluate(()=>{window.SlotGameMath.createEngine=()=>{throw Error('CLIENT_OUTCOME_MUST_NOT_RUN');};});await page.locator('#bootPlay').click();
   const before=fixture.wallet.prepare("SELECT count(*) n FROM effects WHERE action='debit'").get().n;await page.locator('#spin').click();await page.waitForFunction(()=>window.SlotGameTest.getState().rounds===1&&!window.SlotGameTest.getState().busy);
   const snapshot=await page.evaluate(()=>({state:window.SlotGameTest.getState(),server:window.LegendAgency.state,display:window.XDPlayDisplay.format(window.LegendAgency.state.balance_minor)}));
   assert.equal(fixture.wallet.prepare("SELECT count(*) n FROM effects WHERE action='debit'").get().n,before+1);assert.equal(await page.locator('#credits').textContent(),snapshot.display);assert.equal(snapshot.state.credits,Number(snapshot.server.balance));assert.deepEqual(snapshot.state.last.round,snapshot.server.history[0].round);assert.equal(snapshot.server.xdplay_display_session.v2_session_kind,'operator-sandbox');assert.deepEqual(errors,[]);
   await page.screenshot({path:output+'/'+view+'.png',fullPage:true});results.push({viewport:view,actual_native_http_server:true,actual_native_ui:true,signed_core_protocol_fixture:true,server_outcome_used:true,one_wallet_debit:true,native_reset_disabled:true,currency_display_pinned:true});
  }finally{await context.close();}
 }
 const invalid=await browser.newPage();await invalid.goto(origin+'/play/');await invalid.waitForFunction(()=>window.LegendAgencyBlocked===true);assert.equal(await invalid.evaluate(()=>!!window.SlotGameTest),false);assert.equal(await invalid.locator('#spin').isDisabled(),true);await invalid.close();
 await writeFile(output+'/proof.json',JSON.stringify({schema_version:1,passed:true,game_id:'legend-ball-x1000',source_commit:sourceCommit,source_tree_dirty:sourceTreeDirty,scope:'local_native_server_with_signed_core_protocol_fixture',hosted_proof:false,external_operator_conformance:false,production_enabled:false,real_money:false,rng_qualified:false,results,missing_session_blocked_before_game_start:true},null,2)+'\n');
 console.log('PASS Legend native server desktop/mobile UI against signed local Core protocol fixture; no hosted or external operator conformance claim.');
}finally{await browser?.close();if(child.exitCode===null){child.kill('SIGTERM');await once(child,'exit');}await fixture.close();}
