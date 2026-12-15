'use strict';
const {createHash}=require('node:crypto');
const {notificationText}=require('./push-events');
const KINDS=['turn','invite','ready','joined','abandoned','finished'];
const MAX_AGE=30*86400000, MAX_DEVICES=4;
const bindingOk=x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x);
const tokenOk=x=>typeof x==='string'&&x.length>=20&&x.length<=2048&&/^[A-Za-z0-9_:\-]+$/.test(x);
const kindsOk=x=>Array.isArray(x)&&x.length>0&&x.length<=6&&new Set(x).size===x.length&&x.every(k=>KINDS.includes(k));
function devices(p,now){return Array.isArray(p?.pushDevices)?p.pushDevices.filter(x=>x&&bindingOk(x.binding)&&tokenOk(x.token)&&kindsOk(x.kinds)&&Number.isSafeInteger(x.expires)&&x.expires>now&&x.expires<=now+MAX_AGE).slice(0,MAX_DEVICES):[];}
function changeDevices(p,d,now){
 if(!bindingOk(d.binding))throw Error('Appareil invalide');
 const old=devices(p,now);
 if(d.op==='pushRemove')return old.filter(x=>x.binding!==d.binding);
 if(d.op!=='pushRegister'||!tokenOk(d.token)||!kindsOk(d.kinds))throw Error('Préférences invalides');
 return [{binding:d.binding,token:d.token,kinds:d.kinds.slice(),expires:now+MAX_AGE},...old.filter(x=>x.binding!==d.binding&&x.token!==d.token)].slice(0,MAX_DEVICES);
}
function messages(e,p,now){
 if((e.kind!=='test'&&!notificationText(e.kind))||typeof e.key!=='string'||e.key.length>512)return [];
 const tag=createHash('sha256').update(e.key).digest('hex');
 return devices(p,now).filter(x=>e.kind==='test'?x.binding===e.binding:x.kinds.includes(e.kind)).map(x=>({token:x.token,data:{kind:e.kind,binding:x.binding,tag},webpush:{headers:{TTL:e.kind==='turn'?'60':'300'}}}));
}
async function deliver(events,{db,send,now=Date.now()}){
 const unique=new Map(events.slice(0,12).map(e=>[e.key,e]));
 const outcomes=await Promise.allSettled([...unique.values()].map(async e=>{
  if(typeof e.uid!=='string'||!e.uid.length||e.uid.length>128||e.uid.includes('/'))return 0;
  const [lock,p]=await Promise.all([db.collection('accountDeletionLocks').doc(e.uid).get(),db.collection('profiles').doc(e.uid).get()]);
  if(lock.exists||!p.exists)return 0;
  const results=await Promise.allSettled(messages(e,p.data(),now).map(m=>send(m)));
  return results.filter(r=>r.status==='fulfilled').length;
 }));
 return outcomes.reduce((n,r)=>n+(r.status==='fulfilled'?r.value:0),0);
}
module.exports={changeDevices,messages,deliver,KINDS,MAX_AGE,bindingOk};
