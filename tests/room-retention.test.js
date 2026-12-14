'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {classifyRoom,RETENTION_MS}=require('../functions/room-retention');
const D=86400000,N=1800000000000;
const seats=()=>[{kind:'host',uid:'a'},{kind:'guest',uid:'b'},{kind:'bot'},{kind:'bot'}];
function row(overrides={},age=40*D){return {updatedAt:new Date(N-age),json:JSON.stringify({seats:seats(),game:null,...overrides})};}
test('unstarted room is retained for two days',()=>{
 assert.equal(classifyRoom(row({},2*D-1),N).candidate,false);
 assert.deepEqual(classifyRoom(row({},2*D),N),{state:'lobby',candidate:true,lastActivity:N-2*D});
});
test('unfinished matches are retained for thirty days',()=>{
 assert.equal(classifyRoom(row({game:{win:null}},29*D),N).candidate,false);
 assert.equal(classifyRoom(row({game:{win:null}},30*D),N).candidate,true);
});
test('finished matches are retained for thirty days, even if closed',()=>{
 const v={game:{win:0},closed:{at:N-10*D}};
 assert.equal(classifyRoom(row(v),N).state,'finished');
 assert.equal(classifyRoom(row(v),N).candidate,false);
 assert.equal(classifyRoom(row({game:{win:1},closed:{at:N-30*D}}),N).candidate,true);
});
test('closed unfinished matches are retained for seven days',()=>{
 assert.equal(classifyRoom(row({game:{win:null},closed:{at:N-6*D}}),N).candidate,false);
 assert.equal(classifyRoom(row({closed:{at:N-7*D}}),N).candidate,true);
});
test('presence newer than updatedAt protects an active game',()=>{
 const v=classifyRoom(row({game:{win:null},continuity:{seen:[{uid:'a',at:N-1000}]}}),N);
 assert.equal(v.candidate,false);assert.equal(v.lastActivity,N-1000);
});
test('an old identity cannot extend retention after a seat transfer',()=>{
 assert.equal(classifyRoom(row({game:{win:null},continuity:{seen:[{uid:'old',at:N-1000}]}}),N).candidate,true);
});
test('a temporary AI relay does not invalidate the human heartbeat',()=>{
 const s=seats();s[0].relay={reason:'personal',at:N-1000};
 assert.equal(classifyRoom(row({seats:s,game:{win:null},continuity:{seen:[{uid:'a',at:N-1000}]}}),N).candidate,false);
});
test('recent chat and pings protect a room',()=>{
 for(const key of ['chat','pings'])assert.equal(classifyRoom(row({[key]:[{at:N-1000}]}),N).candidate,false);
});
test('unexpired transfer prevents classification as candidate',()=>{
 const s=seats();s[0].transfer={expires:N+1000};
 const v=classifyRoom(row({seats:s}),N);
 assert.equal(v.candidate,false);assert.equal(v.protected,'transfer');
});
test('unknown malformed or future dates always fail closed',()=>{
 for(const data of [null,{},row({seats:[]}),row({game:{}}),row({game:{win:null},continuity:{seen:[{uid:'a',at:'bad'}]}}),row({},-1),row({closed:{}}),{updatedAt:new Date(N-D),json:'broken'}]){
  const v=classifyRoom(data,N);assert.equal(v.state,'unknown');assert.equal(v.candidate,false);
 }
});
test('Firestore Timestamp shape is supported',()=>{
 const data=row();data.updatedAt={toMillis:()=>N-RETENTION_MS.lobby};
 assert.equal(classifyRoom(data,N).candidate,true);
});
