'use strict';
window.LegendAgencyReady=(async()=>{
 const params=new URLSearchParams(location.hash.slice(1)),token=params.get('xdplay_launch')||params.get('softtech_launch');
 if(token){params.delete('xdplay_launch');params.delete('softtech_launch');history.replaceState(null,'',location.pathname+location.search+(params.size?'#'+params:''));}
 const mode=await fetch('/api/agency/mode',{cache:'no-store',signal:AbortSignal.timeout(15000)}).then(r=>{if(!r.ok)throw Error('Game mode unavailable');return r.json();});
 if(!mode.agency){if(token)throw Error('OPERATOR_PROVIDER_DISABLED');return null;}
 if(!mode.play_enabled||!['sandbox','production'].includes(mode.environment))throw Error('OPERATOR_SANDBOX_REQUIRED');
 window.LegendNavigation.enable();
 const key='legend-agency-pending',sessionKey='legend-agency-session';
 sessionStorage.removeItem('legend-agency-launch');
 let display=null,bindDisplay=null;
 const blockDisplay=error=>{window.XDPlayDisplayBlocked=true;window.LegendAgencyBlocked=true;document.querySelectorAll('#spin,#auto').forEach(button=>button.disabled=true);throw error;};
 async function bindEnvelope(envelope){
  try{
   if(!Object.hasOwn(envelope,'xdplay_display_session'))throw Error('DISPLAY_SESSION_REQUIRED');
   if(!bindDisplay)bindDisplay=(await import('/play/xdplay-sdk/native-display.mjs')).bindNativeDisplay;
   display=bindDisplay(envelope,'legend-ball-x1000',display);window.XDPlayDisplay=display;
   window.XDPlayCurrencyDisplay=Object.freeze({snapshot:display.snapshot,formatNative(value){if(typeof value==='number'&&(!Number.isFinite(value)||Math.abs(value*10**display.snapshot.coin_scale)>Number.MAX_SAFE_INTEGER))throw Error('UNSAFE_DISPLAY_NUMBER');return display.formatMajor(typeof value==='number'?value.toFixed(display.snapshot.coin_scale):value);}});
  }catch(error){blockDisplay(error);}
 }
 async function request(path,payload){
  if(window.XDPlayDisplayBlocked)throw Error('DISPLAY_SESSION_BLOCKED');
  try{display?.render('0');}catch(error){blockDisplay(error);}
  const response=await fetch('/api/agency/'+path,{method:payload?'POST':'GET',signal:AbortSignal.timeout(15000),credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json','X-Legend-Client':'agency-ui','X-XDPLAY-Session':sessionStorage.getItem(sessionKey)||''},...(payload?{body:JSON.stringify(payload)}:{})});
  const data=await response.json();if(!response.ok){const error=Error(data.error||'Wallet unavailable');error.status=response.status;throw error;}return data;
 }
 if(token){
  sessionStorage.removeItem(key);sessionStorage.removeItem(sessionKey);
  const launched=await request('launch',{token});
  if(typeof launched.session_id!=='string'||launched.session_id!==launched.xdplay_display_session?.session_id)throw Error('LAUNCH_SESSION_MISMATCH');
  sessionStorage.setItem(sessionKey,launched.session_id);
 }
 const context=await request('context');await bindEnvelope(context);window.LegendNavigation.update(context);
 await window.SkygateReleaseReady;
 const api={state:await request('state'),async spin(bet,ante,buy_bonus){
  let payload=JSON.parse(sessionStorage.getItem(key)||'null');
  if(!payload){
   if(api.state.release_id!==(window.SkygateActiveRelease?.id||'bundled'))throw Error('Versi berubah. Muat ulang game sebelum spin berikutnya.');
   payload={request_id:crypto.randomUUID(),bet:String(bet),ante,buy_bonus,release_id:api.state.release_id};sessionStorage.setItem(key,JSON.stringify(payload));
  }
  try{const result=await request('spin',payload);await bindEnvelope(result.state);api.state=result.state;window.LegendNavigation.update(result.state);sessionStorage.removeItem(key);return result;}
  catch(error){if(error.status<500&&![408,429].includes(error.status))sessionStorage.removeItem(key);window.LegendNavigation.error(error);throw error;}
 }};
 await bindEnvelope(api.state);
 const pending=JSON.parse(sessionStorage.getItem(key)||'null');
 if(pending&&api.state.history.some(h=>h.request_id===pending.request_id))sessionStorage.removeItem(key);
 if(api.state.release_id!==(window.SkygateActiveRelease?.id||'bundled'))throw Error('Versi berubah. Muat ulang game.');
 window.LegendNavigation.update(api.state);
 const expiry=setTimeout(()=>{try{display.render('0');}catch(error){window.LegendAgencyBlocked=true;window.LegendNavigation.error(error);document.querySelectorAll('button,input,select').forEach(node=>node.disabled=true);}},Math.min(display.snapshot.expires_at-Date.now()+1,2147483647));
 window.addEventListener('pagehide',()=>clearTimeout(expiry),{once:true});
 window.LegendAgency=api;return api;
})();
window.LegendAgencyReady.catch(error=>{window.LegendAgencyBlocked=true;window.LegendNavigation.error(error);});
