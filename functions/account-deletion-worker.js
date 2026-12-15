'use strict';
// Internal bounded worker. No callable, scheduler or identity deletion.
// Activation requires deployed read/write barriers and an operator recovery
// process. The trusted caller selects the UID from a deletion task, not a request.
const {acquireCleanupJob,renewCleanupJob,releaseCleanupJob}=require('./account-cleanup-job');
const {revokeAccountSessions}=require('./account-session-revocation');
const {runCleanupPage}=require('./account-cleanup-orchestrator');
const MAX_PAGES_PER_SLICE=3;
async function processDeletionSlice(db,documentId,authService,uid,renderView,
 {enabled=false,maxPages=MAX_PAGES_PER_SLICE,clock=Date.now}={}){
 if(enabled!==true)throw Error('Account deletion worker disabled');
 if(!Number.isSafeInteger(maxPages)||maxPages<1||maxPages>MAX_PAGES_PER_SLICE||
  typeof renderView!=='function'||typeof clock!=='function'||!documentId)
  throw Error('Invalid deletion worker options');
 const lease=await acquireCleanupJob(db,uid,clock);
 if(!lease.acquired)return {processedPages:0,state:lease.reason,identityDeleted:false};
 const workerToken=lease.workerToken;
 // Reconfirm disabled identity and revoke again on each acquired slice.
 // A failure stops the slice; the durable checkpoint and barrier survive.
 await renewCleanupJob(db,uid,workerToken,clock);
 await revokeAccountSessions(db,authService,{uid,workerToken},clock);
 for(let i=1;i<=maxPages;i++){
  const result=await runCleanupPage(db,documentId,{uid,workerToken},renderView,clock);
  if(result.inventoryPassComplete)
   return {processedPages:i,state:'review',identityDeleted:false};
 }
 // Return the job to the queue without removing its lock or checkpoint.
 await releaseCleanupJob(db,uid,workerToken,clock);
 return {processedPages:maxPages,state:'requested',identityDeleted:false};
}
module.exports={MAX_PAGES_PER_SLICE,processDeletionSlice};
