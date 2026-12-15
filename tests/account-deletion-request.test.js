'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {submitAccountDeletion}=require('../functions/account-deletion-request');
const NOW=1800000000000,A='fixture-owner',B='fixture-other';
const req=(uid=A,seconds=NOW/1000)=>({auth:{uid,token:{auth_time:seconds}},data:{confirmed:true}});
const isCode=code=>e=>e.code===code;
function fixture({user={},initial={},authError=null,clock=()=>NOW}={}){
 const docs=new Map(Object.entries(initial)),reads=[],writes=[],authReads=[];
 let chain=Promise.resolve();
 const db={collection(name){assert.equal(name,'accountDeletionLocks');return {doc:id=>({id})};},
  runTransaction(fn){const work=chain.then(async()=>{
   const changes=[];
   const tx={async get(ref){reads.push(ref.id);return {exists:docs.has(ref.id),data:()=>docs.get(ref.id)};},
    set(ref,value){changes.push([ref.id,value]);}};
   const result=await fn(tx);for(const [id,value] of changes){docs.set(id,value);writes.push(id);}
   return result;
  });chain=work.catch(()=>{});return work;}};
 const service={async getUser(uid){authReads.push(uid);if(authError)throw authError;
  return {uid,disabled:false,tokensValidAfterTime:new Date(NOW-60000).toUTCString(),...user};}};
 return {docs,reads,writes,authReads,run:(request=req(),options={enabled:true,clock})=>submitAccountDeletion(db,service,request,options)};
}
test('Deletion request adapter: disabled by default and rejects truthy non-boolean activation',async()=>{
 const f=fixture();
 for(const options of [{},{enabled:false},{enabled:'true'},{enabled:1}])
  await assert.rejects(f.run(req(),options),isCode('failed-precondition'));
 assert.deepEqual(f.authReads,[]);assert.deepEqual(f.reads,[]);assert.deepEqual(f.writes,[]);
});
test('Deletion request adapter: only exact explicit confirmation accepted; cannot target another UID',async()=>{
 const f=fixture();
 for(const data of [null,[],{}, {confirmed:false},{confirmed:'true'},{confirmed:true,uid:B},{confirmed:true,targetUid:B}]){
  await assert.rejects(f.run({...req(),data}),isCode('invalid-argument'));
 }
 assert.deepEqual(f.authReads,[]);assert.deepEqual(f.writes,[]);
});
test('Deletion request adapter: verified caller only; missing or stale authentication rejected',async()=>{
 const f=fixture();
 for(const request of [{data:{confirmed:true}},req('a/b'),req(A,NOW/1000-301),req(A,NOW/1000+1)])
  await assert.rejects(f.run(request),e=>['unauthenticated','failed-precondition'].includes(e.code));
 assert.deepEqual(f.authReads,[]);assert.deepEqual(f.writes,[]);
});
test('Deletion request adapter: disabled, mismatched or revoked Auth identity cannot lock account',async()=>{
 for(const [user,code] of [[{disabled:true},'permission-denied'],[{uid:B},'permission-denied'],
  [{tokensValidAfterTime:new Date(NOW+1000).toUTCString()},'failed-precondition'],
  [{tokensValidAfterTime:undefined},'failed-precondition']]){
  const f=fixture({user});
  await assert.rejects(f.run(),isCode(code));assert.deepEqual(f.authReads,[A]);
  assert.deepEqual(f.reads,[]);assert.deepEqual(f.writes,[]);
 }
});
test('Deletion request adapter: Auth lookup failure does not create a lock',async()=>{
 const f=fixture({authError:new Error('fixture unavailable')});
 await assert.rejects(f.run(),/fixture unavailable/);assert.deepEqual(f.writes,[]);
});
test('Deletion request adapter: authentication age rechecked after Auth lookup',async()=>{
 let calls=0;const f=fixture({clock:()=>calls++===0?NOW:NOW+300001});
 await assert.rejects(f.run(),isCode('failed-precondition'));assert.deepEqual(f.authReads,[A]);
 assert.deepEqual(f.writes,[]);
});
test('Deletion request adapter: successful request only acknowledges queueing and does not reset existing lock',async()=>{
 const f=fixture({initial:{[B]:{state:'review'}}});
 const results=await Promise.all([f.run(),f.run(),f.run()]);
 for(const result of results)assert.deepEqual(result,{requested:true,deletionComplete:false});
 assert.deepEqual(f.writes,[A]);assert.deepEqual(f.docs.get(A),{state:'requested',requestedAt:new Date(NOW)});
 assert.deepEqual(f.docs.get(B),{state:'review'});
});
test('Deletion request adapter: existing processing state and checkpoint preserved',async()=>{
 const original={state:'processing',workerToken:'fixture',checkpoint:{pages:3}};
 const f=fixture({initial:{[A]:original}});
 assert.deepEqual(await f.run(),{requested:true,deletionComplete:false});
 assert.deepEqual(f.docs.get(A),original);assert.deepEqual(f.writes,[]);
});
