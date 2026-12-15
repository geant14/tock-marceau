'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {roomEvents,invitationEvents,notificationText}=require('../functions/push-events');
const h=(uid,kind='guest',permanent=true)=>({uid,kind,permanent});
const bot={kind:'bot',uid:null},empty={kind:'guest',uid:null};
const room=(extra={})=>({code:'ABCDEFGH',rev:1,host:'a',matchNo:1,seats:[h('a','host'),h('b'),bot,bot],game:null,...extra});
const game=(turn,seq=1,win=null)=>({turn,win,lastMove:{seq}});
const next=(r,extra={})=>({...r,rev:r.rev+1,...extra});
const pairs=e=>e.map(x=>[x.kind,x.uid]);
test('Push: last guest alerts host once; earlier join alerts host',()=>{
 const a=room({seats:[h('a','host'),empty,empty,bot]});
 const b=next(a,{seats:[h('a','host'),h('b'),empty,bot]});
 const c=next(b,{seats:[h('a','host'),h('b'),h('c'),bot]});
 assert.deepEqual(pairs(roomEvents(a,b)),[['joined','a']]);
 assert.deepEqual(pairs(roomEvents(b,c)),[['ready','a']]);
});
test('Push: start and changed turn target only the controlling human',()=>{
 const a=room(),b=next(a,{game:game(0,0)}),c=next(b,{game:game(1)});
 assert.deepEqual(pairs(roomEvents(a,b)),[['turn','a']]);
 assert.deepEqual(pairs(roomEvents(b,c)),[['turn','b']]);
 assert.deepEqual(roomEvents(c,next(c,{game:game(2,2)})),[]);
});
test('Push: no duplicate for presence, chat, unchanged turn or invalid revision',()=>{
 const a=room({game:game(0)});
 assert.deepEqual(roomEvents(a,next(a,{chat:[] })),[]);
 assert.deepEqual(roomEvents(a,{...a,game:game(1)}),[]);
 assert.deepEqual(roomEvents(a,null),[]);
});
test('Push: next turn of same seat and new match are distinct events',()=>{
 const a=room({game:game(0)}),b=next(a,{game:game(0,2)});
 assert.deepEqual(pairs(roomEvents(a,b)),[['turn','a']]);
 const f=next(b,{game:game(0,3,0)}),n=next(f,{matchNo:2,game:game(0,0)});
 assert.deepEqual(pairs(roomEvents(f,n)),[['turn','a']]);
 assert.notEqual(roomEvents(a,b)[0].key,roomEvents(f,n)[0].key);
});
test('Push: relay and anonymous seats do not receive turn alerts; resume does',()=>{
 const a=room({game:game(0)}),b=next(a,{seats:[{...a.seats[0],relay:{}},...a.seats.slice(1)]});
 assert.deepEqual(roomEvents(a,b),[]);
 assert.deepEqual(pairs(roomEvents(b,next(b,{seats:a.seats}))),[['turn','a']]);
 const c=room({seats:[h('a','host',false),h('b'),bot,bot]});
 assert.deepEqual(roomEvents(c,next(c,{game:game(0)})),[]);
});
test('Push: voluntary departure alerts remaining human; finished only once',()=>{
 const a=room({game:game(1)}),b=next(a,{seats:[a.seats[0],{kind:'vacant',uid:null},bot,bot]});
 assert.deepEqual(pairs(roomEvents(a,b)),[['abandoned','a']]);
 const f=next(a,{game:game(1,2,0)});
 assert.deepEqual(pairs(roomEvents(a,f)),[['finished','a'],['finished','b']]);
 assert.deepEqual(roomEvents(f,next(f)),[]);
});
test('Push: invitations new and unexpired only, with stable keys',()=>{
 const old={id:'old',expires:1000},fresh={id:'fresh',expires:1000},expired={id:'expired',expires:1};
 const e=invitationEvents('a',[old],[old,fresh,fresh,expired],10);
 assert.deepEqual(pairs(e),[['invite','a']]);assert.equal(e[0].key,invitationEvents('a',[],[fresh],10)[0].key);
});
test('Push: lock-screen content is generic and unknown events rejected',()=>{
 for(const k of ['turn','invite','ready','joined','abandoned','finished'])assert.deepEqual(Object.keys(notificationText(k)),['title','body']);
 assert.equal(notificationText('unknown'),null);
});
