'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {auditAccount,roomReferences}=require('../functions/account-audit');
const UID='fixture-account-a',OTHER='fixture-account-b',FIELD='document-id';
const doc=(id,value)=>({id,data:()=>value,exists:true});
const seats=()=>[{kind:'host',uid:OTHER},{kind:'guest',uid:null},{kind:'bot'},{kind:'bot'}];
const room=(id,extra={},index={})=>doc(id,{json:JSON.stringify({seats:seats(),host:OTHER,game:null,...extra}),...index});
function fixture(data={}){
 const reads=[];
 function query(key,offset=0,size=100){
  const rows=data[key]||[];
  return {orderBy(field){assert.equal(field,FIELD);return query(key,offset,size);},
   startAfter(cursor){const i=rows.indexOf(cursor);assert.ok(i>=0);return query(key,i+1,size);},
   limit(n){return query(key,offset,n);},
   async get(){reads.push({key,offset,size});return {docs:rows.slice(offset,offset+size)};},
   doc(id){return {async get(){reads.push({key,lookup:true});return rows.find(r=>r.id===id)||{exists:false,data:()=>undefined};},collection(name){return query(key+'/'+id+'/'+name);}};}
  };
 }
 return {reads,collection:name=>query(name),collectionGroup:name=>query('group:'+name),
  runTransaction(){assert.fail('Unexpected transaction');},batch(){assert.fail('Unexpected batch');}};
}
test('account audit counts direct and reverse references without exposing identifiers',async()=>{
 const db=fixture({
  profiles:[doc(UID,{nickname:'fixture-display-name'})],
  social:[doc(UID,{edges:[{uid:OTHER}]}),doc(OTHER,{edges:[{uid:UID}],invites:[{from:UID}]}),doc('fixture-third',{invites:[{from:UID}]}),doc('fixture-unrelated',{edges:[{uid:'different'}]})],
  presence:[doc(UID,{at:123})],
  playerBlocks:[doc(UID,{entries:[{uid:OTHER}]}),doc(OTHER,{entries:[{uid:UID,name:'fixture-display-name'}]})],
  moderationRate:[doc(UID,{count:1})],
  playerStats:[doc(UID,{})],
  accountPrivacyRequests:[doc(UID,{reference:'fixture-private-reference'}),doc(OTHER,{reference:'fixture-other-reference'})],
  rooms:[room('fixture-lobby',{seats:[{uid:UID},...seats().slice(1)]}),room('fixture-closed',{closed:{},game:{win:null},statSeats:[{uid:UID}]}),room('fixture-index-only',{}, {finishedUids:[UID]}),room('fixture-unrelated')],
  'group:views':[doc(UID,{json:'private'}),doc(OTHER,{}),doc(UID,{json:'orphaned view'})],
  friendCodes:[doc('fixture-code',{uid:UID}),doc('fixture-orphaned-code',{uid:UID}),doc('fixture-other-code',{uid:OTHER})],
  moderationReports:[doc('fixture-report-one',{reporterUid:UID,targetUid:UID}),doc('fixture-report-two',{targetUid:UID}),doc('fixture-report-three',{reviewerUid:UID}),doc('fixture-report-four',{reporterUid:OTHER})],
  ['playerStats/'+UID+'/games']:[doc('fixture-game-one',{}),doc('fixture-game-two',{})]
 });
 const r=await auditAccount(db,FIELD,UID,{pageSize:2,limit:20});
 assert.equal(r.mode,'read-only');assert.equal(r.scanComplete,true);assert.equal(r.fullErasureInventory,false);
 assert.deepEqual(r.own,{profiles:true,social:true,presence:true,playerBlocks:true,moderationRate:true,playerStats:true,accountPrivacyRequests:true});
 assert.deepEqual(r.references,{rooms:3,closedRooms:1,startedRooms:1,invalidRooms:0,views:2,friendCodes:2,socialDocuments:2,blockDocuments:1,moderationReports:3,ownGames:2});
 assert.equal(r.scans.views.scanned,3);assert.equal(r.scans.social.scanned,4);
 assert.ok(!JSON.stringify(r).includes('fixture-'));assert.ok(!JSON.stringify(r).includes('private'));
});
test('all known room identity fields are recognized including historical continuity and votes',()=>{
 for(const extra of [{host:UID},{seats:[{uid:UID},...seats().slice(1)]},{statSeats:[{uid:UID}]},{rematchVotes:[UID]},{continuity:{seen:[{uid:UID}]}},{continuity:{vote:{yes:[UID]}}}]){
  assert.equal(roomReferences(room('x',extra).data(),UID).matched,true);
 }
 for(const field of ['activeUids','finishedUids'])assert.equal(roomReferences(room('x',{}, {[field]:[UID]}).data(),UID).matched,true);
 assert.equal(roomReferences(room('x',{game:{playerNames:[UID]},chat:[{name:UID}]}).data(),UID).matched,false);
});
test('malformed rooms are reported and prevent a complete scan result',async()=>{
 const db=fixture({rooms:[doc('bad',{json:'bad'}),doc('null',{json:'null'}),doc('wrong',{json:'{"seats":[]}'}),room('valid')]});
 const r=await auditAccount(db,FIELD,UID);
 assert.equal(r.references.invalidRooms,3);assert.equal(r.scans.rooms.complete,true);assert.equal(r.scanComplete,false);
});
test('scan limits are per category and lookahead flags truncation without counting extra documents',async()=>{
 const db=fixture({rooms:[room('a',{host:UID}),room('b',{host:UID}),room('c',{host:UID})],friendCodes:[doc('a',{uid:UID}),doc('b',{uid:UID})]});
 const r=await auditAccount(db,FIELD,UID,{limit:2,pageSize:1});
 assert.equal(r.scanComplete,false);assert.equal(r.scans.rooms.scanned,2);assert.equal(r.scans.rooms.complete,false);
 assert.equal(r.references.rooms,2);assert.equal(r.scans.friendCodes.complete,true);
 assert.deepEqual(db.reads.filter(x=>x.key==='rooms').map(x=>[x.offset,x.size]),[[0,1],[1,1],[2,1]]);
});
test('empty data is a complete bounded scan but not proof of total erasure',async()=>{
 const r=await auditAccount(fixture(),FIELD,UID);
 assert.equal(r.scanComplete,true);assert.equal(r.fullErasureInventory,false);
 assert.ok(Object.values(r.own).every(x=>x===false));assert.ok(Object.values(r.references).every(x=>x===0));
});
test('invalid account identifiers and unsafe limits fail before reading',async()=>{
 const db=fixture();
 for(const uid of ['',null,'x/y','.','..','a'.repeat(129)])await assert.rejects(auditAccount(db,FIELD,uid),/Invalid account identifier/);
 for(const opts of [{limit:0},{limit:1001},{limit:1.2},{pageSize:0},{pageSize:101}])await assert.rejects(auditAccount(db,FIELD,UID,opts),/Invalid scan limits/);
 assert.deepEqual(db.reads,[]);
});
test('read errors are propagated rather than presenting incomplete results as successful',async()=>{
 const db=fixture(),collection=db.collection;db.collection=name=>{if(name==='rooms')throw Error('read failed');return collection(name);};
 await assert.rejects(auditAccount(db,FIELD,UID),/read failed/);
});

test('audit refuses malformed room identity containers rather than silently ignoring them',async()=>{
 const rooms=[
  room('bad-votes',{rematchVotes:{uid:UID}}),
  room('bad-seats',{seats:[null,...seats().slice(1)]}),
  room('bad-stat',{statSeats:[{uid:{value:UID}}]}),
  room('bad-seen',{continuity:{seen:UID}}),
  room('bad-yes',{continuity:{vote:{yes:[{uid:UID}]}}}),
  room('bad-index',{}, {activeUids:UID})
 ];
 const r=await auditAccount(fixture({rooms}),FIELD,UID);
 assert.equal(r.references.invalidRooms,rooms.length);
 assert.equal(r.scanComplete,false);
});
test('audit rejects malformed reverse reference documents even when no exact match is detected',async()=>{
 const r=await auditAccount(fixture({
  friendCodes:[doc('bad-code',{uid:{value:UID}})],
  social:[doc(OTHER,{edges:{uid:UID}})],
  playerBlocks:[doc(OTHER,{entries:[{uid:null}]})],
  moderationReports:[doc('bad-report',{targetUid:[UID]})]
 }),FIELD,UID);
 assert.equal(r.invalidReferenceDocuments,4);
 assert.equal(r.scanComplete,false);
 assert.equal(r.fullErasureInventory,false);
 assert.ok(!JSON.stringify(r).includes(UID));
});
test('audit accepts optional fields, null seats and sparse rematch vote placeholders used by game',async()=>{
 const r=await auditAccount(fixture({rooms:[room('valid',{statSeats:[null,{uid:UID}],rematchVotes:[null,UID],continuity:{seen:[null,{uid:UID}],vote:{yes:[null,UID]}}})]}),FIELD,UID);
 assert.equal(r.scanComplete,true);assert.equal(r.references.rooms,1);assert.equal(r.invalidReferenceDocuments,0);
});
