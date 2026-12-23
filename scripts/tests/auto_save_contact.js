// Test: texting a lead who isn't a customer yet auto-saves them (with a name);
// spam/robots with no name are never saved; existing customers aren't re-saved.
// Run: node scripts/tests/auto_save_contact.js
const fs=require('fs');
const path=require('path');
const html=fs.readFileSync(path.join(__dirname,'..','..','admin.html'),'utf8');
function extract(name){
  const marker=(html.includes('async function '+name+'(')?'async function ':'function ')+name+'(';
  const start=html.indexOf(marker);
  if(start<0) throw new Error('could not find '+name);
  let i=html.indexOf('{',start), depth=0, end=-1;
  for(;i<html.length;i++){ if(html[i]==='{')depth++; else if(html[i]==='}'){depth--; if(depth===0){end=i+1;break;}} }
  return html.slice(start,end);
}
let pass=0, fail=0;
function assert(name, cond, got){ if(cond){pass++; console.log('  ok  '+name);} else {fail++; console.log('  FAIL '+name+(got!==undefined?'  (got: '+JSON.stringify(got)+')':''));} }

// --- behavioral: nameForNumber ---
eval(extract('msgDigits'));
// stub the data nameForNumber reads
let leads=[{phone:'(516) 456-1495', name:'Bonnie Charles'}, {phone:'443-000-0000', name:''}];
let msgNewThread=null;
let msgs=[];                 // msgConversations() reads this
eval(extract('msgConversations'));
eval(extract('nameForNumber'));

assert('finds a lead name by phone (any format)', nameForNumber('5164561495')==='Bonnie Charles', nameForNumber('5164561495'));
assert('no name when the lead has none', nameForNumber('4430000000')==='', nameForNumber('4430000000'));
assert('no name for an unknown number (spam/robot)', nameForNumber('9998887777')==='', nameForNumber('9998887777'));
msgNewThread={key:'7813334444', phone:'781-333-4444', name:'New Person'};
assert('falls back to the pending new-thread name', nameForNumber('7813334444')==='New Person');

// --- static wiring of maybeAutoSaveContact + its call site ---
assert('maybeAutoSaveContact skips when already a customer', /if\(customerForThread\(phone\)\) return;/.test(html));
assert('maybeAutoSaveContact skips when there is NO name (spam guard)', /const name=nameForNumber\(phone\);\s*\n\s*if\(!name\) return;/.test(html));
assert('auto-save POSTs a customer with source messaged_lead', /full_name:name, phone, source:'messaged_lead'/.test(html));
assert('sendReply auto-saves after a successful send', /if\(res\.ok\)\{ ta\.value=''; await maybeAutoSaveContact\(phone\);/.test(html));

console.log('\n'+pass+' passed, '+fail+' failed');
process.exit(fail?1:0);
