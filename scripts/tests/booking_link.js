// Tests for the one-tap "Send booking link" template.
// Run: node scripts/tests/booking_link.js
// Verifies: the template points at the real booking page and carries a link; the
// sendBookingLink handler sends BOOKING_TEXT via the existing send path to the
// selected conversation's phone; the header button is gated on not-disabled; and
// the click delegation routes data-msgbooking.
const fs=require('fs');
const path=require('path');
const html=fs.readFileSync(path.join(__dirname,'..','..','admin.html'),'utf8');
function extract(name){
  const marker=(html.includes('async function '+name+'(')?'async function ':'function ')+name+'(';
  const start=html.indexOf(marker);
  if(start<0) throw new Error('could not find '+name+' in admin.html');
  let i=html.indexOf('{',start), depth=0, end=-1;
  for(;i<html.length;i++){ if(html[i]==='{')depth++; else if(html[i]==='}'){depth--; if(depth===0){end=i+1;break;}} }
  return html.slice(start,end);
}
function constVal(name){ const m=html.match(new RegExp('const '+name+"=('(?:[^'\\\\]|\\\\.)*'|\"[^\"]*\")")); return m?m[1].slice(1,-1):null; }

let pass=0, fail=0;
function assert(name, cond, got){ if(cond){pass++; console.log('  ok  '+name);} else {fail++; console.log('  FAIL '+name+(got!==undefined?'  (got: '+JSON.stringify(got)+')':''));} }

// --- the template constants ---
const link=constVal('BOOKING_LINK');
assert('BOOKING_LINK points at the real booking page', link==='https://pristinekosher.com/index-onepage.html', link);

// --- static wiring checks ---
assert('header renders a booking button only when not disabled',
  /\$\{!replyDisabled\?`<button class="msgcall-btn" data-msgbooking=/.test(html));
assert('click delegation routes data-msgbooking to sendBookingLink',
  /if\(t\.dataset\.msgbooking!==undefined\)\{ sendBookingLink\(t\.dataset\.msgbooking, t\); return; \}/.test(html));

// --- behavioural: sendBookingLink sends BOOKING_TEXT to the selected phone ---
let sent=[];
global.sendText=async(phone,text)=>{ sent.push({phone,text}); return {ok:true}; };
global.loadMessages=async()=>{};
global.renderMessages=()=>{};
global.$=()=>null;                                   // no DOM status element in this harness
global.msgConversations=()=>[{key:'3015550001', phone:'+13015550001'}];
// BOOKING_LINK/BOOKING_TEXT must exist in scope for the handler
global.BOOKING_LINK=link;
global.BOOKING_TEXT='Hi! Thanks for reaching out to Pristine Kosher \uD83D\uDE4F Book your kashering here and we\'ll confirm your appointment:\n'+link;
eval(extract('sendBookingLink'));

(async()=>{
  await sendBookingLink('3015550001', null);
  assert('sends exactly one text', sent.length===1, sent);
  assert('texts the selected conversation phone', sent[0]&&sent[0].phone==='+13015550001', sent[0]);
  assert('texts the booking template (contains the link)', sent[0]&&sent[0].text.includes(link), sent[0]&&sent[0].text);
  console.log('\n'+pass+' passed, '+fail+' failed');
  process.exit(fail?1:0);
})();
