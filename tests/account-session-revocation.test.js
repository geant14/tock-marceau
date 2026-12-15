'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {revokeAccountSessions}=require('../functions/account-session-revocation');
const NOW=1800000000000,UID='fixture-owner',TOKEN='a'.repeat(32);
const args={uid:UID,workerToken:TOKEN};
function fixture(options={}){
 let now=NOW;
 let state={state:'processing',workerToken:TOKEN,leaseUntilMs:NOW+120000,requestedAt:new Date(NOW-1000),...options.state};
 let user={uid:UID,disabled:false,metadata:{creationTime:new Date(NOW-86400000).toUTCString()},tokensValidAfterTime:new Date(NOW-86400000).toUTCString(),...options.user};
 const calls=[],writes=[];
 const snapshot=()=>({exists:state!==null,data:()=>state});
 const ref={async get(){calls.push('lock');return snapshot();}};
 const db={collection(name){assert.equal(name,'accountDeletionLocks');return {doc(id){assert.equal(id,UID);return ref;}};},
  async runTransaction(fn){const patches=[];const result=await fn({async get(r){assert.equal(r,ref);return snapshot();},update(r,p){assert.equal(r,ref);patches.push(p);}});
   for(const p of patches){state={...state,...p};writes.push(p);}return result;}};
 const auth={async getUser(id){assert.equal(id,UID);calls.push('getUser');if(options.lookupError)throw Error('Auth unavailable');return structuredClone(user);},
  async updateUser(id,patch){assert.equal(id,UID);assert.deepEqual(patch,{disabled:true});calls.push('disable');user={...user,...patch};if(options.expireAfterDisable)now=NOW+120000;},
  async revokeRefreshTokens(id){assert.equal(id,UID);calls.push('revoke');if(options.revokeError)throw Error('Revocation unavailable');if(!options.staleRevocation)user.tokensValidAfterTime=new Date(now).toUTCString();if(options.expireAfterRevoke)now=NOW+120000;},
  async deleteUser(){assert.fail('Session revocation must never delete an identity');}};
 return {calls,writes,get state(){return state;},get user(){return user;},run:(a=args)=>revokeAccountSessions(db,auth,a,()=>now)};
}
test('Session revocation: disables and revokes only the locked identity, records verified result',async()=>{
 const f=fixture();assert.deepEqual(await f.run(),{sessionsRevoked:true,identityDeleted:false});
 assert.equal(f.user.disabled,true);assert.equal(f.state.state,'processing');
 assert.deepEqual(f.writes,[{sessionsRevoked:true,sessionsRevokedAt:new Date(NOW)}]);
 assert.deepEqual(f.calls.filter(x=>x!=='lock'),['getUser','disable','revoke','getUser']);
});
test('Session revocation: invalid identity or token fails before Auth access',async()=>{
 const f=fixture();for(const a of [{uid:'a/b',workerToken:TOKEN},{uid:UID,workerToken:'invalid'}])
  await assert.rejects(f.run(a),/Invalid session revocation arguments/);
 assert.deepEqual(f.calls,[]);assert.deepEqual(f.writes,[]);
});
test('Session revocation: expired, mismatched or nonprocessing lease blocks Auth access',async()=>{
 for(const state of [{leaseUntilMs:NOW},{workerToken:'b'.repeat(32)},{state:'review'}]){
  const f=fixture({state});await assert.rejects(f.run(),/Cleanup lease unavailable/);
  assert.deepEqual(f.calls,['lock']);assert.deepEqual(f.writes,[]);
 }
});
test('Session revocation: malformed or future request timestamp blocks Auth access',async()=>{
 for(const requestedAt of [null,new Date(NOW+1),'invalid']){
  const f=fixture({state:{requestedAt}});await assert.rejects(f.run(),/Invalid deletion request timestamp/);
  assert.deepEqual(f.calls,['lock']);
 }
});
test('Session revocation: identity created after request or mismatched UID requires review',async()=>{
 for(const user of [{uid:'other'},{metadata:{creationTime:new Date(NOW+1000).toUTCString()}},{metadata:{creationTime:'invalid'}}]){
  const f=fixture({user});await assert.rejects(f.run(),/Auth identity requires review/);
  assert.ok(!f.calls.includes('disable'));assert.ok(!f.calls.includes('revoke'));assert.deepEqual(f.writes,[]);
 }
});
test('Session revocation: interruption after disabling does not mark success',async()=>{
 const f=fixture({revokeError:true});await assert.rejects(f.run(),/Revocation unavailable/);
 assert.equal(f.user.disabled,true);assert.equal(f.state.sessionsRevoked,undefined);
 assert.equal(f.state.state,'processing');assert.deepEqual(f.writes,[]);
});
test('Session revocation: retry of already disabled identity still revokes refresh tokens',async()=>{
 const f=fixture({user:{disabled:true}});await f.run();
 assert.ok(!f.calls.includes('disable'));assert.ok(f.calls.includes('revoke'));assert.equal(f.state.sessionsRevoked,true);
});
test('Session revocation: expired lease after disabling prevents further Auth operations',async()=>{
 const f=fixture({expireAfterDisable:true});await assert.rejects(f.run(),/Cleanup lease unavailable/);
 assert.equal(f.user.disabled,true);assert.ok(!f.calls.includes('revoke'));assert.deepEqual(f.writes,[]);
});
test('Session revocation: expired lease after revocation prevents success marker',async()=>{
 const f=fixture({expireAfterRevoke:true});await assert.rejects(f.run(),/Cleanup lease unavailable/);
 assert.ok(f.calls.includes('revoke'));assert.deepEqual(f.writes,[]);
});
test('Session revocation: stale Auth confirmation or lookup error cannot mark completion',async()=>{
 const f=fixture({staleRevocation:true});await assert.rejects(f.run(),/Session revocation not confirmed/);assert.deepEqual(f.writes,[]);
 const g=fixture({lookupError:true});await assert.rejects(g.run(),/Auth unavailable/);assert.deepEqual(g.writes,[]);
});
