'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {runCleanupPage}=require('../functions/account-cleanup-orchestrator');
const {acquireCleanupJob,LEASE_MS}=require('../functions/account-cleanup-job');
const {assertAccountsWritable}=require('../functions/account-deletion-lock');
const {STAGES}=require('../functions/account-cleanup-inventory');
const UID='fixture-owner',OTHER='fixture-other',NOW=1800000000000,DOC_ID=Symbol('documentId');
const LOCK='accountDeletionLocks/'+UID,ROOT='rooms/ABCDEFGH';
function room(){
 return {code:'ABCDEFGH',host:UID,rev:1,seats:[
 {uid:UID,kind:'host',name:'Owner'},{uid:OTHER,kind:'guest',name:'Other'},
 {uid:null,kind:'bot',name:'Bot'},{uid:null,kind:'guest',name:''}],game:null};
}
function render(r,uid){return {code:r.code,rev:r.rev,seat:r.seats.findIndex(s=>s.uid===uid)};}
function fixture(initial={}){
 let now=NOW,tail=Promise.resolve(),failAdvance=false;
 const docs=new Map(Object.entries({[LOCK]:{state:'requested',requestedAt:new Date(NOW)},...initial}));
 const ref=path=>({path,collection:n=>collection(path+'/'+n),get:async()=>snap(path)});
 const snap=path=>({id:path.split('/').at(-1),ref:ref(path),exists:docs.has(path),data:()=>structuredClone(docs.get(path))});
 function query(matches,after=null,size=null){
  return {orderBy(key){assert.equal(key,DOC_ID);return this;},
   startAfter(cursor){return query(matches,cursor.path,size);},
   limit(n){return query(matches,after,n);},
   async get(){return {docs:[...docs.keys()].filter(p=>matches(p)&&(after===null||p>after)).sort().slice(0,size).map(snap)};}};
 }
 function collection(path){return {...query(p=>p.slice(0,p.lastIndexOf('/'))===path),doc:id=>ref(path+'/'+id)};}
 const db={collection,doc:ref,collectionGroup:n=>query(p=>p.split('/').at(-2)===n),
 runTransaction(fn){
  const pending=tail.then(async()=>{
   const staged=[];
   const tx={get:async r=>{assert.equal(staged.length,0,'Reads must precede writes');return snap(r.path);},
    set(r,data){staged.push({path:r.path,data:structuredClone(data),type:'set'});},
    update(r,data){staged.push({path:r.path,data:structuredClone(data),type:'update'});},
    delete(r){staged.push({path:r.path,type:'delete'});}};
   const result=await fn(tx);
   if(failAdvance&&staged.some(w=>w.path===LOCK&&w.data?.checkpoint?.pages>(docs.get(LOCK).checkpoint?.pages||0))){
    failAdvance=false;throw Error('fixture checkpoint commit failed');
   }
   for(const w of staged){
    if(w.type==='delete')docs.delete(w.path);
    else docs.set(w.path,w.type==='update'?{...docs.get(w.path),...w.data}:w.data);
   }
   return result;
  });tail=pending.catch(()=>{});return pending;
 }};
 const clock=()=>now;
 return {docs,db,clock,advance:ms=>{now+=ms;},failNextAdvance:()=>{failAdvance=true;},
  acquire:()=>acquireCleanupJob(db,UID,clock),
  run:(token,renderer=render)=>runCleanupPage(db,DOC_ID,{uid:UID,workerToken:token},renderer,clock)};
}
const cp=(stage,cursor=null)=>({version:1,stage,cursor,pages:0,inventoryReview:false,sharedHistoryReview:false,executorReview:false});
test('Orchestrator: full pass cleans known records and stops at mandatory review',async()=>{
 const f=fixture({[ROOT]:{json:JSON.stringify(room()),activeUids:[UID,OTHER],finishedUids:[]},
 [ROOT+'/views/'+UID]:{},['rooms/ABCDEFGJ/views/'+UID]:{},
 ['profiles/'+UID]:{},['profiles/'+OTHER]:{nickname:'Other'},
 ['presence/'+UID]:{},['social/'+OTHER]:{edges:[{uid:UID},{uid:'third'}]},
 ['playerBlocks/'+OTHER]:{entries:[{uid:UID}]},'friendCodes/a':{uid:UID},
 ['playerStats/'+UID+'/games/game']:{},['playerStats/'+UID]:{},'moderationReports/a':{targetUid:UID}});
 const job=await f.acquire();const results=[];
 for(const stage of STAGES){const result=await f.run(job.workerToken);assert.equal(result.stage,stage);results.push(result);}
 assert.equal(results.at(-1).inventoryPassComplete,true);assert.equal(results.at(-1).nextStage,null);
 const lock=f.docs.get(LOCK);assert.equal(lock.state,'review');assert.equal(lock.workerToken,null);
 assert.equal(lock.checkpoint.pages,STAGES.length);assert.equal(lock.checkpoint.sharedHistoryReview,true);assert.equal(lock.checkpoint.inventoryReview,true);
 for(const p of [ROOT+'/views/'+UID,'rooms/ABCDEFGJ/views/'+UID,'profiles/'+UID,'presence/'+UID,'friendCodes/a','playerStats/'+UID+'/games/game'])assert.equal(f.docs.has(p),false,p);
 assert.equal(JSON.parse(f.docs.get(ROOT).json).host,OTHER);
 assert.deepEqual(f.docs.get('social/'+OTHER).edges,[{uid:'third'}]);assert.deepEqual(f.docs.get('playerBlocks/'+OTHER).entries,[]);
 for(const p of ['profiles/'+OTHER,'playerStats/'+UID,'moderationReports/a',LOCK])assert.equal(f.docs.has(p),true,p);
 assert.deepEqual(await f.acquire(),{acquired:false,reason:'review'});
 await assert.rejects(f.db.runTransaction(tx=>assertAccountsWritable(tx,f.db,[UID])),e=>e.code==='failed-precondition');
});
test('Orchestrator: pagination advances after removing the cursor document',async()=>{
 const initial={[LOCK]:{state:'requested',checkpoint:cp('friendCodes')}};
 for(let i=0;i<21;i++)initial['friendCodes/'+String(i).padStart(2,'0')]={uid:UID};
 const f=fixture(initial),job=await f.acquire();
 const first=await f.run(job.workerToken);
 assert.equal(first.scanned,20);assert.equal(first.nextStage,'friendCodes');assert.equal(f.docs.get(LOCK).checkpoint.cursor,'friendCodes/19');
 assert.equal(f.docs.has('friendCodes/19'),false);
 const second=await f.run(job.workerToken);
 assert.equal(second.scanned,1);assert.equal(second.nextStage,'social');assert.equal(f.docs.has('friendCodes/20'),false);
});
test('Orchestrator: crash after room detach preserves review marker before advancing',async()=>{
 const f=fixture({[ROOT]:{json:JSON.stringify(room()),activeUids:[UID,OTHER]},[ROOT+'/views/'+UID]:{}});
 const first=await f.acquire();f.failNextAdvance();
 await assert.rejects(f.run(first.workerToken),/fixture checkpoint commit failed/);
 assert.equal(f.docs.has(ROOT+'/views/'+UID),false);
 assert.equal(f.docs.get(LOCK).checkpoint.sharedHistoryReview,true);
 assert.equal(f.docs.get(LOCK).checkpoint.pages,0);
 f.advance(LEASE_MS);const second=await f.acquire();
 await assert.rejects(f.run(first.workerToken),/Cleanup lease unavailable/);
 const retry=await f.run(second.workerToken);
 assert.equal(retry.nextStage,'views');assert.equal(f.docs.get(LOCK).checkpoint.sharedHistoryReview,true);
 assert.equal(JSON.parse(f.docs.get(ROOT).json).rev,2);
});
test('Orchestrator: crash after document deletion can replay safely',async()=>{
 const f=fixture({[LOCK]:{state:'requested',checkpoint:cp('friendCodes')},'friendCodes/a':{uid:UID}});
 const first=await f.acquire();f.failNextAdvance();
 await assert.rejects(f.run(first.workerToken),/fixture checkpoint commit failed/);
 assert.equal(f.docs.has('friendCodes/a'),false);assert.equal(f.docs.get(LOCK).checkpoint.stage,'friendCodes');
 f.advance(LEASE_MS);const next=await f.acquire();
 assert.equal((await f.run(next.workerToken)).nextStage,'social');
 assert.equal(f.docs.get(LOCK).checkpoint.pages,1);
});
test('Orchestrator: renderer failure preserves room and checkpoint for retry',async()=>{
 const f=fixture({[ROOT]:{json:JSON.stringify(room()),activeUids:[UID,OTHER]},[ROOT+'/views/'+UID]:{}});
 const job=await f.acquire();
 await assert.rejects(f.run(job.workerToken,()=>{throw Error('fixture renderer failed');}),/fixture renderer failed/);
 assert.equal(f.docs.has(ROOT+'/views/'+UID),true);assert.equal(JSON.parse(f.docs.get(ROOT).json).host,UID);
 assert.equal(f.docs.get(LOCK).checkpoint.pages,0);
 assert.equal(f.docs.get(LOCK).checkpoint.sharedHistoryReview,true);
 assert.equal((await f.run(job.workerToken)).nextStage,'views');
});
test('Orchestrator: malformed inventory stays flagged across subsequent pages',async()=>{
 const f=fixture({[ROOT]:{json:'corrupt'}});
 const job=await f.acquire();
 await f.run(job.workerToken);await f.run(job.workerToken);
 assert.equal(f.docs.get(LOCK).checkpoint.inventoryReview,true);
 assert.equal(f.docs.get(ROOT).json,'corrupt');
});
test('Orchestrator: invalid checkpoint does not process data',async()=>{
 const f=fixture({[LOCK]:{state:'requested',checkpoint:{version:1,stage:'unknown'}},['profiles/'+UID]:{}});
 const job=await f.acquire();
 await assert.rejects(f.run(job.workerToken),/Invalid cleanup checkpoint/);
 assert.equal(f.docs.has('profiles/'+UID),true);
});
