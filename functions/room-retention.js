'use strict';
// Read-only policy: classify candidates for a future retention operation.
// Never delete a document on the basis of this module alone.
const DAY=86400000;
const RETENTION_MS=Object.freeze({lobby:2*DAY,active:30*DAY,finished:30*DAY,closed:7*DAY});
function millis(value){
 if(value instanceof Date)value=value.getTime();
 else if(value&&typeof value.toMillis==='function')value=value.toMillis();
 return Number.isSafeInteger(value)&&value>0?value:null;
}
function classifyRoom(data,now=Date.now()){
 const unknown={state:'unknown',candidate:false,lastActivity:null};
 const updated=millis(data?.updatedAt);
 if(!updated||!Number.isSafeInteger(now)||updated>now)return unknown;
 let r;
 try{r=JSON.parse(data.json);}catch{return unknown;}
 if(!r||!Array.isArray(r.seats)||r.seats.length!==4||r.seats.some(s=>!s||typeof s.kind!=='string'))return unknown;
 const g=r.game;
 if(g!==null&&(!g||typeof g!=='object'||!(g.win===null||g.win===0||g.win===1)))return unknown;
 let state=g?.win!=null?'finished':r.closed?'closed':g?'active':'lobby';
 if(r.closed&&!millis(r.closed.at))return unknown;
 const times=[updated,r.closed?.at,r.continuity?.turnSince];
 // Presence writes do not update the root updatedAt field. Include all current seat UIDs,
 // including players temporarily controlled by AI. Ignore removed players' heartbeats.
 const seen=r.continuity?.seen;
 if(seen!==undefined&&!Array.isArray(seen))return unknown;
 if(Array.isArray(seen))for(let p=0;p<4;p++){
  const v=seen[p],s=r.seats[p];
  if(s.uid&&v?.uid===s.uid){if(!millis(v.at))return unknown;times.push(v.at);}
 }
 for(const key of ['chat','pings']){
  if(r[key]!==undefined&&!Array.isArray(r[key]))return unknown;
  for(const item of r[key]||[])if(item)times.push(item.at);
 }
 for(const s of r.seats)if(s.transfer){
  const expiry=millis(s.transfer.expires);
  if(!expiry)return unknown;
  if(expiry>now)return {state,candidate:false,lastActivity:updated,protected:'transfer'};
 }
 const valid=times.filter(x=>x!==undefined&&x!==null).map(millis);
 if(valid.some(x=>x===null||x>now))return unknown;
 const lastActivity=Math.max(...valid);
 return {state,candidate:now-lastActivity>=RETENTION_MS[state],lastActivity};
}
module.exports={classifyRoom,RETENTION_MS};
