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
async function session(i,room=null){
 const context=await browser.newContext();
 const page=await context.newPage();
 sessions.push({context,page});
 page.on('dialog',d=>d.accept());
 await page.goto(room?URL+'?room='+room:URL,{waitUntil:'domcontentloaded'});
 if(!room)await page.evaluate(()=>openOnlineSetup());
 await page.getByRole('button',{name:'Jouer en tant qu’invité',exact:true}).click({timeout});
 await page.locator('#onlineName').fill('TestAuto '+i,{timeout});
 if(room)await page.getByRole('button',{name:'Rejoindre la partie',exact:true}).click({timeout});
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
 const initial=await view(host),seat=initial.game.turn;
 // Seat mapping is read from server, not color order.
 const bySeat=new Map();
 for(const page of pages)bySeat.set((await view(page)).seat,page);
 const current=bySeat.get(seat);
 assert.ok(current);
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
   await p.evaluate(async()=>{const {b,auth}=await getAuthContext();if(auth.currentUser?.isAnonymous)await b.deleteUser(auth.currentUser);});
  }catch{console.warn('An anonymous test account could not be removed');}
  await context.close();
 }
 await browser.close();
}
