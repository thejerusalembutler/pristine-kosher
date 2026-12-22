// Test: inbound caller ID is set PER LEG.
//  - the CELL (<Number>) leg carries callerId = business number, so a staff
//    member's phone shows the 845 number (saved as "Pristine Kosher").
//  - the BROWSER (<Client>) leg has NO callerId override, so the in-app bar shows
//    the real customer number/name.
//  - the <Dial> itself must NOT carry a callerId (that would force 845 onto the
//    browser leg too and hide the customer — the bug this guards against).
// Run: node scripts/tests/inbound_callerid.js
const fs=require('fs');
const path=require('path');
const src=fs.readFileSync(path.join(__dirname,'..','..','supabase','functions','voice-inbound','index.ts'),'utf8');

let pass=0, fail=0;
function assert(name, cond, got){ if(cond){pass++; console.log('  ok  '+name);} else {fail++; console.log('  FAIL '+name+(got!==undefined?'  (got: '+JSON.stringify(got)+')':''));} }

assert('voice-inbound reads TWILIO_FROM_NUMBER', /const FROM = Deno\.env\.get\("TWILIO_FROM_NUMBER"\)/.test(src));
assert('a per-leg cellCallerId is derived from FROM',
  /const cellCallerId = FROM \? ` callerId="\$\{esc\(FROM\)\}"` : "";/.test(src));
assert('the CELL <Number> leg carries the business caller ID',
  /<Number\$\{noticeUrl\}\$\{cellCallerId\}>/.test(src));
assert('the BROWSER <Client> leg has NO callerId override',
  /<Client\$\{noticeUrl\}>staff_/.test(src) && !/<Client\$\{noticeUrl\}\$\{cellCallerId\}/.test(src));
assert('the <Dial> itself does NOT set callerId (would clobber the browser leg)',
  /<Dial timeout="25" record="record-from-answer-dual"/.test(src) && !/<Dial timeout="25"\$\{FROM/.test(src));
assert('voicemail path still uses <Record>', /<Record maxLength="120"/.test(src));

console.log('\n'+pass+' passed, '+fail+' failed');
process.exit(fail?1:0);
