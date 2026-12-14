'use strict';
// Scheduled maintenance starts in report-only mode. The manual --apply tool is separate.
const {cleanupLobbies}=require('./room-cleanup');
const SCHEDULE=Object.freeze({schedule:'0 4 * * *',timeZone:'America/Toronto',region:'northamerica-northeast1',maxInstances:1,timeoutSeconds:120,retryCount:0});
async function dailyRoomReport(db,documentId,{clock=Date.now,logger=console,run=cleanupLobbies}={}){
 const startedAt=new Date(clock()).toISOString();
 try{
  const report=await run(db,documentId,{apply:false,clock});
  const entry={event:'room-maintenance',startedAt,...report};
  logger.info(entry);
  return entry;
 }catch(e){
  // Never log document contents or identifiers.
  logger.error({event:'room-maintenance-failed',startedAt,errorCode:String(e?.code||e?.name||'Error').slice(0,80)});
  throw e;
 }
}
module.exports={SCHEDULE,dailyRoomReport};
