const {onCall,HttpsError}=require('firebase-functions/v2/https');
const {initializeApp}=require('firebase-admin/app');
const {getFirestore,FieldPath}=require('firebase-admin/firestore');
const {getAuth}=require('firebase-admin/auth');
const {randomInt,randomBytes,createHash}=require('node:crypto');
const digest=x=>createHash('sha256').update(x).digest('hex');
const {init,apply,bot,names,chooseBotMove}=require('./engine');
const continuity=require('./continuity');
initializeApp();const db=getFirestore();
const fail=(code,msg)=>{throw new HttpsError(code,msg)};
async function deliverPush(events){
 if(!events.length)return 0;
 try{return await require('./push-delivery').deliver(events,{db,send:m=>require('firebase-admin/messaging').getMessaging().send(m)});}catch(_){return 0;}
}
// Guard is read inside the same transaction as each protected write.
async function guardAccountWrites(tx,uids){
 const {assertAccountsWritable}=require('./account-deletion-lock');
 try{await assertAccountsWritable(tx,db,uids);}
 catch(e){if(e.code==='failed-precondition')fail('failed-precondition','Ce compte est indisponible pour cette opération.');throw e;}
}
// Include historical structured identities that a full room rewrite could preserve.
function roomWriteAccounts(r,uid){
 const list=x=>Array.isArray(x)?x:[];
 return [...new Set([uid,r.host,...r.seats.map(s=>s.uid),...list(r.statSeats).map(s=>s?.uid),
  ...list(r.rematchVotes),...list(r.continuity?.seen).map(s=>s?.uid),
  ...list(r.continuity?.vote?.yes)].filter(x=>x!==null&&x!==undefined))];
}
const name=x=>{const n=typeof x==='string'?x.normalize('NFC').trim().replace(/ +/g,' '):'';if(!n)return 'Joueur';if(!validNick(n))fail('invalid-argument','Choisis un nom de 2 à 16 caractères, sans caractères spéciaux.');return n;};
const avatars=['comet','crown','shield','bolt','star','moon','clover','diamond'];
const validNick=x=>typeof x==='string'&&x.length>=2&&x.length<=16&&/^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} _'’\-]*$/u.test(x);
function cleanProfile(data){return data&&validNick(data.nickname)&&avatars.includes(data.avatar)?{nickname:data.nickname,avatar:data.avatar}:null;}
function matchNumber(r){return Number.isSafeInteger(r.matchNo)&&r.matchNo>=1?r.matchNo:1;}
function matchId(r){return r.code+(matchNumber(r)>1?'-'+matchNumber(r):'');}
function rematchAvailable(r){return !r.closed&&r.game?.win!=null&&r.seats.filter(s=>s.uid).length>=2&&r.seats.every(s=>s.kind==='bot'||s.uid);}
function rematchVotes(r){return rematchAvailable(r)?r.seats.map((s,p)=>!!s.uid&&r.rematchVotes?.[p]===s.uid):[false,false,false,false];}
function startGame(r){for(const s of r.seats)delete s.relay;r.game=init(r.seats,r.difficulty);continuity.start(r,Date.now());r.statMixed=r.seats.some(s=>s.kind==='bot');r.statSeats=r.seats.map(s=>s.uid&&s.permanent?{uid:s.uid}:null);r.rematchVotes=[];}
function voteRematch(tx,r,p,uid,permanent,ready){
 if(!rematchAvailable(r))fail('failed-precondition','La revanche nécessite tous les joueurs du salon.');
 if(typeof ready!=='boolean')fail('invalid-argument','Confirmation invalide.');
 r.seats[p].permanent=permanent;r.rematchVotes=Array.isArray(r.rematchVotes)?r.rematchVotes.slice(0,4):[];
 r.rematchVotes[p]=ready?uid:null;
 if(r.seats.every((s,k)=>s.kind==='bot'||r.rematchVotes[k]===s.uid)){
  saveFinishedStats(tx,r);r.matchNo=matchNumber(r)+1;startGame(r);r.pings=[];r.chat=[];r.chatLast=[0,0,0,0];
 }
}
const seatRef=(r,s)=>s.uid?digest(JSON.stringify([r.code,s.uid])):null;
const reportReasons=new Set(['nickname','harassment','spam','cheating','other']);
const blocksRef=uid=>db.collection('playerBlocks').doc(uid);
const blockEntries=data=>Array.isArray(data?.entries)?data.entries.filter(e=>typeof e.uid==='string'): [];
async function safetyList(uid){const entries=blockEntries((await blocksRef(uid).get()).data());return {blocks:entries.map(e=>({id:digest(e.uid),name:e.name,at:e.at}))};}
async function safetyUnblock(uid,d){
 if(typeof d.id!=='string'||!/^[a-f0-9]{64}$/.test(d.id))fail('invalid-argument','Blocage invalide.');
 await db.runTransaction(async tx=>{await guardAccountWrites(tx,[uid]);const ref=blocksRef(uid),entries=blockEntries((await tx.get(ref)).data());tx.set(ref,{entries:entries.filter(e=>digest(e.uid)!==d.id)});});return {ok:true};
}
async function roomSafety(tx,r,p,uid,d){
 if(p<0)fail('permission-denied','Invitation nécessaire');
 if(!Number.isInteger(d.targetSeat)||d.targetSeat<0||d.targetSeat>3||d.targetSeat===p)fail('invalid-argument','Joueur invalide.');
 const target=r.seats[d.targetSeat];if(!target?.uid||target.kind==='bot'||target.uid===uid)fail('failed-precondition','Joueur indisponible.');
 if(d.targetRef!==seatRef(r,target)||d.matchNo!==matchNumber(r))fail('aborted','La place ou la partie a changé. Réessaie.');
 const now=Date.now(),targetUid=target.uid;
 await guardAccountWrites(tx,[uid,targetUid]);
 if(d.op==='roomReport'){
  if(typeof d.reason!=='string'||!reportReasons.has(d.reason))fail('invalid-argument','Motif invalide.');
  const ref=db.collection('moderationReports').doc(digest(JSON.stringify([r.code,matchNumber(r),uid,targetUid]))),quota=db.collection('moderationRate').doc(uid);
  const [existing,limit]=await Promise.all([tx.get(ref),tx.get(quota)]);if(existing.exists)return {ok:true,duplicate:true};
  const day=Math.floor(now/86400000),used=limit.data()?.day===day?limit.data().count||0:0;
  if(used>=5)fail('resource-exhausted','Limite quotidienne de signalements atteinte.');
  tx.set(ref,{status:'pending',createdAt:new Date(now),room:r.code,matchNo:matchNumber(r),reporterUid:uid,targetUid,reporterSeat:p,targetSeat:d.targetSeat,targetName:target.name,reason:d.reason,phase:r.game?(r.game.win==null?'playing':'finished'):'lobby',recentReactions:(r.chat||[]).filter(m=>m.seat===d.targetSeat).slice(-8).map(m=>({reaction:m.reaction,at:m.at}))});
  tx.set(quota,{day,count:used+1});return {ok:true,duplicate:false};
 }
 const ref=blocksRef(uid),ownRef=socialRef(uid),otherRef=socialRef(targetUid);
 const [bs,os,ts]=await Promise.all([tx.get(ref),tx.get(ownRef),tx.get(otherRef)]),entries=blockEntries(bs.data());
 if(entries.some(e=>e.uid===targetUid))return {ok:true,duplicate:true};
 if(entries.length>=100)fail('resource-exhausted','Liste de blocages pleine.');
 const own=socialData(os.data()),other=socialData(ts.data());own.edges=own.edges.filter(e=>e.uid!==targetUid||e.state==='blocked');other.edges=other.edges.filter(e=>e.uid!==uid||e.state==='blocked');own.invites=own.invites.filter(i=>i.from!==targetUid);other.invites=other.invites.filter(i=>i.from!==uid);
 tx.set(ref,{entries:[...entries,{uid:targetUid,name:target.name,at:now}]});tx.set(ownRef,own);tx.set(otherRef,other);return {ok:true,duplicate:false};
}
const moderationStates=new Set(['pending','reviewed','dismissed']);
async function moderationAction(req,permanent,d){
 if(!permanent||req.auth?.token?.tockModerator!==true)fail('permission-denied','Accès réservé à la modération.');
 const user=await getAuth().getUser(req.auth.uid);
 if(user.disabled||user.customClaims?.tockModerator!==true)fail('permission-denied','Accès réservé à la modération.');
 const reports=db.collection('moderationReports');
 const validId=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
 if(d.op==='moderationList'){
  if(!moderationStates.has(d.status)||(d.after!=null&&!validId(d.after)))fail('invalid-argument','Filtre invalide.');
  let q=reports.where('status','==',d.status).orderBy(FieldPath.documentId());
  if(d.after!=null)q=q.startAfter(d.after);
  const snap=await q.limit(26).get(),docs=snap.docs.slice(0,25);
  return {reports:docs.map(doc=>{const v=doc.data();return {id:doc.id,status:v.status,createdAt:v.createdAt?.toMillis?.()||0,room:v.room,matchNo:v.matchNo,targetName:v.targetName,reason:v.reason,phase:v.phase,recentReactions:Array.isArray(v.recentReactions)?v.recentReactions.slice(-8).map(r=>({reaction:r.reaction,at:r.at})):[],reviewedAt:v.reviewedAt?.toMillis?.()||null,note:typeof v.reviewNote==='string'?v.reviewNote:''};}),next:snap.docs.length>25?docs[docs.length-1].id:null};
 }
 if(!validId(d.id)||!['reviewed','dismissed'].includes(d.status)||typeof d.note!=='string'||d.note.length>500||!d.note.trim())fail('invalid-argument','Décision ou note invalide.');
 await db.runTransaction(async tx=>{
  await guardAccountWrites(tx,[req.auth.uid]);
  const ref=reports.doc(d.id),snap=await tx.get(ref);
  if(!snap.exists)fail('not-found','Signalement introuvable.');
  if(snap.data().status!=='pending')fail('failed-precondition','Ce signalement a déjà été traité.');
  tx.update(ref,{status:d.status,reviewedAt:new Date(),reviewerUid:req.auth.uid,reviewNote:d.note.trim()});
 });
 return {ok:true};
}
function view(r,uid){const seat=r.seats.findIndex(s=>s.uid===uid),g=r.game;if(seat<0)fail('permission-denied','Invitation nécessaire');const publicGame=g?{...g}:null;if(publicGame)delete publicGame.stats;
return {continuity:continuity.status(r,Date.now()),matchNo:matchNumber(r),rematch:rematchAvailable(r)?{votes:rematchVotes(r)}:null,summary:g?.win!=null&&g.stats?.version===1?{metrics:g.stats.players[seat],totalTurns:g.stats.totalTurns}:null,chat:r.chat||[],chatSeq:r.chatSeq||0,pings:r.pings||[],difficulty:r.difficulty||'normal',code:r.code,rev:r.rev,host:r.host===uid,seat,closed:r.closed||null,seats:r.seats.map(s=>({kind:continuity.botControlled(s)?'bot':s.kind,relay:s.relay?.reason||null,replacement:!!s.replacement,name:s.name,avatar:avatars.includes(s.avatar)?s.avatar:null,me:s.uid===uid,ref:seatRef(r,s)})),game:g&&!r.closed?{...publicGame,seat,deck:[],humans:continuity.controlling(r.seats[seat])?[seat]:[],revealed:true,hands:g.hands.map((h,p)=>p===seat?h:h.map(()=>({r:'?',s:''})))}:null};}
function publish(tx,ref,r){continuity.ensure(r,Date.now());tx.set(ref,{json:JSON.stringify(r),updatedAt:new Date(),activeUids:!r.closed&&r.game?.win==null?r.seats.filter(s=>s.uid).map(s=>s.uid):[],finishedUids:r.game?.win!=null?r.seats.filter(s=>s.uid).map(s=>s.uid):[]});for(const s of r.seats)if(s.uid)tx.set(ref.collection('views').doc(s.uid),{json:JSON.stringify(view(r,s.uid))});}
// Private game summaries; local submissions are always unverified.
function saveStat(tx,r,p,outcome){
 const t=r.game?.stats,entry=r.statSeats?.[p];if(t?.version!==1||!entry?.uid||entry.uid!==r.seats[p]?.uid)return;
 const result={id:matchId(r),at:Date.now(),outcome,mode:r.statMixed?'mixed':'human',verified:true,difficulty:r.difficulty||'normal',players:r.game.playerNames.slice(),seat:p,totalTurns:t.totalTurns,elapsedMs:Math.max(0,Date.now()-t.startedAt),metrics:t.players[p]};
 tx.set(db.collection('playerStats').doc(entry.uid).collection('games').doc('online-'+matchId(r)),result);r.statSeats[p]=null;
}
function saveFinishedStats(tx,r){if(r.game?.win!=null)for(let p=0;p<4;p++)saveStat(tx,r,p,r.game.win===p%2?'win':'loss');}
const statFields=['turns','moves','discards','skipped','captures','enemyCaptures','allyCaptures','selfCaptures','lost','home','partnerHome','partnerExits','helpReceived','swaps','center','splits','skipGiven','helpTurns','maxCapture','ownHomeAt','allOutAt','turnMs'];
function cleanLocalStat(x,now=Date.now()){
 const integer=(n,max)=>Number.isSafeInteger(n)&&n>=0&&n<=max;
 if(!x||typeof x.id!=='string'||!/^[a-f0-9]{32}$/.test(x.id)||!['solo','duo','local'].includes(x.mode)||!['win','loss','abandoned'].includes(x.outcome)||!integer(x.seat,3)||!integer(x.at,now+300000)||!integer(x.totalTurns,100000)||!integer(x.elapsedMs,31536000000)||!x.metrics||!['easy','normal','hard'].includes(x.difficulty))fail('invalid-argument','Résultat local invalide.');
 const metrics={};for(const k of statFields){const v=x.metrics[k];if((k==='ownHomeAt'||k==='allOutAt')&&v===null){metrics[k]=null;continue;}if(!integer(v,k==='turnMs'?31536000000:1000000))fail('invalid-argument','Statistique locale invalide.');metrics[k]=v;}
 for(const k of ['byVictim','lostTo']){const v=x.metrics[k];if(!Array.isArray(v)||v.length!==4||!v.every(n=>integer(n,1000000)))fail('invalid-argument','Statistique locale invalide.');metrics[k]=v.slice();}
 if(metrics.turns>x.totalTurns||metrics.moves+metrics.discards+metrics.skipped!==metrics.turns||metrics.enemyCaptures+metrics.allyCaptures+metrics.selfCaptures!==metrics.captures)fail('invalid-argument','Statistiques incohérentes.');
 return {id:x.id,at:x.at,mode:x.mode,outcome:x.outcome,seat:x.seat,totalTurns:x.totalTurns,elapsedMs:x.elapsedMs,metrics,difficulty:x.difficulty,verified:false,players:Array.isArray(x.players)&&x.players.length===4?x.players.map(name):names.slice()};
}
const alphabet='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const codeNew=()=>Array.from({length:8},()=>alphabet[randomInt(alphabet.length)]).join('');
const friendPattern=/^[A-HJ-NP-Z2-9]{12}$/;
const friendCode=()=>Array.from({length:12},()=>alphabet[randomInt(alphabet.length)]).join('');
const socialRef=uid=>db.collection('social').doc(uid);
const profileRef=uid=>db.collection('profiles').doc(uid);
const codeRef=code=>db.collection('friendCodes').doc(code);
const presenceRef=uid=>db.collection('presence').doc(uid);
const socialData=s=>({edges:Array.isArray(s?.edges)?s.edges:[],invites:Array.isArray(s?.invites)?s.invites.filter(i=>i.expires>Date.now()):[]});
// Transactional bilateral checks for all human seats.
async function checkRoomCompatibility(tx,ids){
 const users=[...new Set(ids.filter(Boolean))];if(users.length<2)return;
 const [snapshots,blocks]=await Promise.all([Promise.all(users.map(uid=>tx.get(socialRef(uid)))),Promise.all(users.map(uid=>tx.get(blocksRef(uid))))]);
 for(let i=0;i<users.length;i++){
  const edges=socialData(snapshots[i].data()).edges;
  if([...edges.filter(e=>e.state==='blocked'),...blockEntries(blocks[i].data())].some(e=>e.uid!==users[i]&&users.includes(e.uid)))fail('failed-precondition','Ce salon n’est pas disponible pour cette combinaison de joueurs.');
 }
}
async function ensureFriendCode(uid){
 for(let n=0;n<5;n++){const candidate=friendCode();const result=await db.runTransaction(async tx=>{await guardAccountWrites(tx,[uid]);const ref=profileRef(uid),p=(await tx.get(ref)).data();if(!cleanProfile(p))fail('failed-precondition','Crée ton profil avant d’ajouter des amis.');if(friendPattern.test(p.friendCode||''))return p.friendCode;const c=codeRef(candidate);if((await tx.get(c)).exists)return null;tx.set(c,{uid});tx.set(ref,{friendCode:candidate},{merge:true});return candidate;});if(result)return result;}
 fail('resource-exhausted','Réessaie dans un instant.');
}
async function socialAction(uid,d){
 const op=d.op,ownCode=await ensureFriendCode(uid),ownRef=socialRef(uid);
 if(op==='presence'){
  let playing=false;
  if(typeof d.code==='string'&&/^[A-HJ-NP-Z2-9]{8}$/.test(d.code)){const snap=await db.collection('rooms').doc(d.code).get();if(snap.exists){const r=JSON.parse(snap.data().json);playing=!r.closed&&!!r.game&&r.game.win===null&&r.seats.some(s=>s.uid===uid);}}
  await db.runTransaction(async tx=>{await guardAccountWrites(tx,[uid]);tx.set(presenceRef(uid),{at:Date.now(),playing});});return {ok:true};
 }
 if(op==='socialList'){
  const own=socialData((await ownRef.get()).data()),ids=[...new Set(own.edges.map(e=>e.uid))];const profiles=ids.length?await db.getAll(...ids.map(profileRef)):[];const accepted=own.edges.filter(e=>e.state==='friend').map(e=>e.uid);const pres=accepted.length?await db.getAll(...accepted.map(presenceRef)):[];const byId=new Map(profiles.map(p=>[p.id,p.data()])),byPresence=new Map(pres.map(p=>[p.id,p.data()]));
  const people=own.edges.map(e=>{const p=byId.get(e.uid),pr=byPresence.get(e.uid),live=pr&&Date.now()-pr.at<150000;return {code:e.code,state:e.state,nickname:cleanProfile(p)?.nickname||'Joueur',avatar:cleanProfile(p)?.avatar||null,status:e.state==='friend'?(live?(pr.playing?'playing':'online'):'offline'):null};});
  return {code:ownCode,people,invites:own.invites.filter(i=>own.edges.some(e=>e.uid===i.from&&e.state==='friend')).map(i=>({id:i.id,code:i.code,seat:i.seat,fromCode:i.fromCode,nickname:cleanProfile(byId.get(i.from))?.nickname||'Joueur',expires:i.expires}))};
 }
 if(op==='inviteDismiss'){if(typeof d.id!=='string'||d.id.length>80)fail('invalid-argument','Invitation invalide');await db.runTransaction(async tx=>{await guardAccountWrites(tx,[uid]);const own=socialData((await tx.get(ownRef)).data());own.invites=own.invites.filter(i=>i.id!==d.id);tx.set(ownRef,own);});return {ok:true};}
 const code=String(d.friendCode||'').trim().toUpperCase();if(!friendPattern.test(code)||code===ownCode)fail('invalid-argument','Code d’ami invalide.');
 const target=(await codeRef(code).get()).data()?.uid;if(!target||target===uid)fail('not-found','Joueur introuvable.');
 const otherRef=socialRef(target);
 let pending=[];const result=await db.runTransaction(async tx=>{pending=[];
  await guardAccountWrites(tx,[uid,target]);
  const [a,b,p,c,owner]=await Promise.all([tx.get(ownRef),tx.get(otherRef),tx.get(profileRef(target)),tx.get(codeRef(code)),tx.get(profileRef(uid))]);const own=socialData(a.data()),other=socialData(b.data());
  if(!cleanProfile(p.data())||c.data()?.uid!==target||p.data()?.friendCode!==code)fail('not-found','Joueur introuvable.');
  if(!cleanProfile(owner.data())||owner.data()?.friendCode!==ownCode)fail('failed-precondition','Profil indisponible.');
  const e=own.edges.find(e=>e.uid===target),f=other.edges.find(e=>e.uid===uid);
  const put=(x,id,c,state)=>{x.edges=x.edges.filter(z=>z.uid!==id);if(state){if(x.edges.length>=60)fail('resource-exhausted','Liste d’amis pleine.');x.edges.push({uid:id,code:c,state});}};
  const clearInvites=()=>{own.invites=own.invites.filter(i=>i.from!==target);other.invites=other.invites.filter(i=>i.from!==uid);};
  if(op==='friendBlock'){put(own,target,code,'blocked');if(f?.state!=='blocked')put(other,uid,ownCode,null);clearInvites();}
  else if(op==='friendUnblock'){if(e?.state!=='blocked')fail('failed-precondition','Ce joueur n’est pas bloqué.');put(own,target,code,null);}
  else {
   if(e?.state==='blocked'||f?.state==='blocked')fail('failed-precondition','Action indisponible.');
   if(['friendRequest','friendAccept','friendInvite'].includes(op))await checkRoomCompatibility(tx,[uid,target]);
   if(op==='friendRequest'){if(e||f)fail('failed-precondition','Une relation ou demande existe déjà.');put(own,target,code,'outgoing');put(other,uid,ownCode,'incoming');}
   else if(op==='friendAccept'){if(e?.state!=='incoming'||f?.state!=='outgoing')fail('failed-precondition','Demande introuvable.');put(own,target,code,'friend');put(other,uid,ownCode,'friend');}
   else if(op==='friendRemove'){if(!e)fail('failed-precondition','Relation introuvable.');put(own,target,code,null);put(other,uid,ownCode,null);clearInvites();}
   else if(op==='friendInvite'){
    if(e?.state!=='friend'||f?.state!=='friend')fail('permission-denied','Invitation réservée aux amis.');
    if(typeof d.code!=='string'||!/^[A-HJ-NP-Z2-9]{8}$/.test(d.code)||!Number.isInteger(d.seat)||d.seat<0||d.seat>3)fail('invalid-argument','Salon invalide.');
    const room=await tx.get(db.collection('rooms').doc(d.code));if(!room.exists)fail('not-found','Salon introuvable');const r=JSON.parse(room.data().json);
    if(r.host!==uid||r.closed||r.game||r.seats.some(s=>s.uid===target)||r.seats[d.seat]?.kind!=='guest'||r.seats[d.seat]?.uid)fail('failed-precondition','Place indisponible.');
    await checkRoomCompatibility(tx,[...r.seats.map(s=>s.uid),target]);
    const id=d.code+'-'+d.seat+'-'+ownCode;if(!other.invites.some(i=>i.id===id)){if(other.invites.length>=30)fail('resource-exhausted','Trop d’invitations en attente.');const invitation={id,code:d.code,seat:d.seat,from:uid,fromCode:ownCode,expires:Date.now()+2*60*60*1000};pending=require('./push-events').invitationEvents(target,other.invites,[invitation],Date.now());other.invites.push(invitation);}
   }else fail('invalid-argument','Action inconnue.');
  }
  tx.set(ownRef,own);tx.set(otherRef,other);return {ok:true};
 });await deliverPush(pending);return result;
}
// Preliminary abuse protection. Per-instance limits are not a global quota.
const allowedOps=new Set(['moderationList','moderationReview','roomReport','roomBlock','safetyList','safetyUnblock','socialList','presence','friendRequest','friendAccept','friendRemove','friendBlock','friendUnblock','friendInvite','inviteDismiss','profileGet','profileSave','statsGet','statsSync','pushRegister','pushRemove','pushTest','notifications','list','create','get','join','transfer','claim','chat','ping','close','leave','start','rematch','play','bot','roomPulse','relayPause','relayResume','relayVote','continuityLeave']);
const limitedOps={pushRegister:['push',6],pushRemove:['push',6],pushTest:['pushTest',2],roomPulse:['roomPulse',8],relayPause:['relayControl',12],relayResume:['relayControl',12],relayVote:['relayVote',12],continuityLeave:['leave',6],moderationList:['moderationRead',15],moderationReview:['moderationWrite',10],roomReport:['report',6],roomBlock:['safetyWrite',10],safetyUnblock:['safetyWrite',10],safetyList:['safetyRead',10],get:['get',40],play:['play',40],bot:['bot',60],chat:['chat',20],ping:['ping',25],rematch:['rematch',12],statsGet:['statsRead',8],statsSync:['statsSync',20],create:['create',6],transfer:['transfer',6],claim:['claim',12],join:['join',20],notifications:['poll',30],list:['poll',30],socialList:['poll',30],presence:['poll',30],friendRequest:['socialWrite',20],friendAccept:['socialWrite',20],friendRemove:['socialWrite',20],friendBlock:['socialWrite',20],friendUnblock:['socialWrite',20],friendInvite:['socialWrite',20],inviteDismiss:['socialWrite',20],profileSave:['socialWrite',20]};
const rateWindows=new Map();
function consumeRate(uid,bucket,limit,now=Date.now()){
 const key=uid+':'+bucket;let entry=rateWindows.get(key);
 if(!entry||now-entry.start>=60000){entry={start:now,count:0};rateWindows.delete(key);rateWindows.set(key,entry);}
 if(entry.count>=limit)fail('resource-exhausted','Trop de requêtes. Réessaie dans un instant.');
 entry.count++;
 while(rateWindows.size>4096)rateWindows.delete(rateWindows.keys().next().value);
}
function validateRequest(uid,d){
 if(!d||typeof d!=='object'||Array.isArray(d)||typeof d.op!=='string'||!allowedOps.has(d.op))fail('invalid-argument','Action inconnue.');
 if(Buffer.byteLength(JSON.stringify(d),'utf8')>4096)fail('invalid-argument','Requête trop volumineuse.');
 // Self-declaration only: no birth date, stored age record, or independent age verification.
 if(d.ageConfirmed!==true)fail('failed-precondition','Confirme que tu as 14 ans ou plus. Actualise le jeu au besoin.');
 consumeRate(uid,'all',180);
 const policy=limitedOps[d.op];if(policy)consumeRate(uid,policy[0],policy[1]);
}

exports.room=onCall({region:'northamerica-northeast1',minInstances:0,maxInstances:2},async req=>{
const uid=req.auth?.uid;if(!uid)fail('unauthenticated','Connexion nécessaire');const d=req.data;validateRequest(uid,d);
// Stop ordinary callable access for locked accounts, including already issued
// ID tokens. This preflight does not replace the transaction-scoped write guards.
const {COLLECTION:deletionLocks}=require('./account-deletion-lock');
if((await db.collection(deletionLocks).doc(uid).get()).exists)
 fail('failed-precondition','Ce compte est indisponible pour cette opération.');
const permanent=!!req.auth.token?.firebase?.sign_in_provider&&req.auth.token.firebase.sign_in_provider!=='anonymous';
if(['moderationList','moderationReview'].includes(d.op))return moderationAction(req,permanent,d);
if(['socialList','presence','friendRequest','friendAccept','friendRemove','friendBlock','friendUnblock','friendInvite','inviteDismiss'].includes(d.op)){if(!permanent)fail('permission-denied','Connecte-toi avec un compte permanent.');return socialAction(uid,d);}
if(['roomReport','roomBlock','safetyList','safetyUnblock'].includes(d.op)&&!permanent)fail('permission-denied','Connecte-toi avec un compte permanent pour utiliser cette fonction.');
if(d.op==='safetyList')return safetyList(uid);
if(d.op==='safetyUnblock')return safetyUnblock(uid,d);
if(d.op==='profileGet'||d.op==='profileSave'){
 if(!permanent)fail('permission-denied','Connecte-toi avec un compte permanent.');
 const profileRef=db.collection('profiles').doc(uid);
 if(d.op==='profileGet')return {profile:cleanProfile((await profileRef.get()).data())};
 const nickname=typeof d.nickname==='string'?d.nickname.normalize('NFC').trim().replace(/ +/g,' '):'';
 if(!validNick(nickname)||!avatars.includes(d.avatar))fail('invalid-argument','Choisis un pseudo de 2 à 16 caractères et un avatar proposé.');
 const profile={nickname,avatar:d.avatar};
 await db.runTransaction(async tx=>{
  await guardAccountWrites(tx,[uid]);
  tx.set(profileRef,{...profile,updatedAt:new Date()},{merge:true});
 });return {profile};
}
if(['pushRegister','pushRemove','pushTest'].includes(d.op)){
 if(!permanent)fail('permission-denied','Compte permanent nécessaire.');
 if(d.op==='pushTest'){
  if(!require('./push-delivery').bindingOk(d.binding))fail('invalid-argument','Appareil invalide.');
  return require('./push-delivery').testDelivery({kind:'test',uid,binding:d.binding,key:'test:'+randomBytes(16).toString('hex')},{db,send:m=>require('firebase-admin/messaging').getMessaging().send(m)});
 }
 await db.runTransaction(async tx=>{
  await guardAccountWrites(tx,[uid]);const ref=profileRef(uid),snap=await tx.get(ref),profile=snap.data();
  if(!cleanProfile(profile)){if(d.op==='pushRemove')return;fail('failed-precondition','Crée ton profil avant d’activer les notifications.');}
  let pushDevices;try{pushDevices=require('./push-delivery').changeDevices(profile,d,Date.now());}catch(_){fail('invalid-argument','Préférences invalides.');}
  tx.set(ref,{pushDevices},{merge:true});
 });return {ok:true};
}
if(d.op==='statsGet'||d.op==='statsSync'){
 if(!permanent)fail('permission-denied','Connecte-toi avec un compte permanent.');
 const games=db.collection('playerStats').doc(uid).collection('games');
 if(d.op==='statsSync'){
  if(d.ownerUid!==uid)fail('permission-denied','Le compte du résultat ne correspond pas au compte connecté.');
  const result=cleanLocalStat(d.result),ref=games.doc('local-'+result.id);
  await db.runTransaction(async tx=>{
   await guardAccountWrites(tx,[uid]);
   if(!(await tx.get(ref)).exists)tx.set(ref,result);
  });return {ok:true,id:result.id};
 }
 const snap=await games.orderBy('at','desc').limit(501).get();return {games:snap.docs.slice(0,500).map(doc=>doc.data()),limited:snap.size>500};
}
if(d.op==='notifications'){
 const rooms=db.collection('rooms');const [active,finished]=await Promise.all([rooms.where('activeUids','array-contains',uid).limit(50).get(),rooms.where('finishedUids','array-contains',uid).limit(50).get()]);
 const result=[];for(const doc of [...active.docs,...finished.docs]){const data=doc.data();let r;try{r=JSON.parse(data.json);}catch(e){continue;}const seat=r.seats.findIndex(s=>s.uid===uid);if(seat<0)continue;const g=r.game;let kind=null;if(g?.win!=null)kind='finished';else if(!r.closed&&g?.turn===seat)kind='turn';else if(!r.closed&&!g&&r.host===uid&&r.seats.every(s=>s.kind==='bot'||s.uid))kind='ready';if(!kind)continue;
 result.push({kind,code:r.code,matchNo:matchNumber(r),canRematch:rematchAvailable(r),rev:r.rev,turnSeq:g?.lastMove?.seq||0,won:kind==='finished'?g.win===seat%2:null,players:r.seats.map(s=>s.name||'Place libre'),at:data.updatedAt?.toMillis?.()||0});}
 result.sort((a,b)=>b.at-a.at);return {rooms:result,limited:active.size===50||finished.size===50};
}
if(d.op==='list'){
 const result=await db.collection('rooms').where('activeUids','array-contains',uid).limit(50).get();
 const rooms=[];for(const doc of result.docs){const data=doc.data();let r;try{r=JSON.parse(data.json);}catch(_){continue;}const p=r.seats.findIndex(s=>s.uid===uid);if(p<0||r.closed||r.game?.win!=null)continue;rooms.push({code:r.code,host:r.host===uid,seat:p,players:r.seats.map(s=>s.name||'Place libre'),started:!!r.game,myTurn:r.game?.turn===p,round:r.game?.round||null,updatedAt:data.updatedAt?.toMillis?.()||0});}
 rooms.sort((a,b)=>b.updatedAt-a.updatedAt);return {rooms,limited:result.size===50};
}
const playerProfile=permanent&&['create','join'].includes(d.op)?cleanProfile((await db.collection('profiles').doc(uid).get()).data()):null;
if(d.op==='create'){const kinds=d.kinds;if(!Array.isArray(kinds)||kinds.length!==4||kinds.filter(x=>x==='host').length!==1||kinds.filter(x=>x==='guest').length<1||kinds.some(x=>!['host','guest','bot'].includes(x)))fail('invalid-argument','Configuration invalide');
for(let attempt=0;attempt<5;attempt++){const code=codeNew(),ref=db.collection('rooms').doc(code);const result=await db.runTransaction(async tx=>{await guardAccountWrites(tx,[uid]);if((await tx.get(ref)).exists)return null;const r={difficulty:['easy','normal','hard'].includes(d.difficulty)?d.difficulty:'normal',code,host:uid,rev:0,seats:kinds.map((kind,p)=>({kind,uid:kind==='host'?uid:null,name:kind==='host'?(playerProfile?.nickname||name(d.name)):kind==='bot'?'IA '+names[p]:'',avatar:kind==='host'?playerProfile?.avatar||null:null,permanent:kind==='host'&&permanent})),game:null};publish(tx,ref,r);return view(r,uid);});if(result)return result;}fail('resource-exhausted','Réessaie');}
const code=String(d.code||'').toUpperCase();if(!/^[A-HJ-NP-Z2-9]{8}$/.test(code))fail('invalid-argument','Code invalide');
const ref=db.collection('rooms').doc(code);
let pending=[];const result=await db.runTransaction(async tx=>{pending=[];const snap=await tx.get(ref);if(!snap.exists)fail('not-found','Salon introuvable');const r=JSON.parse(snap.data().json);const before=JSON.parse(snap.data().json);const collect=()=>{pending=require('./push-events').roomEvents(before,r);};let p=r.seats.findIndex(s=>s.uid===uid);
if(d.op==='roomReport'||d.op==='roomBlock')return roomSafety(tx,r,p,uid,d);
if(r.closed){if(p>=0&&d.op==='get')return view(r,uid);fail('failed-precondition','Ce salon est fermé');}
// A room rewrite can recreate views, identity references or statistics for other
// seats. Freeze writes until the deletion worker transaction detaches the locked
// account. Read-only get remains available only to an unlocked caller.
if(d.op!=='get'&&(p>=0||d.op==='join'||d.op==='claim'))await guardAccountWrites(tx,roomWriteAccounts(r,uid));
// Presence is server-timed and never advances the game revision or fans out views.
if(d.op==='roomPulse'){
 if(p<0)fail('permission-denied','Invitation nécessaire');
 const now=Date.now();
 if(continuity.pulse(r,p,now))tx.update(ref,{json:JSON.stringify(r)});
 return {continuity:continuity.status(r,now),rev:r.rev};
}
if(d.op==='chat'){
 if(p<0)fail('permission-denied','Invitation nécessaire');
 if(!r.game)fail('failed-precondition','La partie n’a pas commencé');
 const choices={"hello":"👋 Salut!","nice":"👏 Bien joué!","oops":"😅 Oups!","laugh":"😂","wow":"😮","thanks":"🙏 Merci!","gg":"🎉 Belle partie!"};if(typeof d.reaction!=='string'||!Object.hasOwn(choices,d.reaction)||d.text!==undefined||d.private!==undefined||d.target!==undefined)fail('invalid-argument','Choisis une réaction publique.');
 const now=Date.now();r.chatLast=Array.isArray(r.chatLast)?r.chatLast:[0,0,0,0];if(now-(r.chatLast[p]||0)<1500)fail('resource-exhausted','Attends un instant avant une autre réaction.');
 const message={seq:(r.chatSeq||0)+1,seat:p,name:r.seats[p].name,reaction:d.reaction,text:choices[d.reaction],at:now};r.chatSeq=message.seq;r.chatLast[p]=now;r.chat=[...(Array.isArray(r.chat)?r.chat:[]),message].slice(-40);
 tx.update(ref,{json:JSON.stringify(r)});
 for(const seat of r.seats)if(seat.uid)tx.set(ref.collection('views').doc(seat.uid),{json:JSON.stringify(view(r,seat.uid))});
 return {chat:r.chat,chatSeq:r.chatSeq};
}
if(d.op==='ping'){
 if(p<0)fail('permission-denied','Invitation nécessaire');
 if(!r.game||r.game.win!==null)fail('failed-precondition','Partie inactive');
 if(!Number.isInteger(d.x)||!Number.isInteger(d.y)||d.x<0||d.x>720||d.y<0||d.y>720)fail('invalid-argument','Position invalide');
 const now=Date.now();r.pings=Array.isArray(r.pings)?r.pings:[null,null,null,null];if(now-(r.pings[p]?.at||0)<1200)fail('resource-exhausted','Attends un instant avant de signaler à nouveau.');
 const ping={seq:(r.pingSeq||0)+1,seat:p,name:r.seats[p].name,x:d.x,y:d.y,at:now};r.pingSeq=ping.seq;r.pings[p]=ping;
 tx.update(ref,{json:JSON.stringify(r)});
 for(const seat of r.seats)if(seat.uid)tx.set(ref.collection('views').doc(seat.uid),{json:JSON.stringify(view(r,seat.uid))});
 return {ping};
}
if(d.op==='transfer'){if(p<0)fail('permission-denied','Invitation nécessaire');const token=randomBytes(16).toString('hex');r.seats[p].transfer={hash:digest(token),expires:Date.now()+10*60*1000};tx.set(ref,{json:JSON.stringify(r),updatedAt:new Date()},{merge:true});return {token};}
if(d.op==='claim'){const token=String(d.token||'');if(!/^[a-f0-9]{32}$/.test(token))fail('invalid-argument','Code de transfert invalide');const h=digest(token);const target=r.seats.findIndex(s=>s.uid&&s.transfer?.hash===h&&s.transfer.expires>Date.now());if(target<0)fail('permission-denied','Code expiré ou invalide');if(p>=0&&p!==target)fail('failed-precondition','Tu occupes déjà une autre place dans ce salon');const old=r.seats[target].uid;if(old!==uid)await checkRoomCompatibility(tx,r.seats.map((s,k)=>k===target?uid:s.uid));if(old!==uid&&r.game?.win===null)saveStat(tx,r,target,'interrupted');if(old!==uid)r.rematchVotes=[];r.seats[target].uid=uid;r.seats[target].permanent=permanent;delete r.seats[target].transfer;if(old!==uid)continuity.resetSeat(r,target,Date.now());if(r.host===old)r.host=uid;if(old!==uid)tx.delete(ref.collection('views').doc(old));r.rev++;publish(tx,ref,r);collect();return view(r,uid);}
if(d.op==='join'){if(p>=0)return view(r,uid);if(r.game)fail('failed-precondition','Partie déjà commencée');p=Number.isInteger(d.seat)?d.seat:r.seats.findIndex(s=>s.kind==='guest'&&!s.uid);if(!r.seats[p]||r.seats[p].kind!=='guest'||r.seats[p].uid)fail('failed-precondition','Place indisponible');await checkRoomCompatibility(tx,[...r.seats.map(s=>s.uid),uid]);r.seats[p].uid=uid;r.seats[p].name=playerProfile?.nickname||name(d.name);r.seats[p].avatar=playerProfile?.avatar||null;r.seats[p].permanent=permanent;}
else{if(p<0)fail('permission-denied','Invitation nécessaire');if(d.op==='get')return view(r,uid);if(d.rev!==r.rev)fail('aborted','État périmé');
if(d.op==='relayPause'||d.op==='relayResume'||d.op==='relayVote'||d.op==='continuityLeave'){
 const g=r.game,now=Date.now();
 if(!g||g.win!==null)fail('failed-precondition','Partie inactive');
 if(d.matchNo!==matchNumber(r))fail('aborted','La partie a changé.');
 continuity.pulse(r,p,now);
 const log=message=>{g.logs.unshift(message);g.logs=g.logs.slice(0,80);};
 if(d.op==='relayPause'){
  if(!continuity.setRelay(r,p,'personal',now))fail('failed-precondition','Relais indisponible');
  log(r.seats[p].name+' confie temporairement sa place à l’IA.');
 }else if(d.op==='relayResume'){
  if(!continuity.resume(r,p,now))fail('failed-precondition','Aucun relais à reprendre');
  log(r.seats[p].name+' reprend le contrôle.');
 }else if(d.op==='relayVote'){
  if(typeof d.proposalId!=='string'||d.proposalId.length>100||typeof d.approve!=='boolean')fail('invalid-argument','Vote invalide');
  const result=continuity.vote(r,p,d.proposalId,d.approve,now);
  if(!result.ok)fail('failed-precondition','Cette proposition a changé ou tu ne peux pas voter.');
  if(result.accepted){
   const target=result.proposal.target,seat=r.seats[target];
   if(result.proposal.reason==='departed'){
    if(seat.kind!=='vacant')fail('aborted','La place a changé.');
    r.seats[target]={kind:'bot',uid:null,name:'IA '+names[target],replacement:true};
    g.playerNames[target]=r.seats[target].name;r.statMixed=true;
    continuity.clear(r,target);log('L’IA reprend la place de '+seat.name+' avec l’accord des joueurs.');
   }else{
    if(!continuity.setRelay(r,target,result.proposal.reason,now))fail('aborted','Le joueur est revenu.');
    log(seat.name+' est temporairement remplacé par l’IA avec l’accord des joueurs.');
   }
  }
 }else{
  const seat=r.seats[p];
  saveStat(tx,r,p,'abandoned');r.statMixed=true;r.rematchVotes=[];
  continuity.markDeparture(r,p,now);
  r.seats[p]={kind:'vacant',uid:null,name:seat.name};
  const remaining=r.seats.filter(continuity.human);
  if(r.host===uid){
   const next=remaining.find(continuity.controlling)||remaining[0];
   r.host=next?.uid||null;if(next)next.kind='host';
  }
  if(!remaining.length)r.closed={by:seat.name,at:now,completed:false};
  log(seat.name+' quitte la partie; un relais IA doit être approuvé.');
  tx.delete(ref.collection('views').doc(uid));r.rev++;publish(tx,ref,r);collect();return {left:true};
 }
}
else if(d.op==='close'){if(r.host!==uid)fail('permission-denied','Seul l’hôte peut fermer le salon');if(r.game?.win===null)for(let k=0;k<4;k++)saveStat(tx,r,k,k===p?'abandoned':'interrupted');r.closed={by:r.seats[p].name,at:Date.now(),completed:r.game?.win!=null};}
else if(d.op==='leave'){if(r.game?.win===null)fail('failed-precondition','Actualise le jeu pour quitter une partie en cours avec le nouveau système de relais.');if(r.host===uid)fail('failed-precondition','L’hôte doit fermer le salon');const seat=r.seats[p];r.rematchVotes=[];r.seats[p]={kind:'guest',uid:null,name:r.game?seat.name:''};tx.delete(ref.collection('views').doc(uid));r.rev++;publish(tx,ref,r);collect();return {left:true};}
else if(d.op==='start'){if(r.host!==uid||r.game||r.seats.some(s=>s.kind!=='bot'&&!s.uid))fail('failed-precondition','Attends les invités');await checkRoomCompatibility(tx,r.seats.map(s=>s.uid));r.seats[p].permanent=permanent;startGame(r);}
else if(d.op==='rematch'){if(d.ready===true&&rematchAvailable(r))await checkRoomCompatibility(tx,r.seats.map(s=>s.uid));voteRematch(tx,r,p,uid,permanent,d.ready);}
else if(d.op==='play'||d.op==='bot'){const g=r.game;if(!g||g.win!==null)fail('failed-precondition','Partie inactive');if(d.op==='play'){if(g.turn!==p||!continuity.controlling(r.seats[p]))fail('permission-denied','Pas ton tour ou relais IA actif');continuity.pulse(r,p,Date.now());try{apply(g,d.ci,d.ai)}catch(e){fail('invalid-argument',e.message);}}else{const seat=r.seats[g.turn];if(!continuity.botControlled(seat))fail('failed-precondition','Tour humain');continuity.pulse(r,p,Date.now());if((seat.relay||seat.replacement)&&!g.skip){const best=chooseBotMove(g.b,g.turn,g.hands[g.turn],'normal');if(!best)fail('failed-precondition','Aucun coup IA');apply(g,best.ci,best.ai);}else bot(g);}saveFinishedStats(tx,r);}
else fail('invalid-argument','Action inconnue');}
r.rev++;publish(tx,ref,r);collect();return view(r,uid);});await deliverPush(pending);return result;});

// Separate scheduled function; no client-callable deletion endpoint.
const {onSchedule}=require('firebase-functions/v2/scheduler');
const {SCHEDULE,dailyRoomReport}=require('./room-maintenance');
// Enable only the validated, transaction-guarded cleanup of never-started lobbies.
exports.roomMaintenance=onSchedule(SCHEDULE,async()=>{await dailyRoomReport(db,FieldPath.documentId(),{apply:true});});
