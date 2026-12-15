'use strict';
// Administrative read-only inventory. No client endpoint, no writes, no raw identifiers in output.
const PROJECT='tock-marceau';
const ownCollections=['profiles','social','presence','playerBlocks','moderationRate','playerStats','accountPrivacyRequests'];
const array=v=>Array.isArray(v)?v:[];
const {planAccountDocument}=require('./account-data-cleanup');
const record=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const validUid=v=>typeof v==='string'&&v.length>0&&v.length<=128&&!v.includes('/')&&v!=='.'&&v!=='..';
const optionalUid=v=>v==null||validUid(v);
const optionalList=(v,check)=>v===undefined||(Array.isArray(v)&&v.every(check));
const identityEntry=v=>v===null||(record(v)&&optionalUid(v.uid));
function roomReferences(data,uid){
 let room;try{room=JSON.parse(data?.json);}catch{return {invalid:true,matched:false};}
 if(!record(room)||!Array.isArray(room.seats)||room.seats.length!==4||
  room.seats.some(s=>!record(s)||!optionalUid(s.uid))||
  !optionalUid(room.host)||!optionalList(room.statSeats,identityEntry)||
  !optionalList(room.rematchVotes,optionalUid)||
  (room.continuity!=null&&!record(room.continuity))||
  !optionalList(room.continuity?.seen,identityEntry)||
  (room.continuity?.vote!=null&&!record(room.continuity.vote))||
  !optionalList(room.continuity?.vote?.yes,optionalUid)||
  !optionalList(data.activeUids,validUid)||!optionalList(data.finishedUids,validUid))
  return {invalid:true,matched:false};
 const matched=room.host===uid||room.seats.some(s=>s?.uid===uid)||
  array(room.statSeats).some(s=>s?.uid===uid)||array(room.rematchVotes).includes(uid)||
  array(room.continuity?.seen).some(s=>s?.uid===uid)||array(room.continuity?.vote?.yes).includes(uid)||
  array(data.activeUids).includes(uid)||array(data.finishedUids).includes(uid);
 return {invalid:false,matched,closed:!!room.closed,started:!!room.game};
}
async function scan(base,{limit,pageSize},visit){
 let scanned=0,cursor=null;
 while(scanned<limit){
  const size=Math.min(pageSize,limit-scanned);
  const snap=await (cursor?base.startAfter(cursor):base).limit(size).get();
  for(const doc of snap.docs){visit(doc);scanned++;}
  if(snap.docs.length<size)return {scanned,complete:true};
  cursor=snap.docs[snap.docs.length-1];
 }
 const extra=await base.startAfter(cursor).limit(1).get();
 return {scanned,complete:extra.docs.length===0};
}
async function auditAccount(db,documentId,uid,{limit=500,pageSize=100}={}){
 if(typeof uid!=='string'||!uid.length||uid.length>128||uid.includes('/')||uid==='.'||uid==='..')throw Error('Invalid account identifier');
 if(!Number.isSafeInteger(limit)||limit<1||limit>1000||!Number.isSafeInteger(pageSize)||pageSize<1||pageSize>100)throw Error('Invalid scan limits');
 const report={project:PROJECT,mode:'read-only',own:{},scans:{},references:{rooms:0,closedRooms:0,startedRooms:0,invalidRooms:0,views:0,friendCodes:0,socialDocuments:0,blockDocuments:0,moderationReports:0,ownGames:0},invalidReferenceDocuments:0,scanComplete:false,fullErasureInventory:false};
 for(const name of ownCollections)report.own[name]=(await db.collection(name).doc(uid).get()).exists;
 const r=report.references,opts={limit,pageSize};
 const ordered=name=>db.collection(name).orderBy(documentId);
 report.scans.rooms=await scan(ordered('rooms'),opts,doc=>{
  const v=roomReferences(doc.data(),uid);if(v.invalid)r.invalidRooms++;
  if(v.matched){r.rooms++;if(v.closed)r.closedRooms++;if(v.started)r.startedRooms++;}
 });
 // Collection group scan includes orphaned views below deleted room parents.
 report.scans.views=await scan(db.collectionGroup('views').orderBy(documentId),opts,doc=>{if(doc.id===uid)r.views++;});
 report.scans.friendCodes=await scan(ordered('friendCodes'),opts,doc=>{
  const d=doc.data();
  if(!record(d)||!validUid(d.uid))report.invalidReferenceDocuments++;
  if(d?.uid===uid)r.friendCodes++;
 });
 report.scans.social=await scan(ordered('social'),opts,doc=>{
  const d=doc.data();
  if(doc.id!==uid&&planAccountDocument('social/'+doc.id,d,uid).action==='review')report.invalidReferenceDocuments++;
  if(doc.id!==uid&&(array(d?.edges).some(e=>e?.uid===uid)||array(d?.invites).some(i=>i?.from===uid)))r.socialDocuments++;
 });
 report.scans.playerBlocks=await scan(ordered('playerBlocks'),opts,doc=>{
  const d=doc.data();
  if(doc.id!==uid&&planAccountDocument('playerBlocks/'+doc.id,d,uid).action==='review')report.invalidReferenceDocuments++;
  if(doc.id!==uid&&array(d?.entries).some(e=>e?.uid===uid))r.blockDocuments++;
 });
 report.scans.moderationReports=await scan(ordered('moderationReports'),opts,doc=>{
  const d=doc.data(),ids=[d?.reporterUid,d?.targetUid,d?.reviewerUid];
  if(!record(d)||ids.some(x=>!optionalUid(x)))report.invalidReferenceDocuments++;
  if(ids.includes(uid))r.moderationReports++;
 });
 report.scans.ownGames=await scan(db.collection('playerStats').doc(uid).collection('games').orderBy(documentId),opts,()=>{r.ownGames++;});
 report.scanComplete=Object.values(report.scans).every(s=>s.complete)&&r.invalidRooms===0&&report.invalidReferenceDocuments===0;
 // Old nicknames in shared histories, other players' local results, logs, backups,
 // authentication and local devices cannot be fully inventoried by this scan.
 return report;
}
if(require.main===module){
 (async()=>{
  if(process.env.FIRESTORE_EMULATOR_HOST||process.env.FIREBASE_AUTH_EMULATOR_HOST)throw Error('Emulator not supported by this administrative command');
  // Explicit test-only CLI gate. Does not establish that a supplied UID is actually a test account.
  if(process.argv.length!==3||process.argv[2]!=='--test-account'||!process.env.TOCK_TEST_UID)throw Error('Use --test-account and set TOCK_TEST_UID to a dedicated disposable account');
  const {initializeApp,applicationDefault,deleteApp}=require('firebase-admin/app');
  const {getFirestore,FieldPath}=require('firebase-admin/firestore');
  const app=initializeApp({credential:applicationDefault(),projectId:PROJECT});
  try{const report=await auditAccount(getFirestore(app),FieldPath.documentId(),process.env.TOCK_TEST_UID);console.log(JSON.stringify(report,null,2));if(!report.scanComplete)process.exitCode=2;}
  finally{await deleteApp(app);}
 })().catch(()=>{console.error('Account audit failed; no writes performed. Check test-account configuration, credentials and indexes.');process.exitCode=1;});
}
module.exports={auditAccount,roomReferences};
