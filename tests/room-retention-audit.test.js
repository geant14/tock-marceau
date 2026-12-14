'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {auditRooms}=require('../functions/room-retention-audit');
const DAY=86400000,N=1800000000000;
function doc(id,game,age,extra={}){
 return {id,data:()=>({updatedAt:new Date(N-age*DAY),json:JSON.stringify({seats:[{kind:'host',uid:'private-user-a'},{kind:'guest',uid:'private-user-b'},{kind:'bot'},{kind:'bot'}],game,...extra})})};
}
function fakeDb(docs){
 const reads=[];
 const q=(offset=0,size=100)=>({
  orderBy(field){assert.equal(field,'document-id');return q(offset,size);},
  startAfter(cursor){return q(docs.indexOf(cursor)+1,size);},
  limit(n){return q(offset,n);},
  async get(){reads.push({offset,size});return {docs:docs.slice(offset,offset+size)};}
 });
 return {reads,collection(name){assert.equal(name,'rooms');return q();}};
}
test('inventory classifies and paginates without disclosing identities',async()=>{
 const db=fakeDb([doc('private-room-one',null,3),doc('private-room-two',{win:null},4),doc('private-room-three',{win:0},40),{id:'private-broken',data:()=>({json:'bad'})}]);
 const report=await auditRooms(db,'document-id',{pageSize:2,limit:10,now:N});
 assert.equal(report.scanned,4);
 assert.equal(report.candidates,2);
 assert.equal(report.complete,true);
 assert.deepEqual(report.states.lobby,{rooms:1,candidates:1});
 assert.deepEqual(report.states.active,{rooms:1,candidates:0});
 assert.deepEqual(report.states.finished,{rooms:1,candidates:1});
 assert.deepEqual(report.states.unknown,{rooms:1,candidates:0});
 assert.ok(!JSON.stringify(report).includes('private-'));
 assert.deepEqual(db.reads,[{offset:0,size:2},{offset:2,size:2},{offset:4,size:2}]);
});
test('hard scan cap reports incomplete inventory, reading only one extra document',async()=>{
 const db=fakeDb([doc('a',null,3),doc('b',null,3),doc('c',null,3)]);
 const report=await auditRooms(db,'document-id',{pageSize:2,limit:2,now:N});
 assert.equal(report.scanned,2);
 assert.equal(report.candidates,2);
 assert.equal(report.complete,false);
 assert.deepEqual(db.reads,[{offset:0,size:2},{offset:2,size:1}]);
});
test('exact scan cap is marked complete after an empty lookahead',async()=>{
 const db=fakeDb([doc('a',null,3)]);
 const report=await auditRooms(db,'document-id',{limit:1,now:N});
 assert.equal(report.complete,true);
 assert.deepEqual(db.reads,[{offset:0,size:1},{offset:1,size:1}]);
});
test('empty inventory has no candidates and is complete',async()=>{
 const report=await auditRooms(fakeDb([]),'document-id',{now:N});
 assert.equal(report.scanned,0);assert.equal(report.candidates,0);assert.equal(report.complete,true);
});
test('transfer protected rooms are counted but never candidates',async()=>{
 const db=fakeDb([doc('a',null,40,{seats:[{kind:'host',uid:'a',transfer:{expires:N+1000}},{kind:'guest'},{kind:'bot'},{kind:'bot'}]})]);
 const report=await auditRooms(db,'document-id',{now:N});
 assert.equal(report.transferProtected,1);
 assert.equal(report.candidates,0);
});
test('unsafe inventory limits rejected before any read',async()=>{
 const db=fakeDb([]);
 for(const options of [{limit:0},{limit:1001},{pageSize:101},{pageSize:0},{limit:1.5}])await assert.rejects(auditRooms(db,'document-id',options),/Invalid scan limits/);
 assert.deepEqual(db.reads,[]);
});
