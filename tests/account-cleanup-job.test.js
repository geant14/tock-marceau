'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {LEASE_MS,acquireCleanupJob,renewCleanupJob,releaseCleanupJob}=require('../functions/account-cleanup-job');
const {assertAccountsWritable}=require('../functions/account-deletion-lock');
const {executeAccountBatch}=require('../functions/account-cleanup-executor');
const UID='fixture-owner',OTHER='fixture-other',NOW=1000000,LOCK='accountDeletionLocks/'+UID;
function fixture(initial={state:'requested',requestedAt:new Date(NOW),checkpoint:{phase:'social',cursor:'fixture'}}){
 let now=NOW,tail=Promise.resolve();
 const docs=new Map(initial===null?[]:[[LOCK,structuredClone(initial)]]);
 const writes=[],reads=[];
 const db={collection:n=>({doc:id=>({path:n+'/'+id})}),doc:path=>({path}),
 runTransaction(fn){
  const pending=tail.then(async()=>{
   const staged=[];
   const tx={get:async ref=>{assert.equal(staged.length,0,'Reads must precede writes');reads.push(ref.path);return {exists:docs.has(ref.path),data:()=>structuredClone(docs.get(ref.path))};},
    update(ref,patch){staged.push({path:ref.path,patch:structuredClone(patch)});},
    delete(ref){staged.push({path:ref.path,remove:true});}};
   const result=await fn(tx);
   for(const w of staged){if(w.remove)docs.delete(w.path);else docs.set(w.path,{...docs.get(w.path),...w.patch});writes.push(w);}
   return result;
  });tail=pending.catch(()=>{});return pending;
 }};
 const clock=()=>now;
 return {db,docs,reads,writes,clock,advance:ms=>{now+=ms;},acquire:(uid=UID)=>acquireCleanupJob(db,uid,clock),renew:token=>renewCleanupJob(db,UID,token,clock),release:token=>releaseCleanupJob(db,UID,token,clock)};
}
test('Cleanup job: acquisition needs an existing deletion request',async()=>{
 const f=fixture(null);
 assert.deepEqual(await f.acquire(),{acquired:false,reason:'not-requested'});
 assert.deepEqual(f.writes,[]);assert.equal(f.docs.has(LOCK),false);
});
test('Cleanup job: acquisition preserves original request and durable checkpoint',async()=>{
 const f=fixture(),before=structuredClone(f.docs.get(LOCK));
 const job=await f.acquire();
 assert.equal(LEASE_MS,120000);assert.equal(job.acquired,true);
 assert.match(job.workerToken,/^[a-f0-9]{32}$/);assert.equal(job.leaseUntilMs,NOW+LEASE_MS);
 assert.deepEqual(f.docs.get(LOCK),{...before,state:'processing',workerToken:job.workerToken,leaseUntilMs:NOW+LEASE_MS,leaseStartedAtMs:NOW});
});
test('Cleanup job: overlapping acquisitions grant only one processing lease',async()=>{
 const f=fixture();
 const results=await Promise.all(Array.from({length:6},()=>f.acquire()));
 assert.equal(results.filter(r=>r.acquired).length,1);
 assert.equal(results.filter(r=>r.reason==='busy').length,5);
 assert.equal(f.writes.length,1);
});
test('Cleanup job: expired lease can be reclaimed without losing checkpoint',async()=>{
 const f=fixture(),first=await f.acquire();
 f.advance(LEASE_MS-1);assert.deepEqual(await f.acquire(),{acquired:false,reason:'busy'});
 f.advance(1);const second=await f.acquire();
 assert.equal(second.acquired,true);assert.notEqual(first.workerToken,second.workerToken);
 assert.equal(second.leaseUntilMs,NOW+2*LEASE_MS);
 assert.deepEqual(f.docs.get(LOCK).checkpoint,{phase:'social',cursor:'fixture'});
 await assert.rejects(f.renew(first.workerToken),/Cleanup lease unavailable/);
 await assert.rejects(f.release(first.workerToken),/Cleanup lease unavailable/);
 assert.equal(f.docs.get(LOCK).workerToken,second.workerToken);
});
test('Cleanup job: renewal extends the active lease and never shortens it',async()=>{
 const f=fixture(),job=await f.acquire();
 f.advance(60000);assert.deepEqual(await f.renew(job.workerToken),{leaseUntilMs:NOW+180000});
 f.advance(-1000);assert.deepEqual(await f.renew(job.workerToken),{leaseUntilMs:NOW+180000});
 assert.deepEqual(await f.acquire(),{acquired:false,reason:'busy'});
});
test('Cleanup job: expired credentials cannot renew or release the lock',async()=>{
 const f=fixture(),job=await f.acquire();
 f.advance(LEASE_MS);const before=structuredClone(f.docs.get(LOCK));
 await assert.rejects(f.renew(job.workerToken),/Cleanup lease unavailable/);
 await assert.rejects(f.release(job.workerToken),/Cleanup lease unavailable/);
 assert.deepEqual(f.docs.get(LOCK),before);assert.equal(f.writes.length,1);
});
test('Cleanup job: release removes processing rights but preserves account write barrier',async()=>{
 const f=fixture(),job=await f.acquire();
 assert.deepEqual(await f.release(job.workerToken),{released:true});
 const lock=f.docs.get(LOCK);
 assert.equal(lock.state,'requested');assert.equal(lock.workerToken,null);assert.equal(lock.leaseUntilMs,null);
 assert.deepEqual(lock.checkpoint,{phase:'social',cursor:'fixture'});
 await assert.rejects(f.db.runTransaction(tx=>assertAccountsWritable(tx,f.db,[UID])),e=>e.code==='failed-precondition');
 await f.db.runTransaction(tx=>assertAccountsWritable(tx,f.db,[OTHER]));
 const next=await f.acquire();assert.equal(next.acquired,true);assert.notEqual(next.workerToken,job.workerToken);
});
test('Cleanup job: unknown, terminal and malformed states require review',async()=>{
 for(const lock of [{},{state:'completed'},{state:'review'},{state:'requested',workerToken:'a'.repeat(32)},{state:'processing',workerToken:'bad',leaseUntilMs:0},{state:'processing',workerToken:'a'.repeat(32),leaseUntilMs:'expired'}]){
  const f=fixture(lock);
  assert.deepEqual(await f.acquire(),{acquired:false,reason:'review'});
  assert.deepEqual(f.docs.get(LOCK),lock);assert.deepEqual(f.writes,[]);
 }
});
test('Cleanup job: invalid identity, token and clock fail without changes',async()=>{
 const f=fixture();
 for(const uid of ['',null,'a/b','..','a'.repeat(129)])await assert.rejects(f.acquire(uid),/Invalid account identity/);
 for(const token of ['',null,'bad']){await assert.rejects(f.renew(token),/Invalid cleanup token/);await assert.rejects(f.release(token),/Invalid cleanup token/);}
 for(const now of [-1,NaN,Infinity,1.5,Number.MAX_SAFE_INTEGER])await assert.rejects(acquireCleanupJob(f.db,UID,()=>now),/Invalid cleanup clock/);
 assert.deepEqual(f.writes,[]);
});
test('Cleanup job: executor accepts only the current lease after recovery',async()=>{
 const f=fixture(),path='profiles/'+UID;
 f.docs.set(path,{nickname:'Fixture'});
 const first=await f.acquire();
 f.advance(LEASE_MS);const second=await f.acquire();
 await assert.rejects(executeAccountBatch(f.db,{uid:UID,workerToken:first.workerToken,paths:[path]},f.clock),/Cleanup lease unavailable/);
 assert.equal(f.docs.has(path),true);
 const result=await executeAccountBatch(f.db,{uid:UID,workerToken:second.workerToken,paths:[path]},f.clock);
 assert.equal(result.deleted,1);assert.equal(f.docs.has(path),false);
 assert.equal(f.docs.has(LOCK),true);
});
