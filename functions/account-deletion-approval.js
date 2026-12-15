'use strict';
// Internal operator approval record only. Not a callable or deletion executor.
// Trusted caller must supply a Firebase-verified operator identity and an
// approved policy version from server configuration, not from client data.
const {COLLECTION,verifyDeletionRequest}=require('./account-deletion-lock');
const {prepareDeletionReview}=require('./account-deletion-review');
const {reviewDigest}=require('./account-finalization');
const fail=(code,message)=>Object.assign(new Error(message),{code});
const validUid=s=>typeof s==='string'&&s.length>0&&s.length<=128&&!s.includes('/')&&s!=='.'&&s!=='..';
const checks=['historyReviewed','retentionReviewed','providerCopiesReviewed','inventoryFlagsReviewed'];
async function recordDeletionReviewApproval(db,documentId,authService,operatorAuth,uid,attestation,
 {enabled=false,policyVersion=null,clock=Date.now}={}){
 if(enabled!==true||typeof policyVersion!=='string'||!/^[a-zA-Z0-9._-]{1,64}$/.test(policyVersion))
  throw fail('failed-precondition','Operator review approval disabled');
 if(!validUid(uid)||!documentId||!attestation||typeof attestation!=='object'||Array.isArray(attestation)||
  Object.keys(attestation).length!==checks.length||checks.some(k=>!Object.hasOwn(attestation,k)||attestation[k]!==true))
  throw fail('invalid-argument','Explicit review attestation required');
 const operator=verifyDeletionRequest(operatorAuth,true,clock());
 if(operator===uid||operatorAuth.token?.tockDeletionOperator!==true)
  throw fail('permission-denied','Independent deletion operator required');
 async function verifyOperator(){
  verifyDeletionRequest(operatorAuth,true,clock());
  const user=await authService.getUser(operator);
  const validAfter=Date.parse(user?.tokensValidAfterTime);
  if(user?.uid!==operator||user.disabled!==false||user.customClaims?.tockDeletionOperator!==true||
   !Number.isFinite(validAfter)||operatorAuth.token.auth_time*1000<validAfter)
   throw fail('permission-denied','Deletion operator unavailable');
 }
 await verifyOperator();
 const ref=db.collection(COLLECTION).doc(uid),before=await ref.get();
 if(!before.exists||before.data()?.state!=='review'||typeof before.updateTime?.isEqual!=='function')
  throw fail('failed-precondition','Deletion review required');
 const report=await prepareDeletionReview(db,documentId,authService,uid,{enabled:true,limit:1000});
 // No exceptions to known-record clearance yet. Retained moderation records,
 // malformed data and unknown descendants are blockers, not override switches.
 if(report.verification.knownRecordsClear!==true||
  report.blockers.some(b=>!['inventory-review-flags','manual-retention-and-history-review'].includes(b)))
  throw fail('failed-precondition','Unresolved structured records');
 const target=await authService.getUser(uid),identityCreatedAt=Date.parse(target?.metadata?.creationTime);
 if(target?.uid!==uid||target.disabled!==true||!Number.isSafeInteger(identityCreatedAt))throw fail('failed-precondition','Auth identity requires review');
 const reviewStateDigest=reviewDigest(before.data());
 await verifyOperator();
 const operatorRef=db.collection(COLLECTION).doc(operator);
 await db.runTransaction(async tx=>{
  const [current,operatorLock]=await Promise.all([tx.get(ref),tx.get(operatorRef)]);
  if(operatorLock.exists)throw fail('permission-denied','Deletion operator unavailable');
  if(!current.exists||!current.updateTime||!before.updateTime.isEqual(current.updateTime)||
   current.data()?.state!=='review')throw fail('failed-precondition','Deletion review changed');
  if(current.data().reviewApproval!==undefined)throw fail('failed-precondition','Review approval already recorded');
  const now=clock();verifyDeletionRequest(operatorAuth,true,now);
  tx.update(ref,{reviewApproval:{version:1,policyVersion,operatorUid:operator,approvedAt:new Date(now),
   reviewedLockUpdateTime:before.updateTime,identityCreatedAt,reviewStateDigest,attestation:Object.fromEntries(checks.map(k=>[k,true]))}});
 });
 // The future finalizer must independently recheck approval, data and identity.
 // This record alone cannot authorize deletion or claim complete erasure.
 return {reviewApprovalRecorded:true,authDeletionAuthorized:false,identityDeleted:false};
}
module.exports={recordDeletionReviewApproval};
