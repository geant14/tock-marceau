'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {changeDevices,messages,deliver,MAX_AGE}=require('../functions/push-delivery');
const now=1000000;
const add=(i=0,kinds=['turn'])=>({op:'pushRegister',binding:i.toString(16).padStart(32,'0'),token:String(i).repeat(40),kinds});
test('Push delivery: bounded devices, renewal, revoke, invalid input',()=>{
 let p={};for(let i=0;i<6;i++)p={pushDevices:changeDevices(p,add(i),now)};
 assert.equal(p.pushDevices.length,4);assert.equal(p.pushDevices[0].expires,now+MAX_AGE);
 p.pushDevices=changeDevices(p,add(5,['invite']),now+1);
 assert.equal(p.pushDevices.length,4);assert.deepEqual(p.pushDevices[0].kinds,['invite']);
 assert.equal(changeDevices(p,{op:'pushRemove',binding:add(5).binding},now+1).length,3);
 for(const d of [{...add(),token:'x'},{...add(),kinds:['turn','turn']},{...add(),binding:'x'}])assert.throws(()=>changeDevices(p,d,now));
});
test('Push delivery: categories, expiry, test targets one device and no private data',()=>{
 const p={pushDevices:changeDevices({pushDevices:changeDevices({},add(1),now)},add(2,['invite']),now)};
 const e={kind:'turn',uid:'u',key:'SECRET:room:uid'};
 const m=messages(e,p,now);assert.equal(m.length,1);assert.equal(m[0].notification,undefined);
 assert.deepEqual(Object.keys(m[0].data),['kind','binding','tag']);assert.ok(!JSON.stringify(m).includes('SECRET'));
 assert.equal(messages({...e,kind:'test',binding:add(2).binding},p,now).length,1);
 assert.deepEqual(messages({...e,kind:'test',binding:'a'.repeat(32)},p,now),[]);
 assert.deepEqual(messages(e,p,now+MAX_AGE),[]);
});
test('Push delivery: locked and missing accounts skipped; failures isolated; duplicate keys deduped',async()=>{
 const p={pushDevices:changeDevices({},add(1),now)},calls=[];
 const db={collection:c=>({doc:uid=>({get:async()=>c==='accountDeletionLocks'?{exists:uid==='locked'}:{exists:uid!=='missing',data:()=>p}})})};
 const e={kind:'turn',uid:'u',key:'one'};
 const n=await deliver([e,e,{...e,key:'two',uid:'locked'},{...e,key:'three',uid:'missing'}],{db,now,send:async m=>{calls.push(m);throw Error('FCM unavailable');}});
 assert.equal(calls.length,1);assert.equal(n,0);
});
