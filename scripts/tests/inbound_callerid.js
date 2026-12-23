// Test: inbound calls do NOT override the caller ID on any leg, and the staff
// member hears "Pristine Kosher" when they answer.
//
// Why no caller-ID override: we tried setting the cell leg's callerId to the
// business number so a cell would show "Pristine Kosher". Carriers blocked those
// calls as spoofing (a call to your own cell claiming to come from your own
// business number came back "Busy" in 0 seconds, STIR/Shaken "B", phone never
// rang). So the cell rings showing the customer's number, and the staff member
// instead HEARS "Pristine Kosher call" from the notice the instant they answer.
//
//  - NO leg (<Number> or <Client>) carries a callerId attribute.
//  - the <Dial> itself carries no callerId either.
//  - the voice-notice spoken to the answering leg leads with "Pristine Kosher".
// Run: node scripts/tests/inbound_callerid.js
const fs=require('fs');
const path=require('path');
const fns=path.join(__dirname,'..','..','supabase','functions');
const inbound=fs.readFileSync(path.join(fns,'voice-inbound','index.ts'),'utf8');
const notice=fs.readFileSync(path.join(fns,'voice-notice','index.ts'),'utf8');

let pass=0, fail=0;
function assert(name, cond, got){ if(cond){pass++; console.log('  ok  '+name);} else {fail++; console.log('  FAIL '+name+(got!==undefined?'  (got: '+JSON.stringify(got)+')':''));} }

assert('the CELL <Number> leg carries NO callerId',
  /<Number\$\{noticeUrl\}>/.test(inbound) && !/<Number[^>]*callerId/.test(inbound));
assert('the BROWSER <Client> leg carries NO callerId',
  /<Client\$\{noticeUrl\}>staff_/.test(inbound) && !/<Client[^>]*callerId/.test(inbound));
assert('the <Dial> itself carries NO callerId',
  /<Dial timeout="25" record="record-from-answer-dual"/.test(inbound) && !/<Dial[^>]*callerId/.test(inbound));
// strip // comments so we check the actual code, not the explanatory prose that
// (on purpose) still mentions callerId to record why it was removed.
const inboundCode=inbound.split('\n').map(l=>l.replace(/\/\/.*$/,'')).join('\n');
assert('no leftover cellCallerId variable or callerId attribute in the code',
  !/cellCallerId/.test(inboundCode) && !/callerId=/.test(inboundCode));
assert('voicemail path still uses <Record>', /<Record maxLength="120"/.test(inbound));
assert('the answer notice leads with "Pristine Kosher"',
  /const NOTICE = "Pristine Kosher call\./.test(notice));

console.log('\n'+pass+' passed, '+fail+' failed');
process.exit(fail?1:0);
