// Test: the browser registers to receive calls as soon as the user is "taking
// calls", on ANY tab — not only when the Calls tab is opened. Guards the wiring
// that makes the call bar ring everywhere in the admin.
// Run: node scripts/tests/voice_register_any_tab.js
const fs=require('fs');
const path=require('path');
const html=fs.readFileSync(path.join(__dirname,'..','..','admin.html'),'utf8');

let pass=0, fail=0;
function assert(name, cond, got){ if(cond){pass++; console.log('  ok  '+name);} else {fail++; console.log('  FAIL '+name+(got!==undefined?'  (got: '+JSON.stringify(got)+')':''));} }

// helper exists and is gated on the user's own ring_on
assert('voiceEnsureRegistered exists and gates on ring_on',
  /function voiceEnsureRegistered\(\)\{ if\(myPhone\(\)&&myPhone\(\)\.ring_on\)\{ voiceInit\(\); \} \}/.test(html));
// called at login, after staff phones load
// startup: inside the loadStaffPhones().then(...) callback (which also has a
// nested admin-check block), voiceEnsureRegistered() is called.
const startThen=html.slice(html.indexOf('loadStaffPhones().then(()=>{'));
assert('called after loadStaffPhones at startup',
  /voiceEnsureRegistered\(\);\s*\}\);/.test(startThen.slice(0, 200)));
// called when the user toggles their own phone (saveMyPhone)
const save=html.slice(html.indexOf('async function saveMyPhone('));
assert('called from saveMyPhone (toggle on without reload)',
  /voiceEnsureRegistered\(\);/.test(save.slice(0, save.indexOf('return r.ok;'))));
// the call bar is appended to document.body (global), so it shows on any tab
assert('voice bar is global (document.body)',
  /bar\.id='voicebar';[^\n]*document\.body\.appendChild\(bar\)/.test(html));

console.log('\n'+pass+' passed, '+fail+' failed');
process.exit(fail?1:0);
