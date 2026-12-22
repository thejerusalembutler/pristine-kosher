// Tests for the thread "Save contact / New job" smart button.
// Run: node scripts/tests/thread_contact_job.js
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
let pass=0, fail=0;
function assert(name, cond, got){ if(cond){pass++; console.log('  ok  '+name);} else {fail++; console.log('  FAIL '+name+(got!==undefined?'  (got: '+JSON.stringify(got)+')':''));} }

// pull msgDigits + customerForThread; provide a custCache
eval(extract('msgDigits'));
let custCache=[
  {id:'cust-1', full_name:'Dina Klein', phone:'(301) 555-0001', phone2:null},
  {id:'cust-2', full_name:'Second Phone Guy', phone:'111-111-1111', phone2:'+1 845 756 7437'},
];
eval(extract('customerForThread'));

// --- customerForThread matching ---
assert('matches a customer by primary phone (any format)', (customerForThread('3015550001')||{}).id==='cust-1', customerForThread('3015550001'));
assert('matches a customer by 2nd phone', (customerForThread('8457567437')||{}).id==='cust-2', customerForThread('8457567437'));
assert('unknown number => null', customerForThread('9999999999')===null, customerForThread('9999999999'));
// when custCache is empty/unloaded, treat as unknown (button falls back to Save contact)
custCache=null;
assert('no custCache => null (safe fallback)', customerForThread('3015550001')===null);

// --- static wiring: smart button + delegation ---
assert('header shows New job for a known customer', /data-newjobthread="\$\{esc\(threadCust\.id\)\}"/.test(html));
assert('header shows Save contact for unknown', /data-savecontact="\$\{esc\(sel\.key\)\}"/.test(html));
assert('delegation routes New job -> openJobForCustomer', /if\(t\.dataset\.newjobthread!==undefined\)\{ openJobForCustomer\(t\.dataset\.newjobthread\); return; \}/.test(html));
assert('delegation routes Save contact -> openAddCustomer with prefill', /if\(t\.dataset\.savecontact!==undefined\)\{[^}]*openAddCustomer\(\{phone:/.test(html));
assert('openAddCustomer accepts a prefill arg', /function openAddCustomer\(prefill\)\{/.test(html));
assert('Messages tab ensures custCache is loaded', /tab==='messages'&&!msgLoaded\)\{ await loadMessages\(\); await ensureCustCache\(\); \}/.test(html));

console.log('\n'+pass+' passed, '+fail+' failed');
process.exit(fail?1:0);
