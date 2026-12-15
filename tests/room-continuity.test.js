'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const engine=require('../functions/engine');
const continuity=require('../functions/continuity');
const code='ABCDEFGH',roomKey='rooms/'+code;
function fixture(n=4){
 let now=1000000;
 const seats=Array.from({length:4},(_,p)=>p<n?{uid:'u'+p,kind:p?'guest':'host',name:'Joueur '+p,permanent:true}:{uid:null,kind:'bot',name:'IA '+p});
 const r={code,host:'u0',rev:0,matchNo:1,difficulty:'normal',seats,game:engine.init(seats),statMixed:n<4,statSeats:seats.map(s=>s.uid?{uid:s.uid}:null)};
 continuity.start(r,now);
 const docs=new Map([[roomKey,{json:JSON.stringify(r)}]]);
 const copy=x=>JSON.parse(JSON.stringify(x));
 const ref=key=>({key,id:key.split('/').at(-1),collection:n=>({doc:id=>ref(key+'/'+n+'/'+id)}),get:async()=>({exists:docs.has(key),data:()=>docs.has(key)?copy(docs.get(key)):undefined})});
 const db={collection:n=>({doc:id=>ref(n+'/'+id)}),runTransaction:async fn=>{
  const changes=[];
  const tx={get:async r=>{assert.equal(changes.length,0,'Transactional reads must precede writes');return {exists:docs.has(r.key),data:()=>docs.has(r.key)?copy(docs.get(r.key)):undefined};},
   set:(r,v,opts)=>changes.push(()=>docs.set(r.key,opts?.merge?{...docs.get(r.key),...v}:v)),
   update:(r,v)=>changes.push(()=>docs.set(r.key,{...docs.get(r.key),...v})),
   delete:r=>changes.push(()=>docs.delete(r.key))};
  const result=await fn(tx);for(const commit of changes)commit();return result;
 }};
 class HttpsError extends Error{constructor(code,msg){super(msg);this.code=code;}}
 class Clock extends Date{static now(){return now;}}
 const mod={exports:{}};
 const source=fs.readFileSync(path.join(__dirname,'../functions/index.js'),'utf8');
 new Function('require','exports','Date','Buffer',source)(n=>{
  if(n==='firebase-functions/v2/https')return {onCall:(_,handler)=>handler,HttpsError};
  if(n==='firebase-functions/v2/scheduler')return {onSchedule:(_,handler)=>handler};
  if(n==='./room-maintenance')return require('../functions/room-maintenance');
  if(n==='./account-deletion-lock')return require('../functions/account-deletion-lock');
  if(n==='firebase-admin/app')return {initializeApp:()=>{}};
  if(n==='firebase-admin/firestore')return {getFirestore:()=>db};
  if(n==='firebase-admin/auth')return {getAuth:()=>({})};
  if(n==='./engine')return engine;
  if(n==='./continuity')return continuity;
  if(n==='./push-events'||n==='./push-delivery')return require('../functions/'+n.slice(2));
  if(n==='node:crypto')return require(n);
  throw Error('Unexpected module '+n);
 },mod.exports,Clock,Buffer);
 const state=()=>JSON.parse(docs.get(roomKey).json);
 const call=(uid,op,extra={},provider='password')=>mod.exports.room({auth:uid?{uid,token:{firebase:{sign_in_provider:provider}}}:null,data:{op,code,rev:state().rev,matchNo:state().matchNo,ageConfirmed:true,...extra}});
 const change=fn=>{const x=state();fn(x);docs.set(roomKey,{...docs.get(roomKey),json:JSON.stringify(x)});};
 return {call,state,docs,change,advance:ms=>{now+=ms;}};
}
const reject=async(fn,code)=>assert.rejects(fn,e=>e.code===code);
test('Room: pause personnelle conserve identité, cartes et billes; vues privées',async()=>{
 const f=fixture(),before=f.state();
 const v=await f.call('u1','relayPause');
 assert.equal(v.seats[1].relay,'personal');assert.equal(v.seats[1].kind,'bot');assert.deepEqual(v.game.humans,[]);
 assert.deepEqual(f.state().game.b,before.game.b);assert.deepEqual(f.state().game.hands,before.game.hands);
 assert.equal(f.state().seats[1].uid,'u1');assert.equal(f.state().statMixed,true);
 const other=JSON.parse(f.docs.get(roomKey+'/views/u0').json);
 assert.ok(other.game.hands[1].every(c=>c.r==='?'));assert.equal(other.seats[1].uid,undefined);
 assert.equal(JSON.stringify(other.continuity).includes('u1'),false);
});
test('Room: seul le propriétaire reprend son siège; jeu humain bloqué pendant le relais',async()=>{
 const f=fixture();await f.call('u1','relayPause');
 await reject(()=>f.call('u1','play',{ci:0,ai:0}),'permission-denied');
 await reject(()=>f.call('u0','relayResume',{targetSeat:1}),'failed-precondition');
 const v=await f.call('u1','relayResume');assert.deepEqual(v.game.humans,[1]);assert.equal(v.seats[1].relay,null);
 await reject(()=>f.call('u0','bot'),'failed-precondition');
});
test('Room: IA peut jouer un tour; reprise périmée ne joue pas deux fois',async()=>{
 const f=fixture();await f.call('u1','relayPause');const old=f.state().rev;
 await f.call('u0','bot');assert.equal(f.state().game.lastMove.seq,1);
 await reject(()=>f.call('u1','relayResume',{rev:old}),'aborted');
 await f.call('u1','relayResume');assert.equal(f.state().game.lastMove.seq,1);assert.equal(f.state().seats[1].uid,'u1');
});
test('Room: présence ne change ni révision, ni vues, ni plateau',async()=>{
 const f=fixture();const b=f.state();f.advance(20000);const pulse=await f.call('u0','roomPulse');
 assert.equal(pulse.rev,b.rev);assert.equal(f.state().rev,b.rev);assert.deepEqual(f.state().game,b.game);assert.equal(f.docs.has(roomKey+'/views/u0'),false);
 assert.equal(f.state().continuity.seen[0].at,1020000);
});
test('Room: vote après délai seulement et majorité requise; retour autorisé',async()=>{
 const f=fixture();await reject(()=>f.call('u0','relayVote',{proposalId:'fake',approve:true}),'failed-precondition');
 f.advance(61000);for(const u of ['u0','u2','u3'])await f.call(u,'roomPulse');
 const v=await f.call('u0','roomPulse'),p=v.continuity.proposal;
 assert.equal(p.target,1);assert.equal(p.required,2);assert.equal(p.reason,'disconnected');
 await f.call('u0','relayVote',{proposalId:p.id,approve:true});assert.equal(f.state().seats[1].relay,undefined);
 await f.call('u2','relayVote',{proposalId:p.id,approve:true});assert.equal(f.state().seats[1].relay.reason,'disconnected');
 assert.equal(f.state().seats[1].uid,'u1');await f.call('u1','relayResume');
 assert.equal(f.state().seats[1].relay,undefined);
});
test('Room: abandon hôte transfère son rôle; pas de bot avant vote',async()=>{
 const f=fixture();const before=f.state().game.b;const out=await f.call('u0','continuityLeave');
 assert.equal(out.left,true);assert.equal(f.state().host,'u1');assert.equal(f.state().seats[0].kind,'vacant');
 assert.equal(f.docs.get('playerStats/u0/games/online-'+code).outcome,'abandoned');
 await reject(()=>f.call('u0','get'),'permission-denied');
 const p=(await f.call('u1','roomPulse')).continuity.proposal;assert.equal(p.target,0);
 await f.call('u1','relayVote',{proposalId:p.id,approve:true});assert.equal(f.state().seats[0].kind,'vacant');
 await f.call('u2','relayVote',{proposalId:p.id,approve:true});assert.equal(f.state().seats[0].kind,'bot');
 assert.equal(f.state().seats[0].replacement,true);assert.deepEqual(f.state().game.b,before);
});
test('Room: compte externe, requête non authentifiée, version périmée et ancien abandon rejetés',async()=>{
 const f=fixture();const b=f.state();
 await reject(()=>f.call(null,'relayPause'),'unauthenticated');
 for(const op of ['roomPulse','relayPause','relayResume','relayVote','continuityLeave'])await reject(()=>f.call('outsider',op),'permission-denied');
 await reject(()=>f.call('u1','relayPause',{matchNo:99}),'aborted');
 await reject(()=>f.call('u1','leave'),'failed-precondition');assert.deepEqual(f.state(),b);
});
test('Room: abandon du dernier humain ferme la partie',async()=>{
 const f=fixture(1);await f.call('u0','continuityLeave');assert.equal(f.state().closed.completed,false);assert.equal(f.state().host,null);
});
test('Room: relais refusé dans une partie terminée',async()=>{
 const f=fixture();f.change(r=>r.game.win=0);await reject(()=>f.call('u1','relayPause'),'failed-precondition');
});

test('Account lock: ordinary profile updates preserve existing friend code',async()=>{
 const f=fixture();f.docs.set('profiles/u0',{nickname:'Ancien',avatar:'moon',friendCode:'ABCDEFGHJKLM'});
 const result=await f.call('u0','profileSave',{nickname:'Nouveau',avatar:'star'});
 assert.deepEqual(result.profile,{nickname:'Nouveau',avatar:'star'});
 assert.equal(f.docs.get('profiles/u0').friendCode,'ABCDEFGHJKLM');
});
test('Account lock: profile updates cannot recreate or alter a locked profile',async()=>{
 const f=fixture(),key='profiles/u0';
 f.docs.set('accountDeletionLocks/u0',{state:'requested'});
 await reject(()=>f.call('u0','profileSave',{nickname:'Nouveau',avatar:'star'}),'failed-precondition');
 assert.equal(f.docs.has(key),false);
 f.docs.set(key,{nickname:'Ancien',avatar:'moon'});const before=structuredClone(f.docs.get(key));
 await reject(()=>f.call('u0','profileSave',{nickname:'Nouveau',avatar:'star'}),'failed-precondition');
 assert.deepEqual(f.docs.get(key),before);
 const result=await f.call('u1','profileSave',{nickname:'Autre',avatar:'star'});
 assert.equal(result.profile.nickname,'Autre');
});
function localResult(){
 const metrics=Object.fromEntries(['turns','moves','discards','skipped','captures','enemyCaptures','allyCaptures','selfCaptures','lost','home','partnerHome','partnerExits','helpReceived','swaps','center','splits','skipGiven','helpTurns','maxCapture','turnMs'].map(k=>[k,0]));
 Object.assign(metrics,{ownHomeAt:null,allOutAt:null,byVictim:[0,0,0,0],lostTo:[0,0,0,0]});
 return {id:'a'.repeat(32),mode:'solo',outcome:'win',seat:0,at:1000000,totalTurns:0,elapsedMs:100,metrics,difficulty:'normal'};
}
test('Account lock: legitimate local statistics sync remains idempotent',async()=>{
 const f=fixture(),result=localResult(),key='playerStats/u0/games/local-'+result.id;
 assert.deepEqual(await f.call('u0','statsSync',{ownerUid:'u0',result}),{ok:true,id:result.id});
 const saved=structuredClone(f.docs.get(key));
 assert.equal(saved.verified,false);
 await f.call('u0','statsSync',{ownerUid:'u0',result:{...result,outcome:'loss'}});
 assert.deepEqual(f.docs.get(key),saved);
});
test('Account lock: local statistics sync cannot recreate data after lock',async()=>{
 const f=fixture(),result=localResult(),key='playerStats/u0/games/local-'+result.id;
 f.docs.set('accountDeletionLocks/u0',{state:'processing'});
 await reject(()=>f.call('u0','statsSync',{ownerUid:'u0',result}),'failed-precondition');
 assert.equal(f.docs.has(key),false);
 await reject(()=>f.call('u1','statsSync',{ownerUid:'u0',result}),'permission-denied');
 assert.equal(f.docs.has(key),false);
 await f.call('u1','statsSync',{ownerUid:'u1',result});
 assert.equal(f.docs.has('playerStats/u1/games/local-'+result.id),true);
});

const socialCodes=['ABCDEFGHJKLM','NPQRSTUVWXYZ'];
function socialFixture({friends=false,lobby=false}={}){
 const f=fixture();
 for(let p=0;p<2;p++){
  f.docs.set('profiles/u'+p,{nickname:'Player '+p,avatar:'star',friendCode:socialCodes[p]});
  f.docs.set('friendCodes/'+socialCodes[p],{uid:'u'+p});
  if(friends)f.docs.set('social/u'+p,{edges:[{uid:'u'+(1-p),code:socialCodes[1-p],state:'friend'}],invites:[]});
 }
 if(lobby)f.change(r=>{r.game=null;r.seats[1]={kind:'guest',uid:null,name:''};r.seats[2]={kind:'bot',uid:null,name:'IA'};r.seats[3]={kind:'bot',uid:null,name:'IA'};});
 return f;
}
test('Account lock: ordinary friend request and acceptance preserve reciprocal edges',async()=>{
 const f=socialFixture();
 await f.call('u0','friendRequest',{friendCode:socialCodes[1]});
 assert.equal(f.docs.get('social/u0').edges[0].state,'outgoing');
 assert.equal(f.docs.get('social/u1').edges[0].state,'incoming');
 await f.call('u1','friendAccept',{friendCode:socialCodes[0]});
 assert.equal(f.docs.get('social/u0').edges[0].state,'friend');
 assert.equal(f.docs.get('social/u1').edges[0].state,'friend');
});
test('Account lock: locked account cannot generate a new friend code or presence record',async()=>{
 const f=socialFixture();f.docs.set('profiles/u0',{nickname:'Player 0',avatar:'star'});
 f.docs.delete('friendCodes/'+socialCodes[0]);f.docs.set('accountDeletionLocks/u0',{state:'requested'});
 const before=Array.from(f.docs.entries());
 await reject(()=>f.call('u0','presence'),'failed-precondition');
 assert.deepEqual(Array.from(f.docs.entries()),before);
});
test('Account lock: presence succeeds for an unlocked account and fails once locked',async()=>{
 const f=socialFixture();
 await f.call('u0','presence');
 assert.equal(f.docs.get('presence/u0').playing,true);
 f.docs.delete('presence/u0');f.docs.set('accountDeletionLocks/u0',{state:'requested'});
 await reject(()=>f.call('u0','presence'),'failed-precondition');
 assert.equal(f.docs.has('presence/u0'),false);
});
test('Account lock: locked recipient cannot receive friend requests or social blocks',async()=>{
 const f=socialFixture();f.docs.set('accountDeletionLocks/u1',{state:'processing'});
 const before=Array.from(f.docs.entries());
 for(const op of ['friendRequest','friendBlock'])await reject(()=>f.call('u0',op,{friendCode:socialCodes[1]}),'failed-precondition');
 assert.deepEqual(Array.from(f.docs.entries()),before);
});
test('Account lock: ordinary invitation works but locked recipient cannot receive one',async()=>{
 const f=socialFixture({friends:true,lobby:true});
 await f.call('u0','friendInvite',{friendCode:socialCodes[1],seat:1});
 assert.equal(f.docs.get('social/u1').invites.length,1);
 assert.equal(f.docs.get('social/u1').invites[0].from,'u0');
 f.docs.set('social/u1',{...f.docs.get('social/u1'),invites:[]});
 f.docs.set('accountDeletionLocks/u1',{state:'requested'});
 await reject(()=>f.call('u0','friendInvite',{friendCode:socialCodes[1],seat:1}),'failed-precondition');
 assert.deepEqual(f.docs.get('social/u1').invites,[]);
});
test('Account lock: invitation dismissal works normally but cannot recreate locked social document',async()=>{
 const f=socialFixture();
 f.docs.set('social/u0',{edges:[],invites:[{id:'fixture-invite',from:'u1',expires:2000000}]});
 await f.call('u0','inviteDismiss',{id:'fixture-invite'});
 assert.deepEqual(f.docs.get('social/u0').invites,[]);
 f.docs.delete('social/u0');f.docs.set('accountDeletionLocks/u0',{state:'requested'});
 await reject(()=>f.call('u0','inviteDismiss',{id:'fixture-invite'}),'failed-precondition');
 assert.equal(f.docs.has('social/u0'),false);
});
test('Account lock: stale friend code cannot link to a different profile',async()=>{
 const f=socialFixture();
 f.docs.set('profiles/u1',{nickname:'Player 1',avatar:'star',friendCode:'ZZZZZZZZZZZZ'});
 await reject(()=>f.call('u0','friendRequest',{friendCode:socialCodes[1]}),'not-found');
 assert.equal(f.docs.has('social/u0'),false);assert.equal(f.docs.has('social/u1'),false);
});

test('Account lock: room creation is blocked for locked identity',async()=>{
 const f=fixture();f.docs.set('accountDeletionLocks/u0',{state:'requested'});
 const before=Array.from(f.docs.entries());
 const setup={kinds:['host','guest','bot','bot'],name:'Fixture'};
 await reject(()=>f.call('u0','create',setup),'failed-precondition');
 assert.deepEqual(Array.from(f.docs.entries()),before);
 const created=await f.call('u1','create',setup);
 assert.equal(created.host,true);assert.equal(created.seats[0].me,true);
});
test('Account lock: locked participant and other players cannot rewrite affected room',async()=>{
 const f=fixture();f.docs.set('accountDeletionLocks/u1',{state:'processing'});
 const before=Array.from(f.docs.entries());
 for(const [who,op,extra] of [
  ['u1','roomPulse',{}],['u1','relayPause',{}],['u0','roomPulse',{}],
  ['u0','chat',{reaction:'hello'}],['u0','ping',{x:10,y:10}],
  ['u0','close',{}],['u0','continuityLeave',{}],['u1','transfer',{}],
  ['u1','play',{ci:0,ai:0}],['u0','bot',{}]
 ])await reject(()=>f.call(who,op,extra),'failed-precondition');
 assert.deepEqual(Array.from(f.docs.entries()),before);
 const view=await f.call('u0','get');assert.equal(view.seat,0);
});
test('Account lock: room join checks both incoming identity and current occupants',async()=>{
 const f=socialFixture({lobby:true});
 f.change(r=>{r.statSeats=[];delete r.continuity;r.rematchVotes=[];});
 const before=f.state();
 f.docs.set('accountDeletionLocks/u1',{});
 await reject(()=>f.call('u1','join',{seat:1,name:'Fixture'}),'failed-precondition');
 f.docs.delete('accountDeletionLocks/u1');
 f.docs.set('accountDeletionLocks/u0',{state:'requested'});
 await reject(()=>f.call('u1','join',{seat:1,name:'Fixture'}),'failed-precondition');
 assert.deepEqual(f.state(),before);
 f.docs.delete('accountDeletionLocks/u0');
 const joined=await f.call('u1','join',{seat:1,name:'Fixture'});
 assert.equal(joined.seat,1);
});
test('Account lock: transfer claim checks departing and incoming account identities',async()=>{
 const f=fixture();const {token}=await f.call('u1','transfer');
 const before=Array.from(f.docs.entries());
 f.docs.set('accountDeletionLocks/u1',{state:'requested'});
 await reject(()=>f.call('new-fixture','claim',{token}),'failed-precondition');
 f.docs.delete('accountDeletionLocks/u1');
 f.docs.set('accountDeletionLocks/new-fixture',{state:'requested'});
 await reject(()=>f.call('new-fixture','claim',{token}),'failed-precondition');
 f.docs.delete('accountDeletionLocks/new-fixture');
 assert.deepEqual(Array.from(f.docs.entries()),before);
 const claimed=await f.call('new-fixture','claim',{token});
 assert.equal(claimed.seat,1);assert.equal(f.state().seats[1].uid,'new-fixture');
});
test('Account lock: historical structured reference also prevents a room rewrite',async()=>{
 const f=fixture();f.change(r=>{r.statSeats[2]={uid:'former-fixture'};});
 f.docs.set('accountDeletionLocks/former-fixture',{state:'requested'});
 const before=Array.from(f.docs.entries());
 await reject(()=>f.call('u0','roomPulse'),'failed-precondition');
 assert.deepEqual(Array.from(f.docs.entries()),before);
});
test('Account lock: unlocked players resume after the locked seat is detached',async()=>{
 const f=fixture();f.docs.set('accountDeletionLocks/u1',{state:'processing'});
 await reject(()=>f.call('u0','roomPulse'),'failed-precondition');
 const {detachAccountFromRoom}=require('../functions/account-room-detach');
 f.change(r=>Object.assign(r,detachAccountFromRoom(r,'u1',1000000).room));
 const pulse=await f.call('u0','roomPulse'),p=pulse.continuity.proposal;
 assert.equal(p.target,1);assert.equal(p.reason,'departed');assert.equal(p.required,2);
 await f.call('u0','relayVote',{proposalId:p.id,approve:true});
 await f.call('u2','relayVote',{proposalId:p.id,approve:true});
 assert.equal(f.state().seats[1].kind,'bot');
 assert.equal(f.docs.has(roomKey+'/views/u1'),false);
 assert.equal(f.docs.has('playerStats/u1/games/online-'+code),false);
});
test('Account lock: room reports and blocks check reporter and target',async()=>{
 const f=fixture(),targetRef=(await f.call('u0','get')).seats[1].ref;
 const args={targetSeat:1,targetRef,reason:'spam'};
 for(const uid of ['u0','u1']){
  const key='accountDeletionLocks/'+uid;f.docs.set(key,{state:'requested'});
  const before=Array.from(f.docs.entries());
  for(const op of ['roomReport','roomBlock'])await reject(()=>f.call('u0',op,args),'failed-precondition');
  assert.deepEqual(Array.from(f.docs.entries()),before);f.docs.delete(key);
 }
 assert.equal((await f.call('u0','roomReport',args)).ok,true);
 assert.equal((await f.call('u0','roomBlock',args)).ok,true);
 assert.equal(f.docs.get('playerBlocks/u0').entries[0].uid,'u1');
});
test('Account lock: locked block owner cannot rewrite personal blocks',async()=>{
 const f=fixture(),id=require('node:crypto').createHash('sha256').update('u1').digest('hex');
 const key='playerBlocks/u0';f.docs.set(key,{entries:[{uid:'u1',name:'Fixture',at:1}]});
 f.docs.set('accountDeletionLocks/u0',{state:'requested'});
 const before=structuredClone(f.docs.get(key));
 await reject(()=>f.call('u0','safetyUnblock',{id}),'failed-precondition');
 assert.deepEqual(f.docs.get(key),before);
 f.docs.delete('accountDeletionLocks/u0');
 await f.call('u0','safetyUnblock',{id});assert.deepEqual(f.docs.get(key).entries,[]);
});

test('Account lock: all ordinary reads are denied for a locked caller',async()=>{
 const f=fixture();
 f.docs.set('profiles/u0',{nickname:'Fixture',avatar:'star'});
 const normal=await f.call('u0','profileGet');assert.equal(normal.profile.nickname,'Fixture');
 for(const state of [{state:'requested'},{state:'processing'},{state:'review'},{state:'completed'},{}]){
  f.docs.set('accountDeletionLocks/u0',state);
  const before=structuredClone([...f.docs]);
  for(const op of ['get','list','notifications','profileGet','statsGet','socialList','safetyList','moderationList'])
   await reject(()=>f.call('u0',op),'failed-precondition');
  assert.deepEqual([...f.docs],before);
 }
});
test('Account lock: guest sessions are blocked too, not only permanent accounts',async()=>{
 const f=fixture();const before=await f.call('u1','get',{},'anonymous');
 assert.equal(before.seat,1);
 f.docs.set('accountDeletionLocks/u1',{state:'requested'});
 for(const op of ['get','roomPulse','list','notifications'])
  await reject(()=>f.call('u1',op,{},'anonymous'),'failed-precondition');
});
test('Account lock: unrelated caller retains ordinary read access',async()=>{
 const f=fixture();
 f.docs.set('accountDeletionLocks/u0',{state:'processing'});
 f.docs.set('profiles/u2',{nickname:'Other',avatar:'star'});
 assert.equal((await f.call('u2','get')).seat,2);
 assert.equal((await f.call('u2','profileGet')).profile.nickname,'Other');
 await reject(()=>f.call('u0','get'),'failed-precondition');
});
test('Account lock: unauthenticated caller remains rejected',async()=>{
 const f=fixture();await reject(()=>f.call(null,'get'),'unauthenticated');
});

test('Online age declaration: missing or nonboolean confirmation denies ordinary callable access',async()=>{
 const f=fixture();
 for(const provider of ['password','anonymous']){
  for(const ageConfirmed of [undefined,false,'true',1,null]){
   await reject(()=>f.call('u1','get',{ageConfirmed},provider),'failed-precondition');
  }
 }
 assert.equal((await f.call('u1','get',{},'anonymous')).seat,1);
});

test('Push registration: permanent, private, bounded by account lock',async()=>{
 const f=fixture();f.docs.set('profiles/u0',{nickname:'Joueur',avatar:'moon'});
 const binding='a'.repeat(32),token='b'.repeat(40);
 await f.call('u0','pushRegister',{binding,token,kinds:['turn']});
 assert.equal(f.docs.get('profiles/u0').pushDevices.length,1);
 assert.equal((await f.call('u0','profileGet')).profile.pushDevices,undefined);
 await f.call('u0','pushRemove',{binding});assert.deepEqual(f.docs.get('profiles/u0').pushDevices,[]);
 await reject(()=>f.call('u0','pushRegister',{binding,token,kinds:['unknown']}),'invalid-argument');
 f.docs.set('accountDeletionLocks/u0',{state:'requested'});
 await reject(()=>f.call('u0','pushRegister',{binding,token,kinds:['turn']}),'failed-precondition');
});
