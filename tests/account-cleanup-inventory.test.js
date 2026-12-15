'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {MAX_PAGE,STAGES,readCleanupPage}=require('../functions/account-cleanup-inventory');
const UID='fixture-owner',OTHER='fixture-other',DOC_ID=Symbol('documentId');
function fixture(initial={}){
 const docs=new Map(Object.entries(initial)),reads=[];
 const ref=path=>({path,id:path.split('/').at(-1),collection:n=>collection(path+'/'+n),
  get:async()=>{reads.push({type:'direct',path});return snapshot(path);}});
 const snapshot=path=>({id:path.split('/').at(-1),ref:ref(path),exists:docs.has(path),data:()=>structuredClone(docs.get(path))});
 function query(matches,scope,after=null,size=null){
  return {orderBy(key){assert.equal(key,DOC_ID);return this;},
   startAfter(cursor){assert.equal(typeof cursor.path,'string');return query(matches,scope,cursor.path,size);},
   limit(n){assert.ok(n>=1&&n<=MAX_PAGE);return query(matches,scope,after,n);},
   async get(){reads.push({type:'query',scope,after,size});
    return {docs:[...docs.keys()].filter(p=>matches(p)&&(after===null||p>after)).sort().slice(0,size).map(snapshot)};}};
 }
 function collection(path){
  return {...query(p=>p.slice(0,p.lastIndexOf('/'))===path,path),doc:id=>ref(path+'/'+id)};
 }
 const db={collection,doc:ref,collectionGroup:n=>query(p=>p.split('/').at(-2)===n,'group:'+n)};
 return {docs,reads,read:(stage,extra={})=>readCleanupPage(db,DOC_ID,UID,{stage,...extra})};
}
function room(uid=UID){
 return {json:JSON.stringify({host:uid,seats:[{uid},{uid:null},{uid:null},{uid:null}]}),activeUids:[uid]};
}
test('Inventory: ordered stages cover room, view, social and own record sources',()=>{
 assert.deepEqual(STAGES,['rooms','views','friendCodes','social','playerBlocks','moderationReports','ownGames','ownDocuments']);
 assert.equal(MAX_PAGE,20);
});
test('Inventory: room page identifies structured references and flags corrupt rooms',async()=>{
 const f=fixture({'rooms/ABCDEFGH':room(),'rooms/ABCDEFGJ':room(OTHER),'rooms/ABCDEFGK':{json:'broken'},
 'rooms/ABCDEFGM':{...room(OTHER),finishedUids:[UID]}});
 const before=structuredClone([...f.docs]);
 assert.deepEqual(await f.read('rooms'),{stage:'rooms',scanned:4,done:true,nextCursor:null,items:[
 {kind:'room',code:'ABCDEFGH'},{kind:'review',path:'rooms/ABCDEFGK',reason:'invalid-room'},{kind:'room',code:'ABCDEFGM'}]});
 assert.deepEqual([...f.docs],before);
});
test('Inventory: collection-group views include orphaned views and flag unsupported target paths',async()=>{
 const f=fixture({['rooms/ABCDEFGH/views/'+UID]:{},['rooms/ABCDEFGH/views/'+OTHER]:{},
 ['rooms/ABCDEFGJ/views/'+UID]:{},['unknown/fixture/views/'+UID]:{}});
 const page=await f.read('views');
 assert.equal(page.scanned,4);assert.deepEqual(page.items,[
 {kind:'room',code:'ABCDEFGH'},{kind:'room',code:'ABCDEFGJ'},
 {kind:'review',path:'unknown/fixture/views/'+UID,reason:'unsupported-view-path'}]);
 assert.equal(f.reads[0].scope,'group:views');
});
test('Inventory: cursor remains usable after its document has been deleted',async()=>{
 const f=fixture({'friendCodes/a':{uid:UID},'friendCodes/b':{uid:UID},'friendCodes/c':{uid:OTHER},'friendCodes/d':{uid:UID}});
 const first=await f.read('friendCodes',{pageSize:2});
 assert.deepEqual(first,{stage:'friendCodes',scanned:2,items:[{kind:'document',path:'friendCodes/a'},{kind:'document',path:'friendCodes/b'}],done:false,nextCursor:'friendCodes/b'});
 f.docs.delete('friendCodes/a');f.docs.delete('friendCodes/b');
 const next=await f.read('friendCodes',{pageSize:2,cursor:first.nextCursor});
 assert.equal(next.scanned,2);assert.equal(next.nextCursor,'friendCodes/d');assert.deepEqual(next.items,[{kind:'document',path:'friendCodes/d'}]);
 assert.deepEqual(await f.read('friendCodes',{pageSize:2,cursor:next.nextCursor}),{stage:'friendCodes',scanned:0,items:[],done:true,nextCursor:null});
});
test('Inventory: nonmatching full page still advances cursor',async()=>{
 const f=fixture({'friendCodes/a':{uid:OTHER},'friendCodes/b':{uid:OTHER},'friendCodes/c':{uid:UID}});
 const p=await f.read('friendCodes',{pageSize:2});
 assert.deepEqual(p.items,[]);assert.equal(p.done,false);assert.equal(p.nextCursor,'friendCodes/b');
 assert.deepEqual((await f.read('friendCodes',{pageSize:2,cursor:p.nextCursor})).items,[{kind:'document',path:'friendCodes/c'}]);
});
test('Inventory: social references, blocks and malformed records are classified by exact UID',async()=>{
 const f=fixture({['social/'+OTHER]:{edges:[{uid:UID}]},'social/malformed':{edges:null},'social/unrelated':{edges:[{uid:OTHER}]},
 ['playerBlocks/'+OTHER]:{entries:[{uid:UID}]},'playerBlocks/unrelated':{entries:[{uid:OTHER,name:UID}]}});
 assert.deepEqual((await f.read('social')).items,[{kind:'document',path:'social/'+OTHER},{kind:'review',path:'social/malformed',reason:'invalid-reference-list'}].sort((a,b)=>a.path<b.path?-1:1));
 assert.deepEqual((await f.read('playerBlocks')).items,[{kind:'document',path:'playerBlocks/'+OTHER}]);
});
test('Inventory: moderation records are flagged, not selected for automatic deletion',async()=>{
 const f=fixture({'moderationReports/a':{reporterUid:UID},'moderationReports/b':{targetUid:UID},
 'moderationReports/c':{reviewerUid:UID},'moderationReports/d':{targetUid:OTHER,targetName:UID}});
 const p=await f.read('moderationReports');
 assert.deepEqual(p.items,['a','b','c'].map(x=>({kind:'review',path:'moderationReports/'+x,reason:'moderation-retention'})));
});
test('Inventory: own games are scoped to the requested account only',async()=>{
 const base='playerStats/'+UID+'/games/';
 const f=fixture({[base+'a']:{outcome:'win'},[base+'b']:{outcome:'loss'},['playerStats/'+OTHER+'/games/a']:{players:[UID]}});
 assert.deepEqual((await f.read('ownGames')).items,['a','b'].map(x=>({kind:'document',path:base+x})));
});
test('Inventory: direct documents include only existing owned roots and defer stats parent deletion',async()=>{
 const f=fixture({['profiles/'+UID]:{},['playerStats/'+UID]:{},['presence/'+OTHER]:{},['accountPrivacyRequests/'+UID]:{},['accountPrivacyRequests/'+OTHER]:{}});
 const p=await f.read('ownDocuments');
 assert.equal(p.scanned,7);assert.equal(p.done,true);assert.equal(p.nextCursor,null);
 assert.deepEqual(p.items,[{kind:'document',path:'profiles/'+UID},{kind:'review',path:'playerStats/'+UID,reason:'verify-empty-statistics-subcollections'},{kind:'document',path:'accountPrivacyRequests/'+UID}]);
 assert.equal(f.reads.every(x=>x.type==='direct'&&x.path.endsWith('/'+UID)),true);
});
test('Inventory: invalid stage, cursor and page bounds fail before database access',async()=>{
 const f=fixture();
 for(const [stage,extra] of [['unknown',{}],['rooms',{pageSize:0}],['rooms',{pageSize:21}],['rooms',{pageSize:1.5}],['rooms',{cursor:'social/x'}],['views',{cursor:'rooms/x'}],['ownGames',{cursor:'playerStats/'+OTHER+'/games/a'}],['ownDocuments',{cursor:'profiles/'+UID}]])
  await assert.rejects(f.read(stage,extra),/Invalid/);
 assert.deepEqual(f.reads,[]);
});
