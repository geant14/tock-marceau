// Test-only proof of concept. Never import from deployed functions.
import {getAuth} from 'firebase-admin/auth';
import {getFirestore,FieldPath} from 'firebase-admin/firestore';
import review from '../../functions/account-deletion-review.js';
import lock from '../../functions/account-deletion-lock.js';
const PROJECT='demo-tock-account-rules';
function isolated(app,uid){
 if(app?.options?.projectId!==PROJECT||typeof uid!=='string'||!/^auth-finalize-fixture-[a-z0-9-]+$/.test(uid))
  throw Error('Disposable emulator identity required');
 for(const name of ['FIRESTORE_EMULATOR_HOST','FIREBASE_AUTH_EMULATOR_HOST']){
  const host=process.env[name];
  if(!/^127\.0\.0\.1:[0-9]{1,5}$/.test(host||'')||Number(host.split(':')[1])<1||Number(host.split(':')[1])>65535)
   throw Error('Local emulator required');
 }
}
const checks=['historyReviewed','retentionReviewed','providerCopiesReviewed','inventoryFlagsReviewed'];
async function absent(auth,uid){
 try{await auth.getUser(uid);return false;}
 catch(e){if(e.code==='auth/user-not-found')return true;throw e;}
}
export async function finalizeFixtureIdentity(app,uid,{enabled=false}={}){
 if(enabled!==true)throw Error('Emulator finalization disabled');
 isolated(app,uid);
 const db=getFirestore(app),auth=getAuth(app),ref=db.collection(lock.COLLECTION).doc(uid);
 const before=await ref.get(),state=before.data(),a=state?.reviewApproval;
 if(state?.state==='completed-emulator'){
  if(!await absent(auth,uid))throw Error('Completed fixture identity unexpectedly exists');
  return {identityDeleted:true,fullErasureVerified:false,lockRetained:true};
 }
 // Recover only when the previous delete already succeeded. If the identity
 // still exists, stop for a fresh operator review; never repeat deletion here.
 if(state?.state==='finalizing-emulator'){
  if(state.sessionsRevoked!==true||a?.version!==1||a.policyVersion!=='fixture-v1'||
   !checks.every(k=>a.attestation?.[k]===true)||!state.finalizingAt||
   typeof before.updateTime?.isEqual!=='function')
   throw Error('Invalid interrupted fixture state');
  if(!await absent(auth,uid))throw Error('Interrupted fixture identity still exists; review required');
  await db.runTransaction(async tx=>{
   const current=await tx.get(ref);
   if(!current.updateTime||!before.updateTime.isEqual(current.updateTime))
    throw Error('Fixture finalization changed');
   tx.update(ref,{state:'completed-emulator',identityDeleted:true,identityDeletedAt:new Date()});
  });
  return {identityDeleted:true,fullErasureVerified:false,lockRetained:true};
 }
 if(state?.state!=='review'||a?.version!==1||a.policyVersion!=='fixture-v1'||
  typeof a.operatorUid!=='string'||a.operatorUid===uid||
  !checks.every(k=>a.attestation?.[k]===true))
  throw Error('Fixture review approval required');
 const operator=await auth.getUser(a.operatorUid);
 if(operator.disabled||operator.customClaims?.tockDeletionOperator!==true)
  throw Error('Fixture operator unavailable');
 const report=await review.prepareDeletionReview(db,FieldPath.documentId(),auth,uid,{enabled:true,limit:1000});
 if(!report.verification.knownRecordsClear||report.blockers.some(b=>!['inventory-review-flags','manual-retention-and-history-review'].includes(b)))
  throw Error('Unresolved structured records');
 const user=await auth.getUser(uid);
 if(user.disabled!==true||user.uid!==uid)throw Error('Fixture identity unavailable');
 await db.runTransaction(async tx=>{
  const [current,operatorLock]=await Promise.all([tx.get(ref),tx.get(db.collection(lock.COLLECTION).doc(a.operatorUid))]);
  if(operatorLock.exists||!current.updateTime||!before.updateTime.isEqual(current.updateTime))
   throw Error('Fixture review changed');
  tx.update(ref,{state:'finalizing-emulator',finalizingAt:new Date()});
 });
 // No production path or automatic repeat deletion. An interruption leaves
 // the lock in finalizing-emulator until absence is verified.
 isolated(app,uid);
 await auth.deleteUser(uid);
 if(!await absent(auth,uid))throw Error('Fixture identity still exists');
 await db.runTransaction(async tx=>{
  const current=await tx.get(ref);
  if(current.data()?.state!=='finalizing-emulator')throw Error('Fixture finalization changed');
  tx.update(ref,{state:'completed-emulator',identityDeleted:true,identityDeletedAt:new Date()});
 });
 return {identityDeleted:true,fullErasureVerified:false,lockRetained:true};
}
