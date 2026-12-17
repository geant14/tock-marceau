'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const engine = require('../functions/engine.js');
const ranks=['A','2','3','4','5','6','7','8','9','10','V','D','R','JOKER'];
const seats=Array.from({length:4},(_,i)=>({name:'J'+i}));
const board=(...pieces)=>{
 const b=Array.from({length:16},(_,id)=>({id,owner:Math.floor(id/4),zone:'reserve',pos:-1}));
 for(const [id,zone,pos] of pieces)Object.assign(b[id],{zone,pos});
 return b;
};
const T=(id,pos)=>[id,'track',pos],H=(id,pos)=>[id,'home',pos],C=id=>[id,'center',0];
const acts=(b,r,p=0)=>engine.actionsFor(b,p,r);
const moved=(a,id,zone,pos)=>a.b[id].zone===zone&&a.b[id].pos===pos;
const has=(b,r,f,p=0)=>assert.ok(acts(b,r,p).some(f),'Coup attendu introuvable');
const lacks=(b,r,f,p=0)=>assert.ok(!acts(b,r,p).some(f),'Coup interdit proposé');
const home=p=>Array.from({length:4},(_,i)=>H(p*4+i,i));
const playable=(b,r,p=0)=>{const g=engine.init(seats);g.b=b;g.turn=p;g.hands=Array.from({length:4},()=>[{r:'2',s:'♣'}]);g.hands[p]=[{r,s:'♣'}];return g;};
const play=(g,f)=>{const i=engine.actionsFor(g.b,g.turn,g.hands[g.turn][0].r).findIndex(f);assert.ok(i>=0);engine.apply(g,0,i);};
test('Sorteux: As, Roi, Joker',()=>{for(const r of ['A','R','JOKER'])has(board(),r,a=>a.type==='sortie'&&moved(a,0,'track',0));});
test('Roi: sortie du partenaire',()=>has(board(),'R',a=>a.type==='sortie'&&moved(a,8,'track',36)));
test('Sortie: départ protégé interdit',()=>lacks(board(T(0,0)),'A',a=>a.type==='sortie'));
test('Sortie: capture à l’arrivée',()=>has(board(T(4,0)),'A',a=>moved(a,0,'track',0)&&moved(a,4,'reserve',-1)));
test('Déplacement: distance, franchissement et capture alliée à l’arrivée',()=>has(board(T(0,10),T(4,11),T(8,13)),'3',a=>moved(a,0,'track',13)&&moved(a,4,'track',11)&&moved(a,8,'reserve',-1)));
test('Départ protégé: franchissement et capture interdits',()=>{for(const r of ['2','3'])lacks(board(T(0,16),T(4,18)),r,a=>a.src.includes(0));});
test('Case 8 — refuge: franchissable mais arrivée interdite',()=>{const b=board(T(0,7),T(4,8));lacks(b,'A',a=>moved(a,0,'track',8));has(b,'2',a=>moved(a,0,'track',9)&&moved(a,4,'track',8));});
test('4: capture multiple sur le trajet',()=>has(board(T(0,14),T(4,13),T(8,12),T(12,10)),'4',a=>moved(a,0,'track',10)&&[4,8,12].every(i=>moved(a,i,'reserve',-1))));
test('4: protection du refuge et capture finale',()=>has(board(T(0,10),T(4,9),T(5,8),T(8,7),T(12,6)),'4',a=>moved(a,0,'track',6)&&moved(a,4,'reserve',-1)&&moved(a,5,'track',8)&&moved(a,8,'track',7)&&moved(a,12,'reserve',-1)));
test('4: refuge à l’arrivée et départ protégé infranchissables',()=>{lacks(board(T(0,12),T(4,8)),'4',a=>a.src.includes(0));lacks(board(T(0,20),T(4,18)),'4',a=>a.src.includes(0));});
test('4: pas de recul au ciel; raccourci par départ libre',()=>{lacks(board(H(0,2)),'4',a=>a.src.includes(0));has(board(T(0,1)),'4',a=>moved(a,0,'track',69));});
test('Carte 8: avance de huit cases, sans pouvoir de protection spécial',()=>{const b=board(T(0,3));has(b,'8',a=>a.type==='move'&&moved(a,0,'track',11));assert.ok(acts(b,'8').every(a=>a.type==='move'&&a.skip===false));});
test('Joker: sortie de réserve sur son propre départ',()=>has(board(),'JOKER',a=>a.type==='sortie'&&moved(a,0,'track',0)));
test('Joker: déplacement ordinaire de 15 cases sans capture intermédiaire',()=>has(board(T(0,3),T(4,9)),'JOKER',a=>a.type==='move'&&moved(a,0,'track',18)&&moved(a,4,'track',9)));
test('Joker: entrée au milieu depuis la case 8 libre de tout blocage central',()=>{has(board(T(0,8)),'JOKER',a=>a.type==='milieu'&&moved(a,0,'center',0));lacks(board(T(0,8),C(4)),'JOKER',a=>a.type==='milieu');});
test('Joker: sortie du milieu vers une case 8 libre',()=>{const b=board(C(0),T(4,26));for(const pos of [8,44,62])has(b,'JOKER',a=>a.type==='milieu'&&moved(a,0,'track',pos));lacks(b,'JOKER',a=>moved(a,0,'track',26));});
test('Joker: première bille rencontrée',()=>has(board(T(0,3),T(4,9),T(12,15)),'JOKER',a=>a.type==='joker'&&moved(a,0,'track',9)&&moved(a,4,'reserve',-1)&&moved(a,12,'track',15)));
test('Joker: première bille protégée interdit la capture spéciale',()=>lacks(board(T(0,3),T(4,8),T(12,15)),'JOKER',a=>a.type==='joker'));
test('Joker: capture à exactement 15 cases, même si les actions équivalentes sont fusionnées',()=>has(board(T(0,3),T(8,18)),'JOKER',a=>moved(a,0,'track',18)&&moved(a,8,'reserve',-1)));
test('Joker: pas de capture spéciale au-delà de 15',()=>lacks(board(T(0,3),T(4,20)),'JOKER',a=>a.type==='joker'));
test('Valet: +11 ou échange, refuge cible protégé',()=>{const b=board(T(0,5),T(4,29),T(5,26));has(b,'V',a=>a.type==='move'&&moved(a,0,'track',16));has(b,'V',a=>a.type==='échange'&&moved(a,0,'track',29)&&moved(a,4,'track',5));lacks(b,'V',a=>a.type==='échange'&&a.src.includes(5));});
test('Valet: cible au départ, refuge, milieu ou ciel interdite',()=>lacks(board(T(0,5),T(4,18),T(5,26),C(6),H(7,0)),'V',a=>a.type==='échange'));
test('Valet: échange depuis son refuge ou le milieu selon les règles affichées',()=>{for(const q of [T(0,8),C(0)])has(board(q,T(4,29)),'V',a=>a.type==='échange'&&moved(a,0,'track',29));});
test('Valet: échange ou dépassement au choix, sans défausse',()=>{const b=board(T(0,69),T(4,29));has(b,'V',a=>a.type==='move'&&moved(a,0,'track',8));has(b,'V',a=>a.type==='échange');lacks(b,'V',a=>!a.src.length);});
test('Ciel: entrée et dépassement simultanément légaux',()=>{const b=board(T(0,70));has(b,'2',a=>moved(a,0,'home',0));has(b,'2',a=>moved(a,0,'track',0));lacks(b,'2',a=>!a.src.length);});
test('Ciel: dépassement ou défausse si aucun autre coup',()=>{const b=board(T(0,70));has(b,'6',a=>moved(a,0,'track',4));has(b,'6',a=>a.type==='défausse');lacks(board(T(0,70),T(1,10)),'6',a=>!a.src.length);});
test('Ciel: propre départ occupé bloque le dépassement mais pas l’entrée',()=>{const b=board(T(0,70),T(1,0));has(b,'2',a=>moved(a,0,'home',0));for(const r of ['2','6','V','JOKER'])lacks(b,r,a=>a.src.includes(0)&&a.b[0].zone==='track'&&a.b[0].pos<15);});
test('Valet: échange obligatoire quand aucune avance légale',()=>{const c=board(C(0),T(4,29));assert.ok(acts(c,'V').every(a=>a.type==='échange'));});
test('Valet: seul dépassement ou défausse',()=>{const b=board(T(0,69));has(b,'V',a=>moved(a,0,'track',8));has(b,'V',a=>a.type==='défausse');});
test('Valet: entrée au ciel avec +11',()=>has(board(T(0,61)),'V',a=>moved(a,0,'home',0)));
test('Ciel: entrée exacte, pas de franchissement ni dépassement',()=>{has(board(T(0,70)),'2',a=>moved(a,0,'home',0));lacks(board(T(0,70),H(1,0)),'3',a=>moved(a,0,'home',1));lacks(board(H(0,2)),'2',a=>a.src.includes(0));});
test('7: partage exact 2+5 avec entrée au ciel',()=>has(board(T(0,70),T(1,5)),'7',a=>a.type==='7 partagé'&&a.steps.reduce((x,y)=>x+y,0)===7&&moved(a,0,'home',0)&&moved(a,1,'track',10)));
test('7: pas de partage si deux billes restent sur le parcours',()=>lacks(board(T(0,3),T(1,12)),'7',a=>a.type==='7 partagé'));
test('7: partage avec une bille déjà au ciel selon les règles affichées',()=>has(board(H(0,0),T(1,3)),'7',a=>a.type==='7 partagé'&&moved(a,0,'home',2)&&moved(a,1,'track',8)));
test('Milieu: entrée, refuge libre, capacité unique',()=>{has(board(T(0,8)),'A',a=>a.type==='milieu'&&moved(a,0,'center',0));lacks(board(T(0,8),C(4)),'A',a=>a.type==='milieu');const b=board(C(0),T(4,26));has(b,'10',a=>a.type==='milieu'&&moved(a,0,'track',44)&&a.skip);lacks(b,'10',a=>a.type==='milieu'&&moved(a,0,'track',26));});
test('Défausse interdite quand un mouvement légal ordinaire existe',()=>lacks(board(T(0,3)),'2',a=>a.src.length===0));
test('Défausse permise sans coup ou si seul un tour supplémentaire existe',()=>{has(board(),'2',a=>a.type==='défausse');has(board(T(0,70)),'6',a=>a.type==='défausse');});
test('10: quatre billes en réserve, pas de passe-tour',()=>{const a=acts(board(),'10');assert.equal(a.length,1);assert.equal(a[0].skip,false);});
test('10: passe-tour; un 10 défaussé par le suivant reste sans effet',()=>{const g=playable(board(T(0,3)),'10');g.hands[1]=[{r:'10',s:'♣'}];play(g,a=>moved(a,0,'track',13));assert.equal(g.turn,1);assert.equal(g.skip,true);const b=JSON.stringify(g.b);engine.apply(g,0,0);assert.equal(g.turn,2);assert.equal(g.skip,false);assert.equal(JSON.stringify(g.b),b);});
test('10: passe-tour sans mouvement si tour supplémentaire imposé',()=>has(board(T(0,70)),'10',a=>a.type==='passe-tour'&&a.skip));
test('Entraide: quatre billes au ciel, jouer celles du partenaire',()=>{const b=board(...home(0),T(8,39));has(b,'2',a=>moved(a,8,'track',41));lacks(b,'2',a=>a.src.includes(0));});
test('Victoire: huit billes de la même équipe',()=>{const g=playable(board(...home(0),T(8,34),H(9,1),H(10,2),H(11,3)),'2');play(g,a=>moved(a,8,'home',0));assert.equal(g.win,0);});
test('Distribution 5/5/4, 56 cartes, rotation du croupier',()=>{const g=engine.init(seats);assert.deepEqual(g.hands.map(h=>h.length),[5,5,5,5]);const deck=[...g.deck,...g.hands.flat()];assert.equal(deck.length,56);assert.equal(deck.filter(c=>c.r==='JOKER').length,4);assert.equal(new Set(deck.filter(c=>c.r!=='JOKER').map(c=>c.r+c.s)).size,52);for(const [n,size,dealer] of [[20,5,0],[20,4,0],[16,5,1]]){for(let i=0;i<n;i++)engine.apply(g,0,0);assert.deepEqual(g.hands.map(h=>h.length),Array(4).fill(size));assert.equal(g.dealer,dealer);assert.equal(g.turn,(dealer+1)%4);}assert.equal(g.round,2);});
test('Carte ou action invalide: rejet sans mutation',()=>{const g=engine.init(seats);const before=JSON.stringify(g);assert.throws(()=>engine.apply(g,-1,0));assert.throws(()=>engine.apply(g,0,999999));assert.equal(JSON.stringify(g),before);});
test('IA: trois niveaux, coup légal et victoire immédiate',()=>{const b=board(...home(0),T(8,34),H(9,1),H(10,2),H(11,3)),h=[{r:'2',s:'♣'},{r:'3',s:'♣'}];for(const level of ['easy','normal','hard']){const best=engine.chooseBotMove(b,0,h,level,()=>0.5);assert.equal(best.ci,0);assert.ok(moved(best.a,8,'home',0));assert.deepEqual(best.a,acts(b,h[best.ci].r)[best.ai]);}});
function invariant(b){
 assert.equal(b.length,16);const occupied=new Set();
 for(const [i,q] of b.entries()){
  assert.equal(q.id,i);assert.equal(q.owner,Math.floor(i/4));assert.ok(['reserve','track','home','center'].includes(q.zone));
  if(q.zone==='reserve'){assert.equal(q.pos,-1);continue;}
  assert.ok(Number.isInteger(q.pos));assert.ok(q.pos>=0&&q.pos<({track:72,home:4,center:1}[q.zone]));
  const key=q.zone+':'+(q.zone==='home'?q.owner+':':'')+q.pos;
  assert.ok(!occupied.has(key),'Collision: '+key);occupied.add(key);
 }
}
function rng(seed){return ()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};}
function randomBoard(random){
 const b=board(),track=Array.from({length:72},(_,i)=>i),homes=Array.from({length:4},()=>[0,1,2,3]);let center=false;
 const pick=a=>a.splice(Math.floor(random()*a.length),1)[0];
 for(const q of b){const v=random();if(v<0.5){q.zone='track';q.pos=pick(track);}else if(v<0.75){q.zone='home';q.pos=pick(homes[q.owner]);}else if(v<0.8&&!center){q.zone='center';q.pos=0;center=true;}}
 return b;
}
test('Invariants: 100 plateaux pseudo-aléatoires, 14 cartes et 4 joueurs',()=>{const random=rng(3401);for(let k=0;k<100;k++){const b=randomBoard(random),before=JSON.stringify(b);for(let p=0;p<4;p++)for(const r of ranks){const a=acts(b,r,p);assert.ok(a.length>0);for(const x of a)invariant(x.b);}assert.equal(JSON.stringify(b),before);}});
test('Parité local/serveur: mêmes coups et index sur 100 plateaux',()=>{
 const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
 const start=html.indexOf('const ranks='),end=html.indexOf('function makeDeck',start);
 assert.ok(start>=0&&end>start,'Moteur local introuvable');
 const local=vm.runInNewContext("const N=72,names=['Vert','Rouge','Bleu','Jaune'];"+html.slice(start,end)+';actionsFor');
 const normalize=a=>JSON.stringify(a.map(({b,src,type,skip,steps,alternate})=>({b,src,type,skip,steps,alternate})));
 const random=rng(3402);
 for(let k=0;k<100;k++){const b=randomBoard(random);for(let p=0;p<4;p++)for(const r of ranks)assert.equal(normalize(local(b,p,r)),normalize(acts(b,r,p)),'Plateau '+k+' joueur '+p+' carte '+r);}
});

function seededEngine(seed){
 const random=rng(seed), math=Object.create(Math);math.random=random;
 const source=fs.readFileSync(path.join(__dirname,'../functions/engine.js'),'utf8');
 const mod={exports:{}};
 // Only the test copy replaces crypto randomness; production is unchanged.
 vm.runInNewContext(source,{module:mod,Math:math,require:n=>{
  if(n==='node:crypto')return {randomInt:max=>Math.floor(random()*max)};
  throw new Error('Unexpected dependency '+n);
 }});
 return mod.exports;
}
function cardInvariant(g){
 const cards=[...g.deck,...g.hands.flat(),...g.discards.flat()];
 assert.equal(cards.length,56);
 const counts=new Map();
 for(const c of cards){const key=c.r+c.s;counts.set(key,(counts.get(key)||0)+1);}
 assert.equal(counts.get('JOKER★'),4);
 for(const r of ranks.slice(0,-1))for(const suit of ['♠','♥','♣','♦'])assert.equal(counts.get(r+suit),1);
 assert.equal(counts.size,53);
 assert.equal(g.deck.length,[36,16,0][g.deal]);
 assert.ok(g.hands.every(h=>h.length<=[5,5,4][g.deal]));
 assert.equal(g.dealer,(g.round-1)%4);
 if(g.win===null)assert.ok(g.hands[g.turn].length>0);
}
function statisticsInvariant(g,turns){
 const ps=g.stats.players;
 const sum=k=>ps.reduce((n,p)=>n+p[k],0);
 assert.equal(g.stats.totalTurns,turns);
 assert.equal(sum('turns'),turns);
 assert.equal(sum('moves')+sum('discards')+sum('skipped'),turns);
 assert.equal(sum('captures'),sum('lost'));
 assert.equal(sum('captures'),sum('enemyCaptures')+sum('allyCaptures')+sum('selfCaptures'));
 assert.equal(sum('partnerExits'),sum('helpReceived'));
 assert.equal(sum('home'),g.b.filter(q=>q.zone==='home').length);
 for(let i=0;i<4;i++){
  const p=ps[i];
  assert.equal(p.captures,p.byVictim.reduce((a,b)=>a+b,0));
  assert.equal(p.lost,p.lostTo.reduce((a,b)=>a+b,0));
  assert.ok(p.turnMs>=0);
  assert.ok(p.maxCapture<=p.captures);
  for(let j=0;j<4;j++)assert.equal(p.byVictim[j],ps[j].lostTo[i]);
 }
}
for(const [level,offset] of [['easy',0],['normal',100],['hard',200]]){
 test('Parties complètes IA '+level+': 12 graines reproductibles',()=>{
  const turnsByGame=[];
  for(let i=0;i<12;i++){
   const seed=34000+offset+i,sim=seededEngine(seed),g=sim.init(seats,level);
   let turns=0;
   invariant(g.b);cardInvariant(g);
   while(g.win===null&&turns<4000){
    const wasSkip=g.skip,previous=g.turn;
    sim.bot(g);turns++;
    invariant(g.b);cardInvariant(g);statisticsInvariant(g,turns);
    assert.equal(g.lastMove.seq,turns);
    assert.equal(g.lastMove.player,previous);
    if(wasSkip)assert.equal(g.skip,false);
   }
   assert.ok(g.win===0||g.win===1,'Partie non terminée: '+level+' seed '+seed+' après '+turns+' tours');
   assert.equal(g.b.filter(q=>q.owner%2===g.win&&q.zone==='home').length,8);
   turnsByGame.push(turns);
  }
  console.log(level+': '+JSON.stringify(turnsByGame)+' tours; total '+turnsByGame.reduce((a,b)=>a+b,0));
 });
}

test('Valet : à exactement 11 cases, capture et échange sont deux coups distincts',()=>{const b=board(T(0,3),T(4,14));const both=acts(b,'V').filter(a=>moved(a,0,'track',14));assert.equal(both.length,2);assert.ok(both.some(a=>a.type==='move'&&moved(a,4,'reserve',-1)));assert.ok(both.some(a=>a.type==='échange'&&moved(a,4,'track',3)));for(const type of ['move','échange']){const g=playable(board(T(0,3),T(4,14)),'V');play(g,a=>a.type===type&&moved(a,0,'track',14));assert.equal(g.b[4].zone,type==='move'?'reserve':'track');assert.equal(g.b[4].pos,type==='move'?-1:3);}});
