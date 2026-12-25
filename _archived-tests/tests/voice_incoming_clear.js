// Test: an incoming call bar clears itself when the call ends while still
// ringing — caller hangs up ('cancel'), it's declined/rejected ('reject'), or it
// disconnects. Guards the bug where the bar stayed stuck on "incoming" for
// minutes after the call was already over. Also: Decline rejects (not just
// disconnects) a still-ringing call.
// Run: node scripts/tests/voice_incoming_clear.js
const fs=require('fs');
const path=require('path');
const html=fs.readFileSync(path.join(__dirname,'..','..','admin.html'),'utf8');

let pass=0, fail=0;
function assert(name, cond, got){ if(cond){pass++; console.log('  ok  '+name);} else {fail++; console.log('  FAIL '+name+(got!==undefined?'  (got: '+JSON.stringify(got)+')':''));} }

// isolate the incoming handler block
const inc=html.slice(html.indexOf("voiceDevice.on('incoming'"), html.indexOf("voiceDevice.on('error'"));

assert('incoming: a clearIfThis helper flips back to idle and re-renders',
  /clearIfThis=\(\)=>\{ if\(voiceConn===c\)\{ voiceState='idle'; voiceConn=null;[^}]*renderIfCalls\(\); \} \}/.test(inc));
assert("incoming: listens for 'cancel' (caller hung up while ringing)",
  /c\.on\('cancel',clearIfThis\)/.test(inc));
assert("incoming: listens for 'reject' (declined)",
  /c\.on\('reject',clearIfThis\)/.test(inc));
assert("incoming: listens for 'disconnect'",
  /c\.on\('disconnect',clearIfThis\)/.test(inc));
assert('incoming: clear is guarded on voiceConn===c (no stale wipe)',
  /if\(voiceConn===c\)/.test(inc));

// Decline rejects a ringing call rather than only disconnecting
const hang=html.slice(html.indexOf('function hangupCall('), html.indexOf('async function loadCallsAndRefresh'));
assert('Decline uses reject() for a still-ringing incoming call',
  /voiceState==='incoming'[^;]*voiceConn\.reject\(\)/.test(hang));
assert('Decline uses disconnect() for an answered call',
  /voiceConn\.disconnect\(\)/.test(hang));

console.log('\n'+pass+' passed, '+fail+' failed');
process.exit(fail?1:0);
