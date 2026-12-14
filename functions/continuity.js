'use strict';
// Pure, server-clock-driven policy. No Firebase calls or board mutations.
const WARN_MS=45000, DISCONNECT_MS=60000, IDLE_MS=90000, PRESENT_MS=75000;
const human=s=>!!s?.uid&&['host','guest'].includes(s.kind);
const controlling=s=>human(s)&&!s.relay;
const botControlled=s=>s?.kind==='bot'||(human(s)&&!!s.relay);
const match=r=>Number.isSafeInteger(r.matchNo)&&r.matchNo>0?r.matchNo:1;
const seq=r=>r.game?.lastMove?.seq||0;
const active=r=>!r.closed&&!!r.game&&r.game.win===null;
function start(r,now){
 r.continuity={match:match(r),turn:r.game.turn,seq:seq(r),turnSince:now,epoch:0,
  seen:r.seats.map(s=>human(s)?{uid:s.uid,at:now}:null),departures:[null,null,null,null],vote:null};
 return r.continuity;
}
function ensure(r,now){
 if(!active(r))return null;
 let c=r.continuity;
 if(!c||c.match!==match(r))return start(r,now);
 if(c.seq!==seq(r)||c.turn!==r.game.turn){
  c.turn=r.game.turn;c.seq=seq(r);c.turnSince=now;c.epoch=0;
  if(c.vote?.id.startsWith('turn:'))c.vote=null;
 }
 return c;
}
function pulse(r,p,now){
 const c=ensure(r,now),s=r.seats[p];
 if(!c||!human(s))return false;
 const old=c.seen[p];
 if(p===r.game.turn&&old?.uid===s.uid&&now-old.at>=DISCONNECT_MS&&now-c.turnSince<IDLE_MS){
  c.epoch=(c.epoch||0)+1;
  if(c.vote?.id.startsWith('turn:'))c.vote=null;
 }
 c.seen[p]={uid:s.uid,at:now};
 return true;
}
function markDeparture(r,p,now){
 const c=ensure(r,now);
 if(!c||!human(r.seats[p]))return false;
 c.departures[p]={at:now};
 c.seen[p]=null;
 if(c.vote)c.vote.yes[p]=null;
 return true;
}
function present(r,c,p,now){
 const s=r.seats[p],v=c.seen[p];
 return controlling(s)&&v?.uid===s.uid&&now-v.at<=PRESENT_MS;
}
function proposal(r,now){
 const c=ensure(r,now);
 if(!c)return null;
 // Prioritize the seat blocking play, then any voluntary departure.
 let target=r.game.turn,reason=null,id=null;
 if(r.seats[target]?.kind!=='vacant')target=r.seats.findIndex(s=>s.kind==='vacant');
 if(target>=0&&r.seats[target]?.kind==='vacant'&&c.departures[target]){
  reason='departed';id='leave:'+match(r)+':'+target+':'+c.departures[target].at;
 }else{
  target=r.game.turn;
  const s=r.seats[target],seen=c.seen[target],age=Math.max(0,now-c.turnSince);
  if(!controlling(s))return null;
  const last=seen?.uid===s.uid?seen.at:c.turnSince;
  if(age>=IDLE_MS)reason='inactive';
  else if(age>=DISCONNECT_MS&&now-last>=DISCONNECT_MS)reason='disconnected';
  else return null;
  id='turn:'+match(r)+':'+seq(r)+':'+target+':'+(c.epoch||0);
 }
 const eligible=r.seats.map((s,p)=>p!==target&&present(r,c,p,now)?p:-1).filter(p=>p>=0);
 const yes=eligible.filter(p=>c.vote?.id===id&&c.vote.yes[p]===r.seats[p].uid);
 return {id,target,reason,eligible,yes,required:eligible.length?Math.floor(eligible.length/2)+1:null};
}
function status(r,now){
 const c=ensure(r,now);
 if(!c)return null;
 const p=r.game.turn,elapsed=Math.max(0,now-c.turnSince);
 return {turn:p,elapsed,warning:controlling(r.seats[p])&&elapsed>=WARN_MS,proposal:proposal(r,now)};
}
function vote(r,p,id,approve,now){
 const c=ensure(r,now);
 if(!c||typeof approve!=='boolean')return {ok:false,reason:'invalid'};
 const v=proposal(r,now);
 if(!v||v.id!==id||!v.eligible.includes(p))return {ok:false,reason:'stale'};
 if(c.vote?.id!==id)c.vote={id,yes:[null,null,null,null]};
 c.vote.yes[p]=approve?r.seats[p].uid:null;
 const result=proposal(r,now);
 return {ok:true,accepted:approve&&result.required!==null&&result.yes.length>=result.required,proposal:result};
}
function resetSeat(r,target,now){
 const c=ensure(r,now);if(!c)return;
 c.seen[target]=null;c.departures[target]=null;c.vote=null;
 if(r.game.turn===target){c.turnSince=now;c.epoch=(c.epoch||0)+1;}
 if(human(r.seats[target]))pulse(r,target,now);
}
// A relay retains the authenticated seat and its cards; no other user can reclaim it.
function setRelay(r,p,reason,now){
 if(!ensure(r,now)||!human(r.seats[p])||r.seats[p].relay||!['personal','disconnected','inactive'].includes(reason))return false;
 r.seats[p].relay={reason,at:now};
 r.statMixed=true;
 resetSeat(r,p,now);
 return true;
}
function resume(r,p,now){
 if(!ensure(r,now)||!human(r.seats[p])||!r.seats[p].relay)return false;
 delete r.seats[p].relay;
 resetSeat(r,p,now);
 return true;
}
function clear(r,target){
 const c=r.continuity;if(!c)return;
 c.departures[target]=null;c.seen[target]=null;c.vote=null;
}
module.exports={start,ensure,pulse,markDeparture,proposal,status,vote,clear,resetSeat,setRelay,resume,human,controlling,botControlled,WARN_MS,DISCONNECT_MS,IDLE_MS,PRESENT_MS};
