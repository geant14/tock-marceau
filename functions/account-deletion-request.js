'use strict';
// Internal request adapter. NOT exported as a Firebase callable.
// Keep disabled until Firestore rules, write barriers, worker, session
// revocation, operator review and recovery procedures are ready.
const {verifyDeletionRequest,requestDeletionLock}=require('./account-deletion-lock');
const fail=(code,message)=>Object.assign(new Error(message),{code});
async function submitAccountDeletion(db,authService,req,{enabled=false,clock=Date.now}={}){
 if(enabled!==true)throw fail('failed-precondition','Account deletion is not available');
 const data=req?.data;
 if(!data||typeof data!=='object'||Array.isArray(data)||
  Object.keys(data).length!==1||!Object.hasOwn(data,'confirmed')||data.confirmed!==true)
  throw fail('invalid-argument','Explicit confirmation is required');
 // The eventual callable supplies Firebase-verified auth, never client data.
 const now=clock(),uid=verifyDeletionRequest(req.auth,true,now);
 const user=await authService.getUser(uid);
 if(user?.uid!==uid||user.disabled!==false)
  throw fail('permission-denied','Account is unavailable');
 const validAfter=Date.parse(user.tokensValidAfterTime);
 if(!Number.isFinite(validAfter)||req.auth.token.auth_time*1000<validAfter)
  throw fail('failed-precondition','Recent authentication is required');
 // Recheck the age after the external Auth call. The transaction is
 // idempotent, and never resets an existing lock or processing state.
 await requestDeletionLock(db,req.auth,true,{now:clock()});
 // This acknowledges only a queued request, not erasure or revocation.
 return {requested:true,deletionComplete:false};
}
module.exports={submitAccountDeletion};
