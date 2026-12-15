'use strict';
// Pure preparation only. No Firebase calls, no writes, no account deletion endpoint.
// Historical free-text and old seat identities require separate review.
const continuity=require('./continuity');
const list=v=>Array.isArray(v)?v:[];
function detachAccountFromRoom(input,uid,now){
 if(typeof uid!=='string'||!uid||uid.length>128||!Number.isFinite(now)||now<0)throw Error('Invalid arguments');
 if(!input||!Array.isArray(input.seats)||input.seats.length!==4||
  input.seats.some(s=>!s||!['host','guest','bot','vacant'].includes(s.kind)))throw Error('Invalid room');
 const positions=input.seats.map((s,p)=>s.uid===uid?p:-1).filter(p=>p>=0);
 if(positions.length>1)throw Error('Duplicate seat identity');
 const p=positions[0]??-1;
 const linked=p>=0||input.host===uid||list(input.statSeats).some(s=>s?.uid===uid)||
  list(input.rematchVotes).includes(uid)||list(input.continuity?.seen).some(s=>s?.uid===uid)||
  list(input.continuity?.vote?.yes).includes(uid);
 const r=structuredClone(input);
 if(!linked)return {room:r,changed:false,sharedHistoryReview:false};
 if(!Number.isSafeInteger(r.rev)||r.rev<0||r.rev>=Number.MAX_SAFE_INTEGER)throw Error('Invalid revision');
 const active=!r.closed&&!!r.game&&r.game.win===null;
 if(p>=0){
  if(!continuity.human(r.seats[p]))throw Error('Invalid occupied seat');
  if(r.game&&(!Array.isArray(r.game.playerNames)||r.game.playerNames.length!==4))throw Error('Invalid game names');
  if(active&&!continuity.markDeparture(r,p,now))throw Error('Departure unavailable');
  const label='Joueur retiré';
  r.seats[p]=r.game?{kind:'vacant',uid:null,name:label}:{kind:'guest',uid:null,name:''};
  if(r.game){r.game.playerNames[p]=label;if(active)r.statMixed=true;}
  if(Array.isArray(r.chat))r.chat=r.chat.filter(m=>m?.seat!==p);
  if(Array.isArray(r.pings))r.pings=r.pings.map(m=>m?.seat===p?null:m);
  if(Array.isArray(r.chatLast))r.chatLast[p]=0;
 }
 if(Array.isArray(r.statSeats))r.statSeats=r.statSeats.map((s,k)=>s?.uid===uid||k===p?null:s);
 r.rematchVotes=[];
 if(r.continuity){
  if(Array.isArray(r.continuity.seen))r.continuity.seen=r.continuity.seen.map((s,k)=>s?.uid===uid||k===p?null:s);
  r.continuity.vote=null;
 }
 const remaining=r.seats.filter(continuity.human);
 if(r.host===uid){
  const next=remaining.find(continuity.controlling)||remaining[0];
  r.host=next?.uid||null;
  if(next)next.kind='host';
 }
 if(!r.closed&&!remaining.length)r.closed={by:'Système',at:now,completed:r.game?.win!=null};
 r.rev++;
 // Do not guess attribution in logs, closed.by, transferred seats or other players'
 // historical statistics. Keep them for a separate, explicitly reviewed policy.
 return {room:r,changed:true,sharedHistoryReview:true};
}
module.exports={detachAccountFromRoom};
