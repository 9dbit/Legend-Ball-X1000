import assert from 'node:assert/strict';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {chromium} from 'playwright';
import {startDisplayHarness,syntheticSession,GAME_ID} from './server.mjs';
const env={NODE_ENV:'test',XDPLAY_NATIVE_DISPLAY_TEST_ONLY:'true'};
const output='qa-artifacts/xdplay-native-display';await mkdir(output,{recursive:true});
const browser=await chromium.launch({headless:true});
const results=[];
const sourceCommit=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
const sourceTreeDirty=Boolean(execFileSync('git',['status','--porcelain','--untracked-files=normal'],{encoding:'utf8'}).trim());
if(process.env.GITHUB_SHA&&process.env.GITHUB_SHA!==sourceCommit)throw Error('CI_SOURCE_COMMIT_MISMATCH');
const sdkSha256={};for(const file of ['game-display.mjs','currency-display.mjs'])sdkSha256[file]=createHash('sha256').update(await readFile(new URL('./vendor/'+file,import.meta.url))).digest('hex');
try {
 for(const [view,viewport] of [['desktop',{width:1440,height:900}],['mobile',{width:390,height:844}]]){
  const h=await startDisplayHarness({env});const context=await browser.newContext({viewport,reducedMotion:'reduce'});
  const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
  try {
   await page.goto(h.origin+h.entry);
   await page.waitForFunction(()=>document.documentElement.dataset.xdplayDisplay==='ready');
   if(GAME_ID==='legend-ball-x1000'){
    await page.waitForFunction(()=>!!window.SlotGameTest);
    assert.equal(await page.locator('#credits').textContent(),'TD 150,000.00');
    assert.equal(await page.locator('#betText').textContent(),'TD 3.00');
    assert.equal(await page.locator('#win').textContent(),'TD 0.00');
    assert.equal(await page.evaluate(()=>window.SlotGameTest.getState().credits),100000);
    await page.locator('#bootPlay').click();
    await page.locator('#credits').click();
    assert.equal(await page.locator('#credits').textContent(),'TD 150,000.00');
    await page.locator('#spin').click();
    await page.waitForFunction(()=>window.SlotGameTest.getState().rounds===1&&!window.SlotGameTest.getState().busy);
    const raw=await page.evaluate(()=>window.SlotGameTest.getState());
    assert.equal(raw.credits,Math.round((100000-raw.spent+raw.paid)*100)/100);
    assert.equal(await page.locator('#credits').textContent(),await page.evaluate(()=>window.XDPlayCurrencyDisplay.formatNative(window.SlotGameTest.getState().credits)));
   } else {
    await page.waitForFunction(()=>!!window.GachamonSpinBridge&&!window.GachamonSpinBridge.snapshot().bootPending);
    await page.waitForFunction(()=>document.getElementById('gs13-balance')?.textContent==='TD 1.50');
    assert.equal(await page.locator('#gs13-cost').textContent(),'TD 0.08');
    assert.equal(await page.evaluate(()=>window.GachamonSpinBridge.snapshot().balance),100);
    await page.locator('#gs13-spin').click();
    await page.waitForFunction(()=>window.GachamonSpinV13.snapshot().mode==='reveal');
    const raw=await page.evaluate(()=>window.GachamonSpinBridge.snapshot());
    assert.ok(raw.balance>=95&&raw.balance<=97,'one native five-point debit plus existing zero/one/two-point reward');
    await page.locator('#gs13-wallet').click();
    assert.ok((await page.locator('.gx7-hero').innerText()).includes(await page.evaluate(()=>window.XDPlayCurrencyDisplay.formatNative(window.GachamonSpinBridge.snapshot().balance))));
   }
   assert.deepEqual(errors,[],view+' native script errors');
   await page.screenshot({path:output+'/'+GAME_ID+'-'+view+'.png',fullPage:true});
   results.push({viewport:view,real_native_ui:true,rendered_session_currency:true,raw_native_amounts_unchanged:true});
  } finally {await context.close();await h.close();}
 }
 for(const [name,patch,code] of [['cross-game',{game_id:'uno-luck'},'GAME_BINDING_MISMATCH'],['expired',{expires_at:1},'SESSION_EXPIRED'],['currency',{currency:'USD'},'SESSION_CURRENCY_MISMATCH']]){
  const h=await startDisplayHarness({env,session:{...syntheticSession(),...patch}});const page=await browser.newPage();
  try{
   await page.goto(h.origin+h.entry);await page.waitForFunction(()=>document.documentElement.dataset.xdplayDisplay==='blocked');
   assert.match(await page.locator('#xdplay-display-status').textContent(),new RegExp(code));
   assert.equal(await page.evaluate(()=>!!window.SlotGameTest||!!window.GachamonSpinBridge),false);
   assert.equal(await page.locator('button:not([disabled])').count(),0);
   results.push({rejected:name,before_native_start:true});
  }finally{await page.close();await h.close();}
 }
 await writeFile(output+'/proof.json',JSON.stringify({schema_version:1,passed:true,game_id:GAME_ID,source_commit:sourceCommit,source_tree_dirty:sourceTreeDirty,sdk_sha256:sdkSha256,scope:'local_native_ui',native_provider_connected:false,production_enabled:false,results},null,2)+'\n');
 console.log('PASS '+GAME_ID+': desktop/mobile native HUD, original native round amounts, invalid session fail closed.');
}finally{await browser.close();}
