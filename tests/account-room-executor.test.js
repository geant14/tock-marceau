'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const engine=require('../functions/engine');
const continuity=require('../functions/continuity');
const {executeRoomDetach}=require('../functions/account-room-executor');
const NOW=1800000000000,CODE='ABCDEFGH',UID='fixture-0',OTHER='fixture-1',TOKEN='a'.repeat(32);
const ROOT='rooms/'+CODE,LOCK='accountDeletionLocks/'+UID,VIEW=ROOT+'/views/'+UID;
const lease={state:'processing',workerToken:TOKEN,leaseUntilMs:NOW+60000};
function makeRoom({started=true,humans=4}={}){
 const seats=Array.from({length:4},(_,p)=>p<humans?{kind:p?'guest':'host',uid:'fixture-'+p,name:'Player '+p,permanent:true}:{kind:'bot',uid:null,name:'Bot '+p});
 const r={code:CODE,host:UID,rev:7,matchNo:1,seats,game:started?engine.init(seats):null,statSeats:seats.map(s=>s.uid?{uid:s.uid}:null)};
 if(started)continuity.start(r,NOW);
 return r;
}
// Synthetic renderer: test routing and atomicity only, not production view privacy.
function render(r,uid){
 const seat=r.seats.findIndex(s=>s.uid===uid);
 return {code:r.code,rev:r.rev,seat,host:r.host===uid,game:r.game?{hands:r.game.hands.map((h,p)=>p===seat?h:h.map(()=>({r:'?'})))}:null};
}
function fixture(r=makeRoom(),options={}){
 const docs=new Map([[LOCK,structuredClone(lease)],[VIEW,{json:'old-private-view'}]]);
 if(r)docs.set(ROOT,{json:JSON.stringify(r),activeUids:r.seats.map(s=>s.uid).filter(Boolean),finishedUids:[],updatedAt:NOW-1000,extra:'preserve'});
 const reads=[],writes=[];
 const ref=path=>({path,collection:n=>({doc:id=>ref(path+'/'+n+'/'+id)})});
 const db={collection:n=>({doc:id=>ref(n+'/'+id)}),async runTransaction(fn){
  const staged=[];
  const tx={async get(r){assert.equal(staged.length,0,'Reads must precede writes');reads.push(r.path);
   if(r.path===options.failRead)throw Error('fixture read failure');
   return {exists:docs.has(r.path),data:()=>structuredClone(docs.get(r.path))};},
   update(r,patch){staged.push({type:'update',path:r.path,data:structuredClone(patch)});},
   set(r,data){staged.push({type:'set',path:r.path,data:structuredClone(data)});},
   delete(r){staged.push({type:'delete',path:r.path});}};
  const result=await fn(tx);
  if(options.failCommit)throw Error('fixture commit failure');
  for(const w of staged){
   if(w.type==='delete')docs.delete(w.path);
   else docs.set(w.path,w.type==='update'?{...docs.get(w.path),...w.data}:w.data);
   writes.push(w);
  }
  return result;
 }};
 return {docs,reads,writes,state:()=>JSON.parse(docs.get(ROOT).json),
  run:(extra={},renderer=render,clock=()=>NOW)=>executeRoomDetach(db,{uid:UID,workerToken:TOKEN,code:CODE,...extra},renderer,clock)};
}
test('Room executor: active host detachment updates room and private views atomically',async()=>{
 const f=fixture(),before=f.state(),oldRoot=structuredClone(f.docs.get(ROOT));
 const result=await f.run();
 assert.deepEqual(result,{roomUpdated:true,viewDeleted:true,viewsPublished:3,lockedViewsSkipped:0,sharedHistoryReview:true});
 const r=f.state();assert.equal(r.host,OTHER);assert.equal(r.rev,8);
 assert.equal(r.seats[0].kind,'vacant');assert.equal(r.seats[0].uid,null);
 for(const key of ['b','hands','deck','turn','stats'])assert.deepEqual(r.game[key],before.game[key]);
 assert.equal(f.docs.has(VIEW),false);
 assert.deepEqual(f.docs.get(ROOT).activeUids,['fixture-1','fixture-2','fixture-3']);
 assert.equal(f.docs.get(ROOT).updatedAt,oldRoot.updatedAt);assert.equal(f.docs.get(ROOT).extra,'preserve');
 for(let p=1;p<4;p++){
  const v=JSON.parse(f.docs.get(ROOT+'/views/fixture-'+p).json);
  assert.equal(v.seat,p);assert.equal(v.rev,8);assert.deepEqual(v.game.hands[p],before.game.hands[p]);
  assert.ok(v.game.hands[0].every(c=>c.r==='?'));
 }
 assert.deepEqual(f.docs.get(LOCK),lease);
});
test('Room executor: repeated cleanup does not rewrite a detached room',async()=>{
 const f=fixture();await f.run();const before=f.writes.length;
 assert.deepEqual(await f.run(),{roomUpdated:false,viewDeleted:false,viewsPublished:0,lockedViewsSkipped:0,sharedHistoryReview:false});
 assert.equal(f.writes.length,before);
});
test('Room executor: orphaned private view is removed without recreating absent room',async()=>{
 const f=fixture(null);
 assert.deepEqual(await f.run(),{roomUpdated:false,viewDeleted:true,viewsPublished:0,lockedViewsSkipped:0,sharedHistoryReview:false});
 assert.equal(f.docs.has(ROOT),false);assert.equal(f.docs.has(VIEW),false);
 assert.equal(f.writes.length,1);
});
test('Room executor: stale indexes are cleaned without rewriting unrelated room JSON',async()=>{
 const r=makeRoom();r.seats[0].uid='replacement';r.host='replacement';r.statSeats[0]={uid:'replacement'};continuity.start(r,NOW);
 const f=fixture(r),d=f.docs.get(ROOT);
 d.activeUids.push(UID);d.finishedUids=[UID,OTHER];const json=d.json;
 assert.deepEqual(await f.run(),{roomUpdated:true,viewDeleted:true,viewsPublished:0,lockedViewsSkipped:0,sharedHistoryReview:true});
 assert.equal(f.docs.get(ROOT).json,json);assert.equal(f.docs.get(ROOT).activeUids.includes(UID),false);
 assert.deepEqual(f.docs.get(ROOT).finishedUids,[OTHER]);
});
test('Room executor: another locked participant does not receive a recreated view',async()=>{
 const f=fixture();f.docs.set('accountDeletionLocks/'+OTHER,{state:'requested'});
 const result=await f.run();
 assert.equal(result.lockedViewsSkipped,1);assert.equal(result.viewsPublished,2);
 assert.equal(f.docs.has(ROOT+'/views/'+OTHER),false);
 assert.equal(f.state().seats[1].uid,OTHER);assert.equal(f.docs.has(VIEW),false);
});
test('Room executor: final human departure closes lobby without deleting room',async()=>{
 const f=fixture(makeRoom({started:false,humans:1}));
 const result=await f.run();
 assert.equal(result.roomUpdated,true);assert.equal(result.viewsPublished,0);
 assert.equal(f.state().host,null);assert.equal(f.state().closed.completed,false);
 assert.equal(f.state().game,null);assert.deepEqual(f.docs.get(ROOT).activeUids,[]);
});
test('Room executor: finished result is preserved and remaining finished indexes are rebuilt',async()=>{
 const r=makeRoom();r.game.win=1;r.closed={by:'Player 0',at:NOW-1000,completed:true};
 const f=fixture(r);const result=await f.run();
 assert.equal(result.sharedHistoryReview,true);assert.equal(f.state().game.win,1);
 assert.deepEqual(f.state().closed,r.closed);
 assert.deepEqual(f.docs.get(ROOT).finishedUids,['fixture-1','fixture-2','fixture-3']);
 assert.deepEqual(f.docs.get(ROOT).activeUids,[]);
});
test('Room executor: expired, missing and mismatched leases cause no writes',async()=>{
 for(const lock of [null,{}, {state:'requested'},{...lease,leaseUntilMs:NOW},{...lease,workerToken:'b'.repeat(32)}]){
  const f=fixture();if(lock===null)f.docs.delete(LOCK);else f.docs.set(LOCK,lock);
  await assert.rejects(f.run(),/Cleanup lease unavailable/);
  assert.equal(f.docs.has(VIEW),true);assert.deepEqual(f.writes,[]);
 }
});
test('Room executor: invalid arguments, corrupt room and mismatched room identity are rejected',async()=>{
 const f=fixture();
 for(const extra of [{code:'bad'},{uid:'a/b'},{workerToken:'bad'}])await assert.rejects(f.run(extra),/Invalid room cleanup arguments/);
 assert.deepEqual(f.reads,[]);
 f.docs.get(ROOT).json='broken';await assert.rejects(f.run(),SyntaxError);
 const r=makeRoom();r.code='BCDEFGHJ';f.docs.get(ROOT).json=JSON.stringify(r);
 await assert.rejects(f.run(),/Room identity mismatch/);
 f.docs.get(ROOT).json=JSON.stringify(makeRoom());f.docs.get(ROOT).activeUids=[null];
 await assert.rejects(f.run(),/Invalid room index/);assert.deepEqual(f.writes,[]);
});
test('Room executor: invalid renderer or failed read does not partially detach player',async()=>{
 const f=fixture(),before=structuredClone(Array.from(f.docs));
 await assert.rejects(f.run({},(r,uid)=>({...render(r,uid),seat:0})),/Invalid private view/);
 assert.deepEqual(Array.from(f.docs),before);assert.deepEqual(f.writes,[]);
 const g=fixture(makeRoom(),{failRead:'accountDeletionLocks/'+OTHER});
 await assert.rejects(g.run(),/fixture read failure/);
 assert.equal(g.state().host,UID);assert.equal(g.docs.has(VIEW),true);assert.deepEqual(g.writes,[]);
});
test('Room executor: failed commit leaves room and view intact for retry',async()=>{
 const f=fixture(makeRoom(),{failCommit:true});
 await assert.rejects(f.run(),/fixture commit failure/);
 assert.equal(f.state().host,UID);assert.equal(f.docs.has(VIEW),true);assert.deepEqual(f.writes,[]);
 const retry=fixture(f.state());assert.equal((await retry.run()).viewDeleted,true);
 assert.equal(retry.state().host,OTHER);
});
