// Test: the "Follow up" mark on conversations — flag/unflag with an optional
// note, and the All / Unread / Follow-up filter dropdown that uses it.
// Run: node scripts/tests/conversation_followups.js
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

// --- behavioral: setMsgFilter only accepts the three known values ---
let msgFilter='all';
function renderMessages(){}   // stub; setMsgFilter calls it
eval(extract('setMsgFilter'));
setMsgFilter('unread');   assert('setMsgFilter accepts unread', msgFilter==='unread', msgFilter);
setMsgFilter('followup'); assert('setMsgFilter accepts followup', msgFilter==='followup', msgFilter);
setMsgFilter('all');      assert('setMsgFilter accepts all', msgFilter==='all', msgFilter);
setMsgFilter('garbage');  assert('setMsgFilter ignores unknown values (falls back to all)', msgFilter==='all', msgFilter);

// --- state is defined and starts empty / all ---
assert('convFollowups is a Map, msgFilter starts at all', /let convReads=\{\}, convPins=new Set\(\), convFollowups=new Map\(\), msgFilter='all';/.test(html));

// --- follow-ups are loaded alongside pins ---
assert('loadMessages fetches conversation_followups', /conversation_followups\?select=phone,note/.test(html));
assert('loaded into convFollowups as a Map of phone -> note', /convFollowups=m;/.test(html) && /m\.set\(x\.phone, x\.note\|\|''\)/.test(html));

// --- toggleFollowup: upsert vs delete-on-empty ---
assert('toggleFollowup exists', /async function toggleFollowup\(key\)/.test(html));
assert('clearing the note on a flagged convo removes the flag (DELETE)', /if\(was && note===''\)\{\s*\/\/ flagged \+ cleared note = remove the flag\s*await fetch\(`\$\{SUPABASE_URL\}\/rest\/v1\/conversation_followups\?phone=eq/.test(html));
assert('adding/editing upserts the note (POST merge-duplicates)', /POST[\s\S]{0,120}resolution=merge-duplicates[\s\S]{0,120}JSON\.stringify\(\{phone:k, note/.test(html));

// --- filter is applied to the visible list ---
assert("filter: 'unread' shows unread, 'followup' shows flagged, else all",
  /msgFilter==='unread'\?allConvs\.filter\(c=>convIsUnread\(c,convReads\)\)/.test(html)
  && /msgFilter==='followup'\?allConvs\.filter\(c=>convFollowups\.has\(c\.key\)\)/.test(html));

// --- UI: dropdown with the three options, wired to setMsgFilter ---
assert('a <select> filter wired to setMsgFilter', /<select id="msgFilterSel" onchange="setMsgFilter\(this\.value\)"/.test(html));
assert('dropdown has All / Unread / Follow-up options', /opt\('all','All'\)/.test(html) && /opt\('unread'/.test(html) && /opt\('followup'/.test(html));

// --- UI: per-conversation follow-up action + indicator ---
assert('a "Follow up" action span next to Pin', /data-msgfollowup="\$\{esc\(c\.key\)\}"/.test(html));
assert('flagged convos show an orange follow-up dot next to the name', /flagged\?'<span class="msgdot followup"/.test(html));
assert('an orange .msgdot.followup style exists', /\.msgdot\.followup\{background:#f59e0b\}/.test(html));
assert('the note shows under the preview when present', /msgconv-note/.test(html));

// --- click + empty-state wiring ---
assert('click delegation routes msgfollowup to toggleFollowup', /if\(t\.dataset\.msgfollowup!==undefined\)\{[^}]*toggleFollowup\(t\.dataset\.msgfollowup\)/.test(html));
// REGRESSION: the click resolver's closest() whitelist must include the
// follow-up span, or the click bubbles to the conversation button and just
// opens the thread (the "nothing happens" bug).
assert('click resolver whitelist includes [data-msgfollowup]', /closest\('button,a,\[data-msgpin\],\[data-msgfollowup\],\[data-msgunread\]'\)/.test(html));
assert('empty-state message reflects the followup filter', /No conversations flagged for follow-up\./.test(html));

console.log('\n'+pass+' passed, '+fail+' failed');
process.exit(fail?1:0);
