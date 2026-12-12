const N=72, names=['Vert','Rouge','Bleu','Jaune'], colors=['#57c89a','#ee726b','#65a9ed','#e9bb4e'], teamNames=['Vert + Bleu','Rouge + Jaune'], suitIcons=['♣','♥','♠','♦'];
const ranks=['A','2','3','4','5','6','7','8','9','10','V','D','R','JOKER']; const val={A:1,'2':2,'3':3,'4':-4,'5':5,'6':6,'7':7,'8':8,'9':9,'10':10,V:11,D:12,R:13,JOKER:15};
const mod=x=>(x%N+N)%N, start=p=>p*18, team=p=>p%2, partner=p=>(p+2)%4, is8=x=>x%18===8, number=x=>x%18||18;
const clone=b=>b.map(x=>({...x})); const at=(b,x)=>b.findIndex(q=>q.zone==='track'&&q.pos===x);const homeAt=(b,p,x)=>b.findIndex(q=>q.owner===p&&q.zone==='home'&&q.pos===x); const middle=b=>b.findIndex(q=>q.zone==='center'); const protectedAt=q=>q.zone==='track'&&(is8(q.pos)||q.pos===start(q.owner)); const block=q=>q.zone==='track'&&q.pos===start(q.owner); const countHome=(b,p)=>b.filter(q=>q.owner===p&&q.zone==='home').length;
const activeOwner=(b,p)=>countHome(b,p)===4?partner(p):p; const label=q=>`${names[q.owner]} ${q.id%4+1}`; const loc=q=>q.zone==='track'?`${number(q.pos)} ${names[Math.floor(q.pos/18)].toLowerCase()}`:q.zone==='home'?`ciel ${q.pos+1}`:q.zone==='center'?'milieu':'réserve';
function captureSummary(before,after){const counts=[0,0,0,0],colors=['verte','rouge','bleue','jaune'];for(let i=0;i<before.length;i++)if(before[i].zone!=='reserve'&&after[i].zone==='reserve')counts[before[i].owner]++;const parts=counts.flatMap((n,p)=>n?[n+' bille'+(n>1?'s':'')+' '+colors[p]+(n>1?'s':'')]:[]);return parts.length?' · Billes mangées : '+parts.join(', '):'';}
function eat(b,i){b[i].zone='reserve';b[i].pos=-1;}
function arrive(b,i,x){const j=at(b,x);if(j!==-1&&j!==i){if(protectedAt(b[j]))return false;eat(b,j);}b[i].zone='track';b[i].pos=x;return true;}
function forward(b,i,n){const q=b[i], out=[];if(q.zone==='home'){const dest=q.pos+n;if(dest>3)return out;for(let k=q.pos+1;k<=dest;k++)if(homeAt(b,q.owner,k)!==-1)return out;const c=clone(b);c[i].pos=dest;return [{b:c,enter:false}];}if(q.zone!=='track')return out;
let x=q.pos;for(let k=1;k<=n;k++){if(x===mod(start(q.owner)-1)){const rem=n-k; if(rem<=3){let ok=true;for(let h=0;h<=rem;h++)if(homeAt(b,q.owner,h)!==-1)ok=false;if(ok){const c=clone(b);c[i].zone='home';c[i].pos=rem;out.push({b:c,enter:true});}}}x=mod(x+1);const j=at(b,x);if(j!==-1&&j!==i&&block(b[j]))return out;}const c=clone(b);if(arrive(c,i,x))out.push({b:c,enter:false});return out;}
function backward(b,i){const q=b[i];if(q.zone!=='track')return [];const c=clone(b);let hungry=true;for(let k=1;k<=4;k++){const x=mod(q.pos-k),j=at(c,x);if(j===-1||j===i)continue;if(block(c[j]))return [];if(is8(x)){if(k===4)return [];hungry=false;continue;}if(hungry||k===4)eat(c,j);}c[i].pos=mod(q.pos-4);return [{b:c,enter:false}];}
function jokerEat(b,i){const q=b[i];if(q.zone!=='track')return null;for(let k=1;k<=15;k++){const x=mod(q.pos+k),j=at(b,x);if(j===-1)continue;if(protectedAt(b[j]))return null;const c=clone(b);eat(c,j);c[i].pos=x;return c;}return null;}
function exitReserve(b,i){const c=clone(b);return arrive(c,i,start(b[i].owner))?c:null;}
function actionsFor(b,p,r){const a=activeOwner(b,p), out=[], ids=b.map((q,i)=>q.owner===a?i:-1).filter(i=>i>=0), sorter=['A','R','JOKER'].includes(r), special=sorter||r==='10';
const add=(c,desc,src=[],type='move',steps=null)=>{if(c)out.push({b:c,desc,src,type,skip:r==='10',...(steps?{steps}:{})});};
const descMove=(i,c,n)=>`${label(b[i])} : ${loc(b[i])} → ${loc(c[i])} (${n>0?'+':''}${n})`;
for(const i of ids){const q=b[i];if(sorter&&q.zone==='reserve')add(exitReserve(b,i),`${label(q)} : sortir sur son 18`,[i],'sortie');if(q.zone==='track'||q.zone==='home'){for(const z of r==='4'?backward(b,i):forward(b,i,val[r]))add(z.b,descMove(i,z.b,val[r]),[i],z.enter?'ciel':'move');}
if(r==='JOKER'){const c=jokerEat(b,i);if(c)add(c,`${label(q)} : bouffer la première bille (max. 15) → ${loc(c[i])}`,[i],'joker');}
if(special&&q.zone==='track'&&is8(q.pos)&&middle(b)===-1){const c=clone(b);c[i].zone='center';c[i].pos=0;add(c,`${label(q)} : entrer au milieu`,[i],'milieu');}
if(special&&q.zone==='center'){for(let k=0;k<4;k++){const x=k*18+8;if(at(b,x)!==-1)continue;const c=clone(b);c[i].zone='track';c[i].pos=x;add(c,`${label(q)} : sortir du milieu → ${loc(c[i])}`,[i],'milieu');}}
}
if(r==='R'&&partner(p)!==a){for(let i=0;i<b.length;i++)if(b[i].owner===partner(p)&&b[i].zone==='reserve')add(exitReserve(b,i),`${label(b[i])} : sortir ton partenaire`,[i],'sortie');}
if(r==='V'){for(let i=0;i<b.length;i++)for(let j=i+1;j<b.length;j++){const u=b[i],v=b[j];if((u.owner!==a&&v.owner!==a)||u.owner===v.owner||u.zone!=='track'||v.zone!=='track')continue;const target=u.owner===a?v:u;if(protectedAt(target))continue;const c=clone(b);[c[i].pos,c[j].pos]=[c[j].pos,c[i].pos];add(c,`Échanger ${label(u)} et ${label(v)}`,[i,j],'échange');}const i=middle(b);if(i!==-1&&b[i].owner===a){for(let j=0;j<b.length;j++){if(b[j].zone!=='track'||protectedAt(b[j])||b[j].owner===a)continue;const c=clone(b);c[i].zone='track';c[i].pos=b[j].pos;c[j].zone='center';c[j].pos=0;add(c,`Échanger ${label(b[i])} du milieu avec ${label(b[j])}`,[i,j],'échange');}}}
if(r==='7'){for(const i of ids)for(const j of ids){if(i===j)continue;for(let n=1;n<7;n++){for(const z of forward(b,i,n)){if(z.b[j].zone==='reserve'||z.b[j].zone==='center')continue;for(const w of forward(z.b,j,7-n)){if(!z.enter&&!w.enter&&b[i].zone!=='home'&&z.b[j].zone!=='home')continue;add(w.b,`${label(b[i])} +${n} → ${loc(w.b[i])} ; ${label(b[j])} +${7-n} → ${loc(w.b[j])}`,[i,j],'7 partagé',[n,7-n]);}}}}}
// A Jack offers +11 or exchange; exchange is mandatory if no forward move avoids a forced extra lap.
const forcedLap=x=>x.type==='move'&&x.src.length===1&&b[x.src[0]].zone==='track'&&mod(start(b[x.src[0]].owner)-1-b[x.src[0]].pos)<val[r]&&!forward(b,x.src[0],val[r]).some(z=>z.enter);
if(r==='V'&&out.some(x=>x.type==='échange')&&!out.some(x=>x.type!=='échange'&&!forcedLap(x)))return out.filter(x=>x.type==='échange');
// Discard only when no move exists or every legal move requires another lap.
const lapOnly=out.length>0&&val[r]>0&&out.every(x=>x.type==='move'&&x.src.length===1&&b[x.src[0]].zone==='track'&&mod(start(b[x.src[0]].owner)-1-b[x.src[0]].pos)<val[r]&&!forward(b,x.src[0],val[r]).some(z=>z.enter));
const skipWithoutMove=r==='10'&&b.some(q=>q.owner===p&&q.zone!=='reserve');
if(!out.length||lapOnly)out.push({b:clone(b),desc:lapOnly?(skipWithoutMove?'Rester près du ciel · faire passer le prochain joueur':'Rester près du ciel · défausser'):skipWithoutMove?'Défausser sans bouger · faire passer le prochain joueur':'Défausser sans effet',src:[],type:skipWithoutMove?'passe-tour':'défausse',skip:skipWithoutMove});
// Keep original action indexes; append legal alternate split orders for interactive selection.
const seen=new Set(),ordered=new Set(),canonical=[],alternates=[];for(const x of out){const key=x.b.map(q=>`${q.zone}:${q.pos}`).join('|');const order=key+'|'+x.src.join(',');if(!seen.has(key)){seen.add(key);ordered.add(order);canonical.push(x);}else if(x.type==='7 partagé'&&!ordered.has(order)){ordered.add(order);alternates.push({...x,alternate:true});}}return canonical.concat(alternates);}
function makeDeck(){let d=[];for(const s of ['♠','♥','♣','♦'])for(const r of ranks.slice(0,13))d.push({r,s});for(let i=0;i<4;i++)d.push({r:'JOKER',s:'★'});for(let i=d.length-1;i>0;i--){let j=Math.floor(Math.random()*(i+1));[d[i],d[j]]=[d[j],d[i]];}return d;}
function scoreBoard(b,p){let v=0;for(const q of b){let s=0;if(q.zone==='home')s=100+q.pos*3;else if(q.zone==='track'){const d=mod(q.pos-start(q.owner));s=20+d*.56+(protectedAt(q)?4:0);}else if(q.zone==='center')s=29;v+=(team(q.owner)===team(p)?s:-s);}return v;}

function normalizeDifficulty(v){return ['easy','normal','hard'].includes(v)?v:'normal';}
function tacticalBoard(b,p){let value=0;for(const q of b){if(q.zone!=='track')continue;const sign=team(q.owner)===team(p)?1:-1;const progress=mod(q.pos-start(q.owner));let risk=0;if(!protectedAt(q)){for(const e of b){if(e.zone!=='track'||team(e.owner)===team(q.owner))continue;const d=mod(q.pos-e.pos);if(d>=1&&d<=15&&!Array.from({length:d},(_,k)=>mod(e.pos+k+1)).some(x=>b.some(z=>z.id!==e.id&&z.zone==='track'&&z.pos===x&&block(z))))risk+=d<=13?2.5:1;const back=mod(e.pos-q.pos);if(back>=1&&back<=4)risk+=1.5;}}value+=sign*((protectedAt(q)?6:0)-Math.min(risk,15)+(progress>=58?8:0));}return value;}
function chooseBotMove(b,p,h,difficulty,random=Math.random){const level=normalizeDifficulty(difficulty);let best=null;h.forEach((c,ci)=>actionsFor(b,p,c.r).forEach((a,ai)=>{if(a.alternate)return;const won=countHome(a.b,p%2)+countHome(a.b,p%2+2)===8;let v=scoreBoard(a.b,p)+(a.skip?12:0)+(a.type==='sortie'?3:0)-(a.type==='défausse'?2:0)+random()*(level==='easy'?65:level==='hard'?0.3:3);if(level==='hard'){v+=tacticalBoard(a.b,p);if(a.type!=='sortie'&&['A','R','JOKER'].includes(c.r)&&a.b.some(q=>team(q.owner)===team(p)&&q.zone==='reserve'))v-=5;if(c.r==='V'&&a.type!=='échange')v-=2;}if(won)v+=10000;if(!best||v>best.v)best={ci,ai,a,v};}));return best;}
const {randomInt}=require('node:crypto');
function deckSecure(){const d=[];for(const suit of ['♠','♥','♣','♦'])for(const r of ranks.slice(0,13))d.push({r,s:suit});for(let i=0;i<4;i++)d.push({r:'JOKER',s:'★'});for(let i=d.length-1;i>0;i--){const j=randomInt(i+1);[d[i],d[j]]=[d[j],d[i]];}return d;}
function deal(g){g.turn=(g.dealer+1)%4;for(let k=0;k<[5,5,4][g.deal];k++)for(let t=1;t<=4;t++)g.hands[(g.dealer+t)%4].push(g.deck.pop());}
// Statistics v1: older games without tracking are not counted.
function initStats(now=Date.now()){return {version:1,startedAt:now,turnAt:now,totalTurns:0,players:Array.from({length:4},()=>({turns:0,moves:0,discards:0,skipped:0,captures:0,enemyCaptures:0,allyCaptures:0,selfCaptures:0,lost:0,home:0,partnerHome:0,partnerExits:0,helpReceived:0,swaps:0,center:0,splits:0,skipGiven:0,helpTurns:0,maxCapture:0,ownHomeAt:null,allOutAt:null,turnMs:0,byVictim:[0,0,0,0],lostTo:[0,0,0,0]}))};}
function trackStats(g,act,now=Date.now()){
 const t=g.stats;if(t?.version!==1)return;const p=g.turn,m=t.players[p],before=g.b,after=act?.b||before;
 t.totalTurns++;m.turns++;m.turnMs+=Math.max(0,now-t.turnAt);t.turnAt=now;
 if(countHome(before,p)===4)m.helpTurns++;
 if(g.skip){m.skipped++;return;}
 if(!act?.src.length)m.discards++;else m.moves++;
 if(act?.type==='échange')m.swaps++;
 if(act?.type==='milieu')m.center++;
 if(act?.type==='7 partagé')m.splits++;
 if(act?.skip)m.skipGiven++;
 let captured=0;
 for(let i=0;i<before.length;i++){
  const q=before[i],v=after[i],owner=q.owner;
  if(q.zone!=='reserve'&&v.zone==='reserve'){captured++;m.captures++;m.byVictim[owner]++;t.players[owner].lost++;t.players[owner].lostTo[p]++;if(owner===p)m.selfCaptures++;else if(owner%2===p%2)m.allyCaptures++;else m.enemyCaptures++;}
  if(q.zone!=='home'&&v.zone==='home'){m.home++;if(owner===partner(p))m.partnerHome++;}
  if(act?.type==='sortie'&&q.zone==='reserve'&&v.zone==='track'&&owner===partner(p)){m.partnerExits++;t.players[owner].helpReceived++;}
 }
 m.maxCapture=Math.max(m.maxCapture,captured);
 for(let k=0;k<4;k++){const x=t.players[k];if(x.ownHomeAt===null&&countHome(after,k)===4)x.ownHomeAt=x.turns;if(x.allOutAt===null&&after.filter(q=>q.owner===k&&q.zone!=='reserve').length===4)x.allOutAt=x.turns;}
}
function init(seats,difficulty='normal'){const g={difficulty:normalizeDifficulty(difficulty),playerNames:seats.map((s,p)=>s.name||names[p]),b:Array.from({length:16},(_,id)=>({id,owner:Math.floor(id/4),zone:'reserve',pos:-1})),hands:[[],[],[],[]],deck:deckSecure(),dealer:0,turn:1,deal:0,round:1,skip:false,logs:[],discards:[[],[],[],[]],win:null,stats:initStats()};deal(g);return g;}
function apply(g,ci,ai){const p=g.turn,card=g.hands[p][ci];if(!Number.isInteger(ci)||!card)throw Error('Carte invalide');const act=g.skip?null:actionsFor(g.b,p,card.r)[ai];if(!g.skip&&(!Number.isInteger(ai)||!act))throw Error('Coup illégal');const wasSkip=g.skip;trackStats(g,act);const captures=act&&!wasSkip?captureSummary(g.b,act.b):'';g.lastMove={seq:(g.lastMove?.seq||0)+1,rank:card.r,src:act?.src||[],type:act?.type||'défausse',player:p};g.hands[p].splice(ci,1);g.discards[p].push({...card,round:g.round,deal:g.deal,kind:wasSkip?'skip':act?.type==='défausse'?'none':'played'});if(wasSkip){g.skip=false;}else{g.b=act.b;g.skip=act.skip;}g.logs.unshift(g.playerNames[p]+' · '+card.r+card.s+' · '+(wasSkip?'Passe son tour':act.desc+captures));g.logs=g.logs.slice(0,80);for(let t=0;t<2;t++)if(countHome(g.b,t)+countHome(g.b,t+2)===8){g.win=t;return;}if(g.hands.every(h=>!h.length)){if(g.deal===2){g.deal=0;g.round++;g.dealer=(g.dealer+1)%4;g.deck=deckSecure();g.discards=[[],[],[],[]];}else g.deal++;deal(g);}else do{g.turn=(g.turn+1)%4;}while(!g.hands[g.turn].length);}
function bot(g){const p=g.turn,h=g.hands[p];if(g.skip)return apply(g,Math.max(0,h.findIndex(c=>!['A','R','JOKER'].includes(c.r))),0);const best=chooseBotMove(g.b,p,h,g.difficulty);if(!best)throw Error('Aucun coup IA');apply(g,best.ci,best.ai);}
module.exports={init,apply,bot,actionsFor,names,chooseBotMove};
