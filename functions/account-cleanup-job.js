'use strict';
// Internal lease manager only. No scheduler, callable, account deletion,
// or completion transition. A future inventory worker may safely replay
// idempotent batches after a lease expires. Keep tokens out of client/log data.
const {randomBytes}=require('node:crypto');
const {COLLECTION}=require('./account-deletion-lock');
const LEASE_MS=120000;
const validUid=s=>typeof s==='string'&&s.length>0&&s.length<=128&&!s.includes('/')&&s!=='.'&&s!=='..';
const validToken=s=>typeof s==='string'&&/^[a-f0-9]{32}$/.test(s);
function refFor(db,uid){
 if(!validUid(uid))throw Error('Invalid account identity');
 return db.collection(COLLECTION).doc(uid);
}
function nowFor(clock){
 const now=clock();
 if(!Number.isSafeInteger(now)||now<0||now>Number.MAX_SAFE_INTEGER-LEASE_MS)throw Error('Invalid cleanup clock');
 return now;
}
function validProcessing(s){
 return s?.state==='processing'&&validToken(s.workerToken)&&Number.isSafeInteger(s.leaseUntilMs)&&s.leaseUntilMs>=0;
}
function hasLease(s,token,now){
 return validProcessing(s)&&s.workerToken===token&&s.leaseUntilMs>now;
}
async function acquireCleanupJob(db,uid,clock=Date.now){
 const ref=refFor(db,uid),workerToken=randomBytes(16).toString('hex');
 return db.runTransaction(async tx=>{
  const snap=await tx.get(ref),s=snap.exists?snap.data():null,now=nowFor(clock);
  if(!snap.exists)return {acquired:false,reason:'not-requested'};
  if(validProcessing(s)&&s.leaseUntilMs>now)return {acquired:false,reason:'busy'};
  const requested=s?.state==='requested'&&s.workerToken==null&&s.leaseUntilMs==null;
  if(!requested&&!validProcessing(s))return {acquired:false,reason:'review'};
  const leaseUntilMs=now+LEASE_MS;
  tx.update(ref,{state:'processing',workerToken,leaseUntilMs,leaseStartedAtMs:now});
  return {acquired:true,workerToken,leaseUntilMs};
 });
}
async function renewCleanupJob(db,uid,workerToken,clock=Date.now){
 const ref=refFor(db,uid);
 if(!validToken(workerToken))throw Error('Invalid cleanup token');
 return db.runTransaction(async tx=>{
  const snap=await tx.get(ref),s=snap.exists?snap.data():null,now=nowFor(clock);
  if(!hasLease(s,workerToken,now))throw Error('Cleanup lease unavailable');
  const leaseUntilMs=Math.max(s.leaseUntilMs,now+LEASE_MS);
  tx.update(ref,{leaseUntilMs});
  return {leaseUntilMs};
 });
}
async function releaseCleanupJob(db,uid,workerToken,clock=Date.now){
 const ref=refFor(db,uid);
 if(!validToken(workerToken))throw Error('Invalid cleanup token');
 return db.runTransaction(async tx=>{
  const snap=await tx.get(ref),s=snap.exists?snap.data():null,now=nowFor(clock);
  if(!hasLease(s,workerToken,now))throw Error('Cleanup lease unavailable');
  // Release processing rights, NOT the account's deletion lock.
  // Preserve request metadata and future durable checkpoint fields.
  tx.update(ref,{state:'requested',workerToken:null,leaseUntilMs:null,leaseStartedAtMs:null});
  return {released:true};
 });
}
module.exports={LEASE_MS,acquireCleanupJob,renewCleanupJob,releaseCleanupJob};
