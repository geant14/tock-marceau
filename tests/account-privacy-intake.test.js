'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {COLLECTION,TTL_MS,submitPrivacyIntake}=require('../functions/account-privacy-intake');
const NOW=1800000000000,A='fixture-owner',B='fixture-other';
const req=(uid=A,{guest=false,age=0,issued=0}={})=>({auth:{uid,token:{auth_time:NOW/1000-age,iat:NOW/1000-issued,firebase:{sign_in_provider:guest?'anonymous':'password'}}},data:{confirmed:true}});
function fixture({initial={},user={},clock=()=>NOW,guest=false}={}){
 const docs=new Map(Object.entries(initial)),writes=[],reads=[];let chain=Promise.resolve();
 const db={collection:name=>({doc:uid=>name+'/'+uid}),runTransaction(fn){
  const work=chain.then(async()=>{const pending=[];
   const result=await fn({get:async id=>({exists:docs.has(id),data:()=>docs.get(id)}),set:(id,value)=>pending.push([id,value])});
   for(const [id,value] of pending){docs.set(id,value);writes.push(id);}return result;});
  chain=work.catch(()=>{});return work;
 }};
 const service={getUser:async uid=>{reads.push(uid);return {uid,disabled:false,metadata:{creationTime:new Date(NOW-86400000).toUTCString()},tokensValidAfterTime:new Date(NOW-86400000).toUTCString(),providerData:guest?[]:[{providerId:'password'}],...user};}};
 return {docs,writes,reads,run:(r=req(),opts={enabled:true,clock})=>submitPrivacyIntake(db,service,r,opts)};
}
test('Privacy intake: disabled and invalid payloads never read or write',async()=>{
 const f=fixture();await assert.rejects(f.run(req(),{}),/disabled/);
 for(const data of [{confirmed:false},{confirmed:true,uid:B},{confirmed:'true'},null])await assert.rejects(f.run({...req(),data}),/confirmation/);
 assert.deepEqual(f.writes,[]);assert.deepEqual(f.reads,[]);
});
test('Privacy intake: requires verified fresh account authentication',async()=>{
 const f=fixture();
 await assert.rejects(f.run({data:{confirmed:true}}),/Authentication/);
 await assert.rejects(f.run(req(A,{age:301})),/Recent authentication/);
 assert.deepEqual(f.writes,[]);assert.deepEqual(f.reads,[]);
});
test('Privacy intake: one active reference per account, no lock or other account writes',async()=>{
 const f=fixture({initial:{[COLLECTION+'/'+B]:{fixture:true}}});
 const [a,b,c]=await Promise.all([f.run(),f.run(),f.run()]);
 assert.deepEqual(a,b);assert.deepEqual(b,c);assert.match(a.reference,/^TP-[A-F0-9]{32}$/);
 assert.equal(a.expiresAt,NOW+TTL_MS);assert.equal(a.deletionStarted,false);
 assert.deepEqual(f.writes,[COLLECTION+'/'+A]);assert.deepEqual(f.docs.get(COLLECTION+'/'+B),{fixture:true});
 assert.equal(f.docs.has('accountDeletionLocks/'+A),false);
});
test('Privacy intake: guest retains same session, fresh token required',async()=>{
 const f=fixture({guest:true});
 await assert.rejects(f.run(req(A,{guest:true,age:3600,issued:301})),/Refresh/);
 const r=await f.run(req(A,{guest:true,age:3600,issued:1}));
 assert.equal(r.requested,true);assert.deepEqual(f.writes,[COLLECTION+'/'+A]);
 const permanent=fixture();await assert.rejects(permanent.run(req(A,{guest:true,age:3600})),/Account unavailable/);
});
test('Privacy intake: disabled, revoked or mismatched users cannot submit',async()=>{
 for(const user of [{disabled:true},{uid:B},{tokensValidAfterTime:new Date(NOW+1000).toUTCString()}]){
  const f=fixture({user});await assert.rejects(f.run());assert.deepEqual(f.writes,[]);
 }
});
test('Privacy intake: existing lock and malformed or nonpending requests remain untouched',async()=>{
 for(const initial of [{'accountDeletionLocks/fixture-owner':{}},{[COLLECTION+'/'+A]:{state:'review'}},{[COLLECTION+'/'+A]:{state:'pending'}}]){
  const f=fixture({initial});await assert.rejects(f.run());assert.deepEqual(f.writes,[]);
 }
});
test('Privacy intake: expired pending reference can renew without starting deletion',async()=>{
 const first=fixture();const a=await first.run();const s=first.docs.get(COLLECTION+'/'+A);
 const old={...s,createdAt:new Date(NOW-TTL_MS),expiresAt:new Date(NOW)};
 const f=fixture({initial:{[COLLECTION+'/'+A]:old}});
 const b=await f.run();assert.notEqual(b.reference,a.reference);assert.equal(b.deletionStarted,false);
 assert.deepEqual(f.writes,[COLLECTION+'/'+A]);
});
test('Privacy intake: stale authentication during transaction and changed identity refuse writes',async()=>{
 let calls=0;const f=fixture({clock:()=>calls++===0?NOW:NOW+301000});
 await assert.rejects(f.run(),/Recent authentication/);assert.deepEqual(f.writes,[]);
 const first=fixture();await first.run();
 const other=fixture({initial:{[COLLECTION+'/'+A]:first.docs.get(COLLECTION+'/'+A)},user:{metadata:{creationTime:new Date(NOW-1000).toUTCString()}}});
 await assert.rejects(other.run(),/operator review/);assert.deepEqual(other.writes,[]);
});
