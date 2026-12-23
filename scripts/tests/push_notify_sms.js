// Test: push-notify also sends a text-to-cell alert to on-duty staff, with the
// safety guards (skip the customer's own number; no duplicate cells; same
// Messaging Service / from-number as other outbound texts).
// Run: node scripts/tests/push_notify_sms.js
const fs=require('fs');
const path=require('path');
const src=fs.readFileSync(path.join(__dirname,'..','..','supabase','functions','push-notify','index.ts'),'utf8');

let pass=0, fail=0;
function assert(name, cond, got){ if(cond){pass++; console.log('  ok  '+name);} else {fail++; console.log('  FAIL '+name+(got!==undefined?'  (got: '+JSON.stringify(got)+')':''));} }

// roster query includes cell
assert('roster query selects cell', /from\("staff_phones"\)\.select\("user_id,cell"\)\.eq\("ring_on", true\)/.test(src));
// a self-contained Twilio SMS sender exists and uses the Messaging Service / from
assert('sendStaffSms helper exists', /async function sendStaffSms\(/.test(src));
assert('uses MessagingServiceSid when set, else From', /if \(TW_MSG_SERVICE\) params\.MessagingServiceSid = TW_MSG_SERVICE;[\s\S]{0,80}else if \(TW_FROM\) params\.From = TW_FROM;/.test(src));
// safety: skip the customer's own number and dedupe
assert('skips a cell equal to the customer number (fromE)', /cell === fromE/.test(src));
assert('dedupes cells (seenCells set)', /seenCells\.has\(cell\)/.test(src) && /seenCells\.add\(cell\)/.test(src));
assert('only on-duty staff (ring_on=true) are texted', /onDuty\.map\(async \(r: any\) =>/.test(src));
// never blocks: each send is try/caught
assert('each SMS send is guarded (try/catch)', /try \{ const r2 = await sendStaffSms\(cell, smsBody\); if \(r2\.ok\) smsSent\+\+; \} catch/.test(src));
// the alert body names the sender + preview
assert('SMS body names the sender and preview', /New Pristine text from \$\{who\}: \$\{preview\}/.test(src));
// result includes smsSent (so we can see it in logs)
assert('result reports smsSent', /smsSent/.test(src));

// E.164 normalization present (so 10-digit cells become +1…)
assert('e164 normalizes US numbers', /function e164\(phone: string\)[\s\S]{0,160}return "\+1" \+ d;/.test(src));

console.log('\n'+pass+' passed, '+fail+' failed');
process.exit(fail?1:0);
