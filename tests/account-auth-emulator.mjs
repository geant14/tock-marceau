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
