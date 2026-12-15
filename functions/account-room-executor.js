'use strict';
// Internal room cleanup primitive. No callable, scheduler or Auth deletion.
// The trusted worker supplies the existing server-side private view renderer.
// No user input or client-provided view renderer may reach this function.
const {COLLECTION}=require('./account-deletion-lock');
const {detachAccountFromRoom}=require('./account-room-detach');
const continuity=require('./continuity');
const validUid=s=>typeof s==='string'&&s.length>0&&s.length<=128&&!s.includes('/')&&s!=='.'&&s!=='..';
function roomIndex(value){
 if(value===undefined)return [];
 if(!Array.isArray(value)||value.some(x=>!validUid(x)))throw Error('Invalid room index');
 return value;
}
async function executeRoomDetach(db,{uid,workerToken,code},renderView,clock=Date.now){
 if(!validUid(uid)||typeof workerToken!=='string'||!/^[a-f0-9]{32}$/.test(workerToken)||
  typeof code!=='string'||!/^[A-HJ-NP-Z2-9]{8}$/.test(code)||typeof renderView!=='function')
  throw Error('Invalid room cleanup arguments');
 const locks=db.collection(COLLECTION),ref=db.collection('rooms').doc(code),ownView=ref.collection('views').doc(uid);
 return db.runTransaction(async tx=>{
  const [lock,snap,view]=await Promise.all([tx.get(locks.doc(uid)),tx.get(ref),tx.get(ownView)]);
  const state=lock.exists?lock.data():null,now=clock();
  if(!Number.isSafeInteger(now)||now<0||state?.state!=='processing'||state.workerToken!==workerToken||
   !Number.isSafeInteger(state.leaseUntilMs)||state.leaseUntilMs<=now)throw Error('Cleanup lease unavailable');
  const result={roomUpdated:false,viewDeleted:false,viewsPublished:0,lockedViewsSkipped:0,sharedHistoryReview:false};
  if(!snap.exists){
   if(view.exists){tx.delete(ownView);result.viewDeleted=true;}
   return result;
  }
  const data=snap.data(),input=JSON.parse(data.json);
  if(input?.code!==code)throw Error('Room identity mismatch');
  const active=roomIndex(data.activeUids),finished=roomIndex(data.finishedUids);
  const planned=detachAccountFromRoom(input,uid,now);
  const patch={};const publications=[];
  if(planned.changed){
   const r=planned.room;
   continuity.ensure(r,now);
   const remaining=r.seats.filter(s=>s.uid!=null).map(s=>s.uid);
   if(remaining.some(x=>!validUid(x)||x===uid)||new Set(remaining).size!==remaining.length)throw Error('Invalid remaining room identities');
   // A second account may be deleting concurrently. Do not recreate its view.
   // Its own worker can detach it independently; the room need not deadlock.
   const otherLocks=await Promise.all(remaining.map(x=>tx.get(locks.doc(x))));
   for(let i=0;i<remaining.length;i++){
    if(otherLocks[i].exists){result.lockedViewsSkipped++;continue;}
    const privateView=renderView(r,remaining[i],now);
    if(!privateView||typeof privateView!=='object'||privateView.code!==code||
     privateView.rev!==r.rev||privateView.seat!==r.seats.findIndex(s=>s.uid===remaining[i]))
     throw Error('Invalid private view');
    publications.push({ref:ref.collection('views').doc(remaining[i]),data:{json:JSON.stringify(privateView)}});
   }
   patch.json=JSON.stringify(r);
   patch.activeUids=!r.closed&&r.game?.win==null?remaining:[];
   patch.finishedUids=r.game?.win!=null?remaining:[];
   result.sharedHistoryReview=planned.sharedHistoryReview;
  }else{
   // Stale indexes can reference a UID even if the room JSON no longer does.
   if(active.includes(uid))patch.activeUids=active.filter(x=>x!==uid);
   if(finished.includes(uid))patch.finishedUids=finished.filter(x=>x!==uid);
   result.sharedHistoryReview=Object.keys(patch).length>0||view.exists;
  }
  // All reads and view rendering must succeed before any write.
  // Do not refresh updatedAt: privacy maintenance is not player activity.
  if(Object.keys(patch).length){tx.update(ref,patch);result.roomUpdated=true;}
  if(view.exists){tx.delete(ownView);result.viewDeleted=true;}
  for(const p of publications){tx.set(p.ref,p.data);result.viewsPublished++;}
  return result;
 });
}
module.exports={executeRoomDetach};
