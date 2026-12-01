import {createServer} from 'node:http';
import {readFile, realpath} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {dirname, resolve, extname, sep} from 'node:path';
import {randomUUID} from 'node:crypto';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const GAME_ID = "legend-ball-x1000";
export const NATIVE_SCALE = 2;
export const ENTRY = "/play/";
const DOCUMENT = "play/index.html";
export function syntheticSession(now = Date.now()) {
 return {session_id:'ss_native_'+randomUUID(),operator_id:'op_v2test_native',game_id:GAME_ID,
   xdplay_player_id:'xp_native_demo',player_fingerprint:'xf_native_demo',
   environment:'sandbox',v2_synthetic_only:true,currency:'VCOIN',coin_scale:NATIVE_SCALE,
   expires_at:now+15*60*1000,currency_display:{version:1,
     transaction:{code:'VCOIN',scale:NATIVE_SCALE},
     display:{code:'TESTDISPLAY',scale:2,symbol:'TD',rate:{numerator:'3',denominator:'2'}},
     locale:'en-US',rounding:'HALF_UP'}};
}
export async function startDisplayHarness({env=process.env,session=syntheticSession()}={}) {
 if(env.NODE_ENV!=='test'||env.XDPLAY_NATIVE_DISPLAY_TEST_ONLY!=='true'||
    Object.entries(env).some(([k,v])=>k.startsWith('RAILWAY_')&&v)||env.DATABASE_URL)
   throw Error('NATIVE_DISPLAY_HARNESS_LOCAL_TEST_ONLY');
 const nativeHtml=await readFile(resolve(ROOT,DOCUMENT),'utf8');
 const scripts=[...nativeHtml.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["'][^>]*>\s*<\/script>/gi)].map(m=>m[1]).filter(src=>!/^agency-(?:client|navigation)\.js(?:\?|$)/.test(src));
 const html=nativeHtml.replace(/<script\b[^>]*\bsrc=["'][^"']+["'][^>]*>\s*<\/script>/gi,'')
  .replace('</head>','<script type="module" src="/__xdplay_test/bootstrap.mjs"></script></head>');
 const modules={
  '/__xdplay_test/bootstrap.mjs':'native-qa/bootstrap.mjs',
  '/__xdplay_test/native-format.mjs':'native-qa/native-format.mjs',
  '/__xdplay_test/vendor/game-display.mjs':'native-qa/vendor/game-display.mjs',
  '/__xdplay_test/vendor/currency-display.mjs':'native-qa/vendor/currency-display.mjs'
 };
 const types={'.js':'text/javascript','.css':'text/css','.webmanifest':'application/manifest+json',
  '.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp',
  '.jpg':'image/jpeg','.jpeg':'image/jpeg','.mp3':'audio/mpeg','.mp4':'video/mp4','.woff2':'font/woff2'};
 let origin;
 const server=createServer(async(req,res)=>{
  const send=(status,type,value)=>{res.writeHead(status,{'content-type':type,'cache-control':'no-store','x-content-type-options':'nosniff','x-robots-tag':'noindex','content-security-policy':"default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; media-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"});res.end(req.method==='HEAD'?'':value);};
  try {
   if(req.socket.remoteAddress!=='127.0.0.1'||req.headers.host!==new URL(origin).host||
      (req.headers.origin&&req.headers.origin!==origin)||req.headers['sec-fetch-site']==='cross-site')
      return send(403,'text/plain','LOCAL_REQUEST_REQUIRED');
   if(!['GET','HEAD'].includes(req.method))return send(405,'text/plain','METHOD_NOT_ALLOWED');
   const url=new URL(req.url,origin),p=decodeURIComponent(url.pathname);
   if(p==='/__xdplay_test/session'){
    if(url.search)return send(400,'text/plain','INVALID_TEST_REQUEST');
    return send(200,'application/json',JSON.stringify({session,scripts,game_id:GAME_ID,native_scale:NATIVE_SCALE,native_provider_connected:false}));
   }
   if(p===ENTRY||p==='/'&&ENTRY==='/spin-gacha')return send(200,'text/html',html);
   if(p==='/play/release.json')return send(200,'application/json','null');
   if(p==='/api/rewards/capabilities')return send(200,'application/json',JSON.stringify({features:{mode:'demo',physicalRewards:false,idrPayout:false}}));
   if(p.startsWith('/api/'))return send(503,'application/json',JSON.stringify({error:'LOCAL_DISPLAY_ONLY'}));
   if(p==='/service-worker.js')return send(404,'text/plain','NO_TEST_CACHE');
   let disk=modules[p];
   if(!disk){
    const allowed=GAME_ID==='legend-ball-x1000'?p.startsWith('/play/'): /^\/(?:[a-z0-9-]+\.(?:js|css|webmanifest|svg|png)|(?:sources|vendor)\/)/i.test(p);
    if(!allowed||!types[extname(p)]||p.includes('\\')||p.split('/').some(v=>v.startsWith('.')))
      return send(404,'text/plain','NOT_FOUND');
    disk=p.slice(1);
   }
   const target=await realpath(resolve(ROOT,disk));
   if(!target.startsWith(ROOT+sep))return send(404,'text/plain','NOT_FOUND');
   return send(200,modules[p]?'text/javascript':types[extname(target)],await readFile(target));
  }catch(error){return send(error.code==='ENOENT'?404:400,'text/plain','NOT_FOUND');}
 });
 await new Promise((ok,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',ok);});
 origin='http://127.0.0.1:'+server.address().port;
 return {origin,entry:ENTRY,close:async()=>{server.closeAllConnections();await new Promise(ok=>server.close(ok));}};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const harness=await startDisplayHarness();console.log(JSON.stringify({origin:harness.origin,entry:harness.entry,scope:'local-native-display-only'}));
 process.on('SIGTERM',()=>void harness.close());process.on('SIGINT',()=>void harness.close());
}
