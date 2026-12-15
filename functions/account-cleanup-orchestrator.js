'use strict';
// Trusted internal worker primitive. Not exported as a callable or scheduler.
// One bounded page per invocation. No Auth deletion, completion or unlock.
// Only a later verification/review workflow may resolve the terminal review state.
const {COLLECTION}=require('./account-deletion-lock');
const {renewCleanupJob}=require('./account-cleanup-job');
const {STAGES,readCleanupPage}=require('./account-cleanup-inventory');
const {executeAccountBatch}=require('./account-cleanup-executor');
const {executeRoomDetach}=require('./account-room-executor');
const FLAG_KEYS=['inventoryReview','sharedHistoryReview','executorReview'];
const validUid=s=>typeof s==='string'&&s.length>0&&s.length<=128&&!s.includes('/')&&s!=='.'&&s!=='..';
const blank=()=>({version:1,stage:STAGES[0],cursor:null,pages:0,inventoryReview:false,sharedHistoryReview:false,executorReview:false});
function checkpoint(s){
 if(s.checkpoint===undefined)return blank();
 const p=s.checkpoint;
 if(!p||p.version!==1||!STAGES.includes(p.stage)||!Number.isSafeInteger(p.pages)||p.pages<0||p.pages>=Number.MAX_SAFE_INTEGER||
  !(p.cursor===null||(typeof p.cursor==='string'&&p.cursor.length>0&&p.cursor.length<=6144))||
  FLAG_KEYS.some(k=>typeof p[k]!=='boolean'))throw Error('Invalid cleanup checkpoint');
 return {...p};
}
function assertLease(s,token,now){
 if(!Number.isSafeInteger(now)||now<0||s?.state!=='processing'||s.workerToken!==token||
  !Number.isSafeInteger(s.leaseUntilMs)||s.leaseUntilMs<=now)throw Error('Cleanup lease unavailable');
}
function samePage(a,b){return a.stage===b.stage&&a.cursor===b.cursor&&a.pages===b.pages;}
async function readCheckpoint(db,ref,token,clock){
 return db.runTransaction(async tx=>{
  const snap=await tx.get(ref),s=snap.exists?snap.data():null;
  assertLease(s,token,clock());
  return checkpoint(s);
 });
}
async function persist(db,ref,token,clock,expected,flags,next){
 return db.runTransaction(async tx=>{
  const snap=await tx.get(ref),s=snap.exists?snap.data():null;
  assertLease(s,token,clock());
  const current=checkpoint(s);
  if(!samePage(current,expected))throw Error('Cleanup checkpoint changed');
  const cp={...current};
  for(const k of FLAG_KEYS)cp[k]=current[k]||flags[k]===true;
  const patch={checkpoint:cp};
  if(next){
   cp.pages++;
   cp.stage=next.stage;
   cp.cursor=next.cursor;
   if(next.stage===null){
    // A pass through known collections is NOT proof of complete erasure.
    // Preserve the barrier and stop until independent review is implemented.
    Object.assign(patch,{state:'review',inventoryPassComplete:true,
     workerToken:null,leaseUntilMs:null,leaseStartedAtMs:null});
   }
  }
  tx.update(ref,patch);
  return cp;
 });
}
async function runCleanupPage(db,documentId,{uid,workerToken},renderView,clock=Date.now){
 if(!validUid(uid)||typeof workerToken!=='string'||!/^[a-f0-9]{32}$/.test(workerToken)||
  typeof renderView!=='function'||typeof clock!=='function')throw Error('Invalid cleanup worker arguments');
 const ref=db.collection(COLLECTION).doc(uid);
 await renewCleanupJob(db,uid,workerToken,clock);
 const cp=await readCheckpoint(db,ref,workerToken,clock);
 const page=await readCleanupPage(db,documentId,uid,{stage:cp.stage,cursor:cp.cursor});
 if(!page.done&&(typeof page.nextCursor!=='string'||page.nextCursor===cp.cursor))throw Error('Cleanup cursor did not advance');
 const rooms=[...new Set(page.items.filter(x=>x.kind==='room').map(x=>x.code))];
 const paths=page.items.filter(x=>x.kind==='document').map(x=>x.path);
 const flags={inventoryReview:page.items.some(x=>x.kind==='review'),
  sharedHistoryReview:rooms.length>0,executorReview:false};
 // Record conservative review markers BEFORE destructive writes. If a room is
 // detached and execution dies before advancing, a retry might no longer find it.
 // Do not store report contents, names or per-item paths in review markers.
 await persist(db,ref,workerToken,clock,cp,flags,null);
 for(const code of rooms){
  const outcome=await executeRoomDetach(db,{uid,workerToken,code},renderView,clock);
  flags.sharedHistoryReview=flags.sharedHistoryReview||outcome.sharedHistoryReview;
 }
 if(paths.length){
  const outcome=await executeAccountBatch(db,{uid,workerToken,paths},clock);
  flags.executorReview=outcome.review.length>0;
 }
 const stage=page.done?(STAGES[STAGES.indexOf(cp.stage)+1]??null):cp.stage;
 const next={stage,cursor:page.done?null:page.nextCursor};
 // A crash before this commit leaves the same page checkpoint; the next worker
 // rereads from that cursor and repeats only still-relevant actions.
 const saved=await persist(db,ref,workerToken,clock,cp,flags,next);
 return {stage:cp.stage,scanned:page.scanned,pages:saved.pages,nextStage:saved.stage,
  inventoryPassComplete:saved.stage===null,reviewRequired:true};
}
module.exports={runCleanupPage};
