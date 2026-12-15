'use strict';
// Pure server-side event planner. No network, writes or tokens. Call only for
// committed, validated transitions; never send a push inside a retried transaction.
const {human,controlling}=require('./continuity');
const validUid=x=>typeof x==='string'&&x.length>0&&x.length<=128&&!x.includes('/');
const eligible=s=>human(s)&&s.permanent===true&&validUid(s.uid);
const validRoom=r=>r&&typeof r.code==='string'&&/^[A-HJ-NP-Z2-9]{8}$/.test(r.code)&&Array.isArray(r.seats)&&r.seats.length===4&&Number.isSafeInteger(r.rev)&&r.rev>=0;
const match=r=>Number.isSafeInteger(r.matchNo)&&r.matchNo>0?r.matchNo:1;
const active=r=>!r.closed&&r.game?.win===null;
const ready=r=>!r.closed&&!r.game&&r.seats.every(s=>s?.kind==='bot'||human(s));
function roomEvents(before,after){
 if(!validRoom(before)||!validRoom(after)||before.code!==after.code||after.rev<=before.rev)return [];
 const events=[],seen=new Set(),m=match(after),same=match(before)===m;
 const add=(kind,seat,suffix)=>{
  if(!eligible(seat))return;
  const key=after.code+':'+m+':'+kind+':'+suffix+':'+seat.uid;
  if(!seen.has(key)){seen.add(key);events.push({kind,uid:seat.uid,key});}
 };
 if(!before.closed&&!after.closed&&!before.game&&!after.game){
  const host=after.seats.find(s=>s.uid===after.host);
  if(ready(after)&&!ready(before))add('ready',host,after.rev);
  else if(after.seats.some((s,i)=>human(s)&&!before.seats[i]?.uid))add('joined',host,after.rev);
 }
 if(same&&active(before)){
  const departed=before.seats.some((s,i)=>human(s)&&after.seats[i]?.kind==='vacant'&&!after.seats[i].uid);
  if(departed||after.closed){for(const s of after.seats)if(!after.closed||s.uid!==before.host||departed)add('abandoned',s,after.rev);}
 }
 if(!after.closed&&after.game?.win!=null&&same&&active(before)){
  for(const s of after.seats)add('finished',s,'result');
 }
 if(active(after)){
  const g=after.game,p=g.turn,s=after.seats[p],prev=before.game,old=before.seats[prev?.turn];
  if(controlling(s)&&(!active(before)||!same||prev.turn!==p||prev.lastMove?.seq!==g.lastMove?.seq||!controlling(old)||old.uid!==s.uid)){
   add('turn',s,after.rev);
  }
 }
 return events;
}
function invitationEvents(uid,before,after,now=Date.now()){
 if(!validUid(uid)||!Array.isArray(before)||!Array.isArray(after)||!Number.isFinite(now))return [];
 const old=new Set(before.filter(Boolean).map(i=>i.id)),seen=new Set(),out=[];
 for(const i of after){
  if(!i||typeof i.id!=='string'||!i.id.length||i.id.length>80||old.has(i.id)||seen.has(i.id)||!Number.isFinite(i.expires)||i.expires<=now)continue;
  seen.add(i.id);out.push({kind:'invite',uid,key:'invite:'+uid+':'+i.id+':'+i.expires});
 }
 return out;
}
// Lock-screen text intentionally has no names, room codes, cards or game data.
const messages=Object.freeze({turn:'C’est à ton tour de jouer.',invite:'Tu as reçu une invitation.',ready:'Ta partie est prête à commencer.',joined:'Un joueur a rejoint ton salon.',abandoned:'Un joueur a quitté la partie.',finished:'Ta partie est terminée.'});
function notificationText(kind){return Object.hasOwn(messages,kind)?{title:'Tock Marceau',body:messages[kind]}:null;}
module.exports={roomEvents,invitationEvents,notificationText};
