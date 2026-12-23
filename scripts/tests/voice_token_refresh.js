// Test: the browser refreshes its Voice token before it expires, so a page left
// open all day keeps receiving calls instead of going silently un-registered
// after the 1-hour token lifetime (the bug where the cell rang but the computer
// did not, because the computer's registration had quietly expired).
// Run: node scripts/tests/voice_token_refresh.js
const fs=require('fs');
const path=require('path');
const html=fs.readFileSync(path.join(__dirname,'..','..','admin.html'),'utf8');

let pass=0, fail=0;
function assert(name, cond, got){ if(cond){pass++; console.log('  ok  '+name);} else {fail++; console.log('  FAIL '+name+(got!==undefined?'  (got: '+JSON.stringify(got)+')':''));} }

// a reusable token fetcher exists (used both at init and on refresh)
assert('fetchVoiceToken helper exists',
  /async function fetchVoiceToken\(\)\{/.test(html));
assert('fetchVoiceToken calls the voice-token function',
  /fetchVoiceToken[\s\S]{0,200}\/functions\/v1\/voice-token/.test(html));

// the device listens for tokenWillExpire and refreshes the token in place
assert('listens for tokenWillExpire',
  /voiceDevice\.on\('tokenWillExpire'/.test(html));
assert('tokenWillExpire updates the token with a fresh one',
  /tokenWillExpire'[\s\S]{0,160}updateToken\(await fetchVoiceToken\(\)\)/.test(html));

// a dropped registration recovers while the user is taking calls
assert('re-registers on unregistered when taking calls',
  /voiceDevice\.on\('unregistered'[\s\S]{0,160}ring_on[\s\S]{0,60}register\(\)/.test(html));

console.log('\n'+pass+' passed, '+fail+' failed');
process.exit(fail?1:0);
