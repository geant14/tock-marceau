// Optional live smoke test. Creates one private room and four anonymous test accounts.
// Run only on demand: node tests/live-multiplayer.mjs
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const URL='https://geant14.github.io/tock-marceau/';
const browser=await chromium.launch({headless:true});
const sessions=[];
let code=null;
const timeout=45000;
const wait=(page,fn,arg,ms=timeout)=>page.waitForFunction(fn,arg,{timeout:ms});
const view=page=>page.evaluate(()=>onlineView);
const request=(page,data)=>page.evaluate(async d=>(await getOnlineClient()).request(d),data);
const idle=page=>wait(page,()=>!onlineBusy&&!dealAnimation&&!botAnimation);
async function deniedCall(page,data,label){
 const result=await page.evaluate(async data=>{
  try{await (await getOnlineClient()).request(data);return 'allowed';}
  catch(e){return e?.code||'unknown';}
 },data);
 assert.equal(result,'functions/permission-denied',label);
}
async function deniedRead(page,path,label){
 const result=await page.evaluate(async path=>{
  const {d,app}=await getAuthContext();
  try{await d.getDocFromServer(d.doc(d.getFirestore(app),...path));return 'allowed';}
  catch(e){return e?.code||'unknown';}
 },path);
 assert.equal(result,'permission-denied',label);
}
async function checkPrivateViews(pages,code){
 const ids=await Promise.all(pages.map(page=>page.evaluate(async()=>(await getOnlineClient()).uid)));
 for(let i=0;i<pages.length;i++){
  const page=pages[i],v=await view(page);
  assert.equal(v.game.deck.length,0,'Deck must remain secret');
  assert.ok(v.game.hands[v.seat].length>0,'Own hand should be present');
  assert.ok(v.game.hands[v.seat].every(c=>c.r!=='?'),'Own hand should be readable');
  assert.ok(v.game.hands.every((h,p)=>p===v.seat||h.every(c=>c.r==='?'&&c.s==='')),'Other hands must be masked');
  await deniedRead(page,['rooms',code],'Raw room must not be accessible to players');
  await deniedRead(page,['rooms',code,'views',ids[(i+1)%pages.length]],'Another player view must not be accessible');
 }
 const own=await pages[0].evaluate(async code=>{
  const {d,app,auth}=await getAuthContext(),db=d.getFirestore(app);
  const snap=await d.getDocFromServer(d.doc(db,'rooms',code,'views',auth.currentUser.uid));
  const data=JSON.parse(snap.data().json);
  return {exists:snap.exists(),hidden:data.game.hands.every((h,p)=>p===data.seat||h.every(c=>c.r==='?'&&c.s==='')),deck:data.game.deck.length};
 },code);
 assert.deepEqual(own,{exists:true,hidden:true,deck:0},'Own stored view must be readable and masked');
 // Harmless merge marker in our own disposable room only; never touch other rooms.
 const write=await pages[0].evaluate(async code=>{
  const {d,app}=await getAuthContext();
  try{await d.setDoc(d.doc(d.getFirestore(app),'rooms',code),{securitySmokeProbe:true},{merge:true});return 'allowed';}
  catch(e){return e?.code||'unknown';}
 },code);
 assert.equal(write,'permission-denied','Direct room writes must be denied');
 console.log('OK: hidden cards and deck, private Firestore views and denied direct writes');
}
async function session(i,room=null){
 const context=await browser.newContext();
 const page=await context.newPage();
 sessions.push({context,page});
 page.on('dialog',d=>d.accept());
 await page.goto(room?URL+'?room='+room:URL,{waitUntil:'domcontentloaded'});
 if(!room)await page.evaluate(()=>openOnlineSetup());
 const pageAge=page.getByRole('button',{name:'J’ai 14 ans ou plus',exact:true});
 await pageAge.or(page.getByRole('button',{name:'Jouer en tant qu’invité',exact:true})).first().waitFor({state:'visible',timeout});
 if(await pageAge.isVisible())await pageAge.click({timeout});
 await page.getByRole('button',{name:'Jouer en tant qu’invité',exact:true}).click({timeout});
 await page.locator('#onlineName').fill('TestAuto '+i,{timeout});
 if(room){
  await deniedCall(page,{op:'get',code:room},'Unjoined account must not read room through callable');
  await deniedRead(page,['rooms',room],'Unjoined account must not read raw room');
  await page.getByRole('button',{name:'Rejoindre la partie',exact:true}).click({timeout});
 }
 else{
  await page.locator('#onlineSetupMode').selectOption('four');
  await page.getByRole('button',{name:'Créer mon salon privé',exact:true}).click({timeout});
 }
 await wait(page,()=>!!onlineView&&!onlineBusy);
 return page;
}
async function resume(page){
 await idle(page);
 await page.getByRole('button',{name:'Reprendre le contrôle',exact:true}).click({timeout});
 await wait(page,()=>!!onlineView&&!onlineView.seats[onlineView.seat].relay&&!onlineBusy);
}
try{
 const host=await session(0);code=(await view(host)).code;
 for(let i=1;i<4;i++)await session(i,code);
 const pages=sessions.map(s=>s.page);
 await wait(host,()=>onlineView?.seats.every(s=>s.name));
 await host.locator('#onlineStart').click({timeout});
 for(const p of pages)await wait(p,()=>!!onlineView?.game&&!!onlineView.continuity);
 await Promise.all(pages.map(idle));
 console.log('OK: four anonymous sessions joined and started a private game');
 console.log('OK: authenticated nonmembers cannot read a private room before joining');
 await checkPrivateViews(pages,code);
 const initial=await view(host),seat=initial.game.turn;
 // Seat mapping is read from server, not color order.
 const bySeat=new Map();
 for(const page of pages)bySeat.set((await view(page)).seat,page);
 const current=bySeat.get(seat);
 assert.ok(current);
 const nonturn=bySeat.get((seat+1)%4);
 const nonturnView=await view(nonturn);
 await deniedCall(nonturn,{op:'play',code,rev:nonturnView.rev,ci:0,ai:0},'Non-active player must not play a card');
 console.log('OK: server denies playing out of turn');
 const seq=initial.game.lastMove?.seq||0;
 await current.getByRole('button',{name:'Prendre une pause IA',exact:true}).click({timeout});
 await wait(current,()=>onlineView?.seats[onlineView.seat].relay==='personal');
 await wait(host,n=>(onlineView?.game?.lastMove?.seq||0)>n,seq);
 await wait(current,n=>(onlineView?.game?.lastMove?.seq||0)>n,seq);
 await resume(current);
 console.log('OK: personal relay, actual AI move and owner resume');
 // Disconnect the current human without voluntarily delegating.
 await wait(host,seat=>!onlineView.seats[seat]?.relay,seat);
 const next=(await view(host)).game.turn,absent=bySeat.get(next);
 const entry=sessions.find(s=>s.page===absent);
 const observers=pages.filter(p=>p!==absent);
 await absent.close(); // keeps its own anonymous browser storage for reconnection
 // At least two real votes, with server-clock absence threshold.
 const voter=observers[0],second=observers[1];
 const start=Date.now();
 let proposal=null;
 while(Date.now()-start<125000){
  // The real client already sends a presence pulse every 20 seconds.
  const p=(await view(voter)).continuity?.proposal;
  if(p?.target===next&&p.eligible.length===3){proposal=p;break;}
  await new Promise(r=>setTimeout(r,5000));
 }
 assert.ok(proposal,'No absence proposal appeared with three present voters');
 assert.equal(proposal.required,2);
 await voter.getByRole('button',{name:'Continuer avec l’IA',exact:true}).click({timeout});
 await wait(second,seat=>onlineView?.continuity?.proposal?.target===seat&&onlineView.continuity.proposal.yes.length===1,next);
 assert.equal((await view(second)).seats[next].relay,null);
 await second.getByRole('button',{name:'Continuer avec l’IA',exact:true}).click({timeout});
 await wait(voter,seat=>!!onlineView?.seats[seat]?.relay,next);
 console.log('OK: disconnected player, two approvals, temporary relay');
 // Restore the same anonymous identity, not a new account.
 const returned=await entry.context.newPage();entry.page=returned;
 returned.on('dialog',d=>d.accept());
 await returned.goto(URL,{waitUntil:'domcontentloaded'});
 await returned.evaluate(async()=>{await openOnlineSetup();});
 const returnedAge=returned.getByRole('button',{name:'J’ai 14 ans ou plus',exact:true});
 await returnedAge.or(returned.getByRole('button',{name:'Jouer en tant qu’invité',exact:true})).first().waitFor({state:'visible',timeout});
 if(await returnedAge.isVisible())await returnedAge.click({timeout});
 await returned.getByRole('button',{name:'Jouer en tant qu’invité',exact:true}).click({timeout});
 await returned.locator('#onlineSetupMode').waitFor({state:'visible',timeout});
 await returned.evaluate(c=>connectOnline('get',c),code);
 await wait(returned,seat=>onlineView?.seat===seat&&!!onlineView.seats[seat].relay,next);
 await resume(returned);
 console.log('OK: disconnected owner returned to the same seat and resumed');
 // Host leaves; two remaining humans approve replacement.
 const connected=sessions.map(s=>s.page);
 let owner=null;
 for(const p of connected)if((await view(p))?.host)owner=p;
 assert.ok(owner);
 const hostSeat=(await view(owner)).seat;
 await idle(owner);
 await owner.evaluate(()=>sendOnline('continuityLeave',relayExtra()));
 const others=connected.filter(p=>p!==owner);
 for(const p of others)await wait(p,seat=>onlineView?.seats[seat]?.kind==='vacant',hostSeat);
 let newHost=null;
 for(const p of others)if((await view(p)).host)newHost=p;
 assert.ok(newHost,'Host succession missing');
 // Observe the current proposal from the real subscription and pulse loop.
 for(const p of others.slice(0,2)){
  await wait(p,seat=>onlineView?.continuity?.proposal?.target===seat&&onlineView.continuity.proposal.eligible.includes(onlineView.seat),hostSeat);
  await p.getByRole('button',{name:'Continuer avec l’IA',exact:true}).click({timeout});
  await wait(p,seat=>onlineView?.seats[seat]?.replacement||onlineView?.continuity?.proposal?.yes.includes(onlineView.seat),hostSeat);
  await idle(p);
 }
 await wait(newHost,seat=>onlineView?.seats[seat]?.replacement===true,hostSeat);
 console.log('OK: host departure, succession and approved permanent replacement');
 console.log('PASS: all live multiplayer smoke scenarios');
}finally{
 // Best effort cleanup: close the private room through its current host first.
 let closed=!code;
 for(const {page} of sessions){
  if(page.isClosed()||!code||closed)continue;
  try{
   const v=await request(page,{op:'get',code});
   if(v.closed){closed=true;break;}
   if(v.host){await request(page,{op:'close',code,rev:v.rev});closed=true;break;}
  }catch{}
 }
 if(!closed)console.warn('Private test room may remain open:',code);
 // Remove only anonymous identities created in these isolated browser contexts.
 for(const {page,context} of sessions){
  try{
   const p=page.isClosed()?await context.newPage():page;
   if(p.url()==='about:blank')await p.goto(URL,{waitUntil:'domcontentloaded'});
   // Only isolated test-owned sessions: permit cleanup on a newly opened tab.
   await p.evaluate(async()=>{sessionStorage.setItem('tock-online-age-v1','yes');});
   await p.reload({waitUntil:'domcontentloaded'});
   await p.evaluate(async()=>{const {b,auth}=await getAuthContext();if(auth.currentUser?.isAnonymous)await b.deleteUser(auth.currentUser);});
  }catch{console.warn('An anonymous test account could not be removed');}
  await context.close();
 }
 await browser.close();
}
