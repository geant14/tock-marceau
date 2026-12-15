'use strict';
// Pure document-level deletion plan. No database or Auth calls.
// Apply only under a verified account-deletion lock, with fresh transactional reads.
const DIRECT=new Set(['profiles','presence','moderationRate','social','playerBlocks','accountPrivacyRequests']);
const validSegment=s=>typeof s==='string'&&s.length>0&&s!=='..'&&s!=='.'&&!s.includes('/');
const none=()=>({action:'none'});
const remove=()=>({action:'delete'});
const review=reason=>({action:'review',reason});
function record(v){return v!==null&&typeof v==='object'&&!Array.isArray(v);}
function prune(data,fields,uid){
 const patch={};
 for(const [field,key] of fields){
  if(data[field]===undefined)continue;
  if(!Array.isArray(data[field])||data[field].some(e=>!record(e)||!validSegment(e[key])))return review('invalid-reference-list');
  const remaining=data[field].filter(e=>e[key]!==uid);
  if(remaining.length!==data[field].length)patch[field]=remaining.map(e=>({...e}));
 }
 return Object.keys(patch).length?{action:'update',patch}:none();
}
function planAccountDocument(path,data,uid){
 if(!validSegment(uid)||uid.length>128||typeof path!=='string')throw Error('Invalid arguments');
 const parts=path.split('/');
 if(!parts.every(validSegment))throw Error('Invalid document path');
 if(data===undefined)return none(); // Absent snapshot.
 if(!record(data))return review('invalid-document');
 const [collection,id,sub,child]=parts;
 if(parts.length===4&&collection==='playerStats'&&sub==='games'){
  // Ownership is determined by the parent path, never by a nickname.
  return id===uid?remove():none();
 }
 if(parts.length!==2)return review('unsupported-path');
 if(DIRECT.has(collection)&&id===uid)return remove();
 if(collection==='playerStats'){
  // Firestore parent deletion does not cascade to games. A later executor
  // must verify that all descendants are gone before removing this root.
  return id===uid?review('verify-empty-statistics-subcollections'):none();
 }
 if(collection==='friendCodes'){
  if(!validSegment(data.uid))return review('invalid-code-owner');
  return data.uid===uid?remove():none();
 }
 if(collection==='social')return prune(data,[['edges','uid'],['invites','from']],uid);
 if(collection==='playerBlocks')return prune(data,[['entries','uid']],uid);
 if(collection==='moderationReports'){
  // Retention and review policy must be established separately.
  return [data.reporterUid,data.targetUid,data.reviewerUid].includes(uid)?review('moderation-retention'):none();
 }
 if(DIRECT.has(collection))return none();
 return review('unsupported-collection');
}
module.exports={planAccountDocument};
