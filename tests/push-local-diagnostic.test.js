'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
const src=html.slice(html.indexOf('async function localPushTest(){'),html.indexOf('async function enablePush(){'));
function fixture({permissionError,reg}={}){
 const status=[],calls=[];
 const n={serviceWorker:{getRegistration:async()=>reg}};
 const factory=new Function('navigator','pushStatus','pushPermission','pushTimeout','refreshPushEnvironment','let pushBusy=false;'+src+';return localPushTest;');
 const run=factory(n,x=>status.push(x),async()=>{if(permissionError)throw Error(permissionError);},p=>p,()=>{});
 return {status,calls,run};
}
test('Local notification diagnostic works without Firebase or account',async()=>{
 let shown=0;const f=fixture({reg:{active:{},showNotification:async()=>{shown++;}}});
 await f.run();assert.equal(shown,1);assert.match(f.status[0],/démarrage/);assert.match(f.status.at(-1),/Demande locale acceptée/);
});
test('Local notification diagnostic surfaces permission and browser errors',async()=>{
 const f=fixture({permissionError:'Permission refusée'});
 await f.run();assert.match(f.status.at(-1),/Permission refusée/);
 const g=fixture({reg:{active:{},showNotification:async()=>{throw Error('Affichage bloqué');}}});
 await g.run();assert.match(g.status.at(-1),/Affichage bloqué/);
});
test('Local diagnostic available without profile and does not probe FCM',()=>{
 assert.match(html,/Le test local fonctionne sans compte/);assert.doesNotMatch(src,/preparePushWorker|pushWorkerReady|import\(/);
});
