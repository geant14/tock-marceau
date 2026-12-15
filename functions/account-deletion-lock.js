'use strict';
// Internal primitives only. Not connected to any callable or scheduled function.
// Every write path affecting an account must read its lock in the SAME
// transaction, before writing. A separate preflight check is not sufficient.
const COLLECTION='accountDeletionLocks';
const MAX_AUTH_AGE_MS=5*60*1000;
const validUid=uid=>typeof uid==='string'&&uid.length>0&&uid.length<=128&&!uid.includes('/')&&uid!=='.'&&uid!=='..';
function error(code,message){return Object.assign(new Error(message),{code});}
function lockRef(db,uid){
 if(!validUid(uid))throw error('invalid-argument','Invalid account identity');
 return db.collection(COLLECTION).doc(uid);
}
function verifyDeletionRequest(auth,confirmed,now=Date.now()){
 if(!validUid(auth?.uid))throw error('unauthenticated','Authentication required');
 if(confirmed!==true)throw error('failed-precondition','Explicit confirmation required');
 if(!Number.isSafeInteger(now)||now<0)throw error('invalid-argument','Invalid clock');
 // auth_time is from the verified Firebase ID token, never client data.
 const seconds=auth.token?.auth_time;
 if(!Number.isSafeInteger(seconds)||seconds<0||!Number.isSafeInteger(seconds*1000)||
  now-seconds*1000<0||now-seconds*1000>MAX_AUTH_AGE_MS)
  throw error('failed-precondition','Recent authentication required');
 return auth.uid;
}
async function requestDeletionLock(db,auth,confirmed,{now=Date.now()}={}){
 const uid=verifyDeletionRequest(auth,confirmed,now);
 const ref=lockRef(db,uid);
 return db.runTransaction(async tx=>{
  const snapshot=await tx.get(ref);
  // Never replace a lock or restart a deletion on repeated requests.
  if(snapshot.exists)return {requested:true,alreadyLocked:true};
  tx.set(ref,{state:'requested',requestedAt:new Date(now)});
  return {requested:true,alreadyLocked:false};
 });
}
async function assertAccountsWritable(tx,db,uids){
 if(!Array.isArray(uids)||uids.some(uid=>!validUid(uid)))throw error('invalid-argument','Invalid account identities');
 const unique=[...new Set(uids)];
 // Any lock, including a malformed one, blocks ordinary writes.
 const snapshots=await Promise.all(unique.map(uid=>tx.get(lockRef(db,uid))));
 if(snapshots.some(s=>s.exists))throw error('failed-precondition','Account unavailable for this operation');
}
module.exports={COLLECTION,MAX_AUTH_AGE_MS,verifyDeletionRequest,requestDeletionLock,assertAccountsWritable};
