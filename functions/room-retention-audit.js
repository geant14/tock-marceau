'use strict';
// Manually invoked audit only: no writes, no scheduled job, no identifiers in the report.
const {classifyRoom}=require('./room-retention');
const PROJECT='tock-marceau';
const STATES=['lobby','active','finished','closed','unknown'];
async function auditRooms(db,documentId,{limit=500,pageSize=100,now=Date.now()}={}){
 if(!Number.isSafeInteger(limit)||limit<1||limit>1000||!Number.isSafeInteger(pageSize)||pageSize<1||pageSize>100)throw Error('Invalid scan limits');
 const states=Object.fromEntries(STATES.map(state=>[state,{rooms:0,candidates:0}]));
 const report={project:PROJECT,mode:'read-only',checkedAt:new Date(now).toISOString(),scanned:0,candidates:0,transferProtected:0,complete:false,states};
 const base=db.collection('rooms').orderBy(documentId);
 let cursor=null;
 // Read one extra document at the cap to distinguish a partial inventory.
 while(report.scanned<limit){
  const size=Math.min(pageSize,limit-report.scanned);
  const query=cursor?base.startAfter(cursor):base;
  const snap=await query.limit(size).get();
  if(!snap.docs.length){report.complete=true;break;}
  for(const doc of snap.docs){
   const result=classifyRoom(doc.data(),now);
   const group=states[result.state];
   report.scanned++;group.rooms++;
   if(result.candidate){group.candidates++;report.candidates++;}
   if(result.protected==='transfer')report.transferProtected++;
  }
  cursor=snap.docs[snap.docs.length-1];
  if(snap.docs.length<size){report.complete=true;break;}
 }
 if(!report.complete&&cursor){
  const next=await base.startAfter(cursor).limit(1).get();
  report.complete=next.docs.length===0;
 }
 return report;
}
if(require.main===module){
 (async()=>{
  if(process.env.FIRESTORE_EMULATOR_HOST)throw Error('Refusing to report emulator data as production.');
  const {initializeApp,applicationDefault,deleteApp}=require('firebase-admin/app');
  const {getFirestore,FieldPath}=require('firebase-admin/firestore');
  const app=initializeApp({credential:applicationDefault(),projectId:PROJECT});
  try{console.log(JSON.stringify(await auditRooms(getFirestore(app),FieldPath.documentId()),null,2));}
  finally{await deleteApp(app);}
 })().catch(e=>{console.error('Audit failed (no writes performed):',e.code||e.name||'Error');process.exitCode=1;});
}
module.exports={auditRooms};
