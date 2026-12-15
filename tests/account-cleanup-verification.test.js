'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {verifyAccountCleanup}=require('../functions/account-cleanup-verification');
const {STAGES}=require('../functions/account-cleanup-inventory');
const UID='fixture-owner',OTHER='fixture-other',FIELD='document-id';
const checkpoint={version:1,stage:null,cursor:null,pages:STAGES.length,inventoryReview:false,sharedHistoryReview:false,executorReview:false};
const ready={state:'review',inventoryPassComplete:true,workerToken:null,leaseUntilMs:null,checkpoint};
const doc=(id,value)=>({id,exists:true,data:()=>structuredClone(value)});
const stamp=n=>({n,isEqual(other){return other?.n===n;}});
function fixture(data={},options={}){
 const reads=[];
 let lockReads=0;
 function query(key,offset=0,size=100){
  const rows=data[key]||[];
  return {orderBy(field){assert.equal(field,FIELD);return query(key,offset,size);},
   startAfter(cursor){const i=rows.indexOf(cursor);assert.ok(i>=0);return query(key,i+1,size);},
   limit(n){return query(key,offset,n);},
   async get(){reads.push({key,offset,size});if(key===options.failRead)throw Error('fixture read failure');return {docs:rows.slice(offset,offset+size)};},
   doc(id){return {async get(){
    reads.push({key,id});
    if(key==='accountDeletionLocks'){
     assert.equal(id,UID);const first=lockReads++===0;
     const value=first?(Object.hasOwn(options,'before')?options.before:ready):(Object.hasOwn(options,'after')?options.after:ready);
     return {exists:value!==null,data:()=>structuredClone(value),updateTime:options.noStamp?undefined:stamp(first?1:options.changed?2:1)};
    }
    return rows.find(r=>r.id===id)||{exists:false,data:()=>undefined};
   },async listCollections(){reads.push({key,id,subcollections:true});if(key===options.failCollections)throw Error('fixture subcollection failure');return options.children?.[key+'/'+id]||[];},collection(name){return query(key+'/'+id+'/'+name);}};}
  };
 }
 const db={collection:name=>query(name),collectionGroup:name=>query('group:'+name),
  runTransaction(){assert.fail('Verification must not write');},batch(){assert.fail('Verification must not write');}};
 return {reads,run:(opts={},uid=UID)=>verifyAccountCleanup(db,FIELD,uid,opts)};
}
test('Verification: empty known records never authorize Auth deletion or claim full erasure',async()=>{
 const f=fixture();
 const report=await f.run();
 assert.deepEqual(report,{scanComplete:true,knownRecordsClear:true,remainingOwn:0,remainingReferences:0,
  rootsWithSubcollections:0,invalidRooms:0,moderationReports:0,reviewFlags:{inventory:false,sharedHistory:false,executor:false},
  fullErasureVerified:false,authDeletionAuthorized:false,manualReviewRequired:true});
 assert.equal(f.reads[0].key,'accountDeletionLocks');assert.equal(f.reads.at(-1).key,'accountDeletionLocks');
});
test('Verification: remaining owned and reverse references block known-record clearance',async()=>{
 const f=fixture({
  profiles:[doc(UID,{nickname:'Private fixture name'})],playerStats:[doc(UID,{})],
  rooms:[doc('room',{json:JSON.stringify({host:OTHER,seats:[{uid:OTHER},{uid:UID},{uid:null},{uid:null}]})})],
  'group:views':[doc(UID,{json:'private fixture view'})],
  friendCodes:[doc('code',{uid:UID})],
  social:[doc(OTHER,{invites:[{from:UID}]})],
  playerBlocks:[doc(OTHER,{entries:[{uid:UID}]})],
  moderationReports:[doc('report',{reviewerUid:UID})],
  ['playerStats/'+UID+'/games']:[doc('game',{})]
 });
 const report=await f.run();
 assert.equal(report.scanComplete,true);assert.equal(report.knownRecordsClear,false);
 assert.equal(report.remainingOwn,2);assert.equal(report.remainingReferences,7);assert.equal(report.moderationReports,1);
 assert.equal(report.authDeletionAuthorized,false);
 assert.ok(!JSON.stringify(report).includes('fixture'));
});
test('Verification: unrelated accounts and matching display names are not treated as ownership',async()=>{
 const f=fixture({profiles:[doc(OTHER,{nickname:UID})],friendCodes:[doc('code',{uid:OTHER})],
 social:[doc(OTHER,{edges:[{uid:OTHER,name:UID}]})],moderationReports:[doc('report',{targetUid:OTHER,targetName:UID})]});
 const r=await f.run();
 assert.equal(r.knownRecordsClear,true);assert.equal(r.remainingOwn,0);assert.equal(r.remainingReferences,0);
 assert.equal(r.fullErasureVerified,false);
});
test('Verification: scan truncation blocks clearance even without detected references',async()=>{
 const f=fixture({friendCodes:[doc('a',{uid:OTHER}),doc('b',{uid:OTHER}),doc('c',{uid:OTHER})]});
 const r=await f.run({limit:2,pageSize:1});
 assert.equal(r.scanComplete,false);assert.equal(r.knownRecordsClear,false);assert.equal(r.remainingReferences,0);
 assert.equal(r.authDeletionAuthorized,false);
});
test('Verification: malformed room blocks clearance',async()=>{
 const f=fixture({rooms:[doc('bad',{json:'invalid'})]});
 const r=await f.run();
 assert.equal(r.invalidRooms,1);assert.equal(r.scanComplete,false);assert.equal(r.knownRecordsClear,false);
});
test('Verification: historical review flags survive a clean structured audit',async()=>{
 const state={...ready,checkpoint:{...checkpoint,inventoryReview:true,sharedHistoryReview:true,executorReview:true}};
 const f=fixture({},{before:state,after:state});
 const r=await f.run();
 assert.equal(r.knownRecordsClear,true);assert.deepEqual(r.reviewFlags,{inventory:true,sharedHistory:true,executor:true});
 assert.equal(r.manualReviewRequired,true);assert.equal(r.authDeletionAuthorized,false);
});
test('Verification: missing, premature or malformed cleanup state stops before inventory reads',async()=>{
 for(const before of [null,{}, {...ready,state:'processing'},{...ready,inventoryPassComplete:false},
 {...ready,workerToken:'active'},{...ready,leaseUntilMs:1},{...ready,checkpoint:{...checkpoint,stage:'rooms'}},
 {...ready,checkpoint:{...checkpoint,pages:STAGES.length-1}},{...ready,checkpoint:{...checkpoint,inventoryReview:null}}]){
  const f=fixture({},{before});await assert.rejects(f.run(),/Cleanup not ready for verification/);
  assert.equal(f.reads.length,1);
 }
});
test('Verification: intervening lock changes and unavailable timestamps fail closed',async()=>{
 for(const options of [{changed:true},{noStamp:true},{after:null},{after:{...ready,state:'processing'}}]){
  const f=fixture({},options);
  await assert.rejects(f.run(),/Cleanup lock changed during verification/);
 }
});
test('Verification: read failures and invalid identity do not produce success reports',async()=>{
 const f=fixture({},{failRead:'rooms'});
 await assert.rejects(f.run(),/fixture read failure/);
 const g=fixture();for(const uid of ['',null,'a/b','..','a'.repeat(129)])await assert.rejects(g.run({},uid),/Invalid account identity/);
 assert.deepEqual(g.reads,[]);
});

test('Verification: orphan descendants in owned roots prevent clearance even without parent documents',async()=>{
 const f=fixture({},{children:{['playerStats/'+UID]:[{id:'unknown'}],['profiles/'+UID]:[{id:'private'}]}});
 const r=await f.run();
 assert.equal(r.remainingOwn,0);assert.equal(r.remainingReferences,0);
 assert.equal(r.rootsWithSubcollections,2);assert.equal(r.knownRecordsClear,false);
 assert.equal(r.authDeletionAuthorized,false);
 assert.ok(!JSON.stringify(r).includes('unknown'));
});
test('Verification: descendant inventory failure or malformed result fails closed',async()=>{
 await assert.rejects(fixture({},{failCollections:'profiles'}).run(),/fixture subcollection failure/);
 await assert.rejects(fixture({},{children:{['playerStats/'+UID]:[{}]}}).run(),/Invalid subcollection inventory/);
});
