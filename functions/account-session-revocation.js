'use strict';
// Internal worker primitive. No callable, scheduler or identity deletion.
// The permanent write/read barrier must be deployed before activation.
// Auth operations cannot participate in a Firestore transaction. Retrying
// disable/revoke is safe only while the deletion barrier remains in place.
const {COLLECTION}=require('./account-deletion-lock');
const validUid=s=>typeof s==='string'&&s.length>0&&s.length<=128&&!s.includes('/')&&s!=='.'&&s!=='..';
async function revokeAccountSessions(db,authService,{uid,workerToken},clock=Date.now){
 if(!validUid(uid)||typeof workerToken!=='string'||!/^[a-f0-9]{32}$/.test(workerToken))
  throw Error('Invalid session revocation arguments');
 const ref=db.collection(COLLECTION).doc(uid);
 function check(s){
  const now=clock();
  if(!Number.isSafeInteger(now)||now<0||s?.state!=='processing'||
   s.workerToken!==workerToken||!Number.isSafeInteger(s.leaseUntilMs)||s.leaseUntilMs<=now)
   throw Error('Cleanup lease unavailable');
  const requestedAt=s.requestedAt?.toMillis?.()??(s.requestedAt instanceof Date?s.requestedAt.getTime():NaN);
  if(!Number.isSafeInteger(requestedAt)||requestedAt<0||requestedAt>now)
   throw Error('Invalid deletion request timestamp');
  return requestedAt;
 }
 async function readLease(){
  const snap=await ref.get();
  return check(snap.exists?snap.data():null);
 }
 const requestedAt=await readLease();
 const user=await authService.getUser(uid);
 const creation=Date.parse(user?.metadata?.creationTime);
 if(user?.uid!==uid||!Number.isFinite(creation)||creation>requestedAt)
  throw Error('Auth identity requires review');
 if(await readLease()!==requestedAt)throw Error('Deletion request changed');
 // Disabling prevents new sign-ins; revocation prevents token refresh.
 // A previously issued ID token can still exist; the lock is never removed.
 if(user.disabled!==true)await authService.updateUser(uid,{disabled:true});
 if(await readLease()!==requestedAt)throw Error('Deletion request changed');
 await authService.revokeRefreshTokens(uid);
 const confirmed=await authService.getUser(uid);
 const revokedAt=Date.parse(confirmed?.tokensValidAfterTime);
 // Auth timestamps have second resolution, whereas Firestore has ms.
 if(confirmed?.uid!==uid||confirmed.disabled!==true||
  Date.parse(confirmed.metadata?.creationTime)!==creation||
  !Number.isFinite(revokedAt)||revokedAt<Math.floor(requestedAt/1000)*1000)
  throw Error('Session revocation not confirmed');
 await db.runTransaction(async tx=>{
  const snap=await tx.get(ref);
  if(check(snap.exists?snap.data():null)!==requestedAt)throw Error('Deletion request changed');
  tx.update(ref,{sessionsRevoked:true,sessionsRevokedAt:new Date(revokedAt)});
 });
 return {sessionsRevoked:true,identityDeleted:false};
}
module.exports={revokeAccountSessions};
