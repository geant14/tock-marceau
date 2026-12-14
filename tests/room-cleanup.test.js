'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {cleanupLobbies}=require('../functions/room-cleanup');
const N=1800000000000,D=86400000;
const row=(game=null,age=3,extra={})=>({updatedAt:new Date(N-age*D),json:JSON.stringify({seats:[{kind:'host',uid:'a'},{kind:'guest'},{kind:'bot'},{kind:'bot'}],game,...extra})});
function fixture(rows,{fresh={},viewCounts={}}={}){
 const deletes=[],reads=[],transactions=[];
 const docs=rows.map((data,i)=>{
  const ref={path:'rooms/r'+i,collection(name){assert.equal(name,'views');return {limit:n=>({room:i,n})};}};
  return {ref,data:()=>data,i};
 });
 const query=(offset=0,size=100)=>({
  orderBy(field){assert.equal(field,'document-id');return query(offset,size);},
  startAfter(doc){return query(doc.i+1,size);},
  limit(n){return query(offset,n);},
  async get(){reads.push({offset,size});return {docs:docs.slice(offset,offset+size)};}
 });
 const db={collection(name){assert.equal(name,'rooms');return query();},async runTransaction(fn){
  const staged=[];let wrote=false;
  transactions.push(true);
  const tx={async get(ref){
   assert.equal(wrote,false,'all reads must precede writes');
   if(ref.path){const i=Number(ref.path.slice(7));const data=Object.hasOwn(fresh,i)?fresh[i]:rows[i];return {exists:!!data,data:()=>data};}
   assert.equal(ref.n,21);
   return {docs:Array.from({length:Math.min(ref.n,viewCounts[ref.room]??2)},(_,i)=>({ref:{path:'rooms/r'+ref.room+'/views/v'+i}}))};
  },delete(ref){wrote=true;staged.push(ref.path);}};
  const result=await fn(tx);deletes.push(...staged);return result;
 }};
 return {db,deletes,reads,transactions};
}
const run=(f,apply=false)=>cleanupLobbies(f.db,'document-id',{apply,clock:()=>N});
test('default dry run never opens a transaction or deletes',async()=>{
 const f=fixture([row(),row({win:null}),row(null,1)]);
 const r=await cleanupLobbies(f.db,'document-id',{clock:()=>N});
 assert.equal(r.mode,'dry-run');assert.equal(r.candidates,1);assert.equal(r.deleted,0);
 assert.equal(r.complete,true);assert.deepEqual(f.transactions,[]);assert.deepEqual(f.deletes,[]);
});
test('apply deletes only expired never-started lobbies and their views',async()=>{
 const f=fixture([row(),row({win:null},40),row({win:0},40),row(null,40,{closed:{at:N-40*D}}),row(null,1)]);
 const r=await run(f,true);
 assert.equal(r.candidates,1);assert.equal(r.deleted,1);
 assert.deepEqual(f.deletes,['rooms/r0/views/v0','rooms/r0/views/v1','rooms/r0']);
});
test('rooms started or refreshed between scan and transaction are retained',async()=>{
 const f=fixture([row(),row(),row()],{fresh:{0:row({win:null}),1:row(null,0),2:null}});
 const r=await run(f,true);
 assert.equal(r.candidates,3);assert.equal(r.deleted,0);assert.equal(r.skipped,3);assert.deepEqual(f.deletes,[]);
});
test('new transfer protection prevents deletion after scan',async()=>{
 const f=fixture([row()],{fresh:{0:row(null,3,{seats:[{kind:'host',uid:'a',transfer:{expires:N+1000}},{kind:'guest'},{kind:'bot'},{kind:'bot'}]})}});
 const r=await run(f,true);assert.equal(r.skipped,1);assert.deepEqual(f.deletes,[]);
});
test('anomalous view count prevents any deletion',async()=>{
 const f=fixture([row()],{viewCounts:{0:21}});
 const r=await run(f,true);assert.equal(r.skipped,1);assert.deepEqual(f.deletes,[]);
});
test('maximum ten rooms deleted per execution',async()=>{
 const f=fixture(Array.from({length:12},()=>row()));
 const r=await run(f,true);assert.equal(r.candidates,12);assert.equal(r.deleted,10);
 assert.equal(f.transactions.length,10);assert.equal(f.deletes.length,30);
});
test('partial inventory prevents every deletion',async()=>{
 const f=fixture(Array.from({length:501},()=>row()));
 const r=await run(f,true);assert.equal(r.scanned,500);assert.equal(r.complete,false);
 assert.equal(r.deleted,0);assert.deepEqual(f.transactions,[]);assert.deepEqual(f.reads.at(-1),{offset:500,size:1});
});
test('malformed data never becomes a deletion candidate',async()=>{
 const f=fixture([{json:'bad'},row(null,3,{seats:[]}),row(null,-1)]);
 const r=await run(f,true);assert.equal(r.candidates,0);assert.deepEqual(f.deletes,[]);
});
