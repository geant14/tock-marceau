import {test,before,beforeEach,after} from 'node:test';
import assert from 'node:assert/strict';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getFirestore,FieldPath} from 'firebase-admin/firestore';
import lock from '../functions/account-deletion-lock.js';
import job from '../functions/account-cleanup-job.js';
import orchestrator from '../functions/account-cleanup-orchestrator.js';
import verification from '../functions/account-cleanup-verification.js';
import statsRoot from '../functions/account-stats-root-cleanup.js';
import engine from '../functions/engine.js';
import continuity from '../functions/continuity.js';

// Strictly isolated demo project. Never use production credentials or endpoints.
const PROJECT='demo-tock-account-rules';
const endpoint=process.env.FIRESTORE_EMULATOR_HOST;
if(!/^127\.0\.0\.1:[0-9]{1,5}$/.test(endpoint||''))throw Error('Local Firestore emulator required');
const port=Number(endpoint.split(':')[1]);
if(port<1||port>65535)throw Error('Invalid emulator port');
const A='fixture-owner',B='fixture-other',ROOT='rooms/ABCDEFGH',LOCK='accountDeletionLocks/'+A;
const NOW=1800000000000;
const {requestDeletionLock,assertAccountsWritable}=lock;
const {acquireCleanupJob,LEASE_MS}=job;
const {runCleanupPage}=orchestrator;
const {verifyAccountCleanup}=verification;
let app,db;
before(()=>{
 app=initializeApp({projectId:PROJECT},'cleanup-emulator');
 db=getFirestore(app);
});
beforeEach(async()=>{
 const response=await fetch('http://'+endpoint+'/emulator/v1/projects/'+PROJECT+'/databases/(default)/documents',{method:'DELETE'});
 if(!response.ok)throw Error('Unable to reset demo emulator');
});
after(async()=>{if(app)await deleteApp(app);});
async function seed(entries){
 const batch=db.batch();
 for(const [path,data] of entries)batch.set(db.doc(path),data);
 await batch.commit();
}
const snap=path=>db.doc(path).get();
function room(){
 const seats=[
  {uid:A,kind:'host',name:'Owner',permanent:true},
  {uid:B,kind:'guest',name:'Other',permanent:true},
  {uid:null,kind:'bot',name:'Bot 2'},
  {uid:null,kind:'bot',name:'Bot 3'}
 ];
 const r={code:'ABCDEFGH',host:A,rev:1,matchNo:1,seats,game:engine.init(seats),
  statSeats:[{uid:A},{uid:B},null,null]};
 continuity.start(r,NOW);
 return r;
}
// Synthetic private-view renderer only. The production renderer still requires
// a separate integration test before activation.
function render(r,uid){
 const seat=r.seats.findIndex(s=>s.uid===uid);
 return {code:r.code,rev:r.rev,seat,game:r.game?{hands:r.game.hands.map((h,p)=>p===seat?h:h.map(()=>({r:'?'})))}:null};
}
async function start(clock){
 const now=clock();
 await requestDeletionLock(db,{uid:A,token:{auth_time:Math.floor(now/1000)}},true,{now});
 const lease=await acquireCleanupJob(db,A,clock);
 assert.equal(lease.acquired,true);
 return lease;
}
async function runToReview(token,clock){
 const outcomes=[];
 for(let i=0;i<40;i++){
  const result=await runCleanupPage(db,FieldPath.documentId(),{uid:A,workerToken:token},render,clock);
  outcomes.push(result);
  if(result.inventoryPassComplete)return outcomes;
 }
 throw Error('Unexpectedly incomplete test cleanup');
}
test('Admin emulator: real SDK transactions, deleted cursor, orphan view and final verification',async()=>{
 const r=room();
 const entries=[
  [ROOT,{json:JSON.stringify(r),activeUids:[A,B],finishedUids:[],updatedAt:new Date(NOW-1000)}],
  [ROOT+'/views/'+A,{json:'old'}],['rooms/ABCDEFGJ/views/'+A,{json:'orphan'}],
  ['profiles/'+A,{nickname:'Owner'}],['profiles/'+B,{nickname:'Other'}],
  ['accountPrivacyRequests/'+A,{reference:'fixture-a'}],['accountPrivacyRequests/'+B,{reference:'fixture-b'}],
  ['social/'+B,{edges:[{uid:A},{uid:'third'}],invites:[{from:A}]}],
  ['playerBlocks/'+B,{entries:[{uid:A},{uid:'third'}]}],
  ['playerStats/'+A+'/games/local-a',{outcome:'win'}]
 ];
 // 21 codes forces a second page after the first cursor document is deleted.
 for(let i=0;i<21;i++)entries.push(['friendCodes/'+String(i).padStart(2,'0'),{uid:A}]);
 await seed(entries);
 const clock=()=>NOW,lease=await start(clock);
 const outcomes=await runToReview(lease.workerToken,clock);
 assert.ok(outcomes.filter(x=>x.stage==='friendCodes').length>=2);
 for(const path of [ROOT+'/views/'+A,'rooms/ABCDEFGJ/views/'+A,'profiles/'+A,'accountPrivacyRequests/'+A,'friendCodes/00','friendCodes/20','playerStats/'+A+'/games/local-a'])
  assert.equal((await snap(path)).exists,false,path);
 assert.equal((await snap('profiles/'+B)).data().nickname,'Other');
 assert.equal((await snap('accountPrivacyRequests/'+B)).data().reference,'fixture-b');
 assert.deepEqual((await snap('social/'+B)).data(),{edges:[{uid:'third'}],invites:[]});
 assert.deepEqual((await snap('playerBlocks/'+B)).data().entries,[{uid:'third'}]);
 const afterRoom=JSON.parse((await snap(ROOT)).data().json);
 assert.equal(afterRoom.host,B);assert.equal(afterRoom.seats[0].uid,null);
 assert.deepEqual(afterRoom.game.b,r.game.b);
 const view=JSON.parse((await snap(ROOT+'/views/'+B)).data().json);
 assert.deepEqual(view.game.hands[1],r.game.hands[1]);
 assert.ok(view.game.hands[0].every(c=>c.r==='?'));
 const report=await verifyAccountCleanup(db,FieldPath.documentId(),A,{limit:100,pageSize:10});
 assert.equal(report.knownRecordsClear,true);
 assert.equal(report.reviewFlags.sharedHistory,true);
 assert.equal(report.fullErasureVerified,false);
 assert.equal(report.authDeletionAuthorized,false);
 assert.equal((await snap(LOCK)).data().state,'review');
 await assert.rejects(db.runTransaction(tx=>assertAccountsWritable(tx,db,[A])),e=>e.code==='failed-precondition');
});
test('Admin emulator: competing workers and expired credentials cannot bypass the lock',async()=>{
 let now=NOW;const clock=()=>now;
 await requestDeletionLock(db,{uid:A,token:{auth_time:NOW/1000}},true,{now});
 const candidates=await Promise.all([acquireCleanupJob(db,A,clock),acquireCleanupJob(db,A,clock)]);
 assert.equal(candidates.filter(x=>x.acquired).length,1);
 const first=candidates.find(x=>x.acquired);
 assert.equal((await runCleanupPage(db,FieldPath.documentId(),{uid:A,workerToken:first.workerToken},render,clock)).nextStage,'views');
 now+=LEASE_MS;
 const second=await acquireCleanupJob(db,A,clock);
 assert.equal(second.acquired,true);assert.notEqual(second.workerToken,first.workerToken);
 await assert.rejects(runCleanupPage(db,FieldPath.documentId(),{uid:A,workerToken:first.workerToken},render,clock),/Cleanup lease unavailable/);
 assert.equal((await runCleanupPage(db,FieldPath.documentId(),{uid:A,workerToken:second.workerToken},render,clock)).stage,'views');
 await runToReview(second.workerToken,clock);
 assert.equal((await snap(LOCK)).data().state,'review');
});
test('Admin emulator: moderation and statistics parent remain under review',async()=>{
 await seed([['moderationReports/report',{targetUid:A}],['playerStats/'+A,{}],['playerStats/'+A+'/games/game',{}]]);
 const clock=()=>NOW,lease=await start(clock);
 await runToReview(lease.workerToken,clock);
 assert.equal((await snap('moderationReports/report')).exists,true);
 assert.equal((await snap('playerStats/'+A)).exists,true);
 assert.equal((await snap('playerStats/'+A+'/games/game')).exists,false);
 const report=await verifyAccountCleanup(db,FieldPath.documentId(),A);
 assert.equal(report.knownRecordsClear,false);
 assert.equal(report.moderationReports,1);
 assert.equal(report.remainingOwn,1);
 assert.equal(report.reviewFlags.inventory,true);
 assert.equal(report.authDeletionAuthorized,false);
});

test('Admin emulator: empty statistics root can be removed after completed inventory',async()=>{
 const root='playerStats/'+A,other='playerStats/'+B;
 await seed([[root,{fixture:true}],[root+'/games/game',{outcome:'win'}],[other,{fixture:true}],[other+'/games/game',{}]]);
 const clock=()=>NOW,lease=await start(clock);
 await runToReview(lease.workerToken,clock);
 assert.equal((await snap(root+'/games/game')).exists,false);
 assert.equal((await snap(root)).exists,true);
 assert.deepEqual(await statsRoot.removeEmptyStatsRoot(db,A),{deleted:true,reviewRequired:false,reason:'empty-parent-removed'});
 assert.equal((await snap(root)).exists,false);
 assert.equal((await snap(other)).exists,true);
 assert.equal((await snap(other+'/games/game')).exists,true);
 assert.deepEqual(await statsRoot.removeEmptyStatsRoot(db,A),{deleted:false,reviewRequired:false,reason:'already-absent'});
 const report=await verifyAccountCleanup(db,FieldPath.documentId(),A);
 assert.equal(report.knownRecordsClear,true);
 assert.equal(report.authDeletionAuthorized,false);
 assert.equal((await snap(LOCK)).data().state,'review');
});
test('Admin emulator: unknown statistics subcollection prevents parent deletion',async()=>{
 const root='playerStats/'+A,child=root+'/unknown/fixture';
 await seed([[root,{}],[child,{fixture:true}]]);
 const clock=()=>NOW,lease=await start(clock);
 await runToReview(lease.workerToken,clock);
 assert.deepEqual(await statsRoot.removeEmptyStatsRoot(db,A),{deleted:false,reviewRequired:true,reason:'subcollections-present'});
 assert.equal((await snap(root)).exists,true);
 assert.equal((await snap(child)).exists,true);
});
test('Admin emulator: unknown descendants below missing statistics parent require review',async()=>{
 const root='playerStats/'+A,child=root+'/unknown/fixture/nested/leaf';
 await seed([[child,{fixture:true}]]);
 const clock=()=>NOW,lease=await start(clock);
 await runToReview(lease.workerToken,clock);
 assert.equal((await snap(root)).exists,false);
 assert.deepEqual(await statsRoot.removeEmptyStatsRoot(db,A),{deleted:false,reviewRequired:true,reason:'subcollections-present'});
 assert.equal((await snap(child)).exists,true);
 const report=await verifyAccountCleanup(db,FieldPath.documentId(),A);
 assert.equal(report.remainingOwn,0);
 assert.equal(report.rootsWithSubcollections,1);
 assert.equal(report.knownRecordsClear,false);
 assert.equal(report.authDeletionAuthorized,false);
});
test('Admin emulator: premature statistics cleanup is refused without deletion',async()=>{
 const root='playerStats/'+A;
 await seed([[root,{}]]);
 await assert.rejects(statsRoot.removeEmptyStatsRoot(db,A),/Cleanup review required/);
 await start(()=>NOW);
 await assert.rejects(statsRoot.removeEmptyStatsRoot(db,A),/Cleanup review required/);
 assert.equal((await snap(root)).exists,true);
});
test('Admin emulator: newly discovered game prevents statistics parent removal',async()=>{
 const root='playerStats/'+A,child=root+'/games/late-fixture';
 await seed([[root,{}]]);
 const clock=()=>NOW,lease=await start(clock);
 await runToReview(lease.workerToken,clock);
 // Deliberately simulate an administrative write bypassing the normal barrier.
 await seed([[child,{}]]);
 const result=await statsRoot.removeEmptyStatsRoot(db,A);
 assert.equal(result.deleted,false);assert.equal(result.reviewRequired,true);
 assert.equal((await snap(root)).exists,true);
 assert.equal((await snap(child)).exists,true);
});
