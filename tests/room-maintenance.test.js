'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {SCHEDULE,dailyRoomReport}=require('../functions/room-maintenance');
const N=1800000000000;
function logs(){const info=[],error=[];return {info,error,logger:{info:x=>info.push(x),error:x=>error.push(x)}};}
test('maintenance is scheduled daily at 4 AM Toronto time with bounded runtime',()=>{
 assert.equal(SCHEDULE.schedule,'0 4 * * *');
 assert.equal(SCHEDULE.timeZone,'America/Toronto');
 assert.equal(SCHEDULE.region,'northamerica-northeast1');
 assert.equal(SCHEDULE.maxInstances,1);
 assert.equal(SCHEDULE.timeoutSeconds,120);
 assert.equal(SCHEDULE.retryCount,0);
});
test('scheduled maintenance cannot request deletion',async()=>{
 const db={},field=Symbol('documentId'),clock=()=>N,l=logs();
 const report=await dailyRoomReport(db,field,{clock,logger:l.logger,run:async(d,f,o)=>{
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
