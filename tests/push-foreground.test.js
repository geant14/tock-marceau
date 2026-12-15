'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8'),sw=fs.readFileSync(path.join(__dirname,'../sw.js'),'utf8');
const binding='a'.repeat(32),tag='b'.repeat(64);
function foreground(hidden){
 let callback;const shown=[],status=[],refresh=[];
 const sdk={onMessage:(_,fn)=>{callback=fn;return ()=>{};}};
 const src=html.slice(html.indexOf('function listenPush('),html.indexOf('async function restorePushListener('));
 const listen=new Function('document','readLocal','PUSH_PREF','PUSH_BODIES','pushStatus','refreshNotifications','let pushUnsub=null,pushReceivedAt=0;'+src+';return listenPush;')({hidden},()=>({uid:'u',binding}),'pref',{turn:'turn',test:'test'},x=>status.push(x),x=>refresh.push(x));
 listen(sdk,{}, {currentUser:{uid:'u'}},{scope:'https://example.test/tock-marceau/',showNotification:async(...a)=>shown.push(a)});
 return {receive:kind=>callback({data:{kind,binding,tag}}),shown,status,refresh};
}
test('Visible game refreshes silently, explicit Firebase test confirms in app',async()=>{
 const f=foreground(false);await f.receive('turn');await f.receive('test');assert.equal(f.shown.length,0);assert.deepEqual(f.refresh,[true]);assert.deepEqual(f.status,['Notification test reçue !']);
});
test('Hidden game still displays notification',async()=>{
 const f=foreground(true);await f.receive('turn');assert.equal(f.shown.length,1);
});
function background(windows){
 let callback;const shown=[];
 const self={registration:{scope:'https://example.test/tock-marceau/',showNotification:async(...a)=>shown.push(a)},clients:{matchAll:async()=>windows},addEventListener:()=>{}};
 const firebase={initializeApp:()=>{},messaging:()=>({onBackgroundMessage:fn=>{callback=fn;}})};
 const caches={open:async()=>({match:async()=>({text:async()=>binding})})};
 new Function('self','caches','firebase','importScripts',sw)(self,caches,firebase,()=>{});
 assert.ok(callback);return {receive:()=>callback({data:{kind:'turn',binding,tag}}),shown};
}
test('Worker suppresses visible game but not hidden or unrelated windows',async()=>{
 for(const [windows,count] of [[[{visibilityState:'visible',url:'https://example.test/tock-marceau/?room=ABCDEFGH'}],0],[[{visibilityState:'hidden',url:'https://example.test/tock-marceau/'}],1],[[{visibilityState:'visible',url:'https://example.test/other/'}],1],[[],1]]){
  const f=background(windows);await f.receive();assert.equal(f.shown.length,count);
 }
});
test('Notification center displays at most five newest items without mutating source',()=>{
 const src=html.slice(html.indexOf('const NOTIFICATION_LIMIT='),html.indexOf('function notificationItems(){'));
 const limit=new Function('const notificationFirstSeen=new Map();'+src+';return limitNotificationItems;')();
 const items=Array.from({length:9},(_,i)=>({key:String(i),at:i+1}));
 assert.deepEqual(limit(items,20).map(x=>x.key),['8','7','6','5','4']);assert.equal(items.length,9);
 assert.equal(limit([],21).length,0);
});
test('Undated alerts retain first observation across refreshes',()=>{
 const src=html.slice(html.indexOf('const NOTIFICATION_LIMIT='),html.indexOf('function notificationItems(){'));
 const limit=new Function('const notificationFirstSeen=new Map();'+src+';return limitNotificationItems;')();
 limit([{key:'old'}],10);assert.deepEqual(limit([{key:'old'},{key:'new'}],20).map(x=>x.key),['new','old']);
});
