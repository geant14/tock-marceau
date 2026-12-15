'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
const source=html.slice(html.indexOf('// Session-only self-declaration.'),html.indexOf('function getAuthContext(){'));
function fixture(initial,broken=false){
 const stored=new Map(initial?[['tock-online-age-v1',initial]]:[]),calls=[];
 const storage={getItem:k=>{if(broken)throw Error('storage');return stored.get(k);},setItem:(k,v)=>{if(broken)throw Error('storage');stored.set(k,v);},removeItem:k=>stored.delete(k)};
 return new Function('sessionStorage','calls',source+`
 let onlineBusy=false,onlineView=null,botAnimation=false,dealAnimation=false,onlineScreen='',accountReturn={},botTimer;
 function clearTimeout(){}
 function onlineOverlay(markup){calls.push(['overlay',markup]);}
 function openOnlineSetup(code,seat){calls.push(['online',code,seat]);}
 function exitInvite(){calls.push(['exit']);}
 function showLocalSetup(){calls.push(['local']);}
 return {allowed:onlineAgeAllowed,show:showOnlineAgeGate,confirm:confirmOnlineAge,decline:declineOnlineAge,calls,storage:sessionStorage};`)(storage,calls);
}
test('age confirmation does not connect before acceptance and preserves invitation',()=>{
 const f=fixture();
 assert.equal(f.allowed(),false);f.confirm();assert.equal(f.calls.length,0);
 f.show('TESTROOM',2);assert.equal(f.calls.length,1);assert.match(f.calls[0][1],/14 ans ou plus/);
 f.confirm();assert.equal(f.allowed(),true);assert.deepEqual(f.calls[1],['online','TESTROOM',2]);assert.equal(f.storage.getItem('tock-online-age-v1'),'yes');
});
test('declining age confirmation returns to local play without connection',()=>{
 const f=fixture();f.show('TESTROOM',1);f.decline();assert.equal(f.allowed(),false);
 assert.deepEqual(f.calls.slice(1),[['exit'],['local']]);
});
test('only explicit session flag accepted; unavailable storage does not prevent local access',()=>{
 assert.equal(fixture('yes').allowed(),true);assert.equal(fixture('true').allowed(),false);
 const f=fixture(null,true);assert.equal(f.allowed(),false);f.show();f.confirm();assert.equal(f.allowed(),true);
});
test('auth and stats entry points explicitly enforce the interface age gate',()=>{
 for(const name of ['getAuthContext','getOnlineClient','openOnlineSetup','showAccountChoice','showEmailAccount','accountAuth','showOnlineSetup','syncLocalStats','showStats']){
  const start=html.indexOf('function '+name+'(');assert.ok(start>=0,name);
  assert.match(html.slice(start,start+300),/if\(!onlineAgeAllowed\(\)\)/,name);
 }
});
