'use strict';
// Internal execution primitive only. No callable, scheduler, Auth deletion,
// room mutation or client-controlled input. Never log returned document paths.
const {planAccountDocument}=require('./account-data-cleanup');
const {COLLECTION}=require('./account-deletion-lock');
const MAX_BATCH=20;
const OWN=new Set(['profiles','presence','moderationRate','accountPrivacyRequests']);
const SCAN=new Set(['social','playerBlocks','friendCodes','moderationReports']);
const segment=s=>typeof s==='string'&&s.length>0&&s!=='.'&&s!=='..'&&!s.includes('/');
function eligible(path,uid){
 if(typeof path!=='string')return false;
 const p=path.split('/');
 if(!p.every(segment))return false;
 if(p.length===2)return SCAN.has(p[0])||(OWN.has(p[0])&&p[1]===uid)||(p[0]==='playerStats'&&p[1]===uid);
 return p.length===4&&p[0]==='playerStats'&&p[1]===uid&&p[2]==='games';
}
// Future worker must acquire a processing lease transactionally on the lock:
// {state:'processing', workerToken, leaseUntilMs}. This module never creates
// or extends leases, never marks a job complete, and cannot delete the lock.
// The trusted worker supplies paths from a bounded inventory, not a request.
async function executeAccountBatch(db,{uid,workerToken,paths},clock=Date.now){
 if(!segment(uid)||uid.length>128||typeof workerToken!=='string'||!/^[a-f0-9]{32}$/.test(workerToken)||
  !Array.isArray(paths)||paths.length<1||paths.length>MAX_BATCH||
  paths.some(p=>!eligible(p,uid)))throw Error('Invalid cleanup batch');
 const unique=[...new Set(paths)];
 return db.runTransaction(async tx=>{
  const lock=await tx.get(db.collection(COLLECTION).doc(uid));
  const state=lock.exists?lock.data():null,now=clock();
  if(!Number.isSafeInteger(now)||now<0||state?.state!=='processing'||
   state.workerToken!==workerToken||!Number.isSafeInteger(state.leaseUntilMs)||state.leaseUntilMs<=now)
   throw Error('Cleanup lease unavailable');
  const refs=unique.map(path=>db.doc(path));
  const snaps=await Promise.all(refs.map(ref=>tx.get(ref)));
  const plans=snaps.map((snap,i)=>planAccountDocument(unique[i],snap.exists?snap.data():undefined,uid));
  const result={deleted:0,updated:0,unchanged:0,review:[]};
  // No writes until all reads and all plans succeed. Repeated execution
  // recomputes the plan from current documents, never replays stale patches.
  for(let i=0;i<plans.length;i++){
   const plan=plans[i];
   switch(plan.action){
    case 'delete':tx.delete(refs[i]);result.deleted++;break;
    case 'update':tx.update(refs[i],plan.patch);result.updated++;break;
    case 'none':result.unchanged++;break;
    case 'review':result.review.push({path:unique[i],reason:plan.reason});break;
    default:throw Error('Unknown cleanup operation');
   }
  }
  return result;
 });
}
module.exports={MAX_BATCH,executeAccountBatch};
