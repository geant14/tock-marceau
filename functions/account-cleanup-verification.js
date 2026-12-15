'use strict';
// Independent read-only verification of the known structured account records.
// No authorization to delete Auth, no writes, no unlock, no client endpoint.
const {auditAccount}=require('./account-audit');
const {COLLECTION}=require('./account-deletion-lock');
const {STAGES}=require('./account-cleanup-inventory');
const validUid=s=>typeof s==='string'&&s.length>0&&s.length<=128&&!s.includes('/')&&s!=='.'&&s!=='..';
function reviewed(s){
 const p=s?.checkpoint;
 return s?.state==='review'&&s.inventoryPassComplete===true&&
  s.workerToken==null&&s.leaseUntilMs==null&&p?.version===1&&p.stage===null&&p.cursor===null&&
  Number.isSafeInteger(p.pages)&&p.pages>=STAGES.length&&
  ['inventoryReview','sharedHistoryReview','executorReview'].every(k=>typeof p[k]==='boolean');
}
async function verifyAccountCleanup(db,documentId,uid,{limit=500,pageSize=100}={}){
 if(!validUid(uid))throw Error('Invalid account identity');
 const ref=db.collection(COLLECTION).doc(uid);
 const before=await ref.get(),state=before.exists?before.data():null;
 if(!reviewed(state))throw Error('Cleanup not ready for verification');
 const audit=await auditAccount(db,documentId,uid,{limit,pageSize});
 const after=await ref.get(),current=after.exists?after.data():null;
 // Real Firestore snapshot update times detect intervening changes, including
 // a transition away from review and back. Fail closed if unavailable.
 if(!reviewed(current)||!before.updateTime||!after.updateTime||
  typeof before.updateTime.isEqual!=='function'||!before.updateTime.isEqual(after.updateTime))
  throw Error('Cleanup lock changed during verification');
 const remainingOwn=Object.values(audit.own).filter(Boolean).length;
 const r=audit.references;
 const remainingReferences=r.rooms+r.views+r.friendCodes+r.socialDocuments+r.blockDocuments+r.moderationReports+r.ownGames;
 const knownRecordsClear=audit.scanComplete===true&&remainingOwn===0&&remainingReferences===0;
 return {scanComplete:audit.scanComplete,knownRecordsClear,remainingOwn,remainingReferences,
  invalidRooms:r.invalidRooms,moderationReports:r.moderationReports,
  reviewFlags:{inventory:state.checkpoint.inventoryReview,sharedHistory:state.checkpoint.sharedHistoryReview,executor:state.checkpoint.executorReview},
  fullErasureVerified:false,authDeletionAuthorized:false,manualReviewRequired:true};
}
module.exports={verifyAccountCleanup};
