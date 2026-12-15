'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {planAccountDocument:plan}=require('../functions/account-data-cleanup');
const UID='fixture-target',OTHER='fixture-other',THIRD='fixture-third';
test('direct account-owned documents are selected for deletion only for the exact UID',()=>{
 for(const collection of ['profiles','presence','moderationRate','social','playerBlocks','accountPrivacyRequests']){
  assert.deepEqual(plan(collection+'/'+UID,{},UID),{action:'delete'});
  assert.deepEqual(plan(collection+'/'+OTHER,{},UID),{action:'none'});
 }
});
test('missing documents are idempotent no-ops',()=>{
 for(const path of ['profiles/'+UID,'playerStats/'+UID+'/games/match','friendCodes/code','social/'+OTHER]){
  assert.deepEqual(plan(path,undefined,UID),{action:'none'});
 }
});
test('statistics ownership uses parent path rather than player names or result content',()=>{
 const own={players:['Same nickname','Other']},other={players:['Same nickname'],uid:UID};
 assert.deepEqual(plan('playerStats/'+UID+'/games/match',own,UID),{action:'delete'});
 assert.deepEqual(plan('playerStats/'+OTHER+'/games/match',other,UID),{action:'none'});
});
test('statistics root deletion requires explicit verification of its descendants',()=>{
 assert.deepEqual(plan('playerStats/'+UID,{},UID),{action:'review',reason:'verify-empty-statistics-subcollections'});
 assert.deepEqual(plan('playerStats/'+OTHER,{},UID),{action:'none'});
 assert.deepEqual(plan('playerStats/'+UID+'/unknown/child',{},UID),{action:'review',reason:'unsupported-path'});
});
test('friend codes are removed only when the current document identifies the target owner',()=>{
 assert.deepEqual(plan('friendCodes/fixture-code',{uid:UID},UID),{action:'delete'});
 assert.deepEqual(plan('friendCodes/fixture-code',{uid:OTHER},UID),{action:'none'});
 for(const data of [{},{uid:null},{uid:'a/b'}])assert.deepEqual(plan('friendCodes/fixture-code',data,UID),{action:'review',reason:'invalid-code-owner'});
});
test('reverse social references are pruned for all relationship states including blocks',()=>{
 const states=['friend','incoming','outgoing','blocked'];
 const kept={uid:OTHER,code:'other-code',state:'friend'};
 const data={edges:[...states.map(state=>({uid:UID,code:'target-code',state})),kept],
  invites:[{from:UID,fromCode:'target-code',expires:0},{from:THIRD,fromCode:'third-code',expires:1}],unrelated:true};
 const before=structuredClone(data);
 const result=plan('social/'+OTHER,data,UID);
 assert.deepEqual(result,{action:'update',patch:{edges:[kept],invites:[data.invites[1]]}});
 assert.deepEqual(data,before);
 assert.equal(Object.hasOwn(result.patch,'unrelated'),false);
 assert.deepEqual(plan('social/'+OTHER,{...data,...result.patch},UID),{action:'none'});
});
test('unrelated invitation data is preserved even when it is expired',()=>{
 const data={invites:[{from:OTHER,expires:0},{from:UID,expires:0}],edges:[{uid:THIRD,state:'friend'}]};
 assert.deepEqual(plan('social/'+OTHER,data,UID),{action:'update',patch:{invites:[data.invites[0]]}});
 assert.deepEqual(plan('social/'+OTHER,{invites:[{from:OTHER,expires:0}]},UID),{action:'none'});
});
test('room block references use UID, never display name',()=>{
 const keep={uid:OTHER,name:'Same nickname',at:123};
 const data={entries:[{uid:UID,name:'Same nickname',at:1},keep]};
 const before=structuredClone(data);
 assert.deepEqual(plan('playerBlocks/'+THIRD,data,UID),{action:'update',patch:{entries:[keep]}});
 assert.deepEqual(data,before);
 assert.deepEqual(plan('playerBlocks/'+THIRD,{entries:[keep]},UID),{action:'none'});
});
test('malformed reverse lists fail closed instead of returning a partial update',()=>{
 for(const data of [{edges:[{uid:UID}],invites:null},{edges:[null]},{edges:[{uid:UID},{uid:''}]},{invites:[{from:12}]},{edges:{uid:UID}}]){
  assert.deepEqual(plan('social/'+OTHER,data,UID),{action:'review',reason:'invalid-reference-list'});
 }
 assert.deepEqual(plan('playerBlocks/'+OTHER,{entries:[{name:'Unknown'}]},UID),{action:'review',reason:'invalid-reference-list'});
});
test('moderation records linked by any known role require separate retention review',()=>{
 for(const field of ['reporterUid','targetUid','reviewerUid']){
  assert.deepEqual(plan('moderationReports/fixture-report',{[field]:UID},UID),{action:'review',reason:'moderation-retention'});
 }
 assert.deepEqual(plan('moderationReports/fixture-report',{reporterUid:OTHER,targetUid:THIRD,targetName:UID},UID),{action:'none'});
});
test('unknown collections and malformed document data are not deleted',()=>{
 assert.deepEqual(plan('rooms/'+UID,{},UID),{action:'review',reason:'unsupported-collection'});
 assert.deepEqual(plan('unknown/'+UID,{},UID),{action:'review',reason:'unsupported-collection'});
 assert.deepEqual(plan('profiles/'+UID,null,UID),{action:'review',reason:'invalid-document'});
 assert.deepEqual(plan('profiles/'+UID,[],UID),{action:'review',reason:'invalid-document'});
});
test('invalid paths and account identifiers fail before planning any mutation',()=>{
 for(const uid of ['',null,'a/b','.','..','a'.repeat(129)])assert.throws(()=>plan('profiles/fixture',{},uid),/Invalid arguments/);
 for(const path of ['','/profiles/fixture','profiles//fixture','profiles/..','profiles/.','profiles/fixture/'])assert.throws(()=>plan(path,{},UID),/Invalid document path/);
 assert.throws(()=>plan(null,{},UID),/Invalid arguments/);
});
