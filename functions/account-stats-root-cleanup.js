'use strict';
// Internal review-stage primitive. Never called by a client or scheduler.
// Requires the account write barrier to be fully deployed, and no concurrent
// administrative writes to this account. listCollections is not transactional.
// Never recursively delete unknown descendants or claim full erasure here.
const {COLLECTION}=require('./account-deletion-lock');
const {STAGES}=require('./account-cleanup-inventory');
const validUid=s=>typeof s==='string'&&s.length>0&&s.length<=128&&!s.includes('/')&&s!=='.'&&s!=='..';
function ready(snapshot){
 const s=snapshot.exists?snapshot.data():null,p=s?.checkpoint;
 return s?.state==='review'&&s.inventoryPassComplete===true&&
  s.workerToken==null&&s.leaseUntilMs==null&&p?.version===1&&
  p.stage===null&&p.cursor===null&&Number.isSafeInteger(p.pages)&&p.pages>=STAGES.length&&
  ['inventoryReview','sharedHistoryReview','executorReview'].every(k=>typeof p[k]==='boolean');
}
async function removeEmptyStatsRoot(db,uid){
 if(!validUid(uid))throw Error('Invalid account identity');
 const lock=db.collection(COLLECTION).doc(uid),root=db.collection('playerStats').doc(uid);
 const before=await lock.get();
 if(!ready(before)||typeof before.updateTime?.isEqual!=='function')throw Error('Cleanup review required');
 // Check even if the parent does not exist: Firestore may retain descendants.
 const collections=await root.listCollections();
 if(!Array.isArray(collections)||collections.some(c=>!c||typeof c.id!=='string'||!c.id))
  throw Error('Invalid subcollection inventory');
 if(collections.length)return {deleted:false,reviewRequired:true,reason:'subcollections-present'};
 return db.runTransaction(async tx=>{
  const current=await tx.get(lock);
  if(!ready(current)||!current.updateTime||!before.updateTime.isEqual(current.updateTime))
   throw Error('Cleanup lock changed during review');
  const [parent,games]=await Promise.all([tx.get(root),tx.get(root.collection('games').limit(1))]);
  if(!games.empty)return {deleted:false,reviewRequired:true,reason:'games-present'};
  if(!parent.exists)return {deleted:false,reviewRequired:false,reason:'already-absent'};
  tx.delete(root);
  return {deleted:true,reviewRequired:false,reason:'empty-parent-removed'};
 });
}
module.exports={removeEmptyStatsRoot};
