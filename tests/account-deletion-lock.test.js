'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {COLLECTION,MAX_AUTH_AGE_MS,verifyDeletionRequest,requestDeletionLock,assertAccountsWritable}=require('../functions/account-deletion-lock');
const NOW=1800000000000,UID='fixture-target',OTHER='fixture-other';
const auth=(uid=UID,seconds=NOW/1000)=>({uid,token:{auth_time:seconds}});
const code=c=>e=>e.code===c;
function fixture(initial={}){
 const rows=new Map(Object.entries(initial)),reads=[],writes=[];
 let chain=Promise.resolve();
 const db={collection(name){assert.equal(name,COLLECTION);return {doc:id=>({id})};},
 runTransaction(fn){const pending=chain.then(async()=>{
  const staged=[];
  const tx={async get(ref){assert.equal(staged.length,0,'Reads must precede writes');reads.push(ref.id);return {exists:rows.has(ref.id),data:()=>rows.get(ref.id)};},
   set(ref,data){staged.push([ref.id,data]);}};
  const result=await fn(tx);
  for(const [id,data] of staged){rows.set(id,data);writes.push(id);}
  return result;
 });chain=pending.catch(()=>{});return pending;}};
 return {db,rows,reads,writes};
}
test('request identity comes exclusively from authenticated UID',()=>{
 const a={...auth(),targetUid:OTHER,token:{...auth().token,uid:OTHER}};
 assert.equal(verifyDeletionRequest(a,true,NOW),UID);
});
test('missing and invalid authentication is rejected',()=>{
 for(const a of [null,{},auth(''),auth('a/b'),auth('..'),auth('a'.repeat(129))])
  assert.throws(()=>verifyDeletionRequest(a,true,NOW),code('unauthenticated'));
});
test('explicit boolean confirmation is required',()=>{
 for(const value of [false,undefined,null,'true',1])assert.throws(()=>verifyDeletionRequest(auth(),value,NOW),code('failed-precondition'));
});
test('authentication exactly five minutes old is accepted but older is rejected',()=>{
 assert.equal(MAX_AUTH_AGE_MS,300000);
 assert.equal(verifyDeletionRequest(auth(UID,(NOW-MAX_AUTH_AGE_MS)/1000),true,NOW),UID);
 assert.throws(()=>verifyDeletionRequest(auth(UID,(NOW-MAX_AUTH_AGE_MS)/1000),true,NOW+1),code('failed-precondition'));
});
test('invalid and future token timestamps fail closed',()=>{
 for(const seconds of [null,'1800000000',-1,NaN,Infinity,1.5,Number.MAX_SAFE_INTEGER,NOW/1000+1])
  assert.throws(()=>verifyDeletionRequest(auth(UID,seconds),true,NOW),code('failed-precondition'));
 assert.throws(()=>verifyDeletionRequest({uid:UID,token:{}},true,NOW),code('failed-precondition'));
 for(const now of [NaN,-1,Infinity,1.5])assert.throws(()=>verifyDeletionRequest(auth(),true,now),code('invalid-argument'));
});
test('invalid requests cause no database reads or writes',async()=>{
 const f=fixture();
 await assert.rejects(requestDeletionLock(f.db,auth(),false,{now:NOW}),code('failed-precondition'));
 await assert.rejects(requestDeletionLock(f.db,null,true,{now:NOW}),code('unauthenticated'));
 assert.deepEqual(f.reads,[]);assert.deepEqual(f.writes,[]);
});
test('lock creation stores only the request state and server timestamp',async()=>{
 const f=fixture();
 assert.deepEqual(await requestDeletionLock(f.db,auth(),true,{now:NOW}),{requested:true,alreadyLocked:false});
 assert.deepEqual(f.rows.get(UID),{state:'requested',requestedAt:new Date(NOW)});
 assert.deepEqual(f.writes,[UID]);assert.equal(f.rows.has(OTHER),false);
});
test('repeated and overlapping requests never replace the first lock',async()=>{
 const f=fixture();
 const result=await Promise.all(Array.from({length:6},(_,i)=>requestDeletionLock(f.db,auth(),true,{now:NOW+i})));
 assert.equal(result.filter(r=>!r.alreadyLocked).length,1);
 assert.deepEqual(f.writes,[UID]);assert.deepEqual(f.rows.get(UID).requestedAt,new Date(NOW));
});
test('existing malformed or processing lock is never overwritten',async()=>{
 for(const record of [{},{state:'processing'},{state:'completed'}]){
  const f=fixture({[UID]:record});
  assert.deepEqual(await requestDeletionLock(f.db,auth(),true,{now:NOW}),{requested:true,alreadyLocked:true});
  assert.deepEqual(f.rows.get(UID),record);assert.deepEqual(f.writes,[]);
 }
});
test('write guard checks every distinct affected account in the transaction',async()=>{
 const f=fixture();
 await f.db.runTransaction(tx=>assertAccountsWritable(tx,f.db,[UID,OTHER,UID]));
 assert.deepEqual(f.reads,[UID,OTHER]);assert.deepEqual(f.writes,[]);
});
test('write guard rejects even malformed locks on another affected account',async()=>{
 for(const lock of [{},{state:'requested'},{state:'completed'}]){
  const f=fixture({[OTHER]:lock});
  await assert.rejects(f.db.runTransaction(async tx=>{
   await assertAccountsWritable(tx,f.db,[UID,OTHER]);
   tx.set({id:UID},{unexpected:true});
  }),code('failed-precondition'));
  assert.deepEqual(f.writes,[]);
 }
});
test('guard validates identities before reading and propagates read errors',async()=>{
 const f=fixture();
 for(const ids of [null,UID,[UID,''],[UID,'a/b']])
  await assert.rejects(f.db.runTransaction(tx=>assertAccountsWritable(tx,f.db,ids)),code('invalid-argument'));
 assert.deepEqual(f.reads,[]);
 await assert.rejects(assertAccountsWritable({get:async()=>{throw Error('read failed');}},f.db,[UID]),/read failed/);
});
test('a committed lock blocks subsequent guarded transactions',async()=>{
 const f=fixture();
 await requestDeletionLock(f.db,auth(),true,{now:NOW});
 await assert.rejects(f.db.runTransaction(tx=>assertAccountsWritable(tx,f.db,[UID])),code('failed-precondition'));
 await f.db.runTransaction(tx=>assertAccountsWritable(tx,f.db,[OTHER]));
 assert.deepEqual(f.writes,[UID]);
});
