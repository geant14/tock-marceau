'use strict';
// Read-only inventory for the future trusted cleanup worker.
// Never log paths or expose them to clients. A cursor can advance ONLY after
// actions and review flags for the page have been durably recorded.
// This is not proof of full erasure: shared history, backups and unknown
// subcollections still require a separate review.
const {roomReferences}=require('./account-audit');
const {planAccountDocument}=require('./account-data-cleanup');
const MAX_PAGE=20;
const STAGES=Object.freeze(['rooms','views','friendCodes','social','playerBlocks','moderationReports','ownGames','ownDocuments']);
const OWN=Object.freeze(['profiles','social','presence','playerBlocks','moderationRate','playerStats','accountPrivacyRequests']);
const segment=s=>typeof s==='string'&&s.length>0&&!s.includes('/')&&s!=='.'&&s!=='..';
const roomCode=s=>typeof s==='string'&&/^[A-HJ-NP-Z2-9]{8}$/.test(s);
function validPath(path,stage,uid){
 if(typeof path!=='string')return false;
 const p=path.split('/');
 if(!p.every(segment))return false;
 if(stage==='views')return p.length>=2&&p.length%2===0&&p.at(-2)==='views';
 if(stage==='ownGames')return p.length===4&&p[0]==='playerStats'&&p[1]===uid&&p[2]==='games';
 if(stage==='ownDocuments')return p.length===2&&OWN.includes(p[0])&&p[1]===uid;
 return p.length===2&&p[0]===stage;
}
function classify(doc,stage,uid){
 const path=doc.ref.path;
 if(!validPath(path,stage,uid))throw Error('Unexpected inventory path');
 const p=path.split('/');
 if(stage==='rooms'){
  const match=roomReferences(doc.data(),uid);
  if(match.invalid||!roomCode(p[1]))return {kind:'review',path,reason:'invalid-room'};
  if(match.matched)return {kind:'room',code:p[1]};
  return null;
 }
 if(stage==='views'){
  if(doc.id!==uid)return null;
  if(p.length!==4||p[0]!=='rooms'||!roomCode(p[1]))return {kind:'review',path,reason:'unsupported-view-path'};
  return {kind:'room',code:p[1]};
 }
 const plan=planAccountDocument(path,doc.exists?doc.data():undefined,uid);
 if(plan.action==='none')return null;
 if(plan.action==='review')return {kind:'review',path,reason:plan.reason};
 return {kind:'document',path};
}
async function readCleanupPage(db,documentId,uid,{stage,cursor=null,pageSize=MAX_PAGE}={}){
 if(!segment(uid)||uid.length>128||!STAGES.includes(stage)||
  !Number.isSafeInteger(pageSize)||pageSize<1||pageSize>MAX_PAGE||
  (cursor!==null&&!validPath(cursor,stage,uid)))throw Error('Invalid cleanup inventory arguments');
 let docs,done,nextCursor=null;
 if(stage==='ownDocuments'){
  if(cursor!==null)throw Error('Invalid direct document cursor');
  // Fixed, small list of direct roots. Statistics root remains review-only.
  docs=await Promise.all(OWN.map(name=>db.collection(name).doc(uid).get()));
  done=true;
 }else{
  let base=stage==='views'?db.collectionGroup('views'):
   stage==='ownGames'?db.collection('playerStats').doc(uid).collection('games'):db.collection(stage);
  let query=base.orderBy(documentId);
  // A document-reference cursor remains usable even after its document is deleted.
  if(cursor!==null)query=query.startAfter(db.doc(cursor));
  const snapshot=await query.limit(pageSize).get();
  docs=snapshot.docs;
  if(docs.length>pageSize)throw Error('Unexpected inventory page size');
  done=docs.length<pageSize;
  if(!done)nextCursor=docs[docs.length-1].ref.path;
 }
 const items=[];
 for(const doc of docs){
  const item=classify(doc,stage,uid);
  if(item)items.push(item);
 }
 return {stage,scanned:docs.length,items,done,nextCursor};
}
module.exports={MAX_PAGE,STAGES,readCleanupPage};
