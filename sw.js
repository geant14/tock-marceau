'use strict';
// Cache only the public game shell. No account data or API responses.
const PREFIX='tock-marceau-shell-';
const CACHE=PREFIX+'v1';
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
