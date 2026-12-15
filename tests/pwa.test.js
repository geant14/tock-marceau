'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=path.join(__dirname,'..'),read=p=>fs.readFileSync(path.join(root,p),'utf8');
const html=read('index.html'),manifest=JSON.parse(read('manifest.webmanifest')),sw=read('sw.js');
test('PWA: relative scoped manifest and icons',()=>{
 assert.equal(manifest.start_url,'./');assert.equal(manifest.scope,'./');assert.equal(manifest.display,'standalone');
 assert.deepEqual(manifest.icons.map(i=>i.sizes),['192x192','512x512']);
 assert.match(html,/rel="manifest" href="manifest.webmanifest"/);assert.match(html,/rel="apple-touch-icon"/);
 assert.match(html,/register\('\.\/sw\.js',\{scope:'\.\/'\}\)/);
});
test('PWA: Firebase, other origins, POSTs and unrelated paths are not intercepted',()=>{
 const handlers={};const scope='https://example.test/tock-marceau/';
 new Function('self','caches','fetch',sw)({registration:{scope},addEventListener:(name,fn)=>handlers[name]=fn},{},{});
 for(const [url,method,mode] of [['https://firebase.example.test/api','GET','cors'],[scope,'POST','navigate'],['https://example.test/other/index.html','GET','navigate'],[scope+'private.json','GET','cors']]){
  handlers.fetch({request:{url,method,mode},respondWith:()=>assert.fail('Unexpected cache interception')});
 }
});
test('PWA: offline invitations do not open a stale room',async()=>{
 const handlers={};const scope='https://example.test/tock-marceau/';
 new Function('self','caches','fetch',sw)({registration:{scope},addEventListener:(name,fn)=>handlers[name]=fn},{},async()=>{throw Error('Offline');});
 let result;handlers.fetch({request:{url:scope+'?room=ABCDEFGH',method:'GET',mode:'navigate'},respondWith:p=>result=p});
 const response=await result;assert.match(await response.text(),/Connexion nécessaire/);
});
test('PWA: publication includes only public files',()=>{
 const ci=read('.github/workflows/engine-tests.yml');
 assert.match(ci,/cp index\.html manifest\.webmanifest sw\.js _site\//);
 assert.match(ci,/python3 scripts\/build-pwa-icons\.py/);
});
