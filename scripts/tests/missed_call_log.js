// Test: a missed inbound call is recorded in the `calls` table WITH the caller's
// number (so it shows in the backend to call back), and answered calls record the
// caller number + "answered" status too. Plus the admin Calls tab shows a
// Call-back button on each call and flags missed calls.
// Run: node scripts/tests/missed_call_log.js
const fs=require('fs');
const path=require('path');
const root=path.join(__dirname,'..','..');
const dr=fs.readFileSync(path.join(root,'supabase','functions','voice-dial-result','index.ts'),'utf8');
const html=fs.readFileSync(path.join(root,'admin.html'),'utf8');

let pass=0, fail=0;
function assert(name, cond, got){ if(cond){pass++; console.log('  ok  '+name);} else {fail++; console.log('  FAIL '+name+(got!==undefined?'  (got: '+JSON.stringify(got)+')':''));} }

// --- backend: voice-dial-result logs the call ---
assert('has a logInboundCall helper that upserts a calls row',
  /async function logInboundCall\(callSid: string, from: string, to: string, missed: boolean\)/.test(dr));
assert('writes direction in and a missed/answered status',
  /direction: "in",\s*\n\s*status: missed \? "missed" : "answered",/.test(dr));
assert('stores the caller From number (so you can call back)',
  /if \(from\) row\.from_number = from;/.test(dr));
assert('upserts by CallSid (merges with any voicemail row)',
  /from\("calls"\)\.select\("id"\)\.eq\("call_sid", callSid\)\.maybeSingle\(\)[\s\S]{0,140}else await sb\.from\("calls"\)\.insert\(row\)/.test(dr));
assert('reads the business To number from the webhook',
  /const toNum = p\.To \|\| "";/.test(dr));
assert('a MISSED dial logs the call BEFORE texting the caller',
  /if \(dialStatus && dialStatus !== "completed" && caller\) \{\s*\n\s*await logInboundCall\(p\.CallSid \|\| "", caller, toNum, true\);/.test(dr));
assert('an ANSWERED dial logs the caller # + answered status',
  /if \(dialStatus === "completed"\) \{\s*\n\s*await logInboundCall\(p\.CallSid \|\| "", caller, toNum, false\);/.test(dr));

// --- frontend: Calls tab shows a call-back button + flags missed ---
assert('each call row shows contactButtons on the customer number',
  /const backNum=c\.direction==='in'\?\(c\.from_number\|\|''\):\(c\.to_number\|\|''\);\s*\n\s*const back=backNum\?contactButtons\(backNum, c\.customer_name\|\|''\)/.test(html));
assert('a Call back column header exists',
  /<th>Who<\/th><th>Call back<\/th><th>By<\/th>/.test(html));
assert('missed calls are flagged in red',
  /const missed=\(c\.status\|\|''\)\.toLowerCase\(\)==='missed';/.test(html)
  && /⚠ Missed/.test(html));
assert('missed rows are highlighted',
  /<tr\$\{missed\?' style="background:rgba\(220,38,38,\.06\)"':''\}>/.test(html));
assert('empty-state colspan updated to 8 columns',
  /colspan="8" class="muted"/.test(html));

console.log('\n'+pass+' passed, '+fail+' failed');
process.exit(fail?1:0);
