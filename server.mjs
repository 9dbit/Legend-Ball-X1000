import { startBridge } from './gameops-heartbeat.cjs';
import { createServer } from 'node:http';
import { timingSafeEqual, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat, readFile } from 'node:fs/promises';
import { createReleaseStore, ReleaseError } from './release-store.mjs';
import { createNative } from './agency-runtime.mjs';
import { dirname, extname, posix, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
const root=dirname(fileURLToPath(import.meta.url));
const {version}=JSON.parse(await readFile(resolve(root,'package.json'),'utf8'));
// Public UI build identity is separate from game engine/package version.
const LEGEND_UI_BUILD='unified-v12';
const port=Number(process.env.PORT || 3000);
const types={'.mjs':'text/javascript; charset=utf-8','.mp4':'video/mp4','.webmanifest':'application/manifest+json; charset=utf-8','.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.json':'application/json; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp','.jpg':'image/jpeg','.jpeg':'image/jpeg','.ogg':'audio/ogg','.mp3':'audio/mpeg','.m4a':'audio/mp4','.wav':'audio/wav','.md':'text/markdown; charset=utf-8'};
const base={'X-Content-Type-Options':'nosniff','Referrer-Policy':'same-origin','X-Frame-Options':'SAMEORIGIN',
  'Content-Security-Policy':"frame-ancestors 'none'; object-src 'none'; base-uri 'self'",
  'Permissions-Policy':'payment=(), geolocation=(), camera=(), microphone=()'};
const publicDemo=process.env.LEGEND_PUBLIC_DEMO==='true';
const allowedDemoHost=(process.env.LEGEND_PUBLIC_HOST||'').toLowerCase();
function isAllowedDemoHost(req) {
  if(!publicDemo)return true;
  const host=(req.headers.host||'').toLowerCase().replace(/:\d{1,5}$/,'');
  const railway=(process.env.RAILWAY_PUBLIC_DOMAIN||'').toLowerCase();
  const fallback=(process.env.LEGEND_FALLBACK_HOST||'').toLowerCase();
  return !!host && (host===allowedDemoHost || (railway&&host===railway) || (fallback&&host===fallback));
}
const playDocumentHeaders=()=>{
  const headers={...base};
  delete headers['X-Frame-Options']; // XFO cannot express a single cross-origin frame parent.
  headers['Content-Security-Policy']="frame-ancestors https://xd-play.com; object-src 'none'; base-uri 'self'; form-action 'none'";
  headers['Cross-Origin-Resource-Policy']='cross-origin';
  return headers;
};
const authUser=process.env.SKYGATE_STUDIO_USER || 'studio';
const authPassword=process.env.SKYGATE_STUDIO_PASSWORD || '';
// Explicit, reversible opt-in for the owner's password-free Studio testing.
// Keep NODE_ENV, stored credentials, durable storage and request validation intact.
const publicStudioTesting=!process.env.AGENCY_WALLET_MODE&&!publicDemo&&process.env.SKYGATE_STUDIO_PUBLIC_TESTING==='true';
const releases=createReleaseStore(process.env.SKYGATE_RELEASE_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || (process.env.NODE_ENV==='production'?null:resolve(root,'.local-data')));
const native=createNative({releases});
const csrf=randomBytes(32).toString('hex');
const json=(res,status,value)=>{res.writeHead(status,{...base,'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(value));};
async function readBody(req){
 if(!(req.headers['content-type']||'').toLowerCase().startsWith('application/json'))throw new ReleaseError('Expected JSON',415);
 if(Number(req.headers['content-length']||0)>34*1024*1024)throw new ReleaseError('Upload exceeds 34 MB',413);
 let size=0,parts=[];for await(const part of req){size+=part.length;if(size>34*1024*1024)throw new ReleaseError('Upload exceeds 34 MB',413);parts.push(part);}
 try{return JSON.parse(Buffer.concat(parts).toString('utf8'));}catch{throw new ReleaseError('Invalid JSON');}
}
const needsAuth=path => path==='/'||path==='/studio'||path.startsWith('/studio/');
function constantEqual(a,b){const aa=Buffer.from(a,'utf8'),bb=Buffer.from(b,'utf8');return aa.length===bb.length&&timingSafeEqual(aa,bb);}
function isAuthed(req){
  const header=req.headers.authorization||'';
  if(typeof header!=='string'||!header.startsWith('Basic ')||header.length>1024)return false;
  let raw;try{raw=Buffer.from(header.slice(6),'base64').toString('utf8');}catch{return false;}
  const colon=raw.indexOf(':');if(colon<0)return false;
  return constantEqual(raw.slice(0,colon),authUser)&&constantEqual(raw.slice(colon+1),authPassword);
}
const server=createServer(async(req,res)=>{
 try{
  let raw=new URL(req.url||'/', 'http://localhost').pathname;
  try{raw=decodeURIComponent(raw);}catch{res.writeHead(400,base);res.end('Invalid path');return;}
  if(raw.includes('\\')||raw.includes('\0')){res.writeHead(400,base);res.end('Invalid path');return;}
  // Authorize the same canonical path that will be resolved on disk. Encoded
  // separators/dot segments must never turn a public path into a private file.
  raw=posix.normalize(raw);
  // iOS also probes the conventional root path. Remap only this icon to
  // the public Game asset without exposing any other repository-root files.
  if(raw==='/apple-touch-icon.png')raw='/play/apple-touch-icon.png';
  if(!isAllowedDemoHost(req)&&raw!=='/health'){res.writeHead(421,base);res.end('Unrecognized host');return;}
  if(await native.handle(req,res,raw))return;
  const api=raw.startsWith('/studio/api/');
  if(!['GET','HEAD'].includes(req.method||'')&&!(api&&req.method==='POST')){res.writeHead(405,{...base,Allow:'GET, HEAD'});res.end();return;}
  if(raw==='/health') {res.writeHead(200,{...base,'Content-Type':'application/json','Cache-Control':'no-store'});res.end(req.method==='HEAD'?'':JSON.stringify({ok:true,service:'legend-ball-x1000',version,...native.health()}));return;}
  if(raw==='/play/ui-version.json'){
    const payload=JSON.stringify({ui:LEGEND_UI_BUILD,layout:'unified-v12',commit:(process.env.RAILWAY_GIT_COMMIT_SHA||'').slice(0,12)});
    res.writeHead(200,{...base,'Content-Type':'application/json; charset=utf-8','Content-Length':Buffer.byteLength(payload),'Cache-Control':'no-store, no-cache, must-revalidate','Pragma':'no-cache','Expires':'0','X-Legend-UI-Version':LEGEND_UI_BUILD});
    res.end(req.method==='HEAD'?'':payload);return;
  }
  if(raw!=='/health'&&!isAllowedDemoHost(req)){res.writeHead(421,{...base,'Cache-Control':'no-store'});res.end('Unrecognized demo host');return;}
  // Only the two app directories are web roots; repository files are not routes.
  if(raw!=='/'&&raw!=='/studio'&&!raw.startsWith('/studio/')&&raw!=='/play'&&!raw.startsWith('/play/')){res.writeHead(404,base);res.end('Not Found');return;}
  if(raw.split('/').some(part=>part.startsWith('.'))){res.writeHead(404,base);res.end('Not Found');return;}
  const privateRoute=needsAuth(raw)&&!((publicDemo||native.enabled)&&raw==='/');
  if(privateRoute&&!publicStudioTesting&&process.env.NODE_ENV==='production'&&(native.enabled||publicDemo||api||(raw.startsWith('/studio/preview')||raw.startsWith('/studio/editor-preview'))||authPassword||process.env.SKYGATE_STUDIO_REQUIRE_AUTH==='true')){
    const privateHeaders={...base,'X-Robots-Tag':'noindex, nofollow, noarchive','Cache-Control':'no-store'};
    if(!authPassword){res.writeHead(503,privateHeaders);res.end('Studio access is not configured');return;}
    if(!isAuthed(req)){res.writeHead(401,{...privateHeaders,'WWW-Authenticate':'Basic realm="SKYGATE Studio", charset="UTF-8"'});res.end('Private studio: authentication required');return;}
  }
  if(api){
    if(req.method==='POST'){
      let origin;try{origin=new URL(req.headers.origin);}catch{throw new ReleaseError('Same-origin request required',403);}
      if(!['http:','https:'].includes(origin.protocol)||origin.host!==req.headers.host||req.headers['sec-fetch-site']==='cross-site'||!constantEqual(req.headers['x-skygate-csrf']||'',csrf))throw new ReleaseError('Refresh Studio before publishing',403);
      const body=await readBody(req);
      if(!body||typeof body!=='object'||Array.isArray(body))throw new ReleaseError('Expected a release document');
      if(raw==='/studio/api/releases'){json(res,201,await releases.stage(body));return;}
      if(raw==='/studio/api/publish'){json(res,200,await releases.activate(body));return;}
      if(raw==='/studio/api/rollback'){json(res,200,await releases.activate(body,true));return;}
      throw new ReleaseError('Endpoint not found',404);
    }
    if(raw==='/studio/api/releases'){json(res,200,{...await releases.summary(),csrf});return;}
    const match=raw.match(/^\/studio\/api\/releases\/([a-f0-9-]{36})$/);
    if(match){json(res,200,await releases.revision(match[1]));return;}
    if(!raw.startsWith('/studio/api/media/'))throw new ReleaseError('Endpoint not found',404);
  }
  if(raw==='/play/release.json'){json(res,200,await releases.live());return;}
  if(raw.startsWith('/play/media/')||raw.startsWith('/studio/api/media/')){
    const file=raw.split('/').at(-1),media=await releases.media(file,privateRoute);
    res.writeHead(200,{...base,'Content-Type':media.mime,'Content-Length':media.size,'Content-Security-Policy':"default-src 'none'; sandbox",'Cache-Control':privateRoute?'private, no-store':'public, max-age=31536000, immutable'});
    if(req.method==='HEAD'){res.end();return;}createReadStream(media.path).on('error',()=>res.destroy()).pipe(res);return;
  }
  if(raw==='/studio/preview/'||raw==='/studio/editor-preview/'){
    const html=(await readFile(resolve(root,'play/index.html'),'utf8')).replace('<head>','<head><base href="/play/">');
    res.writeHead(200,{...base,'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-store','X-Robots-Tag':'noindex, nofollow, noarchive'});res.end(req.method==='HEAD'?'':html);return;
  }
  if(raw==='/'){res.writeHead(308,{...base,Location:publicDemo||native.enabled?'/play/':'/studio/','Cache-Control':'no-store'});res.end();return;}
  if(raw==='/studio'||raw==='/play'){
    const query=new URL(req.url||'/', 'http://localhost').search;
    res.writeHead(308,{...base,Location:raw+'/'+query,'Cache-Control':'no-store'});res.end();return;
  }
  let target=resolve(root,'.'+raw);
  if(target!==root&&!target.startsWith(root+sep)){res.writeHead(403,base);res.end('Forbidden');return;}
  let info;try{info=await stat(target);if(info.isDirectory()){target=resolve(target,'index.html');info=await stat(target);}if(!info.isFile())throw Error('not file')}catch{res.writeHead(404,base);res.end('Not Found');return;}
  const type=types[extname(target).toLowerCase()];if(!type){res.writeHead(404,base);res.end('Not Found');return;}
  // iPhone Safari and in-app browsers can reuse an outdated public HTML shell
  // or mixed old JS/CSS for up to an hour. Never cache executable UI or cutouts
  // by their stable paths. Content-addressed published media remains immutable.
  const freshPublicUI=raw.startsWith('/play/')&&(type.startsWith('text/')||extname(target)==='.webmanifest'||extname(target)==='.json'||raw.startsWith('/play/assets/legend-cutouts/'));
  const policy=privateRoute?'private, no-store':freshPublicUI?'no-store, no-cache, must-revalidate':'public, max-age=3600';
  // Byte ranges let Safari load metadata and seek without fetching a full MP4.
  if(type==='video/mp4'&&req.headers.range){
    const m=/^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
    let start=m&&m[1]?Number(m[1]):0,end=m&&m[2]?Number(m[2]):info.size-1;
    if(m&&!m[1]&&m[2]){start=Math.max(0,info.size-Number(m[2]));end=info.size-1;}
    if(!m||(!m[1]&&!m[2])||start>end||start>=info.size){res.writeHead(416,{...base,'Content-Range':`bytes */${info.size}`});res.end();return;}
    end=Math.min(end,info.size-1);res.writeHead(206,{...base,'Content-Type':type,'Content-Length':end-start+1,'Content-Range':`bytes ${start}-${end}/${info.size}`,'Accept-Ranges':'bytes','Cache-Control':policy});
    if(req.method==='HEAD'){res.end();return;}createReadStream(target,{start,end}).on('error',()=>res.destroy()).pipe(res);return;
  }
  const responseBase=(publicDemo||native.enabled)&&type.startsWith('text/html')&&raw.startsWith('/play/')?playDocumentHeaders():base;
  res.writeHead(200,{...responseBase,...(type==='video/mp4'?{'Accept-Ranges':'bytes'}:{}),...(privateRoute?{'X-Robots-Tag':'noindex, nofollow, noarchive'}:{}),
    'Content-Type':type,'Content-Length':info.size,'Cache-Control':policy,
    ...(freshPublicUI?{'Pragma':'no-cache','Expires':'0','X-Legend-UI-Version':LEGEND_UI_BUILD}:{})});
  if(req.method==='HEAD'){res.end();return;}createReadStream(target).on('error',()=>res.destroy()).pipe(res);
 }catch(e){if(!(e instanceof ReleaseError))console.error(e.message);if(!res.headersSent)json(res,e.status||500,{error:e instanceof ReleaseError?e.message:'Server error'});else res.destroy();}
}).listen(port,'0.0.0.0',function(){console.log(`Legend Ball listening on ${this.address().port}`);startBridge({game:'legend-ball-x1000',port:this.address().port,version});});
for(const signal of ['SIGTERM','SIGINT'])process.once(signal,()=>{server.closeAllConnections();server.close(()=>{native.close();process.exit(0);});});
