const {onCall,HttpsError}=require('firebase-functions/v2/https');
const {initializeApp}=require('firebase-admin/app');
const {getFirestore}=require('firebase-admin/firestore');
const {randomInt,randomBytes,createHash}=require('node:crypto');
const digest=x=>createHash('sha256').update(x).digest('hex');
const {init,apply,bot,names}=require('./engine');
initializeApp();const db=getFirestore();
const fail=(code,msg)=>{throw new HttpsError(code,msg)};
const name=x=>String(x??'').trim().slice(0,16)||'Joueur';
const avatars=['comet','crown','shield','bolt','star','moon','clover','diamond'];
const validNick=x=>typeof x==='string'&&x.length>=2&&x.length<=16&&/^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} _'’\-]*$/u.test(x);
function cleanProfile(data){return data&&validNick(data.nickname)&&avatars.includes(data.avatar)?{nickname:data.nickname,avatar:data.avatar}:null;}
function view(r,uid){const seat=r.seats.findIndex(s=>s.uid===uid),g=r.game;
return {chat:r.chat||[],chatSeq:r.chatSeq||0,pings:r.pings||[],difficulty:r.difficulty||'normal',code:r.code,rev:r.rev,host:r.host===uid,seat,closed:r.closed||null,seats:r.seats.map(s=>({kind:s.kind,name:s.name,avatar:avatars.includes(s.avatar)?s.avatar:null,me:s.uid===uid})),game:g&&!r.closed?{...g,seat,deck:[],humans:[seat],revealed:true,hands:g.hands.map((h,p)=>p===seat?h:h.map(()=>({r:'?',s:''})))}:null};}
function publish(tx,ref,r){tx.set(ref,{json:JSON.stringify(r),updatedAt:new Date(),activeUids:!r.closed&&r.game?.win==null?r.seats.filter(s=>s.uid).map(s=>s.uid):[]});for(const s of r.seats)if(s.uid)tx.set(ref.collection('views').doc(s.uid),{json:JSON.stringify(view(r,s.uid))});}
const alphabet='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const codeNew=()=>Array.from({length:8},()=>alphabet[randomInt(alphabet.length)]).join('');
exports.room=onCall({region:'northamerica-northeast1',minInstances:0,maxInstances:2},async req=>{
const uid=req.auth?.uid;if(!uid)fail('unauthenticated','Connexion nécessaire');const d=req.data||{};
const permanent=!!req.auth.token?.firebase?.sign_in_provider&&req.auth.token.firebase.sign_in_provider!=='anonymous';
if(d.op==='profileGet'||d.op==='profileSave'){
 if(!permanent)fail('permission-denied','Connecte-toi avec un compte permanent.');
 const profileRef=db.collection('profiles').doc(uid);
 if(d.op==='profileGet')return {profile:cleanProfile((await profileRef.get()).data())};
 const nickname=typeof d.nickname==='string'?d.nickname.normalize('NFC').trim().replace(/ +/g,' '):'';
 if(!validNick(nickname)||!avatars.includes(d.avatar))fail('invalid-argument','Choisis un pseudo de 2 à 16 caractères et un avatar proposé.');
 const profile={nickname,avatar:d.avatar};await profileRef.set({...profile,updatedAt:new Date()},{merge:true});return {profile};
}
if(d.op==='list'){
 const result=await db.collection('rooms').where('activeUids','array-contains',uid).limit(50).get();
 const rooms=[];for(const doc of result.docs){const data=doc.data();let r;try{r=JSON.parse(data.json);}catch(_){continue;}const p=r.seats.findIndex(s=>s.uid===uid);if(p<0||r.closed||r.game?.win!=null)continue;rooms.push({code:r.code,host:r.host===uid,seat:p,players:r.seats.map(s=>s.name||'Place libre'),started:!!r.game,myTurn:r.game?.turn===p,round:r.game?.round||null,updatedAt:data.updatedAt?.toMillis?.()||0});}
 rooms.sort((a,b)=>b.updatedAt-a.updatedAt);return {rooms,limited:result.size===50};
}
const playerProfile=permanent&&['create','join'].includes(d.op)?cleanProfile((await db.collection('profiles').doc(uid).get()).data()):null;
if(d.op==='create'){const kinds=d.kinds;if(!Array.isArray(kinds)||kinds.length!==4||kinds.filter(x=>x==='host').length!==1||kinds.filter(x=>x==='guest').length<1||kinds.some(x=>!['host','guest','bot'].includes(x)))fail('invalid-argument','Configuration invalide');
for(let attempt=0;attempt<5;attempt++){const code=codeNew(),ref=db.collection('rooms').doc(code);const result=await db.runTransaction(async tx=>{if((await tx.get(ref)).exists)return null;const r={difficulty:['easy','normal','hard'].includes(d.difficulty)?d.difficulty:'normal',code,host:uid,rev:0,seats:kinds.map((kind,p)=>({kind,uid:kind==='host'?uid:null,name:kind==='host'?(playerProfile?.nickname||name(d.name)):kind==='bot'?'IA '+names[p]:'',avatar:kind==='host'?playerProfile?.avatar||null:null})),game:null};publish(tx,ref,r);return view(r,uid);});if(result)return result;}fail('resource-exhausted','Réessaie');}
const code=String(d.code||'').toUpperCase();if(!/^[A-HJ-NP-Z2-9]{8}$/.test(code))fail('invalid-argument','Code invalide');
const ref=db.collection('rooms').doc(code);
return db.runTransaction(async tx=>{const snap=await tx.get(ref);if(!snap.exists)fail('not-found','Salon introuvable');const r=JSON.parse(snap.data().json);let p=r.seats.findIndex(s=>s.uid===uid);
if(r.closed){if(p>=0&&d.op==='get')return view(r,uid);fail('failed-precondition','Ce salon est fermé');}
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
if(d.op==='claim'){const token=String(d.token||'');if(!/^[a-f0-9]{32}$/.test(token))fail('invalid-argument','Code de transfert invalide');const h=digest(token);const target=r.seats.findIndex(s=>s.uid&&s.transfer?.hash===h&&s.transfer.expires>Date.now());if(target<0)fail('permission-denied','Code expiré ou invalide');if(p>=0&&p!==target)fail('failed-precondition','Tu occupes déjà une autre place dans ce salon');const old=r.seats[target].uid;r.seats[target].uid=uid;delete r.seats[target].transfer;if(r.host===old)r.host=uid;if(old!==uid)tx.delete(ref.collection('views').doc(old));r.rev++;publish(tx,ref,r);return view(r,uid);}
if(d.op==='join'){if(p>=0)return view(r,uid);if(r.game)fail('failed-precondition','Partie déjà commencée');p=Number.isInteger(d.seat)?d.seat:r.seats.findIndex(s=>s.kind==='guest'&&!s.uid);if(!r.seats[p]||r.seats[p].kind!=='guest'||r.seats[p].uid)fail('failed-precondition','Place indisponible');r.seats[p].uid=uid;r.seats[p].name=playerProfile?.nickname||name(d.name);r.seats[p].avatar=playerProfile?.avatar||null;}
else{if(p<0)fail('permission-denied','Invitation nécessaire');if(d.op==='get')return view(r,uid);if(d.rev!==r.rev)fail('aborted','État périmé');
if(d.op==='close'){if(r.host!==uid)fail('permission-denied','Seul l’hôte peut fermer le salon');r.closed={by:r.seats[p].name,at:Date.now(),completed:r.game?.win!=null};}
else if(d.op==='leave'){if(r.host===uid)fail('failed-precondition','L’hôte doit fermer le salon');const seat=r.seats[p];if(r.game&&r.game.win===null){r.seats[p]={kind:'bot',uid:null,name:'IA '+names[p]};r.game.playerNames[p]=r.seats[p].name;r.game.logs.unshift(seat.name+' quitte la partie; l’IA prend sa place.');}else if(!r.game){r.seats[p]={kind:'guest',uid:null,name:''};}else{r.seats[p]={kind:'guest',uid:null,name:seat.name};}tx.delete(ref.collection('views').doc(uid));r.rev++;publish(tx,ref,r);return {left:true};}
else if(d.op==='start'){if(r.host!==uid||r.game||r.seats.some(s=>s.kind!=='bot'&&!s.uid))fail('failed-precondition','Attends les invités');r.game=init(r.seats,r.difficulty);}
else if(d.op==='play'||d.op==='bot'){const g=r.game;if(!g||g.win!==null)fail('failed-precondition','Partie inactive');if(d.op==='play'){if(g.turn!==p)fail('permission-denied','Pas ton tour');try{apply(g,d.ci,d.ai)}catch(e){fail('invalid-argument',e.message);}}else{if(r.seats[g.turn].kind!=='bot')fail('failed-precondition','Tour humain');bot(g);}}
else fail('invalid-argument','Action inconnue');}
r.rev++;publish(tx,ref,r);return view(r,uid);});});
