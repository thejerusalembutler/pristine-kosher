// Test: inbound calls dial the cell/browser legs WITH the business number as
// caller ID, so a staff member's cell shows the 845 number (saved as "Pristine
// Kosher") instead of the customer's number. Guards against regressing to a bare
// <Dial> that passes the customer's number through to the cell.
// Run: node scripts/tests/inbound_callerid.js
const fs=require('fs');
const path=require('path');
const src=fs.readFileSync(path.join(__dirname,'..','..','supabase','functions','voice-inbound','index.ts'),'utf8');

let pass=0, fail=0;
function assert(name, cond, got){ if(cond){pass++; console.log('  ok  '+name);} else {fail++; console.log('  FAIL '+name+(got!==undefined?'  (got: '+JSON.stringify(got)+')':''));} }

assert('voice-inbound reads TWILIO_FROM_NUMBER', /const FROM = Deno\.env\.get\("TWILIO_FROM_NUMBER"\)/.test(src));
assert('the inbound <Dial> sets callerId to the business number',
  /<Dial timeout="25"\$\{FROM \? ` callerId="\$\{esc\(FROM\)\}"` : ""\}/.test(src));
// Safety: the voicemail path is a <Record>, not a Dial — must be untouched.
assert('voicemail path still uses <Record>', /<Record maxLength="120"/.test(src));

console.log('\n'+pass+' passed, '+fail+' failed');
process.exit(fail?1:0);
