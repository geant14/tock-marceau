'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {MAX_BATCH,executeAccountBatch}=require('../functions/account-cleanup-executor');
const UID='fixture-owner',OTHER='fixture-other',TOKEN='a'.repeat(32),NOW=1000000;
const LOCK='accountDeletionLocks/'+UID;
const lease={state:'processing',workerToken:TOKEN,leaseUntilMs:NOW+60000};
function fixture(initial={},options={}){
 const docs=new Map(Object.entries({[LOCK]:lease,...initial}));
 const reads=[],writes=[];
 const db={collection:n=>({doc:id=>({path:n+'/'+id})}),doc:path=>({path}),
  async runTransaction(fn){
   const staged=[];
   const tx={async get(ref){
    assert.equal(staged.length,0,'Reads must precede writes');
    reads.push(ref.path);
    if(ref.path===options.failRead)throw Error('fixture read failure');
    return {exists:docs.has(ref.path),data:()=>structuredClone(docs.get(ref.path))};
   },delete(ref){staged.push({type:'delete',path:ref.path});},
   update(ref,patch){staged.push({type:'update',path:ref.path,patch:structuredClone(patch)});}};
   const result=await fn(tx);
   if(options.failCommit)throw Error('fixture commit failure');
   for(const w of staged){
    if(w.type==='delete')docs.delete(w.path);
    else docs.set(w.path,{...docs.get(w.path),...w.patch});
    writes.push(w);
   }
   return result;
  }};
 return {docs,reads,writes,run:(paths,extra={},clock=()=>NOW)=>executeAccountBatch(db,{uid:UID,workerToken:TOKEN,paths,...extra},clock)};
}
test('Account executor: deletes owned documents and prunes reverse references without disturbing other data',async()=>{
 const profile='profiles/'+UID,otherProfile='profiles/'+OTHER,otherSocial='social/'+OTHER,otherBlocks='playerBlocks/'+OTHER;
 const f=fixture({[profile]:{nickname:'Fixture'},[otherProfile]:{nickname:'Fixture'},
 [otherSocial]:{edges:[{uid:UID},{uid:'third'}],invites:[{from:UID},{from:'third',expires:0}],extra:123},
 [otherBlocks]:{entries:[{uid:UID},{uid:'third'}]},['friendCodes/code']:{uid:UID}});
 const paths=[profile,otherSocial,otherBlocks,'friendCodes/code'];
 assert.deepEqual(await f.run(paths),{deleted:2,updated:2,unchanged:0,review:[]});
 assert.equal(f.docs.has(profile),false);assert.equal(f.docs.has('friendCodes/code'),false);
 assert.deepEqual(f.docs.get(otherProfile),{nickname:'Fixture'});
 assert.deepEqual(f.docs.get(otherSocial),{edges:[{uid:'third'}],invites:[{from:'third',expires:0}],extra:123});
 assert.deepEqual(f.docs.get(otherBlocks),{entries:[{uid:'third'}]});
 assert.deepEqual(f.docs.get(LOCK),lease);
 assert.equal(f.reads[0],LOCK);
});
test('Account executor: repeat after successful cleanup does not write again',async()=>{
 const p='social/'+OTHER,q='profiles/'+UID;
 const f=fixture({[p]:{edges:[{uid:UID}]},[q]:{nickname:'Fixture'}});
 await f.run([p,q]);const writes=f.writes.length;
 assert.deepEqual(await f.run([p,q]),{deleted:0,updated:0,unchanged:2,review:[]});
 assert.equal(f.writes.length,writes);
});
test('Account executor: fresh ownership checks protect reassigned codes and unrelated social documents',async()=>{
 const p='friendCodes/reassigned',q='social/'+OTHER;
 const f=fixture({[p]:{uid:OTHER},[q]:{edges:[{uid:'third',name:'Fixture'}]}});
 assert.deepEqual(await f.run([p,q]),{deleted:0,updated:0,unchanged:2,review:[]});
 assert.deepEqual(f.writes,[]);
});
test('Account executor: moderation, malformed documents and stats roots are returned for review',async()=>{
 const r='moderationReports/report',s='playerStats/'+UID,m='social/'+OTHER,g=s+'/games/game';
 const f=fixture({[r]:{targetUid:UID},[s]:{},[m]:{edges:[{uid:UID}],invites:null},[g]:{outcome:'win'}});
 assert.deepEqual(await f.run([r,s,m,g]),{deleted:1,updated:0,unchanged:0,review:[
 {path:r,reason:'moderation-retention'},{path:s,reason:'verify-empty-statistics-subcollections'},
 {path:m,reason:'invalid-reference-list'}]});
 for(const p of [r,s,m])assert.equal(f.docs.has(p),true);
 assert.equal(f.docs.has(g),false);
});
test('Account executor: no writes without an unexpired matching processing lease',async()=>{
 const p='profiles/'+UID;
 for(const lock of [null,{}, {state:'requested'}, {...lease,workerToken:'b'.repeat(32)},
 {...lease,leaseUntilMs:NOW},{...lease,leaseUntilMs:NOW-1},{...lease,leaseUntilMs:'future'}]){
  const f=fixture({[p]:{}});
  if(lock===null)f.docs.delete(LOCK);else f.docs.set(LOCK,lock);
  await assert.rejects(f.run([p]),/Cleanup lease unavailable/);
  assert.equal(f.docs.has(p),true);assert.deepEqual(f.writes,[]);assert.deepEqual(f.reads,[LOCK]);
 }
});
test('Account executor: rejects unsupported paths and another account personal data before database access',async()=>{
 const f=fixture();
 for(const p of ['profiles/'+OTHER,'presence/'+OTHER,'playerStats/'+OTHER+'/games/game',
 'rooms/room','rooms/room/views/'+UID,LOCK,'playerStats/'+UID+'/unknown/game',
 '/social/'+OTHER,'social//'+OTHER,'social/..']){
  await assert.rejects(f.run([p]),/Invalid cleanup batch/);
 }
 assert.deepEqual(f.reads,[]);assert.deepEqual(f.writes,[]);
});
test('Account executor: enforces batch size and credential input limits',async()=>{
 const f=fixture(),p='profiles/'+UID;
 for(const paths of [null,[],Array(MAX_BATCH+1).fill(p)])await assert.rejects(f.run(paths),/Invalid cleanup batch/);
 for(const extra of [{uid:''},{uid:'x/y'},{workerToken:'bad'},{workerToken:null}])await assert.rejects(f.run([p],extra),/Invalid cleanup batch/);
 assert.deepEqual(f.reads,[]);assert.deepEqual(f.writes,[]);
 const paths=Array.from({length:MAX_BATCH},(_,i)=>'friendCodes/code'+i);
 assert.equal((await f.run(paths)).unchanged,MAX_BATCH);
});
test('Account executor: duplicate paths are processed once',async()=>{
 const p='profiles/'+UID,f=fixture({[p]:{}});
 assert.deepEqual(await f.run([p,p]),{deleted:1,updated:0,unchanged:0,review:[]});
 assert.deepEqual(f.reads,[LOCK,p]);assert.equal(f.writes.length,1);
});
test('Account executor: read failure cannot partially apply a batch',async()=>{
 const p='profiles/'+UID,q='presence/'+UID;
 const f=fixture({[p]:{},[q]:{}},{failRead:q});
 await assert.rejects(f.run([p,q]),/fixture read failure/);
 assert.equal(f.docs.has(p),true);assert.equal(f.docs.has(q),true);assert.deepEqual(f.writes,[]);
});
test('Account executor: interrupted commit leaves documents available for a subsequent retry',async()=>{
 const p='profiles/'+UID,q='presence/'+UID;
 const initial={[p]:{},[q]:{}};
 const f=fixture(initial,{failCommit:true});
 await assert.rejects(f.run([p,q]),/fixture commit failure/);
 assert.equal(f.docs.has(p),true);assert.equal(f.docs.has(q),true);assert.deepEqual(f.writes,[]);
 const retry=fixture(Object.fromEntries(f.docs));
 assert.equal((await retry.run([p,q])).deleted,2);
});
