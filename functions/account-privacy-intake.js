'use strict';
// Non-destructive intake candidate. Not a callable or scheduled function.
// The reference identifies a request, not a credential or deletion approval.
// Before activation: include this collection in account inventories, define
// retention/expiry cleanup, operator access and an authenticated second confirmation.
const {randomBytes}=require('node:crypto');
const {COLLECTION:LOCKS,verifyDeletionRequest,MAX_AUTH_AGE_MS}=require('./account-deletion-lock');
const COLLECTION='accountPrivacyRequests';
const TTL_MS=7*24*60*60*1000;
const fail=(code,message)=>Object.assign(new Error(message),{code});
const validUid=s=>typeof s==='string'&&s.length>0&&s.length<=128&&!s.includes('/')&&s!=='.'&&s!=='..';
const millis=v=>v?.toMillis?.()??(v instanceof Date?v.getTime():NaN);
function session(req,now){
 const a=req?.auth,t=a?.token;
 if(!validUid(a?.uid))throw fail('unauthenticated','Authentication required');
 if(!Number.isSafeInteger(now)||now<0)throw fail('invalid-argument','Invalid clock');
 const anonymous=t?.firebase?.sign_in_provider==='anonymous';
 if(!anonymous)return {uid:verifyDeletionRequest(a,true,now),anonymous:false};
 // Anonymous users cannot reauthenticate with a password. Require a fresh
 // verified ID token from the existing session, without replacing its UID.
 const authTime=t.auth_time,issued=t.iat;
 if(!Number.isSafeInteger(authTime)||authTime<0||!Number.isSafeInteger(issued)||issued<authTime||
  !Number.isSafeInteger(issued*1000)||issued*1000>now||now-issued*1000>MAX_AUTH_AGE_MS)
  throw fail('failed-precondition','Refresh the existing guest session');
 return {uid:a.uid,anonymous:true};
}
async function submitPrivacyIntake(db,authService,req,{enabled=false,clock=Date.now}={}){
 if(enabled!==true)throw fail('failed-precondition','Privacy intake disabled');
 const data=req?.data;
 if(!data||typeof data!=='object'||Array.isArray(data)||Object.keys(data).length!==1||data.confirmed!==true)
  throw fail('invalid-argument','Explicit confirmation required');
 const {uid,anonymous}=session(req,clock());
 const user=await authService.getUser(uid),created=Date.parse(user?.metadata?.creationTime),validAfter=Date.parse(user?.tokensValidAfterTime);
 if(user?.uid!==uid||user.disabled!==false||!Number.isFinite(created)||
  (anonymous&&(!Array.isArray(user.providerData)||user.providerData.length!==0||user.email||user.phoneNumber)))
  throw fail('permission-denied','Account unavailable');
 if(!Number.isFinite(validAfter)||req.auth.token.auth_time*1000<validAfter)
  throw fail('failed-precondition','Session no longer valid');
 const ref=db.collection(COLLECTION).doc(uid),lock=db.collection(LOCKS).doc(uid);
 const reference='TP-'+randomBytes(16).toString('hex').toUpperCase();
 return db.runTransaction(async tx=>{
  const [old,barrier]=await Promise.all([tx.get(ref),tx.get(lock)]);
  const now=clock();session(req,now);
  if(created>now||Math.floor(created/1000)>req.auth.token.auth_time)
   throw fail('failed-precondition','Identity requires review');
  if(barrier.exists)throw fail('failed-precondition','Account unavailable');
  if(old.exists){
   const s=old.data(),opened=millis(s?.createdAt),expiry=millis(s?.expiresAt);
   if(s?.version!==1||s.state!=='pending'||s.kind!=='deletion'||s.identityCreatedAt!==created||
    typeof s.reference!=='string'||!/^TP-[A-F0-9]{32}$/.test(s.reference)||
    !Number.isSafeInteger(opened)||opened<0||opened>now||expiry!==opened+TTL_MS)
    throw fail('failed-precondition','Existing request requires operator review');
   if(expiry>now)return {reference:s.reference,expiresAt:expiry,requested:true,deletionStarted:false};
  }
  if(!Number.isSafeInteger(now+TTL_MS))throw fail('invalid-argument','Invalid clock');
  tx.set(ref,{version:1,kind:'deletion',state:'pending',reference,identityCreatedAt:created,
   createdAt:new Date(now),expiresAt:new Date(now+TTL_MS)});
  return {reference,expiresAt:now+TTL_MS,requested:true,deletionStarted:false};
 });
}
module.exports={COLLECTION,TTL_MS,submitPrivacyIntake};
