import {createGameDisplay} from './vendor/game-display.mjs';
import {nativeMinor} from './native-format.mjs';
const GAME = "legend-ball-x1000";
const SCALE = 2;
let expiry;
function block(error) {
 document.documentElement.dataset.xdplayDisplay='blocked';
 document.querySelectorAll('button,input,select').forEach(node=>{node.disabled=true;});
 let message=document.getElementById('xdplay-display-status');
 if(!message){message=document.createElement('p');message.id='xdplay-display-status';message.setAttribute('role','alert');document.body.prepend(message);}
 message.textContent='XDPLAY local display test blocked: '+error.message;
 document.body.inert=true;
 clearTimeout(expiry);
}
try {
 if(location.hostname!=='127.0.0.1'||location.protocol!=='http:')throw Error('LOCAL_DISPLAY_ORIGIN_REQUIRED');
 document.documentElement.dataset.xdplayDisplay='loading';
 document.body.inert=true;
 const response=await fetch('/__xdplay_test/session',{cache:'no-store',credentials:'same-origin',redirect:'error',signal:AbortSignal.timeout(5000)});
 if(!response.ok)throw Error('DISPLAY_SESSION_UNAVAILABLE');
 const data=await response.json();
 if(data.game_id!==GAME||data.native_scale!==SCALE||data.native_provider_connected!==false)throw Error('DISPLAY_SOURCE_MISMATCH');
 const display=createGameDisplay(data.session,{gameId:GAME});
 if(display.snapshot.coin_scale!==SCALE)throw Error('NATIVE_SCALE_MISMATCH');
 const bound=Object.freeze({snapshot:display.snapshot,formatNative(value){
  try{return display.format(nativeMinor(value,SCALE));}catch(error){block(error);throw error;}
 }});
 Object.defineProperty(window,'XDPlayCurrencyDisplay',{value:bound,writable:false,configurable:false});
 const active=event=>{try{display.render('0');}catch(error){event.preventDefault();event.stopImmediatePropagation();block(error);}};
 document.addEventListener('click',active,true);document.addEventListener('keydown',active,true);
 expiry=setTimeout(()=>block(Error('SESSION_EXPIRED')),display.snapshot.expires_at-Date.now());
 window.addEventListener('pagehide',()=>clearTimeout(expiry),{once:true});
 for(const src of data.scripts){
  const url=new URL(src,location.href);if(url.origin!==location.origin)throw Error('EXTERNAL_NATIVE_SCRIPT');
  await new Promise((ok,no)=>{const script=document.createElement('script');script.src=url.href;script.async=false;script.onload=ok;script.onerror=()=>no(Error('NATIVE_SCRIPT_UNAVAILABLE'));document.body.append(script);});
 }
 document.body.inert=false;document.documentElement.dataset.xdplayDisplay='ready';
}catch(error){block(error);}
