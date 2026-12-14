'use strict';
// Scheduled maintenance defaults to report-only. Actual deletion requires an explicit opt-in.
const {cleanupLobbies}=require('./room-cleanup');
const SCHEDULE=Object.freeze({schedule:'0 4 * * *',timeZone:'America/Toronto',region:'northamerica-northeast1',maxInstances:1,concurrency:1,timeoutSeconds:120,retryCount:0});
function cleanupDay(now){
 const parts=new Intl.DateTimeFormat('en-CA',{timeZone:SCHEDULE.timeZone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(now));
 const part=type=>parts.find(p=>p.type===type).value;
 return part('year')+'-'+part('month')+'-'+part('day');
}
// Claim at most one destructive scheduled run per local calendar day, even for overlapping requests.
// A failed or interrupted run is not retried destructively that day.
async function claimDailyCleanup(db,now){
 const day=cleanupDay(now),ref=db.collection('_maintenance').doc('roomCleanup');
 return db.runTransaction(async tx=>{
  const snap=await tx.get(ref),last=snap.data()?.lastDay;
  if(snap.exists&&(typeof last!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(last)||last>=day))return false;
  tx.set(ref,{lastDay:day,claimedAt:new Date(now)});
  return true;
 });
}
async function dailyRoomReport(db,documentId,{clock=Date.now,logger=console,run=cleanupLobbies,apply=false,claim=claimDailyCleanup}={}){
 const now=clock(),startedAt=new Date(now).toISOString();
 try{
  const requested=apply===true;
  const allowed=requested&&await claim(db,now);
  const report=await run(db,documentId,{apply:allowed,clock});
  const entry={event:'room-maintenance',startedAt,...report,automaticCleanup:requested?(allowed?'enabled':'daily-limit-reached'):'disabled'};
  logger.info(entry);
  return entry;
 }catch(e){
  // Never log document contents or identifiers.
  logger.error({event:'room-maintenance-failed',startedAt,errorCode:String(e?.code||e?.name||'Error').slice(0,80)});
  throw e;
 }
}
module.exports={SCHEDULE,dailyRoomReport,cleanupDay,claimDailyCleanup};
