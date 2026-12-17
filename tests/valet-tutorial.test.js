'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),engine=require('../functions/engine.js');
const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
const source=html.slice(html.indexOf('const tutorialLessons=['),html.indexOf('function showTutorialMenu(){'));
const {tutorialLessons,tutorialBoard,tutorialProgress}=new Function('readLocal',source+';return {tutorialLessons,tutorialBoard,tutorialProgress};')(()=>['valet','valet-capture-11','unknown']);
test('Valet tutorial: identical board, two distinct legal outcomes',()=>{
 const c=tutorialLessons.find(l=>l.id==='valet-capture-11'),s=tutorialLessons.find(l=>l.id==='valet-echange-11');
 const b=tutorialBoard(c);assert.deepEqual(b,tutorialBoard(s));const choices=engine.actionsFor(b,0,'V').filter(a=>a.b[0].zone==='track'&&a.b[0].pos===14);
 assert.equal(choices.length,2);for(const a of choices){assert.equal(c.check(a),a.type==='move');assert.equal(s.check(a),a.type==='échange');}assert.equal(tutorialLessons.indexOf(s),tutorialLessons.indexOf(c)+1);
});
test('Valet tutorial retains previous progress',()=>{assert.deepEqual(tutorialProgress(),['valet','valet-capture-11']);assert.equal(tutorialLessons.length,13);});
