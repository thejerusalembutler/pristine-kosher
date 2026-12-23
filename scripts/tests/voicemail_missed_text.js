// Test: a call that goes STRAIGHT to voicemail (no staff on duty) still logs the
// caller's number AND sends the "sorry we missed your call" text — because
// voice-dial-result never runs for that path. This closes the gap where
// straight-to-voicemail calls showed a blank number and sent no text.
// Run: node scripts/tests/voicemail_missed_text.js
const fs=require('fs');
const path=require('path');
const root=path.join(__dirname,'..','..');
const vi=fs.readFileSync(path.join(root,'supabase','functions','voice-inbound','index.ts'),'utf8');
const dr=fs.readFileSync(path.join(root,'supabase','functions','voice-dial-result','index.ts'),'utf8');

let pass=0, fail=0;
function assert(name, cond, got){ if(cond){pass++; console.log('  ok  '+name);} else {fail++; console.log('  FAIL '+name+(got!==undefined?'  (got: '+JSON.stringify(got)+')':''));} }

assert('voice-inbound has a logAndTextVoicemail helper',
  /async function logAndTextVoicemail\(callSid: string, from: string, to: string\)/.test(vi));
assert('voicemail path logs the call with status voicemail + caller number',
  /status: "voicemail"[\s\S]{0,80}if \(from\) row\.from_number = from;/.test(vi));
assert('voicemail path texts the caller (same wording as dial-result)',
  /const MISSED_TEXT =\s*\n\s*"Hi there, sorry we missed your call\./.test(vi));
assert('voicemail text wording matches voice-dial-result exactly',
  vi.includes('You can book our services online using this link: pristinekosher.com')
  && dr.includes('You can book our services online using this link: pristinekosher.com'));
assert('voicemail text respects opt-outs',
  /from\("sms_opt_outs"\)\.select\("phone"\)\.eq\("phone", dest\)[\s\S]{0,60}if \(opt\) return;/.test(vi));
assert('voicemail text is logged to the messages table (shows in Message Center)',
  /from\("messages"\)\.insert\(\{ phone: dest, direction: "out", body: MISSED_TEXT/.test(vi));
assert('the no-one-on-duty branch calls logAndTextVoicemail before the TwiML',
  /await logAndTextVoicemail\(p\.CallSid \|\| "", p\.From \|\| "", p\.To \|\| ""\);\s*\n\s*\/\/ Tracked voicemail/.test(vi));
assert('uses Messaging Service when set, else the From number',
  /if \(MSG_SVC\) pp\.MessagingServiceSid = MSG_SVC; else pp\.From = FROM;/.test(vi));

console.log('\n'+pass+' passed, '+fail+' failed');
process.exit(fail?1:0);
