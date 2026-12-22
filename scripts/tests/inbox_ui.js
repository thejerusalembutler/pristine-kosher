// Behaviour tests for the inbox writers and filter logic.
// Run: node scripts/tests/inbox_ui.js
// The admin page is one big HTML file with no module exports, so we extract the
// functions under test and run them against a stubbed fetch + minimal globals.
// This checks the REAL shipped code (same extract-from-admin.html approach as
// inbox_state.js), focused on: which HTTP calls each action makes, and that the
// unread filter/count use the pure helpers correctly.
const fs=require('fs');
const path=require('path');
const html=fs.readFileSync(path.join(__dirname,'..','..','admin.html'),'utf8');
function extract(name){
  const marker=(html.includes('async function '+name+'(')?'async function ':'function ')+name+'(';
  const start=html.indexOf(marker);
  if(start<0) throw new Error('could not find '+name+' in admin.html');
  let i=html.indexOf('{',start), depth=0, end=-1;
  for(;i<html.length;i++){ if(html[i]==='{')depth++; else if(html[i]==='}'){depth--; if(depth===0){end=i+1;break;}} }
  return html.slice(start,end);
}

// --- minimal globals the extracted functions reference ---
let writes=[];
global.SUPABASE_URL='https://test';
global.H=(extra={})=>Object.assign({Authorization:'Bearer TEST'},extra);
global.fetch=async(u,o={})=>{ writes.push({u:String(u),m:(o.method||'GET').toUpperCase(),headers:o.headers||{},body:o.body}); return {ok:true,json:async()=>[]}; };
global.loadMessages=async()=>{};        // truth-reload is a no-op in this harness
global.renderMessages=()=>{};
let convReads={}, convPins=new Set();
global.convReads=convReads; global.convPins=convPins;
// pull in msgDigits + the pure helpers + the writers from the real file
eval(extract('msgDigits'));
eval(extract('convIsUnread'));
eval(extract('sortConversations'));
eval(extract('markConversationRead'));
eval(extract('markConversationUnread'));
eval(extract('togglePin'));

let pass=0, fail=0;
function assert(name, cond, got){ if(cond){pass++; console.log('  ok  '+name);} else {fail++; console.log('  FAIL '+name+(got!==undefined?'  (got: '+JSON.stringify(got)+')':''));} }
const hit=(frag,method)=>writes.find(w=>w.u.includes(frag)&&(!method||w.m===method));

(async()=>{
  // open a conversation => read upsert (POST merge-duplicates) to conversation_reads
  writes=[]; await markConversationRead('(301) 555-0001');
  const readPost=hit('conversation_reads','POST');
  assert('opening posts a read upsert', !!readPost, writes);
  assert('read upsert uses the normalized digits key', !!readPost && /"phone":"3015550001"/.test(readPost.body||''), readPost&&readPost.body);
  assert('read upsert requests merge-duplicates', !!readPost && String(readPost.headers.Prefer||'').includes('merge-duplicates'));

  // mark unread => DELETE the read row
  writes=[]; await markConversationUnread('3015550001');
  assert('mark unread deletes the read row', !!hit('conversation_reads','DELETE'), writes);
  assert('delete targets that phone', !!writes.find(w=>w.u.includes('phone=eq.3015550001')), writes.map(w=>w.u));

  // pin when not pinned => POST conversation_pins
  writes=[]; convPins.clear(); await togglePin('3015550001');
  assert('pin inserts into conversation_pins', !!hit('conversation_pins','POST'), writes);

  // unpin when already pinned => DELETE conversation_pins
  writes=[]; convPins.add('3015550001'); await togglePin('3015550001');
  assert('unpin deletes from conversation_pins', !!hit('conversation_pins','DELETE'), writes);

  // filter logic: only unread conversations counted
  const convs=[{key:'a',last:'2026-12-22T10:00:00Z'},{key:'b',last:'2026-12-22T09:00:00Z'}];
  const reads={a:'2026-12-22T11:00:00Z'}; // a is read, b never read
  const unread=convs.filter(c=>convIsUnread(c,reads));
  assert('unread filter keeps only unread', unread.length===1 && unread[0].key==='b', unread.map(c=>c.key));

  console.log('\n'+pass+' passed, '+fail+' failed');
  process.exit(fail?1:0);
})();
