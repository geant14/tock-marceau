import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore,FieldPath} from 'firebase-admin/firestore';
import lock from '../functions/account-deletion-lock.js';
import job from '../functions/account-cleanup-job.js';
import sessions from '../functions/account-session-revocation.js';
import worker from '../functions/account-deletion-worker.js';
import verification from '../functions/account-cleanup-verification.js';
import review from '../functions/account-deletion-review.js';
import approval from '../functions/account-deletion-approval.js';
import finalization from '../functions/account-finalization.js';
import {finalizeFixtureIdentity} from './support/account-finalization-emulator.mjs';

// Refuse all non-loopback endpoints and never use the live Tock project.
const PROJECT='demo-tock-account-rules';
function localEndpoint(name){
 const value=process.env[name];
 if(!/^127\.0\.0\.1:[0-9]{1,5}$/.test(value||'')||
  Number(value.split(':')[1])<1||Number(value.split(':')[1])>65535)
  throw Error('Local emulator required: '+name);
 return value;
}
const authEndpoint=localEndpoint('FIREBASE_AUTH_EMULATOR_HOST');
localEndpoint('FIRESTORE_EMULATOR_HOST');
const A='auth-fixture-owner',B='auth-fixture-other';
const email=uid=>uid+'@example.invalid';
const password='fixture-password-not-for-production';
let app,db,auth;
before(async()=>{
 app=initializeApp({projectId:PROJECT},'auth-cleanup-emulator');
 db=getFirestore(app);auth=getAuth(app);
 for(const uid of [A,B])await auth.createUser({uid,email:email(uid),password});
});
after(async()=>{if(app)await deleteApp(app);});
async function signIn(uid){
 const response=await fetch('http://'+authEndpoint+'/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key',{
  method:'POST',headers:{'Content-Type':'application/json'},
  body:JSON.stringify({email:email(uid),password,returnSecureToken:true})
 });
 return {ok:response.ok,data:await response.json()};
}
test('Auth emulator: revoke locked identity while other account remains usable',async()=>{
 const signed=await signIn(A);
 assert.equal(signed.ok,true);
 const token=await auth.verifyIdToken(signed.data.idToken,true);
 assert.equal(token.uid,A);
 await lock.requestDeletionLock(db,{uid:token.uid,token},true);
 const lease=await job.acquireCleanupJob(db,A);
 assert.equal(lease.acquired,true);
 const outcome=await sessions.revokeAccountSessions(db,auth,{uid:A,workerToken:lease.workerToken});
 assert.deepEqual(outcome,{sessionsRevoked:true,identityDeleted:false});
 const user=await auth.getUser(A);
 assert.equal(user.disabled,true);
 const record=(await db.collection(lock.COLLECTION).doc(A).get()).data();
 assert.equal(record.state,'processing');assert.equal(record.sessionsRevoked,true);
 assert.ok(record.sessionsRevokedAt.toMillis()>=Math.floor(record.requestedAt.toMillis()/1000)*1000);
 const denied=await signIn(A);
 assert.equal(denied.ok,false);assert.equal(denied.data.error?.message,'USER_DISABLED');
 await assert.rejects(auth.verifyIdToken(signed.data.idToken,true),e=>['auth/user-disabled','auth/id-token-revoked'].includes(e.code));
 assert.equal((await auth.getUser(B)).disabled,false);
 const other=await signIn(B);
 assert.equal(other.ok,true);
 assert.equal((await auth.verifyIdToken(other.data.idToken,true)).uid,B);
 assert.equal((await db.collection(lock.COLLECTION).doc(B).get()).exists,false);
});
test('Auth emulator: no valid deletion lease means no change to unrelated identity',async()=>{
 await assert.rejects(sessions.revokeAccountSessions(db,auth,{uid:B,workerToken:'a'.repeat(32)}),/Cleanup lease unavailable/);
 assert.equal((await auth.getUser(B)).disabled,false);
 assert.equal((await signIn(B)).ok,true);
});

test('Auth emulator: bounded worker revokes before cleanup, resumes and stops for review',async()=>{
 const uid='auth-worker-fixture';
 await auth.createUser({uid,email:email(uid),password});
 const profile=db.collection('profiles').doc(uid);
 const other=db.collection('profiles').doc(B);
 await profile.set({nickname:'Fixture'});await other.set({nickname:'Other'});
 const signed=await signIn(uid);assert.equal(signed.ok,true);
 const token=await auth.verifyIdToken(signed.data.idToken,true);
 await lock.requestDeletionLock(db,{uid:token.uid,token},true);
 const lockRef=db.collection(lock.COLLECTION).doc(uid);
 const render=()=>{throw Error('Unexpected room in worker fixture');};
 await assert.rejects(worker.processDeletionSlice(db,FieldPath.documentId(),auth,uid,render),/worker disabled/);
 assert.equal((await auth.getUser(uid)).disabled,false);
 assert.equal((await profile.get()).exists,true);
 const run=()=>worker.processDeletionSlice(db,FieldPath.documentId(),auth,uid,render,{enabled:true,maxPages:3});
 const first=await run();
 assert.deepEqual(first,{processedPages:3,state:'requested',identityDeleted:false});
 assert.equal((await auth.getUser(uid)).disabled,true);
 const state=(await lockRef.get()).data();
 assert.equal(state.state,'requested');assert.equal(state.sessionsRevoked,true);
 assert.equal(state.checkpoint.pages,3);
 let end=first;
 for(let i=0;i<10&&end.state!=='review';i++){
  end=await run();assert.ok(end.processedPages<=3);
 }
 assert.equal(end.state,'review');
 assert.equal((await profile.get()).exists,false);
 assert.equal((await other.get()).exists,true);
 assert.equal((await auth.getUser(uid)).disabled,true);
 assert.equal((await auth.getUser(B)).disabled,false);
 const report=await verification.verifyAccountCleanup(db,FieldPath.documentId(),uid);
 assert.equal(report.knownRecordsClear,true);assert.equal(report.authDeletionAuthorized,false);
 assert.deepEqual(await run(),{processedPages:0,state:'review',identityDeleted:false});
});
test('Auth emulator: worker refuses missing request and out-of-range page budget',async()=>{
 const render=()=>{throw Error('Unexpected room');};
 await assert.rejects(worker.processDeletionSlice(db,FieldPath.documentId(),auth,B,render,{enabled:true,maxPages:4}),/Invalid deletion worker options/);
 assert.deepEqual(await worker.processDeletionSlice(db,FieldPath.documentId(),auth,B,render,{enabled:true}),{processedPages:0,state:'not-requested',identityDeleted:false});
 assert.equal((await auth.getUser(B)).disabled,false);
});

test('Auth emulator: review removes only empty statistics parent and reports unresolved retention',async()=>{
 const uid='auth-review-fixture';
 await auth.createUser({uid,email:email(uid),password});
 const root=db.collection('playerStats').doc(uid);
 await root.set({fixture:true});
 await root.collection('games').doc('fixture').set({outcome:'win'});
 const reportRef=db.collection('moderationReports').doc('review-fixture');
 await reportRef.set({targetUid:uid,status:'pending'});
 const signed=await signIn(uid);assert.equal(signed.ok,true);
 const token=await auth.verifyIdToken(signed.data.idToken,true);
 await lock.requestDeletionLock(db,{uid:token.uid,token},true);
 const render=()=>{throw Error('Unexpected room');};
 const run=()=>worker.processDeletionSlice(db,FieldPath.documentId(),auth,uid,render,{enabled:true});
 const inspect=(enabled=true)=>review.prepareDeletionReview(db,FieldPath.documentId(),auth,uid,{enabled});
 await assert.rejects(inspect(),/Completed inventory and confirmed session revocation required/);
 let result;
 for(let i=0;i<10;i++){result=await run();if(result.state==='review')break;}
 assert.equal(result.state,'review');
 await assert.rejects(inspect(false),/Deletion review disabled/);
 assert.equal((await root.get()).exists,true);
 const report=await inspect();
 assert.equal(report.statistics.deleted,true);
 assert.equal((await root.get()).exists,false);
 assert.equal((await reportRef.get()).exists,true);
 assert.equal(report.verification.remainingOwn,0);
 assert.equal(report.verification.moderationReports,1);
 assert.equal(report.verification.knownRecordsClear,false);
 assert.ok(report.blockers.includes('moderation-retention'));
 assert.ok(report.blockers.includes('manual-retention-and-history-review'));
 assert.equal(report.authDeletionAuthorized,false);
 assert.equal((await auth.getUser(uid)).disabled,true);
 assert.equal((await auth.getUser(B)).disabled,false);
});
test('Auth emulator: review refuses unrequested identity and keeps other account intact',async()=>{
 await assert.rejects(review.prepareDeletionReview(db,FieldPath.documentId(),auth,B,{enabled:true}),/Completed inventory and confirmed session revocation required/);
 assert.equal((await auth.getUser(B)).disabled,false);
});

test('Auth emulator: independent operator can record review only after structured clearance',async()=>{
 const operator='auth-operator-fixture',uid='auth-approval-fixture';
 for(const id of [operator,uid])await auth.createUser({uid:id,email:email(id),password});
 await auth.setCustomUserClaims(operator,{tockDeletionOperator:true});
 const signed=await signIn(operator);assert.equal(signed.ok,true);
 const token=await auth.verifyIdToken(signed.data.idToken,true);
 const operatorAuth={uid:token.uid,token};
 const target=await signIn(uid);assert.equal(target.ok,true);
 const targetToken=await auth.verifyIdToken(target.data.idToken,true);
 await lock.requestDeletionLock(db,{uid:targetToken.uid,token:targetToken},true);
 const attestation={historyReviewed:true,retentionReviewed:true,providerCopiesReviewed:true,inventoryFlagsReviewed:true};
 const options={enabled:true,policyVersion:'fixture-v1'};
 const run=(identity=operatorAuth,checks=attestation,opts=options)=>approval.recordDeletionReviewApproval(db,FieldPath.documentId(),auth,identity,uid,checks,opts);
 await assert.rejects(run(),/Deletion review required/);
 await assert.rejects(run(operatorAuth,attestation,{}),/approval disabled/);
 await assert.rejects(run({uid,token:targetToken}),/Independent deletion operator required/);
 await assert.rejects(run(operatorAuth,{...attestation,historyReviewed:false}),/attestation required/);
 const render=()=>{throw Error('Unexpected room');};
 let result;
 for(let i=0;i<10;i++){result=await worker.processDeletionSlice(db,FieldPath.documentId(),auth,uid,render,{enabled:true});if(result.state==='review')break;}
 assert.equal(result.state,'review');
 const ref=db.collection(lock.COLLECTION).doc(uid);
 const residual=db.collection('moderationReports').doc('approval-fixture');
 await residual.set({targetUid:uid,status:'pending'});
 await assert.rejects(run(),/Unresolved structured records/);
 assert.equal((await ref.get()).data().reviewApproval,undefined);
 await residual.delete(); // Only a disposable fixture, not a retention decision.
 await auth.setCustomUserClaims(operator,{});
 await assert.rejects(run(),/Deletion operator unavailable/);
 await auth.setCustomUserClaims(operator,{tockDeletionOperator:true});
 const done=await run();
 assert.deepEqual(done,{reviewApprovalRecorded:true,authDeletionAuthorized:false,identityDeleted:false});
 const saved=(await ref.get()).data();
 assert.equal(saved.state,'review');assert.equal(saved.reviewApproval.operatorUid,operator);
 assert.equal(saved.reviewApproval.policyVersion,'fixture-v1');
 assert.deepEqual(saved.reviewApproval.attestation,attestation);
 assert.equal((await auth.getUser(uid)).disabled,true);
 assert.equal((await auth.getUser(operator)).disabled,false);
 await assert.rejects(run(),/already recorded/);
});

test('Auth emulator: finalization requires approval and rechecks data before deleting only disposable identity',async()=>{
 const uid='auth-finalize-fixture-one',operator='auth-operator-fixture';
 await auth.createUser({uid,email:email(uid),password});
 const signed=await signIn(uid);assert.equal(signed.ok,true);
 const token=await auth.verifyIdToken(signed.data.idToken,true);
 await lock.requestDeletionLock(db,{uid:token.uid,token},true);
 const render=()=>{throw Error('Unexpected room');};
 let result;
 for(let i=0;i<10;i++){result=await worker.processDeletionSlice(db,FieldPath.documentId(),auth,uid,render,{enabled:true});if(result.state==='review')break;}
 assert.equal(result.state,'review');
 const run=()=>finalizeFixtureIdentity(app,uid,{enabled:true});
 await assert.rejects(run(),/Fixture review approval required/);
 await assert.rejects(finalizeFixtureIdentity(app,uid),/finalization disabled/);
 await assert.rejects(finalizeFixtureIdentity(app,B,{enabled:true}),/Disposable emulator identity required/);
 const login=await signIn(operator);assert.equal(login.ok,true);
 const opToken=await auth.verifyIdToken(login.data.idToken,true);
 await approval.recordDeletionReviewApproval(db,FieldPath.documentId(),auth,{uid:operator,token:opToken},uid,
  {historyReviewed:true,retentionReviewed:true,providerCopiesReviewed:true,inventoryFlagsReviewed:true},{enabled:true,policyVersion:'fixture-v1'});
 const residual=db.collection('profiles').doc(uid);
 await residual.set({nickname:'Late fixture'});
 await assert.rejects(run(),/Unresolved structured records/);
 assert.equal((await auth.getUser(uid)).disabled,true);
 await residual.delete();
 const expected={identityDeleted:true,fullErasureVerified:false,lockRetained:true};
 assert.deepEqual(await run(),expected);
 await assert.rejects(auth.getUser(uid),e=>e.code==='auth/user-not-found');
 const saved=(await db.collection(lock.COLLECTION).doc(uid).get()).data();
 assert.equal(saved.state,'completed-emulator');assert.equal(saved.identityDeleted,true);
 assert.equal((await auth.getUser(B)).disabled,false);
 assert.deepEqual(await run(),expected);
});

async function prepareInterruptedFixture(uid){
 const operator='auth-operator-fixture';
 await auth.createUser({uid,email:email(uid),password});
 const signed=await signIn(uid);assert.equal(signed.ok,true);
 const token=await auth.verifyIdToken(signed.data.idToken,true);
 await lock.requestDeletionLock(db,{uid:token.uid,token},true);
 const render=()=>{throw Error('Unexpected room');};
 let result;
 for(let i=0;i<10;i++){
  result=await worker.processDeletionSlice(db,FieldPath.documentId(),auth,uid,render,{enabled:true});
  if(result.state==='review')break;
 }
 assert.equal(result.state,'review');
 const login=await signIn(operator);assert.equal(login.ok,true);
 const opToken=await auth.verifyIdToken(login.data.idToken,true);
 await approval.recordDeletionReviewApproval(db,FieldPath.documentId(),auth,{uid:operator,token:opToken},uid,
  {historyReviewed:true,retentionReviewed:true,providerCopiesReviewed:true,inventoryFlagsReviewed:true},{enabled:true,policyVersion:'fixture-v1'});
 const ref=db.collection(lock.COLLECTION).doc(uid);
 // Simulate the durable marker left by an interrupted emulator finalizer.
 await ref.update({state:'finalizing-emulator',finalizingAt:new Date()});
 return ref;
}
test('Auth emulator: interrupted finalization with existing identity requires review and never repeats deletion',async()=>{
 const uid='auth-finalize-fixture-interrupted-present';
 const ref=await prepareInterruptedFixture(uid);
 await assert.rejects(finalizeFixtureIdentity(app,uid,{enabled:true}),/Interrupted fixture identity still exists/);
 assert.equal((await auth.getUser(uid)).disabled,true);
 const saved=(await ref.get()).data();
 assert.equal(saved.state,'finalizing-emulator');
 assert.equal(saved.identityDeleted,undefined);
});
test('Auth emulator: interrupted finalization recovers after verified absence and retains lock',async()=>{
 const uid='auth-finalize-fixture-interrupted-absent';
 const ref=await prepareInterruptedFixture(uid);
 // Simulate the Auth operation succeeding immediately before interruption.
 await auth.deleteUser(uid);
 const expected={identityDeleted:true,fullErasureVerified:false,lockRetained:true};
 assert.deepEqual(await finalizeFixtureIdentity(app,uid,{enabled:true}),expected);
 const saved=(await ref.get()).data();
 assert.equal(saved.state,'completed-emulator');assert.equal(saved.identityDeleted,true);
 await assert.rejects(auth.getUser(uid),e=>e.code==='auth/user-not-found');
 assert.deepEqual(await finalizeFixtureIdentity(app,uid,{enabled:true}),expected);
 assert.equal((await auth.getUser(B)).disabled,false);
});

test('Auth emulator: candidate finalization binds current review, requires operator and refuses ambiguous retry',async()=>{
 const uid='auth-finalize-fixture-candidate',operator='auth-operator-fixture';
 await auth.createUser({uid,email:email(uid),password});
 const signed=await signIn(uid),token=await auth.verifyIdToken(signed.data.idToken,true);
 await lock.requestDeletionLock(db,{uid,token},true);
 let result;
 for(let i=0;i<10;i++){
  result=await worker.processDeletionSlice(db,FieldPath.documentId(),auth,uid,()=>{throw Error('Unexpected room');},{enabled:true});
  if(result.state==='review')break;
 }
 assert.equal(result.state,'review');
 const login=await signIn(operator),opToken=await auth.verifyIdToken(login.data.idToken,true),op={uid:operator,token:opToken};
 const opts={enabled:true,policyVersion:'fixture-v1'};
 const run=(options=opts)=>finalization.finalizeAccountIdentity(db,FieldPath.documentId(),auth,op,uid,options);
 await assert.rejects(run({}),/finalization disabled/);
 await assert.rejects(run(),/Bound review approval required/);
 await approval.recordDeletionReviewApproval(db,FieldPath.documentId(),auth,op,uid,
  {historyReviewed:true,retentionReviewed:true,providerCopiesReviewed:true,inventoryFlagsReviewed:true},opts);
 const ref=db.collection(lock.COLLECTION).doc(uid),snapshot=(await ref.get()).data();
 await ref.update({'checkpoint.sharedHistoryReview':!snapshot.checkpoint.sharedHistoryReview});
 await assert.rejects(run(),/no longer matches state/);
 assert.equal((await auth.getUser(uid)).disabled,true);
 await ref.update({'checkpoint.sharedHistoryReview':snapshot.checkpoint.sharedHistoryReview});
 const residual=db.collection('profiles').doc(uid);await residual.set({nickname:'Disposable late fixture'});
 await assert.rejects(run(),/Unresolved structured records/);
 await residual.delete();
 // Inject failure immediately before the external Auth operation.
 const failingAuth={getUser:id=>auth.getUser(id),deleteUser:async()=>{throw Error('Fixture interruption');}};
 await assert.rejects(finalization.finalizeAccountIdentity(db,FieldPath.documentId(),failingAuth,op,uid,opts),/Fixture interruption/);
 assert.equal((await ref.get()).data().state,'finalizing');
 await assert.rejects(run(),/Interrupted identity still exists/);
 assert.equal((await auth.getUser(uid)).disabled,true);
 // Simulate verified external completion on this disposable emulator identity.
 await auth.deleteUser(uid);
 const expected={identityDeleted:true,fullErasureVerified:false,lockRetained:true};
 assert.deepEqual(await run(),expected);
 assert.deepEqual(await run(),expected);
 assert.equal((await ref.get()).data().state,'completed');
 assert.equal((await auth.getUser(B)).disabled,false);
});
test('Auth emulator: candidate finalizer performs approved disposable identity deletion',async()=>{
 const uid='auth-finalize-fixture-candidate-success',operator='auth-operator-fixture';
 await auth.createUser({uid,email:email(uid),password});
 const signed=await signIn(uid),token=await auth.verifyIdToken(signed.data.idToken,true);
 await lock.requestDeletionLock(db,{uid,token},true);
 let result;
 for(let i=0;i<10;i++){
  result=await worker.processDeletionSlice(db,FieldPath.documentId(),auth,uid,()=>{throw Error('Unexpected room');},{enabled:true});
  if(result.state==='review')break;
 }
 assert.equal(result.state,'review');
 const login=await signIn(operator),opToken=await auth.verifyIdToken(login.data.idToken,true),op={uid:operator,token:opToken};
 const opts={enabled:true,policyVersion:'fixture-v1'};
 await approval.recordDeletionReviewApproval(db,FieldPath.documentId(),auth,op,uid,
  {historyReviewed:true,retentionReviewed:true,providerCopiesReviewed:true,inventoryFlagsReviewed:true},opts);
 const expected={identityDeleted:true,fullErasureVerified:false,lockRetained:true};
 assert.deepEqual(await finalization.finalizeAccountIdentity(db,FieldPath.documentId(),auth,op,uid,opts),expected);
 await assert.rejects(auth.getUser(uid),e=>e.code==='auth/user-not-found');
 assert.equal((await auth.getUser(B)).disabled,false);
});
