'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {SCHEDULE,dailyRoomReport,cleanupDay,claimDailyCleanup}=require('../functions/room-maintenance');
const N=1800000000000;
function logs(){const info=[],error=[];return {info,error,logger:{info:x=>info.push(x),error:x=>error.push(x)}};}
test('maintenance is scheduled daily at 4 AM Toronto time with bounded runtime',()=>{
 assert.equal(SCHEDULE.schedule,'0 4 * * *');
 assert.equal(SCHEDULE.timeZone,'America/Toronto');
 assert.equal(SCHEDULE.region,'northamerica-northeast1');
 assert.equal(SCHEDULE.maxInstances,1);
 assert.equal(SCHEDULE.concurrency,1);
 assert.equal(SCHEDULE.timeoutSeconds,120);
 assert.equal(SCHEDULE.retryCount,0);
});
test('scheduled maintenance defaults to report-only without claiming a destructive run',async()=>{
 const db={},field=Symbol('documentId'),clock=()=>N,l=logs();
 const report=await dailyRoomReport(db,field,{clock,logger:l.logger,claim:async()=>{throw Error('Unexpected claim');},run:async(d,f,o)=>{
  assert.equal(d,db);assert.equal(f,field);assert.equal(o.apply,false);assert.equal(o.clock,clock);
  return {mode:'dry-run',scanned:15,candidates:3,deleted:0,skipped:0,complete:true,deleteCap:10};
 }});
 assert.equal(report.event,'room-maintenance');
 assert.equal(report.startedAt,new Date(N).toISOString());
 assert.equal(report.candidates,3);assert.equal(report.deleted,0);
 assert.deepEqual(l.info,[report]);assert.deepEqual(l.error,[]);
});
test('real maintenance core performs reads only and aggregates without room identities',async()=>{
 const room={ref:{id:'private-room'},data:()=>({updatedAt:new Date(N-3*86400000),json:JSON.stringify({seats:[{kind:'host',uid:'private-user'},{kind:'guest'},{kind:'bot'},{kind:'bot'}],game:null})})};
 let reads=0;const q={limit(n){assert.equal(n,100);return q;},async get(){reads++;return {docs:[room]};}};
 const db={collection(n){assert.equal(n,'rooms');return {orderBy(f){assert.equal(f,'document-id');return q;}};},runTransaction(){throw Error('Unexpected write transaction');}};
 const l=logs();const r=await dailyRoomReport(db,'document-id',{clock:()=>N,logger:l.logger});
 assert.equal(reads,1);assert.equal(r.scanned,1);assert.equal(r.candidates,1);assert.equal(r.deleted,0);assert.equal(r.mode,'dry-run');
 assert.ok(!JSON.stringify(l.info).includes('private-'));
});
test('failures are propagated and logs omit error messages and document contents',async()=>{
 const l=logs(),err=Object.assign(Error('private room and player contents'),{code:'unavailable'});
 await assert.rejects(dailyRoomReport({},'id',{clock:()=>N,logger:l.logger,run:async()=>{throw err;}}),e=>e===err);
 assert.deepEqual(l.info,[]);
 assert.deepEqual(l.error,[{event:'room-maintenance-failed',startedAt:new Date(N).toISOString(),errorCode:'unavailable'}]);
 assert.ok(!JSON.stringify(l.error).includes('private'));
});

function claimDb(initial){
 let record=initial,chain=Promise.resolve(),writes=0;
 const db={collection(name){assert.equal(name,'_maintenance');return {doc(id){assert.equal(id,'roomCleanup');return {id};}};},
 runTransaction(fn){const task=chain.then(async()=>{
  let staged;
  const result=await fn({get:async()=>({exists:record!==undefined,data:()=>record}),set:(_,data)=>{staged=data;}});
  if(staged){record=staged;writes++;}
  return result;
 });chain=task.catch(()=>{});return task;}};
 return {db,record:()=>record,writes:()=>writes};
}
test('daily lock uses Toronto calendar dates across midnight and daylight saving time',()=>{
 assert.equal(cleanupDay(Date.parse('2026-12-15T04:59:59Z')),'2026-12-14');
 assert.equal(cleanupDay(Date.parse('2026-12-15T05:00:00Z')),'2026-12-15');
 assert.equal(cleanupDay(Date.parse('2026-07-15T03:59:59Z')),'2026-07-14');
 assert.equal(cleanupDay(Date.parse('2026-07-15T04:00:00Z')),'2026-07-15');
});
test('daily lock admits only one overlapping scheduled execution',async()=>{
 const f=claimDb();
 const outcomes=await Promise.all(Array.from({length:8},()=>claimDailyCleanup(f.db,N)));
 assert.equal(outcomes.filter(Boolean).length,1);assert.equal(f.writes(),1);
 assert.equal(f.record().lastDay,cleanupDay(N));
 assert.equal(await claimDailyCleanup(f.db,N+86400000),true);
 assert.equal(f.writes(),2);
});
test('invalid or future lock records fail closed',async()=>{
 for(const data of [{},{lastDay:'bad'},{lastDay:'2999-01-01'}]){
  const f=claimDb(data);assert.equal(await claimDailyCleanup(f.db,N),false);assert.equal(f.writes(),0);
 }
});
test('opt-in cleanup runs destructively once per day and repeated calls report only',async()=>{
 const f=claimDb(),l=logs(),modes=[];
 const opts={apply:true,clock:()=>N,logger:l.logger,run:async(_,__,o)=>{
  modes.push(o.apply);return {mode:o.apply?'apply':'dry-run',deleted:o.apply?3:0,candidates:3,complete:true};
 }};
 const first=await dailyRoomReport(f.db,'id',opts),second=await dailyRoomReport(f.db,'id',opts);
 assert.deepEqual(modes,[true,false]);assert.equal(first.automaticCleanup,'enabled');assert.equal(second.automaticCleanup,'daily-limit-reached');
 assert.equal(first.deleted,3);assert.equal(second.deleted,0);
});
test('failed destructive run consumes daily claim and never retries destructively',async()=>{
 const f=claimDb(),l=logs(),modes=[];
 const opts={apply:true,clock:()=>N,logger:l.logger,run:async(_,__,o)=>{
  modes.push(o.apply);if(o.apply)throw Error('interrupted');
  return {mode:'dry-run',deleted:0};
 }};
 await assert.rejects(dailyRoomReport(f.db,'id',opts),/interrupted/);
 const report=await dailyRoomReport(f.db,'id',opts);
 assert.deepEqual(modes,[true,false]);assert.equal(report.deleted,0);assert.equal(f.writes(),1);
});
test('lock failure cannot trigger cleanup',async()=>{
 const l=logs();let called=false;
 await assert.rejects(dailyRoomReport({},'id',{apply:true,clock:()=>N,logger:l.logger,claim:async()=>{throw Error('lock unavailable');},run:async()=>{called=true;}}),/lock unavailable/);
 assert.equal(called,false);
});
