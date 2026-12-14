'use strict';
// Manual cleanup of expired, never-started lobbies only.
// Default is a dry run; --apply is explicit. No scheduled execution.
const {classifyRoom}=require('./room-retention');
const PROJECT='tock-marceau',SCAN_CAP=500,DELETE_CAP=10,VIEW_CAP=20;
const eligible=(data,now)=>{const result=classifyRoom(data,now);return result.state==='lobby'&&result.candidate;};
async function cleanupLobbies(db,documentId,{apply=false,clock=Date.now}={}){
 const report={project:PROJECT,mode:apply?'apply':'dry-run',scanned:0,candidates:0,deleted:0,skipped:0,complete:false,deleteCap:DELETE_CAP};
 const base=db.collection('rooms').orderBy(documentId);
 const candidates=[];let cursor=null;
 while(report.scanned<SCAN_CAP){
  const size=Math.min(100,SCAN_CAP-report.scanned);
  const snap=await (cursor?base.startAfter(cursor):base).limit(size).get();
  if(!snap.docs.length){report.complete=true;break;}
  for(const doc of snap.docs){
   report.scanned++;
   if(eligible(doc.data(),clock()))candidates.push(doc.ref);
  }
  cursor=snap.docs[snap.docs.length-1];
  if(snap.docs.length<size){report.complete=true;break;}
 }
 if(!report.complete&&cursor)report.complete=(await base.startAfter(cursor).limit(1).get()).docs.length===0;
 report.candidates=candidates.length;
 // Never act on a partial inventory. No write operations in dry-run mode.
 if(!apply||!report.complete)return report;
 for(const ref of candidates.slice(0,DELETE_CAP)){
  const removed=await db.runTransaction(async tx=>{
   const fresh=await tx.get(ref);
   if(!fresh.exists||!eligible(fresh.data(),clock()))return false;
   // All current room children are player views. Guard against anomalous counts.
   const views=await tx.get(ref.collection('views').limit(VIEW_CAP+1));
   if(views.docs.length>VIEW_CAP)return false;
   for(const view of views.docs)tx.delete(view.ref);
   tx.delete(ref);
   return true;
  });
  if(removed)report.deleted++;else report.skipped++;
 }
 return report;
}
if(require.main===module){
 (async()=>{
  const args=process.argv.slice(2);
  if(args.length>1||(args.length===1&&args[0]!=='--apply'))throw Error('Usage: node functions/room-cleanup.js [--apply]');
  if(process.env.FIRESTORE_EMULATOR_HOST)throw Error('Refusing to target emulator as production.');
  const {initializeApp,applicationDefault,deleteApp}=require('firebase-admin/app');
  const {getFirestore,FieldPath}=require('firebase-admin/firestore');
  const app=initializeApp({credential:applicationDefault(),projectId:PROJECT});
  try{console.log(JSON.stringify(await cleanupLobbies(getFirestore(app),FieldPath.documentId(),{apply:args[0]==='--apply'}),null,2));}
  finally{await deleteApp(app);}
 })().catch(e=>{console.error('Cleanup stopped:',e.code||e.name||'Error');process.exitCode=1;});
}
module.exports={cleanupLobbies};
