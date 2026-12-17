'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8'),engine=require('../functions/engine.js');
const helpers=html.slice(html.indexOf('function valetTargetKind('),html.indexOf('function pickSource('));
const picker=html.slice(html.indexOf('function pickDestination('),html.indexOf('function clearBoardSelection('));
function setup(){
 const b=Array.from({length:16},(_,id)=>({id,owner:Math.floor(id/4),zone:'reserve',pos:-1}));Object.assign(b[0],{zone:'track',pos:3});Object.assign(b[4],{zone:'track',pos:14});
 const options=engine.actionsFor(b,0,'V'),g={acts:options.filter(a=>a.b[0].pos===14&&a.b[0].zone==='track')};
 const S={b,turn:0,hands:[[{r:'V'}]]},played=[],node=()=>({children:[],append(...a){this.children.push(...a)},replaceChildren(){this.children=[]}}),buttons=node(),dialog={open:false,showModal(){this.open=true},close(){this.open=false}};
 const fn=new Function('S','options','document','$','play','drawBoard','canInteract','let selected=0,filter=0,splitPick=null;'+helpers+picker+';return {pickDestination,valetTargetKind};');
 const f=fn(S,options,{createElement:node},id=>id==='valetChoice'?dialog:buttons,(ci,a)=>played.push(a),()=>{},()=>true);
 return {...f,S,g,buttons,dialog,played};
}
test('Ambiguous Valet destination prompts before either action is played',()=>{for(const type of ['move','échange']){const f=setup();assert.equal(f.valetTargetKind(f.g),'choice');f.pickDestination(f.g);assert.equal(f.played.length,0);assert.equal(f.dialog.open,true);assert.equal(f.buttons.children.length,2);assert.match(f.buttons.children[0].children[0].textContent,/manger/);assert.match(f.buttons.children[1].children[0].textContent,/Échanger/);f.buttons.children[type==='move'?0:1].onclick();assert.equal(f.played[0].type,type);assert.equal(f.dialog.open,false);}});
test('Single legal Valet action does not require an extra choice',()=>{const f=setup(),g={acts:[f.g.acts.find(a=>a.type==='échange')]};assert.equal(f.valetTargetKind(g),'exchange');f.pickDestination(g);assert.equal(f.played[0].type,'échange');assert.equal(f.dialog.open,false);});
test('Stale Valet choice cannot play after board changes',()=>{const f=setup();f.pickDestination(f.g);f.S.b[4].pos=15;f.buttons.children[0].onclick();assert.equal(f.played.length,0);});
