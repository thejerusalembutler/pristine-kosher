// Test: opening Messages for a number with NO text history (e.g. a website lead
// via the "💬 Message" button) shows a real, usable thread (header + reply box),
// not a blank "pick a conversation" screen — and the first text / booking link /
// save-contact all work on that placeholder thread.
// Run: node scripts/tests/leads_message_open.js
const fs=require('fs');
const path=require('path');
const html=fs.readFileSync(path.join(__dirname,'..','..','admin.html'),'utf8');

let pass=0, fail=0;
function assert(name, cond, got){ if(cond){pass++; console.log('  ok  '+name);} else {fail++; console.log('  FAIL '+name+(got!==undefined?'  (got: '+JSON.stringify(got)+')':''));} }

// state var exists to carry a pending new-thread
assert('msgNewThread state var declared', /let msgNewThread=null;/.test(html));

// renderMessages synthesizes a placeholder conversation when none exists
assert('renderMessages synthesizes a placeholder thread when sel is null',
  /if\(!sel && msgSel && msgSel!=='\(unknown\)'\)\{[\s\S]{0,400}sel=\{key:msgSel, phone, name, items:\[\], last:null\};/.test(html));
assert('placeholder name/phone come from msgNewThread or the customer cache',
  /msgNewThread&&msgNewThread\.key===msgSel&&msgNewThread\.name[\s\S]{0,120}customerForThread\(msgSel\)/.test(html) ||
  /customerForThread\(msgSel\)[\s\S]{0,200}msgNewThread&&msgNewThread\.key===msgSel/.test(html));

// openMessageTo takes a name and stashes msgNewThread
assert('openMessageTo(phone, name) stashes msgNewThread',
  /async function openMessageTo\(phone, name\)\{[\s\S]{0,400}msgNewThread=\{key, phone, name:\(name\|\|''\)\};/.test(html));

// Leads "Message" button passes the lead's name through
assert('Message button click passes the name to openMessageTo',
  /t\.dataset\.msgnum!==undefined[\s\S]{0,160}openMessageTo\(decodeURIComponent\(t\.dataset\.msgnum\), t\.dataset\.msgname\?decodeURIComponent\(t\.dataset\.msgname\):''\)/.test(html));

// sending the first text falls back to the selected key / stashed phone (no early bail)
assert('sendReply falls back to msgSel / msgNewThread phone (no bail on missing conv)',
  /const convs=msgConversations\(\); const sel=convs\.find\(c=>c\.key===msgSel\);\s*\n\s*const phone=\(sel&&\(sel\.phone\|\|sel\.key\)\)\|\|\(msgNewThread/.test(html));
assert('sendBookingLink falls back to key / msgNewThread phone',
  /async function sendBookingLink\(key, btn\)\{[\s\S]{0,260}const phone=\(sel&&\(sel\.phone\|\|sel\.key\)\)\|\|\(msgNewThread&&msgNewThread\.key===key&&msgNewThread\.phone\)\|\|key;/.test(html));

// save-contact works from a placeholder thread
assert('Save contact falls back to msgNewThread for a new lead',
  /t\.dataset\.savecontact!==undefined[\s\S]{0,260}msgNewThread&&msgNewThread\.key===k[\s\S]{0,120}openAddCustomer/.test(html));

// selecting an existing conversation clears the stale placeholder
assert('clicking an existing conversation clears msgNewThread',
  /t\.dataset\.msgconv!==undefined\)\{ msgSel=t\.dataset\.msgconv; msgNewThread=null;/.test(html));

console.log('\n'+pass+' passed, '+fail+' failed');
process.exit(fail?1:0);
