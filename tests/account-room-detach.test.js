'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const engine=require('../functions/engine');
const continuity=require('../functions/continuity');
const {detachAccountFromRoom}=require('../functions/account-room-detach');
const NOW=1800000000000;
const uid=p=>'fixture-'+p;
function fixture({humans=4,started=true}={}){
 const seats=Array.from({length:4},(_,p)=>p<humans?{kind:p===0?'host':'guest',uid:uid(p),name:'Player '+p,avatar:'star',permanent:true}:{kind:'bot',uid:null,name:'Bot '+p});
 const r={code:'ABCDEFGH',host:uid(0),rev:7,matchNo:1,seats,game:started?engine.init(seats):null,
  statSeats:seats.map(s=>s.uid?{uid:s.uid}:null),statMixed:humans<4,rematchVotes:seats.map(s=>s.uid),chat:[],pings:[null,null,null,null],chatLast:[0,0,0,0]};
 if(started)continuity.start(r,NOW);
 return r;
}
test('active host detachment preserves board, deck, hands, turns and other statistics',()=>{
 const r=fixture(),before=structuredClone(r);
 r.seats[0].transfer={hash:'fixture-token',expires:NOW+10000};
 r.chat=[{seat:0,name:'Player 0'},{seat:2,name:'Player 2'}];
 r.pings[0]={seat:0,name:'Player 0'};r.pings[2]={seat:2,name:'Player 2'};
 r.chatLast[0]=NOW;
 const original=structuredClone(r);
 const result=detachAccountFromRoom(r,uid(0),NOW),x=result.room;
 assert.equal(result.changed,true);assert.equal(result.sharedHistoryReview,true);
 assert.deepEqual(r,original);
 assert.equal(x.rev,8);assert.equal(x.host,uid(1));assert.equal(x.seats[1].kind,'host');
 assert.deepEqual(x.seats[0],{kind:'vacant',uid:null,name:'Joueur retiré'});
 assert.equal(x.game.playerNames[0],'Joueur retiré');assert.equal(x.statMixed,true);
 for(const k of ['b','hands','deck','turn','round','dealer','discards','win','stats'])assert.deepEqual(x.game[k],before.game[k],k);
 assert.equal(x.statSeats[0],null);assert.deepEqual(x.statSeats.slice(1),before.statSeats.slice(1));
 assert.equal(x.continuity.seen[0],null);assert.equal(x.continuity.departures[0].at,NOW);
 assert.deepEqual(x.chat,[{seat:2,name:'Player 2'}]);assert.equal(x.pings[0],null);assert.deepEqual(x.pings[2],r.pings[2]);assert.equal(x.chatLast[0],0);
 assert.ok(!JSON.stringify(x).includes(uid(0)));assert.ok(!JSON.stringify(x).includes('fixture-token'));
});
test('remaining players must still approve AI replacement by majority',()=>{
 const x=detachAccountFromRoom(fixture(),uid(1),NOW).room;
 assert.equal(x.host,uid(0));assert.equal(continuity.botControlled(x.seats[1]),false);
 const p=continuity.proposal(x,NOW);assert.equal(p.target,1);assert.equal(p.reason,'departed');assert.equal(p.required,2);
 assert.equal(continuity.vote(x,0,p.id,true,NOW).accepted,false);
 assert.equal(continuity.vote(x,2,p.id,true,NOW).accepted,true);
 assert.equal(x.seats[1].kind,'vacant');
});
test('lobby host detachment reopens seat and transfers host without starting a game',()=>{
 const x=detachAccountFromRoom(fixture({started:false}),uid(0),NOW).room;
 assert.equal(x.game,null);assert.equal(x.host,uid(1));assert.equal(x.seats[1].kind,'host');
 assert.deepEqual(x.seats[0],{kind:'guest',uid:null,name:''});assert.equal(x.closed,undefined);
});
test('last human leaving closes the room without deleting its board or other state',()=>{
 for(const started of [false,true]){
  const r=fixture({humans:1,started}),x=detachAccountFromRoom(r,uid(0),NOW).room;
  assert.equal(x.host,null);assert.deepEqual(x.closed,{by:'Système',at:NOW,completed:false});
  if(started)assert.deepEqual(x.game.b,r.game.b);else assert.equal(x.game,null);
 }
});
test('finished and closed rooms retain outcomes and flag shared history for separate review',()=>{
 const r=fixture();r.game.win=0;r.closed={by:'Player 0',at:NOW-1000,completed:true};
 r.game.logs=['Player 0 played'];r.statMixed=false;
 const result=detachAccountFromRoom(r,uid(0),NOW),x=result.room;
 assert.equal(x.game.win,0);assert.deepEqual(x.closed,r.closed);assert.deepEqual(x.game.logs,r.game.logs);
 assert.equal(x.statMixed,false);assert.equal(result.sharedHistoryReview,true);
 assert.equal(x.game.playerNames[0],'Joueur retiré');
});
test('stale references can be removed without touching a different current occupant',()=>{
 const r=fixture();const old='former-fixture';r.statSeats[2]={uid:old};r.continuity.seen[2]={uid:old,at:NOW};r.rematchVotes[2]=old;
 const x=detachAccountFromRoom(r,old,NOW).room;
 assert.deepEqual(x.seats,r.seats);assert.deepEqual(x.game,r.game);assert.equal(x.statSeats[2],null);
 assert.equal(x.continuity.seen[2],null);assert.deepEqual(x.rematchVotes,[]);
 assert.equal(x.host,r.host);
});
test('detachment is idempotent and does not infer identity from matching nicknames',()=>{
 const r=fixture();r.seats[2].name=r.seats[1].name;r.game.playerNames[2]=r.seats[1].name;
 const first=detachAccountFromRoom(r,uid(1),NOW),second=detachAccountFromRoom(first.room,uid(1),NOW+1000);
 assert.equal(second.changed,false);assert.deepEqual(second.room,first.room);
 assert.deepEqual(first.room.seats[2],r.seats[2]);assert.equal(first.room.game.playerNames[2],r.game.playerNames[2]);
});
test('invalid input, duplicate identities and unsafe revisions fail without mutation',()=>{
 const r=fixture(),before=structuredClone(r);
 assert.throws(()=>detachAccountFromRoom(r,'',NOW),/Invalid arguments/);
 assert.throws(()=>detachAccountFromRoom(r,uid(0),NaN),/Invalid arguments/);
 assert.deepEqual(r,before);
 const d=fixture();d.seats[1].uid=uid(0);assert.throws(()=>detachAccountFromRoom(d,uid(0),NOW),/Duplicate/);
 const bad=fixture();bad.rev=Number.MAX_SAFE_INTEGER;assert.throws(()=>detachAccountFromRoom(bad,uid(0),NOW),/Invalid revision/);
});
