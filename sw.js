'use strict';
// Cache only the public game shell. No account data or API responses.
const PREFIX='tock-marceau-shell-';
const CACHE=PREFIX+'v6';
const ROOT=new URL(self.registration.scope);
const INDEX=new URL('index.html',ROOT).href;
const ASSETS=['manifest.webmanifest','icons/tock-192.png','icons/tock-512.png','icons/tock-180.png'].map(p=>new URL(p,ROOT).href);
self.addEventListener('install',event=>{
 event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll([INDEX,...ASSETS])));
});
self.addEventListener('activate',event=>{
 event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith(PREFIX)&&k!==CACHE).map(k=>caches.delete(k)))));
});
self.addEventListener('fetch',event=>{
 const req=event.request,url=new URL(req.url);
 if(req.method!=='GET'||url.origin!==ROOT.origin)return;
 const home=url.pathname===ROOT.pathname||url.pathname===new URL(INDEX).pathname;
 if(req.mode==='navigate'&&home){
  event.respondWith((async()=>{
   try{
    const response=await fetch(req,{cache:'no-cache'});
    if(response.ok&&!response.redirected&&!url.search&&response.headers.get('content-type')?.includes('text/html')){
     try{await (await caches.open(CACHE)).put(INDEX,response.clone());}catch(_){}
    }
    return response;
   }catch(_){
    if(url.search)return new Response('<!doctype html><html lang="fr-CA"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Tock — Hors ligne</title><body><h1>Connexion nécessaire</h1><p>Reconnecte-toi pour rejoindre ton salon.</p><a href="'+ROOT.pathname+'">Jouer en local</a></body></html>',{headers:{'Content-Type':'text/html; charset=utf-8'}});
    return (await (await caches.open(CACHE)).match(INDEX))||Response.error();
   }
  })());
 }else if(!url.search&&ASSETS.includes(url.href)){
  event.respondWith((async()=>{try{return await fetch(req);}catch(_){return (await (await caches.open(CACHE)).match(url.href))||Response.error();}})());
 }
});

const PUSH_CACHE='tock-push-binding-v1';
const PUSH_MESSAGES={test:'Ça marche ! Notification test reçue.',turn:'C’est à ton tour de jouer.',invite:'Tu as reçu une invitation.',ready:'Ta partie est prête à commencer.',joined:'Un joueur a rejoint ton salon.',abandoned:'Un joueur a quitté la partie.',finished:'Ta partie est terminée.'};
let pushReady=false;
async function gameVisible(){
 const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true});
 return windows.some(w=>{
  if(w.visibilityState!=='visible')return false;
  try{const u=new URL(w.url);return u.origin===ROOT.origin&&u.pathname.startsWith(ROOT.pathname);}catch(_){return false;}
 });
}
self.addEventListener('notificationclick',event=>{
 if(!event.notification.data?.tockPush)return;
 event.stopImmediatePropagation();event.notification.close();
 event.waitUntil((async()=>{const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true});const win=windows.find(w=>w.url===ROOT.href||w.url===INDEX);if(win)await win.focus();else await self.clients.openWindow(ROOT.href);})());
});
self.addEventListener('message',event=>{if(event.data==='tock-push-activate')event.waitUntil(self.skipWaiting());if(event.data==='tock-push-probe')event.ports?.[0]?.postMessage(pushReady?'tock-push-ready':'unavailable');});
try{
 importScripts('https://www.gstatic.com/firebasejs/13.4.0/firebase-app-compat.js','https://www.gstatic.com/firebasejs/13.4.0/firebase-messaging-compat.js');
 firebase.initializeApp({
  "apiKey": "AIzaSyBY1OpAxWUgtQpyGoKJX6UeDiZrd_r-Wmo",
  "authDomain": "tock-marceau.firebaseapp.com",
  "projectId": "tock-marceau",
  "storageBucket": "tock-marceau.firebasestorage.app",
  "messagingSenderId": "734374142471",
  "appId": "1:734374142471:web:c776b52552703c775180a2"
});
 firebase.messaging().onBackgroundMessage(async payload=>{
  const d=payload.data;if(!d||!Object.hasOwn(PUSH_MESSAGES,d.kind)||!/^[a-f0-9]{32}$/.test(d.binding||'')||!/^[a-f0-9]{64}$/.test(d.tag||''))return;
  const cache=await caches.open(PUSH_CACHE),saved=await cache.match(new URL('push-binding',ROOT).href);
  if(!saved||await saved.text()!==d.binding)return;
  if(await gameVisible())return;
  await self.registration.showNotification('Tock Marceau',{body:PUSH_MESSAGES[d.kind],icon:new URL('icons/tock-192.png',ROOT).href,tag:d.tag,data:{tockPush:true}});
 });
 pushReady=true;
}catch(_){}
