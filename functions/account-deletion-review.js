'use strict';
// Internal operator preparation, never a callable or scheduled action.
// May remove only the verified empty statistics parent. No Auth deletion,
// retention decision, final approval, lock removal or full-erasure claim.
const {COLLECTION}=require('./account-deletion-lock');
const {removeEmptyStatsRoot}=require('./account-stats-root-cleanup');
const {verifyAccountCleanup}=require('./account-cleanup-verification');
const validUid=s=>typeof s==='string'&&s.length>0&&s.length<=128&&!s.includes('/')&&s!=='.'&&s!=='..';
const millis=v=>v?.toMillis?.()??(v instanceof Date?v.getTime():NaN);
async function prepareDeletionReview(db,documentId,authService,uid,{enabled=false,limit=500,pageSize=100}={}){
 if(enabled!==true)throw Error('Deletion review disabled');
 if(!validUid(uid)||!documentId||!Number.isSafeInteger(limit)||limit<1||limit>1000||
  !Number.isSafeInteger(pageSize)||pageSize<1||pageSize>100)throw Error('Invalid deletion review options');
 const ref=db.collection(COLLECTION).doc(uid),before=await ref.get(),s=before.exists?before.data():null;
 const requestedAt=millis(s?.requestedAt),revokedAt=millis(s?.sessionsRevokedAt);
 if(s?.state!=='review'||s.inventoryPassComplete!==true||s.sessionsRevoked!==true||
  !Number.isSafeInteger(requestedAt)||requestedAt<0||!Number.isSafeInteger(revokedAt)||
  revokedAt<Math.floor(requestedAt/1000)*1000||typeof before.updateTime?.isEqual!=='function')
  throw Error('Completed inventory and confirmed session revocation required');
 const user=await authService.getUser(uid);
 const creation=Date.parse(user?.metadata?.creationTime),validAfter=Date.parse(user?.tokensValidAfterTime);
 if(user?.uid!==uid||user.disabled!==true||!Number.isFinite(creation)||creation>requestedAt||
  !Number.isFinite(validAfter)||validAfter<revokedAt)throw Error('Auth state requires review');
 const unchanged=async()=>{
  const current=await ref.get();
  if(!current.exists||!current.updateTime||!before.updateTime.isEqual(current.updateTime))
   throw Error('Deletion review state changed');
 };
 await unchanged();
 const statistics=await removeEmptyStatsRoot(db,uid);
 const verification=await verifyAccountCleanup(db,documentId,uid,{limit,pageSize});
 await unchanged();
 const blockers=[];
 if(!verification.scanComplete)blockers.push('incomplete-inventory');
 if(verification.remainingOwn)blockers.push('owned-records');
 if(verification.remainingReferences)blockers.push('structured-references');
 if(verification.rootsWithSubcollections||statistics.reviewRequired)blockers.push('descendants');
 if(verification.moderationReports)blockers.push('moderation-retention');
 if(Object.values(verification.reviewFlags).some(Boolean))blockers.push('inventory-review-flags');
 // A clean structured inventory does not prove all past aliases, other
 // participants' historical records, logs, backups and retention issues resolved.
 blockers.push('manual-retention-and-history-review');
 return {statistics,verification,blockers,manualReviewRequired:true,authDeletionAuthorized:false,identityDeleted:false};
}
module.exports={prepareDeletionReview};
