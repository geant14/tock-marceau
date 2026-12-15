'use strict';
// Internal candidate only. No callable, scheduler or production activation.
// Requires a deployed read/write barrier, no administrative UID reuse, and
// an approved retention policy. Never retry an ambiguous delete automatically.
const {createHash,randomBytes}=require('node:crypto');
const {COLLECTION,verifyDeletionRequest}=require('./account-deletion-lock');
const {prepareDeletionReview}=require('./account-deletion-review');
const checks=['historyReviewed','retentionReviewed','providerCopiesReviewed','inventoryFlagsReviewed'];
const validUid=s=>typeof s==='string'&&s.length>0&&s.length<=128&&!s.includes('/')&&s!=='.'&&s!=='..';
const millis=v=>v?.toMillis?.()??(v instanceof Date?v.getTime():NaN);
const MAX_APPROVAL_AGE=15*60*1000;
function canonical(v){
 if(v===null||typeof v==='string'||typeof v==='boolean'||Number.isSafeInteger(v))return v;
 if(v instanceof Date&&Number.isSafeInteger(v.getTime()))return ['timestamp',Math.floor(v.getTime()/1000),(v.getTime()%1000+1000)%1000*1000000];
 if(typeof v?.toMillis==='function'&&Number.isSafeInteger(v.seconds)&&Number.isSafeInteger(v.nanoseconds))return ['timestamp',v.seconds,v.nanoseconds];
 if(Array.isArray(v))return ['array',v.map(canonical)];
 if(v&&typeof v==='object'&&(Object.getPrototypeOf(v)===Object.prototype||Object.getPrototypeOf(v)===null))
  return ['object',Object.keys(v).sort().map(k=>[k,canonical(v[k])])];
 throw Error('Unsupported review state');
}
function reviewDigest(state){
 const {reviewApproval,...review}=state;
 if(review.state!=='review')throw Error('Review state required');
 return createHash('sha256').update(JSON.stringify(canonical(review))).digest('hex');
}
async function verifyOperator(auth,operatorAuth,uid,clock){
 const operator=verifyDeletionRequest(operatorAuth,true,clock());
 if(operator===uid||operatorAuth.token?.tockDeletionOperator!==true)throw Error('Independent deletion operator required');
 const user=await auth.getUser(operator),validAfter=Date.parse(user?.tokensValidAfterTime);
 verifyDeletionRequest(operatorAuth,true,clock());
 if(user?.uid!==operator||user.disabled!==false||user.customClaims?.tockDeletionOperator!==true||
  !Number.isFinite(validAfter)||operatorAuth.token.auth_time*1000<validAfter)throw Error('Deletion operator unavailable');
 return operator;
}
async function getIdentity(auth,uid){
 try{return await auth.getUser(uid);}catch(e){if(e.code==='auth/user-not-found')return null;throw e;}
}
function validateIdentity(user,uid,state,creation){
 const requested=millis(state.requestedAt),revoked=millis(state.sessionsRevokedAt);
 if(user?.uid!==uid||user.disabled!==true||state.sessionsRevoked!==true||
  !Number.isSafeInteger(creation)||Date.parse(user.metadata?.creationTime)!==creation||
  !Number.isSafeInteger(requested)||creation>requested||!Number.isSafeInteger(revoked)||
  !Number.isFinite(Date.parse(user.tokensValidAfterTime))||Date.parse(user.tokensValidAfterTime)<revoked)
  throw Error('Auth identity requires review');
}
function validatedApproval(state,operator,policyVersion,now,checkAge){
 const a=state?.reviewApproval;
 if(a?.version!==1||a.policyVersion!==policyVersion||a.operatorUid!==operator||
  !checks.every(k=>a.attestation?.[k]===true)||!Number.isSafeInteger(a.identityCreatedAt)||
  !/^[a-f0-9]{64}$/.test(a.reviewStateDigest||''))throw Error('Bound review approval required');
 const approved=millis(a.approvedAt);
 if(!Number.isSafeInteger(approved)||approved>now||(checkAge&&now-approved>MAX_APPROVAL_AGE))throw Error('Review approval expired or invalid');
 return a;
}
function sameSnapshot(a,b){return !!(a?.exists&&b?.exists&&typeof a.updateTime?.isEqual==='function'&&b.updateTime&&a.updateTime.isEqual(b.updateTime));}
function result(){return {identityDeleted:true,fullErasureVerified:false,lockRetained:true};}
async function finalizeAccountIdentity(db,documentId,auth,operatorAuth,uid,{enabled=false,policyVersion=null,clock=Date.now}={}){
 if(enabled!==true||typeof policyVersion!=='string'||!/^[a-zA-Z0-9._-]{1,64}$/.test(policyVersion))throw Error('Account finalization disabled');
 if(!validUid(uid)||!documentId)throw Error('Invalid finalization identity');
 const operator=await verifyOperator(auth,operatorAuth,uid,clock);
 const ref=db.collection(COLLECTION).doc(uid),operatorRef=db.collection(COLLECTION).doc(operator);
 const before=await ref.get(),state=before.data();
 const a=validatedApproval(state,operator,policyVersion,clock(),state?.state==='review');
 async function complete(marked){
  const current=marked.data(),m=current?.finalization;
  await verifyOperator(auth,operatorAuth,uid,clock);
  if(await getIdentity(auth,uid))throw Error('Identity still exists; operator review required');
  await db.runTransaction(async tx=>{
   const [fresh,opLock]=await Promise.all([tx.get(ref),tx.get(operatorRef)]);
   if(opLock.exists||!sameSnapshot(marked,fresh)||fresh.data()?.state!=='finalizing'||fresh.data()?.finalization?.token!==m.token)
    throw Error('Finalization state changed');
   tx.update(ref,{state:'completed',identityDeleted:true,identityDeletedAt:new Date(clock())});
  });
  return result();
 }
 if(state?.state==='finalizing'||state?.state==='completed'){
  const {finalization,identityDeleted,identityDeletedAt,...base}=state;
  const m=finalization;
  if(m?.version!==1||m.operatorUid!==operator||m.policyVersion!==policyVersion||m.identityCreatedAt!==a.identityCreatedAt||
   !/^[a-f0-9]{32}$/.test(m.token||'')||!Number.isSafeInteger(millis(m.startedAt))||
   reviewDigest({...base,state:'review'})!==a.reviewStateDigest)throw Error('Invalid finalization marker');
  if(await getIdentity(auth,uid))throw Error('Interrupted identity still exists; operator review required');
  if(state.state==='completed'){
   if(identityDeleted!==true||!Number.isSafeInteger(millis(identityDeletedAt))||(await operatorRef.get()).exists||
    !sameSnapshot(before,await ref.get()))throw Error('Invalid completed finalization');
   return result();
  }
  return complete(before); // Absence only; no automatic retry of deleteUser.
 }
 if(state?.state!=='review'||reviewDigest(state)!==a.reviewStateDigest)throw Error('Review approval no longer matches state');
 const report=await prepareDeletionReview(db,documentId,auth,uid,{enabled:true,limit:1000});
 if(report.verification.knownRecordsClear!==true||
  report.blockers.some(b=>!['inventory-review-flags','manual-retention-and-history-review'].includes(b)))throw Error('Unresolved structured records');
 validateIdentity(await getIdentity(auth,uid),uid,state,a.identityCreatedAt);
 await verifyOperator(auth,operatorAuth,uid,clock);
 const token=randomBytes(16).toString('hex');
 await db.runTransaction(async tx=>{
  const [fresh,opLock]=await Promise.all([tx.get(ref),tx.get(operatorRef)]);
  if(opLock.exists||!sameSnapshot(before,fresh))throw Error('Review state changed');
  verifyDeletionRequest(operatorAuth,true,clock());
  validatedApproval(fresh.data(),operator,policyVersion,clock(),true);
  tx.update(ref,{state:'finalizing',finalization:{version:1,token,operatorUid:operator,policyVersion,identityCreatedAt:a.identityCreatedAt,startedAt:new Date(clock())}});
 });
 const marked=await ref.get();
 if(marked.data()?.state!=='finalizing'||marked.data()?.finalization?.token!==token)throw Error('Finalization marker changed');
 await verifyOperator(auth,operatorAuth,uid,clock);
 validateIdentity(await getIdentity(auth,uid),uid,state,a.identityCreatedAt);
 if((await operatorRef.get()).exists||!sameSnapshot(marked,await ref.get()))throw Error('Finalization state changed');
 // External Auth cannot be atomic with Firestore. Restrict administrative
 // writes/UID reuse operationally. Any interruption leaves the durable marker.
 await auth.deleteUser(uid);
 return complete(marked);
}
module.exports={reviewDigest,finalizeAccountIdentity};
