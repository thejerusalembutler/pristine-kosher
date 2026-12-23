// Test: the Messages inbox auto-refreshes (polls) so new texts appear without a
// manual page refresh — but it never interrupts a reply being typed, and only
// runs while the Messages tab is open and visible.
// Run: node scripts/tests/inbox_autorefresh.js
const fs=require('fs');
const path=require('path');
const html=fs.readFileSync(path.join(__dirname,'..','..','admin.html'),'utf8');
function extract(name){
  const marker=(html.includes('async function '+name+'(')?'async function ':'function ')+name+'(';
  const start=html.indexOf(marker);
  if(start<0) throw new Error('could not find '+name);
  let i=html.indexOf('{',start), depth=0, end=-1;
  for(;i<html.length;i++){ if(html[i]==='{')depth++; else if(html[i]==='}'){depth--; if(depth===0){end=i+1;break;}} }
  return html.slice(start,end);
}
let pass=0, fail=0;
function assert(name, cond, got){ if(cond){pass++; console.log('  ok  '+name);} else {fail++; console.log('  FAIL '+name+(got!==undefined?'  (got: '+JSON.stringify(got)+')':''));} }

// --- behavioral: pollMessages respects the guards ---
let tab='messages', loaded=0, rendered=0, taValue='', taFocused=false, hiddenDoc=false;
global.document={ get hidden(){return hiddenDoc;}, get activeElement(){return taFocused?TA:null;} };
const TA={ get value(){return taValue;} };
global.$=sel=> sel==='#msgReplyText' ? (TA_present?TA:null) : null;
let TA_present=true;
async function loadMessages(){ loaded++; }
function renderMessages(){ rendered++; }
eval(extract('pollMessages'));

// normal: on messages tab, not typing -> refreshes
(async()=>{
  await pollMessages();
  assert('refreshes when on Messages, not typing', loaded===1 && rendered===1, {loaded,rendered});

  // typing text -> skip
  loaded=0; rendered=0; taValue='half a reply';
  await pollMessages();
  assert('skips refresh when the reply box has text', loaded===0 && rendered===0, {loaded,rendered});

  // focused empty box -> skip (cursor is in it)
  loaded=0; rendered=0; taValue=''; taFocused=true;
  await pollMessages();
  assert('skips refresh when the reply box is focused', loaded===0, {loaded});

  // not on messages tab -> skip
  loaded=0; rendered=0; taValue=''; taFocused=false; tab='calls';
  await pollMessages();
  assert('skips refresh when not on the Messages tab', loaded===0, {loaded});

  // tab hidden (window in background) -> skip
  loaded=0; tab='messages'; hiddenDoc=true;
  await pollMessages();
  assert('skips refresh when the page is hidden', loaded===0, {loaded});

  // --- static wiring ---
  assert('a 10-second poll interval', /setInterval\(pollMessages, 10000\)/.test(html));
  assert('poll starts when entering Messages, stops when leaving',
    /if\(tab==='messages'\) startMsgPoll\(\); else stopMsgPoll\(\);/.test(html));
  assert('poll starts on load if we land on Messages', /if\(tab==='messages'\) startMsgPoll\(\);\s*\/\/ auto-refresh/.test(html));

  console.log('\n'+pass+' passed, '+fail+' failed');
  process.exit(fail?1:0);
})();
