import {readFileSync} from 'node:fs';
import {test,before,beforeEach,after} from 'node:test';
import assert from 'node:assert/strict';
import {initializeTestEnvironment,assertFails,assertSucceeds} from '@firebase/rules-unit-testing';
import {doc,collection,getDocFromServer,getDocsFromServer,setDoc,deleteDoc,updateDoc} from 'firebase/firestore';

// Never fall back to a live project or a remote emulator.
const PROJECT='demo-tock-account-rules';
const endpoint=process.env.FIRESTORE_EMULATOR_HOST;
if(!/^127\.0\.0\.1:[0-9]{1,5}$/.test(endpoint||''))throw Error('Local Firestore emulator required');
const port=Number(endpoint.split(':')[1]);
if(port<1||port>65535)throw Error('Invalid emulator port');
const rules=readFileSync(new URL('../docs/firestore-account-lock.rules',import.meta.url),'utf8');
const A='fixture-alice',B='fixture-bob',ROOT='rooms/ABCDEFGH',VIEW=ROOT+'/views/';
let env;
const client=uid=>env.authenticatedContext(uid).firestore();
const seed=async entries=>env.withSecurityRulesDisabled(async ctx=>{
 const db=ctx.firestore();
 for(const [path,data] of entries)await setDoc(doc(db,path),data);
});
before(async()=>{
 env=await initializeTestEnvironment({projectId:PROJECT,firestore:{host:'127.0.0.1',port,rules}});
});
beforeEach(async()=>{
 await env.clearFirestore();
 await seed([[ROOT,{json:'private-root'}],[VIEW+A,{json:'alice-view'}],[VIEW+B,{json:'bob-view'}],
 ['profiles/'+A,{nickname:'Alice'}],['playerStats/'+A+'/games/game',{outcome:'win'}],
 ['social/'+A,{edges:[]}],['moderationReports/report',{targetUid:A}],['accountPrivacyRequests/'+A,{reference:'fixture-private'}]]);
});
after(async()=>{if(env)await env.cleanup();});

test('Firestore: unlocked account can read its own private view',async()=>{
 const snapshot=await assertSucceeds(getDocFromServer(doc(client(A),VIEW+A)));
 assert.equal(snapshot.data().json,'alice-view');
});
test('Firestore: anonymous authenticated account can read its own view',async()=>{
 const db=env.authenticatedContext(A,{firebase:{sign_in_provider:'anonymous'}}).firestore();
 await assertSucceeds(getDocFromServer(doc(db,VIEW+A)));
});
test('Firestore: unauthenticated clients and other players cannot read private views',async()=>{
 await assertFails(getDocFromServer(doc(env.unauthenticatedContext().firestore(),VIEW+A)));
 await assertFails(getDocFromServer(doc(client(B),VIEW+A)));
});
test('Firestore: any existing lock denies private view reads',async()=>{
 for(const value of [{state:'requested'},{state:'processing'},{state:'review'},{state:'completed'},{}]){
  await seed([['accountDeletionLocks/'+A,value]]);
  await assertFails(getDocFromServer(doc(client(A),VIEW+A)));
  await assertSucceeds(getDocFromServer(doc(client(B),VIEW+B)));
 }
});
test('Firestore: existing client cannot fetch its view from server once lock is created',async()=>{
 const db=client(A),view=doc(db,VIEW+A);
 await assertSucceeds(getDocFromServer(view));
 await seed([['accountDeletionLocks/'+A,{state:'requested'}]]);
 await assertFails(getDocFromServer(view));
});
test('Firestore: listing private views is denied even when unlocked',async()=>{
 await assertFails(getDocsFromServer(collection(client(A),ROOT+'/views')));
});
test('Firestore: direct writes to private views and room roots are denied',async()=>{
 const db=client(A);
 await assertFails(setDoc(doc(db,VIEW+A),{json:'changed'}));
 await assertFails(updateDoc(doc(db,VIEW+A),{json:'changed'}));
 await assertFails(deleteDoc(doc(db,VIEW+A)));
 await assertFails(setDoc(doc(db,ROOT),{json:'changed'}));
});
test('Firestore: client cannot read private roots, profiles, social records or statistics',async()=>{
 const db=client(A);
 for(const path of [ROOT,'profiles/'+A,'social/'+A,'playerStats/'+A+'/games/game','moderationReports/report','accountPrivacyRequests/'+A])
  await assertFails(getDocFromServer(doc(db,path)));
});
test('Firestore: no client can create, inspect, modify or remove deletion locks',async()=>{
 const db=client(A),lock=doc(db,'accountDeletionLocks/'+A);
 await assertFails(setDoc(lock,{state:'requested'}));
 await seed([['accountDeletionLocks/'+A,{state:'requested'}]]);
 await assertFails(getDocFromServer(lock));
 await assertFails(updateDoc(lock,{state:'completed'}));
 await assertFails(deleteDoc(lock));
 await assertFails(getDocFromServer(doc(client(B),'accountDeletionLocks/'+A)));
 await assertFails(getDocsFromServer(collection(db,'accountDeletionLocks')));
});
